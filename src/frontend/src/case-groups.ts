// Round LM-C66: the groups of cases two of which can be compared: by the
// values of a column, by when the cases started, by a step they go through
// or repeat, by who worked on them, by how long they take, or the cases the
// filters keep against those they leave out.

import { codedColumn } from "./event-codes";
import { bandWords, type NumberBand } from "./number-bands";
import { caseValues, comparedColumns, OWNER_KEY, saysNothing, rowsOfCases, rowTest, type AttributeBreakdown, type SpanMeasure } from "./attribute-breakdown";
import { onlyFewSlow } from "./far-longer";
import { flatSpan, type FlatCases, type KeptLog } from "./flat-cases";
import { brokenWords, ruleKey, ruleWords, type CaseRule, type RuleResult } from "./case-rules";
import { lastingSlices } from "./lasting";
import { countTarget, MET, MISSED, RUNNING, targetCasesWords, targetHead, targetLateHead, type TargetResult } from "./case-target";
import { AN_END, THE_OTHERS, type CaseSides, type GroupName, type Pair } from "./compare";
import { beforeClosing, closingStep } from "./closing-step";
import { saysDoneYet } from "./case-columns";
import { cameLater, cameWithAStep } from "./given-late";
import { clockDay, clockOffset, clockText, UTC_CLOCK, type LogClock } from "./log-clock";
import { groupsTogether, idsTogether } from "./joined-groups";
import { joinedGroup } from "./joined-parts";
import { SMALLER, smallerGroup } from "./smaller-groups";
import { cellAt, cellIn, doerIn, leanLog } from "./lean-cases";
import { isMadeUp, MADE_UP_DAY, madeUpDay, madeUpWeek } from "./made-up-day";
import { numberOfOne } from "./measures";
import { namesPeriods } from "./period-values";
import { askedAfterOf } from "./asked-after";
import { saidOverOf } from "./said-over";
import { sameEndSlices } from "./same-ends";
import { inChunks, sharedSlices, wholly, type Slices } from "./slices";
import type { Trace } from "./types";
import { hasMonths, hourAndDay, monthPlace, WEEKDAYS as LONG_WEEKDAYS, weekUnits } from "./week-times";
import { longByStepsSlices, type LongBySteps } from "./long-by-steps";

/** One group to pick: its cases are found when it is picked (`holds`, by the case's position). */
export interface CaseGroup {
  id: string;
  name: GroupName;
  /** Its cases, when known without looking (shown in the list). */
  cases?: number;
  holds: (index: number) => boolean;
  /** Round QD: of a value each step has one of its own of, whether the step at a place of the case has it: cases of many steps come to more of them (as-many-steps.ts). */
  inEvent?: (index: number, event: number) => boolean;
  /** The step every one of its cases goes through (or repeats): no finding of the comparison. */
  given?: number;
  /** Round SM: of several groups put together their steps. */
  givens?: readonly number[];
  /** Round SM: the groups it is put together from (joined-groups.ts). */
  parts?: readonly CaseGroup[];
  /** Round SN: all the groups beyond those shown side by side, and how many they are (smaller-groups.ts). */
  smaller?: number;
  /** Round SM: the values of the column its cases have, as written, where a filter can go by them. */
  values?: readonly string[];
  /** Round LM-C209: of an end the steps that are done in either order there, `given` the last (same-ends.ts). */
  alike?: readonly number[];
  /** Round LM-C68: a period's first day ("2025-03-01"); of a log of one day its first hour ("2025-03-01T14:00"). */
  from?: string;
  /** Round LM-C149: a month (or week) to pick beside the weeks (or days) a change is looked for by; not among those side by side. */
  whole?: true;
  /** Round LM-C114: the numbers of a range. */
  band?: NumberBand;
  /** Round LM-C208: a month, a year or the like of a column of dates. */
  period?: true;
}

/** Something the cases are told apart by. */
export interface Grouping {
  id: string;
  label: string;
  /** "Columns" of the log, or what Minera reads from every log. */
  column: boolean;
  groups: readonly CaseGroup[];
  /** Round LM-C162: a column of numbers of their own (an order number), whose cases are only told apart by whether they have one. */
  lacking?: true;
  /** Round OS: a column a case has several values of, most of them not among the groups: whoever looks at one of 9,000 products mostly looks at more of them. */
  fewOfMany?: true;
  /** Round SL: the groups there are beyond those listed, the most cases first, and how many: of 400 vendors only 100 could be picked. */
  rest?: { size: number; groups: () => readonly CaseGroup[]; /** Round SM: marks the cases in any of these, by id, in one look at the log. */ holding: (ids: ReadonlySet<string>) => Uint8Array };
  /** Round LM-C286: a column whose values come with a step on the way: a case without one is not there yet, or never got there. */
  toCome?: true;
  /** Round LM-C199: of how they end, the step that then closes them (closing-step.ts). */
  closing?: number;
  /** Round LM-C278: of how they end, that the cases last until something ends them (lasting.ts): those that still go on are a group like the others. */
  lasting?: true;
  /** Round LM-C105: the group to begin with, where that is not the first. */
  first?: string;
  /** Round MV: calls `into` with the place in `groups` of each group the case is in, once each: every group's cases in one look at a case. */
  placesOf?: (index: number, into: (place: number) => void) => void;
}

/** The other side when none is picked: every other case. */
export const OTHERS = "others";
/** Round LM-C67: the first side when every group is looked at, each beside all the other cases (group-overview.ts). */
export const EVERY = "\u0000every";
/** Round LM-C67: the cases of this log beside those of a log opened before it. */
export const LOGS = "log";
/** Round LM-C110: the cases that break a rule and those that keep it. */
export const RULES = "rules";
export const brokenGroup = (rule: CaseRule): string => `broken:${ruleKey(rule)}`, keptGroup = (rule: CaseRule): string => `kept:${ruleKey(rule)}`;
/** Round LM-C112: whether people worked on the cases, or systems did it all. */
export const HANDS = "hands";
/** The cases without a value in a column. */
export const NO_VALUE_GROUP = "\u0000none";
/** What a group of cases is set beside at first: those that break a rule beside those that keep it, any other beside all the other cases. */
export const besideAtFirst = (id: string): string => id.startsWith("broken:") ? `kept:${id.slice(7)}` : OTHERS;
/** "filter", LOGS, RULES, HANDS, "duration", "start", "weekday", "daytime", "monthpart", "step", "end", "resource", or a column ("case:region", "event:Team"). */
export type GroupingId = string;

/** What is compared: a grouping and two of its groups (null: not picked yet, the first one; OTHERS for the rest). */
export interface CompareChoice { by: GroupingId | null; a: string | null; b: string; since: string | null; /** Round LM-C67: steps of two logs that are one under two names. */ same?: readonly (readonly [string, string])[]; /** Round LM-C124: the groups side by side one of which was clicked to come here, and to go back to. */ back?: GroupingId; /** Round RA: what was compared before cases were kept from there, for where that filter is gone again. */ before?: CompareChoice; }

export const NO_CHOICE: CompareChoice = { by: null, a: null, b: OTHERS, since: null };

/** Whether a grouping's groups can be looked at side by side: more than two of them (of logs too, since LM-C71), and not picked by how long they take or a rule. */
export const manyGroups = (grouping: Grouping): boolean => grouping.id !== "duration" && grouping.id !== RULES && grouping.id !== HANDS && everyGroup(grouping).length > 2;

/** The groups shown side by side: the periods of when cases started (not the two around a day), every value of a column. */
export const everyGroup = (grouping: Grouping): readonly CaseGroup[] => grouping.id === "start" ? grouping.groups.filter((group) => group.id.startsWith("period:") && !group.whole) : grouping.groups;

/** Each case's first and last time (ms; NaN without one) and its duration in seconds. */
export interface CaseSpans { first: Float64Array; last: Float64Array; seconds: Float64Array; }

