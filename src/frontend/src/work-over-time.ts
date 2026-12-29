import { isNear, type ChartSpan } from "./far-dates";
import { cellAt } from "./lean-cases";
import { inChunks, sharedSlices, wholly, type Slices } from "./slices";
import type { Trace } from "./types";
import { isMadeUp, madeUpDay, madeUpWeek } from "./made-up-day";
import { clockOffset, eventInstants, instantAt, type LogClock } from "./log-clock";

/** The length of one period of the work-over-time charts. */
export type WorkPeriod = "minute" | "10 minutes" | "hour" | "day" | "week" | "month" | "quarter";

/** Round LM-C14: the periods a reader can pick, in order. */
export const WORK_PERIODS: readonly WorkPeriod[] = ["minute", "10 minutes", "hour", "day", "week", "month", "quarter"];

export interface WorkBucket {
  /** The period's first moment on the log's clock (epoch ms of those wall-clock fields read as UTC). */
  start: number;
  /** Events that happened in the period. */
  events: number;
  /** Cases in progress during the period: started at or before its end and finished at or after its start. */
  open: number;
  /** Cases whose first event falls in the period. */
  started: number;
  /** Round LM-C14: cases whose last event falls in the period (what the process got done). */
  finished: number;
}

export interface WorkOverTime {
  period: WorkPeriod;
  buckets: WorkBucket[];
  /** The bucket with the most events and the one with the most cases open (indices). */
  busiest: number;
  mostOpen: number;
  /** Cases with at least one timed event. */
  cases: number;
  /** Round LM-C5: each timed case's first and last period (bucket indices), flat: [from0, to0, from1, to1, ...]. */
  caseRanges: Int32Array;
  /** Round LM-C95: the place of each of them in the log. */
  caseOf: Int32Array;
  /** Round LM-C280: of a part of the log's time, the places of the cases whose last event lies before it. */
  before?: readonly number[];
  /** Round LM-C280: by place in the log, 1 for each case still open when it ends, and how many of those are counted (`withStillOpen`). */
  goingOn?: { open: Uint8Array; cases: number };
  /** Round LM-C14: the first and last event time (on the log's clock), to size another period. */
  first: number;
  last: number;
  /** Round LM-C100: the shortest period its times tell apart: a log of dates has no hours, one of whole hours no minutes. */
  finest: WorkPeriod;
}

/** Round LM-C102: several periods in words: "3 hours", "12 spans of 10 minutes". */
export const periodsText = (count: number, period: WorkPeriod): string => `${count.toLocaleString("en-US")} ${period === "10 minutes" ? `${count === 1 ? "span" : "spans"} of 10 minutes` : `${period}${count === 1 ? "" : "s"}`}`;

/** Periods shorter than a day, told by their time too. */
/** Round LM-C132: the days off (work-calendar.ts) in each day, week, month or quarter shown, by its place; none for shorter periods. */
export function daysOffByPeriod({ buckets, period }: Pick<WorkOverTime, "buckets" | "period">, daysOff: readonly string[]): ReadonlyMap<number, string[]> {
  const found = new Map<number, string[]>(), places = new Map(isShortPeriod(period) ? [] : buckets.map((bucket, index) => [bucket.start, index]));
  for (const day of daysOff) { const at = places.get(periodStart(Date.parse(day), period)); if (at !== undefined) found.set(at, [...found.get(at) ?? [], day]); }
  return found;
}
export const isShortPeriod = (period: WorkPeriod): boolean => period === "minute" || period === "10 minutes" || period === "hour";

const MINUTE = 60_000, TEN = 600_000, HOUR = 3_600_000, DAY = 86_400_000;

/**
 * The period that gives a readable number of bars: days up to three months, weeks up to two years, months beyond.
 * Round LM-C100: minutes up to three hours and hours up to three days, where the times tell them apart; a shift, a day in
 * an emergency room or a morning of web requests was one or two bars.
 * Round LM-C102: ten minutes from there to eight hours, a shift, which was four to nine bars, if it has the events to fill them.
 */
export function workPeriod(span: number, finest: WorkPeriod = "day", events = Infinity): WorkPeriod {
  if (finest === "minute" && span <= 3 * HOUR) return "minute";
  if (finest === "minute" && span <= 8 * HOUR && events >= 60) return "10 minutes";
  if (finest !== "day" && span <= 3 * DAY) return "hour";
  return span <= 92 * DAY ? "day" : span <= 2 * 366 * DAY ? "week" : "month";
}

