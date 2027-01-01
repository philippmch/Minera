// Round LM-C362: what falls due when, day by day, week by week or month by month.
//
// Whoever pays bills plans the next payment runs: what must be paid by Sunday, what the week after, and how much money that takes by then in all. Minera said
// what is overdue and what is due within 7 days, and everything after that was one range. Here the open cases stand by the day they are due, in the periods of
// the calendar that follow the log's end, empty ones too, with what is overdue first; beside each what it adds up to, and whose it is.
import { amountCell, amountText } from "./amount-text";
import { dayWords } from "./case-groups";
import type { ComparisonText } from "./compare";
import { clockWall, type LogClock } from "./log-clock";
import type { DueAges, OpenAges } from "./open-ages";
import type { SheetTable } from "./sheet-export";
import { inChunks, type Slices } from "./slices";

export type DueUnit = "day" | "week" | "month";
/** A period, and the open cases due in it. */
export interface DuePeriod {
  /** "20 to 26 Jul 2026", "Mon 13 Jul 2026", "Aug 2026", "after 11 Oct 2026", "Overdue". */
  label: string;
  /** Overdue, or all that is due after the periods shown. */
  kind?: "over" | "later";
  /** By their places among the open cases (`OpenAges.cases`). */
  at: number[];
  /** What they are worth, and what those of this period and of all before it are. */
  worth: number; byThen: number;
}
export interface DuePlan { /** The column's name. */ label: string; unit: DueUnit; /** Those that can be chosen. */ units: readonly DueUnit[]; rows: readonly DuePeriod[]; /** The amount that is added up. */ amount: string | null; }

const DAY = 86_400_000, WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"], UNITS: readonly DueUnit[] = ["day", "week", "month"];
/** Periods shown one by one; fewer open cases that are not due yet are read at a glance. */
const MOST = 12, FEWEST = 3;
/** The part of the cases that must lie in the periods shown for a unit to be the first choice. */
const NEARLY_ALL = 0.9;

const date = (day: number) => new Date(day * DAY), dayText = (day: number) => dayWords(date(day).toISOString().slice(0, 10));
/** The last day of the period a day (counted from 1970) lies in; weeks end on Sundays. */
function lastDay(unit: DueUnit, day: number): number {
  if (unit === "day") return day;
  if (unit === "week") return day + 6 - (day + 3) % 7;
  const own = date(day);
  return Date.UTC(own.getUTCFullYear(), own.getUTCMonth() + 1, 0) / DAY;
}
/** "20 to 26 Jul 2026", "27 Jul to 2 Aug 2026", "28 Dec 2026 to 3 Jan 2027". */
export function spanText(from: number, to: number): string {
  if (from === to) return `${WEEKDAYS[date(from).getUTCDay()]} ${dayText(from)}`;
  const [day, month, year] = dayText(from).split(" "), [, lastMonth, lastYear] = dayText(to).split(" ");
  return `${year !== lastYear ? `${day} ${month} ${year}` : month !== lastMonth ? `${day} ${month}` : day} to ${dayText(to)}`;
}
const periodText = (unit: DueUnit, from: number, to: number): string => unit === "month" && date(from).getUTCDate() === 1 ? dayText(from).split(" ").slice(1).join(" ") : spanText(from, to);

/** The periods from `today` on that hold the days up to `last`, no more than are shown. */
function periodsFrom(unit: DueUnit, today: number, last: number): { from: number; to: number }[] {
  const found: { from: number; to: number }[] = [];
  for (let from = today; from <= last && found.length < MOST; from = found[found.length - 1].to + 1) found.push({ from, to: lastDay(unit, from) });
  return found;
}

/** The day on the log's calendar a case is due; days alone are counted as open-ages.ts counted them, whichever way the clocks were changed since. */
const dueDay = (past: number, days: boolean, today: number, end: number, clock: LogClock): number => days ? today - Math.round(past * 1000 / DAY) : Math.floor(clockWall(clock, end - 1000 * past).getTime() / DAY);

