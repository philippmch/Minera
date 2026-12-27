// Round OT: one record of a JSON file as a row of a table (from json-table.ts, so that the helper threads can read records without the rest).

import { textParts, turnTaker } from "./slices";

/** A plain JSON value as parsed. */
export type Json = null | boolean | number | string | Json[] | { [key: string]: Json };
export type JsonObject = { [key: string]: Json };
export const isObject = (value: Json | undefined): value is JsonObject => typeof value === "object" && value !== null && !Array.isArray(value);
export const isPlain = (value: Json): boolean => value === null || typeof value !== "object";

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

export function plainText(value: Json): string {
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

export const DATE_TEXT = /^\d{4}-\d\d-\d\d|^\d{1,2}[./]\d{1,2}[./]\d{2,4}|^\/Date\(-?\d+/;
/** Whether a record carries a time (a date-like text, or a field named for a time): events do, an event's links to objects do not. */
export const timed = (record: JsonObject): boolean => Object.entries(record).some(([key, value]) =>
  (typeof value === "string" && DATE_TEXT.test(value)) ||
  (/time|date|zeit|datum/i.test(key) && (typeof value === "number" || typeof value === "string" || isObject(value))) ||
  // Round LM-C98: seconds or milliseconds since 1970 ("created_at": 1740742200).
  (typeof value === "number" && value > 1e9 && value < 1e14 && /(?:[a-z\d]A|_a|^a)t$|(?:^|_)ts$|[a-z\d]Ts$/.test(key)));

export const csvCell = (cell: string) => /[",\r\n]|^\s|\s$/.test(cell) ? `"${cell.replace(/"/g, '""')}"` : cell;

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
  /** `before`: columns that are there already, nothing in them so far. */
  constructor(before: readonly string[] = []) { for (const name of before) { this.index.set(name, this.names.length); this.names.push(name); nests(name, this.nested); this.hollow.add(name); } }
  /** Round OT: the rows of a piece of a file, with the fewest columns one was written with and the columns nothing was in. */
  piece(): { text: string; hollow: string[] } { this.fold(); return { text: this.parts.map((part) => part.text).join(""), hollow: [...this.hollow] }; }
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
export function padded(text: string, width: number, out: ReadonlySet<number>): string {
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

/** Round LM-C223: the names before each dot of a column ("a" and "a.b" of "a.b.c"). */
export function nests(name: string, into: Set<string>): void { for (let dot = name.indexOf("."); dot > 0; dot = name.indexOf(".", dot + 1)) into.add(name.slice(0, dot)); }