/** The first instant (UTC) of the period that holds `time`; weeks start on Monday. */
export function periodStart(time: number, period: WorkPeriod): number {
  if (period === "minute") return Math.floor(time / MINUTE) * MINUTE;
  if (period === "10 minutes") return Math.floor(time / TEN) * TEN;
  if (period === "hour") return Math.floor(time / HOUR) * HOUR;
  const date = new Date(time);
  if (period === "month") return Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), 1);
  if (period === "quarter") return Date.UTC(date.getUTCFullYear(), date.getUTCMonth() - (date.getUTCMonth() % 3), 1);
  const day = Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate());
  if (period === "day") return day;
  return day - ((date.getUTCDay() + 6) % 7) * DAY;
}

/** The first moment of the period after the one starting at `start`. */
export function nextPeriod(start: number, period: WorkPeriod): number {
  if (period === "minute") return start + MINUTE;
  if (period === "10 minutes") return start + TEN;
  if (period === "hour") return start + HOUR;
  if (period === "day") return start + DAY;
  if (period === "week") return start + 7 * DAY;
  const date = new Date(start);
  return Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + (period === "quarter" ? 3 : 1), 1);
}

/** Round LM-C14: how many periods of `period` a span covers (to keep a picked period readable). */
export function periodCount(min: number, max: number, period: WorkPeriod): number {
  let count = 0;
  for (let start = periodStart(min, period); start <= max; start = nextPeriod(start, period)) if (++count > 100_000) break;
  return count;
}

/**
 * Events per period and cases in progress per period (round LM-C2), the
 * overview analysts read first: how busy the process was and how much work
 * was open at once. Events without a date are left out, as in the dotted chart.
 * With the log's clock the periods are its own days (round LM-C3).
 */
export function workOverTime(traces: readonly Trace[], period?: WorkPeriod, clock?: LogClock,
  /** Round LM-C65: only the events within these times (the others' dates are far off: "9999-12-31"). */
  within?: ChartSpan | null): WorkOverTime | null {
  return wholly(workOverTimeSlices(traces, period, clock, within));
}

/** Round MM: `workOverTime` in slices, so a big log's charts over time do not hold the page as they open. */
export function workOverTimeSlices(traces: readonly Trace[], period?: WorkPeriod, clock?: LogClock, within?: ChartSpan | null): Slices<WorkOverTime | null> {
  // Round NA: worked out once for the views that ask for it.
  return countWorkOf(traces, [period, clock, within?.[0], within?.[1], within?.[2]], () => countWork(traces, period, clock, within));
}
const countWorkOf = sharedSlices<WorkOverTime | null>();

