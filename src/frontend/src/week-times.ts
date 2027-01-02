// Round LM-C127: when in the day and the week cases wait longer, or end otherwise.
//
// Patients who come to an emergency department in the evening wait twice as long for a doctor, and one in ten of them
// leaves again unseen: Minera said which triage levels wait, since when more is waited, and nothing of the evenings,
// though every step has its time. Each wait is held here against the same wait at other hours and on other days of the
// week, by when the step before it was done; how long cases take, and which steps they go through, by when they started.
//
// Where nobody works at night or at the weekend, whatever is left over in the evening waits until morning: that is no
// finding, and such waits are asked for only in working hours.
//
// Round LM-C142: and the work itself, where the log knows when each step started, by when that was; and with whom: an analyser that
// is slow at weekends only read "“Analysed” takes 14 minutes with Cobas 2, its other times 13".
//
// Round LM-C144: a wait is told with whom, too, and where steps go on side by side it is the wait for the step that has to
// be over first: of two fuel companies one came late in the mornings, and the wait for it was cut into pieces by the
// cleaners, the caterers and the baggage. And most logs are of offices and laboratories that close: there nothing was
// looked at that lasts over a night or a weekend. Such times are now counted in the log's own working hours, and told so.
//
// Round LM-C156: and the end of the month, when invoices are closed, wages paid and quotas met: approvals that take three
// days from the 26th on and half a day before read as "typically 17 hours". It counts where it comes again month after month.
//
// Round LM-C171: and by when a step was done, what cases come to after it: whatever is put in at a weekend is rolled back more often,
// whenever the change was asked for.
//
// Round LM-C159: and with which cases. The customs of one depot rest at weekends, those of the others do not: of a log that names
// nobody who clears the parcels nothing was said, or that all of them take longer on a Saturday.
//
// Round LM-C180: and by whom the step before was done. Bags that one of three belts sorted at night came to the second flight
// after an hour and a half: the wait was told of all bags sorted at night (51 minutes instead of 40), as whoever does the next
// step, the ramp, loads them all.
//
// Round LM-C181: and by what the step was done with or where, where the log has that in another column than the one of the people.
import { clockStepsSlices } from "./clock-steps";
import { helped, type HelpWanted } from "./finding-help";
import type { SpanMeasure } from "./attribute-breakdown";
import { earlyRestSlices } from "./early-rest";
import { everyTimeSlices, TimesByCase, withinRoundSlices } from "./every-time";
import { parseBusinessHours, workingSeconds } from "./business-hours";
import { kindColumns, NO_VALUE, saysOutcome, type CaseColumn } from "./case-columns";
import { RUNNING } from "./case-target";
import { beforeTheirDay, itsDaySlices } from "./before-date";
import { errorsAmong } from "./chance";
import type { CombinedCause } from "./combined-causes";
import { sharesApart, type ComparisonText } from "./compare";
import type { FlatCases } from "./flat-cases";
import { leastGap } from "./least-gap";
import { clockOffset, type LogClock } from "./log-clock";
import { isMadeUp } from "./made-up-day";
import type { LogCases } from "./over-time";
import { startPeriods } from "./same-months";
import { numberList, placeList, numbersOf, type Numbers, type Places } from "./number-list";
import { slowHandsParts, type SlowHands } from "./resource-waits";
import { slowWorkers, slowWorkSentence, type StepDurationStandOut } from "./path-reasons";
import { shareOfCases, shareText } from "./share-words";
import { hours as hoursCell, type SheetCell, type SheetTable } from "./sheet-export";
import { stepsInTurn } from "./side-by-side";
import { inChunks, sharedOnce, sharedSlices, type Slices } from "./slices";
import { besideEachOther, momentSteps, momentTallySlices, stepsDoneAgain } from "./step-moments";
import { ascending, placed } from "./sorted";
import { pairTimes, stepPairSlices } from "./step-spans";
import { stepColumnSlices, type StepColumn } from "./step-columns";
import { comesTo, firstTwin, lastThere } from "./step-twins";
import { calendarSeconds } from "./calendar-seconds";
import { quantile, workingDuration } from "./timing-overview";
import { cameToItBefore, saidByWayBefore } from "./way-before";
import { workCalendarSlices } from "./work-calendar";
import { scheduleDayHours } from "./working-hours";

export const WEEKDAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];

/**
 * Hours of the day (0 to 23), days of the week (0: Monday) or of the month (0: the 1st; 30: its last day, 29: the one before it,
 * see `monthPlace`), `length` of them from `from` on, past the end from the first again.
 */
export interface WeekWindow { unit: "hour" | "day" | "month"; from: number; length: number; /** Round LM-C255: from this hour of the (one) day on (early-rest.ts). */ after?: number; /** Round LM-C276: or until this one. */ before?: number; }

/**
 * Whom it takes longer with then, or (round LM-C159) with which value of a column, and what it typically takes the others at that
 * time and else; without: everybody.
 */
interface WithWhom { by?: { name: string; others: readonly [number, number] }; where?: { label: string; value: string; others: readonly [number, number]; /** Round LM-C181: the value stands at the step it is waited from, or that takes longer: not every step of the case has it. */ there?: true }; /** Round LM-C180: or whoever did the step it is waited from. */ sent?: { name: string; others: readonly [number, number] }; }

/** A wait (`from`, `to`), how long a step (`work`) or cases take (`case`), or a step cases go through: inside the window and outside of it. */
export type WeekFinding = { window: WeekWindow; /** Cases, or times waited, inside and outside. */ cases: readonly [number, number]; /** The cases inside, by their places in the log. */ ids: Int32Array; /** Counted in the log's own working hours, this many a day: over a night or a weekend everything takes longer. */ dayHours?: number } & (
  | { kind: "wait"; from: number; to: number; median: readonly [number, number]; mean: readonly [number, number]; /** Round SG: with these values of a column the step waited for is not done on these days of the week (0 Monday), with the others it is; `never`: not once. */ off?: { days: readonly number[]; never: boolean } } & WithWhom
  | { kind: "work"; step: number; median: readonly [number, number]; mean: readonly [number, number] } & WithWhom
  | { kind: "case"; median: readonly [number, number]; mean: readonly [number, number] }
  /** Round LM-C156: a step done on a few days of the week only, though what comes before it is done on any: how long is typically waited for it, and the part of all the cases' time that goes by so. */
  /** Round LM-C157: or on a few days of the month: `dates`, from and to which, where they go by the date and not by the month's end (`window`). */
  /** Round LM-C159: or only by one of those who do it (`by`), or with one value of a column (`where`): the truck of one depot leaves on Tuesdays. The share is of those cases' time then. */
  | { kind: "days"; step: number; days: readonly number[]; dates?: readonly [first: number, last: number]; typical: number; share: number; by?: { name: string }; where?: { label: string; value: string }; /** Round RC: `share` is of the time of the cases that come to it, which are a part of the log only. */ theirs?: true; /** Round SY: of its one day of the week every second (2), third or fourth one. */ every?: number }
  /** Round LM-C171: by when they came to another step (`at`), not by when they started; the same one: that they do it more than once. */
  | { kind: "step"; step: number; at?: number; twin?: number; /** Round LM-C182: every case that comes to it ends with it. */ last?: true; /** Round LM-C262: counted is each time they did `at`, and `step` comes right after it. */ next?: true; /** Round LM-C264: this step was done instead of that other one, by when either was: counted is each time. */ instead?: number; held: readonly [number, number] });

/** Cases on each side of a window, waits and steps looked at, findings told. */
const FEWEST = 30, MOST_WAITS = 20, MOST_STEPS = 40, TOLD = 5;
/** Round LM-C171: findings by when another step was done, at most; and the share of the cases that may do a step again for it to be work done over. */
const TOLD_BY_STEP = 2, USUAL = 1 / 3;
/** By how many standard errors more it must be there of the days of a month: a log has six or seven of them, not thirty weeks. */
const MONTHLY = 0.5;
/** Values of a column at most for the cases of each to be looked at by themselves, and how many times as long as the others' theirs must take on average. */
const MOST_KINDS = 12, TAKE_MORE = 1.1;
/** Round LM-C272: the parts of the day a value's times are looked at in, how many times as long they must be in one, and the values asked about for it. */
const DAY_PARTS = 8, FAR_LONGER = 2, MOST_AT_HOURS = 6;
/** Round SG: the part of the times a step is done on a day of the week with the others, at least, and with the values told of, at most, for it not to be done then with them. */
const DONE_THEN = 0.04, NOT_THEN = 0.01, FAR_LESS = 0.35;
/** The longest windows looked at, and the shortest one of hours. */
const NEARLY_ALL_DAY = 0.7, HOURS = [2, 12] as const, DAYS = [1, 3] as const, MONTH_DAYS = [1, 10] as const;
/** How many places each has. */
const PLACES = { hour: 24, day: 7, month: 31 } as const;
/** How many months must show it, this many times inside and else, and the share of those that may not differ the other way. */
const MONTHS = 4, IN_A_MONTH = 3, MOST_MONTHS = 0.75;
/** How many times as long the longer of two typical times is at least. */
const LONGER = 1.25;
/** Of how much longer it takes somebody then, how much less it must be with the others for it to be told of that one, and how much there may be for it to be told of that one alone. */
const LESS = 0.5, ALONE = 0.25;
/** Round LM-C288: of those of one kind at some hours, how many of another kind there may be for the kind to be alone there. */
const HARDLY_ANY = 0.05;
/** Round SR: how much smaller the part somebody does of what came at some hours must be than of the rest for it to be what the others left. */
const LEFT_OVER = 0.7;
/** Round TE: how many standard errors more of somebody's times at some hours must be long than of the others' at the same. */
const BEYOND_LUCK = 3;
/** Round LM-C214: the times one of the others needs on either side to be held against their own. */
const OF_ANOTHER = 8;
/** Six hours, or two days, with less than this share of what is done are a pause. */
const PAUSE = 0.05;
/** Work, or a wait, this long (seconds) may lie over a pause. */
const OVER_NIGHT = 6 * 3600;
/** Of what a wait is longer in working hours, the part that days of the calendar may explain; and the waits looked at for it. */
const EXPLAINS = 0.5, LOOKED_AT = 4_000;
/** The pauses (hours) a wait may have ended in, and the working time after them in which what was done meanwhile is written down. */
const PAUSES = Array.from({ length: 13 }, (_, at) => 12 + 8 * at), WRITTEN_DOWN = 3600;
/** The log's working hours are true to an hour or so: counted in them, a wait is longer by this much of a working day. */
const HALF_A_DAY = 0.5;
/** Round LM-C203: and by the hour a case comes to a step by so much of one: what is left over in the evening is done in the first hours of the next morning. */
const WHOLE_DAY = 0.75;
/** What must be left of a difference among cases of one kind, how many of those inside must have others beside them there, and how sure it must be. */
const LEFT = 0.5, BESIDE = 0.5, SURE = 3;
/** Taken week by week, how sure it must be; of a few weeks, how alike they must be (1: the same each time). */
const AGAIN = 4, SO_OFTEN = 0.85;
/** Two steps this much alike (or each other's opposite) are one finding. */
const ALIKE = 0.8;
/** Round LM-C306: how many times as long something may take with another value at the same hours for the two to be told as one; of short times, within a minute. */
const AS_LONG_THEN = 1.25, SAME_MINUTE = 60;
/** Round LM-C223: the part of the cases that must come to one of two steps, and not to both, for the one to be told instead of the other. */
const INSTEAD = 0.95;
/** Round LM-C264: of the cases with a step, the part that may have had the other one before for either to come instead of the other; how much alike the hours of the two must be; how much more an afternoon must tell than its whole day; and how many times as often it must come. */
const NOT_AFTER = 0.2, SAME_HOURS = 0.5, HALF_DAY = 1.1, OFTENER = 1.6;
/** How much longer the one may take to come than the other, but for an hour. */
const ALIKE_LONG = 0.2;
/** Round LM-C280: or of the times either is done, the part that comes right after the same step. */
const FORKS = 0.9;
/** Round LM-C280: or how much but for the quickest quarter, where they are looked at by how long they took. */
const MOSTLY_ALIKE = 1 / 3;
/** Round LM-C280: else the parts they are looked at in by how long they took. */
const AS_LONG = 10;
/** Round LM-C267: how long (hours) either is typically waited for at least: what comes minutes after the step before it was fixed for no hour. */
const MADE_FOR = 6;
/** Round LM-C267: of waits that may last over a night, the part that must be over the same day, on either side of a window; and how many times as long those inside it must take. */
const SAME_DAY = 0.5, RUSH = 1.5;
/** And of an even share of the next step, the part that must be done at those hours: at night there is none. */
const AWAKE = 0.15;
/** Round QC: the parts cases are taken in by how long their other waits are; and what must be left of a difference within them. A handful of waits tells a case's
 * pace only roughly: of differences that are nothing but pace up to 0.63 was left, of planted ones 0.88 and more. */
const PACES = 10, LEFT_BY_PACE = 0.75;
const HOUR = 3_600_000, DAY = 24 * HOUR;
/** A step has days of its own where at most so many days of the week hold this share of it, on this many dates, and at most the other share of what comes before it. */
/** Of the month: days in a row that hold it, and months it is done in. */
const OWN_DATES = 5, DATED_MONTHS = 4;
const OWN_DAYS = 3, ON_THEM = 0.95, DATES = 8, BEFORE_THEM = 0.6;
/** Round LM-C282: the part of a step's times that lies on fewer dates than that for them to be a few days of the calendar and no day of the week. */
const ON_FEW = 0.85;
/** Round LM-C250: of three days, which are more than half the working week: the share of what comes before that may fall on them too, and how much longer than for the others is waited for a value or person that has them. */
const OWN_TOLD = 2, TWO_DAYS = 2, BEFORE_THREE = 0.75, LONGER_THAN_OTHERS = 1.2;
/** What is typically waited for it at least (seconds, on the calendar), and the part of all the cases' time. */
const WAITED = 0.75 * 86_400, HOLDS = 0.05;
/** Round RC: a committee that meets on Tuesdays decides one case in ten: of the time of all cases that is next to nothing, of theirs it is a third. The part of their own time for it to be told of them, and of all there is. */
const HOLDS_THEIRS = 0.15, OF_ALL = 0.01;

/** Round LM-C288: how many times the longest gap between those days may typically be waited for them to be the reason. */
const OWN_GAPS = 3;
/** The most days that go by from one of these days of the week to the next. */
const longestGap = (days: readonly number[]): number => Math.max(...days.map((day, at) => (days[(at + 1) % days.length] - day + 7) % 7 || 7));

/** The hour of the day of a time on the log's clock, and its day of the week from Monday on. */
export const hourAndDay = (clock: LogClock, time: number): readonly [hour: number, day: number] => [hourOf(clock, time), dayOf(clock, time)];
/** Round NW: each by itself, for whoever asks it of every event: a pair is an object to make and to clear away. */
export function hourOf(clock: LogClock, time: number): number {
  const wall = time + clockOffset(clock, time) * 60_000;
  return Math.floor((wall - Math.floor(wall / DAY) * DAY) / HOUR);
}
export function dayOf(clock: LogClock, time: number): number {
  // 1 January 1970 was a Thursday.
  return ((Math.floor((time + clockOffset(clock, time) * 60_000) / DAY) + 3) % 7 + 7) % 7;
}

/**
 * Round LM-C156: the day of the month, the first 15 from its beginning and the others from its end, so that the last day is one
 * place whatever the month; and which turn of the month it is nearest to, counted from 1970 on.
 */
export function monthPlace(clock: LogClock, time: number): MonthPlace {
  const day = Math.floor((time + clockOffset(clock, time) * 60_000) / DAY);
  let place = MONTH_PLACES.get(day);
  if (!place) {
    if (MONTH_PLACES.size >= 20_000) MONTH_PLACES.clear();
    MONTH_PLACES.set(day, place = placeOfDay(new Date(day * DAY)));
  }
  return place;
}
/** The days of a month counted from its beginning; the others are from its end. */
const FROM_BEGINNING = 15;
type MonthPlace = readonly [place: number, turn: number, date: number];
/** Round NQ: of each day once: three million events are of a few hundred days, and a calendar date was made twice for each of them. */
const MONTH_PLACES = new Map<number, MonthPlace>();
function placeOfDay(date: Date): MonthPlace {
  const day = date.getUTCDate(), month = 12 * (date.getUTCFullYear() - 1970) + date.getUTCMonth();
  return day <= FROM_BEGINNING ? [day - 1, month, day] : [30 - (new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 0)).getUTCDate() - day), month + 1, day];
}

/** Round LM-C289: the half-hours of the day that hold nearly all of a step for it to be done by the timetable. */
const HALF_HOURS = 8, BY_TIMETABLE = 0.95;
/** Whether a step is done at a few times of the day whatever was before it: a ferry sails at 6:30 and 11:00, and who is loaded early waits longer. */
function byTimetable({ steps }: FlatCases, step: number, moment: (at: number) => number, clock: LogClock): boolean {
  const counts = new Float64Array(48);
  let all = 0;
  for (let at = 0; at < steps.length; at++) if (steps[at] === step) {
    const time = moment(at);
    if (Number.isNaN(time)) continue;
    const wall = time + clockOffset(clock, time) * 60_000;
    counts[Math.floor((wall - Math.floor(wall / DAY) * DAY) / (HOUR / 2))]++; all++;
  }
  return all > 0 && ascending(counts).slice(-HALF_HOURS).reduce((sum, count) => sum + count, 0) >= BY_TIMETABLE * all;
}

