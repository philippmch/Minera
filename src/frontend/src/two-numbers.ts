// Round LM-C345: what comes of two numbers that should be the same and are not.
//
// An invoice above its order is blocked in 72% of the cases, one that matches in 5%: neither number says so by itself, a large
// invoice is as good as a small one. The same holds for less received than ordered, a repair 15% dearer than its estimate, and one
// column at two steps: a pallet four degrees warmer when it is unloaded than when it was loaded, a ticket whose priority was changed.
// So columns that say the same amount of a case twice, and a column at one step and at a later one, are held against each other.
//
// Round LM-C346: and two dates of a case, or a date before it began and the day it did: a claim reported two weeks after the damage, a delivery
// confirmed a week later than it was asked for, a kettle bought three years ago, how old a patient is. Of a date only the month it lies in was told.
//
// Round LM-C347: and to the minute, where they say a time of day: seen 30 minutes after the appointment, a truck at the gate after its window, blood taken
// six hours before it came to the lab. Only whole days were counted, so a booking for the evening of the same day was "not after" it. And a time that was
// planned or promised is held against when the step nearest to it was done ("“Delivered” 15 minutes or more after promisedAt").
import { ON_QUARTERS, onQuarters } from "./agreed-times";
import { dateWall, dayFirstDates, deadlineName, startDateName, stepsNamedLike, type AttributeBreakdown, type SpanMeasure } from "./attribute-breakdown";
import { cameOfCases } from "./case-columns";
import { RUNNING } from "./case-target";
import { errorsAmong } from "./chance";
import { sharesApart } from "./compare";
import { codedColumn } from "./event-codes";
import { cellAt } from "./lean-cases";
import { plannedColumnName } from "./csv-column-guess";
import { clockSeconds, looksLikeTimeOfDay } from "./csv-date-time";
import { leastGap, leastOfWaits } from "./least-gap";
import { clockWall, logClock, parseInstant, type LogClock } from "./log-clock";
import { fromWords } from "./number-bands";
import type { LogCases } from "./over-time";
import { paidForSteps } from "./paid-for";
import { inChunks, type Slices } from "./slices";
import { inOrder } from "./sorted";
import { limitBetween } from "./step-limits";
import { middleOf } from "./timing-overview";
import type { Trace } from "./types";

/**
 * `key` held against the column `other`, or against itself at the step `since`, as it is at the step `at` (absent where neither changes along the way).
 * `by`: above or below it at all ("side"), by a `limit` of percent ("share") or of its own unit ("amount"), or only another text ("changed").
 * Round LM-C346: of a date (`unit`: what the time between is told in) against the `other` one, or the day the case began (`first`: with which step; null: with several).
 * `under`: less than the limit, not that much or more. Or how often a value changes ("times"), or that it comes back to one it had ("back"): often-changed.ts.
 */
export interface Beside { key: string; other?: string; since?: number; at?: number; by: "side" | "share" | "amount" | "changed" | "times" | "back" | "again"; above: boolean; limit: number; unit?: DateUnit; first?: number | null; under?: true; /** Round LM-C347: the step whose own time the date is held against. */ when?: number; /** They are times of day, without the day. */ clock?: true; /** Of "times": not a value, but the step that is done so often. */ done?: number; /** Round LM-C348, of "again": how the case lies to the earlier ones with the same value (cases-again.ts): less than `limit` `each` after the last one ended, or began, while one is open, or the `limit`th of them or later. Round LM-C349: or what the last one was like when this one began (last-case.ts): it had come to `step`, or had `value` in `column`. */ again?: { /** Round LM-C350: the last one took `limit` `each` or more (`above`), or less; or the last `limit` of them all came to `step`. */ by: "ended" | "began" | "open" | "nth" | "step" | "value" | "took" | "streak"; each?: DateUnit; step?: string; column?: string; value?: string }; }
export type DateUnit = "minute" | "hour" | "day" | "month" | "year";
/** What comes of it: `held` of the `cases` come to `step` afterwards, `othersHeld` of the `others`. `ids`: the cases, by their places. `beyond`: how sure it is, in standard errors. */
export interface BesideReading { beside: Beside; step: number; cases: number; held: number; others: number; othersHeld: number; ids: Int32Array; beyond: number; }

/** Or how long it takes from there to the step `other`, or the whole case (`step` null): typically `median` seconds, the `others` `othersMedian`. `lost`: all the time beyond the others' (seconds). */
export interface BesideWait { beside: Beside; step: number | null; other: number | null; times: number; median: number; others: number; othersMedian: number; lost: number; ids: Int32Array; }

/** Columns, steps a column is read at, steps cases may come to, and comparisons looked at; findings told. */
const MOST_COLUMNS = 8, MOST_TEXTS = 6, MOST_READ_AT = 6, MOST_STEPS = 16, MOST_COMPARED = 60, TOLD = 2;
/** Cases it is looked for in: which it holds for is counted in all of them afterwards. */
const SAMPLED = 10_000;
/** Ranges a column of numbers is looked at by. */
const CUTS = 400;
/** Cases on either side; the larger share that comes to the step, and how many times the smaller one it is. */
const FEWEST = 30, MANY = 0.15, TIMES = 2.5;
/** The part of the cases a step may come to for it to be something that comes of them. */
const USUAL = 0.6;
/** Different numbers a column has at least, and different texts it may have. */
const FEWEST_NUMBERS = 5, MOST_DIFFERENT = 60;
/** Where a difference is this near to its largest, the simpler limit is told; that there is one at all is simpler still. */
const NEARLY = 0.97, SIMPLER = 0.9;
/** Two columns say the same amount where they go up and down together this closely and one is not many times the other. */
const TOGETHER = 0.7, TIMES_OTHER = 4;
/** Numbers spread this widely are held against each other by percent. */
const WIDE = 3;
/** A text that is another one at the later step in more of the cases than this always changes on the way. */
const MOSTLY_KEPT = 0.5;
/** How many times as long as the others it takes; the part of the cases that go on to one step from there, or have both numbers from their first event on. */
const LONGER = 1.5, MOSTLY = 0.9;
/** The part of the cases with another text that went through one and the same step in between, from which on that step is why. */
const BY_STEP = 0.9;
/** What a number is that is no amount: which one of several, or when. */
const NO_AMOUNT = /(^|[^\p{L}])(id|no|nr|num|number|nummer|numero|code|seq|sequence|index|line|row|pos|position|version|attempts?|round|runde|year|month|day|week|jahr|monat|tag|woche|zip|postal|plz|phone|latitude|longitude|lat|lon|lng)([^\p{L}]|$)/iu;
/** And one that only grows along the way, by how long it takes. */
const GROWS = /(^|[^\p{L}])(hours?|hrs?|minutes?|mins?|seconds?|secs?|days?|stunden|minuten|tage|dauer|duration|durée|duración|elapsed|cumulative|progress|percent complete)([^\p{L}]|$)/iu;
/** Date columns looked at, and waits between two steps each is held against. */
const MOST_DATES = 5, MOST_WAITS = 10, DATES_READ = 2_000;
/** From how many days on, typically, the time between two dates is told in months, and in years. */
const IN_MONTHS = 240, IN_YEARS = 1500;
const UNIT_DAYS: Record<DateUnit, number> = { minute: 1 / 1440, hour: 1 / 24, day: 1, month: 365.25 / 12, year: 365.25 };
/** Round LM-C347: up to how many days, typically, the time between two is told in minutes, and in hours; a column holds times of day where this part of its dates does. */
const IN_MINUTES = 0.5, IN_HOURS = 3, TIMED = 0.5;
/** Rounder numbers of each unit, looked for where they part the cases about as well. */
const ROUNDER: Partial<Record<DateUnit, readonly number[]>> = { minute: [60, 30, 15, 10, 5], hour: [24, 12, 6], month: [12] };
/** What a time may differ by from when a step was done for it to say that (days); the part of the cases that did the step a plan is held against; and steps near a planned time that are looked at. */
const A_STEPS_TIME = 1.5 / 1440, MOST_DID = 0.5, NEAR_STEPS = 3, CLOCKS_READ = 200;
/** The part of the waits a planned time may lie within for the wait to be told by it. */
const LIES_WITHIN = 0.05;
/** The part of the cases that did a later step on the very day a date names, from which on it says when that was done. */
const A_STEPS_DAY = 0.5;
/** Cases with a deadline that lies later, nearly all of which come to a step hardly any other does: the step is what put it off. */
const MOVED_IT = 0.05;
/** The part of the cases a date changes in, from which on it is each step's own. */
const EACH_STEPS = 0.4;
/** Whose age it says. */
export const BORN = /(^|[^\p{L}])(birth|born|dob|birthday|birth ?dates?|geb|geboren|geburt|geburtstag|geburtsdatum|naissance|née?|nacimiento|nascita|nascimento|geboorte|geboortedatum|født|fødselsdato|född|födelsedatum|syntymäaika)([^\p{L}]|$)/iu;
export const spaced = (key: string): string => key.replace(/(\p{Ll})(\p{Lu})/gu, "$1 $2").replace(/_+/gu, " ");

