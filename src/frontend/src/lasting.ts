// Round LM-C278: logs whose cases last until something ends them: policies, subscriptions, memberships, rentals.
//
// An insurer's policies have a premium collected every quarter until they are cancelled. At least half of the cases with
// "Recibo cobrado" end with it, so it was read as an end: "Of the cases that are over, 73% end with “Recibo cobrado” and
// 27% with “Anulada”", of policies that were all in force, and "half the cases finish within 275 days", which was how long
// ago they had been taken out. A step after which cases mostly go on, again and again, and which is the last one only of
// those that came to it so lately that they would not have gone on yet, ends nothing: the log does.
import { shownEndMarks } from "./end-marks";
import type { FlatCases } from "./flat-cases";
import { shareText } from "./share-words";
import { inChunks, type Slices } from "./slices";
import { ascending } from "./sorted";
import { usualWait } from "./usual-waits";

/** Cases that end with such a step, at least; the part of them that came to it less than its usual wait ago; and that wait as a part of the log's time, at most. */
const FEWEST = 20, LATELY = 0.8, SHORT = 1 / 3;

/**
 * `usual` (1 for each step that is an end) without those the log cuts off: gone on from at least as often as not, and stood at only lately.
 * `last`: calls back with the last step and its time of each case.
 */
export function withoutLasting(names: readonly string[], usual: Uint8Array, ending: ArrayLike<number>, waits: readonly (readonly number[])[], last: (tell: (step: number, time: number) => void) => void, span: readonly [number, number]): Uint8Array {
  const marked = new Set(shownEndMarks()), within = names.map((name, step) => {
    if (!usual[step] || marked.has(name) || ending[step] < FEWEST || waits[step].length < ending[step]) return NaN;
    const wait = usualWait(waits[step]);
    return wait > 0 && wait <= SHORT * (span[1] - span[0]) ? wait : NaN;
  });
  if (within.every(Number.isNaN)) return usual;
  const lately = new Float64Array(names.length);
  last((step, time) => { if (span[1] - time <= within[step]) lately[step]++; });
  return usual.map((is, step) => lately[step] >= LATELY * ending[step] && lately[step] > 0 ? 0 : is);
}

/**
 * Whether the cases of a table last so: a step at least half of the cases with it stand at when the log ends, all still
 * running (`running`, by case-target.ts); where steps have starts, a last one that has not ended says nothing of the kind.
 */
export function* lastingSlices({ offsets, steps, starts, names, ids }: Pick<FlatCases, "offsets" | "steps" | "starts" | "names" | "ids">, running: Uint8Array, state: number): Slices<boolean> {
  if (starts) return false;
  const withStep = new Int32Array(names.length), stand = new Int32Array(names.length), seen = new Int32Array(names.length).fill(-1);
  yield* inChunks(ids.length, (from, to) => { for (let index = from; index < to; index++) {
    for (let at = offsets[index]; at < offsets[index + 1]; at++) if (seen[steps[at]] !== index) { seen[steps[at]] = index; withStep[steps[at]]++; }
    if (running[index] === state && offsets[index + 1] > offsets[index]) stand[steps[offsets[index + 1] - 1]]++;
  } });
  return stand.some((cases, step) => cases >= FEWEST && 2 * cases >= withStep[step]);
}

/** How many of such cases are over by a time after their start. */
export interface Leaving { within: string; share: number; }

const DAY = 86_400_000;
const TIMES: readonly (readonly [days: number, words: string])[] = [[1, "a day"], [7, "a week"], [30.4, "a month"], [91.3, "3 months"], [182.6, "6 months"], [365.25, "a year"], [730.5, "2 years"], [1826.25, "5 years"]];
/** Cases that must have been there for so long, at least, and as a part of all; and the times told. */
const AT_RISK = 30, AT_RISK_SHARE = 0.1, TOLD = 3;

/**
 * "11% within 3 months, 19% within 6 months and 31% within a year": of cases that began at any time, most of which still
 * go on, counted as those are who live on (Kaplan and Meier). `over`: 1 for each case that ended; `running`: 1 for one that still goes on.
 */
export function* leavingSlices({ offsets, ends, ids }: Pick<FlatCases, "offsets" | "ends" | "ids">, over: (index: number) => boolean, running: (index: number) => boolean): Slices<Leaving[]> {
  const size = ids.length, first = new Float64Array(size).fill(NaN), last = new Float64Array(size).fill(NaN);
  let logEnd = -Infinity;
  yield* inChunks(size, (from, to) => { for (let index = from; index < to; index++) for (let at = offsets[index]; at < offsets[index + 1]; at++) {
    const time = ends[at];
    if (Number.isNaN(time)) continue;
    if (!(first[index] <= time)) first[index] = time;
    if (!(last[index] >= time)) last[index] = time;
    if (time > logEnd) logEnd = time;
  } });
  const left: number[] = [], stay: number[] = [];
  yield* inChunks(size, (from, to) => { for (let index = from; index < to; index++) if (!Number.isNaN(first[index])) { if (over(index)) left.push(last[index] - first[index]); else stay.push((running(index) ? logEnd : last[index]) - first[index]); } });
  const gone = ascending(left), others = ascending(stay), all = gone.length + others.length, found: Leaving[] = [];
  let kept = 1, at = 0, beside = 0;
  for (const [days, within] of TIMES) {
    for (; at < gone.length && gone[at] <= days * DAY; at++) {
      while (beside < others.length && others[beside] < gone[at]) beside++;
      kept *= 1 - 1 / (all - at - beside);
    }
    let there = beside;
    while (there < others.length && others[there] < days * DAY) there++;
    if (all - at - there < Math.max(AT_RISK, AT_RISK_SHARE * all)) break;
    if (1 - kept >= 0.01 && shareText(1 - kept, 1) !== (found.length ? shareText(found[found.length - 1].share, 1) : "")) found.push({ within, share: 1 - kept });
  }
  return found.slice(-TOLD);
}