const inside = ({ from, length, unit }: WeekWindow, at: number) => (at - from + PLACES[unit]) % PLACES[unit] < length;

/** Round OU: whether a log has one day a month at most, as a lender's or a controller's monthly tables have: which weekday that is says nothing. */
function isMonthly(ends: ArrayLike<number>, first: number, last: number): boolean {
  const most = (last - first) / (28 * DAY) + 1, met = new Set<number>();
  for (let at = 0; at < ends.length; at++) if (!Number.isNaN(ends[at]) && met.add(ends[at]).size > most) return false;
  return met.size > 2;
}

/** Which of the two can be told from a log's times: not the hour of dates without one, nor the weekday of made-up days or of a few weeks. */
export const weekUnits = ({ ends }: Pick<FlatCases, "ends">, clock: LogClock): readonly ("hour" | "day")[] => unitsOf(ends, [clock], () => findUnits(ends, clock));
/** Round PJ: asked by four findings of the same log, each time of every event. */
const unitsOf = sharedOnce<Float64Array, readonly ("hour" | "day")[]>(), monthsOf = sharedOnce<Float64Array, boolean>();
function findUnits(ends: Float64Array, clock: LogClock): readonly ("hour" | "day")[] {
  let first = Infinity, last = -Infinity, midnight = 0, all = 0;
  for (const time of ends) if (!Number.isNaN(time)) { all++; if (time < first) first = time; if (time > last) last = time; if ((time + clockOffset(clock, time) * 60_000) % DAY === 0) midnight++; }
  if (!all || isMadeUp(first, last) || isMonthly(ends, first, last)) return [];
  return [...(last - first >= 5 * DAY && midnight < 0.3 * all ? ["hour" as const] : []), ...(last - first >= 28 * DAY ? ["day" as const] : [])];
}

/** Whether a log lasts over enough ends of months for one to be told from any other week. */
export const hasMonths = ({ ends }: Pick<FlatCases, "ends">): boolean => monthsOf(ends, [], () => findMonths(ends));
function findMonths(ends: Float64Array): boolean {
  let first = Infinity, last = -Infinity;
  for (const time of ends) { if (time < first) first = time; if (time > last) last = time; }
  return last - first > 125 * DAY && !isMadeUp(first, last) && !isMonthly(ends, first, last);
}

/** The least of `length` hours or days in a row, as a share of all. */
function quietest(counts: ArrayLike<number>, length: number): number {
  let all = 0, least = Infinity;
  for (let from = 0; from < counts.length; from++) { all += counts[from]; let sum = 0; for (let at = 0; at < length; at++) sum += counts[(from + at) % counts.length]; if (sum < least) least = sum; }
  return least / Math.max(1, all);
}

/** What is asked of: when each was (its hour or day), and whether it is one of the longer half, or goes through the step. */
interface Asked { places: Uint8Array; does: Uint8Array; cases: Int32Array; /** The moment each is placed by. */ when: (place: number) => number; }

interface Best { window: WeekWindow; weight: number; cases: [number, number]; held: [number, number]; }

/** The window whose cases differ most from the others; with `more`, only one whose cases do it more. */
function bestWindow({ places, does }: Asked, unit: WeekWindow["unit"], more: boolean, errors: number): Best | null {
  const all = new Float64Array(PLACES[unit]), held = new Float64Array(PLACES[unit]);
  for (let at = 0; at < places.length; at++) { all[places[at]]++; held[places[at]] += does[at]; }
  return bestOfCounts(all, held, unit, more, errors);
}
/** The same of how many cases there are at each place, and how many of them do it. */
function bestOfCounts(all: Float64Array, held: Float64Array, unit: WeekWindow["unit"], more: boolean, errors: number): Best | null {
  const width = PLACES[unit], [least, most] = unit === "hour" ? HOURS : unit === "day" ? DAYS : MONTH_DAYS, sum = (counts: Float64Array) => counts.reduce((total, count) => total + count, 0), cases = sum(all), total = sum(held);
  let best: Best | null = null;
  for (let from = 0; from < width; from++) {
    let own = 0, ownHeld = 0;
    for (let length = 1; length <= most; length++) {
      const place = (from + length - 1) % width;
      own += all[place]; ownHeld += held[place];
      // Of a month only its beginning and its end: the 9th to the 13th are nobody's deadline.
      if (unit === "month" && from > 0 && from + length < width) continue;
      if (length < least || own < FEWEST || cases - own < FEWEST || !all[from] || !all[place]) continue;
      const share = ownHeld / own, beside = (total - ownHeld) / (cases - own);
      if (more && share < beside || !sharesApart(ownHeld, own, total - ownHeld, cases - own, errors)) continue;
      const weight = Math.abs(Math.asin(Math.sqrt(share)) - Math.asin(Math.sqrt(beside))) * 2 * Math.sqrt(own * (cases - own) / cases);
      // Round LM-C261: day and evening shift are one finding: it is told of the fewer, "30% of the cases painted between 18:00 and 22:00".
      // Round RC: but "6% of the cases with “Video ident done” between 6:00 and 18:00 do it more than once, 21% of the others" hid that it is the evening's: told of those that do it more, unless they are nearly all.
      const same = best !== null && Math.abs(weight - best.weight) <= 1e-9 * best.weight, oftener = (inside: number, held: number) => held * cases > total * inside && inside < NEARLY_ALL_DAY * cases;
      if (!best || (same ? oftener(own, ownHeld) !== oftener(best.cases[0], best.held[0]) ? oftener(own, ownHeld) : own < best.cases[0] : weight > best.weight)) best = { window: { unit, from, length }, weight, cases: [own, cases - own], held: [ownHeld, total - ownHeld] };
    }
  }
  return best;
}

/** The hours the log itself is worked in, where it tells them. */
export function* ownHours(table: FlatCases, clock: LogClock): Slices<{ measure: SpanMeasure; dayHours: number } | null> {
  const { hours, daysOff } = yield* workCalendarSlices(table, clock), parsed = hours === null ? null : parseBusinessHours(hours);
  return !parsed || "error" in parsed || !parsed.slots.length ? null : { measure: workingSeconds(parsed.slots, (time) => clockOffset(clock, time), daysOff), dayHours: scheduleDayHours(parsed.slots) };
}

/** The windows looked at for one question. */
/**
 * Round LM-C162: how much longer (in working hours) the waits that begin in a window would be if all of them took the
 * same days of the calendar, whichever day they begin on. A bank that pays three to five days after the approval has no
 * slow Mondays, but from a Monday those days hold no weekend: 4 working days, from a Thursday 2.6. Of 40 random logs with
 * such a wait all 40 named Monday. What was done over a pause is written down after it, so such a wait may have been over
 * at any time in the pause.
 */
function byCalendar({ places, when }: Asked, calendar: Float64Array, window: WeekWindow, office: SpanMeasure): number {
  const count = calendar.length, every = Math.max(1, Math.floor(count / LOOKED_AT)), took: number[] = [];
  for (let place = 0; place < count; place += every) {
    const until = when(place) + calendar[place] * 1000, pause = PAUSES.reduce((longest, hours) => office(until - hours * HOUR, until) <= WRITTEN_DOWN ? hours : longest, 0);
    took.push(Math.max(0, calendar[place] * 1000 - Math.min(calendar[place] * 1000, pause * HOUR) * (took.length * 0.618034 % 1)));
  }
  const sides = [numberList(), numberList()];
  for (let place = 0, at = 0; place < count; place += every, at++) for (let other = 0; other < 3; other++) {
    const from = when(place);
    sides[inside(window, places[place]) ? 0 : 1].push(office(from, from + took[(at * 7919 + other * 104_729) % took.length]));
  }
  return sides[0].length && sides[1].length ? median(sides[0].all()) - median(sides[1].all()) : 0;
}

const windowsOf = (unit: WeekWindow["unit"]) => unit === "hour" ? 24 * (HOURS[1] - HOURS[0] + 1) : unit === "day" ? 7 * DAYS[1] : MONTH_DAYS[1] * (MONTH_DAYS[1] + 3) / 2;

/** Five points or more, and a quarter more or fewer of those that do it, or do not. */
const wide = (a: number, b: number) => { const gap = Math.abs(a - b); return gap >= 0.05 && gap >= 0.25 * Math.min(a, b, 1 - a, 1 - b); };

/** The middle one of the values, which are put in another order. */
const median = (values: Float64Array) => values.length ? placed(values, Math.max(0, Math.ceil(0.5 * values.length) - 1)) : NaN;
const mean = (values: Float64Array) => values.reduce((sum, value) => sum + value, 0) / values.length;

const weekTimesOf = sharedSlices<WeekFinding[]>();
/** `working`: `measure` counts working hours only. Round NA: found once a log for Timing and the report (nobody may change it). Round NH: `wanted`: by a helper thread of the log, where it has one. */
export const weekTimeSlices = ({ table, running }: Pick<LogCases, "table" | "running">, clock: LogClock, measure: SpanMeasure, working = false, wanted?: HelpWanted): Slices<WeekFinding[]> =>
  weekTimesOf(table, [running, clock, measure, working], () => { const own = () => findWeekTimes(table, running, clock, measure, working); return wanted ? helped("week", wanted, own, clock) : own(); });

