// Round SV: a step that comes only because a case is late.
//
// A case that takes long is reminded of, asked after, prolonged. Those with such a step take longer than the others, and where more cases are late there is more of it: it read
// as if the step were what makes them late. Whether it is shows in when it comes: the cases it comes to were behind already.
import { clockStepsSlices } from "./clock-steps";
import type { FlatCases } from "./flat-cases";
import { numberList } from "./number-list";
import { endElsewhereSlices } from "./share-changes";
import { inChunks, type Slices } from "./slices";
import { ascending } from "./sorted";

/** Round SV: the part of what the cases with a step take longer that they were behind already when it came. */
const ALREADY = 0.5;
/** Cases a mean is read from, at least. */
const ENOUGH = 30;
/** And the part of the cases without the step that last as long as it takes to come, for it to be nothing to wait for. */
const AS_LONG = 0.1;
/**
 * Round SV: the rate of a loan not paid out within 30 days is held for longer, so "1.7 days of that come from more cases going through “Rate lock extended”" where an appraiser takes
 * twice as long. Each case with the step is held, where it comes, against those without it that did the step before: how much sooner they were as far, and how much sooner they are over.
 */
export function* lateByThen({ offsets, steps, ends }: Pick<FlatCases, "offsets" | "steps" | "ends">, width: number, step: number, sides: Int8Array): Slices<boolean> {
  if ((yield* clockStepsSlices({ offsets, steps, ends, names: { length: width } })).has(step)) return true;
  // By step, of the cases that do it but not the one asked about: how many, when they first do it and how long they take; and the same of those that come from there to it.
  const others = [new Float64Array(width), new Float64Array(width), new Float64Array(width)], own = [new Float64Array(width), new Float64Array(width), new Float64Array(width)], seen = new Int32Array(width).fill(-1);
  const lasted = numberList(), came = numberList(), after = numberList(), whole = numberList();
  const add = ([cases, times, took]: Float64Array[], at: number, time: number, all: number) => { cases[at]++; times[at] += time; took[at] += all; };
  yield* inChunks(sides.length, (from, to) => { for (let index = from; index < to; index++) if (sides[index] === 1 && offsets[index] < offsets[index + 1]) {
    const first = offsets[index], end = offsets[index + 1], place = steps.subarray(first, end).indexOf(step), all = ends[end - 1] - ends[first];
    if (place < 0) { lasted.push(all); for (let at = first; at < end; at++) if (seen[steps[at]] !== index) { seen[steps[at]] = index; add(others, steps[at], ends[at] - ends[first], all); } }
    else if (place > 0) { came.push(ends[first + place] - ends[first]); after.push(ends[first + place] - ends[first + place - 1]); whole.push(all); const before = steps[first + place - 1]; add(own, before, ends[steps.subarray(first, end).indexOf(before) + first] - ends[first], all); }
  } });
  let known = 0, cases = 0, behind = 0, longer = 0;
  for (let at = 0; at < width; at++) {
    cases += own[0][at];
    if (!own[0][at] || others[0][at] < ENOUGH) continue;
    known += own[0][at]; behind += own[1][at] - own[0][at] * others[1][at] / others[0][at]; longer += own[2][at] - own[0][at] * others[2][at] / others[0][at];
  }
  return known >= Math.max(ENOUGH, ALREADY * cases) && longer > 0 && behind >= ALREADY * longer || byTheClock(ascending(lasted.all()), ascending(came.all()), ascending(after.all())) || onlyOfThoseLeft(ascending(lasted.all()), came.all(), whole.all()) || (yield* asLateWithout({ offsets, steps, ends }, width, step, sides, lasted.all(), whole.all()));
}

/** Steps of which it is asked how long cases wait there, at most. */
const WAITED_AT = 12;
/**
 * Round SW: who waits for a permit for two weeks calls, and does not wait longer for having called. At the step before they were no later than others: it is the wait they are in that is long. So each case
 * with the step is held against those without it that had waited as long after the same step before it: where that leaves less than half of what they take longer, the step makes nobody wait.
 */
function* asLateWithout({ offsets, steps, ends }: Pick<FlatCases, "offsets" | "steps" | "ends">, width: number, step: number, sides: Int8Array, lasted: Float64Array, whole: Float64Array): Slices<boolean> {
  if (lasted.length < ENOUGH || whole.length < ENOUGH) return false;
  const mean = (values: Float64Array) => values.reduce((sum, value) => sum + value, 0) / values.length, longer = mean(whole) - mean(lasted);
  if (!(longer > 0)) return false;
  // Of the cases with the step, by the step before it: how long after that it came, and how long after that they are over.
  const own = Array.from({ length: width }, () => ({ waits: numberList(), rest: numberList() })), others = own.map(() => ({ waits: numberList(), rest: numberList() })), seen = new Int32Array(width).fill(-1);
  yield* inChunks(sides.length, (from, to) => { for (let index = from; index < to; index++) if (sides[index] === 1 && offsets[index] < offsets[index + 1]) {
    const first = offsets[index], end = offsets[index + 1], place = steps.subarray(first, end).indexOf(step);
    if (place > 0) { const before = ends[first + place - 1], at = own[steps[first + place - 1]]; at.waits.push(ends[first + place] - before); at.rest.push(ends[end - 1] - before); }
  } });
  const asked = own.map((_, at) => at).filter((at) => own[at].waits.length > 0).sort((a, b) => own[b].waits.length - own[a].waits.length).slice(0, WAITED_AT), is = new Uint8Array(width);
  for (const at of asked) is[at] = 1;
  yield* inChunks(sides.length, (from, to) => { for (let index = from; index < to; index++) if (sides[index] === 1 && offsets[index] < offsets[index + 1]) {
    const first = offsets[index], end = offsets[index + 1];
    if (steps.subarray(first, end).includes(step)) continue;
    for (let at = first; at + 1 < end; at++) if (is[steps[at]] && seen[steps[at]] !== index) { seen[steps[at]] = index; others[steps[at]].waits.push(ends[at + 1] - ends[at]); others[steps[at]].rest.push(ends[end - 1] - ends[at]); }
  } });
  let cases = 0, apart = 0;
  for (const at of asked) {
    yield;
    const waits = others[at].waits.all(), rest = others[at].rest.all(), order = Int32Array.from(waits.keys()).sort((a, b) => waits[a] - waits[b]), sum = new Float64Array(order.length + 1);
    for (let place = order.length - 1; place >= 0; place--) sum[place] = sum[place + 1] + rest[order[place]];
    const came = own[at].waits.all(), took = own[at].rest.all();
    for (let one = 0; one < came.length; one++) {
      let low = 0, high = order.length;
      while (low < high) { const middle = low + high >> 1; if (waits[order[middle]] <= came[one]) low = middle + 1; else high = middle; }
      const waiting = order.length - low;
      if (waiting < ENOUGH) continue;
      cases++; apart += took[one] - sum[low] / waiting;
    }
  }
  return cases >= ALREADY * whole.length && apart / cases < (1 - ALREADY) * longer;
}