export const varies = (entry: AttributeBreakdown): boolean => entry.level === "event" && !entry.perCase;
const isAmount = (entry: AttributeBreakdown): boolean => entry.numeric && (!entry.restates || entry.restates === "work" || entry.restates === "duration") && !entry.dates && !entry.list && entry.distinct >= FEWEST_NUMBERS && !NO_AMOUNT.test(spaced(entry.key));
const isText = (entry: AttributeBreakdown): boolean => varies(entry) && !entry.numeric && !entry.restates && !entry.dates && !entry.list && entry.distinct > 1 && entry.distinct <= MOST_DIFFERENT;

/** Some cases of a log with their events one after the other: `offsets` of theirs, `of` the place of each event's step among those looked at. */
export interface Some { cases: Int32Array; offsets: Int32Array; steps: Int32Array; }
/** One number held against another in each of those cases: NaN where one is missing. `from`: the event from which on both are known. */
export interface Pairs { before: Float64Array; now: Float64Array; from: Int32Array; }
/** `unit`: they are dates; `first`: held against the day the case began. `wait`: of a wait, the two steps it lies between. */
interface Compared { key: string; other?: string; since?: number; at?: number; text?: true; unit?: DateUnit; first?: number | null; wait?: readonly [number, number]; when?: number; /** Round LM-C347: times of day without a day: the nearest ones are meant. */ clock?: true; /** And either of them names a time, which may lie within a wait. */ timed?: true; /** Both are planned: how far they lie apart is how long it was meant to take. */ plans?: true; /** What was done is held against what was planned: whoever is early waits for his time, so of waits only those who are late are told. */ late?: true; /** The number column that says the time between them, of which nothing is told by itself. */ as?: string; }

export function* someSlices(cases: Int32Array, table: LogCases["table"]): Slices<Some> {
  const offsets = new Int32Array(cases.length + 1);
  for (let one = 0; one < cases.length; one++) offsets[one + 1] = offsets[one] + table.offsets[cases[one] + 1] - table.offsets[cases[one]];
  const steps = new Int32Array(offsets[cases.length]);
  yield* inChunks(cases.length, (from, to) => { for (let one = from; one < to; one++) steps.set(table.steps.subarray(table.offsets[cases[one]], table.offsets[cases[one] + 1]), offsets[one]); });
  return { cases, offsets, steps };
}

/** The day a written date names, in days since 1970; NaN for none. */
const dayOf = (text: string, dayFirst: boolean): number => { const wall = dateWall(text, dayFirst); return wall === null ? NaN : Math.floor(wall / 86_400_000); };
const ZONED = /\d:\d\d.*(?:Z|[+-]\d\d:?\d\d)$/u;
/** Round LM-C347: and when on it, in days and parts of one; of a time of day alone the part. */
function momentOf(text: string, dayFirst: boolean, clock: LogClock): number {
  if (text.length <= 11 && looksLikeTimeOfDay(text)) return clockSeconds(text) / 86_400;
  const wall = dateWall(text, dayFirst);
  if (wall === null || (wall + 1) % 86_400_000 === 0) return wall === null ? NaN : Math.floor(wall / 86_400_000);
  const instant = ZONED.test(text) ? parseInstant(text) : null;
  return (instant === null ? wall : clockWall(clock, instant).getTime()) / 86_400_000;
}
/** Whether a column's dates are written day first, by the cases looked at first. */
function writtenDayFirst(traces: readonly Trace[], { cases }: Some, { key, level }: Pick<AttributeBreakdown, "key" | "level">): boolean {
  const texts: (string | null)[] = [], read = (cell: string | null | undefined) => { if (cell) texts.push(cell); };
  for (let one = 0; one < cases.length && texts.length < DATES_READ; one++) {
    const { attributes, events } = traces[cases[one]];
    if (level === "case") read(attributes?.[key] as string | null | undefined); else read(cellAt(events[events.length - 1], key) ?? cellAt(events[0], key));
  }
  return dayFirstDates(texts);
}
/** The day each case began on, at each of its events. */
function* begunSlices(clock: LogClock, { offsets: all, ends }: LogCases["table"], { cases, offsets }: Some): Slices<Float64Array> {
  const said = new Float64Array(offsets[cases.length]).fill(NaN);
  yield* inChunks(cases.length, (from, to) => { for (let one = from; one < to; one++) { const time = ends[all[cases[one]]]; if (!Number.isNaN(time)) said.fill(Math.floor(clockWall(clock, time).getTime() / 86_400_000), offsets[one], offsets[one + 1]); } });
  return said;
}

/** When each event was done, or begun, in days on the log's clock. */
function* momentSlices(clock: LogClock, { offsets: all, ends, starts }: LogCases["table"], { cases, offsets }: Some, begun = false): Slices<Float64Array> {
  const said = new Float64Array(offsets[cases.length]).fill(NaN);
  yield* inChunks(cases.length, (from, to) => { for (let one = from; one < to; one++) for (let at = offsets[one]; at < offsets[one + 1]; at++) { const event = all[cases[one]] + at - offsets[one], time = begun && starts && starts[event] <= ends[event] ? starts[event] : ends[event]; if (!Number.isNaN(time)) said[at] = clockWall(clock, time).getTime() / 86_400_000; } });
  return said;
}

/** What a column says at each event of those cases, as a number (of a text: which one it is; of a date: which day); NaN where it says nothing. */
export function* saidAt(traces: readonly Trace[], all: ArrayLike<number>, some: Some, { key, level }: Pick<AttributeBreakdown, "key" | "level">, text: boolean, /** Days; by a clock: to the minute. */ dates: boolean | LogClock = false): Slices<Float64Array> {
  const { cases, offsets } = some, dayFirst = Boolean(dates) && writtenDayFirst(traces, some, { key, level });
  const said = new Float64Array(offsets[cases.length]).fill(NaN), kinds = new Map<string, number>(), coded = level === "event" ? codedColumn(traces, key) : null;
  const read = (cell: string | null | undefined): number => {
    const plain = cell?.trim();
    if (!plain) return NaN;
    if (!text && !dates) return Number(plain);
    let kind = kinds.get(plain);
    if (kind === undefined) kinds.set(plain, kind = dates ? dates === true ? dayOf(plain, dayFirst) : momentOf(plain, dayFirst, dates) : kinds.size);
    return kind;
  }, known = coded && Float64Array.from([null, ...coded.texts], read);
  yield* inChunks(cases.length, (from, to) => { for (let one = from; one < to; one++) {
    const index = cases[one], first = offsets[one], many = offsets[one + 1] - first;
    if (level === "case") said.fill(read(traces[index].attributes?.[key] as string | null | undefined), first, first + many);
    else if (known) for (let at = 0; at < many; at++) said[first + at] = known[coded!.codes[all[index] + at]];
    else { const { events } = traces[index]; for (let at = 0; at < many; at++) said[first + at] = read(cellAt(events[at], key)); }
  } });
  return said;
}

/** Of times of day the nearest ones: ten past midnight is 20 minutes after ten to. */
const nearest = (days: number): number => days - Math.round(days);
/** The two numbers of each case. */
function pairsOf({ cases, offsets, steps }: Some, compared: Compared, now: Float64Array, other: Float64Array): Pairs {
  const size = cases.length, pairs: Pairs = { before: new Float64Array(size).fill(NaN), now: new Float64Array(size).fill(NaN), from: new Int32Array(size).fill(-1) }, { since, at, when, clock } = compared;
  for (let one = 0; one < size; one++) {
    let before = NaN, last = NaN;
    for (let event = offsets[one]; event < offsets[one + 1]; event++) {
      const step = steps[event];
      if (when !== undefined) {
        // Round LM-C347: what was planned by then, and when the step was done.
        if (!Number.isNaN(now[event])) before = now[event];
        if (step !== when || Number.isNaN(before) || Number.isNaN(other[event])) continue;
        last = other[event];
      } else if (since !== undefined) {
        // One column: what it says at the later step, once it was read at the one before.
        if (Number.isNaN(before)) { if (step === since) before = now[event]; continue; }
        if (step !== at || Number.isNaN(now[event])) continue;
        last = now[event];
      } else {
        // Two: each as it stands by then.
        if (!Number.isNaN(other[event])) before = other[event];
        if (!Number.isNaN(now[event])) last = now[event];
        if (Number.isNaN(before) || Number.isNaN(last) || at !== undefined && step !== at) continue;
      }
      pairs.before[one] = before; pairs.now[one] = clock ? before + nearest(last - before) : last; pairs.from[one] = event;
      break;
    }
  }
  return pairs;
}

