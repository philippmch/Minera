// Round LM-C107: steps that wait for each other while others go on.
//
// In an emergency department blood is drawn, a scan is ordered and the pulse is taken again, all at once. What comes
// right before "CT started" is then the pulse or a lab result as often as "CT ordered", the step it waits for, and
// "how long do they wait for the scan" was in none of the tables: each wait was cut in pieces by whatever came between.
// Each step is looked at here together with the one that always comes before it, whatever is done in the meantime.
import type { SpanMeasure } from "./attribute-breakdown";
import { clockStepsSlices } from "./clock-steps";
import { walkCaseTimes } from "./compare";
import type { FlatCases } from "./flat-cases";
import type { SheetTable } from "./sheet-export";
import { hours } from "./sheet-export";
import { inChunks, sharedSlices, type Slices } from "./slices";
import { middleOf } from "./timing-overview";
import { ascending } from "./sorted";

/** The share of the cases with a step that must have been through the one before it; in more than this share it comes right after it: then the wait between two steps in a row says it all. */
const ALWAYS = 0.95, RIGHT_AFTER = 0.7;
/** Of the cases with two steps, the share that have them in the other order from which on neither comes first. */
const EITHER_WAY = 0.1;
/** From this share on a step sends the case back to one done before ("Repair" after a failed test): no step waited for. */
const SENDS_BACK = 0.8;
const FEWEST = 20, MOST_STEPS = 100;
/** Round SW: the part of what a step in between comes later by that the second one must come later by too, for that step to be on the way to it; and the errors by which it must be less. */
const CARRIED = 0.5, SURELY = 2;
/**
 * Round SY: the fire department is asked, and the neighbours are told a quarter of an hour later, always: no later answer comes of that. So the wait was the one “from “Neighbours notified” to “Fire safety
 * approved””, and that one harbour's fire officer took three weeks in summer stood nowhere. The part of the whole wait a step in between comes after at most, on average, to cut nothing off it.
 */
const AT_ONCE = 0.02;

export interface StepPair { from: number; to: number; }
export interface StepSpan extends StepPair { cases: number; median: number; p90: number; total: number; }

/** Where the case first ends each of its steps, in the order of the steps: their places in the table, into `out`. */
function firstOnes({ offsets, steps, ends }: FlatCases, index: number, seen: Int32Array, out: number[]): void {
  out.length = 0;
  for (let at = offsets[index]; at < offsets[index + 1]; at++) if (!Number.isNaN(ends[at]) && seen[steps[at]] !== index) { seen[steps[at]] = index; out.push(at); }
}

/** Round SX: the part of a step's cases that come to another one of its name later, for that to be its other end. */
const ENDS_THERE = 0.5;
/** Round SV: a step that waits until each of several others is done, which are done side by side: each of them in so many of its cases, before it in (nearly) all of these, and one of them right before it in so many. */
const WAITS_FOR = 0.5, STRAIGHT_AFTER = 0.5;
/** Round SW: or in so many of them, beside one of those. */
const SOME_WAIT = 0.1;
/** Round SV: the part of the cases with a step that come to another one later, for that to be the one they wait for. */
const LEADS_TO = 0.3;
/** Round SV: a step that waits for several others that go on side by side, whichever is done last. */
export interface StepJoin { to: number; from: readonly number[]; /** Round SW: those of them only some cases have. */ some?: readonly number[]; }

const known = new WeakMap<FlatCases, { pairs: StepPair[]; joins: StepJoin[] }>();
/** Round LM-C108: a word this few steps have in their names ties them together ("Structural review assigned", "Structural review completed"); "review" of six steps does not. */
const FEW_HOLD = 3;
const wordsOf = (name: string) => new Set(name.replace(/([\p{Ll}\d])(\p{Lu})/gu, "$1 $2").toLowerCase().split(/[^\p{L}\p{N}]+/u).filter((word) => word.length > 2 || /\d/.test(word)));

