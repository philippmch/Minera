// Round LM-C120: days and times as people write them by hand.
//
//   Reklamationen 2025
//   Nr.  Kunde  Eingang  Geprüft  Erledigt        Batch  Step    Date        Start  End
//   1    Meyer  22.05.   26.05.   30.05.          B2500  Mixing  Mo 09.06.25  17.00  17.25
//
// A sheet of one year says so once, over the table, and Excel itself shows a day typed as "12/3" as "12-Mar". None of these
// was known as a date, so the table opened without times, or with the day it came in as the case. A clock with a dot
// ("17.00") read as an amount, and a day with its weekday was not joined with the time beside it.
//
// The year comes from the full date in the same row, else from the title, else from the file's name, else it is the one
// the file was last saved in; the dates of a list that runs on past New Year are in the next one.
import { csvDataRows, csvHeaderLine, csvHeaderNames, csvRecords, delimiterForHeader } from "./app-logic";
import { looksLikeDate } from "./csv-column-guess";
import { forEachPieceOf, looksLikeDateOnly, looksLikeTimeOfDay } from "./csv-date-time";
import { spanName } from "./csv-durations";
import { areDatedNotes } from "./csv-notes";
import { monthOf } from "./loose-times";

const two = (value: number) => String(value).padStart(2, "0");
const DAY = 86_400_000;
/** This much earlier than the date before it, a date without a year is in the next one. */
const TURN = 180;

const CLOCK_AFTER = String.raw`(?:,?\s+(\d{1,2}:\d{2}(?::\d{2})?))?`;
const DOTS = new RegExp(String.raw`^(\d{1,2})\.\s?(\d{1,2})(\.?)${CLOCK_AFTER}$`), SLASHES = new RegExp(String.raw`^(\d{1,2})\/(\d{1,2})${CLOCK_AFTER}$`);
const DAY_MONTH = new RegExp(String.raw`^(\d{1,2})\.?[-/ ]?(\p{L}{3,10})\.?${CLOCK_AFTER}$`, "u"), MONTH_DAY = new RegExp(String.raw`^(\p{L}{3,10})\.?[- ](\d{1,2})(?:st|nd|rd|th)?${CLOCK_AFTER}$`, "u");
/** Round LM-C314: "12MAR1435", as air cargo's and airlines' messages write a time: the day, the month and the clock, no year. */
const GLUED = /^(\d{1,2})([A-Za-z]{3})([01]\d|2[0-3])([0-5]\d)(?:Z|LT|L)?$/;
const WEEKDAY = /^(?:mon|tue|wed|thu|fri|sat|sun|mo|di|mi|do|fr|sa|so|ma|wo|vr|za|zo|lun|mar|mer|jeu|ven|sam|dim|mi[eé]|jue|vie|s[aá]b|dom)\p{L}*\.?,?\s+(?=\d)/iu;
const DATE_NAME = /dat(?:e|um|a|o)|(?:^|[^a-z])(?:day|tag|dag|when|wann|on|am|fecha|jour|giorno|dia)(?:[^a-z]|$)/i;
/** Numbers with two places that are no days: versions, amounts, hours, scores. */
const NUMBER_NAME = /version|price|preis|amount|betrag|cost|kosten|hours|stunden|rate|ratio|score|qty|menge|size|kg|eur|usd|€|\$|%|total|summe|grade|note/i;

interface Yearless { month: number; day: number; /** The other way round, where either number could be the month. */ other?: { month: number; day: number }; clock: string; sure: boolean }
const real = (month: number, day: number) => month >= 1 && month <= 12 && day >= 1 && day <= [31, 29, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][month - 1];