/** The part of the cases that do a step at most, for it to be one that only comes where a case is late; and they must end as the others do: a bed is asked for patients who stay, not because they are late. */
const FEW_DO = 0.5;
function* fewDo({ offsets, steps, names }: Pick<FlatCases, "offsets" | "steps" | "names">, step: number): Slices<boolean> {
  let cases = 0;
  const all = offsets.length - 1, sides = new Int8Array(all);
  yield* inChunks(all, (from, to) => { for (let index = from; index < to; index++) if (steps.subarray(offsets[index], offsets[index + 1]).includes(step)) { cases++; sides[index] = 1; } });
  return cases > 0 && cases <= FEW_DO * all && !(yield* endElsewhereSlices({ offsets, steps, names }, sides, 1));
}
const comesLate = new WeakMap<Int32Array, Map<number, boolean>>();
/**
 * Round SW: whether a step comes, in the whole log, only because a case is late. "State “Kentucky”, from “Title search ordered” to “Customer called”: typically 7.3 days, the others 4.1" and "from “Insurance
 * confirmed” to “Rate lock extended”" stood among the waits: nobody waits for the customer to call. Worked out once for each step asked about.
 */
export function* onlyWhenLate(table: Pick<FlatCases, "offsets" | "steps" | "ends" | "names">, step: number): Slices<boolean> {
  const known = comesLate.get(table.steps) ?? comesLate.set(table.steps, new Map()).get(table.steps)!;
  let found = known.get(step);
  if (found === undefined) known.set(step, found = (yield* clockStepsSlices(table)).has(step) || (yield* fewDo(table, step)) && (yield* lateByThen(table, table.names.length, step, new Int8Array(table.offsets.length - 1).fill(1))));
  return found;
}

/**
 * Who calls after two weeks is somebody whose loan is not there after two weeks: none of those paid out by then could. So each case with the step is held against those without it that were
 * still going on when it came; where that leaves less than half of what they take longer, the step makes nobody wait. `lasted`: how long the cases without it took, in order.
 */
function onlyOfThoseLeft(lasted: Float64Array, came: Float64Array, whole: Float64Array): boolean {
  if (lasted.length < ENOUGH || came.length < ENOUGH) return false;
  const rest = new Float64Array(lasted.length + 1);
  for (let at = lasted.length - 1; at >= 0; at--) rest[at] = rest[at + 1] + lasted[at];
  let cases = 0, apart = 0, left = 0, still = 0;
  for (let at = 0; at < came.length; at++) {
    let low = 0, high = lasted.length;
    while (low < high) { const middle = low + high >> 1; if (lasted[middle] <= came[at]) low = middle + 1; else high = middle; }
    const going = lasted.length - low;
    still += going / lasted.length;
    if (going < ENOUGH) continue;
    cases++; apart += whole[at] - rest[0] / lasted.length; left += whole[at] - rest[low] / going;
  }
  return cases >= ALREADY * came.length && still >= AS_LONG * came.length && apart > 0 && left < (1 - ALREADY) * apart;
}

/** The part of when it comes that a step comes sooner or later by, at most, in eight of ten cases, for it to come by the clock, and how many times as much the time since the step before differs then. */
const ON_THE_DAY = 0.1, AFTER_ANY = 2;
/**
 * A step that comes on a set day after the start, whenever the step before was done, and by when half of the cases without it are over: a rate that lapses after 22 days is held for longer in
 * each case not paid out by then. `after`: how long after the step before it came. Papers asked for six days after the start are six days after the step before, too: those take their time.
 */
function byTheClock(lasted: Float64Array, came: Float64Array, after: Float64Array): boolean {
  if (lasted.length < ENOUGH || came.length < ENOUGH) return false;
  const at = (sorted: Float64Array, part: number) => sorted[Math.ceil(part * sorted.length) - 1], spread = (sorted: Float64Array) => at(sorted, 0.9) - at(sorted, 0.1), half = at(came, 0.5);
  return spread(came) <= ON_THE_DAY * half && spread(after) > AFTER_ANY * spread(came) && at(lasted, 0.5) <= half;
}