function* findWeekTimes(table: FlatCases, running: LogCases["running"], clock: LogClock, measure: SpanMeasure, working: boolean): Slices<WeekFinding[]> {
  const units: readonly WeekWindow["unit"][] = [...weekUnits(table, clock), ...(hasMonths(table) ? ["month" as const] : [])], { names, offsets, steps, ends, starts, columns, people } = table, size = table.ids.length, width = names.length, least = leastGap(table);
  if (!units.length || size < 4 * FEWEST) return [];
  const moment = (at: number) => starts && starts[at] <= ends[at] ? starts[at] : ends[at];
  // When everything was done, and what each step was done at.
  const byMonth = units.includes("month"), hour = new Uint8Array(steps.length), day = new Uint8Array(steps.length), month = new Uint8Array(byMonth ? steps.length : 0), dateOf = new Uint8Array(month.length), busy = { hour: Array.from({ length: width + 1 }, () => new Float64Array(24)), day: Array.from({ length: width + 1 }, () => new Float64Array(7)), month: names.map(() => new Float64Array(PLACES.month)), date: names.map(() => new Float64Array(PLACES.month)) };
  const busyHours = new Float64Array(24 * width), busyDays = new Float64Array(7 * width);
  const since = starts && { hour: new Uint8Array(steps.length), day: new Uint8Array(steps.length), month: new Uint8Array(month.length) };
  yield* inChunks(size, (from, to) => { for (let at = offsets[from]; at < offsets[to]; at++) {
    if (Number.isNaN(ends[at])) continue;
    hour[at] = hourOf(clock, ends[at]); day[at] = dayOf(clock, ends[at]);
    if (since) { const from = moment(at); since.hour[at] = hourOf(clock, from); since.day[at] = dayOf(clock, from); }
    if (byMonth) { const [place, , date] = monthPlace(clock, ends[at]); month[at] = place; dateOf[at] = date; busy.month[steps[at]][place]++; busy.date[steps[at]][date - 1]++; if (since) [since.month[at]] = monthPlace(clock, moment(at)); }
    busyHours[24 * steps[at] + hour[at]]++; busyDays[7 * steps[at] + day[at]]++;
  } });
  for (let step = 0; step < width; step++) for (const [own, all, counts] of [[busy.hour[step], busy.hour[width], busyHours], [busy.day[step], busy.day[width], busyDays]]) for (let place = 0; place < own.length; place++) { own[place] = counts[own.length * step + place]; all[place] += own[place]; }
  // Nights and weekends lie in every part of a month alike.
  const placeOf = { hour, day, month }, pauses = (unit: WeekWindow["unit"], step: number) => unit !== "month" && !working && quietest(busy[unit][step], unit === "hour" ? 6 : 2) < PAUSE;

  // Each case's start and its duration, and the waits between steps that follow each other, or that wait for each other while others go on.
  // `at`: the step waited from, or done; `done`: the one waited for. Round NK: each time is noted once, and only those of the longest waits are gathered.
  interface Spent { from: number; step: number; who: number; count: number; all: number }
  interface Times { from: number; at: Int32Array; done: Int32Array; cases: Int32Array; seconds: Float64Array }
  const began = new Int32Array(size).fill(-1), start = { hour: new Uint8Array(size), day: new Uint8Array(size), month: new Uint8Array(byMonth ? size : 0) }, over: number[] = [];
  const noted = { at: placeList(), done: placeList(), cases: placeList(), seconds: numberList() };
  // Waits and how long each step took (`from`: -1), with each who did it (`who`; -1: with everybody), and from the last of the people on those of each value of a column.
  const staff = people?.names.length ?? 0, kindsOf = kindColumns(columns, people?.names ?? [], true).filter(({ values, tells }) => tells && values.length <= MOST_KINDS), valued = kindsOf.flatMap((column) => column.values.map((_, value) => ({ column, value })));
  const spent = new Map<number, Spent>(), marked = (yield* stepColumnSlices(table)).filter(({ outcome }) => !outcome).flatMap((column) => column.values.map((_, value) => ({ column, value }))), before = staff + valued.length, marksFrom = before + staff, everybody = marksFrom + marked.length + 1, keyOf = (from: number, step: number, who: number) => ((from + 1) * width + step) * everybody + who + 1;
  // Round NW: found by a table of their places where that is not too large; a Map was asked twice for each event.
  const keys = (width + 1) * width * everybody, places = keys <= 4_000_000 ? new Int32Array(keys) : null, spots: (Spent | undefined)[] = [undefined];
  const add = (from: number, step: number, who: number, seconds: number) => {
    const key = keyOf(from, step, who), times = places ? spots[places[key]] : spent.get(key);
    if (times) { times.count++; times.all += seconds; return; }
    const first = { from, step, who, count: 1, all: seconds };
    spent.set(key, first);
    if (places) places[key] = spots.push(first) - 1;
  };
  const doer = (at: number) => people ? people.of[at] : -1;
  /** Round LM-C272: those asked about for a part of the day alone: what is left over in the evening is no news of theirs. */
  const partly = new Set<number>();
  const pairs = yield* stepPairSlices(table), paired = new Set(pairs.map(({ to }) => to)), spans = pairs.length ? pairTimes(table, pairs, measure) : null;
  yield* inChunks(size, (from, to) => { for (let index = from; index < to; index++) {
    const first = offsets[index], last = offsets[index + 1] - 1;
    if (last < first || Number.isNaN(ends[first])) continue;
    began[index] = first;
    start.hour[index] = hourOf(clock, moment(first)); start.day[index] = dayOf(clock, moment(first));
    if (byMonth) [start.month[index]] = monthPlace(clock, moment(first));
    if (running[index] !== RUNNING) over.push(index);
    const told = (since: number, step: number, at: number, done: number, seconds: number) => {
      noted.at.push(at); noted.done.push(done); noted.cases.push(index); noted.seconds.push(seconds);
      add(since, step, -1, seconds);
      if (doer(done) >= 0) add(since, step, doer(done), seconds);
    };
    if (starts) for (let at = first; at <= last; at++) if (starts[at] < ends[at]) told(-1, steps[at], at, at, measure(starts[at], ends[at]));
    for (let at = first + 1; at <= last; at++) {
      const until = moment(at);
      if (until >= ends[at - 1] && steps[at] !== steps[at - 1] && !paired.has(steps[at])) told(steps[at - 1], steps[at], at - 1, at, measure(ends[at - 1], until));
    }
    spans?.(index, (pair, seconds, at, done) => told(pairs[pair].from, pairs[pair].to, at, done, seconds));
  } });
  const ownDays = !units.includes("day") ? [] : yield* daysOfTheirOwn();
  // Round LM-C255: in working hours what comes on a Friday afternoon waits no longer than what comes the evening before.
  const early = working || !units.includes("day") || !units.includes("hour") ? [] : (yield* earlyRestSlices(table, clock, kindsOf, { at: noted.at.all(), done: noted.done.all(), cases: noted.cases.all(), seconds: noted.seconds.all() })).filter(({ to }) => !ownDays.some((item) => item.kind === "days" && item.step === to));
  yield;
  const enough = [...spent.values()].filter(({ count }) => count >= 4 * FEWEST).sort((a, b) => b.all - a.all), known = new Set(pairs.map(({ from, to }) => from * width + to));
  // Round SY: nobody waits from one step to another that goes on beside it (side-by-side.ts).
  const byTheClock = yield* clockStepsSlices(table), turns = yield* stepsInTurn(table, enough.flatMap(({ from, step, who }) => who < 0 && from >= 0 && !known.has(from * width + step) ? [{ from, to: step }] : []));
  const often = enough.filter(({ from, step }) => !turns.beside(from, step) && !turns.reversed(from, step) && !byTheClock.has(step));
  // The longest of each: waits and work, with everybody, with one and with one value of a column.
  const longest = [false, true].flatMap((work) => [false, true].flatMap((one) => often.filter(({ from, who }) => from < 0 === work && who >= 0 === one).slice(0, MOST_WAITS)));
  const ofAll = longest.filter(({ who }) => who < 0);
  // Round LM-C263: one doctor's patients sit an hour and more in the afternoons, the others' a quarter of an hour: minutes beside weeks between
  // referral and visit, and none of the twenty longest. Of each wait whoever's is longest is asked about as well.
  longest.push(...ofAll.flatMap((all) => {
    if (longest.some(({ from, step, who }) => who >= 0 && from === all.from && step === all.step)) return [];
    const typical = ({ count, all: total }: Spent) => (total / count) / Math.max(1, (all.all - total) / (all.count - count));
    return often.filter((one) => one.who >= 0 && one.from === all.from && one.step === all.step && all.count - one.count >= FEWEST && typical(one) >= TAKE_MORE).sort((one, other) => typical(other) - typical(one)).slice(0, 1);
  }));
  if (valued.length) longest.push(...yield* ofEachValue(ofAll));
  if (staff > 1) longest.push(...yield* ofEachSender(ofAll.filter(({ from }) => from >= 0)));
  if (marked.length) longest.push(...yield* ofEachMark(ofAll));
  const timesOf = yield* gathered(longest);
  const through = new Float64Array(width), last = new Float64Array(width), seen = new Int32Array(width);
  for (const index of over) { for (let at = offsets[index]; at < offsets[index + 1]; at++) if (seen[steps[at]] !== index + 1) { seen[steps[at]] = index + 1; through[steps[at]]++; } last[steps[offsets[index + 1] - 1]]++; }
  const asked = names.map((_, step) => step).filter((step) => through[step] >= FEWEST && over.length - through[step] >= FEWEST).sort((a, b) => through[b] - through[a]).slice(0, MOST_STEPS);
  const errors = errorsAmong((longest.length + asked.length + 1) * units.reduce((sum, unit) => sum + windowsOf(unit), 0));
  yield;

  const office = !working && units.includes("day") && names.some((_, step) => pauses("day", step)) ? yield* ownHours(table, clock) : null;
  /** How long each of them took in those hours. */
  const officeTimes = ({ from, at, done }: Times): Float64Array | null => { if (!office) return null; return numbersOf(Float64Array, at, (place, index) => from < 0 ? office.measure(starts![place], ends[place]) : moment(done[index]) > ends[place] ? office.measure(ends[place], moment(done[index])) : 0); };
  interface Candidate { best: Best; weight: number; /** Lies over a pause: told only where the others' does not. */ night?: true; asked: Asked; seconds?: Float64Array; /** In the log's working hours. */ office?: boolean; what: { kind: "wait"; from: number; to: number; who: number } | { kind: "work"; step: number; who: number } | { kind: "case" } | { kind: "step"; step: number; at?: number; next?: true; instead?: number }; }
  const found: Candidate[] = [];
  let logsOfWaits: Float64Array | null = null;
  /**
   * Round SE: which of the waits are not after the first time the case does the step; null where there are only such, or none. "From “Loaded” to “Departed” it
   * typically takes 32 minutes where “Loaded” is between 5:00 and 8:00, 18 minutes at other times": bags are loaded at the origin and again at the hub, where it
   * goes quicker, and nothing is at the hub that early. So a first time is long or short beside the other first ones, a later one beside the later ones.
   */
  const laterTurns = ({ at, cases }: Times, from: number): Uint8Array | null => {
    const turns = new Uint8Array(at.length);
    let later = 0;
    for (let place = 0, index = -1, next = 0, did = false; place < at.length; place++) {
      if (cases[place] !== index) { index = cases[place]; next = offsets[index]; did = false; }
      for (; next < at[place] && !did; next++) did = steps[next] === from;
      if (did) { turns[place] = 1; later++; }
    }
    return later && later < at.length ? turns : null;
  };
  /** Times are held against each other by how many are over the middle of all: a few cases of a month each move no typical time. */
  const timed = (cases: Int32Array, at: (unit: WeekWindow["unit"], place: number) => number, when: Asked["when"], calendar: Float64Array, inOffice: () => Float64Array | null, elapsed: () => Float64Array, until: number, what: Candidate["what"], turns?: Uint8Array | null) => {
    let counted: Float64Array | null | undefined;
    // Round NW: which of the times are over the middle of all is the same for the hours, the days and the months.
    const above = new Map<Float64Array, Uint8Array>(), aboveOf = (seconds: Float64Array) => {
      let does = above.get(seconds);
      if (!does) {
        const all = median(seconds.slice()), each = turns ? [0, 1].map((turn) => median(seconds.filter((_, place) => turns[place] === turn))) : null, middles = each && Math.max(...each) >= LONGER * Math.min(...each) ? each : [all, all];
        above.set(seconds, does = new Uint8Array(seconds.length));
        for (let place = 0; place < seconds.length; place++) if (seconds[place] > middles[turns ? turns[place] : 0]) does[place] = 1;
      }
      return does;
    };
    for (const unit of units) {
      const paused = pauses(unit, until);
      // By the day alone: what comes late in the day is done some time the next morning, which no working hours tell.
      // Round LM-C203: but where it takes a working day more, the hour does tell: what is handed in after 15:00 misses the round of the next morning.
      for (const seconds of paused && unit !== "month" ? [calendar, counted ??= inOffice()] : [calendar]) {
        if (!seconds) continue;
        // Round LM-C142: work of minutes is over before a pause; only what often lasts over the night is longer for that.
        // Round LM-C144: so are waits of minutes. What is left over in the evening is a few of all, but most of those then.
        const byHours = seconds !== calendar, overNight = (counts: (place: number) => boolean, of: number) => paused && !byHours && seconds.reduce((sum, value, place) => sum + Number(value >= OVER_NIGHT && counts(place)), 0) >= PAUSE * of;
        // Round LM-C156: what one radiologist gets after 17:00 is read the next morning, the others read theirs the same evening: no pause tells that.
        const one = what.kind !== "case" && what.kind !== "step" && what.who >= 0 && unit === "hour" && !partly.has(what.kind === "wait" ? keyOf(what.from, what.to, what.who) : keyOf(-1, what.step, what.who)), nights = overNight(() => true, seconds.length);
        const asked: Asked = { places: numbersOf(Uint8Array, cases.length, (_, place) => at(unit, place)), does: aboveOf(seconds), cases, when }, best = nights && !one ? null : bestWindow(asked, unit, true, errors);
        const night = nights || Boolean(best && overNight((place) => inside(best.window, asked.places[place]), best.cases[0]));
        if (night && !one) { if (unit === "hour" && what.kind === "wait") sameDay(asked, seconds, until, what); continue; }
        if (best) {
          const [own, others] = [true, false].map((side) => median(seconds.filter((_, place) => inside(best.window, asked.places[place]) === side)));
          // Round RB: what takes 10 hours whenever it comes takes 18 where it comes after 11:00, as the night lies in between: repairs without hurry, beside the urgent ones that are looked at the same day. Of a person it is told: the others get the same work.
          if (night && others >= OVER_NIGHT && what.kind !== "case" && what.kind !== "step" && what.who >= staff) break;
          // Round LM-C156: a supplier's answer that takes three days whatever the week takes fewer working hours over a weekend: that is the weekend's doing.
          const [thenAll, elseAll] = byHours ? [true, false].map((side) => median(calendar.filter((_, place) => inside(best.window, asked.places[place]) === side))) : [1, 0];
          if (thenAll >= elseAll && own >= LONGER * others && (!byHours || unit !== "hour" || others >= least) && own - others >= (byHours ? (unit === "hour" ? WHOLE_DAY : HALF_A_DAY) * office!.dayHours * 3600 : least) && !((byHours || working) && byCalendar(asked, working ? elapsed() : calendar, best.window, working ? measure : office!.measure) >= EXPLAINS * (own - others))) found.push({ best, weight: best.weight, asked, seconds, office: byHours, what, ...(night ? { night } : {}) });
        }
        break;
      }
    }
  };
  /**
   * Round LM-C267: a pharmacy checks what was filled between 16:00 and 19:00 after three hours, else after twenty minutes. As some of that is left
   * over for the next morning, nothing was told of it. What is over the same day is held against the same of other hours: the rest took longer still.
   */
  const sameDay = (asked: Asked, seconds: Float64Array, until: number, what: Candidate["what"]) => {
    const kept = numberList(), short = (place: number) => seconds[place] < OVER_NIGHT;
    for (let place = 0; place < seconds.length; place++) if (short(place)) kept.push(seconds[place]);
    if (kept.length < SAME_DAY * seconds.length) return;
    const middle = median(kept.all()), does = numbersOf(Uint8Array, seconds.length, (_, place) => Number(seconds[place] > middle)), all = new Float64Array(PLACES.hour), held = new Float64Array(PLACES.hour);
    for (let place = 0; place < seconds.length; place++) if (short(place)) { all[asked.places[place]]++; held[asked.places[place]] += does[place]; }
    const best = bestOfCounts(all, held, "hour", true, errors);
    // What comes at night waits for the morning: somebody must do the next step at those hours too, if less than at others.
    if (!best) return;
    const at = (since ?? placeOf).hour;
    let there = 0, done = 0;
    for (let place = 0; place < steps.length; place++) if (steps[place] === until && !Number.isNaN(ends[place])) { done++; if (inside(best.window, at[place])) there++; }
    if (there < AWAKE * best.window.length / 24 * done) return;
    const sides = [numberList(), numberList()], early = [numberList(), numberList()];
    for (let place = 0; place < seconds.length; place++) { const side = inside(best.window, asked.places[place]) ? 0 : 1; sides[side].push(seconds[place]); if (short(place)) early[side].push(seconds[place]); }
    if (early.some(({ length }, side) => length < SAME_DAY * sides[side].length)) return;
    const [own, others] = early.map((side) => median(side.all()));
    if (own >= RUSH * others && own - others >= least) found.push({ best, weight: best.weight, asked: { ...asked, does }, seconds, what });
  };
  for (const times of longest) {
    const { from, step, who } = times, own = timesOf.get(keyOf(from, step, who))!;
    timed(own.cases, (unit, place) => (from < 0 ? since! : placeOf)[unit][own.at[place]], (place) => from < 0 ? moment(own.at[place]) : ends[own.at[place]], own.seconds, () => officeTimes(own), () => numbersOf(Float64Array, own.at, (place, index) => Math.max(0, calendarSeconds(from < 0 ? starts![place] : ends[place], from < 0 ? ends[place] : moment(own.done[index])))), step, from < 0 ? { kind: "work", step, who } : { kind: "wait", from, to: step, who }, from < 0 ? null : laterTurns(own, from));
    yield;
  }
  if (over.length >= 2 * FEWEST) {
    const cases = Int32Array.from(over);
    const lasted = (by: SpanMeasure) => numbersOf(Float64Array, cases, (index) => { const until = ends[offsets[index + 1] - 1], from = moment(began[index]); return until >= from ? by(from, until) : 0; });
    timed(cases, (unit, place) => start[unit][cases[place]], (place) => moment(began[cases[place]]), lasted(measure), () => office && lasted(office.measure), () => lasted(calendarSeconds), width, { kind: "case" });
    yield;
    for (const step of asked) {
      const does = new Uint8Array(cases.length);
      for (let place = 0; place < cases.length; place++) for (let at = offsets[cases[place]]; at < offsets[cases[place] + 1]; at++) if (steps[at] === step) { does[place] = 1; break; }
      for (const unit of units) {
        const one: Asked = { places: numbersOf(Uint8Array, cases, (index) => start[unit][index]), does, cases, when: (place) => moment(began[cases[place]]) }, best = bestWindow(one, unit, false, errors);
        if (!best || !wide(best.held[0] / best.cases[0], best.held[1] / best.cases[1])) continue;
        // What cases end with, and what they do more often, is told first.
        found.push({ best, asked: one, what: { kind: "step", step }, weight: best.weight * (last[step] >= 0.02 * over.length ? 1.5 : 1) * (best.held[0] * best.cases[1] > best.held[1] * best.cases[0] ? 1.5 : 1) });
      }
      yield;
    }
    yield* byStepTimes(cases);
    yield* eachTime();
    yield* insteadOf();
  }
  // Where a step (or the wait for it) takes longer then with one of those who do it, and hardly with the others, it is told of that one; else of everybody.
  const others = new Map<Candidate, readonly [number, number]>(), alone = new Set<string>(), sameTimes = (from: number, step: number, unit: string) => `${from} ${step} ${unit}`;
  for (const item of found) {
    const { what, best: { window } } = item;
    if (what.kind !== "work" && what.kind !== "wait" || what.who < 0) continue;
    const [from, step] = what.kind === "work" ? [-1, what.step] : [what.from, what.to], all = timesOf.get(keyOf(from, step, -1))!, places = (from < 0 ? since! : placeOf)[window.unit];
    // The others' times: everybody's, without the ones that are this one's.
    const sides = [numberList(), numberList()], ours = [numberList(), numberList()], lasted = item.office ? officeTimes(all)! : all.seconds;
    for (let place = 0; place < lasted.length; place++) (belongs(what.who, all.done[place], all.cases[place], all.at[place]) ? ours : sides)[inside(window, places[all.at[place]]) ? 0 : 1].push(lasted[place]);
    const [longer, rest] = [ours, sides].map((both) => both.map((side) => side.length ? median(side.all()) : NaN) as [number, number]);
    // Round LM-C159: there are many more values than people, and one of them is by luck a little worse at the end of the month than all are.
    // Round LM-C288: patients with an appointment do not come at night, emergencies do, and wait 80 minutes for the vet then, 12 by day. With no others there to hold them against, nothing was told.
    if (what.who >= staff && !item.night && sides[0].length <= HARDLY_ANY * ours[0].length && sides[1].length >= FEWEST) {
      others.set(item, [NaN, rest[1]]); alone.add(sameTimes(from, step, window.unit));
      yield;
      continue;
    }
    if (!(rest[0] - rest[1] <= (item.night || what.who >= staff ? ALONE : LESS) * (longer[0] - longer[1])) || item.night && sides.some((side) => side.length < FEWEST)) continue;
    if (byTheHalf(ours, sides, (longer[0] + longer[1]) / 2)) continue;
    if (what.kind === "wait" && what.who < staff && window.unit === "hour" && leftOver(ours, sides)) continue;
    if (what.who < staff && !(alikeOthers(what.who, all, places, window, lasted) <= LESS * (longer[0] - longer[1]))) continue;
    others.set(item, rest);
    if (rest[0] - rest[1] <= ALONE * (longer[0] - longer[1])) alone.add(sameTimes(from, step, window.unit));
    yield;
  }
  /**
   * Round TE: "From “Diagnosed” to “Part ordered” it typically takes 16 hours with Fault “Pump” where “Diagnosed” is between 15:00 and 17:00, 1 hour at other times; with the others 1 hour
   * either way": of what is diagnosed then about half is ordered the same day, with any fault, 56% of the pumps are not and 48% of the others. Where times lie in two heaps of one size the
   * typical one is in the other heap by luck. Of theirs so many more must take as long as half the way to it at these hours than at others, beside what that is for the others.
   */
  function byTheHalf(ours: readonly Numbers[], theirs: readonly Numbers[], half: number): boolean {
    const longer = (times: Numbers) => { let long = 0; for (const time of times.all()) if (time > half) long++; return long / Math.max(1, times.length); }, shares = [...ours, ...theirs].map(longer);
    const spread = [...ours, ...theirs].reduce((sum, { length }, at) => sum + shares[at] * (1 - shares[at]) / Math.max(1, length), 0);
    return shares[0] - shares[1] - (theirs[0].length ? shares[2] - shares[3] : 0) < BEYOND_LUCK * Math.sqrt(spread);
  }
  /**
   * Round SR: "From “Final inspection” to “Packing” it typically takes 7.4 hours with Op 01 where “Final inspection” is between 16:00 and 4:00, 1.5 hours at other times;
   * with the others 1.8 hours either way", of a factory in three shifts: Op 01 has the early one, and of what was inspected at night they only get what the night
   * shift left. Whoever has work of their own waiting for them gets as much of what came at those hours as of the rest.
   */
  function leftOver(ours: readonly { length: number }[], sides: readonly { length: number }[]): boolean {
    const [then, otherwise] = ours.map(({ length }, side) => length / (length + sides[side].length));
    return then <= LEFT_OVER * otherwise;
  }
  /**
   * Round LM-C214: how much longer it takes the typical one of the others then, each held against their own other times. "17 hours with Sven
   * where “Design started” is between 13:00 and 17:00, 6.4 at other times; with the others 18 hours then and 22 otherwise" was so with all
   * four designers but the one who takes 24 hours at any time, and whose times stood among the others' other ones.
   */
  function alikeOthers(who: number, all: Times, places: ArrayLike<number>, window: WeekWindow, lasted: ArrayLike<number>): number {
    const each = new Map<number, [Numbers, Numbers]>();
    for (let place = 0; place < lasted.length; place++) {
      const other = doer(all.done[place]);
      if (other < 0 || other === who) continue;
      const own = each.get(other) ?? each.set(other, [numberList(), numberList()]).get(other)!;
      own[inside(window, places[all.at[place]]) ? 0 : 1].push(lasted[place]);
    }
    const gaps = [...each.values()].filter((sides) => sides.every(({ length }) => length >= OF_ANOTHER)).map(([then, otherwise]) => median(then.all()) - median(otherwise.all()));
    // Of one other nothing is known that the figures of the others do not say.
    return gaps.length < 2 ? -Infinity : median(Float64Array.from(gaps));
  }
  /**
   * Round LM-C204: "“Pick” typically takes 25 minutes between 7:00 and 19:00, 14 at other times": what was missing is picked early the next morning, and
   * that is little. Of a step that cases do again the times must differ among the first ones of each case, or among those after them.
   */
  const onlyAgain = ({ what, best: { window }, asked: { places }, seconds }: Candidate): boolean => {
    if (what.kind !== "work" || !seconds) return false;
    const { at, cases } = timesOf.get(keyOf(-1, what.step, what.who))!, first = [numberList(), numberList()], later = [numberList(), numberList()], all = [numberList(), numberList()];
    let before = -1;
    for (let place = 0; place < at.length; place++) {
      const side = inside(window, places[place]) ? 0 : 1;
      all[side].push(seconds[place]);
      // With one person's times: whether anybody did the step in this case before.
      if (cases[place] !== before && !steps.subarray(offsets[cases[place]], at[place]).includes(what.step)) first[side].push(seconds[place]); else later[side].push(seconds[place]);
      before = cases[place];
    }
    if (later.every(({ length }) => !length)) return false;
    const gap = ([then, others]: typeof all) => median(then.all()) - median(others.all());
    return ![first, later].some((times) => times.every(({ length }) => length >= FEWEST) && gap(times) >= 0.5 * gap(all));
  };
  const apart = found.filter((item) => {
    const { what, best: { window: { unit } } } = item;
    return what.kind !== "work" && what.kind !== "wait" || (what.who >= 0 ? others.has(item) : !alone.has(what.kind === "work" ? sameTimes(-1, what.step, unit) : sameTimes(what.from, what.to, unit)));
  });
  // Round LM-C156: what comes on a Wednesday waits longest for the truck of Friday, and so does the case: that there is a truck on two days says both.
  const byTruck = new Set(ownDays.flatMap((item) => item.kind === "days" ? [item.step] : [])), payday = new Set(ownDays.flatMap((item) => item.kind === "days" && item.window.unit === "month" ? [item.step] : []));
  found.splice(0, found.length, ...apart.filter(({ what, best: { window: { unit } } }) => { const known = unit === "month" ? payday : byTruck; return !(what.kind === "case" ? known.size : what.kind === "wait" && known.has(what.to)); })
    // Round LM-C255: nor what the wait over a weekend for one step makes of the next ones.
    .filter(({ what, best: { window } }) => what.kind !== "wait" || !early.some((item) => item.to === what.to || item.from === what.from && window.unit === "day" && inside(window, item.window.from))));
  // Round LM-C289: what waits for the day its case names, or for the next sailing, is not held up by the hour the step before it was done at.
  const waited = new Set(found.flatMap(({ what }) => what.kind === "wait" ? [what.to] : []));
  if (waited.size) {
    const forIts = new Set((yield* itsDaySlices(table, clock, measure)).map(({ step }) => step)), timed = new Set([...waited].filter((step) => byTimetable(table, step, moment, clock)));
    found.splice(0, found.length, ...found.filter(({ what, best: { window: { unit } } }) => what.kind !== "wait" || !forIts.has(what.to) && !(unit === "hour" && timed.has(what.to))));
  }
  found.sort((a, b) => b.weight - a.weight);
  const kinds = found.length ? kindsOfCases() : [], told: Candidate[] = [];
  yield;
  for (const item of found) {
    if (told.length === TOLD) break;
    if (byStep(item) && told.filter(byStep).length === TOLD_BY_STEP) continue;
    // Round LM-C276: nor by when the step before was done what comes instead of the next one at an hour of its own.
    if (item.what.kind === "step" && item.what.next && found.some(({ what, weight }) => what.kind === "step" && what.instead !== undefined && what.instead === (item.what as { at?: number }).at && what.step === (item.what as { step: number }).step && weight >= 0.5 * item.weight)) continue;
    if (told.some((other) => saysTheSame(other, item)) || onlyAgain(item)) continue;
    // Round TD: a pause before each that is looked at, not only after one that is told: of a million events those turned down held the page for a third of a second.
    yield;
    if (!everyMonth(item) || !comesAgain(item)) continue;
    yield;
    if (!kinds.every(({ count, of }) => stands(item, count, of))) continue;
    yield;
    if (byWay(item) || byPace(item)) continue;
    told.push(item);
    yield;
  }
  // Where a wait told accounts for most of it, that cases take longer then is no second finding.
  const gapOf = ({ seconds, asked: { places }, best: { window } }: Candidate) => mean(seconds!.filter((_, place) => inside(window, places[place]))) - mean(seconds!.filter((_, place) => !inside(window, places[place])));
  const kept = told.filter((item) => item.what.kind !== "case" || !told.some((other) => (other.what.kind === "wait" || other.what.kind === "work") && (item.best.window.unit === "month" && other.best.window.unit === "month" || overlap(other.best.window, item.best.window) >= 0.5) && gapOf(other) * other.asked.cases.length / item.asked.cases.length >= 0.5 * gapOf(item)));
  /**
   * Round LM-C223: "97% of the cases that start between 12:00 and 21:00 go through “accepted_at” and “delivered_at”, 78% of the others" left it to
   * the reader that those from 21:00 on are cancelled. Where nearly every case comes to one of two steps, the rarer one is told, at the time it comes more often.
   */
  function byTheRarer(item: Candidate): Candidate {
    const { what, best: { window, cases: [own, rest], held }, asked: { places, does, cases } } = item, size = cases.length;
    if (what.kind !== "step" || what.at !== undefined || window.unit === "month" || held[0] + held[1] <= size / 2) return item;
    const instead = asked.filter((step) => step !== what.step).map((step) => ({ step, does: Uint8Array.from(cases, (index) => Number(steps.subarray(offsets[index], offsets[index + 1]).includes(step))) }))
      .map((other) => ({ ...other, all: other.does.reduce((sum, one) => sum + one, 0), either: other.does.reduce((sum, one, place) => sum + Number(one !== does[place]), 0) })).filter(({ all, either }) => 2 * all < size && either >= INSTEAD * size);
    if (!instead.length) return item;
    const other = instead.reduce((best, one) => last[one.step] > last[best.step] ? one : best), inHeld = other.does.reduce((sum, one, place) => sum + (one && inside(window, places[place]) ? 1 : 0), 0), heldNow: [number, number] = [inHeld, other.all - inHeld];
    if (heldNow[0] * rest >= heldNow[1] * own) return { ...item, asked: { ...item.asked, does: other.does }, what: { kind: "step", step: other.step }, best: { ...item.best, held: heldNow } };
    // The other side of the window, without the hours nothing begins in.
    const width = PLACES[window.unit], there = new Float64Array(width);
    for (const place of places) there[place]++;
    let from = (window.from + window.length) % width, length = width - window.length;
    while (length > 1 && !there[from]) { from = (from + 1) % width; length--; }
    while (length > 1 && !there[(from + length - 1) % width]) length--;
    if (length > (window.unit === "hour" ? HOURS : DAYS)[1]) return item;
    return { ...item, asked: { ...item.asked, does: other.does }, what: { kind: "step", step: other.step }, best: { ...item.best, window: { unit: window.unit, from, length }, cases: [rest, own], held: [heldNow[1], heldNow[0]] } };
  }
  /**
   * Round LM-C306: calls of severity “7” wait 13 minutes for an ambulance between 16:00 and 20:00, 1 minute at other times, and calls of severity “8” do as well:
   * two lines that differed by one figure. Values of one column with which the same takes about as long at the same hours are told as one.
   */
  const withValue = (who: number) => whoOrWhere(who).where, alikeThen = (one: Candidate, other: Candidate): boolean => {
    if (one.what.kind !== "wait" && one.what.kind !== "work" || other.what.kind !== one.what.kind || one.office !== other.office || !others.has(one) || !others.has(other)) return false;
    if (one.what.kind === "wait" && other.what.kind === "wait" ? one.what.from !== other.what.from || one.what.to !== other.what.to || [one, other].some(({ what }) => (what as { who: number }).who >= before && (what as { who: number }).who < marksFrom) : (one.what as { step: number }).step !== (other.what as { step: number }).step) return false;
    const [mine, theirs] = [withValue(one.what.who), withValue((other.what as { who: number }).who)], { window } = one.best, { window: then } = other.best;
    if (!mine || !theirs || mine.label !== theirs.label || mine.there !== theirs.there || window.unit !== then.unit || window.from !== then.from || window.length !== then.length || window.after !== then.after || window.before !== then.before) return false;
    const typical = ({ seconds, asked: { places } }: Candidate, within: boolean) => median(seconds!.filter((_, place) => inside(window, places[place]) === within)), longest = (within: boolean) => [typical(one, within), typical(other, within)].sort((a, b) => a - b);
    return [true, false].every((within) => { const [low, high] = longest(within); return high <= AS_LONG_THEN * low || high - low <= SAME_MINUTE; });
  };
  const further = new Map<Candidate, string[]>(), whose = new Map<Candidate, number[]>(), shown = kept.map(byTheRarer).filter((item, at, all) => {
    const lead = all.slice(0, at).find((one) => alikeThen(one, item));
    if (!lead) return true;
    const [mine, theirs] = [others.get(lead)!, others.get(item)!];
    further.set(lead, [...further.get(lead) ?? [], withValue((item.what as { who: number }).who)!.value]);
    whose.set(lead, [...whose.get(lead) ?? [], (item.what as { who: number }).who]);
    others.set(lead, [Math.min(mine[0], theirs[0]), Math.min(mine[1], theirs[1])]);
    joinedTo(lead, item);
    return false;
  });
  // Round TA: nor is it the weekday what is paid in the last run before it is due waits for.
  const byDate = new Set(ownDays.length ? beforeTheirDay(yield* itsDaySlices(table, clock, measure)) : []);
  return [...ownDays.filter((item) => item.kind !== "days" || !byDate.has(item.step)), ...early, ...shown.map((item): WeekFinding => {
    const { best: { window, cases, held }, asked, asked: { places, cases: of }, seconds, what } = item, rest = others.get(item);
    const own = (_: number, place: number) => inside(window, places[place]), base = { window, cases, ids: Int32Array.from(new Set(of.filter(own))), ...(item.office ? { dayHours: office!.dayHours } : {}) };
    if (what.kind === "step" && (what.next || what.instead !== undefined)) return { ...base, ids: Int32Array.from(new Set(of.filter((_, place) => inside(window, places[place]) && asked.does[place]))), ...what, held };
    if (what.kind === "step") { const twin = what.at === what.step ? undefined : firstTwin(table, what.step); return { ...base, ...what, held, ...(twin === undefined ? {} : { twin }), ...lastThere(table, what.step) }; }
    const sides = [seconds!.filter(own), seconds!.filter((_, place) => !inside(window, places[place]))];
    const told = what.kind === "work" ? { kind: what.kind, step: what.step } : what.kind === "wait" ? { kind: what.kind, from: what.from, to: what.to } : what;
    if (rest && what.kind === "wait" && what.who >= before && what.who < marksFrom) return { ...base, ...told, sent: { name: spelled(what.who - before), others: rest }, median: [median(sides[0]), median(sides[1])], mean: [mean(sides[0]), mean(sides[1])] } as WeekFinding;
    const { by, where } = rest && what.kind !== "case" ? whoOrWhere(what.who) : {}, apart = by ? { by: { ...by, others: rest! } } : where ? { where: { ...where, value: valuesTold([where.value, ...further.get(item) ?? []]), others: rest! } } : {};
    const off = where && !where.there && what.kind === "wait" && window.unit === "day" ? offDays(what.to, [what.who, ...whose.get(item) ?? []], window) : null;
    return { ...base, ...told, ...apart, ...(off ? { off } : {}), median: [median(sides[0]), median(sides[1])], mean: [mean(sides[0]), mean(sides[1])] };
  })];

  /** Round SG: the days of the week a step is not done on with some values of a column though it is with the others, where what is waited then begins on one of them or right before. */
  function offDays(step: number, who: readonly number[], window: WeekWindow): { days: readonly number[]; never: boolean } | null {
    const own = new Float64Array(7), rest = new Float64Array(7), sum = (counts: Float64Array) => counts.reduce((all, count) => all + count, 0);
    for (let index = 0; index < size; index++) for (let at = offsets[index]; at < offsets[index + 1]; at++) if (steps[at] === step && !Number.isNaN(ends[at])) (who.some((one) => belongs(one, at, index)) ? own : rest)[day[at]]++;
    const [mine, theirs] = [sum(own), sum(rest)], usual = (at: number) => rest[at] >= Math.max(FEWEST, DONE_THEN * theirs), closed = (at: number) => usual(at) && own[at] <= NOT_THEN * mine;
    // What is begun on the Friday evening is done on the Saturday morning: the day beside one without any is one of them where it is done far less then.
    const days = Array.from({ length: 7 }, (_, at) => at).filter((at) => closed(at) || usual(at) && own[at] * theirs <= FAR_LESS * rest[at] * mine && (closed((at + 1) % 7) || closed((at + 6) % 7)));
    return !days.length || days.length > DAYS[1] || !Array.from({ length: window.length }, (_, at) => (window.from + at) % 7).some((at) => days.includes(at) || days.includes((at + 1) % 7)) ? null : { days, never: days.every((at) => !own[at]) };
  }

  /** Another finding's times beside those of the first. */
  function joinedTo(lead: Candidate, { seconds, asked, best }: Candidate): void {
    const { places, does, cases, when } = lead.asked, own = cases.length;
    lead.seconds = inARow(Float64Array, lead.seconds!, seconds!);
    lead.asked = { places: inARow(Uint8Array, places, asked.places), does: inARow(Uint8Array, does, asked.does), cases: inARow(Int32Array, cases, asked.cases), when: (place) => place < own ? when(place) : asked.when(place - own) };
    lead.best = { ...lead.best, cases: [lead.best.cases[0] + best.cases[0], lead.best.cases[1] + best.cases[1]] };
  }

  /** Whether it is told by when another step was done. */
  function byStep({ what }: Candidate): boolean { return what.kind === "step" && what.at !== undefined; }

  /** Round LM-C278: whether it is what the cases had been through by then, and not the hour (way-before.ts). */
  function byWay({ what, best: { window }, asked: { places, does, cases } }: Candidate): boolean {
    if (what.kind !== "step" || what.at === undefined || what.next || what.instead !== undefined) return false;
    const { at } = what;
    const done = Array.from(cases, (index) => offsets[index] + steps.subarray(offsets[index], offsets[index + 1]).indexOf(at)), own = Array.from(places, (place) => Number(inside(window, place)));
    return cameToItBefore(table, cases, done, own.map((told) => 1 - told), does, what.step) || saidByWayBefore(table, cases, done, own, does);
  }

  /** Round LM-C171: the steps cases come to later on, by when they first came to each of the others: what is put in at a weekend and rolled back. */
  function* byStepTimes(cases: Int32Array): Slices<void> {
    const moments = momentSteps(table, cases, 4 * FEWEST, MOST_STEPS), again = stepsDoneAgain(table, cases, FEWEST, USUAL), later = [...new Set([...asked, ...again])], wideness = later.length;
    if (!moments.length || !wideness) return;
    const sure = errorsAmong(moments.length * wideness * units.reduce((sum, unit) => sum + windowsOf(unit), 0)), known = new Set(asked);
    const tallies = yield* momentTallySlices(table, cases, moments, later, units.map((unit) => { const own = (since ?? placeOf)[unit]; return { places: PLACES[unit], placeOf: (at: number) => own[at] }; }));
    for (const [which, unit] of units.entries()) {
      const width = PLACES[unit], places = (since ?? placeOf)[unit], tally = tallies[which];
      for (const [row, done] of moments.entries()) {
        yield;
        const all = tally.cases.slice(row * width, (row + 1) * width);
        for (const [to, step] of later.entries()) {
          if (step === done ? !again.has(step) : !known.has(step) || besideEachOther(tally, wideness, row, to)) continue;
          const best = bestOfCounts(all, Float64Array.from(all, (_, place) => tally.held[(row * width + place) * wideness + to]), unit, false, unit === "month" ? sure + MONTHLY : sure);
          if (!best || !wide(best.held[0] / best.cases[0], best.held[1] / best.cases[1])) continue;
          const own: number[] = [], first: number[] = [];
          for (let place = 0; place < cases.length; place++) { const at = tally.first[place * moments.length + row]; if (at >= 0) { own.push(cases[place]); first.push(at); } }
          const does = new Uint8Array(own.length);
          for (let place = 0; place < own.length; place++) for (let at = first[place] + 1; at < offsets[own[place] + 1]; at++) if (steps[at] === step) { does[place] = 1; break; }
          found.push({ best, asked: { places: Uint8Array.from(first, (at) => places[at]), does, cases: Int32Array.from(own), when: (place) => moment(first[place]) }, what: { kind: "step", step, at: done }, weight: best.weight * (last[step] >= 0.02 * over.length ? 1.5 : 1) * (best.held[0] * best.cases[1] > best.held[1] * best.cases[0] ? 1.5 : 1) });
        }
      }
    }
  }

  /** Round LM-C262: what comes right after a step that cases go round in, by when it was done that time: before 8:00 nobody is at home at one stop in four. */
  function* eachTime(): Slices<void> {
    const every = yield* everyTimeSlices(table), rounds = names.map((_, step) => step).filter((step) => every[step]);
    if (!rounds.length) return;
    const within = yield* withinRoundSlices(table, every), own = new Map(rounds.map((step) => [step, { at: placeList(), of: placeList() }])), next = new Float64Array(width * width);
    yield* inChunks(over.length, (from, to) => { for (let place = from; place < to; place++) { const index = over[place]; for (let at = offsets[index]; at < offsets[index + 1]; at++) {
      const times = own.get(steps[at]);
      if (!times || Number.isNaN(ends[at])) continue;
      times.at.push(at); times.of.push(index);
      if (at + 1 < offsets[index + 1]) next[steps[at] * width + steps[at + 1]]++;
    } } });
    // The rarer ways on: what comes otherwise says the same the other way round.
    const ways = rounds.flatMap((step) => names.map((_, then) => then).filter((then) => within[step * width + then] && next[step * width + then] >= FEWEST && 2 * next[step * width + then] <= own.get(step)!.at.length).map((then) => ({ step, then }))), byTime = units.filter((unit) => unit !== "month");
    const sure = errorsAmong(ways.length * byTime.reduce((sum, unit) => sum + windowsOf(unit), 0));
    for (const { step, then } of ways) {
      yield;
      const { at, of } = own.get(step)!, done = at.all(), cases = of.all(), does = Uint8Array.from(done, (place, count) => Number(place + 1 < offsets[cases[count] + 1] && steps[place + 1] === then));
      for (const unit of byTime) {
        const asked: Asked = { places: Uint8Array.from(done, (place) => (since ?? placeOf)[unit][place]), does, cases, when: (place) => moment(done[place]) }, best = bestWindow(asked, unit, true, sure);
        if (!best || !wide(best.held[0] / best.cases[0], best.held[1] / best.cases[1])) continue;
        const apart = new TimesByCase();
        cases.forEach((index, place) => apart.add(index, inside(best.window, asked.places[place]) ? 0 : 1, does[place] === 1));
        // The people and the hours lie apart: those whose rounds begin earlier are held against themselves.
        if (apart.errors() < sure || people && !stands({ best, asked: { ...asked, cases: numbersOf(Int32Array, done, (_, place) => place) } }, people.names.length + 1, numbersOf(Int32Array, done, (place) => people.of[place] + 1))) continue;
        found.push({ best, asked, what: { kind: "step", step: then, at: step, next: true }, weight: best.weight });
      }
    }
  }

  /**
   * Round LM-C264: which of two steps comes, by when it does. One talk in five on a Friday afternoon is missed, one in twenty at any other
   * time: an appointment is made for that hour, and only when the step before it was done and when the case began were looked at.
   *
   * Round LM-C276: of a course of treatments each follows on the one before, so that a missed one comes instead of just that: "After “Treatment” from
   * Tuesday to Thursday, “Did not attend” comes next in 13% of the times" was told, and not that it is Monday mornings. And of a day also until when.
   */
  function* insteadOf(): Slices<void> {
    /** Which of the parts, as many in each, the time each of these came after belongs to; the last: nothing came before. */
    const asLong = (events: Int32Array, whose: Int32Array): Int32Array => {
      const waits = numbersOf(Float64Array, events, (own, place) => own > offsets[whose[place]] ? moment(own) - ends[own - 1] : NaN), sorted = ascending([...waits].filter((wait) => !Number.isNaN(wait))), cuts = Array.from({ length: AS_LONG - 1 }, (_, part) => quantile(sorted, (part + 1) / AS_LONG));
      return numbersOf(Int32Array, waits, (wait) => Number.isNaN(wait) ? AS_LONG : cuts.reduce((part, cut) => part + Number(wait > cut), 0));
    };
    const next = new Float64Array(width * width), before = new Float64Array(width * width), had = new Int32Array(width);
    yield* inChunks(over.length, (from, to) => { for (let place = from; place < to; place++) { const index = over[place]; for (let at = offsets[index]; at < offsets[index + 1]; at++) {
      if (at + 1 < offsets[index + 1]) next[steps[at] * width + steps[at + 1]]++;
      if (had[steps[at]] === index + 1) continue;
      had[steps[at]] = index + 1;
      for (let other = 0; other < width; other++) if (other !== steps[at] && had[other] === index + 1) before[other * width + steps[at]]++;
    } } });
    const most = (count: (other: number) => number) => names.reduce((best, _, other) => count(other) > (best < 0 ? 0 : count(best)) ? other : best, -1);
    // Round LM-C280: a boiler that needs a part is visited again, and somebody may be out then: each visit booked still leads to the one or the other.
    const forks = (from: number, to: number) => next[from * width + to] >= FORKS * names.reduce((sum, _, other) => sum + next[other * width + to], 0);
    // Of each step that comes now and then: what usually follows on the step before it, where the one is not done after the other.
    const pairs = names.flatMap((_, step) => {
      const from = most((other) => other === step ? 0 : next[other * width + step]), usual = from < 0 ? -1 : most((other) => other === from ? 0 : next[from * width + other]);
      // The step before comes again itself, mostly, and so it does after this one.
      if (from >= 0 && next[from * width + from] > (usual < 0 ? 0 : next[from * width + usual]) && next[from * width + from] >= 2 * next[from * width + step] && 2 * next[step * width + from] >= names.reduce((sum, _, other) => sum + next[step * width + other], 0)) return through[step] >= FEWEST ? [{ step, usual: from, round: true }] : [];
      return usual >= 0 && usual !== step && through[step] >= FEWEST && through[step] <= 0.5 * through[usual] && (before[usual * width + step] <= NOT_AFTER * through[step] || forks(from, step) && forks(from, usual)) ? [{ step, usual, round: false }] : [];
    }), byTime = units.filter((unit) => unit !== "month");
    const sure = errorsAmong(pairs.length * (byTime.reduce((sum, unit) => sum + windowsOf(unit), 0) + 14 * 24));
    for (const { step, usual, round } of pairs) {
      yield;
      const at = placeList(), of = placeList();
      for (const index of over) for (let place = offsets[index]; place < offsets[index + 1]; place++) if ((steps[place] === step || steps[place] === usual) && !Number.isNaN(ends[place])) { at.push(place); of.push(index); }
      // A refusal goes out the next morning, an invitation three days later: on another weekday for that alone. Both must take as long to come.
      const took = [numberList(), numberList()];
      const [events, whose] = [at.all(), of.all()];
      for (let place = 0; place < events.length; place++) { const own = events[place]; if (own > offsets[whose[place]] && !Number.isNaN(ends[own - 1]) && (!round || steps[own - 1] === usual)) took[Number(steps[own] === step)].push(moment(own) - ends[own - 1]); }
      const quarters = took.map((times) => [0.25, 0.5, 0.75].map((share) => times.length ? quantile(ascending(times.all()), share) : 0));
      // Round LM-C267: a prescription typed in wrongly is put right half an hour later, a right one goes to the insurer at once, or, where the doctor was
      // asked, the next morning at eight: "comes instead 9% of the times between 9:00 and 21:00, 2% at other times" was only that.
      if (quarters.some(([, middle]) => middle < MADE_FOR * HOUR)) continue;
      // Round LM-C280: of a heating firm's visits nobody is at home at 27% of those before ten, 6% later. Emergencies come within hours and rarely meet a locked door, so the
      // two did not take as long to come. Then it must hold among those that took about as long.
      const unlike = quarters[0].some((time, which) => Math.abs(time - quarters[1][which]) > ALIKE_LONG * Math.max(time, quarters[1][which]) + HOUR);
      // Most of the times they do: papers asked for within a day and checked within two are other hours of the day for that alone.
      if (unlike && (round || [1, 2].some((which) => Math.abs(quarters[0][which] - quarters[1][which]) > MOSTLY_ALIKE * Math.max(quarters[0][which], quarters[1][which])))) continue;
      const done = events, cases = whose, does = Uint8Array.from(done, (place) => Number(steps[place] === step)), hours = (since ?? placeOf).hour, days = (since ?? placeOf).day;
      // What a system notes at night was missed on the day before: the two must be things of the same hours.
      const waited = unlike ? asLong(done, whose) : null;
      const both = [0, 1].map((side) => { const own = new Float64Array(24); let all = 0; done.forEach((place, count) => { if (does[count] === side) { own[hours[place]]++; all++; } }); return own.map((count) => count / Math.max(1, all)); });
      if (both[0].reduce((sum, share, hour) => sum + Math.min(share, both[1][hour]), 0) < SAME_HOURS) continue;
      for (const unit of byTime) {
        let one: Asked = { places: Uint8Array.from(done, (place) => (unit === "hour" ? hours : days)[place]), does, cases, when: (place) => moment(done[place]) }, best = bestWindow(one, unit, true, sure);
        // Of one day, from which hour on or until which, where the rest of it is as any other time.
        if (unit === "day" && units.includes("hour") && (!best || best.window.length === 1)) {
          const whole = best?.weight ?? 0, tally = [new Float64Array(7 * 24), new Float64Array(7 * 24)], all = [0, 0];
          done.forEach((place, count) => { const key = 24 * days[place] + hours[place]; tally[0][key]++; tally[1][key] += does[count]; all[0]++; all[1] += does[count]; });
          for (const day of best ? [best.window.from] : [0, 1, 2, 3, 4, 5, 6]) for (const late of [true, false]) for (let hour = HOURS[0]; hour < 24 - (late ? HOURS[0] : 0); hour++) {
            const [own, ownHeld] = tally.map((counts) => counts.subarray(24 * day + (late ? hour : 0), 24 * day + (late ? 24 : hour)).reduce((sum, count) => sum + count, 0)), [rest, restHeld] = [all[0] - own, all[1] - ownHeld];
            const sides: { cases: [number, number]; held: [number, number] } = { cases: [own, rest], held: [ownHeld, restHeld] };
            if (own < FEWEST || rest < FEWEST || ownHeld * rest < restHeld * own || !sharesApart(ownHeld, own, restHeld, rest, sure)) continue;
            const heavier = Math.abs(Math.asin(Math.sqrt(ownHeld / own)) - Math.asin(Math.sqrt(restHeld / rest))) * 2 * Math.sqrt(own * rest / (own + rest));
            if (!best || heavier >= Math.max(best.weight * (1 - 1e-9), HALF_DAY * whole)) {
              best = { window: { unit, from: day, length: 1, ...(late ? { after: hour } : { before: hour }) }, weight: heavier, ...sides };
              one = { ...one, places: Uint8Array.from(done, (place) => days[place] === day && hours[place] >= hour !== late ? (day + 3) % 7 : days[place]) };
            }
          }
        }
        if (!best) continue;
        if (!best.held[1] || best.held[0] / best.cases[0] < Math.max(OFTENER * best.held[1] / best.cases[1], 0.05 + best.held[1] / best.cases[1])) continue;
        if (waited && !stands({ best, asked: { ...one, cases: numbersOf(Int32Array, done, (_, place) => place) } }, AS_LONG + 1, waited)) continue;
        // Round LM-C262: those who are there at some hours only are held against themselves.
        if (people && !stands({ best, asked: { ...one, cases: numbersOf(Int32Array, done, (_, place) => place) } }, people.names.length + 1, numbersOf(Int32Array, done, (place) => people.of[place] + 1))) continue;
        // Round SY: a board meets on Tuesdays and refuses one in seven, the clerks one in twenty-five: "“Refused” comes instead of “Granted” 9% of the times from Wednesday to Friday" was what came after the board.
        if (!stands({ best, asked: { ...one, cases: numbersOf(Int32Array, done, (_, place) => place) } }, width + 1, numbersOf(Int32Array, done, (place, at) => place > offsets[cases[at]] ? steps[place - 1] : width))) continue;
        found.push({ best, asked: one, what: { kind: "step", step, instead: usual }, weight: best.weight * (last[step] >= 0.02 * over.length ? 1.5 : 1) });
      }
    }
  }

  /**
   * Round LM-C156: the steps done on one or two days of the week only, as payments and trucks are: "from “Packed” to
   * “Dispatched” it takes 2.1 working days where “Packed” is on a Wednesday" left the reader to find that out.
   */
  function* daysOfTheirOwn(): Slices<WeekFinding[]> {
    /** `there`: whether something was done on those days; `who`: by whom, or of which cases (see `valued`), -1 for all. */
    interface Own { step: number; who: number; days: readonly number[]; window: WeekWindow; dates?: readonly [first: number, last: number]; held: number; all: number; there: (at: number) => boolean }
    interface Counts { day: Float64Array; month: Float64Array; date: Float64Array }
    const ownOf = (step: number, who: number, busy: Counts): Own[] => {
      const all = busy.day.reduce((sum, count) => sum + count, 0);
      if (all < 4 * FEWEST) return [];
      const order = Array.from(busy.day, (_, at) => at).sort((a, b) => busy.day[b] - busy.day[a]);
      let held = 0, many = 0;
      while (held < ON_THEM * all) held += busy.day[order[many++]];
      if (many <= OWN_DAYS) { const days = order.slice(0, many).sort((a, b) => a - b); return [{ step, who, days, window: { unit: "day", from: days[0], length: 1 }, held, all, there: (at) => days.includes(day[at]) }]; }
      if (!byMonth) return [];
      // Round LM-C157: wages paid on the 25th, or on the working day before it; books closed on the last two days of a month.
      const turn = fewDays(busy.month, all, true), dated = fewDays(busy.date, all, false);
      if (dated && !(turn && turn.length <= dated.length)) { const { from, length, held } = dated, dates = [from + 1, from + length] as const; return [{ step, who, days: [], dates, window: { unit: "month", from, length }, held, all, there: (at) => dateOf[at] >= dates[0] && dateOf[at] <= dates[1] }]; }
      if (turn) { const { from, length, held } = turn, window: WeekWindow = { unit: "month", from, length }; return [{ step, who, days: [], window, held, all, there: (at) => inside(window, month[at]) }]; }
      return [];
    };
    const own = names.flatMap((_, step) => ownOf(step, -1, { day: busy.day[step], month: busy.month[step], date: busy.date[step] })), known = new Set(own.map(({ step }) => step));
    // By each who does it and each value of the columns, where it is not so with all.
    if (everybody > 1) {
      const rows = names.map((_, step) => !known.has(step) && busy.day[step].reduce((sum, count) => sum + count, 0) >= 5 * FEWEST);
      // Round NQ: counted in one list by numbers in a row, those who did too little to be told of left out.
      const did = new Int32Array(staff), asked: number[] = [];
      if (people) for (const who of people.of) if (who >= 0) did[who]++;
      for (let who = 0; who < staff + valued.length; who++) if (who >= staff || did[who] >= 4 * FEWEST) asked.push(who);
      const many = asked.length, placeAmong = new Int32Array(staff + valued.length).fill(-1);
      asked.forEach((who, place) => { placeAmong[who] = place; });
      const each = function* (visit: (key: number, at: number) => void): Slices<void> {
        const ofCase: number[] = [];
        yield* inChunks(size, (from, to) => { for (let index = from; index < to; index++) {
          let first = staff;
          ofCase.length = 0;
          for (const { values, of } of kindsOf) { if (of[index] !== NO_VALUE) ofCase.push(placeAmong[first + of[index]]); first += values.length; }
          for (let at = offsets[index]; at < offsets[index + 1]; at++) {
            if (!rows[steps[at]] || Number.isNaN(ends[at])) continue;
            const who = doer(at), row = steps[at] * many;
            if (who >= 0 && placeAmong[who] >= 0) visit(row + placeAmong[who], at);
            for (let place = 0; place < ofCase.length; place++) visit(row + ofCase[place], at);
          }
        } });
      };
      const often = new Int32Array(width * many), met: number[] = [];
      yield* each((key) => { if (!often[key]++) met.push(key); });
      // The days of the week, the places in the month and its dates of each that is done often enough.
      const kept = met.filter((key) => often[key] >= 4 * FEWEST), lineOf = new Int32Array(often.length).fill(-1), dates = PLACES.day + PLACES.month, line = dates + PLACES.month, counts = new Float64Array(kept.length * line);
      kept.forEach((key, place) => { lineOf[key] = place * line; });
      if (kept.length) yield* each((key, at) => {
        const own = lineOf[key];
        if (own < 0) return;
        counts[own + day[at]]++;
        if (byMonth) { counts[own + PLACES.day + month[at]]++; counts[own + dates + dateOf[at] - 1]++; }
      });
      kept.forEach((key, place) => { const these = counts.subarray(place * line, (place + 1) * line); own.push(...ownOf(Math.floor(key / many), asked[key % many], { day: these.subarray(0, PLACES.day), month: these.subarray(PLACES.day, dates), date: these.subarray(dates) })); });
    }
    if (!own.length) return [];
    const byStep = new Map<number, { item: Own; dates: Map<number, number>; months: Set<number>; before: number; waited: Numbers; real: Numbers; cases: Places; time: number; last: number; others: [sum: number, count: number] }[]>();
    for (const item of own) byStep.set(item.step, [...byStep.get(item.step) ?? [], { item, dates: new Map(), months: new Set(), before: 0, waited: numberList(), real: numberList(), cases: placeList(), time: 0, last: -1, others: [0, 0] }]);
    const each = [...byStep.values()].flat(), apart = each;
    let time = 0;
    yield* inChunks(size, (from, to) => { for (let index = from; index < to; index++) {
      let whole = 0;
      for (let at = offsets[index] + 1; at < offsets[index + 1]; at++) {
        const since = ends[at - 1], until = moment(at);
        if (!(until >= since)) continue;
        const waited = measure(since, until);
        whole += waited;
        if (steps[at - 1] !== steps[at]) for (const own of byStep.get(steps[at]) ?? []) {
          if (own.item.who >= 0 && !belongs(own.item.who, at, index)) { own.others[0] += waited; own.others[1]++; continue; }
          own.last = index;
          const date = Math.floor(until / DAY), done = own.dates.get(date) ?? 0;
          own.dates.set(date, done + 1);
          if (!done && byMonth) own.months.add(monthPlace(clock, until)[1]);
          own.waited.push(waited); own.real.push((until - since) / 1000); own.cases.push(index);
          if (own.item.there(at - 1)) own.before++;
        }
      }
      time += whole;
      for (const own of apart) if (own.last === index) own.time += whole;
    } });
    const found = each.flatMap(({ item: { step, who, days, dates, window, held, all }, dates: done, months, before, waited, real, cases, time: theirs, others }) => {
      const waits = waited.all(), sum = waits.reduce((sum, value) => sum + value, 0), three = days.length > TWO_DAYS, few = who < 0 && sum < HOLDS * time && sum >= OF_ALL * time && sum >= HOLDS_THEIRS * theirs, share = sum / (who < 0 && !few ? time : theirs), monthly = window.unit === "month", whose = who < 0 ? {} : whoOrWhere(who);
      if (monthly ? months.size < DATED_MONTHS || months.size < MOST_MONTHS * (Math.max(...months) - Math.min(...months) + 1) : done.size < DATES || onFewDates([...done.values()])) return [];
      // Who works three days a week keeps nobody waiting where the others do the rest.
      if (three && who >= 0 && !(others[1] >= FEWEST && sum / waits.length >= LONGER_THAN_OTHERS * others[0] / others[1])) return [];
      if (waits.length < FEWEST || before > (three ? BEFORE_THREE : BEFORE_THEM) * waits.length || !(median(real.all()) >= WAITED) || !(share >= HOLDS)) return [];
      // Round LM-C288: a reminder goes out 31 days after the bill, or on the Monday after: "done on Mondays, Thursdays and Fridays only: cases typically wait 31 days for it" laid at the days what is three of the 31.
      if (!monthly && median(real.all()) > OWN_GAPS * longestGap(days) * 86_400) return [];
      const told: WeekFinding & { kind: "days" } = { kind: "days", window, cases: [held, all - held], ids: who < 0 && !few ? new Int32Array(0) : Int32Array.from(new Set(cases.all())), step, days, ...(dates ? { dates } : {}), ...everyOther(days, done), typical: median(waits), share, ...whose, ...(few ? { theirs: true } : {}) };
      return [{ told, sort: who < 0 ? null : sortOf(who), all: sum }];
    }).sort((a, b) => b.all - a.all);
    // Told apart one way for each step: the depot in Kassel has a carrier of its own, whose truck leaves on the same Tuesdays.
    return found.filter(({ told: { step }, sort }) => found.find(({ told }) => told.step === step)!.sort === sort).slice(0, OWN_TOLD).map(({ told }) => told);
  }

  /** Round LM-C282: a jury that meets on 6 March, 24 July and 23 October is not one that meets on Thursdays (set-days.ts tells the days). */
  function onFewDates(dates: number[]): boolean {
    const fullest = [...dates].sort((a, b) => b - a).slice(0, DATES - 1);
    return fullest.reduce((sum, count) => sum + count, 0) >= ON_FEW * dates.reduce((sum, count) => sum + count, 0);
  }

  /** The fewest days in a row, a few at most, that hold nearly all of a step; `around`: past the last one from the first again. */
  function fewDays(counts: Float64Array, all: number, around: boolean): { from: number; length: number; held: number } | null {
    for (let length = 1; length <= OWN_DATES; length++) {
      let best = { from: 0, length, held: 0 };
      for (let from = 0; from < (around ? counts.length : counts.length - length + 1); from++) { let held = 0; for (let at = 0; at < length; at++) held += counts[(from + at) % counts.length]; if (held > best.held) best = { from, length, held }; }
      if (best.held >= ON_THEM * all) return best;
    }
    return null;
  }

  function spelled(who: number): string { return people!.spelled?.[who] ?? people!.names[who]; }

  /** One of those who do the steps, or a value of a column, as a finding names it; and what the two are told apart by. */
  function whoOrWhere(who: number): { by?: { name: string }; where?: { label: string; value: string; there?: true } } {
    if (who >= marksFrom) { const { column, value } = marked[who - marksFrom]; return { where: { label: column.label, value: column.values[value], there: true } }; }
    if (who < staff) return { by: { name: spelled(who) } };
    const { column, value } = valued[who - staff];
    return { where: { label: column.label, value: column.values[value] } };
  }
  function sortOf(who: number): CaseColumn | StepColumn | "people" | "before" { return who >= marksFrom ? marked[who - marksFrom].column : who >= before ? "before" : who < staff ? "people" : valued[who - staff].column; }

  /** Whether a time is one's: of the one who did the step (or the one before, `since`), or of the cases with the value. */
  function belongs(who: number, done: number, index: number, since = -1): boolean {
    if (who < staff) return doer(done) === who;
    if (who >= marksFrom) { const { column, value } = marked[who - marksFrom]; return since >= 0 && column.of[since] === value; }
    if (who >= before) return since >= 0 && doer(since) === who - before;
    const { column, value } = valued[who - staff];
    return column.of[index] === value;
  }

  /**
   * Round LM-C159: the longest of these waits (and works) by each value of the columns, where they take those cases longer than the others.
   * Round LM-C272: or where they take them longer at some part of the day only. Critical tickets are taken up within half an hour, sooner than any
   * others, and after five hours when they come at night: as they wait less on the whole they were not asked about at all.
   */
  function* ofEachValue(those: readonly Spent[]): Slices<Spent[]> {
    const rows = new Map(those.map(({ from, step }, row) => [(from + 1) * width + step, row])), counts = new Float64Array(those.length * valued.length), all = new Float64Array(counts.length), byHour = units.includes("hour"), inPart = new Float64Array(byHour ? counts.length * DAY_PARTS : 0), logs = new Float64Array(inPart.length);
    const at = noted.at.all(), done = noted.done.all(), cases = noted.cases.all(), seconds = noted.seconds.all();
    yield* inChunks(at.length, (lower, upper) => { for (let place = lower; place < upper; place++) {
      const row = rows.get((at[place] === done[place] ? 0 : steps[at[place]] + 1) * width + steps[done[place]]);
      if (row === undefined) continue;
      const part = Math.floor((at[place] === done[place] ? since! : placeOf).hour[at[place]] * DAY_PARTS / 24), log = Math.log(least + seconds[place]);
      let first = row * valued.length;
      for (const { values, of } of kindsOf) { const value = of[cases[place]]; if (value !== NO_VALUE) { counts[first + value]++; all[first + value] += seconds[place]; if (byHour) { const cell = (first + value) * DAY_PARTS + part; inPart[cell]++; logs[cell] += log; } } first += values.length; }
    } });
    const found = those.flatMap(({ from, step, count, all: total }, row) => valued.flatMap((_, value): Spent[] => {
      const own = counts[row * valued.length + value], took = all[row * valued.length + value];
      return own >= 4 * FEWEST && count - own >= FEWEST && took / own >= TAKE_MORE * (total - took) / (count - own) ? [{ from, step, who: staff + value, count: own, all: took }] : [];
    })).sort((a, b) => b.all - a.all), told = [false, true].flatMap((work) => found.filter(({ from }) => from < 0 === work).slice(0, MOST_WAITS));
    if (byHour) told.push(...those.flatMap(({ from, step, count }, row) => valued.flatMap((_, value): (Spent & { longer: number })[] => {
      const cell = row * valued.length + value, own = counts[cell], parts = Array.from({ length: DAY_PARTS }, (_, part) => cell * DAY_PARTS + part);
      if (own < 4 * FEWEST || count - own < FEWEST || told.some((item) => item.from === from && item.step === step && item.who === staff + value)) return [];
      const usual = parts.reduce((sum, part) => sum + logs[part], 0) / own, longer = Math.max(...parts.filter((part) => inPart[part] >= FEWEST).map((part) => logs[part] / inPart[part] - usual));
      return longer >= Math.log(FAR_LONGER) ? [{ from, step, who: staff + value, count: own, all: all[cell], longer }] : [];
    })).sort((a, b) => b.longer - a.longer).slice(0, MOST_AT_HOURS).map(({ longer: _, ...item }) => { partly.add(keyOf(item.from, item.step, item.who)); return item; }));
    for (const item of told) spent.set(keyOf(item.from, item.step, item.who), item);
    return told;
  }

  /** Round LM-C180: and by each who did the step before, where another one does the next. */
  function* ofEachSender(those: readonly Spent[]): Slices<Spent[]> {
    const rows = new Map(those.map(({ from, step }, row) => [from * width + step, row])), counts = new Float64Array(those.length * staff), all = new Float64Array(counts.length), own = new Float64Array(counts.length);
    const at = noted.at.all(), done = noted.done.all(), seconds = noted.seconds.all();
    yield* inChunks(at.length, (lower, upper) => { for (let place = lower; place < upper; place++) {
      const who = doer(at[place]), row = who < 0 || at[place] === done[place] ? undefined : rows.get(steps[at[place]] * width + steps[done[place]]);
      if (row === undefined) continue;
      counts[row * staff + who]++; all[row * staff + who] += seconds[place];
      if (doer(done[place]) === who) own[row * staff + who]++;
    } });
    const found = those.flatMap(({ from, step, count, all: total }, row) => Array.from({ length: staff }, (_, who) => who).flatMap((who): Spent[] => {
      const times = counts[row * staff + who], took = all[row * staff + who];
      return times >= 4 * FEWEST && count - times >= FEWEST && own[row * staff + who] < 0.5 * times && took / times >= TAKE_MORE * (total - took) / (count - times) ? [{ from, step, who: before + who, count: times, all: took }] : [];
    })).sort((a, b) => b.all - a.all).slice(0, MOST_WAITS);
    for (const item of found) spent.set(keyOf(item.from, item.step, item.who), item);
    return found;
  }

  /** Round LM-C181: and with each value a column has at the step that is waited from, or that takes so long. */
  function* ofEachMark(those: readonly Spent[]): Slices<Spent[]> {
    const rows = new Map(those.map(({ from, step }, row) => [(from + 1) * width + step, row])), counts = new Float64Array(those.length * marked.length), all = new Float64Array(counts.length), marks = [...new Set(marked.map(({ column }) => column))];
    const at = noted.at.all(), done = noted.done.all(), seconds = noted.seconds.all();
    yield* inChunks(at.length, (lower, upper) => { for (let place = lower; place < upper; place++) {
      const row = rows.get((at[place] === done[place] ? 0 : steps[at[place]] + 1) * width + steps[done[place]]);
      if (row === undefined) continue;
      let first = row * marked.length;
      for (const { values, of } of marks) { const value = of[at[place]]; if (value !== NO_VALUE) { counts[first + value]++; all[first + value] += seconds[place]; } first += values.length; }
    } });
    const found = those.flatMap(({ from, step, count, all: total }, row) => marked.flatMap((_, value): Spent[] => {
      const own = counts[row * marked.length + value], took = all[row * marked.length + value];
      return own >= 4 * FEWEST && count - own >= FEWEST && took / own >= TAKE_MORE * (total - took) / (count - own) ? [{ from, step, who: marksFrom + value, count: own, all: took }] : [];
    })).sort((a, b) => b.all - a.all).slice(0, MOST_WAITS);
    for (const item of found) spent.set(keyOf(item.from, item.step, item.who), item);
    return found;
  }

  /** The times of these, and of everybody where they are one's. */
  function* gathered(wanted: readonly Spent[]): Slices<Map<number, Times>> {
    const found = new Map<number, Times & { filled: number }>(), at = noted.at.all(), done = noted.done.all(), cases = noted.cases.all(), seconds = noted.seconds.all();
    for (const { from, step, who } of wanted) for (const one of [who, -1]) {
      const key = keyOf(from, step, one), count = spent.get(key)!.count;
      if (!found.has(key)) found.set(key, { from, at: new Int32Array(count), done: new Int32Array(count), cases: new Int32Array(count), seconds: new Float64Array(count), filled: 0 });
    }
    const valuesOf = new Map<number, number[]>();
    for (const { from, step, who } of wanted) if (who >= staff) { const key = (from + 1) * width + step; valuesOf.set(key, [...valuesOf.get(key) ?? [], who]); }
    const into = (key: number, place: number) => {
      const times = found.get(key);
      if (!times) return;
      const to = times.filled++;
      times.at[to] = at[place]; times.done[to] = done[place]; times.cases[to] = cases[place]; times.seconds[to] = seconds[place];
    };
    yield* inChunks(at.length, (lower, upper) => { for (let place = lower; place < upper; place++) {
      const until = done[place], from = at[place] === until ? -1 : steps[at[place]], who = doer(until);
      into(keyOf(from, steps[until], -1), place);
      if (who >= 0) into(keyOf(from, steps[until], who), place);
      for (const value of valuesOf.get((from + 1) * width + steps[until]) ?? []) if (belongs(value, until, cases[place], at[place])) into(keyOf(from, steps[until], value), place);
    } });
    return found;
  }

  /** What tells the cases apart: their columns, and the months they started in. */
  function kindsOfCases(): { count: number; of: ArrayLike<number> }[] {
    const months = startPeriods(numbersOf(Float64Array, began, (at) => at < 0 ? NaN : ends[at]));
    return [{ count: months.reduce((most, month) => Math.max(most, month), 0) + 2, of: months.map((month) => month + 1) },
      ...[...columns?.values() ?? []].filter(({ values, label }) => values.length > 1 && !saysOutcome(label)).map(({ values, of }) => ({ count: values.length + 1, of: of.map((value) => value === NO_VALUE ? 0 : value + 1) }))];
  }

  /** Whether the cases inside still differ from the others of their own kind: orders that come at night are the web shop's. */
  function stands({ best: { window, cases, held }, asked: { places, does, cases: of } }: Pick<Candidate, "best" | "asked">, count: number, kind: ArrayLike<number>, left = LEFT): boolean {
    const all = new Float64Array(2 * count), did = new Float64Array(2 * count), gap = held[0] / cases[0] - held[1] / cases[1];
    for (let place = 0; place < of.length; place++) { const at = 2 * kind[of[place]] + Number(inside(window, places[place])); all[at]++; did[at] += does[place]; }
    let compared = 0, more = 0, beyond = 0, spread = 0;
    for (let at = 0; at < count; at++) {
      const others = all[2 * at], own = all[2 * at + 1], both = others + own, doing = did[2 * at] + did[2 * at + 1];
      if (others < 5) continue;
      compared += own; more += did[2 * at + 1] - own * did[2 * at] / others;
      beyond += did[2 * at + 1] - own * doing / both; spread += own * others * doing * (both - doing) / (both * both * (both - 1));
    }
    return compared >= BESIDE * cases[0] && more / compared * Math.sign(gap) >= left * Math.abs(gap) && beyond * Math.sign(gap) >= SURE * Math.sqrt(spread);
  }

  /**
   * Round QC: whether it is the cases that are slow and not the hour. In an office what a slow case waits for is more often put off to the next
   * morning than what a quick one does, so that of what is done between 8:00 and 10:00 more is of slow cases, and "9.5 working days where “Work
   * started” is between 8:00 and 10:00, 6.6 at other times" was told where the hour did nothing. A case is held against those that take as long
   * over their other waits; and each of those against the same waits begun at like hours, as an evening may hold up all that is done in it.
   */
  function byPace({ what, best, asked }: Candidate): boolean {
    if (what.kind !== "wait" && what.kind !== "work" || best.window.unit === "month") return false;
    const { window } = best, at = noted.at.all(), done = noted.done.all(), cases = noted.cases.all(), seconds = noted.seconds.all(), where = placeOf[window.unit], began = since?.[window.unit], groups = 2 * (width + 1) * width, logs = logsOfWaits ??= numbersOf(Float64Array, seconds, (value) => Math.log(least + value));
    const count = new Float64Array(groups), sum = new Float64Array(groups), square = new Float64Array(groups);
    const groupOf = (place: number) => { const own = at[place] === done[place]; return 2 * ((own ? 0 : steps[at[place]] + 1) * width + steps[done[place]]) + Number(inside(window, (own ? began! : where)[at[place]])); };
    for (let place = 0; place < at.length; place++) { const group = groupOf(place), log = logs[place]; count[group]++; sum[group] += log; square[group] += log * log; }
    const spread = numbersOf(Float64Array, count, (many, group) => many > 1 ? Math.sqrt(Math.max(0, square[group] / many - (sum[group] / many) ** 2)) : 0);
    const beyond = (group: number, log: number) => spread[group] > 0 ? (log - sum[group] / count[group]) / spread[group] : 0;
    const all = new Float64Array(size), waits = new Int32Array(size);
    for (let place = 0; place < at.length; place++) { all[cases[place]] += beyond(groupOf(place), logs[place]); waits[cases[place]]++; }
    // Each time without itself; of few others, so much less is known.
    const times = timesOf.get(keyOf(what.kind === "work" ? -1 : what.from, what.kind === "work" ? what.step : what.to, what.who))!, first = 2 * ((what.kind === "work" ? 0 : what.from + 1) * width + (what.kind === "work" ? what.step : what.to));
    const pace = numbersOf(Float64Array, times.at, (_, place) => { const index = times.cases[place], others = waits[index] - 1; return others > 0 ? (all[index] - beyond(first + Number(inside(window, asked.places[place])), Math.log(least + times.seconds[place]))) / (others + 2) : NaN; });
    // The other waits must be longer as well then: a visit that ends after 90 minutes whatever came before has the shorter rest where the doctor was late.
    const paces = [0, 0], known = [0, 0];
    pace.forEach((value, place) => { if (Number.isNaN(value)) return; const own = Number(inside(window, asked.places[place])); paces[own] += value; known[own]++; });
    if ((paces[1] / known[1] - paces[0] / known[0]) * Math.sign(best.held[0] / best.cases[0] - best.held[1] / best.cases[1]) <= 0) return false;
    const sorted = ascending(pace.filter((value) => !Number.isNaN(value))), cuts = Array.from({ length: PACES - 1 }, (_, part) => quantile(sorted, (part + 1) / PACES));
    const parts = numbersOf(Int32Array, pace, (value) => Number.isNaN(value) ? PACES : cuts.reduce((part, cut) => part + Number(value > cut), 0));
    return !stands({ best, asked: { ...asked, cases: numbersOf(Int32Array, parts, (_, place) => place) } }, PACES + 1, parts, LEFT_BY_PACE);
  }

  /** Round LM-C156: whether it comes again with the months: a server that was down on 30 March makes no end of the month. */
  function everyMonth({ best: { window, cases, held }, asked: { places, does, when } }: Candidate): boolean {
    if (window.unit !== "month") return true;
    const more = held[0] * cases[1] > held[1] * cases[0], turns = new Map<number, [own: number, did: number, others: number, didElse: number]>();
    for (let place = 0; place < places.length; place++) {
      const [, turn] = monthPlace(clock, when(place)), counts = turns.get(turn) ?? turns.set(turn, [0, 0, 0, 0]).get(turn)!, side = inside(window, places[place]) ? 0 : 2;
      counts[side]++; counts[side + 1] += does[place];
    }
    const told = [...turns.values()].filter(([own, , others]) => own >= IN_A_MONTH && others >= IN_A_MONTH), so = told.filter(([own, did, others, didElse]) => more ? did * others > didElse * own : did * others < didElse * own).length;
    return told.length >= MONTHS && so >= MOST_MONTHS * told.length;
  }

  /**
   * Round LM-C157: whether it is so week after week (day after day, month after month), and not a few times that happened to fall
   * there. Where too many wait at once, a hundred cases in a row wait long: "11 minutes, 22 on a Friday" was said of two bad ones.
   */
  function comesAgain({ best: { window, cases, held }, asked: { places, does, when }, what }: Candidate): boolean {
    const turns = new Map<number, [own: number, did: number, others: number, didElse: number]>(), more = held[0] * cases[1] > held[1] * cases[0] ? 1 : -1;
    const turnOf = (time: number) => window.unit === "month" ? monthPlace(clock, time)[1] : Math.floor((time + clockOffset(clock, time) * 60_000 - (window.from + 3) * (window.unit === "day" ? DAY : 0)) / (window.unit === "day" ? 7 * DAY : DAY));
    for (let place = 0; place < places.length; place++) {
      const turn = turnOf(when(place)), counts = turns.get(turn) ?? turns.set(turn, [0, 0, 0, 0]).get(turn)!, side = inside(window, places[place]) ? 0 : 2;
      counts[side]++; counts[side + 1] += does[place];
    }
    // Round LM-C264: a few appointments an afternoon, one of them missed, are few to tell a week by.
    let beyond = 0, spread = 0, count = 0;
    for (const [own, did, others, didElse] of turns.values()) {
      if (!own || !others) continue;
      const gap = did - own * (did + didElse) / (own + others);
      count++; beyond += gap; spread += gap * gap;
    }
    return count > 1 && beyond * more >= Math.min(what.kind === "step" && what.instead !== undefined ? SURE : AGAIN, SO_OFTEN * Math.sqrt(count)) * Math.sqrt(spread);
  }

  /** Whether the same wait, or a step the same cases go through (or just the others), is told already for much the same time. */
  function saysTheSame(a: Candidate, b: Candidate): boolean {
    // Round LM-C276: "“Did not attend” comes instead of “Treatment” 22% of the times on a Monday" and "14% of the times between 8:00 and 10:00", which were those of the Mondays.
    if (a.what.kind === "step" && b.what.kind === "step" && b.what.instead !== undefined && a.what.instead === b.what.instead && a.what.step === b.what.step) {
      const all = [0, 0], did = [0, 0], { best: { window, cases, held }, asked: { places, does } } = b;
      places.forEach((place, at) => { if (inside(a.best.window, a.asked.places[at])) return; const side = inside(window, place) ? 0 : 1; all[side]++; did[side] += does[at]; });
      return Math.min(...all) < FEWEST || did[0] / all[0] - did[1] / all[1] < LEFT * (held[0] / cases[0] - held[1] / cases[1]);
    }
    if (a.what.kind !== b.what.kind || a.best.window.unit !== b.best.window.unit) return false;
    // Round LM-C171: what goes by when they came to one step and by when they started, or came to another one, is counted of different cases.
    if (a.asked.cases !== b.asked.cases) [a, b] = ofTheSameCases(a, b);
    // Round LM-C159: one depot's customs that rest at weekends are its officer's and its carrier's too: only two people, or two values of one column, are two findings.
    const oneOfThem = (one: number, other: number) => one === other || one < 0 || other < 0 || sortOf(one) !== sortOf(other);
    // Round LM-C156: an approval that waits at the end of the month waits so after the entry and after a question alike.
    if (a.what.kind === "wait" && b.what.kind === "wait") return a.what.to === b.what.to && oneOfThem(a.what.who, b.what.who) && (a.what.from === b.what.from || overlap(a.best.window, b.best.window) >= 0.5);
    if (a.what.kind === "work" && b.what.kind === "work") return a.what.step === b.what.step && oneOfThem(a.what.who, b.what.who);
    if (a.what.kind === "case") return true;
    let both = 0, one = 0, other = 0;
    const size = a.asked.does.length;
    for (let at = 0; at < size; at++) { both += a.asked.does[at] & b.asked.does[at]; one += a.asked.does[at]; other += b.asked.does[at]; }
    if (!size || Math.abs((size * both - one * other) / Math.sqrt(one * (size - one) * other * (size - other))) >= ALIKE) return true;
    // More leave in the evening, and so fewer are discharged then: of those that stay as many are as ever.
    const all = [0, 0], did = [0, 0], { best: { window, cases, held }, asked: { places, does } } = b;
    for (let at = 0; at < size; at++) if (!a.asked.does[at]) { const side = inside(window, places[at]) ? 0 : 1; all[side]++; did[side] += does[at]; }
    const gap = held[0] / cases[0] - held[1] / cases[1];
    return Math.min(...all) < FEWEST || (did[0] / all[0] - did[1] / all[1]) * Math.sign(gap) < LEFT * Math.abs(gap);
  }
}

