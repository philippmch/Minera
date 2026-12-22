// The Event log's case order: the log's own, or by how long cases take, how
// many events they have or when they start, so the slowest or longest cases
// (the ones people look for first) are a click away instead of a scroll.
import { parseInstant } from "./log-clock";
import { caseSpan } from "./attribute-breakdown";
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
  const first = instant(trace.events[0]?.timestamp), last = instant(trace.events[trace.events.length - 1]?.timestamp);
  if (!Number.isFinite(first) || !Number.isFinite(last)) return undefined;
  return measure && last > first ? measure(first, last) : (last - first) / 1000;
}

/** `rows` in `order` (a stable sort: ties keep the log's order); cases without the times (or the amount) sort last. */
export function orderCases<R extends {trace: TimedTrace}>(rows: readonly R[], order: CaseOrder, measure?: (start: number, end: number) => number, source?: StartSource | null,
  /** Round LM-C95: each case's amount; without them the amount's orders are the log's. */
  amounts?: ReadonlyMap<unknown, number> | null): R[] {
  const byAmount = order === "largest" || order === "smallest";
  if (order === "log" || (byAmount && !amounts)) return rows as R[];
  const key = (row: R): number => {
    switch (order) {
      case "longest": case "shortest": return caseDurationSeconds(row.trace, measure, source) ?? NaN;
      case "largest": case "smallest": return amounts!.get(row.trace) ?? NaN;
      case "most-events": return row.trace.events.length;
      default: return source?.kind === "column" ? caseSpan(row.trace as Trace, source)?.first ?? NaN : instant(row.trace.events[0]?.timestamp);
    }
  };
  const descending = order === "longest" || order === "most-events" || order === "latest" || order === "largest";
  const keyed = rows.map((row, index) => ({row, index, value: key(row)}));
  keyed.sort((a, b) => {
    const aMissing = !Number.isFinite(a.value), bMissing = !Number.isFinite(b.value);
    if (aMissing || bMissing) return aMissing === bMissing ? a.index - b.index : aMissing ? 1 : -1;
    return (descending ? b.value - a.value : a.value - b.value) || a.index - b.index;
  });
  return keyed.map((entry) => entry.row);
}
