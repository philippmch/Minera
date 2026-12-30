// Round LM-C231: a table of the steps themselves (cross-table.ts): how many each person did in each month, how long the
// steps of a department wait, how many hours went into them. A case is one thing in a table of cases however many steps it
// has, so who did how much was not to be read from it.

import type { CaseGroup, Grouping } from "./case-groups";
import { stepAmounts, type CaseAmounts } from "./case-amounts";
import { columnFigure, columnFigureItems, currenciesNote, figureColumns, firstPeriods, GROUP_NOTE, IN_GROUP, periodSlices, VALUE_FIGURE, valueDimensions, valueFigureSlices, type numberChoices, type Dimension, type Figure, type FigureSpec, type TableFacts, type TableSpec } from "./cross-table";
import type { FlatCases } from "./flat-cases";
import type { LogClock } from "./log-clock";
import { isMadeUp } from "./made-up-day";
import { bookedSecondSlices, hoursColumn } from "./booked-hours";
import { inChunks, type Slices } from "./slices";
import { casesOfTable, stepColumnSlices, stepNumberSlices } from "./step-columns";
import { dayOf, hourOf, WEEKDAYS } from "./week-times";
import { NO_VALUE } from "./case-columns";

/** What a table of steps is made of beside the facts of their cases. */
export interface StepSides {
  /** The case of each step. */
  caseOf: Int32Array;
  dimensions: Dimension[];
}

const DONE = "When the step was done", STEP = "The step", COLUMNS = "Columns of the log", CASE = "The case it belongs to";
/** Cases looked at to see that each has one value of a column. */
const LOOKED = 2_000;

/** A row (column) for each value of `at` a step can have, those with the most steps first unless `ordered`. */
function* valueSlices(size: number, at: (index: number) => number, names: readonly { short: string; words: string; id?: string }[], ordered: boolean): Slices<Pick<Dimension, "groups" | "placesOf">> {
  const counts = new Int32Array(names.length), places = new Int32Array(size).fill(-1);
  yield* inChunks(size, (from, to) => { for (let index = from; index < to; index++) { const own = at(index); if (own >= 0) counts[places[index] = own]++; } });
  const listed = names.map((_, place) => place).filter((place) => counts[place]), order = ordered ? listed : listed.sort((a, b) => counts[b] - counts[a] || a - b);
  const lineOf = new Int32Array(names.length).fill(-1);
  order.forEach((place, line) => { lineOf[place] = line; });
  return {
    groups: order.map((place): CaseGroup => ({ id: names[place].id ?? names[place].short, cases: counts[place], holds: (index) => places[index] === place, name: { short: names[place].short, words: names[place].words } })),
    placesOf: (index, into) => { if (places[index] >= 0) into(lineOf[places[index]]); },
  };
}

/** Whether the cases have one value each by a grouping (not "worked on by Ana" and by Ben). */
function oneEach({ placesOf }: Grouping, size: number): boolean {
  if (!placesOf) return false;
  const apart = Math.max(1, Math.floor(size / LOOKED));
  for (let index = 0; index < size; index += apart) { let found = 0; placesOf(index, () => { found++; }); if (found > 1) return false; }
  return true;
}

/** What the rows and columns of a table of steps can stand for: when each was done, which it is, who did it and with what, and what its case is told apart by. */
export function* stepSideSlices(table: FlatCases, groupings: readonly Grouping[], clock: LogClock): Slices<StepSides> {
  const { offsets, steps, ends, names, people } = table, size = steps.length, cases = offsets.length - 1, caseOf = new Int32Array(size);
  for (let index = 0; index < cases; index++) caseOf.fill(index, offsets[index], offsets[index + 1]);
  const dimensions: Dimension[] = yield* periodSlices(ends, clock, { log: [ends.reduce((first, time) => time < first ? time : first, Infinity), ends.reduce((last, time) => time > last ? time : last, -Infinity)], id: "done", label: (unit) => `${unit} it was done`, head: DONE, name: (unit) => `${unit} done`, words: "done" });
  let low = Infinity, high = -Infinity, clocked = 0;
  yield* inChunks(size, (from, to) => { for (let index = from; index < to; index++) { const time = ends[index]; if (time < low) low = time; if (time > high) high = time; if (time % 86_400_000) clocked++; } });
  const add = function* (id: string, label: string, head: string, name: string, at: (index: number) => number, values: readonly { short: string; words: string; id?: string }[], ordered = false): Slices<void> {
    const found = yield* valueSlices(size, at, values, ordered);
    if (found.groups.length > 1) dimensions.push({ id, label, head, name, ...found });
  };
  if (high - low >= 7 * 86_400_000 && !isMadeUp(low, high)) yield* add("step:weekday", "The weekday it was done", DONE, "weekday done", (index) => Number.isNaN(ends[index]) ? -1 : dayOf(clock, ends[index]), WEEKDAYS.map((name) => ({ short: name, words: `done on a ${name}` })), true);
  // A log of days alone has every step at midnight.
  if (clocked > size / 2) yield* add("step:hour", "The hour it was done", DONE, "hour done", (index) => Number.isNaN(ends[index]) ? -1 : hourOf(clock, ends[index]), Array.from({ length: 24 }, (_, hour) => ({ short: `${hour}:00`, words: `done between ${hour}:00 and ${hour + 1}:00` })), true);
  yield* add("step:name", "The step", STEP, "step", (index) => steps[index], names.map((name) => ({ short: name, words: `“${name}”`, id: name })));
  if (people) { const { of, spelled = people.names } = people; yield* add("step:who", "Who did it", STEP, "who did it", (index) => of[index], spelled.map((name) => ({ short: name, words: `by ${name}`, id: name }))); }
  const own = yield* stepColumnSlices(table, true), ownNames = new Set(own.map(({ label }) => label));
  for (const { label, values, of } of own) yield* add(`step:${label}`, label, COLUMNS, label, (index) => of[index] === NO_VALUE ? -1 : of[index], values.map((value) => ({ short: value, words: `with ${label} “${value}”`, id: value })));
  for (const grouping of groupings) {
    const { id, label, column, placesOf, groups } = grouping;
    if (!column && id !== "end" || ownNames.has(label) || groups.length < 2 || !oneEach(grouping, cases)) continue;
    dimensions.push({
      id, label, head: column ? COLUMNS : CASE, name: column ? label : label.charAt(0).toLowerCase() + label.slice(1), ...(groups.every((group) => group.period) ? { inOrder: true as const } : {}),
      groups: groups.map((group) => ({ ...group, holds: (index) => group.holds(caseOf[index]) })), placesOf: (index, into) => placesOf!(caseOf[index], into),
    });
  }
  return { caseOf, dimensions };
}

