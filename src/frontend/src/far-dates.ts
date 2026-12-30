// Round LM-C65: dates far from all the others: a system's filler for "no date
// yet" (1900-01-01, 9999-12-31) or a mistyped year. One of them stretches the
// log's time frame over decades: the charts over time show a single bar, the
// longest case runs for a century, and every other case "stops long before
// the log ends". Found here, drawn and measured without, and offered to be
// left out.

import { eventTimes } from "./attribute-breakdown";
import { MADE_UP_DAY } from "./made-up-day";
import { inChunks, sharedSlices, type Slices, wholly } from "./slices";
import type { Trace } from "./types";

export interface FarDates {
  /** The first and last time (ms) of the other events. */
  within: readonly [number, number];
  /** Events with a far date, and the cases that have one. */
  events: number;
  cases: string[];
  /** The days most of them carry (a time on the day), most first, with their events. */
  days: { time: number; events: number }[];
}

const DAY = 86_400_000;
/** Times are gathered in stretches of 30 days; a year without any event parts two groups. */
const STRETCH = 30 * DAY;
const APART = 12;
/** The stretches holding 1970-01-01 (or earlier) and 2099-12-31 (or later): no work of today, so any share of the events may lie there. */
const EARLIEST = 0, LATEST = Math.floor(Date.UTC(2099, 11, 31) / STRETCH);
/** Otherwise at most one event in a hundred. */
const SHARE = 0.01;
const FEWEST = 50;

const farDatesOf = sharedSlices<FarDates | null>();

/** The events dated a year or more away from all the others, or null when there are none (or too many to be a slip). */
export const farDateSlices = (traces: readonly Trace[]): Slices<FarDates | null> => farDatesOf(traces, [], () => findFarDates(traces));

function* findFarDates(traces: readonly Trace[]): Slices<FarDates | null> {
  const stretches = new Map<number, number>();
  let total = 0;
  yield* inChunks(traces.length, (from, to) => {
    for (let index = from; index < to; index++) for (const time of eventTimes(traces[index])) {
      if (Number.isNaN(time)) continue;
      const stretch = Math.floor(time / STRETCH);
      stretches.set(stretch, (stretches.get(stretch) ?? 0) + 1);
      total++;
    }
  });
  const range = total >= FEWEST ? closeStretches(stretches, total) : null;
  // Round LM-C310: rows counted from a start of their own are watched for as long as each was: nobody mistyped a date.
  if (!range || traces.length > 0 && eventTimes(traces[0])[0] === Date.parse(MADE_UP_DAY)) return null;
  const cases: string[] = [], days = new Map<number, number>();
  let first = Infinity, last = -Infinity, events = 0;
  yield* inChunks(traces.length, (from, to) => {
    for (let index = from; index < to; index++) {
      let far = 0;
      for (const time of eventTimes(traces[index])) {
        if (Number.isNaN(time)) continue;
        const stretch = Math.floor(time / STRETCH);
        if (stretch >= range[0] && stretch <= range[1]) {
          if (time < first) first = time;
          if (time > last) last = time;
          continue;
        }
        far++;
        const day = Math.floor(time / DAY);
        days.set(day, (days.get(day) ?? 0) + 1);
      }
      if (far) { events += far; cases.push(traces[index].case_id); }
    }
  });
  return {
    within: [first, last], events, cases,
    days: [...days].sort((a, b) => b[1] - a[1] || a[0] - b[0]).slice(0, 3).map(([day, count]) => ({ time: day * DAY, events: count })),
  };
}

/** The first and last stretch of the events that belong together, or null when nothing lies far from them. */
function closeStretches(stretches: ReadonlyMap<number, number>, total: number): [number, number] | null {
  const groups: { from: number; to: number; events: number }[] = [];
  for (const [stretch, events] of [...stretches].sort((a, b) => a[0] - b[0])) {
    const group = groups[groups.length - 1];
    if (group && stretch - group.to <= APART) { group.to = stretch; group.events += events; }
    else groups.push({ from: stretch, to: stretch, events });
  }
  if (groups.length < 2) return null;
  const main = groups.reduce((best, group) => group.events > best.events ? group : best);
  const past = (group: { from: number; to: number }) => group.to <= EARLIEST || group.from >= LATEST;
  // A log anonymised into other centuries has its own dates there.
  if (2 * main.events < total || past(main)) return null;
  const others = groups.filter((group) => group !== main && !past(group));
  const rest = others.reduce((sum, group) => sum + group.events, 0);
  // A few slips lie outside; more of them are a part of the log (an older batch of cases).
  const kept = rest <= SHARE * total ? [main] : [main, ...others];
  if (kept.length === groups.length) return null;
  return [Math.min(...kept.map((group) => group.from)), Math.max(...kept.map((group) => group.to))];
}

