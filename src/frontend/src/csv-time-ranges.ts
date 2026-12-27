// Round LM-C130: from when to when, in one cell.
//
//   Fertigungsauftrag  Arbeitsgang  Zeitraum
//   FA-1               Montage      03.03.2025 08:12 - 08:45
//
// Shift and work sheets write the time a step took so, time sheets put "08:12–08:45" beside the day, a calendar writes "Mar 3,
// 2025 8:12 AM to Mar 3, 2025 8:45 AM", ISO 8601 "…T08:12:00Z/…T08:45:00Z", and a PostgreSQL table that keeps its history
// '["2025-03-03 08:12:00+00","2025-03-04 09:00:00+00")'. No such column was a time, so the file opened without any, or not at
// all. The start and the end are two columns here, which are then read as in any other table.
import { csvDataRows, csvHeaderLine, csvHeaderNames, csvRecords, delimiterForHeader } from "./app-logic";
import { clockSeconds, dayFirstDates, fileRewrittenInPieces, looksLikeDateOnly, looksLikeTimeOfDay, nextDayText } from "./csv-date-time";
import { looksLikeLooseTime } from "./loose-times";

/** One end of it: a day, a time of day, or both. */
interface Moment { day: string; clock: string; /** What stands behind the clock: "Z", "+01:00". */ zone: string }
interface Range { from: Moment; to: Moment | null; /** Set apart by a mere "-", which could as well begin a zone's offset. */ bare: boolean; database: boolean }

const DAY_CLOCK = /^(.*?\d.*?)(?:,? +|T)(\d{1,2}:\d{2}(?::\d{2}(?:[.,]\d+)?)?(?: ?[AaPp]\.?[Mm]\.?)?) ?(Z|[+-]\d{2}(?::?\d{2})?|Uhr)?$/;
const CLOCK_ZONE = /^(\d{1,2}:\d{2}(?::\d{2}(?:[.,]\d+)?)?(?: ?[AaPp]\.?[Mm]\.?)?) ?(?:Uhr|h)$/i;
/** What stands between the two: a dash, an arrow, ISO 8601's slash, a word. */
const BETWEEN = /\s*(?:->|[-‐–—~→/]|(?<=\s)(?:to|until|till|bis|tot|au|à|al|hasta|do)(?=\s))\s*/g;
/** PostgreSQL's ranges: '["2025-03-03 08:12:00+00",)'. */
const DATABASE = /^[[(]\s*"?([^",]*)"?\s*,\s*"?([^",]*)"?\s*[\])]$/;

function moment(text: string): Moment | null {
  if (text.length < 4 || text.length > 45) return null;
  if (looksLikeTimeOfDay(text)) return { day: "", clock: text, zone: "" };
  if (looksLikeDateOnly(text)) return { day: text, clock: "", zone: "" };
  const spoken = CLOCK_ZONE.exec(text);
  if (spoken) return { day: "", clock: spoken[1], zone: "" };
  const both = DAY_CLOCK.exec(text);
  return both && (looksLikeDateOnly(both[1]) || looksLikeLooseTime(both[1])) ? { day: both[1], clock: both[2], zone: both[3] && !/uhr/i.test(both[3]) ? both[3] : "" } : null;
}

/** The start and the end a text gives, or null for any other. */
function range(value: string): Range | null {
  const text = value.trim().replace(/^(?:from|von|van|de|du)\s+/i, ""), kept = DATABASE.exec(text);
  if (kept) { const from = moment(kept[1].trim()), to = kept[2] ? moment(kept[2].trim()) : null; return from?.day && (to?.day || !kept[2] || /infinity/i.test(kept[2])) ? { from, to, bare: false, database: true } : null; }
  if (text.length < 9 || text.length > 90) return null;
  for (const between of text.matchAll(BETWEEN)) {
    const from = moment(text.slice(0, between.index)), rest = text.slice(between.index + between[0].length), to = rest ? moment(rest) : null;
    // A start with a clock and an end that is a day alone, or a day that only the end has, say nothing certain.
    if (from && (to ? (!!from.clock === !!to.clock) && (!!from.day || !to.day) : !rest && !!from.clock)) return { from, to, bare: between[0] === "-", database: false };
  }
  return null;
}

/** "8:12 - 8:45 AM" says it once, behind the end. */
function startClock({ from, to }: Range): string {
  const half = to && /[ap]\.?m\.?$/i.exec(to.clock);
  if (!half || /m\.?$/i.test(from.clock)) return from.clock;
  const same = `${from.clock} ${half[0]}`;
  return clockSeconds(same) <= clockSeconds(to.clock) ? same : `${from.clock} ${/^p/i.test(half[0]) ? "AM" : "PM"}`;
}
const written = ({ day, zone }: Moment, clock: string) => day && clock ? `${day} ${clock}${zone}` : day || clock;

/** The two times as any other table writes them; an end on the clock alone is on the day of the start, or the next. */
function ends(value: Range, dayFirst: boolean): [string, string] {
  const { from, to } = value, clock = startClock(value), start = written(from, clock);
  if (!to) return [start, ""];
  if (to.day || !from.day) return [start, written(to, to.clock)];
  const overnight = clockSeconds(to.clock) < clockSeconds(clock);
  return [start, written({ ...to, day: overnight ? nextDayText(from.day, dayFirst) ?? from.day : from.day, zone: to.zone || from.zone }, to.clock)];
}

