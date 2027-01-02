// Round LM-C378: when something was due and how late it was, in one cell.
//
//   Train    Date        Stop      Arrival      Departure
//   ICE 571  02.03.2026  Hannover  07:50 (+7)   07:53 (+7)
//
// Railways, buses and airports write a time so: 07:50 was the plan, and it came seven minutes later. No such cell was a time, so a
// train's stops lay at midnight and its days were one case. The time it came at stands in the column here, the planned one in a
// column beside it, so that "In short" can say where the trains come late.
import { csvDataRows, csvHeaderLine, csvHeaderNames, csvRecords, delimiterForHeader } from "./app-logic";
import { clockSeconds, dayFirstDates, fileRewrittenInPieces, looksLikeDateOnly, looksLikeTimeOfDay, nextDayText } from "./csv-date-time";

const DELAYED = /^(?:(.*\d\S*?)(?:,? +|T))?(\d{1,2}:\d{2}(?::\d{2})?(?: ?[AaPp]\.?[Mm]\.?)?) *(?:\( *([+\-−–±]? ?\d{1,4}) *(?:min(?:\.|utes?|uten)?|['′])? *\)|(\+ ?\d{1,4}) *(?:min(?:\.|utes?|uten)?|['′])?)$/;
/** "23:10 (+1)" is the next day's in a flight plan, "09:25 +02" a zone: lateness comes in more sizes than these, and some of it is longer. */
const SIZES = 4, LONGER = 3;
/** Cells of a column that hold a clock, and of those the ones with a delay at least. */
const MOSTLY = 0.9, SOME = 0.1;

interface Delayed { day: string; clock: string; by: number }
function delayed(value: string): Delayed | null {
  const found = value.length <= 45 ? DELAYED.exec(value.trim()) : null;
  if (!found || found[1] && !looksLikeDateOnly(found[1]) || !looksLikeTimeOfDay(found[2])) return null;
  const by = Number((found[3] ?? found[4]).replace(/[−–]/, "-").replace(/[+± ]/g, ""));
  return { day: found[1] ?? "", clock: found[2], by };
}

/** A clock `by` minutes on, in the same hand, and the day it then is on. */
function moved({ day, clock, by }: Delayed, dayFirst: boolean): string {
  const seconds = clockSeconds(clock) + 60 * by, on = Math.floor(seconds / 86_400), own = ((seconds % 86_400) + 86_400) % 86_400, half = / ?([ap])(\.?m\.?)$/i.exec(clock);
  const two = (value: number) => String(value).padStart(2, "0"), hour = Math.floor(own / 3600), shown = half ? hour % 12 || 12 : hour;
  const time = `${/^\d:/.test(clock) ? shown : two(shown)}:${two(Math.floor(own / 60) % 60)}${/^\d+:\d+:\d/.test(clock) ? `:${two(own % 60)}` : ""}${half ? ` ${(half[1] === half[1].toLowerCase() ? hour < 12 ? "a" : "p" : hour < 12 ? "A" : "P")}${half[2]}` : ""}`;
  return day ? `${on === 1 ? nextDayText(day, dayFirst) ?? day : day} ${time}` : time;
}

export interface DelayedClocks { at: number[]; columns: string[] }

/** The columns that hold a planned clock and a delay, with a name for each one's plan; null for a table without. */
export function delayedClocks(names: readonly string[], rows: readonly (readonly string[])[]): DelayedClocks | null {
  const found = names.flatMap((_, at) => {
    const cells = rows.map((row) => (row[at] ?? "").trim()).filter(Boolean), late = cells.flatMap((cell) => delayed(cell) ?? []);
    if (late.length < 5 || late.length < cells.length * SOME) return [];
    const plain = cells.filter((cell) => looksLikeTimeOfDay(cell) || /^.*\d.* \d{1,2}:\d\d(?::\d\d)?$/.test(cell)).length, sizes = new Set(late.map(({ by }) => by));
    return late.length + plain >= cells.length * MOSTLY && sizes.size >= SIZES && [...sizes].some((by) => Math.abs(by) >= LONGER) ? [at] : [];
  });
  if (!found.length) return null;
  const taken = new Set(names);
  const columns = found.map((at) => {
    const wanted = `${names[at].trim()} ${/zeit|ankunft|abfahrt|abflug|uhr/i.test(names.join(" ")) ? "(Plan)" : "(planned)"}`;
    let own = wanted;
    for (let n = 2; taken.has(own); n++) own = `${wanted} ${n}`;
    taken.add(own);
    return own;
  });
  return { at: found, columns };
}

interface Told { names: string[]; columns: string[]; example: [string, string] }
const read = new WeakMap<File, Told>();
export function keepDelayedClocks(from: File, to: File): void { const found = read.get(from); if (found) read.set(to, found); }

/** The table with the time it was and the time planned in a column each, or null for one that needs none. */
export async function fileWithDelayedClocks(file: File, sample: string, truncated: boolean): Promise<File | null> {
  const header = csvHeaderLine(sample);
  if (!header) return null;
  const lines = csvDataRows(sample, truncated, 400), delimiter = delimiterForHeader(file.name, header, lines) ?? ",";
  const names = csvHeaderNames(header, delimiter), rows = lines.map((row) => csvHeaderNames(row, delimiter)), found = delayedClocks(names, rows);
  if (!found) return null;
  const dayFirst = dayFirstDates(rows.flatMap((row) => found.at.flatMap((at) => delayed(row[at] ?? "")?.day || []))), cell = (value: string) => value.includes(delimiter) || /["\r\n]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value;
  const planned = (value: string) => { const own = delayed(value); return own ? `${own.day ? `${own.day} ` : ""}${own.clock}` : value; }, actual = (value: string) => { const own = delayed(value); return own ? moved(own, dayFirst) : value; };
  const table = await fileRewrittenInPieces(file, (text) => csvRecords(text, false, Number.POSITIVE_INFINITY).map((record, index) => {
    const values = csvHeaderNames(record, delimiter);
    if (index && values.length === 1) return record;
    while (values.length < names.length) values.push("");
    return [...values.map((value, at) => index && found.at.includes(at) ? actual(value) : value), ...index ? found.at.map((at) => planned(values[at])) : found.columns].map(cell).join(delimiter);
  }).join("\n") + "\n");
  const example = found.at.flatMap((at) => rows.map((row) => row[at] ?? "")).find((value) => (delayed(value)?.by ?? 0) > 0) ?? "";
  read.set(table, { names: found.at.map((at) => names[at]), columns: found.columns, example: [example.trim(), actual(example)] });
  return table;
}

/** What is said of a table read so, "" for any other. */
export function delayedClocksText(file: File | null | undefined): string {
  const found = file && read.get(file);
  if (!found) return "";
  const list = (names: readonly string[]) => { const all = names.map((name) => `“${name}”`); return all.length === 1 ? all[0] : `${all.slice(0, -1).join(", ")} and ${all[all.length - 1]}`; }, one = found.names.length === 1;
  return `${list(found.names)} ${one ? "holds" : "hold"} the planned time with the minutes it came later${found.example[0] ? `: “${found.example[0]}” is read as ${found.example[1]}` : ""}. The planned ${one ? "time is" : "times are"} in ${list(found.columns)}.`;
}
