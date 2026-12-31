// Round LM-C270: hours and amounts by person and month.
//
// A law firm's time entries, a team's worklogs or a studio's Toggl export are a row for each piece of work with its hours. They open as
// cases and steps, and what they are kept for stood nowhere: how many hours each person booked in each month, and what they came to. It
// could be asked for in Tables with five choices by whoever knew to count steps there and to add up "Hours". Here the hours are read,
// whatever the column calls them and however it writes them ("1.5", "1:30", "45m", seconds), and added up by who did them and when.
//
// Round LM-C271: and how much of them can be billed, whose weeks have no entries, and what they come to against the budgets (time-sheets.ts).
//
// A log whose steps have a start and an end says the same of the time worked on them; there it is shown in Resources only.
import { amountKind, amountText, stepAmounts } from "./case-amounts";
import type { ComparisonText } from "./compare";
import { durationColumn, durationSeconds, tookName, type DurationReading } from "./csv-durations";
import { hoursText, periodSlices, type Dimension, type PeriodUnit, type TableSpec } from "./cross-table";
import type { FlatCases } from "./flat-cases";
import { doerOf } from "./system-work";
import { cellAt, eventsIn } from "./lean-cases";
import type { LogClock } from "./log-clock";
import { shareText } from "./share-words";
import type { SheetTable } from "./sheet-export";
import { inChunks, sharedSlices, type Slices } from "./slices";
import { casesOfTable, stepNumberSlices } from "./step-columns";
import { caseSteps, findStartSource } from "./step-durations";
import { billableSentence, billableSlices, billableTold, billedHours, budgetSentence, budgetSlices, entryGapSlices, gapSentence, plainName as plain, timeSheetTables, type BillableTold, type Budgets, type EntryGap } from "./time-sheets";
import type { Measure } from "./timing-overview";
import type { Trace } from "./types";

/** What was added up: seconds of `hours`, or a column's amounts. */
export interface BookedMeasure { label: string; hours: boolean; /** A row a person, a column a period. */ cells: Float64Array; byPerson: Float64Array; byPeriod: Float64Array; total: number; /** Round LM-C271: shown as its share of this one. */ part?: BookedMeasure; /** The hours that can be billed. */ billable?: true; }
export interface Booked {
  /** The column the hours stand in; null where they are the time from each step's start to its end. */
  column: string | null;
  /** (Nearly) every row has hours and somebody who did them: the log is a time sheet. */
  sheet: boolean;
  /** Those with the most hours first, how many entries each has. */
  people: readonly string[];
  entries: Int32Array;
  unit: PeriodUnit;
  periods: readonly string[];
  /** Whether the log holds the whole of the first and of the last period. */
  whole: readonly [boolean, boolean];
  measures: readonly BookedMeasure[];
  /** Round LM-C271: it is of no process (noProcess). */
  noProcess?: true;
  /** Round LM-C271: the column that says what can be billed, and what stands out of it. */
  billable?: BillableTold & { column: string };
  /** Whose weeks have no entries. */
  gaps?: readonly EntryGap[];
  budgets?: Budgets;
}

/** Hours that were worked, beside the names tookName knows; none of what they cost, or of hours planned or left. */
const BOOKED = /(?:^|[^a-z])(?:(?:logged|worked|billed|billable|booked|actual|reported|spent|labou?r|man|person|gebuchte?|geleistete?|erfasste?|abrechenbare?)[ _-]?(?:hours?|hrs?|std|stunden|minutes?|minuten|time|zeit)|(?:hours?|hrs|stunden|minutes|minuten|time)[ _-]?(?:logged|spent|billed|booked|gebucht|geleistet)|arbeits(?:stunden|zeit)|stundenzahl|anzahl stunden|heures|horas|uren)(?:$|[^a-z])/;
const NOT_WORKED = /rate|satz|cost|kosten|price|preis|tarif|\bper\b|\/|left|open|plan|budget|estimat|remain|rest|target|wait|queue|total|gesamt|sum|since|until|\bage\b|start|begin|\bend\b|of (?:the )?day/;
/** The hour, where the name says so in a way unitOfName does not read ("Std.", "Duration (decimal)", "Billable hours worked"). */
const IN_HOURS = /(?:^|[^a-z])(?:hours?|hrs?|h|std|stunden|heures|horas|uren|decimal|dezimal)(?:$|[^a-z])/;
const IN_MINUTES = /(?:^|[^a-z])(?:minutes?|mins?|minuten)(?:$|[^a-z])/;

