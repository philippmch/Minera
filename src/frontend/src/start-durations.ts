// Round LM-C40: how long cases take on a log whose steps' starts come from a
// column of their own ("Beginn", "Start Time"), measured as Timing and the
// Event log measure them: from each case's first step start to its last
// end. The server's figures (the overview's median case duration, the
// Process map's "cases take ... typically") go from the first end, a
// step's work short of what Timing showed beside them.

import { logStartSource } from "./attribute-breakdown";
import { caseDurationsWithStarts } from "./step-durations";
import { calendarSeconds, type Measure } from "./timing-overview";
import type { DurationStats, Trace } from "./types";
import { durationStats } from "./working-hours";

const calendar = new WeakMap<readonly Trace[], DurationStats | null>();

/** Case duration statistics from the first step start, or null when the log's starts are not a column. */
export function startCaseDurationStats(traces: readonly Trace[], measure?: Measure): DurationStats | null {
  if (!traces.length) return null;
  const source = logStartSource(traces);
  if (source?.kind !== "column") return null;
  if (measure && measure !== calendarSeconds) return durationStats(caseDurationsWithStarts(traces, source, measure).map((entry) => entry.seconds));
  let stats = calendar.get(traces);
  if (stats === undefined) calendar.set(traces, stats = durationStats(caseDurationsWithStarts(traces, source).map((entry) => entry.seconds)));
  return stats;
}