/** Of numbers held against a limit: from `limit` on (all are above 0), `place` of the step. */
export interface Cut { limit: number; /** Any number above the one and up to the other parts them about as well. */ low: number; high: number; place: number; beyond: number; /** They come to it more often, not less. */ more: boolean; }
/** How far apart two shares lie, in standard errors; 0 where that is nothing to tell. */
export function apart(held: number, cases: number, othersHeld: number, others: number, errors: number): number {
  if (cases < FEWEST || others < FEWEST) return 0;
  const share = held / cases, beside = othersHeld / others, all = (held + othersHeld) / (cases + others);
  if (Math.max(share, beside) < MANY || Math.max(share, beside) < TIMES * Math.min(share, beside)) return 0;
  const beyond = Math.abs(share - beside) / Math.sqrt(all * (1 - all) * (1 / cases + 1 / others));
  return beyond >= errors && sharesApart(held, cases, othersHeld, others, errors) ? beyond : 0;
}

/**
 * The limit from which on the cases come to a step more (or less) often than the others; `positive`: a limit above 0 only. Of steps that say the same the first one on the way.
 * Counted by ranges of the numbers, a few hundred at most: twenty thousand cases sorted for each pair of steps took nine seconds.
 */
export function cutOf(values: Float64Array, came: Uint8Array, count: number, places: ArrayLike<number>, errors: number, positive: boolean): Cut | null {
  const kept = new Float64Array(values.length);
  let known = 0, many = 0;
  for (let one = 0; one < values.length; one++) { const value = values[one]; if (Number.isNaN(value)) continue; known++; if (!positive || value > 0) kept[many++] = value; }
  const sorted = kept.subarray(0, many).sort();
  if (known < 2 * FEWEST || sorted.length < FEWEST) return null;
  // The smallest number of each range; below the first one is what is not above 0.
  const each = Math.max(1, sorted.length / CUTS), starts: number[] = [], below: number[] = [];
  for (let at = 0; at < sorted.length;) { const value = sorted[at]; starts.push(value); below.push(at ? sorted[at - 1] : positive ? 0 : value); let next = Math.max(at + 1, Math.ceil(at + each)); while (next < sorted.length && sorted[next] === sorted[next - 1]) next++; at = next; }
  const bins = starts.length, all = new Float64Array(bins + 1), held = new Float64Array((bins + 1) * count);
  for (let one = 0; one < values.length; one++) {
    const value = values[one];
    if (Number.isNaN(value)) continue;
    let low = 0, high = bins;
    while (low < high) { const middle = (low + high) >> 1; if (starts[middle] <= value) low = middle + 1; else high = middle; }
    all[low]++;
    for (let place = 0; place < count; place++) held[low * count + place] += came[one * count + place];
  }
  const best: (Cut & { cut: number; scores: Float64Array })[] = [];
  for (let place = 0; place < count; place++) {
    let does = 0, cases = 0, own = 0, top = -1, more = false;
    for (let bin = 0; bin <= bins; bin++) does += held[bin * count + place];
    if (does < FEWEST / 2) continue;
    const scores = new Float64Array(bins);
    for (let bin = bins - 1; bin >= 0; bin--) {
      cases += all[bin + 1]; own += held[(bin + 1) * count + place];
      scores[bin] = apart(own, cases, does - own, known - cases, errors);
      if (scores[bin] > (top < 0 ? 0 : scores[top])) { top = bin; more = own * known > does * cases; }
    }
    if (top >= 0) best.push({ limit: 0, low: 0, high: 0, place, beyond: scores[top], more, cut: top, scores });
  }
  if (!best.length) return null;
  const most = Math.max(...best.map(({ beyond }) => beyond)), { place, beyond, more, cut, scores } = best.filter((item) => item.beyond >= SIMPLER * most).sort((a, b) => places[a.place] - places[b.place])[0];
  // The roundest number of those that part the cases about as well.
  let first = cut, last = cut;
  while (first > 0 && scores[first - 1] >= NEARLY * beyond) first--;
  while (last < bins - 1 && scores[last + 1] >= NEARLY * beyond) last++;
  return { limit: limitBetween(below[first], starts[last], sorted.every(Number.isInteger)), low: below[first], high: starts[last], place, beyond, more };
}

/** Whether a case's two numbers are what is told of. */
function holds({ by, above, limit, unit, under }: Pick<Beside, "by" | "above" | "limit" | "unit" | "under">, before: number, now: number): boolean {
  if (by === "changed") return before !== now;
  if (unit && by !== "side") return inUnit(above ? now - before : before - now, unit) >= limit !== Boolean(under);
  const gap = above ? now - before : before - now;
  return gap > closeTo(before) && (by === "side" || (by === "share" ? 100 * gap / Math.abs(before) : gap) >= limit - closeTo(limit));
}
/** Whole months or years of days: nobody is 75 before that birthday. */
const inUnit = (days: number, unit: DateUnit): number => Math.floor(days / UNIT_DAYS[unit] + (isShort(unit) ? 1e-4 : 1e-9));
export const isShort = (unit: DateUnit | undefined): boolean => unit === "minute" || unit === "hour";
/** Without what a machine adds at the far end of a number: 0.30000000000000004. */
const even = (value: number): number => Math.round(value * 1e6) / 1e6;
/** What two numbers may differ by for how a machine writes them. */
const closeTo = (value: number): number => 1e-9 * Math.max(1, Math.abs(value));

/** How many of the cases come to each step, how far along it is, and those steps some of them come to and others do not. */
export function comeTo({ cases: { length: size }, offsets, steps }: Some, width: number): { through: Int32Array; along: Float64Array; asked: number[]; places: number[] } {
  const seen = new Int32Array(width).fill(-1), through = new Int32Array(width), along = new Float64Array(width);
  for (let one = 0; one < size; one++) for (let at = offsets[one]; at < offsets[one + 1]; at++) { const step = steps[at]; if (seen[step] !== one) { seen[step] = one; through[step]++; along[step] += at - offsets[one]; } }
  const asked = Array.from(through.keys()).filter((step) => through[step] >= FEWEST / 2 && through[step] <= USUAL * size).sort((a, b) => through[b] - through[a]).slice(0, MOST_STEPS);
  return { through, along, asked, places: asked.map((step) => along[step] / through[step]) };
}
/** The cases of a log that are over, and `SAMPLED` of them at most, spread over it. */
export function overOf({ offsets, ids }: LogCases["table"], running: ArrayLike<number>): { over: Int32Array; sampled: Int32Array } {
  const over = Int32Array.from(ids.keys()).filter((index) => running[index] !== RUNNING && offsets[index] < offsets[index + 1]), stride = Math.max(1, Math.ceil(over.length / SAMPLED));
  return { over, sampled: stride === 1 ? over : over.filter((_, at) => at % stride === 0) };
}

