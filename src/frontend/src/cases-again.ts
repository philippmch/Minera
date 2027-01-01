// Round LM-C348: a case of somebody, or something, that had one before.
//
// A customer who writes again within two weeks of the last ticket is passed on to the manager in 45% of the cases, the others in 5%; a patient back
// within a month of leaving stays twice as long; a machine is replaced at its third fault; an order placed while another one is open is a duplicate.
// Every case was looked at by itself, and a column of customers had "too many different values to break the cases down by". Here the cases of each
// customer are put in the order they began, and each is held against the one before it.
import { type AttributeBreakdown, type SpanMeasure } from "./attribute-breakdown";
import { errorsAmong } from "./chance";
import { codedColumn } from "./event-codes";
import { cellAt } from "./lean-cases";
import { lastWasSlices, MOST_ASKED, saidByOwnSlices, type LastWas } from "./last-case";
import { leastGap, leastOfWaits } from "./least-gap";
import type { LogCases } from "./over-time";
import { inChunks, type Slices } from "./slices";
import { inOrder } from "./sorted";
import { middleOf } from "./timing-overview";
import { apart, comeTo, cutOf, overOf, someSlices, tookFrom, usualWaits, type Beside, type BesideReading, type BesideWait, type Cut, type DateUnit, type Pairs } from "./two-numbers";
import type { Trace } from "./types";
import { saysWhose } from "./whose-cases";

/** Columns looked at. */
const MOST_COLUMNS = 4;
/** Cases on either side. */
const FEWEST = 30;
/** Days since an earlier case for one that has none. */
const NEVER = 1e9;
/** Rounder limits, where they part the cases about as well. */
const ROUNDER: Partial<Record<DateUnit, readonly number[]>> = { day: [365, 180, 90, 60, 30, 14, 7], hour: [48, 24, 12, 6], minute: [60, 30, 15, 10, 5] };
/** Round LM-C350: and of how long something took. */
const LENGTHS: Partial<Record<DateUnit, readonly number[]>> = { day: [365, 180, 90, 60, 30, 20, 14, 10, 7, 5, 3], hour: [48, 24, 12, 8, 6, 4, 3, 2], minute: [60, 45, 30, 20, 15, 10, 5] };
const UNIT_MS: Partial<Record<DateUnit, number>> = { day: 86_400_000, hour: 3_600_000, minute: 60_000 };
/** What is left of a difference among cases of about the same time, and without the one customer most of them are of. */
const PERIODS = 8, LEFT = 0.5, MOST_OF_ONE = 1 / 3;
/** Round LM-C350: and how many times what it is off by chance: of a log in which ever more is complained of half of the difference was left by luck. */
const SURE = 4;
/** How many times as long it takes, and how much clearer one way to say it must be than another that comes first. */
const LONGER = 1.5, FIRST = { open: 1.05, ended: 1.03, began: 1, nth: 1, step: 1, value: 0.97, took: 0.95, streak: 0.95 } as const;
/** Where the last one came to two steps that say about the same, the one it came to first; and what comes of a case likewise. */
const NEARLY = 0.97, SIMPLER = 0.9;

type AgainBy = NonNullable<Beside["again"]>["by"];

/** Of each case, by its place in the log, the earlier ones with the same value of a column. As the server works out a column of it (numbers_of_others in log_filter.cpp). */
export interface Earlier {
  /** Which value it has, by its place in `values`; -1 for none. */
  of: Int32Array;
  values: readonly string[];
  /** The how-manieth with it, 1 the first; 0 without a value, or a time. */
  nth: Int32Array;
  /** From when the last one ended, or began, to when this one begins (ms): 0 while one is still to end, NaN for the first. */
  ended: Float64Array;
  began: Float64Array;
  /** Round LM-C350: how long the last one took (ms); NaN for the first, and where it still goes on when this one begins. */
  took: Float64Array;
  /** How many of them are still to have their last step then. */
  open: Int32Array;
  /** When each began. */
  starts: Float64Array;
  /** Round LM-C349: the last one that began before it, by its place in the whole log, whichever cases are shown; -1 for the first. */
  last: Int32Array;
}

