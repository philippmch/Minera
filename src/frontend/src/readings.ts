// Round LM-C301: what comes of a reading that went too high, or too low, on the way.
//
// A pallet of vaccines may not get warmer than 8 degrees. Its temperature is written down at each of its steps, so no column of the
// case says how warm it got, and that nearly all the pallets that did are turned down, days and steps later, was nowhere: "30% of the
// cases with Vervoerder “NoordKoel” go through “Afgekeurd”" was all there was, and that is where it happens, not why. So the highest and
// the lowest value a case had before it came to a step are held against whether it does.
import type { AttributeBreakdown } from "./attribute-breakdown";
import { RUNNING } from "./case-target";
import { errorsAmong } from "./chance";
import type { CombinedCause } from "./combined-causes";
import { sharesApart, type ComparisonText } from "./compare";
import { caseStarts, codedColumn } from "./event-codes";
import { cellAt } from "./lean-cases";
import { fromWords, belowWords } from "./number-bands";
import type { LogCases } from "./over-time";
import { shareText } from "./share-words";
import { inChunks, type Slices } from "./slices";
import { limitBetween, numberLimitSlices } from "./step-limits";
import { type Beside, type BesideReading, besideWords, casesWith, isShort } from "./two-numbers";
import type { Trace } from "./types";

/** `held` of the `cases` that had a value of `key` beyond `from` (`above`: that much or more, else less) before it come to `step`, `othersHeld` of the `others`. `at`: the step nearly all such values are of. `ids`: the cases, by their places. */
export interface Reading { key: string; from: number; above: boolean; at?: number; step: number; cases: number; held: number; others: number; othersHeld: number; ids: Int32Array; /** Round LM-C345: not the number itself, but how far it is from another one. */ beside?: Beside; }

/** Columns, and steps, looked at; findings told. */
const MOST_COLUMNS = 6, MOST_STEPS = 16, TOLD = 2;
/** Different numbers a column of readings has at least, and the ends looked at of it. */
const FEWEST_NUMBERS = 10, CUTS = 400;
/** Cases on either side; the share that comes to the step beyond the limit, and how many times that of the others it is. */
const FEWEST = 30, MANY = 0.3, TIMES = 4;
/** The part of the cases a step may come to for it to be something that comes of them. */
const USUAL = 0.6;
/** Where the difference is this near to its largest, the roundest number is the limit. */
const NEARLY = 0.97;
/** The part of the values beyond the limit that must be of one step for it to be named. */
const ONE_STEP = 0.9;
/** What must be left of a difference among cases with about as many readings (2, 4, 8 …) before the step: who has more of them has a higher one as well. */
const LEFT = 0.5;
/** What a number is that is no reading: which one of several, how often, how long, or when. */
const NO_READING = /(^|[^\p{L}])(id|no|nr|num|number|nummer|numero|code|seq|sequence|index|line|row|pos|position|version|attempts?|round|runde|year|month|day|week|hour|jahr|monat|tag|woche|minutes?|mins?|seconds?|secs?|hours?|hrs?|days?|minuten|stunden|tage|dauer|duration|durée|duración|elapsed|zip|postal|plz|phone|total|cumulative|sum|summe|gesamt|balance|saldo|progress|percent complete|remaining|rest)([^\p{L}]|$)/iu;
const spaced = (key: string): string => key.replace(/(\p{Ll})(\p{Lu})/gu, "$1 $2").replace(/_+/gu, " ");

/** Whether a column has a number at single steps that says how much, `fewest` different ones at least. */
export const readsNumbers = (entry: AttributeBreakdown, fewest = FEWEST_NUMBERS): boolean => entry.level === "event" && !entry.perCase && entry.numeric && !entry.restates && !entry.dates && !entry.list && entry.distinct >= fewest && !NO_READING.test(spaced(entry.key));
/** The number of each event in a column, NaN without one. */
export function* numbersReadSlices(traces: readonly Trace[], offsets: ArrayLike<number>, key: string): Slices<Float64Array> {
  const size = traces.length, numbers = new Float64Array(offsets[size]).fill(NaN), coded = codedColumn(traces, key), read = (text: string | null | undefined) => text && text.trim() !== "" ? Number(text) : NaN, known = coded && Float64Array.from([null, ...coded.texts], read);
  yield* inChunks(size, (from, to) => { for (let index = from; index < to; index++) {
    if (known) { for (let at = offsets[index]; at < offsets[index + 1]; at++) numbers[at] = known[coded!.codes[at]]; continue; }
    const { events } = traces[index];
    for (let at = 0; at < events.length; at++) numbers[offsets[index] + at] = read(cellAt(events[at], key));
  } });
  return numbers;
}

