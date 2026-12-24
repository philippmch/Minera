// Round LM-C81: JSON that arrives in many files opens as one log.
//
// A webhook store writes a file an event, a data lake a file an hour, an API
// a file a page and a chat a file a day. In a zip or a folder only the largest
// of them opened, without a word on the rest: a month of orders showed one
// day. Which files belong together is told by what is in them, not only by
// their names (those often end in random letters): the same kind of document
// whose records have the same fields. Their records become one file of JSON
// Lines, which then opens as any other.
import { eachFileACase, fileCaseName, fileColumnName } from "./csv-file-cases";
import { heldVersionsSlices, itemVersionsSlices, readVersions, type ItemVersions, type ReadPart } from "./export-versions";
import { textPieces } from "./file-text";
import { runsOfFiles } from "./json-runs";
import { rowHash } from "./row-hash";
import { gunzipFile } from "./opened-log-file";
import { flattenRecord, isJsonRecordsName, otherDocument, recordOf } from "./json-table";
import { inSlices, nextTurn } from "./slices";
import { isKnownXml, xmlDocumentSlices, XML_LIMIT, xmlText } from "./xml-records";
import { isSlackMessage, slackRecords } from "./json-chats";

type Json = null | boolean | number | string | Json[] | { [key: string]: Json };
type JsonObject = { [key: string]: Json };

const isObject = (value: Json | undefined): value is JsonObject => typeof value === "object" && value !== null && !Array.isArray(value);

/** A name that may hold JSON records, packed or not; round LM-C82: or records written as XML (an order or a message a file). */
export const isJsonPartName = (name: string): boolean => isJsonRecordsName(name.replace(/\.gz$/i, "")) || /\.xml$/i.test(name);

const paths = new WeakMap<File, string>();
/** Remembers where in its archive or folder a file was: "support/2025-03-03.json" is a day of that channel. */
export function keepPath(file: File, path: string): File { paths.set(file, path); return file; }
export const pathOf = (file: File): string => paths.get(file) ?? file.name;

/** What one file holds: `lines` is a file of JSON Lines too large to be held, read by its beginning only. */
interface Part { file: File; items: Json[]; lines?: File; list: boolean; keys: Set<string>; document?: JsonObject; }

/** JSON Lines above this size are not held, but read record by record (round LM-C155; they were put together unread, a case in two of them counting twice). */
const HELD_LINES = 16 << 20;
/** Records looked at to tell a file's fields. */
const SAMPLE = 20;

const DATED = /"\d{4}-\d\d-\d\d|"\d{1,2}[./]\d{1,2}[./]\d{4}|"[^"]*(?:time|date|ts|_at|At)"\s*:\s*(?:\{\s*"\$(?:date|numberLong)"\s*:\s*)?"?\d{9,}/;
/** Whether a record says when it was: settings and translations do not. */
const saysWhen = (item: Json): boolean => DATED.test(JSON.stringify(item).slice(0, 20_000));

/** The list of dated records a document wraps ({"Records": [...]}, {"hits": {"hits": [...]}}) and the keys it is under. */
function wrappedList(document: JsonObject): { path: string[]; items: Json[] } | null {
  let best: { path: string[]; items: Json[] } | null = null;
  const look = (value: JsonObject, path: string[]) => {
    for (const [key, inner] of Object.entries(value)) {
      if (Array.isArray(inner)) { if (inner.length > (best?.items.length ?? 0) && inner.every(isObject) && saysWhen(inner[0])) best = { path: [...path, key], items: inner }; }
      else if (isObject(inner) && !path.length) look(inner, [key]);
    }
  };
  look(document, []);
  return best;
}

const at = (document: Json, path: readonly string[]): Json | undefined => path.reduce<Json | undefined>((value, key) => isObject(value) ? value[key] : undefined, document);
const fieldsOf = (items: readonly Json[]): Set<string> => new Set(items.slice(0, SAMPLE).flatMap((item) => Object.keys(recordOf(item) ?? {})));