/** A day and a month without a year ("22.05.", "12-Mar", "Mar 12", "3/14"), or null. */
export function yearlessDate(text: string): Yearless | null {
  // Round LM-C131: "Mar 3" is a day in March, not a Tuesday ("mardi").
  const own = text.trim(), value = monthOf(MONTH_DAY.exec(own)?.[1] ?? "") ? own : own.replace(WEEKDAY, "");
  let match = GLUED.exec(value);
  if (match) { const month = monthOf(match[2]), day = Number(match[1]); return month && real(month, day) ? { month, day, clock: `${match[3]}:${match[4]}`, sure: true } : null; }
  if (match = DOTS.exec(value)) return real(Number(match[2]), Number(match[1])) ? { month: Number(match[2]), day: Number(match[1]), clock: match[4] ?? "", sure: match[3] === "." } : null;
  if (match = SLASHES.exec(value)) {
    const [a, b] = [Number(match[1]), Number(match[2])], monthFirst = real(a, b) ? { month: a, day: b } : null, dayFirst = real(b, a) ? { month: b, day: a } : null;
    return monthFirst ? { ...monthFirst, ...(dayFirst ? { other: dayFirst } : {}), clock: match[3] ?? "", sure: false } : dayFirst && { ...dayFirst, clock: match[3] ?? "", sure: false };
  }
  const named = DAY_MONTH.exec(value), before = named ? null : MONTH_DAY.exec(value), month = monthOf(named?.[2] ?? before?.[1] ?? ""), day = Number(named?.[1] ?? before?.[2]);
  return month && real(month, day) ? { month, day, clock: named?.[3] ?? before?.[3] ?? "", sure: true } : null;
}

/** Whether four digits after a month are clocks: as years most would lie long before or after today. "10MAR2015" alone could be either. */
function gluedYears(values: readonly string[]): boolean {
  const hours = values.flatMap((value) => GLUED.exec(value)?.[3] ?? []);
  return hours.length > 0 && hours.filter((hour) => hour === "19" || hour === "20").length > hours.length * 0.5;
}

/** "17.00", "9.05 Uhr" as "17:00", "9:05"; null for any other text. */
export function dottedClock(value: string): string | null {
  const match = /^([01]?\d|2[0-3])\.([0-5]\d)(?:\s?(?:uhr|h|hrs?))?$/i.exec(value.trim());
  return match && `${two(Number(match[1]))}:${match[2]}`;
}
const CLOCK_NAME = /time|zeit|clock|hora|heure|tijd|klockslag|klokkesl|kellonaika|(?:^|[^a-z])(?:klo?|tid|start|begin|beginn|end|ende|von|bis|from|to|in|out|van|tot)(?:[^a-z]|$)/i;

export interface HandTimes { /** Columns of days without a year. */ yearless: number[]; /** Of those with slashes, whether the day is first. */ dayFirst: boolean; clocks: number[]; /** Days with their weekday, beside a clock. */ weekdays: number[] }

/** Written where a day is not known or not needed. */
const NO_DAY = /^(?:n\.?\/?a\.?|n\.? ?v\.?|-+|–|—|\?+|tbd|tbc|open|offen|none|x)$/i;

/** The columns people wrote so, or null for a table without any. */
export function handTimes(names: readonly string[], rows: readonly (readonly string[])[]): HandTimes | null {
  if (rows.length < 3) return null;
  const cells = names.map((_, at) => rows.map((row) => (row[at] ?? "").trim()).filter((value) => value && !NO_DAY.test(value)));
  const most = (values: readonly string[], is: (value: string) => boolean) => values.length >= 3 && values.filter(is).length >= values.length * 0.95;
  const possible = names.flatMap((name, at) => {
    const values = cells[at];
    if (values.length < rows.length * 0.1 || NUMBER_NAME.test(name) || !most(values, (value) => yearlessDate(value) !== null) || gluedYears(values)) return [];
    const read = values.flatMap((value) => yearlessDate(value) ?? []);
    return [{ at, sure: read.filter((date) => date.sure).length >= read.length * 0.9 || DATE_NAME.test(name), kinds: new Set(values).size }];
  });
  // "03.03" could be an amount; beside two more columns of such numbers that are all days of a year it is a date.
  const yearless = possible.filter(({ sure, kinds }) => kinds > 1 && (sure || possible.length >= 3)).map(({ at }) => at);
  const slashed = yearless.flatMap((at) => cells[at]).flatMap((value) => SLASHES.exec(value.replace(WEEKDAY, "")) ?? []);
  const dayFirst = yearless.flatMap((at) => cells[at]).some((value) => Number(SLASHES.exec(value)?.[1]) > 12) && slashed.length > 0;
  const days = names.some((_, at) => yearless.includes(at) || most(cells[at], (value) => looksLikeDate(value)));
  const clocks = !days ? [] : names.flatMap((name, at) => !yearless.includes(at) && CLOCK_NAME.test(name) && !spanName(name) && !NUMBER_NAME.test(name) && most(cells[at], (value) => dottedClock(value) !== null || looksLikeTimeOfDay(value))
    && cells[at].some((value) => dottedClock(value) !== null) && cells[at].filter((value) => parseFloat(value) >= 5).length >= cells[at].length * 0.6 ? [at] : []);
  const timed = clocks.length > 0 || names.some((_, at) => most(cells[at], looksLikeTimeOfDay));
  const weekdays = timed ? names.flatMap((_, at) => !yearless.includes(at) && most(cells[at], (value) => looksLikeDateOnly(value.replace(WEEKDAY, ""))) && cells[at].some((value) => WEEKDAY.test(value)) ? [at] : []) : [];
  return yearless.length || clocks.length || weekdays.length ? { yearless, dayFirst, clocks, weekdays } : null;
}

