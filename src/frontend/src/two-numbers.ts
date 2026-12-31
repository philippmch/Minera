// Round LM-C345: what comes of two numbers that should be the same and are not.
//
// An invoice above its order is blocked in 72% of the cases, one that matches in 5%: neither number says so by itself, a large
// invoice is as good as a small one. The same holds for less received than ordered, a repair 15% dearer than its estimate, and one
// column at two steps: a pallet four degrees warmer when it is unloaded than when it was loaded, a ticket whose priority was changed.
// So columns that say the same amount of a case twice, and a column at one step and at a later one, are held against each other.
import type { AttributeBreakdown, SpanMeasure } from "./attribute-breakdown";
import { RUNNING } from "./case-target";
import { errorsAmong } from "./chance";
import { sharesApart } from "./compare";
import { codedColumn } from "./event-codes";
import { cellAt } from "./lean-cases";
import { leastGap, leastOfWaits } from "./least-gap";
import { fromWords } from "./number-bands";
import type { LogCases } from "./over-time";
import { inChunks, type Slices } from "./slices";
import { inOrder } from "./sorted";
import { limitBetween } from "./step-limits";
import { middleOf } from "./timing-overview";
import type { Trace } from "./types";

/**
 * `key` held against the column `other`, or against itself at the step `since`, as it is at the step `at` (absent where neither changes along the way).
 * `by`: above or below it at all ("side"), by a `limit` of percent ("share") or of its own unit ("amount"), or only another text ("changed").
 */
export interface Beside { key: string; other?: string; since?: number; at?: number; by: "side" | "share" | "amount" | "changed"; above: boolean; limit: number; }
/** What comes of it: `held` of the `cases` come to `step` afterwards, `othersHeld` of the `others`. `ids`: the cases, by their places. `beyond`: how sure it is, in standard errors. */
export interface BesideReading { beside: Beside; step: number; cases: number; held: number; others: number; othersHeld: number; ids: Int32Array; beyond: number; }

/** Or how long it takes from there to the step `other`, or the whole case (`step` null): typically `median` seconds, the `others` `othersMedian`. `lost`: all the time beyond the others' (seconds). */
export interface BesideWait { beside: Beside; step: number | null; other: number | null; times: number; median: number; others: number; othersMedian: number; lost: number; ids: Int32Array; }

/** Columns, steps a column is read at, steps cases may come to, and comparisons looked at; findings told. */
const MOST_COLUMNS = 8, MOST_TEXTS = 6, MOST_READ_AT = 6, MOST_STEPS = 16, MOST_COMPARED = 60, TOLD = 2;
/** Cases it is looked for in: which it holds for is counted in all of them afterwards. */
const SAMPLED = 10_000;
/** Ranges a column of numbers is looked at by. */
const CUTS = 400;
/** Cases on either side; the larger share that comes to the step, and how many times the smaller one it is. */
const FEWEST = 30, MANY = 0.15, TIMES = 2.5;
/** The part of the cases a step may come to for it to be something that comes of them. */
const USUAL = 0.6;
/** Different numbers a column has at least, and different texts it may have. */
const FEWEST_NUMBERS = 5, MOST_DIFFERENT = 60;
/** Where a difference is this near to its largest, the simpler limit is told; that there is one at all is simpler still. */
const NEARLY = 0.97, SIMPLER = 0.9;
/** Two columns say the same amount where they go up and down together this closely and one is not many times the other. */
const TOGETHER = 0.7, TIMES_OTHER = 4;
/** Numbers spread this widely are held against each other by percent. */
const WIDE = 3;
/** A text that is another one at the later step in more of the cases than this always changes on the way. */
const MOSTLY_KEPT = 0.5;
/** How many times as long as the others it takes; the part of the cases that go on to one step from there, or have both numbers from their first event on. */
const LONGER = 1.5, MOSTLY = 0.9;
/** The part of the cases with another text that went through one and the same step in between, from which on that step is why. */
const BY_STEP = 0.9;
/** What a number is that is no amount: which one of several, or when. */
const NO_AMOUNT = /(^|[^\p{L}])(id|no|nr|num|number|nummer|numero|code|seq|sequence|index|line|row|pos|position|version|attempts?|round|runde|year|month|day|week|jahr|monat|tag|woche|zip|postal|plz|phone|latitude|longitude|lat|lon|lng)([^\p{L}]|$)/iu;
/** And one that only grows along the way, by how long it takes. */
const GROWS = /(^|[^\p{L}])(hours?|hrs?|minutes?|mins?|seconds?|secs?|days?|stunden|minuten|tage|dauer|duration|durée|duración|elapsed|cumulative|progress|percent complete)([^\p{L}]|$)/iu;
const spaced = (key: string): string => key.replace(/(\p{Ll})(\p{Lu})/gu, "$1 $2").replace(/_+/gu, " ");

