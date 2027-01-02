// Round LM-C53: the cases as a table, one row per case. The Event log
// downloaded its events (one row each) and Cases by attribute its counts, but
// "send the team the 140 slowest VPN tickets with their priority" meant
// rebuilding the case list from the events in a spreadsheet. This table has
// the cases the Event log shows (found by its search, in its order): when
// each started and ended, how long it ran (and in working hours when that is
// on), its events, first and last step, its path, who worked on it, whether
// the log cuts it short, and the columns that hold one value per case.

import type { Trace } from "./types";
import { caseSpan, eventTimes } from "./attribute-breakdown";
import type { StartSource } from "./step-durations";
import { timeLike, type LogClock } from "./log-clock";
import { hours, wallClockMs, type SheetCell, type SheetColumn, type SheetTable } from "./sheet-export";
import { attributeCell, zeroLed } from "./log-csv";
import { amountCell } from "./amount-text";
import { eventsIn, firstCell, firstStamp, LeanTrace, logOf, stepsIn, type LeanCases, type ValueMarks } from "./lean-cases";
import { inChunks, sharedSlices, wholly, type Slices } from "./slices";

export type CaseEnding = "end" | "start" | "stopped";

export const CASE_ENDING_TEXT: Record<CaseEnding, string> = {
  end: "running at the end",
  start: "running at the start",
  stopped: "stopped early",
};

export interface CaseTableOptions {
  activities: readonly string[];
  clock: LogClock;
  /** A start column the cases are measured from (see logStartSource); that column is not repeated per case. */
  startSource?: StartSource | null;
  /** Working hours on: the span between two instants in seconds of working time. */
  measure?: (start: number, end: number) => number;
  /** The cases the log's time frame cuts short or that stop early (see caseEndingSlices). */
  endings?: ReadonlyMap<string, CaseEnding>;
  /** The sheet's name. */
  name?: string;
  /** Round LM-C54: the columns left out (by header; Case ID always stays). */
  hidden?: ReadonlySet<string>;
  /** Round LM-C54: steps whose time is a column each: when the case first reached it, and how long after its start. */
  steps?: readonly string[];
  /**
   * Round LM-C55: pairs of steps whose time between is a column each ("Hours from Triage to Resolved"): from the first
   * time the case reached the first step to the first time it reached the second after it.
   */
  spans?: ReadonlyArray<readonly [string, string]>;
  /** Round LM-C95: what each case is worth, where the amount changes on the way or is added up: no column of its own then. */
  amount?: { header: string; of: ReadonlyMap<unknown, number> } | null;
  /** Round LM-C371: what the reader wrote on cases, by ID (case-notes.ts): a column of its own where there is any. */
  notes?: ReadonlyMap<string, string>;
  /** Round LM-C372: who wrote each, where some came with somebody else's analysis: a column beside them. */
  notesBy?: ReadonlyMap<string, string> | null;
  /** Round LM-C373: whom the cases were given to and which are settled (case-review.ts): a column each where there is any. */
  reviews?: ReadonlyMap<string, { who?: string; done?: boolean }>;
}
export const WHO_HEADER = "Who looks into it", SETTLED_HEADER = "Settled";
const reviewed = new WeakMap<object, readonly [given: boolean, settled: boolean]>();
/** Whether any case was given to somebody, and any settled. */
function reviewColumns(reviews: CaseTableOptions["reviews"]): readonly [boolean, boolean] {
  if (!reviews?.size) return [false, false];
  let known = reviewed.get(reviews);
  if (!known) { const all = [...reviews.values()]; reviewed.set(reviews, known = [all.some(({ who }) => who), all.some(({ done }) => done)]); }
  return known;
}
export const NOTE_HEADER = "Your note", NOTES_HEADER = "Note on the case", NOTE_BY_HEADER = "Note by";

/** Round LM-C55: the header of the column of the time between two steps. */
export function spanHeader(from: string, to: string, working: boolean): string {
  return `${working ? "Working hours" : "Hours"} from ${from} to ${to}`;
}

/**
 * Round LM-C55: the time (ms) a case first reached step `from`, and the first time at or after it that it reached
 * step `to`; null when it never reached them in that order.
 */
export function stepToStep(events: Trace["events"], at: Float64Array, from: number, to: number): [number, number] | null {
  return stepsBetween(events.map(({ activity }) => activity), at, from, to);
}
/** Round NY: the same of a case's steps alone. */
export function stepsBetween(steps: ArrayLike<number>, at: Float64Array, from: number, to: number): [number, number] | null {
  const start = reached(steps, at, from, -Infinity), end = Number.isNaN(start) ? NaN : reached(steps, at, to, start);
  return Number.isNaN(end) ? null : [start, end];
}
/** The first time a case reached a step, no earlier than `after`; NaN when it never did. */
function reached(steps: ArrayLike<number>, at: Float64Array, step: number, after: number): number {
  let first = NaN;
  for (let index = 0; index < steps.length; index++) if (steps[index] === step && at[index] >= after && !(at[index] >= first)) first = at[index];
  return first;
}

