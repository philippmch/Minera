// The mined log's cases, loaded on demand.
//
// The app mines with include_traces=false: the /api/mine response leaves out
// the "traces" array (about two thirds of a large body, and most of the heap
// JSON.parse needs for it) and carries a "trace_summary" instead. The views
// that list or plot cases load them here from GET /api/traces, once per
// mined source; every other view decides what to offer from the summary.
// Analyses that still carry their traces (saved JSON exports, the CLI's
// output, a script that mines with the default) are read in place. Only a
// mining response this app received (markLiveTraces) loads from the backend:
// an opened JSON file never does, and one saved without its cases says so.
// Exports write the cases back in (inlineMiningJson, inlineMiningValue), and
// the requests they record ask for them (inlineMiningRequest).
import { useEffect, useSyncExternalStore } from "react";
import { backendFetch } from "./backend-fetch";
import { wasCompactAnalysis } from "./compact-analysis";
import { loadModels } from "./pending-models";
import { columnsCases, columnsHead, ColumnsBody, isColumns } from "./sent-cases";
import { ColumnReader, mostCodes, type ReadColumn } from "./coded-cases";
import { keepLean, LeanCases, type LeanLayout } from "./lean-cases";
import { parseInstant } from "./log-clock";
import { keepRead, tellColumnCounts, type ColumnCount } from "./event-codes";
import { OWNER_KEY } from "./owner-key";
import { helpersAgain, helpersAhead, helpersFor, type HelpedLog } from "./finding-help";
import { inSlices, SLICED_EVENTS, SlicesStopped, turnTaker } from "./slices";
import { dataClock } from "./log-clock";
import { warmLaterSlices, warmTraceSlices } from "./warm-traces";
import { isMineraTrace, type MineraExport, type Trace, type TraceSummary } from "./types";

export type TraceLoad =
  /** The traces are known: inline in the analysis, or fetched. */
  | { status: "ready"; traces: Trace[] }
  /** Nothing asked for these traces yet; a view that needs them starts the load. */
  | { status: "idle" }
  /** The traces are being fetched. */
  | { status: "loading" }
  /** `tooLarge`: the cases do not fit into this browser tab, so trying again is no use. */
  | { status: "error"; error: string; tooLarge?: true }
  /** The analysis has no traces and no source to fetch them from (an old export). */
  | { status: "unavailable" };

const IDLE: TraceLoad = { status: "idle" };
const LOADING: TraceLoad = { status: "loading" };
const UNAVAILABLE: TraceLoad = { status: "unavailable" };
const NO_TRACES: Trace[] = [];

interface Entry {
  /** The summary of the analysis these traces belong to; a new mine has a new one. */
  summary: TraceSummary;
  sourceId: string;
  state: TraceLoad;
  controller: AbortController | null;
  promise: Promise<void>;
}

// One mined source at a time: loading another one aborts and drops this one.
let entry: Entry | null = null;
const listeners = new Set<() => void>();
const inline = new WeakMap<Trace[], TraceLoad>();
/** The summaries of mining responses this app received from the backend. */
const live = new WeakSet<TraceSummary>();
/** The "traces" value of a GET /api/traces body as received, by the traces parsed from it. */
const rawTraces = new WeakMap<Trace[], string>();
const emit = () => { for (const listener of listeners) listener(); };
const subscribe = (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; };

const record = (value: unknown): value is Record<string, unknown> => !!value && typeof value === "object" && !Array.isArray(value);

/** The analysis of a mining result: the classic analysis itself, or the one an ACTIVE_SOURCE_MINING envelope nests. */
function miningAnalysis(value: unknown): MineraExport | null {
  if (!record(value)) return null;
  if (value.family === "ACTIVE_SOURCE_MINING") return record(value.analysis) ? value.analysis as unknown as MineraExport : null;
  return value as unknown as MineraExport;
}

/**
 * Marks the analysis of a mining response the backend just sent as one whose
 * cases may be fetched on demand. Opened files are never marked.
 */
export function markLiveTraces(value: unknown): void {
  const summary = miningAnalysis(value)?.trace_summary;
  if (record(summary)) live.add(summary as unknown as TraceSummary);
}

/** The summary an analysis that left its traces out carries, when it can fetch them. */
function lazySummary(data: MineraExport): TraceSummary | null {
  const summary = data.trace_summary;
  return !data.traces && summary && live.has(summary) && summary.run_id && data.source_id ? summary : null;
}

/** The current trace state of an analysis, without starting a load. */
export function traceLoad(data: MineraExport): TraceLoad {
  if (data.traces) {
    let state = inline.get(data.traces);
    if (!state) inline.set(data.traces, state = { status: "ready", traces: data.traces });
    return state;
  }
  const summary = lazySummary(data);
  if (!summary) return UNAVAILABLE;
  return entry && entry.summary === summary ? entry.state : IDLE;
}

/** The cases of `data` while they are on their way, else null. */
export const comingTraces = (data: MineraExport): Promise<void> | null => { const summary = lazySummary(data); return summary && entry?.summary === summary && entry.state.status === "loading" ? entry.promise : null; };

/** Round NU: what has come of a big log's cases while they load: how many, and the first of them to show at once. */
export interface CasesComing { cases: number; first: readonly Trace[]; }
/** The cases shown of a log whose others are still on their way. */
const FIRST_CASES = 20;
/** Milliseconds between two tellings of how far the loading is. */
const TOLD_EVERY = 400;
let coming: CasesComing | null = null;
const comingListeners = new Set<() => void>();
const subscribeComing = (listener: () => void) => { comingListeners.add(listener); return () => { comingListeners.delete(listener); }; };
function tellComing(next: CasesComing | null): void {
  if (coming === next) return;
  coming = next;
  for (const listener of comingListeners) listener();
}
/** What has come of the cases being loaded, if anything is known of it. Apart from their state, so that only what shows it draws again. */
export const useCasesComing = (): CasesComing | null => useSyncExternalStore(subscribeComing, () => coming, () => coming);

