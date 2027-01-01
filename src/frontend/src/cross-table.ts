// Round LM-C230: a table of one's own. "How many claims were closed each month, by region", "how late was each depot in
// each quarter" are what a log is asked for every week, and Compare sets one thing beside the others at a time: two at once
// meant downloading the cases and building a pivot table in a spreadsheet. Here the cases are counted by any two things
// Minera can tell them apart by, one down the side and one across, with one figure in each cell.
//
// Round LM-C231: or with several figures side by side, the cases that were open as each month ended, and the steps
// themselves counted instead of the cases (cross-steps.ts): who did how many of them, when.
//
// Round LM-C232: rows within rows (each region, and in it each team; cross-nest.ts), how each figure changed against the
// period before or a year before (cross-change.ts), and the steps counted can be those of one name.

import { PHASE_FIGURE, phaseStaySlices, type Phase } from "./phases";
import type { SpanMeasure } from "./attribute-breakdown";
import { amountCell, amountOptions, amountReading, amountShort, amountText, otherOptions, readingBy, unitsText, type AmountColumn, type CaseAmounts, type ChosenAmount } from "./case-amounts";
import { dayWords, everyGroup, HANDS, RULES, type CaseGroup, type CaseSpans, type Grouping } from "./case-groups";
import { ruleKey, ruleWords, type RuleResult } from "./case-rules";
import { stepsBetween } from "./case-table";
import { MET, MISSED, RUNNING, targetInLine, type TargetResult } from "./case-target";
import { changesBeside, type TableChange } from "./cross-change";
import type { FlatCases } from "./flat-cases";
import { clockOffset, wallToInstant, type LogClock } from "./log-clock";
import { isMadeUp } from "./made-up-day";
import { duePeriodCases, duePlanSlices } from "./due-plan";
import { agesFrom, ageWords, bandOf, bandsFrom, BY_STEP, daysPassed, openAgeSlices, openOf } from "./open-ages";
import { ascending } from "./sorted";
import { shareText } from "./share-words";
import { hours, type SheetCell, type SheetTable } from "./sheet-export";
import { inChunks, type Slices } from "./slices";
import { caseNumberSlices } from "./step-columns";
import { middleOf } from "./timing-overview";

/** A figure as it is picked. */
export interface FigureSpec {
  show: string;
  /** The step (or the first of two) the figure is about. */
  step?: string;
  to?: string;
  /** Round LM-C242: the column the figure is about: a reading of its numbers ("added event:Minutes"), or what the cases (steps) are told apart by, with the value whose share is asked for. */
  of?: string;
  value?: string;
}

/** What a table shows, as it is kept (own-tables.ts): the things its rows and columns stand for by their ids, and the figure in its cells. */
export interface TableSpec extends FigureSpec {
  rows: string;
  /** Null: one column of figures, or several (`more`). */
  columns: string | null;
  /** Round LM-C231: further figures beside the first, a column each, where nothing else stands across. */
  more?: readonly FigureSpec[];
  /** Round LM-C231: the steps are counted, not the cases. */
  count?: "steps";
  /** Round LM-C232: under each row, one for each of these it has cases of. */
  within?: string;
  /** Round LM-C232: beside each figure how it changed against the period before, or the same one a year before. */
  change?: "before" | "year";
  /** Round LM-C232: of the steps only those of this name. */
  only?: string;
}
/** Figures side by side at most. */
export const MOST_FIGURES = 6;
/** The figures of a table, the first one first. */
export const figuresOf = ({ show, step, to, of, value, columns, more }: TableSpec): readonly FigureSpec[] => [{ show, ...(step ? { step } : {}), ...(to ? { to } : {}), ...(of ? { of } : {}), ...(value !== undefined ? { value } : {}) }, ...(columns === null ? more ?? [] : [])];

/** Something cases are told apart by, for the rows or the columns. */
export interface Dimension {
  id: string;
  /** In a list ("Month they started"), under its `head` ("When they started"). */
  label: string;
  head: string;
  /** In the title of a table: "Region", "month started". */
  name: string;
  groups: readonly CaseGroup[];
  placesOf?: Grouping["placesOf"];
  /** The groups are periods that follow each other. */
  inOrder?: true;
  /** Round LM-C231: a case is in each period at whose end it was open: what the periods are, and when each ended (the last with the log). */
  open?: { unit: PeriodUnit; ends: Float64Array };
  /** Round LM-C232: the groups are these periods of the calendar, none left out; whether the log holds the whole of the first and of the last. */
  period?: { unit: PeriodUnit; whole: readonly [first: boolean, last: boolean] };
  /** Round LM-C359: only the cases still open have a place here, 1 each, and how long they have been is counted up to `end`, as the log ends. */
  among?: { open: Uint8Array; end: number };
}

const upper = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

export type PeriodUnit = "year" | "quarter" | "month" | "week" | "day";
const UNITS: readonly PeriodUnit[] = ["year", "quarter", "month", "week", "day"], DAY = 86_400_000;
/** Periods in a table at most: a finer unit is not offered. And how many are good to begin with. */
const MOST_PERIODS = 120, GOOD_PERIODS = [4, 40] as const;
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

const dayText = (number: number) => dayWords(new Date(number * DAY).toISOString().slice(0, 10));
const PER: Record<"year" | "quarter" | "month", number> = { year: 12, quarter: 3, month: 1 };

/** The number of the period a day (counted from 1970) lies in, counted from any one; the periods between two follow each other without a gap. */
function periodNumber(unit: PeriodUnit, day: number): number {
  // 1970 began on a Thursday; weeks begin on Mondays.
  if (unit === "day") return day;
  if (unit === "week") return Math.floor((day + 3) / 7);
  const date = new Date(day * DAY);
  return Math.floor((date.getUTCFullYear() * 12 + date.getUTCMonth()) / PER[unit]);
}
/** The first day of a period. */
function firstDay(unit: PeriodUnit, number: number): number {
  if (unit === "day" || unit === "week") return unit === "day" ? number : number * 7 - 3;
  const month = number * PER[unit];
  return Date.UTC(Math.floor(month / 12), month % 12, 1) / DAY;
}
function periodName(unit: PeriodUnit, number: number): { short: string; words: string } {
  if (unit === "day") { const short = dayText(number); return { short, words: `on ${short}` }; }
  if (unit === "week") { const day = dayText(firstDay(unit, number)); return { short: `Week of ${day}`, words: `in the week of ${day}` }; }
  const month = number * PER[unit], year = Math.floor(month / 12), short = unit === "year" ? String(year) : unit === "quarter" ? `Q${month % 12 / 3 + 1} ${year}` : `${MONTHS[month % 12]} ${year}`;
  return { short, words: `in ${short}` };
}

/** The day each time falls on, counted from 1970 on the log's clock; NaN where there is no time. Null without any, and where the days are made up: their own periods are among the groups Compare has. */
interface Days { of: Float64Array; first: number; last: number; }
function* daySlices(times: Float64Array, clock: LogClock): Slices<Days | null> {
  const of = new Float64Array(times.length).fill(NaN);
  let first = Infinity, last = -Infinity, low = Infinity, high = -Infinity;
  yield* inChunks(times.length, (lower, upper) => {
    for (let index = lower; index < upper; index++) {
      const time = times[index];
      if (Number.isNaN(time)) continue;
      const day = of[index] = Math.floor((time + clockOffset(clock, time) * 60_000) / DAY);
      if (day < first) first = day;
      if (day > last) last = day;
      if (time < low) low = time;
      if (time > high) high = time;
    }
  });
  return first > last || isMadeUp(low, high) ? null : { of, first, last };
}

