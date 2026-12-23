// Round LM-C89: records kept as JSON in a table's cell.
//
// Audit logs, webhook tables and event stores have a few columns of their own
// and the rest of each event in one: Microsoft Purview's "AuditData", a
// "payload", "properties" or "details" column. The order, document or status
// an event is about was in there, so no column could be picked for the case
// and none of it could be filtered. Each field of such a record is a column of
// its own here ("payload.orderId"), in place of the record.
import { csvDataRows, csvHeaderLine, csvHeaderNames, csvRecords, delimiterForHeader } from "./app-logic";
import { fileRewrittenInPieces, forEachPieceOf } from "./csv-date-time";
import { flattenRecord } from "./json-table";
import { isObject, type Json, type JsonObject } from "./json-values";

/** Fields of one record column that become columns, the most often filled first. */
const MOST_FIELDS = 40;
const SAMPLE_ROWS = 200;

export interface JsonCells { index: number; name: string; /** The fields read, as the record names them. */ fields: string[]; /** The columns they became. */ columns: string[]; /** Fields beyond MOST_FIELDS. */ left: number; /** Written as "name=value" pairs. */ pairs?: boolean }

/** A field written as a record of its own ({"name": "Severity", "value": "High"}, as custom fields and tags are), or null. */
function namedValue(record: Json): [string, Json] | null {
  if (!isObject(record)) return null;
  const name = ["key", "name", "field", "label"].map((key) => record[key]).find((held) => typeof held === "string" && held !== "");
  return typeof name === "string" && "value" in record && Object.keys(record).every((key) => /^(?:id|key|name|field|label|value|type|multiple)$/.test(key)) ? [name, record.value] : null;
}

/**
 * Round LM-C101: a list of records in a cell, which mostly holds one ("details" of an OpenProject activity, "tags"): that
 * record, or one with the values of all of them ("[a, b]") where there are more.
 */
function listedRecord(value: Json, single: boolean): JsonObject | null {
  if (!Array.isArray(value) || !value.length || !value.every(isObject)) return null;
  const pairs = value.map(namedValue);
  if (pairs.every((pair) => pair !== null)) return Object.fromEntries(pairs as Array<[string, Json]>);
  if (single && value.length > 1) return null;
  if (value.length === 1) return value[0];
  const all: JsonObject = {};
  for (const key of new Set(value.flatMap((record) => Object.keys(record)))) all[key] = value.map((record) => (record as JsonObject)[key] ?? null).filter((held) => held !== null && held !== "");
  return all;
}

