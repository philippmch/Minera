// Round LM-C99: tables whose times have no day.
//
// A morning in an emergency room, a shift at a machine or a time study is written down with the clock alone ("P014, Triage,
// 08:15"), and a timetable's trips are too. Such a log opened with every duration missing, as no time of it could be read.
// The times are put on a day here: the one the file's name says, or a made-up Monday; past midnight on the next one.
import { csvDataRows, csvHeaderLine, csvHeaderNames, csvRecords, delimiterForHeader } from "./app-logic";
import { guessCsvRoles, looksLikeDate } from "./csv-column-guess";
import { datesOfNoRow, forEachPieceOf, plainClock, unixTimeUnit } from "./csv-date-time";
import { looseTimeText } from "./loose-times";
import { splitTimes } from "./csv-relative-times";
import { MADE_UP_DAY } from "./made-up-day";

export { MADE_UP_DAY };
// A timetable goes on counting past midnight ("25:10:00").
const CLOCK = /^(\d{1,2}):([0-5]\d)(?::([0-5]\d)(?:[.,]\d+)?)?(?:\s*([AaPp])\.?[Mm]\.?)?$/;
const SPAN_NAME = /durat|dauer|elapsed|spent|worked|laufzeit|wartezeit|bearbeitungszeit|lead|cycle|took|taken|length|(^|[^a-z])(wait(ing)?|break|pause|overtime|total|sum|hours|minutes|mins?|hrs?)([^a-z]|$)/i;
const TIME_NAME = /time|zeit|clock|when|hora|heure|\bora\b|tijd|start|begin|end|arriv|depart|von|bis|from|(^|[^a-z])(in|out|at|on|off|to)([^a-z]|$)|čas|godz/i;
/** A time this much before the last one is the next day's: an hour within a case, and more where all cases follow each other, as some are written down late. */
const DAY = 1440, BACK = 60, BACK_OF_ALL = 360;

/** The minutes since midnight a clock's time says, NaN for any other text. */
export function clockMinutes(value: string): number {
  const match = CLOCK.exec(plainClock(value));
  if (!match) return NaN;
  const hour = Number(match[1]), half = match[4]?.toLowerCase();
  if (half ? hour < 1 || hour > 12 : hour > 47) return NaN;
  return (half ? hour % 12 + (half === "p" ? 12 : 0) : hour) * 60 + Number(match[2]) + Number(match[3] ?? 0) / 60;
}

export interface ClockColumns { columns: string[]; caseColumn?: string; /** Round LM-C379: each row is a case of its own, with a column for each step. */ eachRow?: true }

/** Columns of one row for its steps, and the part of the rows whose clock goes on through them without a night between. */
const ALONG = 3, GOES_ON = 0.8;
/**
 * Round LM-C379: whether the clocks of a row go on from column to column ("Arrived, Triage, Doctor, Discharge" of a ward's board), whatever the columns are called:
 * of these only "Arrived" was taken for a time, and the nurse for the step.
 */
function goesAlong(rows: readonly string[][], at: readonly number[]): boolean {
  let on = 0, told = 0;
  for (const row of rows) {
    const times = at.map((index) => clockMinutes(row[index] ?? "")).filter((time) => !Number.isNaN(time));
    if (times.length < 2) continue;
    told++;
    if (times.every((time, index) => !index || time >= times[index - 1])) on++;
  }
  return at.length >= ALONG && told >= rows.length * 0.5 && on >= told * GOES_ON;
}