export function caseSpanSlices(cases: FlatCases, measure: SpanMeasure): Slices<CaseSpans> {
  // Round NA: worked out once for the views that ask for it.
  return spanCasesOf(cases, [measure], () => spanCases(cases, measure));
}
const spanCasesOf = sharedSlices<CaseSpans>();
/** Round RU: whether the cases of the log take longer by how many steps they have, whichever these are (long-by-steps.ts). */
export const longByStepsOf = (cases: FlatCases, measure: SpanMeasure): Slices<LongBySteps | null> => byStepsOf(cases, [measure], function* () {
  const { offsets, steps, names } = cases, { seconds } = yield* caseSpanSlices(cases, measure), timed: number[] = [];
  for (let index = 0; index < seconds.length; index++) if (!Number.isNaN(seconds[index])) timed.push(index);
  return yield* longByStepsSlices(timed, (index) => steps.subarray(offsets[index], offsets[index + 1]), seconds, names.length);
});
const byStepsOf = sharedSlices<LongBySteps | null>();

function* spanCases(cases: FlatCases, measure: SpanMeasure): Slices<CaseSpans> {
  const size = cases.ids.length, { offsets, ends, starts } = cases;
  const first = new Float64Array(size).fill(NaN), last = new Float64Array(size).fill(NaN), seconds = new Float64Array(size).fill(NaN);
  yield* inChunks(size, (from, to) => {
    for (let index = from; index < to; index++) {
      let low = Infinity, high = -Infinity;
      for (let at = offsets[index]; at < offsets[index + 1]; at++) {
        const end = ends[at];
        if (Number.isNaN(end)) continue;
        if (end > high) high = end;
        const start = starts && starts[at] <= end ? starts[at] : end;
        if (start < low) low = start;
      }
      if (low <= high) { first[index] = low; last[index] = high; seconds[index] = measure(low, high); }
    }
  });
  return { first, last, seconds };
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
/** Resources and steps listed to pick from. */
const LISTED = 200;

/** Cases the few far slower ones are looked for among, and how many there must be of them for Compare to begin with them. */
const FAR_AMONG = 100, FAR_FIRST = 12;
/** Cases by how long they take: the slowest and the fastest quarter, the slowest tenth. Null when they all take as long. */
function durationGrouping(spans: CaseSpans, duration: (seconds: number) => string, targets: readonly TargetResult[]): Grouping | null {
  const { seconds } = spans, sorted = seconds.filter((value) => !Number.isNaN(value)).sort();
  const groups: CaseGroup[] = [];
  // Round LM-C68: the cases that miss their target, and those that keep it (not those still running within it).
  for (const { target, met: did } of targets) for (const met of [false, true]) {
    const state = met ? MET : MISSED, kept = countTarget({ met: did }), cases = met ? kept.met : kept.missed;
    const short = met ? targetHead(target) : targetLateHead(target);
    if (cases > 0 && cases < seconds.length) groups.push({ id: `${met ? "within" : "over"}${target.id === "0" ? "" : target.id}`, cases, holds: (index) => did[index] === state, name: { short, words: targetCasesWords(target, met) } });
  }
  const found = (): Grouping | null => groups.length ? { id: "duration", label: "How long they take", column: false, groups } : null;
  if (sorted.length < 8 || sorted[0] === sorted[sorted.length - 1]) return found();
  const add = (id: string, words: string, share: number, slow: boolean) => {
    const rank = Math.max(1, Math.round(sorted.length * share));
    const limit = slow ? sorted[sorted.length - rank] : sorted[rank - 1];
    // Many cases of one duration at the limit all belong to the group, or (when that makes it far larger) none of them.
    const count = (inside: (value: number) => boolean) => sorted.reduce((sum, value) => sum + (inside(value) ? 1 : 0), 0);
    const wide = slow ? (value: number) => value >= limit : (value: number) => value <= limit;
    const tight = slow ? (value: number) => value > limit : (value: number) => value < limit;
    const inside = count(wide) <= 1.5 * rank ? wide : tight, cases = count(inside);
    if (cases === 0 || cases === sorted.length) return;
    groups.push({ id, cases, holds: (index) => inside(seconds[index]),
      name: { short: words.charAt(0).toUpperCase() + words.slice(1), words: `the ${words} of the cases (${inside === wide ? slow ? `${duration(limit)} or longer` : `up to ${duration(limit)}` : slow ? `over ${duration(limit)}` : `under ${duration(limit)}`})` } });
  };
  // Round QS: a quarter that is ordinary cases for the most part says nothing of the few that are slow, so those come first where they are enough to be told of.
  const far = sorted.length >= FAR_AMONG ? onlyFewSlow(sorted) : null, few = far === null ? 0 : sorted.reduce((sum, value) => sum + (value > far ? 1 : 0), 0);
  const addFar = () => { groups.push({ id: "far", cases: few, holds: (index) => seconds[index] > far!, name: { short: "Far slower", words: `the few cases that took far longer (over ${duration(far!)})` } }); };
  if (few >= FAR_FIRST) addFar();
  add("slow4", "slowest quarter", 0.25, true);
  add("slow10", "slowest tenth", 0.1, true);
  if (few > 0 && few < FAR_FIRST) addFar();
  add("fast4", "fastest quarter", 0.25, false);
  return found();
}

/** "2025-03-01" as "1 Mar 2025", "2025-03-01T14:00" as "1 Mar 2025, 14:00" (round LM-C100; on the day made up for times without one "14:00"). */
export function dayWords(day: string): string {
  const [date, time] = day.split("T"), [year, month, number] = date.split("-").map(Number);
  return time && date === MADE_UP_DAY ? time : `${number} ${MONTHS[month - 1]} ${year}${time ? `, ${time}` : ""}`;
}

const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"], DAY = 86_400_000, MINUTES = 1440;

/** How the periods of when cases started are told: which one a time ("2025-03-04T14:05") falls in, its name and its first moment. */
interface StartPeriods { of: (time: string) => string; name: (period: string) => GroupName; from: (period: string) => string; }

/** Whether cases started from the first to the last of these moments ("2000-01-03T08:05") are on made-up days. */
const madeUpLog = (first: string, last: string) => isMadeUp(Date.parse(`${first}Z`), Date.parse(`${last}Z`));

/**
 * Round LM-C227: whether the cases of a log on made-up days all begin at about the same time: within what a typical one takes. Counted in
 * minutes from the patient's own admission, the arrival is on the evening before for all of them, hours before for some: "since
 * 21:30 cases take 2.6 hours less" said that who came shortly before the admission waited shortly for it. None came later than another.
 */
export function beginTogether({ first, last }: Pick<CaseSpans, "first" | "last">): boolean {
  let from = Infinity, to = -Infinity;
  for (let index = 0; index < first.length; index++) if (first[index] < from) from = first[index];
  if (!isMadeUp(from, from)) return false;
  for (let index = 0; index < last.length; index++) if (last[index] > to) to = last[index];
  if (!isMadeUp(from, to)) return false;
  const known = first.filter((time) => !Number.isNaN(time)).sort(), took = first.map((time, index) => last[index] - time).filter((time) => !Number.isNaN(time)).sort();
  return known[Math.floor(known.length * 0.95)] - known[Math.floor(known.length * 0.05)] < took[Math.floor(took.length / 2)];
}

/** The days a log may last to be looked through by its days, and by its weeks. */
const DAYS_TOLD = 27, WEEKS_TOLD = 124;
/** Round LM-C151: the days a log may last to be looked through by parts of its days, and the hours of one. */
const PARTS_TOLD = 4, PART_HOURS = 6;
/** Round LM-C150: the minutes (below a whole day, so that no hour comes twice) a log may last to be told by the time of day; and how fine, by how long it lasts. */
const DAY_TOLD = 23 * 60, FINE_MINUTES: readonly [upTo: number, size: number][] = [[45, 5], [120, 15], [300, 30], [Infinity, 60]];
const minutesBetween = (first: string, last: string) => (Date.parse(`${last}Z`) - Date.parse(`${first}Z`)) / 60_000;
/** Whether the cases are parted at a time of day: of one day, or of one night ("22:00" to "5:30"). */
const withinADay = (first: string, last: string) => first.slice(0, 10) === last.slice(0, 10) || minutesBetween(first, last) <= DAY_TOLD;

/**
 * Months, quarters or years; round LM-C100: of a log of one month its weeks, of two weeks its days, and of a day its
 * hours, which had no periods to look at. Round LM-C149: `fine` gives the periods shown side by side and looked
 * through for a change, which takes four of them; three weeks or a quarter had three. So days up to four weeks and
 * weeks up to four months; the weeks and months stay to be picked. Round LM-C150: a morning had three or four hours, and
 * nothing was ever found in it; it is looked through by half or quarter hours. A night is one, not two days.
 * Round LM-C151: a weekend's festival had three days, and nothing was found in it either; two to four days are looked
 * through by their mornings, afternoons and evenings, where the times tell the hour (`clocked`).
 */
function startPeriods(first: string, last: string, byMonth = false, fine = false, clocked = true): StartPeriods {
  const at = (day: string) => Date.parse(`${day.slice(0, 10)}T00:00:00Z`), dayOf = (time: number) => new Date(time).toISOString().slice(0, 10);
  const monthOf = (day: string) => Number(day.slice(0, 4)) * 12 + Number(day.slice(5, 7)) - 1;
  if (withinADay(first, last)) {
    const lasts = minutesBetween(first, last), finest = FINE_MINUTES.find(([upTo]) => lasts <= upTo)![1], size = fine ? finest : 60;
    const moment = (time: string, later = 0) => new Date(Math.floor(Date.parse(`${time.slice(0, 16)}Z`) / (size * 60_000)) * size * 60_000 + later * 60_000).toISOString().slice(0, 16);
    return { of: (time) => moment(time), from: (start) => start, name: (start) => {
      const from = start.slice(11), to = moment(start, size).slice(11);
      // An hour beside its quarters is "10:00–11:00", as the first of them is "10:00".
      return { short: size > finest ? `${from}–${to}` : from, words: `cases started from ${from} to ${to}`, since: from };
    } };
  }
  const days = Math.round((at(last) - at(first)) / DAY) + 1, months = monthOf(last) - monthOf(first) + 1;
  if (fine && clocked && days <= PARTS_TOLD) {
    const whole = startPeriods(first, last), text = (hour: number) => `${String(hour).padStart(2, "0")}:00`;
    return { of: (time) => `${time.slice(0, 11)}${text(Math.floor(Number(time.slice(11, 13)) / PART_HOURS) * PART_HOURS)}`, from: (part) => part, name: (part) => {
      const day = whole.name(part.slice(0, 10)), from = part.slice(11), short = `${day.short}, ${from}`;
      return { short, words: `${day.words} from ${from} to ${text(Number(from.slice(0, 2)) + PART_HOURS)}`, since: day.since ? `${day.since}, ${from}` : short };
    } };
  }
  // Round LM-C102: on made-up days the third is "day 3" and the fourth week "week 4", not "Wed 5 Jan" and "Week of 24 Jan".
  if (days > 1 && madeUpLog(first, last)) return days <= (fine ? DAYS_TOLD : 14)
    ? { of: (time) => time.slice(0, 10), from: (day) => day, name: (day) => { const words = `day ${madeUpDay(at(day))}`; return { short: `D${words.slice(1)}`, words: `cases started on ${words}`, since: words }; } }
    : { of: (time) => dayOf(at(time) - ((madeUpDay(at(time)) - 1) % 7) * DAY), from: (week) => week, name: (week) => { const words = `week ${madeUpWeek(at(week))}`; return { short: `W${words.slice(1)}`, words: `cases started in ${words}`, since: words }; } };
  if (days <= (fine ? DAYS_TOLD : 14)) return { of: (time) => time.slice(0, 10), from: (day) => day, name: (day) => {
    const date = new Date(at(day));
    return { short: `${WEEKDAYS[date.getUTCDay()]} ${date.getUTCDate()} ${MONTHS[date.getUTCMonth()]}`, words: `cases started on ${dayWords(day)}` };
  } };
  if (months === 1 || fine && days <= WEEKS_TOLD) return { of: (time) => dayOf(at(time) - ((new Date(at(time)).getUTCDay() + 6) % 7) * DAY), from: (week) => week, name: (week) => {
    const date = new Date(at(week)), words = `${date.getUTCDate()} ${MONTHS[date.getUTCMonth()]}`;
    return { short: `Week of ${words}`, words: `cases started in the week of ${dayWords(week)}`, since: `the week of ${words}` };
  } };
  // Round LM-C131: three years by their months: a winter, a new form in September are gone in quarters.
  const size = months <= (byMonth ? 120 : 36) ? 1 : months <= 72 ? 3 : 12, monthText = (month: number) => `${String(Math.floor(month / 12)).padStart(4, "0")}-${String(month % 12 + 1).padStart(2, "0")}-01`;
  return { of: (time) => monthText(Math.floor(monthOf(time) / size) * size), from: (month) => month, name: (month) => {
    const year = Number(month.slice(0, 4)), place = Number(month.slice(5, 7)) - 1;
    const short = size === 1 ? `${MONTHS[place]} ${year}` : size === 3 ? `Q${Math.floor(place / 3) + 1} ${year}` : String(year);
    return { short, words: `cases started in ${short}` };
  } };
}

/** Cases by when they started: from a day on (against those before it), or in one of the log's months (hours, days, weeks, quarters, years). */
export const startGrouping = (spans: CaseSpans, clock: LogClock, since: string | null): Grouping | null => wholly(startGroupingSlices(spans, clock, since));

/** Round MV: `startGrouping` in slices, and each case's period read once: asking every period of a year whether it holds a case wrote out the case's month again for each. */
/** `byMonth`: months for logs of up to ten years, where quarters or years would be shown. */
export function startGroupingSlices(spans: CaseSpans, clock: LogClock, since: string | null, byMonth = false): Slices<Grouping | null> {
  // Round NA: worked out once for the views that ask for it.
  return groupByStartOf(spans, [clock, since, byMonth], () => groupByStart(spans, clock, since, byMonth));
}
const groupByStartOf = sharedSlices<Grouping | null>();

function* groupByStart(spans: CaseSpans, clock: LogClock, since: string | null, byMonth: boolean): Slices<Grouping | null> {
  // Round PJ: each case's start as a number of minutes on the log's clock. They were texts, each cut up and put together again to be told its week: 0.5 s of 600,000 cases, for everyone who asked.
  const size = spans.first.length, times = new Float64Array(size).fill(NaN);
  let earliest = Infinity, latest = -Infinity, cases = 0, clocked = false;
  yield* inChunks(size, (from, to) => {
    for (let index = from; index < to; index++) {
      const time = spans.first[index];
      if (Number.isNaN(time)) continue;
      const minute = times[index] = Math.floor((time + clockOffset(clock, time) * 60_000) / 60_000);
      cases++;
      if (minute < earliest) earliest = minute;
      if (minute > latest) latest = minute;
      clocked ||= minute % MINUTES !== 0;
    }
  });
  if (!cases || beginTogether(spans)) return null;
  const textOf = (minute: number) => clockText(UTC_CLOCK, minute * 60_000, "minute").replace(" ", "T"), first = textOf(earliest), last = textOf(latest);
  const periods = startPeriods(first, last, byMonth, !byMonth, clocked), larger = startPeriods(first, last, byMonth), wholes = [first, last].every((time) => larger.name(larger.of(time)).short === periods.name(periods.of(time)).short) ? null : new Map<string, number>();
  // A day's cases are parted at an hour (or a part of one), longer logs at a day.
  const oneDay = withinADay(first, last), moment = oneDay ? periods.of : (time: string) => time.slice(0, 10);
  if (moment(first) === moment(last)) return null;
  // All minutes of a day are in the same periods; those of a day itself, and of the few days told by their parts, are looked at one by one.
  const together = oneDay || Math.floor(latest / MINUTES) - Math.floor(earliest / MINUTES) < PARTS_TOLD ? 1 : MINUTES, placeOf = new Map<number, number>(), held: number[] = [], own = new Int32Array(size).fill(-1);
  yield* inChunks(size, (lower, upper) => {
    for (let index = lower; index < upper; index++) {
      if (Number.isNaN(times[index])) continue;
      const span = Math.floor(times[index] / together);
      let place = placeOf.get(span);
      if (place === undefined) { placeOf.set(span, place = held.length); held.push(0); }
      own[index] = place;
      held[place]++;
    }
  });
  const counts = new Map<string, number>(), moments = new Map<string, number>(), periodAt: string[] = [], wholeAt: string[] = [], more = (all: Map<string, number>, name: string, place: number) => { all.set(name, (all.get(name) ?? 0) + held[place]); return name; };
  for (const [span, place] of placeOf) {
    const time = textOf(span * together);
    periodAt[place] = more(counts, periods.of(time), place);
    more(moments, moment(time), place);
    if (wholes) wholeAt[place] = more(wholes, larger.of(time), place);
  }
  const from = since && since > first && since <= last ? since : middleOf(moments, cases);
  const madeUp = !oneDay && madeUpLog(first, last), said = (day: string) => madeUp ? `day ${madeUpDay(Date.parse(day))}` : dayWords(day);
  // The first minute that is not before it.
  let begin = earliest, until = latest + 1;
  while (begin < until) { const mid = Math.floor((begin + until) / 2); if (textOf(mid) >= from) until = mid; else begin = mid + 1; }
  let later = 0;
  for (let index = 0; index < size; index++) if (times[index] >= begin) later++;
  const groupsOf = (counted: ReadonlyMap<string, number>, by: StartPeriods, periodAt: readonly string[], more: Partial<CaseGroup> = {}) => counted.size > 1 ? [...counted].sort((a, b) => a[0] < b[0] ? -1 : 1).map(([period, cases]): CaseGroup => {
    const name = by.name(period), those = Uint8Array.from(periodAt, (one) => Number(one === period));
    return { id: `period:${name.short}`, cases, from: by.from(period), holds: (index) => those[own[index]] === 1, name, ...more };
  }) : [];
  return { id: "start", label: "When they started", column: false, groups: [
    { id: "since", from, cases: later, holds: (index) => times[index] >= begin, name: { short: `From ${said(from)} on`, words: `cases started from ${said(from)} on` } },
    { id: "before", from, cases: cases - later, holds: (index) => times[index] < begin, name: { short: `Before ${said(from)}`, words: `cases started before ${said(from)}` } },
    ...(wholes ? groupsOf(wholes, larger, wholeAt, { whole: true }) : []), ...groupsOf(counts, periods, periodAt),
  ] };
}

/** Parts of the day, by the hours they begin at. */
const DAY_PARTS = [[0, "At night"], [6, "In the morning"], [12, "In the afternoon"], [18, "In the evening"]] as const;

/** Round LM-C156: parts of the month, by how many of its days (monthPlace) they begin after. */
const MONTH_PARTS = [[0, "First 5 days", "in the first 5 days of a month"], [5, "In between", "neither in the first nor the last 5 days of a month"], [26, "Last 5 days", "in the last 5 days of a month"]] as const;

/** Round LM-C127: cases by the weekday they started on, and by the time of the day, where the log's times tell (week-times.ts). */
function weekGroupings(cases: FlatCases, { first }: CaseSpans, clock: LogClock): Grouping[] {
  const units = weekUnits(cases, clock), size = cases.ids.length, months = hasMonths(cases);
  if (!units.length && !months) return [];
  const month = new Int8Array(size).fill(-1), day = new Int8Array(size).fill(-1), part = new Int8Array(size).fill(-1);
  for (let index = 0; index < size; index++) {
    if (Number.isNaN(first[index])) continue;
    const [hour, weekday] = hourAndDay(clock, first[index]);
    day[index] = weekday; part[index] = Math.floor(hour / 6);
    if (months) { const [place] = monthPlace(clock, first[index]); month[index] = place < 5 ? 0 : place < 26 ? 1 : 2; }
  }
  const grouping = (id: string, label: string, places: Int8Array, names: readonly GroupName[]): Grouping | null => {
    const counts = new Array<number>(names.length).fill(0);
    for (const place of places) if (place >= 0) counts[place]++;
    const groups = names.flatMap((name, place): CaseGroup[] => counts[place] ? [{ id: `${id}:${place}`, cases: counts[place], name, holds: (index) => places[index] === place }] : []);
    return groups.length > 1 ? { id, label, column: false, groups } : null;
  };
  return [
    units.includes("day") ? grouping("weekday", "The weekday they started", day, LONG_WEEKDAYS.map((name) => ({ short: name, words: `cases started on a ${name}` }))) : null,
    units.includes("hour") ? grouping("daytime", "The time of day they started", part, DAY_PARTS.map(([from, name]) => ({ short: `${name}, ${from}:00–${from + 6}:00`, words: `cases started between ${from}:00 and ${from + 6}:00` }))) : null,
    months ? grouping("monthpart", "The part of the month they started", month, MONTH_PARTS.map(([, short, words]) => ({ short, words: `cases started ${words}` }))) : null,
  ].filter((found): found is Grouping => found !== null);
}

/** The day (or hour) that parts the cases about in half: the first one after the earliest with half the cases before it. */
function middleOf(counts: ReadonlyMap<string, number>, cases: number): string {
  const sorted = [...counts.keys()].sort(), half = Math.floor(cases / 2);
  let at = 0;
  for (let before = counts.get(sorted[0])!; before <= half; before += counts.get(sorted[at])!) at++;
  return sorted[Math.max(1, at)];
}

/** Cases by a step they go through, or do more than once. */
function stepGrouping(cases: FlatCases, running: Uint8Array | null = null): Grouping | null {
  const { names, offsets, steps } = cases, size = cases.ids.length;
  const through = new Int32Array(names.length), again = new Int32Array(names.length), seen = new Int32Array(names.length).fill(-1), twice = new Int32Array(names.length).fill(-1), throughOpen = new Int32Array(names.length), againOpen = new Int32Array(names.length);
  let open = 0;
  for (let index = 0; index < size; index++) {
    const still = running?.[index] === RUNNING ? 1 : 0;
    open += still;
    for (let at = offsets[index]; at < offsets[index + 1]; at++) {
      const step = steps[at];
      if (seen[step] !== index) { seen[step] = index; through[step]++; throughOpen[step] += still; } else if (twice[step] !== index) { twice[step] = index; again[step]++; againOpen[step] += still; }
    }
  }
  const times = (index: number, step: number) => { let found = 0; for (let at = offsets[index]; at < offsets[index + 1]; at++) if (steps[at] === step) found++; return found; };
  const listed = (counts: Int32Array) => names.map((_, step) => step).filter((step) => counts[step] > 0 && counts[step] < size).sort((a, b) => counts[b] - counts[a] || a - b).slice(0, LISTED);
  const groups: CaseGroup[] = [
    ...listed(through).map((step): CaseGroup => ({ id: `through:${names[step]}`, cases: through[step], given: step, holds: (index) => times(index, step) > 0,
      name: { short: `With “${names[step]}”`, words: `cases going through “${names[step]}”` } })),
    ...listed(again).map((step): CaseGroup => ({ id: `again:${names[step]}`, cases: again[step], given: step, holds: (index) => times(index, step) > 1,
      name: { short: `“${names[step]}” repeated`, words: `cases doing “${names[step]}” more than once` } })),
  ];
  // Round LM-C105: to begin with, the step that parts the cases most evenly: the first of the list is one nearly all go through.
  // Round SL: among those that are over: "Paid" parted them most evenly, from all that still run.
  const apart = (group: CaseGroup) => { const own = group.cases! - (group.id.startsWith("again:") ? againOpen : throughOpen)[group.given!]; return Math.min(own, size - open - own); };
  const first = groups.length ? groups.reduce((best, group) => apart(group) > apart(best) ? group : best).id : undefined;
  // The groups by the step they go through, the first ones listed.
  const placed = new Int32Array(names.length).fill(-1), met = new Int32Array(groups.length);
  let look = 0;
  groups.forEach((group, place) => { if (group.id === `through:${names[group.given!]}`) placed[group.given!] = place; });
  return groups.length ? { id: "step", label: "The steps they take", column: false, groups, first, placesOf: (index, into) => {
    look++;
    for (let at = offsets[index]; at < offsets[index + 1]; at++) { const place = placed[steps[at]]; if (place >= 0 && met[place] !== look) { met[place] = look; into(place); } }
  } } : null;
}

/**
 * Round LM-C122: cases by the step they end with, the most common end first, and those that probably still run. "What do
 * the declined ones have in common" was only to be had of the cases that go through a step, not of those that end there.
 */
export function endGrouping(cases: FlatCases, running: Uint8Array): Grouping | null {
  const { names, offsets, steps, ids } = cases, size = ids.length, end = new Int32Array(size).fill(-1), counts = new Int32Array(names.length);
  // Round LM-C199: where nearly all are closed, by what they did before that.
  const closing = closingStep({ names, offsets, steps, ids }, (index) => running[index] !== RUNNING);
  // Round LM-C208: those declined by that, not by the call that is closed a minute later.
  const said = closing === null ? wholly(saidOverOf({ names, offsets, steps, ids })) : null;
  // Round LM-C211: and those the customer rates by what was done, not by whether they rate it.
  const asked = closing === null ? wholly(askedAfterOf({ names, offsets, steps, ids })) : null;
  let open = 0;
  for (let index = 0; index < size; index++) {
    if (running[index] === RUNNING) { open++; continue; }
    if (said && said[index] >= 0) { counts[end[index] = said[index]]++; continue; }
    if (asked && asked.endsAt[index] >= 0) { counts[end[index] = asked.endsAt[index]]++; continue; }
    const last = beforeClosing(offsets, steps, index, closing);
    if (last > offsets[index]) counts[end[index] = steps[last - 1]]++;
  }
  // Round LM-C209: steps done in either order at the end are one end, and the commonest of them stands for it.
  const same = wholly(sameEndSlices({ names, offsets, steps }, end));
  if (same) {
    for (let index = 0; index < size; index++) if (end[index] >= 0) end[index] = same.get(end[index])?.at(-1) ?? end[index];
    for (const own of new Set(same.values())) for (const step of own.slice(0, -1)) { counts[own[own.length - 1]] += counts[step]; counts[step] = 0; }
  }
  const nameOf = (step: number, join: string) => (same?.get(step) ?? [step]).map((own) => names[own]).join(join);
  // Cases that stop somewhere on the way, a few at each step, are one group.
  const ended = size - open, all = names.map((_, step) => step).filter((step) => counts[step] > 0 && counts[step] < size).sort((a, b) => counts[b] - counts[a] || a - b), common = all.filter((step) => counts[step] >= AN_END * ended), listed = all.length - common.length > 1 ? common : all.slice(0, LISTED);
  const groups = listed.map((step): CaseGroup => ({ id: `ends:${names[step]}`, cases: counts[step], given: step, ...(same?.has(step) ? { alike: same.get(step) } : {}), holds: (index) => end[index] === step, name: { short: nameOf(step, " and "), words: `cases that end with “${nameOf(step, "” and “")}”${closing === null ? "" : ` before “${names[closing]}”`}` } }));
  if (!groups.length) return null;
  const placed = new Int32Array(names.length).fill(-1);
  if (all.length > listed.length) {
    all.forEach((step) => { placed[step] = groups.length; });
    const rest = all.slice(listed.length);
    groups.push({ id: "\u0000elsewhere", cases: rest.reduce((sum, step) => sum + counts[step], 0), holds: (index) => end[index] >= 0 && !listed.includes(end[index]), name: { short: "Another step", words: "cases that end with another step" } });
  }
  listed.forEach((step, place) => { placed[step] = place; });
  const still = groups.length;
  const lasting = open > 0 && wholly(lastingSlices(cases, running, RUNNING));
  if (open) groups.push({ id: "\u0000running", cases: open, holds: (index) => running[index] === RUNNING, name: lasting ? { short: "Still going on", words: "cases that still go on" } : { short: "Probably still running", words: "cases that probably still run" } });
  return { id: "end", label: "How they end", column: false, groups, ...(lasting && { lasting }), ...(closing === null ? {} : { closing }), placesOf: (index, into) => { const place = running[index] === RUNNING ? open ? still : -1 : end[index] < 0 ? -1 : placed[end[index]]; if (place >= 0) into(place); } };
}

const resourceGroupings = new WeakMap<readonly Trace[], { grouping: Grouping | null }>();
/** Cases by who worked on them. */
function resourceGrouping(traces: readonly Trace[]): Grouping | null {
  let known = resourceGroupings.get(traces);
  if (!known) resourceGroupings.set(traces, known = { grouping: groupResources(traces) });
  return known.grouping;
}

function groupResources(traces: readonly Trace[]): Grouping | null {
  const counts = new Map<string, number>();
  for (const trace of traces) {
    const own = new Set<string>();
    for (const event of trace.events) if (event.resource) own.add(event.resource);
    for (const name of own) counts.set(name, (counts.get(name) ?? 0) + 1);
  }
  const who = doerIn(traces);
  const groups = [...counts].filter(([, cases]) => cases < traces.length).sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1)).slice(0, LISTED)
    .map(([name, cases]): CaseGroup => ({ id: name, cases, holds: (index) => traces[index].events.some((event) => event.resource === name), inEvent: (index, event) => who(index, event) === name, values: [name],
      name: { short: name, words: `cases “${name}” worked on` } }));
  const placed = new Map(groups.map((group, place) => [group.id, place])), met = new Set<number>(), unlisted = [...counts.values()].filter((cases) => cases < traces.length).length - groups.length;
  return groups.length ? { id: "resource", label: "Who worked on them", column: false, groups,
    ...(unlisted > 0 ? { rest: restGroups(traces.length, unlisted, (name) => placed.has(name) || counts.get(name) === traces.length, (index, into) => { for (const { resource } of traces[index].events) if (resource) into(resource); },
      (name) => ({ short: name, words: `cases “${name}” worked on` }), (name) => (index, event) => who(index, event) === name, true) } : {}), placesOf: rememberedPlaces(traces.length, (index, into) => {
    met.clear();
    for (const { resource } of traces[index].events) { const place = resource ? placed.get(resource) : undefined; if (place !== undefined && !met.has(place)) { met.add(place); into(place); } }
  }) } : null;
}

