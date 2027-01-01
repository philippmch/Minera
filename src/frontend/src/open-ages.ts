// Round LM-C359: how old the open cases are.
//
// Whoever follows a list of open orders, invoices or tickets reads it by age: 311 began within the last week, 48 more than two months ago, and whose
// those are. Minera said where the open cases stand and how long half of them have been there, and for the rest one filtered for each age by hand. Here
// they are counted in a few ranges of days, by the step they stand at or by any column. Always by the calendar: an invoice is 60 days old at night too.
import { amountCell } from "./amount-text";
import { kindColumns, NO_VALUE } from "./case-columns";
import { RUNNING, STOPPED } from "./case-target";
import { perCaseKeySlices } from "./case-table";
import { beyondLuck, errorsAmong } from "./chance";
import type { ComparisonText } from "./compare";
import type { FlatCases } from "./flat-cases";
import { columnsOf } from "./lean-cases";
import { saysNothing } from "./attribute-breakdown";
import { shareText } from "./share-words";
import type { SheetTable } from "./sheet-export";
import { inChunks, type Slices } from "./slices";
import { onlyOpen } from "./still-open";
import type { LogCases } from "./over-time";
import type { Trace } from "./types";

/** A range of ages, in seconds: from `from` up to, but not with, `to`. */
export interface AgeBand { from: number; to: number; /** "8 to 30 days", "over 90 days". */ label: string; }

const MINUTE = 60, HOUR = 3600, DAY = 86_400;
/** Where the ranges may end, those asked for most often first. Of days whole ones are counted: what is not yet 8 days old is in "up to 7 days". */
const ENDS: readonly { unit: number; ends: readonly number[] }[] = [
  { unit: DAY, ends: [7, 30, 60, 90] }, { unit: DAY, ends: [30, 60, 90, 180] }, { unit: DAY, ends: [7, 14, 30, 60] }, { unit: DAY, ends: [3, 7, 14, 30] }, { unit: DAY, ends: [1, 3, 7, 14] },
  { unit: DAY, ends: [90, 180, 365, 730] }, { unit: DAY, ends: [365, 730, 1095, 1825] }, { unit: HOUR, ends: [4, 8, 24, 72] }, { unit: HOUR, ends: [1, 4, 8, 24] }, { unit: MINUTE, ends: [5, 15, 30, 60] },
];
/** Ranges asked for more often are taken where they tell the cases apart about as well as any. */
const ABOUT_AS_WELL = 0.9;

const upTo = ({ unit, ends }: (typeof ENDS)[number]): number[] => ends.map((end) => unit === DAY ? (end + 1) * DAY : end * unit);
function endText(end: number, unit: number): [value: number, unit: string] {
  if (unit === DAY && end % 365 === 0) return [end / 365, "year"];
  if (unit === MINUTE && end % 60 === 0) return [end / 60, "hour"];
  return unit === HOUR && end % 24 === 0 ? [end / 24, "day"] : [end, unit === DAY ? "day" : unit === HOUR ? "hour" : "minute"];
}
const named = (value: number, unit: string) => `${value} ${unit}${value === 1 ? "" : "s"}`;
/** The name of the ranges that end at `ends`. */
function bandLabels({ unit, ends }: (typeof ENDS)[number]): string[] {
  const last = named(...endText(ends[ends.length - 1], unit));
  return [`${unit === DAY ? "up to" : "under"} ${named(...endText(ends[0], unit))}`, ...ends.slice(1).map((end, at) => {
    const [to, toUnit] = endText(end, unit), [from, fromUnit] = endText(ends[at], unit);
    // "31 to 60 days", "1 to 2 years", "181 days to 1 year"; hours go on where the range before ends.
    if (unit === DAY && fromUnit === "day") return toUnit === "day" ? `${from + 1} to ${to} days` : `${named(from + 1, "day")} to ${named(to, toUnit)}`;
    return fromUnit === toUnit ? `${from} to ${named(to, toUnit)}` : `${named(from, fromUnit)} to ${named(to, toUnit)}`;
  }), `over ${last}`];
}

const placeOf = (seconds: number, ends: readonly number[]): number => { let at = 0; while (at < ends.length && seconds >= ends[at]) at++; return at; };