/** The columns that hold the time of day of a table that says of no row which day it was; null for any other. */
export function clockColumns(names: readonly string[], rows: readonly string[][]): ClockColumns | null {
  if (rows.length < 3) return null;
  const found: number[] = [], elsewhere = datesOfNoRow(names, rows);
  for (const [at, name] of names.entries()) {
    if (elsewhere.has(at)) continue;
    const values = rows.map((row) => (row[at] ?? "").trim()).filter(Boolean);
    if (!values.length) continue;
    const clocks = values.filter((value) => !Number.isNaN(clockMinutes(value))).length;
    if (clocks >= values.length * 0.9) { if (values.length >= rows.length * 0.3 && !SPAN_NAME.test(name) && new Set(values).size > 1) found.push(at); continue; }
    if (values.filter(looksLikeDate).length >= values.length * 0.5) return null;
    if (TIME_NAME.test(name) || /date|datum|day|tag|fecha/i.test(name)) if (unixTimeUnit(rows, at) !== null || values.every((value) => /^\d{8}(\d{4,6})?$|^\d{5}([.,]\d+)?$/.test(value))) return null;
  }
  if (!found.length || splitTimes(names, rows)) return null;
  if (goesAlong(rows, found) && !found.every((at) => TIME_NAME.test(names[at]))) return { columns: found.map((at) => names[at]), eachRow: true };
  const caseColumn = guessCsvRoles(names.map((name, at) => found.includes(at) ? `${name} time` : name), rows).caseColumn, caseAt = names.indexOf(caseColumn ?? "");
  // A name that says nothing of a time ("Score 3:12") is one only where it goes on within the cases.
  const kept = found.filter((at) => {
    if (TIME_NAME.test(names[at])) return true;
    const last = new Map<string, number>();
    let on = 0, back = 0;
    for (const row of rows) { const time = clockMinutes(row[at] ?? ""), id = caseAt < 0 ? "" : row[caseAt] ?? "", before = last.get(id); if (Number.isNaN(time)) continue; if (before !== undefined && time !== before) { if (time > before) on++; else back++; } last.set(id, time); }
    return on + back >= 3 && Math.max(on, back) >= (on + back) * 0.9;
  });
  return kept.length ? { columns: kept.map((at) => names[at]), ...(caseAt >= 0 ? { caseColumn: names[caseAt] } : {}) } : null;
}

/** The day a file's name says ("er 2025-03-04.csv", "Schicht_04.03.2025"), or null. */
export function dayOfName(name: string): string | null {
  const match = /(?:^|\D)(20\d\d)[-_. ]?(0[1-9]|1[0-2])[-_. ]?(0[1-9]|[12]\d|3[01])(?:\D|$)/.exec(name);
  if (match) return looseTimeText(`${match[1]}-${match[2]}-${match[3]}`, true)?.slice(0, 10) ?? null;
  const dotted = /(?:^|\D)(\d{1,2})\.(\d{1,2})\.(20\d\d)(?:\D|$)/.exec(name);
  return dotted ? looseTimeText(`${dotted[1]}.${dotted[2]}.${dotted[3]}`, true)?.slice(0, 10) ?? null : null;
}

/** For each row the time of each of `at`, in minutes since the first day's midnight (NaN for none). */
export function onDays(rows: readonly (readonly string[])[], at: readonly number[], caseAt: number): number[][] {
  const times = rows.map((row) => at.map((index) => clockMinutes(row[index] ?? "")));
  const first = times.map((own) => own.find((time) => !Number.isNaN(time)) ?? NaN), ids = rows.map((row) => caseAt < 0 ? "" : row[caseAt] ?? "");
  const count = (id: (row: number) => string) => {
    const last = new Map<string, number>();
    let on = 0, back = 0;
    first.forEach((time, row) => { if (Number.isNaN(time)) return; const before = last.get(id(row)); if (before !== undefined && before !== time) { if (time > before) on++; else back++; } last.set(id(row), time); });
    return { on, back };
  };
  // Written down as it went on, all cases together: the clock starts again once a night. Else each case has nights of its own.
  const all = count(() => ""), own = count((row) => ids[row]), together = all.back <= Math.max(1, new Set(ids).size / 4) && all.back <= all.on / 10;
  const key = (row: number) => together ? "" : ids[row], latestFirst = own.back > own.on * 2;
  const last = new Map<string, number>(), shifts = new Map<string, number>(), order = latestFirst ? rows.map((_, row) => rows.length - 1 - row) : rows.map((_, row) => row);
  for (const row of order) {
    if (Number.isNaN(first[row])) continue;
    const before = last.get(key(row));
    let shift = shifts.get(key(row)) ?? 0;
    if (before !== undefined && first[row] + shift < before - (together ? BACK_OF_ALL : BACK)) shift += DAY;
    last.set(key(row), first[row] + shift); shifts.set(key(row), shift);
    let previous = first[row];
    times[row] = times[row].map((time) => { if (Number.isNaN(time)) return time; if (time < previous - BACK) time += DAY; previous = time; return time + shift; });
  }
  return times;
}