/** Round SL: groups by the name they go by, each found by the names a case has (`namesOf`, which may say one twice); the cases of one are marked when it is first asked for. */
function restGroups(size: number, unlisted: number, listed: (name: string) => boolean, namesOf: (index: number, into: (name: string) => void) => void, nameOf: (name: string) => GroupName, hasIt: ((name: string) => CaseGroup["inEvent"]) | null, filtered: boolean): NonNullable<Grouping["rest"]> {
  let known: readonly CaseGroup[] | null = null;
  const holding = (ids: ReadonlySet<string>) => { const found = new Uint8Array(size); for (let index = 0; index < size; index++) namesOf(index, (own) => { if (ids.has(own)) found[index] = 1; }); return found; };
  return { size: unlisted, holding, groups: () => {
    if (known) return known;
    const counts = new Map<string, { cases: number; last: number }>(), skip = new Map<string, boolean>();
    for (let index = 0; index < size; index++) namesOf(index, (name) => {
      let left = skip.get(name);
      if (left === undefined) skip.set(name, left = listed(name));
      if (left) return;
      const own = counts.get(name);
      if (!own) counts.set(name, { cases: 1, last: index });
      else if (own.last !== index) { own.cases++; own.last = index; }
    });
    return known = [...counts].sort((a, b) => b[1].cases - a[1].cases || (a[0] < b[0] ? -1 : 1)).map(([name, { cases }]): CaseGroup => {
      let those: Uint8Array | null = null;
      return { id: name, cases, holds: (index) => (those ??= holding(new Set([name])))[index] === 1, name: nameOf(name), ...(filtered ? { values: [name] } : {}), ...(hasIt ? { inEvent: hasIt(name) } : {}) };
    });
  } };
}

