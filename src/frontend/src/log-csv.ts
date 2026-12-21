// The open log (after any filters) as a CSV file, from the cases the Event log
// view already loaded: one row per event with case_id, activity, timestamp,
// resource and lifecycle (the column names Minera's CSV import reads as they
// are), then the event attributes and the case attributes as "case:<key>"
// (pm4py's spelling). Opens again in Minera, pm4py, Excel and other tools.

import { type Trace } from "./types";
import { wallClockMs, type SheetCell, type SheetTable } from "./sheet-export";
import { inChunks, wholly, type Slices } from "./slices";

const FIXED = ["case_id", "activity", "timestamp", "resource", "lifecycle"] as const;

/** A CSV field, quoted when it holds a comma, quote, line break or edge space (RFC 4180). */
export function csvField(value: string | null | undefined): string {
  if (value === null || value === undefined) return "";
  return /[",\r\n]|^\s|\s$/.test(value) ? `"${value.replace(/"/g, '""')}"` : value;
}

/** The columns of the log's table: the fixed ones the log has, then the event and the case attributes. */
function logColumns(traces: readonly Trace[]) {
  return wholly(logColumnSlices(traces));
}

function* logColumnSlices(traces: readonly Trace[]) {
  let resource = false, lifecycle = false;
  const eventKeys: string[] = [], seenEvent = new Set<string>(FIXED);
  const caseKeys: string[] = [], seenCase = new Set<string>();
  yield* inChunks(traces.length, (from, to) => { for (let c = from; c < to; c++) {
    const trace = traces[c];
    for (const key of Object.keys(trace.attributes ?? {})) if (!seenCase.has(key)) {seenCase.add(key); caseKeys.push(key);}
    for (const event of trace.events) {
      resource ||= event.resource !== undefined;
      lifecycle ||= event.lifecycle !== undefined;
      for (const key of Object.keys(event.attributes ?? {})) if (!seenEvent.has(key)) {seenEvent.add(key); eventKeys.push(key);}
    }
  } });
  // A case attribute named like a fixed or event column keeps its "case:" prefix, so no two columns share a name.
  const header = ["case_id", "activity", "timestamp", ...(resource ? ["resource"] : []), ...(lifecycle ? ["lifecycle"] : []),
    ...eventKeys, ...caseKeys.map((key) => `case:${key}`)];
  return { resource, lifecycle, eventKeys, caseKeys, header };
}

/** The cases as CSV text (with a header row and CRLF line ends, as spreadsheets write them). */
export function logCsvText(traces: readonly Trace[], activityNames: readonly string[]): string {
  return wholly(logCsvSlices(traces, activityNames)).join("");
}

/**
 * Round LM-C34: `logCsvText` in slices (see slices.ts), as the parts of the
 * text, a few hundred cases each, for a Blob: a million events' CSV took one
 * 1.4 s task in which the page could not be clicked. `progress` hears the
 * share of the cases written, each whole percent.
 */
export function* logCsvSlices(traces: readonly Trace[], activityNames: readonly string[], progress?: (share: number) => void): Slices<string[]> {
  const { resource, lifecycle, eventKeys, caseKeys, header } = yield* logColumnSlices(traces);
  const parts = [header.map(csvField).join(",") + "\r\n"];
  let percent = 0;
  yield* inChunks(traces.length, (from, to) => {
    const lines: string[] = [];
    for (let c = from; c < to; c++) {
      const trace = traces[c];
      const caseCells = caseKeys.map((key) => csvField(trace.attributes?.[key]));
      for (const event of trace.events) {
        const row = [csvField(trace.case_id), csvField(activityNames[event.activity] ?? ""), csvField(event.timestamp)];
        if (resource) row.push(csvField(event.resource));
        if (lifecycle) row.push(csvField(event.lifecycle));
        for (const key of eventKeys) row.push(csvField(event.attributes?.[key]));
        row.push(...caseCells);
        lines.push(row.join(","));
      }
    }
    if (lines.length) parts.push(lines.join("\r\n") + "\r\n");
    const now = Math.floor(to / traces.length * 100);
    if (progress && now > percent) progress((percent = now) / 100);
  });
  return parts;
}

/** "receipt.xes" -> "receipt - filtered" when filters were applied, else "receipt"; a converted
 * upload loses both extensions ("receipt.parquet.csv" -> "receipt"). */
export function exportBaseName(dataset: string, filtered: boolean): string {
  const known = /\.(?:gz|csv|tsv|txt|xes|parquet|xlsx|xlsm|json|jsonocel|xmlocel|sqlite3?)$/i;
  let base = dataset.replace(/\.gz$/i, "").replace(/\.[^.]+$/, "");
  while (known.test(base)) base = base.replace(known, "");
  base ||= "log";
  return filtered ? `${base} - filtered` : base;
}

/** Events an Excel sheet holds (one row each, below the header). */
export const EXCEL_EVENT_LIMIT = 1_048_575;

const PLAIN_NUMBER = /^-?(?:0|[1-9]\d{0,14})(?:\.\d{1,10})?$/;
const FULL_TIME = /^\d{4}-\d\d-\d\d[T ]\d\d:\d\d(?::\d\d(?:\.\d+)?)?\s*(?:Z|[+-]\d\d:?\d\d)?$/i;
/**
 * An attribute as a sheet cell: amounts as numbers (not ids with leading
 * zeros or 16 digits and more, which Excel would round), full date-times as
 * dates on their own clock, the rest as text.
 */
export function attributeCell(value: string | null | undefined): SheetCell {
  if (value === null || value === undefined || value === "") return null;
  if (PLAIN_NUMBER.test(value)) return Number(value);
  if (FULL_TIME.test(value.trim())) {
    const wall = wallClockMs(value);
    if (wall !== null) return { date: wall };
  }
  return value;
}

/**
 * Round LM-C13: the open log as an Excel sheet, with the CSV download's
 * columns: times as dates on the log's own clock (as the app lists them),
 * amounts as numbers, ids and names as text.
 */
export function logSheet(traces: readonly Trace[], activityNames: readonly string[]): SheetTable {
  const { resource, lifecycle, eventKeys, caseKeys, header } = logColumns(traces);
  function* rows(): Generator<SheetCell[]> {
    for (const trace of traces) {
      const caseCells = caseKeys.map((key) => attributeCell(trace.attributes?.[key]));
      for (const event of trace.events) {
        const wall = wallClockMs(event.timestamp);
        const row: SheetCell[] = [trace.case_id, activityNames[event.activity] ?? "", wall !== null ? { date: wall } : event.timestamp || null];
        if (resource) row.push(event.resource ?? null);
        if (lifecycle) row.push(event.lifecycle ?? null);
        for (const key of eventKeys) row.push(attributeCell(event.attributes?.[key]));
        row.push(...caseCells);
        yield row;
      }
    }
  }
  const size = traces.reduce((sum, trace) => sum + trace.events.length, 0);
  return { name: "Events", columns: header.map((name, i) => ({ header: name, kind: i === 2 ? "date" as const : "text" as const })), rows: { [Symbol.iterator]: rows }, size };
}
