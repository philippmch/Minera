// Round LM-C63: a case written once above its events.
//
// Reports and sheets kept by hand often write the case (and its customer)
// on the first of its rows only, the cells below empty or merged with it:
//
//   Order  Customer  Step      Date
//   4711   Acme      Created   03.03.2025
//                    Approved  04.03.2025
//   4712   Bolt      Created   03.03.2025
//
// The rows without a case were left out as events of no case, so a log of
// 1,500 orders opened with one step each. Such cells now read as the value
// above them, in the columns written together with the first one.

import { CSV_ROLE_NAMES, csvDataRows, csvHeaderLine, csvHeaderNames, csvRecords, delimiterForHeader, suggestCsvColumns } from "./app-logic";
import { looksLikeDate } from "./csv-column-guess";
import { fileRewrittenInPieces } from "./csv-date-time";

/**
 * How many of the first columns are written on the first row of each group only; 0 for any other table. The first
 * column is empty on a fifth of the rows at least and never where the row is first of the table, its values differ
 * from one filled row to the next, and the rows it is empty on hold other values. The columns next to it empty on all
 * of those rows go with it (a column of dates or one empty throughout does not).
 */
export function groupedColumns(names: readonly string[], rows: readonly string[][]): number {
  const at = (row: readonly string[], index: number) => (row[index] ?? "").trim();
  if (names.length < 3 || rows.length < 4 || !at(rows[0], 0) || looksLikeDate(at(rows[0], 0))) return 0;
  const blank = rows.filter((row) => !at(row, 0)), heads = rows.filter((row) => at(row, 0));
  if (blank.length < rows.length * 0.2 || heads.length < 2) return 0;
  // A value again right after itself was written on each row, so an empty cell means something else there.
  if (heads.slice(1).some((row, index) => at(row, 0) === at(heads[index], 0))) return 0;
  let count = 1;
  while (count < names.length && heads.some((row) => at(row, count)) && !heads.some((row) => looksLikeDate(at(row, count))) && blank.every((row) => !at(row, count))) count++;
  // A case column of its own further on, filled on every row: the first column ("Invoice No") is one some events have.
  const suggested = suggestCsvColumns(names).caseColumn, own = CSV_ROLE_NAMES.find((role) => role.role === "caseColumn")!.native;
  const caseAt = names.findIndex((name) => name === suggested || own.includes(name));
  if (caseAt >= count && blank.some((row) => at(row, caseAt))) return 0;
  // Two columns at least are left for the step and its time, filled on the rows below.
  if (names.length - count < 2) return 0;
  const told = blank.filter((row) => row.slice(count).filter((value) => value.trim()).length >= 2).length;
  return told >= blank.length * 0.8 ? count : 0;
}

const cell = (value: string, delimiter: string) => value.includes(delimiter) || /["\r\n]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value;

/** The CSV text with the first `count` columns' empty cells filled from the row above that has the first of them; `above` carries on to the next piece. */
export function withFilledDown(text: string, delimiter: string, count: number, above: string[] = []): string {
  const records = csvRecords(text, false, Number.POSITIVE_INFINITY);
  return records.map((record, index) => {
    if (index === 0) return record;
    const values = csvHeaderNames(record, delimiter);
    if ((values[0] ?? "").trim()) { above.splice(0, above.length, ...values.slice(0, count)); return record; }
    // A row of nothing but delimiters separates two groups.
    if (!above.length || values.every((value) => !value.trim())) return record;
    return [...above, ...values.slice(count)].map((value) => cell(value, delimiter)).join(delimiter);
  }).join("\n") + "\n";
}

const filledNames = new WeakMap<File, string[]>();
/** The columns of an opened file whose empty cells were read as the value above. */
export const filledDownColumns = (file: File | null | undefined): string[] => (file && filledNames.get(file)) ?? [];
export function keepFilledDown(from: File, to: File): void { const names = filledNames.get(from); if (names) filledNames.set(to, names); }

/** The file with its cases written on each of their rows, or null for a table that has them already. */
export async function fileWithFilledDown(file: File, sample: string, truncated: boolean): Promise<File | null> {
  const header = csvHeaderLine(sample);
  if (!header) return null;
  const rowsText = csvDataRows(sample, truncated, 400);
  const delimiter = delimiterForHeader(file.name, header, rowsText.slice(0, 200)) ?? ",";
  const names = csvHeaderNames(header, delimiter);
  const count = groupedColumns(names, rowsText.map((row) => csvHeaderNames(row, delimiter)).filter((row) => row.some((value) => value.trim())));
  if (!count) return null;
  const above: string[] = [];
  const filled = await fileRewrittenInPieces(file, (text) => withFilledDown(text, delimiter, count, above));
  filledNames.set(filled, names.slice(0, count).map((name, index) => name.trim() || `column ${index + 1}`));
  return filled;
}

/** "“Order” and “Customer” are written once above the rows they go for: …" */
export function filledDownText(names: readonly string[]): string {
  const quoted = names.map((name) => `“${name}”`);
  const words = quoted.length < 2 ? quoted.join("") : `${quoted.slice(0, -1).join(", ")} and ${quoted[quoted.length - 1]}`;
  return `${words} ${names.length === 1 ? "is" : "are"} written only on the first row of each group in this file; the empty cells below are read as the value above them.`;
}
