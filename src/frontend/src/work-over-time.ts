import type { Trace } from "./types";
import { parseInstant } from "./dotted-chart";
import { clockOffset, type LogClock } from "./log-clock";

/** The length of one period of the work-over-time charts. */
export type WorkPeriod = "day" | "week" | "month";

export interface WorkBucket {
  /** The period's first moment on the log's clock (epoch ms of those wall-clock fields read as UTC). */
  start: number;
  /** Events that happened in the period. */
  events: number;
  /** Cases in progress during the period: started at or before its end and finished at or after its start. */
  open: number;
  /** Cases whose first event falls in the period. */
  started: number;
}

export interface WorkOverTime {
  period: WorkPeriod;
  buckets: WorkBucket[];
  /** The bucket with the most events and the one with the most cases open (indices). */
  busiest: number;
  mostOpen: number;
  /** Cases with at least one timed event. */
  cases: number;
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
  const day = Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate());
  if (period === "day") return day;
  return day - ((date.getUTCDay() + 6) % 7) * DAY;
}

function nextPeriod(start: number, period: WorkPeriod): number {
  if (period === "day") return start + DAY;
  if (period === "week") return start + 7 * DAY;
  const date = new Date(start);
  return Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 1);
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
  const buckets: WorkBucket[] = starts.map((start) => ({ start, events: 0, open: 0, started: 0 }));
  for (const time of times) buckets[index(time)].events++;
  // A case is open in every period from its first to its last event.
  const change = new Int32Array(buckets.length + 1);
  for (const [first, last] of spans) {
    const from = index(first);
    change[from]++;
    change[index(last) + 1]--;
    buckets[from].started++;
  }
  let open = 0, busiest = 0, mostOpen = 0;
  buckets.forEach((bucket, i) => {
    open += change[i];
    bucket.open = open;
    if (bucket.events > buckets[busiest].events) busiest = i;
    if (bucket.open > buckets[mostOpen].open) mostOpen = i;
  });
  return { period: unit, buckets, busiest, mostOpen, cases: spans.length };
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** A period's name as people say it: "14 Nov 2011", "week of 14 Nov 2011", "Nov 2011". */
export function periodLabel(start: number, period: WorkPeriod): string {
  const date = new Date(start);
  const month = MONTHS[date.getUTCMonth()];
  const day = `${date.getUTCDate()} ${month} ${date.getUTCFullYear()}`;
  return period === "month" ? `${month} ${date.getUTCFullYear()}` : period === "week" ? `week of ${day}` : day;
}