/** The loaded traces, or an empty list while they are not (yet) known. */
export function loadedTraces(load: TraceLoad): Trace[] {
  return load.status === "ready" ? load.traces : NO_TRACES;
}

function traceError(status: number, value: unknown): string {
  const message = value && typeof value === "object" && typeof (value as { error?: unknown }).error === "string"
    ? (value as { error: string }).error : null;
  if (status === 409) return "The backend no longer holds this log, so its cases cannot be loaded. Open the log again.";
  return message ? `Could not load the cases: ${message}` : `Could not load the cases (status ${status}).`;
}

/**
 * How much of each case GET /api/traces sends. "compact" is what the views
 * show (case id and attributes; per event its activity, timestamp, resource,
 * lifecycle and attributes, an event's values only where they are not those of
 * the event before), a small part of "full", which adds every typed detail an
 * export writes back. A large log (BPIC 2017's offers: 368 MB in
 * full) only fits a browser tab compact.
 */
export type TraceShape = "compact" | "full";

const isAttributeMap = (value: unknown): value is Record<string, string | null> =>
  record(value) && Object.values(value).every((item) => item === null || typeof item === "string");

/** Different values up to which a column's texts are each kept once. */
const MOST_ALIKE = 4_000;
/** JSON.parse gives texts this short the same place in memory by itself. */
const SHORT_TEXT = 10;
/**
 * Round NJ: a column's texts, each kept once: "Anna Hoffmann" on every tenth event is one text and not 90,000, which are
 * found and compared faster, too. Null once the column has too many different ones (times, remarks).
 */
type AlikeTexts = { known: Map<string, string> | null };
function keptOnce(texts: AlikeTexts, text: string): string {
  if (text.length <= SHORT_TEXT || !texts.known) return text;
  const known = texts.known.get(text);
  if (known !== undefined) return known;
  if (texts.known.size >= MOST_ALIKE) texts.known = null; else texts.known.set(text, text);
  return text;
}

/** Columns events have, by the names a "columns" line gives them, and their texts; `blank` has them all, for the first events that have. `read` (round NR): what numbers their values; `lean` (round NS): what keeps them where the cases are no objects. */
interface Layout { keys: string[]; blank: Record<string, string | null>; texts: AlikeTexts[]; read: ReadColumn[] | null; lean: LeanLayout | null; }

/** The columns a line names, or null where it names none that can be read. */
function layoutsOf(value: unknown, textsOf: (key: string) => AlikeTexts, reader: ColumnReader | null, lean: LeanCases | null): Layout[] | null {
  if (!Array.isArray(value)) return null;
  const layouts: Layout[] = [];
  for (const keys of value as unknown[]) {
    if (!Array.isArray(keys) || !keys.length || !keys.every((key) => typeof key === "string")) return null;
    const blank = Object.fromEntries((keys as string[]).map((key) => [key, null]));
    layouts.push({ keys: keys as string[], blank, texts: (keys as string[]).map(textsOf), read: reader && (keys as string[]).map((key) => reader.column(key)), lean: lean?.layout(keys as string[], blank) ?? null });
  }
  return layouts;
}

/**
 * Round NG: an event's attributes from the values that follow its layout: texts and nulls, a number n for n values as
 * in the event before. An event with all of them as before shares that one's object: nobody may change it. Each event
 * named its columns and said every value, three quarters of the cases' text.
 */
function eventAttributes(item: readonly unknown[], { keys, blank, texts, read }: Layout, before: Record<string, string | null> | undefined): Record<string, string | null> | null {
  if (before && item.length === 6 && item[5] === keys.length) {
    if (read) for (let place = 0; place < read.length; place++) read[place].again();
    return before;
  }
  const attributes = { ...(before ?? blank) };
  let key = 0;
  for (let at = 5; at < item.length; at++) {
    const value = item[at];
    if (typeof value === "number") {
      if (!before || !(value > 0) || !Number.isInteger(value) || key + value > keys.length) return null;
      if (read) for (let place = key; place < key + value; place++) read[place].again();
      key += value;
    } else if (key < keys.length && (value === null || typeof value === "string")) { attributes[keys[key]] = read ? read[key].take(value) : value === null ? null : keptOnce(texts[key], value); key++; }
    else return null;
  }
  return key === keys.length ? attributes : null;
}

/** Round NS: the same values, put into the columns of `lean`; whether they could be read. `alike`: whether an event with this layout came before. */
function eventColumns(item: readonly unknown[], { keys, columns }: LeanLayout, alike: boolean): boolean {
  let key = 0;
  for (let at = 5; at < item.length; at++) {
    const value = item[at];
    if (typeof value === "number") {
      if (!alike || !(value > 0) || !Number.isInteger(value) || key + value > keys.length) return false;
      for (const end = key + value; key < end; key++) columns[key].again();
    } else if (key < keys.length && (value === null || typeof value === "string")) columns[key++].take(value);
    else return false;
  }
  return key === keys.length;
}

