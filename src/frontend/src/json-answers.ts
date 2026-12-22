// Round LM-C101: the answers of databases and query services open as the tables they are.
//
// Asked for JSON, most of them write the names of the columns once and each row as a bare list of values: Elasticsearch
// SQL, OpenSearch, ClickHouse ("JSONCompact"), BigQuery, Snowflake, Databricks, Athena, Azure's Log Analytics (Kusto),
// Splunk, Metabase, Neo4j, Google Sheets and Google Analytics. Such a file was refused as no log, or the list of its
// columns opened as the log ("quote: String" as the only event). Which list names which rows is told by their lengths,
// not by whose answer it is.

import { inner, isObject, word, type Json, type JsonObject } from "./json-values";

export interface AnswerTable { columns: string[]; rows: Json[][]; /** Where the rows are ("ResultSet.Rows"). */ path: string }

const DEEPEST = 6;
/** Keys of an object that is a row: its cells are in one of them, or in two (Google Analytics' dimensions and metrics). */
const CELLS = ["f", "c", "Data", "row", "cells", "dimensionValues", "metricValues"], BESIDE_CELLS = new Set([...CELLS, "meta", "rowNumber", "graph"]);
/** What names a column where the columns are objects. */
const NAMES = ["name", "Name", "columnName", "ColumnName", "column_name", "label", "field", "title", "id", "VarCharValue"], TYPES = ["type", "Type", "DataType", "dataType", "ColumnType", "columnType", "type_text", "database_type", "base_type"];

/** A cell's own value: many services wrap each ({"v": …}, {"VarCharValue": …}, {"value": …}). */
function cellValue(cell: Json): Json {
  if (!isObject(cell)) return cell;
  const keys = Object.keys(cell);
  if (!keys.length) return null;
  for (const key of ["v", "VarCharValue", "value"]) if (key in cell && keys.every((other) => other === key || other === "f" || other === "oneValue")) return cellValue(cell[key]);
  return cell;
}

/** The cells of a row, or null for what is none. */
function cellsOf(row: Json): Json[] | null {
  if (Array.isArray(row)) return row.map(cellValue);
  if (!isObject(row) || !Object.keys(row).every((key) => BESIDE_CELLS.has(key))) return null;
  const held = CELLS.map((key) => row[key]).filter((cells): cells is Json[] => Array.isArray(cells));
  return held.length ? held.flat().map(cellValue) : null;
}

const nameOf = (column: Json): string => typeof column === "string" ? column.trim() : isObject(column) ? NAMES.map((key) => word(column[key]).trim()).find(Boolean) ?? "" : "";
const typeOf = (column: Json): string => isObject(column) ? TYPES.map((key) => word(column[key])).find(Boolean) ?? "" : "";
const distinct = (names: readonly string[]) => names.every(Boolean) && new Set(names).size === names.length;

/** A first row that names the columns: words, each another one, none of them a number or a date. */
const isHeader = (row: readonly Json[]) => row.every((cell) => typeof cell === "string" && !/^\s*[-+]?\d+([.,]\d+)?\s*$|^\s*\d{4}-\d\d-\d\d/.test(cell)) && distinct(row.map((cell) => word(cell).trim()));

const iso = (ms: number): Json | null => Math.abs(ms) < 8.64e15 ? new Date(ms).toISOString() : null;
/** A time as BigQuery ("1.7425E9"), Snowflake ("1742500000.000000000", days since 1970) and others count it, by its column's type; null for any other value. */
function countedTime(value: Json, type: string): Json | null {
  const text = word(value), zoned = /^(\d{9,}(?:\.\d+)?) \d{1,4}$/.exec(text), counted = Number(zoned ? zoned[1] : text);
  if (!text || !Number.isFinite(counted)) return null;
  if (/^date$/i.test(type)) return Math.abs(counted) < 1e6 ? word(iso(counted * 86_400_000)).slice(0, 10) : null;
  const size = Math.abs(counted);
  return size < 1e8 ? null : iso(size > 1e17 ? counted / 1e6 : size > 1e14 ? counted / 1e3 : size > 1e11 ? counted : Math.round(counted * 1e6) / 1e3);
}

interface Rows { path: string[]; rows: Json[][]; width: number }
interface Head { path: string[]; names: string[]; types: string[] }