/** How much clearer than one number by itself two held against each other must be. */
const CLEARER = 1.1;
export function* readingSlices(traces: readonly Trace[], cases: Pick<LogCases, "table" | "running">, breakdowns: readonly AttributeBreakdown[], beside: readonly BesideReading[] = []): Slices<Reading[]> {
  if (cases.table.ids.length < 2 * FEWEST || caseStarts(traces)[cases.table.ids.length] !== cases.table.offsets[cases.table.ids.length]) return [];
  const single = yield* singleReadingSlices(traces, cases, breakdowns), about = (item: Reading, { beside: { key, other } }: BesideReading) => item.key === key || item.key === other;
  // Round LM-C346: of a column told of in two ways (its value at two steps, how often it changes) the clearer one.
  const keysOf = ({ beside: { key, other } }: BesideReading) => [key, other ?? key];
  // That it changed at all says less than at which step it was another one.
  const clearness = ({ beside: { by, limit }, beyond }: BesideReading) => by === "back" || by === "times" && limit < 2 ? beyond / CLEARER : beyond, clearer = beside.filter((two) => !single.some((item) => about(item, two) && two.beyond < CLEARER * item.beyond)).sort((a, b) => clearness(b) - clearness(a)).filter((two, at, all) => !all.slice(0, at).some((other) => keysOf(other).some((key) => keysOf(two).includes(key))));
  return [...single.filter((item) => !clearer.some((two) => about(item, two))), ...clearer.map((item) => ({ ...item, key: item.beside.key, from: item.beside.limit, above: item.beside.above }))]
    .sort((a, b) => b.beyond - a.beyond).slice(0, TOLD).map(({ beyond: _, ...item }) => item);
}

