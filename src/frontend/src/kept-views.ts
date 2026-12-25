// Round NN: the views of a big log somebody may come back to, kept with all that was found out about their cases.
//
// Undoing a filter, or taking the last one off, shows the log as it was a moment ago. The backend reads and filters it
// again, as its other answers depend on that; the page asked for all its cases once more as well and worked out
// everything it knew of them anew: 15 seconds on a million events. What was found out hangs on the cases (sharedSlices),
// so the page now shows the very same ones again.

import { moveNativeResponse } from "./native-response";
import { LEAN_EVENTS, loadedTraces, showTracesAgain, traceLoad } from "./mine-traces";
import { askModelsAgain } from "./pending-models";
import { SLICED_EVENTS } from "./slices";
import type { MineraExport, Trace } from "./types";

interface KeptView { filters: string; data: MineraExport; traces: Trace[]; }

/**
 * Events the filtered views kept may hold together. Round NU: a big log's cases are numbers since round NS
 * (lean-cases.ts), much smaller than they were: a filter that keeps 800,000 events is one to come back to as well. Those of
 * a smaller view are objects, 0.5 to 1.2 KB an event with what was found out about them, and count for more. The log as
 * opened is kept whatever its size: its cases stay with its counts by value anyway, for its filtered views.
 */
const MOST_EVENTS = 1_500_000, AS_OBJECTS = 2.5;
const sizeOf = ({ data: { event_count: events } }: KeptView) => events >= LEAN_EVENTS ? events : AS_OBJECTS * events;

let of: string | null = null;
let views: readonly KeptView[] = [];

/** The same filters, whatever order they were set in and whether one that is off was named. */
export function filtersKey(filters: object): string {
  const plain = (value: unknown): unknown => Array.isArray(value) ? value.map(plain)
    : value instanceof Map ? [...value].map(plain) : value instanceof Set ? [...value].map(plain)
      : value && typeof value === "object" ? Object.fromEntries(Object.entries(value).filter(([, item]) => item !== undefined).sort(([a], [b]) => a < b ? -1 : 1).map(([key, item]) => [key, plain(item)])) : value;
  return JSON.stringify(plain(Object.fromEntries(Object.entries(filters).filter(([, value]) => !(Array.isArray(value) && value.length === 0)))));
}

const OPENED = filtersKey({});

/** Keeps the view of `log` that another one is about to take the place of, if its cases are there. */
export function leaveView(log: string, filters: object, data: MineraExport | null): void {
  if (of !== log) { of = log; views = []; }
  if (!data || data.traces || data.event_count < SLICED_EVENTS) return;
  const traces = loadedTraces(traceLoad(data)), key = filtersKey(filters);
  if (!traces.length) return;
  let events = 0;
  views = [{ filters: key, data, traces }, ...views.filter((view) => view.filters !== key)]
    .filter((view) => view.filters === OPENED || (events += sizeOf(view)) <= MOST_EVENTS);
}

/** Forgets them all: another log is open, or none. */
export function forgetViews(): void { of = null; views = []; }

const sameNames = (kept: MineraExport, answer: MineraExport) => answer.activities.length <= kept.activities.length && answer.activities.every((activity, at) => activity.name === kept.activities[at].name);

/**
 * The view of `log` these filters showed before, for the backend's new `answer` to them, or that answer itself. The
 * kept one goes by the new answer's name from now on; its models are asked for again, as the backend has them no more.
 */
export function viewAgain(log: string, filters: object, answer: MineraExport): MineraExport {
  const key = filtersKey(filters), kept = of === log ? views.find((view) => view.filters === key) : undefined;
  if (!kept) return answer;
  const { data, traces } = kept, summary = data.trace_summary;
  views = views.filter((view) => view !== kept);
  if (!summary || !answer.trace_summary || answer.traces || !answer.source_id || data.trace_count !== answer.trace_count || data.event_count !== answer.event_count
    || data.variants.length !== answer.variants.length || !sameNames(data, answer)) return answer;
  // The answer names its run in these two places; the models are refused where they differ.
  data.source_id = answer.source_id;
  data.active_source = answer.active_source;
  // The summary itself stays: the log's clock is known by it.
  summary.run_id = answer.trace_summary.run_id;
  moveNativeResponse(answer, data);
  askModelsAgain(data, answer);
  showTracesAgain(data, traces);
  return data;
}
