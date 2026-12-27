// Round LM-C230: a table of one's own. "How many claims were closed each month, by region", "how late was each depot in
// each quarter" are what a log is asked for every week, and Compare sets one thing beside the others at a time: two at once
// meant downloading the cases and building a pivot table in a spreadsheet. Here the cases are counted by any two things
// Minera can tell them apart by, one down the side and one across, with one figure in each cell.

import type { SpanMeasure } from "./attribute-breakdown";
import { amountCell, amountShort, amountText, type ChosenAmount } from "./case-amounts";
import { dayWords, everyGroup, HANDS, RULES, type CaseGroup, type CaseSpans, type Grouping } from "./case-groups";
import { ruleKey, ruleWords, type RuleResult } from "./case-rules";
import { stepsBetween } from "./case-table";
import { MET, MISSED, RUNNING, targetInLine, type TargetResult } from "./case-target";
import type { FlatCases } from "./flat-cases";
import { clockDay, type LogClock } from "./log-clock";
import { isMadeUp } from "./made-up-day";
import { ascending } from "./sorted";
import { shareText } from "./share-words";
import { hours, type SheetCell, type SheetTable } from "./sheet-export";
import { inChunks, type Slices } from "./slices";
import { middleOf } from "./timing-overview";

/** What a table shows, as it is kept (own-tables.ts): the things its rows and columns stand for by their ids, and the figure in its cells. */
export interface TableSpec {
  rows: string;
  /** Null: one column of figures. */
  columns: string | null;
  show: string;
  /** The step (or the first of two) the figure is about. */
  step?: string;
  to?: string;
}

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
}

const upper = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

type Unit = "year" | "quarter" | "month" | "week" | "day";
const UNITS: readonly Unit[] = ["year", "quarter", "month", "week", "day"], DAY = 86_400_000;
/** Periods in a table at most: a finer unit is not offered. And how many are good to begin with. */
const MOST_PERIODS = 120, GOOD_PERIODS = [4, 40] as const;
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

const dayNumber = (day: string) => Date.parse(`${day}T00:00:00Z`) / DAY, dayOf = (number: number) => new Date(number * DAY).toISOString().slice(0, 10);
const monthNumber = (day: string) => Number(day.slice(0, 4)) * 12 + Number(day.slice(5, 7)) - 1;
const PER: Record<"year" | "quarter" | "month", number> = { year: 12, quarter: 3, month: 1 };

/** The number of the period a day lies in, counted from any one; the periods between two follow each other without a gap. */
function periodNumber(unit: Unit, day: string): number {
  // 1970 began on a Thursday; weeks begin on Mondays.
  return unit === "day" ? dayNumber(day) : unit === "week" ? Math.floor((dayNumber(day) + 3) / 7) : Math.floor(monthNumber(day) / PER[unit]);
}
function periodName(unit: Unit, number: number): { short: string; words: string } {
  if (unit === "day") { const short = dayWords(dayOf(number)); return { short, words: `on ${short}` }; }
  if (unit === "week") { const day = dayWords(dayOf(number * 7 - 3)); return { short: `Week of ${day}`, words: `in the week of ${day}` }; }
  const month = number * PER[unit], year = Math.floor(month / 12), short = unit === "year" ? String(year) : unit === "quarter" ? `Q${month % 12 / 3 + 1} ${year}` : `${MONTHS[month % 12]} ${year}`;
  return { short, words: `in ${short}` };
}

/** The cases by the day (week, month, quarter, year) of a time of each; periods without any stay in the row. */
function* periodSlices(times: Float64Array, clock: LogClock, did: "started" | "ended"): Slices<Dimension[]> {
  const days: string[] = new Array<string>(times.length).fill("");
  let first = "", last = "", low = Infinity, high = -Infinity;
  yield* inChunks(times.length, (lower, upper) => {
    for (let index = lower; index < upper; index++) {
      const time = times[index];
      if (Number.isNaN(time)) continue;
      const day = days[index] = clockDay(clock, time);
      if (!first || day < first) first = day;
      if (day > last) last = day;
      if (time < low) low = time;
      if (time > high) high = time;
    }
  });
  // Of times without a date the days are made up: their own periods are among the groups Compare has.
  if (!first || isMadeUp(low, high)) return [];
  return UNITS.flatMap((unit): Dimension[] => {
    const from = periodNumber(unit, first), size = periodNumber(unit, last) - from + 1;
    if (size < 2 || size > MOST_PERIODS) return [];
    const places = new Int16Array(times.length).fill(-1), counts = new Int32Array(size);
    for (let index = 0; index < times.length; index++) if (days[index]) counts[places[index] = periodNumber(unit, days[index]) - from]++;
    return [{
      id: `${did}:${unit}`, label: `${upper(unit)} they ${did}`, head: `When they ${did}`, name: `${unit} ${did}`, inOrder: true,
      groups: Array.from({ length: size }, (_, place): CaseGroup => { const name = periodName(unit, from + place); return { id: name.short, cases: counts[place], holds: (index) => places[index] === place, name: { short: name.short, words: `cases ${did} ${name.words}` } }; }),
      placesOf: (index, into) => { if (places[index] >= 0) into(places[index]); },
    }];
  });
}