function* singleReadingSlices(traces: readonly Trace[], { table, running }: Pick<LogCases, "table" | "running">, breakdowns: readonly AttributeBreakdown[]): Slices<(Reading & { beyond: number })[]> {
  const { names, offsets, steps } = table, size = table.ids.length, width = names.length, columns = breakdowns.filter((entry) => readsNumbers(entry)).slice(0, MOST_COLUMNS);
  if (size < 2 * FEWEST || !columns.length || caseStarts(traces)[size] !== offsets[size]) return [];
  // The steps some cases come to, and how far along these are.
  const seen = new Int32Array(width).fill(-1), through = new Int32Array(width), places = new Float64Array(width);
  let finished = 0;
  yield* inChunks(size, (from, to) => { for (let index = from; index < to; index++) if (running[index] !== RUNNING && offsets[index] < offsets[index + 1]) {
    finished++;
    for (let at = offsets[index]; at < offsets[index + 1]; at++) if (seen[steps[at]] !== index) { seen[steps[at]] = index; through[steps[at]]++; places[steps[at]] += at - offsets[index]; }
  } });
  const asked = names.map((_, step) => step).filter((step) => through[step] >= FEWEST && through[step] <= USUAL * finished).sort((a, b) => through[b] - through[a]).slice(0, MOST_STEPS);
  if (!asked.length) return [];
  const placeOf = new Int32Array(width).fill(-1), count = asked.length, errors = errorsAmong(columns.length * count * 40), found: (Reading & { beyond: number })[] = [];
  asked.forEach((step, at) => { placeOf[step] = at; });
  for (const { key } of columns) {
    const numbers = yield* numbersReadSlices(traces, offsets, key);
    const every = Math.max(1, Math.floor(numbers.length / 200_000)), sorted = numbers.filter((value, at) => at % every === 0 && !Number.isNaN(value)).sort();
    if (!sorted.length) continue;
    // `cuts[k]`: the smallest value of the range k + 1; what is smaller than the first one is in range 0.
    const cuts = [...new Set(Array.from({ length: Math.min(sorted.length, 20 * CUTS) }, (_, at) => sorted[Math.floor(at * sorted.length / Math.min(sorted.length, 20 * CUTS))]))], kept = cuts.length > CUTS ? cuts.filter((_, at) => at % Math.ceil(cuts.length / CUTS) === 0) : cuts, bins = kept.length + 1;
    const binOf = (value: number): number => { let low = 0, high = kept.length; while (low < high) { const middle = (low + high) >> 1; if (kept[middle] <= value) low = middle + 1; else high = middle; } return low; };
    // Each case's highest and lowest value before it came to each step (or of all it had, where it did not), and how many there were.
    const most = new Int16Array(size * count).fill(-1), least = new Int16Array(size * count).fill(-1), times = new Uint8Array(size * count), came = new Uint8Array(size * count);
    yield* inChunks(size, (from, to) => { for (let index = from; index < to; index++) if (running[index] !== RUNNING) {
      let high = -1, low = -1, had = 0;
      const row = index * count, put = (place: number) => { most[place] = high; least[place] = low; times[place] = Math.min(255, had); };
      for (let at = offsets[index]; at < offsets[index + 1]; at++) {
        const place = placeOf[steps[at]];
        if (place >= 0 && !came[row + place]) { came[row + place] = 1; put(row + place); }
        if (Number.isNaN(numbers[at])) continue;
        const bin = binOf(numbers[at]);
        if (bin > high) high = bin;
        if (low < 0 || bin < low) low = bin;
        had++;
      }
      for (let place = 0; place < count; place++) if (!came[row + place]) put(row + place);
    } });
    let best: { above: boolean; bin: number; until: number; place: number; beyond: number } | null = null;
    for (let place = 0; place < count; place++) for (const [above, of] of [[true, most], [false, least]] as const) {
      yield;
      const all = new Float64Array(bins), held = new Float64Array(bins);
      for (let index = 0, at = place; index < size; index++, at += count) if (of[at] >= 0) { all[of[at]]++; held[of[at]] += came[at]; }
      const cases = all.reduce((sum, own) => sum + own, 0), does = held.reduce((sum, own) => sum + own, 0), scores = new Float64Array(bins);
      if (does < FEWEST) continue;
      let own = 0, ownHeld = 0, top = 0;
      // Beyond the limit: the ranges from `bin` up, or those below it.
      for (let turn = 1; turn < bins; turn++) {
        const added = above ? bins - turn : turn - 1, bin = above ? added : turn;
        own += all[added]; ownHeld += held[added];
        const others = cases - own, othersHeld = does - ownHeld, share = ownHeld / own, beside = othersHeld / others;
        if (own < FEWEST || others < FEWEST || share < MANY || share < TIMES * beside || !sharesApart(ownHeld, own, othersHeld, others, errors)) continue;
        const middle = does / cases;
        scores[bin] = (share - beside) / Math.sqrt(middle * (1 - middle) * (1 / own + 1 / others));
        if (scores[bin] > scores[top]) top = bin;
      }
      if (!top) continue;
      // Of steps that say the same the first one is told: what is turned down is destroyed after that.
      const beyond = scores[top], earlier = best !== null && places[asked[place]] / through[asked[place]] < places[asked[best.place]] / through[asked[best.place]];
      if (best && (earlier ? beyond < NEARLY * best.beyond : beyond * NEARLY <= best.beyond)) continue;
      let first = top, last = top;
      while (first > 1 && scores[first - 1] >= NEARLY * beyond) first--;
      while (last < bins - 1 && scores[last + 1] >= NEARLY * beyond) last++;
      best = { above, bin: first, until: last, place, beyond };
    }
    if (!best) continue;
    const { above, place, beyond } = best, whole = kept.every(Number.isInteger), from = limitBetween(best.bin > 1 ? kept[best.bin - 2] : sorted[0] - 1, kept[best.until - 1], whole), step = asked[place], isBeyond = (value: number) => above ? value >= from : value < from;
    const side = new Int8Array(size).fill(-1), where = new Int32Array(width), cells = new Map<number, [number, number, number, number]>();
    yield* inChunks(size, (low, high) => { for (let index = low; index < high; index++) if (running[index] !== RUNNING) {
      for (let at = offsets[index]; at < offsets[index + 1] && steps[at] !== step; at++) if (!Number.isNaN(numbers[at])) { if (isBeyond(numbers[at])) { side[index] = 1; where[steps[at]]++; } else if (side[index] < 0) side[index] = 0; }
      if (side[index] < 0) continue;
      const had = Math.round(Math.log2(times[index * count + place])), cell = cells.get(had) ?? [0, 0, 0, 0];
      cell[side[index]]++; cell[2 + side[index]] += came[index * count + place];
      cells.set(had, cell);
    } });
    const sums = [...cells.values()].reduce((all, own): [number, number, number, number] => [all[0] + own[0], all[1] + own[1], all[2] + own[2], all[3] + own[3]], [0, 0, 0, 0]), [others, cases, othersHeld, held] = sums, gap = held / cases - othersHeld / others;
    if (cases < FEWEST || others < FEWEST || !sharesApart(held, cases, othersHeld, others, errors) || held < MANY * cases || held * others < TIMES * othersHeld * cases) continue;
    let weight = 0, left = 0;
    for (const [rest, own, restHeld, ownHeld] of cells.values()) if (rest && own) { const weighs = rest * own / (rest + own); weight += weighs; left += weighs * (ownHeld / own - restHeld / rest); }
    if (!weight || left / weight < LEFT * gap) continue;
    const beyondAll = where.reduce((sum, times) => sum + times, 0), at = where.findIndex((times) => times >= ONE_STEP * beyondAll);
    found.push({ key, from, above, ...(at < 0 ? {} : { at }), step, cases, held, others, othersHeld, ids: Int32Array.from(side.keys()).filter((index) => side[index] === 1), beyond });
  }
  // Round LM-C344: and what was read at one step alone, where that says it more clearly than the highest or lowest of all.
  for (const { key } of columns) {
    const single = yield* atOneStepSlices(yield* numbersReadSlices(traces, offsets, key), table, running, asked, errors), whole = found.findIndex((item) => item.key === key);
    if (!single || whole >= 0 && found[whole].beyond >= NEARLY * single.beyond) continue;
    if (whole >= 0) found.splice(whole, 1);
    found.push({ key, ...single });
  }
  return found.sort((a, b) => b.beyond - a.beyond).slice(0, TOLD);
}