/** The smallest of some numbers first. */
class Heap {
  private readonly held: number[] = [];
  get size(): number { return this.held.length; }
  get top(): number { return this.held[0]; }
  push(value: number): void {
    const { held } = this;
    let at = held.push(value) - 1;
    while (at > 0) { const above = (at - 1) >> 1; if (held[above] <= value) break; held[at] = held[above]; at = above; }
    held[at] = value;
  }
  pop(): void {
    const { held } = this, value = held.pop()!;
    if (!held.length) return;
    let at = 0;
    for (;;) { let below = 2 * at + 1; if (below >= held.length) break; if (below + 1 < held.length && held[below + 1] < held[below]) below++; if (held[below] >= value) break; held[at] = held[below]; at = below; }
    held[at] = value;
  }
}

// Under a filter the case before may be one that is left out: what was found of the whole log holds then, as it does for a column of the reader's own.
let log: { id: string | undefined; part: boolean } = { id: undefined, part: false };
const known: { id: string | undefined; ids: readonly string[]; places: Map<string, number> | null; columns: Map<string, Earlier>; lasts: Map<string, LastWas> } = { id: undefined, ids: [], places: null, columns: new Map(), lasts: new Map() };
/** The open log, and whether only a part of its cases is shown. */
export function showCasesOf(id: string | undefined, part: boolean): void { if (id !== log.id || part !== log.part) log = { id, part }; }
/** Round LM-C350: whether only a part of the cases is there and the others were never seen: the earlier cases of a customer may be among them. */
export const earlierUnseen = (): boolean => log.part && known.id !== log.id;

/** Null where the log was never seen without its filters. */
export function* earlierSlices(traces: readonly Trace[], table: LogCases["table"], entry: Pick<AttributeBreakdown, "key" | "level">): Slices<Earlier | null> {
  const { id, part } = log, name = `${entry.level}:${entry.key}`;
  if (!part) {
    const found = yield* ofWholeLog(traces, table, entry);
    if (id !== undefined) { if (known.id !== id) { known.id = id; known.columns.clear(); known.lasts.clear(); } if (known.ids !== table.ids) { known.ids = table.ids; known.places = null; } known.columns.set(name, found); }
    return found;
  }
  const whole = known.id === id ? known.columns.get(name) : undefined;
  if (!whole || whole.of.length !== known.ids.length) return null;
  const from = yield* placesInWhole(table);
  if (!from) return null;
  const numbers = (of: Float64Array) => Float64Array.from(from, (place) => of[place]), counts = (of: Int32Array) => Int32Array.from(from, (place) => of[place]);
  return { of: counts(whole.of), values: whole.values, nth: counts(whole.nth), ended: numbers(whole.ended), began: numbers(whole.began), took: numbers(whole.took), open: counts(whole.open), starts: numbers(whole.starts), last: counts(whole.last) };
}
/** The places of the cases shown in the whole log; null where one of them was not in it. */
function* placesInWhole({ ids }: LogCases["table"]): Slices<Int32Array | null> {
  const places = known.places ??= new Map(known.ids.map((own, place) => [own, place] as const)), from = Int32Array.from(ids, (own) => places.get(own) ?? -1);
  yield;
  return from.includes(-1) ? null : from;
}
/** Round LM-C349: and what the last one was like, of the whole log as well. */
function* lastSlices(traces: readonly Trace[], table: LogCases["table"], earlier: Earlier, entry: AttributeBreakdown, breakdowns: readonly AttributeBreakdown[]): Slices<LastWas | null> {
  const { id, part } = log, name = `${entry.level}:${entry.key}`;
  if (!part) {
    const found = yield* lastWasSlices(traces, table, earlier, entry, breakdowns);
    if (id !== undefined && known.id === id) known.lasts.set(name, found);
    return found;
  }
  const whole = known.id === id ? known.lasts.get(name) : undefined, from = whole && (yield* placesInWhole(table));
  return whole && from ? { ...whole, was: Uint32Array.from(from, (place) => whole.was[place]), both: Uint32Array.from(from, (place) => whole.both[place]) } : null;
}

