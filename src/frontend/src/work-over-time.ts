import type { Trace } from "./types";
import { parseInstant } from "./dotted-chart";
import { clockOffset, type LogClock } from "./log-clock";

/** The length of one period of the work-over-time charts. */
export type WorkPeriod = "day" | "week" | "month" | "quarter";

/** Round LM-C14: the periods a reader can pick, in order. */
export const WORK_PERIODS: readonly WorkPeriod[] = ["day", "week", "month", "quarter"];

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
  /** Round LM-C14: the first and last event time (on the log's clock), to size another period. */
  first: number;
  last: number;
}

const DAY = 86_400_000;

/** The period that gives a readable number of bars: days up to three months, weeks up to two years, months beyond. */
export function workPeriod(span: number): WorkPeriod {
  return span <= 92 * DAY ? "day" : span <= 2 * 366 * DAY ? "week" : "month";
}

/** The first instant (UTC) of the period that holds `time`; weeks start on Monday. */
export function periodStart(time: number, period: WorkPeriod): number {
  const date = new Date(time);
  if (period === "month") return Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), 1);
  if (period === "quarter") return Date.UTC(date.getUTCFullYear(), date.getUTCMonth() - (date.getUTCMonth() % 3), 1);
  const day = Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate());
  if (period === "day") return day;
  return day - ((date.getUTCDay() + 6) % 7) * DAY;
}

/** The first moment of the period after the one starting at `start`. */
export function nextPeriod(start: number, period: WorkPeriod): number {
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
export function workOverTime(traces: readonly Trace[], period?: WorkPeriod, clock?: LogClock): WorkOverTime | null {
  const spans: [number, number][] = [];
  const times: number[] = [];
  for (const trace of traces) {
    let first = Infinity, last = -Infinity;
    for (const event of trace.events) {
      const instant = parseInstant(event.timestamp);
      if (instant === null) continue;
      // Days, weeks and months on the log's own clock (round LM-C3).
      const time = clock && !clock.utc ? instant + clockOffset(clock, instant) * 60_000 : instant;
      times.push(time);
      if (time < first) first = time;
      if (time > last) last = time;
    }
    if (first !== Infinity) spans.push([first, last]);
  }
  if (!times.length) return null;
  let min = Infinity, max = -Infinity;
  for (const time of times) { if (time < min) min = time; if (time > max) max = time; }
  const unit = period ?? workPeriod(max - min);
  const starts: number[] = [];
  for (let start = periodStart(min, unit); start <= max; start = nextPeriod(start, unit)) starts.push(start);
  const index = (time: number) => {
    // Binary search: the last period starting at or before `time`.
    let low = 0, high = starts.length - 1;
    while (low < high) { const mid = (low + high + 1) >> 1; if (starts[mid] <= time) low = mid; else high = mid - 1; }
    return low;
  };
  const buckets: WorkBucket[] = starts.map((start) => ({ start, events: 0, open: 0, started: 0, finished: 0 }));
  for (const time of times) buckets[index(time)].events++;
  // A case is open in every period from its first to its last event.
  const change = new Int32Array(buckets.length + 1);
  const caseRanges = new Int32Array(spans.length * 2);
  spans.forEach(([first, last], i) => {
    const from = index(first), to = index(last);
    change[from]++;
    change[to + 1]--;
    buckets[from].started++;
    buckets[to].finished++;
    caseRanges[2 * i] = from;
    caseRanges[2 * i + 1] = to;
  });
  let open = 0, busiest = 0, mostOpen = 0;
  buckets.forEach((bucket, i) => {
    open += change[i];
    bucket.open = open;
    if (bucket.events > buckets[busiest].events) busiest = i;
    if (bucket.open > buckets[mostOpen].open) mostOpen = i;
  });
  return { period: unit, buckets, busiest, mostOpen, cases: spans.length, caseRanges, first: min, last: max };
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** A period's name as people say it: "14 Nov 2011", "week of 14 Nov 2011", "Nov 2011", "Q4 2011". */
export function periodLabel(start: number, period: WorkPeriod): string {
  const date = new Date(start);
  if (period === "quarter") return `Q${Math.floor(date.getUTCMonth() / 3) + 1} ${date.getUTCFullYear()}`;
  const month = MONTHS[date.getUTCMonth()];
  const day = `${date.getUTCDate()} ${month} ${date.getUTCFullYear()}`;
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
  const end = nextPeriod(last, work.period) - 1000;
  return { from: new Date(first).toISOString().slice(0, 16), to: new Date(end).toISOString().slice(0, 19) };
}

/** A run of periods in words: "week of 6 Feb 2012", "6 Feb 2012 to 26 Feb 2012", "Jan 2012 to Mar 2012". */
export function periodRangeLabel(work: Pick<WorkOverTime, "buckets" | "period">, from: number, to: number): string {
  const low = Math.min(from, to), high = Math.max(from, to);
  const first = work.buckets[low].start;
  if (low === high) return periodLabel(first, work.period);
  if (work.period === "month" || work.period === "quarter") return `${periodLabel(first, work.period)} to ${periodLabel(work.buckets[high].start, work.period)}`;
  // Weeks read from their first day to their last.
  const last = nextPeriod(work.buckets[high].start, work.period) - 86_400_000;
  return `${periodLabel(first, "day")} to ${periodLabel(last, "day")}`;
}

/** Round LM-C5: what a run of periods holds: its events, the cases that touch it and the cases wholly inside it. */
export function periodRangeCounts(work: Pick<WorkOverTime, "buckets" | "caseRanges">, from: number, to: number): { events: number; touching: number; inside: number } {
  const low = Math.min(from, to), high = Math.max(from, to);
  let events = 0, touching = 0, inside = 0;
  for (let i = low; i <= high; i++) events += work.buckets[i].events;
  const ranges = work.caseRanges;
  for (let i = 0; i < ranges.length; i += 2) {
    if (ranges[i] > high || ranges[i + 1] < low) continue;
    touching++;
    if (ranges[i] >= low && ranges[i + 1] <= high) inside++;
  }
  return { events, touching, inside };
}