/** The ranges that tell these ages (seconds) apart best, without those at either end that hold none; empty where there are no ages. */
export function ageBands(ages: ArrayLike<number>): AgeBand[] {
  let all = 0;
  for (let at = 0; at < ages.length; at++) if (!Number.isNaN(ages[at])) all++;
  if (!all) return [];
  const told = ENDS.map((set) => {
    const ends = upTo(set), held = new Float64Array(ends.length + 1);
    for (let at = 0; at < ages.length; at++) if (!Number.isNaN(ages[at])) held[placeOf(ages[at], ends)]++;
    return { set, ends, held, apart: held.reduce((sum, own) => own ? sum - own / all * Math.log(own / all) : sum, 0) };
  });
  const best = Math.max(...told.map(({ apart }) => apart)), { set, ends, held } = told.find(({ apart }) => apart >= ABOUT_AS_WELL * best)!, labels = bandLabels(set);
  const bands = labels.map((label, at): AgeBand => ({ label, from: at ? ends[at - 1] : 0, to: at < ends.length ? ends[at] : Infinity }));
  return bands.slice(held.findIndex((own) => own > 0), held.reduce((last, own, at) => own ? at : last, 0) + 1);
}
/** The range an age is in, by its place; -1 for none. */
export function bandOf(seconds: number, bands: readonly AgeBand[]): number {
  for (let at = 0; at < bands.length; at++) if (seconds >= bands[at].from && seconds < bands[at].to) return at;
  return -1;
}
/** Ranges with an end, for cases that are older or younger than any counted when they were made. */
export const openEnded = (bands: readonly AgeBand[]): AgeBand[] => bands.map((band, at) => ({ ...band, from: at ? band.from : 0, to: at === bands.length - 1 ? Infinity : band.to }));

/** What an age counts from: the case's first step, or its last one. */
export type AgeFrom = "began" | "touched";
/** "that began 31 to 60 days before", "without a step for over 60 days". */
export const ageWords = (from: AgeFrom, label: string): string => from === "began" ? `that began ${label} before the log ends` : `without a step for ${label}`;

/** The open cases of a log, and how old each is when it ends. */
export interface OpenAges {
  /** Their places in the table. */
  cases: readonly number[];
  /** The step each stands at, by its place in the log's steps. */
  steps: Int32Array;
  /** Seconds from the first step, and from the last one, to the log's end. */
  began: Float64Array;
  touched: Float64Array;
}

/** Which cases are open: those that run, and those that stopped on the way unless most do (as case-worth.ts has it). */
export function openOf(running: Uint8Array): number[] {
  let stopped = 0;
  for (const state of running) if (state === STOPPED) stopped++;
  const most = 2 * stopped > running.length, open: number[] = [];
  running.forEach((state, index) => { if (onlyOpen() || state === RUNNING || state === STOPPED && !most) open.push(index); });
  return open;
}

/** How old these cases are; `end`: when their log ends (ms). Cases without a time are left out. */
export function* openAgeSlices({ offsets, ends, steps }: Pick<FlatCases, "offsets" | "ends" | "steps">, open: readonly number[], end: number): Slices<OpenAges> {
  const cases: number[] = [], stands: number[] = [], began: number[] = [], touched: number[] = [];
  yield* inChunks(open.length, (from, to) => { for (let at = from; at < to; at++) {
    const index = open[at];
    let first = Infinity, last = -1;
    for (let place = offsets[index]; place < offsets[index + 1]; place++) if (!Number.isNaN(ends[place])) { if (ends[place] < first) first = ends[place]; if (last < 0 || ends[place] >= ends[last]) last = place; }
    if (last < 0) continue;
    cases.push(index); stands.push(steps[last]); began.push(Math.max(0, end - first) / 1000); touched.push(Math.max(0, end - ends[last]) / 1000);
  } });
  return { cases, steps: Int32Array.from(stands), began: Float64Array.from(began), touched: Float64Array.from(touched) };
}

/** A row of the table: how many of its cases are in each range, by their places in the log's table. */
export interface AgeRow { name: string; /** The cases have no value there. */ none?: true; bands: number[][]; cases: number; /** What those of each range are worth, where an amount is added up. */ worth?: number[]; }
export interface AgeTable { bands: readonly AgeBand[]; rows: AgeRow[]; all: AgeRow; }