/** The open cases by when they are due; `picked`: the unit asked for. Null where too few are still ahead, or all of one day. `worth`: of each case of the log's table. */
export function* duePlanSlices({ cases }: Pick<OpenAges, "cases">, { label, past, days: whole }: Pick<DueAges, "label" | "past" | "days">, end: number, clock: LogClock, picked: DueUnit | null, amount: { label: string; values: ArrayLike<number> } | null): Slices<DuePlan | null> {
  const today = Math.floor(clockWall(clock, end).getTime() / DAY), days = new Float64Array(cases.length).fill(NaN), ahead: number[] = [];
  yield* inChunks(cases.length, (from, to) => { for (let at = from; at < to; at++) if (past[at] <= 0) ahead.push(days[at] = Math.max(today, dueDay(past[at], whole, today, end, clock))); });
  if (ahead.length < FEWEST) return null;
  ahead.sort((a, b) => a - b);
  const last = ahead[ahead.length - 1], nearly = ahead[Math.ceil(NEARLY_ALL * ahead.length) - 1], units = UNITS.filter((unit) => lastDay(unit, today) < last);
  if (!units.length) return null;
  const unit = units.find((own) => own === picked) ?? units.find((own) => { const shown = periodsFrom(own, today, last); return shown[shown.length - 1].to >= nearly; }) ?? units[units.length - 1];
  const spans = periodsFrom(unit, today, last), shown = spans[spans.length - 1].to, row = (text: string, kind?: "over" | "later"): DuePeriod => ({ label: text, ...(kind ? { kind } : {}), at: [], worth: 0, byThen: 0 });
  const over = row("Overdue", "over"), later = row(`after ${dayText(shown)}`, "later"), rows = spans.map(({ from, to }) => row(periodText(unit, from, to))), places = new Int32Array(shown - today + 1);
  spans.forEach(({ from, to }, place) => places.fill(place, from - today, to - today + 1));
  yield* inChunks(cases.length, (from, to) => { for (let at = from; at < to; at++) {
    if (Number.isNaN(past[at])) continue;
    const own = past[at] > 0 ? over : days[at] > shown ? later : rows[places[days[at] - today]], worth = amount?.values[cases[at]] ?? NaN;
    own.at.push(at);
    if (!Number.isNaN(worth)) own.worth += worth;
  } });
  const all = [...(over.at.length ? [over] : []), ...rows, ...(later.at.length ? [later] : [])];
  let sum = 0;
  for (const own of all) own.byThen = sum += own.worth;
  return { label, unit, units, rows: all, amount: amount?.label ?? null };
}

const count = (value: number) => value.toLocaleString("en-US");
export const DUE_PART = "When the open cases fall due";
/** "open cases whose “Due date” is 20 to 26 Jul 2026", as a filter names them. */
export const duePeriodCases = ({ label: column }: DuePlan, { label, kind }: DuePeriod): string => kind === "over" ? `open cases past their “${column}”` : `open cases whose “${column}” is ${/^\p{L}{3} \d+ /u.test(label) ? "on " : /^\p{L}{3} \d{4}$/u.test(label) ? "in " : ""}${label}`;
/** "By their “Due date” and the calendar, from 13 Jul 2026 on, when the log ends." */
export const dueAbout = ({ label }: DuePlan, end: number, clock: LogClock): string => `By their “${label}”, from ${dayText(Math.floor(clockWall(clock, end).getTime() / DAY))} on, when the log ends.`;

/** So much more than in the next largest period the largest must hold to be told of. */
const STANDS_OUT = 1.25;
/** "The most falls due 27 Jul to 2 Aug 2026: 38 cases, 41,200 of the 112,161 that are not due yet."; null where no period stands out. */
export function dueMostText({ rows, amount, unit }: DuePlan): ComparisonText[] | null {
  const weigh = (row: DuePeriod) => amount ? row.worth : row.at.length, next = rows.filter(({ kind }) => kind !== "over"), sorted = next.filter(({ kind }) => !kind).sort((a, b) => weigh(b) - weigh(a)), [most, second] = sorted;
  if (!second || weigh(most) <= 0 || weigh(most) < STANDS_OUT * weigh(second)) return null;
  const all = next.reduce((sum, row) => sum + weigh(row), 0), cases = `${count(most.at.length)} case${most.at.length === 1 ? "" : "s"}`;
  return [`Of what is not due yet the most falls due ${unit === "day" ? "on " : /^\p{L}{3} \d{4}$/u.test(most.label) ? "in " : ""}`, { b: most.label }, amount ? `: ${amountText(weigh(most))} of ${amountText(all)} in “${amount}”, ${cases}.` : `: ${cases} of ${count(all)}.`];
}