/** Two findings, each of the cases both are told of. */
function ofTheSameCases<T extends { best: Best; asked: Asked }>(a: T, b: T): [T, T] {
  const there = new Map(Array.from(a.asked.cases, (index, place) => [index, place])), ofA: number[] = [], ofB: number[] = [];
  b.asked.cases.forEach((index, place) => { const other = there.get(index); if (other !== undefined) { ofA.push(other); ofB.push(place); } });
  const only = (item: T, places: readonly number[]): T => {
    const { asked, best: { window } } = item, own = Uint8Array.from(places, (place) => asked.places[place]), does = Uint8Array.from(places, (place) => asked.does[place]), cases: [number, number] = [0, 0], held: [number, number] = [0, 0];
    own.forEach((at, place) => { const side = inside(window, at) ? 0 : 1; cases[side]++; held[side] += does[place]; });
    return { ...item, best: { ...item.best, cases, held }, asked: { places: own, does, cases: Int32Array.from(places, (place) => asked.cases[place]), when: (place: number) => asked.when(places[place]) } };
  };
  return [only(a, ofA), only(b, ofB)];
}

/** The hours (days) two windows share, as a part of those in either. */
export function overlap(a: WeekWindow, b: WeekWindow): number {
  if (a.unit !== b.unit) return 0;
  let both = 0, either = 0;
  for (let at = 0; at < PLACES[a.unit]; at++) { const [x, y] = [inside(a, at), inside(b, at)]; both += Number(x && y); either += Number(x || y); }
  return both / either;
}

