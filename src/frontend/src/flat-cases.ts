// Round LM-C66: a log's cases as flat arrays: each case's steps in order and
// when they started and ended. Two groups of cases are compared on it
// (compare.ts), and the log as opened is kept this way beside its filtered
// views (about 12 bytes an event, 20 with step starts), so the cases a filter
// left out can still be read against those it kept.

import { eventTimes } from "./attribute-breakdown";
import { inChunks, type Slices } from "./slices";
import { caseSteps, findStartSource } from "./step-durations";
import type { Trace } from "./types";

export interface FlatCases {
  /** The names `steps` refers to. */
  names: readonly string[];
  ids: readonly string[];
  /** Case `c` holds the steps from offsets[c] up to offsets[c + 1]. */
  offsets: Int32Array;
  steps: Int32Array;
  /** When each step ended (ms), NaN without a readable time. */
  ends: Float64Array;
  /** When each step started (ms), NaN where not recorded; null for a log without step starts. */
  starts: Float64Array | null;
}

/** `within` (far-dates.ts): times outside it stand for no date and are not read as times. */
export function* flatCaseSlices(traces: readonly Trace[], names: readonly string[], within?: readonly [number, number] | null): Slices<FlatCases> {
  const source = findStartSource(traces);
  let events = 0;
  for (const trace of traces) events += trace.events.length;
  const offsets = new Int32Array(traces.length + 1), steps = new Int32Array(events), ends = new Float64Array(events);
  const starts = source ? new Float64Array(events) : null;
  const near = (time: number) => within && (time < within[0] || time > within[1]) ? NaN : time;
  let at = 0;
  yield* inChunks(traces.length, (from, to) => {
    for (let index = from; index < to; index++) {
      const trace = traces[index];
      if (source) for (const step of caseSteps(trace, source)) {
        steps[at] = step.activity;
        ends[at] = near(step.end);
        starts![at++] = step.startEvent === undefined ? NaN : near(step.start);
      } else {
        const times = eventTimes(trace);
        for (let event = 0; event < times.length; event++) { steps[at] = trace.events[event].activity; ends[at++] = near(times[event]); }
      }
      offsets[index + 1] = at;
    }
  });
  return {
    names, ids: traces.map((trace) => trace.case_id), offsets,
    steps: at < events ? steps.slice(0, at) : steps, ends: at < events ? ends.slice(0, at) : ends,
    starts: starts && at < events ? starts.slice(0, at) : starts,
  };
}

/** The log as opened, kept for its filtered views; `id` names the file and how it was read. */
let whole: { id: string; table: FlatCases } | null = null;

export function keepWholeCases(id: string, table: FlatCases): void { whole = { id, table }; }
export const wholeFlatCases = (id: string | undefined): FlatCases | null => whole && whole.id === id ? whole.table : null;
