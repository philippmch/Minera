// Round LM-C31: a wide table opened alone (an ERP or ticket export with dozens
// of columns: document numbers, descriptions, comments, columns nobody filled)
// costs the server memory for every column beyond case, activity, time and
// resource: little where its values repeat, about 400 bytes an event where they
// do not (since round ML; 512 a filled column before), more for long text
// (src/backend/tools/mine_limits.hpp). On a laptop such a log was refused
// and the only way in was a sample of the cases, although most of its columns
// were not needed. The refusal now offers "Choose the columns…": each column
// says what it costs for the log's events, the columns that tell cases apart
// (dates, categories, amounts) are ticked first while they fit, and the log is
// written again in the browser with the chosen columns only.
import { csvHeaderNames, csvRecords } from "./app-logic";
import { fileRewrittenInPieces } from "./csv-date-time";
import { sampledXesFile, textPieces, type MineLimitEstimate } from "./log-sample";
import { keepLeftOutColumns } from "./opened-log-file";
import { type LookupInfo } from "./lookup-join";

/** What the first rows of a table say about one of its columns. */
export interface ColumnStat {
  name: string;
  index: number;
  /** Share of the rows that fill it (0..1), as the server counts a filled cell. */
  fill: number;
  /** Mean UTF-8 bytes of its cell text as written (quotes included), over all rows. */
  bytes: number;
  /** Mean characters of its filled cells (unquoted). */
  chars: number;
  /** Share of the rows whose cell the server stores anew (its text is not among the column's last), and the mean bytes of such a cell past STORED_COVERED, over all rows. */
  stored: number;
  storedBytes: number;
  /** Distinct values among the rows read (capped at DISTINCT_CAP + 1). */
  distinct: number;
  /** Its one value, when every filled cell holds it. */
  single?: string;
  /** What its values look like: dates, numbers, ids (nearly one value a row), long text or names of things. */
  kind: "date" | "number" | "id" | "text" | "category" | "empty";
  /** The role it plays in the log (case, activity, time, …): kept whatever is chosen. */
  role?: string;
  /** An earlier column whose values it follows one to one (a vendor's name beside its number): it tells nothing more. */
  same?: string;
  /** XES: the attribute's key, whether it belongs to the trace (a case attribute) or its events, and the events that carry it (a trace's: each of its events). */
  key?: string;
  level?: "case" | "event";
  covered?: number;
}

/** The columns of a table and what each costs, read from its first rows. */
export interface TableColumns {
  columns: ColumnStat[];
  /** Rows read. */
  rows: number;
  /** Mean bytes a row ends with (1 for "\n", 2 for "\r\n"). */
  newline: number;
  delimiter: string;
  /** Round LM-C31: an XES log's attributes, with the keys its events carry (round LM-C32: in all, an event's own and its trace's, over `rows` events) and its events' value text (a mean), as the server counts them. */
  xes?: { keys: number; text: number };
}