/** Whose the cases of a period are, those with the most first: by what they are worth, or by how many they are. */
export function dueNames({ at }: DuePeriod, cases: readonly number[], nameOf: (at: number) => string | null, worth: ArrayLike<number> | null): { name: string | null; cases: number; worth: number }[] {
  const held = new Map<string | null, { name: string | null; cases: number; worth: number }>();
  for (const place of at) {
    const name = nameOf(place), own = worth?.[cases[place]] ?? NaN;
    let row = held.get(name);
    if (!row) held.set(name, row = { name, cases: 0, worth: 0 });
    row.cases++;
    if (!Number.isNaN(own)) row.worth += own;
  }
  return [...held.values()].sort((a, b) => (worth ? b.worth - a.worth : 0) || b.cases - a.cases || (a.name ?? "\uffff").localeCompare(b.name ?? "\uffff", "en", { numeric: true }));
}
/** "Birk AG 12,400, Adler KG 8,100 and 5 others". */
const NAMED = 2;
export function dueNamesText(names: ReturnType<typeof dueNames>, worth: boolean): string {
  const shown = names.length <= NAMED + 1 ? names : names.slice(0, NAMED), others = names.length - shown.length;
  return `${shown.map(({ name, cases, worth: own }) => `${name ?? "none given"} ${worth ? amountText(own) : count(cases)}`).join("; ")}${others ? `; ${count(others)} others` : ""}`;
}

const PERIOD = "Due";
/** For the workbook: a row a period. */
export function dueSheet({ rows, amount, label }: DuePlan): SheetTable {
  let cases = 0;
  return { name: DUE_PART, about: `The open cases by their “${label}”, from the day the log ends on.`,
    columns: [{ header: PERIOD }, { header: "Cases", kind: "count" }, { header: "Cases by then", kind: "count" }, ...(amount ? [{ header: amount }, { header: `${amount}, by then` }] : [])],
    rows: rows.map((row) => [row.label, row.at.length, cases += row.at.length, ...(amount ? [amountCell(row.worth), amountCell(row.byThen)] : [])]) };
}
/** And a row for each customer, supplier or step, a column a period: what it is worth, or how many they are. */
export function dueByNameSheet({ rows, amount, label }: DuePlan, by: string, cases: readonly number[], nameOf: (at: number) => string | null, worth: ArrayLike<number> | null): SheetTable {
  const held = new Map<string | null, number[]>(), told = amount ? worth : null;
  rows.forEach((row, place) => { for (const { name, cases: own, worth: sum } of dueNames(row, cases, nameOf, told)) { let line = held.get(name); if (!line) held.set(name, line = rows.map(() => 0)); line[place] = told ? sum : own; } });
  const total = (line: readonly number[]) => line.reduce((sum, own) => sum + own, 0), cell = told ? amountCell : (value: number) => value, lines = [...held].sort((a, b) => Number(a[0] === null) - Number(b[0] === null) || total(b[1]) - total(a[1]));
  return { name: `Due by ${by}`, about: `${amount ? `“${amount}” of the` : "The"} open cases, by their “${label}”.`, columns: [{ header: by }, ...rows.map((row) => ({ header: row.label, ...(told ? {} : { kind: "count" as const }) })), { header: "All", ...(told ? {} : { kind: "count" as const }) }],
    rows: [...lines.map(([name, line]) => [name ?? "(none given)", ...line.map(cell), cell(total(line))]), ...(lines.length > 1 ? [["All", ...rows.map((row) => cell(told ? row.worth : row.at.length)), cell(total(rows.map((row) => told ? row.worth : row.at.length)))]] : [])] };
}
/** And each case by itself, what is due first above: the list a payment run is made from. */
export function dueListSheet({ rows, amount, label }: DuePlan, { past, days }: Pick<DueAges, "past" | "days">, { ids, cases, end, clock }: { ids: readonly string[]; cases: readonly number[]; end: number; clock: LogClock }, by: string | null, nameOf: (at: number) => string | null, worth: ArrayLike<number> | null): SheetTable {
  const listed = rows.flatMap((row) => row.at.map((at) => ({ at, row }))).sort((a, b) => past[b.at] - past[a.at] || a.at - b.at), today = Math.floor(clockWall(clock, end).getTime() / DAY), dayOf = (at: number) => dueDay(past[at], days, today, end, clock);
  return { name: "Due one by one", about: `Each open case with its “${label}”, what is due first above.`,
    columns: [{ header: "Case" }, ...(by ? [{ header: by }] : []), { header: label, kind: "date" }, { header: PERIOD }, { header: "Days overdue", kind: "count" }, ...(amount ? [{ header: amount }] : [])],
    rows: listed.map(({ at, row }) => [ids[cases[at]], ...(by ? [nameOf(at)] : []), { date: days ? DAY * dayOf(at) : clockWall(clock, end - 1000 * past[at]).getTime() }, row.label, past[at] > 0 ? Math.max(0, today - dayOf(at)) : null, ...(amount ? [amountCell(worth?.[cases[at]] ?? NaN)] : [])]), size: listed.length };
}