const OWN = "What Minera reads from the log", COLUMNS = "Columns of the log";
/** Groupings that are no rows of a table: two sides of a day, the slowest of the cases, rules one of which is kept while another is broken. */
const NO_ROWS: ReadonlySet<string> = new Set(["duration", "start", RULES]);

/**
 * What the rows and the columns of a table can stand for: when cases started and ended, what Compare can tell them apart
 * by, and the log's columns. A case that still runs has not ended in any period.
 */
export function* tableDimensionSlices(groupings: readonly Grouping[], spans: CaseSpans, running: Uint8Array, clock: LogClock): Slices<Dimension[]> {
  const started = yield* periodSlices(spans.first, clock, "started"), ended = yield* periodSlices(spans.last.map((time, index) => running[index] === RUNNING ? NaN : time), clock, "ended");
  const start = started.length ? undefined : groupings.find(({ id }) => id === "start");
  const others = groupings.filter(({ id }) => !NO_ROWS.has(id)).map((grouping): Dimension => {
    const { id, label, column, placesOf } = grouping;
    // Of the steps only those gone through: "“Check” repeated" is a figure (`again`), not a row beside "With “Check”".
    const groups = id === "step" ? grouping.groups.filter((group) => group.id.startsWith("through:")).map((group) => ({ ...group, name: { ...group.name, short: group.name.short.replace(/^With /, "") } })) : grouping.groups;
    return { id, label, head: column ? COLUMNS : OWN, name: column ? label : label.charAt(0).toLowerCase() + label.slice(1), groups, ...(placesOf ? { placesOf } : {}), ...(groups.length > 1 && groups.every((group) => group.period) ? { inOrder: true as const } : {}) };
  });
  return [...started, ...ended, ...(start ? [{ id: "start", label: start.label, head: OWN, name: "when they started", groups: everyGroup(start), inOrder: true as const }] : []),
    // A single step that only some cases have tells them apart from the rest.
    ...others.filter(({ groups, id }) => groups.length > (id === HANDS || id === "step" || id === "resource" ? 0 : 1))];
}

const NAMES: Readonly<Record<string, string>> = { weekday: "the weekday they started", daytime: "the time of day they started", monthpart: "the part of the month they started", start: "when they started", step: "the steps they take", end: "how they end", resource: "who worked on them", [HANDS]: "whether people did the work" };
/** What a table's rows or columns stand for, in words, also where the cases shown are all alike by it. */
export const dimensionName = (id: string, dimensions: readonly Dimension[]): string => dimensions.find((item) => item.id === id)?.name ?? NAMES[id] ?? id.replace(/^(started|ended):(\w+)$/, "$2 $1").replace(/^(?:case|event):/, "");

/** The unit of time to begin with: months of a year, weeks of a quarter. */
export function firstPeriods(dimensions: readonly Dimension[]): Dimension | undefined {
  const units = (["started:month", "started:week", "started:day", "started:quarter", "started:year"] as const).flatMap((id) => dimensions.filter((dimension) => dimension.id === id));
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

/** How a cell's figure comes from its cases: their number, their share of a row, a column or all, or what `values` has for each. */
type How = "cases" | "ofRow" | "ofColumn" | "share" | "middle" | "average" | "total";
export interface Figure {
  id: string;
  /** In the list of figures, and (`title`) at the head of the table. */
  label: string;
  title: string;
  how: How;
  kind: "count" | "share" | "time" | "amount" | "number";
  /** What each case adds; NaN for one it does not apply to. For a share 1 or 0. */
  values?: Float64Array;
  /** Said under the table. */
  note?: string;
}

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
}