/** Round LM-C108: how closely the names of each two steps belong together (0: not at all), at `a * count + b`. */
function kinship(names: readonly string[]): Float64Array {
  const words = names.map(wordsOf), holders = new Map<string, number[]>(), count = names.length, kin = new Float64Array(count * count);
  words.forEach((own, step) => { for (const word of own) holders.set(word, [...holders.get(word) ?? [], step]); });
  for (const held of holders.values()) if (held.length > 1 && held.length <= FEW_HOLD) for (const a of held) for (const b of held) if (a !== b) kin[a * count + b] += 1 / held.length;
  return kin;
}

/** Each step that others often come in front of, with the nearest of the steps that always come before it; one of the same name's words first (round LM-C108). */
export const stepPairSlices = function* (table: FlatCases): Slices<StepPair[]> { return (yield* besideSlices(table)).pairs; };
/** Round SV: the steps that wait for the last of several others. */
export const stepJoinSlices = function* (table: FlatCases): Slices<StepJoin[]> { return (yield* besideSlices(table)).joins; };
function* besideSlices(table: FlatCases): Slices<{ pairs: StepPair[]; joins: StepJoin[] }> {
  let found = known.get(table);
  if (!found) known.set(table, found = yield* findPairs(table));
  return found;
}

function* findPairs(table: FlatCases): Slices<{ pairs: StepPair[]; joins: StepJoin[] }> {
  const count = table.names.length, size = table.ids.length, { steps } = table;
  if (count > MOST_STEPS || count < 3 || size < FEWEST) return { pairs: [], joins: [] };
  const byTheClock = yield* clockStepsSlices(table);
  const holds = new Int32Array(count), before = new Int32Array(count * count), away = new Float64Array(count * count), right = new Int32Array(count * count), back = new Int32Array(count), seen = new Int32Array(count).fill(-1), own: number[] = [];
  yield* inChunks(size, (lower, upper) => { for (let index = lower; index < upper; index++) {
    firstOnes(table, index, seen, own);
    for (let at = 0; at < own.length; at++) {
      const to = steps[own[at]];
      holds[to]++;
      for (let other = 0; other < at; other++) { const cell = steps[own[other]] * count + to; before[cell]++; away[cell] += at - other; }
      const next = own[at] + 1;
      if (next < table.offsets[index + 1] && own.some((place, before) => before <= at && steps[place] === steps[next])) back[to]++;
      // A step done twice may stand right before it the second time.
      if (own[at] > table.offsets[index]) right[steps[own[at] - 1] * count + to]++;
    }
  } });
  // Round LM-C108: where three reviews run side by side, the nearest step before "Structural review completed" was "Fire
  // review assigned" as likely as "Structural review assigned", and the other two reviews had none.
  const kin = kinship(table.names), found: (StepPair & { kin?: boolean })[] = [];
  // Round SV: a loan is looked at once the appraisal, the title report and the proof of income are all there. Its wait is that from the last of them, which is the
  // step right before it, and not the one from whichever usually comes latest: "2 days from “Title report received” to “Underwriting started”" was how long the appraisal took.
  const joins: StepJoin[] = [];
  for (let to = 0; to < count; to++) {
    if (holds[to] < FEWEST || back[to] >= SENDS_BACK * holds[to]) continue;
    const always = (from: number) => before[from * count + to] >= ALWAYS * (before[from * count + to] + before[to * count + from]), first = (one: number, other: number) => other !== one && before[one * count + other] > 0 && before[other * count + one] < EITHER_WAY * (before[one * count + other] + before[other * count + one]);
    const needed = table.names.map((_, from) => from).filter((from) => from !== to && !byTheClock.has(from) && before[from * count + to] >= Math.max(FEWEST, WAITS_FOR * holds[to]) && always(from));
    const from = needed.filter((one) => !needed.some((other) => first(one, other)));
    // Round SW: and what only some of its cases have, beside one of these and the last of its own: the consent of a block's owner, which no single house needs.
    const some = from.length ? table.names.map((_, step) => step).filter((step) => step !== to && !needed.includes(step) && !byTheClock.has(step) && before[step * count + to] >= Math.max(FEWEST, SOME_WAIT * holds[to]) && always(step)) : [];
    const beside = some.filter((one) => ![...some, ...needed].some((other) => first(one, other)) && from.some((other) => before[one * count + other] > 0 && !first(other, one)));
    if (from.length + beside.length > 1 && [...from, ...beside].reduce((sum, one) => sum + right[one * count + to], 0) >= STRAIGHT_AFTER * holds[to]) joins.push({ to, from: [...from, ...beside], ...(beside.length ? { some: beside } : {}) });
  }
  if (joins.length) joins.splice(0, joins.length, ...yield* ofTheLast(table, joins));
  const waiting = new Set(joins.map(({ to }) => to));
  for (let to = 0; to < count; to++) {
    if (waiting.has(to) || byTheClock.has(to) || holds[to] < FEWEST || back[to] >= SENDS_BACK * holds[to]) continue;
    let best = -1, own = -1, follows = false;
    const nearer = (from: number, than: number) => than < 0 || away[from * count + to] / before[from * count + to] < away[than * count + to] / before[than * count + to];
    for (let from = 0; from < count; from++) {
      const cell = from * count + to;
      if (from === to || byTheClock.has(from) || before[cell] < ALWAYS * holds[to]) continue;
      // Round SZ: a laboratory's result is nearest to the line's release of the box, or comes right after it, and every box has that: of the steps before it only those that lead to it are asked.
      const leads = before[cell] >= LEADS_TO * holds[from];
      if (leads && right[cell] >= RIGHT_AFTER * holds[to]) follows = true;
      if (leads && nearer(from, best)) best = from;
      if (kin[cell] > 0 && (own < 0 || kin[cell] > kin[own * count + to] || kin[cell] === kin[own * count + to] && nearer(from, own))) own = from;
    }
    // Round SY: nor by their names alone: “Application received” and “Objection received” share a word, and one application in ten comes to the second one.
    if (own >= 0 && own !== best && right[own * count + to] < RIGHT_AFTER * holds[to] && before[own * count + to] >= LEADS_TO * holds[own]) found.push({ from: own, to, kin: true });
    // Round LM-C214: a proof goes to the customer and comes back with comments until it is approved, right after a proof: the last one, though the
    // first comments came later than the first proof. "8 days from “Comments sent” to “Approved”" was how long all the rounds took.
    // Round SV: nor is what few come to after it waited for: “Customer asked” comes days after “Parcel handed in”, of one parcel in fifty.
    if (best >= 0 && !follows) found.push({ from: best, to });
  }
  if (!found.length) return { pairs: found, joins };
  // What comes in between must go on beside them: done before already, or as well after the second one. A step now and
  // then on the way from one to the other ("Ask for papers") is part of the way, and the waits around it say it all.
  const beside = new Int32Array(found.length), between = new Int32Array(found.length), place = new Int32Array(count);
  // Round LM-C108: so does a step whose own other end ("Fire review completed") may come after the second one.
  const mates = table.names.map((_, step) => table.names.flatMap((_, other) => kin[step * count + other] > 0 ? [other] : []));
  // Round SX: and most cases come to that end: “Left at parcel shop” of one parcel in thirty is not what “Left hub” waits for, and “Left hub” was on the way from “Arrived at hub” to “Arrived at depot”.
  const goesOn = (step: number, to: number) => mates[step].some((mate) => mate !== to && before[step * count + mate] >= ENDS_THERE * holds[step] && before[to * count + mate] >= EITHER_WAY * (before[to * count + mate] + before[mate * count + to]) && before[to * count + mate] > 0);
  const eitherWay = (step: number, to: number) => { const [first, last] = [before[step * count + to], before[to * count + step]]; return Math.min(first, last) >= EITHER_WAY * (first + last) && last > 0; };
  const aside = new Map(found.map(({ to }) => [to, table.names.map((_, step) => byTheClock.has(step) || eitherWay(step, to) || goesOn(step, to))]));
  // Round SZ: of every two steps, not only of those named alike: what goes on meanwhile is not on the way to a result either.
  const ties = found.map(() => new Ties(count));
  seen.fill(-1);
  yield* inChunks(size, (lower, upper) => { for (let index = lower; index < upper; index++) {
    firstOnes(table, index, seen, own);
    for (const at of own) place[steps[at]] = at;
    found.forEach(({ from, to }, pair) => {
      if (seen[from] !== index || seen[to] !== index) return;
      for (let at = place[from] + 1; at < place[to]; at++) {
        const step = steps[at];
        between[pair]++;
        if (seen[step] === index && place[step] < place[from] || aside.get(to)![step]) beside[pair]++;
        else if (place[step] === at) ties[pair].add(step, table.ends[at] - table.ends[place[from]], table.ends[place[to]] - table.ends[place[from]]);
      }
    });
  } });
  found.forEach((_, pair) => { beside[pair] += ties[pair].loose(); });
  const held = found.filter((_, pair) => beside[pair] > 0.5 * between[pair]);
  return { joins, pairs: held.filter((one) => one.kin || !held.some((other) => other.kin && other.to === one.to)).map(({ from, to }) => ({ from, to })) };
}