function* ofWholeLog(traces: readonly Trace[], { offsets, ends }: LogCases["table"], { key, level }: Pick<AttributeBreakdown, "key" | "level">): Slices<Earlier> {
  const size = offsets.length - 1, of = new Int32Array(size).fill(-1), values: string[] = [], places = new Map<string, number>(), coded = level === "event" ? codedColumn(traces, key) : null;
  const placeOf = (text: string | null | undefined): number => {
    const plain = text?.trim();
    if (!plain) return -1;
    let place = places.get(plain);
    if (place === undefined) places.set(plain, place = values.push(plain) - 1);
    return place;
  };
  const known = coded && Int32Array.from([null, ...coded.texts], placeOf);
  yield* inChunks(size, (from, to) => { for (let index = from; index < to; index++) {
    if (level === "case") { of[index] = placeOf(traces[index].attributes?.[key] as string | null | undefined); continue; }
    if (known) { for (let at = offsets[index]; at < offsets[index + 1] && of[index] < 0; at++) of[index] = known[coded!.codes[at]]; continue; }
    const { events } = traces[index];
    for (let at = 0; at < events.length && of[index] < 0; at++) of[index] = placeOf(cellAt(events[at], key));
  } });
  const nth = new Int32Array(size), ended = new Float64Array(size).fill(NaN), began = new Float64Array(size).fill(NaN), took = new Float64Array(size).fill(NaN), open = new Int32Array(size), starts = new Float64Array(size).fill(NaN), last = new Int32Array(size).fill(-1);
  for (let index = 0; index < size; index++) if (offsets[index] < offsets[index + 1]) starts[index] = ends[offsets[index]];
  const order = Int32Array.from(starts.keys()).filter((index) => of[index] >= 0 && !Number.isNaN(starts[index])).sort((a, b) => starts[a] - starts[b] || a - b);
  yield;
  const lastEnd = new Float64Array(values.length).fill(NaN), lastStart = new Float64Array(values.length).fill(NaN), lastOver = new Float64Array(values.length).fill(NaN), many = new Int32Array(values.length), latest = new Int32Array(values.length).fill(-1), goOn: (Heap | undefined)[] = [];
  yield* inChunks(order.length, (from, to) => { for (let at = from; at < to; at++) {
    const index = order[at], value = of[index], start = starts[index], done = ends[offsets[index + 1] - 1], end = done > start ? done : start;
    nth[index] = ++many[value]; last[index] = latest[value]; latest[value] = index;
    if (last[index] >= 0) { const over = lastOver[value]; if (over <= start) took[index] = over - lastStart[value]; }
    lastOver[value] = end;
    if (many[value] > 1) { ended[index] = Math.max(0, start - lastEnd[value]); began[index] = start - lastStart[value]; }
    const own = goOn[value];
    if (own) { while (own.size && own.top <= start) own.pop(); open[index] = own.size; }
    if (end > start) (goOn[value] ??= new Heap()).push(end);
    lastEnd[value] = many[value] > 1 ? Math.max(lastEnd[value], end) : end; lastStart[value] = start;
  } });
  return { of, values, nth, ended, began, took, open, starts, last };
}

/** The unit gaps are told in, by how long they typically are. */
function unitOf(gaps: Float64Array): DateUnit {
  const typical = middleOf(inOrder(gaps.filter((gap) => gap > 0)));
  return typical >= 2 * UNIT_MS.day! || Number.isNaN(typical) ? "day" : typical >= 2 * UNIT_MS.hour! ? "hour" : "minute";
}

interface Way { by: AgainBy; each?: DateUnit; /** Round LM-C349: what is asked of the last one. */ asked?: number; /** By the place of a case in the log; NaN where nothing is known. */ values: Float64Array; }
/** `above`: Round LM-C350, of how long the last one took: it is those from the limit on. */
interface Found { way: Way; limit: number; beyond: number; above?: boolean; }
/** Ways that say what the last one, or two, were like: not told of a case without. */
const ofLast = ({ by }: Way): boolean => by === "step" || by === "value" || by === "took" || by === "streak";

