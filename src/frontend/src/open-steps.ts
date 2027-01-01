// Round LM-C187: cases whose last step has started and not ended.
//
// A ward list holds a row with an admission and no discharge for each patient who is still there. Such a step stands in
// the log at its start (csv-open-ends.ts), and as wards are where stays end, the case counted as over: "22% of the cases
// end with “Innere Medizin”" held the 14 patients still in their beds, and their stays had the length of the wards before.
// The log as opened has no start time for such a step, which so far read as "took an unknown time". It is told from a
// moment ("Discharged", which never has two times) and from a start nobody wrote down by the other times of the step and
// by the rest of the log.
import { eventTimes } from "./attribute-breakdown";
import type { FlatCases } from "./flat-cases";
import { inChunks, sharedSlices, type Slices } from "./slices";
import { openByRows, shownStillOpen } from "./still-open";
import type { Trace } from "./types";

/** A step that has two times mostly, and so often at least, is one that takes time. */
const TIMED = 0.8, FEWEST = 5;
/** Where the steps on the way lack their start this often, it was not written down, and says nothing at the end either. */
const LACKING = 0.03;
/** Standing there this many times as long as any other did, a step was more likely never closed. */
const FORGOTTEN = 2;

/** 1 for each case whose last step still runs when the log ends (`end`, ms); null where the log does not say when steps start, or none does. */
export const unendedSlices = (table: FlatCases, end: number): Slices<Uint8Array | null> => unendedOf(table, [end, shownStillOpen()], function* () {
  return withOpenRows(yield* findUnended(table, end), table.ids, ({ offsets, ends }) => (index) => { let last = NaN; for (let at = offsets[index]; at < offsets[index + 1]; at++) if (!(ends[at] <= last) && !Number.isNaN(ends[at])) last = ends[at]; return last; }, table, end);
});
/** Round LM-C299: the value of a case that runs as the file has steps of it nobody has done yet (still-open.ts). */
export const OPEN_ROWS = 2;
function withOpenRows<Of>(unended: Uint8Array | null, ids: readonly string[], lastOf: (of: Of) => (index: number) => number, of: Of, end: number): Uint8Array | null {
  const open = openByRows(ids, lastOf(of), end);
  if (!open) return unended;
  for (let index = 0; index < open.length; index++) open[index] = unended?.[index] ? unended[index] : open[index] && (shownStillOpen()?.seen || shownStillOpen()?.listed ? 1 : OPEN_ROWS);
  return open;
}
const unendedOf = sharedSlices<Uint8Array | null>();

function* findUnended({ offsets, steps, starts, ends, names }: FlatCases, end: number): Slices<Uint8Array | null> {
  if (!starts) return null;
  const size = offsets.length - 1, begun = new Uint32Array(names.length), bare = new Uint32Array(names.length), longest = new Float64Array(names.length), open: number[] = [];
  // Of the steps on the way: how many there are of each, and how many of them have no start.
  const passed = new Uint32Array(names.length), without = new Uint32Array(names.length);
  yield* inChunks(size, (from, to) => { for (let index = from; index < to; index++) {
    let last = -1;
    for (let at = offsets[index]; at < offsets[index + 1]; at++) if (!Number.isNaN(ends[at]) && (last < 0 || ends[at] >= ends[last])) last = at;
    if (last < 0) continue;
    for (let at = offsets[index]; at < offsets[index + 1]; at++) {
      if (Number.isNaN(ends[at])) continue;
      const step = steps[at], started = !Number.isNaN(starts[at]);
      if (at !== last) { passed[step]++; if (!started) without[step]++; }
      if (!started) { bare[step]++; continue; }
      begun[step]++;
      if (ends[at] - starts[at] > longest[step]) longest[step] = ends[at] - starts[at];
    }
    if (Number.isNaN(starts[last])) open.push(index, last);
  } });
  if (!open.length) return null;
  const takesTime = (step: number) => begun[step] >= FEWEST && longest[step] > 0 && begun[step] >= TIMED * (begun[step] + bare[step]);
  let all = 0, lacking = 0;
  for (let step = 0; step < names.length; step++) if (takesTime(step)) { all += passed[step]; lacking += without[step]; }
  if (lacking > LACKING * all) return null;
  const found = new Uint8Array(size);
  let any = false;
  for (let place = 0; place < open.length; place += 2) {
    const at = open[place + 1], step = steps[at];
    if (takesTime(step) && end - ends[at] <= FORGOTTEN * longest[step]) { found[open[place]] = 1; any = true; }
  }
  return any ? found : null;
}

const LIFECYCLE_START = /^start$/i, LIFECYCLE_COMPLETE = /^(complete|completed|end|finish|finished)$/i;

/** The same for a log with an event for the start and one for the end of a step (XES): the last event of a case is a start. */
export function* begunLastSlices(traces: readonly Trace[], steps: number, end: number): Slices<Uint8Array | null> {
  return byOpenRows(yield* findBegunLast(traces, steps, end), traces, end);
}
/** The cases of a log whose steps have no start of their own, with those the file has open steps of. */
export const byOpenRows = (unended: Uint8Array | null, traces: readonly Trace[], end: number): Uint8Array | null =>
  withOpenRows(unended, shownStillOpen() ? traces.map(({ case_id }) => case_id) : [], () => (index) => { let last = NaN; for (const time of eventTimes(traces[index])) if (!Number.isNaN(time) && !(time <= last)) last = time; return last; }, null, end);
function* findBegunLast(traces: readonly Trace[], steps: number, end: number): Slices<Uint8Array | null> {
  const starts = new Uint32Array(steps), ended = new Uint32Array(steps), longest = new Float64Array(steps), open: [number, number, number][] = [];
  yield* inChunks(traces.length, (from, to) => { for (let index = from; index < to; index++) {
    const { events } = traces[index], times = eventTimes(traces[index]), running = new Map<number, number>();
    for (let at = 0; at < events.length; at++) {
      const { activity, lifecycle } = events[at];
      if (activity < 0 || activity >= steps || Number.isNaN(times[at])) continue;
      if (LIFECYCLE_START.test(lifecycle ?? "")) { starts[activity]++; running.set(activity, times[at]); if (at === events.length - 1) open.push([index, activity, times[at]]); continue; }
      const begun = running.get(activity);
      if (begun === undefined || !LIFECYCLE_COMPLETE.test(lifecycle ?? "")) continue;
      running.delete(activity); ended[activity]++;
      if (times[at] - begun > longest[activity]) longest[activity] = times[at] - begun;
    }
  } });
  const found = new Uint8Array(traces.length);
  for (const [index, step, since] of open) if (ended[step] >= FEWEST && ended[step] >= TIMED * starts[step] && end - since <= FORGOTTEN * longest[step]) found[index] = 1;
  return found.includes(1) ? found : null;
}
