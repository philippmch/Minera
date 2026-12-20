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
 * The CSV text with one more column, `columns.name`, holding each row's date and time joined by a space (the date
 * alone when the time is empty, empty without a date). Every other field is written back as it was read.
 */
export function withDateTimeColumn(text: string, delimiter: string, columns: DateTimeColumns): string {
  const records = csvRecords(text, false, Number.POSITIVE_INFINITY);
  if (!records.length) return text;
  const header = csvHeaderNames(records[0], delimiter), date = header.indexOf(columns.date), time = header.indexOf(columns.time);
  if (date < 0 || time < 0) throw new Error(`The file has no "${date < 0 ? columns.date : columns.time}" column.`);
  const lines = [`${records[0]}${delimiter}${field(columns.name, delimiter)}`];
  for (let index = 1; index < records.length; index += 1) {
    const values = csvHeaderNames(records[index], delimiter), day = (values[date] ?? "").trim(), clock = (values[time] ?? "").trim();
    lines.push(`${records[index]}${delimiter}${field(day ? clock ? `${day} ${clock}` : day : "", delimiter)}`);
  }
  return lines.join("\n") + "\n";
}

/**
 * The file with the joined date-and-time column added (read as UTF-8, or as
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

/**
 * Round LM-C5: how a sampled timestamp column must be rewritten before the
 * CSV reader can read it (zone names or Unix times), else null.
 */
export function timeColumnRewrite(rows: readonly string[][], index: number): {kind: "zone names" | "unix"; unit?: string; convert: (value: string) => string | null} | null {
  if (zoneNamedColumn(rows, index)) return {kind: "zone names", convert: zonedTimeText};
  const unit = unixTimeUnit(rows, index);
  return unit ? {kind: "unix", unit: unit.name, convert: (value) => unixTimeText(value, unit)} : null;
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