/**
 * Round SW: a permit is asked for, and while the city takes its time the router is delivered and the house is looked at, always sooner than the permit is there. So these
 * stood for steps on the way to it: "1 day more between “Site surveyed” and “Permit granted”" was told of an area whose permits took eight days longer. What is on the way
 * puts off what comes after it: whether the steps in between came early or late, the permit came when it came. Of each of them the line of when the second step comes on when it came.
 */
class Ties {
  private readonly sums: Float64Array;
  constructor(private readonly width: number) { this.sums = new Float64Array(6 * width); }
  /** A case's `step`, so long after the first one of the two, and the second one. */
  add(step: number, came: number, until: number): void {
    const { sums } = this, at = 6 * step, [x, y] = [came / 3_600_000, until / 3_600_000];
    sums[at]++; sums[at + 1] += x; sums[at + 2] += y; sums[at + 3] += x * x; sums[at + 4] += x * y; sums[at + 5] += y * y;
  }
  /** Whether the second step surely comes when it comes, however late `step` was. */
  apart(step: number): boolean {
    const [cases, x, y, xx, xy, yy] = this.sums.subarray(6 * step, 6 * step + 6), spread = xx - x * x / cases, along = xy - x * y / cases;
    if (cases >= FEWEST && x <= AT_ONCE * y) return true;
    if (cases < FEWEST || !(spread > 0)) return false;
    const carried = along / spread, error = Math.sqrt(Math.max(0, yy - y * y / cases - carried * along) / (cases - 2) / spread);
    return carried + SURELY * error < CARRIED;
  }
  /** How many of those added are of steps the second one does not wait for. */
  loose(): number {
    let all = 0;
    for (let step = 0; step < this.width; step++) if (this.apart(step)) all += this.sums[6 * step];
    return all;
  }
}