/** The open cases counted by age, a row for each name; `nameOf`: of the case at a place of `ages.cases`, null for none. */
export function* ageTableSlices(ages: OpenAges, from: AgeFrom, bands: readonly AgeBand[], nameOf: (at: number) => string | null, worth: ArrayLike<number> | null = null): Slices<AgeTable> {
  const rows = new Map<string | null, AgeRow>(), make = (name: string, none = false): AgeRow => ({ name, ...(none ? { none: true as const } : {}), bands: bands.map(() => []), cases: 0, ...(worth ? { worth: bands.map(() => 0) } : {}) }), all = make("All");
  yield* inChunks(ages.cases.length, (lower, upper) => { for (let at = lower; at < upper; at++) {
    const band = bandOf(ages[from][at], bands), name = nameOf(at), index = ages.cases[at];
    if (band < 0) continue;
    let row = rows.get(name);
    if (!row) rows.set(name, row = name === null ? make("(none given)", true) : make(name));
    for (const own of [row, all]) { own.bands[band].push(index); own.cases++; if (worth && !Number.isNaN(worth[index])) own.worth![band] += worth[index]; }
  } });
  return { bands, rows: [...rows.values()].sort((a, b) => Number(a.none ?? false) - Number(b.none ?? false) || b.cases - a.cases || a.name.localeCompare(b.name, "en", { numeric: true })), all };
}

/** Cases of one kind far more of which are old than of the others. */
export interface OlderKind { column: string; value: string; /** Older than this. */ band: AgeBand; cases: number; old: number; others: number; othersOld: number; /** The old ones, by their places in the table. */ which: number[]; }
/** Cases on either side, how much larger the share of old ones must be, lines told, and values of a column looked at. */
const FEWEST = 10, MORE = 0.2, TOLD = 2, MOST_VALUES = 60;

/** Whose open cases are older than the others': a supplier's, a team's. The plainest first. */
export function* olderKindSlices({ columns, people }: Pick<FlatCases, "columns" | "people">, ages: OpenAges, bands: readonly AgeBand[]): Slices<OlderKind[]> {
  const size = ages.cases.length, kinds = kindColumns(columns, people?.names ?? []).filter(({ tells, late, values }) => tells && !late && values.length <= MOST_VALUES), band = Uint8Array.from(ages.began, (seconds) => Math.max(0, bandOf(seconds, bands)));
  const looked: { kind: number; value: number; cut: number; own: [cases: number, old: number]; rest: [cases: number, old: number] }[] = [];
  for (const [kind, { values, of }] of kinds.entries()) {
    const held = new Uint32Array(values.length * bands.length), all = new Uint32Array(bands.length);
    for (let at = 0; at < size; at++) { const value = of[ages.cases[at]]; if (value !== NO_VALUE) { held[value * bands.length + band[at]]++; all[band[at]]++; } }
    yield;
    const sum = (counts: Uint32Array) => counts.reduce((one, other) => one + other, 0), every = sum(all);
    for (let value = 0; value < values.length; value++) {
      if (saysNothing(values[value])) continue;
      const own = held.subarray(value * bands.length, (value + 1) * bands.length), cases = sum(own), others = every - cases;
      if (cases >= FEWEST && others >= FEWEST) for (let cut = 1; cut < bands.length; cut++) { const old = sum(own.subarray(cut)); looked.push({ kind, value, cut, own: [cases, old], rest: [others, sum(all.subarray(cut)) - old] }); }
    }
  }
  const errors = errorsAmong(looked.length), gap = ({ own, rest }: (typeof looked)[number]) => own[1] / own[0] - rest[1] / rest[0], weight = (item: (typeof looked)[number]) => gap(item) * Math.sqrt(item.own[0] * item.rest[0] / (item.own[0] + item.rest[0]));
  const clear = looked.filter((item) => gap(item) >= MORE && beyondLuck(item.own[1], item.own[0], item.rest[1], item.rest[0], errors)).sort((a, b) => weight(b) - weight(a));
  const told: OlderKind[] = [], held: Set<number>[] = [];
  for (const { kind, value, cut, own, rest } of clear) {
    if (told.length === TOLD) break;
    const { label, values, of } = kinds[kind], which = ages.cases.filter((index, at) => of[index] === value && band[at] >= cut);
    // A supplier, its country and its currency hold the same cases.
    if (held.some((other) => 2 * which.filter((index) => other.has(index)).length > which.length)) continue;
    held.push(new Set(which));
    told.push({ column: label, value: values[value], band: { from: bands[cut].from, to: Infinity, label: overLabel(bands[cut - 1].label) }, cases: own[0], old: own[1], others: rest[0], othersOld: rest[1], which });
    yield;
  }
  return told;
}
/** "over 30 days" of "8 to 30 days". */
const overLabel = (label: string): string => `over ${label.replace(/^(?:up to|under) |^.* to /, "")}`;