/** Round LM-C232: what the steps of one name are told apart by: only what some of them have, those with the most first. */
export function* onlySlices(dimension: Dimension, mask: Uint8Array): Slices<Dimension> {
  const { groups, placesOf, inOrder } = dimension, counts = new Int32Array(groups.length), count = (place: number) => { counts[place]++; };
  yield* inChunks(mask.length, (from, to) => { for (let index = from; index < to; index++) if (mask[index]) placesOf!(index, count); });
  // Periods without any stay in the row.
  const counted = groups.map((group, place): CaseGroup => ({ ...group, cases: counts[place] }));
  if (inOrder) return { ...dimension, groups: counted };
  const order = counted.map((_, place) => place).filter((place) => counts[place]).sort((a, b) => /^step:(?:weekday|hour)$/.test(dimension.id) || counted[a].band ? a - b : counts[b] - counts[a] || a - b), lineOf = new Int32Array(groups.length).fill(-1);
  order.forEach((place, line) => { lineOf[place] = line; });
  return { ...dimension, groups: order.map((place) => counted[place]), placesOf: (index, into) => placesOf!(index, (place) => { if (lineOf[place] >= 0) into(lineOf[place]); }) };
}
/** The steps of one name. */
export function stepMask({ names, steps }: FlatCases, name: string): Uint8Array | null {
  const own = names.indexOf(name);
  return own < 0 ? null : Uint8Array.from(steps, (step) => Number(step === own));
}

/** The columns with a number of its own for each step. */
const ofSteps = (amounts: CaseAmounts | undefined) => [...stepAmounts(amounts).map(({ id, label, likely }) => ({ id, label, likely: likely !== null, sums: true })), ...(amounts?.others ?? []).filter(({ bySteps }) => bySteps).map(({ id, label, sums }) => ({ id, label, likely: sums, sums }))];
/** Round LM-C270: the hours a time sheet has on its rows, whatever unit they are written in. */
const BOOKED = { id: "booked", label: "Hours booked, added up" };
const booksHours = (table: Pick<FlatCases, "steps">): boolean => { const traces = casesOfTable(table); return Boolean(traces && hoursColumn(traces)); };
/** The figures of a table of steps. */
export function stepFigureChoices({ table }: Pick<TableFacts, "table">, nested = false, dimensions: readonly Dimension[] = []): { head: string; items: { id: string; label: string }[] }[] {
  const { starts, people, amounts } = table;
  return [
    { head: "Steps", items: [{ id: "steps", label: "Number of steps" }, { id: "ofRow", label: "Share of the row" }, { id: "ofColumn", label: "Share of the column" }, ...(nested ? [IN_GROUP] : []), { id: "perCase", label: "Steps per case" }] },
    { head: "How many different ones", items: [{ id: "inCases", label: "Cases with such a step" }, ...(people ? [{ id: "people", label: "People who did them" }] : [])] },
    { head: "Time", items: [...(booksHours(table) ? [BOOKED] : []), { id: "wait", label: "Typical time since the step before" }, ...(starts ? [{ id: "work", label: "Typical time a step takes" }, { id: "worked", label: "Time on the steps, added up" }] : [])] },
    ...(ofSteps(amounts).length ? [{ head: "Amounts", items: columnFigureItems() }] : []),
    ...(valueDimensions(dimensions).length ? [{ head: "Values", items: [{ id: VALUE_FIGURE, label: "Share with a value of a column…" }] }] : []),
  ];
}

