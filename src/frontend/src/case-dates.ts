// Round LM-C70: the dates each case has beside its events (a due date, a
// promised delivery) as arrays beside the flat cases (flat-cases.ts), so cases
// are held to their own date as they are to a time ("finish within 5 days"):
// on Timing and Compare, per month and group, also for the cases a filter
// leaves out and for a log opened earlier.

import { agreedName, onQuarters, ON_QUARTERS, SELDOM_ON_QUARTERS } from "./agreed-times";
import { dateWall, dayFirstDates, deadlineName, expiryName, readsAsDate, startDateName, stepsNamedLike } from "./attribute-breakdown";
import { clockWall, parseInstant, wallToInstant, type LogClock } from "./log-clock";
import { readColumns } from "./event-codes";
import { cellAt, eventsIn, leanLog } from "./lean-cases";
import { plannedColumnName } from "./csv-column-guess";
import { closesDeal } from "./csv-deals";
import { SEEN_UNTIL } from "./step-durations";
import { inChunks, type Slices } from "./slices";
import { onlyOpen } from "./still-open";
import { ascending } from "./sorted";
import type { Trace } from "./types";

export interface CaseDate {
  /** The column's name ("Due date"). */
  label: string;
  /** When each case's date runs out (ms): the end of that day for a date alone; NaN without one. */
  at: Float64Array;
  /** Its name says that it is a deadline. */
  named: boolean;
  /** Round LM-C268: it says when the case, or a step, was to begin ("Scheduled start"): nothing cases are to be done by, but the step has a plan (on-plan.ts). */
  begins: boolean;
  /** Round LM-C71: its dates are days, without a time of day. */
  days: boolean;
  /** Round LM-C323: a time agreed beforehand, which its name does not say ("Appointment"): on the quarter of an hour, as nobody comes (agreed-times.ts). */
  agreed?: true;
  /** Round LM-C317: each row of a case has its own, as each approval has its due date: how far it lies ahead says how many rows the case has. */
  each?: true;
}

/** By "case:Due date" or "event:Due date", as the breakdowns name columns; those whose name says deadline first. */
export type CaseDates = ReadonlyMap<string, CaseDate>;

/** Cases read to find the columns that hold dates, spread over the log. */
const SAMPLED = 400;
/** A date that changes within more of the cases than this is one of their steps ("Planned end" of each). */
const MOVED = 0.4;
/** Round LM-C317: and within so many of those that have it on several rows, and in how many at least, each row has its own. */
const EACH_ITS_OWN = 0.9, SEVERAL = 10;
/** So many different ones are kept, however often they come back. */
const MANY_DATES = 20_000;
/** Round LM-C301: when a record was last touched ("Last Modified Date") is nothing cases are to be done by, though it lies ahead of all of them. */
const TOUCHED = /(?:^|[^a-z])(?:last[ _-]?)?(?:modified|updated|changed|edited|touched|exported|synced|modification|geändert|aktualisiert|änderung|modifié|mise à jour|modificado|actualizado|gewijzigd|bijgewerkt)(?:[^a-z]|$)/i;
/** The part of the cases with a date it is their last step's for, by a column with times within a minute, and how many must have one. */
const ITS_END = 0.98, FEWEST_ENDED = 20;
const ZONED = /\d:\d\d.*(?:Z|[+-]\d\d:?\d\d)$/;

const filled = (value: string | null | undefined): value is string => value !== null && value !== undefined && value !== "";

/**
 * The columns that hold one date a case that lies ahead of it: named as a deadline, or neither when the case began nor
 * mostly before that. A date put off counts as it was at the case's last row that has one.
 */