/** "62% of the 95 open cases with Supplier “Nordlicht AG” began over 30 days before the log ends, 21% of the 627 others." */
export const olderText = ({ column, value, band, cases, old, others, othersOld }: OlderKind): ComparisonText[] =>
  [{ b: `${old === cases ? "All" : shareText(old, cases)} of the ${count(cases)}` }, ` open cases with ${column} `, { b: `“${value}”` }, ` began ${band.label} before the log ends, ${othersOld ? shareText(othersOld, others) : "none"} of the ${count(others)} others.`];
/** The old ones, as a filter names them. */
export const olderCases = ({ column, value, band }: OlderKind): string => `open cases with ${column} “${value}” ${ageWords("began", band.label)}`;

const count = (value: number) => value.toLocaleString("en-US");

export const AGE_PART = "How old the open cases are";
/** For the workbook: a row a name, a column a range; what they are worth below. */
export function ageSheet({ bands, rows, all }: AgeTable, by: string, from: AgeFrom, amount: string | null, name = AGE_PART): SheetTable {
  return {
    name, about: from === "began" ? "By the days from their first step to the log's end, on the calendar." : "By the days from their last step to the log's end, on the calendar.",
    columns: [{ header: by }, ...bands.map(({ label }) => ({ header: label, kind: "count" as const })), { header: "All", kind: "count" as const }, ...(amount ? [...bands.map(({ label }) => ({ header: `${amount}, ${label}` })), { header: `${amount}, all` }] : [])],
    rows: [...rows, ...(rows.length > 1 ? [all] : [])].map((row) => [row.name, ...row.bands.map((cases) => cases.length), row.cases, ...(amount && row.worth ? [...row.worth.map(amountCell), amountCell(row.worth.reduce((sum, own) => sum + own, 0))] : [])]),
  };
}

/** Something the open cases can be told apart by in the table of their ages. */
export interface AgeBy { id: string; label: string; /** What the step or column is called at the head of the rows. */ head: string; }
export const BY_STEP = "stands", BY_LAST = "last";
/** Open cases whose rows are read to see which further columns tell them apart; the part of them that may have a value of their own, in a column of names. */
const SAMPLED = 300, OWN = 0.5, A_DAY = /^\d{4}-\d\d-\d\d|^\d{1,2}[./]\d{1,2}[./]\d{2,4}/, A_NUMBER = /^[-+]?[\d.,\s]+$/;

/** The step they stand at, the log's columns, and who did their last step. Columns of many values (customers, suppliers) are asked of the rows of some open cases. */
export function* ageChoiceSlices(table: Pick<FlatCases, "names" | "columns" | "people">, traces: readonly Trace[], ages: OpenAges): Slices<AgeBy[]> {
  const size = ages.cases.length, several = (of: (at: number) => unknown) => { let first: unknown; for (let at = 0; at < size; at++) { const own = of(at); if (own === null) continue; if (first === undefined) first = own; else if (own !== first) return true; } return false; };
  const kinds = new Set(kindColumns(table.columns, table.people?.names ?? [])), says = (values: readonly string[]) => values.map((value) => table.names.indexOf(value)), known = [...table.columns ?? []].filter(([, { of, values }]) => { const steps = says(values); return !steps.some((step) => step >= 0) || ages.cases.some((index, at) => of[index] === NO_VALUE || steps[of[index]] !== ages.steps[at]); }).filter(([, { of }]) => several((at) => of[ages.cases[at]] === NO_VALUE ? null : of[ages.cases[at]])), labels = new Set([...table.columns?.values() ?? []].map(({ label }) => label));
  yield;
  const filled = new Map<string, { id: string; cases: number; values: Set<string> }>(), every = Math.max(1, Math.floor(size / SAMPLED));
  let looked = 0;
  for (let at = 0; at < size; at += every) {
    looked++;
    const own = new Map<string, string>(), put = (level: string, columns: Readonly<Record<string, unknown>> | null | undefined) => { for (const key in columns) { const value = columns[key]; if (typeof value === "string" && value && !labels.has(key)) own.set(`${level}:${key}`, value); } }, { attributes, events } = traces[ages.cases[at]];
    put("case", attributes);
    for (const event of events) put("event", columnsOf(event));
    for (const [id, value] of own) { let held = filled.get(id); if (!held) filled.set(id, held = { id, cases: 0, values: new Set() }); held.cases++; held.values.add(value); }
    if (looked % 32 === 0) yield;
  }
  const one = yield* perCaseKeySlices(traces), names = [...filled.values()].filter(({ id, cases, values }) => (id.startsWith("case:") ? id !== "case:concept:name" : one.has(id.slice(6))) && values.size > 1 && values.size <= OWN * cases && ![...values].every((value) => A_DAY.test(value) || A_NUMBER.test(value)));
  const columns = [...known.filter(([, column]) => kinds.has(column)), ...known.filter(([, column]) => !kinds.has(column))].map(([id, { label }]) => ({ id, label, head: label })), wide = names.map(({ id }) => { const label = id.slice(id.indexOf(":") + 1); return { id, label, head: label }; });
  const hands = lastBy(table as FlatCases, ages);
  return [{ id: BY_STEP, label: "the step they are at", head: "Step they are at" }, ...columns, ...wide, ...(several(hands) ? [{ id: BY_LAST, label: "who did their last step", head: "Who did the last step" }] : [])];
}