/** Values of a column whose groups are remembered (amounts differ in most cases). */
const KNOWN_VALUES = 10_000;

/** Different sets of groups a case's are remembered among; a case of any further one is looked at again. */
const KNOWN_SETS = 10_000;

/**
 * Round NF: `placesOf` that looks at each of the `size` cases once and remembers its groups: Compare, the changes, the
 * outcomes and the turned orders each read every event of a large log again for every column.
 */
export function rememberedPlaces(size: number, placesOf: NonNullable<Grouping["placesOf"]>): NonNullable<Grouping["placesOf"]> {
  const of = rememberedSets(size, placesOf);
  return (index, into) => { for (const place of of(index)) into(place); };
}

/** The same, a case's groups at once. */
function rememberedSets(size: number, placesOf: NonNullable<Grouping["placesOf"]>): (index: number) => readonly number[] {
  const sets: number[][] = [], known = new Map<string, number>(), alone: number[] = [];
  let of: Uint16Array | null = null, own: number[] = [], latest = -1;
  const note = (place: number) => { own.push(place); };
  return (index) => {
    // Round QE: past KNOWN_SETS each of forty groups asks for the case once more.
    if (index === latest) return own;
    of ??= new Uint16Array(size);
    // 0: not looked at yet.
    let set = of[index];
    if (!set) {
      own = []; latest = -1;
      placesOf(index, note);
      // Most cases are in one group of a column.
      const [only] = own, one = own.length === 1, words = one ? "" : own.join(" "), found = one ? alone[only] : known.get(words);
      if (found === undefined && sets.length === KNOWN_SETS) { latest = index; return own; }
      set = found ?? sets.push(own);
      if (found === undefined) if (one) alone[only] = set; else known.set(words, set);
      of[index] = set;
    }
    return sets[set - 1];
  };
}

