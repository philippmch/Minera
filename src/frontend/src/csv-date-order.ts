// Round LM-C107: which of two numbers is the day.
//
// "03.09.2025" is the third of September wherever dates are written with dots. The CSV reader learns the order from the
// column: one first number over 12 and it reads the day first. An export of a week in early September has none, and all
// its dates were read month first: a laboratory's five days became five months, a step of an hour one of thirty days, and
// nothing said so. Such a column is written as plain dates before the log opens. With slashes both orders are in use, so
// the other date columns, the order of the rows and the time the log then covers decide, and the log says how its dates
// are read, with the other way one click away.
import { csvDataRows, csvHeaderLine, csvHeaderNames, csvRecords } from "./app-logic";
import { forEachPieceOf, withReadableTimes } from "./csv-date-time";
import { keepStepsTogether } from "./csv-step-marks";
import { looseTimeText } from "./loose-times";
import { tableJob } from "./table-jobs";
import { fileRewrittenBy } from "./table-work";

const NUMERIC = /^(\d{1,2})([-/.])(\d{1,2})\2(\d{4}|\d{2})(?![\d./-])(.*)$/;
const DAY = 86_400_000;
const SAMPLE = 1 << 16;
/** The time a log covers must be this many times longer read the other way for that to be the wrong one. */
const LONGER = 5;
/** Shares of a case's steps that go back in time: hardly any in the right order, many in the wrong one. */
const RIGHT = 0.02, WRONG = 0.1;

export interface DateOrder {
  /** Whether the day comes first. */
  dayFirst: boolean;
  /** The columns whose dates are read so, the log's timestamp first. */
  columns: string[];
  /** A date of the log as it is written. */
  example: string;
  /** The column whose dates say it for the others ("Requested Delivery"). */
  by?: string;
  /** Whether the dates have dots between their numbers: the day comes first, nothing to ask. */
  dots: boolean;
}

interface Numbers { first: number; second: number; year: number; separator: string; clock: boolean }
function numbersOf(cell: string): Numbers | null {
  const match = NUMERIC.exec(cell.trim());
  if (!match) return null;
  const first = Number(match[1]), second = Number(match[3]), year = Number(match[4]);
  if (!first || !second || first > 31 || second > 31) return null;
  return { first, second, year: match[4].length === 2 ? year + (year < 70 ? 2000 : 1900) : year, separator: match[2], clock: /\d/.test(match[5]) };
}

/** What a column's dates say of their order by themselves: a number over 12 is no month. */
type Evidence = "day" | "month" | "both" | "none";
const with12 = (evidence: Evidence, { first, second }: Numbers): Evidence =>
  first > 12 && second <= 12 ? evidence === "month" ? "both" : evidence === "both" ? "both" : "day"
    : second > 12 && first <= 12 ? evidence === "day" ? "both" : evidence === "both" ? "both" : "month" : evidence;

/** How the dates go along the rows of each case, and from when to when they run. */
class Course {
  private readonly last = new Map<string, number>();
  private up = 0;
  private down = 0;
  low = Infinity;
  high = -Infinity;
  add(id: string, at: number) {
    const before = this.last.get(id);
    if (before !== undefined) { if (at > before) this.up++; else if (at < before) this.down++; }
    this.last.set(id, at);
    if (at < this.low) this.low = at;
    if (at > this.high) this.high = at;
  }
  get moves() { return this.up + this.down; }
  /** The share that runs against the others: a table lists the oldest or the latest row first. */
  get against() { return this.moves ? Math.min(this.up, this.down) / this.moves : 0; }
}

/**
 * How the dates of the log's timestamp column are to be read, where they do not say so themselves: null for dates that
 * do (the reader learns it from the column) and for any other text. `certain` false: nothing in the table tells.
 */
export async function datesOrder(file: File, delimiter: string, columns: { id?: string; time: string }): Promise<(DateOrder & { certain: boolean }) | null> {
  const found = await orderFound(file, delimiter, columns);
  return found?.further ? null : found;
}

/**
 * Round LM-C331: `further`: the dates do say it themselves, but not in the first rows. Whatever reads the times of a table or of its log looks at the
 * first of them for which number is the day; a workshop with 3,600 jobs a day has none over 12 in its first 36,000 rows, and "typically 119 days" was said
 * of steps of twelve minutes, as their starts were read month first beside ends read day first.
 */
