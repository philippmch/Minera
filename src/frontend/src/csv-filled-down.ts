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
import { changeTime } from "./csv-activity-join";
import { looksLikeDate } from "./csv-column-guess";
import { dayFirstDates, fileRewrittenInPieces } from "./csv-date-time";
import { looseTimeText } from "./loose-times";

/**
 * How many of the first columns are written on the first row of each group only; 0 for any other table. The first
 * column is empty on a fifth of the rows at least and never where the row is first of the table, its values differ
 * from one filled row to the next, and the rows it is empty on hold other values. The columns next to it empty on all
 * of those rows go with it (a column of dates or one empty throughout does not).
 */
export function groupedColumns(names: readonly string[], rows: readonly string[][]): number {
  const at = (row: readonly string[], index: number) => (row[index] ?? "").trim();
  if (names.length < 3 || rows.length < 4 || !at(rows[0], 0) || looksLikeDate(at(rows[0], 0))) return 0;
  // Round LM-C120: the first day of a plan's days, each with as many cells as there was work.
  if (looksLikeDate(names[0].trim())) return 0;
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

/**
 * Round LM-C120: the column of a logbook's days, written on the first line of each day only; -1 where there is none.
 *
 *   Date        Time   Order  What
 *   03.03.2025  08:10  4711   Received
 *               08:25  4712   Received
 *   04.03.2025  07:55  4711   Shipped
 *
 * The times below stood on no day, and their steps were left out. The days go one way down the table and none is
 * written twice in a row; where another column has dates of its own, an empty one says that something has not happened.
 */
export function dayOnceColumn(names: readonly string[], rows: readonly string[][]): number {
  if (names.length < 3 || rows.length < 4) return -1;
  const at = (row: readonly string[], index: number) => (row[index] ?? "").trim();
  const days = names.map((_, index) => index).filter((index) => rows.some((row) => looksLikeDate(at(row, index))));
  if (days.length !== 1) return -1;
  const day = days[0], values = rows.map((row) => at(row, day)), written = values.filter(Boolean), blank = rows.filter((row) => !at(row, day));
  if (!values[0] || written.length < 2 || blank.length < rows.length * 0.2 || !written.every((value) => looksLikeDate(value) && !/\d:\d\d/.test(value.replace(MIDNIGHT, "")))) return -1;
  const dayFirst = dayFirstDates(written.map((value) => value.replace(MIDNIGHT, ""))), times = written.map((value) => { const text = value.replace(MIDNIGHT, ""), time = changeTime(text, dayFirst); return Number.isNaN(time) ? Date.parse(looseTimeText(text, dayFirst) ?? "") : time; });
  if (times.some(Number.isNaN)) return -1;
  const on = times.slice(1).filter((time, index) => time > times[index]).length, back = times.slice(1).filter((time, index) => time < times[index]).length;
  if (Math.max(on, back) < (times.length - 1) * 0.9) return -1;
  // The rows below a day hold what the first of them holds.
  return blank.filter((row) => row.filter((value) => value.trim()).length >= 2).length >= blank.length * 0.8 ? day : -1;
}
const MIDNIGHT = /[ T]00:00(:00(\.0+)?)?$/;

/** The CSV text with the empty cells of one column read as the last value above; `above` carries on to the next piece. */
export function withColumnFilledDown(text: string, delimiter: string, column: number, above: string[] = []): string {
  return csvRecords(text, false, Number.POSITIVE_INFINITY).map((record, index) => {
    if (index === 0) return record;
    const values = Array.from(csvHeaderNames(record, delimiter));
    if ((values[column] ?? "").trim()) { above[0] = values[column]; return record; }
    if (above[0] === undefined || values.every((value) => !value.trim())) return record;
    values[column] = above[0];
    return values.map((value) => cell(value, delimiter)).join(delimiter);
  }).join("\n") + "\n";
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

/** Round LM-C131: "the same as above", as people write it: ", 〃, -"-, do., dto., idem. */
const DITTO = /^(?:[-–—\s]*(?:["“”„″〃]{1,2}|'{2}|’’|,,)[-–—\s]*|(?:do|dto|dito|ditto|idem|id|ibid|s\. ?o|same(?: as above)?|wie oben|siehe oben|↓)\.?)$/i;
/** The columns in which such marks stand for the value above. */
export function dittoColumns(names: readonly string[], rows: readonly (readonly string[])[]): number[] {
  const holding = (fewest: number) => names.flatMap((_, at) => {
    const values = rows.map((row) => (row[at] ?? "").trim()), marks = values.filter((value) => DITTO.test(value)).length, first = values.find(Boolean);
    return marks >= fewest && first !== undefined && !DITTO.test(first) ? [at] : [];
  });
  // Where they stand in one column, a single one in another says the same.
  return holding(Math.max(2, rows.length * 0.05)).length ? holding(1) : [];
}
/** The CSV text with each mark read as the last value above it in its column; `above` carries on to the next piece. */
export function withoutDittos(text: string, delimiter: string, columns: readonly number[], above: string[] = []): string {
  return csvRecords(text, false, Number.POSITIVE_INFINITY).map((record, index) => {
    if (index === 0) return record;
    const values = Array.from(csvHeaderNames(record, delimiter));
    let read = false;
    for (const at of columns) {
      const value = (values[at] ?? "").trim();
      if (DITTO.test(value)) { if (above[at] !== undefined) { values[at] = above[at]; read = true; } } else if (value) above[at] = values[at];
    }
    return read ? values.map((value) => cell(value, delimiter)).join(delimiter) : record;
  }).join("\n") + "\n";
}

const dittoNames = new WeakMap<File, string[]>();
const filledNames = new WeakMap<File, string[]>();
/** The columns of an opened file whose empty cells were read as the value above. */
export const filledDownColumns = (file: File | null | undefined): string[] => (file && filledNames.get(file)) ?? [];
export function keepFilledDown(from: File, to: File): void { const names = filledNames.get(from); if (names) filledNames.set(to, names); const marked = dittoNames.get(from); if (marked) dittoNames.set(to, marked); }

/** The file with its cases written on each of their rows, or null for a table that has them already. */
export async function fileWithFilledDown(file: File, sample: string, truncated: boolean): Promise<File | null> {
  const header = csvHeaderLine(sample);
  if (!header) return null;
  const rowsText = csvDataRows(sample, truncated, 400);
  const delimiter = delimiterForHeader(file.name, header, rowsText.slice(0, 200)) ?? ",";
  const names = csvHeaderNames(header, delimiter);
  const rows = rowsText.map((row) => csvHeaderNames(row, delimiter)).filter((row) => row.some((value) => value.trim()));
  const marked = dittoColumns(names, rows);
  if (marked.length) {
    const last: string[] = [], written = await fileRewrittenInPieces(file, (text) => withoutDittos(text, delimiter, marked, last)), then = await fileWithFilledDown(written, await written.slice(0, 1 << 16).text(), written.size > 1 << 16) ?? written;
    dittoNames.set(then, marked.map((at) => names[at].trim() || `column ${at + 1}`));
    return then;
  }
  const count = groupedColumns(names, rows), above: string[] = [];
  if (!count) {
    const day = dayOnceColumn(names, rows);
    if (day < 0) return null;
    const dated = await fileRewrittenInPieces(file, (text) => withColumnFilledDown(text, delimiter, day, above));
    filledNames.set(dated, [names[day].trim() || `column ${day + 1}`]);
    return dated;
  }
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

/** "The marks in “Order” and “Date” that say “the same” are read as the value above them.", or null. */
export function dittosText(file: File | null | undefined): string | null {
  const names = file && dittoNames.get(file);
  if (!names) return null;
  const quoted = names.map((name) => `“${name}”`);
  return `The ditto marks in ${quoted.length < 2 ? quoted.join("") : `${quoted.slice(0, -1).join(", ")} and ${quoted[quoted.length - 1]}`} are read as the value above them.`;
}
