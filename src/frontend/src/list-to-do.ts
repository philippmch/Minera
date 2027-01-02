// Round LM-C367: a list of things to do: tickets, tasks, requests, repairs, each with the day it came in and the day it was closed.
//
// Those still open have the first step alone, or one more that says so ("In Progress"), and counted as done within no time: "median case duration 8 days"
// stood over "it typically takes 10 days", and whoever had most open tickets seemed the quickest. How long they will take nobody knows yet, so wherever it
// is said how long cases take, only those that are over count.
import type { FlatCases } from "./flat-cases";
import { inChunks, type Slices } from "./slices";
import { saysItIsOpen } from "./verdict-words";

/** Steps a case of such a list has at most. */
export const LISTED_STEPS = 2;
/** Cases that must be over for their times to stand for the list, and the open ones beside them from which on these change what is said: what its tickets lay open for adds up to nothing anybody spent, as the hours a machine stood still do. */
export const DONE_ONES = 5, STILL_TO_DO = 0.03;

/** The cases of such a list that are not over, 1 each; null in any other log. `running`: those known to go on, or to have been left lying, by any other sign. */
export function* toDoSlices({ ids, offsets, steps, starts, names }: FlatCases, running: ArrayLike<number> | null): Slices<Uint8Array | null> {
  const size = ids.length, said = new Map<number, boolean>(), open = new Uint8Array(size);
  if (starts || !size || offsets[1] === offsets[0]) return null;
  const says = (step: number) => { let own = said.get(step); if (own === undefined) said.set(step, own = saysItIsOpen(names[step])); return own; };
  const from = steps[offsets[0]];
  let listed = true, waiting = 0;
  yield* inChunks(size, (first, end) => { for (let index = first; index < end && listed; index++) {
    const own = offsets[index], count = offsets[index + 1] - own, last = steps[offsets[index + 1] - 1];
    if (count < 1 || count > LISTED_STEPS || steps[own] !== from || count > 1 && last === from) { listed = false; return; }
    if (count > 1 && !says(last) && !running?.[index]) continue;
    open[index] = 1; waiting++;
  } });
  return listed && size - waiting >= DONE_ONES && waiting >= STILL_TO_DO * (size - waiting) ? open : null;
}
