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

export interface JsonCells { index: number; name: string; /** The fields read, as the record names them. */ fields: string[]; /** The columns they became. */ columns: string[]; /** Fields beyond MOST_FIELDS. */ left: number }

/** The record a cell holds (also one written as a JSON text within JSON), or null. */
export function cellRecord(cell: string): JsonObject | null {
  const text = cell.trim();
  if (!(text.startsWith("{") && text.endsWith("}")) && !(text.startsWith("\"{") && text.endsWith("}\""))) return null;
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
    const filled = rows.map((row) => (row[index] ?? "").trim()).filter((value) => value !== "" && value !== "{}" && !/^null$/i.test(value));
    return filled.length > 0 && filled.length >= rows.length * 0.05 && filled.filter((value) => cellRecord(value) !== null).length >= filled.length * 0.9;
  });
}

const same = (name: string) => name.toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");

const cell = (value: string, delimiter: string) => value.includes(delimiter) || /["\r\n]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value;

/** The CSV text with the records' fields as columns, each where its record was. */
export function withJsonCells(text: string, delimiter: string, plan: readonly JsonCells[]): string {
  const at = new Map(plan.map((column) => [column.index, column]));
  return csvRecords(text, false, Number.POSITIVE_INFINITY).map((record, row) => {
    const values = csvHeaderNames(record, delimiter);
    if (row > 0 && values.length === 1) return record;
    return values.flatMap((value, index) => {
      const column = at.get(index);
      if (!column) return [value];
      if (row === 0) return column.columns;
      const held = cellRecord(value), fields = held ? flattenRecord(held) : null;
      return column.fields.map((field) => fields?.get(field) ?? "");
    }).map((value) => cell(value, delimiter)).join(delimiter);
  }).join("\n") + "\n";
}

const read = new WeakMap<File, JsonCells[]>();
export function keepJsonCells(from: File, to: File): void { const found = read.get(from); if (found) read.set(to, found); }

/** The table with the fields of its records as columns, or null for one without records. */
export async function fileWithJsonCells(file: File, sample: string, truncated: boolean): Promise<File | null> {
  const header = csvHeaderLine(sample);
  if (!header || !sample.includes("{")) return null;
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
  // The fields of every row: a kind of event with fields of its own may come late.
  const counts = new Map(found.map((index) => [index, new Map<string, number>()]));
  await forEachPieceOf(file, (text) => {
    for (const record of csvRecords(text, false, Number.POSITIVE_INFINITY).slice(1)) {
      const values = csvHeaderNames(record, delimiter);
      for (const index of found) {
        const held = cellRecord(values[index] ?? ""), seen = counts.get(index)!;
        if (held) for (const [field, value] of flattenRecord(held)) if (value !== "" || !seen.has(field)) seen.set(field, (seen.get(field) ?? 0) + (value === "" ? 0 : 1));
      }
    }
  });
  const taken = new Set(names.filter((_, index) => !found.includes(index)).map(same));
  const plan = found.map((index): JsonCells => {
    const all = [...counts.get(index)!].filter(([field, count]) => count > 0 && !twice.get(index)!.has(field)).map(([field, count], order) => ({ field, count, order }));
    const kept = [...all].sort((a, b) => b.count - a.count || a.order - b.order).slice(0, MOST_FIELDS).sort((a, b) => a.order - b.order);
    const columns = kept.map(({ field }) => {
      // By the field's own name where no other column has it.
      let name = taken.has(same(field)) ? `${names[index]}.${field}` : field;
      for (let n = 2; taken.has(same(name)); n++) name = `${names[index]}.${field} (${n})`;
      taken.add(same(name));
      return name;
    });
    return { index, name: names[index], fields: kept.map(({ field }) => field), columns, left: all.length - kept.length };
  }).filter((column) => column.fields.length > 0);
  if (!plan.length) return null;
  const written = await fileRewrittenInPieces(file, (text) => withJsonCells(text, delimiter, plan));
  read.set(written, plan);
  return written;
}

/** What is said of a table read so, or null. */
export function jsonCellsText(file: File | null | undefined): string | null {
  const plan = file && read.get(file);
  if (!plan) return null;
  return plan.map(({ name, columns, left }) => {
    const shown = columns.slice(0, 5).map((column) => `“${column}”`).join(", "), more = columns.length - 5;
    return `“${name}” holds a record (JSON) on each row; its fields are read as columns of their own: ${shown}${more > 0 ? ` and ${more} more` : ""}.${left > 0 ? ` ${left.toLocaleString("en-US")} rarer field${left === 1 ? " is" : "s are"} left out.` : ""}`;
  }).join(" ");
}