function* countWork(traces: readonly Trace[], period?: WorkPeriod, clock?: LogClock, within?: ChartSpan | null): Slices<WorkOverTime | null> {
  let spans: [number, number][] = [], places: number[] = [], before: number[] = [];
  let times: number[] = [];
  const cut = within?.[2], near = cut ?? within;
  // Days, weeks and months on the log's own clock (round LM-C3).
  const onClock = (instant: number) => clock && !clock.utc ? instant + clockOffset(clock, instant) * 60_000 : instant;
  yield* inChunks(traces.length, (chunkFrom, chunkTo) => {
    for (let at = chunkFrom; at < chunkTo; at++) {
      let first = Infinity, last = -Infinity;
      for (const instant of eventInstants(traces[at].events)) {
        if (Number.isNaN(instant) || (near && !isNear(near, instant))) continue;
        const time = onClock(instant);
        times.push(time);
        if (time < first) first = time;
        if (time > last) last = time;
      }
      if (first !== Infinity) { spans.push([first, last]); places.push(at); }
    }
  });
  if (!times.length) return null;
  let min = Infinity, max = -Infinity, finest: WorkPeriod = "day";
  for (const time of times) {
    if (time < min) min = time;
    if (time > max) max = time;
    if (finest !== "minute" && time % DAY !== 0) finest = time % HOUR !== 0 ? "minute" : "hour";
  }
  // Round LM-C259: whole periods of the part shown; the cases are known from their own beginning to their end.
  const unit = period ?? (cut ? workPeriod(onClock(within![1]) - onClock(within![0]), finest, times.length) : workPeriod(max - min, finest, times.length));
  if (cut) {
    const from = periodStart(onClock(within![0]), unit), to = nextPeriod(periodStart(onClock(within![1]), unit), unit), shown = spans.map(([first, last]) => first < to && last >= from);
    times = times.filter((time) => time >= from && time < to);
    if (!times.length) return null;
    before = places.filter((_, i) => spans[i][1] < from);
    spans = spans.filter((_, i) => shown[i]);
    places = places.filter((_, i) => shown[i]);
    min = Infinity; max = -Infinity;
    for (const time of times) { if (time < min) min = time; if (time > max) max = time; }
  }
  const starts: number[] = [];
  for (let start = periodStart(min, unit); start <= max; start = nextPeriod(start, unit)) starts.push(start);
  const index = (time: number) => {
    // Binary search: the last period starting at or before `time`.
    let low = 0, high = starts.length - 1;
    while (low < high) { const mid = (low + high + 1) >> 1; if (starts[mid] <= time) low = mid; else high = mid - 1; }
    return low;
  };
  const buckets: WorkBucket[] = starts.map((start) => ({ start, events: 0, open: 0, started: 0, finished: 0 }));
  yield* inChunks(times.length, (from, to) => { for (let at = from; at < to; at++) buckets[index(times[at])].events++; });
  // A case is open in every period from its first to its last event.
  const change = new Int32Array(buckets.length + 1);
  const caseRanges = new Int32Array(spans.length * 2);
  const begin = starts[0], over = nextPeriod(starts[starts.length - 1], unit);
  spans.forEach(([first, last], i) => {
    const from = index(first), to = index(last), before = first < begin, after = last >= over;
    change[from]++;
    change[to + 1]--;
    if (!before) buckets[from].started++;
    if (!after) buckets[to].finished++;
    caseRanges[2 * i] = before ? -1 : from;
    caseRanges[2 * i + 1] = after ? buckets.length : to;
  });
  let open = 0, busiest = 0, mostOpen = 0;
  buckets.forEach((bucket, i) => {
    open += change[i];
    bucket.open = open;
    if (bucket.events > buckets[busiest].events) busiest = i;
    if (bucket.open > buckets[mostOpen].open) mostOpen = i;
  });
  return { period: unit, buckets, busiest, mostOpen, cases: spans.length, caseRanges, caseOf: Int32Array.from(places), ...(before.length ? { before } : {}), first: min, last: max, finest };
}

/**
 * Round LM-C280: a case that is still open when the log ends is in progress until then, and nothing finished it. Counted
 * up to its last event, a nursery's waiting list fell from 1,023 children to 10 in December, with 926 of them still waiting.
 * `running`: the cases' states, RUNNING (1) for one probably still running (case-target.ts).
 */
export function withStillOpen(work: WorkOverTime, running: Uint8Array): WorkOverTime {
  const { buckets, caseOf, caseRanges } = work, size = buckets.length, change = new Int32Array(size), over = new Int32Array(size);
  let cases = 0;
  for (let at = 0; at < caseOf.length; at++) {
    if (running[caseOf[at]] !== 1) continue;
    const to = caseRanges[2 * at + 1];
    cases++;
    if (to >= size) continue;
    over[to]++;
    if (to + 1 < size) change[to + 1]++;
  }
  for (const place of work.before ?? []) if (running[place] === 1) { change[0]++; cases++; }
  if (!cases) return work;
  let more = 0, mostOpen = 0;
  const counted = buckets.map((bucket, i) => { more += change[i]; return { ...bucket, open: bucket.open + more, finished: bucket.finished - over[i] }; });
  counted.forEach((bucket, i) => { if (bucket.open > counted[mostOpen].open) mostOpen = i; });
  return { ...work, buckets: counted, mostOpen, goingOn: { open: running, cases } };
}

/** Round LM-C280: that they are, in words (" The 926 cases still open when the log ends count as in progress until then."). */
export const goingOnText = ({ goingOn }: Pick<WorkOverTime, "goingOn">): string => !goingOn ? "" : goingOn.cases === 1
  ? " The case still open when the log ends counts as in progress until then." : ` The ${goingOn.cases.toLocaleString("en-US")} cases still open when the log ends count as in progress until then.`;

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** The time of day: "08:05". */
const clockOf = (time: number) => new Date(time).toISOString().slice(11, 16);

/** Round LM-C100: which day of a log without dates this is ("day 2"), as its first one was made up. */
const dayText = (time: number) => `day ${madeUpDay(time)}`;