const columnGroupings = new WeakMap<AttributeBreakdown, { traces: readonly Trace[]; grouping: Grouping | null }>();
/** Cases by a column's values, ranges, periods or list items, and those without one. Round NF: the same for whoever asks. */
export function columnGrouping(traces: readonly Trace[], entry: AttributeBreakdown): Grouping | null {
  let known = columnGroupings.get(entry);
  if (known?.traces !== traces) columnGroupings.set(entry, known = { traces, grouping: groupColumn(traces, entry) });
  return known!.grouping;
}

function groupColumn(traces: readonly Trace[], entry: AttributeBreakdown): Grouping | null {
  const { key, level } = entry;
  const rows = entry.values.filter((row) => row.cases < traces.length), every = (level === "case" || entry.perCase) && entry.cases === traces.length;
  // Round NK: whether a case is in a group goes by what was remembered of it, too.
  const groups = rows.map((row, place): CaseGroup => {
    return { id: row.value, cases: row.cases, ...(row.band ? { band: row.band } : {}), ...(row.period ? { period: true as const } : {}), ...(row.band || row.period || row.item || row.picked || key === OWNER_KEY ? {} : { values: row.values ?? [row.value] }), holds: (index) => of(index).includes(place),
      // Round LM-C208: "EMPTY" is what the export writes where there is none.
      name: { short: row.label, words: every && saysNothing(row.value) ? `cases without ${key}` : `cases with ${key} ${row.band ? bandWords(row.label) : row.period ? `in ${row.label}` : row.item ? `holding “${row.label}”` : `“${row.label}”`}` } };
  });
  const without = traces.length - entry.cases;
  const single = level === "event" && !entry.perCase;
  if (single) groups.forEach((group, place) => { group.inEvent = (index, event) => {
    if (!coded) return read(cellIn(traces[index], event, key)).includes(place);
    const code = coded.codes[coded.starts[index] + event];
    return code > 0 && (placesBy[code] ??= read(coded.texts[code - 1])).includes(place);
  }; });
  if (groups.length && without > 0) groups.push({ id: NO_VALUE_GROUP, cases: without, name: { short: `No ${key}`, words: `cases without ${key}` },
    holds: (index) => of(index).includes(rows.length) });
  const tests = rows.map(rowTest), none = groups.length > rows.length ? rows.length : -1, known = new Map<string, readonly number[]>(), met = new Int32Array(groups.length);
  // Round QE: the look a group was last met in, not the case: past KNOWN_SETS sets a case is looked at once for each group, and was in none of them from the second look on.
  let look = 0;
  const read = (value: string | null | undefined): readonly number[] => {
    if (!value) return [];
    let places = known.get(value);
    if (!places) {
      places = tests.flatMap((test, place) => test(value) ? [place] : []);
      if (known.size < KNOWN_VALUES) known.set(value, places);
    }
    return places;
  };
  // Round NK: a value the case keeps is that of its first event that has one; the others need not be read.
  const valueOf = level === "case" || entry.perCase ? caseValues(traces, entry) : null, nothing = none >= 0 ? [none] : [];
  // Round NL: by the numbers of its values, each looked up once, where the log's columns were numbered.
  const coded = level === "event" && !valueOf ? codedColumn(traces, key) : null, placesBy: (readonly number[] | undefined)[] = [];
  // Round OR: ranges of a big log's amounts by the numbers themselves.
  const log = level === "event" && !valueOf && !coded && rows.every(({ band }) => band) ? leanLog(traces) : null, numbers = log?.amounts(key), amounts = numbers ? { values: numbers.values, starts: log!.reader.starts } : null;
  const remembered = rememberedSets(traces.length, (index, into) => {
    look++;
    if (valueOf) { read(valueOf(index)).forEach(into); return; }
    if (coded) {
      const { starts, codes, texts } = coded;
      let last = 0;
      for (let at = starts[index]; at < starts[index + 1]; at++) {
        const code = codes[at];
        if (!code || code === last) continue;
        last = code;
        for (const place of placesBy[code] ??= read(texts[code - 1])) if (met[place] !== look) { met[place] = look; into(place); }
      }
      if (!last) nothing.forEach(into);
      return;
    }
    if (amounts) {
      let lastAmount = NaN;
      for (let at = amounts.starts[index]; at < amounts.starts[index + 1]; at++) {
        const value = amounts.values[at];
        if (Number.isNaN(value) || value === lastAmount) continue;
        lastAmount = value;
        for (let place = 0; place < rows.length; place++) { const { min, max } = rows[place].band!; if (value >= min && value <= max && met[place] !== look) { met[place] = look; into(place); } }
      }
      if (Number.isNaN(lastAmount)) nothing.forEach(into);
      return;
    }
    let last: string | null = null;
    for (const event of traces[index].events) {
      const value = cellAt(event, key);
      if (!value || value === last) continue;
      last = value;
      for (const place of read(value)) if (met[place] !== look) { met[place] = look; into(place); }
    }
    if (last === null) nothing.forEach(into);
  });
  // Such a value is in one row at most, unless it is a list or a date.
  const oneRow = valueOf && !entry.list && !entry.values.some((row) => row.period || row.item || row.picked), alone = oneRow ? entry.values.map((row) => { const place = rows.indexOf(row); return place < 0 ? [] : [place]; }) : [];
  let rowOf: Int16Array | null = null;
  const of = (index: number): readonly number[] => {
    if (valueOf && !valueOf(index)) return nothing;
    if (!oneRow) return remembered(index);
    const row = (rowOf ??= rowsOfCases(traces, entry))[index];
    return row < 0 ? [] : alone[row];
  };
  // Round SL: plain values only: a list's items and a date's months are not what stands in a cell.
  const unlisted = entry.more && !entry.list && !entry.values.some((row) => row.band || row.period || row.item || row.picked) ? entry.more.values : 0;
  const rest = unlisted > 0 ? restGroups(traces.length, unlisted, (value) => read(value).length > 0 || entry.values.some((row) => rowTest(row)(value)), (index, into) => {
    if (valueOf) { const value = valueOf(index); if (value) into(value); return; }
    if (coded) { for (let at = coded.starts[index]; at < coded.starts[index + 1]; at++) if (coded.codes[at]) into(coded.texts[coded.codes[at] - 1]); return; }
    for (const event of traces[index].events) { const value = cellAt(event, key); if (value) into(value); }
  }, (value) => ({ short: value, words: `cases with ${key} “${value}”` }), single ? (value) => (index, event) => cellIn(traces[index], event, key) === value : null, key !== OWNER_KEY) : null;
  return groups.length ? { id: `${level}:${key}`, label: key, column: true, groups, ...(rest ? { rest } : {}), ...(level === "event" && !entry.perCase && (entry.more?.values ?? 0) > rows.length ? { fewOfMany: true as const } : {}), placesOf: (index, into) => { for (const place of of(index)) into(place); } } : null;
}