export function* caseDateSlices(traces: readonly Trace[], clock: LogClock, firsts: ArrayLike<number>, /** When each case's last step was done. */ lasts?: ArrayLike<number>): Slices<CaseDates> {
  const size = traces.length, seen = new Map<string, { level: "case" | "event"; key: string; filled: number; dates: number }>();
  const see = (level: "case" | "event", key: string, value: string | null | undefined) => {
    if (!filled(value)) return;
    const id = `${level}:${key}`;
    let column = seen.get(id);
    if (!column) seen.set(id, column = { level, key, filled: 0, dates: 0 });
    column.filled++;
    if (readsAsDate(value)) column.dates++;
  };
  const step = Math.max(1, Math.floor(size / SAMPLED));
  for (let index = 0; index < size; index += step) {
    const { attributes, events } = traces[index];
    if (attributes) for (const key in attributes) see("case", key, attributes[key]);
    const last = events[events.length - 1]?.attributes;
    if (last) for (const key in last) see("event", key, last[key]);
  }
  const found = new Map<string, CaseDate>();
  for (const [id, { level, key, filled: cells, dates }] of seen) {
    if (key === SEEN_UNTIL) continue;
    const begins = startDateName(key) && plannedColumnName(key), named = !begins && (deadlineName(key) || onlyOpen() && closesDeal(key));
    if (dates < 0.9 * cells || (!named && !begins && (startDateName(key) || TOUCHED.test(key)))) continue;
    yield;
    const texts: (string | null)[] = new Array(size).fill(null);
    let dated = 0, moved = 0, several = 0;
    // Round NT: a column with one value through each case as it was read, and a big log's events without making them.
    const byCase = level === "event" ? readColumns(traces)?.byCase.get(key) : undefined, lean = leanLog(traces);
    const cell = (index: number, at: number) => lean ? lean.cellAt(lean.reader.starts[index] + at, key) : cellAt(traces[index].events[at], key);
    yield* inChunks(size, (from, to) => {
      for (let index = from; index < to; index++) {
        let text: string | null = null, again = false;
        if (level === "case") text = traces[index].attributes?.[key] ?? null;
        else if (byCase) text = byCase[index];
        else for (let at = eventsIn(traces[index]) - 1; at >= 0; at--) {
          const value = cell(index, at);
          if (!filled(value)) continue;
          if (text === null) text = value; else { again = true; if (text !== value) { moved++; break; } }
        }
        if (again) several++;
        if (filled(text)) { texts[index] = text; dated++; }
      }
    });
    if (!dated || moved > MOVED * dated) continue;
    const dayFirst = dayFirstDates(texts), read = new Map<string, number>(), at = new Float64Array(size).fill(NaN);
    let before = 0, known = 0, days = true, kept = true;
    yield* inChunks(size, (from, to) => {
      for (let index = from; index < to; index++) {
        const text = texts[index];
        if (text === null) continue;
        let time = kept ? read.get(text) : undefined;
        if (time === undefined) {
          time = dateInstant(text, dayFirst, clock);
          if (days && !Number.isNaN(time) && !endOfDay(clock, time)) days = false;
          if (kept) read.set(text, time);
          // Round OT: times to the second hardly come back: looking 400,000 of them up took four times as long as reading them.
          if (read.size === MANY_DATES) kept = 2 * read.size <= known;
        }
        if (Number.isNaN(time)) continue;
        at[index] = time; known++;
        if (time < firsts[index]) before++;
      }
    });
    // Round LM-C301: a deal's "Close Date" is when it was won or lost, which nobody knew before: "“Contract sent” waits for the “Close Date” of each case".
    if (lasts && !named && !begins && known >= FEWEST_ENDED && (yield* itsLastStep(at, firsts, lasts, days, clock)) >= ITS_END * known) continue;
    const expires = lasts !== undefined && !named && !begins && expiryName(key) && (yield* runsOutOnCases(at, firsts, lasts));
    // A birth date or the day a contract began is nothing cases are to be done by.
    const agreed = !begins && !named && !days && agreedName(key) && onQuarters(at) >= ON_QUARTERS && !(onQuarters(Array.from(firsts)) >= SELDOM_ON_QUARTERS);
    if (known && (begins || agreed || 2 * before <= known)) found.set(id, { label: key, at, named: named || expires, begins, days, ...(agreed ? { agreed: true as const } : {}), ...(several >= SEVERAL && moved >= EACH_ITS_OWN * several ? { each: true as const } : {}) });
  }
  return new Map([...found].sort(([, a], [, b]) => Number(b.named) - Number(a.named)));
}

/** Round LM-C305: how many times as long as cases take their dates may typically lie ahead, and the part of the cases over by then, and after it. */
const FAR_OFF = 4, MOSTLY_KEPT = 0.6, SOME_MISSED = 0.02;
/**
 * Round LM-C305: whether the cases are to be over by a day something runs out on: a loan is paid out before its "Lock Expiration", and that a
 * quarter of the brokers' come after it was said nowhere. A card's or a policy's own last day lies years off, or anywhere: nothing cases are held to.
 */
function* runsOutOnCases(at: Float64Array, firsts: ArrayLike<number>, lasts: ArrayLike<number>): Slices<boolean> {
  const ahead: number[] = [], took: number[] = [];
  let kept = 0, missed = 0;
  yield* inChunks(at.length, (from, to) => { for (let index = from; index < to; index++) if (!Number.isNaN(at[index]) && lasts[index] > firsts[index]) { ahead.push(at[index] - firsts[index]); took.push(lasts[index] - firsts[index]); if (lasts[index] <= at[index]) kept++; else missed++; } });
  if (ahead.length < FEWEST_ENDED || kept < MOSTLY_KEPT * ahead.length || missed < SOME_MISSED * ahead.length) return false;
  const sorted = ascending(ahead), typical = sorted[sorted.length >> 1];
  // The days lie about as far ahead of each case, as they are set by when it began.
  return sorted[Math.floor(0.1 * sorted.length)] >= typical / 3 && typical <= FAR_OFF * ascending(took)[took.length >> 1];
}