/** Days a log may lack of a period at its start or end that is still a whole one: it begins after the holidays, or on a Friday. */
const MAY_LACK: Record<PeriodUnit, number> = { year: 10, quarter: 7, month: 4, week: 2, day: 0 };
/** Whether a log from one time to another holds the whole of its first and last period. */
function wholeEnds(unit: PeriodUnit, [from, to]: readonly [number, number], first: number, last: number, clock: LogClock): readonly [boolean, boolean] {
  const wall = (time: number) => (time + clockOffset(clock, time) * 60_000) / DAY;
  // A log of days ends at midnight of its last one, which is over by then; one of hours in the evening.
  const begun = Math.floor(wall(from)), end = wall(to), over = end % 1 === 0 || end % 1 >= 2 / 3 ? Math.floor(end) + 1 : Math.floor(end);
  return [begun - firstDay(unit, first) <= MAY_LACK[unit], firstDay(unit, last + 1) - over <= MAY_LACK[unit]];
}

interface Periods { unit: PeriodUnit; from: number; size: number; /** The period of a day, its place among them. */ at: (day: number) => number; }
/** The units of time some days can be counted by. */
function periodsOf({ first, last }: Days): Periods[] {
  return UNITS.flatMap((unit): Periods[] => {
    const from = periodNumber(unit, first), size = periodNumber(unit, last) - from + 1;
    if (size < 2 || size > MOST_PERIODS) return [];
    const places = Int16Array.from({ length: last - first + 1 }, (_, day) => periodNumber(unit, first + day) - from);
    return [{ unit, from, size, at: (day) => places[day - first] }];
  });
}

/** What the time of each case (step) falls in: its day, week, month, quarter or year; periods without any stay in the row. `what` it is that did it: "cases started", "steps done". */
export function* periodSlices(times: Float64Array, clock: LogClock, { id, label, head, name, words, log }: { id: string; label: (unit: string) => string; head: string; name: (unit: string) => string; words: string; /** The first and the last time of the log. */ log: readonly [number, number] }): Slices<Dimension[]> {
  const days = yield* daySlices(times, clock), dimensions: Dimension[] = [];
  if (days) for (const { unit, from, size, at } of periodsOf(days)) {
    const places = new Int16Array(times.length).fill(-1), counts = new Int32Array(size);
    yield* inChunks(times.length, (lower, upper) => { for (let index = lower; index < upper; index++) if (!Number.isNaN(days.of[index])) counts[places[index] = at(days.of[index])]++; });
    dimensions.push({
      id: `${id}:${unit}`, label: label(upper(unit)), head, name: name(unit), inOrder: true,
      groups: Array.from({ length: size }, (_, place): CaseGroup => { const own = periodName(unit, from + place); return { id: own.short, cases: counts[place], holds: (index) => places[index] === place, name: { short: own.short, words: `${words} ${own.words}` } }; }),
      placesOf: (index, into) => { if (places[index] >= 0) into(places[index]); },
      period: { unit, whole: wholeEnds(unit, log, from, from + size - 1, clock) },
    });
  }
  return dimensions;
}
const casePeriods = (did: "started" | "ended", log: readonly [number, number]) => ({ log, id: did, label: (unit: string) => `${unit} they ${did}`, head: `When they ${did}`, name: (unit: string) => `${unit} ${did}`, words: `cases ${did}` });

/**
 * Round LM-C231: the cases that were open as each day, week, month, quarter or year ended: what was left to do. A case is
 * open from the period it starts in up to the one it ends in, which it is no longer open at the end of; one still running
 * is open to the last, as the log ends.
 */
function* openSlices({ first, last }: CaseSpans, running: Uint8Array, clock: LogClock): Slices<Dimension[]> {
  const began = yield* daySlices(first, clock), done = began && (yield* daySlices(last, clock));
  if (!began || !done) return [];
  const span: Days = { of: began.of, first: began.first, last: Math.max(began.last, done.last) }, end = last.reduce((latest, time) => time > latest ? time : latest, -Infinity);
  return periodsOf(span).map(({ unit, from, size, at }): Dimension => {
    const low = new Int16Array(first.length), high = new Int16Array(first.length), counts = new Int32Array(size + 1);
    for (let index = 0; index < first.length; index++) {
      if (Number.isNaN(began.of[index])) continue;
      low[index] = at(began.of[index]); high[index] = running[index] === RUNNING ? size : at(done.of[index]);
      if (high[index] > low[index]) { counts[low[index]]++; counts[high[index]]--; }
    }
    for (let place = 1; place < size; place++) counts[place] += counts[place - 1];
    const ends = Float64Array.from({ length: size }, (_, place) => Math.min(end, wallToInstant(clock, firstDay(unit, from + place + 1) * DAY)));
    return {
      id: `open:${unit}`, label: `Open at the end of each ${unit}`, head: "When they were open", name: `end of ${unit}`, inOrder: true, open: { unit, ends }, period: { unit, whole: [true, true] },
      groups: Array.from({ length: size }, (_, place): CaseGroup => { const { short, words } = periodName(unit, from + place); return { id: short, cases: counts[place], holds: (index) => low[index] <= place && place < high[index], name: { short, words: `cases open at the end of ${unit === "day" ? short : unit === "week" ? words.slice(3) : short}` } }; }),
      placesOf: (index, into) => { for (let place = low[index]; place < high[index]; place++) into(place); },
    };
  });
}

/** Round LM-C359: the open cases by the step they stand at and by their age (open-ages.ts), for a table of them alone. */
function* openDimensionSlices(table: FlatCases, running: Uint8Array, end: number, clock: LogClock): Slices<Dimension[]> {
  const ages = yield* openAgeSlices(table, openOf(running), end, clock), size = table.ids.length;
  if (!ages.cases.length) return [];
  const open = new Uint8Array(size), among = { open, end }, head = "The cases still open", places = (of: (at: number) => number) => { const found = new Int32Array(size).fill(-1); ages.cases.forEach((index, at) => { found[index] = of(at); }); return found; };
  for (const index of ages.cases) open[index] = 1;
  const dimension = (id: string, label: string, name: string, groups: readonly { id: string; short: string; words: string }[], at: Int32Array, inOrder: boolean): Dimension => {
    const counts = new Int32Array(groups.length);
    for (const index of ages.cases) if (at[index] >= 0) counts[at[index]]++;
    return { id, label, head, name, among, ...(inOrder ? { inOrder: true as const } : {}), groups: groups.map(({ id: own, short, words }, place) => ({ id: own, cases: counts[place], holds: (index: number) => at[index] === place, name: { short, words } })), placesOf: (index, into) => { if (at[index] >= 0) into(at[index]); } };
  };
  const steps = [...new Set(ages.steps)].sort((a, b) => a - b), found: Dimension[] = [dimension(BY_STEP, "Step they are at", "step they are at", steps.map((step) => ({ id: table.names[step], short: table.names[step], words: `cases at “${table.names[step]}”` })), places((at) => steps.indexOf(ages.steps[at])), false)];
  yield;
  // Round LM-C360: and how far they are past the day they are due by, the first of them where that is what they are read by.
  const due = daysPassed(ages).map(({ from, label }) => ({ from, label: `Days past their “${label}”`, name: `how far they are past their “${label}”` }));
  const ways = [{ from: "began" as const, label: "Age (from their first step)", name: "how long ago they began" }, { from: "touched" as const, label: "Time since their last step", name: "how long ago their last step was" }, ...due];
  for (const { from, label: way, name } of ways) {
    const bands = bandsFrom(ages, from), seconds = agesFrom(ages, from);
    found.push(dimension(`age:${from}`, way, name, bands.map(({ label }) => ({ id: label, short: label, words: `cases ${ageWords(from, label)}` })), places((at) => bandOf(seconds[at], bands)), true));
    yield;
  }
  // Round LM-C362: and the week or month they are due in, for what each customer or supplier is to pay or to be paid when.
  const main = ages.due?.find((own) => own.main), first = main && (yield* duePlanSlices(ages, main, end, clock, null, null));
  for (const unit of first ? first.units : []) {
    const plan = (yield* duePlanSlices(ages, main!, end, clock, unit, null))!, of = new Int32Array(ages.cases.length).fill(-1);
    plan.rows.forEach((row, place) => { for (const at of row.at) of[at] = place; });
    found.push(dimension(`due:${unit}`, `${upper(unit)} of their “${plan.label}”`, `${unit} of their “${plan.label}”`, plan.rows.map((row) => ({ id: row.label, short: row.label, words: duePeriodCases(plan, row).replace(/^open /, "") })), places((at) => of[at]), true));
    yield;
  }
  return found;
}

