// Round LM-C165: how far the cases of each group get, in a log that cases leave off in all along the way.
//
// Whoever runs a sign-up asks whether phones get as far as desktops, or the new form further than the old one. Compare
// said "phones typically take 43 minutes, the others 20 hours", which is only that more of them leave off before the first
// long wait, and that "27% of them end with “Email confirmed”". Here it is how many get to each step, how many of those go no
// further, and how long those take that get to the end.
import { RUNNING, STOPPED } from "./case-target";
import { errorsAmong } from "./chance";
import type { SpanMeasure } from "./attribute-breakdown";
import type { FlatCases } from "./flat-cases";
import { inChunks, sharedSlices, type Slices } from "./slices";

/** Where no more leave off than this in all, by these many steps, they are single cases and no way cases go. */
const DROP_SHARE = 0.15, DROP_STEPS = 3, DROP_CASES = 50;
/** Of those that come to a step this many must leave off there to count. */
const DROP_AT_STEP = 0.03, DROP_AT_LEAST = 5;
/** A case of more steps than this is no one's way to an end. */
export const LONGEST_WAY = 200;

/** What is known of the cases of a log: `early` leave off, `leftAt` of them at each step, `withStep` come to each, and `ways` counts the different steps of those that get to an end, in the order they first come. */
export interface LeavingOff { cases: number; early: number; leftAt: ArrayLike<number>; withStep: ArrayLike<number>; ways: ReadonlyMap<string, number>; }

/** Too few leave off for more to be asked. */
export const fewLeave = (early: number, cases: number): boolean => early < DROP_CASES || early < DROP_SHARE * cases;

/** Round LM-C164: the steps cases take one after the other where they leave off all along them, one way that hardly any of them goes around; null elsewhere. */
export function leftAlong({ cases, early, leftAt, withStep, ways }: LeavingOff): number[] | null {
  if (fewLeave(early, cases)) return null;
  // The way most of the cases that get to an end take, each step where it comes first.
  let usual = "", most = 0;
  for (const [way, count] of ways) if (count > most) { usual = way; most = count; }
  const steps = usual.split(" ").map(Number);
  if (!most || steps.length <= DROP_STEPS) return null;
  // One more step that many skip is not on the way.
  for (let at = 1; at < steps.length; at++) if (withStep[steps[at]] > 1.02 * withStep[steps[at - 1]]) return null;
  const along = steps.reduce((sum, step) => sum + leftAt[step], 0), losing = steps.filter((step) => leftAt[step] >= Math.max(DROP_AT_LEAST, DROP_AT_STEP * withStep[step])).length;
  return along >= 0.8 * early && losing >= DROP_STEPS ? steps : null;
}

/** Of one group: the cases that may be told of, those that come to each step of the way, and those that go no further. */
export interface FarCounts {
  /** Its cases, but for those still running that have not come to the step yet: `of[s]` for step s of the way. */
  of: readonly number[];
  came: readonly number[];
  /** Those that came to it and do not still wait there; and of them, those that left off. */
  past: readonly number[];
  left: readonly number[];
  /** How long each case that got to an end took (seconds). */
  took: readonly number[];
}

export interface HowFar { /** The steps, in the order cases take them. */ steps: readonly number[]; groups: readonly FarCounts[]; }

/** The steps of the way (`leftAlong`) that the cases marked in `member`, or all of them, leave off along; null for a log that is no such way. */
function* waySlices({ ids, offsets, steps, names }: FlatCases, running: Uint8Array, member: Uint8Array | null): Slices<number[] | null> {
  let cases = 0, early = 0;
  yield* inChunks(ids.length, (from, to) => { for (let index = from; index < to; index++) if (!member || member[index]) { cases++; if (running[index] === STOPPED) early++; } });
  if (fewLeave(early, cases)) return null;
  const width = names.length, seen = new Int32Array(width).fill(-1), withStep = new Uint32Array(width), leftAt = new Uint32Array(width), ways = new Map<string, number>();
  yield* inChunks(ids.length, (from, to) => { for (let index = from; index < to; index++) {
    if (member && !member[index] || offsets[index] === offsets[index + 1]) continue;
    const way: number[] = [];
    for (let at = offsets[index]; at < offsets[index + 1]; at++) if (seen[steps[at]] !== index) { seen[steps[at]] = index; withStep[steps[at]]++; way.push(steps[at]); }
    if (running[index] === STOPPED) leftAt[steps[offsets[index + 1] - 1]]++;
    else if (running[index] !== RUNNING && offsets[index + 1] - offsets[index] <= LONGEST_WAY) { const key = way.join(" "); ways.set(key, (ways.get(key) ?? 0) + 1); }
  } });
  return leftAlong({ cases, early, leftAt, withStep, ways });
}

