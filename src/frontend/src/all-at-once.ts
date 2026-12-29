// Round LM-C277: what was done to all cases at once.
//
// A gym raised its prices on 1 September: each of its 2,200 members had "Price changed" that morning, whether they had just joined, had an
// induction or were back from a break. Of the cases that were over 52% "ended" with it, half of the different paths differed by where
// it came, and that whoever has an induction cancels less was lost under "63% of the cases going through “Induction” end with “Price
// changed”". A move to a new system, a yearly reminder and a change of terms are the same. Such a step says when something was done, not
// how a case goes, and the page offers to leave it out.
//
// A step that comes on set days because cases wait for them (set-days.ts) comes after the one before it: there it is told what for.
import type { FlatCases } from "./flat-cases";
import { clockOffset, type LogClock } from "./log-clock";
import { inChunks, type Slices } from "./slices";

export interface AllAtOnce { step: number; /** The day ("2025-09-01"), and the cases it came to then. */ day: string; cases: number; }

const DAY = 86_400_000;
/** Cases it comes to at least, and the part of all; the part of them on the one day. */
const FEWEST = 50, PART = 0.05, ON_THE_DAY = 0.95;
/** Steps that come right before it at least (each in this part of the cases), and the part of the commonest at most; days on which the cases had come to those. */
const BEFORE = 3, EACH = 0.05, COMMONEST = 0.65, DAYS = 20;

/** The step that came to cases at all stages on one single day, the one with most cases first; null where there is none. */
export function* allAtOnceSlices({ names, offsets, steps, ends, ids }: FlatCases, clock: LogClock): Slices<AllAtOnce | null> {
  const size = ids.length, count = names.length, fewest = Math.max(FEWEST, PART * size);
  if (count < BEFORE + 1) return null;
  const dayOf = (time: number) => Math.floor((time + 60_000 * clockOffset(clock, time)) / DAY);
  // Most steps come on more days than one within a few cases, and are not looked at any further.
  const day = new Float64Array(count).fill(NaN), on = new Int32Array(count), other = new Int32Array(count), seen = new Int32Array(count).fill(-1);
  yield* inChunks(size, (from, to) => { for (let index = from; index < to; index++) for (let at = offsets[index]; at < offsets[index + 1]; at++) {
    const step = steps[at];
    if (other[step] > (1 - ON_THE_DAY) * size || Number.isNaN(ends[at])) continue;
    const own = dayOf(ends[at]);
    // The first one that comes twice in a row: a stray one before it is not the day.
    if (own === day[step]) { if (seen[step] !== index) { seen[step] = index; on[step]++; } } else if (on[step] <= 1) { other[step] += on[step]; day[step] = own; on[step] = 1; seen[step] = index; } else other[step]++;
  } });
  const found = names.map((_, step) => step).filter((step) => on[step] >= fewest && on[step] >= ON_THE_DAY * (on[step] + other[step])).sort((a, b) => on[b] - on[a]);
  for (const step of found) {
    const before = new Map<number, number>(), days = new Set<number>();
    let first = 0;
    yield* inChunks(size, (from, to) => { for (let index = from; index < to; index++) for (let at = offsets[index]; at < offsets[index + 1]; at++) if (steps[at] === step) {
      if (at === offsets[index]) first++; else { before.set(steps[at - 1], (before.get(steps[at - 1]) ?? 0) + 1); if (!Number.isNaN(ends[at - 1])) days.add(dayOf(ends[at - 1])); }
      break;
    } });
    const all = on[step] + other[step], often = [...before.values()];
    if (first <= EACH * all && often.filter((cases) => cases >= EACH * all).length >= BEFORE && Math.max(...often) <= COMMONEST * all && days.size >= DAYS)
      return { step, day: new Date(day[step] * DAY).toISOString().slice(0, 10), cases: on[step] };
  }
  return null;
}