const clockHour = (hour: number) => `${hour % 24}:00`;
/** "between 17:00 and 23:00", "on a Friday", "from Friday to Sunday", "at the weekend", "in the last 5 days of a month". */
export function windowWords({ unit, from, length, after, before }: WeekWindow): string {
  if (unit === "month") {
    const days = (many: number) => many === 1 ? "day" : `${many} days`, last = PLACES.month - from;
    if (from === 0) return `${length === 1 ? "on" : "in"} the first ${days(length)} of a month`;
    // Round LM-C299: neither at the beginning nor at the end: "Accruals", from the 2nd to the 5th, was "done in the last 4 days of a month only".
    if (from + length <= FROM_BEGINNING) return datesWords(from + 1, from + length);
    if (last > length) return length === 1 ? `${last - 1} days before the last of a month` : `${last - 1} to ${last - length} days before the last of a month`;
    return last === length ? `${length === 1 ? "on" : "in"} the last ${days(length)} of a month` : `in the last ${days(last)} of a month or the first ${days(length - last)} of the next`;
  }
  if (unit === "hour") return `between ${clockHour(from)} and ${clockHour(from + length)}`;
  if (length === 1) return `on a ${WEEKDAYS[from]}${after === undefined ? "" : ` after ${clockHour(after)}`}${before === undefined ? "" : ` before ${clockHour(before)}`}`;
  return from === 5 && length === 2 ? "at the weekend" : length === 2 ? `on a ${WEEKDAYS[from]} or ${WEEKDAYS[(from + 1) % 7]}` : `from ${WEEKDAYS[from]} to ${WEEKDAYS[(from + length - 1) % 7]}`;
}

