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
// Round LM-C74: records that hold several dated lists (an order's payments and
// shipments), or a document of such lists, have a step in each of them.

import { jsonProblem } from "./broken-files";
import { keepEncodingPick } from "./text-encoding";
import { nameWords } from "./csv-step-pairs";
import { isJsonFeed, jsonFeed } from "./json-feeds";
import { answerTable } from "./json-answers";
import { inSlices, textParts, turnTaker } from "./slices";
import { isEventTable, STEP_TABLE_ROWS, stepTablesCsvSlices, stepTablesText, tableNoun, type StepTablesInfo } from "./step-tables";
import { joinedTableFile, keyColumns, lookupInfo, lookupNoticeText, markOwnColumns, planLookups, tableSample, type LookupInfo, type ParsedTable } from "./lookup-join";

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
  /** Round LM-C101: rows of values under columns named apart, as databases answer a query. */
  answer?: boolean;
  /** JSON Lines that are not JSON records, left out: how many and the first one's line number. */
  badLines?: { count: number; first: number };
  /** Round LM-C29: lists whose fields were added to the events by an id. */
  lookups?: LookupInfo;
  /** Round LM-C74: lists that each hold a step of the cases, put together as one log. */
  steps?: StepTablesInfo;
  /** Round LM-C80: a file known by its system (Jira, Trello, Stripe…): how it was read, and the list to open as a plain table instead. */
  feed?: { text: string; plain?: string };
}

const notes = new WeakMap<File, JsonTableNote>();
const picks = new WeakMap<File, string>();

/** The JSON file `source` again, set to open the list of records at `path` instead of the longest. */
export function jsonPickFile(source: File, path: string): File {
  const file = new File([source], source.name, { type: source.type, lastModified: source.lastModified });
  picks.set(file, path);
  return keepEncodingPick(source, file);
}
/** The list a JSON file was set to open, if any. */
export const jsonPick = (file: File): string | undefined => picks.get(file);
/** The note of a table opened from JSON, when there is something to say. */
export const jsonTableNote = (file: File | null | undefined): JsonTableNote | undefined => file ? notes.get(file) : undefined;

/** Carries the note over to a rewritten copy of the table (times made readable, a preamble left out). */
export function keepJsonTableNote(from: File, to: File): void {
  const note = notes.get(from);
  if (note && from !== to) notes.set(to, note);
}

const plural = (count: number, one: string, many = `${one}s`) => `${count.toLocaleString("en-US")} ${count === 1 ? one : many}`;

/** Round LM-C87: where the records are said to come from: "40 files", not the name their joined text was given. */
export function nameJsonSource(file: File, name: string): void { const note = notes.get(file); if (note) notes.set(file, { ...note, name }); }