export function* besideSlices(traces: readonly Trace[], { table, running }: Pick<LogCases, "table" | "running">, breakdowns: readonly AttributeBreakdown[], measure: SpanMeasure): Slices<{ readings: BesideReading[]; waits: BesideWait[]; /** Round LM-C347: further columns nothing is told of by themselves: dates of birth a number column says as an age, and the time between two dates that are told of. */ also?: readonly string[] }> {
  const none = { readings: [], waits: [] }, { names, offsets } = table, width = names.length, numbers = breakdowns.filter(isAmount).slice(0, MOST_COLUMNS), texts = breakdowns.filter(isText).slice(0, MOST_TEXTS), dates = [...breakdowns.filter(({ dates: own, list }) => own && !list).slice(0, MOST_DATES), ...breakdowns.filter((entry) => ofClocks(traces, entry)).slice(0, MOST_DATES)];
  if (!numbers.length && !texts.length && !dates.length) return none;
  const { over, sampled } = overOf(table, running), all = sampled === over;
  if (over.length < 2 * FEWEST) return none;
  const some = yield* someSlices(sampled, table), size = some.cases.length;
  // The steps some cases come to, and where each case comes to them last.
  const { through, along, asked, places } = comeTo(some, width), count = asked.length;
  yield;
  const placeOf = new Int32Array(width).fill(-1), lastAt = new Int32Array(size * count).fill(-1);
  asked.forEach((step, place) => { placeOf[step] = place; });
  for (let one = 0; one < size; one++) for (let at = some.offsets[one]; at < some.offsets[one + 1]; at++) { const place = placeOf[some.steps[at]]; if (place >= 0) lastAt[one * count + place] = at; }
  yield;
  const said = new Map<string, Float64Array>(), byKey = new Map([...numbers, ...texts].map((entry) => [entry.key, entry]));
  for (const entry of byKey.values()) said.set(entry.key, yield* saidAt(traces, offsets, some, entry, entry.numeric === false));
  // The steps many cases have a value of the column at, in the order they come.
  const readAt = new Map<string, number[]>();
  for (const entry of byKey.values()) if (varies(entry)) {
    const own = said.get(entry.key)!, there = new Int32Array(width), had = new Int32Array(width).fill(-1);
    for (let one = 0; one < size; one++) for (let at = some.offsets[one]; at < some.offsets[one + 1]; at++) { const step = some.steps[at]; if (!Number.isNaN(own[at]) && had[step] !== one) { had[step] = one; there[step]++; } }
    readAt.set(entry.key, names.map((_, step) => step).filter((step) => there[step] >= 2 * FEWEST).sort((a, b) => there[b] - there[a]).slice(0, MOST_READ_AT).sort((a, b) => along[a] / through[a] - along[b] / through[b]));
    yield;
  }
  const compared: Compared[] = [], isPlanOf = (plan: string, actual: string) => Boolean(table.amounts?.columns.some(({ against }) => against?.names.planned === plan && against.names.actual === actual));
  for (const [at, one] of numbers.entries()) for (const two of numbers.slice(at + 1)) {
    if (!sameAmount(said.get(one.key)!, said.get(two.key)!, some)) continue;
    yield;
    // Of a gross and a tare weight the net weight beside them says how far they are apart.
    if (numbers.some((other) => other !== one && other !== two && isGapOf(said.get(other.key)!, said.get(one.key)!, said.get(two.key)!, some))) continue;
    // What is known later is held against what was known first.
    const [key, other] = laterOf(said.get(one.key)!, said.get(two.key)!, some) || isPlanOf(two.key, one.key) ? [one.key, two.key] : [two.key, one.key], steps = varies(one) || varies(two) ? readAt.get(key) ?? readAt.get(other) ?? [] : [];
    compared.push(...steps.length ? steps.map((step) => ({ key, other, at: step })) : [{ key, other }]);
  }
  // Of steps that say about the same the two nearest to each other.
  for (const entry of byKey.values()) if (varies(entry) && !(entry.numeric && GROWS.test(spaced(entry.key)))) {
    const steps = readAt.get(entry.key)!;
    for (let far = 1; far < steps.length; far++) for (let at = 0; at + far < steps.length; at++) compared.push({ key: entry.key, since: steps[at], at: steps[at + far], ...(entry.numeric ? {} : { text: true as const }) });
  }
  const clock = logClock(traces), exactly = new Map<string, Float64Array>(), timed: DateColumn[] = [];
  const momentsOf = function* (of: Some): Slices<Moments> { const ends = yield* momentSlices(clock, table, of); return { began: yield* begunSlices(clock, table, of), ends, starts: table.starts ? yield* momentSlices(clock, table, of, true) : ends }; };
  const moments = dates.length ? yield* momentsOf(some) : null;
  if (moments) for (const entry of dates) { const column = yield* dateColumn(entry, yield* saidAt(traces, offsets, some, entry, false, clock), some, table, clock, moments); if (column) { timed.push(column); said.set(entry.key, column.days); exactly.set(entry.key, column.exact); byKey.set(entry.key, entry); } }
  const also: string[] = [], byDates = moments ? yield* datesCompared(timed, moments, numbers.map((entry) => ({ key: entry.key, of: said.get(entry.key)!, told: !entry.restates && !cameOfCases(entry, traces.length) && !paidForSteps(traces, entry) })), some, names, also) : [];
  // The two a pair is made of: of dates to the day, or to the minute.
  const sidesOf = ({ key, other, first, when, unit }: Compared, { began, ends, starts }: Moments, read: (key: string) => Float64Array, of: Some): [Float64Array, Float64Array] => {
    const now = read(key);
    if (when !== undefined) { const done = startDateName(key) ? starts : ends; return [now, isShort(unit) ? done : done.map(Math.floor)]; }
    return [now, first !== undefined ? isShort(unit) ? beganAt(ends, of) : began : other === undefined ? now : read(other)];
  };
  compared.splice(MOST_COMPARED); compared.unshift(...byDates);
  const waited = byDates.length ? usualWaits(some, width) : [], errors = errorsAmong((compared.length * (count + 1) + byDates.length * waited.length) * 40), found: Found[] = [], slower: Found[] = [];
  for (const item of compared) {
    yield;
    const pairs = pairsOf(some, item, ...(item.unit ? sidesOf(item, moments!, (key) => (isShort(item.unit) ? exactly : said).get(key)!, some) : [said.get(item.key)!, said.get(item.other ?? item.key)!] as const)), { before, now, from } = pairs, inside = item.timed && moments ? betweenSteps(pairs, item, moments) : undefined;
    let both = 0, differ = 0;
    for (let one = 0; one < size; one++) if (from[one] >= 0) { both++; if (Math.abs(now[one] - before[one]) > closeTo(before[one])) differ++; }
    if (both < 2 * FEWEST || differ < FEWEST / 2 || item.text && (differ > MOSTLY_KEPT * both || changedByStep(some, pairs, item.since!, width))) continue;
    const came = new Uint8Array(size * count);
    for (let one = 0; one < size; one++) if (from[one] >= 0) for (let place = 0; place < count; place++) came[one * count + place] = Number(lastAt[one * count + place] > from[one]);
    const way = count ? yield* wayOf(pairs, item, came, places, errors) : null;
    // Of how many days before its day a step was done before-date.ts tells.
    if (way && !(item.unit && putOff(way, item, pairs, came, count)) && (item.when === undefined || way.above || isShort(item.unit))) found.push({ compared: item, ...way });
    // A longer plan takes longer, and who is early waits for his time.
    if (item.plans) continue;
    // And whether it takes longer from there on.
    const { took } = tookFrom(some, table, pairs, measure, undefined, inside), middle = middleOf(inOrder(took.filter((seconds) => !Number.isNaN(seconds))));
    yield;
    const long = yield* wayOf({ ...pairs, from: from.map((at, one) => Number.isNaN(took[one]) ? -1 : at) }, item, Uint8Array.from(took, (seconds) => Number(seconds > middle)), [0], errors);
    if (long && (item.when === undefined && !item.late || long.above && long.cut.more)) slower.push({ compared: item, ...long });
    // What a date says is known from the beginning: each wait may hang on it.
    if (item.unit && item.when === undefined) for (const wait of waited) {
      const own = tookFrom(some, table, pairs, measure, wait, inside).took, half = middleOf(inOrder(own.filter((seconds) => !Number.isNaN(seconds))));
      yield;
      const longer = yield* wayOf({ ...pairs, from: from.map((at, one) => Number.isNaN(own[one]) ? -1 : at) }, item, Uint8Array.from(own, (seconds) => Number(seconds > half)), [0], errors);
      if (longer && (!item.late || longer.above && longer.cut.more)) slower.push({ compared: { ...item, wait }, ...longer });
    }
  }
  const told = clearest(found, (item, own) => own.cut.place === item.cut.place), sameDates = (one: Compared, two: Compared) => one.key === two.key && one.other === two.other && one.when === two.when;
  // Of a date the one wait is told that says it about as well as all of the case, or whatever comes of the cases as well.
  const long = clearest(slower.filter(({ compared: item, cut: { beyond } }) => !item.unit || item.wait || !told.some((own) => sameDates(own.compared, item)) && !slower.some((own) => own.compared.wait && sameDates(own.compared, item) && own.cut.beyond >= SIMPLER * beyond)), () => false);
  if (!told.length && !long.length) return { ...none, ...(also.length ? { also } : {}) };
  const whole = all ? some : yield* someSlices(over, table), readings: BesideReading[] = [], waits: BesideWait[] = [], least = leastOfWaits(leastGap(table));
  const wholeMoments = moments && (all ? moments : yield* momentsOf(whole));
  const both = function* ({ compared: item, by, above, cut }: Found): Slices<{ pairs: Pairs; beside: Beside; inside?: Inside }> {
    const { unit } = item, read = new Map<string, Float64Array>();
    for (const key of [item.key, ...item.other === undefined ? [] : [item.other]]) {
      const own = all ? (isShort(unit) ? exactly : said).get(key)! : yield* saidAt(traces, offsets, whole, byKey.get(key)!, item.text === true, unit ? clock : false);
      read.set(key, all || !unit || isShort(unit) ? own : own.map(Math.floor));
    }
    const pairs = pairsOf(whole, item, ...(unit ? sidesOf(item, wholeMoments!, (key) => read.get(key)!, whole) : [read.get(item.key)!, read.get(item.other ?? item.key)!] as const));
    return { pairs, ...(item.timed ? { inside: betweenSteps(pairs, item, wholeMoments!) } : {}), beside: { key: item.key, ...(item.other === undefined ? {} : { other: item.other }), ...(item.since === undefined ? {} : { since: item.since }), ...(item.at === undefined ? {} : { at: item.at }), by, above, limit: by === "side" || by === "changed" ? 0 : cut.limit,
      ...(item.unit ? { unit: item.unit } : {}), ...(item.when === undefined ? {} : { when: item.when }), ...(item.clock ? { clock: item.clock } : {}), ...(item.first === undefined ? {} : { first: item.first }), ...(item.unit && by !== "side" && !cut.more && oneSided(pairs, above) ? { under: true as const } : {}) } };
  };
  for (const item of told) {
    const { pairs: { before, now, from }, beside } = yield* both(item), step = asked[item.cut.place], sides = [0, 0], held = [0, 0], those: number[] = [];
    yield* inChunks(whole.cases.length, (low, high) => { for (let one = low; one < high; one++) if (from[one] >= 0) {
      const side = Number(holds(beside, before[one], now[one]));
      let at = from[one] + 1;
      while (at < whole.offsets[one + 1] && whole.steps[at] !== step) at++;
      sides[side]++; held[side] += Number(at < whole.offsets[one + 1]);
      if (side) those.push(whole.cases[one]);
    } });
    if (apart(held[1], sides[1], held[0], sides[0], errors)) readings.push({ beside, step, cases: sides[1], held: held[1], others: sides[0], othersHeld: held[0], ids: Int32Array.from(those), beyond: item.cut.beyond });
  }
  for (const item of long) {
    const { pairs, beside, inside } = yield* both(item), { took, step, other } = tookFrom(whole, table, pairs, measure, item.compared.wait, inside), sides: number[][] = [[], []], those: number[] = [];
    took.forEach((seconds, one) => { if (Number.isNaN(seconds)) return; const side = Number(holds(beside, pairs.before[one], pairs.now[one])); sides[side].push(seconds); if (side) those.push(whole.cases[one]); });
    const [othersMedian, median] = sides.map((own) => middleOf(inOrder(Float64Array.from(own)))), mean = (own: readonly number[]) => own.reduce((sum, seconds) => sum + seconds, 0) / own.length;
    // That whole cases take longer is what the further step they go through takes, where that is told.
    if (Math.min(sides[0].length, sides[1].length) < FEWEST || median < LONGER * othersMedian || median - othersMedian < least(median, othersMedian) || step === null && readings.some((own) => own.beside.key === beside.key && own.beside.other === beside.other)) continue;
    waits.push({ beside, step, other, times: sides[1].length, median, others: sides[0].length, othersMedian, lost: (mean(sides[1]) - mean(sides[0])) * sides[1].length, ids: Int32Array.from(those) });
  }
  for (const { compared: { as } } of [...told, ...long]) if (as !== undefined) also.push(as);
  return { readings, waits, ...(also.length ? { also } : {}) };
}