/**
 * Round LM-C100: a period of these charts by name. Times without a day are on a made-up one (csv-clock-times.ts): only
 * their time of day is said, with "day 2" where they run past midnight. Round LM-C102: and their weeks counted ("week 4").
 */
export function workLabel(work: Pick<WorkOverTime, "period" | "first" | "last">, start: number): string {
  const { period } = work;
  if (!isMadeUp(work.first, work.last) || period === "month" || period === "quarter") return periodLabel(start, period);
  if (period === "week") return `week ${madeUpWeek(start)}`;
  const day = dayText(start);
  return period === "day" ? day : periodStart(work.first, "day") === periodStart(work.last, "day") ? clockOf(start) : `${day}, ${clockOf(start)}`;
}

/** A mark on the charts' time axis: the bar it stands under, and its words. */
export interface WorkTick { index: number; label: string; }

/** Where a time axis is marked, the closest marks first: every so many minutes or hours of the day, days from a week's start, months of the year, years. */
const TICK_STEPS: readonly { unit: "minute" | "hour" | "day" | "week" | "month" | "year"; every: number }[] = [
  ...[1, 2, 5, 10, 15, 30].map((every) => ({ unit: "minute" as const, every })), ...[1, 2, 3, 6, 12].map((every) => ({ unit: "hour" as const, every })),
  { unit: "day", every: 1 }, { unit: "week", every: 1 }, { unit: "week", every: 2 }, ...[1, 3, 6].map((every) => ({ unit: "month" as const, every })), ...[1, 2, 5, 10, 20, 50].map((every) => ({ unit: "year" as const, every })),
];

/**
 * Round LM-C100: the marks along the axis between its first and its last period, `most` of them or fewer, at round times
 * ("09:00", "4 Mar", "Apr", "2012"): only the two ends were named, so a peak in the middle had to be pointed at to be dated.
 */
export function workTicks(work: Pick<WorkOverTime, "buckets" | "period" | "first" | "last">, most: number): WorkTick[] {
  const { buckets, period } = work, size = buckets.length;
  if (size < 3) return [];
  const madeUp = isMadeUp(work.first, work.last), oneYear = new Date(buckets[0].start).getUTCFullYear() === new Date(buckets[size - 1].start).getUTCFullYear();
  const spans = { minute: MINUTE, "10 minutes": TEN, hour: HOUR, day: DAY, week: 7 * DAY, month: 28 * DAY, quarter: 90 * DAY, year: 365 * DAY };
  for (const { unit, every } of TICK_STEPS) {
    if (spans[unit] * every < spans[period] || (madeUp && (unit === "month" || unit === "year"))) continue;
    // The number of the step a time falls in; a bar in which it changes holds the step's start.
    const step = (time: number) => {
      const date = new Date(time);
      return unit === "minute" ? Math.floor(time / MINUTE / every) : unit === "hour" ? Math.floor(time / HOUR / every) : unit === "day" ? Math.floor(time / DAY)
        : unit === "week" ? Math.floor((periodStart(time, "week") / DAY + 3) / 7 / every) : unit === "month" ? Math.floor((date.getUTCFullYear() * 12 + date.getUTCMonth()) / every) : Math.floor(date.getUTCFullYear() / every);
    };
    const found: WorkTick[] = [];
    for (let index = 1; index < size && found.length <= most; index++) {
      const start = buckets[index].start, end = nextPeriod(start, period) - 1;
      // A week that a month begins in is that month's mark.
      if (step(end) === step(start - 1)) continue;
      const date = new Date(end), first = new Date(start), day = madeUp ? unit === "week" ? `week ${madeUpWeek(end)}` : dayText(start) : `${first.getUTCDate()} ${MONTHS[first.getUTCMonth()]}`;
      const label = unit === "minute" || unit === "hour" ? clockOf(start) === "00:00" ? day : clockOf(start)
        : unit === "day" || unit === "week" ? day
        : unit === "month" ? oneYear || date.getUTCMonth() >= every ? MONTHS[date.getUTCMonth()] : `${MONTHS[date.getUTCMonth()]} ${date.getUTCFullYear()}` : String(date.getUTCFullYear());
      found.push({ index, label });
    }
    if (found.length <= most) return found;
  }
  return [];
}