/** One compact case as the views read it, its events' columns by their place in `layouts`; null when it is not one. */
function compactTrace(value: Record<string, unknown>, activities: number, layouts: readonly Layout[], people: AlikeTexts, reader: ColumnReader | null, lean: LeanCases | null): Trace | null {
  if (typeof value.case_id !== "string" || !Array.isArray(value.events)) return null;
  if (value.attributes !== undefined && !isAttributeMap(value.attributes)) return null;
  const events: Trace["events"] = new Array(lean ? 0 : value.events.length);
  let layout: Layout | undefined, before: Record<string, string | null> | undefined;
  reader?.nextCase();
  for (let index = 0; index < value.events.length; ++index) {
    const item = value.events[index] as unknown;
    if (!Array.isArray(item) || item.length < 2 || item.length === 5) return null;
    const activity = item[0] as unknown, timestamp = item[1] as unknown, resource = item[2] as unknown, lifecycle = item[3] as unknown;
    if (typeof activity !== "number" || !Number.isInteger(activity) || activity < 0 || activity >= activities || typeof timestamp !== "string") return null;
    if (resource !== undefined && resource !== null && typeof resource !== "string") return null;
    if (lifecycle !== undefined && lifecycle !== null && typeof lifecycle !== "string") return null;
    reader?.nextEvent(activity);
    if (lean) {
      lean.event(timestamp, resource, lifecycle);
      const own = item.length > 5 ? layouts[item[4] as number] : undefined;
      if (item.length > 5 && (!own || !eventColumns(item, own.lean!, own === layout))) return null;
      if (own) lean.laid(own.lean!, own === layout && item.length === 6 && item[5] === own.keys.length);
      layout = own;
      continue;
    }
    let attributes: Record<string, string | null> | null = null;
    if (item.length > 5) {
      const own = layouts[item[4] as number];
      if (!own) return null;
      attributes = eventAttributes(item, own, own === layout ? before : undefined);
      if (!attributes) return null;
      before = attributes;
      layout = own;
    } else layout = before = undefined;
    // Round NJ: made with all it has at once: what is added to an object afterwards takes a second one.
    let event: Trace["events"][number];
    if (attributes && typeof lifecycle !== "string") event = typeof resource === "string" ? { activity, timestamp, resource: keptOnce(people, resource), attributes } : { activity, timestamp, attributes };
    else {
      event = { activity, timestamp };
      if (typeof resource === "string") event.resource = keptOnce(people, resource);
      if (typeof lifecycle === "string") event.lifecycle = lifecycle;
      if (attributes) event.attributes = attributes;
    }
    events[index] = event;
  }
  if (lean) return lean.end(value.case_id, value.attributes);
  const trace: Trace = { case_id: value.case_id, events };
  if (value.attributes !== undefined) trace.attributes = value.attributes;
  return trace;
}

/** Where a compact GET /api/traces body's cases begin (traces_route.hpp: one case a line). */
const COMPACT_CASES = ',"shape":"compact","traces":[\n';
/** Text of the compact cases read with one JSON.parse (about a megabyte, a few thousand cases). */
export const COMPACT_SLICE_CHARS = 1 << 20;

/**
 * Round LM-C34: a compact GET /api/traces body read a megabyte at a time.
 * Read whole, a million events' cases took one 1.2 s task (JSON.parse and
 * the views' objects) during which the page could not be clicked. The
 * backend writes each case on a line of its own and escapes line breaks in
 * text, so the cases split at ",\n{" between them.
 *
 * Round ND: read as it arrives. Its text alone, 200 MB of it, held the page
 * for 1.2 s before the first case was read, and was kept until the last was.
 */
export class CompactCases {
  /** The answer without its cases, once its opening is read. */
  head: Record<string, unknown> | null = null;
  /** The cases read so far; null once one is not one the views can read. */
  traces: Trace[] | null = [];
  /** False once the body is not in that layout. */
  fits = true;
  /** What is read but not yet taken: the case that has not ended, or all of a body in another layout. */
  private held: string[] = [];
  private seam = "";
  /** The columns of the cases that follow the last line that named them. */
  private layouts: readonly Layout[] = [];
  private readonly people: AlikeTexts = { known: new Map() };
  private readonly texts = new Map<string, AlikeTexts>();
  private readonly textsOf = (key: string): AlikeTexts => { let texts = this.texts.get(key); if (!texts) this.texts.set(key, texts = { known: new Map() }); return texts; };

  /** Round NR: numbers the events' values as they are read, where it is known how many events there are. */
  private readonly reader: ColumnReader | null;

  /** Round NS: keeps the cases as numbers, where they are wanted so. */
  private readonly lean: LeanCases | null;

  constructor(private readonly activities: number, many?: { events: number; cases: number }, lean = false) {
    this.reader = many ? new ColumnReader(many.events, many.cases) : null;
    this.lean = lean && this.reader ? new LeanCases(this.reader) : null;
  }

  /** How many events have come. */
  get come(): number { return this.reader ? this.reader.at + 1 : 0; }

  /** The events of all cases; NaN where the numbers the reader was made for are not those that came. */
  get events(): number {
    if (this.lean) return this.reader!.whole ? this.reader!.events : NaN;
    return this.traces!.reduce((sum, trace) => sum + trace.events.length, 0);
  }

  /** Keeps what the values were numbered by, with the cases. */
  keep(): void {
    const read = this.traces && this.reader?.finish();
    if (!read) return;
    keepRead(this.traces!, read);
    if (this.lean) keepLean(this.traces!, this.lean);
  }

  /** The next piece of the body. */
  add(piece: string): void {
    if (this.fits && !this.head) piece = this.open(this.rest() + piece);
    const near = this.seam + piece, at = this.fits && this.head ? near.lastIndexOf(",\n{") : -1;
    if (at >= 0) {
      const text = this.rest() + piece, end = text.length - near.length + at;
      this.take(text.slice(0, end));
      piece = text.slice(end + 2);
      this.seam = "";
    }
    this.held.push(piece);
    this.seam = (this.seam + piece).slice(-2);
  }