interface Found { compared: Compared; by: Beside["by"]; above: boolean; cut: Cut; }
/** By which of the ways two numbers can differ the cases come to one of the steps, or not (`came`: a row of them for each case); null where by none, or where one of the numbers says it by itself. */
function* wayOf(pairs: Pairs, item: Compared, came: Uint8Array, places: ArrayLike<number>, errors: number): Slices<Pick<Found, "by" | "above" | "cut"> | null> {
  const { before, now, from } = pairs, count = places.length, cut = (values: Float64Array, positive: boolean) => cutOf(values, came, count, places, errors, positive);
  const of = (value: (before: number, now: number) => number) => { const own = new Float64Array(from.length); for (let one = 0; one < own.length; one++) own[one] = from[one] < 0 ? NaN : value(before[one], now[one]); return own; };
  const ways: Pick<Found, "by" | "above" | "cut">[] = [], add = (by: Beside["by"], above: boolean, values: Float64Array) => { const own = cut(values, true); if (own) ways.push({ by, above, cut: own }); };
  if (item.text) add("changed", true, of((was, is) => Number(was !== is)));
  else {
    const sorted = before.filter((_, one) => from[one] >= 0).sort(), wide = sorted[0] > 0 && sorted[Math.floor(0.9 * (sorted.length - 1))] >= WIDE * sorted[Math.floor(0.1 * (sorted.length - 1))];
    for (const above of [true, false]) {
      const gap = (was: number, is: number) => { const by = above ? is - was : was - is; return Math.abs(by) <= closeTo(was) ? 0 : by; };
      add("side", above, of((was, is) => Number(gap(was, is) > 0)));
      const { unit } = item;
      if (unit) {
        add("amount", above, of((was, is) => Math.max(0, inUnit(gap(was, is), unit))));
        // Of months whole years are said where they part the cases as well.
        // Round LM-C347: and of minutes hours, halves and quarters of one.
        const last = ways.at(-1);
        if (last?.by === "amount" && last.above === above) last.cut.limit = ROUNDER[unit]?.map((each) => each * Math.floor(last.cut.high / each)).find((limit) => limit > last.cut.low) ?? last.cut.limit;
        yield; continue;
      }
      const amounts = () => add("amount", above, of((was, is) => even(gap(was, is)))), shares = () => { if (sorted[0] > 0) add("share", above, of((was, is) => even(100 * gap(was, is) / was))); };
      if (wide) { shares(); amounts(); } else { amounts(); shares(); }
      yield;
    }
  }
  if (!ways.length) return null;
  const most = Math.max(...ways.map(({ cut: { beyond } }) => beyond)), near = ways.filter(({ by, cut: { beyond } }) => beyond >= (by === "side" ? SIMPLER : NEARLY) * most), way = near.find(({ cut: { more } }) => more) ?? near[0];
  // Nothing is said of two numbers that one of them says by itself: that a high temperature is turned down, however low it was before.
  const alone = item.text ? oneTextSays(pairs, came, count, way.cut, errors) : (item.first === undefined ? [before, now] : [before]).some((own) => [1, -1].some((sign) => { const single = cut(of((was, is) => sign * (own === now ? is : was)), false); return single !== null && single.beyond >= SIMPLER * way.cut.beyond; }));
  return alone ? null : way;
}

/** Of a column, and of steps that are the `same`, the clearest. Where others are hardly less clear, one that says when it happens, not when it does not; then one without a limit; then the nearest steps, looked at first. */
function clearest(found: readonly Found[], same: (one: Found, other: Found) => boolean): Found[] {
  const told: Found[] = [], keysOf = ({ compared: { key, other } }: Found) => [key, other ?? key];
  for (const item of [...found].sort((a, b) => b.cut.beyond - a.cut.beyond)) {
    if (told.length >= TOLD || told.some((own) => same(own, item) || keysOf(own).some((key) => keysOf(item).includes(key)))) continue;
    // Round LM-C347: of a planned time another column that says when it was done, before the steps near it ("Arrival after Window until"); of those steps the one that says it most clearly.
    const keys = keysOf(item), alike = (own: Found) => keysOf(own).join("\n") === keys.join("\n") || item.compared.timed && own.compared.timed && same(own, item) && keysOf(own).some((key) => keys.includes(key));
    const near = found.filter((own) => own.cut.place === item.cut.place && own.cut.beyond >= SIMPLER * item.cut.beyond && alike(own)).sort((a, b) => b.cut.beyond - a.cut.beyond), step = near.find(({ compared: { when } }) => when !== undefined)?.compared.when;
    const rank = ({ by, cut: { more }, compared: { when } }: Found) => (more ? 0 : 8) + (when === undefined ? 0 : when === step ? 2 : 4) + Number(by !== "side" && by !== "changed");
    told.push((item.compared.timed ? near : found.filter((own) => near.includes(own))).sort((a, b) => rank(a) - rank(b))[0]);
  }
  return told;
}