const OWN = "What Minera reads from the log", COLUMNS = "Columns of the log";
/** Groupings that are no rows of a table: two sides of a day, the slowest of the cases, rules one of which is kept while another is broken. */
const NO_ROWS: ReadonlySet<string> = new Set(["duration", "start", RULES]);

/**
 * What the rows and the columns of a table can stand for: when cases started and ended, what Compare can tell them apart
 * by, and the log's columns. A case that still runs has not ended in any period.
 */
export function* tableDimensionSlices(groupings: readonly Grouping[], spans: CaseSpans, running: Uint8Array, clock: LogClock, /** Round LM-C359: the cases, and when the log ends. */ cases?: { table: FlatCases; end: number }): Slices<Dimension[]> {
  const log = [spans.first.reduce((low, time) => time < low ? time : low, Infinity), spans.last.reduce((high, time) => time > high ? time : high, -Infinity)] as const;
  const started = yield* periodSlices(spans.first, clock, casePeriods("started", log)), ended = yield* periodSlices(spans.last.map((time, index) => running[index] === RUNNING ? NaN : time), clock, casePeriods("ended", log));
  const open = yield* openSlices(spans, running, clock);
  const start = started.length ? undefined : groupings.find(({ id }) => id === "start");
  const others = groupings.filter(({ id }) => !NO_ROWS.has(id)).map((grouping): Dimension => {
    const { id, label, column, placesOf } = grouping;
    // Of the steps only those gone through: "“Check” repeated" is a figure (`again`), not a row beside "With “Check”".
    const groups = id === "step" ? grouping.groups.filter((group) => group.id.startsWith("through:")).map((group) => ({ ...group, name: { ...group.name, short: group.name.short.replace(/^With /, "") } })) : grouping.groups;
    return { id, label, head: column ? COLUMNS : OWN, name: column ? label : label.charAt(0).toLowerCase() + label.slice(1), groups, ...(placesOf ? { placesOf } : {}), ...(groups.length > 1 && groups.every((group) => group.period) ? { inOrder: true as const } : {}) };
  });
  const still = cases ? yield* openDimensionSlices(cases.table, running, cases.end, clock) : [];
  return [...started, ...ended, ...open, ...still, ...(start ? [{ id: "start", label: start.label, head: OWN, name: "when they started", groups: everyGroup(start), inOrder: true as const }] : []),
    // A single step that only some cases have tells them apart from the rest.
    ...others.filter(({ groups, id }) => groups.length > (id === HANDS || id === "step" || id === "resource" ? 0 : 1))];
}

const NAMES: Readonly<Record<string, string>> = { weekday: "the weekday they started", daytime: "the time of day they started", monthpart: "the part of the month they started", start: "when they started", step: "the steps they take", end: "how they end", resource: "who worked on them", [HANDS]: "whether people did the work", "step:name": "step", "step:who": "who did it", "step:weekday": "the weekday", "step:hour": "the hour of the day", [BY_STEP]: "step they are at", "age:began": "how long ago they began", "age:touched": "how long ago their last step was" };
/** What a table's rows or columns stand for, in words, also where the cases shown are all alike by it. */
export const dimensionName = (id: string, dimensions: readonly Dimension[]): string => dimensions.find((item) => item.id === id)?.name ?? NAMES[id] ?? id.replace(/^(started|ended):(\w+)$/, "$2 $1").replace(/^open:(\w+)$/, "end of $1").replace(/^done:(\w+)$/, "$1 done").replace(/^due:(\w+)$/, "$1 they are due").replace(/^age:due:(?:case|event):(.*)$/, "how far they are past their “$1”").replace(/^(?:case|event|step):/, "");

/** The unit of time to begin with: months of a year, weeks of a quarter. */
export function firstPeriods(dimensions: readonly Dimension[], did = "started"): Dimension | undefined {
  const units = ["month", "week", "day", "quarter", "year"].flatMap((unit) => dimensions.filter((dimension) => dimension.id === `${did}:${unit}`));
  return units.find(({ groups }) => groups.length >= GOOD_PERIODS[0] && groups.length <= GOOD_PERIODS[1]) ?? units[0] ?? dimensions.find(({ id }) => id === "start");
}

/** The table shown before anything is picked: the cases started in each period, by the first column with a few values. */
export function firstTable(dimensions: readonly Dimension[]): TableSpec | null {
  const rows = firstPeriods(dimensions) ?? dimensions[0];
  if (!rows) return null;
  const few = dimensions.filter((dimension) => dimension !== rows && dimension.head === COLUMNS && !dimension.inOrder && dimension.groups.length <= 8);
  // A column with nearly all cases in one of its values says little beside another.
  const uneven = ({ groups }: Dimension) => { const cases = groups.map((group) => group.cases ?? 0); return Math.max(...cases) > 0.9 * cases.reduce((sum, own) => sum + own, 0); };
  const across = few.find((dimension) => !uneven(dimension)) ?? few[0];
  return { rows: rows.id, columns: across?.id ?? null, show: "cases" };
}

/** Round QM: tables to begin with, for whoever sees the lists for the first time: what is asked of a log most often, where it has an answer. */
export function startTables(dimensions: readonly Dimension[], { people, steps }: { /** Somebody is named for the steps. */ people: boolean; steps: number }): { label: string; spec: TableSpec }[] {
  // Round LM-C359: what there is to do, by age.
  const aged = dimensions.find(({ id }) => id === "age:began"), stands = dimensions.find(({ id }) => id === BY_STEP), old = aged && aged.groups.length > 1 && stands && aged.among!.open.reduce((sum, own) => sum + own, 0) >= FEW ? [{ label: "How old the open cases are", spec: { rows: BY_STEP, columns: "age:began", show: "cases" } }] : [];
  // Round LM-C360: and of invoices, how far they are past their day.
  const due = dimensions.find(({ id, groups }) => id.startsWith("age:due:") && groups.length > 1);
  if (due && stands && due.groups.reduce((sum, { cases = 0 }) => sum + cases, 0) >= FEW) old.unshift({ label: `The open cases by ${due.name}`, spec: { rows: BY_STEP, columns: due.id, show: "cases" } });
  const rows = firstPeriods(dimensions), across = dimensions.find(({ id }) => id === firstTable(dimensions)?.columns), end = dimensions.find(({ id }) => id === "end"), named = (item: Dimension) => item.head === COLUMNS ? item.label : item.name;
  return [
    ...(rows ? [{ label: `How many cases and how long, by ${rows.name}`, spec: { rows: rows.id, columns: null, show: "cases", more: [{ show: "median" }] } }] : []),
    ...(across ? [{ label: `How long they take, by ${named(across)}`, spec: { rows: across.id, columns: null, show: "median", more: [{ show: "cases" }] } }] : []),
    ...(end && rows ? [{ label: `How they end, by ${rows.name}`, spec: { rows: rows.id, columns: "end", show: "ofRow" } }] : []),
    ...(end && across ? [{ label: `How they end, by ${named(across)}`, spec: { rows: across.id, columns: "end", show: "ofRow" } }] : []),
    ...old,
    ...(people && steps > 1 ? [{ label: "Who does which step", spec: { count: "steps" as const, rows: "step:who", columns: "step:name", show: "steps" } }] : []),
  ];
}

/** How a cell's figure comes from its cases: their number, their share of a row, a column or all, or what `values` has for each. */
type How = "cases" | "ofRow" | "ofColumn" | "ofGroup" | "share" | "middle" | "average" | "total"
  /** Round LM-C231: how many different ones there are by `keys`, and how many each of them has. */
  | "different" | "perCase";
export interface Figure {
  id: string;
  /** In the list of figures, and (`title`) at the head of the table. */
  label: string;
  title: string;
  how: How;
  /** "hours": time added up, which is no length of anything. */
  kind: "count" | "share" | "time" | "amount" | "number" | "hours";
  /** What each case adds; NaN for one it does not apply to. For a share 1 or 0. */
  values?: Float64Array;
  /** Of "different" and "perCase": what there are different ones of; -1 for none. */
  keys?: Int32Array;
  /** Said under the table. */
  note?: string;
  /** Round LM-C242: it begins with a column's name, which keeps its capital. */
  named?: true;
}
/** A figure that is a number of cases, or their share of others. */
export const countsCases = ({ how }: Pick<Figure, "how">): boolean => how === "cases" || how === "ofRow" || how === "ofColumn" || how === "ofGroup";