/** Round LM-C121: "✓ 12/03/2025", "ok 12.03.", "12.03.2025 done": the tick says no more than the date beside it. */
const DONE = "[✓✔☑✅√x×]|\\[x\\]|ok|done|yes|ja|erledigt|fertig|gereed|klaar|fait|hecho|fatto|sent|complete[d]?";
const TICK_BEFORE = new RegExp(`^(?:${DONE})[\\s:,;.(–-]*(?=\\d)`, "i"), TICK_AFTER = new RegExp(`(?<=[\\d.])[\\s:,;(–-]+(?:${DONE})\\)?$`, "i"), TICK_ALONE = new RegExp(`^(?:${DONE}|no|nein|nee|✗|✘|❌|☐|\\[ ?\\])$`, "i");
/** The value without its tick; "" where it is nothing but one. */
export const withoutTick = (value: string): string => { const text = value.trim(); return TICK_ALONE.test(text) ? "" : text.replace(TICK_BEFORE, "").replace(TICK_AFTER, "").replace(/^(\d[^()]*)\)$/, "$1"); };
const isDay = (value: string) => looksLikeDate(value) || yearlessDate(value) !== null;
/** The columns of days most of which are ticked. */
export function tickedColumns(names: readonly string[], rows: readonly (readonly string[])[]): number[] {
  return names.flatMap((_, at) => {
    const values = rows.map((row) => (row[at] ?? "").trim()).filter((value) => value && !NO_DAY.test(value) && !TICK_ALONE.test(value)), ticked = values.filter((value) => !isDay(value) && isDay(withoutTick(value)));
    return ticked.length >= 3 && ticked.length >= values.length * 0.3 && values.filter((value) => isDay(withoutTick(value))).length >= values.length * 0.95 ? [at] : [];
  });
}

const headings = new WeakMap<File, readonly string[]>();
/** Remembers the lines that stood above a table's header. */
export const markHeading = (file: File, lines: readonly string[]): void => { headings.set(file, lines); };

/** The one year texts name, or null for none or several. */
function yearIn(texts: readonly string[]): number | null {
  const years = new Set(texts.flatMap((text) => [...text.matchAll(/(?<!\d)(20[0-4]\d)(?!\d)/g)].map((match) => Number(match[1]))));
  return years.size === 1 ? [...years][0] : null;
}

