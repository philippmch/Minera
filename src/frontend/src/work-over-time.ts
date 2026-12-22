import { isNear } from "./far-dates";
import { inChunks, wholly, type Slices } from "./slices";
import type { Trace } from "./types";
import { clockOffset, eventInstants, instantAt, type LogClock } from "./log-clock";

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
  /** Round LM-C95: the place of each of them in the log. */
  caseOf: Int32Array;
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
export function workOverTime(traces: readonly Trace[], period?: WorkPeriod, clock?: LogClock,
  /** Round LM-C65: only the events within these times (the others' dates are far off: "9999-12-31"). */
  within?: readonly [number, number] | null): WorkOverTime | null {
  return wholly(workOverTimeSlices(traces, period, clock, within));
}

/** Round MM: `workOverTime` in slices, so a big log's charts over time do not hold the page as they open. */
export function* workOverTimeSlices(traces: readonly Trace[], period?: WorkPeriod, clock?: LogClock, within?: readonly [number, number] | null): Slices<WorkOverTime | null> {
  const spans: [number, number][] = [], places: number[] = [];
  const times: number[] = [];
  yield* inChunks(traces.length, (chunkFrom, chunkTo) => {
    for (let at = chunkFrom; at < chunkTo; at++) {
      let first = Infinity, last = -Infinity;
      for (const instant of eventInstants(traces[at].events)) {
        if (Number.isNaN(instant) || (within && !isNear(within, instant))) continue;
        // Days, weeks and months on the log's own clock (round LM-C3).
        const time = clock && !clock.utc ? instant + clockOffset(clock, instant) * 60_000 : instant;
        times.push(time);
        if (time < first) first = time;
        if (time > last) last = time;
      }
      if (first !== Infinity) { spans.push([first, last]); places.push(at); }
    }
  });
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
  yield* inChunks(times.length, (from, to) => { for (let at = from; at < to; at++) buckets[index(times[at])].events++; });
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
  return { period: unit, buckets, busiest, mostOpen, cases: spans.length, caseRanges, caseOf: Int32Array.from(places), first: min, last: max };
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
export function workSplit(traces: readonly Trace[], work: Pick<WorkOverTime, "buckets">, by: WorkSplitBy, activities: readonly string[], clock?: LogClock, pinned?: string, within?: readonly [number, number] | null): WorkSplit {
  return wholly(workSplitSlices(traces, work, by, activities, clock, pinned, within));
}

/** Round MM: `workSplit` in slices: picking a column to split by froze a log of 560,000 events for over a second. */
export function* workSplitSlices(traces: readonly Trace[], work: Pick<WorkOverTime, "buckets">, by: WorkSplitBy, activities: readonly string[], clock?: LogClock, pinned?: string, within?: readonly [number, number] | null): Slices<WorkSplit> {
  const starts = work.buckets.map((bucket) => bucket.start);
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
  yield* inChunks(traces.length, (chunkFrom, chunkTo) => {
    for (let at = chunkFrom; at < chunkTo; at++) {
      const trace = traces[at];
      let first = Infinity, last = -Infinity, own = -2;
      const seen = new Set<number>();
      const caseValue = by.kind === "case" ? keyOf(trace.attributes?.[by.key]) : -1;
      const instants = eventInstants(trace.events);
      for (let index = 0; index < trace.events.length; index++) {
        const event = trace.events[index], instant = instantAt(instants, index);
        if (instant === null || (within && !isNear(within, instant))) continue;
        const time = clock && !clock.utc ? instant + clockOffset(clock, instant) * 60_000 : instant;
        const key = by.kind === "step" ? keyOf(activities[event.activity] ?? `Activity ${event.activity}`)
          : by.kind === "resource" ? keyOf(event.resource)
          : by.kind === "case" ? caseValue : keyOf(event.attributes?.[by.key]);
        eventBuckets.push(bucketOf(time));
        eventKeys.push(key);
        seen.add(key);
        if (own === -2) own = key; else if (own !== key) own = -1;
        if (time < first) first = time;
        if (time > last) last = time;
      }
      if (first === Infinity) continue;
      if (own === -1) oneValue = false;
      caseFrom.push(bucketOf(first));
      caseTo.push(bucketOf(last));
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
    open = new Int32Array(starts.length * parts);
    const running = new Int32Array(parts);
    for (let bucket = 0; bucket < starts.length; bucket++)
      for (let part = 0; part < parts; part++) { running[part] += change[bucket * parts + part]; open[bucket * parts + part] = running[part]; }
  }
  return {
    labels: shown.map((key) => values[key]), others, parts, events, open, totals, caseParts: oneValue ? Int32Array.from(caseKey, (key) => partOf[key]) : null,
    steps: by.kind === "step" ? shown.map((key) => activities.indexOf(values[key])) : [],
    values: ranked.filter((key) => values[key] !== SPLIT_NONE).map((key) => ({ name: values[key], events: counts[key], cases: valueCases[key] })),
  };
}

/** Round LM-C49: the label of events without a value of the split column. */
export const WORK_SPLIT_NONE = SPLIT_NONE;