/** The figures to choose from, without their values; those about a step are given one apart. */
export function figureChoices({ targets, rules, amount }: Pick<TableFacts, "targets" | "rules" | "amount">): { head: string; items: { id: string; label: string }[] }[] {
  return [
    { head: "Cases", items: [{ id: "cases", label: "Number of cases" }, { id: "ofRow", label: "Share of the row" }, { id: "ofColumn", label: "Share of the column" }] },
    { head: "Time", items: [{ id: "median", label: "Typical duration (half finish within)" }, { id: "mean", label: "Average duration" }, { id: "between", label: "Typical time between two steps…" },
      ...targets.map(({ target }) => ({ id: `target:${target.id}`, label: `Share ${targetInLine(target)}` }))] },
    { head: "Steps", items: [{ id: "through", label: "Share that goes through a step…" }, { id: "again", label: "Share that does a step more than once…" }, { id: "steps", label: "Steps in an average case" }] },
    ...(rules.length ? [{ head: "Rules", items: rules.map(({ rule }) => ({ id: `rule:${ruleKey(rule)}`, label: `Share that breaks: ${ruleWords(rule)}` })) }] : []),
    ...(amount ? [{ head: "Amounts", items: [...(amount.difference ? [] : [{ id: "total", label: `${amount.label}, total` }]), { id: "each", label: `${amount.label}, average case` }] }] : []),
  ];
}

/** Which steps a figure asks for: one, two, or one or any of them. */
export const figureSteps = (show: string): "one" | "two" | "any" | null => show === "between" ? "two" : show === "through" ? "one" : show === "again" ? "any" : null;