/** How many cases have the time of their last step in a column; of days alone only cases that took more than one say so, and all count where most do. */
function* itsLastStep(at: Float64Array, firsts: ArrayLike<number>, lasts: ArrayLike<number>, days: boolean, clock: LogClock): Slices<number> {
  const dayOf = (time: number) => Math.floor(clockWall(clock, time).getTime() / 86_400_000);
  let same = 0, longer = 0;
  yield* inChunks(at.length, (from, to) => {
    for (let index = from; index < to; index++) {
      if (Number.isNaN(at[index]) || Number.isNaN(lasts[index])) continue;
      if (!days) { if (Math.abs(at[index] - lasts[index]) < 60_000) same++; continue; }
      const day = dayOf(at[index]);
      if (day === dayOf(lasts[index])) { same++; if (dayOf(firsts[index]) !== day) longer++; }
    }
  });
  return days && 2 * longer < same ? 0 : same;
}

/** Whether a moment is the last millisecond of a day where the log was written, as a date alone is read. */
export const endOfDay = (clock: LogClock, time: number) => (clockWall(clock, time).getTime() + 1) % 86_400_000 === 0;

/** When a written date runs out (ms), NaN for none or one that stands for none ("9999-12-31"). */
export function dateInstant(text: string, dayFirst: boolean, clock: LogClock): number {
  const wall = dateWall(text, dayFirst);
  if (wall === null) return NaN;
  // A date alone is the end of its day where the log was written; a time with its own offset is that moment.
  const instant = (wall + 1) % 86_400_000 !== 0 && ZONED.test(text) ? parseInstant(text) : null;
  return instant ?? wallToInstant(clock, wall);
}

/** Two logs' dates as one, the second log's cases after the first's, its times on the first one's clock (`moved`): those both have. */
export function joinDates(a: CaseDates | undefined, b: CaseDates | undefined, moved: (time: number) => number): CaseDates {
  const joined = new Map<string, CaseDate>();
  for (const [id, first] of a ?? []) {
    const second = b?.get(id);
    if (!second) continue;
    const at = new Float64Array(first.at.length + second.at.length);
    at.set(first.at);
    second.at.forEach((time, index) => { at[first.at.length + index] = moved(time); });
    joined.set(id, { ...first, at, days: first.days && second.days });
  }
  return joined;
}

/** Cases that keep a step before a date, and how many times as many come to it just before the date as just after it, for the date to be the step's. */
const KEPT_BEFORE = 0.9, DROPS = 10, FEWEST_BEFORE = 20;
/**
 * Round LM-C287: the step a date is for by when it is done, where its name says of none: the one nearest to the date that nearly all cases come to
 * before it and hardly any right after it. Theses are handed in in the last weeks before their "Fecha límite" and graded two weeks later: "33% of the
 * cases finish by their Fecha límite" held the office to the students' date. Only asked where most cases end after the date.
 * Round LM-C301: and nearer to the date than to the beginning: an expert's report ordered two days after an application is not what its "Frist" five
 * weeks later is for ("100% of the cases get to “Gutachten beauftragt” by their Frist", where half the decisions came late).
 */
export function stepBeforeDate({ at }: CaseDate, { names, offsets, steps, ends }: { names: readonly string[]; offsets: ArrayLike<number>; steps: ArrayLike<number>; ends: ArrayLike<number> }): string | null {
  const left = names.map((): number[] => []), whole: number[] = [];
  let dated = 0;
  for (let index = 0; index < at.length; index++) {
    if (Number.isNaN(at[index])) continue;
    dated++;
    // The last time a case does a step, as a target by a date counts it.
    const last = new Map<number, number>();
    for (let place = offsets[index]; place < offsets[index + 1]; place++) if (!Number.isNaN(ends[place])) last.set(steps[place], Math.max(last.get(steps[place]) ?? -Infinity, ends[place]));
    let first = Infinity;
    for (let place = offsets[index]; place < offsets[index + 1]; place++) if (ends[place] < first) first = ends[place];
    if (at[index] > first) whole.push(at[index] - first);
    for (const [step, time] of last) left[step].push(at[index] - time);
  }
  const half = whole.length ? ascending(whole)[whole.length >> 1] / 2 : 0;
  let best: { step: number; typical: number } | null = null;
  for (const [step, own] of left.entries()) {
    const before = own.filter((time) => time >= 0).sort((a, b) => a - b);
    if (2 * own.length < dated || before.length < FEWEST_BEFORE || before.length < KEPT_BEFORE * own.length) continue;
    const typical = before[before.length >> 1], after = own.filter((time) => time < 0 && time >= -typical).length;
    if (typical <= half && before.length / 2 >= DROPS * after && (!best || typical < best.typical)) best = { step, typical };
  }
  return best && names[best.step];
}