/** Steps a number is read at that are looked at, cases looked at for the limit, and how many times as often the cases beyond it must come to the step later, and in what part. */
const READ_AT = 12, SAMPLED = 20_000, AT_ONE_TIMES = 2.5, AT_ONE_MANY = 0.15;
/**
 * Round LM-C344: cheese turned at a humidity under 80% is downgraded in 38% of the cases, 7% of the others: three weeks and three readings later, so that
 * neither the lowest of all its readings nor what came next said it.
 */
function* atOneStepSlices(numbers: Float64Array, { offsets, steps, names, ids }: LogCases["table"], running: Uint8Array, asked: readonly number[], errors: number): Slices<Omit<Reading, "key"> & { beyond: number } | null> {
  const size = ids.length, width = names.length, readings = new Int32Array(width), seen = new Int32Array(width).fill(-1);
  yield* inChunks(size, (from, to) => { for (let index = from; index < to; index++) if (running[index] !== RUNNING) for (let at = offsets[index]; at < offsets[index + 1]; at++) if (!Number.isNaN(numbers[at]) && seen[steps[at]] !== index) { seen[steps[at]] = index; readings[steps[at]]++; } });
  const readAt = names.map((_, step) => step).filter((step) => readings[step] >= 2 * FEWEST).sort((a, b) => readings[b] - readings[a]).slice(0, READ_AT), placeOf = new Map(asked.map((step, place) => [step, place])), all = asked.length;
  let best: Omit<Reading, "key"> & { beyond: number } | null = null;
  for (const at of readAt) {
    // Each case's first number there, and which of the steps it comes to after it.
    const cases = new Int32Array(readings[at]), values = new Float64Array(readings[at]), came = new Uint8Array(readings[at] * all);
    let many = 0;
    yield* inChunks(size, (from, to) => { for (let index = from; index < to; index++) if (running[index] !== RUNNING) {
      let event = offsets[index];
      while (event < offsets[index + 1] && (steps[event] !== at || Number.isNaN(numbers[event]))) event++;
      if (event === offsets[index + 1]) continue;
      cases[many] = index; values[many] = numbers[event];
      for (event++; event < offsets[index + 1]; event++) { const place = placeOf.get(steps[event]); if (place !== undefined && steps[event] !== at) came[many * all + place] = 1; }
      many++;
    } });
    const stride = Math.ceil(many / SAMPLED), sampled = Array.from({ length: Math.ceil(many / stride) }, (_, one) => one * stride), starts = new Int32Array(sampled.length + 1), did: number[] = [];
    sampled.forEach((one, place) => { did.push(0); for (let step = 0; step < all; step++) if (came[one * all + step]) did.push(step + 1); starts[place + 1] = did.length; });
    const { limits, jump, until } = yield* numberLimitSlices({ starts, steps: Int32Array.from(did), width: all + 1, times: new Float64Array(did.length) }, (place) => String(values[sampled[place]])), from = limits.length ? limits[0].from : jump;
    if (from === null || until !== undefined) continue;
    const times = [0, 0], held = [new Float64Array(all), new Float64Array(all)];
    for (let one = 0; one < many; one++) { const side = Number(values[one] >= from); times[side]++; for (let step = 0; step < all; step++) held[side][step] += came[one * all + step]; }
    if (Math.min(...times) < FEWEST) continue;
    for (let place = 0; place < all; place++) for (const side of [0, 1] as const) {
      const [own, others] = [times[side], times[1 - side]], [ownHeld, othersHeld] = [held[side][place], held[1 - side][place]], share = ownHeld / own, beside = othersHeld / others, middle = (ownHeld + othersHeld) / many;
      if (share < AT_ONE_MANY || share < AT_ONE_TIMES * beside || !sharesApart(ownHeld, own, othersHeld, others, errors)) continue;
      const beyond = (share - beside) / Math.sqrt(middle * (1 - middle) * (1 / own + 1 / others));
      if (beyond <= (best?.beyond ?? 0)) continue;
      best = { from, above: side === 1, at, step: asked[place], cases: own, held: ownHeld, others, othersHeld, ids: cases.subarray(0, many).filter((_, one) => values[one] >= from === (side === 1)), beyond };
    }
  }
  return best;
}