/** How long it takes from the event at which both numbers are known to the step most cases go on to (NaN for the others), or all of the case where they are known from its first event on. */
export function tookFrom({ cases, offsets, steps }: Some, { offsets: all, ends, starts, names }: LogCases["table"], { from }: Pairs, measure: SpanMeasure, wait?: readonly [number, number], inside?: Inside): { took: Float64Array; step: number | null; other: number | null } {
  const begun = (at: number): number => starts && starts[at] <= ends[at] ? starts[at] : ends[at], took = new Float64Array(cases.length).fill(NaN);
  let within = 0;
  // Where the time often lies within the wait, those left are the short ones on the one side alone: nothing is said of it then.
  const read = () => { let many = 0; for (const seconds of took) if (!Number.isNaN(seconds)) many++; return within > LIES_WITHIN * many ? new Float64Array(cases.length).fill(NaN) : took; };
  if (wait) {
    const [step, other] = wait;
    for (let one = 0; one < cases.length; one++) if (from[one] >= 0) for (let event = from[one]; event + 1 < offsets[one + 1]; event++) if (steps[event] === step && steps[event + 1] === other) {
      const at = all[cases[one]] + event - offsets[one];
      if (begun(at + 1) >= ends[at]) { took[one] = measure(ends[at], begun(at + 1)); if (inside?.(one, event, event + 1)) within++; break; }
    }
    return { took: read(), step, other };
  }
  const next = new Int32Array(names.length), own = new Int32Array(names.length);
  let both = 0, first = 0;
  for (let one = 0; one < cases.length; one++) if (from[one] >= 0) { both++; if (from[one] === offsets[one]) first++; own[steps[from[one]]]++; if (from[one] + 1 < offsets[one + 1]) next[steps[from[one] + 1]]++; }
  const whole = first >= MOSTLY * both, other = next.indexOf(Math.max(...next)), step = own.indexOf(Math.max(...own));
  for (let one = 0; one < cases.length; one++) if (from[one] >= 0) {
    const start = all[cases[one]], at = start + from[one] - offsets[one], end = all[cases[one] + 1] - 1;
    if (whole ? end > start : at < end && steps[from[one]] === step && steps[from[one] + 1] === other && begun(at + 1) >= ends[at]) { const seconds = whole ? measure(begun(start), ends[end]) : measure(ends[at], begun(at + 1)); if (seconds >= 0) { took[one] = seconds; if (inside?.(one, whole ? offsets[one] : from[one], whole ? offsets[one + 1] - 1 : from[one] + 1)) within++; } }
  }
  return { took: read(), step: whole ? null : step, other: whole ? null : other };
}

/** The waits from one step to the next that most cases have. */
export function usualWaits({ cases, offsets, steps }: Some, width: number): (readonly [number, number])[] {
  const seen = new Map<number, number>(), counts = new Map<number, number>();
  for (let one = 0; one < cases.length; one++) for (let at = offsets[one]; at + 1 < offsets[one + 1]; at++) { const pair = steps[at] * width + steps[at + 1]; if (seen.get(pair) !== one) { seen.set(pair, one); counts.set(pair, (counts.get(pair) ?? 0) + 1); } }
  return [...counts].filter(([, times]) => times >= 2 * FEWEST).sort((a, b) => b[1] - a[1]).slice(0, MOST_WAITS).map(([pair]) => [Math.floor(pair / width), pair % width] as const);
}

/** Whether one of the two times lies within a wait of the case `one`, from one of its events to another: that it took longer until he was seen is what "seen late" says. */
export type Inside = (one: number, from: number, to: number) => boolean;
function betweenSteps({ before, now }: Pairs, { clock, late }: Compared, { ends }: Moments): Inside {
  const lies = (time: number, from: number, to: number): boolean => { const at = clock ? time + Math.ceil(from + A_STEPS_TIME - time) : time; return at > from + A_STEPS_TIME && at < to - A_STEPS_TIME; };
  return (one, from, to) => !late && lies(before[one], ends[from], ends[to]) || lies(now[one], ends[from], ends[to]);
}

/** When the events of some cases were done, and begun, and the day their case began on. */
interface Moments { began: Float64Array; ends: Float64Array; starts: Float64Array; }
/** When each case began, at each of its events. */
function beganAt(ends: Float64Array, { cases, offsets }: Some): Float64Array {
  const began = new Float64Array(ends.length).fill(NaN);
  for (let one = 0; one < cases.length; one++) began.fill(ends[offsets[one]], offsets[one], offsets[one + 1]);
  return began;
}
/** Whether a column holds times of day without a day ("08:30"). */
function ofClocks(traces: readonly Trace[], { key, level, dates, numeric, list }: AttributeBreakdown): boolean {
  if (dates || numeric || list) return false;
  let read = 0, clocks = 0;
  for (let index = 0, step = Math.max(1, Math.floor(traces.length / CLOCKS_READ)); index < traces.length; index += step) {
    const { attributes, events } = traces[index], text = level === "case" ? attributes?.[key] as string | null | undefined : cellAt(events[events.length - 1], key) ?? cellAt(events[0], key);
    if (!text) continue;
    read++; if (text.length <= 11 && looksLikeTimeOfDay(text)) clocks++;
  }
  return read > 0 && clocks >= MOSTLY * read;
}

/** A column of dates, to the day and as exactly as they are written. `kind`: days alone, with a time of day, or that alone. */
interface DateColumn { key: string; kind: "days" | "timed" | "clock"; days: Float64Array; exact: Float64Array; /** It says when one of the steps was done. */ ofStep: boolean; /** And it was planned, agreed or promised. */ planned: boolean; }
/** What a column of dates says of the cases; null where it is another one at each step. */
function* dateColumn({ key }: AttributeBreakdown, exact: Float64Array, some: Some, { offsets: all, ends }: LogCases["table"], clock: LogClock, moments: Moments): Slices<DateColumn | null> {
  const { cases, offsets } = some;
  let known = 0, parts = 0, clocks = 0, dated = 0, changes = 0, asStep = 0;
  for (const value of exact) if (!Number.isNaN(value)) { known++; if (value >= 0 && value < 1) clocks++; if (!Number.isInteger(value)) parts++; }
  const kind = clocks > MOSTLY * known ? "clock" : parts >= TIMED * known ? "timed" : "days", days = exact.map(Math.floor), own = kind === "days" ? days : exact;
  yield* inChunks(cases.length, (from, to) => { for (let one = from; one < to; one++) {
    const start = all[cases[one]], shift = start - offsets[one], day = (event: number) => Math.floor(clockWall(clock, ends[event + shift]).getTime() / 86_400_000);
    let date = NaN, other = false;
    for (let at = offsets[one]; at < offsets[one + 1]; at++) if (!Number.isNaN(own[at])) { if (Number.isNaN(date)) date = own[at]; else if (own[at] !== date) { other = true; break; } }
    if (Number.isNaN(date)) continue;
    dated++; if (other) changes++;
    if (kind !== "days") { for (let at = offsets[one]; at < offsets[one + 1]; at++) { const gap = moments.ends[at] - date; if (Math.abs(kind === "clock" ? nearest(gap) : gap) <= A_STEPS_TIME) { asStep++; break; } } continue; }
    if (Number.isNaN(ends[start]) || day(offsets[one]) === date) continue;
    for (let at = offsets[one] + 1; at < offsets[one + 1]; at++) if (!Number.isNaN(ends[at + shift]) && day(at) === date) { asStep++; break; }
  } });
  if (dated < 2 * FEWEST || changes > EACH_STEPS * dated) return null;
  // What is agreed lies on the quarter of an hour, and what people do does not.
  const agreed = kind !== "days" && onQuarters(Array.from(exact, (value) => Math.round(value * 1440) * 60_000)) >= ON_QUARTERS && !(onQuarters(Array.from(moments.ends, (value) => Math.round(value * 1440) * 60_000)) >= 0.5);
  const planned = deadlineName(key) || plannedColumnName(key) || agreed;
  // At the time of day a visit was planned for something else is done on another day.
  return { key, kind, days, exact, ofStep: asStep >= A_STEPS_DAY * dated && !(planned && kind === "clock"), planned };
}