/** Round SV: of the time after the last one, the part the last must come later than the others for the next step to be one that waits; and of how much later another one came, the part it is put off by. */
const NOTICED = 0.1, PUT_OFF = 0.5;
/**
 * Round SV: papers come days after they were asked for, whether the title search was ordered an hour before that or after it: “Documents received” waits for neither of two things done on the
 * same morning. Nor for the last one where it comes as long after the one of them whichever is last: it is that one it waits for. Where it waits for the last, it comes later by as much as that.
 */
function* ofTheLast(table: FlatCases, joins: readonly StepJoin[]): Slices<StepJoin[]> {
  const { steps, ends } = table, size = table.ids.length, seen = new Int32Array(table.names.length).fill(-1), own: number[] = [], time = new Float64Array(table.names.length), ties = new Ties(joins.length);
  // Of each join all cases, how long after the last one it comes and how much later that is than the others; of each step of it the cases it is last in, how long after it `to` comes there, and the same of the other cases.
  const found = joins.map(({ from }) => ({ after: 0, later: 0, each: from.map(() => ({ last: [0, 0], not: [0, 0], lag: 0 })), /** Round TC: cases in which the one of each two of them (row) comes before the other. */ order: new Int32Array(from.length * from.length) }));
  yield* inChunks(size, (lower, upper) => { for (let index = lower; index < upper; index++) {
    firstOnes(table, index, seen, own);
    for (const at of own) time[steps[at]] = ends[at];
    joins.forEach(({ to, from }, join) => {
      if (seen[to] !== index) return;
      let last = -Infinity, cases = 0, sum = 0;
      for (const step of from) if (seen[step] === index && time[step] <= time[to]) { cases++; sum += time[step]; last = Math.max(last, time[step]); }
      if (cases < 2) return;
      const began = ends[table.offsets[index]];
      if (last > began) ties.add(join, last - began, time[to] - began);
      const { each, order } = found[join], [is, lag] = [time[to] - last, (cases * last - sum) / (cases - 1)];
      found[join].after += is; found[join].later += lag;
      from.forEach((step, place) => { if (seen[step] !== index || time[step] > time[to]) return; from.forEach((other, at) => { if (seen[other] === index && time[other] <= time[to] && time[step] < time[other]) order[place * from.length + at]++; }); const side = time[step] === last ? each[place].last : each[place].not; side[0]++; side[1] += time[to] - time[step]; each[place].lag += last - time[step]; });
    });
  } });
  const waitedFor = ({ last, not, lag }: (typeof found)[number]["each"][number]) => last[0] < FEWEST || not[0] < FEWEST || not[1] / not[0] - last[1] / last[0] >= PUT_OFF * lag / not[0];
  // Round SW: what only some have and the next step does not wait for is left out, and the others are looked at without it.
  const kept: StepJoin[] = [], again: StepJoin[] = [];
  for (const [join, { to, from, some = [] }] of joins.entries()) {
    const { each, after, later, order } = found[join], idle = new Set<number>(), count = from.length;
    // Round TC: a lift is repaired once the parts are there and the technician has come, in this order: the technician waited for the parts. That on a planned visit the parts come after the technician made the two go on side by side, in all cases together.
    from.forEach((step, one) => { if (from.some((_, other) => order[one * count + other] > 0 && order[other * count + one] < EITHER_WAY * (order[one * count + other] + order[other * count + one]))) idle.add(step); });
    each.forEach((one, place) => {
      if (!some.includes(from[place])) return;
      if (one.last[0] < FEWEST || !waitedFor(one)) idle.add(from[place]);
    });
    const left = from.filter((step) => !idle.has(step));
    if (idle.size) { if (left.length > 1) again.push({ to, from: left, ...(some.length > idle.size ? { some: some.filter((step) => !idle.has(step)) } : {}) }); }
    // Round SW: nor what comes when it comes, however late the last of them was: a permit does not wait for the router and the look at the house, which are both there before it.
    else if (later >= NOTICED * after && !ties.apart(join) && each.every(waitedFor)) kept.push({ to, from, ...(some.length ? { some } : {}) });
  }
  return again.length ? [...kept, ...yield* ofTheLast(table, again)].sort((a, b) => a.to - b.to) : kept;
}