/** The figure a table shows, with each case's value; null for one the log cannot tell (a rule taken back, a step that is gone). */
export function* figureSlices(facts: TableFacts, { show, step, to }: TableSpec): Slices<Figure | null> {
  const { table, spans, measure, targets, rules, amount, working } = facts, { names, offsets, steps, ends } = table, size = table.ids.length;
  const hoursOnly = working ? ", in working hours" : "";
  const each = function* (of: (index: number, from: number, to: number) => number): Slices<Float64Array> {
    const values = new Float64Array(size);
    yield* inChunks(size, (lower, upper) => { for (let index = lower; index < upper; index++) values[index] = of(index, offsets[index], offsets[index + 1]); });
    return values;
  };
  const kept = (met: ArrayLike<number>, counted: number) => Float64Array.from({ length: size }, (_, index) => met[index] === MET || met[index] === MISSED ? Number(met[index] === counted) : NaN);
  switch (show) {
    case "cases": return { id: show, label: "Number of cases", title: "Number of cases", how: "cases", kind: "count" };
    case "ofRow": return { id: show, label: "Share of the row", title: "Share of the cases of each row", how: "ofRow", kind: "share" };
    case "ofColumn": return { id: show, label: "Share of the column", title: "Share of the cases of each column", how: "ofColumn", kind: "share" };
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
export interface Line { id: string; name: string; words: string; holds: (index: number) => boolean; /** Many of its cases still run: a time of theirs reads short. */ running: number; }
export interface CrossTable {
  figure: Figure;
  rows: Line[]; columns: Line[];
  /** Whether rows (columns) are periods in their order. */
  inOrder: readonly [rows: boolean, columns: boolean];
  /** A row a line, then all of them; in each a cell a column, then all of them. */
  cells: Cell[][];
  /** The names of what rows and columns stand for. */
  names: readonly [rows: string, columns: string | null];
  /** Some case is in several rows, or several columns. */
  overlap: readonly [rows: boolean, columns: boolean];
  /** Values with fewer cases than those listed, as one line. */
  left: readonly [rows: number, columns: number];
}

/** Rows and columns listed at most, where they are not periods: those with the most cases. */
export const MOST_ROWS = 60, MOST_COLUMNS = 12;
export const OTHER_LINE = "\u0000others", ALL_LINE = "\u0000all";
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

/** The cases counted by `rows` and `columns`, with `figure` in each cell. */
export function* crossTableSlices({ table, running }: Pick<TableFacts, "table" | "running">, rows: Dimension, columns: Dimension | null, figure: Figure, most: readonly [rows: number, columns: number] = [MOST_ROWS, MOST_COLUMNS]): Slices<CrossTable> {
  const size = table.ids.length, down = linesOf(rows, most[0]), across = linesOf(columns, most[1]), { how, values } = figure;
  // Each side's lines, then the cases in none of them, then all.
  const width = across.lines.length + 2, height = down.lines.length + 2;
  const cases = new Int32Array(width * height), of = new Int32Array(width * height), sums = new Float64Array(width * height), lists: (number[] | undefined)[] = [];
  const still = [new Int32Array(height), new Int32Array(width)];
  let severalDown = false, severalAcross = false;
  yield* inChunks(size, (lower, upper) => {
    const own: number[] = [], beside: number[] = [], toRow = (line: number) => { own.push(line); }, toColumn = (line: number) => { beside.push(line); };
    for (let index = lower; index < upper; index++) {
      own.length = beside.length = 0;
      down.at(index, toRow); across.at(index, toColumn);
      if (own.length > 1) severalDown = true; else if (!own.length) own.push(height - 2);
      if (beside.length > 1) severalAcross = true; else if (!beside.length) beside.push(width - 2);
      own.push(height - 1); beside.push(width - 1);
      if (running[index] === RUNNING) { for (const row of own) still[0][row]++; for (const column of beside) still[1][column]++; }
      const value = values ? values[index] : 0, counts = !Number.isNaN(value);
      for (const row of own) for (const column of beside) {
        const cell = row * width + column;
        cases[cell]++;
        if (!counts) continue;
        of[cell]++; sums[cell] += value;
        if (how === "middle") (lists[cell] ??= []).push(value);
      }
    }
  });
  yield;
  const others = (lined: Lined, count: number, left: number, name: string): Line[] => count ? [{ id: OTHER_LINE, name: left ? "Others" : "None of them", words: left ? `cases with another ${name}` : `cases in none of the rows by ${name}`, running: 0, holds: (index) => { let none = true; lined.at(index, () => { none = false; }); return none; } }] : [];
  const all: Line = { id: ALL_LINE, name: "All", words: "all cases", holds: () => true, running: 0 };
  const rowLines = [...down.lines, ...others(down, cases[(height - 2) * width + width - 1], down.left, rows.name)], columnLines = [...across.lines, ...columns ? others(across, cases[(height - 1) * width + width - 2], across.left, columns.name) : []];
  const rowAt = [...rowLines.keys(), height - 1], columnAt = [...columnLines.keys(), width - 1];
  const cells = rowAt.map((row) => columnAt.map((column): Cell => {
    const at = row * width + column, own = cases[at];
    const whole = how === "ofRow" ? cases[row * width + width - 1] : how === "ofColumn" ? cases[(height - 1) * width + column] : of[at];
    const list = lists[at];
    return { cases: own, of: whole, value: how === "cases" ? own : how === "ofRow" || how === "ofColumn" ? whole ? own / whole : NaN : !whole ? NaN : how === "total" ? sums[at] : how === "middle" ? middleOf(ascending(list!)) : sums[at] / whole };
  }));
  rowLines.push(all); columnLines.push(all);
  return {
    figure, rows: rowLines.map((line, at) => ({ ...line, running: still[0][rowAt[at]] })), columns: columnLines.map((line, at) => ({ ...line, running: still[1][columnAt[at]] })), cells,
    inOrder: [Boolean(rows.inOrder), Boolean(columns?.inOrder)], names: [rows.name, columns?.name ?? null], overlap: [severalDown, severalAcross], left: [down.left, across.left],
  };
}

/** A figure as a cell shows it. */
export function cellText({ kind, how }: Figure, cell: Cell, duration: (seconds: number) => string): string {
  if (Number.isNaN(cell.value)) return "–";
  if (kind === "count") return cell.value ? cell.value.toLocaleString("en-US") : "–";
  if (kind === "share") return how !== "share" && !cell.cases ? "–" : shareText(cell.value * cell.of, cell.of).replace("under ", "<").replace("over ", ">");
  if (kind === "time") return cell.value < 1 ? "0" : duration(cell.value);
  return kind === "amount" ? amountText(cell.value) : cell.value.toLocaleString("en-US", { maximumFractionDigits: 1 });
}

/** A figure beside a chart. */
export const tickText = (figure: Figure, value: number, duration: (seconds: number) => string): string => !value ? "0" : figure.kind === "share" ? `${Number((value * 100).toFixed(1))}%` : figure.kind === "time" ? duration(value) : figure.kind === "amount" ? amountShort(value) : value.toLocaleString("en-US", { maximumFractionDigits: 1 });

/** Whether a cell's share or time is of so few cases that it says little. */
export const fewIn = ({ how }: Figure, { of }: Cell): boolean => of > 0 && of < FEW && (how === "share" || how === "middle" || how === "average");

/** A period many of whose cases still run: their time so far reads shorter than it will be. */
export const readsShort = ({ figure, inOrder, rows, columns, cells }: CrossTable, side: 0 | 1, line: number): boolean => {
  if (!inOrder[side] || figure.id !== "median" && figure.id !== "mean") return false;
  const own = side ? columns[line] : rows[line], { cases } = side ? cells[cells.length - 1][line] : cells[line][columns.length - 1];
  return own.id !== ALL_LINE && own.running >= 0.1 * cases && own.running > 0;
};

/** How strongly each cell of the body is shaded, 0 to 1: a number by the largest, a time or a share from the lowest to the highest. */
export function shades({ cells, figure }: CrossTable): number[][] {
  const body = cells.slice(0, -1).map((row) => row.length > 1 ? row.slice(0, -1) : row), known = body.flat().filter((cell) => !Number.isNaN(cell.value) && !fewIn(figure, cell)).map(({ value }) => value);
  const from = figure.how === "share" || figure.how === "middle" || figure.how === "average" ? Math.min(...known) : Math.min(0, ...known), to = Math.max(...known);
  return body.map((row) => row.map((cell) => Number.isNaN(cell.value) || fewIn(figure, cell) || !(to > from) ? 0 : (cell.value - from) / (to - from)));
}

/** "Number of cases by month started and Region". */
export const tableTitle = ({ figure, names: [rows, columns] }: Pick<CrossTable, "figure" | "names">): string => `${figure.title} by ${rows}${columns ? ` and ${columns}` : ""}`;

export const rowsHead = ({ names }: Pick<CrossTable, "names">): string => upper(names[0]);

/** What is to be known to read the table, as sentences. */
export function tableNotes(cross: CrossTable): string[] {
  const { figure, overlap, left, rows, names, columns } = cross, cases = (count: number) => `${count.toLocaleString("en-US")} case${count === 1 ? "" : "s"}`;
  const notes = figure.note ? [figure.note] : [], several = [overlap[0] && "rows", overlap[1] && "columns"].filter(Boolean), running = rows[rows.length - 1].running;
  if (several.length) notes.push(`A case can be in several ${several.join(" and several ")}, so they add up to more than all.`);
  if (left[0]) notes.push(`“Others” are the cases of the ${left[0].toLocaleString("en-US")} further rows by ${names[0]}${left[1] ? `, and of the ${left[1].toLocaleString("en-US")} further columns by ${names[1]}` : ""}.`);
  else if (left[1]) notes.push(`“Others” are the cases of the ${left[1].toLocaleString("en-US")} further columns by ${names[1]}.`);
  if (cross.inOrder.some((ordered, side) => ordered && (side ? columns : rows).some((_, line) => readsShort(cross, side as 0 | 1, line)))) notes.push(`${upper(cases(running))} still ${running === 1 ? "runs" : "run"}, with the time so far: periods with many of them are paler, as they will read longer.`);
  else if ((figure.id === "median" || figure.id === "mean") && running) notes.push(`${upper(cases(running))} still ${running === 1 ? "runs" : "run"}, with the time so far.`);
  if ((names[0].endsWith(" ended") || names[1]?.endsWith(" ended")) && [...rows, ...columns].some(({ id }) => id === OTHER_LINE)) notes.push("Cases that still run have not ended in any period.");
  return notes;
}

/** The table for a spreadsheet: its figures as numbers, then the number of cases each of them is of. */
export function crossSheets(cross: CrossTable, working: boolean): SheetTable[] {
  const { figure, rows, columns, cells, names } = cross, kind = figure.kind === "count" ? "count" : figure.kind === "share" ? "percent" : figure.kind === "time" ? "hours" : "number";
  const single = names[1] === null, unit = figure.kind === "time" ? working ? " (working hours)" : " (hours)" : "";
  const cellOf = (cell: Cell): SheetCell => Number.isNaN(cell.value) ? null : figure.kind === "time" ? hours(cell.value) : figure.kind === "amount" ? amountCell(cell.value) : cell.value;
  const table = (name: string, own: "count" | "percent" | "hours" | "number", of: (cell: Cell) => SheetCell, head: string): SheetTable => ({
    name, columns: [{ header: rowsHead(cross) }, ...columns.map((line) => ({ header: single ? head : line.name, kind: own }))],
    rows: rows.map((line, at) => [line.name, ...cells[at].map(of)]),
  });
  return [table(`${figure.label}${unit}`, kind, cellOf, `${figure.title}${unit}`), ...(figure.how === "cases" ? [] : [table("Number of cases", "count", (cell) => cell.cases, "Number of cases")])];
}