  /** The end of the body: whether it was all in the layout. */
  end(): boolean {
    const last = this.rest();
    // "]}" right after the opening line: no cases; else the last case ends before "\n]}".
    if (this.head && this.fits && !(last === "]}" && this.traces?.length === 0)) {
      if (last.endsWith("\n]}")) this.take(last.slice(0, -3)); else this.fits = false;
    } else if (!this.head) { this.fits = false; this.held = [last]; }
    return this.fits;
  }

  /** What is held, in one piece; it is held no longer. */
  rest(): string { const text = this.held.join(""); this.held = []; return text; }

  /** Reads the body's opening, a few hundred characters, and gives what follows it. */
  private open(text: string): string {
    const key = text.indexOf(COMPACT_CASES);
    if (key < 0) { this.fits = text.length < 1 << 16; return text; }
    let head: unknown = null;
    try { head = JSON.parse(text.slice(0, key) + ',"shape":"compact"}'); } catch { /* another layout */ }
    if (!record(head)) { this.fits = false; return text; }
    this.head = { ...head, traces: [] };
    this.seam = "";
    return text.slice(key + COMPACT_CASES.length);
  }

  private take(text: string): void {
    let cases: unknown;
    try { cases = JSON.parse(`[${text}]`); } catch { this.fits = false; return; }
    if (!this.traces) return;
    this.read(cases as unknown[]);
  }

  /** The next cases and "columns" lines, parsed. */
  read(items: readonly unknown[]): void {
    for (const item of items) {
      if (!this.traces) return;
      if (record(item) && item.columns !== undefined) {
        const layouts = layoutsOf(item.columns, this.textsOf, this.reader, this.lean);
        if (layouts) this.layouts = layouts; else this.traces = null;
        continue;
      }
      const trace = record(item) ? compactTrace(item, this.activities, this.layouts, this.people, this.reader, this.lean) : null;
      if (trace) this.traces.push(trace); else this.traces = null;
    }
  }
}

/** Bytes of an answer read at once. */
const READ_BYTES = 1 << 18;
/**
 * Round NJ: an answer's bytes piece by piece, each read into the same memory as the one before where the browser can: a
 * large log's cases left 80 to 200 MB of read pieces behind, in the page and in each helper thread. A piece is only good until the next.
 */
function bytesOf(body: ReadableStream<Uint8Array>): () => Promise<Uint8Array | null> {
  let reader: ReadableStreamBYOBReader;
  try { reader = body.getReader({ mode: "byob" }); } catch {
    const plain = body.getReader();
    return async () => (await plain.read()).value ?? null;
  }
  let room = new ArrayBuffer(READ_BYTES);
  return async () => {
    const { done, value } = await reader.read(new Uint8Array(room));
    if (value) room = value.buffer;
    return done || !value ? null : value;
  };
}

/** Events from which the cases might not fit into a browser tab, and the events read before that is told. */
const MANY_EVENTS = 1_000_000, TOLD_BY_EVENTS = 100_000;
/** The share of a tab's memory its cases may take: the views' own work needs the rest. */
const CASES_SHARE = 0.9;
/** Round PG: what the heap holds between two sweeps, against what is in use. */
const UNSWEPT = 1.6;
/** Round PG: the numbers a page and its helper threads hold lie outside the heap, which a browser gives a quarter of the machine's memory at the most: they may take as much again. */
const PAGE_OF_HEAP = 2;
const gigabytes = (bytes: number) => (bytes / 2 ** 30).toFixed(1);

/** Round NS: from so many events on the page keeps the cases as numbers (lean-cases.ts). */
export const LEAN_EVENTS = 150_000;

/** The cases of a log are more than this browser tab can hold. */
export class CasesTooLarge extends Error {}

/**
 * Round NO: what a big log's cases take in the tab at the most. Round PG: in its heap by how many events and cases there
 * are, and in the whole page, helper threads included, by the text of the first events. Measured with all that "In short"
 * finds out: 6.8 million events of 600,000 cases (29 characters an event) 1.0 GB in use in the heap and 4.4 GB in the
 * page, 3.1 million of 14 columns (84) 3.6 GB in the page. It was one figure held against the heap (690 bytes an event of
 * the 6.8 million), which refused a log whose cases are there after 14 s.
 */
export const casesMemory = (events: number, cases: number, textPerEvent: number): { heap: number; page: number } =>
  ({ heap: (100 * events + 1400 * cases + 1e8) * UNSWEPT, page: events * (300 + 10 * textPerEvent) });

/** Round NV: the characters an event has in JSON where it has so many bytes in numbers, by three logs of 0.9 to 3.1 million events (1.4 to 1.5 times as many). */
const textOfNumbers = (bytesPerEvent: number): number => bytesPerEvent * 1.5;

/**
 * Stops the cases of a log that would run the browser tab out of memory, which ends the whole page, analysis and all.
 * Browsers that do not say what a tab may take (Firefox, Safari) go on.
 */
export function casesMustFit(events: number, cases: number, textPerEvent: number, heapLimit = (performance as { memory?: { jsHeapSizeLimit?: number } }).memory?.jsHeapSizeLimit): void {
  if (!heapLimit) return;
  const memory = casesMemory(events, cases, textPerEvent), inPage = memory.page / PAGE_OF_HEAP > memory.heap;
  const needed = inPage ? memory.page : memory.heap, limit = inPage ? heapLimit * PAGE_OF_HEAP : heapLimit;
  if (needed <= limit * CASES_SHARE) return;
  throw new CasesTooLarge(`The ${events.toLocaleString("en-US")} events of this log are too many for one browser tab: their cases would take about ${gigabytes(needed)} GB of the ${gigabytes(limit)} GB it may use. Keep a part of the log with a filter, such as a time frame, to see its cases. The process map, the models and the figures here are of the whole log.`);
}

