import { caseSearchIndexSlices } from "./app-logic";
import { caseSpan } from "./attribute-breakdown";
import { dottedColorColumnSlices } from "./dotted-chart";
import { logClockSlices } from "./log-clock";
import { inChunks, type Slices } from "./slices";
import { startCaseDurationStatSlices } from "./start-durations";
import type { Trace } from "./types";

/**
 * Round LM-C70: what the first view reads of every case, worked out in slices as the cases arrive: their times, the
 * log's clock, the search index and the columns to colour by. Each is kept with the cases, so the views find it ready.
 * On 150,000 cases the Event log worked them out while it drew itself, and the page answered nothing for 1.3 s.
 */
export function* warmTraceSlices(traces: readonly Trace[], activityNames: readonly string[]): Slices<void> {
  yield* logClockSlices(traces);
  yield* inChunks(traces.length, (from, to) => { for (let index = from; index < to; index++) caseSpan(traces[index]); });
  // Round NA: and where a column says when each step began, those times and how long the cases take from them.
  yield* startCaseDurationStatSlices(traces);
  yield* caseSearchIndexSlices(traces, activityNames);
  yield* dottedColorColumnSlices(traces);
}
