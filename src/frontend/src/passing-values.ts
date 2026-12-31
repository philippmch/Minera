// Round SD: a value cases only come by as they last longer.
//
// A line of circuit boards works in three shifts, and since August its boards wait seven hours longer for a tester. "Since Aug 2025 cases with
// shift “Night” make up 75% of all, 56% before", and the same of "Early", were the lines right below that, as if the nights had changed. As much
// of the work was done at night as ever: whoever waits longer is there when more shifts come and go. So it is with the clerk, the depot, the
// machine or the weekday that stands with each step. A value of such a column is told as more common only where more of the steps have it as well.
import type { CasePeriods } from "./log-parts";
import { cellIn, eventsIn } from "./lean-cases";
import type { ShareChange } from "./share-changes";
import { inChunks, type Slices } from "./slices";
import type { Trace } from "./types";

/** The part of the cases that must have several values for the column to be one of single steps, and what of the change must be left among the steps. */
const SEVERAL = 0.1, LEFT = 0.5;

/** Whether more (or fewer) cases have the value of `key` only because they last longer (or are over sooner). */
export function* onlyAsTheyLastSlices(traces: readonly Trace[], { deed, group, at, cases, held, periods }: Pick<ShareChange, "deed" | "group" | "at" | "cases" | "held" | "periods">, key: string, { of }: CasePeriods): Slices<boolean> {
  if (deed.kind !== "of" || !held[0] || !held[1]) return false;
  const value = deed.group.id, all = [0, 0], own = [0, 0];
  let known = 0, several = 0;
  yield* inChunks(traces.length, (from, to) => { for (let index = from; index < to; index++) {
    if (!periods[of[index]]?.usable || group && !group.holds(index)) continue;
    const side = Number(of[index] >= at), size = eventsIn(traces[index]);
    let first: string | null = null, more = false;
    for (let place = 0; place < size; place++) {
      const cell = cellIn(traces[index], place, key);
      if (!cell) continue;
      all[side]++;
      if (cell === value) own[side]++;
      if (first === null) first = cell; else if (cell !== first) more = true;
    }
    if (first !== null) known++;
    if (more) several++;
  } });
  if (several < SEVERAL * known || !own[0] || !own[1]) return false;
  const told = Math.log(held[1] / cases[1] / (held[0] / cases[0])), left = Math.log(own[1] / all[1] / (own[0] / all[0]));
  return Math.sign(told) !== Math.sign(left) || Math.abs(left) < LEFT * Math.abs(told);
}