const DAY_NAME = /^(?:(?:study|observation|work(?:ing)?)?[ _-]?day[ _-]?(?:no\.?|nr\.?|number|of[ _-]week)?|weekday|tag|wochentag|jour|d[ií]a|dag)$/i;
const WEEKDAYS = [/^mon|^mo\.?$/i, /^tue|^di(enstag|\.)?$/i, /^wed|^mi(ttwoch|\.)?$/i, /^thu|^do(nnerstag|\.)?$/i, /^fri|^fr\.?$/i, /^sat|^sam|^sa\.?$/i, /^sun|^son|^so\.?$/i];
/** How many days after the first one a cell of a column "Day" says ("3", "Day 3", "Wed"), NaN for other text. */
export function dayNumber(value: string): number {
  const number = /^(?:\p{L}+[ .]*)?(\d{1,3})$/u.exec(value.trim());
  if (number) return Number(number[1]);
  const weekday = WEEKDAYS.findIndex((name) => name.test(value.trim()));
  return weekday < 0 ? NaN : weekday;
}
/** The column that says on which day of the study or the week each row was, or -1. */
export function dayColumn(names: readonly string[], rows: readonly (readonly string[])[]): number {
  return names.findIndex((name, at) => DAY_NAME.test(name.trim()) && rows.length > 0 && rows.every((row) => !Number.isNaN(dayNumber(row[at] ?? ""))));
}
const WEEK_NAME = /^(?:(?:calendar|work(?:ing)?|study)[ _-]?)?week[ _-]?(?:no\.?|nr\.?|number)?$|^(?:kalender)?woche$|^kw$|^semaine$|^semana$|^settimana$/i;
/** Round LM-C100: the week a cell of a column "Week" says ("2", "Week 2", "KW 09", "2025-W09"), NaN for other text. */
export function weekNumber(value: string): number {
  const match = /^(?:(\d{4})[-/ ]?)?(?:\p{L}+[ .]*)?(\d{1,2})$/u.exec(value.trim());
  return match ? Number(match[1] ?? 0) * 52 + Number(match[2]) : NaN;
}

/**
 * Round LM-C100: how many weeks after the first each row is, of a table that names its days by their weekday: as a column
 * "Week" says, or one more where the days begin again ("Fri", then "Mon"), all rows together where they were written down
 * as they went on, else case by case. Without it a case that waited over the weekend went back in time.
 */
export function weeksOf(names: readonly string[], rows: readonly (readonly string[])[], days: readonly number[], caseAt: number): number[] {
  const weekAt = names.findIndex((name, at) => WEEK_NAME.test(name.trim()) && rows.every((row) => !Number.isNaN(weekNumber(row[at] ?? ""))));
  if (weekAt >= 0) { const weeks = rows.map((row) => weekNumber(row[weekAt])), first = weeks.reduce((least, week) => Math.min(least, week), Infinity); return weeks.map((week) => week - first); }
  const back = (id: (row: number) => string) => { const last = new Map<string, number>(); let count = 0, on = 0; days.forEach((day, row) => { const before = last.get(id(row)); if (before !== undefined && day < before) count++; if (before !== undefined && day > before) on++; last.set(id(row), day); }); return { count, on }; };
  const ids = rows.map((row) => caseAt < 0 ? "" : row[caseAt] ?? ""), all = back(() => ""), own = back((row) => ids[row]);
  // A table written case by case begins its week anew with each of them. Days in no order go back as often as on: they say nothing of weeks.
  const byCase = caseAt >= 0 && ids.filter((id, row) => row === 0 || id !== ids[row - 1]).length === new Set(ids).size, together = !byCase && (all.count * 3 <= all.on || all.count <= 1);
  if (!together && (caseAt < 0 || own.count >= own.on)) return days.map(() => 0);
  const last = new Map<string, { day: number; week: number }>();
  return days.map((day, row) => { const id = together ? "" : ids[row], before = last.get(id), week = (before?.week ?? 0) + (before && day < before.day ? 1 : 0); last.set(id, { day, week }); return week; });
}