/** Cases read to find the column; the part of its cells that must read as a time, and of the cases with several steps those in which it changes. */
const SAMPLED = 1000, READS = 0.95, CHANGES = 0.1;
/** An entry of more than a day is no work of one person: half of them must be shorter, and of steps with a start and an end nearly all than a shift. */
const A_MINUTE = 60, A_DAY = 86_400, A_SHIFT = 16 * 3600, NEARLY_ALL = 0.95;
/** The part of the steps with hours and a person for them to be looked at, and for the log to be a time sheet. */
const ENOUGH = 0.3;
/** Periods to show side by side. */
const PERIODS = [3, 14] as const;
/** Amounts beside the hours. */
const MOST_AMOUNTS = 2;

interface HoursColumn { key: string; reading: DurationReading; /** (Nearly) every row has hours and somebody who did them. */ sheet: boolean; }
const columnOf = new WeakMap<readonly Trace[], HoursColumn | null>();
/** The column that says how long was worked on each step; null where none does, or where it says the same all through each case. */
export function hoursColumn(traces: readonly Trace[]): HoursColumn | null {
  let found = columnOf.get(traces);
  if (found === undefined) columnOf.set(traces, found = findColumn(traces));
  return found;
}
function findColumn(traces: readonly Trace[]): HoursColumn | null {
  const seen = new Map<string, { cells: string[]; people: number; several: number; changing: number } | null>();
  let rows = 0;
  for (let index = 0, every = Math.max(1, Math.floor(traces.length / SAMPLED)); index < traces.length; index += every) {
    const own = new Map<string, Set<string>>();
    let events = 0;
    for (const { attributes, resource } of traces[index].events) {
      if (++events > 200) break;
      rows++;
      if (attributes) for (const key in attributes) {
        let column = seen.get(key);
        if (column === undefined) { const name = plain(key); seen.set(key, column = (tookName(key) || BOOKED.test(name)) && !NOT_WORKED.test(name) ? { cells: [], people: 0, several: 0, changing: 0 } : null); }
        const value = column && attributes[key];
        if (!column || !value) continue;
        column.cells.push(value);
        if (resource) column.people++;
        let values = own.get(key);
        if (!values) own.set(key, values = new Set());
        values.add(value);
      }
    }
    if (events > 1) for (const [key, values] of own) { const column = seen.get(key)!; column.several++; if (values.size > 1) column.changing++; }
  }
  // Round LM-C271: "Billable hours" before "Hours" are not all that were worked.
  for (const [key, column] of [...seen].sort(([a], [b]) => Number(billedHours(plain(a))) - Number(billedHours(plain(b))))) {
    if (!column || column.several && column.changing < CHANGES * column.several) continue;
    const read = durationColumn(key, column.cells), name = plain(key);
    if (!read) continue;
    const reading: DurationReading = read.reading.unit !== null || read.written ? read.reading : { ...read.reading, unit: IN_MINUTES.test(name) ? "min" : IN_HOURS.test(name) ? "h" : null };
    if (reading.unit === "d" || reading.unit === null && !read.written) continue;
    const seconds = column.cells.map((cell) => durationSeconds(cell, reading)).filter((own): own is number => own !== null).sort((a, b) => a - b);
    if (seconds.length < READS * column.cells.length || !(seconds.at(-1)! > 0) || seconds[seconds.length >> 1] > A_DAY) continue;
    // Round LM-C334: nobody books forty seconds: "durationMs" of a program's steps says how long they ran, whoever started them.
    return { key, reading, sheet: column.people >= NEARLY_ALL * rows && seconds[seconds.length >> 1] >= A_MINUTE };
  }
  return null;
}