/** The first cases of a compact answer, from the start of its text. */
function firstCases(text: string, activities: number): readonly Trace[] {
  let end = text.indexOf(COMPACT_CASES);
  for (let line = 0; line <= FIRST_CASES + 1 && end >= 0; line++) end = text.indexOf(",\n{", end + 1);
  const cases = new CompactCases(activities);
  cases.add(end < 0 ? text : text.slice(0, end + 3));
  return cases.traces?.slice(0, FIRST_CASES) ?? [];
}

/** What is read of a compact answer. */
interface ReadCases { head: Record<string, unknown> | null; traces: Trace[] | null; fits: boolean; events: number; keep(): void; }

/** Round NV: the cases of an answer in numbers (sent-cases.ts), `first` its first bytes. */
async function columnCases(first: Uint8Array, next: () => Promise<Uint8Array | null>, activities: number, { events, cases }: { events: number; cases: number }, signal?: AbortSignal, copy?: (piece: Uint8Array | null) => void): Promise<ReadCases> {
  const body = new ColumnsBody();
  let told = events < MANY_EVENTS;
  for (let piece: Uint8Array | null = first; piece; piece = await next()) {
    signal?.throwIfAborted();
    if (!told && piece.length) { body.add(piece); if (body.size) { told = true; casesMustFit(events, cases, textOfNumbers(body.size / events)); } } else body.add(piece);
    copy?.(piece);
  }
  copy?.(null);
  const head = columnsHead(body);
  // The helpers are given the bytes before the page makes its cases of them, so that they do so beside it.
  const traces = head && head.event_count === events ? await inSlices(columnsCases(body, head, activities), signal) : null;
  return { head: head && { ...head, traces: [] }, traces, fits: true, events, keep() { /* kept as they were made */ } };
}

/** The cases of a compact answer, in whichever of its two layouts it comes; in another its whole text. `copy` gets its bytes, too, and null after the last. */
async function casesOfBody(body: ReadableStream<Uint8Array>, activities: number, many: { events: number; cases: number }, signal?: AbortSignal, copy?: (piece: Uint8Array | null) => void, lean = false, tell?: (coming: CasesComing) => void): Promise<ReadCases | string> {
  const next = bytesOf(body);
  let first = await next();
  if (first && isColumns(first)) return columnCases(first, next, activities, many, signal, copy);
  return compactCases(async () => { const own = first; first = null; return own ?? next(); }, activities, many, signal, copy, lean, tell);
}

/** The cases of a compact answer in JSON, read as it arrives with the page answering between its pieces; in another layout its whole text. */
async function compactCases(next: () => Promise<Uint8Array | null>, activities: number, many: { events: number; cases: number }, signal?: AbortSignal, copy?: (piece: Uint8Array | null) => void, lean = false, tell?: (coming: CasesComing) => void): Promise<CompactCases | string> {
  const { events } = many, cases = new CompactCases(activities, many, lean), decoder = new TextDecoder(), turn = turnTaker(signal);
  let told = events < MANY_EVENTS, text = 0;
  let pieces: string[] = [], length = 0;
  let first: readonly Trace[] | null = null, last = 0;
  const add = () => {
    const piece = pieces.join("");
    // The first cases are read apart, as objects of their own: those kept as numbers can be read once all have come.
    if (tell && !first) first = firstCases(piece, activities);
    cases.add(piece);
    pieces = [];
    length = 0;
    if (tell && first && cases.traces && performance.now() - last >= TOLD_EVERY) { last = performance.now(); tell({ cases: cases.traces.length, first }); }
  };
  for (;;) {
    const value = await next(), done = value === null;
    signal?.throwIfAborted();
    copy?.(value);
    const piece = done ? decoder.decode() : decoder.decode(value, { stream: true });
    pieces.push(piece);
    length += piece.length;
    if (done) break;
    if (length >= COMPACT_SLICE_CHARS) {
      text += length;
      add();
      if (!told && cases.traces) {
        const read = cases.come;
        if (read >= TOLD_BY_EVENTS) { told = true; casesMustFit(events, many.cases, text / read); }
      }
      await turn();
    }
  }
  add();
  return cases.end() || cases.head ? cases : cases.rest();
}

