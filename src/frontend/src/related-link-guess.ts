// Which two columns of the open log link its events (round KU): a column
// whose values name other events' documents, such as a goods receipt's
// "RefDoc" holding the purchase order's "DocNo". Link analysis needs those
// two columns; with the default (case ID to case ID) it links nothing a
// person asked about.
import { requestLogQuery, type LogQuerySchema, type QueryCell } from "./log-query";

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

const DATE_LIKE = /^\d{4}-\d{2}-\d{2}|^\d{1,2}[./-]\d{1,2}[./-]\d{2,4}/;

/**
 * The column pair that links most events, or null: the later column's values
 * must mostly (half or more of its filled cells, and at least 5 events) be
 * values of the earlier column found on another row, and it must not just
 * repeat the earlier column on the same row. Times, numbers and columns of
 * few values (activity names, resources) are no document numbers.
 */
export function guessLinkColumns(columns: readonly string[], rows: readonly QueryCell[][], skip: readonly string[] = []): LinkColumnGuess | null {
  const usable: { name: string; index: number; values: string[]; set: Set<string> }[] = [];
  columns.forEach((name, index) => {
    if (skip.includes(name)) return;
    const values = rows.map(row => text(row[index]));
    const filled = values.filter(value => value !== "");
    if (filled.length < 5) return;
    const set = new Set(filled);
    if (filled.some(value => DATE_LIKE.test(value)) && filled.filter(value => DATE_LIKE.test(value)).length > filled.length / 2) return;
    if (filled.every(value => /^[+-]?\d+(?:\.\d+)?$/.test(value)) && set.size > filled.length * 0.9) return;
    // An identifier takes many values; an activity or resource column few.
    if (set.size < 5 || set.size < filled.length * 0.05) return;
    usable.push({ name, index, values, set });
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
    if (!best || found > best.references) best = { out: earlier.name, in: later.name, references: found };
  }
  return best;
}

/** Reads up to `limit` events of the open log and guesses its link columns. */
export async function guessOpenLogLinkColumns(schema: LogQuerySchema, skip: readonly string[], signal?: AbortSignal, limit = 20000): Promise<LinkColumnGuess | null> {
  if (!schema.sqlite_available) return null;
  const table = schema.table_name.replaceAll('"', '""');
  const result = await requestLogQuery(schema, "sqlite", `SELECT * FROM "${table}"`, limit, signal);
  return guessLinkColumns(result.columns, result.rows, [schema.event_index_column, ...skip]);
}