export const farDates = (traces: readonly Trace[]): FarDates | null => wholly(farDateSlices(traces));

/** Round LM-C66: of a chart's own times (ms), the first and last of those that belong together; null when none lies far from them. */
export function nearRange(times: Iterable<number>): [number, number] | null {
  const stretches = new Map<number, number>(), all: number[] = [];
  for (const time of times) {
    if (!Number.isFinite(time)) continue;
    const stretch = Math.floor(time / STRETCH);
    stretches.set(stretch, (stretches.get(stretch) ?? 0) + 1);
    all.push(time);
  }
  const range = all.length >= FEWEST ? closeStretches(stretches, all.length) : null;
  if (!range) return null;
  let first = Infinity, last = -Infinity;
  for (const time of all) {
    const stretch = Math.floor(time / STRETCH);
    if (stretch < range[0] || stretch > range[1]) continue;
    if (time < first) first = time;
    if (time > last) last = time;
  }
  return [first, last];
}

/**
 * What a chart over time shows: the events from one time to another. The others are far off (FarDates) and count for nothing; or they are
 * the thin beginning or end of the log's own time `of`, and the cases still run on into it beyond what is shown.
 */
export type ChartSpan = readonly [from: number, to: number, of?: readonly [from: number, to: number]];

/** In so many parts of the log's time the events are counted; so much of them lie in the part that is shown, which is at most this share of the whole. */
const PARTS = 400, NEARLY_ALL = 0.95, SHORT_PART = 0.25, FEWEST_CUT = 200;
const mainSpanOf = sharedSlices<ChartSpan | null>();
/**
 * Round LM-C259: the stretch nearly all events lie in, where that is a small part of the log's time; null otherwise. An export of the
 * tickets closed in a few weeks holds some that were opened two years before: of 27 months drawn 24 were empty, and all the work was
 * three bars at the right edge.
 */
export const mainSpanSlices = (traces: readonly Trace[]): Slices<ChartSpan | null> => mainSpanOf(traces, [], () => findMainSpan(traces));

function* findMainSpan(traces: readonly Trace[]): Slices<ChartSpan | null> {
  const near = (yield* farDateSlices(traces))?.within;
  let first = Infinity, last = -Infinity, total = 0;
  const each = function* (take: (time: number) => void): Slices<void> {
    yield* inChunks(traces.length, (from, to) => { for (let index = from; index < to; index++) for (const time of eventTimes(traces[index])) if (!Number.isNaN(time) && (!near || isNear(near, time))) take(time); });
  };
  yield* each((time) => { total++; if (time < first) first = time; if (time > last) last = time; });
  if (total < FEWEST_CUT || !(last > first)) return null;
  const wide = (last - first) / PARTS, parts = new Array<number>(PARTS).fill(0), partOf = (time: number) => Math.min(PARTS - 1, Math.floor((time - first) / wide));
  yield* each((time) => { parts[partOf(time)]++; });
  let best: [number, number] | null = null;
  for (let from = 0, to = 0, held = 0; from < PARTS; held -= parts[from++]) {
    while (to < PARTS && held < NEARLY_ALL * total) held += parts[to++];
    if (held < NEARLY_ALL * total) break;
    if (!best || to - from < best[1] - best[0]) best = [from, to];
  }
  if (!best || best[1] - best[0] > SHORT_PART * PARTS) return null;
  // Up to the log's own end, or its beginning, where that is not far.
  if (PARTS - best[0] <= SHORT_PART * PARTS) best = [best[0], PARTS]; else if (best[1] <= SHORT_PART * PARTS) best = [0, best[1]];
  let begin = Infinity, end = -Infinity;
  const [from, to] = best;
  yield* each((time) => { const part = partOf(time); if (part >= from && part < to) { if (time < begin) begin = time; if (time > end) end = time; } });
  return [begin, end, [first, last]];
}

/** Whether a time (ms) lies among the others. */
export const isNear = (within: ChartSpan, time: number): boolean => time >= within[0] && time <= within[1];