const readingWords = ({ key, from, above, at, beside }: Reading, names: readonly string[]): [string, string] => {
  if (beside) return besideWords(beside, names);
  const words = above ? fromWords(from) : belowWords(from);
  return [`${key} ${/^\D/u.test(words) && !/^-/u.test(words) ? "" : "of "}${words}`, at === undefined ? " at some step" : ` at “${names[at]}”`];
};
export const readingCases = (item: Reading, names: readonly string[]): string => `cases ${casesWith(item.beside)}${readingWords(item, names).join("")}`;

/** "59% of the cases with Max. temp (°C) of 8 or more at some step go on to “Afgekeurd”, none of the others." */
export const readingSentence = (item: Reading, names: readonly string[]): ComparisonText[] => {
  const [words, where] = readingWords(item, names), { held, cases, others, othersHeld, step } = item;
  return [`${shareText(held, cases)} of the cases ${casesWith(item.beside)}`, { b: words }, `${where} go on to “${names[step]}”, ${othersHeld ? shareText(othersHeld, others) : "none"} of the others.`];
};

/** Round LM-C345: whether what comes of one value of a column is said by how far it is from another one: "6% of the cases with Priority “P4” on “Assigned” go through “Escalated”" beside those whose priority was changed. */
export const saidBeside = (readings: readonly Reading[]): ((key: string, step: number | undefined) => boolean) => {
  const besides = readings.filter(({ beside }) => beside);
  return (key, step) => besides.some((item) => item.step === step && (item.key === key || item.beside!.other === key));
};
/** Round LM-C346: the dates held against another one, or against the day the case began, of which something is told: of the month they lie in nothing is. */
export const datesTold = (items: readonly { beside?: Beside }[], /** Round LM-C347: nor of the year of birth where a column says the age. */ also: readonly string[] = []): ReadonlySet<string> => new Set([...also, ...items.flatMap(({ beside }) => beside?.unit ? [beside.key, ...(beside.other === undefined ? [] : [beside.other])] : [])]);
/** What a list of them is about: numbers read at the steps; round LM-C346: or how two dates lie, or how often a value changes. */
export function readingsHeading(items: readonly { beside?: Beside }[]): string {
  const dates = items.some(({ beside }) => beside?.unit), often = items.some(({ beside }) => beside?.done !== undefined), changes = items.some(({ beside }) => beside?.done === undefined && (beside?.by === "times" || beside?.by === "back")), numbers = items.some(({ beside }) => !beside?.unit && beside?.by !== "times" && beside?.by !== "back" && beside?.by !== "again"), again = items.find(({ beside }) => beside?.by === "again")?.beside;
  const timed = items.some(({ beside }) => beside?.when !== undefined || isShort(beside?.unit)), parts = [...numbers ? ["a number read at a step"] : [], ...dates ? [timed ? "how the dates and times of a case lie" : "how the dates of a case lie"] : [], ...changes ? ["how often a value changes"] : [], ...often ? ["how often a step is done"] : [], ...again ? [`what came before with the same ${again.key}`] : []];
  return parts.length > 1 ? `${parts.slice(0, -1).join(", ")} or ${parts.at(-1)}` : parts[0] ?? "";
}
/** What goes with one value on a step alone, without that. */
export const withoutBesideCauses = (combined: readonly CombinedCause[], said: ReturnType<typeof saidBeside>): CombinedCause[] => combined.filter(({ causes: [cause, other], comes }) => other || !comes || cause.kind !== "on" || !said(cause.key, comes.step));