const DISTINCT_CAP = 20000;
const DATE = /^(?:\d{4}-\d\d-\d\d|\d{1,2}[./-]\d{1,2}[./-]\d{2,4}|\d{4}\/\d\d\/\d\d|\d{8}T)/;
const DECIMAL = /^[-+]?\d*[.,]\d{1,4}$/;
const NUMBER = /^[-+]?(?:\d+|\d{1,3}(?:[.,' ]\d{3})+)(?:[.,]\d+)?(?:[eE][-+]?\d+)?$/;

/** UTF-8 bytes of a text, without encoding it. */
function utf8Bytes(text: string): number {
  let bytes = text.length;
  for (let i = 0; i < text.length; i += 1) {
    const code = text.charCodeAt(i);
    if (code < 0x80) continue;
    if (code < 0x800) bytes += 1;
    else if (code >= 0xd800 && code <= 0xdbff) { bytes += 2; i += 1; }
    else bytes += 2;
  }
  return bytes;
}

/**
 * The fields of a CSV record as written (a quoted field with its quotes), split
 * as the importer splits them: a quote opens a quoted field only as the field's
 * first character.
 */
export function rawFields(record: string, delimiter: string): string[] {
  const fields: string[] = [];
  const n = record.length;
  let i = 0;
  for (;;) {
    let end: number;
    if (record.charCodeAt(i) === 34 /* " */) {
      let j = i + 1;
      for (;;) {
        const quote = record.indexOf('"', j);
        if (quote < 0) { j = n; break; }
        if (record.charCodeAt(quote + 1) === 34) { j = quote + 2; continue; }
        j = quote + 1;
        break;
      }
      const next = record.indexOf(delimiter, j);
      end = next < 0 ? n : next;
    } else {
      const next = record.indexOf(delimiter, i);
      end = next < 0 ? n : next;
    }
    fields.push(record.slice(i, end));
    if (end >= n) break;
    i = end + delimiter.length;
  }
  return fields;
}

/** Tells the cells the server stores from those it shares with the ones of the same text before: the reader's table of the texts seen last (mine_limits.hpp RepeatedTexts). */
class RepeatedTexts {
  private seen: Array<string | undefined>;
  private lookups = 0;
  private hits = 0;
  constructor(slots = 2048, private readonly trial = 16384) { this.seen = new Array<string | undefined>(slots); }
  stored(text: string): boolean {
    if (this.lookups === this.trial && this.hits < this.trial / 8) return true;
    let hash = 0x811c9dc5;
    for (let i = 0; i < text.length; i += 1) hash = Math.imul(hash ^ text.charCodeAt(i), 0x01000193);
    const slot = ((hash ^ (hash >>> 15)) >>> 0) % this.seen.length;
    const hit = this.seen[slot] === text;
    if (this.lookups < this.trial) { this.lookups += 1; if (hit) this.hits += 1; }
    if (!hit) this.seen[slot] = text;
    return !hit;
  }
}

/** The text of a field as written (quotes taken off). */
const unquoted = (field: string): string => field.length >= 2 && field[0] === '"' && field[field.length - 1] === '"' ? field.slice(1, -1).replace(/""/g, '"') : field;

/** Whether the server counts the cell as filled: inside quotes any character, else anything but spaces and tabs. */
const filled = (field: string): boolean => field[0] === '"' ? field.length > 2 : /[^ \t]/.test(field);

/**
 * What each column of a table costs and holds, from a sample of its text (the
 * header and its first rows; a last row cut short when `truncated`). `roles`
 * names the columns the log is read by (case, activity, time …), kept always.
 */
export function tableColumns(text: string, delimiter: string, roles: ReadonlyMap<string, string>, truncated: boolean, maxRows = 20000): TableColumns | null {
  const records = csvRecords(text, truncated, maxRows + 1);
  if (records.length < 2) return null;
  const names = csvHeaderNames(records[0], delimiter);
  const width = names.length;
  const fills = new Array<number>(width).fill(0), bytes = new Array<number>(width).fill(0), chars = new Array<number>(width).fill(0);
  const dates = new Array<number>(width).fill(0), numbers = new Array<number>(width).fill(0), decimals = new Array<number>(width).fill(0);
  const stored = new Array<number>(width).fill(0), storedBytes = new Array<number>(width).fill(0), texts = names.map(() => new RepeatedTexts());
  const values = names.map(() => new Set<string>());
  let rows = 0, wide = 0;
  for (let r = 1; r < records.length; r += 1) {
    const fields = rawFields(records[r], delimiter);
    if (fields.length > width) wide += 1;
    rows += 1;
    for (let c = 0; c < width; c += 1) {
      const field = fields[c] ?? "";
      const size = utf8Bytes(field);
      bytes[c] += size;
      if (!filled(field)) continue;
      if (texts[c].stored(field)) { stored[c] += 1; storedBytes[c] += Math.max(0, size - STORED_COVERED); }
      const value = unquoted(field).trim();
      fills[c] += 1;
      chars[c] += value.length;
      if (DATE.test(value)) dates[c] += 1;
      else if (NUMBER.test(value)) { numbers[c] += 1; if (DECIMAL.test(value)) decimals[c] += 1; }
      if (values[c].size <= DISTINCT_CAP) values[c].add(value);
    }
  }
  // Rows wider than the header carry an index column the importer reads apart: not written again here.
  if (!rows || wide * 20 > rows) return null;
  const columns = names.map((name, index): ColumnStat => {
    const count = fills[index], distinct = values[index].size;
    const mean = count ? chars[index] / count : 0;
    // Nearly one value a row: a document or event number, unless it is an amount with decimals.
    const unique = count >= 50 && distinct >= count * 0.9;
    const kind: ColumnStat["kind"] = !count ? "empty"
      : dates[index] >= count * 0.9 ? "date"
      : mean > 48 ? "text"
      : unique ? (numbers[index] >= count * 0.9 && decimals[index] >= count * 0.5 ? "number" : "id")
      // Whole numbers of a few values are codes (company code 1000, approval level 2), not amounts.
      : numbers[index] >= count * 0.9 && !(decimals[index] < count * 0.1 && distinct <= 100) ? "number"
      : "category";
    const stat: ColumnStat = { name, index, fill: count / rows, bytes: bytes[index] / rows, chars: mean, stored: stored[index] / rows, storedBytes: storedBytes[index] / rows, distinct, kind };
    if (distinct === 1 && count) stat.single = [...values[index]][0];
    const role = roles.get(name);
    if (role) stat.role = role;
    return stat;
  });
  // A category that follows an earlier one value for value (vendor_name beside vendor_id) says the same thing.
  const head = records.slice(1, 5001).map(record => rawFields(record, delimiter));
  const rowsOf = (index: number) => head.map(fields => unquoted(fields[index] ?? "").trim());
  const categories = columns.filter(column => (column.kind === "category" || column.kind === "number") && !column.role && column.single === undefined && column.distinct >= 2 && column.distinct <= 5000).slice(0, 60);
  const cells = new Map(categories.map(column => [column.index, rowsOf(column.index)]));
  const follows = (a: string[], b: string[]) => {
    const seen = new Map<string, string>();
    for (let r = 0; r < a.length; r += 1) { const known = seen.get(a[r]); if (known === undefined) seen.set(a[r], b[r]); else if (known !== b[r]) return false; }
    return true;
  };
  for (let j = 0; j < categories.length; j += 1)
    for (let i = 0; i < j; i += 1) {
      const a = categories[i], b = categories[j];
      if (a.same || a.distinct !== b.distinct) continue;
      if (follows(cells.get(a.index)!, cells.get(b.index)!) && follows(cells.get(b.index)!, cells.get(a.index)!)) { b.same = a.name; break; }
    }
  // A row ends in "\r\n" or "\n": the server counts those bytes too.
  return { columns, rows, newline: text.includes("\r\n") ? 2 : 1, delimiter };
}

const XES_ATTRIBUTE = /<(string|int|float|date|boolean|id)\b([^>]*?)\/>/g;
const XES_ANY_KEY = /<[a-z]+\b[^>]*?\bkey\s*=\s*["']/g;
const XES_VALUE = /\bvalue\s*=\s*(["'])([\s\S]*?)\1/;
const XES_KEY = /\bkey\s*=\s*(["'])([\s\S]*?)\1/;
const XES_EVENT = /<event[\s>][\s\S]*?<\/event>/g;
const XES_TRACE = /<trace[\s>][\s\S]*?<\/trace>/g;

/** The XES roles: the trace's name is the case, the event's name, time, resource and lifecycle as the server reads them. */
function xesRole(level: "case" | "event", key: string, options: Record<string, unknown>): string | undefined {
  const option = (name: string, fallback: string) => typeof options[name] === "string" && options[name] ? options[name] as string : fallback;
  if (level === "case") return key === option("xesCaseAttribute", "concept:name") ? "case" : undefined;
  if (key === option("xesActivityAttribute", "concept:name")) return "activity";
  if (key === option("xesTimestampAttribute", "time:timestamp")) return "time";
  if (key === option("xesResourceAttribute", "org:resource")) return "resource";
  if (key === option("xesLifecycleAttribute", "lifecycle:transition")) return "lifecycle";
  // Any other attribute an option names (a start time, a key of a filter) is kept too.
  return Object.values(options).some(value => value === key) ? "used by the open" : undefined;
}

/** The name an XES attribute is shown by: a trace's as "case:<key>", as the log's table names it. */
const xesName = (level: "case" | "event", key: string) => level === "case" && !key.startsWith("case:") ? `case:${key}` : key;

/**
 * Round LM-C31: what each attribute of an XES log costs and holds, from the
 * traces of the start of its text (a last trace cut short left out). Trace
 * attributes are columns of every event of their case; the server plans the
 * log by the keys an event carries on average, its own and its trace's (round
 * LM-C32; the keys of its first trace and first event before), and the value
 * text of its events.
 */
export function xesColumns(text: string, options: Record<string, unknown>): TableColumns | null {
  type Seen = { level: "case" | "event"; key: string; tag: string; count: number; bytes: number; chars: number; dates: number; numbers: number; decimals: number; values: Set<string>; covered: number; stored: number; storedBytes: number };
  const seen = new Map<string, Seen>();
  const texts = new RepeatedTexts(16384, 0);
  let traces = 0, events = 0, keys = 0, text_ = 0;
  const note = (level: "case" | "event", tag: string, body: string, covers: number) => {
    const key = XES_KEY.exec(body)?.[2];
    if (key === undefined) return;
    const value = XES_VALUE.exec(body)?.[2] ?? "";
    const id = `${level}\u0000${key}`;
    let entry = seen.get(id);
    if (!entry) { entry = { level, key, tag, count: 0, bytes: 0, chars: 0, dates: 0, numbers: 0, decimals: 0, values: new Set(), covered: 0, stored: 0, storedBytes: 0 }; seen.set(id, entry); }
    entry.count += 1;
    const size = utf8Bytes(value);
    if (level === "event") entry.bytes += size;
    // A trace's attribute is stored once for all its events.
    if (level === "case" || texts.stored(`${key}\u0000${value}`)) { entry.stored += 1; entry.storedBytes += Math.max(0, size - STORED_COVERED); }
    entry.chars += value.length;
    if (tag === "date") entry.dates += 1;
    else if (tag === "int" || tag === "float") { entry.numbers += 1; if (tag === "float") entry.decimals += 1; }
    if (entry.values.size <= DISTINCT_CAP) entry.values.add(value);
    entry.covered += covers;
  };
  for (const trace of text.match(XES_TRACE) ?? []) {
    traces += 1;
    // The trace's own attributes (wherever they stand among its events) are columns of each of its events.
    const traceEvents = trace.match(XES_EVENT) ?? [];
    const own = trace.replace(XES_EVENT, "");
    for (const match of own.matchAll(XES_ATTRIBUTE)) note("case", match[1], match[2], traceEvents.length);
    keys += (own.match(XES_ANY_KEY) ?? []).length * traceEvents.length;
    for (const event of traceEvents) {
      events += 1;
      for (const match of event.matchAll(XES_ATTRIBUTE)) note("event", match[1], match[2], 1);
      keys += (event.match(XES_ANY_KEY) ?? []).length;
      for (const tag of event.match(/<[a-z]+\b[^>]*>/g) ?? []) { const value = XES_VALUE.exec(tag)?.[2]; if (value !== undefined) text_ += utf8Bytes(value); }
    }
  }
  if (!traces || !events) return null;
  const columns: ColumnStat[] = [...seen.values()].map((entry, index): ColumnStat => {
    const per = entry.level === "case" ? traces : events;
    const distinct = entry.values.size, count = entry.count, mean = count ? entry.chars / count : 0;
    const unique = count >= 50 && distinct >= count * 0.9;
    const kind: ColumnStat["kind"] = entry.dates >= count * 0.9 ? "date"
      : mean > 48 ? "text"
      : entry.numbers >= count * 0.9 ? (entry.decimals < count * 0.1 && distinct <= 100 ? "category" : unique && entry.decimals < count * 0.5 ? "id" : "number")
      : unique ? "id"
      : "category";
    const name = xesName(entry.level, entry.key);
    const stat: ColumnStat = { name, index, fill: Math.min(1, count / per), bytes: entry.bytes / events, chars: mean, stored: entry.stored / events, storedBytes: entry.storedBytes / events, distinct, kind, key: entry.key, level: entry.level, covered: entry.covered };
    if (distinct === 1) stat.single = [...entry.values][0];
    const role = xesRole(entry.level, entry.key, options);
    if (role) stat.role = role;
    return stat;
  });
  return { columns, rows: events, newline: 0, delimiter: "", xes: { keys, text: text_ / events } };
}

/** The start of a log's text (an XES log may be gzip-compressed), about `chars` characters. */
export async function logHead(file: File, chars: number): Promise<{ text: string; truncated: boolean }> {
  const reader = await textPieces(file);
  let text = "";
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) return { text, truncated: false };
      text += value;
      if (text.length >= chars) return { text, truncated: true };
    }
  } finally {
    reader.cancel().catch(() => undefined);
  }
}

/** Whether a log of this name is an XES log. */
export const isXesName = (name: string): boolean => /\.xes(?:\.gz)?$/i.test(name);

/** The XES trace without the attributes left out: trace keys in its head, event keys in its events. */
function withoutAttributes(block: string, caseKeys: ReadonlySet<string>, eventKeys: ReadonlySet<string>): string {
  const strip = (text: string, keys: ReadonlySet<string>) => keys.size ? text.replace(XES_ATTRIBUTE, (tag, _type: string, body: string) => {
    const key = XES_KEY.exec(body)?.[2];
    return key !== undefined && keys.has(key) ? "" : tag;
  }) : text;
  const first = block.search(/<event[\s>]/);
  return first < 0 ? strip(block, caseKeys) : strip(block.slice(0, first), caseKeys) + strip(block.slice(first), eventKeys);
}

/** The server's plan for the columns of an event (mine_limits.hpp column_bytes_per_event), from the kept columns' means. */
const BYTES_PER_CELL = 32, BYTES_PER_STORED_CELL = 384, BYTES_PER_TEXT = 4, BYTES_PER_STORED_TEXT = 3, ROW_COVERED = 96, CELL_COVERED = 48, STORED_COVERED = 32, BASE_COLUMNS = 4;

/** Whether the server's figure for an event stands for the column already (an XES case id is an attribute of the trace). */
const inBase = (column: ColumnStat): boolean => ["activity", "time", "resource", column.level ? "lifecycle" : "case"].includes(column.role ?? "") && column.level !== "case";

/** What the kept columns add to each event in the server's plan. */
export function columnBytesPerEvent(table: TableColumns, kept: ReadonlySet<number>): number {
  const columns = table.columns.filter(column => kept.has(column.index));
  if (!columns.length) return 0;
  const sum = (list: readonly ColumnStat[], value: (column: ColumnStat) => number) => list.reduce((total, column) => total + value(column), 0);
  const further = columns.filter(column => !inBase(column));
  const stored = BYTES_PER_STORED_CELL * sum(further, column => column.stored) + BYTES_PER_STORED_TEXT * sum(further, column => column.storedBytes);
  let cells: number, extra: number, row: number;
  if (table.xes) {
    // An XES log is planned by the keys an event carries on average (rounded up) and the value text of its events.
    const left = table.columns.filter(column => !kept.has(column.index));
    cells = Math.ceil((table.xes.keys - sum(left, column => column.covered ?? 0)) / table.rows);
    extra = Math.max(0, cells - BASE_COLUMNS);
    row = table.xes.text - sum(left, column => column.level === "event" ? column.bytes : 0);
  } else {
    cells = columns.length;
    extra = Math.max(0, Math.ceil(sum(columns, column => column.fill) - 1e-9) - BASE_COLUMNS);
    row = sum(columns, column => column.bytes) + (columns.length - 1) * table.delimiter.length + table.newline;
  }
  return BYTES_PER_CELL * Math.max(0, cells - BASE_COLUMNS) + stored + BYTES_PER_TEXT * Math.max(0, row - ROW_COVERED - CELL_COVERED * extra);
}

/** The order in which columns are offered and first ticked: what tells cases apart first, then the rest. */
function rank(column: ColumnStat): number {
  if (column.kind === "empty" || column.single !== undefined) return 6;
  if (column.same) return 5;
  // Names of a few things (region, document type, plant) are what cases are compared by.
  if (column.kind === "category") return column.distinct <= 100 ? 0 : 3;
  if (column.kind === "date") return 1;
  if (column.kind === "number") return 2;
  if (column.kind === "id") return 4;
  return 5; // long text
}

/** Room left under the budget when the columns are first chosen (the plan is rough). */
const HEADROOM = 0.95;

/** What the server's refusal of the whole table means for its columns. */
export interface ColumnsFit {
  events: number;
  budget: number;
  /** The plan with every column (the refusal's). */
  refusedBytes: number;
  /** The plan with only the columns the log is read by. */
  base: number;
  /** The columns first ticked: those that fit, in rank order. */
  initial: Set<number>;
  /** The plan of a choice of columns (role columns always counted). */
  planned: (kept: ReadonlySet<number>) => number;
}

/**
 * The columns that fit the server's budget, and the plan for any choice of
 * them: the refusal's bytes, less what the left-out columns add to each event
 * by the server's own formula. Null without a memory refusal.
 */
export function columnsFit(table: TableColumns, estimate: MineLimitEstimate | undefined): ColumnsFit | null {
  if (!estimate?.events || !estimate.bytes || !estimate.budgetBytes || estimate.limit === "max_mine_events") return null;
  const events = estimate.events, budget = estimate.budgetBytes, refusedBytes = estimate.bytes;
  const all = new Set(table.columns.map(column => column.index));
  const whole = columnBytesPerEvent(table, all);
  const roles = new Set(table.columns.filter(column => column.role).map(column => column.index));
  const planned = (kept: ReadonlySet<number>) => {
    const with_ = new Set([...kept, ...roles]);
    return Math.max(0, refusedBytes + events * (columnBytesPerEvent(table, with_) - whole));
  };
  const base = planned(roles);
  const initial = new Set<number>();
  const order = table.columns.filter(column => !column.role && rank(column) < 6).sort((a, b) => rank(a) - rank(b) || a.index - b.index);
  for (const column of order) {
    const next = new Set([...initial, column.index]);
    if (planned(next) > budget * HEADROOM) continue;
    initial.add(column.index);
  }
  return { events, budget, refusedBytes, base, initial, planned };
}

/**
 * Round LM-C32: a joined log's columns by the table they come from (the event
 * table's own first, then each added table with the column it joins by); any
 * other table's columns under one heading.
 */
export function columnGroups(choices: readonly ColumnStat[], lookups: LookupInfo | undefined, noun: "columns" | "attributes" = "columns"): Array<{ title: string; by?: string; columns: ColumnStat[] }> {
  const added = lookups?.added.filter(table => table.columns.length) ?? [];
  if (!lookups || !added.length) return [{ title: `Further ${noun}`, columns: [...choices] }];
  const from = new Map<string, number>();
  added.forEach((table, at) => { for (const name of table.choices?.map(choice => choice.name) ?? table.columns) if (!from.has(name)) from.set(name, at); });
  const own = choices.filter(column => !from.has(column.name));
  return [
    { title: `${lookups.events}'s own columns`, columns: own },
    ...added.map((table, at) => ({ title: `From ${table.name}`, by: `by “${table.column}”${table.via ? ` from ${table.via}` : ""}`, columns: choices.filter(column => from.get(column.name) === at) })),
  ].filter(group => group.columns.length);
}

/** The server's plan of a mine one step after another (kMineSequentialBytesPerEvent), its smallest, and what an XES log adds (kMineXesBytesPerEvent). */
const BYTES_PER_EVENT = 4096, XES_BYTES_PER_EVENT = 1024;

/**
 * Round LM-C32: the plan for any choice of a table's columns on a log that
 * opened (no refusal to start from): the server's smallest plan for its
 * events with those columns and the role columns.
 */
export function columnsPlan(table: TableColumns, events: number): (kept: ReadonlySet<number>) => number {
  const roles = table.columns.filter(column => column.role).map(column => column.index);
  return kept => events * (BYTES_PER_EVENT + (table.xes ? XES_BYTES_PER_EVENT : 0) + columnBytesPerEvent(table, new Set([...kept, ...roles])));
}

/** Columns beyond those a log is read by from which a log of many events is offered fewer (round LM-C32). */
export const WIDE_LOG_COLUMNS = 12, WIDE_LOG_EVENTS = 100_000;

/**
 * Round LM-C32: a wide table that opened (no refusal) is slow too: 200,000
 * purchase-to-pay events opened in 7.8 s with their 42 columns and 3.1 s with
 * 10 (3.5 GB against 1.2 GB at the peak), and every filter mines it again.
 */
export function wideLogText(further: number, events: number, noun: "columns" | "attributes" = "columns"): string {
  if (further < WIDE_LOG_COLUMNS || events < WIDE_LOG_EVENTS) return "";
  return `It has ${count(further)} further ${noun}, each held for every one of its ${count(events)} events: leaving out those you do not need makes it open and filter faster.`;
}

/** The columns a log is read by, from its open options, with the role each plays. */
export function roleColumns(options: Record<string, unknown>, names: readonly string[]): Map<string, string> {
  const roles = new Map<string, string>();
  const named: Array<[string, string, string]> = [
    ["caseColumn", "case", "case_id"], ["activityColumn", "activity", "activity"], ["timestampColumn", "time", "timestamp"],
    ["resourceColumn", "resource", ""], ["lifecycleColumn", "lifecycle", ""],
  ];
  for (const [key, role, fallback] of named) {
    const value = typeof options[key] === "string" && options[key] ? options[key] as string : fallback;
    if (value && names.includes(value) && !roles.has(value)) roles.set(value, role);
  }
  // pm4py's names are read whatever the options say.
  for (const [name, role] of [["case:concept:name", "case"], ["concept:name", "activity"], ["time:timestamp", "time"], ["org:resource", "resource"],
    ["lifecycle:transition", "lifecycle"], ["start_timestamp", "step start"]] as const)
    if (names.includes(name) && !roles.has(name)) roles.set(name, role);
  // Any other column an option names (a start time, a key of a filter) is kept too.
  for (const value of Object.values(options)) {
    const texts = typeof value === "string" ? [value] : Array.isArray(value) ? value.filter((item): item is string => typeof item === "string") : [];
    for (const text of texts) if (names.includes(text) && !roles.has(text)) roles.set(text, "used by the open");
  }
  return roles;
}

/** A table opened with some of its columns: the table it came from and what was left out. */
export interface NarrowedLog {
  whole: File;
  delimiter: string;
  /** Header names of the columns kept and left out, in the table's order. */
  kept: string[];
  left: string[];
  /** The refusal of the whole table, when it was refused. */
  estimate?: MineLimitEstimate;
}

const narrowed = new WeakMap<File, NarrowedLog>();

/** Characters of an XES log read for its attributes (its first few thousand traces). */
export const XES_HEAD_CHARS = 16 << 20;

/** The table `file` was written from with fewer columns, when it was. */
export const narrowedLogOf = (file: File | null | undefined): NarrowedLog | undefined => file ? narrowed.get(file) : undefined;

/** The rows of a CSV text (its header first) with only the fields at `keep` (ascending), as written. */
export function narrowedCsvText(text: string, delimiter: string, keep: readonly number[]): string {
  const records = csvRecords(text, false, Number.POSITIVE_INFINITY);
  const lines = new Array<string>(records.length);
  for (let r = 0; r < records.length; r += 1) {
    const fields = rawFields(records[r], delimiter);
    let line = "";
    for (let k = 0; k < keep.length; k += 1) line += (k ? delimiter : "") + (fields[keep[k]] ?? "");
    lines[r] = line;
  }
  return lines.length ? lines.join("\n") + "\n" : text;
}

/**
 * The table written again with only the columns at `keep` (role columns
 * included by the caller), a few megabytes at a time, under the same name;
 * `narrowedLogOf` tells it apart. A table written from a narrowed one is
 * written from the whole table again.
 */
export async function narrowedLogFile(file: File, delimiter: string, keep: readonly number[], estimate?: MineLimitEstimate, options: Record<string, unknown> = {}): Promise<File> {
  const earlier = narrowed.get(file);
  const whole = earlier?.whole ?? file;
  if (isXesName(whole.name)) {
    // The attributes as the chooser read them (by their place in its list), from the same start of the log.
    const head = await logHead(whole, XES_HEAD_CHARS);
    const table = xesColumns(head.text, options);
    if (!table) throw new Error(`The traces of ${whole.name} could not be read.`);
    const kept = new Set(keep);
    const left = table.columns.filter(column => !kept.has(column.index) && !column.role);
    const caseKeys = new Set(left.filter(column => column.level === "case").map(column => column.key!));
    const eventKeys = new Set(left.filter(column => column.level === "event").map(column => column.key!));
    const name = whole.name.replace(/\.gz$/i, "");
    const result = (await sampledXesFile(whole, () => true, name, block => withoutAttributes(block, caseKeys, eventKeys))).file;
    const note: NarrowedLog = { whole, delimiter, kept: table.columns.filter(column => !left.includes(column)).map(column => column.name), left: left.map(column => column.name) };
    const refusal = estimate ?? earlier?.estimate;
    if (refusal) note.estimate = refusal;
    narrowed.set(result, note);
    return result;
  }
  const header = csvRecords(await whole.slice(0, 1 << 20).text(), true, 1)[0] ?? "";
  const names = csvHeaderNames(header, delimiter);
  const indices = [...new Set(keep)].filter(index => index >= 0 && index < names.length).sort((a, b) => a - b);
  const result = keepLeftOutColumns(whole, await fileRewrittenInPieces(whole, text => narrowedCsvText(text, delimiter, indices), whole.name));
  const note: NarrowedLog = { whole, delimiter, kept: indices.map(index => names[index]), left: names.filter((_, index) => !indices.includes(index)) };
  const refusal = estimate ?? earlier?.estimate;
  if (refusal) note.estimate = refusal;
  narrowed.set(result, note);
  return result;
}

const count = (value: number) => value.toLocaleString("en-US");
const gigabytes = (bytes: number) => `${(bytes / 2 ** 30).toFixed(1)} GB`;
const quoted = (names: readonly string[], most = 5) => names.length <= most
  ? names.map(name => `“${name}”`).join(", ")
  : `${names.slice(0, most).map(name => `“${name}”`).join(", ")} and ${count(names.length - most)} more`;

/** The Event log's note on a table opened with some of its columns. */
export function narrowedNotice(note: NarrowedLog, shownName: string): string {
  const total = note.kept.length + note.left.length;
  const why = note.estimate?.bytes && note.estimate.budgetBytes
    ? ` because mining all of them would need about ${gigabytes(note.estimate.bytes)} and this server mines up to ${gigabytes(note.estimate.budgetBytes)}`
    : "";
  // Round LM-C33: an XES log's are attributes.
  const noun = isXesName(note.whole.name) ? "attributes" : "columns";
  return `${shownName} opened with ${count(note.kept.length)} of its ${count(total)} ${noun}${why}. Left out: ${quoted(note.left)}. Every case and event is in the log; only these ${noun} are not.`;
}
