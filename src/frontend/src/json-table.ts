// Event logs saved as JSON open as tables (round LM-C28). Systems and scripts
// export events as JSON far more often than as XES: an array of records
// (an API response, `df.to_json(orient="records")`), JSON Lines (one record a
// line: log shippers, BigQuery, `jq -c`), records under a key
// ({"events": [...]}, an Elasticsearch answer's hits.hits[]._source), pandas'
// other layouts ("split", "columns", "index", "values" with a header row) and
// MongoDB's extended JSON ({"$date": ...}). Before this such a file was
// refused as "not a Minera analysis, OCEL document or native EventTable".
// The records are written as the CSV they would be saved as, so the CSV path
// guesses the columns (and reads Unix times) as for any table. A nested
// record's fields become columns of their own ("case.id"), a list of plain
// values "[a, b]" (as Parquet lists), anything deeper its JSON text. Minera
// analyses, OCEL documents and native EventTables are left to their own path.

import { joinedTableFile, lookupInfo, lookupNoticeText, planLookups, tableSample, type LookupInfo, type ParsedTable } from "./lookup-join";

/** A plain JSON value as parsed. */
type Json = null | boolean | number | string | Json[] | { [key: string]: Json };
type JsonObject = { [key: string]: Json };


/** What the Event log says about a JSON file that opened as a table; absent when the file is a plain list of records. */
export interface JsonTableNote {
  /** The file as picked. */
  name: string;
  /** Records opened (rows of the table). */
  records: number;
  /** Where the records were found ("events", "hits.hits"), when under a key. */
  path?: string;
  /** pandas' layout when it was not a list of records. */
  layout?: "split" | "columns" | "index" | "values";
  /** The file as picked, to open another of its lists. */
  source: File;
  /** Other lists of records in the file, by path, with their length. */
  others: { path: string; records: number }[];
  /** Rows of values without a header row: the columns are numbered. */
  unnamed?: boolean;
  /** Events nested in case records: the key that holds them and the number of cases. */
  nested?: { key: string; cases: number };
  /** JSON Lines that are not JSON records, left out: how many and the first one's line number. */
  badLines?: { count: number; first: number };
  /** Round LM-C29: lists whose fields were added to the events by an id. */
  lookups?: LookupInfo;
}

const notes = new WeakMap<File, JsonTableNote>();
const picks = new WeakMap<File, string>();

/** The JSON file `source` again, set to open the list of records at `path` instead of the longest. */
export function jsonPickFile(source: File, path: string): File {
  const file = new File([source], source.name, { type: source.type, lastModified: source.lastModified });
  picks.set(file, path);
  return file;
}
/** The note of a table opened from JSON, when there is something to say. */
export const jsonTableNote = (file: File | null | undefined): JsonTableNote | undefined => file ? notes.get(file) : undefined;

/** Carries the note over to a rewritten copy of the table (times made readable, a preamble left out). */
export function keepJsonTableNote(from: File, to: File): void {
  const note = notes.get(from);
  if (note && from !== to) notes.set(to, note);
}

const plural = (count: number, one: string, many = `${one}s`) => `${count.toLocaleString("en-US")} ${count === 1 ? one : many}`;

/** The note in words. */
export function jsonTableNoteText(note: JsonTableNote): string {
  const parts: string[] = [];
  const layout = note.layout ? { split: "pandas' “split” layout", columns: "pandas' column-by-column layout", index: "pandas' row-by-row layout", values: note.unnamed ? "rows of values without column names" : "rows of values under a header row" }[note.layout] : null;
  if (note.nested) parts.push(`Opened the ${plural(note.records, "event")} nested under “${note.nested.key}” in the ${plural(note.nested.cases, "record")}${note.path ? ` under “${note.path}”` : ""} of ${note.name}, each event with its record's fields.`);
  else if (note.path) parts.push(`Opened the ${plural(note.records, "record")} under “${note.path}” of ${note.name} as the log's events.`);
  else if (layout) parts.push(`Opened ${note.name} (${layout}) as a table of ${plural(note.records, "row")}.`);
  if (note.lookups) parts.push(lookupNoticeText(note.lookups));
  if (note.others.length) {
    const named = note.others.slice(0, 4).map(other => `“${other.path}” (${plural(other.records, "record")})`).join(", ");
    parts.push(`It also holds ${note.others.length === 1 ? "another list" : "other lists"} of records: ${named}${note.others.length > 4 ? ` and ${note.others.length - 4} more` : ""}.`);
  }
  if (note.badLines) parts.push(`${plural(note.badLines.count, "line")} that ${note.badLines.count === 1 ? "is" : "are"} not a JSON record ${note.badLines.count === 1 ? "was" : "were"} left out (the first is line ${note.badLines.first.toLocaleString("en-US")}).`);
  return parts.join(" ");
}