const ordinal = (day: number) => `${day}${day % 10 === 1 && day !== 11 ? "st" : day % 10 === 2 && day !== 12 ? "nd" : day % 10 === 3 && day !== 13 ? "rd" : "th"}`;
/** "on the 25th of a month", "on the 24th or 25th of a month", "from the 23rd to the 25th of a month". */
const datesWords = (first: number, last: number): string => first === last ? `on the ${ordinal(first)} of a month` : last === first + 1 ? `on the ${ordinal(first)} or ${ordinal(last)} of a month` : `from the ${ordinal(first)} to the ${ordinal(last)} of a month`;
/** "on Tuesdays and Fridays", "on the 25th of a month", "on the 24th or 25th of a month", "from the 23rd to the 25th of a month", "in the last 2 days of a month". */
/** "Mondays and Tuesdays", "Mondays, Wednesdays and Fridays", "Mondays to Wednesdays". */
const daysInWords = (days: readonly number[]): string => {
  const names = days.map((day) => `${WEEKDAYS[day]}s`), last = names.length - 1;
  return last > 1 && days.every((day, at) => day === days[0] + at) ? `${names[0]} to ${names[last]}` : last > 0 ? `${names.slice(0, last).join(", ")} and ${names[last]}` : names[0];
};
export const ownDaysWords = ({ days, dates, window, every }: WeekFinding & { kind: "days" }): string => every ? `every ${["second", "third", "fourth"][every - 2]} ${WEEKDAYS[days[0]]}` : days.length ? `on ${daysInWords(days)}`
  : dates ? datesWords(...dates) : windowWords(window);