/** A period's name as people say it: "4 Mar 2025, 08:00", "14 Nov 2011", "week of 14 Nov 2011", "Nov 2011", "Q4 2011". */
export function periodLabel(start: number, period: WorkPeriod): string {
  const date = new Date(start);
  if (period === "quarter") return `Q${Math.floor(date.getUTCMonth() / 3) + 1} ${date.getUTCFullYear()}`;
  const month = MONTHS[date.getUTCMonth()];
  const day = `${date.getUTCDate()} ${month} ${date.getUTCFullYear()}`;
  if (isShortPeriod(period)) return `${day}, ${clockOf(start)}`;
  return period === "month" ? `${month} ${date.getUTCFullYear()}` : period === "week" ? `week of ${day}` : day;
}

/**
 * Round LM-C5: the time frame of a run of periods (indices `from`..`to`),
 * as the Filters panel's From/To values on the log's clock: the first
 * period's first minute and the last period's last second
 * ("2012-02-06T00:00", "2012-02-26T23:59:59").
 */
export function periodRange(work: Pick<WorkOverTime, "buckets" | "period">, from: number, to: number): { from: string; to: string } {
  const first = work.buckets[Math.min(from, to)].start, last = work.buckets[Math.max(from, to)].start;
  // Round LM-C100: of hours and minutes to the last thousandth of a second: a second left out is a sixtieth of a minute.
  const short = isShortPeriod(work.period), end = nextPeriod(last, work.period) - (short ? 1 : 1000);
  return { from: new Date(first).toISOString().slice(0, 16), to: new Date(end).toISOString().slice(0, short ? 23 : 19) };
}

/** A run of periods in words: "week of 6 Feb 2012", "6 Feb 2012 to 26 Feb 2012", "Jan 2012 to Mar 2012". */
export function periodRangeLabel(work: Pick<WorkOverTime, "buckets" | "period" | "first" | "last">, from: number, to: number): string {
  const low = Math.min(from, to), high = Math.max(from, to);
  const first = work.buckets[low].start;
  if (isShortPeriod(work.period)) {
    // Hours read from the first one's start to the last one's end: "4 Mar 2025, 08:00 to 11:00".
    const end = nextPeriod(work.buckets[high].start, work.period), sameDay = periodStart(first, "day") === periodStart(end - 1, "day");
    return `${workLabel(work, first)} to ${sameDay ? clockOf(end) === "00:00" ? "24:00" : clockOf(end) : workLabel(work, end)}`;
  }
  if (isMadeUp(work.first, work.last) && (work.period === "day" || work.period === "week")) return low === high ? workLabel(work, first) : `${workLabel(work, first)} to ${workLabel(work, work.buckets[high].start)}`;
  if (low === high) return periodLabel(first, work.period);
  if (work.period === "month" || work.period === "quarter") return `${periodLabel(first, work.period)} to ${periodLabel(work.buckets[high].start, work.period)}`;
  // Weeks read from their first day to their last.
  const last = nextPeriod(work.buckets[high].start, work.period) - 86_400_000;
  return `${periodLabel(first, "day")} to ${periodLabel(last, "day")}`;
}

/** Round LM-C5: what a run of periods holds: its events, the cases that touch it and the cases wholly inside it. */
export function periodRangeCounts(work: Pick<WorkOverTime, "buckets" | "caseRanges">, from: number, to: number): { events: number; touching: number; inside: number; started: number } {
  const low = Math.min(from, to), high = Math.max(from, to);
  let events = 0, touching = 0, inside = 0, started = 0;
  for (let i = low; i <= high; i++) events += work.buckets[i].events;
  const ranges = work.caseRanges;
  for (let i = 0; i < ranges.length; i += 2) {
    if (ranges[i] > high || ranges[i + 1] < low) continue;
    touching++;
    if (ranges[i] >= low && ranges[i + 1] <= high) inside++;
    // Round LM-C56: the cases that came in during these periods, however long they ran.
    if (ranges[i] >= low) started++;
  }
  return { events, touching, inside, started };
}

/**
 * Round LM-C49: Work over time split by a column (the dotted chart's "Colour by" columns): each period's events by
 * value, and, when every case has one value of the column (a case attribute, or an event column that never changes
 * within a case), its cases in progress by value. The eight values with the most events are shown on their own,
 * ranked as the dotted chart ranks its colours (most events first, ties in the values' sorted order, a step's by its
 * id), so a value gets the same colour in both; the rest are added up as one "other values" part.
 */