const varies = (entry: AttributeBreakdown): boolean => entry.level === "event" && !entry.perCase;
const isAmount = (entry: AttributeBreakdown): boolean => entry.numeric && (!entry.restates || entry.restates === "work" || entry.restates === "duration") && !entry.dates && !entry.list && entry.distinct >= FEWEST_NUMBERS && !NO_AMOUNT.test(spaced(entry.key));
const isText = (entry: AttributeBreakdown): boolean => varies(entry) && !entry.numeric && !entry.restates && !entry.dates && !entry.list && entry.distinct > 1 && entry.distinct <= MOST_DIFFERENT;

/** Some cases of a log with their events one after the other: `offsets` of theirs, `of` the place of each event's step among those looked at. */
interface Some { cases: Int32Array; offsets: Int32Array; steps: Int32Array; }
/** One number held against another in each of those cases: NaN where one is missing. `from`: the event from which on both are known. */
interface Pairs { before: Float64Array; now: Float64Array; from: Int32Array; }
interface Compared { key: string; other?: string; since?: number; at?: number; text?: true; }

function* someSlices(cases: Int32Array, table: LogCases["table"]): Slices<Some> {
  const offsets = new Int32Array(cases.length + 1);
  for (let one = 0; one < cases.length; one++) offsets[one + 1] = offsets[one] + table.offsets[cases[one] + 1] - table.offsets[cases[one]];
  const steps = new Int32Array(offsets[cases.length]);
  yield* inChunks(cases.length, (from, to) => { for (let one = from; one < to; one++) steps.set(table.steps.subarray(table.offsets[cases[one]], table.offsets[cases[one] + 1]), offsets[one]); });
  return { cases, offsets, steps };
}

/** What a column says at each event of those cases, as a number (of a text: which one it is); NaN where it says nothing. */
function* saidAt(traces: readonly Trace[], all: ArrayLike<number>, { cases, offsets }: Some, { key, level }: Pick<AttributeBreakdown, "key" | "level">, text: boolean): Slices<Float64Array> {
  const said = new Float64Array(offsets[cases.length]).fill(NaN), kinds = new Map<string, number>(), coded = level === "event" ? codedColumn(traces, key) : null;
  const read = (cell: string | null | undefined): number => {
    const plain = cell?.trim();
    if (!plain) return NaN;
    if (!text) return Number(plain);
    let kind = kinds.get(plain);
    if (kind === undefined) kinds.set(plain, kind = kinds.size);
    return kind;
  }, known = coded && Float64Array.from([null, ...coded.texts], read);
  yield* inChunks(cases.length, (from, to) => { for (let one = from; one < to; one++) {
    const index = cases[one], first = offsets[one], many = offsets[one + 1] - first;
    if (level === "case") said.fill(read(traces[index].attributes?.[key] as string | null | undefined), first, first + many);
    else if (known) for (let at = 0; at < many; at++) said[first + at] = known[coded!.codes[all[index] + at]];
    else { const { events } = traces[index]; for (let at = 0; at < many; at++) said[first + at] = read(cellAt(events[at], key)); }
  } });
  return said;
}

/** The two numbers of each case. */
function pairsOf({ cases, offsets, steps }: Some, compared: Compared, now: Float64Array, other: Float64Array): Pairs {
  const size = cases.length, pairs: Pairs = { before: new Float64Array(size).fill(NaN), now: new Float64Array(size).fill(NaN), from: new Int32Array(size).fill(-1) }, { since, at } = compared;
  for (let one = 0; one < size; one++) {
    let before = NaN, last = NaN;
    for (let event = offsets[one]; event < offsets[one + 1]; event++) {
      const step = steps[event];
      if (since !== undefined) {
        // One column: what it says at the later step, once it was read at the one before.
        if (Number.isNaN(before)) { if (step === since) before = now[event]; continue; }
        if (step !== at || Number.isNaN(now[event])) continue;
        last = now[event];
      } else {
        // Two: each as it stands by then.
        if (!Number.isNaN(other[event])) before = other[event];
        if (!Number.isNaN(now[event])) last = now[event];
        if (Number.isNaN(before) || Number.isNaN(last) || at !== undefined && step !== at) continue;
      }
      pairs.before[one] = before; pairs.now[one] = last; pairs.from[one] = event;
      break;
    }
  }
  return pairs;
}