export interface TimeRanges { at: number; /** Whether numbers in its days stand day first. */ dayFirst: boolean; /** What the two columns are called. */ columns: [string, string] }

const GERMAN = /zeit|datum|dauer|termin|von|bis|schicht/i;
/** A name that is only the two of them: "von - bis", "Start/End", "from to". */
const BOTH = /^(?:(?:von|from|start|beginn?|anfang)\s*(?:[-–/|]|to|und|and)?\s*(?:bis|to|end|ende))$/i;

/** The column that holds the start and the end of each step, or null for a table whose times stand elsewhere. */
export function timeRangeColumn(names: readonly string[], rows: readonly (readonly string[])[]): TimeRanges | null {
  if (rows.length < 3) return null;
  const cells = names.map((_, at) => rows.map((row) => (row[at] ?? "").trim()).filter(Boolean));
  const most = (values: readonly string[], is: (value: string) => boolean) => values.length >= 3 && values.filter(is).length >= values.length * 0.9;
  for (const [at, name] of names.entries()) {
    if (!cells[at].slice(0, 5).some((value) => range(value))) continue;
    const ranges = cells[at].map(range).filter((found) => found !== null);
    if (ranges.length < 3 || ranges.length < cells[at].length * 0.9) continue;
    // "2025-03-03 08:12-05:00" is one time and its zone's offset, which is the same in most rows.
    if (ranges.every(({ bare }) => bare) && new Set(ranges.map(({ to }) => to?.clock)).size < Math.min(4, ranges.length)) continue;
    const others = cells.filter((_, other) => other !== at), timed = ranges.some(({ from }) => from.clock), dated = ranges.every(({ from }) => from.day);
    // A clock alone needs its day beside it; a window promised or booked is not when the step was, where that is told too.
    if (!dated && !others.some((values) => most(values, looksLikeDateOnly))) continue;
    if (dated && !ranges.some(({ database }) => database) && others.some((values) => most(values, (value) => /\d/.test(value) && (!timed || /\d:\d/.test(value)) && looksLikeLooseTime(value)))) continue;
    const base = BOTH.test(name.trim()) ? "" : `${name.trim()} `, words = GERMAN.test(name) ? ["von", "bis"] : ["start", "end"], free = (wanted: string) => { let own = wanted; for (let n = 2; names.includes(own); n++) own = `${wanted} ${n}`; return own; };
    const columns = words.map((word) => free(base ? base + word : word[0].toUpperCase() + word.slice(1))) as [string, string];
    return { at, dayFirst: dayFirstDates(ranges.map(({ from }) => from.day)), columns };
  }
  return null;
}

interface Told { name: string; columns: [string, string]; example: [string, string, string] }
const read = new WeakMap<File, Told>();
export function keepTimeRanges(from: File, to: File): void { const found = read.get(from); if (found) read.set(to, found); }

/** The table with the start and the end in a column each, or null for one that needs none. */
export async function fileWithTimeRanges(file: File, sample: string, truncated: boolean): Promise<File | null> {
  const header = csvHeaderLine(sample);
  if (!header) return null;
  const lines = csvDataRows(sample, truncated, 400), delimiter = delimiterForHeader(file.name, header, lines) ?? ",";
  const names = csvHeaderNames(header, delimiter), rows = lines.map((row) => csvHeaderNames(row, delimiter)), found = timeRangeColumn(names, rows);
  if (!found) return null;
  const { at, dayFirst, columns } = found, cell = (value: string) => value.includes(delimiter) || /["\r\n]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value;
  // A text that is no such range is kept, as the start, so that it is told of as an unread time is.
  const split = (value: string): [string, string] => { const own = value.trim() ? range(value) : null; return own ? ends(own, dayFirst) : [value, ""]; };
  const table = await fileRewrittenInPieces(file, (text) => csvRecords(text, false, Number.POSITIVE_INFINITY).map((record, index) => {
    const values = csvHeaderNames(record, delimiter);
    if (index && values.length === 1) return record;
    while (values.length <= at) values.push("");
    return values.flatMap((value, place) => place !== at ? [value] : index ? split(value) : columns).map(cell).join(delimiter);
  }).join("\n") + "\n");
  // Round LM-C229: every version of the first 400 records may still hold, with no end yet: ["2025-05-01 08:32:01+00",).
  const given = rows.map((row) => row[at] ?? "").filter((value) => range(value)), example = given.find((value) => range(value)?.to) ?? given[0];
  read.set(table, { name: names[at], columns, example: [example, ...split(example)] });
  return table;
}

/** What is said of a table read so, or null. */
export function timeRangesText(file: File | null | undefined): string | null {
  const found = file && read.get(file);
  return found ? `“${found.name}” holds a start and an end in one cell, so they are columns of their own, “${found.columns[0]}” and “${found.columns[1]}”: “${found.example[0]}” is read as ${found.example[1]} and ${found.example[2] || "no end yet"}.` : null;
}
