// Round LM-C101: a day in one column and the times of day in others, written as databases and mainframes write them.
//
// Airlines, warehouses and AS/400 systems write a time of day as a bare number ("1455", "905" for five past nine), and a
// database writes the day beside it with a midnight ("2025-03-04 00:00:00.000", "1/19/2024 12:00:00 AM"). Neither was
// known for what it is: every flight of the US on-time statistics took no time at all, all its steps being at midnight.
// Written as "14:55" and as a day, the columns are joined, or read as steps, as those of any other table.
import { csvDataRows, csvHeaderLine, csvHeaderNames, csvRecords, delimiterForHeader } from "./app-logic";
import { fileRewrittenInPieces, looksLikeDateOnly, looksLikeTimeOfDay } from "./csv-date-time";
import { personNamed } from "./csv-column-guess";
import { spanName } from "./csv-durations";

const TIME_NAME = /time|tim$|zeit|clock|hora|heure|tijd|(?:^|[^a-z])(?:tm|start|begin|end|ende|arrival|departure|arr|dep|in|out|on|off|von|bis|from|to)(?:[^a-z]|$)/i;
// Round LM-C323: a loan's "Remaining Months to Legal Maturity" (359) was read as one minute to four.
const SPAN_NAME = /remain|(?:^|[^a-z])(?:days|weeks|months|years|tage|wochen|monate|jahre)(?:[^a-z]|$)|delay|elapsed|durat|dauer|spent|worked|minutes|mins?(?:[^a-z]|$)|hours|total|sum|air[ _]?time|taxi|wait|lead|cycle|setup|handl/i;
/** Whom or what something was given to, or came from. */
const HANDED_TO = /\p{L}{3}(?:ed|sold|sent|ship|bill|given|reports?)[ _-]?(?:to|from)(?:[^a-z]|$)|^(?:sold|sent|ship|bill|reports?)[ _-]?(?:to|from)(?:[^a-z]|$)/iu;
/** Where a number with a point is a time of day: when somebody clocked in, when work began. */
const HOUR_NAME = /clock|^\W*(?:(?:actual|act|labou?r|work|shift)[ _]?)?(?:start|begin|end|stop|finish|in|out|beginn|ende|von|bis|kommen|gehen)(?:[ _]?(?:time|zeit|hour|uhrzeit))?\W*$/i;
/** "1455", "905", "5" (five past midnight), "2400"; pandas adds ".0" to a column with gaps. */
// Round LM-C139: airlines' "0812Z" is a quarter past eight, too.
const DIGITS = /^(\d{1,4}(?=Z?$|\.0+$))(?:\.0+|(?<=^\d{4})Z)?$/;
const MIDNIGHT = /[ T]+(?:0?0:00(?::00(?:\.0+)?)?|12:00(?::00)? ?AM)Z?$/i;

/** A time of day written as a bare number, as "14:55"; null for any other text. Midnight at the end of the day is the next one's. */
export function digitClock(value: string): string | null {
  const digits = DIGITS.exec(value.trim())?.[1], hour = Math.floor(Number(digits) / 100), minute = Number(digits) % 100;
  if (digits === undefined || minute > 59 || hour > 24 || hour === 24 && minute > 0) return null;
  return `${String(hour % 24).padStart(2, "0")}:${String(minute).padStart(2, "0")}`;
}
/** Round LM-C133: hours as a labour or payroll table counts them ("8.20", "13.75": twelve past eight, a quarter to two). */
const HOURS = /^(\d{1,2})[.,](\d{1,4})$/;
/** A time of day written in hours and parts of an hour, as "13:45"; `minutes`: what follows the point are minutes ("8.30"). Null for any other text. */
export function hoursClock(value: string, minutes = false): string | null {
  const found = HOURS.exec(value.trim());
  if (!found) return null;
  const total = minutes ? Number(found[1]) * 60 + Number(found[2].padEnd(2, "0")) : Math.round(Number(`${found[1]}.${found[2]}`) * 60);
  if (total > 24 * 60 || minutes && (found[2].length > 2 || Number(found[2].padEnd(2, "0")) > 59)) return null;
  return `${String(Math.floor(total / 60) % 24).padStart(2, "0")}:${String(total % 60).padStart(2, "0")}`;
}
/** Whether a column's parts of an hour are minutes: none of its values passes ".59". */
const inMinutes = (values: readonly string[]) => values.every((value) => hoursClock(value, true) !== null);
/** The day of a date at midnight, null for a time or a date without one. */
export const midnightDay = (value: string): string | null => MIDNIGHT.test(value.trim()) ? value.trim().replace(MIDNIGHT, "") : null;

