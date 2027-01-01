// Round LM-C359: how old the open cases are.
//
// Whoever follows a list of open orders, invoices or tickets reads it by age: 311 began within the last week, 48 more than two months ago, and whose
// those are. Minera said where the open cases stand and how long half of them have been there, and for the rest one filtered for each age by hand. Here
// they are counted in a few ranges of days, by the step they stand at or by any column. Always by the calendar: an invoice is 60 days old at night too.
//
// Round LM-C360: and by the day they were due. What is owed is read by how far it is past that day ("not due yet, 1 to 30 days over, 31 to 60, ..."): an
// invoice written 50 days ago with 60 days to pay is in nobody's way, one of 14 days is.
//
// Round LM-C361: and by what is due next. Whoever pays bills, or plans a week's deliveries, asks first what comes due in the next 7 days; it was among all
// that is "not due yet", and a list of which nothing was late yet was read by when its cases began.
import { amountCell, amountText } from "./amount-text";
import { amountKind } from "./case-amounts";
import { saysNothing, stepsNamedLike } from "./attribute-breakdown";
import { kindColumns, NO_VALUE, saysDelay, saysInTime, saysOutcome } from "./case-columns";
import { RUNNING, STOPPED } from "./case-target";
import { perCaseKeySlices } from "./case-table";
import { beyondLuck, errorsAmong } from "./chance";
import type { ComparisonText } from "./compare";
import type { FlatCases } from "./flat-cases";
import { stepBeforeDate, stepOfDate, type CaseDate } from "./case-dates";
import { columnsOf } from "./lean-cases";
import { clockWall, type LogClock } from "./log-clock";
import { shareText } from "./share-words";
import type { SheetTable } from "./sheet-export";
import { inChunks, type Slices } from "./slices";
import { dueByNameSheet, dueListSheet, duePlanSlices, dueSheet, type DuePlan } from "./due-plan";
import { namesHowItStands } from "./stated-open";
import { SEEN_UNTIL } from "./step-durations";
import { onlyOpen } from "./still-open";
import { isParty, kindOfItem } from "./open-items";
import type { LogCases } from "./over-time";
import type { Trace } from "./types";