/** Which dates are held against which: each two, against the day the case began those that lie before it, and (round LM-C347) a planned one against the steps near it. What a number of the log says already is left out. */
function* datesCompared(columns: readonly DateColumn[], { began, ends, starts }: Moments, numbers: readonly { key: string; of: Float64Array; /** What comes of it is told of the number. */ told: boolean }[], some: Some, names: readonly string[], also: string[]): Slices<Compared[]> {
  const found: Compared[] = [], { cases, offsets, steps } = some, counting = new Set<string>(), followed = new Set<string>();
  /** The time from the one to the other, typically, and how far apart they typically are. */
  const typical = (one: Float64Array, two: Float64Array, clock = false): [number, number] => {
    const gaps: number[] = [];
    for (let index = 0; index < cases.length; index++) for (let at = offsets[index]; at < offsets[index + 1]; at++) if (!Number.isNaN(one[at] + two[at])) { const gap = one[at] - two[at]; gaps.push(clock ? nearest(gap) : gap); break; }
    return middles(gaps);
  };
  const middles = (gaps: readonly number[]): [number, number] => gaps.length < 2 * FEWEST ? [NaN, NaN] : [middleOf(inOrder(Float64Array.from(gaps))), middleOf(inOrder(Float64Array.from(gaps, Math.abs)))];
  const unitOf = (days: number): DateUnit => Math.abs(days) >= IN_YEARS ? "year" : Math.abs(days) >= IN_MONTHS ? "month" : "day", shortUnit = (days: number): DateUnit | null => days < IN_MINUTES ? "minute" : days < IN_HOURS ? "hour" : null;
  const counted = (one: Float64Array, two: Float64Array, unit: DateUnit) => numbers.find(({ of }) => (isShort(unit) ? ["minute", "hour"] as const : [unit]).some((own) => isGapOf(of, one.map((day) => day / UNIT_DAYS[own]), two.map((day) => day / UNIT_DAYS[own]), some, own === "hour" ? 0.05 : 1)));
  const begins = new Map<number, number>();
  for (let index = 0; index < cases.length; index++) begins.set(steps[offsets[index]], (begins.get(steps[offsets[index]]) ?? 0) + 1);
  const [first, times] = [...begins].sort((a, b) => b[1] - a[1])[0];
  for (const [at, one] of columns.entries()) for (const two of columns.slice(at + 1)) {
    yield;
    const pair = [one, two], clock = pair.some(({ kind }) => kind === "clock"), toDays = pair.some(({ kind }) => kind === "days");
    // Two that each say when a step was done are the time between those; of days alone one is enough.
    if (toDays ? clock || pair.some(({ kind, ofStep }) => ofStep && kind === "days") : one.ofStep && two.ofStep) continue;
    const [exact, apart] = toDays ? [NaN, NaN] : typical(one.exact, two.exact, clock), short = shortUnit(apart) ?? (clock ? "minute" : null);
    if (!toDays && Number.isNaN(exact)) continue;
    const [own, other] = short ? [one.exact, two.exact] : [one.days, two.days], between = short ? exact : typical(own, other)[0], unit = short ?? unitOf(between);
    if (Number.isNaN(between)) continue;
    const number = clock ? undefined : counted(own, other, unit), as = number ? { as: number.key } : {};
    if (number?.told) { counting.add(one.key).add(two.key); if (one.planned !== two.planned) followed.add(one.planned ? one.key : two.key); continue; }
    // The later one is told of, or the one that is known later; round LM-C347: of a plan and what was done the latter.
    const second = short && one.planned !== two.planned ? two.planned : between > 0 || between === 0 && laterOf(own, other, some), [key, against] = second ? [one.key, two.key] : [two.key, one.key];
    found.push({ key, other: against, unit, ...as, ...(clock ? { clock } : {}), ...(toDays ? {} : { timed: true as const }), ...(short && one.planned && two.planned ? { plans: true as const } : {}), ...(short && one.planned !== two.planned ? { late: true as const } : {}) });
  }
  const exactBegan = beganAt(ends, some);
  for (const { key, kind, days, exact, ofStep, planned } of columns) {
    yield;
    const timed = kind === "days" ? {} : { timed: true as const };
    // Round LM-C347: where a column holds the days between two dates, neither is told of against the day the case began.
    if (kind !== "clock" && !ofStep && !counting.has(key)) {
      const [back, apart] = kind === "timed" ? typical(exact, exactBegan) : [NaN, NaN], short = back < 0 ? shortUnit(apart) : null, [own, start] = short ? [exact, exactBegan] : [days, began], gap = short ? back : typical(own, start)[0], unit = short ?? unitOf(gap);
      const number = gap < 0 ? counted(start, own, unit) : undefined;
      if (number?.told) { if (BORN.test(spaced(key))) also.push(key); }
      else if (gap < 0) found.push({ key, unit, ...(number ? { as: number.key } : {}), first: times >= MOSTLY * cases.length ? first : null, ...timed });
    }
    // Nor is a planned time held against the steps near it, where a column says how late it was done.
    if (!planned || followed.has(key) || kind !== "days" && ofStep) continue;
    // The steps done nearest to it, in the cases that have it by then.
    const gaps = names.map((): number[] => []), seen = new Int32Array(names.length).fill(-1), done = startDateName(key) ? starts : ends, like = stepsNamedLike(key, names);
    let dated = 0;
    for (let index = 0; index < cases.length; index++) {
      let date = NaN;
      for (let at = offsets[index]; at < offsets[index + 1]; at++) {
        if (!Number.isNaN(exact[at])) { if (Number.isNaN(date)) dated++; date = exact[at]; }
        if (Number.isNaN(date) || Number.isNaN(done[at]) || seen[steps[at]] === index) continue;
        seen[steps[at]] = index;
        const gap = (kind === "days" ? Math.floor(done[at]) : done[at]) - date;
        gaps[steps[at]].push(kind === "clock" ? nearest(gap) : gap);
      }
    }
    yield;
    // What a number says of one of them it says of the others as well.
    const ofStepAlone = (step: number) => done.map((time, at) => steps[at] === step ? kind === "days" ? Math.floor(time) : time : NaN);
    const near = gaps.map((own, step) => ({ step, apart: own.length >= MOST_DID * dated ? middles(own)[1] : NaN, like: Boolean(like?.[step]) })).filter(({ apart }) => !Number.isNaN(apart));
    const held = near.sort((a, b) => Number(b.like) - Number(a.like) || a.apart - b.apart).slice(0, NEAR_STEPS).map(({ step, apart }): Compared & { when: number; unit: DateUnit } => ({ key, unit: kind === "days" ? unitOf(apart) : shortUnit(apart) ?? (kind === "clock" ? "minute" : unitOf(apart)), when: step, timed: true, ...(kind === "clock" ? { clock: true as const } : {}) }));
    const said = held.map(({ when, unit, clock }) => clock ? undefined : counted(ofStepAlone(when), kind === "days" ? days : exact, unit));
    if (!said.some((number) => number?.told)) found.push(...held.map((item, at) => said[at] ? { ...item, as: said[at].key } : item));
  }
  return found;
}
/** Whether a deadline lies as late as it does because of the very step that comes of it. */
function putOff({ by, above, cut }: Pick<Found, "by" | "above" | "cut">, { key, other, unit }: Compared, { before, now, from }: Pairs, came: Uint8Array, count: number): boolean {
  if (![key, other].some((name) => name !== undefined && (deadlineName(name) || plannedColumnName(name)))) return false;
  const cases = [0, 0], held = [0, 0];
  for (let one = 0; one < from.length; one++) if (from[one] >= 0) { const side = Number(holds({ by, above, limit: by === "side" ? 0 : cut.limit, unit }, before[one], now[one])); cases[side]++; held[side] += came[one * count + cut.place]; }
  return held[1] >= (1 - MOVED_IT) * cases[1] && held[0] <= MOVED_IT * cases[0];
}
/** Whether hardly any of the dates lies on the other side. */
function oneSided({ before, now, from }: Pairs, above: boolean): boolean {
  let all = 0, beyond = 0;
  for (let one = 0; one < from.length; one++) if (from[one] >= 0) { all++; if (above ? now[one] < before[one] : now[one] > before[one]) beyond++; }
  return beyond <= 0.02 * all;
}