const lastBy = ({ people, offsets, ends }: Partial<FlatCases>, { cases }: OpenAges) => (at: number): string | null => {
  if (!people || !offsets || !ends) return null;
  const index = cases[at];
  let last = -1;
  for (let place = offsets[index]; place < offsets[index + 1]; place++) if (!Number.isNaN(ends[place]) && (last < 0 || ends[place] >= ends[last])) last = place;
  const who = last < 0 ? -1 : people.of[last];
  return who < 0 ? null : people.spelled?.[who] ?? people.names[who];
};

/** The value each open case has in one of these. */
export function ageNames(id: string, table: FlatCases, traces: readonly Trace[], ages: OpenAges): (at: number) => string | null {
  if (id === BY_STEP) return (at) => table.names[ages.steps[at]];
  if (id === BY_LAST) return lastBy(table, ages);
  const column = table.columns?.get(id), key = id.slice(id.indexOf(":") + 1);
  if (column) return (at) => { const value = column.of[ages.cases[at]]; return value === NO_VALUE ? null : column.values[value]; };
  return (at) => {
    const { attributes, events } = traces[ages.cases[at]];
    if (id.startsWith("case:")) return attributes?.[key] || null;
    for (let place = events.length - 1; place >= 0; place--) { const value = columnsOf(events[place])?.[key]; if (typeof value === "string" && value) return value; }
    return null;
  };
}

/** Open cases, and ranges that hold some, for a table of their ages to say anything. */
export const FEWEST_OPEN = 5;
/** The ages for the report and the workbooks: by the step they stand at, by the column by which some are much older (if any), and how many were running before the log begins. */
export interface ReportAges { steps: AgeTable; older: OlderKind[]; kind: { label: string; table: AgeTable } | null; before: number; }
/** `open`: the unfinished cases, by their places; null where there are too few, or all of one age. */
export function* reportAgeSlices({ table, end }: Pick<LogCases, "table" | "end">, traces: readonly Trace[], open: readonly number[], worth: ArrayLike<number> | null, begunBefore?: readonly string[]): Slices<ReportAges | null> {
  const ages = open.length < FEWEST_OPEN ? null : yield* openAgeSlices(table, open, end), bands = ages && ageBands(ages.began);
  if (!ages || !bands || ages.cases.length < FEWEST_OPEN || bands.length < 2) return null;
  const counted = (id: string) => ageTableSlices(ages, "began", bands, ageNames(id, table, traces, ages), worth), older = yield* olderKindSlices(table, ages, bands), ids = new Set(begunBefore);
  const by = older.length ? [...table.columns ?? []].find(([, { label }]) => label === older[0].column) : undefined;
  return { steps: yield* counted(BY_STEP), older, kind: by ? { label: older[0].column, table: yield* counted(by[0]) } : null, before: ids.size ? ages.cases.filter((index) => ids.has(table.ids[index])).length : 0 };
}
/** For the workbook. */
export const ageSheets = ({ steps, kind }: ReportAges, amount: string | null): SheetTable[] => [ageSheet(steps, "Step they are at", "began", amount), ...(kind ? [ageSheet(kind.table, kind.label, "began", amount, `Open cases by ${kind.label}`)] : [])];
/** "12 of them were already running when the log begins, and are older than it can tell." */
export const begunBeforeText = (before: number, cases: number): string => `${before === cases ? "All of them were" : before === 1 ? "One of them was" : `${count(before)} of them were`} already running when the log begins, and ${before === 1 && cases > 1 ? "is" : "are"} older than it can tell.`;