/** Steps read for it, and how much more often one of two steps comes before the other than after it, where they have an order. */
const ORDER_READ = 200_000, IN_ORDER = 0.5;
const orderless = new WeakMap<readonly Trace[], boolean>();
/**
 * Round LM-C271: a time sheet whose entries follow each other as the days go: design, a meeting, design again. Its cases are projects
 * (or single entries), which take no path, stop nowhere early and do not still run. Worklogs that go from analysis to testing do.
 */
export function noProcess(traces: readonly Trace[]): boolean {
  let found = orderless.get(traces);
  if (found === undefined) orderless.set(traces, found = Boolean(hoursColumn(traces)?.sheet) && !inOrder(traces));
  return found;
}
function inOrder(traces: readonly Trace[]): boolean {
  const next = new Map<string, number>();
  let read = 0, all = 0, apart = 0;
  for (const { events } of traces) {
    if (read > ORDER_READ) break;
    read += events.length;
    for (let at = 1; at < events.length; at++) if (events[at].activity !== events[at - 1].activity) { const pair = `${events[at - 1].activity}\n${events[at].activity}`; next.set(pair, (next.get(pair) ?? 0) + 1); }
  }
  for (const [pair, times] of next) { const [a, b] = pair.split("\n"), back = next.get(`${b}\n${a}`) ?? 0; if (a < b || !back) { all += times + back; apart += Math.abs(times - back); } }
  return all > 0 && apart >= IN_ORDER * all;
}

/** The time worked on each step of the flat cases, in seconds, as the column says it; NaN without. */
export function* bookedSecondSlices(table: Pick<FlatCases, "steps" | "offsets">): Slices<{ label: string; seconds: Float64Array } | null> {
  const traces = casesOfTable(table), { steps, offsets } = table, column = traces && traces.length === offsets.length - 1 ? hoursColumn(traces) : null;
  if (!traces || !column) return null;
  const { key, reading } = column, source = findStartSource(traces), seconds = new Float64Array(steps.length).fill(NaN), read = new Map<string, number>();
  yield* inChunks(traces.length, (from, to) => { for (let index = from; index < to; index++) {
    const { events } = traces[index], own = source ? caseSteps(traces[index], source) : null, first = offsets[index], many = own?.length ?? eventsIn(traces[index]);
    for (let place = 0; place < many; place++) {
      const cell = cellAt(events[own ? own[place].event : place], key);
      if (!cell) continue;
      let value = read.get(cell);
      if (value === undefined) { value = durationSeconds(cell, reading) ?? NaN; if (read.size < 20_000) read.set(cell, value); }
      seconds[first + place] = value;
    }
  } });
  return { label: key.replace(/^\w+:/u, ""), seconds };
}

/** The units of time in the order they are wanted, by how many of them there are. */
function periodsFor(dimensions: readonly Dimension[]): Dimension | undefined {
  const byUnit = (unit: PeriodUnit) => dimensions.find(({ period }) => period?.unit === unit), units = (["month", "quarter", "week", "day", "year"] as const).flatMap((unit) => byUnit(unit) ?? []);
  return units.find(({ groups }) => groups.length >= PERIODS[0] && groups.length <= PERIODS[1]) ?? byUnit("month") ?? byUnit("year") ?? units[0];
}

const booked = sharedSlices<Booked | null>();
/** Who worked how long when, and what it came to; null where the log does not say how long, or by whom. `measure`: how the time from a start to an end is counted. */
export const bookedSlices = (table: FlatCases, clock: LogClock, measure: Measure): Slices<Booked | null> => booked(table.steps, [clock, measure], () => addUp(table, clock, measure));