/** What the figures are made of. */
export interface TableFacts {
  table: FlatCases;
  spans: CaseSpans;
  running: Uint8Array;
  measure: SpanMeasure;
  /** Times count working hours only. */
  working: boolean;
  targets: readonly TargetResult[];
  rules: readonly RuleResult[];
  amount: ChosenAmount | null;
  /** Round LM-C236: the phases the steps were put into (phases.ts), and when the log ends. */
  phases?: readonly Phase[];
  end?: number;
}

export const GROUP_NOTE = "Of a row that is under no other it is its share of all.";
/** Round LM-C232: what a row within another holds of it. */
export const IN_GROUP = { id: "ofGroup", label: "Share of the row it is under" };
/** Round LM-C242: figures of a column picked beside them: its numbers added up, their average and the middle one, and the share with one of its values. */
export const COLUMN_FIGURES = { sum: "Total of a column…", avg: "Average of a column…", mid: "Middle value of a column…" } as const, VALUE_FIGURE = "with";
const isColumnFigure = (show: string): show is keyof typeof COLUMN_FIGURES => Object.hasOwn(COLUMN_FIGURES, show);
export const columnFigureItems = () => Object.entries(COLUMN_FIGURES).map(([id, label]) => ({ id, label }));
/** Which picks a figure asks for beside it: a column of numbers, or a column and one of its values. */
export const figureColumns = (show: string): "numbers" | "value" | null => isColumnFigure(show) ? "numbers" : show === VALUE_FIGURE ? "value" : null;
/** What a share "with a value" can be of: what tells the cases (steps) apart by values, not by periods; the steps gone through have a figure of their own. */
export const valueDimensions = (dimensions: readonly Dimension[]): Dimension[] => dimensions.filter(({ id, inOrder, open, among, groups, placesOf }) => id !== "step" && !inOrder && !open && !among && groups.length > 1 && Boolean(placesOf || groups[0].holds));

/** The figure of a column's numbers, one a case (or step). `unit`: what has one. */
export function columnFigure(show: string, label: string, values: Float64Array, unit: "case" | "step", note = ""): Figure {
  const words = show === "sum" ? "total" : show === "avg" ? `average ${unit}` : `middle ${unit}`, title = `${label}, ${words}`;
  return { id: show, label: title, title, how: show === "sum" ? "total" : show === "avg" ? "average" : "middle", kind: "amount", values, named: true,
    ...(show === "mid" || note ? { note: [show === "mid" ? `Half of the ${unit}s of a cell with a number there have this much at most.` : "", note].filter(Boolean).join(" ") } : {}) };
}
/** Round LM-C316: nor are kilograms and pieces one sum. */
export const currenciesNote = (amounts: CaseAmounts, column?: Pick<AmountColumn, "units" | "label">): string => column?.units ? `“${column.label}” is in ${unitsText(column.units)}; the numbers are taken as written, whatever their unit is.` : amounts.currencies.length > 1 ? `The log holds ${amounts.currencies.length} currencies; amounts are taken as written, whatever theirs is.` : "";

/** The share of the cases (steps) with one value of `dimension`; one no case of these has is none of them. */
export function* valueFigureSlices(dimensions: readonly Dimension[], { of, value }: FigureSpec, size: number, unit: "case" | "step"): Slices<Figure | null> {
  const dimension = dimensions.find(({ id }) => id === of);
  if (!dimension || value === undefined) return null;
  const { groups, placesOf, head, name } = dimension, place = groups.findIndex(({ id }) => id === value), group = groups[place], values = new Float64Array(size);
  if (group) yield* inChunks(size, (from, to) => { for (let index = from; index < to; index++) if (placesOf) placesOf(index, (own) => { if (own === place) values[index] = 1; }); else if (group.holds(index)) values[index] = 1; });
  const own = group?.name.words.replace(/^the /, "") ?? "", title = !group || head === COLUMNS ? `Share with ${name} “${group?.name.short ?? value}”` : `Share of ${unit === "case" || own.startsWith("cases ") ? own : `steps ${own}`}`;
  return { id: VALUE_FIGURE, label: title, title, how: "share", kind: "share", values };
}

/** The figures to choose from, without their values; those about a step are given one apart. */
export function figureChoices({ targets, rules, amount, phases = [], table }: Pick<TableFacts, "targets" | "rules" | "amount" | "phases"> & { table?: Pick<FlatCases, "amounts"> }, nested = false, dimensions: readonly Dimension[] = []): { head: string; items: { id: string; label: string }[] }[] {
  return [
    { head: "Cases", items: [{ id: "cases", label: "Number of cases" }, { id: "ofRow", label: "Share of the row" }, { id: "ofColumn", label: "Share of the column" }, ...(nested ? [IN_GROUP] : [])] },
    { head: "Time", items: [{ id: "median", label: "Typical duration (half finish within)" }, { id: "mean", label: "Average duration" }, { id: "between", label: "Typical time between two steps…" },
      ...targets.map(({ target }) => ({ id: `target:${target.id}`, label: `Share ${targetInLine(target)}` }))] },
    { head: "Steps", items: [{ id: "through", label: "Share that goes through a step…" }, { id: "again", label: "Share that does a step more than once…" }, { id: "steps", label: "Steps in an average case" }] },
    ...(phases.length ? [{ head: "Phases", items: phases.map(({ name }) => ({ id: PHASE_FIGURE + name, label: `Typical time in the phase “${name}”` })) }] : []),
    ...(rules.length ? [{ head: "Rules", items: rules.map(({ rule }) => ({ id: `rule:${ruleKey(rule)}`, label: `Share that breaks: ${ruleWords(rule)}` })) }] : []),
    ...(amount || numberChoices(table?.amounts).length ? [{ head: "Amounts", items: [...(!amount || amount.difference ? [] : [{ id: "total", label: `${amount.label}, total` }]), ...(amount ? [{ id: "each", label: `${amount.label}, average case` }] : []), ...(numberChoices(table?.amounts).length ? columnFigureItems() : [])] }] : []),
    ...(valueDimensions(dimensions).length ? [{ head: "Values", items: [{ id: VALUE_FIGURE, label: "Share with a value of a column…" }] }] : []),
  ];
}

/** Which steps a figure asks for: one, two, or one or any of them. */
export const figureSteps = (show: string): "one" | "two" | "any" | null => show === "between" ? "two" : show === "through" ? "one" : show === "again" ? "any" : null;

