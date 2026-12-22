import { isNear } from "./far-dates";
import { inChunks, wholly, type Slices } from "./slices";
import type { Trace } from "./types";

/** One plotted event: a dot at `time` on the row belonging to its case. */
export interface DottedEvent {
  /** Case row index, 0-based; row 0 is the earliest-starting case. */
  row: number;
  /** Event instant as epoch milliseconds. */
  time: number;
  /** Activity id (indexes MineraExport.activities). */
  activity: number;
  /** Round LM-C48: the case (index into the traces given) and the event's index in it. */
  trace?: number;
  index?: number;
  /** Round LM-C48: milliseconds since the case's first plotted event. */
  offset?: number;
}

/** Laid-out dotted chart: the dots plus the time domain and row count. */
export interface DottedChart {
  events: DottedEvent[];
  /** Earliest and latest plotted instant (epoch ms); both 0 when empty. */
  minTime: number;
  maxTime: number;
  /** Number of case rows with at least one timestamped event. */
  rowCount: number;
  /** Round LM-C48: the longest case (first to last plotted event), milliseconds. */
  maxOffset?: number;
  /** Round LM-C48: the case (index into the traces given) on each row. */
  rowTraces?: number[];
}

/** Round LM-C48: how the rows are ordered: by the case's start (earliest on top), its length (longest on top) or its end. */
export type DottedOrder = "start" | "duration" | "end";

/** Parses an event timestamp to epoch milliseconds, or null when it isn't a date (a time without an offset is UTC). */
import { eventInstants, instantAt, parseInstant } from "./log-clock";
export { parseInstant };

/**
 * Lays out a dotted chart from raw traces: one row per case, cases ordered by
 * their first event's instant (earliest on row 0), one dot per timestamped
 * event placed at its instant. Events whose timestamp does not parse are
 * skipped and cases left with no parseable event are dropped, so an untimed log
 * yields an empty chart rather than a fabricated one.
 */
export function buildDottedChart(traces: Trace[], order: DottedOrder = "start",
  /** Round LM-C65: only the events within these times (the others' dates are far off: "9999-12-31"). */
  within?: readonly [number, number] | null): DottedChart {
  const rows: { first: number; last: number; trace: number; events: { time: number; activity: number; index: number }[] }[] =
    [];

  traces.forEach((trace, traceIndex) => {
    const events: { time: number; activity: number; index: number }[] = [];
    let first = Infinity, last = -Infinity;
    const instants = eventInstants(trace.events);
    trace.events.forEach((event, index) => {
      const time = instantAt(instants, index);
      if (time === null || (within && !isNear(within, time))) return;
      events.push({ time, activity: event.activity, index });
      if (time < first) first = time;
      if (time > last) last = time;
    });
    if (events.length > 0) rows.push({ first, last, trace: traceIndex, events });
  });

  // Ties keep the cases' order in the log (Array.prototype.sort is stable).
  if (order === "duration") rows.sort((a, b) => (b.last - b.first) - (a.last - a.first) || a.first - b.first);
  else if (order === "end") rows.sort((a, b) => a.last - b.last || a.first - b.first);
  else rows.sort((a, b) => a.first - b.first);

  const events: DottedEvent[] = [];
  let minTime = Infinity;
  let maxTime = -Infinity;
  let maxOffset = 0;
  rows.forEach((row, index) => {
    for (const event of row.events) {
      events.push({ row: index, time: event.time, activity: event.activity, trace: row.trace, index: event.index, offset: event.time - row.first });
      if (event.time < minTime) minTime = event.time;
      if (event.time > maxTime) maxTime = event.time;
    }
    maxOffset = Math.max(maxOffset, row.last - row.first);
  });

  if (events.length === 0) {
    return { events: [], minTime: 0, maxTime: 0, rowCount: 0 };
  }
  return { events, minTime, maxTime, rowCount: rows.length, maxOffset, rowTraces: rows.map((row) => row.trace) };
}

/**
 * Round LM-C48: what the dots are coloured by: the step (as before), the resource, or the value of an event
 * attribute or a case attribute.
 */
export type DottedColorBy = { kind: "step" } | { kind: "resource" } | { kind: "event" | "case"; key: string };

/** Round LM-C48: a colouring the chart offers, with how many different values it has. */
export interface DottedColorColumn { by: DottedColorBy; label: string; values: number; }

/** A colouring shows the 8 most frequent values; past this many it says little, so columns with more are not offered. */
export const DOTTED_MAX_VALUES = 60;
const DATE_LIKE = /^\s*(\d{1,4}[-./]\d{1,2}[-./]\d{1,4}|\d{1,2}:\d{2})/;
const NONE = "(none)";