/** Round SY: of the gaps between its days the part that must be as many weeks. */
const AS_MANY_WEEKS = 0.8;
/**
 * Round SY: a committee that meets every second Thursday "is done on Thursdays only", and that it is every other one stood in a line of its own further down, as days "typically 14 days apart". `done`: how often on each day.
 * A day with hardly any is none of its own: what was written down late.
 */
function everyOther(days: readonly number[], done: ReadonlyMap<number, number>): { every?: number } {
  const all = [...done.values()].reduce((sum, times) => sum + times, 0), own = [...done].filter(([, times]) => times >= all / done.size / 10).map(([day]) => day).sort((a, b) => a - b), gaps = own.slice(1).map((day, at) => day - own[at]);
  const every = [2, 3, 4].find((weeks) => gaps.filter((gap) => gap === 7 * weeks).length >= AS_MANY_WEEKS * gaps.length);
  return days.length === 1 && gaps.length > 2 && every ? { every } : {};
}

/** What the times outside of it are called. */
const restWords = ({ unit, after }: WeekWindow) => after !== undefined ? "at that time on other days" : unit === "hour" ? "at other times" : unit === "day" ? "on other days" : "in the rest of the month";

/** "Dr Blanc", "Destination “Memphis”": with whom a wait or a step takes longer then, "" with everybody. */
export const whoseWords = ({ by, where, sent }: { by?: { name: string }; where?: { label: string; value: string }; sent?: { name: string } }): string => by ? by.name : sent ? sent.name : where ? `${where.label} “${where.value}”` : "";

function inARow<T extends Float64Array | Uint8Array | Int32Array>(kind: new (length: number) => T, first: T, then: T): T {
  const both = new kind(first.length + then.length);
  both.set(first); both.set(then, first.length);
  return both;
}

/** Values as whoseWords quotes them, several as `7” or “8`. */
const valuesTold = (values: readonly string[]): string => values.length < 2 ? values[0] : `${values.slice(0, -1).join("”, “")}” or “${values[values.length - 1]}`;

/** The finding as a sentence. */
export function weekSentence(item: WeekFinding, names: readonly string[], shown: (seconds: number) => string): ComparisonText[] {
  const { dayHours } = item, duration = dayHours === undefined ? shown : (seconds: number) => workingDuration(seconds, dayHours);
  const when = windowWords(item.window), rest = restWords(item.window);
  if (item.kind === "wait" || item.kind === "work") {
    const { median: [long, short] } = item, apart = item.by ?? item.where ?? item.sent, [others, usual] = apart?.others.map(duration) ?? [], whose = whoseWords(item), by = whose && [" with ", { b: whose }];
    const beside = !apart || Number.isNaN(apart.others[0]) ? "" : `; with the others ${others === usual ? `${others} either way` : Math.abs(apart.others[0] - apart.others[1]) < 0.1 * apart.others[1] ? `about ${usual} either way` : `${others} then and ${usual} otherwise`}`;
    if (item.kind === "wait" && item.sent) return [`From “${names[item.from]}” to “${names[item.to]}” it typically takes `, { b: duration(long) }, " where ", { b: item.sent.name }, ` does “${names[item.from]}” `, { b: when }, `, ${duration(short)} ${rest}${beside}.`];
    // Round SG: "From “Leitung geprüft” to “Termin vergeben” it typically takes 2.1 days with Region “Bayern” or “Baden” where “Leitung geprüft” is on a Saturday, 8.2 hours on other days; with the others 8.6 hours then and 7.2 hours otherwise" is that nobody is there.
    if (item.kind === "wait" && item.off) return ["With ", { b: whose }, `, “${names[item.to]}” is `, { b: `${item.off.never ? "not" : "hardly ever"} done ${item.off.days.join() === "5,6" ? "at weekends" : `on ${daysInWords(item.off.days)}`}` }, `, with the others it is: cases with “${names[item.from]}” ${when} typically wait `, { b: duration(long) }, ` for it, ${duration(short)} ${rest}.`];
    if (item.kind === "wait") return [`From “${names[item.from]}” to “${names[item.to]}” it typically takes `, { b: duration(long) }, ...(by || []), ` where “${names[item.from]}” is `, { b: when }, `, ${duration(short)} ${rest}${beside}.`];
    return [`“${names[item.step]}” typically takes `, { b: duration(long) }, ...(by || []), " ", { b: when }, `, ${duration(short)} ${rest}${beside}.`];
  }
  if (item.kind === "days") return [...(!whoseWords(item) ? [`“${names[item.step]}” is done `] : item.by ? [{ b: whoseWords(item) }, ` does “${names[item.step]}” `] : ["With ", { b: whoseWords(item) }, `, “${names[item.step]}” is done `]), { b: `${ownDaysWords(item)} only` }, whoseWords(item) ? ": those cases typically wait " : item.theirs ? ": the cases that come to it typically wait " : ": cases typically wait ", { b: duration(item.typical) }, ` for it, ${shareText(item.share, 1)} of all ${whoseWords(item) || item.theirs ? "their" : "the"} time between steps.`];
  if (item.kind === "case") return ["Cases that start ", { b: when }, " typically take ", { b: duration(item.median[0]) }, `, the others ${duration(item.median[1])}.`];
  if (item.instead !== undefined) return [{ b: `“${names[item.step]}” comes instead of “${names[item.instead]}”` }, ` ${shareText(item.held[0], item.cases[0])} of the times `, { b: when }, `, ${shareText(item.held[1], item.cases[1])} at other times.`];
  if (item.next) return [`After “${names[item.at!]}” `, { b: when }, ", ", { b: `“${names[item.step]}” comes next` }, ` in ${shareText(item.held[0], item.cases[0])} of the times, otherwise in ${item.held[1] ? shareText(item.held[1], item.cases[1]) : "none"}.`];
  if (item.at !== undefined) return [{ b: shareOfCases(item.held[0], item.cases[0], true) }, ` of the cases with “${names[item.at]}” `, { b: when }, ` ${item.at === item.step ? "do it more than once" : comesTo(names, item)}, ${shareOfCases(item.held[1], item.cases[1])} of the others.`];
  return [{ b: shareOfCases(item.held[0], item.cases[0], true) }, " of the cases that start ", { b: when }, ` ${comesTo(names, item)}, ${shareOfCases(item.held[1], item.cases[1])} of the others.`];
}