/** CloudWatch Logs Insights: a row is a list of {"field": …, "value": …}. */
function fieldRows(value: Json): AnswerTable | null {
  const results = inner(value, "results"), isField = (cell: Json) => isObject(cell) && typeof cell.field === "string" && "value" in cell;
  if (!Array.isArray(results) || !results.length || !results.slice(0, 50).every((row) => Array.isArray(row) && row.length > 0 && row.every(isField))) return null;
  const columns: string[] = [], at = new Map<string, number>();
  const rows = (results as JsonObject[][]).map((row) => {
    const cells: Json[] = [];
    for (const { field, value: held } of row) {
      const name = word(field);
      // A pointer to the record in the log group says nothing of it.
      if (name === "@ptr") continue;
      if (!at.has(name)) { at.set(name, columns.length); columns.push(name); }
      cells[at.get(name)!] = held;
    }
    return cells;
  });
  return columns.length > 1 ? { columns, rows: rows.map((row) => columns.map((_, index) => row[index] ?? null)), path: "results" } : null;
}

/** A document's columns and rows as one table; null for one that holds none, or that is a table of Minera's own. */
export function answerTable(value: Json): AnswerTable | null {
  if (typeof value !== "object" || value === null || Array.isArray(value) && !value.every(isObject)) return null;
  // pandas' "split" layout and Minera's own tables are read by their own paths.
  if (isObject(value) && ("index" in value && Array.isArray(value.data) || ["dtypes", "categorical_dtypes", "metadata", "attributes"].some((key) => key in value))) return null;
  const fields = fieldRows(value);
  if (fields) return fields;
  const heads: Head[] = [], found: Rows[] = [];
  const look = (at: Json, path: string[]) => {
    if (Array.isArray(at)) {
      if (!at.length) return;
      const cells = at.slice(0, 50).map(cellsOf);
      if (cells.every((row) => row !== null)) {
        const width = Math.max(...cells.map((row) => row!.length));
        if (width > 1) { found.push({ path, rows: at.map((row) => cellsOf(row) ?? []), width }); return; }
      }
      const names = at.length < 2000 ? at.map(nameOf) : [];
      if (names.length > 1 && distinct(names) && at.every((column) => typeof column === "string" || isObject(column))) heads.push({ path, names, types: at.map(typeOf) });
      // Several tables, or the frames an answer arrives in.
      if (path.length < DEEPEST && at.length <= 200) at.forEach((item, index) => { if (isObject(item)) look(item, [...path, String(index)]); });
    } else if (isObject(at) && path.length < DEEPEST) {
      for (const [key, held] of Object.entries(at)) if (typeof held === "object" && held !== null) look(held, [...path, key]);
      // Google Analytics names its dimensions and its metrics apart.
      const apart = ["dimensionHeaders", "metricHeaders"].map((key) => at[key]).filter(Array.isArray).flat() as Json[];
      if (apart.length > 1) heads.push({ path: [...path, "headers"], names: apart.map(nameOf), types: apart.map(typeOf) });
    }
  };
  look(value, []);
  const tables: Array<AnswerTable & { key: string }> = [];
  for (const { path, rows, width } of found) {
    const shared = (other: readonly string[]) => { let same = 0; while (same < path.length && path[same] === other[same]) same++; return same; };
    // The names nearest to the rows, as many as their cells: rows whose last cells are left off are no wider.
    const head = heads.filter(({ names }) => names.length === width).sort((a, b) => shared(b.path) - shared(a.path))[0];
    // Without them the first row names the columns (Athena, Google Sheets).
    const own = !head && rows.length > 1 && rows[0].length === width && isHeader(rows[0]) ? rows[0].map((cell) => word(cell).trim()) : null;
    const columns = head?.names ?? own;
    if (!columns) continue;
    const timed = columns.map((_, index) => /^(?:date|datetime|timestamp)/i.test(head?.types[index] ?? "") ? head!.types[index] : "");
    const read = (own ? rows.slice(1) : rows).map((row) => columns.map((_, index) => { const cell = row[index] ?? null; return timed[index] ? countedTime(cell, timed[index]) ?? cell : cell; }));
    const key = columns.join("\n"), before = tables.find((table) => table.key === key);
    // One table in several pieces.
    if (before) for (const row of read) before.rows.push(row); else tables.push({ columns, rows: read, path: path.join("."), key });
  }
  const best = tables.reduce<(typeof tables)[number] | null>((most, table) => !most || table.rows.length > most.rows.length ? table : most, null);
  // A few numbers beside a longer list of records are not what the file is about.
  if (!best || longestRecords(value) > best.rows.length && !heads.some(({ names }) => names.length === longestRecords(value))) return null;
  return { columns: best.columns, rows: best.rows, path: best.path };
}

/** The length of the longest list of records in a document. */
function longestRecords(value: Json, depth = 0): number {
  if (Array.isArray(value)) return value.length && value.slice(0, 50).every((item) => isObject(item) && cellsOf(item) === null) ? value.length : 0;
  return isObject(value) && depth < DEEPEST ? Math.max(0, ...Object.values(value).map((held) => longestRecords(held, depth + 1))) : 0;
}