/** The rows with every date without a year given one. `year`: the one of the title; `saved`: when the file was last saved. */
export function withYears(rows: readonly string[][], columns: readonly number[], dayFirst: boolean, year: number | null, saved: number): string[][] {
  const read = rows.map((row) => columns.map((at) => { const date = yearlessDate(row[at] ?? ""); return date?.other && dayFirst ? { ...date, ...date.other } : date; }));
  const place = (date: { month: number; day: number }) => Date.UTC(2000, date.month - 1, date.day) / DAY;
  const own = rows.map((row) => { for (const cell of row) { const match = /(?<!\d)(20[0-4]\d)[-/.]\d{1,2}[-/.]\d{1,2}|(?<!\d)\d{1,2}[-/.]\d{1,2}[-/.](20[0-4]\d)(?!\d)/.exec(cell); if (match) return Number(match[1] ?? match[2]); } return null; });
  const first = read.map((dates) => dates.find((date) => date !== null) ?? null), order = first.flatMap((date, row) => date ? [row] : []);
  // A list kept as things came in runs through the year and begins again after New Year.
  let on = 0, turns = 0;
  for (let at = 1; at < order.length; at++) { const gap = place(first[order[at]]!) - place(first[order[at - 1]]!); if (gap < -TURN) turns++; else if (gap >= 0) on++; }
  const running = order.length > 1 && on + turns >= (order.length - 1) * 0.95 && turns <= 5, savedYear = new Date(saved).getUTCFullYear();
  // Round LM-C131: a list of last autumn, saved in January, ends in the year before.
  const ahead = running && order.length > 0 && Date.UTC(savedYear, first[order[order.length - 1]]!.month - 1, first[order[order.length - 1]]!.day) > saved + DAY;
  let current = year ?? savedYear - (running ? turns : 0) - (ahead ? 1 : 0), before: number | null = null;
  return rows.map((row, index) => {
    const start = first[index];
    if (!start) return row;
    if (running) { if (before !== null && place(start) - before < -TURN) current++; before = place(start); }
    let of = own[index] ?? current;
    // Nothing kept in a list has happened after it was saved.
    if (own[index] === null && year === null && !running && Date.UTC(of, start.month - 1, start.day) > saved + DAY) of--;
    const written = [...row];
    let last = place(start);
    columns.forEach((at, which) => {
      const date = read[index][which];
      if (!date) return;
      if (place(date) - last < -TURN) of++;
      last = place(date);
      written[at] = `${of}-${two(date.month)}-${two(date.day)}${date.clock ? ` ${date.clock.padStart(date.clock.indexOf(":") === 1 ? date.clock.length + 1 : date.clock.length, "0")}` : ""}`;
    });
    return written;
  });
}

// Round LM-C131: "Gepackt 03.03. 08:34, Verschickt 04.03. 13:30": the steps of a case in one cell, their days without a year.
const DAYS_WITHIN = [/(?<![\d.])\d{1,2}\.\d{1,2}\.(?![\d.])/g, /(?<![\p{L}\d.:])\d{1,2}[ -]\p{L}{3,9}\b(?!\.?[ ,-]*\d{4})/gu, /(?<![\p{L}\d])\p{L}{3,9} \d{1,2}\b(?![:.]?\d|,? *\d{4})/gu];
interface DayWithin { index: number; text: string }
function daysWithin(text: string): DayWithin[] {
  const found = DAYS_WITHIN.flatMap((form) => [...text.matchAll(form)].map((match) => ({ index: match.index, text: match[0] }))).filter((day) => yearlessDate(day.text)?.sure).sort((a, b) => a.index - b.index);
  return found.filter((day, at) => !at || day.index >= found[at - 1].index + found[at - 1].text.length);
}
const withDays = (text: string, written: (day: DayWithin) => string): string => {
  let result = "", from = 0;
  for (const day of daysWithin(text)) { result += text.slice(from, day.index) + written(day); from = day.index + day.text.length; }
  return result + text.slice(from);
};
/** The columns whose cells tell several steps, each with its day, and no year. */
export function yearlessNotes(names: readonly string[], rows: readonly (readonly string[])[]): number[] {
  return rows.length < 3 ? [] : names.flatMap((_, at) => {
    const values = rows.map((row) => (row[at] ?? "").trim()).filter(Boolean);
    if (values.length < 3 || values.filter((value) => daysWithin(value).length > 1).length < values.length * 0.3 || areDatedNotes(values)) return [];
    return areDatedNotes(values.map((value) => withDays(value, () => "2024-02-01"))) ? [at] : [];
  });
}
/** The rows with a year at each of those days. */
export function withNoteYears(rows: readonly string[][], columns: readonly number[], year: number | null, saved: number): string[][] {
  if (!columns.length) return rows as string[][];
  const days = rows.map((row) => columns.flatMap((at) => daysWithin(row[at] ?? "").map((day) => day.text))), most = days.reduce((max, each) => Math.max(max, each.length), 0);
  const width = rows.reduce((max, row) => Math.max(max, row.length), 0), pad = (row: readonly string[], length: number) => [...row, ...Array<string>(length - row.length).fill("")];
  const dated = withYears(rows.map((row, index) => [...pad(row, width), ...pad(days[index], most)]), Array.from({ length: most }, (_, at) => width + at), false, year, saved);
  return rows.map((row, index) => {
    let next = 0;
    return row.map((value, at) => columns.includes(at) ? withDays(value, () => dated[index][width + next++]) : value);
  });
}