/** Names of files that may hold JSON records. */
export const isJsonRecordsName = (name: string): boolean => /\.(json|jsonl|ndjson)$/i.test(name);
const isJsonLinesName = (name: string): boolean => /\.(jsonl|ndjson)$/i.test(name);

const isObject = (value: Json | undefined): value is JsonObject => typeof value === "object" && value !== null && !Array.isArray(value);
const isPlain = (value: Json): boolean => value === null || typeof value !== "object";

/**
 * Whether a parsed document belongs to another path: a Minera analysis
 * (activities, edges, variants), an OCEL document (events and objects, either
 * spelling) or a native EventTable (columns and rows).
 */
function otherDocument(value: Json): boolean {
  if (!isObject(value)) return false;
  if (Array.isArray(value.activities) && (Array.isArray(value.edges) || "trace_count" in value)) return true;
  if (isObject(value) && ("ocel:events" in value || "ocel:objects" in value || ("objects" in value && "events" in value) || "objectTypes" in value || "eventTypes" in value)) return true;
  if (Array.isArray(value.columns) && Array.isArray(value.rows)) return true;
  if ("source_id" in value && "active_source" in value) return true;
  return false;
}

// MongoDB's extended JSON (mongoexport, Compass) wraps dates, ids and wide numbers.
function extendedValue(value: JsonObject): string | undefined {
  const keys = Object.keys(value);
  if (keys.length !== 1 || !keys[0].startsWith("$")) return undefined;
  const inner = value[keys[0]];
  switch (keys[0]) {
    case "$date": {
      if (typeof inner === "string") return inner;
      const ms = typeof inner === "number" ? inner : isObject(inner) && typeof inner.$numberLong === "string" ? Number(inner.$numberLong) : NaN;
      return Number.isFinite(ms) ? new Date(ms).toISOString() : undefined;
    }
    case "$oid": case "$numberLong": case "$numberInt": case "$numberDouble": case "$numberDecimal": case "$symbol": case "$uuid":
      return typeof inner === "string" || typeof inner === "number" ? String(inner) : undefined;
    default:
      return undefined;
  }
}

function plainText(value: Json): string {
  if (value === null) return "";
  if (typeof value === "string") return value;
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  if (isObject(value)) return extendedValue(value) ?? JSON.stringify(value);
  return JSON.stringify(value);
}

const MAX_DEPTH = 3;

/** The record's fields as columns: nested records by "a.b", lists of plain values as "[a, b]", anything deeper as JSON. */
export function flattenRecord(record: JsonObject, out: Map<string, string> = new Map(), prefix = "", depth = 0): Map<string, string> {
  for (const [key, value] of Object.entries(record)) {
    const name = prefix ? `${prefix}.${key}` : key;
    if (value === null || value === undefined) { if (!out.has(name)) out.set(name, ""); continue; }
    if (isObject(value)) {
      const extended = extendedValue(value);
      if (extended !== undefined) out.set(name, extended);
      else if (depth + 1 < MAX_DEPTH && Object.keys(value).length) flattenRecord(value, out, name, depth + 1);
      else out.set(name, JSON.stringify(value));
    } else if (Array.isArray(value)) {
      out.set(name, value.every(isPlain) ? `[${value.map(plainText).join(", ")}]` : JSON.stringify(value));
    } else {
      out.set(name, plainText(value));
    }
  }
  return out;
}

/** An Elasticsearch hit holds its record under _source. */
function recordOf(item: Json): JsonObject | null {
  if (!isObject(item)) return null;
  if (isObject(item._source) && ("_id" in item || "_index" in item)) return item._source;
  return item;
}

/** Lists of records (most items objects) in the document, at most three keys deep, with their paths. */
function recordLists(value: Json, path: string[] = [], found: { path: string; items: Json[] }[] = []): { path: string; items: Json[] }[] {
  if (Array.isArray(value)) {
    if (value.length && value.filter(isObject).length >= value.length * 0.9) found.push({ path: path.join("."), items: value });
    return found;
  }
  if (isObject(value) && path.length < 3) for (const [key, inner] of Object.entries(value)) recordLists(inner, [...path, key], found);
  return found;
}

