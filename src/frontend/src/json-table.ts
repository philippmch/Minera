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
import { shownValues } from "./json-odata";
import { jsonLinesCsv } from "./json-lines";
import { DATE_TEXT, flattenRecord, GrowingCsvWriter, isObject, isPlain, nests, plainText, recordOf, timed, type Json, type JsonObject } from "./json-records";
import { inSlices, turnTaker } from "./slices";
import { isEventTable, STEP_TABLE_ROWS, stepTablesCsvSlices, stepTablesText, tableNoun, type StepTablesInfo } from "./step-tables";
import { joinedTableFile, keyColumns, lookupInfo, lookupNoticeText, markOwnColumns, planLookups, tableSample, type LookupInfo, type ParsedTable } from "./lookup-join";



/** What the Event log says about a JSON file that opened as a table; absent when the file is a plain list of records. */
export { dotNetTime, flattenRecord, GrowingCsvWriter, recordOf } from "./json-records";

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
  nested?: { key: string; cases: number;
    /** Round LM-C307: the id of those records, and the columns of the lists in between, for events that stand in lists within lists. */
    of?: string; between?: string[] };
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

/** Lists of records (most items objects) in the document, at most three keys deep (GraphQL's answers, under "data": six), with their paths. */
function recordLists(value: Json, path: string[] = [], found: { path: string; items: Json[] }[] = []): { path: string; items: Json[] }[] {
  if (Array.isArray(value)) {
    if (value.length && value.filter(isObject).length >= value.length * 0.9) found.push({ path: path.join("."), items: value });
    return found;
  }
  if (isObject(value) && path.length < (path[0] === "data" ? 6 : 3)) for (const [key, inner] of Object.entries(value)) recordLists(inner, [...path, key], found);
  return found;
}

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

/** How deep the lists of a record are looked into for its events. */
const DEEPEST = 3;
/** A record with its lists as they stand in the file: recordOf puts a list of one in its record's place, which for an order of one parcel among orders of several parts what belongs together. */
function withItsLists(item: Json): JsonObject | null {
  const record = recordOf(item);
  return record && isObject(item) && Object.keys(item).some((key) => Array.isArray(item[key]) && !(key in record)) ? item : record;
}
/** Whether some records hold the list `key` one list further in, where most hold it themselves or in a list of one. */
const furtherIn = (items: readonly Json[], key: string): boolean => items.some((item) => {
  const record = recordOf(item);
  return !!record && !Array.isArray(record[key]) && Object.values(record).some((value) => Array.isArray(value) && value.length > 1 && value.some((held) => isObject(held) && Array.isArray(held[key])));
});
/**
 * Round LM-C307: the lists in which the events of a record stand, one within the other: a phone call's participants have
 * sessions, and those the segments that say when it rang and who held; an order's shipments have parcels, and those their
 * scans. Read as a table of calls, the call's start and end were its only steps. The lists on the way hold no times.
 */
export function nestedEventsPath(items: readonly Json[]): string[] | null {
  const direct = nestedEventsKey(items), first = items.slice(0, 1000);
  if (direct !== null && !furtherIn(first, direct)) return [direct];
  const tally = new Map<string, { path: string[]; records: number; events: number }>();
  let records = 0;
  for (const item of first) {
    const record = withItsLists(item);
    if (!record) continue;
    records += 1;
    const own = new Map<string, { path: string[]; events: number }>();
    const look = (holder: JsonObject, path: readonly string[]) => {
      for (const [key, value] of Object.entries(holder)) {
        if (!Array.isArray(value) || !value.length || !value.every(isObject)) continue;
        const at = [...path, key];
        if (!timed(value[0] as JsonObject)) { if (at.length < DEEPEST) for (const inner of value) look(inner as JsonObject, at); continue; }
        if (at.length < 2) continue;
        const id = at.join("\u0000"), found = own.get(id) ?? { path: at, events: 0 };
        found.events += value.length;
        own.set(id, found);
      }
    };
    look(record, []);
    for (const [id, { path, events }] of own) { const found = tally.get(id) ?? { path, records: 0, events: 0 }; found.records += 1; found.events += events; tally.set(id, found); }
  }
  const [best] = [...tally.values()].filter((found) => found.records >= records * 0.9 && found.events > 1.5 * records).sort((a, b) => b.events - a.events);
  return best?.path ?? (direct === null ? null : [direct]);
}

