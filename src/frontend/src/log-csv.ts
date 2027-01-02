// The open log (after any filters) as a CSV file, from the cases the Event log
// view already loaded: one row per event with case_id, activity, timestamp,
// resource and lifecycle (the column names Minera's CSV import reads as they
// are), then the event attributes and the case attributes as "case:<key>"
// (pm4py's spelling). Opens again in Minera, pm4py, Excel and other tools.

import { type Trace } from "./types";
import { wallClockMs, type SheetCell, type SheetTable } from "./sheet-export";
import { inChunks, sharedSlices, wholly, type Slices } from "./slices";
import { logStartSource } from "./attribute-breakdown";
import { logClock, logClockSlices, severalZones, timeLike, timestampOffset } from "./log-clock";
import { parseStartTime } from "./step-durations";
import { eventsOf } from "./lean-cases";

/**
 * Round LM-C39: the column a log's step starts are read from (see
 * findStartSource) and its cells written as the timestamps are: "Startdatum
 * Startzeit" joined from an ERP export's "23.03.2024" and "13:55" went out as
 * that text beside timestamps such as "2024-03-23T17:27:00", so a spreadsheet
 * or pm4py read the starts as text. A cell that reads as no time stays as is.
 */
function startCells(traces: readonly Trace[]): { key: string; text: (raw: string) => string } | null {
  const source = logStartSource(traces);
  if (source?.kind !== "column") return null;
  let sample: string | undefined;
  for (const trace of traces) { sample = trace.events.find((event) => event.timestamp)?.timestamp; if (sample) break; }
  if (!sample) return null;
  const clock = logClock(traces), like = sample;
  return { key: source.key, text: (raw) => {
    const time = parseStartTime(raw, source.dayFirst);
    if (!Number.isFinite(time)) return raw;
    // Round LM-C335: "07:48:00.020" went out as "07:48:00" beside an end of "07:48:00.536": opened again, a step of half a second had taken 25 times as long.
    const written = timeLike(time, like, clock), thousandths = ((time % 1000) + 1000) % 1000;
    return thousandths ? written.replace(/\d\d:\d\d:\d\d/u, (text) => `${text}.${String(thousandths).padStart(3, "0")}`) : written;
  } };
}

const FIXED = ["case_id", "activity", "timestamp", "resource", "lifecycle"] as const;

