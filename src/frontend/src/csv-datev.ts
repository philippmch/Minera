// Round LM-C234: the bookings DATEV writes ("EXTF_Buchungsstapel.csv"), which nearly every German accountant can export.
//
// Its first line is about the file, not the table: its kind, the beginning of the financial year, the period it holds. A
// line of names follows, and "Belegdatum" is a day and a month without a point or a year: "301" is the 3rd of January. The
// table opened with "Column 10" for its case, no times and the line of names as an event. Here the first line is left out
// and says the year of each booking.
import { csvHeaderLine, csvHeaderNames, csvRecords } from "./app-logic";
import { fileRewrittenInPieces } from "./csv-date-time";

const FIRST_LINE = /^\uFEFF?"?(?:EXTF|DTVF)"?;/;
const DATE = /^(?:Belegdatum|Leistungsdatum|Datum Zuord\. Steuerperiode|Fälligkeit)$/i;
const compact = (value: string | undefined) => /^(?:19|20)\d{6}$/.test(value ?? "") ? value! : null;

export interface DatevPeriod { /** The first day of the financial year, "20250101". */ year: string; /** The last day the file holds. */ to: string | null }

/** What the first line of such a file says of its period, or null where the text is no such file. */
export function datevPeriod(text: string): DatevPeriod | null {
  if (!FIRST_LINE.test(text)) return null;
  const fields = csvHeaderNames(text.slice(0, (text.indexOf("\n") + 1 || text.length + 1) - 1).replace(/^\uFEFF|\r$/g, ""), ";");
  const from = compact(fields[14]), to = compact(fields[15]), year = compact(fields[12]) ?? from;
  return year ? { year, to } : null;
}

/** "301" and "0301" of a financial year as "2025-01-03"; a date with its year ("03012025") as it says; null for anything else. */
export function datevDate(value: string, { year }: DatevPeriod): string | null {
  const digits = /^\d{3,4}$|^\d{7,8}$/.exec(value.trim())?.[0];
  if (!digits) return null;
  const whole = digits.length > 4, text = digits.padStart(whole ? 8 : 4, "0"), day = text.slice(0, 2), month = text.slice(2, 4);
  // A financial year may begin in July: what comes before its first day is of the calendar year after.
  const of = whole ? Number(text.slice(4)) : Number(year.slice(0, 4)) + (month + day < year.slice(4) ? 1 : 0);
  const date = new Date(Date.UTC(of, Number(month) - 1, Number(day)));
  return date.getUTCMonth() === Number(month) - 1 && date.getUTCDate() === Number(day) ? date.toISOString().slice(0, 10) : null;
}

const read = new WeakMap<File, string>();
export function keepDatev(from: File, to: File): void { const found = read.get(from); if (found) read.set(to, found); }
/** What is said of a table read so, or null. */
export const datevText = (file: File | null | undefined): string | null => (file && read.get(file)) ?? null;

/** The file as a plain table with whole dates, or null for any other file. */
export async function fileOfDatev(file: File, sample: string): Promise<File | null> {
  const period = datevPeriod(sample), end = sample.indexOf("\n") + 1;
  if (!period || !end) return null;
  const names = csvHeaderNames(csvHeaderLine(sample.slice(end)), ";"), dates = names.flatMap((name, at) => DATE.test(name.trim()) ? [at] : []);
  if (names.length < 2) return null;
  // The file's own bytes up to the line's end: a mark at its start is not in the text read from it.
  const encoded = new Uint8Array(await file.slice(0, 1 << 16).arrayBuffer()).indexOf(10) + 1;
  const table = new File([file.slice(encoded)], file.name, { type: file.type || "text/csv", lastModified: file.lastModified });
  const cell = (value: string) => /[";\r\n]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value;
  const written = !dates.length ? table : await fileRewrittenInPieces(table, (text) => csvRecords(text, false, Number.POSITIVE_INFINITY).map((record, row) => {
    const values = csvHeaderNames(record, ";");
    if (row) for (const at of dates) values[at] = datevDate(values[at] ?? "", period) ?? values[at] ?? "";
    return values.map(cell).join(";");
  }).join("\n") + "\n");
  const day = (text: string) => `${text.slice(6)}.${text.slice(4, 6)}.${text.slice(0, 4)}`;
  read.set(written, `This is an export of DATEV. Its dates are written without a year, which its first line says: the financial year from ${day(period.year)}${period.to ? `, bookings up to ${day(period.to)}` : ""}.`);
  return written;
}