/** Round LM-C54: the headers of a step's two columns. */
export function stepHeaders(step: string, working: boolean): [string, string] {
  return [`${step} at`, `${working ? "Working hours" : "Hours"} to ${step}`];
}

/**
 * The event columns that hold at most one value in each case (a ticket's
 * priority written on each of its rows), in the log's order: they belong to
 * the case table. Columns that change within a case (the group that worked on
 * a step) do not, nor the start column the case is measured from.
 */
export function perCaseEventKeys(traces: readonly Trace[], skip: ReadonlySet<string> = new Set()): string[] {
  return wholly(findColumns(traces)).eventKeys.filter((key) => !skip.has(key));
}

/** Round LM-C293: the same, looked up beside the page. */
export function* perCaseKeySlices(traces: readonly Trace[]): Slices<ReadonlySet<string>> {
  return new Set((yield* caseColumnSlices(traces)).eventKeys);
}

/** What the table's columns depend on. */
interface CaseColumns {
  /** The case attributes, in first-seen order. */
  ownKeys: string[];
  /** The event columns with at most one value in each case, in first-seen order. */
  eventKeys: string[];
  /** The columns with an id that begins with a zero (see zeroLedKeys). */
  ids: Set<string>;
  hasResource: boolean;
}
const columnsOfCases = sharedSlices<CaseColumns>();
/**
 * Round NY: found once for a log, in slices: every opening of "Columns", every step chosen there and every copy went
 * through all events, and on 3.1 million of them the page stood still for 4.5 s each time. A big log's are found by the
 * numbers its values are kept as, and where the table has all its cases they are the log's in whatever order they are.
 */
export function caseColumnSlices(traces: readonly Trace[]): Slices<CaseColumns> {
  const log = logOf(traces);
  return columnsOfCases(log && log.cases === traces.length ? log : traces, [], () => log ? findLeanColumns(traces, log) : findColumns(traces));
}

function* ownColumns(traces: readonly Trace[], ids: Set<string>): Slices<string[]> {
  const seen = new Set<string>();
  yield* inChunks(traces.length, (from, to) => { for (let c = from; c < to; c++) {
    const attributes = traces[c].attributes;
    for (const key in attributes) { seen.add(key); if (!ids.has(key) && zeroLed(attributes[key])) ids.add(key); }
  } });
  return [...seen];
}

function* findColumns(traces: readonly Trace[]): Slices<CaseColumns> {
  const ids = new Set<string>(), ownKeys = yield* ownColumns(traces, ids), varying = new Set<string>(), seen = new Set<string>();
  let hasResource = false;
  yield* inChunks(traces.length, (from, to) => { for (let c = from; c < to; c++) {
    const values = new Map<string, string>();
    for (const { attributes, resource } of traces[c].events) {
      if (resource) hasResource = true;
      for (const key in attributes) {
        seen.add(key);
        const value = attributes[key];
        if (value === null || value === undefined || value === "") continue;
        if (!ids.has(key) && zeroLed(value)) ids.add(key);
        if (varying.has(key)) continue;
        const before = values.get(key);
        if (before === undefined) values.set(key, value);
        else if (before !== value) varying.add(key);
      }
    }
  } });
  return { ownKeys, eventKeys: [...seen].filter((key) => !varying.has(key)), ids, hasResource };
}

function* findLeanColumns(traces: readonly Trace[], log: LeanCases): Slices<CaseColumns> {
  const ids = new Set<string>(), ownKeys = yield* ownColumns(traces, ids), { starts } = log.reader, seen = new Set<string>(), all = log.columnEvents().size;
  const places = Int32Array.from(traces, (trace) => (trace as LeanTrace).index);
  yield;
  yield* inChunks(places.length, (from, to) => {
    for (let c = from; c < to && seen.size < all; c++) log.eachOwn(places[c], (_, columns) => { for (const { key } of columns) seen.add(key); });
  });
  const eventKeys: string[] = [];
  for (const key of seen) {
    const marks = log.marks(key);
    if (marks && (yield* oneInEach(places, starts, marks, () => ids.add(key)))) eventKeys.push(key);
  }
  let hasResource = false;
  const who = log.marks(null);
  if (who) yield* inChunks(places.length, (from, to) => {
    for (let c = from; c < to && !hasResource; c++) for (let at = starts[places[c]]; at < starts[places[c] + 1]; at++) if (who.numbers[at] && who.at(at)) { hasResource = true; break; }
  });
  return { ownKeys, eventKeys, ids, hasResource };
}