/** A range of ages, in seconds: from `from` up to, but not with, `to`. */
export interface AgeBand { from: number; to: number; /** "8 to 30 days", "over 90 days". */ label: string; /** Round LM-C361: the day they are due by is still ahead. */ ahead?: true; }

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
export function ageBands(ages: ArrayLike<number>, /** What the ranges are picked from. */ sets = ENDS): AgeBand[] {
  let all = 0;
  for (let at = 0; at < ages.length; at++) if (!Number.isNaN(ages[at])) all++;
  if (!all) return [];
  const told = sets.map((set) => {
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
export const openEnded = (bands: readonly AgeBand[]): AgeBand[] => bands.map((band, at) => ({ ...band, from: at ? band.from : Math.min(0, band.from), to: at === bands.length - 1 ? Infinity : band.to }));

/** Round LM-C360: cases whose day is still ahead, and the ranges of the others. */
const NOT_DUE = "not due yet";
/** What lies between a case that is due right now (0, still in time) and one that is late. */
const LATE = Number.MIN_VALUE;
/** Round LM-C361: how far ahead one looks for what is due next. Of days a week; where nothing is due in it a month or a quarter. Of times of day so far that not most of it is due by then. */
const NEXT_DAYS = [7, 30, 90], NEXT_TIMES: readonly [value: number, unit: "day" | "hour", seconds: number][] = [[7, "day", 7 * DAY], [24, "hour", 24 * HOUR], [4, "hour", 4 * HOUR], [1, "hour", HOUR]];
function nextSpan(ahead: ArrayLike<number>, days: boolean): { text: string; seconds: number } | null {
  const within = (seconds: number) => { let held = 0; for (let at = 0; at < ahead.length; at++) if (ahead[at] >= -seconds) held++; return held; };
  if (days) { const span = NEXT_DAYS.find((own) => within(own * DAY) > 0); return span === undefined ? null : { text: named(span, "day"), seconds: span * DAY }; }
  const some = NEXT_TIMES.filter(([, , own]) => within(own) > 0), next = some.find(([, , own]) => 2 * within(own) <= ahead.length) ?? some[some.length - 1];
  return next ? { text: named(next[0], next[1]), seconds: next[2] } : null;
}
/** The ranges of what is not late: "due in over 7 days" and "due within 7 days"; `both`: also where one of them holds none, for lists beside this one. */
function aheadBands(ahead: Float64Array, days: boolean, both: boolean): AgeBand[] {
  if (!ahead.length) return [];
  const next = nextSpan(ahead, days);
  if (!next) return [{ from: -Infinity, to: LATE, label: NOT_DUE, ahead: true }];
  const later = { from: -Infinity, to: -next.seconds, label: `due in over ${next.text}`, ahead: true as const }, soon = { from: -next.seconds, to: LATE, label: `due within ${next.text}`, ahead: true as const };
  return both || ahead.some((seconds) => seconds < -next.seconds) ? [later, soon] : [soon];
}
/** "1 to 30 days over" of "up to 30 days", "more than 90 days over" of "over 90 days"; of dates with a time of day what is an hour over is "up to 30 days over". */
const overDue = (label: string, days: boolean): string => `${label.startsWith("over ") ? `more than ${label.slice(5)}` : !days ? label : label === "up to 1 day" ? "1 day" : label.replace(/^up to (?=\d+ days$)/, "1 to ")} over`;
/** How a ledger counts what is owed. */
const LEDGER: readonly (typeof ENDS)[number][] = [{ unit: DAY, ends: [30, 60, 90] }];
/** The ranges for how far cases are past their day: those not due yet, and the others as a ledger has them, or where all are (or most) of other lengths by what tells them apart best. */
export function dueBands({ past, days }: Pick<DueAges, "past" | "days">, both = false): AgeBand[] {
  const late = past.filter((seconds) => seconds > 0), far = late.reduce((sum, seconds) => sum + Number(seconds > 90 * DAY), 0), asLedger = days && 2 * far < late.length && late.some((seconds) => seconds > 60 * DAY);
  const over = ageBands(late, asLedger ? LEDGER : days ? ENDS.filter(({ unit }) => unit === DAY) : ENDS);
  return [...aheadBands(past.filter((seconds) => seconds <= 0), days, both), ...over.map((band, at) => ({ ...band, from: at ? band.from : LATE, label: overDue(band.label, days) }))];
}

/** What an age counts from: the case's first step, its last one, or (round LM-C360) the day it was due ("due:case:Due date"). */
export type AgeFrom = "began" | "touched" | `due:${string}`;
/** The name of the column with that day. */
const dueLabel = (from: AgeFrom): string | null => from === "began" || from === "touched" ? null : from.slice(from.indexOf(":", 4) + 1);
/** "that began 31 to 60 days before", "without a step for over 60 days", "31 to 60 days past their “Due date”", "whose “Due date” is within the next 7 days". */
export function ageWords(from: AgeFrom, label: string): string {
  const due = dueLabel(from);
  if (due !== null && label.startsWith("due within ")) return `whose “${due}” is within the next ${label.slice(11)}`;
  if (due !== null && label.startsWith("due in over ")) return `whose “${due}” is over ${label.slice(12)} ahead`;
  return due === null ? from === "began" ? `that began ${label} before the log ends` : `without a step for ${label}` : label === NOT_DUE ? `whose “${due}” is still ahead` : `${label.replace(/ ?over$/, "")} past their “${due}”`.trimStart();
}

/** The open cases of a log, and how old each is when it ends. */
export interface OpenAges {
  /** Their places in the table. */
  cases: readonly number[];
  /** The step each stands at, by its place in the log's steps. */
  steps: Int32Array;
  /** Seconds from the first step, and from the last one, to the log's end. */
  began: Float64Array;
  touched: Float64Array;
  /** Round LM-C360: and from the days they are due by, those named as such first. */
  due?: readonly DueAges[];
}
/** How far the open cases are past a day of theirs. */
export interface DueAges {
  from: `due:${string}`;
  label: string;
  /** Seconds from that day to the log's end, 0 or less while it is ahead; NaN without one, and where what was due is done. Of days alone they are counted as one counts them: what was due yesterday is a day over, what is due tomorrow a day ahead. */
  past: Float64Array;
  days: boolean;
  /** The column's name says that it is a deadline, and most of the open cases have one: what they are read by before anything else. */
  main: boolean;
  /** Cases past it, those it is still ahead of, those without one, and those that have done what was due by then. */
  over: number; ahead: number; none: number; done: number;
}
/** Seconds each open case is old, counted from there. */
export const agesFrom = (ages: OpenAges, from: AgeFrom): Float64Array => from === "began" ? ages.began : from === "touched" ? ages.touched : ages.due?.find((due) => due.from === from)?.past ?? ages.began;
/** The days some of them are past, or (round LM-C361) that tell apart what is due soon from what is due later. */
export const daysPassed = ({ due = [] }: OpenAges): DueAges[] => due.filter(({ over, main }) => over > 0 || main);
/** The ranges for it. */
export function bandsFrom(ages: OpenAges, from: AgeFrom): AgeBand[] { const due = ages.due?.find((own) => own.from === from); return due ? dueBands(due) : ageBands(agesFrom(ages, from)); }
/** What the open cases are read by before anything is picked: the day they are due by, or how long ago they began. */
export const firstFrom = (ages: OpenAges): AgeFrom => ages.due?.find(({ main }) => main)?.from ?? "began";
/** How many of the open cases must have the day, and of those with one it must come after the first step; so many of a step's times in the first part of the way there are not what was due. */
const MOST_HAVE = 0.5, AFTER_IT = 0.8, AT_THE_START = 0.1;

/** When something was done to it, no day it is due by: "Letzte Mahnung am", "Last reminder". */
const LAST_TIME = /^(?:last|latest|previous|letzte[rs]?|derni[eè]re?|[uú]ltim[oa]|laatste)\b/iu;
/** Cases that are over, for what most of them did to say anything. */
const FEWEST_OVER = 20;
/** The step a day is for where that is not the end of the case, as overdue.ts finds it: a burial's "Frist" is kept though its bill is paid months later. */
function* stepDueSlices(date: CaseDate, table: Pick<FlatCases, "names" | "offsets" | "ends" | "steps">, open: readonly number[]): Slices<string | null> {
  if (!date.named) return null;
  const named = stepOfDate(date, table);
  if (named !== null) return named;
  const { offsets, ends } = table, size = offsets.length - 1, still = new Uint8Array(size);
  let later = 0, sooner = 0;
  for (const index of open) still[index] = 1;
  yield* inChunks(size, (from, to) => { for (let index = from; index < to; index++) {
    if (still[index] || Number.isNaN(date.at[index])) continue;
    let last = -Infinity;
    for (let place = offsets[index]; place < offsets[index + 1]; place++) if (ends[place] > last) last = ends[place];
    if (last > date.at[index]) later++; else sooner++;
  } });
  return later > sooner && later + sooner >= FEWEST_OVER ? stepBeforeDate(date, table) : null;
}
/** How far these cases are past each day the log names for them; `clock`: of the log. */
function* dueAgeSlices({ names, offsets, ends, steps, dates }: Pick<FlatCases, "names" | "offsets" | "ends" | "steps" | "dates">, cases: readonly number[], began: Float64Array, end: number, clock: LogClock): Slices<DueAges[]> {
  const found: DueAges[] = [], today = Math.floor(clockWall(clock, end).getTime() / (DAY * 1000));
  for (const [id, date] of dates ?? []) {
    const { label, at, named, begins, days, each } = date;
    if (begins || each || label === SEEN_UNTIL || LAST_TIME.test(label)) continue;
    const like = stepsNamedLike(label, names), step = yield* stepDueSlices(date, { names, offsets, ends, steps }, cases), fulfils = like || step !== null ? names.map((name, own) => Boolean(like?.[own]) || name === step) : undefined, early = new Uint32Array(names.length), times = new Uint32Array(names.length);
    let dated = 0, after = 0;
    yield* inChunks(cases.length, (from, to) => { for (let place = from; place < to; place++) {
      const index = cases[place], first = end - 1000 * began[place];
      if (Number.isNaN(at[index])) continue;
      dated++;
      if (at[index] > first) after++;
      if (fulfils) for (let event = offsets[index]; event < offsets[index + 1]; event++) if (fulfils[steps[event]] && !Number.isNaN(ends[event])) { times[steps[event]]++; if (ends[event] - first <= AT_THE_START * (at[index] - first)) early[steps[event]]++; }
    } });
    if (!dated || after < AFTER_IT * dated) continue;
    // "Invoice due date" is not kept by "Invoice sent".
    fulfils?.forEach((own, step) => { if (own && 2 * early[step] > times[step]) fulfils[step] = false; });
    const past = new Float64Array(cases.length).fill(NaN);
    let over = 0, ahead = 0, done = 0;
    yield* inChunks(cases.length, (from, to) => { for (let place = from; place < to; place++) {
      const index = cases[place], time = at[index];
      if (Number.isNaN(time)) continue;
      let kept = false;
      if (fulfils) for (let event = offsets[index]; event < offsets[index + 1] && !kept; event++) kept = fulfils[steps[event]];
      if (kept) { done++; continue; }
      // By the days of the calendar where the log was written, also where the clocks were changed since.
      const gone = days ? DAY * (today - Math.floor(clockWall(clock, time).getTime() / (DAY * 1000))) : (end - time) / 1000;
      if (time >= end) { past[place] = Math.min(0, gone); ahead++; } else { past[place] = days ? Math.max(DAY, gone) : gone; over++; }
    } });
    // A day nobody named as a deadline and that lies behind all of them ("Letzte Mahnung am") is when something was done.
    if (named || ahead) found.push({ from: `due:${id}`, label, past, days, main: named && over + ahead >= MOST_HAVE * cases.length && (over > 0 || dueBands({ past, days }).length > 1), over, ahead, none: cases.length - dated, done });
  }
  return found.sort((a, b) => Number(b.main) - Number(a.main));
}

/** Of a list of invoices that does not say which are paid: how many are past their day. */
export interface UnsaidDue { label: string; over: number; cases: number; }
/** Round LM-C360: where each case is one step and has a day it is due by, only its people know whether the file holds the open ones alone. */
export function* unsaidDueSlices(table: Pick<FlatCases, "names" | "offsets" | "ends" | "steps" | "dates">, end: number, clock: LogClock): Slices<UnsaidDue | null> {
  const size = table.offsets.length - 1;
  if (size < FEWEST_OPEN || table.ends.length !== size || !table.dates?.size) return null;
  const main = (yield* openAgeSlices(table, Array.from({ length: size }, (_, index) => index), end, clock)).due?.find((due) => due.main);
  return main?.over ? { label: main.label, over: main.over, cases: size } : null;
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
export function* openAgeSlices(table: Pick<FlatCases, "offsets" | "ends" | "steps"> & Partial<Pick<FlatCases, "names" | "dates">>, open: readonly number[], end: number, /** The log's, for the days they are due by. */ clock?: LogClock): Slices<OpenAges> {
  const { offsets, ends, steps, names, dates } = table, cases: number[] = [], stands: number[] = [], began: number[] = [], touched: number[] = [];
  yield* inChunks(open.length, (from, to) => { for (let at = from; at < to; at++) {
    const index = open[at];
    let first = Infinity, last = -1;
    for (let place = offsets[index]; place < offsets[index + 1]; place++) if (!Number.isNaN(ends[place])) { if (ends[place] < first) first = ends[place]; if (last < 0 || ends[place] >= ends[last]) last = place; }
    if (last < 0) continue;
    cases.push(index); stands.push(steps[last]); began.push(Math.max(0, end - first) / 1000); touched.push(Math.max(0, end - ends[last]) / 1000);
  } });
  const since = Float64Array.from(began), due = clock && names && dates?.size ? yield* dueAgeSlices({ names, offsets, ends, steps, dates }, cases, since, end, clock) : [];
  return { cases, steps: Int32Array.from(stands), began: since, touched: Float64Array.from(touched), ...(due.length ? { due } : {}) };
}

/** A row of the table: how many of its cases are in each range, by their places in the log's table. */
export interface AgeRow { name: string; /** The cases have no value there. */ none?: true; bands: number[][]; cases: number; /** What those of each range are worth, where an amount is added up. */ worth?: number[]; }
export interface AgeTable { bands: readonly AgeBand[]; rows: AgeRow[]; all: AgeRow; /** Round LM-C361: of each range the cases below nothing, such as credit notes, and what they take off; where an amount is added up. */ below?: { cases: number; worth: number }[]; }

/** The open cases counted by age, a row for each name; `nameOf`: of the case at a place of `ages.cases`, null for none. */
export function* ageTableSlices(ages: OpenAges, from: AgeFrom, bands: readonly AgeBand[], nameOf: (at: number) => string | null, worth: ArrayLike<number> | null = null): Slices<AgeTable> {
  const rows = new Map<string | null, AgeRow>(), make = (name: string, none = false): AgeRow => ({ name, ...(none ? { none: true as const } : {}), bands: bands.map(() => []), cases: 0, ...(worth ? { worth: bands.map(() => 0) } : {}) }), all = make("All"), below = bands.map(() => ({ cases: 0, worth: 0 })), seconds = agesFrom(ages, from);
  yield* inChunks(ages.cases.length, (lower, upper) => { for (let at = lower; at < upper; at++) {
    const band = bandOf(seconds[at], bands), name = nameOf(at), index = ages.cases[at];
    if (band < 0) continue;
    let row = rows.get(name);
    if (!row) rows.set(name, row = name === null ? make("(none given)", true) : make(name));
    for (const own of [row, all]) { own.bands[band].push(index); own.cases++; if (worth && !Number.isNaN(worth[index])) own.worth![band] += worth[index]; }
    if (worth && worth[index] < 0) { below[band].cases++; below[band].worth += worth[index]; }
  } });
  return { bands, rows: [...rows.values()].sort((a, b) => Number(a.none ?? false) - Number(b.none ?? false) || b.cases - a.cases || a.name.localeCompare(b.name, "en", { numeric: true })), all, ...(below.some(({ cases }) => cases) ? { below } : {}) };
}

/** Cases of one kind far more of which are old (or, round LM-C360, past their day) than of the others. */
export interface OlderKind { from: AgeFrom; column: string; value: string; /** Older than this; its label "over 30 days", or "" for all that are past their day. */ band: AgeBand; cases: number; old: number; others: number; othersOld: number; /** The old ones, by their places in the table. */ which: number[]; }
/** Cases on either side, how much larger the share of old ones must be, lines told, and values of a column looked at. */
const FEWEST = 10, MORE = 0.2, TOLD = 2, MOST_VALUES = 60;

/** Round LM-C360: what comes of a case that is not done in time ("Mahnstufe", "Reminders sent", "Status"): no reason for it. */
const AFTER_DUE = /mahn|remind|dunning|collection|overdue|past due|escalat|eskal|inkasso|relance|recordatorio|sollecit|aanmaning|påmin|rykker|purring/iu;
export const comesOfIt = (label: string): boolean => AFTER_DUE.test(label) || namesHowItStands(label) || saysInTime(label) || saysDelay(label) || saysOutcome(label);
/** Of no range: a case without that day. */
const NO_BAND = 255;

/** Whose open cases are older than the others', or further past their day: a supplier's, a team's. The plainest first. */
export function* olderKindSlices({ columns, people }: Pick<FlatCases, "columns" | "people">, ages: OpenAges, bands: readonly AgeBand[], from: AgeFrom = "began"): Slices<OlderKind[]> {
  const due = dueLabel(from) !== null, late = bands.filter(({ ahead }) => ahead).length, size = ages.cases.length, kinds = kindColumns(columns, people?.names ?? []).filter(({ label, tells, late, values }) => tells && !late && values.length <= MOST_VALUES && !(due && comesOfIt(label)));
  const band = Uint8Array.from(agesFrom(ages, from), (seconds) => Number.isNaN(seconds) ? NO_BAND : Math.max(0, bandOf(seconds, bands)));
  const looked: { kind: number; value: number; cut: number; own: [cases: number, old: number]; rest: [cases: number, old: number] }[] = [];
  for (const [kind, { values, of }] of kinds.entries()) {
    const held = new Uint32Array(values.length * bands.length), all = new Uint32Array(bands.length);
    for (let at = 0; at < size; at++) { const value = of[ages.cases[at]]; if (value !== NO_VALUE && band[at] !== NO_BAND) { held[value * bands.length + band[at]]++; all[band[at]]++; } }
    yield;
    const sum = (counts: Uint32Array) => counts.reduce((one, other) => one + other, 0), every = sum(all);
    for (let value = 0; value < values.length; value++) {
      if (saysNothing(values[value])) continue;
      const own = held.subarray(value * bands.length, (value + 1) * bands.length), cases = sum(own), others = every - cases;
      if (cases >= FEWEST && others >= FEWEST) for (let cut = Math.max(1, late); cut < bands.length; cut++) { const old = sum(own.subarray(cut)); looked.push({ kind, value, cut, own: [cases, old], rest: [others, sum(all.subarray(cut)) - old] }); }
    }
  }
  const errors = errorsAmong(looked.length), gap = ({ own, rest }: (typeof looked)[number]) => own[1] / own[0] - rest[1] / rest[0], weight = (item: (typeof looked)[number]) => gap(item) * Math.sqrt(item.own[0] * item.rest[0] / (item.own[0] + item.rest[0]));
  const clear = looked.filter((item) => gap(item) >= MORE && beyondLuck(item.own[1], item.own[0], item.rest[1], item.rest[0], errors)).sort((a, b) => weight(b) - weight(a));
  const told: OlderKind[] = [], held: Set<number>[] = [];
  for (const { kind, value, cut, own, rest } of clear) {
    if (told.length === TOLD) break;
    const { label, values, of } = kinds[kind], which = ages.cases.filter((index, at) => of[index] === value && band[at] !== NO_BAND && band[at] >= cut);
    // A supplier, its country and its currency hold the same cases.
    if (held.some((other) => 2 * which.filter((index) => other.has(index)).length > which.length)) continue;
    held.push(new Set(which));
    told.push({ from, column: label, value: values[value], band: { from: bands[cut].from, to: Infinity, label: overLabel(bands[cut - 1]) }, cases: own[0], old: own[1], others: rest[0], othersOld: rest[1], which });
    yield;
  }
  return told;
}
/** "over 30 days" of "8 to 30 days"; "" of what is not due yet. */
const overLabel = ({ label, ahead }: AgeBand): string => ahead ? "" : `over ${label.replace(/ over$/, "").replace(/^(?:up to|under) |^.* to /, "")}`;

/** "62% of the 95 open cases with Supplier “Nordlicht AG” began over 30 days before the log ends, 21% of the 627 others."; "58% ... with Customer “Celik Bau” are past their “Due date”, 30% of ...". */
export const olderText = ({ from, column, value, band, cases, old, others, othersOld }: OlderKind): ComparisonText[] =>
  [{ b: `${old === cases ? "All" : shareText(old, cases)} of the ${count(cases)}` }, ` open cases with ${column} `, { b: `“${value}”` }, ` ${dueLabel(from) === null ? `began ${band.label} before the log ends` : `are ${ageWords(from, band.label)}`}, ${othersOld ? shareText(othersOld, others) : "none"} of the ${count(others)} others.`];
/** The old ones, as a filter names them. */
export const olderCases = ({ from, column, value, band }: OlderKind): string => `open cases with ${column} “${value}” ${ageWords(from, band.label)}`;

const count = (value: number) => value.toLocaleString("en-US");

/** So many days over are told of beside all that are. */
const LONG_OVER = 30 * DAY;
/** Some of the open cases, by their places in the table, and what they are worth. */
export interface DueCases { which: number[]; worth: number | null; }
/** How many open cases are past the day they are due by, and (round LM-C361) how many are due next, and what they are worth. */
export interface PastDue { due: DueAges; /** All past it, and those by far. */ late: DueCases; far: { label: string; cases: number } | null; /** Due "within the next 7 days", where others are due later. */ soon: DueCases & { span: string } | null; worth: { label: string; all: number } | null; /** Those past it that are below nothing. */ credits: { cases: number; worth: number } | null; }
/** Of the cases that have the day; null where the ages are not counted from one. */
export function pastDue(ages: OpenAges, from: AgeFrom, { bands, all, below }: AgeTable, amount: string | null): PastDue | null {
  const due = ages.due?.find((own) => own.from === from);
  if (!due) return null;
  const first = bands.filter(({ ahead }) => ahead).length, sum = (own: readonly number[]) => own.reduce((one, other) => one + other, 0), told = amount !== null && all.worth !== undefined && amountKind(amount) === 2 && sum(all.worth) > 0;
  const held = (from: number, to?: number): DueCases => ({ which: all.bands.slice(from, to).flat().sort((a, b) => a - b), worth: told ? sum(all.worth!.slice(from, to)) : null }), next = first ? /^due within (.+)$/.exec(bands[first - 1].label) : null, soon = next && held(first - 1, first);
  // "23 of them by over 30 days", else by whatever range is the next one.
  const cut = bands.findIndex((band, at) => at > first && band.from >= LONG_OVER), far = cut > 0 ? cut : first + 1, cases = sum(all.bands.slice(far).map((own) => own.length));
  return { due, late: held(first), far: far < bands.length && cases > 0 ? { label: overLabel(bands[far - 1]), cases } : null, soon: soon?.which.length ? { ...soon, span: next![1] } : null, worth: told ? { label: amount, all: sum(all.worth!) } : null, credits: told && below?.slice(first).some((own) => own.cases) ? { cases: sum(below.slice(first).map((own) => own.cases)), worth: sum(below.slice(first).map((own) => own.worth)) } : null };
}
/** "120 of the 420 open cases are past their “Due date”, 23 of them by over 30 days: 253,171 of the 800,036 in “Amount (EUR)”." */
export function pastDueText({ due: { label, over, ahead }, late, far, worth }: PastDue): ComparisonText[] {
  if (!over) return [{ b: ahead === 1 ? "The one open case" : `None of the ${count(ahead)} open cases` }, ` is ${ahead === 1 ? "not " : ""}past its “${label}” yet.`];
  const one = over === 1, by = !far ? "" : one ? ` by ${far.label}` : `, ${far.cases === over ? "all" : count(far.cases)} of them by ${far.label}`;
  return [{ b: `${ahead ? `${count(over)} of the ${count(over + ahead)} open cases` : one ? "The one open case" : `All ${count(over)} open cases`}` }, ` ${one ? "is" : "are"} past ${one ? "its" : "their"} “${label}”${by}${worth && ahead ? `: ${amountText(late.worth!)} of the ${amountText(worth.all)} in “${worth.label}”` : ""}.`];
}
/** Round LM-C361: "39 of those past it are below zero, such as credit notes and payments on account: −66,838, which is taken off here."; "" where none is. */
export const creditsText = ({ credits, due: { over } }: PastDue): string => credits && credits.cases < over ? `${count(credits.cases)} of those past it ${credits.cases === 1 ? "is" : "are"} below zero, such as credit notes and payments on account: −${amountText(-credits.worth)}, which is taken off here.` : "";
export const pastDueCases = ({ due: { label } }: PastDue): string => `open cases past their “${label}”`;
/** Round LM-C361: "57 more are due within the next 7 days: 90,112 in “Amount (EUR)”."; null where nothing is. `alone`: not behind how many are past it, so that it names the day itself. */
export function dueSoonText({ due: { label, over, ahead }, soon, worth }: PastDue, alone = false): ComparisonText[] | null {
  if (!soon) return null;
  const cases = soon.which.length, all = cases === ahead;
  if (alone) return [{ b: `${cases === over + ahead ? "All" : count(cases)} of the ${count(over + ahead)} open cases`.replace("All of the", "All") }, ` ${cases === 1 ? "is" : "are"} due by ${cases === 1 ? "its" : "their"} “${label}” within the next ${soon.span}${worth ? `: ${amountText(soon.worth!)} of the ${amountText(worth.all)} in “${worth.label}”` : ""}.`];
  return [{ b: `${all && cases > 1 ? `${over ? "The" : "All"} ${count(cases)}${over ? " others" : ""}` : `${count(cases)}${over ? " more" : ""}`}` }, ` ${cases === 1 ? "is" : "are"} due within the next ${soon.span}${worth ? `: ${amountText(soon.worth!)} in “${worth.label}”` : ""}.`];
}
export const dueSoonCases = ({ due: { from }, soon }: PastDue): string => `open cases ${ageWords(from, `due within ${soon!.span}`)}`;
/** Cases that are in none of the ranges, and why: "12 more have no “Due date”." */
export function outsideDue({ label, none, done }: DueAges): string {
  const said = (cases: number, what: string, more: boolean) => cases ? [`${count(cases)}${more ? " more" : ""} ${cases === 1 ? "has" : "have"} ${what}`] : [], parts = [...said(none, `no “${label}”`, true), ...said(done, "done what is due by then", !none)];
  return parts.length ? `${parts.join(", and ")}.` : "";
}
/** What a table of ages counts by. */
export const ageAbout = (from: AgeFrom): string => { const due = dueLabel(from); return due === null ? `By the days from their ${from === "began" ? "first" : "last"} step to the log's end, on the calendar.` : `By the days from their “${due}” to the log's end, on the calendar.`; };

export const AGE_PART = "How old the open cases are";
/** For the workbook: a row a name, a column a range; what they are worth below. */
export function ageSheet({ bands, rows, all }: AgeTable, by: string, from: AgeFrom, amount: string | null, name = AGE_PART): SheetTable {
  return {
    name, about: ageAbout(from),
    columns: [{ header: by }, ...bands.map(({ label }) => ({ header: label, kind: "count" as const })), { header: "All", kind: "count" as const }, ...(amount ? [...bands.map(({ label }) => ({ header: `${amount}, ${label}` })), { header: `${amount}, all` }] : [])],
    rows: [...rows, ...(rows.length > 1 ? [all] : [])].map((row) => [row.name, ...row.bands.map((cases) => cases.length), row.cases, ...(amount && row.worth ? [...row.worth.map(amountCell), amountCell(row.worth.reduce((sum, own) => sum + own, 0))] : [])]),
  };
}

/** Something the open cases can be told apart by in the table of their ages. */
export interface AgeBy { id: string; label: string; /** What the step or column is called at the head of the rows. */ head: string; /** Round LM-C362: it says whose they are. */ party?: true; }
export const BY_STEP = "stands", BY_LAST = "last";
/** Open cases whose rows are read to see which further columns tell them apart; the part of them that may have a value of their own, in a column of names. */
const SAMPLED = 300, OWN = 0.5, A_DAY = /^\d{4}-\d\d-\d\d|^\d{1,2}[./]\d{1,2}[./]\d{2,4}|^\d{1,2}[ -]\p{L}{3,9}\.?[ -]\d{2,4}$|^\p{L}{3,9}\.? \d{1,2}, \d{4}$/u, A_NUMBER = /^[-+]?[\d.,\s]+$/;

/** The step they stand at, the log's columns, and who did their last step. Columns of many values (customers, suppliers) are asked of the rows of some open cases. */
export function* ageChoiceSlices(table: Pick<FlatCases, "names" | "columns" | "people">, traces: readonly Trace[], ages: OpenAges): Slices<AgeBy[]> {
  const size = ages.cases.length, several = (of: (at: number) => unknown) => { let first: unknown; for (let at = 0; at < size; at++) { const own = of(at); if (own === null) continue; if (first === undefined) first = own; else if (own !== first) return true; } return false; };
  const kinds = new Set(kindColumns(table.columns, table.people?.names ?? [])), says = (values: readonly string[]) => values.map((value) => table.names.indexOf(value)), known = [...table.columns ?? []].filter(([, { of, values }]) => { const steps = says(values); return !steps.some((step) => step >= 0) || ages.cases.some((index, at) => of[index] === NO_VALUE || steps[of[index]] !== ages.steps[at]); }).filter(([, { of, values }]) => several((at) => of[ages.cases[at]] === NO_VALUE ? null : of[ages.cases[at]]) && !values.every((value) => A_DAY.test(value))), labels = new Set([...table.columns?.values() ?? []].map(({ label }) => label));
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
  const one = yield* perCaseKeySlices(traces), nameOf = (id: string) => id.slice(id.indexOf(":") + 1), coded = (values: Iterable<string>) => [...values].every((value) => A_NUMBER.test(value)), named = (label: string, values: Iterable<string>) => isParty(label) && !coded(values);
  // Round LM-C362: whose they are comes first, by name or, where no column has names, by number ("Customer" 10034); what kind of document it is ("Document Type": RV, DZ) says less than any other column.
  const byName = known.some(([, { label, values }]) => named(label, values)) || [...filled.values()].some(({ id, values }) => named(nameOf(id), values)), party = (label: string, values: Iterable<string>) => isParty(label) && (!byName || !coded(values));
  const names = [...filled.values()].filter(({ id, cases, values }) => (id.startsWith("case:") ? id !== "case:concept:name" : one.has(id.slice(6))) && values.size > 1 && values.size <= OWN * cases && ![...values].every((value) => A_DAY.test(value) || A_NUMBER.test(value) && !party(nameOf(id), values)));
  // Who it is by name before the number they have in the ledger ("Konto").
  const last = ([, column]: typeof known[number]) => party(column.label, column.values) ? 0 : coded(column.values) ? 4 : kindOfItem(column.label) ? 3 : kinds.has(column) ? 1 : 2;
  const listed = [...known].sort((a, b) => last(a) - last(b)), by = (id: string, label: string, whose: boolean): AgeBy => ({ id, label, head: label, ...(whose ? { party: true as const } : {}) }), columns = listed.map((column) => by(column[0], column[1].label, last(column) === 0)), many = names.map(({ id, values }) => by(id, nameOf(id), party(nameOf(id), values))), whose = many.filter((own) => own.party);
  // A column of many names stands behind those of few, but for the customers where no other says whose they are.
  const wide = many.filter((own) => !own.party);
  if (whose.length) columns.splice(listed.filter((column) => last(column) === 0).length, 0, ...whose);
  const hands = lastBy(table as FlatCases, ages);
  // Of a list of invoices that all stand at one step the customers tell more.
  const step = { id: BY_STEP, label: "the step they are at", head: "Step they are at" }, alike = new Set(ages.steps).size < 2 && columns.length + wide.length > 0;
  return [...(alike ? [] : [step]), ...columns, ...wide, ...(alike ? [step] : []), ...(several(hands) ? [{ id: BY_LAST, ...(ages.cases.some((index) => severalHands(table as FlatCases, index)) ? { label: "who did their last step", head: "Who did the last step" } : { label: "person", head: "Person" }) }] : [])];
}

/** Whether a case had several people. */
export function severalHands({ people, offsets }: Pick<FlatCases, "people" | "offsets">, index: number): boolean {
  let first = -1;
  for (let at = offsets[index]; at < offsets[index + 1]; at++) { const who = people!.of[at]; if (who < 0) continue; if (first < 0) first = who; else if (who !== first) return true; }
  return false;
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
export interface ReportAges { from: AgeFrom; /** Round LM-C360: how many are past the day they are due by. */ past: PastDue | null; steps: AgeTable; older: OlderKind[]; kind: { label: string; table: AgeTable } | null; before: number; /** Round LM-C362: what falls due when. */ plan: DuePlan | null; }
/** `open`: the unfinished cases, by their places; null where there are too few, or all of one age. */
export function* reportAgeSlices({ table, end }: Pick<LogCases, "table" | "end">, traces: readonly Trace[], open: readonly number[], amount: { label: string; values: ArrayLike<number> } | null, begunBefore?: readonly string[], clock?: LogClock): Slices<ReportAges | null> {
  const ages = open.length < FEWEST_OPEN ? null : yield* openAgeSlices(table, open, end, clock), from = ages ? firstFrom(ages) : "began", bands = ages && bandsFrom(ages, from);
  if (!ages || !bands || ages.cases.length < FEWEST_OPEN || bands.length < 2) return null;
  const counted = (id: string) => ageTableSlices(ages, from, bands, ageNames(id, table, traces, ages), amount?.values ?? null), older = yield* olderKindSlices(table, ages, bands, from), ids = new Set(from === "began" ? begunBefore : undefined);
  const by = older.length ? [...table.columns ?? []].find(([, { label }]) => label === older[0].column)?.[0] : undefined, steps = yield* counted(BY_STEP);
  // Round LM-C360: invoices that all stand at one step are read by customer.
  const other = by === undefined && steps.rows.length < 2 ? (yield* ageChoiceSlices(table, traces, ages)).find(({ id }) => id !== BY_STEP) : undefined, id = by ?? other?.id;
  const due = ages.due?.find((own) => own.from === from), adds = amount && amountKind(amount.label) === 2 ? amount : null, plan = due && clock ? yield* duePlanSlices(ages, due, end, clock, null, adds) : null;
  return { plan, from, past: pastDue(ages, from, steps, amount?.label ?? null), steps, older, kind: id !== undefined ? { label: other?.label ?? older[0].column, table: yield* counted(id) } : null, before: ids.size ? ages.cases.filter((index) => ids.has(table.ids[index])).length : 0 };
}
/** For the workbook. */
export const ageSheets = ({ from, steps, kind }: ReportAges, amount: string | null): SheetTable[] => [ageSheet(steps, "Step they are at", from, amount), ...(kind ? [ageSheet(kind.table, kind.label, from, amount, `Open cases by ${kind.label}`)] : [])];
/** Round LM-C362: what falls due when, whose it is and each case by itself, for the workbooks; counted only there, as the list is as long as the cases are many. */
export function* duePlanSheets({ plan, from }: ReportAges, { table, end }: Pick<LogCases, "table" | "end">, traces: readonly Trace[], open: readonly number[], amount: { label: string; values: ArrayLike<number> } | null, clock: LogClock): Slices<SheetTable[]> {
  const ages = plan && (yield* openAgeSlices(table, open, end, clock)), due = ages?.due?.find((own) => own.from === from);
  if (!plan || !ages || !due) return [];
  const choices = yield* ageChoiceSlices(table, traces, ages), { id, head } = choices.find((own) => own.party) ?? choices[0], nameOf = ageNames(id, table, traces, ages), told = new Set(ages.cases.map((_, at) => nameOf(at))).size > 1, worth = plan.amount ? amount?.values ?? null : null;
  yield;
  return [dueSheet(plan), ...(told ? [dueByNameSheet(plan, head, ages.cases, nameOf, worth)] : []), dueListSheet(plan, due, { ids: table.ids, cases: ages.cases, end, clock }, told ? head : null, nameOf, worth)];
}
/** "12 of them were already running when the log begins, and are older than it can tell." */
export const begunBeforeText = (before: number, cases: number): string => `${before === cases ? "All of them were" : before === 1 ? "One of them was" : `${count(before)} of them were`} already running when the log begins, and ${before === 1 && cases > 1 ? "is" : "are"} older than it can tell.`;