/**
 * Round LM-C48: the colourings worth offering for these cases: the step, the resource (when events have one), then
 * case and event attributes with 2 to 60 different values (dates and times left out: each would be its own colour).
 */
export function dottedColorColumns(traces: readonly Trace[]): DottedColorColumn[] {
  return colorColumns.get(traces) ?? wholly(dottedColorColumnSlices(traces));
}

const colorColumns = new WeakMap<readonly Trace[], DottedColorColumn[]>();

/** Round LM-C70: dottedColorColumns in slices; the answer is kept with the cases. */
export function* dottedColorColumnSlices(traces: readonly Trace[]): Slices<DottedColorColumn[]> {
  const columns: DottedColorColumn[] = [{ by: { kind: "step" }, label: "Step", values: 0 }];
  const resources = new Set<string>();
  const seen = new Map<string, { level: "case" | "event"; key: string; values: Set<string>; dates: number; texts: number }>();
  const note = (level: "case" | "event", key: string, value: string | null | undefined) => {
    if (value === null || value === undefined || value === "") return;
    const id = `${level}\u0000${key}`;
    let entry = seen.get(id);
    if (!entry) { entry = { level, key, values: new Set(), dates: 0, texts: 0 }; seen.set(id, entry); }
    if (entry.values.size > DOTTED_MAX_VALUES) return;
    entry.values.add(value);
    entry.texts++;
    if (DATE_LIKE.test(value)) entry.dates++;
  };
  yield* inChunks(traces.length, (from, to) => {
    for (let index = from; index < to; index++) {
      const trace = traces[index];
      for (const [key, value] of Object.entries(trace.attributes ?? {})) note("case", key, value);
      for (const event of trace.events) {
        if (event.resource && resources.size <= DOTTED_MAX_VALUES) resources.add(event.resource);
        for (const [key, value] of Object.entries(event.attributes ?? {})) note("event", key, value);
      }
    }
  });
  if (resources.size > 1) columns.push({ by: { kind: "resource" }, label: "Resource", values: resources.size });
  const caseKeys = new Set([...seen.values()].filter((entry) => entry.level === "case").map((entry) => entry.key));
  for (const entry of seen.values()) {
    const count = entry.values.size;
    if (count < 2 || count > DOTTED_MAX_VALUES || entry.dates * 2 > entry.texts) continue;
    // A column held by the case and its events alike is offered once, as the case's.
    if (entry.level === "event" && caseKeys.has(entry.key)) continue;
    columns.push({ by: { kind: entry.level, key: entry.key }, label: entry.key, values: count });
  }
  colorColumns.set(traces, columns);
  return columns;
}

/**
 * Round LM-C48: each plotted event's colour key and the keys' names: the activity id and its name for steps, else an
 * index into the values met (an event without one reads "(none)").
 */
export function dottedKeys(chart: Pick<DottedChart, "events">, traces: readonly Trace[], by: DottedColorBy, activities: readonly string[]): { keys: Int32Array; labels: string[] } {
  const keys = new Int32Array(chart.events.length);
  if (by.kind === "step") {
    chart.events.forEach((event, i) => { keys[i] = event.activity; });
    return { keys, labels: [...activities] };
  }
  const labels: string[] = [], index = new Map<string, number>();
  const keyOf = (value: string | null | undefined) => {
    const text = value === null || value === undefined || value === "" ? NONE : value;
    let key = index.get(text);
    if (key === undefined) { key = labels.length; labels.push(text); index.set(text, key); }
    return key;
  };
  chart.events.forEach((dot, i) => {
    const trace = dot.trace === undefined ? undefined : traces[dot.trace];
    const event = trace && dot.index !== undefined ? trace.events[dot.index] : undefined;
    keys[i] = keyOf(by.kind === "resource" ? event?.resource
      : by.kind === "case" ? trace?.attributes?.[by.key] : event?.attributes?.[by.key]);
  });
  // Keys in the values' sorted order, so a value keeps its key whatever order the rows are in.
  const sorted = labels.map((label, key) => ({ label, key })).sort((a, b) => a.label.localeCompare(b.label));
  const moved = new Int32Array(labels.length);
  sorted.forEach((entry, position) => { moved[entry.key] = position; });
  for (let i = 0; i < keys.length; i++) keys[i] = moved[keys[i]];
  return { keys, labels: sorted.map((entry) => entry.label) };
}

/** Round LM-C48: the label "(none)" stands for events without a value: it keeps or leaves out nothing. */
export const DOTTED_NONE = NONE;
