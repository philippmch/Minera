// Which two columns of the open log link its events (round KU): a column
// whose values name other events' documents, such as a goods receipt's
// "RefDoc" holding the purchase order's "DocNo". Link analysis needs those
// two columns; with the default (case ID to case ID) it links nothing a
// person asked about.
import { requestLogQuery, type LogQuerySchema, type QueryCell } from "./log-query";
import { HOLD_COLUMN } from "./step-durations";

export interface LinkColumnGuess {
  /** The earlier event's column (the document number). */
  out: string;
  /** The later event's column that refers to it. */
  in: string;
  /** Events whose `in` value is another event's `out` value. */
  references: number;
}

const text = (cell: QueryCell | undefined): string => {
  if (cell === null || cell === undefined) return "";
  if (typeof cell === "string") return cell.trim();
  if (typeof cell === "number" || typeof cell === "boolean") return String(cell);
  return "";
};

const NUMBER = /^[+-]?\d+(?:\.\d+)?$/;
// 0 fills a field, it names no document.
const reference = (cell: QueryCell | undefined): string => { const value = text(cell); return /^[+-]?0+(?:\.0+)?$/.test(value) ? "" : value; };

const DATE_LIKE = /^\d{4}-\d{2}-\d{2}|^\d{1,2}[./-]\d{1,2}[./-]\d{2,4}/;

/** Whether whole numbers are written as a series of documents is (4500001234): four digits or more, most of one length. */
function numbered(values: readonly string[]): boolean {
  const lengths = new Map<number, number>();
  for (const value of values) if (/^\d{4,}(?:\.0+)?$/.test(value)) { const length = value.replace(/\..*/, "").length; lengths.set(length, (lengths.get(length) ?? 0) + 1); }
  return Math.max(0, ...lengths.values()) >= values.length * 0.8;
}

/** Whether a value usually stands in several cases, as a round amount does. */
function sharedByCases(values: readonly string[], rows: readonly QueryCell[][], caseIndex: number): boolean {
  const cases = new Map<string, Set<string>>();
  values.forEach((value, row) => {
    if (value === "") return;
    const known = cases.get(value) ?? new Set<string>();
    cases.set(value, known.add(text(rows[row][caseIndex])));
  });
  const counts = [...cases.values()].map(known => known.size).sort((a, b) => a - b);
  return counts[counts.length >> 1] > 1;
}

/**
 * The column pair that links most events, or null: the later column's values
 * must mostly (half or more of its filled cells, and at least 5 events) be
 * values of the earlier column found on another row, and it must not just
 * repeat the earlier column on the same row. Times, numbers and columns of
 * few values (activity names, resources) are no document numbers. Nor are
 * amounts and durations, whose equal values say nothing (round PT: a loan's
 * hours on hold were offered as the offers' first withdrawal): columns with
 * fractions, and numbers that cases with nothing in common share, where
 * `caseColumn` says which row is of which case.
 */
export function guessLinkColumns(columns: readonly string[], rows: readonly QueryCell[][], skip: readonly string[] = [], caseColumn?: string): LinkColumnGuess | null {
  const caseIndex = caseColumn === undefined ? -1 : columns.indexOf(caseColumn);
  // Asked only of columns that would be the earlier event's: several cases may refer to one document.
  const shared = (column: { index: number; values: string[]; numbers: boolean; shared?: boolean }): boolean =>
    column.shared ??= caseIndex >= 0 && column.numbers && column.index !== caseIndex && sharedByCases(column.values, rows, caseIndex);
  const usable: { numbers: boolean; shared?: boolean; name: string; index: number; values: string[]; set: Set<string> }[] = [];
  columns.forEach((name, index) => {
    if (skip.includes(name)) return;
    const values = rows.map(row => reference(row[index]));
    const filled = values.filter(value => value !== "");
    if (filled.length < 5) return;
    const set = new Set(filled);
    if (filled.some(value => DATE_LIKE.test(value)) && filled.filter(value => DATE_LIKE.test(value)).length > filled.length / 2) return;
    const numbers = filled.every(value => NUMBER.test(value));
    if (numbers) {
      if (set.size > filled.length * 0.9 && !numbered(filled)) return;
      if (filled.filter(value => /\.\d*[1-9]/.test(value)).length > filled.length * 0.1) return;
    }
    // An identifier takes many values; an activity or resource column few.
    if (set.size < 5 || set.size < filled.length * 0.05) return;
    usable.push({ name, index, values, set, numbers });
  });
  let best: LinkColumnGuess | null = null;
  for (const earlier of usable) for (const later of usable) {
    if (earlier === later) continue;
    let filled = 0, found = 0, same = 0;
    for (let row = 0; row < rows.length; row++) {
      const value = later.values[row];
      if (value === "") continue;
      filled++;
      if (value === earlier.values[row]) same++;
      else if (earlier.set.has(value)) found++;
    }
    if (found < 5 || found < filled * 0.5 || same > filled * 0.5) continue;
    if ((!best || found > best.references) && !shared(earlier)) best = { out: earlier.name, in: later.name, references: found };
  }
  return best;
}

/** Reads up to `limit` events of the open log and guesses its link columns. */
export async function guessOpenLogLinkColumns(schema: LogQuerySchema, skip: readonly string[], signal?: AbortSignal, limit = 20000): Promise<LinkColumnGuess | null> {
  if (!schema.sqlite_available) return null;
  const table = schema.table_name.replaceAll('"', '""');
  const result = await requestLogQuery(schema, "sqlite", `SELECT * FROM "${table}"`, limit, signal);
  return guessLinkColumns(result.columns, result.rows, [schema.event_index_column, HOLD_COLUMN, ...skip], schema.roles?.case ?? "case:concept:name");
}