export interface GroupingsAsked {
  measure: SpanMeasure; clock: LogClock; duration: (seconds: number) => string; since: string | null;
  /** Round LM-C68: how the cases do against their targets. */
  targets?: readonly TargetResult[];
  /** Round LM-C110: and against the rules set. */
  rules?: readonly RuleResult[];
  /** Round LM-C112: whether people worked on them (system-work.ts). */
  hands?: Grouping | null;
  /** Round LM-C122: which cases still run (case-target.ts), to tell them apart by how they end. */
  running?: Uint8Array | null;
}

/** Everything the cases shown can be told apart by; `breakdowns` (attributeBreakdowns) are the log's columns. */
export function groupingSlices(traces: readonly Trace[], cases: FlatCases, breakdowns: readonly AttributeBreakdown[], options: GroupingsAsked): Slices<Grouping[]> {
  const { measure, clock, duration, since, targets = [], rules = [], hands = null, running = null } = options;
  // Round NA: the same groups for each visit, so that what was found of them is known too.
  return groupingsOf(cases, [traces, measure, clock, duration, since, hands, running, breakdowns.length, ...breakdowns, targets.length, ...targets, ...rules], () => findGroupings(traces, cases, breakdowns, options));
}
const groupingsOf = sharedSlices<Grouping[]>();