/** A case's time from the first time it was through `from` to the first time it came to `to`, with the places of the two in the table; not visited without both in that order. */
export function pairTimes(table: FlatCases, pairs: readonly StepPair[], measure: SpanMeasure): (index: number, visit: (pair: number, seconds: number, from: number, to: number) => void) => void {
  const { ends, starts, steps } = table, seen = new Int32Array(table.names.length).fill(-1), place = new Int32Array(table.names.length), own: number[] = [];
  return (index, visit) => {
    firstOnes(table, index, seen, own);
    for (const at of own) place[steps[at]] = at;
    pairs.forEach(({ from, to }, pair) => {
      if (seen[from] !== index || seen[to] !== index || place[from] >= place[to]) return;
      const start = ends[place[from]], begun = starts?.[place[to]] ?? NaN, until = begun <= ends[place[to]] ? begun : ends[place[to]];
      visit(pair, until > start ? measure(start, until) : 0, place[from], place[to]);
    });
    seen.fill(-1);
  };
}

/**
 * Round LM-C107: the times of a case as `walkCaseTimes` gives them, but where steps go on side by side ("CT ordered", the
 * pulse, a lab result, "CT started") the time from the one a step waits for, not the pieces the others cut it into.
 */
/** `like`: the log whose steps that go on side by side count, where `table` is a part of it. */
export function* caseTimesWalk(table: FlatCases, measure: SpanMeasure, like = table): Slices<(index: number, visit: (from: number | null, to: number, seconds: number) => void) => void> {
  const pairs = yield* stepPairSlices(like), paired = new Set(pairs.map(({ to }) => to)), spans = pairs.length ? pairTimes(table, pairs, measure) : null;
  return (index, visit) => {
    walkCaseTimes(table, index, measure, (from, to, _shown, own) => { if (from === null || !paired.has(to)) visit(from, to, own); });
    spans?.(index, (pair, seconds) => visit(pairs[pair].from, pairs[pair].to, seconds));
  };
}