export function* againSlices(traces: readonly Trace[], { table, running }: Pick<LogCases, "table" | "running">, breakdowns: readonly AttributeBreakdown[], measure: SpanMeasure): Slices<{ readings: BesideReading[]; waits: BesideWait[] }> {
  const readings: BesideReading[] = [], waits: BesideWait[] = [], columns = breakdowns.filter(saysWhose).slice(0, MOST_COLUMNS);
  if (!columns.length) return { readings, waits };
  const { over, sampled } = overOf(table, running), width = table.names.length;
  if (over.length < 2 * FEWEST) return { readings, waits };
  const some = yield* someSlices(sampled, table), whole = sampled === over ? some : yield* someSlices(over, table), { asked, places } = comeTo(some, width), count = asked.length, waited = [null, ...usualWaits(some, width)];
  const came = new Uint8Array(some.cases.length * count), placeOf = new Int32Array(width).fill(-1);
  asked.forEach((step, place) => { placeOf[step] = place; });
  for (let one = 0; one < some.cases.length; one++) for (let at = some.offsets[one]; at < some.offsets[one + 1]; at++) { const place = placeOf[some.steps[at]]; if (place >= 0) came[one * count + place] = 1; }
  // How long each took, and each of the waits most of them have.
  const tookIn = (of: typeof some, wait: readonly [number, number] | null) => tookFrom(of, table, fromTheStart(of.offsets), measure, wait ?? undefined).took, took = waited.map((wait) => tookIn(some, wait)), least = leastOfWaits(leastGap(table));
  yield;
  const errors = errorsAmong(columns.length * 5 * (count + waited.length) * 40), lastErrors = errorsAmong(columns.length * 2 * MOST_ASKED * (count + waited.length));
  for (const { key, level } of columns) {
    const earlier = yield* earlierSlices(traces, table, { key, level });
    yield;
    if (!earlier) continue;
    const { nth, open, starts } = earlier, lastOf = yield* lastSlices(traces, table, earlier, breakdowns.find((own) => own.key === key && own.level === level)!, breakdowns);
    const since = (by: "ended" | "began"): Way => { const gaps = earlier[by], each = unitOf(gaps); return { by, each, values: Float64Array.from(gaps, (gap, index) => !nth[index] ? NaN : Number.isNaN(gap) ? NEVER : Math.floor(gap / UNIT_MS[each]! + 1e-9)) }; };
    const ways: Way[] = [{ by: "open", values: Float64Array.from(open, (many, index) => nth[index] ? Number(many > 0) : NaN) }, since("ended"), since("began"), { by: "nth", values: Float64Array.from(nth, (place) => place || NaN) }];
    // Round LM-C350: and how long the last one took.
    const each = unitOf(earlier.took);
    ways.push({ by: "took", each, values: earlier.took.map((long) => Math.floor(long / UNIT_MS[each]! + 1e-9)) });
    /** Whether a case is one of those told of. */
    const holds = ({ way: { by, values }, limit, above }: Found, index: number): boolean => by === "open" || by === "step" || by === "value" || by === "streak" ? values[index] > 0 : by === "nth" || above ? values[index] >= limit : values[index] < limit;
    /** The ways that part the cases, the clearest first. */
    const found = function* (does: Uint8Array, each: number, of: Int32Array, along: ArrayLike<number>, lastDoes = does, lastEach = each): Slices<(Found & { place: number })[]> {
      const all: (Found & { place: number })[] = [];
      for (const way of ways) {
        const cut = cutOf(Float64Array.from(of, (index) => way.values[index]), does, each, along, errors, false);
        yield;
        const limit = cut && limitOf(way, cut);
        if (limit) all.push({ way, limit, beyond: cut.beyond, place: cut.place, ...(way.by === "took" ? { above: cut.more } : {}) });
      }
      // Round LM-C349: and what the last one was like, held against those whose last one was not.
      const was = lastOf && lastLike(lastOf.asked, lastOf.was, 2, lastDoes, lastEach, of, nth, along, lastErrors);
      if (was) all.push({ way: { by: "step" in lastOf.asked[was.asked] ? "step" : "value", asked: was.asked, values: Float64Array.from(lastOf.was, (bits, index) => nth[index] > 1 ? Number((bits & 1 << was.asked) !== 0) : NaN) }, limit: 1, beyond: was.beyond, place: was.place });
      // Round LM-C350: and the last two together, held against those of whose last two it is not so of both.
      const two = lastOf && lastLike(lastOf.asked, lastOf.both, 3, lastDoes, lastEach, of, nth, along, lastErrors);
      if (two) all.push({ way: { by: "streak", asked: two.asked, values: Float64Array.from(lastOf.both, (bits, index) => nth[index] > 2 ? Number((bits & 1 << two.asked) !== 0) : NaN) }, limit: 2, beyond: two.beyond, place: two.place });
      yield;
      return all.sort((a, b) => FIRST[b.way.by] * b.beyond - FIRST[a.way.by] * a.beyond);
    };
    const besideOf = ({ way: { by, each, asked: of }, limit, above = by === "nth" }: Found): Beside => ({ key, by: "again", above, limit, again: { by, ...(each ? { each } : {}), ...(of === undefined ? {} : lastOf!.asked[of]) } });
    /** Round LM-C349: that there was an earlier one at all is not what is told of the last one; nor what goes with the customer, whatever came before; round LM-C350: nor how soon one comes again, where those of one region come more often. */
    const sideOf = (item: Found, index: number): number => !nth[index] || ofLast(item.way) && Number.isNaN(item.way.values[index]) ? -1 : Number(holds(item, index));
    const byOwn = function* (item: Found, does: (one: number) => number, sideOf: (index: number, one: number) => number): Slices<boolean> {
      const ones = Int32Array.from(whole.cases.keys()).filter((one) => sideOf(whole.cases[one], one) >= 0);
      return yield* saidByOwnSlices(traces, table, lastOf?.lasting ?? [], ones.map((one) => whole.cases[one]), Uint8Array.from(ones, (one) => sideOf(whole.cases[one], one)), Uint8Array.from(ones, does), breakdowns, { key, level }, item.way.asked === undefined ? undefined : lastOf!.asked[item.way.asked]);
    };
    for (const item of count ? yield* found(came, count, some.cases, places) : []) {
      const step = asked[item.place], does = new Uint8Array(whole.cases.length), sides = [0, 0], held = [0, 0], ids: number[] = [];
      whole.cases.forEach((index, one) => {
        if (!nth[index]) return;
        for (let at = whole.offsets[one]; at < whole.offsets[one + 1] && !does[one]; at++) does[one] = Number(whole.steps[at] === step);
        const side = Number(holds(item, index));
        sides[side]++; held[side] += does[one]; if (side) ids.push(index);
      });
      yield;
      if (!apart(held[1], sides[1], held[0], sides[0], errors) || held[1] * sides[0] < held[0] * sides[1] || !staysSo(whole.cases, (one) => does[one], (index) => sideOf(item, index), earlier, starts) || (yield* byOwn(item, (one) => does[one], (index) => sideOf(item, index)))) continue;
      readings.push({ beside: besideOf(item), step, cases: sides[1], held: held[1], others: sides[0], othersHeld: held[0], ids: Int32Array.from(ids), beyond: item.beyond });
      break;
    }
    // And whether they take longer: one wait, where that says it as well as all of the case does.
    let best: (Found & { place: number; wait: readonly [number, number] | null }) | null = null;
    for (const [at, wait] of waited.entries()) {
      // Round LM-C349: longer than half of them; by what the last one was like also than three in four: where few cases all take long, nearly half of the others lie above the middle as well.
      const times = took[at].filter((seconds) => !Number.isNaN(seconds)), known = some.cases.filter((_, one) => !Number.isNaN(took[at][one])), marks = marksOf(times), both = new Uint8Array(2 * times.length);
      times.forEach((seconds, one) => { both[2 * one] = Number(seconds > marks[0]); both[2 * one + 1] = Number(seconds > marks[1]); });
      const [first] = yield* found(Uint8Array.from(times, (seconds) => Number(seconds > marks[0])), 1, known, [0, 1], both, 2);
      if (first && (!best || first.beyond * (wait ? 1.1 : 1) > best.beyond * (best.wait ? 1.1 : 1))) best = { ...first, wait };
    }
    if (!best || best.wait === null && readings.some(({ beside }) => beside.key === key)) continue;
    const chosen = best, seconds = whole === some ? took[waited.indexOf(chosen.wait)] : tookIn(whole, chosen.wait), sides: number[][] = [[], []], ids: number[] = [], mark = marksOf(seconds.filter((own) => !Number.isNaN(own)))[chosen.place];
    seconds.forEach((own, one) => { const index = whole.cases[one]; if (Number.isNaN(own) || !nth[index]) return; const side = Number(holds(chosen, index)); sides[side].push(own); if (side) ids.push(index); });
    yield;
    const [othersMedian, median] = sides.map((own) => middleOf(inOrder(Float64Array.from(own)))), mean = (own: readonly number[]) => own.reduce((sum, one) => sum + one, 0) / own.length;
    if (Math.min(sides[0].length, sides[1].length) < FEWEST || median < LONGER * othersMedian || median - othersMedian < least(median, othersMedian)
      || !staysSo(whole.cases, (one) => Number(seconds[one] > mark), (index, one) => Number.isNaN(seconds[one]) ? -1 : sideOf(chosen, index), earlier, starts) || (yield* byOwn(chosen, (one) => Number(seconds[one] > mark), (index, one) => Number.isNaN(seconds[one]) ? -1 : sideOf(chosen, index)))) continue;
    waits.push({ beside: besideOf(chosen), step: chosen.wait?.[0] ?? null, other: chosen.wait?.[1] ?? null, times: sides[1].length, median, others: sides[0].length, othersMedian, lost: (mean(sides[1]) - mean(sides[0])) * sides[1].length, ids: Int32Array.from(ids) });
  }
  return { readings, waits };
}