const PAIR = /(^|[\s,;|])([A-Za-z_][\w.-]{0,40})=("(?:[^"\\]|\\.)*"|'[^']*'|[^\s,;|]*)/g;
/** Pairs a text has at least to be a record, and what may stand beside them (a time, a level). */
const PAIRS = 3, BESIDE = 60;
/** Round LM-C114: a program's line of "name=value" pairs, as Splunk and others keep it in one column ("level=INFO event=order_received order_id=70071"), or null. */
export function pairedRecord(text: string): JsonObject | null {
  const fields: JsonObject = {};
  const beside = text.replace(PAIR, (_, before: string, name: string, value: string) => { fields[name] ??= /^(["']).*\1$/s.test(value) ? value.slice(1, -1) : value; return before; }).replace(/[\s,;|]+/g, " ").trim();
  if (Object.keys(fields).length < PAIRS || beside.length > BESIDE || beside.includes("=")) return null;
  return /\p{L}{2}/u.test(beside.replace(/^\S*\d\S*/, "")) && !("text" in fields) ? { ...fields, text: beside } : fields;
}

/** The record a cell holds (also one written as a JSON text within JSON), or null. `single`: a list of several is none. */
export function cellRecord(cell: string, single = false): JsonObject | null {
  const text = cell.trim();
  if (text.startsWith("[{") && text.endsWith("}]")) try { return listedRecord(JSON.parse(text) as Json, single); } catch { return null; }
  if (!(text.startsWith("{") && text.endsWith("}")) && !(text.startsWith("\"{") && text.endsWith("}\""))) return pairedRecord(text);
  const parsed = (json: string): JsonObject | null => {
    try {
      let value = JSON.parse(json) as Json;
      if (typeof value === "string") value = JSON.parse(value) as Json;
      return isObject(value) ? value : null;
    } catch { return null; }
  };
  // An id longer than a number keeps exactly ("1234567890123456789") is read as a text.
  return (/\d{16}/.test(text) ? parsed(text.replace(/([:[,]\s*)(-?\d{16,})(?=\s*[,}\]])/g, '$1"$2"')) : null) ?? parsed(text);
}

/** The columns whose filled cells are records, by place. */
export function recordColumns(names: readonly string[], rows: readonly string[][]): number[] {
  return names.map((_, index) => index).filter((index) => {
    const filled = rows.map((row) => (row[index] ?? "").trim()).filter((value) => value !== "" && value !== "{}" && value !== "[]" && !/^null$/i.test(value));
    return filled.length > 0 && filled.length >= rows.length * 0.05 && filled.filter((value) => cellRecord(value, true) !== null).length >= filled.length * 0.9;
  });
}

const same = (name: string) => name.toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");

const cell = (value: string, delimiter: string) => value.includes(delimiter) || /["\r\n]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value;

interface Row { record: string; values: string[]; /** The fields of the records in it, by the place of their column. */ held: Map<number, Map<string, string>> }
/** The rows under a text's header, their records read. */
const recordRows = (text: string, delimiter: string, indices: readonly number[]): Row[] => csvRecords(text, false, Number.POSITIVE_INFINITY).slice(1).map((record) => {
  const values = csvHeaderNames(record, delimiter), held: Row["held"] = new Map();
  for (const index of indices) { const found = cellRecord(values[index] ?? ""); if (found) held.set(index, flattenRecord(found)); }
  return { record, values, held };
});

/** The rows with the records' fields as columns, each where its record was. */
function withJsonCells(names: readonly string[], rows: readonly Row[], delimiter: string, plan: readonly JsonCells[]): string {
  const at = new Map(plan.map((column) => [column.index, column]));
  let out = names.flatMap((name, index) => at.get(index)?.columns ?? [name]).map((value) => cell(value, delimiter)).join(delimiter) + "\n";
  for (const { record, values, held } of rows) {
    if (values.length === 1) { out += record + "\n"; continue; }
    values.forEach((value, index) => {
      if (index) out += delimiter;
      const column = at.get(index);
      if (!column) { out += cell(value, delimiter); return; }
      const fields = held.get(index);
      column.fields.forEach((field, place) => { out += (place ? delimiter : "") + cell(fields?.get(field) ?? "", delimiter); });
    });
    out += "\n";
  }
  return out;
}

/** A field whose name says nothing without that of what holds it. */
const PLAIN_FIELD = /^(id|name|title|label|type|kind|code|value|amount|total|count|number|key|status|state|description|text)$/i;

const sameFields = (a: readonly JsonCells[], b: readonly JsonCells[]) => a.length === b.length && a.every((column, at) => column.index === b[at].index && column.columns.join("\n") === b[at].columns.join("\n"));

const read = new WeakMap<File, JsonCells[]>();
export function keepJsonCells(from: File, to: File): void { const found = read.get(from); if (found) read.set(to, found); }

/** The table with the fields of its records as columns, or null for one without records. */
export async function fileWithJsonCells(file: File, sample: string, truncated: boolean): Promise<File | null> {
  const header = csvHeaderLine(sample);
  if (!header || !sample.includes("{") && !/\w=\S*[\s,;|]+[\w.-]+=/.test(sample)) return null;
  const rows = csvDataRows(sample, truncated, SAMPLE_ROWS), delimiter = delimiterForHeader(file.name, header, rows) ?? ",";
  const names = csvHeaderNames(header, delimiter), found = recordColumns(names, rows.map((row) => csvHeaderNames(row, delimiter)));
  if (!found.length) return null;
  // A field that says what a column beside the record says already ("UserId" in both) is not read twice.
  const twice = new Map(found.map((index) => [index, new Set<string>()]));
  for (const index of found) {
    const held = rows.map((row) => csvHeaderNames(row, delimiter)).flatMap((values) => { const record = cellRecord(values[index] ?? ""); return record ? [{ values, fields: flattenRecord(record) }] : []; });
    for (const field of new Set(held.flatMap(({ fields }) => [...fields.keys()]))) {
      const own = names.findIndex((name, at) => !found.includes(at) && same(name) === same(field));
      if (own >= 0 && held.every(({ values, fields }) => !fields.get(field) || fields.get(field)!.trim() === (values[own] ?? "").trim())) twice.get(index)!.add(field);
    }
  }
  const paired = new Set(found.filter((index) => rows.some((row) => /^[^{["]/.test((csvHeaderNames(row, delimiter)[index] ?? "").trim()))));
  const taken = names.filter((_, index) => !found.includes(index)).map(same), counts = new Map(found.map((index) => [index, new Map<string, number>()]));
  const planned = () => {
    const own = new Set(taken);
    return found.map((index): JsonCells => {
      const all = [...counts.get(index)!].filter(([field, count]) => count > 0 && !twice.get(index)!.has(field)).map(([field, count], order) => ({ field, count, order }));
      const kept = [...all].sort((a, b) => b.count - a.count || a.order - b.order).slice(0, MOST_FIELDS).sort((a, b) => a.order - b.order);
      const columns = kept.map(({ field }) => {
        // By the field's own name where no other column has it.
        // Round LM-C100: "name" of a plan deep in a web service's answer is "plan.name", not whose name it is left open.
        const short = names[index].includes(".") && PLAIN_FIELD.test(field) ? `${names[index].slice(names[index].lastIndexOf(".") + 1)}.${field}` : field;
        let name = own.has(same(short)) ? `${names[index]}.${field}` : short;
        for (let n = 2; own.has(same(name)); n++) name = `${names[index]}.${field} (${n})`;
        own.add(same(name));
        return name;
      });
      return { index, name: names[index], fields: kept.map(({ field }) => field), columns, left: all.length - kept.length, ...(paired.has(index) ? { pairs: true } : {}) };
    }).filter((column) => column.fields.length > 0);
  };
  // The fields of every row: a kind of event with fields of its own may come late. Round LM-C92: written along the way
  // with the fields of the first piece, which mostly are all there are (each record was read twice).
  let parts: string[] | null = [], ahead: JsonCells[] = [];
  await forEachPieceOf(file, (text) => {
    const rows = recordRows(text, delimiter, found);
    for (const { held } of rows) for (const [index, fields] of held) {
      const seen = counts.get(index)!;
      for (const [field, value] of fields) if (value !== "" || !seen.has(field)) seen.set(field, (seen.get(field) ?? 0) + (value === "" ? 0 : 1));
    }
    if (!parts) return;
    const plan = planned();
    if (!parts.length) ahead = plan;
    else if (!sameFields(ahead, plan)) { parts = null; return; }
    const written = withJsonCells(names, rows, delimiter, ahead);
    parts.push(parts.length ? written.slice(written.indexOf("\n") + 1) : written);
  });
  const plan = planned();
  if (!plan.length) return null;
  const written = parts ? new File(parts, file.name, { type: file.type || "text/csv", lastModified: file.lastModified })
    : await fileRewrittenInPieces(file, (text) => withJsonCells(names, recordRows(text, delimiter, plan.map(({ index }) => index)), delimiter, plan));
  read.set(written, plan);
  return written;
}

/** What is said of a table read so, or null. */
export function jsonCellsText(file: File | null | undefined): string | null {
  const plan = file && read.get(file);
  if (!plan) return null;
  return plan.map(({ name, columns, left, pairs }) => {
    const shown = columns.slice(0, 5).map((column) => `“${column}”`).join(", "), more = columns.length - 5;
    return `“${name}” holds ${pairs ? "“name=value” pairs" : "a record (JSON)"} on each row; its fields are read as columns of their own: ${shown}${more > 0 ? ` and ${more} more` : ""}.${left > 0 ? ` ${left.toLocaleString("en-US")} rarer field${left === 1 ? " is" : "s are"} left out.` : ""}`;
  }).join(" ");
}