export interface WorkSplit {
  /** The values shown on their own, most events first. */
  labels: string[];
  /** Values added up in the last part (0: none, and no such part). */
  others: number;
  /** Parts per period: labels.length, plus one for the other values. */
  parts: number;
  /** Events per period and part, flat: events[bucket * parts + part]. */
  events: Int32Array;
  /** Cases in progress per period and part, flat as events; null when a case's value changes along it. */
  open: Int32Array | null;
  /** Round LM-C95: each timed case's part, in the order of WorkOverTime's `caseOf`; null as `open`. */
  caseParts: Int32Array | null;
  /** Round LM-C280: the place and part of each case still open whose last event lies before what is shown. */
  before?: readonly (readonly [place: number, part: number])[];
  /** Each part's events and the cases with at least one of its events (a case attribute: the cases holding it). */
  totals: { events: number; cases: number }[];
  /** The step id of each shown label when split by step (to keep a step's cases), else empty. */
  steps: number[];
  /** Every value (events without one left out) with its events and cases, to spot one value written several ways. */
  values: { name: string; events: number; cases: number }[];
}

export type WorkSplitBy = { kind: "step" } | { kind: "resource" } | { kind: "event" | "case"; key: string };

const SPLIT_SHOWN = 8;
const SPLIT_NONE = "(none)";

/**
 * `pinned` (round LM-C52): a value to show on its own even when it is not among the eight with the most events (one
 * person of forty, asked for from the Resources view): it takes the eighth place.
 */
export function workSplit(traces: readonly Trace[], work: Pick<WorkOverTime, "buckets"> & Partial<Pick<WorkOverTime, "period" | "goingOn">>, by: WorkSplitBy, activities: readonly string[], clock?: LogClock, pinned?: string, within?: ChartSpan | null): WorkSplit {
  return wholly(workSplitSlices(traces, work, by, activities, clock, pinned, within));
}

