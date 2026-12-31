// Round LM-C58: how long cases stay at each step, from reaching it to their next step.
//
// A log of status changes (a Jira or ServiceNow change history, an order's
// status updates) records each step as one moment: Timing had no "How long each
// step takes" for it, and the time a ticket sat "In Review" was split over the
// waits to each step after it. Read per step, it is what such teams call the
// time in status: from each time a case reached the step to its next step (the
// last step of a case has no next one and is counted apart).

import type { Trace } from "./types";
import { eventTimes } from "./attribute-breakdown";
import { calendarSeconds, type Measure } from "./timing-overview";
import { hours, type SheetTable } from "./sheet-export";
import { dayFirstColumn, parseStartTime, SEEN_UNTIL } from "./step-durations";
import { amountCell } from "./amount-text";
import { tiedHeader, type TiedColumn } from "./case-worth";
import { inChunks, wholly, type Slices } from "./slices";
import { ascending } from "./sorted";

export interface StepStay {
  activity: string;
  /** Times a case moved on from it, and the times it was the case's last step. */
  count: number;
  last: number;
  /** Round LM-C92: how long the cases that ended there had been there when last seen (typically, in seconds), where the log says. */
  soFar?: number;
  median: number;
  mean: number;
  max: number;
  /** Seconds all cases together stayed there, and its share of the time all cases stayed at any step. */
  total: number;
  share: number;
}

/** Each step's stays (from reaching it to the case's next event), the longest in all first; `limit` rows. */
export const stepStays = (activities: readonly string[], traces: readonly Trace[], measure: Measure = calendarSeconds, limit = Number.POSITIVE_INFINITY): StepStay[] =>
  wholly(stepStaySlices(activities, traces, measure, limit));

/** Round LM-C212: `asked` are the steps that only ask the customer once a case is done (asked-after.ts): a case that ends with them stays nowhere until the answer, and is over at the step before. */
export function* stepStaySlices(activities: readonly string[], traces: readonly Trace[], measure: Measure = calendarSeconds, limit = Number.POSITIVE_INFINITY, asked?: readonly string[], rhythm?: readonly string[]): Slices<StepStay[]> {
  // Round RX: the month until the next invoice is no time a contract stays at "Payment received".
  const rounds = rhythm?.length ? new Set(rhythm.map((name) => activities.indexOf(name))) : null;
  const answers = asked?.length ? new Set(asked.map((name) => activities.indexOf(name))) : null;
  const values = new Map<number, number[]>(), last = new Map<number, number>(), soFar = new Map<number, number[]>();
  let dayFirst: boolean | null = null;
  yield* inChunks(traces.length, (lower, upper) => {
    for (let place = lower; place < upper; place++) {
      const trace = traces[place], times = eventTimes(trace);
      let previous = -1, until = times.length;
      if (answers) { while (until > 0 && answers.has(trace.events[until - 1].activity)) until--; if (!until) until = times.length; }
      for (let index = 0; index < until; index++) {
        const time = times[index];
        if (!Number.isFinite(time)) continue;
        if (previous >= 0 && !rounds?.has(trace.events[index].activity)) {
          const activity = trace.events[previous].activity, from = times[previous];
          let list = values.get(activity);
          if (!list) values.set(activity, list = []);
          list.push(time > from ? measure(from, time) : 0);
        }
        previous = index;
      }
      if (previous < 0) continue;
      const { activity, attributes } = trace.events[previous], seenUntil = attributes?.[SEEN_UNTIL];
      last.set(activity, (last.get(activity) ?? 0) + 1);
      if (!seenUntil) continue;
      dayFirst ??= dayFirstColumn(traces.slice(0, 1000).map((other) => other.events.at(-1)?.attributes?.[SEEN_UNTIL] ?? ""));
      const seen = parseStartTime(seenUntil, dayFirst);
      if (!(seen > times[previous])) continue;
      const waited = measure(times[previous], seen), list = soFar.get(activity);
      if (list) list.push(waited); else soFar.set(activity, [waited]);
    }
  });
  const rows: StepStay[] = [];
  const middle = (list: readonly number[]) => { const sorted = ascending(list), mid = sorted.length >> 1; return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2; };
  for (const [activity, list] of values) {
    yield;
    const waited = soFar.get(activity);
    const total = list.reduce((sum, value) => sum + value, 0);
    rows.push({ activity: activities[activity] ?? "?", count: list.length, last: last.get(activity) ?? 0, ...(waited ? { soFar: middle(waited) } : {}),
      median: middle(list), mean: total / list.length, max: list.reduce((most, value) => Math.max(most, value), 0), total, share: 0 });
  }
  const all = rows.reduce((sum, row) => sum + row.total, 0);
  for (const row of rows) row.share = all > 0 ? row.total / all : 0;
  return rows.filter((row) => row.total > 0).sort((a, b) => b.total - a.total || a.activity.localeCompare(b.activity)).slice(0, limit);
}

/** One step's stays (the Process map's details of a step), or null when no case moved on from it. */
export function stepStay(activities: readonly string[], traces: readonly Trace[], step: string, measure: Measure = calendarSeconds): StepStay | null {
  const index = activities.indexOf(step);
  if (index < 0) return null;
  return stepStays(activities, traces, measure).find((row) => row.activity === step) ?? null;
}

/** The stays as a sheet (Timing's download). */
export function stepStayTable(stays: readonly StepStay[], working: boolean, amount?: TiedColumn): SheetTable {
  const unit = working ? "working hours" : "hours", soFar = stays.some((stay) => stay.soFar !== undefined);
  return {
    name: "Time at each step",
    columns: [{ header: "Step" }, { header: "Times moved on", kind: "count" }, { header: `Median (${unit})`, kind: "hours" }, { header: `Mean (${unit})`, kind: "hours" },
      { header: `Longest (${unit})`, kind: "hours" }, { header: "Share of all time at steps", kind: "percent" }, ...(amount ? [{ header: tiedHeader(amount.label) }] : []), { header: "Cases ending there", kind: "count" }, ...(soFar ? [{ header: `Their median there when last seen (${unit})`, kind: "hours" as const }] : [])],
    rows: stays.map((stay) => [stay.activity, stay.count, hours(stay.median), hours(stay.mean), hours(stay.max), stay.share, ...(amount ? [amountCell(amount.tied.steps.get(stay.activity) ?? 0)] : []), stay.last, ...(soFar ? [stay.soFar === undefined ? null : hours(stay.soFar)] : [])]),
  };
}
