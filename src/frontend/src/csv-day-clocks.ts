// Round LM-C101: a day in one column and the times of day in others, written as databases and mainframes write them.
//
// Airlines, warehouses and AS/400 systems write a time of day as a bare number ("1455", "905" for five past nine), and a
// database writes the day beside it with a midnight ("2025-03-04 00:00:00.000", "1/19/2024 12:00:00 AM"). Neither was
// known for what it is: every flight of the US on-time statistics took no time at all, all its steps being at midnight.
// Written as "14:55" and as a day, the columns are joined, or read as steps, as those of any other table.
import { csvDataRows, csvHeaderLine, csvHeaderNames, csvRecords, delimiterForHeader } from "./app-logic";
import { fileRewrittenInPieces, looksLikeDateOnly, looksLikeTimeOfDay } from "./csv-date-time";
import { spanName } from "./csv-durations";

const TIME_NAME = /time|tim$|zeit|clock|hora|heure|tijd|(?:^|[^a-z])(?:tm|start|begin|end|ende|arrival|departure|arr|dep|in|out|on|off|von|bis|from|to)(?:[^a-z]|$)/i;
const SPAN_NAME = /delay|elapsed|durat|dauer|spent|worked|minutes|mins?(?:[^a-z]|$)|hours|total|sum|air[ _]?time|taxi|wait|lead|cycle|setup|handl/i;
/** "1455", "905", "5" (five past midnight), "2400"; pandas adds ".0" to a column with gaps. */
const DIGITS = /^(\d{1,4})(?:\.0+)?$/;
const MIDNIGHT = /[ T]+(?:0?0:00(?::00(?:\.0+)?)?|12:00(?::00)? ?AM)Z?$/i;

/** A time of day written as a bare number, as "14:55"; null for any other text. Midnight at the end of the day is the next one's. */
export function digitClock(value: string): string | null {
  const digits = DIGITS.exec(value.trim())?.[1], hour = Math.floor(Number(digits) / 100), minute = Number(digits) % 100;
  if (digits === undefined || minute > 59 || hour > 24 || hour === 24 && minute > 0) return null;
  return `${String(hour % 24).padStart(2, "0")}:${String(minute).padStart(2, "0")}`;
}
/** The day of a date at midnight, null for a time or a date without one. */
export const midnightDay = (value: string): string | null => MIDNIGHT.test(value.trim()) ? value.trim().replace(MIDNIGHT, "") : null;

export interface DayClocks { /** Columns of days written with a midnight. */ days: number[]; /** Columns of times written as bare numbers. */ clocks: number[] }

/** The columns to write as days and as times of day, or null where the table has not both, or has them as they should be. */
export function dayClocks(names: readonly string[], rows: readonly (readonly string[])[]): DayClocks | null {
  if (rows.length < 3) return null;
  const cells = names.map((_, at) => rows.map((row) => (row[at] ?? "").trim()).filter(Boolean));
  const most = (values: readonly string[], is: (value: string) => boolean, share = 0.98) => values.length > 0 && values.filter(is).length >= values.length * share;
  const midnights = names.flatMap((_, at) => cells[at].length >= rows.length * 0.2 && most(cells[at], (value) => { const day = midnightDay(value); return day !== null && looksLikeDateOnly(day); }, 1) ? [at] : []);
  const plain = names.some((_, at) => most(cells[at], looksLikeDateOnly, 0.9));
  if (!midnights.length && !plain) return null;
  const timed = (at: number) => TIME_NAME.test(names[at]) && !SPAN_NAME.test(names[at]) && !spanName(names[at]);
  // Most times of a day have an hour, and there are more than a few of them; a count of minutes or a room number passes 59 soon.
  const clocks = names.flatMap((_, at) => timed(at) && !midnights.includes(at) && cells[at].length >= rows.length * 0.2 && most(cells[at], (value) => digitClock(value) !== null)
    && cells[at].filter((value) => Number(value) >= 100).length >= cells[at].length * 0.7 && new Set(cells[at]).size >= Math.min(8, rows.length * 0.5) ? [at] : []);
  if (!clocks.length && !(midnights.length && names.some((_, at) => timed(at) && most(cells[at], looksLikeTimeOfDay, 0.9)))) return null;
  return { days: midnights, clocks };
}

const read = new WeakMap<File, { columns: string[]; example: [string, string] }>();
export function keepDayClocks(from: File, to: File): void { const found = read.get(from); if (found) read.set(to, found); }

/** The table with such columns as days and times of day, or null for one that needs none. */
export async function fileWithDayClocks(file: File, sample: string, truncated: boolean): Promise<File | null> {
  const header = csvHeaderLine(sample);
  if (!header) return null;
  const lines = csvDataRows(sample, truncated, 400), delimiter = delimiterForHeader(file.name, header, lines) ?? ",";
  const names = csvHeaderNames(header, delimiter), rows = lines.map((row) => csvHeaderNames(row, delimiter)), found = dayClocks(names, rows);
  if (!found) return null;
  const cell = (value: string) => value.includes(delimiter) || /["\r\n]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value;
  const written = await fileRewrittenInPieces(file, (text) => csvRecords(text, false, Number.POSITIVE_INFINITY).map((record, index) => {
    if (!index) return record;
    const values = csvHeaderNames(record, delimiter);
    for (const at of found.days) if (values[at]) values[at] = midnightDay(values[at]) ?? values[at];
    for (const at of found.clocks) if (values[at]) values[at] = digitClock(values[at]) ?? values[at];
    return values.map(cell).join(delimiter);
  }).join("\n") + "\n");
  if (found.clocks.length) {
    const example = rows.map((row) => (row[found.clocks[0]] ?? "").trim()).find((value) => Number(value) >= 1000) ?? rows.map((row) => (row[found.clocks[0]] ?? "").trim()).find(Boolean)!;
    read.set(written, { columns: found.clocks.map((at) => names[at]), example: [example, digitClock(example) ?? example] });
  }
  return written;
}

/** What is said of a table read so, or null. */
export function dayClocksText(file: File | null | undefined): string | null {
  const found = file && read.get(file);
  if (!found) return null;
  const shown = found.columns.slice(0, 4).map((name) => `“${name}”`), more = found.columns.length - shown.length;
  return `${more ? `${shown.join(", ")} and ${more} more` : shown.join(", ").replace(/, ([^,]*)$/, " and $1")} ${found.columns.length === 1 ? "holds times" : "hold times"} of day written as numbers: “${found.example[0]}” is read as ${found.example[1]}.`;
}