/** GET /api/traces for the source of `data`, checked against its summary. Round NP: `given` is its answer where another thread asked for it, `copy` gets the bytes of a compact one as they come. Round NS: `lean` keeps the cases as numbers (lean-cases.ts). Round NU: `tell` hears how far a compact answer is. */
export async function requestTraces(data: Pick<MineraExport, "source_id" | "trace_summary" | "activities" | "trace_count" | "event_count"> & { event_attributes?: readonly ColumnCount[] }, signal?: AbortSignal, shape: TraceShape = "full", { given, copy, lean, tell }: { given?: ReadableStream<Uint8Array>; copy?: (piece: Uint8Array | null) => void; lean?: boolean; tell?: (coming: CasesComing) => void } = {}): Promise<Trace[]> {
  const sourceId = data.source_id, runId = data.trace_summary?.run_id;
  if (!sourceId || !runId) throw new Error("This analysis has no backend source to load its cases from.");
  // Ended by the log's end, or here where its cases are too many for the page.
  const reading = new AbortController(), stop = () => reading.abort(signal?.reason);
  signal?.throwIfAborted();
  signal?.addEventListener("abort", stop, { once: true });
  const response = given ? new Response(given) : await backendFetch(`/api/traces?source_id=${encodeURIComponent(sourceId)}&run_id=${encodeURIComponent(runId)}${shape === "compact" ? `&shape=compact${lean ? `&columns=${mostCodes(data.trace_count ?? 0)}` : ""}` : ""}`, { signal: reading.signal });
  const activities = data.activities.length;
  let value: unknown = null;
  const read = response.ok && shape === "compact" && response.body ? await casesOfBody(response.body, activities, { events: data.event_count ?? 0, cases: data.trace_count ?? 0 }, signal, copy, lean, tell).catch((cause: unknown) => {
    if (!(cause instanceof CasesTooLarge)) return "";
    reading.abort();
    throw cause;
  }) : await response.text().catch(() => "");
  signal?.throwIfAborted();
  const sliced = typeof read === "string" ? null : read;
  let text = typeof read === "string" ? read : null;
  if (sliced) value = sliced.head;
  else try { value = JSON.parse(text!); } catch { value = null; }
  if (!response.ok) throw new Error(traceError(response.status, value));
  const body = value as { family?: unknown; source_id?: unknown; run_id?: unknown; trace_count?: unknown; event_count?: unknown; shape?: unknown; traces?: unknown } | null;
  if (!body || body.family !== "ANALYSIS_TRACES" || body.source_id !== sourceId || body.run_id !== runId ||
      body.trace_count !== data.trace_count || body.event_count !== data.event_count || !Array.isArray(body.traces))
    throw new Error("The backend's cases do not belong to this analysis. Open the log again.");
  const received = body.traces as unknown[];
  let events = 0;
  let traces: Trace[];
  if (sliced) {
    if (!sliced.fits || !sliced.traces) throw new Error("The backend returned unreadable cases.");
    traces = sliced.traces;
    events = sliced.events;
  } else if (body.shape === "compact") {
    // Expanded into the views' objects; the text is not kept (only full traces are exported).
    text = null;
    const cases = new CompactCases(activities);
    cases.read(received);
    if (!cases.traces) throw new Error("The backend returned unreadable cases.");
    traces = cases.traces;
    for (const trace of traces) events += trace.events.length;
  } else {
    for (const trace of received) {
      if (!isMineraTrace(trace, activities)) throw new Error("The backend returned unreadable cases.");
      events += trace.events.length;
    }
    traces = received as Trace[];
  }
  if (traces.length !== data.trace_count || events !== data.event_count)
    throw new Error("The backend's cases do not belong to this analysis. Open the log again.");
  tellColumnCounts(traces, data.event_attributes);
  sliced?.keep();
  // The "traces" member is the body's last: keep its text for exact exports.
  const key = text?.indexOf(',"traces":') ?? -1;
  if (text && key >= 0 && text.endsWith("}")) rawTraces.set(traces, text.slice(key + 10, -1));
  return traces;
}

/**
 * Starts loading the traces of `data` unless they are inline, loaded or
 * already loading; a failed load is tried again. Loading another source
 * aborts the one in flight.
 */
export function loadTraces(data: MineraExport, shape: TraceShape = "compact"): Promise<void> {
  const summary = lazySummary(data);
  if (!summary) return Promise.resolve();
  if (entry && entry.summary === summary && entry.state.status !== "error") return entry.promise;
  entry?.controller?.abort();
  const controller = new AbortController();
  const current: Entry = { summary, sourceId: data.source_id!, state: LOADING, controller, promise: Promise.resolve() };
  entry = current;
  tellComing(null);
  // Round LM-C70: a big log's times, clock and search index are read before the views draw, the page answering meanwhile.
  const names = data.activities.map((activity) => activity.name), large = (data.event_count ?? 0) >= SLICED_EVENTS;
  const log: HelpedLog = { source_id: data.source_id!, run_id: summary.run_id!, trace_count: data.trace_count, event_count: data.event_count, names, counts: data.event_attributes?.map(({ key, events, distinct_values }) => ({ key, events, distinct_values })), owner: OWNER_KEY };
  // Round NH: helper threads read the cases too, to find out what stands out in them beside the page. Round NP: of what the page reads, as it comes.
  const helpers = shape === "compact" ? helpersAhead(log, controller.signal) : null;
  current.promise = requestTraces(data, controller.signal, shape, { copy: helpers?.give, lean: (data.event_count ?? 0) >= LEAN_EVENTS, tell: large ? (told) => { if (entry === current) tellComing(told); } : undefined }).then(async (traces) => {
    if (large) await inSlices(warmTraceSlices(traces, names), controller.signal);
    return traces;
  }).then(
    (traces) => {
      if (entry !== current) return;
      if (shape === "compact") helpersFor(traces, log, dataClock(data, traces), controller.signal);
      current.state = { status: "ready", traces };
      emit();
      tellComing(null);
      // Stopped with the log; whoever asks sooner works them out then.
      if (large) warmLater(traces, names, controller.signal);
    },
    (cause: unknown) => {
      if (entry !== current || controller.signal.aborted) return;
      helpers?.stop();
      current.state = { status: "error", error: cause instanceof Error ? cause.message : String(cause), ...(cause instanceof CasesTooLarge ? { tooLarge: true as const } : {}) };
      current.controller = null;
      emit();
      tellComing(null);
    });
  emit();
  return current.promise;
}

/** What a big log's search and timeline ask for later, worked out ahead of them. */
function warmLater(traces: readonly Trace[], names: readonly string[], signal: AbortSignal): void {
  inSlices(warmLaterSlices(traces, names), signal, undefined, "last").catch((cause: unknown) => { if (!(cause instanceof SlicesStopped)) throw cause; });
}