/** The numbers a file is told by, not a page: an order's own id. */
const OWN_ID = /^(_?id|key|uuid|guid|number|(case|order|ticket|claim|invoice|incident|request|patient|customer|application|run|execution|job|batch|lot|sample|session|trace|workflow|shipment|booking|contract|visit|project)_?(id|key|nr|no|number)?)$/i;
/** Whether each document is a record of its own (an order with its history), although it holds a list. */
function eachItsOwn(documents: readonly JsonObject[]): boolean {
  return Object.keys(documents[0]).some((key) => OWN_ID.test(key) && documents.every((document) => typeof document[key] === "string" || typeof document[key] === "number")
    && new Set(documents.map((document) => document[key])).size === documents.length);
}

const linesOf = (text: string): Json[] | null => {
  const items: Json[] = [];
  for (const raw of text.split("\n")) { const line = raw.trim(); if (line) try { items.push(JSON.parse(line) as Json); } catch { return null; } }
  return items;
};

async function readPart(given: File, signal?: AbortSignal): Promise<{ file: File; value: Json } | Part | null> {
  const file = /\.gz$/i.test(given.name) ? await gunzipFile(given, given.name.replace(/\.gz$/i, ""), "application/json", signal) : given;
  if (/\.xml$/i.test(file.name)) {
    if (file.size > XML_LIMIT || isKnownXml(await file.slice(0, 1 << 14).text())) return null;
    try { const value = await inSlices(xmlDocumentSlices(await xmlText(file)), signal); return value === null ? null : { file: given, value }; } catch (cause) { if (signal?.aborted) throw cause; return null; }
  }
  if (/\.(jsonl|ndjson)$/i.test(file.name) && file.size > HELD_LINES) {
    let head = await file.slice(0, 1 << 20).text();
    if (!head.includes("\n")) head = await file.slice(0, HELD_LINES).text();
    const items = linesOf(head.slice(0, head.lastIndexOf("\n")));
    return items && { file: given, items, lines: file, list: true, keys: fieldsOf(items) };
  }
  const text = (await file.text()).replace(/^\uFEFF/, "").trim();
  if (!text) return { file: given, value: [] };
  try { return { file: given, value: JSON.parse(text) as Json }; } catch { const items = linesOf(text); return items && { file: given, value: items }; }
}

/** The files put together. */
export interface JsonParts {
  /** The records of all of them, as one file. */
  file: File;
  /** The files used, with the records each gave. */
  used: Array<{ file: File; records: number }>;
  /** Files of another kind, left out. */
  left: File[];
  /** Records an earlier file held as well, kept once. */
  duplicates: number;
  /** Round LM-C154: cases a later file has further on, read as that one has them. */
  versions?: number;
  /** Round LM-C99: each file holds the events of one case; the field of every record that names its file. */
  fileColumn?: string;
}

/** The first records of each file as rows of the fields they have between them, those inside a field too. */
function flatRows(parts: readonly Part[]): { names: string[]; files: Array<{ name: string; rows: string[][] }> } {
  const columns = new Map<string, number>(), files = parts.map((part) => ({ name: part.file.name, rows: part.items.slice(0, 200).map((item) => {
    const row: string[] = [], put = (name: string, value: Json) => { if (!columns.has(name)) columns.set(name, columns.size); row[columns.get(name)!] = value === null ? "" : String(value); };
    for (const [key, value] of Object.entries(recordOf(item) ?? {})) if (isObject(value)) { for (const [inner, held] of Object.entries(value)) if (typeof held !== "object") put(`${key}.${inner}`, held); } else if (!Array.isArray(value)) put(key, value);
    return row;
  }) }));
  return { names: [...columns.keys()], files: files.map(({ name, rows }) => ({ name, rows: rows.map((row) => Array.from({ length: columns.size }, (_, at) => row[at] ?? "")) })) };
}

/** Two files hold the same kind of record: most fields of the smaller are in the other. Records of one stream may differ a good deal. */
function alike(a: ReadonlySet<string>, b: ReadonlySet<string>): boolean {
  const shared = [...a].filter((key) => b.has(key)).length;
  return shared >= 0.7 * Math.min(a.size, b.size) && shared >= 0.4 * Math.max(a.size, b.size);
}