/** The figure a table shows, with each case's value; null for one the log cannot tell (a rule taken back, a step that is gone). */
export function* figureSlices(facts: TableFacts, asked: FigureSpec, dimensions: readonly Dimension[] = []): Slices<Figure | null> {
  const { show, step, to } = asked;
  const { table, spans, measure, targets, rules, amount, working } = facts, { names, offsets, steps, ends } = table, size = table.ids.length;
  const hoursOnly = working ? ", in working hours" : "";
  const each = function* (of: (index: number, from: number, to: number) => number): Slices<Float64Array> {
    const values = new Float64Array(size);
    yield* inChunks(size, (lower, upper) => { for (let index = lower; index < upper; index++) values[index] = of(index, offsets[index], offsets[index + 1]); });
    return values;
  };
  if (show.startsWith(PHASE_FIGURE)) {
    const { phases = [], running, end } = facts, name = show.slice(PHASE_FIGURE.length), at = phases.findIndex((phase) => phase.name === name);
    if (at < 0 || end === undefined) return null;
    const title = `Typical time in the phase “${name}”${hoursOnly}`;
    return { id: show, label: title, title, how: "middle", kind: "time", values: (yield* phaseStaySlices(table, running, end, phases, measure)).values[at], note: "Of the cases that came to the phase and are no longer in it; half of them were in it for the time shown at most." };
  }
  if (isColumnFigure(show)) {
    const { amounts } = table, reading = readingBy(amounts, asked.of);
    const other = otherOptions(amounts).find(({ key }) => key === asked.of), read = other && (yield* caseNumberSlices(table, other.column.id, other.how === "added"));
    if (other && read) return columnFigure(show, other.column.label, read, "case", other.column.bySteps ? `“${other.column.label}” is ${other.how === "added" ? "all of a case added up" : "the last one of each case"}.` : "");
    if (!amounts || !reading) return null;
    const how = amountReading(amounts, reading);
    return columnFigure(show, reading.label, reading.values, "case", [how && `“${reading.label}” is ${how}.`, currenciesNote(amounts, reading.column)].filter(Boolean).join(" "));
  }
  if (show === VALUE_FIGURE) return yield* valueFigureSlices(dimensions, asked, size, "case");
  const kept = (met: ArrayLike<number>, counted: number) => Float64Array.from({ length: size }, (_, index) => met[index] === MET || met[index] === MISSED ? Number(met[index] === counted) : NaN);
  switch (show) {
    case "cases": return { id: show, label: "Number of cases", title: "Number of cases", how: "cases", kind: "count" };
    case "ofRow": return { id: show, label: "Share of the row", title: "Share of the cases of each row", how: "ofRow", kind: "share" };
    case "ofColumn": return { id: show, label: "Share of the column", title: "Share of the cases of each column", how: "ofColumn", kind: "share" };
    case "ofGroup": return { id: show, label: IN_GROUP.label, title: "Share of the cases of the row above", how: "ofGroup", kind: "share", note: GROUP_NOTE };
    case "median": return { id: show, label: "Typical duration", title: `Typical duration${hoursOnly}`, how: "middle", kind: "time", values: spans.seconds, note: "Half of the cases of a cell finish within the time shown." };
    case "mean": return { id: show, label: "Average duration", title: `Average duration${hoursOnly}`, how: "average", kind: "time", values: spans.seconds };
    case "steps": return { id: show, label: "Steps in an average case", title: "Steps in an average case", how: "average", kind: "number", values: yield* each((_, from, until) => until - from) };
    case "between": {
      const a = names.indexOf(step ?? ""), b = names.indexOf(to ?? "");
      if (a < 0 || b < 0) return null;
      const title = `Typical time from “${names[a]}” to “${names[b]}”${hoursOnly}`;
      return { id: show, label: title, title, how: "middle", kind: "time", note: "Of the cases that come from the one step to the other; half of them within the time shown.",
        values: yield* each((_, from, until) => { const found = stepsBetween(steps.subarray(from, until), ends.subarray(from, until), a, b); return found ? measure(found[0], found[1]) : NaN; }) };
    }
    case "through": {
      const a = names.indexOf(step ?? "");
      if (a < 0) return null;
      const title = `Share that goes through “${names[a]}”`;
      return { id: show, label: title, title, how: "share", kind: "share", values: yield* each((_, from, until) => { for (let at = from; at < until; at++) if (steps[at] === a) return 1; return 0; }) };
    }
    case "again": {
      const a = step ? names.indexOf(step) : -1;
      if (step && a < 0) return null;
      const title = step ? `Share that does “${step}” more than once` : "Share that does a step more than once", met = new Int32Array(names.length).fill(-1);
      return { id: show, label: title, title, how: "share", kind: "share", values: yield* each((index, from, until) => {
        for (let at = from; at < until; at++) { const own = steps[at]; if (a >= 0 && own !== a) continue; if (met[own] === index) return 1; met[own] = index; }
        return 0;
      }) };
    }
    case "total": return amount && { id: show, label: `${amount.label}, total`, title: `${amount.label}, total`, how: "total", kind: "amount", values: amount.values };
    case "each": return amount && { id: show, label: `${amount.label}, average case`, title: `${amount.label}, average case`, how: "average", kind: "amount", values: amount.values };
  }
  const target = show.startsWith("target:") && targets.find(({ target: { id } }) => id === show.slice(7)), rule = show.startsWith("rule:") && rules.find((item) => ruleKey(item.rule) === show.slice(5));
  if (target) { const title = `Share ${targetInLine(target.target)}`; return { id: show, label: title, title, how: "share", kind: "share", values: kept(target.met, MET), note: "Cases still running within the target are not counted for or against it." }; }
  if (rule) { const title = `Share that breaks “${ruleWords(rule.rule)}”`; return { id: show, label: title, title, how: "share", kind: "share", values: kept(rule.met, MISSED), note: "Of the cases the rule is for." }; }
  return null;
}

/** A cell: its cases, how many of them the figure is of, and the figure (NaN without any). */
export interface Cell { cases: number; of: number; value: number; }
/** A row or a column: a group, the cases in none of those listed, or all of them. */
export interface Line { id: string; name: string; words: string; holds: (index: number) => boolean; /** How many of its cases still run: a time of theirs reads short. */ running: number;
  /** Round LM-C232: of a row within another, that row's place, and its own id and words without it. */
  inside?: number; own?: string; parts?: readonly [outer: string, own: string]; }
export interface CrossTable {
  /** The figure in the cells; of several side by side the first. */
  figure: Figure;
  /** Round LM-C231: several figures, a column each; what they are of stands down the side only. */
  figures?: readonly Figure[];
  /** Round LM-C231: steps are counted, not cases (then so are `cases` and `of`). */
  steps?: true;
  /** Round LM-C231: the periods of the rows or the columns are those at whose end the cases were open; all of the cases are none of them. */
  open?: { unit: PeriodUnit; side: 0 | 1 };
  rows: Line[]; columns: Line[];
  /** Whether rows (columns) are periods in their order. */
  inOrder: readonly [rows: boolean, columns: boolean];
  /** A row a line, then all of them; in each a cell a column, then all of them. */
  cells: Cell[][];
  /** The names of what rows and columns stand for. */
  names: readonly [rows: string, columns: string | null];
  /** And their ids. */
  by: readonly [rows: string, columns: string | null];
  /** Some case is in several rows, or several columns. */
  overlap: readonly [rows: boolean, columns: boolean];
  /** Values with fewer cases than those listed, as one line. */
  left: readonly [rows: number, columns: number];
  /** Round LM-C232: rows within rows: what they are, and all there are of them under one row or another. */
  nest?: { name: string; id: string; inOrder: boolean; overlap: boolean; left: number; lines: Line[] };
  /** Round LM-C232: the steps are only those of this name. */
  only?: string;
  change?: TableChange;
  /** Round LM-C359: the cases still open are counted alone, 1 each. */
  among?: Uint8Array;
}

/** Rows and columns listed at most, where they are not periods: those with the most cases. */
export const MOST_ROWS = 60, MOST_COLUMNS = 12;
export const OTHER_LINE = "\u0000others", ALL_LINE = "\u0000all";
/** The line of all of them; of several figures each column is one. */
export const isAll = ({ id }: Pick<Line, "id">): boolean => id.startsWith(ALL_LINE);
/** The figure of a column. */
export const figureAt = ({ figure, figures }: Pick<CrossTable, "figure" | "figures">, column: number): Figure => figures?.[column] ?? figure;
/** Whether the line of all of them is shown: cases open at some time or other are no backlog. */
export const showsAll = ({ open }: Pick<CrossTable, "open">, side: 0 | 1): boolean => open?.side !== side;
/** The values with fewer cases, or the cases with none of them. */
export const isOther = ({ id, own = id }: Pick<Line, "id" | "own">): boolean => own === OTHER_LINE;
/** Rows within a row at most. */
export const MOST_WITHIN = 12;
/** Fewer cases than this say little by a share or a time of theirs. */
export const FEW = 5;