/** Round NN: the cases of a view shown before, held since (kept-views.ts), as those of `data`, which is about to be shown again. */
export function showTracesAgain(data: MineraExport, traces: Trace[]): void {
  const summary = lazySummary(data);
  if (!summary) return;
  entry?.controller?.abort();
  const controller = new AbortController();
  entry = { summary, sourceId: data.source_id!, state: { status: "ready", traces }, controller, promise: Promise.resolve() };
  tellComing(null);
  helpersAgain(traces, { source_id: data.source_id!, run_id: summary.run_id! }, controller.signal);
  warmLater(traces, data.activities.map((activity) => activity.name), controller.signal);
  emit();
}

/**
 * Drops (and aborts) every loaded or loading traces except those of `data`,
 * so the cases of a log the app no longer shows do not stay in memory.
 */
export function retainTraces(data: MineraExport | null): void {
  if (fullCopy && !(data && lazySummary(data) === fullCopy.summary)) fullCopy = null;
  if (!entry || (data && lazySummary(data) === entry.summary)) return;
  entry.controller?.abort();
  entry = null;
  tellComing(null);
  emit();
}

/** The full cases of the last export whose views hold only the compact ones. */
let fullCopy: { summary: TraceSummary; traces: Promise<Trace[]> } | null = null;

/**
 * The full traces of `data` (every typed detail, as an export writes them),
 * loading them when they are on demand; throws when they cannot be had. When
 * nothing holds the cases yet they load in full and the views share them;
 * when the views hold the compact cases, the full ones are fetched apart.
 */
async function requireTraces(data: MineraExport): Promise<Trace[]> {
  if (data.traces) return data.traces;
  const summary = lazySummary(data);
  if (data.trace_summary && !summary)
    throw new Error("This analysis was saved without its cases, and they cannot be loaded from the backend.");
  const held = summary && entry && entry.summary === summary && entry.state.status !== "error" ? entry : null;
  if (summary && held && !(held.state.status === "ready" && rawTraces.has(held.state.traces))) {
    if (held.state.status === "loading") await held.promise;
    if (held.state.status === "ready" && rawTraces.has(held.state.traces)) return held.state.traces;
    if (!fullCopy || fullCopy.summary !== summary) {
      const copy = { summary, traces: requestTraces(data, undefined, "full") };
      fullCopy = copy;
      copy.traces.catch(() => { if (fullCopy === copy) fullCopy = null; });
    }
    return fullCopy.traces;
  }
  await loadTraces(data, "full");
  const state = traceLoad(data);
  if (state.status === "ready") return state.traces;
  throw new Error(state.status === "error" ? state.error : "The cases of this analysis could not be loaded.");
}

/** `analysis` with its cases where its trace summary stood, every other key in place. */
function withTraces(analysis: MineraExport, traces: Trace[]): MineraExport {
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(analysis)) {
    if (key === "trace_summary") out.traces = traces;
    else out[key] = value;
  }
  return out as unknown as MineraExport;
}

/**
 * A mining result (classic analysis or ACTIVE_SOURCE_MINING envelope) with
 * its analysis' cases inline, loaded first when they are on demand. A result
 * that carries its cases (or has no analysis) is returned as it is.
 */
export async function inlineMiningValue<T extends object>(value: T): Promise<T> {
  const analysis = miningAnalysis(value);
  if (analysis?.models_pending) await loadModels(analysis);
  if (!analysis || analysis.traces || !analysis.trace_summary) return value;
  const filled = withTraces(analysis, await requireTraces(analysis));
  if (analysis === (value as unknown)) return filled as unknown as T;
  // An envelope echoes the controls it was mined with; the full result's say
  // include_traces=true.
  const controls = (value as Record<string, unknown>).submitted_controls;
  const echoed = record(controls) && controls.include_traces === "false" ? { submitted_controls: { ...controls, include_traces: "true" } } : {};
  return { ...value, analysis: filled, ...echoed } as T;
}

/**
 * The request of a mining result whose cases were left out
 * (include_traces=false), as the request that returns the result with its
 * cases inline: the same fields with include_traces=true. Replayed, it
 * answers what inlineMiningJson writes. Other requests are returned as they
 * are.
 */
export function inlineMiningRequest<T extends { fields?: Array<[string, string]> }>(request: T): T {
  if (!request.fields?.some(([name, value]) => name === "include_traces" && value === "false")) return request;
  return { ...request, fields: request.fields.map(([name, value]): [string, string] => [name, name === "include_traces" && value === "false" ? "true" : value]) };
}

const CONTROLS_KEY = ',"submitted_controls":{';

/** The end of the JSON string starting at `from` (its opening quote), past its closing quote; -1 if unterminated. */
function stringEnd(text: string, from: number): number {
  for (let index = from + 1; index < text.length; ++index) {
    if (text[index] === "\\") ++index;
    else if (text[index] === '"') return index + 1;
  }
  return -1;
}

/**
 * `raw` (an ACTIVE_SOURCE_MINING envelope's text) with its echo of
 * include_traces=false said as include_traces=true, as the backend echoes the
 * full result's request (unchanged without an echo); undefined when the echo
 * is not in the backend's compact layout (an object of string fields, after
 * the analysis).
 */
function echoInlineTraces(raw: string): string | undefined {
  const start = raw.lastIndexOf(CONTROLS_KEY);
  if (start < 0) return raw;
  let out = "", copied = 0, index = start + CONTROLS_KEY.length;
  if (raw[index] === "}") return raw;
  for (;;) {
    if (raw[index] !== '"') return undefined;
    const keyEnd = stringEnd(raw, index);
    if (keyEnd < 0 || raw[keyEnd] !== ":" || raw[keyEnd + 1] !== '"') return undefined;
    const valueEnd = stringEnd(raw, keyEnd + 1);
    if (valueEnd < 0) return undefined;
    if (raw.slice(index, keyEnd) === '"include_traces"' && raw.slice(keyEnd + 1, valueEnd) === '"false"') {
      out += raw.slice(copied, keyEnd + 1) + '"true"';
      copied = valueEnd;
    }
    if (raw[valueEnd] === "}") return out + raw.slice(copied);
    if (raw[valueEnd] !== ",") return undefined;
    index = valueEnd + 1;
  }
}