/** Round MM: `workSplit` in slices: picking a column to split by froze a log of 560,000 events for over a second. */
export function* workSplitSlices(traces: readonly Trace[], work: Pick<WorkOverTime, "buckets"> & Partial<Pick<WorkOverTime, "period" | "goingOn">>, by: WorkSplitBy, activities: readonly string[], clock?: LogClock, pinned?: string, within?: ChartSpan | null): Slices<WorkSplit> {
  const starts = work.buckets.map((bucket) => bucket.start);
  // Round LM-C259: of a part of the log's time only its events count, and the cases that run in it.
  const cut = work.period && within?.[2], near = cut ?? within, begin = starts[0], over = cut ? nextPeriod(starts[starts.length - 1], work.period!) : Infinity;
  const bucketOf = (time: number) => {
    let low = 0, high = starts.length - 1;
    while (low < high) { const mid = (low + high + 1) >> 1; if (starts[mid] <= time) low = mid; else high = mid - 1; }
    return low;
  };
  const valueKey = new Map<string, number>(), values: string[] = [];
  const keyOf = (value: string | null | undefined) => {
    const text = value === null || value === undefined || value === "" ? SPLIT_NONE : value;
    let key = valueKey.get(text);
    if (key === undefined) { key = values.length; values.push(text); valueKey.set(text, key); }
    return key;
  };
  // One pass: each timed event's period and value key; each timed case's first and last period and its one value.
  const eventBuckets: number[] = [], eventKeys: number[] = [];
  const caseFrom: number[] = [], caseTo: number[] = [], caseKey: number[] = [], caseKeys: number[][] = [];
  let oneValue = by.kind !== "step";
  // Round LM-C280: open cases go on until the log ends; those whose last event lies before what is shown have a value and no event in it.
  const goesOn = work.goingOn?.open, waiting: [place: number, key: number][] = [];
  yield* inChunks(traces.length, (chunkFrom, chunkTo) => {
    for (let at = chunkFrom; at < chunkTo; at++) {
      const trace = traces[at];
      let first = Infinity, last = -Infinity, own = -2;
      const seen = new Set<number>();
      const caseValue = by.kind === "case" ? keyOf(trace.attributes?.[by.key]) : -1;
      const instants = eventInstants(trace.events);
      for (let index = 0; index < trace.events.length; index++) {
        const event = trace.events[index], instant = instantAt(instants, index);
        if (instant === null || (near && !isNear(near, instant))) continue;
        const time = clock && !clock.utc ? instant + clockOffset(clock, instant) * 60_000 : instant;
        const key = by.kind === "step" ? keyOf(activities[event.activity] ?? `Activity ${event.activity}`)
          : by.kind === "resource" ? keyOf(event.resource)
          : by.kind === "case" ? caseValue : keyOf(cellAt(event, by.key));
        if (!cut || time >= begin && time < over) {
          eventBuckets.push(bucketOf(time));
          eventKeys.push(key);
          seen.add(key);
        }
        if (own === -2) own = key; else if (own !== key) own = -1;
        if (time < first) first = time;
        if (time > last) last = time;
      }
      if (first === Infinity || cut && (first >= over || last < begin && goesOn?.[at] !== 1)) continue;
      if (own === -1) oneValue = false;
      if (cut && last < begin) { waiting.push([at, own]); continue; }
      caseFrom.push(bucketOf(first));
      caseTo.push(goesOn?.[at] === 1 ? starts.length - 1 : bucketOf(last));
      caseKey.push(own);
      caseKeys.push([...seen]);
    }
  });
  // Rank the values: most events first; ties by the value's sorted place (a step's by its id), as the dotted chart.
  const counts = new Array<number>(values.length).fill(0);
  for (const key of eventKeys) counts[key]++;
  const sortedPlace = new Array<number>(values.length);
  if (by.kind === "step") values.forEach((value, key) => { const id = activities.indexOf(value); sortedPlace[key] = id < 0 ? activities.length + key : id; });
  else values.map((value, key) => ({ value, key })).sort((a, b) => a.value.localeCompare(b.value)).forEach((entry, place) => { sortedPlace[entry.key] = place; });
  const ranked = values.map((_, key) => key).sort((a, b) => counts[b] - counts[a] || sortedPlace[a] - sortedPlace[b]);
  const pinnedKey = pinned === undefined ? undefined : valueKey.get(pinned);
  const shown = pinnedKey !== undefined && ranked.indexOf(pinnedKey) >= SPLIT_SHOWN ? [...ranked.slice(0, SPLIT_SHOWN - 1), pinnedKey] : ranked.slice(0, SPLIT_SHOWN);
  const others = ranked.length - shown.length;
  const parts = shown.length + (others > 0 ? 1 : 0);
  const partOf = new Int32Array(values.length).fill(shown.length);
  shown.forEach((key, part) => { partOf[key] = part; });
  const events = new Int32Array(starts.length * parts);
  for (let i = 0; i < eventKeys.length; i++) events[eventBuckets[i] * parts + partOf[eventKeys[i]]]++;
  const totals = Array.from({ length: parts }, () => ({ events: 0, cases: 0 }));
  for (const key of eventKeys) totals[partOf[key]].events++;
  const valueCases = new Array<number>(values.length).fill(0);
  yield* inChunks(caseKeys.length, (chunkFrom, chunkTo) => {
    for (let at = chunkFrom; at < chunkTo; at++) {
      const keys = caseKeys[at];
      for (const key of keys) valueCases[key]++;
      for (const part of new Set(keys.map((key) => partOf[key]))) totals[part].cases++;
    }
  });
  let open: Int32Array | null = null;
  if (oneValue) {
    const change = new Int32Array((starts.length + 1) * parts);
    caseFrom.forEach((from, i) => {
      const part = partOf[caseKey[i]];
      change[from * parts + part]++;
      change[(caseTo[i] + 1) * parts + part]--;
    });
    for (const [, key] of waiting) change[partOf[key]]++;
    open = new Int32Array(starts.length * parts);
    const running = new Int32Array(parts);
    for (let bucket = 0; bucket < starts.length; bucket++)
      for (let part = 0; part < parts; part++) { running[part] += change[bucket * parts + part]; open[bucket * parts + part] = running[part]; }
  }
  return {
    labels: shown.map((key) => values[key]), others, parts, events, open, totals, caseParts: oneValue ? Int32Array.from(caseKey, (key) => partOf[key]) : null, ...(oneValue && waiting.length ? { before: waiting.map(([place, key]) => [place, partOf[key]] as const) } : {}),
    steps: by.kind === "step" ? shown.map((key) => activities.indexOf(values[key])) : [],
    values: ranked.filter((key) => values[key] !== SPLIT_NONE).map((key) => ({ name: values[key], events: counts[key], cases: valueCases[key] })),
  };
}

/** Round LM-C49: the label of events without a value of the split column. */
export const WORK_SPLIT_NONE = SPLIT_NONE;