/** The note in words. */
export function jsonTableNoteText(note: JsonTableNote): string {
  if (note.feed) return note.feed.text;
  const parts: string[] = [];
  const layout = note.layout ? { split: "pandas' “split” layout", columns: "pandas' column-by-column layout", index: "pandas' row-by-row layout", values: note.unnamed ? "rows of values without column names" : "rows of values under a header row" }[note.layout] : null;
  if (note.steps) parts.push(stepTablesText(note.steps));
  else if (note.nested) parts.push(`Opened the ${plural(note.records, "event")} nested under “${note.nested.key}” in the ${plural(note.nested.cases, "record")}${note.path ? ` under “${note.path}”` : ""} of ${note.name}, each event with its record's fields.`);
  else if (note.answer) parts.push(`Opened the ${plural(note.records, "row")}${note.path ? ` under “${note.path}”` : ""} of ${note.name}, the answer of a query, as the log's events.`);
  else if (note.path) parts.push(`Opened the ${plural(note.records, "record")} under “${note.path}” of ${note.name} as the log's events.`);
  else if (layout) parts.push(`Opened ${note.name} (${layout}) as a table of ${plural(note.records, "row")}.`);
  if (note.lookups) parts.push(lookupNoticeText(note.lookups));
  if (note.others.length && !note.steps) {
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
export function otherDocument(value: Json): boolean {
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

/** Round LM-C101: a time as SAP Gateway, SharePoint and older .NET services write it ("/Date(1743550070924+0000)/"), as one the reader knows. */
export function dotNetTime(text: string): string {
  const ms = text.startsWith("/Date(") ? /^\/Date\((-?\d{1,15})(?:[+-]\d{4})?\)\/$/.exec(text)?.[1] : undefined, at = new Date(Number(ms));
  return ms === undefined || Number.isNaN(at.getTime()) ? text : at.toISOString();
}

function plainText(value: Json): string {
  if (value === null) return "";
  if (typeof value === "string") return dotNetTime(value);
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  if (isObject(value)) return extendedValue(value) ?? JSON.stringify(value);
  return JSON.stringify(value);
}

const MAX_DEPTH = 3;

/** The names of nested fields, joined once each: a table of records asks for the same few on every row. */
const joinedNames = new Map<string, Map<string, string>>();
function joinedName(prefix: string, key: string): string {
  let names = joinedNames.get(prefix);
  if (!names) { if (joinedNames.size > 1000) joinedNames.clear(); joinedNames.set(prefix, names = new Map()); }
  let name = names.get(key);
  // Keys that are ids are no few.
  if (name === undefined) { if (names.size > 1000) names.clear(); names.set(key, name = `${prefix}.${key}`); }
  return name;
}

const LANGUAGE = /^(?:en|de|fr|es|it|nl|pt|pl|sv|da|fi|ja|zh|und)$|^[a-z]{2,3}-[A-Za-z]{2,8}$/;
/** Round LM-C101: a text in several languages ({"en-US": "completed", "de-DE": "abgeschlossen"}, as xAPI's statements name things): the English one, or the first. */
function languageText(value: JsonObject): string | undefined {
  const keys = Object.keys(value);
  if (!keys.length || !keys.every((key) => LANGUAGE.test(key) && typeof value[key] === "string")) return undefined;
  return value[keys.find((key) => /^en\b/.test(key)) ?? keys[0]] as string;
}

/** The record's fields as columns: nested records by "a.b", lists of plain values as "[a, b]", anything deeper as JSON. */
export function flattenRecord(record: JsonObject, out: Map<string, string> = new Map(), prefix = "", depth = 0): Map<string, string> {
  for (const key of Object.keys(record)) {
    const value = record[key], name = prefix ? joinedName(prefix, key) : key;
    if (value === null || value === undefined) { if (!out.has(name)) out.set(name, ""); continue; }
    if (isObject(value)) {
      const extended = extendedValue(value) ?? languageText(value);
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

/**
 * Round LM-C229: a change a database sends out holds the record it changed: Debezium's {"before", "after", "op", "ts_ms", "source"}
 * (also under "payload"), Maxwell's {"table", "type", "data", "old"}, AWS DMS's {"data", "metadata"}. Its fields are the row's, with
 * what was done, when and in which table under the names Debezium gives them ("__op", "__ts_ms", "__table"); null for anything else.
 */
function changedRecord(item: JsonObject): JsonObject | null {
  const { payload, before, after, op, source, data, metadata, type } = item;
  if (isObject(payload) && Object.keys(item).every((key) => key === "payload" || key === "schema")) return changedRecord(payload);
  if (typeof op === "string" && /^[crudt]$/.test(op) && "ts_ms" in item && (isObject(after) || isObject(before))) {
    return { ...(isObject(after) ? after : before as JsonObject), __op: op, __ts_ms: isObject(source) && source.ts_ms ? source.ts_ms : item.ts_ms, ...(isObject(source) && source.table !== undefined ? { __table: source.table } : {}) };
  }
  if (typeof type === "string" && /^(?:insert|update|delete)$/i.test(type) && isObject(data) && typeof item.table === "string" && "ts" in item) return { ...data, __op: type, __ts: item.ts, __table: item.table };
  if (isObject(metadata) && isObject(data) && typeof metadata.operation === "string" && metadata.timestamp !== undefined) return { ...data, __op: metadata.operation, __ts: metadata.timestamp, ...(metadata["table-name"] !== undefined ? { __table: metadata["table-name"] } : {}) };
  return null;
}

/** An Elasticsearch hit holds its record under _source. */
export function recordOf(item: Json): JsonObject | null {
  if (!isObject(item)) return null;
  const changed = changedRecord(item);
  if (changed) return changed;
  // Round LM-C98: and one of GraphQL's edges its record under node.
  if (isObject(item.node) && Object.keys(item).every((key) => key === "node" || key === "cursor")) return recordOf(item.node);
  // Round LM-C99: or every record is under the name of what it is ({"event": {…}}, Chargebee's and Zuora's lists).
  const [only, ...more] = Object.keys(item);
  if (only !== undefined && !more.length && isObject(item[only]) && Object.keys(item[only]).length > 1) return recordOf(item[only]);
  return unwrapLists(isObject(item._source) && ("_id" in item || "_index" in item) ? item._source : item);
}

const WRAPPER = /^(?:nodes|edges|data|items|values|results|records|entries|elements|list|value|_embedded)$/i, PAGING = /^(?:type|object|kind|url|href|self|next|prev|previous|first|last|max|size|limit|offset|start|start_?at|per_?page|page|page_?info|cursor|.*count|.*total.*|has_?more|is_?last.*|_?links)$/i;
/** The dated records in what a web service hands a list over in; null for anything else. */
function wrappedList(key: string, value: JsonObject): Json[] | null {
  let list: Json[] | null = null, listKey = "";
  for (const [inner, held] of Object.entries(value)) {
    if (Array.isArray(held) && held.length && held.every(isObject)) { if (list) return null; list = held; listKey = inner; }
    else if (!PAGING.test(inner)) return null;
  }
  if (!list || !WRAPPER.test(listKey) && listKey.toLowerCase() !== key.toLowerCase()) return null;
  // GraphQL's connections: {"edges": [{"cursor": …, "node": {…}}]}.
  const items = list.every((item) => isObject((item as JsonObject).node)) ? list.map((item) => (item as JsonObject).node) : list;
  return timed(items[0] as JsonObject) ? items : null;
}
/**
 * Round LM-C98: a case's events as many web services send them, inside an object that says how many there are
 * ("conversation_parts": {"type": "….list", "conversation_parts": […], "total_count": 5}; GraphQL's "nodes" and
 * "edges"): that object gives way to its list, so that the events are found.
 */
function unwrapLists(record: JsonObject): JsonObject {
  let own = record;
  // Round LM-C101: HAL's "_embedded" (Help Scout, OpenProject, Shopware) holds what belongs to the record under its own names.
  if (isObject(record._embedded)) { const { _embedded: held, ...rest } = record; own = record = { ...held as JsonObject, ...rest }; }
  for (const [key, value] of Object.entries(record)) {
    const list = isObject(value) ? wrappedList(key, value) : null;
    if (list) own = { ...own, [key]: list };
    // Round LM-C113: a list of one record that holds the events (FedEx: "trackResults": [{"scanEvents": […], …}]) gives way to it.
    const [only, ...more] = Array.isArray(value) ? value : [];
    if (isObject(only) && !more.length && !timed(only) && Object.values(only).some((held) => Array.isArray(held) && held.length > 1 && held.every(isObject) && timed(held[0] as JsonObject))) {
      const { [key]: _, ...rest } = own;
      own = { ...only, ...rest };
    }
  }
  return own;
}

/** Lists of records (most items objects) in the document, at most three keys deep (GraphQL's answers, under "data": six), with their paths. */
function recordLists(value: Json, path: string[] = [], found: { path: string; items: Json[] }[] = []): { path: string; items: Json[] }[] {
  if (Array.isArray(value)) {
    if (value.length && value.filter(isObject).length >= value.length * 0.9) found.push({ path: path.join("."), items: value });
    return found;
  }
  if (isObject(value) && path.length < (path[0] === "data" ? 6 : 3)) for (const [key, inner] of Object.entries(value)) recordLists(inner, [...path, key], found);
  return found;
}

const DATE_TEXT = /^\d{4}-\d\d-\d\d|^\d{1,2}[./]\d{1,2}[./]\d{2,4}|^\/Date\(-?\d+/;
/** Whether a record carries a time (a date-like text, or a field named for a time): events do, an event's links to objects do not. */
const timed = (record: JsonObject): boolean => Object.entries(record).some(([key, value]) =>
  (typeof value === "string" && DATE_TEXT.test(value)) ||
  (/time|date|zeit|datum/i.test(key) && (typeof value === "number" || typeof value === "string" || isObject(value))) ||
  // Round LM-C98: seconds or milliseconds since 1970 ("created_at": 1740742200).
  (typeof value === "number" && value > 1e9 && value < 1e14 && /(?:[a-z\d]A|_a|^a)t$|(?:^|_)ts$|[a-z\d]Ts$/.test(key)));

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

/** Whether some of a record's own fields hold a date, as text or as MongoDB writes it. */
const dated = (record: JsonObject): boolean => Object.values(record).some((value) => typeof value === "string" ? DATE_TEXT.test(value) : isObject(value) && "$date" in value);
const ID_NAME = /(^_?id|[a-z\d]I[dD]|_id|key|nr|no|num|number|nummer|ref|reference|code|uuid)$/i, BARE_ID = /^_?(id|key|nr|no|num|number|nummer|ref|reference|code|uuid|guid)$/i;

/** The keys under which records hold lists of dated records ("payments", "shipments"). */
function datedListKeys(items: readonly Json[]): string[] {
  const keys = new Set<string>(), step = Math.max(1, Math.floor(items.length / 2000));
  for (let at = 0; at < items.length; at += step) {
    const record = recordOf(items[at]);
    if (record) for (const [key, value] of Object.entries(record)) if (!keys.has(key) && Array.isArray(value) && value.length && value.every(isObject) && dated(value[0] as JsonObject)) keys.add(key);
  }
  return [...keys];
}

const TALK = /comment|note|message|worklog|attachment|repl(?:y|ies)|kommentar/i;
const STATE = /^(?:(?:new|to)[_ ]?)?(?:status|state|stage|phase|step|event|event[_ ]?(?:type|name)|action|activity|to(?:String)?)$/i;
/** Whether records hold their own history: a dated list of several items each, with a column of states that come back ("status"). */
function heldHistory(items: readonly Json[]): boolean {
  const records = items.map(recordOf).filter((record) => record !== null);
  return datedListKeys(items).some((key) => {
    const held = records.flatMap((record) => Array.isArray(record[key]) && record[key].length ? [record[key].filter(isObject)] : []), inner = held.flat();
    if (inner.length < 1.8 * held.length) return false;
    return Object.keys(inner[0] ?? {}).some((column) => {
      if (!STATE.test(column)) return false;
      const values = new Set(inner.map((record) => record[column]).filter((value) => typeof value === "string"));
      return values.size > 1 && values.size <= Math.max(3, 0.2 * inner.length);
    });
  });
}

/**
 * Round LM-C74: lists of records as tables, a table more for each list of dated
 * records they hold, whose rows carry the id of the record they stand in.
 */
function listTables(lists: ReadonlyArray<{ path: string; items: readonly Json[] }>): { tables: ParsedTable[]; deeper: Set<ParsedTable> } {
  const tables: ParsedTable[] = [], deeper = new Set<ParsedTable>();
  let read = 0;
  const add = (name: string, records: ReadonlyArray<{ record: JsonObject; above: ReadonlyArray<[string, string]> }>, depth: number) => {
    if ((read += records.length) > STEP_TABLE_ROWS) return;
    const inner = depth < 3 ? datedListKeys(records.map(({ record }) => record)) : [];
    const columns = new Columns(), fields = records.map(({ record, above }) => {
      const own = inner.length ? Object.fromEntries(Object.entries(record).filter(([key]) => !inner.includes(key))) : record;
      const flat = flattenRecord(own);
      for (const [key, id] of above) if (!flat.get(key)) flat.set(key, id);
      columns.add(flat);
      return flat;
    });
    const rowsOf = (names: readonly string[]) => fields.map((field) => names.map((column) => field.get(column) ?? ""));
    let table: ParsedTable = { name, names: columns.names, rows: rowsOf(columns.names) };
    if (inner.length) {
      const above = new Set(records[0].above.map(([key]) => key)), keys = keyColumns(table).map((key) => table.names[key.index]).filter((key) => ID_NAME.test(key) && !above.has(key));
      const key = keys.find((candidate) => !/^_id$/.test(candidate)) ?? keys[0];
      // A name of its own, so that the lists below name the record they belong to by it.
      const noun = tableNoun(name).toLowerCase().replace(/ /g, "_");
      let id = key && !BARE_ID.test(key) ? key : name ? `${noun}_id` : "case_id";
      while (id !== key && columns.names.includes(id)) id += "_2";
      fields.forEach((field, row) => { if (id !== key) field.set(id, key ? field.get(key) ?? "" : String(row + 1)); });
      const names = [id, ...table.names.filter((column) => column !== key && column !== id)];
      table = { name: name || caseNoun(id), names, rows: rowsOf(names) };
      tables.push(table);
      for (const list of inner) add(depth || lists.length > 1 ? `${name}.${list}` : list, records.flatMap(({ record, above: upper }, row) => {
        const value = record[list], ids: Array<[string, string]> = [...upper, [id, fields[row].get(id) ?? ""]];
        return Array.isArray(value) ? value.flatMap((item) => { const held = recordOf(item); return held ? [{ record: held, above: ids }] : []; }) : [];
      }), depth + 1);
    } else {
      if (!name) table = { ...table, name: "Case" };
      tables.push(table);
    }
    if (depth > 1) deeper.add(table);
  };
  for (const { path, items } of lists) add(path, items.flatMap((item) => { const record = recordOf(item); return record ? [{ record, above: [] }] : []; }), 0);
  return { tables: read > STEP_TABLE_ROWS ? [] : tables, deeper };
}

/** What records are, by their id's name: "orderNumber" -> "Order". */
function caseNoun(id: string): string {
  const words = nameWords(id).filter((word) => !BARE_ID.test(word)).join(" ");
  return words ? words.charAt(0).toUpperCase() + words.slice(1) : "Case";
}

/** The lists of a document as one log, a step for each of their dates; null when they do not hold the steps of one case. */
async function steppedLists(lists: ReadonlyArray<{ path: string; items: readonly Json[] }>, source: File, beside: boolean, signal?: AbortSignal): Promise<File | null> {
  // Told by the first records before a large document is read again: two lists with dates, and no event log among them.
  const first = lists.map(({ path, items }) => ({ path, items: items.slice(0, 5000) }));
  // Round LM-C225: or one with several, beside the lists of those it names: its dates are the steps.
  const dates = first.reduce((sum, { items }) => sum + Number(items.some((item) => { const record = recordOf(item); return !!record && dated(record); })) + datedListKeys(items).length, 0), alone = lists.length > 1 && !beside;
  if (dates < 2 && !(alone && dates)) return null;
  // A ticket's history is its log, whatever was said meanwhile; beside an order's payments it is some of its steps.
  if (!beside && first.some(({ items }) => heldHistory(items) && datedListKeys(items).filter((key) => !TALK.test(key)).length < 2)) return null;
  if (!beside && lists.length > 1 && listTables(first).tables.some((table) => first.some(({ path }) => path === table.name) && isEventTable(table.names, table.rows))) return null;
  const { tables, deeper } = listTables(lists);
  // A parcel's tracking inside an order's shipments is some of its steps, not a log on its own.
  if (tables.length < 2 || !beside && tables.some((table) => !deeper.has(table) && isEventTable(table.names, table.rows.slice(0, 5000)))) return null;
  let made = dates < 2 ? null : await inSlices(stepTablesCsvSlices(tables), signal);
  if (!made && alone) { made = await inSlices(stepTablesCsvSlices(tables, true), signal); if (!made?.lookups && !made?.info.named) made = null; }
  if (!made) return null;
  const root = lists.length === 1 && !lists[0].path ? tables[0].name : undefined;
  const shown = (name: string) => name === root ? source.name : `“${name}”`;
  const steps: StepTablesInfo = { ...made.info, ...(made.info.named ? { named: made.info.named.map((people) => ({ ...people, list: shown(people.list) })) } : {}), tables: made.info.tables.map((table) => ({ ...table, name: shown(table.name), ...(table.via ? { via: shown(table.via) } : {}) })), skipped: made.info.skipped.map((table) => ({ ...table, name: shown(table.name) })) };
  const lookups = made.lookups && { ...made.lookups, added: made.lookups.added.map((added) => ({ ...added, name: shown(added.name), via: added.via && shown(added.via), ...(added.through ? { through: added.through.map(shown) } : {}) })) };
  const csv = markOwnColumns(new File(made.parts, `${source.name}.csv`, { type: "text/csv" }), made.own);
  notes.set(csv, { name: source.name, source, records: made.rows, others: lists.filter((list) => list.path).map((list) => ({ path: list.path, records: list.items.length })), steps, ...(lookups ? { lookups } : {}) });
  return csv;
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
  /** The names records stand under ("courier" of "courier.company"): an order without one says null there, which is no column of its own. */
  private readonly nested = new Set<string>();
  /** Round LM-C224: columns nothing was in so far; one that turns out to hold records ("voided": null, then "voided.reason") is left out at the end. */
  private readonly hollow = new Set<string>();
  private readonly parts: Array<{ text: string; width: number }> = [];
  private pending: string[] = [];
  private pendingLength = 0;
  /** The fewest columns a row of the pending piece was written with. */
  private pendingWidth = Number.POSITIVE_INFINITY;
  rows = 0;
  record(fields: Map<string, string>): void {
    for (const [key, value] of fields) if (!this.index.has(key) && !(value === "" && this.nested.has(key))) { this.index.set(key, this.names.length); this.names.push(key); nests(key, this.nested); if (value === "") this.hollow.add(key); }
    const cells = new Array<string>(this.names.length).fill("");
    for (const [key, value] of fields) { const at = this.index.get(key); if (at !== undefined) cells[at] = csvCell(value); if (value !== "" && this.hollow.size) this.hollow.delete(key); }
    const text = cells.join(",") + "\n";
    this.pending.push(text);
    this.pendingLength += text.length;
    if (cells.length < this.pendingWidth) this.pendingWidth = cells.length;
    this.rows += 1;
    if (this.pendingLength > 1 << 20) this.fold();
  }
  private fold(): void {
    if (this.pending.length) this.parts.push({ text: this.pending.join(""), width: this.pendingWidth });
    this.pending = []; this.pendingLength = 0; this.pendingWidth = Number.POSITIVE_INFINITY;
  }
  async file(name: string, signal?: AbortSignal): Promise<File> {
    this.fold();
    const width = this.names.length, turn = turnTaker(signal), out = new Set([...this.hollow].filter((name) => this.nested.has(name)).map((name) => this.index.get(name)!));
    const body = [this.names.filter((_, at) => !out.has(at)).map(csvCell).join(",") + "\n"];
    for (const part of this.parts) { body.push(part.width >= width && !out.size ? part.text : padded(part.text, width, out)); await turn(); }
    return new File(await textParts(body, signal), name, { type: "text/csv" });
  }
}

/** Rows of a written CSV piece with empty cells added up to `width` columns, without the empty ones in `out`. */
function padded(text: string, width: number, out: ReadonlySet<number>): string {
  const lines: string[] = [];
  let start = 0, quoted = false, fields = 1, line = "";
  // Nothing stands in a column left out, so its cell is the comma before it (after it, for the first).
  const missing = (from: number) => { let commas = 0; for (let at = from; at < width; at += 1) if (!out.has(at)) commas += 1; return ",".repeat(commas); };
  for (let i = 0; i < text.length; i += 1) {
    const c = text.charCodeAt(i);
    if (c === 34 /* " */) { quoted = !quoted; continue; }
    if (quoted) continue;
    if (c === 44 /* , */) {
      if (out.has(fields - 1)) { line += text.slice(start, i); start = i + 1; }
      fields += 1;
      continue;
    }
    if (c === 10 /* \n */) {
      line += text.slice(start, i);
      if (out.has(fields - 1) && line.endsWith(",")) line = line.slice(0, -1);
      lines.push(line + missing(fields) + "\n");
      start = i + 1; fields = 1; line = "";
    }
  }
  return lines.join("");
}

/** Collects column names in the order they first appear. */
class Columns {
  private readonly all: string[] = [];
  private readonly seen = new Set<string>();
  private readonly nested = new Set<string>();
  private readonly hollow = new Set<string>();
  add(fields: Map<string, string>): void {
    for (const [key, value] of fields) {
      if (value !== "") this.hollow.delete(key);
      if (this.seen.has(key) || value === "" && this.nested.has(key)) continue;
      this.seen.add(key); this.all.push(key); nests(key, this.nested);
      if (value === "") this.hollow.add(key);
    }
  }
  get names(): string[] { return this.all.filter((name) => !(this.hollow.has(name) && this.nested.has(name))); }
}

/** Round LM-C223: the names before each dot of a column ("a" and "a.b" of "a.b.c"). */
function nests(name: string, into: Set<string>): void { for (let dot = name.indexOf("."); dot > 0; dot = name.indexOf(".", dot + 1)) into.add(name.slice(0, dot)); }

/** Each line of a JSON Lines file, as text with its line number, read piece by piece. Round OO: with turns for the page, which stood still for two seconds over 85 MB. */
async function* fileLines(file: Blob, signal?: AbortSignal): AsyncGenerator<[string, number]> {
  const reader = file.stream().pipeThrough(new TextDecoderStream()).getReader();
  let rest = "", number = 0;
  const turn = turnTaker(signal);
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
        const pause = turn();
        if (pause) await pause;
      }
      rest = text.slice(start);
    }
    if (rest) yield [rest, number + 1];
  } finally {
    reader.releaseLock();
  }
}

/** JSON Lines whose records hold dated lists are read whole up to this size (MongoDB's export of orders with their payments); round OQ: those of a service known by its records (GitHub's events) as any other JSON. */
const NESTED_LINES_LIMIT = 128 << 20;

async function jsonLinesTable(file: File, signal?: AbortSignal): Promise<File | null> {
  if (file.size <= JSON_DOCUMENT_LIMIT) {
    const items: Json[] = [];
    let whole = true, feed = false;
    for await (const [raw] of fileLines(file, signal)) {
      const line = raw.replace(/^\uFEFF/, "").trim();
      if (!line) continue;
      try { items.push(JSON.parse(line) as Json); } catch { whole = false; break; }
      // Told by the first records whether to go on.
      if (items.length === 200 && !(feed = isJsonFeed(items)) && !(file.size <= NESTED_LINES_LIMIT && datedListKeys(items).length)) { whole = false; break; }
    }
    if (whole && (feed || datedListKeys(items).length || isJsonFeed(items))) return recordsTable(file, items, signal);
  }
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
  const csv = await writer.file(`${file.name}.csv`, signal);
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
  const turn = turnTaker(signal);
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
          const pause = turn();
          if (pause) await pause;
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
  return writer.rows ? writer.file(`${file.name}.csv`, signal) : null;
}

/** Whether text holds one JSON value per line (two or more lines that each parse as a record). */
function looksLikeJsonLines(head: string): boolean {
  const lines = head.split("\n").map(line => line.trim()).filter(Boolean).slice(0, 3);
  if (lines.length < 2) return false;
  return lines.slice(0, 2).every(line => { try { return isObject(JSON.parse(line) as Json); } catch { return false; } });
}

/** Letters of a long list parsed at a time. */
const PARSED_PIECE = 1 << 21;
/**
 * Round MV: a document that is one long list, parsed a few megabytes at a time with turns for the page (250 MB at once
 * held it for more than a second). A piece ends where one record's "}" is followed by "," and the next one's "{": where
 * that is inside a record or a text the piece does not parse, and a later place is tried. Anything else is parsed whole.
 */
export async function parsedInPieces(text: string, signal?: AbortSignal, size = PARSED_PIECE): Promise<Json> {
  const start = /^\s*\[/.exec(text)?.[0].length;
  if (start === undefined || text.length < 4 * size) return JSON.parse(text) as Json;
  // The records of a list start with the same field, those of the lists inside them mostly with another.
  const field = /^\s*\{\s*("(?:[^"\\]|\\.)*")/.exec(text.slice(start, start + 1000))?.[1].replace(/[\\^$.*+?()[\]{}|/]/g, "\\$&");
  const items: Json[] = [], turn = turnTaker(signal), next = new RegExp(`\\}\\s*,\\s*(?=\\{${field ? `\\s*${field}\\s*:` : ""})`, "g");
  let from = start, reach = size, failed = 0;
  while (text.length - from > reach) {
    next.lastIndex = from + reach;
    const end = next.exec(text);
    if (!end) break;
    let piece: Json[];
    try { piece = JSON.parse(`[${text.slice(from, end.index + 1)}]`) as Json[]; } catch {
      if (++failed > 20) return JSON.parse(text) as Json;
      // Records of several megabytes, or lists of records within them: the next place, and longer pieces.
      reach = failed % 4 ? end.index + 1 - from : reach * 2;
      await turn();
      continue;
    }
    for (const item of piece) items.push(item);
    from = next.lastIndex;
    reach = size;
    await turn();
  }
  try { for (const item of JSON.parse(`[${text.slice(from)}`) as Json[]) items.push(item); } catch { return JSON.parse(text) as Json; }
  return items;
}

/** Above this a .json file is not parsed whole in the browser; JSON Lines have no limit. */
export const JSON_DOCUMENT_LIMIT = 512 << 20;

// Round MT: an object-centric log of 67 MB was parsed twice as it opened, the
// second time with every number's text kept, which held the page for almost five
// seconds. What the first reading found is remembered for the file.
const objectCentricFiles = new WeakSet<Blob>();
/** Whether the file was read as an object-centric (OCEL) document when jsonRecordsTable looked at it. */
export function isObjectCentricFile(file: Blob): boolean { return objectCentricFiles.has(file); }
/** Marks a file the backend wrote as an object-centric log (one read from XML or SQLite). */
export function markObjectCentricFile(file: Blob): void { objectCentricFiles.add(file); }
function isObjectCentric(value: Json): boolean {
  if (!isObject(value) || "trace_count" in value) return false;
  const pair = (events: string, objects: string) => typeof value[events] === "object" && value[events] !== null && typeof value[objects] === "object" && value[objects] !== null;
  return pair("ocel:events", "ocel:objects") || pair("events", "objects");
}

/** Round OH: from this size on an object-centric log is told by how it begins; parsing one of 400 MB held the page for 1.6 s. */
const TOLD_BY_HEAD = 8 << 20;
/** Whether a JSON document begins as an object-centric log does: with its types, its version, its "ocel:" keys, or an event or object with its relationships. */
export function isObjectCentricHead(head: string): boolean {
  return /^\{\s*"(?:(?:objectTypes|eventTypes)"\s*:\s*\[|ocelVersion"\s*:|ocel:(?:global-[a-z]+|events|objects)"\s*:\s*\{)/.test(head) ||
    /^\{\s*"(?:events|objects)"\s*:\s*\[\s*\{\s*"id"\s*:[^{}]*"type"\s*:[^]*?"relationships"\s*:\s*\[\s*(?:\{\s*"objectId"|\])/.test(head);
}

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
      throw new Error(await jsonProblem(file, cause));
    }
  }
  if (file.size > JSON_DOCUMENT_LIMIT)
    throw new Error(`${file.name} is ${Math.round(file.size / (1 << 20)).toLocaleString("en-US")} MB of JSON, more than the browser reads as one document, and its records are under a key rather than a list of their own. Save the events as JSON Lines (one record a line, e.g. with jq -c '.events[]') or as CSV and open that file.`);
  if (file.size >= TOLD_BY_HEAD && isObjectCentricHead(start) && /\}\s*$/.test(await file.slice(-(1 << 10)).text())) {
    objectCentricFiles.add(file);
    return null;
  }
  let value: Json, ocel: boolean;
  try {
    const text = await file.text();
    value = await parsedInPieces(text.replace(/^\uFEFF/, ""), signal);
    ocel = isObjectCentric(value) && !text.includes("\uFFFD");
  } catch (cause) {
    if (signal?.aborted) throw cause;
    throw new Error(await jsonProblem(file, cause));
  }
  signal?.throwIfAborted();
  // Round LM-C101: the answer of a query, its columns named apart from its rows.
  const answer = picks.get(file) === undefined && !jsonFeed(value) ? answerTable(value) : null;
  if (answer) {
    const writer = new CsvWriter(answer.columns);
    for (const row of answer.rows) writer.line(row.map(plainText));
    const csv = writer.file(`${file.name}.csv`);
    notes.set(csv, { name: file.name, source: file, records: answer.rows.length, path: answer.path, others: [], answer: true });
    return csv;
  }
  if (otherDocument(value)) {
    if (ocel) objectCentricFiles.add(file);
    return null;
  }
  return recordsTable(file, value, signal);
}

/**
 * Round LM-C108: records as JSON:API writes them (Klaviyo, App Store Connect, many services): what a record holds under
 * "attributes", what it belongs to under "relationships" by type and id, and those once beside the list, in "included".
 * An event's kind is such a record ("metric": "Placed Order"), so the steps were called by an e-mail's subject. Each
 * record gets its attributes as its own and the fields of what it belongs to under that name.
 */
function resolvedRecords(value: Json): Json {
  if (!isObject(value) || !Array.isArray(value.data) || !value.data.length) return value;
  const resource = (item: Json): item is JsonObject => isObject(item) && typeof item.type === "string" && isObject(item.attributes);
  if (!value.data.every(resource) || !value.data.some(item => isObject(item.relationships))) return value;
  const included = new Map<string, JsonObject>(), key = (item: JsonObject) => `${plainText(item.type ?? null)}\u0000${plainText(item.id ?? null)}`;
  for (const item of Array.isArray(value.included) ? value.included : []) if (resource(item)) included.set(key(item), item.attributes as JsonObject);
  const data = value.data.map(item => {
    const { attributes, relationships, ...own } = item as JsonObject, to: JsonObject = {};
    for (const [name, relation] of Object.entries(isObject(relationships) ? relationships : {})) {
      const linked = isObject(relation) ? relation.data : undefined;
      if (isObject(linked) && linked.id !== undefined) to[name] = { id: linked.id, ...included.get(key(linked)) };
    }
    return { ...own, ...to, ...attributes as JsonObject };
  });
  const { included: _, ...rest } = value;
  return { ...rest, data };
}

/** The records of a parsed document as a CSV file (round LM-C82: also of an XML document, read as one). */
export async function recordsTable(file: File, value: Json, signal?: AbortSignal): Promise<File | null> {
  const name = `${file.name}.csv`, turn = turnTaker(signal);
  value = resolvedRecords(value);
  const feed = picks.get(file) === undefined ? jsonFeed(value) : null;
  if (feed) {
    const writer = new GrowingCsvWriter();
    for (const record of feed.records) { writer.record(flattenRecord(record as JsonObject)); await turn(); }
    const csv = await writer.file(name, signal);
    notes.set(csv, { name: file.name, source: file, records: writer.rows, others: [], feed: { text: feed.text, ...(feed.plain !== undefined ? { plain: feed.plain } : {}) } });
    return csv;
  }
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
  const whole = !layout && picks.get(file) === undefined;
  if (whole && (!nested || datedListKeys(items).length > 1 || others.length)) {
    const stepped = await steppedLists(recordLists(value), file, false, signal);
    if (stepped) return stepped;
  }
  const forEachRow = async (use: (fields: Map<string, string>) => void) => {
    let read = 0;
    for (const item of items) {
      if (++read % 64 === 0) await turn();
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
  await forEachRow(fields => writer.record(fields));
  const rows = writer.rows;
  if (!rows) return null;
  let csv = await writer.file(name, signal);
  // Round LM-C29: the document's other lists that describe the events ("cases", "customers" by an id the events
  // carry) add their columns to them, unless a list was asked for.
  let lookups: LookupInfo | undefined;
  if (others.length && picks.get(file) === undefined && !layout) {
    const lists = recordLists(value).filter(list => others.some(other => other.path === list.path));
    const tables: ParsedTable[] = lists.map(list => {
      const listColumns = new Columns(), fields = list.items.map(item => { const record = recordOf(item); return record ? flattenRecord(record) : new Map<string, string>(); });
      for (const field of fields) listColumns.add(field);
      const names = listColumns.names;
      return { name: list.path, names, rows: fields.map(field => names.map(column => field.get(column) ?? "")) };
    });
    const sample = await tableSample(csv.name, csv);
    const plan = planLookups(sample.names, sample.rows, tables, path ? `“${path}”` : file.name);
    if (plan.steps.length) {
      const joined = await joinedTableFile(csv, ",", plan, name, signal);
      csv = joined.file;
      lookups = lookupInfo(plan, path ?? file.name, joined.rows, joined.matched);
      lookups.added = lookups.added.map(added => ({ ...added, name: `“${added.name}”`, via: added.via && `“${added.via}”`, ...(added.through ? { through: added.through.map(name => `“${name}”`) } : {}) }));
      lookups.skipped = [];
      const used = new Set(plan.steps.map(step => step.table.name));
      others = others.filter(other => !used.has(other.path));
    }
  }
  // The events beside lists with more of the cases' steps (their payments).
  if (whole && others.length && !lookups && !nested) {
    const stepped = await steppedLists(recordLists(value), file, true, signal);
    if (stepped) return stepped;
  }
  if (path || others.length || layout || nested || lookups) notes.set(csv, { name: file.name, source: file, records: rows, ...(path ? { path } : {}), ...(layout ? { layout: layout.layout } : {}), ...(nested ? { nested: { key: nested, cases: items.length } } : {}), others, ...(lookups ? { lookups } : {}) });
  return csv;
}
