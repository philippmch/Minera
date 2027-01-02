// Round LM-C91: a table with several rows a case and no step in them.
//
// An order's articles, its payments in instalments, a claim's positions: such a table has no row per id, so it was
// refused beside an event log ("order_items.csv has no column with one row per id") or left out of a shop's archive,
// and what was sold, by whom and for how much never reached the log. Its rows are gathered into one per case here:
// amounts added up, other values listed once each ("chairs, lamps", which Cases by attribute reads one by one), the
// numbers of the lines left out, and how many lines there were.
import { suggestCsvColumns } from "./app-logic";
import { tableDates } from "./csv-milestones";
import type { ParsedTable } from "./lookup-join";
import { wholly, type Slices } from "./slices";

/** Amounts that add up over a case's lines; what one piece costs, a rate or a rating does not. */
const ADDS_UP = /(^|[^a-z])(amount|price|cost|costs|value|total|sum|subtotal|quantity|qty|freight|shipping|fee|fees|tax|vat|discount|net|gross|betrag|preis|kosten|summe|menge|wert|netto|brutto|montant|prix|importe|precio|cantidad|bedrag|aantal)([^a-z]|$)/;
const EACH = /unit|each|einzel|(^|[^a-z])(per|pro|je|rate|satz|percent|prozent|pct|code|id|type|typ)([^a-z]|$)|%/;
/** Beside how many of it there are, a price is that of one piece, unless it says it is the line's. */
const HOW_MANY = /(^|[^a-z])(quantity|qty|menge|anzahl|quantite|cantidad|aantal|pieces|units)([^a-z]|$)/;
const PRICE = /(^|[^a-z])(price|cost|preis|prix|precio)([^a-z]|$)/, OF_LINE = /(^|[^a-z])(total|line|sum|subtotal|gesamt|extended|net|gross)([^a-z]|$)/;
const NUMBER = /^-?\d+(\.\d+)?$/;
/** Steps put together before the page gets a turn. */
const GROUPS_AT_ONCE = 5000;
/** Values of one case listed at most. */
const MOST_LISTED = 20;

const words = (name: string) => name.normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/([a-z\d])([A-Z])/g, "$1 $2").toLowerCase();

/** "olist_order_items_dataset.csv": "olist order items". */
const said = (name: string) => name.replace(/\.(csv|tsv|txt|xlsx|xlsm|xlsb|xls|ods|parquet|accdb|accde|mdb|mde|rds|rda|rdata|sav|zsav|dta|dbf|feather|arrow|json|jsonl|ndjson)(\.gz)?$/i, "").replace(/^.*[/.]/, "").replace(/[\s_-]+(dataset|data|table|export)$/i, "").replace(/[\s_-]+/g, " ").trim();

/** Whether a table holds lines of cases: nothing in it says what happened, nor when. */
export const holdsLines = (table: ParsedTable): boolean => !table.records && table.rows.length > 0 && suggestCsvColumns(table.names).activityColumn === undefined
  && !tableDates(table.names, table.rows.slice(0, 1000)).dates.some((date) => date.step);

/**
 * The table with one row for each value of its column `key`. Round LM-C132: `same` are columns the rows of a key have alike,
 * which stay as they are; with them, an amount that is the same on all rows of each key (an order's total) is not added up.
 */
export const gatheredLines = (table: ParsedTable, key: number, same?: ReadonlySet<number>): ParsedTable => wholly(gatheredLineSlices(table, key, same));
/** The same in slices (round OV): the 97,000 inspections of a city's 238,000 violations held the page for two seconds. */
export function* gatheredLineSlices(table: ParsedTable, key: number, same?: ReadonlySet<number>): Slices<ParsedTable> {
  const byId = new Map<string, string[][]>();
  for (const row of table.rows) { const id = (row[key] ?? "").trim(); if (!id) continue; const rows = byId.get(id); if (rows) rows.push(row); else byId.set(id, [row]); }
  const groups = [...byId], valuesOf = (rows: readonly string[][], index: number) => rows.map((row) => (row[index] ?? "").trim()).filter(Boolean);
  const many = table.names.some((name) => HOW_MANY.test(words(name)));
  const adds = (name: string) => ADDS_UP.test(name) && !EACH.test(name) && !(many && PRICE.test(name) && !OF_LINE.test(name));
  const kindOf = function* (name: string, index: number): Slices<"key" | "sum" | "list" | "none"> {
    if (index === key) return "key";
    if (same?.has(index)) return "list";
    // The line's own id.
    if (/^(id|key|uuid|guid|row_?(id|no))$/i.test(name.trim())) return "none";
    let numbers = true, counted = true, several = false, alike = same !== undefined, done = 0;
    for (const [, rows] of groups) {
      if (++done % GROUPS_AT_ONCE === 0) yield;
      const values = valuesOf(rows, index);
      if (numbers && !values.every((value) => NUMBER.test(value))) numbers = false;
      if (values.length > 1) several = true;
      if (alike && values.some((value) => value !== values[0])) alike = false;
      if (counted && values.map(Number).sort((a, b) => a - b).some((value, at) => value !== at + 1 && value !== (at + 1) * 10)) counted = false;
      if (!numbers && !counted) break;
    }
    if (!numbers) return "list";
    // 1, 2, 3 (or 10, 20, 30) in every case: the line's number.
    if (counted && several) return "none";
    return adds(words(name)) && !(alike && several) ? "sum" : "list";
  }, kinds: Array<"key" | "sum" | "list" | "none"> = [];
  for (const [index, name] of table.names.entries()) kinds.push(yield* kindOf(name, index));
  const counts = `${said(table.name) || "lines"} (count)`;
  const rowOf = ([id, own]: [string, string[][]]) => [...table.names.flatMap((_, index) => {
    const kind = kinds[index];
    if (kind === "none") return [];
    if (kind === "key") return [id];
    const values = valuesOf(own, index);
    if (kind === "sum") return [values.length ? String(Number(values.reduce((sum, value) => sum + Number(value), 0).toFixed(6))) : ""];
    const once = [...new Set(values)];
    return [once.length > MOST_LISTED ? `${once.slice(0, MOST_LISTED).join(", ")} …` : once.join(", ")];
  }), String(own.length)], rows: string[][] = [];
  for (const group of groups) { rows.push(rowOf(group)); if (rows.length % GROUPS_AT_ONCE === 0) yield; }
  const names = [...table.names.flatMap((name, index) => kinds[index] === "none" ? [] : [kinds[index] === "sum" ? `${name} (total)` : name]), counts];
  return { name: table.name, names, rows, lines: table.rows.length, ...(table.through ? { through: table.through } : {}) };
}