/** Of numbers held against a limit: from `limit` on (all are above 0), `place` of the step. */
interface Cut { limit: number; place: number; beyond: number; /** They come to it more often, not less. */ more: boolean; }
/** How far apart two shares lie, in standard errors; 0 where that is nothing to tell. */
function apart(held: number, cases: number, othersHeld: number, others: number, errors: number): number {
  if (cases < FEWEST || others < FEWEST) return 0;
  const share = held / cases, beside = othersHeld / others, all = (held + othersHeld) / (cases + others);
  if (Math.max(share, beside) < MANY || Math.max(share, beside) < TIMES * Math.min(share, beside)) return 0;
  const beyond = Math.abs(share - beside) / Math.sqrt(all * (1 - all) * (1 / cases + 1 / others));
  return beyond >= errors && sharesApart(held, cases, othersHeld, others, errors) ? beyond : 0;
}

/**
 * The limit from which on the cases come to a step more (or less) often than the others; `positive`: a limit above 0 only. Of steps that say the same the first one on the way.
 * Counted by ranges of the numbers, a few hundred at most: twenty thousand cases sorted for each pair of steps took nine seconds.
 */
function cutOf(values: Float64Array, came: Uint8Array, count: number, places: ArrayLike<number>, errors: number, positive: boolean): Cut | null {
  const kept = new Float64Array(values.length);
  let known = 0, many = 0;
  for (let one = 0; one < values.length; one++) { const value = values[one]; if (Number.isNaN(value)) continue; known++; if (!positive || value > 0) kept[many++] = value; }
  const sorted = kept.subarray(0, many).sort();
  if (known < 2 * FEWEST || sorted.length < FEWEST) return null;
  // The smallest number of each range; below the first one is what is not above 0.
  const each = Math.max(1, sorted.length / CUTS), starts: number[] = [], below: number[] = [];
  for (let at = 0; at < sorted.length;) { const value = sorted[at]; starts.push(value); below.push(at ? sorted[at - 1] : positive ? 0 : value); let next = Math.max(at + 1, Math.ceil(at + each)); while (next < sorted.length && sorted[next] === sorted[next - 1]) next++; at = next; }
  const bins = starts.length, all = new Float64Array(bins + 1), held = new Float64Array((bins + 1) * count);
  for (let one = 0; one < values.length; one++) {
    const value = values[one];
    if (Number.isNaN(value)) continue;
    let low = 0, high = bins;
    while (low < high) { const middle = (low + high) >> 1; if (starts[middle] <= value) low = middle + 1; else high = middle; }
    all[low]++;
    for (let place = 0; place < count; place++) held[low * count + place] += came[one * count + place];
  }
  const best: (Cut & { cut: number; scores: Float64Array })[] = [];
  for (let place = 0; place < count; place++) {
    let does = 0, cases = 0, own = 0, top = -1, more = false;
    for (let bin = 0; bin <= bins; bin++) does += held[bin * count + place];
    if (does < FEWEST / 2) continue;
    const scores = new Float64Array(bins);
    for (let bin = bins - 1; bin >= 0; bin--) {
      cases += all[bin + 1]; own += held[(bin + 1) * count + place];
      scores[bin] = apart(own, cases, does - own, known - cases, errors);
      if (scores[bin] > (top < 0 ? 0 : scores[top])) { top = bin; more = own * known > does * cases; }
    }
    if (top >= 0) best.push({ limit: 0, place, beyond: scores[top], more, cut: top, scores });
  }
  if (!best.length) return null;
  const most = Math.max(...best.map(({ beyond }) => beyond)), { place, beyond, more, cut, scores } = best.filter((item) => item.beyond >= SIMPLER * most).sort((a, b) => places[a.place] - places[b.place])[0];
  // The roundest number of those that part the cases about as well.
  let first = cut, last = cut;
  while (first > 0 && scores[first - 1] >= NEARLY * beyond) first--;
  while (last < bins - 1 && scores[last + 1] >= NEARLY * beyond) last++;
  return { limit: limitBetween(below[first], starts[last], sorted.every(Number.isInteger)), place, beyond, more };
}

