import { isNear, type ChartSpan } from "./far-dates";
import { leanLog, type LeanColumn } from "./lean-cases";
import { inChunks, sharedSlices, wholly, type Slices } from "./slices";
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

/**
 * Round MM: the plotted events as columns, row after row. An object for each of Road Traffic's 561,000 events took
 * the page most of a second to make on every change of "Cases by".
 */
export interface Dots {
  count: number;
  /** Of each dot: its row, its time (epoch ms), its time since the case's first one, its activity and its event's index in the case. */
  rows: Int32Array;
  times: Float64Array;
  offsets: Float64Array;
  activities: Int32Array;
  indexes: Int32Array;
}
const NO_DOTS: Dots = { count: 0, rows: new Int32Array(0), times: new Float64Array(0), offsets: new Float64Array(0), activities: new Int32Array(0), indexes: new Int32Array(0) };
/** The chart's dots as columns (none for an empty chart). */
export const dotsOf = (chart: Pick<DottedChart, "dots">): Dots => chart.dots ?? NO_DOTS;

/** Laid-out dotted chart: the dots plus the time domain and row count. */
export interface DottedChart {
  /** The dots one by one, made when first read (a small chart's circles); a big chart is read through `dots`. */
  readonly events: DottedEvent[];
  dots?: Dots;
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
import { eventInstants, parseInstant } from "./log-clock";
export { parseInstant };

/**
 * Lays out a dotted chart from raw traces: one row per case, cases ordered by
 * their first event's instant (earliest on row 0), one dot per timestamped
 * event placed at its instant. Events whose timestamp does not parse are
 * skipped and cases left with no parseable event are dropped, so an untimed log
 * yields an empty chart rather than a fabricated one.
 */
export function buildDottedChart(traces: readonly Trace[], order: DottedOrder = "start",
  /** Round LM-C65: only the events within these times (the others' dates are far off: "9999-12-31"). */
  within?: ChartSpan | null): DottedChart {
  return wholly(buildDottedChartSlices(traces, order, within));
}

/** Round MM: `buildDottedChart` in slices, so another order of the cases does not hold the page. */
export function* buildDottedChartSlices(traces: readonly Trace[], order: DottedOrder = "start", within?: ChartSpan | null): Slices<DottedChart> {
  const cut = within?.[2], plotted = (time: number) => !Number.isNaN(time) && (!within || isNear(within, time));
  const firsts = new Float64Array(traces.length).fill(Infinity), lasts = new Float64Array(traces.length).fill(-Infinity);
  let count = 0, cases = 0;
  yield* inChunks(traces.length, (from, to) => {
    for (let trace = from; trace < to; trace++) {
      const instants = eventInstants(traces[trace].events);
      let first = Infinity, last = -Infinity, seen = false;
      for (let index = 0; index < instants.length; index++) {
        const time = instants[index];
        // Round LM-C259: of a part of the log's time the cases keep their own beginning and end.
        const shown = plotted(time);
        if (shown) { count++; seen = true; }
        if (!shown && !(cut && isNear(cut, time))) continue;
        if (time < first) first = time;
        if (time > last) last = time;
      }
      if (!seen) continue;
      cases++;
      firsts[trace] = first; lasts[trace] = last;
    }
  });
  if (count === 0) return { events: [], minTime: 0, maxTime: 0, rowCount: 0 };

  const rowTraces: number[] = new Array(cases);
  for (let trace = 0, row = 0; trace < traces.length; trace++) if (firsts[trace] !== Infinity) rowTraces[row++] = trace;
  yield;
  // Ties keep the cases' order in the log.
  if (order === "duration") rowTraces.sort((a, b) => (lasts[b] - firsts[b]) - (lasts[a] - firsts[a]) || firsts[a] - firsts[b] || a - b);
  else if (order === "end") rowTraces.sort((a, b) => lasts[a] - lasts[b] || firsts[a] - firsts[b] || a - b);
  else rowTraces.sort((a, b) => firsts[a] - firsts[b] || a - b);
  yield;

  const dots: Dots = { count, rows: new Int32Array(count), times: new Float64Array(count), offsets: new Float64Array(count), activities: new Int32Array(count), indexes: new Int32Array(count) };
  let minTime = Infinity, maxTime = -Infinity, maxOffset = 0, at = 0;
  yield* inChunks(cases, (from, to) => {
    for (let row = from; row < to; row++) {
      const trace = rowTraces[row], events = traces[trace].events, instants = eventInstants(events), first = firsts[trace];
      for (let index = 0; index < instants.length; index++) {
        const time = instants[index];
        if (!plotted(time)) continue;
        if (time < minTime) minTime = time;
        if (time > maxTime) maxTime = time;
        dots.rows[at] = row; dots.times[at] = time; dots.offsets[at] = time - first; dots.activities[at] = events[index].activity; dots.indexes[at] = index;
        at++;
      }
      maxOffset = Math.max(maxOffset, lasts[trace] - first);
    }
  });
  let events: DottedEvent[] | null = null;
  return {
    get events() {
      return events ??= Array.from(dots.rows, (row, i) => ({ row, time: dots.times[i], activity: dots.activities[i], trace: rowTraces[row], index: dots.indexes[i], offset: dots.offsets[i] }));
    },
    dots, minTime, maxTime, rowCount: cases, maxOffset, rowTraces,
  };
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
  return wholly(dottedColorColumnSlices(traces));
}

const colorColumns = sharedSlices<DottedColorColumn[]>();

/** Round LM-C70: dottedColorColumns in slices; the answer is kept with the cases, and (round NG) whoever asks meanwhile goes on with it. */
export const dottedColorColumnSlices = (traces: readonly Trace[]): Slices<DottedColorColumn[]> => colorColumns(traces, [], () => readColorColumns(traces));

/** Tells the values of a column and how many events have each, or of a column that is not numbered each event's, until told that it is enough. */
function noteColumn(column: LeanColumn, events: number, tell: (value: string, events: number) => boolean): void {
  const { coded } = column;
  if (!coded) { for (let at = 0; at < events; at++) { const value = column.at(at); if (value && !tell(value, 1)) return; } return; }
  const { codes, texts } = coded, counts = new Uint32Array(texts.length + 1);
  if (texts.length <= DOTTED_MAX_VALUES) for (const code of codes) counts[code]++;
  for (let code = 1; code <= texts.length; code++) if (!tell(texts[code - 1], counts[code])) return;
}

function* readColorColumns(traces: readonly Trace[]): Slices<DottedColorColumn[]> {
  const columns: DottedColorColumn[] = [{ by: { kind: "step" }, label: "Step", values: 0 }];
  const resources = new Set<string>(), order: Seen[] = [];
  const seen = { case: new Map<string, Seen>(), event: new Map<string, Seen>() };
  interface Seen { level: "case" | "event"; key: string; values: Set<string>; dates: number; texts: number }
  const note = (level: "case" | "event", key: string, value: string | null | undefined) => {
    if (value === null || value === undefined || value === "") return;
    let entry = seen[level].get(key);
    if (!entry) { entry = { level, key, values: new Set(), dates: 0, texts: 0 }; seen[level].set(key, entry); order.push(entry); }
    if (entry.values.size > DOTTED_MAX_VALUES) return;
    entry.values.add(value);
    entry.texts++;
    if (DATE_LIKE.test(value)) entry.dates++;
  };
  // Round NT: a big log's event columns by the numbers of their values: gone through event by event they took the page 4 s beside its findings.
  const lean = leanLog(traces);
  if (lean) {
    for (const who of lean.who.texts) if (who && resources.size <= DOTTED_MAX_VALUES) resources.add(who);
    for (const { attributes } of traces) for (const key in attributes) note("case", key, attributes[key]);
    for (const { key, column } of lean.firstValues()) {
      yield;
      const entry: Seen = { level: "event", key, values: new Set(), dates: 0, texts: 0 };
      noteColumn(column, lean.reader.events, (value, events) => { entry.values.add(value); entry.texts += events; if (DATE_LIKE.test(value)) entry.dates += events; return entry.values.size <= DOTTED_MAX_VALUES; });
      seen.event.set(key, entry); order.push(entry);
    }
  } else yield* inChunks(traces.length, (from, to) => {
    for (let index = from; index < to; index++) {
      const trace = traces[index];
      for (const key in trace.attributes) note("case", key, trace.attributes[key]);
      for (const event of trace.events) {
        if (event.resource && resources.size <= DOTTED_MAX_VALUES) resources.add(event.resource);
        for (const key in event.attributes) note("event", key, event.attributes[key]);
      }
    }
  });
  if (resources.size > 1) columns.push({ by: { kind: "resource" }, label: "Resource", values: resources.size });
  for (const entry of order) {
    const count = entry.values.size;
    if (count < 2 || count > DOTTED_MAX_VALUES || entry.dates * 2 > entry.texts) continue;
    // A column held by the case and its events alike is offered once, as the case's.
    if (entry.level === "event" && seen.case.has(entry.key)) continue;
    columns.push({ by: { kind: entry.level, key: entry.key }, label: entry.key, values: count });
  }
  return columns;
}

/**
 * Round LM-C48: each plotted event's colour key and the keys' names: the activity id and its name for steps, else an
 * index into the values met (an event without one reads "(none)").
 */
export function dottedKeys(chart: Pick<DottedChart, "dots" | "rowTraces">, traces: readonly Trace[], by: DottedColorBy, activities: readonly string[]): { keys: Int32Array; labels: string[] } {
  const { count, rows, indexes, activities: steps } = dotsOf(chart), rowTraces = chart.rowTraces ?? [];
  if (by.kind === "step") return { keys: steps, labels: [...activities] };
  const keys = new Int32Array(count);
  const labels: string[] = [], index = new Map<string, number>();
  const keyOf = (value: string | null | undefined) => {
    const text = value === null || value === undefined || value === "" ? NONE : value;
    let key = index.get(text);
    if (key === undefined) { key = labels.length; labels.push(text); index.set(text, key); }
    return key;
  };
  for (let i = 0, row = -1, trace: Trace | undefined, own = 0; i < count; i++) {
    if (rows[i] !== row) {
      row = rows[i]; trace = traces[rowTraces[row]];
      if (by.kind === "case") own = keyOf(trace?.attributes?.[by.key]);
    }
    if (by.kind === "case") { keys[i] = own; continue; }
    const event = trace?.events[indexes[i]];
    keys[i] = keyOf(by.kind === "resource" ? event?.resource : event?.attributes?.[by.key]);
  }
  // Keys in the values' sorted order, so a value keeps its key whatever order the rows are in.
  const sorted = labels.map((label, key) => ({ label, key })).sort((a, b) => a.label.localeCompare(b.label));
  const moved = new Int32Array(labels.length);
  sorted.forEach((entry, position) => { moved[entry.key] = position; });
  for (let i = 0; i < keys.length; i++) keys[i] = moved[keys[i]];
  return { keys, labels: sorted.map((entry) => entry.label) };
}

/** Round LM-C48: the label "(none)" stands for events without a value: it keeps or leaves out nothing. */
export const DOTTED_NONE = NONE;
