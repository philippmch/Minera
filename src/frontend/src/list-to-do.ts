// Round LM-C367: a list of things to do: tickets, tasks, requests, repairs, each with the day it came in and the day it was closed.
//
// Those still open have the first step alone, or one more that says so ("In Progress"), and counted as done within no time: "median case duration 8 days"
// stood over "it typically takes 10 days", and whoever had most open tickets seemed the quickest. How long they will take nobody knows yet, so wherever it
// is said how long cases take, only those that are over count.
//
// Round LM-C368: and one with more dates a case: a helpdesk's tickets with the first response, the day they were resolved and the day they were closed, applicants,
// purchase requests, repairs. Their steps come once each at most, and a case is open that has not come to an end yet.
import { RUNNING, STOPPED } from "./case-target";
import type { FlatCases } from "./flat-cases";
import { stepsIn } from "./lean-cases";
import { inChunks, type Slices } from "./slices";
import type { Trace } from "./types";
import { saysItIsOpen } from "./verdict-words";
import { shownKeptOpen } from "./watched-span";

/** Steps a case of such a list has at most: a table has no more columns of dates than that. */
export const LISTED_STEPS = 12;
/** Up to so many, a case is open that has the first step alone, whatever else is known of it. */
const TWO_DATES = 2;
/** Cases that must be over for their times to stand for the list, and the open ones beside them from which on these change what is said: what its tickets lay open for adds up to nothing anybody spent, as the hours a machine stood still do. */
export const DONE_ONES = 5, STILL_TO_DO = 0.03;

/** Of the cases, those that may begin with another step than the others: a ticket or two whose first date is missing. */
const BEGIN_ELSEWHERE = 0.02;
/** The step the cases begin with, by how many begin with each; null where they do with different ones. */
function beginStep(firsts: ReadonlyMap<number, number>, cases: number): number | null {
  const [step, count] = [...firsts].reduce((most, own) => own[1] > most[1] ? own : most, [-1, 0]);
  return count > 0 && cases - count <= BEGIN_ELSEWHERE * cases ? step : null;
}

/** Whether one of these steps comes twice. */
function again(steps: ArrayLike<number>, from: number, to: number): boolean {
  for (let at = from + 1; at < to; at++) for (let before = from; before < at; before++) if (steps[before] === steps[at]) return true;
  return false;
}

/** Whether the cases can be such a list, by their steps alone: without reading anything else of a log of millions of events. */
export function* mayBeListed(traces: readonly Trace[]): Slices<boolean> {
  const firsts = new Map<number, number>();
  let may = traces.length > 0;
  yield* inChunks(traces.length, (first, end) => { for (let index = first; index < end && may; index++) {
    const own = stepsIn(traces[index]);
    may = own.length > 0 && own.length <= LISTED_STEPS && !again(own, 0, own.length);
    firsts.set(own[0], (firsts.get(own[0]) ?? 0) + 1);
  } });
  return may && beginStep(firsts, traces.length) !== null;
}

/** The cases of such a list that are not over, 1 each; null in any other log. `running`: those known to go on (RUNNING), or to have been left lying (STOPPED), by any other sign. */
export function* toDoSlices({ ids, offsets, steps, starts, names }: FlatCases, running: ArrayLike<number> | null): Slices<Uint8Array | null> {
  const size = ids.length, said = new Map<number, boolean>(), open = new Uint8Array(size);
  if (starts || !size || offsets[1] === offsets[0] || shownKeptOpen()) return null;
  const says = (step: number) => { let own = said.get(step); if (own === undefined) said.set(step, own = saysItIsOpen(names[step])); return own; };
  const firsts = new Map<number, number>();
  let listed = true, waiting = 0, still = 0, left = 0, longest = 0;
  yield* inChunks(size, (first, end) => { for (let index = first; index < end && listed; index++) {
    const own = offsets[index], count = offsets[index + 1] - own, last = steps[offsets[index + 1] - 1];
    if (count < 1 || count > LISTED_STEPS || again(steps, own, own + count)) { listed = false; return; }
    firsts.set(steps[own], (firsts.get(steps[own]) ?? 0) + 1);
    if (count > longest) longest = count;
    if (count > 1 && !says(last) && !running?.[index]) continue;
    open[index] = 1; waiting++;
    if (running?.[index] === STOPPED) left++; else if (running?.[index] === RUNNING) still++;
  } });
  if (!listed || beginStep(firsts, size) === null || size - waiting < DONE_ONES || waiting < STILL_TO_DO * (size - waiting)) return null;
  // With more steps it is known by the others alone where a case stands still, and where more were left lying than go on, leaving off there may be how cases end.
  return longest <= TWO_DATES || running && left <= still ? open : null;
}