function* findGroupings(traces: readonly Trace[], cases: FlatCases, breakdowns: readonly AttributeBreakdown[], options: GroupingsAsked): Slices<Grouping[]> {
  const spans = yield* caseSpanSlices(cases, options.measure);
  const found: (Grouping | null)[] = [durationGrouping(spans, options.duration, options.targets ?? []), ruleGrouping(options.rules ?? [], cases.names)];
  yield;
  found.push(yield* startGroupingSlices(spans, options.clock, options.since));
  yield;
  found.push(...weekGroupings(cases, spans, options.clock));
  yield;
  found.push(stepGrouping(cases, options.running), options.running ? endGrouping(cases, options.running) : null);
  yield;
  // Round LM-C168: where one person has each case from start to end, how the cases end is asked of them as of a column.
  const owners = breakdowns.find(({ key, level }) => key === OWNER_KEY && level === "event"), byOwner = owners && columnGrouping(traces, owners);
  found.push(byOwner ? { ...byOwner, id: "resource" } : resourceGrouping(traces), options.hands ?? null);
  yield;
  for (const entry of comparedColumns(breakdowns)) if (entry !== owners) found.push(entry.values.length ? columnGrouping(traces, entry) : yield* lackingGrouping(traces, entry));
  return found.filter((grouping): grouping is Grouping => grouping !== null);
}

/**
 * Round LM-C162: the invoices without an order number beside those with one. A column whose values are not listed, as
 * nearly every case has its own, was not among those to compare by; what goes wrong without one is told since LM-C161.
 */
function* lackingGrouping(traces: readonly Trace[], entry: AttributeBreakdown): Slices<Grouping | null> {
  const { key, level } = entry, size = traces.length;
  if (level === "event" && !entry.perCase) return null;
  const valueOf = caseValues(traces, entry), lacks = new Uint8Array(size);
  let cases = 0;
  yield* inChunks(size, (from, to) => { for (let index = from; index < to; index++) { const value = valueOf(index); if (!value || saysNothing(value)) { lacks[index] = 1; cases++; } } });
  if (!cases || cases === size) return null;
  return { id: `${level}:${key}`, label: key, column: true, lacking: true, groups: [
    { id: NO_VALUE_GROUP, cases, holds: (index) => lacks[index] === 1, name: { short: `No ${key}`, words: `cases without ${key}` } },
    { id: "\u0000any", cases: size - cases, holds: (index) => lacks[index] === 0, name: { short: `With ${key}`, words: `cases with ${key}` } },
  ], placesOf: (index, into) => into(lacks[index] ? 0 : 1) };
}

/** Round LM-C110: the cases that break each rule, and those that keep it. Null where every case keeps them all. */
function ruleGrouping(rules: readonly RuleResult[], names: readonly string[]): Grouping | null {
  const groups: CaseGroup[] = [];
  for (const { rule, met, kept } of rules) {
    if (!kept.missed) continue;
    // The step it is about is no finding: they lack it, or do it once more, by the rule.
    const about = rule.kind === "has" || rule.kind === "before" || rule.kind === "once" ? names.indexOf(rule.a) : rule.kind === "after" ? names.indexOf(rule.b) : -1, given = about < 0 ? {} : { given: about };
    const words = brokenWords(rule), short = words.replace(/^cases with /, "");
    groups.push({ id: brokenGroup(rule), cases: kept.missed, holds: (index) => met[index] === MISSED, name: { short: short.charAt(0).toUpperCase() + short.slice(1), words }, ...given });
    if (kept.met) groups.push({ id: keptGroup(rule), cases: kept.met, holds: (index) => met[index] === MET, name: { short: ruleWords(rule), words: "the cases that keep the rule" }, ...given });
  }
  return groups.length ? { id: RULES, label: "The rules they break", column: false, groups } : null;
}

/** Round LM-C208: without the cases some step of which has no value: nearly all have one of "EMPTY", which is no part of a log. */
function saidParts(grouping: Grouping | null, { level, perCase }: AttributeBreakdown): Grouping | null {
  if (!grouping || level === "case" || perCase || !grouping.groups.some(({ id }) => saysNothing(id))) return grouping;
  let count = 0;
  const { placesOf } = grouping, place = grouping.groups.map(({ id }) => saysNothing(id) ? -1 : count++);
  return { ...grouping, groups: grouping.groups.filter((_, at) => place[at] >= 0), ...(placesOf ? { placesOf: (index, into) => placesOf(index, (at) => { if (place[at] >= 0) into(place[at]); }) } : {}) };
}