interface Lined { lines: Line[]; at: (index: number, into: (line: number) => void) => void; left: number; }
function linesOf(dimension: Dimension | null, most: number): Lined {
  if (!dimension) return { lines: [], at: () => {}, left: 0 };
  const { groups, placesOf } = dimension, short = dimension.inOrder || groups.length <= most;
  const listed = short ? groups.map((_, place) => place) : groups.map((group, place) => ({ place, cases: group.cases ?? 0 })).sort((a, b) => b.cases - a.cases || a.place - b.place).slice(0, most).map(({ place }) => place).sort((a, b) => a - b);
  // "1 - Critical", "2 - High": values with a number stand in its order, whichever has the most cases. Amounts in bands do already.
  const nameOf = (place: number) => groups[place].name.short, numbered = (place: number) => /^\d/.test(nameOf(place));
  if (!dimension.inOrder && !groups.some((group) => group.band) && listed.filter(numbered).length > listed.length - 2) listed.sort((a, b) => Number(numbered(b)) - Number(numbered(a)) || (numbered(a) ? nameOf(a).localeCompare(nameOf(b), "en", { numeric: true }) : a - b));
  const lineAt = new Int32Array(groups.length).fill(-1);
  listed.forEach((place, line) => { lineAt[place] = line; });
  return {
    lines: listed.map((place): Line => ({ id: groups[place].id, name: groups[place].name.short, words: groups[place].name.words, holds: groups[place].holds, running: 0 })), left: groups.length - listed.length,
    at: placesOf ? (index, into) => placesOf(index, (place) => { if (lineAt[place] >= 0) into(lineAt[place]); }) : (index, into) => { listed.forEach((place, line) => { if (groups[place].holds(index)) into(line); }); },
  };
}

const AGE: Record<string, { label: string; title: string; note?: string }> = {
  median: { label: "Typical time open", title: "Typical time open so far", note: "Half of the cases of a cell had been open for less than the time shown." }, mean: { label: "Average time open", title: "Average time open so far" },
};

/** The cases (or, with `caseOf`, the steps: the case of each) counted by `rows` and `columns`, with `figure` in each cell. */
export function* crossTableSlices({ table, running, spans, measure }: Pick<TableFacts, "table" | "running" | "spans" | "measure">, rows: Dimension, columns: Dimension | null, asked: Figure, most: readonly [rows: number, columns: number] = [MOST_ROWS, MOST_COLUMNS], caseOf?: Int32Array, { within = null, only }: { within?: Dimension | null; /** Which of the steps are counted. */ only?: { name: string; mask: Uint8Array } } = {}): Slices<CrossTable> {
  const among = rows.among ?? columns?.among ?? within?.among, side = rows.open ? 0 : 1, open = rows.open ?? columns?.open, aged = (open ?? among) !== undefined && asked.id in AGE, figure = aged ? { ...asked, ...AGE[asked.id] } : asked;
  const size = caseOf ? caseOf.length : table.ids.length, down = linesOf(rows, most[0]), across = linesOf(columns, most[1]), { how, values, keys } = figure;
  // Each side's lines, then the cases in none of them, then all.
  // Of rows within rows each row is followed by those in it, and by what is in none of these.
  const inner = within && linesOf(within, MOST_WITHIN), each = inner ? inner.lines.length + 2 : 1, none = down.lines.length, bottom = (none + 1) * each;
  const width = across.lines.length + 2, height = bottom + each;
  const cases = new Int32Array(width * height), of = new Int32Array(width * height), sums = new Float64Array(width * height), lists: (number[] | undefined)[] = [];
  const still = [new Int32Array(height), new Int32Array(width)];
  // The different ones of a cell: the steps of a case come one after the other, people's do not.
  const lastKey = keys ? new Int32Array(width * height).fill(-1) : null, seen = new Set<number>(), kinds = keys ? keys.reduce((highest, key) => Math.max(highest, key), 0) + 1 : 0;
  let severalDown = false, severalAcross = false, severalWithin = false;
  yield* inChunks(size, (lower, upper) => {
    const outer: number[] = [], places: number[] = [], own = inner ? [] as number[] : outer, beside: number[] = [], toRow = (line: number) => { outer.push(line); }, toPlace = (line: number) => { places.push(line); }, toColumn = (line: number) => { beside.push(line); };
    for (let index = lower; index < upper; index++) {
      if (only && !only.mask[index] || among && !among.open[caseOf ? caseOf[index] : index]) continue;
      outer.length = beside.length = 0;
      down.at(index, toRow); across.at(index, toColumn);
      if (outer.length > 1) severalDown = true; else if (!outer.length) outer.push(none);
      if (inner) {
        own.length = places.length = 0;
        inner.at(index, toPlace);
        if (places.length > 1) severalWithin = true; else if (!places.length) places.push(inner.lines.length);
        for (const line of outer) { own.push(line * each); for (const place of places) own.push(line * each + 1 + place); }
      }
      if (beside.length > 1) severalAcross = true; else if (!beside.length) beside.push(width - 2);
      own.push(bottom); beside.push(width - 1);
      if (!caseOf && running[index] === RUNNING) { for (const row of own) still[0][row]++; for (const column of beside) still[1][column]++; }
      const value = values ? values[index] : 0, counts = !Number.isNaN(value);
      for (const row of own) for (const column of beside) {
        const cell = row * width + column;
        cases[cell]++;
        if (keys) {
          const key = keys[index];
          if (key < 0 || lastKey![cell] === key) continue;
          lastKey![cell] = key;
          if (keys !== caseOf) { const own = cell * kinds + key; if (seen.has(own)) continue; seen.add(own); }
          sums[cell]++;
          continue;
        }
        if (aged) {
          // How long it had been open by the end of the period: of all periods together there is no such time.
          const period = side ? column : Math.floor(row / each);
          if (open && period >= open.ends.length) continue;
          const age = measure(spans.first[index], open ? open.ends[period] : among!.end);
          of[cell]++; sums[cell] += age;
          if (how === "middle") (lists[cell] ??= []).push(age);
          continue;
        }
        if (!counts) continue;
        of[cell]++; sums[cell] += value;
        if (how === "middle") (lists[cell] ??= []).push(value);
      }
    }
  });
  yield;
  const others = (lined: Lined, count: number, left: number, name: string): Line[] => count ? [{ id: OTHER_LINE, name: left ? "Others" : caseOf && name === "who did it" ? "Nobody named" : "None of them", words: caseOf && !left && name === "who did it" ? "by nobody named" : caseOf ? `by another ${name}` : left ? `cases with another ${name}` : `cases in none of the rows by ${name}`, running: 0, holds: (index) => { let missing = true; lined.at(index, () => { missing = false; }); return missing; } }] : [];
  const all: Line = { id: ALL_LINE, name: "All", words: "all cases", holds: () => true, running: 0 };
  const columnLines = [...across.lines, ...columns && !columns.open ? others(across, cases[bottom * width + width - 2], across.left, columns.name) : []];
  const rowLines: Line[] = [], rowAt: number[] = [], columnAt = [...columnLines.keys(), width - 1], inRow = (row: number) => cases[row * width + width - 1], met = new Set<number>();
  const insides = inner ? [...inner.lines, ...others(inner, 1, inner.left, within!.name)] : [];
  [...down.lines, ...rows.open ? [] : others(down, inRow(none * each), down.left, rows.name)].forEach((line, at) => {
    const parent = rowLines.push(line) - 1, own = at < none ? at * each : none * each;
    rowAt.push(own);
    if (inner && inRow(own)) insides.forEach((part, place) => {
      // Periods stay in their row, so that what came before each is above it.
      if (!inRow(own + 1 + place) && !(within!.inOrder && place < inner.lines.length)) return;
      met.add(place); rowAt.push(own + 1 + place);
      rowLines.push({ ...part, id: `${line.id}\u0001${part.id}`, own: part.id, inside: parent, parts: [line.words, part.words], words: `${line.words}, ${part.words}`, holds: (index) => line.holds(index) && part.holds(index) });
    });
  });
  rowAt.push(bottom);
  const cells = rowAt.map((row) => columnAt.map((column): Cell => {
    const at = row * width + column, own = cases[at];
    const whole = how === "ofRow" ? cases[row * width + width - 1] : how === "ofColumn" ? cases[bottom * width + column] : how === "ofGroup" ? cases[(row % each ? row - row % each : bottom) * width + column] : of[at];
    const list = lists[at];
    if (keys) return { cases: own, of: own, value: how === "different" ? sums[at] : own ? own / sums[at] : NaN };
    return { cases: own, of: whole, value: how === "cases" ? own : countsCases(figure) ? whole ? own / whole : NaN : !whole ? NaN : how === "total" ? sums[at] : how === "middle" ? middleOf(ascending(list!)) : sums[at] / whole };
  }));
  rowLines.push(all); columnLines.push(all);
  return {
    figure, rows: rowLines.map((line, at) => ({ ...line, running: still[0][rowAt[at]] })), columns: columnLines.map((line, at) => ({ ...line, running: still[1][columnAt[at]] })), cells,
    ...(caseOf ? { steps: true as const } : {}), ...(only ? { only: only.name } : {}),
    ...(within ? { nest: { name: within.name, id: within.id, inOrder: Boolean(within.inOrder), overlap: severalWithin, left: inner!.left, lines: insides.filter((_, place) => met.has(place)) } } : {}), ...(open ? { open: { unit: open.unit, side } } : {}), ...(among ? { among: among.open } : {}),
    inOrder: [Boolean(rows.inOrder), Boolean(columns?.inOrder)], names: [rows.name, columns?.name ?? null], by: [rows.id, columns?.id ?? null], overlap: [severalDown, severalAcross], left: [down.left, across.left],
  };
}