/** Whether a case's two numbers are what is told of. */
function holds({ by, above, limit }: Pick<Beside, "by" | "above" | "limit">, before: number, now: number): boolean {
  if (by === "changed") return before !== now;
  const gap = above ? now - before : before - now;
  return gap > closeTo(before) && (by === "side" || (by === "share" ? 100 * gap / Math.abs(before) : gap) >= limit - closeTo(limit));
}
/** Without what a machine adds at the far end of a number: 0.30000000000000004. */
const even = (value: number): number => Math.round(value * 1e6) / 1e6;
/** What two numbers may differ by for how a machine writes them. */
const closeTo = (value: number): number => 1e-9 * Math.max(1, Math.abs(value));

export function* besideSlices(traces: readonly Trace[], { table, running }: Pick<LogCases, "table" | "running">, breakdowns: readonly AttributeBreakdown[], measure: SpanMeasure): Slices<{ readings: BesideReading[]; waits: BesideWait[] }> {
  const none = { readings: [], waits: [] }, { names, offsets, ids } = table, width = names.length, numbers = breakdowns.filter(isAmount).slice(0, MOST_COLUMNS), texts = breakdowns.filter(isText).slice(0, MOST_TEXTS);
  if (!numbers.length && !texts.length) return none;
  const over = Int32Array.from(ids.keys()).filter((index) => running[index] !== RUNNING && offsets[index] < offsets[index + 1]), stride = Math.max(1, Math.ceil(over.length / SAMPLED));
  if (over.length < 2 * FEWEST) return none;
  const some = yield* someSlices(stride === 1 ? over : over.filter((_, at) => at % stride === 0), table), size = some.cases.length;
  // The steps some cases come to, how far along these are, and where each case comes to them last.
  const seen = new Int32Array(width).fill(-1), through = new Int32Array(width), along = new Float64Array(width);
  for (let one = 0; one < size; one++) for (let at = some.offsets[one]; at < some.offsets[one + 1]; at++) { const step = some.steps[at]; if (seen[step] !== one) { seen[step] = one; through[step]++; along[step] += at - some.offsets[one]; } }
  yield;
  const asked = names.map((_, step) => step).filter((step) => through[step] >= FEWEST / 2 && through[step] <= USUAL * size).sort((a, b) => through[b] - through[a]).slice(0, MOST_STEPS), count = asked.length;
  const places = asked.map((step) => along[step] / through[step]), placeOf = new Int32Array(width).fill(-1), lastAt = new Int32Array(size * count).fill(-1);
  asked.forEach((step, place) => { placeOf[step] = place; });
  for (let one = 0; one < size; one++) for (let at = some.offsets[one]; at < some.offsets[one + 1]; at++) { const place = placeOf[some.steps[at]]; if (place >= 0) lastAt[one * count + place] = at; }
  yield;
  const said = new Map<string, Float64Array>(), byKey = new Map([...numbers, ...texts].map((entry) => [entry.key, entry]));
  for (const entry of byKey.values()) said.set(entry.key, yield* saidAt(traces, offsets, some, entry, entry.numeric === false));
  // The steps many cases have a value of the column at, in the order they come.
  const readAt = new Map<string, number[]>();
  for (const entry of byKey.values()) if (varies(entry)) {
    const own = said.get(entry.key)!, there = new Int32Array(width), had = new Int32Array(width).fill(-1);
    for (let one = 0; one < size; one++) for (let at = some.offsets[one]; at < some.offsets[one + 1]; at++) { const step = some.steps[at]; if (!Number.isNaN(own[at]) && had[step] !== one) { had[step] = one; there[step]++; } }
    readAt.set(entry.key, names.map((_, step) => step).filter((step) => there[step] >= 2 * FEWEST).sort((a, b) => there[b] - there[a]).slice(0, MOST_READ_AT).sort((a, b) => along[a] / through[a] - along[b] / through[b]));
    yield;
  }
  const compared: Compared[] = [], isPlanOf = (plan: string, actual: string) => Boolean(table.amounts?.columns.some(({ against }) => against?.names.planned === plan && against.names.actual === actual));
  for (const [at, one] of numbers.entries()) for (const two of numbers.slice(at + 1)) {
    if (!sameAmount(said.get(one.key)!, said.get(two.key)!, some)) continue;
    yield;
    // Of a gross and a tare weight the net weight beside them says how far they are apart.
    if (numbers.some((other) => other !== one && other !== two && isGapOf(said.get(other.key)!, said.get(one.key)!, said.get(two.key)!, some))) continue;
    // What is known later is held against what was known first.
    const [key, other] = laterOf(said.get(one.key)!, said.get(two.key)!, some) || isPlanOf(two.key, one.key) ? [one.key, two.key] : [two.key, one.key], steps = varies(one) || varies(two) ? readAt.get(key) ?? readAt.get(other) ?? [] : [];
    compared.push(...steps.length ? steps.map((step) => ({ key, other, at: step })) : [{ key, other }]);
  }
  // Of steps that say about the same the two nearest to each other.
  for (const entry of byKey.values()) if (varies(entry) && !(entry.numeric && GROWS.test(spaced(entry.key)))) {
    const steps = readAt.get(entry.key)!;
    for (let far = 1; far < steps.length; far++) for (let at = 0; at + far < steps.length; at++) compared.push({ key: entry.key, since: steps[at], at: steps[at + far], ...(entry.numeric ? {} : { text: true as const }) });
  }
  compared.splice(MOST_COMPARED);
  const errors = errorsAmong(compared.length * (count + 1) * 40), found: Found[] = [], slower: Found[] = [];
  for (const item of compared) {
    yield;
    const pairs = pairsOf(some, item, said.get(item.key)!, said.get(item.other ?? item.key)!), { before, now, from } = pairs;
    let both = 0, differ = 0;
    for (let one = 0; one < size; one++) if (from[one] >= 0) { both++; if (Math.abs(now[one] - before[one]) > closeTo(before[one])) differ++; }
    if (both < 2 * FEWEST || differ < FEWEST / 2 || item.text && (differ > MOSTLY_KEPT * both || changedByStep(some, pairs, item.since!, width))) continue;
    const came = new Uint8Array(size * count);
    for (let one = 0; one < size; one++) if (from[one] >= 0) for (let place = 0; place < count; place++) came[one * count + place] = Number(lastAt[one * count + place] > from[one]);
    const way = count ? yield* wayOf(pairs, item, came, places, errors) : null;
    if (way) found.push({ compared: item, ...way });
    // And whether it takes longer from there on.
    const { took } = tookFrom(some, table, pairs, measure), middle = middleOf(inOrder(took.filter((seconds) => !Number.isNaN(seconds))));
    yield;
    const long = yield* wayOf({ ...pairs, from: from.map((at, one) => Number.isNaN(took[one]) ? -1 : at) }, item, Uint8Array.from(took, (seconds) => Number(seconds > middle)), [0], errors);
    if (long) slower.push({ compared: item, ...long });
  }
  const told = clearest(found, (item, own) => own.cut.place === item.cut.place), long = clearest(slower, () => false);
  if (!told.length && !long.length) return none;
  const whole = stride === 1 ? some : yield* someSlices(over, table), readings: BesideReading[] = [], waits: BesideWait[] = [], least = leastOfWaits(leastGap(table));
  const both = function* ({ compared: item, by, above, cut }: Found): Slices<{ pairs: Pairs; beside: Beside }> {
    const now = stride === 1 ? said.get(item.key)! : yield* saidAt(traces, offsets, whole, byKey.get(item.key)!, item.text === true), other = item.other === undefined ? now : stride === 1 ? said.get(item.other)! : yield* saidAt(traces, offsets, whole, byKey.get(item.other)!, false);
    return { pairs: pairsOf(whole, item, now, other), beside: { key: item.key, ...(item.other === undefined ? {} : { other: item.other }), ...(item.since === undefined ? {} : { since: item.since }), ...(item.at === undefined ? {} : { at: item.at }), by, above, limit: by === "side" || by === "changed" ? 0 : cut.limit } };
  };
  for (const item of told) {
    const { pairs: { before, now, from }, beside } = yield* both(item), step = asked[item.cut.place], sides = [0, 0], held = [0, 0], those: number[] = [];
    yield* inChunks(whole.cases.length, (low, high) => { for (let one = low; one < high; one++) if (from[one] >= 0) {
      const side = Number(holds(beside, before[one], now[one]));
      let at = from[one] + 1;
      while (at < whole.offsets[one + 1] && whole.steps[at] !== step) at++;
      sides[side]++; held[side] += Number(at < whole.offsets[one + 1]);
      if (side) those.push(whole.cases[one]);
    } });
    if (apart(held[1], sides[1], held[0], sides[0], errors)) readings.push({ beside, step, cases: sides[1], held: held[1], others: sides[0], othersHeld: held[0], ids: Int32Array.from(those), beyond: item.cut.beyond });
  }
  for (const item of long) {
    const { pairs, beside } = yield* both(item), { took, step, other } = tookFrom(whole, table, pairs, measure), sides: number[][] = [[], []], those: number[] = [];
    took.forEach((seconds, one) => { if (Number.isNaN(seconds)) return; const side = Number(holds(beside, pairs.before[one], pairs.now[one])); sides[side].push(seconds); if (side) those.push(whole.cases[one]); });
    const [othersMedian, median] = sides.map((own) => middleOf(inOrder(Float64Array.from(own)))), mean = (own: readonly number[]) => own.reduce((sum, seconds) => sum + seconds, 0) / own.length;
    // That whole cases take longer is what the further step they go through takes, where that is told.
    if (Math.min(sides[0].length, sides[1].length) < FEWEST || median < LONGER * othersMedian || median - othersMedian < least(median, othersMedian) || step === null && readings.some((own) => own.beside.key === beside.key && own.beside.other === beside.other)) continue;
    waits.push({ beside, step, other, times: sides[1].length, median, others: sides[0].length, othersMedian, lost: (mean(sides[1]) - mean(sides[0])) * sides[1].length, ids: Int32Array.from(those) });
  }
  return { readings, waits };
}