/** How long half of them take at most, and three in four. */
function marksOf(seconds: Float64Array): [number, number] { const sorted = inOrder(seconds.slice()); return [middleOf(sorted), sorted[Math.floor(0.75 * sorted.length)]]; }

/** As if two numbers were known from each case's first event on. */
const fromTheStart = (offsets: Int32Array): Pairs => { const from = offsets.slice(0, -1), none = new Float64Array(0); return { before: none, now: none, from }; };

/** Round LM-C349: what the last one (round LM-C350: or the last two, from the third case on: `least`) was like where what comes of this one hangs on it most. `does`: of each of the cases `of` whether it came to each of `each` steps, `along` how far on the way these are. */
function lastLike(asked: LastWas["asked"], was: Uint32Array, least: number, does: Uint8Array, each: number, of: Int32Array, nth: Int32Array, along: ArrayLike<number>, errors: number): { asked: number; place: number; beyond: number } | null {
  const many = asked.length, all = new Int32Array(each), cases = new Int32Array(many), held = new Int32Array(many * each);
  let known = 0;
  for (let one = 0; one < of.length; one++) if (nth[of[one]] >= least) {
    known++;
    for (let place = 0; place < each; place++) all[place] += does[one * each + place];
    for (let bits = was[of[one]]; bits; bits &= bits - 1) { const bit = 31 - Math.clz32(bits & -bits); cases[bit]++; for (let place = 0; place < each; place++) held[bit * each + place] += does[one * each + place]; }
  }
  const found: { asked: number; place: number; beyond: number }[] = [];
  for (let bit = 0; bit < many; bit++) for (let place = 0; place < each; place++) {
    const own = held[bit * each + place], beyond = own * known > all[place] * cases[bit] ? apart(own, cases[bit], all[place] - own, known - cases[bit], errors) : 0;
    if (beyond) found.push({ asked: bit, place, beyond });
  }
  if (!found.length) return null;
  const most = found.reduce((top, { beyond }) => Math.max(top, beyond), 0), { place } = found.filter(({ beyond }) => beyond >= SIMPLER * most).sort((a, b) => along[a.place] - along[b.place] || b.beyond - a.beyond)[0], likely = found.filter((item) => item.place === place), top = likely.reduce((best, { beyond }) => Math.max(best, beyond), 0);
  // Of what says about the same of the last one, a step before a value, and the steps as they are listed: the one most cases come to first.
  return likely.filter(({ beyond }) => beyond >= NEARLY * top)[0];
}