/** The events of a record that stand in lists within it, each with the fields of all that hold it; a name that comes again further in says whose it is ("case:id", "participants.id"). */
function* eventsWithin(record: JsonObject, [key, ...deeper]: readonly string[], above: ReadonlyArray<{ whose: string; fields: Map<string, string> }> = [], whose = "case:"): Generator<Map<string, string>> {
  const { [key]: inner, ...own } = record, held = [...above, { whose, fields: flattenRecord(own) }];
  for (const item of Array.isArray(inner) ? inner : []) {
    const within = deeper.length ? withItsLists(item) : recordOf(item);
    if (!within) continue;
    if (deeper.length) { yield* eventsWithin(within, deeper, held, `${key}.`); continue; }
    const event = flattenRecord(within), row = new Map<string, string>();
    held.forEach(({ whose: holder, fields }, at) => { for (const [name, text] of fields) row.set(event.has(name) || held.slice(at + 1).some((other) => other.fields.has(name)) ? `${holder}${name}` : name, text); });
    for (const [name, text] of event) row.set(name, text);
    yield row;
  }
}

/** Of events in lists within lists: the column with the id of the record that holds them all, and those of the lists in between, as the table (`names`) has them. */
function holdersOf(items: readonly Json[], path: readonly string[], names: readonly string[]): { of?: string; between?: string[] } {
  const records = items.slice(0, 1000).map(withItsLists).filter((record) => record !== null), outer = records.map((record) => { const { [path[0]]: _, ...own } = record; return flattenRecord(own); });
  const own = new Set(outer.flatMap((fields) => [...fields.keys()])), shown = (name: string) => names.includes(`case:${name}`) ? `case:${name}` : name;
  // Every record has another one: "conversationId", not the customer's.
  const of = [...own].find((name) => ID_NAME.test(name) && new Set(outer.map((fields) => fields.get(name) || null)).size === outer.length && outer.every((fields) => fields.get(name)));
  const between = new Set<string>();
  let level: JsonObject[] = records;
  for (const key of path.slice(0, -1)) {
    level = level.flatMap((record) => Array.isArray(record[key]) ? record[key].filter(isObject) : []);
    for (const record of level.slice(0, 1000)) for (const [name, value] of Object.entries(record)) if (typeof value === "string" && names.includes(name) && !own.has(name)) between.add(name);
  }
  return { ...(of === undefined ? {} : { of: shown(of) }), between: [...between] };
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
      if (items.length === 200 && !(feed = isJsonFeed(items)) && !(file.size <= NESTED_LINES_LIMIT && (datedListKeys(items).length || nestedEventsPath(timelineRecords(items) as Json[])))) { whole = false; break; }
    }
    if (whole && (feed || datedListKeys(items).length || nestedEventsPath(timelineRecords(items) as Json[]) || isJsonFeed(items))) return recordsTable(file, items, signal);
  }
  const read = await jsonLinesCsv(file, `${file.name}.csv`, signal);
  if (!read) return null;
  const { file: csv, records, bad, firstBad } = read;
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