/** Round LM-C111: what `partedTimesWalk` says of a time: a piece the steps going on at once cut a wait into, or the wait itself. */
export type TimePart = "piece" | "wait" | undefined;

/**
 * Round LM-C111: a case's times as `walkCaseTimes` gives them, which add up to how long it took, and beside them the whole
 * waits of steps that go on side by side, which overlap. A time that is a piece of such a wait says so.
 */
export function* partedTimesWalk(table: FlatCases, measure: SpanMeasure): Slices<(index: number, visit: (from: number | null, to: number, shown: number, own: number, part: TimePart) => void) => number> {
  const pairs = yield* stepPairSlices(table), paired = new Set(pairs.map(({ to }) => to)), spans = pairs.length ? pairTimes(table, pairs, measure) : null;
  return (index, visit) => {
    const seconds = walkCaseTimes(table, index, measure, (from, to, shown, own) => visit(from, to, shown, own, from !== null && paired.has(to) ? "piece" : undefined));
    spans?.(index, (pair, own) => visit(pairs[pair].from, pairs[pair].to, own, own, "wait"));
    return seconds;
  };
}

/** How long cases take between them, the pairs all cases together spend most time between first. */
export function stepSpansSlices(table: FlatCases, measure: SpanMeasure): Slices<StepSpan[]> {
  // Round NA: worked out once for the views that ask for it.
  return timeSpansOf(table, [measure], () => timeSpans(table, measure));
}
const timeSpansOf = sharedSlices<StepSpan[]>();

function* timeSpans(table: FlatCases, measure: SpanMeasure): Slices<StepSpan[]> {
  const pairs = yield* stepPairSlices(table);
  if (!pairs.length) return [];
  const lists: number[][] = pairs.map(() => []), each = pairTimes(table, pairs, measure);
  yield* inChunks(table.ids.length, (from, to) => { for (let index = from; index < to; index++) each(index, (pair, seconds) => { lists[pair].push(seconds); }); });
  return pairs.flatMap((pair, at) => {
    const own = ascending(lists[at]);
    return own.length ? [{ ...pair, cases: own.length, median: middleOf(own), p90: own[Math.ceil(0.9 * own.length) - 1], total: own.reduce((sum, value) => sum + value, 0) }] : [];
  }).filter((span) => span.total > 0).sort((a, b) => b.total - a.total);
}

export const stepSpansTable = (spans: readonly StepSpan[], names: readonly string[], working: boolean): SheetTable => {
  const unit = working ? "working hours" : "hours";
  return { name: "Steps side by side", columns: [{ header: "From" }, { header: "To" }, { header: "Cases", kind: "count" }, { header: `Half within (${unit})`, kind: "hours" }, { header: `Nine in ten within (${unit})`, kind: "hours" }],
    rows: spans.map(({ from, to, cases, median, p90 }) => [names[from], names[to], cases, hours(median), hours(p90)]) };
};