export interface DayClocks { /** Columns of days written with a midnight. */ days: number[]; /** Columns of times written as bare numbers. */ clocks: number[]; /** Columns of times written in hours and parts of an hour; whether these are minutes. */ hours: Array<{ at: number; minutes: boolean }> }

/** The columns to write as days and as times of day, or null where the table has not both, or has them as they should be. */
export function dayClocks(names: readonly string[], rows: readonly (readonly string[])[]): DayClocks | null {
  if (rows.length < 3) return null;
  const cells = names.map((_, at) => rows.map((row) => (row[at] ?? "").trim()).filter(Boolean));
  const most = (values: readonly string[], is: (value: string) => boolean, share = 0.98) => values.length > 0 && values.filter(is).length >= values.length * share;
  const midnights = names.flatMap((_, at) => cells[at].length >= rows.length * 0.2 && most(cells[at], (value) => { const day = midnightDay(value); return day !== null && looksLikeDateOnly(day); }, 1) ? [at] : []);
  const plain = names.some((_, at) => most(cells[at], looksLikeDateOnly, 0.9));
  if (!midnights.length && !plain) return null;
  // Round LM-C224: "assigned_to" 109 is a colleague's number, not nine past one.
  const timed = (at: number) => TIME_NAME.test(names[at]) && !HANDED_TO.test(names[at]) && !personNamed(names[at]) && !SPAN_NAME.test(names[at]) && !spanName(names[at]);
  // Most times of a day have an hour, and there are more than a few of them; a count of minutes or a room number passes 59 soon.
  const clocks = names.flatMap((_, at) => timed(at) && !midnights.includes(at) && cells[at].length >= rows.length * 0.2 && most(cells[at], (value) => digitClock(value) !== null)
    && cells[at].filter((value) => parseFloat(value) >= 100).length >= cells[at].length * 0.7 && new Set(cells[at]).size >= Math.min(8, rows.length * 0.5) ? [at] : []);
  // A name must say so as well: a price or a weight has as many places after its point.
  const hours = names.flatMap((name, at) => timed(at) && HOUR_NAME.test(name) && !midnights.includes(at) && !clocks.includes(at) && cells[at].length >= rows.length * 0.2 && cells[at].every((value) => hoursClock(value) !== null)
    && new Set(cells[at]).size >= Math.min(8, rows.length * 0.5) && cells[at].filter((value) => parseFloat(value) >= 5).length >= cells[at].length * 0.7 ? [{ at, minutes: inMinutes(cells[at]) }] : []);
  if (!clocks.length && !hours.length && !(midnights.length && names.some((_, at) => timed(at) && most(cells[at], looksLikeTimeOfDay, 0.9)))) return null;
  return { days: midnights, clocks, hours };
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
    for (const { at, minutes } of found.hours) if (values[at]) values[at] = hoursClock(values[at], minutes) ?? values[at];
    return values.map(cell).join(delimiter);
  }).join("\n") + "\n");
  const told = [...found.clocks.map((at) => ({ at, as: digitClock })), ...found.hours.map(({ at, minutes }) => ({ at, as: (value: string) => hoursClock(value, minutes) }))];
  if (told.length) {
    const { at, as } = told[0], values = rows.map((row) => (row[at] ?? "").trim()), example = values.find((value) => found.clocks.length ? Number(value) >= 1000 : !/[.,]0+$/.test(value) && value !== "") ?? values.find(Boolean)!;
    read.set(written, { columns: told.map((column) => names[column.at]), example: [example, as(example) ?? example] });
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