export function* stepFigureSlices({ table, measure, working }: TableFacts, { caseOf, dimensions }: StepSides, asked: FigureSpec): Slices<Figure | null> {
  const { show } = asked;
  const { offsets, ends, starts, people } = table, size = ends.length, hoursOnly = working ? ", in working hours" : "";
  const begun = (at: number) => starts && starts[at] <= ends[at] ? starts[at] : NaN;
  const each = function* (of: (index: number) => number): Slices<Float64Array> {
    const values = new Float64Array(size);
    yield* inChunks(size, (from, to) => { for (let index = from; index < to; index++) values[index] = of(index); });
    return values;
  };
  const work = () => each((index) => { const start = begun(index); return Number.isNaN(start) ? NaN : measure(start, ends[index]); });
  if (figureColumns(show) === "numbers") {
    const column = ofSteps(table.amounts).find(({ id }) => `added ${id}` === asked.of), values = column && (yield* stepNumberSlices(table, column.id.slice("event:".length)));
    return values ? columnFigure(show, column.label, values, "step", currenciesNote(table.amounts!, column)) : null;
  }
  if (show === VALUE_FIGURE) return yield* valueFigureSlices(dimensions, asked, size, "step");
  switch (show) {
    case "steps": return { id: show, label: "Number of steps", title: "Number of steps", how: "cases", kind: "count" };
    case "ofRow": return { id: show, label: "Share of the row", title: "Share of the steps of each row", how: "ofRow", kind: "share" };
    case "ofColumn": return { id: show, label: "Share of the column", title: "Share of the steps of each column", how: "ofColumn", kind: "share" };
    case "ofGroup": return { id: show, label: IN_GROUP.label, title: "Share of the steps of the row above", how: "ofGroup", kind: "share", note: GROUP_NOTE };
    case "perCase": return { id: show, label: "Steps per case", title: "Steps per case", how: "perCase", kind: "number", keys: caseOf, note: "Of the cases with such a step." };
    case "inCases": return { id: show, label: "Cases with such a step", title: "Cases with such a step", how: "different", kind: "count", keys: caseOf };
    case "people": return people ? { id: show, label: "People who did them", title: "People who did the steps", how: "different", kind: "count", keys: people.of } : null;
    case "wait": return { id: show, label: "Typical time since the step before", title: `Typical time since the step before${hoursOnly}`, how: "middle", kind: "time", note: `From the end of the step before to ${starts ? "the start of this one" : "this one"}; half of the steps come within the time shown.`,
      values: yield* each((index) => { if (index === offsets[caseOf[index]]) return NaN; const from = ends[index - 1], start = begun(index), to = Number.isNaN(start) ? ends[index] : start; return Number.isNaN(from) || Number.isNaN(to) ? NaN : to > from ? measure(from, to) : 0; }) };
    case "work": return starts ? { id: show, label: "Typical time a step takes", title: `Typical time a step takes${hoursOnly}`, how: "middle", kind: "time", values: yield* work(), note: "From its start to its end; half of the steps take no longer than the time shown." } : null;
    case "booked": { const own = yield* bookedSecondSlices(table); return own && { id: show, label: BOOKED.label, title: BOOKED.label, how: "total", kind: "hours", values: own.seconds, note: `As “${own.label}” of each step says.` }; }
    case "worked": return starts ? { id: show, label: "Time on the steps", title: `Time on the steps, added up${hoursOnly}`, how: "total", kind: "hours", values: yield* work(), note: "From the start to the end of each step, added up." } : null;
  }
  return null;
}

/** Round LM-C242: the columns whose numbers can be added up step by step: the minutes each booked, the payments of a month. */
export const stepNumberChoices = ({ amounts }: Pick<TableFacts["table"], "amounts">): ReturnType<typeof numberChoices> => ofSteps(amounts).map(({ id, ...column }) => ({ id: `added ${id}`, ...column }));

/** The table of steps shown before anything is picked: how many each did, or how many there were of each, in each period. */
export function firstStepTable(dimensions: readonly Dimension[], show = "steps"): TableSpec | null {
  const has = (id: string) => dimensions.find((dimension) => dimension.id === id), rows = firstPeriods(dimensions, "done") ?? has("step:name") ?? dimensions[0];
  if (!rows) return null;
  const columns = [has("step:who"), has("step:name")].find((dimension) => dimension && dimension !== rows);
  return { count: "steps", rows: rows.id, columns: columns?.id ?? null, show };
}

/** The words for the cases that have a step of a cell: "cases with Region “South” that have “Check” done in Jan 2025, by Ana". */
export function stepCaseWords(lines: readonly string[]): string {
  const ofCase = (words: string) => /^(?:the )?cases /.test(words), own = lines.filter((words) => !ofCase(words)), name = own.find((words) => words.startsWith("“")), rest = own.filter((words) => words !== name);
  const cases = lines.filter(ofCase).join(", ") || "cases";
  return own.length ? `${cases} ${cases === "cases" ? "with" : "that have"} ${[name ?? "a step", rest.join(", ")].filter(Boolean).join(" ")}` : cases;
}