/** Records below which a list that never holds two things says little. */
const LONE_RECORDS = 10;
/** Round LM-C379: the keys whose lists never hold more than one value ("category": ["invoice"] of a mail service): each was "[invoice]" in every sentence. */
function loneLists(items: readonly Json[]): Set<string> {
  const lists = new Map<string, number>(), others = new Set<string>();
  for (const item of items) if (isObject(item)) for (const key in item) {
    const value = item[key];
    if (others.has(key) || value === null) continue;
    if (Array.isArray(value) && value.length < 2 && !(value[0] instanceof Object)) { if (value.length) lists.set(key, (lists.get(key) ?? 0) + 1); } else others.add(key);
  }
  return new Set([...lists].filter(([key, held]) => held >= LONE_RECORDS && !others.has(key)).map(([key]) => key));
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

/** What a record's events are called where the file leaves their parts without a name. */
const PAIR_NAMES = { time: "time", step: "activity" } as const, HAS_LETTER = /\p{L}/u;
const isTime = (value: Json): boolean => typeof value === "string" && DATE_TEXT.test(value), isWord = (value: Json): boolean => typeof value === "string" && HAS_LETTER.test(value) && !DATE_TEXT.test(value);
/**
 * Round LM-C378: a timeline as programs keep it, [["2026-03-25T14:05", "Checked in"], ...], or as what is exported of a grouped table,
 * {"steps": ["Checked in", ...], "times": ["2026-03-25T14:05", ...]}. Each entry becomes a record of its own, so that its events are found as any
 * others are; each record of the file stood as one row with the whole timeline in a cell. Any other document is as it was.
 */
export function timelineRecords(value: Json): Json {
  const ofRecords = (items: readonly Json[]): Json[] | null => {
    const records = items.slice(0, 1000).filter(isObject);
    if (records.length < 2 || records.length < Math.min(1000, items.length) * 0.9) return null;
    for (const key of Object.keys(records[0])) {
      const lists = records.map((record) => record[key]).filter((list): list is Json[] => Array.isArray(list) && list.length > 0);
      if (lists.length < records.length * 0.5 || lists.reduce((sum, list) => sum + list.length, 0) <= records.length) continue;
      if (lists.every((list) => list.every((entry) => Array.isArray(entry) && entry.length >= 2 && entry.length <= 6))) {
        const entries = lists.flat() as Json[][], width = Math.max(...entries.map((entry) => entry.length)), places = Array.from({ length: width }, (_, at) => at);
        const time = places.find((at) => entries.every((entry) => isTime(entry[at] ?? null))), step = places.find((at) => at !== time && entries.every((entry) => isWord(entry[at] ?? null)));
        if (time === undefined || step === undefined) continue;
        const names = places.map((at) => at === time ? PAIR_NAMES.time : at === step ? PAIR_NAMES.step : `value ${at + 1}`);
        return items.map((item) => isObject(item) && Array.isArray(item[key]) ? { ...item, [key]: item[key].map((entry) => Array.isArray(entry) ? Object.fromEntries(entry.map((held, at) => [names[at] ?? `value ${at + 1}`, held])) : entry) } : item);
      }
      if (!lists.every((list) => list.every(isTime))) continue;
      // Lists as long as the one of the times, in every record: what was done at each of them, and by whom.
      const beside = Object.keys(records[0]).filter((other) => other !== key && records.every((record) => { const own = record[other], times = record[key]; return Array.isArray(own) && Array.isArray(times) && own.length === times.length && own.every((held) => !isObject(held) && !Array.isArray(held)); }));
      if (!beside.some((other) => records.every((record) => (record[other] as Json[]).every(isWord)))) continue;
      const together = [key, ...beside], name = freshName("events", records[0]);
      return items.map((item) => {
        if (!isObject(item) || !Array.isArray(item[key])) return item;
        const rest = Object.fromEntries(Object.entries(item).filter(([own]) => !together.includes(own)));
        return { ...rest, [name]: item[key].map((_, at) => Object.fromEntries(together.map((own) => [own, Array.isArray(item[own]) ? item[own][at] ?? null : null]))) };
      });
    }
    return null;
  };
  const within = (held: Json, depth: number): Json => {
    if (Array.isArray(held)) return ofRecords(held) ?? held;
    if (!isObject(held) || depth > 2) return held;
    let changed = false;
    const entries = Object.entries(held).map(([key, inner]) => { const read = within(inner, depth + 1); changed ||= read !== inner; return [key, read] as const; });
    return changed ? Object.fromEntries(entries) : held;
  };
  return within(value, 0);
}
function freshName(name: string, record: JsonObject): string { while (name in record) name = `${name}_`; return name; }

/** The records of a parsed document as a CSV file (round LM-C82: also of an XML document, read as one). */
export async function recordsTable(file: File, value: Json, signal?: AbortSignal): Promise<File | null> {
  const name = `${file.name}.csv`, turn = turnTaker(signal);
  value = timelineRecords(resolvedRecords(shownValues(value)));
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
  const nested = nestedEventsPath(items);
  const whole = !layout && picks.get(file) === undefined;
  if (whole && (!nested || datedListKeys(items).length > 1 || others.length)) {
    const stepped = await steppedLists(recordLists(value), file, false, signal);
    if (stepped) return stepped;
  }
  const lone = nested ? new Set<string>() : loneLists(items);
  const forEachRow = async (use: (fields: Map<string, string>) => void) => {
    let read = 0;
    for (const item of items) {
      if (++read % 64 === 0) await turn();
      const record = nested && nested.length > 1 ? withItsLists(item) : recordOf(item);
      if (!record) continue;
      if (!nested) { use(flattenRecord(lone.size ? Object.fromEntries(Object.entries(record).map(([key, value]) => [key, lone.has(key) && Array.isArray(value) ? value[0] ?? null : value])) : record)); continue; }
      for (const fields of eventsWithin(record, nested)) use(fields);
    }
  };
  const writer = new GrowingCsvWriter();
  await forEachRow(fields => writer.record(fields));
  const holders = nested && nested.length > 1 ? holdersOf(items, nested, writer.names) : {};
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
  if (path || others.length || layout || nested || lookups) notes.set(csv, { name: file.name, source: file, records: rows, ...(path ? { path } : {}), ...(layout ? { layout: layout.layout } : {}), ...(nested ? { nested: { key: nested.join("."), cases: items.length, ...holders } } : {}), others, ...(lookups ? { lookups } : {}) });
  return csv;
}