interface HandNote { yearless: string[]; year?: string; clocks: string[]; ticked?: string[] }
const read = new WeakMap<File, HandNote>();
export function keepHandTimes(from: File, to: File): void {
  const found = read.get(from), above = headings.get(from);
  if (found) read.set(to, found);
  if (above && !headings.has(to)) headings.set(to, above);
}

/** The largest tables read for dates without a year: a list kept by hand is a small one. */
const LARGEST = 32 << 20;
/** The table with its days and times as any other has them, or null for one that needs none. */
export async function fileWithHandTimes(file: File, sample: string, truncated: boolean): Promise<File | null> {
  const header = csvHeaderLine(sample);
  if (!header || file.size > LARGEST) return null;
  const lines = csvDataRows(sample, truncated, 400), delimiter = delimiterForHeader(file.name, header, lines) ?? ",";
  const names = csvHeaderNames(header, delimiter), first = lines.map((row) => [...csvHeaderNames(row, delimiter)]), ticked = tickedColumns(names, first);
  const unticked = (row: string[]) => { for (const at of ticked) row[at] = withoutTick(row[at] ?? ""); return row; };
  const times = handTimes(names, ticked.length ? first.map(unticked) : first), found = times ?? { yearless: [], dayFirst: false, clocks: [], weekdays: [] };
  const noted = yearlessNotes(names, first);
  if (!times && !ticked.length && !noted.length) return null;
  let rows: string[][] = [];
  await forEachPieceOf(file, (text) => { for (const record of csvRecords(text, false, Number.POSITIVE_INFINITY).slice(1)) rows.push(unticked([...csvHeaderNames(record, delimiter)])); });
  const titled = yearIn(headings.get(file) ?? []), named = titled ?? yearIn([file.name]), saved = file.lastModified || Date.now();
  for (const row of rows) for (const at of [...found.yearless, ...found.clocks, ...found.weekdays]) if (NO_DAY.test((row[at] ?? "").trim())) row[at] = "";
  if (found.yearless.length) rows = withYears(rows, found.yearless, found.dayFirst, named, saved);
  rows = withNoteYears(rows, noted, named, saved);
  for (const row of rows) {
    for (const at of found.clocks) if (row[at]) row[at] = dottedClock(row[at]) ?? row[at];
    for (const at of found.weekdays) if (row[at]) row[at] = row[at].trim().replace(WEEKDAY, "");
  }
  const cell = (value: string) => value.includes(delimiter) || /["\r\n]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value;
  const written = new File([[names, ...rows].map((row) => row.map(cell).join(delimiter)).join("\n"), "\n"], file.name, { type: file.type || "text/csv", lastModified: file.lastModified });
  const ownYear = noted.length > 0 && !found.yearless.length && first.every((row) => row.some((value, at) => !noted.includes(at) && /(?<!\d)20[0-4]\d(?!\d)/.test(value) && looksLikeDate(value)));
  const by = titled !== null ? "the one in the title" : named !== null ? "the one in the file's name" : "the one the file was last saved in";
  read.set(written, { yearless: [...found.yearless, ...noted].map((at) => names[at].trim()), year: ownYear ? "the one of the other date in the row is taken" : `${named ?? new Date(saved).getUTCFullYear()} is taken, ${by}`, clocks: found.clocks.map((at) => names[at].trim()), ...(ticked.length ? { ticked: ticked.map((at) => names[at].trim()) } : {}) });
  return written;
}

const listed = (names: readonly string[]): string => {
  const shown = names.slice(0, 4).map((name) => `“${name}”`), rest = names.length - shown.length, list = [...shown, ...(rest > 0 ? [`${rest} more`] : [])];
  return list.length < 2 ? list.join("") : `${list.slice(0, -1).join(", ")} and ${list[list.length - 1]}`;
};
/** What is said of a table read so, "" for any other. */
export function handTimesText(file: File | null | undefined): string {
  const found = file && read.get(file);
  if (!found) return "";
  return [found.ticked ? `The ticks beside the dates in ${listed(found.ticked)} are left out; a cell with a mark and no date is read as empty.` : "",
    found.yearless.length ? `The dates in ${listed(found.yearless)} name no year: ${found.year}, and a date that goes back by half a year or more from the one before it is in the next.` : ""].filter(Boolean).join(" ");
}