interface Found { compared: Compared; by: Beside["by"]; above: boolean; cut: Cut; }
/** By which of the ways two numbers can differ the cases come to one of the steps, or not (`came`: a row of them for each case); null where by none, or where one of the numbers says it by itself. */
function* wayOf(pairs: Pairs, item: Compared, came: Uint8Array, places: ArrayLike<number>, errors: number): Slices<Pick<Found, "by" | "above" | "cut"> | null> {
  const { before, now, from } = pairs, count = places.length, cut = (values: Float64Array, positive: boolean) => cutOf(values, came, count, places, errors, positive);
  const of = (value: (before: number, now: number) => number) => { const own = new Float64Array(from.length); for (let one = 0; one < own.length; one++) own[one] = from[one] < 0 ? NaN : value(before[one], now[one]); return own; };
  const ways: Pick<Found, "by" | "above" | "cut">[] = [], add = (by: Beside["by"], above: boolean, values: Float64Array) => { const own = cut(values, true); if (own) ways.push({ by, above, cut: own }); };
  if (item.text) add("changed", true, of((was, is) => Number(was !== is)));
  else {
    const sorted = before.filter((_, one) => from[one] >= 0).sort(), wide = sorted[0] > 0 && sorted[Math.floor(0.9 * (sorted.length - 1))] >= WIDE * sorted[Math.floor(0.1 * (sorted.length - 1))];
    for (const above of [true, false]) {
      const gap = (was: number, is: number) => { const by = above ? is - was : was - is; return Math.abs(by) <= closeTo(was) ? 0 : by; };
      add("side", above, of((was, is) => Number(gap(was, is) > 0)));
      const amounts = () => add("amount", above, of((was, is) => even(gap(was, is)))), shares = () => { if (sorted[0] > 0) add("share", above, of((was, is) => even(100 * gap(was, is) / was))); };
      if (wide) { shares(); amounts(); } else { amounts(); shares(); }
      yield;
    }
  }
  if (!ways.length) return null;
  const most = Math.max(...ways.map(({ cut: { beyond } }) => beyond)), near = ways.filter(({ by, cut: { beyond } }) => beyond >= (by === "side" ? SIMPLER : NEARLY) * most), way = near.find(({ cut: { more } }) => more) ?? near[0];
  // Nothing is said of two numbers that one of them says by itself: that a high temperature is turned down, however low it was before.
  const alone = item.text ? oneTextSays(pairs, came, count, way.cut, errors) : [before, now].some((own) => [1, -1].some((sign) => { const single = cut(of((was, is) => sign * (own === now ? is : was)), false); return single !== null && single.beyond >= SIMPLER * way.cut.beyond; }));
  return alone ? null : way;
}

