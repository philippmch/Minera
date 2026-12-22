// Round LM-C72: tables without a row of column names. Database extracts ("COPY … TO", sqlplus, bcp), log files
// written by a program and rows copied out of a sheet start with the first event. That event was taken for the
// header: the picker offered columns called "10023" and "2025-02-03 08:05", and the event was missing from the log.
// Such a file is told by its first record holding a time where the records below hold times too; its columns are then
// numbered ("Column 1", as JSON rows of values are), and the picker lets them be named.
import { csvHeaderNames, csvRecords, delimiterForHeader, suggestCsvColumns } from "./app-logic";
import { looksLikeDate } from "./csv-column-guess";
import { unixTimeUnit } from "./csv-date-time";
import { dashedDate } from "./csv-milestones";

const NUMBERED = /^Column \d+$/;
/** Whether the columns are numbered for want of names. */
export const numberedColumns = (names: readonly string[]): boolean => names.length > 1 && names.every((name) => NUMBERED.test(name));

const cell = (value: string, delimiter: string) => value.includes(delimiter) || /["\r\n]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value;

/** The delimiter and the number of columns of records that start with a row of data; null when the first record names the columns. */
export function headerlessTable(name: string, records: readonly string[]): { delimiter: string; columns: number } | null {
  if (records.length < 2) return null;
  const delimiter = delimiterForHeader(name, records[0], records.slice(1)) ?? ",";
  const first = csvHeaderNames(records[0], delimiter).map((value) => value.trim());
  if (first.length < 2) return null;
  const rows = records.slice(1).map((record) => csvHeaderNames(record, delimiter).map((value) => value.trim()));
  if (rows.filter((row) => row.length === first.length).length < rows.length * 0.8) return null;
  // Names among the values ("Activity" beside a stray date) are a header all the same.
  if (Object.values(suggestCsvColumns(first)).some((column) => column !== undefined)) return null;
  const timed = first.some((value, index) => {
    if (!value) return false;
    const below = rows.map((row) => row[index] ?? "").filter(Boolean);
    if (!below.length) return false;
    if (looksLikeDate(value)) return below.filter(looksLikeDate).length >= below.length * 0.8;
    if (dashedDate(value)) return below.every((other) => dashedDate(other) !== null);
    return unixTimeUnit([[value]], 0) !== null && unixTimeUnit(below.map((other) => [other]), 0)?.name === unixTimeUnit([[value]], 0)!.name && first.some((other) => /\p{L}/u.test(other));
  });
  return timed ? { delimiter, columns: first.length } : null;
}

/** The file with a header of numbered columns above its first row, or null when it has its own. */
export function withNumberedColumns(file: File, sample: string, truncated: boolean): File | null {
  const found = headerlessTable(file.name, csvRecords(sample, truncated, 21));
  if (!found) return null;
  const header = Array.from({ length: found.columns }, (_, index) => `Column ${index + 1}`).join(found.delimiter);
  const mark = sample.charCodeAt(0) === 0xfeff ? 3 : 0;
  return new File([`${header}\n`, mark ? file.slice(mark) : file], file.name, { type: file.type || "text/csv", lastModified: file.lastModified });
}

/** What is wrong with the names typed for numbered columns: two alike, or one another column has. Null: nothing. */
export function columnNamesProblem(names: readonly string[], typed: Readonly<Record<string, string>>): string | null {
  const final = names.map((name) => typed[name]?.trim() || name), twice = final.find((name, index) => final.indexOf(name) !== index);
  return twice === undefined ? null : `Two columns are named “${twice}”. Give each its own name.`;
}

/** The table with the columns' typed names in its header line. */
export async function fileWithColumnNames(file: File, delimiter: string, typed: Readonly<Record<string, string>>): Promise<File> {
  const line = csvRecords(await file.slice(0, 1 << 16).text(), false, 1)[0] ?? "";
  const names = csvHeaderNames(line, delimiter).map((name) => cell(typed[name]?.trim() || name, delimiter));
  const mark = new Uint8Array(await file.slice(0, 3).arrayBuffer());
  const skipped = mark[0] === 0xef && mark[1] === 0xbb && mark[2] === 0xbf ? 3 : 0;
  return new File([names.join(delimiter), file.slice(skipped + new TextEncoder().encode(line).length)], file.name, { type: file.type || "text/csv", lastModified: file.lastModified });
}