function* addUp(table: FlatCases, clock: LogClock, measure: Measure): Slices<Booked | null> {
  const { people, starts, ends } = table, size = ends.length;
  if (!people || !size) return null;
  const column = yield* bookedSecondSlices(table);
  let seconds = column?.seconds;
  if (!seconds) {
    if (!starts) return null;
    // From a start to an end where they lie within a shift: a machine's week-long run, or a case put aside, is no time worked.
    let timed = 0, long = 0;
    const own = seconds = new Float64Array(size).fill(NaN);
    yield* inChunks(size, (from, to) => { for (let at = from; at < to; at++) if (people.of[at] >= 0 && starts[at] <= ends[at]) { timed++; if (ends[at] - starts[at] > A_SHIFT * 1000) long++; own[at] = measure(starts[at], ends[at]); } });
    if (long > (1 - NEARLY_ALL) * timed) return null;
  }
  const dimension = periodsFor(yield* periodSlices(ends, clock, { log: [ends.reduce((first, time) => time < first ? time : first, Infinity), ends.reduce((last, time) => time > last ? time : last, -Infinity)], id: "done", label: (unit) => unit, head: "", name: (unit) => unit, words: "" }));
  if (!dimension?.placesOf || !dimension.period) return null;
  const traces = casesOfTable(table), sheet = Boolean(column && traces && hoursColumn(traces)?.sheet), bills = sheet ? yield* billableSlices(table, traces!, hoursColumn(traces!)!.key, seconds) : null;
  const amounts = stepAmounts(table.amounts).filter(({ id, label, likely }) => likely === "added" && amountKind(label) === 2 && id.replace(/^event:/u, "") !== column?.label).slice(0, MOST_AMOUNTS);
  const values: { label: string; hours: boolean; of: Float64Array; billable?: true }[] = [{ label: column?.label ?? "Time worked", hours: true, of: seconds }, ...(bills ? [{ label: "Billable hours", hours: true, of: bills.of, billable: true as const }] : [])];
  for (const { id, label } of amounts) { const of = yield* stepNumberSlices(table, id.slice("event:".length)); if (of) values.push({ label, hours: false, of }); }
  const many = people.names.length, wide = dimension.groups.length, periodOf = new Int32Array(size).fill(-1), entries = new Int32Array(many);
  let counted = 0;
  yield* inChunks(size, (from, to) => { for (let at = from; at < to; at++) {
    dimension.placesOf!(at, (place) => { periodOf[at] = place; });
    if (people.of[at] >= 0 && !Number.isNaN(seconds![at])) { counted++; entries[people.of[at]]++; }
  } });
  const added = values.map(() => new Float64Array(many * wide));
  for (const [which, { of }] of values.entries()) yield* inChunks(size, (from, to) => { for (let at = from; at < to; at++) if (people.of[at] >= 0 && periodOf[at] >= 0 && !Number.isNaN(of[at])) added[which][people.of[at] * wide + periodOf[at]] += of[at]; });
  if (counted < ENOUGH * size) return null;
  const sumOf = (cells: Float64Array, who: number) => { let sum = 0; for (let period = 0; period < wide; period++) sum += cells[who * wide + period]; return sum; };
  const order = people.names.map((_, who) => who).filter((who) => entries[who]).sort((a, b) => sumOf(added[0], b) - sumOf(added[0], a) || a - b);
  const measures = values.map(({ label, hours, billable }, which): BookedMeasure => {
    const cells = new Float64Array(order.length * wide), byPerson = new Float64Array(order.length), byPeriod = new Float64Array(wide);
    let total = 0;
    order.forEach((who, row) => { for (let period = 0; period < wide; period++) { const value = added[which][who * wide + period]; cells[row * wide + period] = value; byPerson[row] += value; byPeriod[period] += value; total += value; } });
    return { label, hours, cells, byPerson, byPeriod, total, ...(billable ? { billable } : {}) };
  });
  if (!(measures[0].total > 0)) return null;
  const names = order.map((who) => (people.spelled ?? people.names)[who]), periods = dimension.groups.map(({ name }) => name.short);
  let billable: Booked["billable"];
  const billed = measures.find((measure) => measure.billable);
  if (bills && billed) {
    measures.splice(1, 0, { ...billed, label: "Billable share", hours: false, part: measures[0] });
    delete measures[1].billable;
    const place = new Int32Array(many).fill(-1), count = new Float64Array(order.length * wide), held = new Float64Array(order.length * wide);
    order.forEach((who, row) => { place[who] = row; });
    yield* inChunks(size, (from, to) => { for (let at = from; at < to; at++) if (people.of[at] >= 0 && place[people.of[at]] >= 0 && periodOf[at] >= 0 && seconds![at] > 0 && !Number.isNaN(bills.of[at])) { const cell = place[people.of[at]] * wide + periodOf[at]; count[cell]++; if (bills.of[at] >= seconds![at] / 2) held[cell]++; } });
    billable = { column: bills.column, ...billableTold({ people: names, periods, wide, hours: measures[0].cells, billable: billed.cells, entries: count, billed: held }) };
  }
  const gaps = sheet ? yield* entryGapSlices(table, people.of, seconds, people.spelled ?? people.names, clock) : null, budgets = sheet ? yield* budgetSlices(table, traces!, clock, { hours: seconds, money: values.find(({ hours }) => !hours)?.of }) : null;
  return { column: column?.label ?? null, sheet: sheet && counted >= NEARLY_ALL * size, people: names, entries: Int32Array.from(order, (who) => entries[who]), unit: dimension.period.unit, periods, whole: dimension.period.whole, measures: measures.filter(({ hours, total }) => hours || total), ...(billable ? { billable } : {}), ...(gaps?.length ? { gaps } : {}), ...(budgets ? { budgets } : {}), ...(sheet && noProcess(traces!) ? { noProcess: true as const } : {}) };
}