/** Round LM-C155: each record of a file of JSON Lines, a piece of the file at a time, until `visit` answers false. */
async function eachLine(file: File, visit: (line: string) => unknown, signal?: AbortSignal): Promise<void> {
  let carry = "", since = performance.now();
  const take = async (lines: readonly string[]): Promise<boolean> => {
    for (const [at, raw] of lines.entries()) {
      const line = raw.trim();
      if (line && visit(line) === false) return false;
      if (at % 64 === 63 && performance.now() - since > 24) { await nextTurn(); signal?.throwIfAborted(); since = performance.now(); }
    }
    return true;
  };
  for await (const value of textPieces(file)) {
    signal?.throwIfAborted();
    const end = value.lastIndexOf("\n");
    if (end < 0) { carry += value; continue; }
    const lines = (carry + value.slice(0, end)).split("\n");
    carry = value.slice(end + 1);
    if (!await take(lines)) return;
  }
  await take([carry]);
}
/** Its records, a line that is none (an export cut short) passed over. */
const lineRecord = (line: string): Json | undefined => { try { return JSON.parse(line) as Json; } catch { return undefined; } };

/** The parts of an export some of which are too large to be held: each case as the latest file has it, a record in two files once. */
async function joinedLines(parts: readonly Part[], signal?: AbortSignal): Promise<{ out: BlobPart[]; records: number[]; duplicates: number; versions: number }> {
  const eachOf = (part: Part) => async (visit: (item: Json, text: () => string, row: number) => unknown): Promise<void> => {
    let row = 0;
    if (part.lines) return eachLine(part.lines, (line) => { const item = lineRecord(line); return item === undefined ? undefined : visit(item, () => JSON.stringify(item), row++); }, signal);
    for (const item of part.items) if (visit(item, () => JSON.stringify(item), row++) === false) return;
  };
  const { names, samples } = recordColumns(parts.map(({ items }) => items));
  // A text is as the record has it; the rest (numbers, records within the record) as a table would have them.
  const cell = (item: Json, column: number): string => { const record = recordOf(item) ?? {}, value = record[names[column]]; return typeof value === "string" && value[0] !== "/" ? value : flattenRecord(record).get(names[column]) ?? ""; };
  const later = await readVersions(parts.map((part, index): ReadPart => ({ names, rows: samples[index], each: eachOf(part), cell })), parts[0].items[0], signal);
  const out: BlobPart[] = [], seen = new Set<number>(), records: number[] = [];
  let duplicates = 0;
  for (const [index, part] of parts.entries()) {
    const own: number[] = [];
    let text: string[] = [], size = 0, all = 0;
    await eachOf(part)((_, written, row) => {
      all++;
      if (later?.drop[index].has(row)) return;
      const line = written(), hash = rowHash(line);
      if (seen.has(hash)) { duplicates++; return; }
      own.push(hash); text.push(line, "\n"); size += line.length;
      if (size > 1 << 22) { out.push(new Blob([text.join("")])); text = []; size = 0; }
    });
    for (const hash of own) seen.add(hash);
    out.push(new Blob([text.join("")]));
    records.push(all);
  }
  return { out, records, duplicates, versions: later?.cases ?? 0 };
}

/** The records of several files as rows under the names they have between them. */
function recordColumns(parts: readonly (readonly Json[])[]): { names: string[]; rowOf: (item: Json) => string[]; samples: string[][][] } {
  const columns = new Map<string, number>(), rowOf = (item: Json): string[] => {
    const row: string[] = [];
    for (const [name, text] of flattenRecord(recordOf(item) ?? {})) { let at = columns.get(name); if (at === undefined) columns.set(name, at = columns.size); row[at] = text; }
    return row;
  };
  const first = parts.map((items) => items.slice(0, 200).map(rowOf)), names = [...columns.keys()], wide = (row: readonly string[]) => Array.from(names, (_, at) => row[at] ?? "");
  return { names, rowOf, samples: first.map((rows) => rows.map(wide)) };
}