/** The times where a column says the day: each row stands on its own, an end before its start is the next day's. `weeks`: how many weeks later each row is. */
export function onNamedDays(rows: readonly (readonly string[])[], at: readonly number[], dayAt: number, weeks?: readonly number[]): number[][] {
  const days = rows.map((row, index) => dayNumber(row[dayAt]) + 7 * (weeks?.[index] ?? 0)), first = /\d/.test(rows[0]?.[dayAt] ?? "") ? days.reduce((least, day) => Math.min(least, day), Infinity) : 0;
  return rows.map((row, index) => { let previous = -Infinity; return at.map((column) => { let time = clockMinutes(row[column] ?? ""); if (Number.isNaN(time)) return time; if (time < previous - BACK) time += DAY; previous = time; return time + (days[index] - first) * DAY; }); });
}

const cell = (value: string, delimiter: string) => value.includes(delimiter) || /["\r\n]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value;
const read = new WeakMap<File, { columns: string[]; day: string; by?: string }>();
export function keepClockTimes(from: File, to: File): void { const found = read.get(from); if (found) read.set(to, found); }

const LARGEST = 64 << 20;
/** The table with its times on a day, or null for one that needs none. */
export async function fileWithClockTimes(file: File, sample: string, truncated: boolean): Promise<File | null> {
  const header = csvHeaderLine(sample);
  if (!header || file.size > LARGEST) return null;
  const lines = csvDataRows(sample, truncated, 400), delimiter = delimiterForHeader(file.name, header, lines) ?? ",";
  const names = csvHeaderNames(header, delimiter), found = clockColumns(names, lines.map((row) => csvHeaderNames(row, delimiter)));
  if (!found) return null;
  const rows: string[][] = [];
  await forEachPieceOf(file, (text) => { for (const record of csvRecords(text, false, Number.POSITIVE_INFINITY).slice(1)) rows.push(csvHeaderNames(record, delimiter)); });
  const at = found.columns.map((name) => names.indexOf(name)), dayAt = dayColumn(names, rows), caseAt = found.caseColumn === undefined ? -1 : names.indexOf(found.caseColumn);
  const weekdays = dayAt >= 0 && !/\d/.test(rows[0][dayAt]), weeks = weekdays ? weeksOf(names, rows, rows.map((row) => dayNumber(row[dayAt])), caseAt) : undefined;
  const times = dayAt >= 0 ? onNamedDays(rows, at, dayAt, weeks) : found.eachRow ? onDays(rows.map((row, index) => [...names.map((_, column) => row[column] ?? ""), String(index)]), at, names.length) : onDays(rows, at, caseAt);
  const day = (dayAt >= 0 && !/\d/.test(rows[0][dayAt]) ? null : dayOfName(file.name)) ?? MADE_UP_DAY, start = Date.parse(`${day}T00:00:00Z`);
  const parts: string[] = [`${names.map((name) => cell(name, delimiter)).join(delimiter)}\n`];
  for (let from = 0; from < rows.length; from += 20_000) parts.push(rows.slice(from, from + 20_000).map((row, index) => {
    const values = [...row];
    at.forEach((column, which) => { const time = times[from + index][which]; if (!Number.isNaN(time)) values[column] = new Date(start + Math.round(time * 60) * 1000).toISOString().slice(0, 19).replace("T", " "); });
    return `${values.map((value) => cell(value, delimiter)).join(delimiter)}\n`;
  }).join(""));
  const written = new File(parts, file.name, { type: file.type || "text/csv", lastModified: file.lastModified });
  read.set(written, { columns: found.columns, day, ...(dayAt >= 0 ? { by: names[dayAt] } : {}) });
  return written;
}

/** What is said of a table read so, or null. */
export function clockTimesText(file: File | null | undefined): string | null {
  const found = file && read.get(file);
  if (!found) return null;
  const columns = found.columns.map((name) => `“${name}”`).join(" and "), day = new Date(`${found.day}T00:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });
  if (found.by) return `The times in ${columns} say no date, so they are put on the day “${found.by}” says, counted from ${day}. How long things took is right; the dates themselves mean nothing.`;
  return `The times in ${columns} say no day, so they are put on ${found.day === MADE_UP_DAY ? `a made-up one, ${day}` : `the one in the file's name, ${day}`}; where the clock starts again it is the next day. How long things took is right; dates and weekdays mean nothing${found.day === MADE_UP_DAY ? "" : " beyond that day"}.`;
}
