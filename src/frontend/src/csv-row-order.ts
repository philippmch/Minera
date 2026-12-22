// Round LM-C82: a table without any times.
//
// A list of steps written down by hand, a survey or a course's exercise has cases and steps, sometimes their
// position ("1, 2, 3"), and no date at all. The picker asked for a timestamp there was none for, and the log could
// not open. It opens in the order of its rows (or of the position) here, every step at one made-up date, so that
// the map, the variants and the models read right and no duration is invented.
import { csvHeaderNames, csvRecords } from "./app-logic";
import { utf8TableFile } from "./opened-log-file";

/** The picker's timestamp of a table that has none. */
export const ROW_ORDER = "\u0000row order";
/** The date every step stands at. */
export const NO_DATE = "2000-01-01";
const COLUMN = "Timestamp (none in the file)";

const POSITION = /^(?:position|pos|sequence|seq|order|index|rank|step|event|activity|schritt|reihenfolge|rang|paso|orden|etape|ordre|volgorde)?[\s_.\-]*(?:no|nr|num|number|nummer|index|id|position|order|seq|sequence|#)?\.?$/i;
/** A column that counts the steps of each case ("Position", "Step no"), or null: whole numbers, none twice in a case. */
export function positionColumn(names: readonly string[], rows: readonly string[][], caseColumn: string | undefined, skip: readonly string[] = []): string | null {
  const caseAt = names.indexOf(caseColumn ?? "");
  if (caseAt < 0) return null;
  return names.find((name, at) => {
    if (at === caseAt || !name.trim() || skip.includes(name) || !POSITION.test(name.trim())) return false;
    const seen = new Set<string>();
    return rows.length > 0 && rows.every((row) => { const value = (row[at] ?? "").trim(), key = `${row[caseAt]}\u0000${value}`; if (!/^\d{1,9}$/.test(value) || seen.has(key)) return false; seen.add(key); return true; });
  }) ?? null;
}

const cell = (value: string, delimiter: string) => value.includes(delimiter) || /["\r\n]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value;
/** The new column's name; one of a table that has it already is numbered. */
export const orderColumnName = (names: readonly string[]): string => { let name = COLUMN; for (let n = 2; names.includes(name); n++) name = `${COLUMN} ${n}`; return name; };

/** The table with a column that holds the one date, its rows in the order of `position` within each case where that is given. */
export async function fileInRowOrder(file: File, delimiter: string, caseColumn: string, position: string | null): Promise<{ file: File; column: string }> {
  const [header, ...records] = csvRecords(await (await utf8TableFile(file)).text(), false, Number.POSITIVE_INFINITY);
  const names = csvHeaderNames(header ?? "", delimiter), column = orderColumnName(names), at = position === null ? -1 : names.indexOf(position), caseAt = names.indexOf(caseColumn);
  let rows = records;
  if (at >= 0 && caseAt >= 0) {
    // Each case's rows are put in order among the places they stand at; the cases keep theirs.
    const cases = new Map<string, Array<{ place: number; position: number }>>();
    records.forEach((record, place) => { const values = csvHeaderNames(record, delimiter), list = cases.get(values[caseAt] ?? ""), item = { place, position: Number((values[at] ?? "").trim() || Number.NaN) }; if (list) list.push(item); else cases.set(values[caseAt] ?? "", [item]); });
    rows = [...records];
    for (const items of cases.values()) {
      const ordered = [...items].sort((a, b) => (Number.isNaN(a.position) ? Infinity : a.position) - (Number.isNaN(b.position) ? Infinity : b.position) || a.place - b.place);
      items.forEach((item, index) => { rows[item.place] = records[ordered[index].place]; });
    }
  }
  const parts: string[] = [`${header}${delimiter}${cell(column, delimiter)}\n`];
  for (let start = 0; start < rows.length; start += 20_000) parts.push(rows.slice(start, start + 20_000).map((row) => `${row}${delimiter}${NO_DATE}\n`).join(""));
  const made = new File(parts, file.name, { type: file.type || "text/csv", lastModified: file.lastModified });
  ordered.set(made, position ?? "");
  return { file: made, column };
}

const ordered = new WeakMap<File, string>();
/** Whether an opened table has no times of its own. A log opened again by a reload is known by its timestamp column. */
export const hasNoTimes = (file: File | null | undefined, timestampColumn?: string): boolean => !!file && (ordered.has(file) || !!timestampColumn?.startsWith(COLUMN));
export function keepRowOrder(from: File, to: File): void { const position = ordered.get(from); if (position !== undefined) ordered.set(to, position); }
/** What is said of such a log. */
export const rowOrderText = (file: File): string => `This log has no times. ${ordered.has(file) ? `The steps of each case are in the order of ${ordered.get(file) ? `“${ordered.get(file)}”` : "the rows"}` : "The steps of each case are in the order they were given"}, all on one made-up date (${NO_DATE}), so the map, the variants and the models hold, and durations, waits and dates say nothing.`;