/** Round LM-C154: which records of each file a later one has as they are by then: a ticket with its history, a step of one, or a ticket with its dates. */
async function laterRecords(parts: readonly (readonly Json[])[], lists: boolean, signal?: AbortSignal): Promise<ItemVersions | null> {
  const whole = await inSlices(itemVersionsSlices(parts), signal);
  if (whole || !lists) return whole;
  const { names, rowOf, samples } = recordColumns(parts);
  return inSlices(heldVersionsSlices(parts.map((items, part) => ({ names, rows: samples[part], size: items.length, cells: (row) => rowOf(items[row]), whole: (row) => JSON.stringify(items[row]) }))), signal);
}

/**
 * The files whose records are of one kind, put together in the order given; null where no two of them are.
 * With `all`, every file with records must be of that kind (files picked together, none of which is to be dropped unasked).
 */
export async function joinedJsonParts(files: readonly File[], name: string, all: boolean, signal?: AbortSignal): Promise<JsonParts | null> {
  const parts: Part[] = [], documents: Array<{ file: File; value: JsonObject }> = [], left: File[] = [], empty: File[] = [];
  for (const file of files) {
    signal?.throwIfAborted();
    const read = await readPart(file, signal);
    if (!read) { left.push(file); continue; }
    if ("items" in read) { parts.push(read); continue; }
    const { value } = read;
    if (Array.isArray(value)) {
      // An hour in which nothing happened is written as an empty list.
      if (!value.length) empty.push(file); else if (value.every(isObject)) parts.push({ file, items: value, list: true, keys: fieldsOf(value) }); else left.push(file);
    } else if (isObject(value) && !otherDocument(value)) documents.push({ file, value }); else left.push(file);
  }
  // Slack's export: a folder a channel, a file a day, and who is who beside them.
  const talk = parts.filter((part) => part.items.slice(0, SAMPLE).every(isSlackMessage));
  if (talk.length && !all && parts.length - talk.length <= 6 && !documents.length) {
    const people = parts.filter((part) => !talk.includes(part)).find((part) => /(^|\/)users\.json$/i.test(pathOf(part.file)));
    const records = slackRecords(talk.map((part) => ({ path: pathOf(part.file), messages: part.items as JsonObject[] })), (people?.items ?? []) as JsonObject[]);
    return { file: new File(records.map((record) => `${JSON.stringify(record)}\n`), `${name}.jsonl`, { type: "application/json" }), used: talk.map((part) => ({ file: part.file, records: part.items.length })), left: [], duplicates: 0 };
  }
  // Round LM-C99: a workflow engine's history names its execution nowhere but in the file's name.
  const runs = documents.length > 1 && !parts.length ? runsOfFiles(documents.map(({ file, value }) => ({ name: fileCaseName(file.name), value }))) : null;
  if (runs && !(all && left.length)) return { file: new File([JSON.stringify(runs)], `${name}.json`, { type: "application/json" }), used: documents.map(({ file, value }) => ({ file, records: Array.isArray(value.events) ? value.events.length : 1 })), left, duplicates: 0 };
  if (documents.length) {
    // One that holds a single list of records is told by it, and so are those whose list is empty.
    const lists = documents.map(({ value }) => wrappedList(value)), path = lists.filter((list) => list !== null).sort((a, b) => b.items.length - a.items.length)[0]?.path;
    const wrapped = path ? documents.filter(({ value }) => Array.isArray(at(value, path))) : [];
    // A manifest beside them says nothing of when; an event that happens to hold a list (a push with its commits) is one of many that do not.
    if (path && wrapped.length >= 0.8 * documents.filter((document) => wrapped.includes(document) || saysWhen(document.value)).length && !(wrapped.length > 1 && eachItsOwn(wrapped.map(({ value }) => value)))) {
      for (const { file, value } of wrapped) { const items = at(value, path) as Json[]; if (items.length) parts.push({ file, items, list: true, keys: fieldsOf(items), document: value }); else empty.push(file); }
      left.push(...documents.filter((document) => !wrapped.includes(document)).map(({ file }) => file));
    } else for (const { file, value } of documents) parts.push({ file, items: [value], list: false, keys: new Set(Object.keys(value)) });
  }
  const groups: Part[][] = [];
  for (const part of parts) {
    const group = groups.find((members) => members[0].list === part.list && alike(members[0].keys, part.keys));
    if (group) group.push(part); else groups.push([part]);
  }
  const records = (group: readonly Part[]) => group.reduce((sum, part) => sum + (part.lines ? part.lines.size / 200 : part.items.length), 0);
  const chosen = groups.sort((a, b) => records(b) - records(a))[0];
  if (!chosen || chosen.length < 2 || !chosen[0].items.slice(0, SAMPLE).some(saysWhen)) return null;
  for (const group of groups) if (group !== chosen) left.push(...group.map((part) => part.file));
  if (all && left.length) return null;
  const out: BlobPart[] = [], seen = new Set<number>(), used: JsonParts["used"] = [];
  let duplicates = 0;
  if (chosen.some((part) => part.lines)) {
    const joined = await joinedLines(chosen, signal);
    return { file: new File(joined.out, `${name}.jsonl`, { type: "application/json" }), used: [...chosen.map((part, index) => ({ file: part.file, records: joined.records[index] })), ...empty.map((file) => ({ file, records: 0 }))], left, duplicates: joined.duplicates, ...(joined.versions ? { versions: joined.versions } : {}) };
  }
  const later = await laterRecords(chosen.map((part) => part.items), chosen[0].list, signal), versions = later ? { versions: later.cases } : {};
  // Lists beside the records (an API's page with its users) describe them: they are kept, all in one document.
  const sideKeys = [...new Set(chosen.flatMap(({ document }) => document ? Object.entries(document).filter(([, value]) => Array.isArray(value) && value.length && value.every(isObject)).map(([key]) => key) : []))];
  if (sideKeys.length > 1) {
    const whole: JsonObject = { ...chosen[0].document };
    for (const key of sideKeys) {
      const kept = new Map<string, Json>();
      for (const [index, { document, items }] of chosen.entries()) for (const [row, item] of (Array.isArray(document?.[key]) ? document[key] as Json[] : []).entries()) if (document![key] !== items || !later?.drop[index].has(row)) kept.set(JSON.stringify(item), item);
      whole[key] = [...kept.values()];
    }
    return { file: new File([JSON.stringify(whole)], `${name}.json`, { type: "application/json" }), used: chosen.map((part) => ({ file: part.file, records: part.items.length })), left, duplicates: 0, ...versions };
  }
  const table = !chosen[0].list ? null : flatRows(chosen);
  const fileColumn = table && eachFileACase(table.names, table.files) ? fileColumnName(table.names) : undefined;
  if (fileColumn !== undefined) return { file: new File(chosen.flatMap((part) => part.items.map((item) => `${JSON.stringify({ [fileColumn]: fileCaseName(part.file.name), ...item as JsonObject })}\n`)), `${name}.jsonl`, { type: "application/json" }),
    used: [...chosen.map((part) => ({ file: part.file, records: part.items.length })), ...empty.map((file) => ({ file, records: 0 }))], left, duplicates: 0, fileColumn };
  for (const [index, part] of chosen.entries()) {
    // A record sent twice, or on two pages, counts once; a file's own repeated records are its data.
    const own: number[] = [], text: string[] = [];
    for (const [row, item] of part.items.entries()) {
      if (later?.drop[index].has(row)) continue;
      const line = JSON.stringify(item), hash = rowHash(line);
      if (seen.has(hash)) { duplicates++; continue; }
      own.push(hash); text.push(line, "\n");
    }
    for (const hash of own) seen.add(hash);
    out.push(text.join(""));
    used.push({ file: part.file, records: part.items.length });
  }
  return { file: new File(out, `${name}.jsonl`, { type: "application/json" }), used: [...used, ...empty.map((file) => ({ file, records: 0 }))], left, duplicates, ...versions };
}