/** Whether a record carries a time (a date-like text, or a field named for a time): events do, an event's links to objects do not. */
const timed = (record: JsonObject): boolean => Object.entries(record).some(([key, value]) =>
  (typeof value === "string" && /^\d{4}-\d\d-\d\d|^\d{1,2}[./]\d{1,2}[./]\d{2,4}/.test(value)) ||
  (/time|date|zeit|datum/i.test(key) && (typeof value === "number" || typeof value === "string" || isObject(value))));

/**
 * The key under which most records hold a list of timed records (a case's events),
 * when those lists hold more records than there are cases; null otherwise.
 */
export function nestedEventsKey(items: readonly Json[]): string | null {
  const counts = new Map<string, number>();
  let inner = 0, records = 0;
  for (const item of items.slice(0, 1000)) {
    const record = recordOf(item);
    if (!record) continue;
    records += 1;
    for (const [key, value] of Object.entries(record))
      if (Array.isArray(value) && value.length && value.every(isObject) && timed(value[0] as JsonObject)) { counts.set(key, (counts.get(key) ?? 0) + 1); inner += value.length; }
  }
  let best: string | null = null;
  for (const [key, count] of counts) if (count >= records * 0.9 && (!best || count > counts.get(best)!)) best = key;
  return best && inner > records ? best : null;
}

/** pandas' to_json layouts other than "records", as header and rows; null when the document is not one. */
function pandasLayout(value: Json): { layout: JsonTableNote["layout"]; columns: string[]; rows: Json[][]; unnamed?: boolean } | null {
  if (Array.isArray(value)) {
    // "values" with a header row first (Google Sheets' values, CSV-to-JSON tools).
    if (!value.length || !value.every(row => Array.isArray(row) && row.every(isPlain))) return null;
    const [head, ...rest] = value as Json[][];
    // A header row names columns: text only, none of it a time or a number (pandas' "values" layout has no header).
    const header = rest.length > 0 && head.length > 0 && head.every(cell => typeof cell === "string" && cell.trim() !== "" && !/^[-+]?\d+([.,]\d+)?$|^\d{4}-\d\d-\d\d/.test(cell.trim()));
    if (header) return { layout: "values", columns: head as string[], rows: rest };
    const width = Math.max(...value.map(row => (row as Json[]).length));
    return { layout: "values", columns: Array.from({ length: width }, (_, index) => `Column ${index + 1}`), rows: value as Json[][], unnamed: true };
  }
  if (!isObject(value)) return null;
  if (Array.isArray(value.columns) && Array.isArray(value.data) && value.columns.every(column => typeof column === "string") && value.data.every(row => Array.isArray(row)))
    return { layout: "split", columns: value.columns as string[], rows: value.data as Json[][] };
  const outer = Object.keys(value);
  if (outer.length < 2 || !outer.every(key => isObject(value[key]))) return null;
  const firstInner = Object.keys(value[outer[0]] as JsonObject);
  const indexLike = (keys: string[]) => keys.length > 0 && keys.every(key => /^-?\d+$/.test(key) || /^\d{4}-\d\d-\d\d/.test(key));
  if (indexLike(firstInner) && !indexLike(outer)) {
    // "columns" (pandas' default): column -> {index -> value}.
    const index: string[] = [], seen = new Set<string>();
    for (const column of outer) for (const key of Object.keys(value[column] as JsonObject)) if (!seen.has(key)) { seen.add(key); index.push(key); }
    return { layout: "columns", columns: outer, rows: index.map(key => outer.map(column => (value[column] as JsonObject)[key] ?? null)) };
  }
  if (indexLike(outer)) return { layout: "index", columns: [], rows: [] };
  return null;
}