/** Of a column, and of steps that are the `same`, the clearest. Where others are hardly less clear, one that says when it happens, not when it does not; then one without a limit; then the nearest steps, looked at first. */
function clearest(found: readonly Found[], same: (one: Found, other: Found) => boolean): Found[] {
  const told: Found[] = [], keysOf = ({ compared: { key, other } }: Found) => [key, other ?? key];
  for (const item of [...found].sort((a, b) => b.cut.beyond - a.cut.beyond)) {
    if (told.length >= TOLD || told.some((own) => same(own, item) || keysOf(own).some((key) => keysOf(item).includes(key)))) continue;
    const near = found.filter((own) => own.cut.place === item.cut.place && own.cut.beyond >= SIMPLER * item.cut.beyond && keysOf(own).join("\n") === keysOf(item).join("\n")), rank = ({ by, cut: { more } }: Found) => (more ? 0 : 2) + Number(by !== "side" && by !== "changed");
    told.push(near.sort((a, b) => rank(a) - rank(b))[0]);
  }
  return told;
}

/** How long it takes from the event at which both numbers are known to the step most cases go on to (NaN for the others), or all of the case where they are known from its first event on. */
function tookFrom({ cases, offsets, steps }: Some, { offsets: all, ends, starts, names }: LogCases["table"], { from }: Pairs, measure: SpanMeasure): { took: Float64Array; step: number | null; other: number | null } {
  const begun = (at: number): number => starts && starts[at] <= ends[at] ? starts[at] : ends[at], took = new Float64Array(cases.length).fill(NaN), next = new Int32Array(names.length), own = new Int32Array(names.length);
  let both = 0, first = 0;
  for (let one = 0; one < cases.length; one++) if (from[one] >= 0) { both++; if (from[one] === offsets[one]) first++; own[steps[from[one]]]++; if (from[one] + 1 < offsets[one + 1]) next[steps[from[one] + 1]]++; }
  const whole = first >= MOSTLY * both, other = next.indexOf(Math.max(...next)), step = own.indexOf(Math.max(...own));
  for (let one = 0; one < cases.length; one++) if (from[one] >= 0) {
    const start = all[cases[one]], at = start + from[one] - offsets[one], end = all[cases[one] + 1] - 1;
    if (whole ? end > start : at < end && steps[from[one]] === step && steps[from[one] + 1] === other && begun(at + 1) >= ends[at]) { const seconds = whole ? measure(begun(start), ends[end]) : measure(ends[at], begun(at + 1)); if (seconds >= 0) took[one] = seconds; }
  }
  return { took, step: whole ? null : step, other: whole ? null : other };
}