/** Round LM-C231: tables of the same rows, a figure each and nothing across, as one with a column a figure. */
export function besideEachOther(tables: readonly CrossTable[]): CrossTable {
  if (tables.length < 2) return tables[0];
  const [{ change: _, ...first }] = tables, change = changesBeside(tables.map((table) => table.change));
  return { ...first, ...(change ? { change } : {}), figures: tables.map(({ figure }) => figure), columns: tables.map(({ figure }, at) => ({ ...first.columns[0], id: `${ALL_LINE}${at}`, name: figure.label })), cells: first.rows.map((_, row) => tables.map(({ cells }) => cells[row][0])) };
}
/** One of the figures by itself. */
export const oneFigure = (cross: CrossTable, column: number): CrossTable => {
  const { figures, ...rest } = cross, { change } = cross;
  return figures ? { ...rest, ...(change ? { change: { ...change, cells: change.cells.map((row) => [row[column]]) } } : {}), figure: figures[column], columns: [{ ...cross.columns[column], id: ALL_LINE, name: "All" }], cells: cross.cells.map((row) => [row[column]]) } : cross;
};

/** Time added up: "1,250 h", "7.5 h". */
export const hoursText = (seconds: number) => { const own = seconds / 3600; return own && own < 0.1 ? "<0.1 h" : `${own.toLocaleString("en-US", { maximumFractionDigits: own < 100 ? 1 : 0 })} h`; };

/** A figure as a cell shows it. */
export function cellText({ kind, how }: Figure, cell: Cell, duration: (seconds: number) => string): string {
  if (Number.isNaN(cell.value)) return "–";
  if (kind === "count") return cell.value ? cell.value.toLocaleString("en-US") : "–";
  if (kind === "share") return how !== "share" && !cell.cases ? "–" : shareText(cell.value * cell.of, cell.of).replace("under ", "<").replace("over ", ">");
  if (kind === "time") return cell.value < 0.001 ? "0" : duration(cell.value);
  if (kind === "hours") return hoursText(cell.value);
  return kind === "amount" ? amountText(cell.value) : cell.value.toLocaleString("en-US", { maximumFractionDigits: 1 });
}

/** A figure beside a chart. */
export const tickText = (figure: Figure, value: number, duration: (seconds: number) => string): string => !value ? "0" : figure.kind === "share" ? `${Number((value * 100).toFixed(1))}%` : figure.kind === "time" ? duration(value) : figure.kind === "hours" ? hoursText(value) : figure.kind === "amount" ? amountShort(value) : value.toLocaleString("en-US", { maximumFractionDigits: 1 });

/** Whether a cell's share or time is of so few cases that it says little. */
export const fewIn = ({ how }: Figure, { of }: Cell): boolean => of > 0 && of < FEW && (how === "share" || how === "middle" || how === "average");

/** A figure of how long whole cases take. */
const lasts = ({ id }: Figure): boolean => id === "median" || id === "mean";
/** A period many of whose cases still run: their time so far reads shorter than it will be. */
export const readsShort = (cross: CrossTable, side: 0 | 1, line: number): boolean => {
  const { figure, figures = [figure], inOrder, rows, columns, cells, open, nest } = cross, inside = side ? undefined : rows[line].inside;
  if (inside !== undefined && !nest!.inOrder) return readsShort(cross, side, inside);
  if (!(inside === undefined ? inOrder[side] : true) || open || cross.among || !figures.some(lasts)) return false;
  const own = side ? columns[line] : rows[line], { cases } = side ? cells[cells.length - 1][line] : cells[line][columns.length - 1];
  return !isAll(own) && own.running >= 0.1 * cases && own.running > 0;
};

/** How strongly each cell of the body is shaded, 0 to 1: a number by the largest, a time or a share from the lowest to the highest. */
export function shades(cross: CrossTable): number[][] {
  const { cells, figure, figures } = cross;
  // Each figure by its own highest: they are not of one kind.
  if (figures) { const each = figures.map((_, column) => shades(oneFigure(cross, column))); return cells.slice(0, -1).map((_, row) => figures.map((_, column) => each[column][row][0])); }
  // Rows within rows by themselves: beside a whole region a team is always little.
  if (cross.nest) {
    const { nest: _, ...rest } = cross, found: number[][] = [];
    for (const level of [false, true]) { const own = [...cross.rows.keys()].filter((row) => row < cells.length - 1 && (cross.rows[row].inside !== undefined) === level); shades({ ...rest, cells: [...own.map((row) => cells[row]), cells[cells.length - 1]] }).forEach((row, at) => { found[own[at]] = row; }); }
    return found;
  }
  const body = cells.slice(0, -1).map((row) => row.length > 1 ? row.slice(0, -1) : row), known = body.flat().filter((cell) => !Number.isNaN(cell.value) && !fewIn(figure, cell)).map(({ value }) => value);
  const from = figure.how === "share" || figure.how === "middle" || figure.how === "average" ? Math.min(...known) : Math.min(0, ...known), to = Math.max(...known);
  return body.map((row) => row.map((cell) => Number.isNaN(cell.value) || fewIn(figure, cell) || !(to > from) ? 0 : (cell.value - from) / (to - from)));
}

export const lowerFirst = (text: string) => /^[A-Z][a-z]/.test(text) ? text.charAt(0).toLowerCase() + text.slice(1) : text;
/** "Number of cases by month started and Region", "Cases open at the end of each month, by Region". */
export function tableTitle({ figure, figures, names: [rows, columns], open, nest, only, change, among }: Pick<CrossTable, "figure" | "figures" | "names" | "open" | "nest" | "only" | "change" | "among">): string {
  const listed = figures?.map(({ label, named }, at) => at && !named ? lowerFirst(label) : label), between = listed?.some((label) => label.includes(", ")) ? "; " : ", ", title = `${!listed ? figure.title : listed.length > 3 ? `${listed.slice(0, 2).join(between)} and ${listed.length - 2} more figures` : `${listed.slice(0, -1).join(between)}${between === "; " ? ";" : ""} and ${listed.at(-1)!}`}${only === undefined ? "" : `, “${only}” only,`}`;
  const against = change ? `, against ${change.words}` : "", and = (names: (string | null | undefined)[]) => { const own = names.filter(Boolean); return own.length > 2 ? `${own.slice(0, -1).join(", ")} and ${own.at(-1)}` : own.join(" and "); };
  if (among && !open) return `${!figures && figure.how === "cases" ? "Number of open cases" : `${title}, of the open cases,`} by ${and([rows, nest?.name, columns])}${against}`;
  if (!open) return `${title} by ${and([rows, nest?.name, columns])}${against}`;
  const other = and([open.side ? rows : columns, nest?.name]);
  return `${figures || figure.how !== "cases" ? `${title}, of the cases` : "Cases"} open at the end of each ${open.unit}${other ? `, by ${other}` : ""}${against}`;
}