const SUMMARY_LINE = '\n  "trace_summary": {"traces": "on_demand"';

/**
 * The text of a mining result whose cases are inline: the response bytes as
 * received with the trace summary line replaced by the fetched "traces" bytes,
 * which is what the backend sends with include_traces=true. `raw` is the
 * received text; without it (or when it is not the backend's layout) the
 * result is serialized with `serialize`.
 */
export async function inlineMiningJson(value: object, raw: string | undefined, serialize: (value: object) => string): Promise<string> {
  const analysis = miningAnalysis(value);
  if (analysis?.models_pending) await loadModels(analysis);
  if (!analysis || analysis.traces || !analysis.trace_summary) return raw ?? serialize(value);
  const traces = await requireTraces(analysis);
  const bytes = rawTraces.get(traces);
  const start = raw?.indexOf(SUMMARY_LINE) ?? -1;
  // The summary is one line (its strings are escaped), ending at ",\n".
  const end = start >= 0 && raw!.indexOf(SUMMARY_LINE, start + 1) < 0 ? raw!.indexOf(",\n", start + SUMMARY_LINE.length) : -1;
  // An answer that named its long lists by reference is written from the
  // analysis as the app expanded it (compact-analysis.ts).
  if (raw && bytes !== undefined && end >= 0 && !wasCompactAnalysis(analysis)) {
    const spliced = raw.slice(0, start) + '\n  "traces": ' + bytes + raw.slice(end);
    if (analysis === (value as unknown)) return spliced;
    const echoed = echoInlineTraces(spliced);
    if (echoed !== undefined) return echoed;
  }
  return serialize(await inlineMiningValue(value));
}

/**
 * The traces of `data` for a view: inline ones at once, otherwise fetched
 * when the view mounts (and `enabled`), shared by every view of the source.
 */
export function useTraces(data: MineraExport, enabled = true): TraceLoad & { retry: () => void } {
  const state = useSyncExternalStore(subscribe, () => traceLoad(data), () => traceLoad(data));
  useEffect(() => { if (enabled) void loadTraces(data); }, [data, enabled]);
  // An enabled view starts the load right after rendering: show it loading.
  return { ...(enabled && state.status === "idle" ? LOADING : state), retry: () => void loadTraces(data) };
}

/**
 * What the views need to know about the cases without loading them: read
 * from the traces when the analysis carries them, from its summary otherwise.
 */
export interface TraceFacts {
  /** Whether the analysis has cases to list (the Event log view). */
  hasCases: boolean;
  /** Whether any case has a timestamped event (the Dotted chart). */
  hasTimestamps: boolean;
  /** Distinct lifecycle transitions, in first-seen order. */
  lifecycles: string[];
  /** Events of the longest case; undefined when unknown. */
  maxTraceLength: number | undefined;
}

const facts = new WeakMap<object, TraceFacts>();

/** Whether some case has an event whose timestamp Date.parse reads (a dotted chart row). */
const plotted = new WeakMap<Trace[], boolean>();
function hasPlottableEvent(traces: Trace[]): boolean {
  let known = plotted.get(traces);
  if (known === undefined) {
    known = traces.some((trace) => trace.events.some((event) => parseInstant(event.timestamp) !== null));
    plotted.set(traces, known);
  }
  return known;
}

/**
 * Whether the analysis has timestamps to plot: the summary's word until its
 * cases load, then whether any of them parses in this browser.
 */
export function useHasTimestamps(data: MineraExport | null): boolean {
  const state = useSyncExternalStore(subscribe, () => data ? traceLoad(data) : UNAVAILABLE, () => data ? traceLoad(data) : UNAVAILABLE);
  if (!data) return false;
  return state.status === "ready" ? hasPlottableEvent(state.traces) : traceFacts(data).hasTimestamps;
}

/** Round LM-C148: the cases of `data` once a view has loaded them, without asking for them. */
export function useLoadedTraces(data: MineraExport | null): Trace[] {
  const state = useSyncExternalStore(subscribe, () => data ? traceLoad(data) : UNAVAILABLE, () => data ? traceLoad(data) : UNAVAILABLE);
  return loadedTraces(state);
}

export function traceFacts(data: MineraExport): TraceFacts {
  // A summary saved in a file still describes its cases; the views then say
  // they were not saved (traceLoad answers "unavailable").
  const key: object | undefined = data.traces ?? data.trace_summary ?? undefined;
  if (!key) return { hasCases: false, hasTimestamps: false, lifecycles: [], maxTraceLength: undefined };
  const known = facts.get(key);
  if (known) return known;
  let result: TraceFacts;
  if (data.traces) {
    const lifecycles: string[] = [];
    const seen = new Set<string>();
    let maxTraceLength = 0;
    for (const trace of data.traces) {
      maxTraceLength = Math.max(maxTraceLength, trace.events.length);
      for (const event of trace.events)
        if (event.lifecycle && !seen.has(event.lifecycle)) { seen.add(event.lifecycle); lifecycles.push(event.lifecycle); }
    }
    result = { hasCases: data.traces.length > 0, hasTimestamps: hasPlottableEvent(data.traces), lifecycles, maxTraceLength };
  } else {
    const summary = data.trace_summary!;
    result = { hasCases: summary.trace_count > 0, hasTimestamps: summary.has_timestamps, lifecycles: summary.lifecycles, maxTraceLength: summary.max_trace_length };
  }
  facts.set(key, result);
  return result;
}