/** Whether two columns say the same amount of the thing: they go up and down together, and neither is many times the other. */
function sameAmount(one: Float64Array, two: Float64Array, { cases, offsets }: Some): boolean {
  const a: number[] = [], b: number[] = [];
  for (let index = 0; index < cases.length; index++) {
    let first = NaN, second = NaN;
    for (let at = offsets[index]; at < offsets[index + 1]; at++) { if (!Number.isNaN(one[at])) first = one[at]; if (!Number.isNaN(two[at])) second = two[at]; }
    if (!Number.isNaN(first) && !Number.isNaN(second)) { a.push(first); b.push(second); }
  }
  if (a.length < 2 * FEWEST) return false;
  // Of amounts a few large ones would make up all of it.
  const logs = [a, b].every((own) => own.every((value) => value > 0)), [x, y] = [a, b].map((own) => logs ? own.map(Math.log) : own), mean = (own: readonly number[]) => own.reduce((sum, value) => sum + value, 0) / own.length, [atX, atY] = [mean(x), mean(y)];
  let both = 0, ofX = 0, ofY = 0;
  for (let index = 0; index < x.length; index++) { both += (x[index] - atX) * (y[index] - atY); ofX += (x[index] - atX) ** 2; ofY += (y[index] - atY) ** 2; }
  if (!(both / Math.sqrt(ofX * ofY) >= TOGETHER)) return false;
  return logs ? Math.abs(atX - atY) <= Math.log(TIMES_OTHER) : Math.abs(atX - atY) <= 2 * Math.sqrt(Math.max(ofX, ofY) / x.length);
}
/** Whether a column is what two others lie apart, in nearly all cases that have the three. */
function isGapOf(gap: Float64Array, one: Float64Array, two: Float64Array, { cases, offsets }: Some, within = 0): boolean {
  let all = 0, as = 0;
  for (let index = 0; index < cases.length; index++) {
    const [apart, first, second] = [gap, one, two].map((own) => { let last = NaN; for (let at = offsets[index]; at < offsets[index + 1]; at++) if (!Number.isNaN(own[at])) last = own[at]; return last; });
    if (Number.isNaN(apart + first + second) || first === second) continue;
    all++; if (Math.abs(Math.abs(first - second) - Math.abs(apart)) <= Math.max(within, 0.01 * Math.abs(first - second))) as++;
  }
  return all >= FEWEST && as >= MOSTLY * all;
}
/** Whether it is another text only where the cases went through some step between the two that others do without: who puts a call through sends it to another queue. */
function changedByStep({ offsets, steps }: Some, { before, now, from }: Pairs, since: number, width: number): boolean {
  const gone = new Int32Array(width), changed = new Int32Array(width), seen = new Int32Array(width).fill(-1);
  let both = 0, all = 0;
  for (let one = 0; one < from.length; one++) if (from[one] >= 0) {
    const other = Number(before[one] !== now[one]);
    both++; all += other;
    let at = offsets[one];
    while (steps[at] !== since) at++;
    for (at++; at < from[one]; at++) if (seen[steps[at]] !== one) { seen[steps[at]] = one; gone[steps[at]]++; changed[steps[at]] += other; }
  }
  return gone.some((cases, step) => cases <= USUAL * both && changed[step] >= BY_STEP * all);
}
/** Whether the first of two columns is known later than the second in most cases. */
function laterOf(one: Float64Array, two: Float64Array, { cases, offsets }: Some): boolean {
  const firstOf = (own: Float64Array, index: number) => { let at = offsets[index]; while (at < offsets[index + 1] && Number.isNaN(own[at])) at++; return at; };
  let later = 0;
  for (let index = 0; index < cases.length; index++) later += Math.sign(firstOf(one, index) - firstOf(two, index));
  return later > 0;
}
/** Whether one text at either step goes with the same about as clearly as that it is another one: "P1" at the later step, whatever it was before. */
function oneTextSays({ before, now, from }: Pairs, came: Uint8Array, count: number, { place, beyond }: Cut, errors: number): boolean {
  let all = 0, does = 0;
  const each = [new Map<number, [number, number]>(), new Map<number, [number, number]>()];
  for (let one = 0; one < from.length; one++) if (from[one] >= 0) {
    const did = came[one * count + place];
    all++; does += did;
    for (const [side, value] of [before[one], now[one]].entries()) { const own = each[side].get(value); if (own) { own[0]++; own[1] += did; } else each[side].set(value, [1, did]); }
  }
  return each.some((texts) => [...texts.values()].some(([cases, held]) => apart(held, cases, does - held, all - cases, errors) >= SIMPLER * beyond));
}

/** "3 days", "2 years" for 24 months. */
const timeWords = (limit: number, unit: DateUnit): string => { const [many, name] = unit === "month" && limit % 12 === 0 ? [limit / 12, "year"] : unit === "minute" && limit % 60 === 0 ? [limit / 60, "hour"] : [limit, unit]; return `${many.toLocaleString("en-US")} ${name}${many === 1 ? "" : "s"}`; };
/** "Confirmed Delivery 8 days or more after Requested Delivery", "Purchase Date 2 years or more before “Claim opened”", "an age of 75 or more (Date of Birth)". */
function dateWords({ key, other, by, above, limit, unit, first, under, when }: Beside & { unit: DateUnit }, names: readonly string[], step?: number): string {
  // Round LM-C347: "“Delivered” 15 minutes or more after promisedAt"; and said of that step already, "From “Delivered” with promisedAt 15 minutes or more before it".
  if (when !== undefined) { const far = by === "side" ? "" : `${under ? "less than " : ""}${timeWords(limit, unit)} ${under ? "" : "or more "}`; return step === when ? `${key} ${far}${above ? "before" : "after"} it` : `“${names[when]}” ${far}${above ? "after" : "before"} ${key}`; }
  const against = other ?? (first === null ? "the case began" : `“${names[first!]}”`), way = above ? "after" : "before";
  if (by === "side") return `${key} ${way} ${against}`;
  if (unit !== "day" && !isShort(unit) && !above && BORN.test(spaced(key))) { const age = unit === "year" ? String(limit) : timeWords(limit, unit); return `an age ${under ? `under ${age}` : `of ${age} or more`}${other === undefined ? "" : ` at “${other}”`} (${key})`; }
  return `${key} ${under ? "less than " : ""}${timeWords(limit, unit)} ${under ? "" : "or more "}${way} ${against}`;
}
/** Of a value that changes: "Assignment group changed 3 times or more". */
const changeWords = ({ key, by, limit, done }: Beside): string => done !== undefined ? `“${key}” ${limit === 2 ? "twice" : `${limit} times`} or more` : by === "back" ? `${key} back to an earlier one` : `${key} changed ${limit === 1 ? "on the way" : `${limit === 2 ? "twice" : `${limit} times`} or more`}`;

const ordinal = (place: number): string => `${place}${place % 100 > 10 && place % 100 < 14 ? "th" : ["th", "st", "nd", "rd"][place % 10] ?? "th"}`;
/** Round LM-C350: "whose last one with the same Customer took 20 days or more", "whose last two with the same Patient both went through “Missed”"; round LM-C349: "whose last one with the same Patient went through “No-show”", "whose last one with the same Lift had Done by “Partner”"; round LM-C348: "that begin less than 14 days after the last one with the same Customer ID ended", "that are the 3rd or later with the same Machine". */
function againWords({ key, limit, above, again }: Beside): string {
  const same = `with the same ${key}`, { by, each = "day", step, column, value } = again!;
  if (by === "step") return `whose last one ${same} went through “${step}”`;
  if (by === "value") return `whose last one ${same} had ${column} “${value}”`;
  if (by === "streak") return `whose last ${limit === 2 ? "two" : limit} ${same} ${limit === 2 ? "both" : "all"} went through “${step}”`;
  if (by === "took") return `whose last one ${same} took ${above ? `${timeWords(limit, each)} or more` : `less than ${timeWords(limit, each)}`}`;
  if (by === "open") return `that begin while another one ${same} is open`;
  return by === "nth" ? limit === 2 ? `that are not the first ${same}` : `that are the ${ordinal(limit)} or later ${same}` : `that begin less than ${timeWords(limit, each)} after the last one ${same} ${by}`;
}
/** What stands between "cases" and those words. */
export const casesWith = (beside?: Beside): string => beside?.by === "again" ? "" : "with ";

/** `from`: said of the later step already ("From “Rechnung” with …"). "Invoice Amount above PO Amount", "Temp °C 4 or more higher", with where: " at “Unloaded” than at “Loaded”". */
export function besideWords(beside: Beside, names: readonly string[], from = false, step?: number): [string, string] {
  const { key, other, since, at, by, above, limit, unit } = beside;
  if (unit) return [dateWords({ ...beside, unit }, names, from ? step : undefined), ""];
  if (by === "times" || by === "back") return [changeWords(beside), ""];
  if (by === "again") return [againWords(beside), ""];
  const there = at === undefined || from ? "" : ` at “${names[at]}”`, far = by === "side" || by === "changed" ? "" : `${by === "share" ? fromWords(limit).replace(/[\d.,]+/u, "$&%") : fromWords(limit)} `;
  if (by === "changed") return [`another ${key}`, `${there} than at “${names[since!]}”`];
  return other === undefined ? [`${far ? key : `a ${above ? "higher" : "lower"} ${key}`}${far && ` ${far}${above ? "higher" : "lower"}`}`, `${there} than at “${names[since!]}”`] : [`${key} ${far}${above ? "above" : "below"} ${other}`, there];
}
