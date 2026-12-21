// CSV exports often keep the date and the time of day of an event in two
// columns ("Date" 2024-03-01, "Time" 13:45). A log needs one timestamp, so
// the column picker offers the two together: the browser adds a column that
// joins them ("2024-03-01 13:45") and opens the log with it as the timestamp.

import {CSV_HEADER_DELIMITERS, csvHeaderNames, csvRecords} from "./app-logic";
import {utf8TableFile} from "./opened-log-file";
import {zonedTimeText} from "./zoned-times";

const DATE_ONLY = [/^\d{4}[-/.]\d{1,2}[-/.]\d{1,2}$/, /^\d{1,2}[-/.]\d{1,2}[-/.]\d{2,4}$/];
const TIME_OF_DAY = /^\d{1,2}:\d{2}(?::\d{2}(?:[.,]\d+)?)?(?:\s*[AaPp]\.?[Mm]\.?)?$/;

export const looksLikeDateOnly = (value: string): boolean => DATE_ONLY.some(pattern => pattern.test(value.trim()));
export const looksLikeTimeOfDay = (value: string): boolean => TIME_OF_DAY.test(value.trim());

/** The value the Timestamp menu uses for "date column + time column". */
export const COMBINED_TIMESTAMP = "\u0000date+time";

export interface DateTimeColumns {date: string; time: string; name: string}

/**
 * A column whose sampled values are dates without a time and one whose values are times of day without a date (at
 * least 80% of the filled values each), the first of each, with the name the joined column gets; null when the file
 * has no such pair.
 */
export function splitDateTimeColumns(names: readonly string[], rows: readonly string[][]): DateTimeColumns | null {
  const share = (index: number, test: (value: string) => boolean) => {
    const values = rows.map(row => (row[index] ?? "").trim()).filter(value => value !== "");
    return values.length > 0 && values.filter(test).length >= values.length * 0.8;
  };
  const date = names.findIndex((_, index) => share(index, looksLikeDateOnly));
  const time = names.findIndex((_, index) => index !== date && share(index, looksLikeTimeOfDay));
  if (date < 0 || time < 0) return null;
  let name = `${names[date]} ${names[time]}`.trim() || "timestamp";
  for (let suffix = 2; names.includes(name); suffix += 1) name = `${names[date]} ${names[time]} ${suffix}`;
  return {date: names[date], time: names[time], name};
}