/** The columns of numbers a table's figures can be of, by their keys. */
export const numberChoices = (amounts: CaseAmounts | undefined): { id: string; label: string; likely: boolean; /** Whether adding them up says something. */ sums: boolean }[] => amounts ? [...amountOptions(amounts).map(({ column, how, words }) => ({ id: `${how} ${column.id}`, label: words, likely: column.likely === how, sums: !column.against })),
  ...otherOptions(amounts).map(({ key, column, words }) => ({ id: key, label: words, likely: false, sums: column.sums }))] : [];

export const rowsHead = ({ names, nest }: Pick<CrossTable, "names" | "nest">): string => `${upper(names[0])}${nest ? `, ${nest.name}` : ""}`;

/** What is to be known to read the table, as sentences. */
export function tableNotes(cross: CrossTable): string[] {
  const { figure, figures = [figure], overlap, left, rows, names, columns, open, nest, change } = cross, unit = cross.steps ? "step" : "case", cases = (count: number) => `${count.toLocaleString("en-US")} case${count === 1 ? "" : "s"}`;
  const notes = [...new Set(figures.flatMap(({ note, label }) => note ? [figures.length > 1 ? `${label}: ${lowerFirst(note)}` : note] : []))], several = [overlap[0] && open?.side !== 0 && "rows", overlap[1] && open?.side !== 1 && "columns"].filter(Boolean), running = rows[rows.length - 1].running;
  if (cross.among) notes.push(`Only the cases still open when the log ends are counted${[names[0], names[1], nest?.name].some((name) => name?.startsWith("how long ago")) ? ", their age by the calendar" : ""}.`);
  if (open) notes.push(`A case is counted at the end of every ${open.unit} it was open at, so also in several of them; the last ${open.unit} is as the log ends.`);
  if (change) notes.push(...change.notes);
  if (several.length) notes.push(`A ${unit} can be in several ${several.join(" and several ")}, so they add up to more than all.`);
  if (nest?.overlap) notes.push(`A ${unit} can be in several rows by ${nest.name}, so those within a row add up to more than it.`);
  if (nest?.left) notes.push(`Within a row “Others” are the ${unit}s of ${nest.left.toLocaleString("en-US")} further ${nest.left === 1 ? "row" : "rows"} by ${nest.name}.`);
  if (left[0]) notes.push(`“Others” are the ${unit}s of the ${left[0].toLocaleString("en-US")} further rows by ${names[0]}${left[1] ? `, and of the ${left[1].toLocaleString("en-US")} further columns by ${names[1]}` : ""}.`);
  else if (left[1]) notes.push(`“Others” are the ${unit}s of the ${left[1].toLocaleString("en-US")} further columns by ${names[1]}.`);
  if ([rows, columns].some((lines, side) => lines.some((_, line) => readsShort(cross, side as 0 | 1, line)))) notes.push(`${upper(cases(running))} still ${running === 1 ? "runs" : "run"}, with the time so far: periods with many of them are paler, as they will read longer.`);
  else if (figures.some(lasts) && !open && !cross.among && running) notes.push(`${upper(cases(running))} still ${running === 1 ? "runs" : "run"}, with the time so far.`);
  if ((names[0].endsWith(" ended") || names[1]?.endsWith(" ended")) && [...rows, ...columns].some(({ id }) => id === OTHER_LINE)) notes.push("Cases that still run have not ended in any period.");
  return notes;
}

/** The table for a spreadsheet: its figures as numbers, how they changed, then the number of cases (steps) each of them is of. */
export function crossSheets(cross: CrossTable, working: boolean): SheetTable[] {
  const { figure, figures, rows, cells, names, steps, nest, change } = cross, single = names[1] === null, counted = steps ? "Number of steps" : "Number of cases";
  const columns = showsAll(cross, 1) ? cross.columns : cross.columns.slice(0, -1), listed = rows.map((_, row) => row).slice(0, showsAll(cross, 0) ? undefined : -1);
  const kindOf = ({ kind }: Figure) => kind === "count" ? "count" as const : kind === "share" ? "percent" as const : kind === "time" || kind === "hours" ? "hours" as const : "number" as const;
  const unitOf = ({ kind }: Figure) => kind === "time" || kind === "hours" ? working ? " (working hours)" : " (hours)" : "";
  const workedIn = ({ kind }: Figure) => kind === "hours" ? { worked: true as const } : {};
  const cellOf = ({ kind }: Figure, cell: Cell): SheetCell => Number.isNaN(cell.value) ? null : kind === "time" || kind === "hours" ? hours(cell.value) : kind === "amount" ? amountCell(cell.value) : cell.value;
  // Rows within rows have a column of their own, so that they can be filtered by.
  const heads = nest ? [{ header: upper(names[0]) }, { header: upper(nest.name) }] : [{ header: rowsHead(cross) }], namesOf = (row: number): string[] => { const { inside, name } = rows[row]; return !nest ? [name] : inside === undefined ? [name, "All"] : [rows[inside].name, name]; };
  const changed = (own: Figure) => `Change against ${change!.words}${own.kind === "share" ? " (points)" : ""}`, changeOf = (row: number, column: number): SheetCell => { const own = change!.cells[row][column]; return Number.isNaN(own) ? null : own; };
  if (figures) {
    const bare = !figures.some(({ how }) => how === "cases");
    return [{ name: "Figures", columns: [...heads, ...figures.flatMap((own) => [{ header: `${own.label}${unitOf(own)}`, kind: kindOf(own), ...workedIn(own) }, ...(change ? [{ header: `${own.label}: ${lowerFirst(changed(own))}`, kind: "percent" as const }] : [])]), ...(bare ? [{ header: counted, kind: "count" as const }] : [])],
      rows: listed.map((row) => [...namesOf(row), ...figures.flatMap((own, column) => [cellOf(own, cells[row][column]), ...(change ? [changeOf(row, column)] : [])]), ...(bare ? [cells[row][0].cases] : [])]) }];
  }
  const table = (name: string, own: "count" | "percent" | "hours" | "number", of: (cell: Cell, row: number, column: number) => SheetCell, head: string): SheetTable => ({
    name, columns: [...heads, ...columns.map((line) => ({ header: single ? head : line.name, kind: own, ...workedIn(figure) }))],
    rows: listed.map((row) => [...namesOf(row), ...columns.map((_, column) => of(cells[row][column], row, column))]),
  });
  return [{ ...table(`${figure.label}${unitOf(figure)}`, kindOf(figure), (cell) => cellOf(figure, cell), `${figure.title}${unitOf(figure)}`), about: tableTitle(cross) }, ...(change ? [table(changed(figure), "percent", (_, row, column) => changeOf(row, column), changed(figure))] : []), ...(figure.how === "cases" ? [] : [table(counted, "count", (cell) => cell.cases, counted)])];
}

/** So many empty periods in a row take one line of a table. */
const EMPTY_RUN = 3;
/** Lines in their own order, each by itself but those with nothing in them that follow each other: these are one. */
export function foldedRuns<Line>(lines: readonly Line[], nothing: (line: Line) => boolean): Line[][] {
  const runs: Line[][] = [];
  for (let at = 0; at < lines.length;) {
    let to = at;
    while (to < lines.length && nothing(lines[to])) to += 1;
    if (to - at < EMPTY_RUN) to = at + 1;
    runs.push(lines.slice(at, to));
    at = to;
  }
  return runs;
}
/** Round LM-C259: the rows of a table in their own order, periods without anything that follow each other as one: of 27 months eleven said "–" before the first with work. */
export function foldedRows(cross: Pick<CrossTable, "inOrder" | "nest" | "cells" | "columns">, order: readonly number[]): (number | readonly [first: number, last: number])[] {
  if (!cross.inOrder[0] || cross.nest) return [...order];
  return foldedRuns(order, (row) => cross.cells[row][cross.columns.length - 1].cases === 0).map((own) => own.length > 1 ? [own[0], own[own.length - 1]] as const : own[0]);
}