/** Steps named as done with ("Date Completed", "Job closed", "Erledigt am"). */
const DONE_STEP = /(?:^|\s)(?:done|completed|closed|finished|erledigt|abgeschlossen|fertiggestellt|beendet|terminée?|clôturée?|completad[oa]|cerrad[oa]|terminad[oa]|completat[oa]|chius[oa]|afgerond|afgesloten|voltooid)$/iu, DATE_WORDS = /^(?:date|datum|fecha|data)\s+|\s+(?:date|datum|on|at|am|time)$/giu, UNDONE = /(?:^|\s)(?:not|nicht|non|no|niet)\s/iu;
/** Of the cases with a date so many come to that step, and for so many of these it is the last one. */
const COME_TO = 0.75, MOSTLY_OVER = 0.8, GO_ON = 5;
/** Until when something is hired out, and the step it comes back with. */
const HIRED_TO = /^(?:(?:rental|hire|booking|loan|lease) )?(?:stops?|ends?|until|due)(?: (?:at|on|date|time))?$/i, BACK = /^(?:returned|brought back|dropped off|checked in|zurückgegeben|zurück)$/iu;
/** The step something comes back with that was to be back by this date; null for any other date. */
export function broughtBack(label: string, names: readonly string[]): number | null {
  if (!HIRED_TO.test(label.replace(/([a-z\d])([A-Z])/g, "$1 $2").replace(/[_\s]+/gu, " ").trim())) return null;
  const back = names.flatMap((name, step) => BACK.test(name.trim()) ? [step] : []);
  return back.length === 1 ? back[0] : null;
}
/** The step a date is most likely for by its name ("Promised delivery": when the order ships), if half its cases reach one; null: the end of the case. */
export function stepOfDate({ label, at }: Pick<CaseDate, "label" | "at">, table: { names: readonly string[]; offsets: ArrayLike<number>; steps: ArrayLike<number> }): string | null {
  const matching = stepsNamedLike(label, table.names), { reached, dated } = casesAt(at, table, (step) => Boolean(matching?.[step]));
  let best = -1;
  reached.forEach((cases, step) => { if (cases > 0 && 2 * cases >= dated && (best < 0 || cases > reached[best])) best = step; });
  if (best >= 0) return table.names[best];
  // Round LM-C319: what was hired out is to be back by the day the hire "Stops at"; that it is paid for days later is not late.
  const back = broughtBack(label, table.names);
  if (back !== null && 2 * casesAt(at, table, (step) => step === back).reached[back] >= dated) return table.names[back];
  // Round LM-C318: a repair done in time and called back a month later was one that did not finish by its target date: 160 late, where it was 114.
  const done = table.names.map((name) => { const words = name.replace(/[_\s]+/gu, " ").trim().replace(DATE_WORDS, ""); return DONE_STEP.test(words) && !UNDONE.test(words); });
  if (done.filter(Boolean).length !== 1) return null;
  const step = done.indexOf(true), { reached: all, over } = casesAt(at, table, (own) => own === step), come = all[step];
  return come >= COME_TO * dated && over >= MOSTLY_OVER * come && come - over >= GO_ON ? table.names[step] : null;
}
/** How many of the cases with a date come to each step asked for, and how many end with it. */
function casesAt(at: Float64Array, { names, offsets, steps }: { names: readonly string[]; offsets: ArrayLike<number>; steps: ArrayLike<number> }, asked: (step: number) => boolean): { reached: number[]; dated: number; over: number } {
  const reached = new Array<number>(names.length).fill(0), last = new Int32Array(names.length).fill(-1);
  let dated = 0, over = 0;
  for (let index = 0; index < at.length; index++) {
    if (Number.isNaN(at[index])) continue;
    dated++;
    for (let place = offsets[index]; place < offsets[index + 1]; place++) {
      const step = steps[place];
      if (asked(step) && last[step] !== index) { last[step] = index; reached[step]++; }
    }
    if (offsets[index + 1] > offsets[index] && asked(steps[offsets[index + 1] - 1])) over++;
  }
  return { reached, dated, over };
}