/** Whether a column has at most one value in each of the cases; tells `id` when a value is an id that begins with a zero. */
function* oneInEach(places: Int32Array, starts: Int32Array, { numbers, texts, at }: ValueMarks, id: () => void): Slices<boolean> {
  let one = true, told = false;
  // Where the values are few each is looked at once.
  const looked = texts && new Uint8Array(texts.length + 1);
  yield* inChunks(places.length, (from, to) => { for (let c = from; c < to && (one || !told); c++) {
    let number = NaN, value: string | null = null;
    for (let event = starts[places[c]]; event < starts[places[c] + 1]; event++) {
      if (numbers[event] === number || !numbers[event] && texts) continue;
      number = numbers[event];
      const text = at(event);
      if (!text) continue;
      if (!told && !looked?.[number]) { if (looked) looked[number] = 1; if (zeroLed(text)) { told = true; id(); } }
      if (value === null) value = text; else if (value !== text) one = false;
    }
  } });
  return one;
}

/** Who did the events of a case, each once, in the order they come up. */
function doers(trace: Trace): Set<string> {
  const who = new Set<string>();
  if (trace instanceof LeanTrace) {
    const { log, index } = trace, { starts } = log.reader;
    for (let at = starts[index]; at < starts[index + 1]; at++) { const name = log.whoAt(at); if (name) who.add(name); }
  } else for (const { resource } of trace.events) if (resource) who.add(resource);
  return who;
}

/** A time of the case (ms) as a date cell on the log's own clock, written as its timestamps are. */
function dateCell(time: number | undefined, sample: string | undefined, clock: LogClock): SheetCell {
  if (time === undefined || !Number.isFinite(time) || !sample) return null;
  const wall = wallClockMs(timeLike(time, sample, clock));
  return wall === null ? null : { date: wall };
}

/** One row per case of `traces` (in their order): see the file's head. */
export const caseTable = (traces: readonly Trace[], options: CaseTableOptions): SheetTable => wholly(caseTableSlices(traces, options));

/** Round NY: the headers of the table alone. */
export function* caseTableHeaders(traces: readonly Trace[], options: CaseTableOptions): Slices<string[]> {
  return tableOf(traces, options, yield* caseColumnSlices(traces)).columns.map((column) => column.header);
}
/** Round NY: `caseTable` in slices: its columns; the rows are made as they are asked for. */
export function* caseTableSlices(traces: readonly Trace[], options: CaseTableOptions): Slices<SheetTable> {
  return tableOf(traces, options, yield* caseColumnSlices(traces));
}

/** What a table of cases that has their times and steps already says better: all but the case's own columns. */
const OF_THE_CASE: ReadonlySet<string> = new Set(["Started", "Ended", "Duration (hours)", "Working hours", "Events", "First step", "Last step", "Path", "Resources", "Cut short"]);
/**
 * Round LM-C292: a sheet with a row for each case (its id first) and the columns the log has of the case behind it: who got only the
 * workbook saw which cases took longest, and not of which branch, customer or amount they are, nor could they be filtered by it.
 */
export function* withCaseColumnSlices(table: SheetTable, traces: readonly Trace[], options: Pick<CaseTableOptions, "activities" | "clock" | "startSource">): Slices<SheetTable> {
  const places = new Map(traces.map((trace) => [trace.case_id as SheetCell, trace])), listed = [...table.rows], ordered = listed.map(([id]) => places.get(id)!);
  if (ordered.some((trace) => !trace)) return table;
  yield;
  const own = yield* caseTableSlices(ordered, { ...options, hidden: OF_THE_CASE });
  if (own.columns.length < 2) return table;
  function* rows(): Generator<SheetCell[]> {
    let place = 0;
    for (const [, ...cells] of own.rows) yield [...listed[place++], ...cells];
  }
  return { ...table, columns: [...table.columns, ...own.columns.slice(1)], rows: { [Symbol.iterator]: rows }, size: listed.length };
}