/** "1,250 h", "7.5 h"; an amount as everywhere; "78%" of a share (NaN: of nothing). */
export const bookedText = ({ hours, part }: Pick<BookedMeasure, "hours" | "part">, value: number): string => part ? Number.isNaN(value) ? "–" : shareText(value, 1) : !value ? "–" : hours ? hoursText(value) : amountText(value);
/** A measure of a person in a period, of all of either (null), or of all: added up, or the share of what it is a part of. */
export function bookedValue(measure: BookedMeasure, who: number | null, period: number | null): number {
  const own = ({ cells, byPerson, byPeriod, total }: BookedMeasure) => who === null ? period === null ? total : byPeriod[period] : period === null ? byPerson[who] : cells[who * byPeriod.length + period];
  return !measure.part ? own(measure) : own(measure.part) > 0 ? own(measure) / own(measure.part) : NaN;
}

/** People named in the sentence. */
const NAMED = 3;
/** "14,102 hours by 6 people: Kaya 33%, Sato 19% and Brown 15%. Most in Sep 2025: 1,820 hours, typically 1,300 a month." */
export function bookedSentence({ people, periods, unit, whole, measures: [{ total, byPerson, byPeriod }] }: Booked): ComparisonText[] {
  const inHours = (seconds: number) => (seconds / 3600).toLocaleString("en-US", { maximumFractionDigits: seconds < 360_000 ? 1 : 0 });
  // Round LM-C315: three robots are no people.
  const systems = people.filter((name) => doerOf(name, {}) === "system").length, doers = !systems ? "people" : systems === people.length ? "systems" : "people and systems";
  const named = people.slice(0, people.length === NAMED + 1 ? NAMED + 1 : NAMED).map((name, at) => `${name} ${shareText(byPerson[at], total)}`);
  const full = [...byPeriod.keys()].filter((at) => (at > 0 || whole[0]) && (at < periods.length - 1 || whole[1])), sorted = full.map((at) => byPeriod[at]).sort((a, b) => a - b), most = full.reduce((best, at) => byPeriod[at] > byPeriod[best] ? at : best, full[0]);
  return [{ b: `${inHours(total)} hours` }, people.length > 1 ? ` by ${people.length.toLocaleString("en-US")} ${doers}: ${people.length > named.length ? "most by " : ""}${named.slice(0, -1).join(", ")} and ${named.at(-1)}.` : ` by ${people[0]}.`,
    ...(full.length >= PERIODS[0] ? [` Typically ${inHours(sorted[sorted.length >> 1])} a ${unit}, most ${/^Week of/.test(periods[most]) ? "in the week of" : unit === "day" ? "on" : "in"} ${periods[most].replace(/^Week of /, "")}: ${inHours(byPeriod[most])}.`] : [])];
}

