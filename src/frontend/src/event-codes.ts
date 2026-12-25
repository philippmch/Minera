// Round NL: the values of a log's event columns as numbers, and what the server counted of them already.
//
// What stands out in a log is asked of its columns a dozen times (whose cases are these, on which step was which value),
// and each finding read every event's values by the column's name and looked the text up among those it knew. Counting
// the columns does that once (attribute-breakdown.ts); it leaves the numbers here for all that comes after it.
import type { ReadColumns } from "./coded-cases";
import type { Trace } from "./types";

/** A column's value at each event of the log, as its place in `texts` counted from 1 (0: none). */
export interface CodedColumn { codes: Uint16Array; texts: readonly string[]; }
/** Columns of a log's events; case `c` has the events from starts[c] to starts[c + 1], and event `e` is of step steps[e] (below `width`). */
export interface EventCodes { starts: Int32Array; steps: Int32Array; width: number; columns: ReadonlyMap<string, CodedColumn>; }

/** The most values a column's events are numbered by. */
export const MOST_CODES = 65_535;
/** The most events numbered, of all columns together (120 MB). */
export const MOST_CODED = 60_000_000;

const codesOf = new WeakMap<readonly Trace[], EventCodes>();
/** Where the events of each case begin among all of the log's. */
export function caseStarts(traces: readonly Trace[]): Int32Array {
  const known = codesOf.get(traces);
  if (known) return known.starts;
  const starts = new Int32Array(traces.length + 1);
  for (let index = 0; index < traces.length; index++) starts[index + 1] = starts[index] + traces[index].events.length;
  return starts;
}
/** Keeps the numbers of a log's columns, for as long as its cases are held. */
export function keepCodes(traces: readonly Trace[], columns: ReadonlyMap<string, CodedColumn>): void {
  if (!columns.size || codesOf.has(traces)) return;
  const starts = caseStarts(traces), steps = new Int32Array(starts[traces.length]);
  let at = 0, last = -1;
  for (const { events } of traces) for (const { activity } of events) { steps[at++] = activity; if (activity > last) last = activity; }
  codesOf.set(traces, { starts, steps, width: last + 1, columns });
}
const readOf = new WeakMap<readonly Trace[], ReadColumns>();
/** Round NR: the columns as they were numbered while the cases were read. */
export function keepRead(traces: readonly Trace[], read: ReadColumns): void {
  readOf.set(traces, read);
  codesOf.set(traces, { starts: read.starts, steps: read.steps, width: read.width, columns: read.coded });
}
/** One more column's numbers beside those. */
export function addCodes(traces: readonly Trace[], key: string, column: CodedColumn): void {
  const known = codesOf.get(traces);
  if (known) codesOf.set(traces, { ...known, columns: new Map(known.columns).set(key, column) });
}
export const readColumns = (traces: readonly Trace[]): ReadColumns | null => readOf.get(traces) ?? null;
/** Those of all columns that have any, as one thread hands them to another. */
export const keptCodes = (traces: readonly Trace[]): ReadonlyMap<string, CodedColumn> | null => codesOf.get(traces)?.columns ?? null;
/** A log's events by these columns, null where one of them was not numbered. */
export function codedEvents(traces: readonly Trace[], keys: Iterable<string>): EventCodes | null {
  const known = codesOf.get(traces);
  if (!known) return null;
  const columns = new Map<string, CodedColumn>();
  for (const key of keys) { const column = known.columns.get(key); if (!column) return null; columns.set(key, column); }
  return { ...known, columns };
}
/** The numbers of one column's values, null where they were not kept: it is read by its name then. */
export function codedColumn(traces: readonly Trace[], key: string): (CodedColumn & { starts: Int32Array }) | null {
  const known = codesOf.get(traces), column = known?.columns.get(key);
  return column ? { ...column, starts: known!.starts } : null;
}

/** What the server says of an event column: how many events have it, and how many different values. */
export interface ColumnCount { key: string; events: number; distinct_values: number; }
const countsOf = new WeakMap<readonly Trace[], ReadonlyMap<string, ColumnCount>>();
export function tellColumnCounts(traces: readonly Trace[], counts: readonly ColumnCount[] | undefined): void { if (counts?.length) countsOf.set(traces, new Map(counts.map((count) => [count.key, count]))); }
export const toldCount = (traces: readonly Trace[], key: string): ColumnCount | null => countsOf.get(traces)?.get(key) ?? null;