const field = (value: string, delimiter: string) => value.includes(delimiter) || /["\r\n]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value;

/**
 * The CSV text with the date and time-of-day columns joined into one, `columns.name`, holding each row's date and
 * time joined by a space (the date alone when the time is empty, empty without a date). Round LM-C37: the joined
 * column takes the date column's place and the time column goes: the two said nothing the timestamp does not, and
 * the opened log, its exports and its attribute lists carried all three. Every other field is written as it was read.
 */
export function withDateTimeColumn(text: string, delimiter: string, columns: DateTimeColumns): string {
  const records = csvRecords(text, false, Number.POSITIVE_INFINITY);
  if (!records.length) return text;
  const header = csvHeaderNames(records[0], delimiter), date = header.indexOf(columns.date), time = header.indexOf(columns.time);
  if (date < 0 || time < 0) throw new Error(`The file has no "${date < 0 ? columns.date : columns.time}" column.`);
  const joined = (values: string[], cell: string) => {
    values[date] = cell;
    if (time < values.length) values.splice(time, 1);
    return values.map(value => field(value, delimiter)).join(delimiter);
  };
  const lines = [joined(header, columns.name)];
  for (let index = 1; index < records.length; index += 1) {
    const values = csvHeaderNames(records[index], delimiter), day = (values[date] ?? "").trim(), clock = (values[time] ?? "").trim();
    lines.push(joined(values, day ? clock ? `${day} ${clock}` : day : ""));
  }
  return lines.join("\n") + "\n";
}

/**
 * The file with the date and time-of-day columns joined (read as UTF-8, or as
 * Windows-1252 when it is not UTF-8), a few megabytes at a time: round LM-C6
 * found the whole-file join of a 108 MB export holding the text three times
 * over (the file, its records, the joined lines), and a file of a few hundred
 * megabytes past the browser's longest string.
 */
export async function fileWithDateTimeColumn(file: File, delimiter: string, columns: DateTimeColumns): Promise<File> {
  return fileRewrittenInPieces(file, (text) => withDateTimeColumn(text, delimiter, columns));
}

/**
 * Round LM-C5: whether a sampled timestamp column writes its times with a
 * zone name ("2024-01-15 10:00:00 CET", "Mon Jan 15 10:00:00 CET 2024",
 * "... Europe/Berlin") rather than an offset: at least 80% of its filled
 * values. The CSV reader (like pandas) keeps such times as text, so the log
 * would open without a single duration.
 */
export function zoneNamedColumn(rows: readonly string[][], index: number): boolean {
  if (index < 0) return false;
  const values = rows.map(row => (row[index] ?? "").trim()).filter(value => value !== "");
  return values.length > 0 && values.filter(value => zonedTimeText(value) !== null).length >= values.length * 0.8;
}

/**
 * The CSV text with each cell of the column that `convert` reads written as
 * it returns it (a zone-named or Unix time as an ISO time with its offset,
 * the same instant); rows whose cell it does not read are written back as
 * they were read.
 */
export function withReadableTimes(text: string, delimiter: string, column: string, convert: (value: string) => string | null): string {
  const records = csvRecords(text, false, Number.POSITIVE_INFINITY);
  if (!records.length) return text;
  const index = csvHeaderNames(records[0], delimiter).indexOf(column);
  if (index < 0) throw new Error(`The file has no "${column}" column.`);
  const lines = [records[0]];
  for (let row = 1; row < records.length; row += 1) {
    const values = csvHeaderNames(records[row], delimiter);
    const written = values[index] === undefined ? null : convert(values[index]);
    if (written === null) { lines.push(records[row]); continue; }
    values[index] = written;
    lines.push(values.map(value => field(value, delimiter)).join(delimiter));
  }
  return lines.join("\n") + "\n";
}

/** withReadableTimes for zone-named times ("2024-01-15 10:00:00 CET" becomes "2024-01-15T10:00:00+01:00"). */
export const withZonedTimes = (text: string, delimiter: string, column: string): string =>
  withReadableTimes(text, delimiter, column, zonedTimeText);

// Round LM-C5: Unix times. Database, telemetry and API exports often write a
// time as seconds (or milliseconds, ...) since 1970: the CSV reader, like
// pandas, keeps such a column as numbers, so the log opened without a single
// time. A column whose values are whole numbers of one unit between 1990 and
// 2100 reads as such times.
const UNIX_UNITS: ReadonlyArray<{name: string; ms: number}> = [
  {name: "seconds", ms: 1000}, {name: "milliseconds", ms: 1}, {name: "microseconds", ms: 1e-3}, {name: "nanoseconds", ms: 1e-6},
];
const UNIX_FROM = Date.UTC(1990, 0, 1), UNIX_TO = Date.UTC(2100, 0, 1);
const UNIX_NUMBER = /^\d{9,19}(\.\d+)?$/;

/** The unit of a sampled column of Unix times (at least 80% of its filled values, all of one unit), else null. */
export function unixTimeUnit(rows: readonly string[][], index: number): {name: string; ms: number} | null {
  if (index < 0) return null;
  const values = rows.map(row => (row[index] ?? "").trim()).filter(value => value !== "");
  if (!values.length) return null;
  for (const unit of UNIX_UNITS) {
    const fits = values.filter(value => {
      if (!UNIX_NUMBER.test(value) || (unit.ms < 1000 && value.includes("."))) return false;
      const time = Number(value) * unit.ms;
      return time >= UNIX_FROM && time < UNIX_TO;
    }).length;
    if (fits >= values.length * 0.8) return unit;
  }
  return null;
}

/** A Unix time of the unit as an ISO UTC time ("1293715920" seconds: "2010-12-30T13:32:00Z"); null for other text. */
export function unixTimeText(value: string, unit: {ms: number}): string | null {
  const text = value.trim();
  if (!UNIX_NUMBER.test(text)) return null;
  // Whole milliseconds; nanoseconds beyond 2^53 lose only their last digits.
  const time = Math.round(Number(text) * unit.ms);
  if (!(time >= UNIX_FROM && time < UNIX_TO)) return null;
  const iso = new Date(time).toISOString();
  return time % 1000 === 0 ? `${iso.slice(0, 19)}Z` : iso;
}

// Round LM-C11: Excel date serials. A sheet whose time cells have the General
// (or a number) format, saved as CSV or opened as .xlsx, writes each time as
// days since 1899-12-30 ("45400.344444" is 2024-04-18 08:16); the CSV reader
// keeps them as numbers, so the log opened with no time read at all and no
// word why. A column of such numbers between 1990 and 2100 reads as the wall
// times they are (Excel keeps no zone), to the nearest second.
const EXCEL_SERIAL = /^\d{5}(\.\d+)?$/;
const EXCEL_FROM = 32874, EXCEL_TO = 73051; // 1990-01-01, 2100-01-01

/** Whether a sampled column holds Excel date serials (at least 80% of its filled values). */
export function excelSerialColumn(rows: readonly string[][], index: number): boolean {
  if (index < 0) return false;
  const values = rows.map(row => (row[index] ?? "").trim()).filter(value => value !== "");
  return values.length > 0 && values.filter(value => excelSerialText(value) !== null).length >= values.length * 0.8;
}

/** An Excel date serial as the wall time it shows ("45400.344444": "2024-04-18T08:16:00"); null for other text. */
export function excelSerialText(value: string): string | null {
  const text = value.trim();
  if (!EXCEL_SERIAL.test(text)) return null;
  const serial = Number(text);
  if (!(serial >= EXCEL_FROM && serial < EXCEL_TO)) return null;
  const iso = new Date(Date.UTC(1899, 11, 30) + Math.round(serial * 86400) * 1000).toISOString();
  return iso.slice(0, 19);
}

// Round LM-C11: two more ways systems write times that the CSV reader keeps
// as text or numbers. Oracle's default timestamp ("18-APR-24 08.16.00.000000
// AM", SQL Developer and many database exports) and compact digits
// ("20240418081600", "202404180816", "20240418", SAP and mainframe exports).
// Both open with no time read, each case's events ordered by that text.
const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
const ORACLE_TIME = /^(\d{1,2})-([a-z]{3})-(\d{2}|\d{4})(?:\s+(\d{1,2})[.:](\d{2})(?:[.:](\d{2})(?:[.,](\d{1,9}))?)?(?:\s*([ap]\.?m\.?))?)?$/i;
const COMPACT_TIME = /^(\d{4})(\d{2})(\d{2})(?:[T ]?(\d{2})(\d{2})(\d{2})?)?$/;

function wallTime(year: number, month: number, day: number, hour = 0, minute = 0, second = 0, fraction = ""): string | null {
  if (year < 1900 || year >= 2100 || month < 1 || month > 12 || day < 1 || hour > 23 || minute > 59 || second > 59) return null;
  const date = new Date(Date.UTC(year, month - 1, day));
  if (date.getUTCDate() !== day) return null;
  const two = (value: number) => String(value).padStart(2, "0");
  const digits = fraction.replace(/0+$/, "").slice(0, 6);
  return `${year}-${two(month)}-${two(day)}T${two(hour)}:${two(minute)}:${two(second)}${digits ? `.${digits}` : ""}`;
}

/** An Oracle-style or compact-digit time as an ISO wall time ("18-APR-24 08.16.00.000000 PM": "2024-04-18T20:16:00"); null for other text. */
export function writtenTimeText(value: string): string | null {
  const text = value.trim();
  const oracle = ORACLE_TIME.exec(text);
  if (oracle) {
    const month = MONTHS.indexOf(oracle[2].toLowerCase()) + 1;
    if (!month) return null;
    // Two-digit years as Oracle's RR: 00-49 in this century, 50-99 in the last.
    const year = oracle[3].length === 4 ? Number(oracle[3]) : Number(oracle[3]) + (Number(oracle[3]) < 50 ? 2000 : 1900);
    let hour = Number(oracle[4] ?? 0);
    const half = oracle[8]?.toLowerCase().replace(/\./g, "");
    if (half) { if (hour < 1 || hour > 12) return null; hour = hour % 12 + (half === "pm" ? 12 : 0); }
    return wallTime(year, month, Number(oracle[1]), hour, Number(oracle[5] ?? 0), Number(oracle[6] ?? 0), oracle[7] ?? "");
  }
  const compact = COMPACT_TIME.exec(text);
  if (compact) {
    const [, year, month, day, hour, minute, second] = compact;
    const time = wallTime(Number(year), Number(month), Number(day), Number(hour ?? 0), Number(minute ?? 0), Number(second ?? 0));
    return time && Number(year) >= 1990 ? time : null;
  }
  return null;
}

/** Whether a sampled column writes its times in Oracle's or compact digits (at least 80% of its filled values). */
export function writtenTimeColumn(rows: readonly string[][], index: number): boolean {
  if (index < 0) return false;
  const values = rows.map(row => (row[index] ?? "").trim()).filter(value => value !== "");
  return values.length > 0 && values.filter(value => writtenTimeText(value) !== null).length >= values.length * 0.8;
}

/**
 * Round LM-C5: how a sampled timestamp column must be rewritten before the
 * CSV reader can read it (zone names, Unix times or, round LM-C11, Excel date
 * serials, Oracle-style or compact-digit times), else null.
 */
export function timeColumnRewrite(rows: readonly string[][], index: number): {kind: "zone names" | "unix" | "excel" | "written"; unit?: string; convert: (value: string) => string | null} | null {
  if (zoneNamedColumn(rows, index)) return {kind: "zone names", convert: zonedTimeText};
  // Before Unix times: "202404180816" also reads as milliseconds (in 2034).
  if (writtenTimeColumn(rows, index)) return {kind: "written", convert: writtenTimeText};
  const unit = unixTimeUnit(rows, index);
  if (unit) return {kind: "unix", unit: unit.name, convert: (value) => unixTimeText(value, unit)};
  return excelSerialColumn(rows, index) ? {kind: "excel", convert: excelSerialText} : null;
}

/**
 * Where the text's last complete record ends (after its line break), reading
 * quotes as csvRecords does (a quote opens a field only at a record start or
 * after a delimiter); 0 when no record is complete.
 */
export function completeRecordsEnd(text: string): number {
  let quoted = false, start = 0, end = 0;
  for (let i = 0; i < text.length; i += 1) {
    const c = text[i];
    if (quoted) {
      if (c === '"') { if (text[i + 1] === '"') i += 1; else quoted = false; }
      continue;
    }
    if (c === '"' && (i === start || (CSV_HEADER_DELIMITERS as readonly string[]).includes(text[i - 1]))) { quoted = true; continue; }
    if (c === "\n" || c === "\r") { start = i + 1; end = i + 1; }
  }
  return end;
}

/**
 * The file with the column's times rewritten by `convert` (read as UTF-8, or
 * as Windows-1252 when it is not UTF-8), a few megabytes at a time, so a log
 * of millions of rows is never one string.
 */
export async function fileWithReadableTimes(file: File, delimiter: string, column: string, convert: (value: string) => string | null): Promise<File> {
  return fileRewrittenInPieces(file, (text) => withReadableTimes(text, delimiter, column, convert));
}

/**
 * The file (read as UTF-8, or as Windows-1252 when it is not UTF-8) written
 * through `rewrite` a few megabytes at a time: each piece of whole records goes
 * through it behind the header line, and the header it writes is kept once.
 * The new file is named `name` (the file's own name by default).
 */
export async function fileRewrittenInPieces(file: File, rewrite: (text: string) => string, name = file.name): Promise<File> {
  const reader = (await utf8TableFile(file)).stream().pipeThrough(new TextDecoderStream()).getReader();
  const parts: string[] = [];
  let carry = "", header: string | null = null;
  const take = (text: string) => {
    if (!text) return;
    // The header goes through once; later pieces are rows under it.
    const body = header === null ? text : `${header}\n${text}`;
    const written = rewrite(body);
    if (header === null) {
      header = csvRecords(body, false, 1)[0] ?? "";
      parts.push(written);
    } else parts.push(written.slice(written.indexOf("\n") + 1));
  };
  for (;;) {
    const {done, value} = await reader.read();
    if (done) break;
    carry += value;
    if (carry.length < 1 << 22) continue;
    const end = completeRecordsEnd(carry);
    if (!end) continue;
    take(carry.slice(0, end));
    carry = carry.slice(end);
  }
  take(carry);
  return new File(parts, name, {type: file.type || "text/csv", lastModified: file.lastModified});
}

/** The file with its zone-named times written with offsets. */
export const fileWithZonedTimes = (file: File, delimiter: string, column: string): Promise<File> =>
  fileWithReadableTimes(file, delimiter, column, zonedTimeText);