/** A CSV field, quoted when it holds a comma, quote, line break or edge space (RFC 4180). */
export function csvField(value: string | null | undefined): string {
  if (value === null || value === undefined) return "";
  return /[",\r\n]|^\s|\s$/.test(value) ? `"${value.replace(/"/g, '""')}"` : value;
}

/** The columns of the log's table: the fixed ones the log has, then the event and the case attributes. */
function logColumns(traces: readonly Trace[], names?: LogColumnNames | null) {
  return wholly(logColumnSlices(traces, names));
}

/** Round NM: which columns the events have, looked up once for a log: each download asked twice. */
const columnsFound = sharedSlices<{ resource: boolean; lifecycle: boolean; eventKeys: string[]; caseKeys: string[] }>();

/**
 * Round LM-C53: the log's own names for its fixed columns ("Ticket ID" for case_id), written in place of Minera's
 * where given and not already a name of another column.
 */
export type LogColumnNames = Partial<Record<typeof FIXED[number], string>>;

function* findColumnSlices(traces: readonly Trace[]) {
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
  return { resource, lifecycle, eventKeys, caseKeys };
}

function* logColumnSlices(traces: readonly Trace[], names?: LogColumnNames | null) {
  const { resource, lifecycle, eventKeys, caseKeys } = yield* columnsFound(traces, [], () => findColumnSlices(traces));
  // A case attribute named like a fixed or event column keeps its "case:" prefix, so no two columns share a name.
  const others = new Set([...eventKeys, ...caseKeys.map((key) => `case:${key}`)]);
  const own = (fixed: typeof FIXED[number]) => { const name = names?.[fixed]; return name && !others.has(name) ? name : fixed; };
  const header = [own("case_id"), own("activity"), own("timestamp"), ...(resource ? [own("resource")] : []), ...(lifecycle ? [own("lifecycle")] : []),
    ...eventKeys, ...caseKeys.map((key) => `case:${key}`)];
  // Two fixed columns given one name (a table that read its resource from its case column) keep Minera's.
  if (new Set(header).size !== header.length) return { resource, lifecycle, eventKeys, caseKeys, header: ["case_id", "activity", "timestamp", ...(resource ? ["resource"] : []), ...(lifecycle ? ["lifecycle"] : []), ...eventKeys, ...caseKeys.map((key) => `case:${key}`)] };
  return { resource, lifecycle, eventKeys, caseKeys, header };
}

/** The columns a download of the log has, and which of them hold its cases, steps, times, people and lifecycle. */
export function downloadColumns(traces: readonly Trace[], names?: LogColumnNames | null): { header: string[]; roles: Partial<Record<"caseColumn" | "activityColumn" | "timestampColumn" | "resourceColumn" | "lifecycleColumn", string>> } {
  const { header, resource, lifecycle } = logColumns(traces, names);
  return { header, roles: { caseColumn: header[0], activityColumn: header[1], timestampColumn: header[2], ...(resource ? { resourceColumn: header[3] } : {}), ...(lifecycle ? { lifecycleColumn: header[resource ? 4 : 3] } : {}) } };
}

/** The cases as CSV text (with a header row and CRLF line ends, as spreadsheets write them). */
export function logCsvText(traces: readonly Trace[], activityNames: readonly string[], names?: LogColumnNames | null): string {
  return wholly(logCsvSlices(traces, activityNames, undefined, names)).join("");
}

/**
 * Round LM-C34: `logCsvText` in slices (see slices.ts), as the parts of the
 * text, a few hundred cases each, for a Blob: a million events' CSV took one
 * 1.4 s task in which the page could not be clicked. `progress` hears the
 * share of the cases written, each whole percent.
 */
export function* logCsvSlices(traces: readonly Trace[], activityNames: readonly string[], progress?: (share: number) => void, names?: LogColumnNames | null): Slices<string[]> {
  const { resource, lifecycle, eventKeys, caseKeys, header } = yield* logColumnSlices(traces, names);
  const start = startCells(traces);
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
        for (const key of eventKeys) {
          const value = event.attributes?.[key];
          row.push(csvField(value && key === start?.key ? start.text(value) : value));
        }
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
  const known = /\.(?:gz|csv|tsv|txt|log|xes|mxml|parquet|accdb|accde|mdb|mde|rds|rda|rdata|sav|zsav|dta|dbf|feather|arrow|xlsx|xlsm|xlsb|xls|xlt|ods|docx|pdf|prn|lst|asc|rpt|tab|dat|html?|mht|mhtml|xml|jsonl?|ndjson|sql|dump|db3?|zip|tar|tgz|7z|ics|mbox|eml|jsonocel|xmlocel|sqlite3?|hl7)$/i;
  let base = dataset.replace(/\.gz$/i, "").replace(/\.[^.]+$/, "");
  while (known.test(base)) base = base.replace(known, "");
  base ||= "log";
  return filtered ? `${base} - filtered` : base;
}

/** Round LM-C104: whether a file is, by its name, the filtered download of a log ("orders - filtered (1).xlsx" of "orders.csv"). */
export const isFilteredDownload = (name: string, log: string): boolean =>
  exportBaseName(name, false).replace(/\s*\(\d+\)$/, "") === exportBaseName(log, true);

/** Round QO: how the names of files say that they are such a copy, which is no other export of the process. */
export const COPY_NAME = " - to share";
export const isSharedCopy = (name: string): boolean => / - to share(?: \(\d+\))?(?:\.\w+)*$/.test(name);

/** Events an Excel sheet holds (one row each, below the header). */
export const EXCEL_EVENT_LIMIT = 1_048_575;

const PLAIN_NUMBER = /^-?(?:0|[1-9]\d{0,14})(?:\.\d{1,10})?$/;
const FULL_TIME = /^\d{4}-\d\d-\d\d[T ]\d\d:\d\d(?::\d\d(?:\.\d+)?)?\s*(?:Z|[+-]\d\d:?\d\d)?$/i;
/**
 * Round LM-C150: the columns with an id that begins with a zero ("01067"): all their cells are text. Of the ZIP codes the
 * ones without a zero were numbers, and Excel sorted, filtered and looked up the two apart.
 */
/** Whether a value is such an id. */
export const zeroLed = (value: string | null | undefined): boolean => !!value && value.length > 1 && value.charCodeAt(0) === 48 && /^\d+$/.test(value);
export function zeroLedKeys(traces: readonly Trace[]): Set<string> {
  const keys = new Set<string>();
  wholly(zeroLedSlices(traces, keys));
  return keys;
}
function* zeroLedSlices(traces: readonly Trace[], keys: Set<string>): Slices<void> {
  const look = (attributes: Readonly<Record<string, string | null | undefined>> | undefined) => {
    for (const key in attributes) if (!keys.has(key) && zeroLed(attributes[key])) keys.add(key);
  };
  yield* inChunks(traces.length, (from, to) => { for (let c = from; c < to; c++) { look(traces[c].attributes); for (const event of traces[c].events) look(event.attributes); } });
}

/**
 * An attribute as a sheet cell: amounts as numbers (not ids with leading
 * zeros or 16 digits and more, which Excel would round), full date-times as
 * dates on their own clock, the rest as text; `zones`: a time with an offset
 * as text too (see logSheetSlices).
 */
export function attributeCell(value: string | null | undefined, asText = false, zones = false): SheetCell {
  if (value === null || value === undefined || value === "") return null;
  if (asText) return value;
  if (PLAIN_NUMBER.test(value)) return Number(value);
  if (FULL_TIME.test(value.trim()) && !(zones && timestampOffset(value) !== null)) {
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
export function logSheet(traces: readonly Trace[], activityNames: readonly string[], names?: LogColumnNames | null): SheetTable {
  return wholly(logSheetSlices(traces, activityNames, names));
}

/** Different texts of a column whose cells are kept (round NM): most columns have few, read as numbers or dates again on every event. */
const KEPT_CELLS = 4_000;
/** A column's texts as cells. */
function cellsOf(asText: boolean, zones: boolean, written?: (raw: string) => string): (value: string | null | undefined) => SheetCell {
  const known = new Map<string, SheetCell>();
  return (value) => {
    if (value === null || value === undefined || value === "") return null;
    let cell = known.get(value);
    if (cell !== undefined) return cell;
    cell = attributeCell(written ? written(value) : value, asText, zones);
    if (known.size < KEPT_CELLS) known.set(value, cell);
    return cell;
  };
}

/**
 * The sheet as sliced work: what is looked up before its first row takes a second on a million events.
 * Round LM-C159: Excel's dates have no time zone. Parcels scanned in Leipzig, Memphis and Osaka, each on its own clock, came back from
 * the workbook with 8.8 hours of a flight that took 19: the times of such a log are written with their offset, as text, as the CSV has them.
 */
export function* logSheetSlices(traces: readonly Trace[], activityNames: readonly string[], names?: LogColumnNames | null): Slices<SheetTable> {
  const { resource, lifecycle, eventKeys, caseKeys, header } = yield* logColumnSlices(traces, names);
  const start = startCells(traces), ids = new Set<string>(), zones = severalZones(yield* logClockSlices(traces));
  yield* zeroLedSlices(traces, ids);
  const ofEvent = eventKeys.map((key) => cellsOf(ids.has(key), zones, key === start?.key ? start.text : undefined)), ofCase = caseKeys.map((key) => cellsOf(ids.has(key), zones));
  function* rows(): Generator<SheetCell[]> {
    for (const trace of traces) {
      const caseCells = caseKeys.map((key, k) => ofCase[k](trace.attributes?.[key]));
      for (const event of trace.events) {
        const wall = zones && timestampOffset(event.timestamp ?? "") !== null ? null : wallClockMs(event.timestamp);
        const row: SheetCell[] = [trace.case_id, activityNames[event.activity] ?? "", wall !== null ? { date: wall } : event.timestamp || null];
        if (resource) row.push(event.resource ?? null);
        if (lifecycle) row.push(event.lifecycle ?? null);
        const values = event.attributes;
        for (let k = 0; k < eventKeys.length; k++) row.push(ofEvent[k](values?.[eventKeys[k]]));
        for (const cell of caseCells) row.push(cell);
        yield row;
      }
    }
  }
  const size = eventsOf(traces);
  return { name: "Events", columns: header.map((name, i) => ({ header: name, kind: i === 2 || (start !== null && name === start.key) ? "date" as const : "text" as const })), rows: { [Symbol.iterator]: rows }, size };
}
