// Round LM-C72: tables without a row of column names. Database extracts ("COPY … TO", sqlplus, bcp), log files
// written by a program and rows copied out of a sheet start with the first event. That event was taken for the
// header: the picker offered columns called "10023" and "2025-02-03 08:05", and the event was missing from the log.
// Such a file is told by its first record holding a time where the records below hold times too; its columns are then
// numbered ("Column 1", as JSON rows of values are), and the picker lets them be named.
import { airportNames } from "./airport-times";
import { csvHeaderLine, csvHeaderNames, csvRecords, delimiterForHeader, suggestCsvColumns } from "./app-logic";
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
  return fileWithHeader(file, delimiter, csvHeaderNames(line, delimiter).map((name) => typed[name]?.trim() || name));
}

/** The table with these names in its header line, a name for each column. */
export async function fileWithHeader(file: File, delimiter: string, names: readonly string[]): Promise<File> {
  const line = csvRecords(await file.slice(0, 1 << 16).text(), false, 1)[0] ?? "";
  const mark = new Uint8Array(await file.slice(0, 3).arrayBuffer());
  const skipped = mark[0] === 0xef && mark[1] === 0xbb && mark[2] === 0xbf ? 3 : 0;
  return new File([names.map((name) => cell(name, delimiter)).join(delimiter), file.slice(skipped + new TextEncoder().encode(line).length)], file.name, { type: file.type || "text/csv", lastModified: file.lastModified });
}

/** "Received (dd/mm/yyyy)": how the date is to be typed, said to whoever fills the sheet in. */
const HOW_TYPED = /\s*[([]\s*(?:dd?|mm?m?|yy(?:yy)?|jj(?:jj)?|tt?)(?:[-./ ]+(?:dd?|mm?m?|yy(?:yy)?|jj(?:jj)?|tt?)){1,2}(?:[ ,T]+hh?:mm(?::ss)?)?\s*[)\]]$/i;
/** Round LM-C315: SAP's tables, whose names stand before or behind a field's where two of them were joined ("BUDAT_MKPF", "EKKO-EBELN", "MSEG~BWART"). */
const SAP_TABLE = "MKPF|MSEG|MATDOC|EKKO|EKPO|EKBE|EKET|EBAN|RBKP|RSEG|BKPF|BSEG|ACDOCA|VBAK|VBAP|VBEP|VBUK|VBUP|VBFA|LIKP|LIPS|VBRK|VBRP|AFKO|AFPO|AFVC|AFVV|AFRU|AUFK|QMEL|QMIH|CDHDR|CDPOS|JEST|JCDS|LTAK|LTAP|LFA1|KNA1|MARA|MAKT";
const SAP_JOINED = new RegExp(`^(?:(?:${SAP_TABLE})[-_~.]([A-Z][A-Z\\d_]{2,})|([A-Z][A-Z\\d_]*[A-Z\\d])[-_~.](?:${SAP_TABLE}))$`);
const SAP_TABLES = new RegExp(`(?:${SAP_TABLE})[-_~.][A-Z]|[A-Z\\d][-_~.](?:${SAP_TABLE})`);
const sapField = (name: string): string => { const found = SAP_JOINED.exec(name.trim()); return found?.[1] ?? found?.[2] ?? name; };
/** Round LM-C120: names as one line each, without how their dates are to be typed; the same names where nothing is to be done. */
export function plainNames(names: readonly string[]): string[] {
  const plain = airportNames(names).map((name) => /[\r\n]/.test(name) || HOW_TYPED.test(name) ? name.replace(/\s+/g, " ").trim().replace(HOW_TYPED, "").trim() || name.replace(/\s+/g, " ").trim() : sapField(name));
  return plain.map((name, at) => name === names[at] || plain.filter((other) => other === name).length === 1 ? name : names[at].replace(/\s+/g, " ").trim());
}
/**
 * Round LM-C120: the file with every name of its header on one line. Excel breaks "Order no." over two lines in a narrow
 * column; a form sent with such a name arrives with another kind of line break, and the column was not found.
 */
export async function fileWithPlainNames(file: File, sample: string): Promise<File | null> {
  const line = csvHeaderLine(sample);
  if (!line || !/[\r\n]|[)\]]/.test(line) && !SAP_TABLES.test(line) && !/(?<![A-Za-z])A(?:LDT|IBT|OBT|TOT)(?![A-Za-z])/.test(line)) return null;
  const delimiter = delimiterForHeader(file.name, line, []) ?? ",", names = csvHeaderNames(line, delimiter), plain = plainNames(names);
  return plain.every((name, at) => name === names[at]) ? null : fileWithColumnNames(file, delimiter, Object.fromEntries(names.map((name, at) => [name, plain[at]])));
}
