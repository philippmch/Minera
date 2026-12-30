// The Event log's case order: the log's own, or by how long cases take, how
// many events they have or when they start, so the slowest or longest cases
// (the ones people look for first) are a click away instead of a scroll.
import { parseInstant } from "./log-clock";
import { caseSpan, eventTimes } from "./attribute-breakdown";
import { LeanTrace } from "./lean-cases";
import { inChunks, wholly, type Slices } from "./slices";
import type { StartSource } from "./step-durations";
import type { Trace } from "./types";

export type CaseOrder = "log" | "longest" | "shortest" | "most-events" | "earliest" | "latest" | "largest" | "smallest";

export const CASE_ORDERS: ReadonlyArray<{value: CaseOrder; label: string}> = [
  {value: "log", label: "Log order"},
  {value: "longest", label: "Longest first"},
  {value: "shortest", label: "Shortest first"},
  {value: "most-events", label: "Most events first"},
  {value: "earliest", label: "Earliest start first"},
  {value: "latest", label: "Latest start first"},
];

/** Round LM-C95: and by what each case is worth, where the log says (`label`: "Order value"). */
export const amountOrders = (label: string): ReadonlyArray<{value: CaseOrder; label: string}> => [
  {value: "largest", label: `Largest ${label} first`},
  {value: "smallest", label: `Smallest ${label} first`},
];

interface TimedTrace { events: ReadonlyArray<{timestamp: string}> }

/** Milliseconds of an event time, or NaN when it is missing or no date. */
function instant(text: string | undefined): number {
  return text ? parseInstant(text) ?? NaN : NaN;
}

/** The times of its first and last event: a big log's are at hand without making its events. */
function firstAndLast(trace: TimedTrace): [number, number] {
  if (!(trace instanceof LeanTrace)) return [instant(trace.events[0]?.timestamp), instant(trace.events[trace.events.length - 1]?.timestamp)];
  const times = eventTimes(trace);
  return times.length ? [times[0], times[times.length - 1]] : [NaN, NaN];
}

/**
 * First event to last, in seconds (or, round LM-C11, as `measure` counts the
 * span between the two instants: working hours only when the Timing view's
 * setting is on); undefined when either time is missing or unreadable.
 */
export function caseDurationSeconds(trace: TimedTrace, measure?: (start: number, end: number) => number, source?: StartSource | null): number | undefined {
  // Round LM-C39: from the first step's start when the log has a start column, as Timing measures a case.
  if (source?.kind === "column") {
    const span = caseSpan(trace as Trace, source);
    if (!span) return undefined;
    return measure && span.last > span.first ? measure(span.first, span.last) : (span.last - span.first) / 1000;
  }
  const [first, last] = firstAndLast(trace);
  if (!Number.isFinite(first) || !Number.isFinite(last)) return undefined;
  return measure && last > first ? measure(first, last) : (last - first) / 1000;
}

/** `rows` in `order` (a stable sort: ties keep the log's order); cases without the times (or the amount) sort last. */
export const orderCases = <R extends {trace: TimedTrace}>(...given: Parameters<typeof orderCaseSlices<R>>): R[] => wholly(orderCaseSlices<R>(...given));

/** Round QQ: `orderCases` in slices: on a million events reading each case's times and sorting held the page for 0.3 s at every change of the order. */
export function* orderCaseSlices<R extends {trace: TimedTrace}>(rows: readonly R[], order: CaseOrder, measure?: (start: number, end: number) => number, source?: StartSource | null,
  /** Round LM-C95: each case's amount; without them the amount's orders are the log's. */
  amounts?: ReadonlyMap<unknown, number> | null): Slices<R[]> {
  const byAmount = order === "largest" || order === "smallest";
  if (order === "log" || (byAmount && !amounts)) return rows as R[];
  const key = ({trace}: R): number => {
    switch (order) {
      case "longest": case "shortest": return caseDurationSeconds(trace, measure, source) ?? NaN;
      case "largest": case "smallest": return amounts!.get(trace) ?? NaN;
      case "most-events": return trace instanceof LeanTrace ? trace.size : trace.events.length;
      default: return source?.kind === "column" ? caseSpan(trace as Trace, source)?.first ?? NaN : firstAndLast(trace)[0];
    }
  };
  const descending = order === "longest" || order === "most-events" || order === "latest" || order === "largest";
  const keys = new Float64Array(rows.length);
  yield* inChunks(rows.length, (from, to) => {
    for (let at = from; at < to; at++) {
      const value = key(rows[at]);
      // Those without it last, either way round.
      keys[at] = !Number.isFinite(value) ? Infinity : descending ? -value : value;
    }
  });
  yield;
  const places = Uint32Array.from(rows, (_, at) => at).sort((a, b) => keys[a] === keys[b] ? a - b : keys[a] - keys[b]);
  yield;
  return Array.from(places, (at) => rows[at]);
}