/**
 * Round LM-C269: the lines of a list of them. That three steps wait longer after a weekend is one thing, that nobody goes on with them then,
 * and was told three times: "What is done at the weekend waits longer for the step after it: from “Welding” to “NDT inspection” …".
 */
export function weekLines(items: readonly WeekFinding[], names: readonly string[], shown: (seconds: number) => string): ComparisonText[][] {
  type Plain = WeekFinding & { kind: "wait" };
  const plainWait = (item: WeekFinding): item is Plain => item.kind === "wait" && !item.by && !item.where && !item.sent && item.median[0] > item.median[1], then = (item: WeekFinding) => `${windowWords(item.window)}\u0000${item.dayHours}`;
  const together = (item: WeekFinding) => plainWait(item) ? items.filter((other): other is Plain => plainWait(other) && then(other) === then(item)) : [];
  return items.flatMap((item) => {
    const all = together(item);
    if (all.length < 2) return [weekSentence(item, names, shown)];
    if (all[0] !== item) return [];
    const { dayHours } = item, duration = dayHours === undefined ? shown : (seconds: number) => workingDuration(seconds, dayHours);
    return [["What is done ", { b: windowWords(item.window) }, " waits longer for the step after it: ", ...all.flatMap(({ from, to, median: [long, short] }, at): ComparisonText[] => [`${at ? at === all.length - 1 ? " and " : ", " : ""}from “${names[from]}” to “${names[to]}” ${at ? "" : "typically "}`, { b: duration(long) }, ` instead of ${duration(short)}`]), "."]];
  });
}

/**
 * Round LM-C156: the hours or days at which the one who keeps a step waiting (or takes longer for it) does so, where that one is
 * about as quick as the others at any other time: "Dr Blanc takes 1.9 hours, the others 1.2" was said of evenings of 9 hours.
 */
export const slowOnlyThen = ({ step, people, others, work, after }: SlowHands, week: readonly WeekFinding[]): WeekFinding | undefined => people.length !== 1 ? undefined
  : after ? week.find((item) => item.kind === "wait" && item.from === step && item.sent?.name.trim().toLowerCase() === people[0].name && item.median[1] <= LONGER * others)
  // Round LM-C159: or who does it on a Tuesday only.
  : week.find((item) => item.kind === "days" ? !work && item.step === step && item.by?.name.trim().toLowerCase() === people[0].name : (item.kind === "work" || item.kind === "wait") && (item.kind === "work") === Boolean(work) && (item.kind === "work" ? item.step : item.to) === step && item.by?.name.trim().toLowerCase() === people[0].name && item.median[1] <= LONGER * others);

/**
 * What is said of those who keep a step waiting: with when, where that is only at some hours or on some days.
 * Round LM-C207: `work`: what stands out in the steps' own times. Where those are held against each other at one count, that is
 * said here as well: "takes longer with Bruna (3.1 hours) than with the others who do it (2.1 hours), at the same Documents (13)".
 */
export const slowHandsLines = (...asked: Parameters<typeof slowHandsTold>): ComparisonText[][] => slowHandsTold(...asked).map(({ text }) => text);
/** Round RB: with what each of these lines is about, for its cases to be kept where it is read. */
export interface HandsTold { text: ComparisonText[]; slow?: readonly SlowHands[]; work?: StepDurationStandOut; week?: WeekFinding }
export function slowHandsTold(slow: readonly SlowHands[], week: readonly WeekFinding[], resources: readonly string[], names: readonly string[], duration: (seconds: number) => string, work: readonly StepDurationStandOut[] = []): HandsTold[] {
  const then = new Map(slow.map((item) => [item, slowOnlyThen(item, week)])), alike = slowWorkers(work).filter(({ reason, when }) => reason.same && !when);
  const heldOf = (item: SlowHands) => item.work && !then.get(item) && item.people.length === 1 ? alike.find(({ step, reason, too }) => reason.value.trim().toLowerCase() === item.people[0].name && (step === item.step || too?.some((other) => other.step === item.step))) : undefined;
  return [...slowHandsParts(slow.filter((item) => !then.get(item) && !heldOf(item)), resources, names, duration), ...[...new Set(slow.map(heldOf))].flatMap((item) => item ? [{ text: slowWorkSentence(item, names, duration), work: item }] : []), ...[...new Set(then.values())].flatMap((item) => item ? [{ text: weekSentence(item, names, duration), week: item }] : [])];
}

/** The cases inside, as a filter names them. */
export const weekCasesWords = (item: WeekFinding, names: readonly string[]): string =>
  item.kind === "wait" ? `cases with “${names[item.from]}”${item.sent ? ` by ${item.sent.name}` : ""} ${windowWords(item.window)}, then “${names[item.to]}”${item.by ? ` by ${item.by.name}` : item.where ? ` with ${whoseWords(item)}` : ""}` : item.kind === "days" ? `cases with “${names[item.step]}”${item.by ? ` by ${item.by.name}` : item.where ? ` and ${whoseWords(item)}` : ""}` : item.kind === "work" ? `cases with “${names[item.step]}” ${item.by ? `by ${item.by.name} ` : item.where ? `with ${whoseWords(item)} ` : ""}${windowWords(item.window)}` : item.kind === "step" && item.instead !== undefined ? `cases with “${names[item.step]}” ${windowWords(item.window)}` : item.kind === "step" && item.at !== undefined ? `cases with “${names[item.at]}” ${windowWords(item.window)}${item.next ? `, then “${names[item.step]}”` : ""}` : `cases that start ${windowWords(item.window)}`;

/** Round LM-C181: pairs of a weekday and one thing the cases have, without those whose wait is told by the day the step before was done on: operations in Theatre 2 wait on a Monday.
 * Round LM-C220: nor by the day the cases started where that comes of it: parcels sent on a Friday reach Leipzig at the weekend, and it is then that they lie there. */
export const withoutSaidOfDay = (combined: readonly CombinedCause[], week: readonly WeekFinding[]): CombinedCause[] => combined.filter(({ causes, waits }) => {
  // Round LM-C304: or two days beside each other.
  const ofADay = (cause: CombinedCause["causes"][number]) => cause.kind === "day" || cause.kind === "when" && cause.step === null && cause.window.unit === "day", day = causes.find(ofADay), other = causes.find((cause) => !ofADay(cause));
  if (!waits || !day || !other) return true;
  const isIt = (item: WithWhom) => other.kind === "who" ? [item.by?.name, item.sent?.name].some((name) => name?.trim().toLowerCase() === other.name.trim().toLowerCase()) : (other.kind === "value" || other.kind === "on") && item.where?.label === other.key && `“${item.where.value}”`.split(/(?<=”)(?:, | or )(?=“)/u).includes(other.words);
  // Round LM-C307: or how long a step itself takes: calls lie in the queue "Billing" on a Monday.
  // Round TG: or the step is done for them on a few days only: "Cases with Account type “Premium” that start on a Thursday typically take 7.4 days", as those are approved on Tuesdays and Thursdays.
  if (week.some((item) => item.kind === "days" && (item.by || item.where) && (waits.to === item.step || waits.from === null && waits.to === null) && isIt(item as WithWhom))) return false;
  return !week.some((item) => (item.kind === "wait" ? item.from === waits.from && item.to === waits.to : item.kind === "work" && waits.from === null && item.step === waits.to) && item.window.unit === "day" && isIt(item as WithWhom));
});

/**
 * Round SH: times of the day at which those with one thing wait longer, without the ones who wait only where a step was left out. Nordia approves within three days with photos and in nine
 * without, so what half of its cases wait says little: "5 days with Nordia where “Estimate sent” is between 9:00 and 18:00, 3.7 days at other times" came of a few more without then.
 */
export const withoutLeftOut = (week: readonly WeekFinding[], combined: readonly CombinedCause[]): WeekFinding[] => week.filter((item) => item.kind !== "wait" || !combined.some(({ causes, waits }) => {
  const [other] = causes.filter(({ kind }) => kind !== "undone");
  if (!waits || waits.from !== item.from || waits.to !== item.to || other?.kind !== "value" || causes.length < 2 || !causes.some(({ kind }) => kind === "undone")) return false;
  return [item.by?.name, item.sent?.name, item.where?.value].some((name) => name !== undefined && `“${name.trim().toLowerCase()}”` === other.words.toLowerCase());
}));

/** How often cases start (`step` null), or a step is done, in each hour of each day of the week: 7 rows of 24. */
export function* weekCountSlices({ offsets, steps, ends, starts }: Pick<FlatCases, "offsets" | "steps" | "ends" | "starts">, clock: LogClock, step: number | null): Slices<number[][]> {
  const counts = Array.from({ length: 7 }, () => new Array<number>(24).fill(0));
  const add = (time: number) => { if (!Number.isNaN(time)) { const [hour, day] = hourAndDay(clock, time); counts[day][hour]++; } };
  yield* inChunks(offsets.length - 1, (from, to) => {
    if (step !== null) { for (let at = offsets[from]; at < offsets[to]; at++) if (steps[at] === step) add(ends[at]); }
    else for (let index = from; index < to; index++) { const at = offsets[index]; if (at < offsets[index + 1]) add(starts && starts[at] <= ends[at] ? starts[at] : ends[at]); }
  });
  return counts;
}

/** Times in an hour of the week from which on a typical one is told. */
export const FEW_TIMES = 5;
/**
 * Round LM-C132: how long the cases that start in each hour of the week take (`step` null; those still running left out), or how
 * long it takes from a step done then to the next one: the typical times, null where there are fewer than `FEW_TIMES`, and how many.
 */
export function* weekLengthSlices({ table: { offsets, steps, ends, starts }, running }: { table: Pick<FlatCases, "offsets" | "steps" | "ends" | "starts">; running: LogCases["running"] }, clock: LogClock, step: number | null, measure: SpanMeasure): Slices<{ typical: (number | null)[][]; times: number[][] }> {
  const held = Array.from({ length: 7 }, () => Array.from({ length: 24 }, (): number[] => [])), moment = (at: number) => starts && starts[at] <= ends[at] ? starts[at] : ends[at];
  const add = (from: number, to: number) => { if (to >= from) { const [hour, day] = hourAndDay(clock, from); held[day][hour].push(measure(from, to)); } };
  yield* inChunks(offsets.length - 1, (from, to) => { for (let index = from; index < to; index++) {
    const first = offsets[index], last = offsets[index + 1] - 1;
    if (last < first) continue;
    if (step === null) { if (running[index] !== RUNNING) add(moment(first), ends[last]); continue; }
    for (let at = first; at < last; at++) if (steps[at] === step && steps[at + 1] !== step) add(ends[at], moment(at + 1));
  } });
  return { typical: held.map((hours) => hours.map((found) => found.length >= FEW_TIMES ? median(Float64Array.from(found)) : null)), times: held.map((hours) => hours.map((found) => found.length)) };
}

/** Round LM-C134: the times the palest and the darkest hour of the week stand for, of all in order: the few longest share the darkest. Hours that hardly differ stay pale. */
export function weekShades(values: readonly number[]): [low: number, top: number] {
  const top = values[Math.floor((values.length - 1) * 0.95)], low = values[Math.floor((values.length - 1) * 0.05)];
  return [Math.min(low, 0.8 * top), top];
}

/** The counts of the week as a sheet: when cases start, then each step, the most common first. */
export function* weekCountTableSlices(table: Pick<FlatCases, "names" | "offsets" | "steps" | "ends" | "starts">, clock: LogClock): Slices<SheetTable> {
  const often = new Float64Array(table.names.length), rows: SheetCell[][] = [];
  for (const step of table.steps) often[step]++;
  const listed = table.names.map((_, step) => step).filter((step) => often[step]).sort((a, b) => often[b] - often[a]).slice(0, MOST_WAITS);
  for (const step of [null, ...listed]) (yield* weekCountSlices(table, clock, step)).forEach((hours, day) => rows.push([step === null ? "Cases start" : table.names[step], WEEKDAYS[day], ...hours]));
  return { name: "When in the week", columns: [{ header: "What" }, { header: "Weekday" }, ...Array.from({ length: 24 }, (_, hour) => ({ header: `${hour}:00`, kind: "count" as const }))], rows };
}

export function weekTable(items: readonly WeekFinding[], names: readonly string[], duration: (seconds: number) => string, working = false): SheetTable {
  const unit = working ? "working hours" : "hours", counted = items.some(({ dayHours }) => dayHours !== undefined);
  return {
    name: "Hours and weekdays",
    columns: [{ header: "Finding" }, { header: "When" }, { header: "Cases or waits then", kind: "count" }, { header: "At other times", kind: "count" }, { header: `Typical time then (${unit})`, kind: "hours" }, { header: `Typical time else (${unit})`, kind: "hours" }, { header: "Share then", kind: "percent" }, { header: "Share else", kind: "percent" }, ...(counted ? [{ header: "Counted in" }] : [])],
    rows: items.map((item) => [weekSentence(item, names, duration).map((run) => typeof run === "string" ? run : run.b).join(""), item.kind === "days" ? ownDaysWords(item) : windowWords(item.window), ...item.cases, ...(item.kind === "days" ? [hoursCell(item.typical), null, null, null] : item.kind === "step" ? [null, null, item.held[0] / item.cases[0], item.held[1] / item.cases[1]] : [hoursCell(item.median[0]), hoursCell(item.median[1]), null, null]), ...(counted ? [item.kind === "step" ? "" : item.dayHours === undefined ? unit : "working hours"] : [])]),
  };
}

/** Of all that happens, how much the days and the hours told hold at least. */
const NEARLY_ALL = 0.9;
/** The shortest stretch that holds nearly all, as its first place and its length; it does not run over the end. */
function stretchOf(counts: readonly number[]): [from: number, length: number, held: number] {
  const all = counts.reduce((sum, times) => sum + times, 0);
  for (let length = 1; length < counts.length; length++) {
    let best = 0, from = 0;
    for (let at = 0; at + length <= counts.length; at++) { const held = counts.slice(at, at + length).reduce((sum, times) => sum + times, 0); if (held > best) { best = held; from = at; } }
    if (best >= NEARLY_ALL * all) return [from, length, best];
  }
  return [0, counts.length, all];
}

/**
 * Round LM-C200: the week in a sentence. "Most often on Fridays from 8:00 to 9:00: 99 of 5,500 (2%)" said little of an office that
 * works from Monday to Friday, 7:00 to 18:00: the days and the hours that hold nearly all are told first.
 */
export function busyWeekWords(counts: readonly (readonly number[])[], share: (part: number, all: number) => string): string {
  const all = counts.flat().reduce((sum, times) => sum + times, 0), [day, days, onDays] = stretchOf(counts.map((hours) => hours.reduce((sum, times) => sum + times, 0)));
  const own = counts.slice(day, day + days), [hour, hours, held] = stretchOf(Array.from({ length: 24 }, (_, at) => own.reduce((sum, week) => sum + week[at], 0)));
  let top: [number, number] = [0, 0];
  counts.forEach((week, at) => week.forEach((times, from) => { if (times > counts[top[0]][top[1]]) top = [at, from]; }));
  const most = `${WEEKDAYS[top[0]]}s from ${top[1]}:00 to ${top[1] + 1}:00`, times = counts[top[0]][top[1]].toLocaleString("en-US");
  const inHours = hours <= 14 ? ` between ${hour}:00 and ${hour + hours}:00` : "", last = WEEKDAYS[day + days - 1];
  const onlyDays = days > 6 ? inHours && "on any day" : days > 2 ? `from ${WEEKDAYS[day]} to ${last}` : `on ${WEEKDAYS[day]}s${days > 1 ? ` and ${last}s` : ""}`;
  if (!onlyDays || days === 1 && hours === 1) return `Most often on ${most}: ${times} of ${all.toLocaleString("en-US")} (${share(counts[top[0]][top[1]], all)})`;
  return `${share(inHours ? held : onDays, all)} of the ${all.toLocaleString("en-US")} are ${onlyDays}${inHours}, most of all on ${most} (${times}).`;
}

/** Round LM-C129: whether the hours of a week differ by no more than chance: "Most often on Mondays from 21:00 to 22:00: under 1%" was said of a web shop's returns. */
export function evenWeek(counts: readonly (readonly number[])[]): boolean {
  const all = counts.flat(), mean = all.reduce((sum, times) => sum + times, 0) / Math.max(1, all.length);
  // The squared distances from the mean add up to the number of hours, give or take four times their own spread.
  return mean > 0 && all.reduce((sum, times) => sum + (times - mean) ** 2, 0) / mean <= all.length + 4 * Math.sqrt(2 * all.length);
}