/** Round OY: of a number that says which one a case is, as many as may be asked each since when it is not as before. */
const MOST_NUMBERED = 100;
/** Round LM-C286: without the cases that have no value yet, where one comes with a step on the way: of the loans "without Courier" ever more are only not shipped yet. */
const withoutToCome = (traces: readonly Trace[], grouping: Grouping | null, entry: AttributeBreakdown): Grouping | null =>
  grouping?.groups.some(({ id }) => id === NO_VALUE_GROUP) && (cameWithAStep(traces, entry) || cameLater(traces, entry)) ? { ...grouping, toCome: true, groups: grouping.groups.filter(({ id }) => id !== NO_VALUE_GROUP) } : grouping;
/** Round LM-C102: the parts of a log a change may be in: the cases with a column's value, through a step, or a person's. */
export function* partGroupingSlices(traces: readonly Trace[], cases: FlatCases, breakdowns: readonly AttributeBreakdown[]): Slices<Grouping[]> {
  const found: (Grouping | null)[] = [];
  // A date's values are periods themselves, and so are those of an intake or a fiscal year.
  for (const entry of comparedColumns(breakdowns)) if (!namesPeriods(entry) && entry.key !== OWNER_KEY && !(entry.level === "event" && !entry.perCase && saysDoneYet(entry.key, entry.values.map(({ value }) => value))) && !(entry.numeric && entry.distinct > MOST_NUMBERED && numberOfOne(entry.key))) { found.push(withoutToCome(traces, saidParts(columnGrouping(traces, entry), entry), entry)); yield; }
  const steps = stepGrouping(cases);
  // The groups by a step repeated come after these: placesOf goes on naming the right ones.
  if (steps) found.push({ ...steps, groups: steps.groups.filter((group) => group.id.startsWith("through:")) });
  yield;
  found.push(resourceGrouping(traces));
  return found.filter((grouping): grouping is Grouping => grouping !== null);
}

/** Of the cases that are over, the share a second way to end must have for Compare to begin with how they end. */
const SECOND_END = 0.05;
/**
 * Round LM-C123: what Compare shows before anything is picked: the slowest quarter beside the rest, which says little of
 * applications that are approved, refused or withdrawn. Those begin with how they end; a target that is set goes before,
 * but not in the report (`endsFirst`, round LM-C167): it has the target under "How long cases take" anyway, and with one
 * set it no longer said which cases end how.
 */
export function startingChoice(groupings: readonly Grouping[], choice: CompareChoice, endsFirst = false): CompareChoice {
  const ends = choice.by === null && (endsFirst || !groupings.some(({ id, groups }) => id === "duration" && /^(?:over|within)/.test(groups[0].id))) ? groupings.find(({ id }) => id === "end") : undefined;
  if (!ends) return choice;
  const over = ends.groups.filter(({ id }) => id !== "\u0000running"), named = over.filter(({ given }) => given !== undefined).sort((a, b) => b.cases! - a.cases!), all = over.reduce((sum, { cases }) => sum + cases!, 0);
  return named.length > 1 && named[1].cases! >= SECOND_END * all ? { ...choice, by: ends.id, a: manyGroups(ends) ? EVERY : named[1].id, b: OTHERS } : choice;
}

/** The groups a choice stands for among `groupings`, or null when it names none of them. */
/** `size`: the cases of the log, for groups put together (round SM). */
export function pickGroups(groupings: readonly Grouping[], asked: CompareChoice, size = 0): { grouping: Grouping; a: CaseGroup; b: CaseGroup | null; every: boolean } | null {
  const choice = startingChoice(groupings, asked), picked = pickPair(groupings, choice, size);
  return picked && { ...picked, every: choice.a === EVERY && picked.grouping.id === choice.by && manyGroups(picked.grouping) };
}

/** Round LM-C141: several ranges of a column as one ("25 or more" of "25 – 32" and "33 or more"), as the board of the ends names them. */
function rangesOf({ groups }: Grouping, id: string | null): CaseGroup | null {
  const ids = id?.split("|") ?? [], ranges = groups.filter((group) => group.band && ids.includes(group.id)).sort((a, b) => a.band!.min - b.band!.min);
  return ranges.length > 1 && ranges.length === ids.length ? joinedGroup(...ranges) : null;
}

function pickPair(groupings: readonly Grouping[], choice: CompareChoice, size: number): { grouping: Grouping; a: CaseGroup; b: CaseGroup | null } | null {
  const grouping = groupings.find((item) => item.id === choice.by) ?? groupings[0];
  if (!grouping) return null;
  const chosen = grouping.id === choice.by;
  const unlisted = (id: string | null) => id === null || id === EVERY || id === OTHERS ? undefined : grouping.rest?.groups().find((group) => group.id === id);
  const one = (id: string | null) => grouping.groups.find((group) => group.id === id) ?? (id === SMALLER ? smallerGroup(grouping, size) ?? undefined : unlisted(id));
  // Round SM: of several put together those that are there: a filter may have left some of them out.
  const several = (id: string | null) => { const ids = id ? idsTogether(id) : [], parts = ids.length > 1 ? ids.flatMap((own) => one(own) ?? []) : []; return parts.length ? groupsTogether(grouping, parts, everyGroup(grouping), size) : undefined; };
  const a = (chosen && (one(choice.a) ?? rangesOf(grouping, choice.a) ?? several(choice.a))) || grouping.groups.find((group) => group.id === grouping.first) || grouping.groups[0];
  const b = chosen && choice.b !== OTHERS && choice.b !== a.id ? one(choice.b) ?? several(choice.b) ?? null : null;
  return { grouping, a, b };
}

/** Each case's side: in `a` (a case in both counts there), in `b` (or not in `a`, without one), or neither. */
export function groupSides(size: number, a: CaseGroup, b: CaseGroup | null): { sides: CaseSides; both: number } {
  const sides = new Uint8Array(size);
  let both = 0;
  for (let index = 0; index < size; index++) {
    const first = a.holds(index), second = b ? b.holds(index) : !first;
    if (first && second) both++;
    sides[index] = first ? 1 : second ? 2 : 0;
  }
  return { sides, both };
}

/** How the two are named; "the other cases" for the rest. */
export const groupNames = (a: CaseGroup, b: CaseGroup | null): Pair<GroupName> => [a.name, b ? b.name : { short: "The others", words: THE_OTHERS }];

/**
 * The logs that can be compared, as groups to pick two of: this one (its cases shown) and those opened before it, each
 * named by its file and, where two are named alike, the time it covers.
 */
export function logGroups(own: { name: string; table: FlatCases; filtered: boolean; clock: LogClock }, others: readonly KeptLog[]): Grouping {
  const all = [{ id: "this", ...own }, ...others.map((log, index) => ({ ...log, id: `other:${index}` }))];
  return { id: LOGS, label: "Another log", column: false, groups: all.map(({ id, name, table, filtered, clock }): CaseGroup => {
    const alike = all.filter((log) => log.name === name && log.filtered === filtered).length > 1, span = alike ? flatSpan(table) : null;
    const told = span ? `${name}, ${dayWords(clockDay(clock, span[0]))} to ${dayWords(clockDay(clock, span[1]))}` : name;
    return { id, cases: table.ids.length, holds: () => false, name: { short: filtered ? `${told} (filtered)` : told, words: `cases of “${told}”${filtered ? " the filters keep" : ""}` } };
  }) };
}

/** The cases the filters keep (1) and leave out (2) of the log as opened, or null when they leave no case out. */
export function filterSides(whole: FlatCases, shown: readonly Trace[]): CaseSides | null {
  const kept = new Set(shown.map((trace) => trace.case_id)), sides = new Uint8Array(whole.ids.length);
  let first = 0;
  whole.ids.forEach((id, index) => { const inside = kept.has(id); sides[index] = inside ? 1 : 2; if (inside) first++; });
  return first > 0 && first < sides.length ? sides : null;
}

export const FILTER_NAMES: Pair<GroupName> = [{ short: "The cases shown", words: "the cases shown" }, { short: "Left out", words: "the cases the filters leave out" }];