class CsvWriter {
  private readonly parts: string[] = [];
  private pending: string[] = [];
  private pendingLength = 0;
  constructor(readonly columns: string[]) { this.line(columns); }
  line(cells: readonly string[]): void {
    const text = cells.map(cell => /[",\r\n]|^\s|\s$/.test(cell) ? `"${cell.replace(/"/g, '""')}"` : cell).join(",") + "\n";
    this.pending.push(text);
    this.pendingLength += text.length;
    if (this.pendingLength > 1 << 22) this.fold();
  }
  private fold(): void { this.parts.push(this.pending.join("")); this.pending = []; this.pendingLength = 0; }
  file(name: string): File { this.fold(); return new File(this.parts, name, { type: "text/csv" }); }
}

const csvCell = (cell: string) => /[",\r\n]|^\s|\s$/.test(cell) ? `"${cell.replace(/"/g, '""')}"` : cell;

/**
 * Round LM-C31: a CSV written in one read of the records, its columns taken in
 * the order they first appear. A JSON export was read twice, once for its
 * columns and once for its rows (a 282 MB array 10.6 s); now each record is
 * written as it is read, and the rows written before a column first appeared
 * are given its empty cell at the end (rarely more than a few pieces), so the
 * table is the same as before.
 */
export class GrowingCsvWriter {
  readonly names: string[] = [];
  private readonly index = new Map<string, number>();
  private readonly parts: Array<{ text: string; width: number }> = [];
  private pending: string[] = [];
  private pendingLength = 0;
  /** The fewest columns a row of the pending piece was written with. */
  private pendingWidth = Number.POSITIVE_INFINITY;
  rows = 0;
  record(fields: Map<string, string>): void {
    for (const key of fields.keys()) if (!this.index.has(key)) { this.index.set(key, this.names.length); this.names.push(key); }
    const cells = new Array<string>(this.names.length).fill("");
    for (const [key, value] of fields) cells[this.index.get(key)!] = csvCell(value);
    const text = cells.join(",") + "\n";
    this.pending.push(text);
    this.pendingLength += text.length;
    if (cells.length < this.pendingWidth) this.pendingWidth = cells.length;
    this.rows += 1;
    if (this.pendingLength > 1 << 22) this.fold();
  }
  private fold(): void {
    if (this.pending.length) this.parts.push({ text: this.pending.join(""), width: this.pendingWidth });
    this.pending = []; this.pendingLength = 0; this.pendingWidth = Number.POSITIVE_INFINITY;
  }
  file(name: string): File {
    this.fold();
    const width = this.names.length;
    const body = this.parts.map(part => part.width >= width ? part.text : padded(part.text, width));
    return new File([this.names.map(csvCell).join(",") + "\n", ...body], name, { type: "text/csv" });
  }
}

/** Rows of a written CSV piece with empty cells added up to `width` columns. */
function padded(text: string, width: number): string {
  const lines: string[] = [];
  let start = 0, quoted = false, fields = 1;
  for (let i = 0; i < text.length; i += 1) {
    const c = text.charCodeAt(i);
    if (c === 34 /* " */) { quoted = !quoted; continue; }
    if (quoted) continue;
    if (c === 44 /* , */) { fields += 1; continue; }
    if (c === 10 /* \n */) {
      lines.push(text.slice(start, i) + ",".repeat(Math.max(0, width - fields)) + "\n");
      start = i + 1; fields = 1;
    }
  }
  return lines.join("");
}

/** Collects column names in the order they first appear. */
class Columns {
  readonly names: string[] = [];
  private readonly seen = new Set<string>();
  add(fields: Map<string, string>): void { for (const key of fields.keys()) if (!this.seen.has(key)) { this.seen.add(key); this.names.push(key); } }
}

/** Each line of a JSON Lines file, as text with its line number, read piece by piece. */
async function* fileLines(file: Blob, signal?: AbortSignal): AsyncGenerator<[string, number]> {
  const reader = file.stream().pipeThrough(new TextDecoderStream()).getReader();
  let rest = "", number = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      signal?.throwIfAborted();
      if (done) break;
      const text = rest + value;
      let start = 0;
      for (let end = text.indexOf("\n"); end >= 0; end = text.indexOf("\n", start)) {
        number += 1;
        yield [text.slice(start, end), number];
        start = end + 1;
      }
      rest = text.slice(start);
    }
    if (rest) yield [rest, number + 1];
  } finally {
    reader.releaseLock();
  }
}

async function jsonLinesTable(file: File, signal?: AbortSignal): Promise<File | null> {
  const writer = new GrowingCsvWriter();
  let bad = 0, firstBad = 0;
  for await (const [raw, number] of fileLines(file, signal)) {
    const line = raw.replace(/^\uFEFF/, "").trim();
    if (!line) continue;
    let record: JsonObject | null = null;
    try { record = recordOf(JSON.parse(line) as Json); } catch { record = null; }
    if (!record) { bad += 1; firstBad ||= number; continue; }
    writer.record(flattenRecord(record));
  }
  const records = writer.rows;
  if (!records) return null;
  const csv = writer.file(`${file.name}.csv`);
  if (bad) notes.set(csv, { name: file.name, source: file, records, others: [], badLines: { count: bad, first: firstBad } });
  return csv;
}

/**
 * Each element of a document that is one large array (`[{...}, {...}]`), parsed one at a time while the file is read
 * piece by piece, so a JSON export larger than the browser parses whole still opens.
 */
async function* arrayElements(file: Blob, signal?: AbortSignal): AsyncGenerator<Json> {
  const reader = file.stream().pipeThrough(new TextDecoderStream()).getReader();
  let depth = 0, inString = false, escaped = false, started = false;
  let pending = "";
  try {
    for (;;) {
      const { done, value } = await reader.read();
      signal?.throwIfAborted();
      if (done) break;
      let from = 0;
      for (let index = 0; index < value.length; index += 1) {
        const code = value.charCodeAt(index);
        if (inString) {
          if (escaped) escaped = false;
          else if (code === 92) escaped = true;
          else if (code === 34) inString = false;
          continue;
        }
        if (code === 34) { inString = true; continue; }
        if (code === 91 || code === 123) {
          depth += 1;
          if (depth === 1) {
            if (code !== 91) throw new Error("not an array");
            started = true;
            from = index + 1;
            pending = "";
          }
          continue;
        }
        if (code === 93 || code === 125) depth -= 1;
        if (depth === 1 && code === 44 || depth === 0 && code === 93 && started) {
          const text = (pending + value.slice(from, index)).trim();
          pending = "";
          from = index + 1;
          if (text) yield JSON.parse(text) as Json;
          if (depth === 0) return;
        }
      }
      if (started) pending += value.slice(from);
    }
  } finally {
    reader.cancel().catch(() => undefined);
  }
}

/** A JSON array of records (one too large to parse whole), read once piece by piece; null when it holds no records. */
export async function jsonArrayTable(file: File, signal?: AbortSignal): Promise<File | null> {
  const writer = new GrowingCsvWriter();
  for await (const item of arrayElements(file, signal)) {
    const record = recordOf(item);
    if (record) writer.record(flattenRecord(record));
  }
  return writer.rows ? writer.file(`${file.name}.csv`) : null;
}

/** Whether text holds one JSON value per line (two or more lines that each parse as a record). */
function looksLikeJsonLines(head: string): boolean {
  const lines = head.split("\n").map(line => line.trim()).filter(Boolean).slice(0, 3);
  if (lines.length < 2) return false;
  return lines.slice(0, 2).every(line => { try { return isObject(JSON.parse(line) as Json); } catch { return false; } });
}

/** Above this a .json file is not parsed whole in the browser; JSON Lines have no limit. */
export const JSON_DOCUMENT_LIMIT = 512 << 20;

/**
 * A JSON or JSON Lines file of event records as the CSV it would be saved as,
 * or null when the file is another kind of JSON (a Minera analysis, an OCEL
 * document, a native EventTable) or holds no records. Throws in words when
 * the file is not JSON or is too large to read as one document.
 */
export async function jsonRecordsTable(file: File, signal?: AbortSignal): Promise<File | null> {
  if (isJsonLinesName(file.name)) return jsonLinesTable(file, signal);
  const head = await file.slice(0, 1 << 16).text();
  const start = head.replace(/^\uFEFF/, "").trimStart();
  if (!start.startsWith("{") && !start.startsWith("[")) return null;
  if (start.startsWith("{") && looksLikeJsonLines(start)) return jsonLinesTable(file, signal);
  if (file.size > JSON_DOCUMENT_LIMIT && start.startsWith("[")) {
    try {
      return await jsonArrayTable(file, signal);
    } catch (cause) {
      if (signal?.aborted) throw cause;
      throw new Error(`${file.name} is not valid JSON (${cause instanceof Error ? cause.message : String(cause)}).`);
    }
  }
  if (file.size > JSON_DOCUMENT_LIMIT)
    throw new Error(`${file.name} is ${Math.round(file.size / (1 << 20)).toLocaleString("en-US")} MB of JSON, more than the browser reads as one document, and its records are under a key rather than a list of their own. Save the events as JSON Lines (one record a line, e.g. with jq -c '.events[]') or as CSV and open that file.`);
  let value: Json;
  try {
    value = JSON.parse((await file.text()).replace(/^\uFEFF/, "")) as Json;
  } catch (cause) {
    throw new Error(`${file.name} is not valid JSON (${cause instanceof Error ? cause.message : String(cause)}).`);
  }
  signal?.throwIfAborted();
  if (otherDocument(value)) return null;
  const name = `${file.name}.csv`;
  const layout = pandasLayout(value);
  if (layout && layout.layout !== "index") {
    const writer = new CsvWriter(layout.columns.map(String));
    for (const row of layout.rows) writer.line(layout.columns.map((_, index) => plainText(row[index] ?? null)));
    const csv = writer.file(name);
    notes.set(csv, { name: file.name, source: file, records: layout.rows.length, layout: layout.layout, others: [], ...(layout.unnamed ? { unnamed: true } : {}) });
    return csv;
  }
  let path: string | undefined;
  let items: Json[];
  let others: { path: string; records: number }[] = [];
  if (layout?.layout === "index") {
    items = Object.values(value as JsonObject);
  } else {
    const lists = recordLists(value);
    if (!lists.length) return null;
    // The longest list holds the events; a top-level array is the list itself.
    const picked = picks.get(file);
    const chosen = lists.find(list => picked !== undefined && list.path === picked) ?? lists.reduce((best, list) => list.items.length > best.items.length ? list : best);
    items = chosen.items;
    path = chosen.path || undefined;
    others = lists.filter(list => list !== chosen && list.path && !list.path.startsWith(`${chosen.path}.`)).map(list => ({ path: list.path, records: list.items.length }));
  }
  // Cases with their events nested ({"cases": [{"id": ..., "events": [...]}]}): one row an event, with its case's fields.
  const nested = nestedEventsKey(items);
  const forEachRow = (use: (fields: Map<string, string>) => void) => {
    for (const item of items) {
      const record = recordOf(item);
      if (!record) continue;
      if (!nested) { use(flattenRecord(record)); continue; }
      const { [nested]: inner, ...outer } = record;
      const caseFields = flattenRecord(outer);
      for (const event of Array.isArray(inner) ? inner : []) {
        const eventRecord = recordOf(event);
        if (!eventRecord) continue;
        const eventFields = flattenRecord(eventRecord);
        const fields = new Map<string, string>();
        for (const [key, text] of caseFields) fields.set(eventFields.has(key) ? `case:${key}` : key, text);
        for (const [key, text] of eventFields) fields.set(key, text);
        use(fields);
      }
    }
  };
  const writer = new GrowingCsvWriter();
  forEachRow(fields => writer.record(fields));
  const rows = writer.rows;
  if (!rows) return null;
  let csv = writer.file(name);
  // Round LM-C29: the document's other lists that describe the events ("cases", "customers" by an id the events
  // carry) add their columns to them, unless a list was asked for.
  let lookups: LookupInfo | undefined;
  if (others.length && picks.get(file) === undefined && !layout) {
    const lists = recordLists(value).filter(list => others.some(other => other.path === list.path));
    const tables: ParsedTable[] = lists.map(list => {
      const listColumns = new Columns(), fields = list.items.map(item => { const record = recordOf(item); return record ? flattenRecord(record) : new Map<string, string>(); });
      for (const field of fields) listColumns.add(field);
      return { name: list.path, names: listColumns.names, rows: fields.map(field => listColumns.names.map(column => field.get(column) ?? "")) };
    });
    const sample = await tableSample(csv.name, csv);
    const plan = planLookups(sample.names, sample.rows, tables, path ? `“${path}”` : file.name);
    if (plan.steps.length) {
      const joined = await joinedTableFile(csv, ",", plan, name, signal);
      csv = joined.file;
      lookups = lookupInfo(plan, path ?? file.name, joined.rows, joined.matched);
      lookups.added = lookups.added.map(added => ({ ...added, name: `“${added.name}”`, via: added.via && `“${added.via}”` }));
      lookups.skipped = [];
      const used = new Set(plan.steps.map(step => step.table.name));
      others = others.filter(other => !used.has(other.path));
    }
  }
  if (path || others.length || layout || nested || lookups) notes.set(csv, { name: file.name, source: file, records: rows, ...(path ? { path } : {}), ...(layout ? { layout: layout.layout } : {}), ...(nested ? { nested: { key: nested, cases: items.length } } : {}), others, ...(lookups ? { lookups } : {}) });
  return csv;
}