/** The limit to tell; null where it is none: those before it come less often, or what it says is only that there was an earlier one, which "not the first" says. */
function limitOf({ by, each, values }: Way, { limit, low, high, more }: Cut): number | null {
  if (by === "open") return more ? 1 : null;
  if (by === "nth") return more && limit >= 2 ? Math.ceil(limit) : null;
  if (by === "took") return (more ? high >= 1 : limit >= 1) ? LENGTHS[each!]!.find((round) => round > low && round <= high) ?? Math.ceil(limit) : null;
  if (more || high >= NEVER && !values.some((value) => value < NEVER && value >= limit)) return null;
  return ROUNDER[each!]!.find((round) => round > low && round <= high) ?? (limit >= 1 && limit < NEVER ? Math.ceil(limit) : null);
}

/** Whether a difference is there among cases of about the same time as well (later cases have more before them, and whatever else changed since), and is not that of a single customer. */
function staysSo(cases: Int32Array, does: (one: number) => number, sideOf: (index: number, one: number) => number, { of }: Earlier, starts: Float64Array): boolean {
  const known = Array.from(cases.keys()).filter((one) => sideOf(cases[one], one) >= 0).sort((a, b) => starts[cases[a]] - starts[cases[b]]), sums = (of: readonly number[]) => { const found = [0, 0, 0, 0]; for (const one of of) { const side = sideOf(cases[one], one); found[side]++; found[2 + side] += does(one); } return found; };
  const gapOf = ([others, own, othersHeld, held]: readonly number[]) => held / own - othersHeld / others, all = sums(known), gap = gapOf(all);
  let weight = 0, left = 0;
  for (let period = 0; period < PERIODS; period++) {
    const part = sums(known.slice(Math.floor(period * known.length / PERIODS), Math.floor((period + 1) * known.length / PERIODS))), [others, own] = part;
    if (others && own) { const weighs = others * own / (others + own); weight += weighs; left += weighs * gapOf(part); }
  }
  const often = (all[2] + all[3]) / (all[0] + all[1]);
  if (!weight || left / weight < LEFT * gap || left < SURE * Math.sqrt(weight * often * (1 - often))) return false;
  const byValue = new Map<number, number>();
  for (const one of known) if (sideOf(cases[one], one) === 1 && does(one)) byValue.set(of[cases[one]], (byValue.get(of[cases[one]]) ?? 0) + 1);
  return Math.max(...byValue.values()) <= MOST_OF_ONE * all[3];
}

