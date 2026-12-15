// CSV exports often keep the date and the time of day of an event in two
// columns ("Date" 2024-03-01, "Time" 13:45). A log needs one timestamp, so
// the column picker offers the two together: the browser adds a column that
// joins them ("2024-03-01 13:45") and opens the log with it as the timestamp.

import {csvHeaderNames, csvRecords} from "./app-logic";
import {utf8TableFile} from "./opened-log-file";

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

/** The file with the joined date-and-time column added (read as UTF-8, or as Windows-1252 when it is not UTF-8). */
export async function fileWithDateTimeColumn(file: File, delimiter: string, columns: DateTimeColumns): Promise<File> {
  const text = await (await utf8TableFile(file)).text();
  return new File([withDateTimeColumn(text, delimiter, columns)], file.name, {type: file.type || "text/csv", lastModified: file.lastModified});
}