/** The steps of the way cases leave off along, and 1 for each case that left off. */
export interface Leavers { steps: readonly number[]; left: Uint8Array; }

/**
 * Round LM-C166: the cases that left off, in a log that cases leave off in all along the way; null elsewhere. How long
 * such a case lasted says how far it came: "since May cases take 13 hours less" was only that more of them left at the price.
 */
export const leaverSlices = (table: FlatCases, running: Uint8Array): Slices<Leavers | null> => leaversOf(table, [running], function* () {
  const steps = yield* waySlices(table, running, null);
  return steps && { steps, left: running.map((state) => Number(state === STOPPED)) };
});
const leaversOf = sharedSlices<Leavers | null>();

/** How far the cases of each of `size` groups get: `into` names the groups a case is in. Null for a log that is no such way, or where fewer than two groups have cases that get to its end. */
export function* howFarSlices(table: FlatCases, running: Uint8Array | null, size: number, groupsOf: (index: number, into: (group: number) => void) => void, measure: SpanMeasure): Slices<HowFar | null> {
  if (!running) return null;
  const { ids, offsets, steps, ends, starts, names } = table, width = names.length, member = new Uint8Array(ids.length);
  yield* inChunks(ids.length, (from, to) => { for (let index = from; index < to; index++) groupsOf(index, () => { member[index] = 1; }); });
  const along = yield* waySlices(table, running, member);
  if (!along) return null;
  const place = new Int32Array(width).fill(-1), none = () => Array.from({ length: size }, () => new Array<number>(along.length).fill(0));
  along.forEach((step, at) => { place[step] = at; });
  const own = new Array<number>(size).fill(0), came = none(), waiting = none(), left = none(), yet = none(), took: number[][] = Array.from({ length: size }, () => []);
  yield* inChunks(ids.length, (from, to) => { for (let index = from; index < to; index++) {
    if (!member[index]) continue;
    const begin = offsets[index], end = offsets[index + 1], runs = running[index] === RUNNING, reached = new Set<number>();
    let first = Infinity, last = -Infinity;
    for (let at = begin; at < end; at++) {
      if (place[steps[at]] >= 0) reached.add(place[steps[at]]);
      const start = starts && starts[at] <= ends[at] ? starts[at] : ends[at];
      if (start < first) first = start;
      if (ends[at] > last) last = ends[at];
    }
    const at = begin < end ? place[steps[end - 1]] : -1, seconds = running[index] === 0 && first <= last ? measure(first, last) : NaN;
    groupsOf(index, (group) => {
      own[group]++;
      for (const step of reached) came[group][step]++;
      if (runs) { for (let step = 0; step < along.length; step++) if (!reached.has(step)) yet[group][step]++; if (at >= 0) waiting[group][at]++; }
      else if (running[index] === STOPPED && at >= 0) left[group][at]++;
      if (!Number.isNaN(seconds)) took[group].push(seconds);
    });
  } });
  const end = along.length - 1;
  if (came.filter((group) => group[end] > 0).length < 2) return null;
  return { steps: along, groups: own.map((all, group) => ({ of: yet[group].map((some) => all - some), came: came[group], past: came[group].map((some, step) => some - waiting[group][step]), left: left[group], took: took[group] })) };
}

/** Whether, of the cases of one group beside those of another, more get to each step (`came`), and more go no further there (`left`), than chance would have it. */
export interface FarApart { came: readonly boolean[]; left: readonly boolean[]; }
export function farApart(a: FarCounts, b: FarCounts, apart: (a: number, ofA: number, b: number, ofB: number, errors: number) => boolean, times = 1): FarApart {
  const errors = errorsAmong(2 * a.came.length * times);
  return { came: a.came.map((own, step) => apart(own, a.of[step], b.came[step], b.of[step], errors)), left: a.left.map((own, step) => apart(own, a.past[step], b.left[step], b.past[step], errors)) };
}
/** The steps at which more or fewer of the first go no further, those where most of its cases are lost or kept by it first: a tenth more of the 2,000 that come to one is more than a fifth more of the 100 that come to another. */
export function farGaps(a: FarCounts, b: FarCounts, { left }: FarApart): number[] {
  const weight = (step: number) => Math.abs(a.left[step] / a.past[step] - b.left[step] / b.past[step]) * (a.came[step] / a.of[step] + b.came[step] / b.of[step]);
  return left.map((_, step) => step).filter((step) => left[step]).sort((x, y) => weight(y) - weight(x));
}