/** How the cases are spread over the values of a column with too many of them to list: how many have how many cases, and how soon the next one follows. */
export interface ComingAgain {
  values: number;
  cases: number;
  /** Values with one case, with two, and with more; the most one has. */
  once: number;
  twice: number;
  more: number;
  most: number;
  /** The cases that are not the first of their value, and those of them that begin while another is open, by their places. */
  again: Int32Array;
  whileOpen: Int32Array;
  /** The typical time from the end of the last one to the start of the next (seconds), of those that begin after it; NaN without any. */
  typical: number;
  /** The values with the most cases, and their cases by their places. */
  top: { value: string; cases: Int32Array }[];
}
const TOP = 5;
export function* comingAgainSlices(traces: readonly Trace[], table: LogCases["table"], entry: Pick<AttributeBreakdown, "key" | "level">): Slices<ComingAgain | null> {
  const earlier = yield* earlierSlices(traces, table, entry);
  if (!earlier) return null;
  const { of, values, nth, ended, open } = earlier, counts = new Int32Array(values.length), indexes = Int32Array.from(of.keys());
  for (const value of of) if (value >= 0) counts[value]++;
  const again = indexes.filter((index) => nth[index] > 1), having = (many: number) => counts.reduce((sum, own) => sum + Number(own === many), 0), once = having(1), twice = having(2), there = counts.length - having(0);
  yield;
  const top = Array.from(counts.keys()).filter((value) => counts[value] > 1).sort((a, b) => counts[b] - counts[a] || a - b).slice(0, TOP).map((value) => ({ value: values[value], cases: indexes.filter((index) => of[index] === value) }));
  return { values: there, cases: counts.reduce((sum, own) => sum + own, 0), once, twice, more: there - once - twice, most: counts.reduce((most, own) => Math.max(most, own), 0), again, whileOpen: again.filter((index) => open[index] > 0), typical: middleOf(inOrder(Float64Array.from(again.filter((index) => open[index] === 0), (index) => ended[index] / 1000))), top };
}