function tableOf(traces: readonly Trace[], options: CaseTableOptions, found: CaseColumns): SheetTable {
  const { activities, clock, startSource, measure, endings } = options, { ownKeys, ids, hasResource } = found;
  const skip = new Set<string>(startSource?.kind === "column" ? [startSource.key, ...ownKeys] : ownKeys);
  const eventKeys = found.eventKeys.filter((key) => !skip.has(key));
  const hasEndings = !!endings && endings.size > 0, [given, settled] = reviewColumns(options.reviews);
  // Round LM-C54: the steps asked for that the log has, each with its first time and the hours from the case's start.
  const stepIndex = new Map(activities.map((name, index) => [name, index] as const));
  const steps = (options.steps ?? []).filter((step) => stepIndex.has(step));
  const spans = (options.spans ?? []).filter(([from, to]) => stepIndex.has(from) && stepIndex.has(to) && from !== to);
  const columns: SheetColumn[] = [
    { header: "Case ID" }, { header: "Started", kind: "date" }, { header: "Ended", kind: "date" },
    { header: "Duration (hours)", kind: "hours" },
    ...(measure ? [{ header: "Working hours", kind: "hours" as const }] : []),
    { header: "Events", kind: "count" }, { header: "First step" }, { header: "Last step" }, { header: "Path" },
    ...steps.flatMap((step) => { const [at, to] = stepHeaders(step, !!measure); return [{ header: at, kind: "date" as const }, { header: to, kind: "hours" as const }]; }),
    ...spans.map(([from, to]) => ({ header: spanHeader(from, to, !!measure), kind: "hours" as const })),
    ...(hasResource ? [{ header: "Resources" }] : []),
    ...(hasEndings ? [{ header: "Cut short" }] : []),
    ...(options.amount ? [{ header: options.amount.header }] : []),
    ...(options.notes?.size ? options.notesBy ? [{ header: NOTES_HEADER }, { header: NOTE_BY_HEADER }] : [{ header: NOTE_HEADER }] : []),
    ...(given ? [{ header: WHO_HEADER }] : []), ...(settled ? [{ header: SETTLED_HEADER }] : []),
    ...ownKeys.map((header) => ({ header })), ...eventKeys.map((header) => ({ header })),
  ];
  const hidden = options.hidden;
  const kept = columns.map((column, index) => index === 0 || !hidden?.has(column.header));
  const allKept = kept.every(Boolean);
  function* rows(): Generator<SheetCell[]> {
    for (const trace of traces) {
      const path = stepsIn(trace), count = eventsIn(trace), span = caseSpan(trace, startSource), sample = firstStamp(trace);
      // The first and last step by time, as the span reads them (an unsorted case keeps its order in Path).
      const at = eventTimes(trace);
      let firstIndex = count ? 0 : -1, lastIndex = count - 1;
      for (let index = 0; index < count; index++) {
        if (Number.isNaN(at[index])) continue;
        if (Number.isNaN(at[firstIndex]) || at[index] < at[firstIndex]) firstIndex = index;
        if (Number.isNaN(at[lastIndex]) || at[index] >= at[lastIndex]) lastIndex = index;
      }
      const seconds = span ? (span.last - span.first) / 1000 : null;
      const row: SheetCell[] = [
        trace.case_id, dateCell(span?.first, sample, clock), dateCell(span?.last, sample, clock), hours(seconds),
      ];
      if (measure) row.push(span ? hours(span.last > span.first ? measure(span.first, span.last) : 0) : null);
      row.push(count, firstIndex >= 0 ? activities[path[firstIndex]] ?? "" : null,
        lastIndex >= 0 ? activities[path[lastIndex]] ?? "" : null,
        Array.from(path, (step) => activities[step] ?? "").join(" → "));
      for (const step of steps) {
        const time = reached(path, at, stepIndex.get(step)!, -Infinity);
        if (Number.isNaN(time)) { row.push(null, null); continue; }
        const from = span?.first ?? time;
        row.push(dateCell(time, sample, clock), hours(time > from ? (measure ? measure(from, time) : (time - from) / 1000) : 0));
      }
      for (const [from, to] of spans) {
        const between = stepsBetween(path, at, stepIndex.get(from)!, stepIndex.get(to)!);
        row.push(between === null ? null : hours(between[1] > between[0] ? (measure ? measure(between[0], between[1]) : (between[1] - between[0]) / 1000) : 0));
      }
      if (hasResource) row.push([...doers(trace)].join(", ") || null);
      if (hasEndings) { const ending = endings!.get(trace.case_id); row.push(ending ? CASE_ENDING_TEXT[ending] : null); }
      if (options.amount) row.push(amountCell(options.amount.of.get(trace) ?? NaN));
      if (options.notes?.size) { row.push(options.notes.get(trace.case_id) ?? null); if (options.notesBy) row.push(options.notesBy.get(trace.case_id) || null); }
      if (given) row.push(options.reviews!.get(trace.case_id)?.who || null);
      if (settled) row.push(options.reviews!.get(trace.case_id)?.done ? "yes" : "no");
      for (const key of ownKeys) row.push(attributeCell(trace.attributes?.[key], ids.has(key)));
      for (const key of eventKeys) row.push(attributeCell(firstCell(trace, key), ids.has(key)));
      yield allKept ? row : row.filter((_, index) => kept[index]);
    }
  }
  return { name: options.name ?? "Cases", columns: allKept ? columns : columns.filter((_, index) => kept[index]), rows: { [Symbol.iterator]: rows }, size: traces.length };
}