/** Round LM-C271: what else a time sheet is opened for, a line each. */
export function sheetSentences({ billable, gaps, budgets, measures, people }: Booked): { billable: ComparisonText[] | null; gaps: ComparisonText[] | null; budgets: ComparisonText[] | null } {
  const billed = measures.find((measure) => measure.billable);
  return { billable: billable && billed ? billableSentence(measures[0].total, billed.total, billable) : null, gaps: gaps ? gapSentence(gaps, people.length) : null, budgets: budgets ? budgetSentence(budgets, amountText) : null };
}

/** Round LM-C271: the headings of the weeks without entries and of the budgets. */
export const GAPS_TITLE = "Weeks without entries";
export const budgetsTitle = ({ label, hours }: Pick<Budgets, "label" | "hours">): string => `${hours ? "Hours" : "Amounts"} against “${label}”`;

/** The same in Tables, to go on from: split by project or step, say, or only what is billable. */
export const bookedSpec = ({ column, unit }: Pick<Booked, "column" | "unit">, { hours, label, part }: Pick<BookedMeasure, "hours" | "label" | "part">): TableSpec =>
  ({ count: "steps", rows: `done:${unit}`, columns: "step:who", ...(!hours && !part ? { show: "sum", of: `added event:${label}` } : { show: column === null ? "worked" : "booked" }) });

/** What the table is called: "Hours by person and month", "Time worked by person and week". */
export const bookedTitle = ({ unit, column }: Pick<Booked, "unit" | "column">): string => `${column === null ? "Time worked" : "Hours"} by person and ${unit}`;
/** And of one of its measures. */
export const measureTitle = (item: Pick<Booked, "unit" | "column" | "measures">, measure: BookedMeasure): string => measure === item.measures[0] ? bookedTitle(item) : `${measure.label} by person and ${item.unit}`;

/** Each measure as a sheet: a row a person, a column a period. */
export function bookedSheets(item: Booked): SheetTable[] {
  const { people, periods, entries, measures } = item;
  return [...measures.map((measure) => {
    const { hours, part } = measure, own = (who: number | null, period: number | null) => { const value = bookedValue(measure, who, period); return part ? Number.isNaN(value) ? null : value : value ? hours ? value / 3600 : value : null; }, kind = part ? "percent" as const : hours ? "hours" as const : "number" as const;
    const line = (who: number | null) => [...periods.map((_, period) => own(who, period)), own(who, null)];
    return {
      name: measure === item.measures[0] ? bookedTitle(item) : `${measure.label} by person`,
      columns: [{ header: "Person" }, { header: "Entries", kind: "count" as const }, ...periods.map((header) => ({ header, kind })), { header: hours ? "All (hours)" : "All", kind, ...(hours ? { worked: true as const } : {}) }],
      rows: [...people.map((name, who) => [name, entries[who], ...line(who)]), ["All", entries.reduce((sum, count) => sum + count, 0), ...line(null)]],
    };
  }), ...timeSheetTables(item)];
}

/** On a page the periods go down, those with the most hours stand side by side. */
const ACROSS = 5, DOWN = 24;
export function bookedPage({ people, periods, unit }: Booked, measure: BookedMeasure): { head: string[]; rows: string[][]; left: number } {
  const shown = people.length <= ACROSS + 1 ? people.length : ACROSS, others = people.length - shown, from = Math.max(0, periods.length - DOWN), text = (value: number) => bookedText(measure, value), named = Array.from({ length: shown }, (_, who) => who);
  const left = (period: number | null) => { const rest = (of: BookedMeasure) => named.reduce((sum, who) => sum - bookedValue(of, who, period), bookedValue(of, null, period)), { part, ...whole } = measure; return part ? rest(part) > 0 ? rest(whole) / rest(part) : NaN : rest(measure); };
  const line = (name: string, period: number | null) => [name, ...named.map((who) => text(bookedValue(measure, who, period))), ...(others ? [text(left(period))] : []), text(bookedValue(measure, null, period))];
  return { head: [unit.charAt(0).toUpperCase() + unit.slice(1), ...people.slice(0, shown), ...(others ? [`${others} others`] : []), "All"], left: from, rows: [...periods.slice(from).map((name, at) => line(name, from + at)), line("All", null)] };
}