/** Whether two columns say the same amount of the thing: they go up and down together, and neither is many times the other. */
function sameAmount(one: Float64Array, two: Float64Array, { cases, offsets }: Some): boolean {
  const a: number[] = [], b: number[] = [];
  for (let index = 0; index < cases.length; index++) {
    let first = NaN, second = NaN;
    for (let at = offsets[index]; at < offsets[index + 1]; at++) { if (!Number.isNaN(one[at])) first = one[at]; if (!Number.isNaN(two[at])) second = two[at]; }
    if (!Number.isNaN(first) && !Number.isNaN(second)) { a.push(first); b.push(second); }
  }
  if (a.length < 2 * FEWEST) return false;
  // Of amounts a few large ones would make up all of it.
  const logs = [a, b].every((own) => own.every((value) => value > 0)), [x, y] = [a, b].map((own) => logs ? own.map(Math.log) : own), mean = (own: readonly number[]) => own.reduce((sum, value) => sum + value, 0) / own.length, [atX, atY] = [mean(x), mean(y)];
  let both = 0, ofX = 0, ofY = 0;
  for (let index = 0; index < x.length; index++) { both += (x[index] - atX) * (y[index] - atY); ofX += (x[index] - atX) ** 2; ofY += (y[index] - atY) ** 2; }
  if (!(both / Math.sqrt(ofX * ofY) >= TOGETHER)) return false;
  return logs ? Math.abs(atX - atY) <= Math.log(TIMES_OTHER) : Math.abs(atX - atY) <= 2 * Math.sqrt(Math.max(ofX, ofY) / x.length);
}
/** Whether a column is what two others lie apart, in nearly all cases that have the three. */
function isGapOf(gap: Float64Array, one: Float64Array, two: Float64Array, { cases, offsets }: Some): boolean {
  let all = 0, as = 0;
  for (let index = 0; index < cases.length; index++) {
    const [apart, first, second] = [gap, one, two].map((own) => { let last = NaN; for (let at = offsets[index]; at < offsets[index + 1]; at++) if (!Number.isNaN(own[at])) last = own[at]; return last; });
    if (Number.isNaN(apart + first + second) || first === second) continue;
    all++; if (Math.abs(Math.abs(first - second) - Math.abs(apart)) <= 0.01 * Math.abs(first - second)) as++;
  }
  return all >= FEWEST && as >= MOSTLY * all;
}
/** Whether it is another text only where the cases went through some step between the two that others do without: who puts a call through sends it to another queue. */
function changedByStep({ offsets, steps }: Some, { before, now, from }: Pairs, since: number, width: number): boolean {
  const gone = new Int32Array(width), changed = new Int32Array(width), seen = new Int32Array(width).fill(-1);
  let both = 0, all = 0;
  for (let one = 0; one < from.length; one++) if (from[one] >= 0) {
    const other = Number(before[one] !== now[one]);
    both++; all += other;
    let at = offsets[one];
    while (steps[at] !== since) at++;
    for (at++; at < from[one]; at++) if (seen[steps[at]] !== one) { seen[steps[at]] = one; gone[steps[at]]++; changed[steps[at]] += other; }
  }
  return gone.some((cases, step) => cases <= USUAL * both && changed[step] >= BY_STEP * all);
}
/** Whether the first of two columns is known later than the second in most cases. */
function laterOf(one: Float64Array, two: Float64Array, { cases, offsets }: Some): boolean {
  const firstOf = (own: Float64Array, index: number) => { let at = offsets[index]; while (at < offsets[index + 1] && Number.isNaN(own[at])) at++; return at; };
  let later = 0;
  for (let index = 0; index < cases.length; index++) later += Math.sign(firstOf(one, index) - firstOf(two, index));
  return later > 0;
}
/** Whether one text at either step goes with the same about as clearly as that it is another one: "P1" at the later step, whatever it was before. */
function oneTextSays({ before, now, from }: Pairs, came: Uint8Array, count: number, { place, beyond }: Cut, errors: number): boolean {
  let all = 0, does = 0;
  const each = [new Map<number, [number, number]>(), new Map<number, [number, number]>()];
  for (let one = 0; one < from.length; one++) if (from[one] >= 0) {
    const did = came[one * count + place];
    all++; does += did;
    for (const [side, value] of [before[one], now[one]].entries()) { const own = each[side].get(value); if (own) { own[0]++; own[1] += did; } else each[side].set(value, [1, did]); }
  }
  return each.some((texts) => [...texts.values()].some(([cases, held]) => apart(held, cases, does - held, all - cases, errors) >= SIMPLER * beyond));
}

/** `from`: said of the later step already ("From “Rechnung” with …"). "Invoice Amount above PO Amount", "Temp °C 4 or more higher", with where: " at “Unloaded” than at “Loaded”". */
export function besideWords({ key, other, since, at, by, above, limit }: Beside, names: readonly string[], from = false): [string, string] {
  const there = at === undefined || from ? "" : ` at “${names[at]}”`, far = by === "side" || by === "changed" ? "" : `${by === "share" ? fromWords(limit).replace(/[\d.,]+/u, "$&%") : fromWords(limit)} `;
  if (by === "changed") return [`another ${key}`, `${there} than at “${names[since!]}”`];
  return other === undefined ? [`${far ? key : `a ${above ? "higher" : "lower"} ${key}`}${far && ` ${far}${above ? "higher" : "lower"}`}`, `${there} than at “${names[since!]}”`] : [`${key} ${far}${above ? "above" : "below"} ${other}`, there];
}