async function orderFound(file: File, delimiter: string, columns: { id?: string; time: string }): Promise<(DateOrder & { certain: boolean; further?: true }) | null> {
  const start = await file.slice(0, SAMPLE).text(), cut = file.size > SAMPLE, line = csvHeaderLine(start);
  if (!line) return null;
  const names = csvHeaderNames(line, delimiter), time = names.indexOf(columns.time), id = columns.id === undefined ? -1 : names.indexOf(columns.id);
  if (time < 0) return null;
  const rows = csvDataRows(start, cut, 200).map((row) => csvHeaderNames(row, delimiter));
  const dates = names.flatMap((_, index) => {
    const filled = rows.map((row) => (row[index] ?? "").trim()).filter(Boolean), read = filled.map(numbersOf).filter((found) => found !== null);
    return filled.length && read.length >= filled.length * 0.8 ? [{ index, separator: read[0].separator }] : [];
  });
  const own = dates.find((date) => date.index === time);
  if (!own) return null;
  const others = dates.filter((date) => date.index !== time && date.separator === own.separator).map((date) => date.index);
  let evidence: Evidence = "none", example = "", clock = false;
  const said = new Map<number, Evidence>(others.map((index) => [index, "none"])), days = new Set<string>(), seconds = new Set<number>();
  const asDay = new Course(), asMonth = new Course();
  const look = (values: readonly string[]) => {
    const found = numbersOf(values[time] ?? "");
    if (found && found.separator === own.separator) evidence = with12(evidence, found);
    return found;
  };
  if (rows.some((row) => { look(row); return evidence !== "none"; })) return null;
  // A table in the order of its times shows further days at its end: no need to read all of it.
  if (cut) for (const row of csvRecords((await file.slice(-SAMPLE).text()).replace(/^[^\n]*\n/, ""), false, Infinity)) { const values = csvHeaderNames(row, delimiter); if (values.length === names.length) look(values); }
  const further = () => evidence === "day" && own.separator !== "." ? { dayFirst: true, columns: [columns.time, ...others.filter((index) => said.get(index) !== "month").map((index) => names[index])], example, dots: false, certain: true, further: true as const } : null;
  if (evidence !== "none") return further();
  await forEachPieceOf(file, (text) => {
    for (const record of csvRecords(text, false, Infinity).slice(1)) {
      const values = csvHeaderNames(record, delimiter), found = look(values);
      if (evidence !== "none") return false;
      for (const index of others) { const other = numbersOf(values[index] ?? ""); if (other) said.set(index, with12(said.get(index)!, other)); }
      if (!found) continue;
      if (!example || example.length > 10 && found.first !== found.second && /^(\d+)\D\1\D/.test(example)) example = values[time].trim();
      clock ||= found.clock;
      days.add(`${found.first}/${found.second}/${found.year}`);
      seconds.add(found.second);
      const of = id < 0 ? "" : values[id] ?? "";
      asDay.add(of, Date.UTC(found.year, found.second - 1, found.first));
      asMonth.add(of, Date.UTC(found.year, found.first - 1, found.second));
    }
    return true;
  });
  if (evidence !== "none") return further();
  if (!days.size || [...days].every((day) => /^(\d+)\/\1\//.test(day))) return null;
  // The columns read along with it: a due date over 12 elsewhere says its order itself, one that says the other stays.
  const along = (day: boolean) => [columns.time, ...others.filter((index) => said.get(index) === "none" || said.get(index) === (day ? "day" : "month")).map((index) => names[index])];
  const shown = (dayFirst: boolean, certain: boolean) => ({ dayFirst, columns: along(dayFirst), example: /^\S+/.exec(example)![0], dots: own.separator === ".", certain });
  if (own.separator === ".") return shown(true, true);
  const told = new Set<Evidence>([...said.values()].filter((other) => other === "day" || other === "month"));
  if (told.size === 1) return { ...shown(told.has("day"), true), by: names[[...said].find(([, other]) => told.has(other))![0]] };
  if (asDay.moves >= 5 || asMonth.moves >= 5) {
    if (asDay.against <= RIGHT && asMonth.against >= WRONG) return shown(true, true);
    if (asMonth.against <= RIGHT && asDay.against >= WRONG) return shown(false, true);
  }
  // Days in a row of one month against the same day of month after month. The first of each month is when bills are
  // written, so days alone say nothing there.
  const covers = (course: Course) => Math.max(1, (course.high - course.low) / DAY);
  if (covers(asMonth) >= LONGER * covers(asDay) && (clock || seconds.size > 1 || !seconds.has(1))) return shown(true, true);
  if (covers(asDay) >= LONGER * covers(asMonth)) return shown(false, true);
  // Nothing tells. A table parted by semicolons comes from where decimals have a comma, and dates the day first.
  return shown(delimiter === ";", false);
}

/** A numeric date as a plain one, its time of day kept; null for any other text. */
const plainDate = (cell: string, dayFirst: boolean): string | null => {
  const found = numbersOf(cell);
  if (!found) return null;
  const swap = found.first <= 12 && (!dayFirst || found.second > 12), [day, month] = swap ? [found.second, found.first] : [found.first, found.second];
  const plain = `${found.year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
  return found.clock ? looseTimeText(cell.trim(), !swap) ?? plain + NUMERIC.exec(cell.trim())![5] : plain;
};

/** Files whose dates were turned round by hand: they say so themselves. */
const turnedRound = new WeakSet<File>();
const reading = new WeakMap<File, DateOrder & { certain: boolean; written: boolean }>();
/** How a log's dates are read, where they do not say it themselves. */
export const dateOrderOf = (file: File) => reading.get(file);
export function keepDateOrder(from: File, to: File): void { const order = reading.get(from); if (order && !turnedRound.has(to)) reading.set(to, order); }

/** `as`: the number that is the day, or "turned" for plain dates whose day and month change places. */
const datesJob = tableJob("dates", ({ delimiter, columns, as }: { delimiter: string; columns: readonly string[]; as: "day" | "month" | "turned" }) => {
  const convert = as === "turned" ? (cell: string) => /^\d{4}-(\d\d)-(\d\d)/.test(cell.trim()) ? cell.trim().replace(/^(\d{4})-(\d\d)-(\d\d)/, "$1-$3-$2") : null : (cell: string) => plainDate(cell, as === "day");
  return (text) => columns.reduce((table, column) => withReadableTimes(table, delimiter, column, convert), text);
});

/** The file with its dates written so that every part of the app reads them in the right order; the file itself where nothing is to be done. */
export async function fileWithDatesRead(file: File, delimiter: string, columns: { id?: string; time: string }): Promise<File> {
  const order = await orderFound(file, delimiter, columns);
  if (!order) return file;
  if (!order.dayFirst) { reading.set(file, { ...order, written: false }); return file; }
  const written = await fileRewrittenBy(file, datesJob, { delimiter, columns: order.columns, as: "day" });
  // What the dates say themselves needs no word, nor a way to read them otherwise.
  if (!order.further) reading.set(written, { ...order, written: true });
  return written;
}

const DAY_MONTH = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });
/** “03/09/2025” as "3 September 2025" or "9 March 2025". */
function inWords(example: string, dayFirst: boolean): string {
  const { first, second, year } = numbersOf(example)!;
  return DAY_MONTH.format(new Date(Date.UTC(year, (dayFirst ? second : first) - 1, dayFirst ? first : second)));
}
const readsText = (order: DateOrder) => `Dates such as “${order.example}” are read ${order.dayFirst ? "day" : "month"} first, as ${inWords(order.example, order.dayFirst)}.`;

/** What the log says of its dates; "" where they are written with dots or say their order themselves. */
export function dateOrderText(file: File): string {
  const order = reading.get(file);
  if (!order || order.dots || order.certain && !order.dayFirst) return "";
  const other = inWords(order.example, !order.dayFirst);
  return `${readsText(order)} ${order.by ? `Those of “${order.by}” are written so; the other way round it would be ${other}.` : order.certain ? `No date in the file has a day over 12, but the other way round (${other}) the log would not fit together.` : `Nothing in the file tells whether that is right: it could be ${other} as well.`}`;
}

/** The log with its dates read the other way round; `apart` is the file as picked, to go back to. */
export async function fileWithDatesTurned(file: File, delimiter: string, apart: File): Promise<File> {
  const order = reading.get(file)!, turned = { ...order, dayFirst: !order.dayFirst };
  const written = await fileRewrittenBy(file, datesJob, { delimiter, columns: order.columns, as: order.written ? "turned" : turned.dayFirst ? "day" : "month" });
  turnedRound.add(written);
  keepStepsTogether(written, { apart, text: readsText(turned), back: `Read the ${order.dayFirst ? "day" : "month"} first` });
  return written;
}
