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
import { inChunks, wholly, type Slices } from "./slices";

export interface StepStay {
  activity: string;
  /** Times a case moved on from it, and the times it was the case's last step. */
  count: number;
  last: number;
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

export function* stepStaySlices(activities: readonly string[], traces: readonly Trace[], measure: Measure = calendarSeconds, limit = Number.POSITIVE_INFINITY): Slices<StepStay[]> {
  const values = new Map<number, number[]>(), last = new Map<number, number>();
  yield* inChunks(traces.length, (lower, upper) => {
    for (let place = lower; place < upper; place++) {
      const trace = traces[place], times = eventTimes(trace);
      let previous = -1;
      for (let index = 0; index < times.length; index++) {
        const time = times[index];
        if (!Number.isFinite(time)) continue;
        if (previous >= 0) {
          const activity = trace.events[previous].activity, from = times[previous];
          let list = values.get(activity);
          if (!list) values.set(activity, list = []);
          list.push(time > from ? measure(from, time) : 0);
        }
        previous = index;
      }
      if (previous >= 0) { const activity = trace.events[previous].activity; last.set(activity, (last.get(activity) ?? 0) + 1); }
    }
  });
  const rows: StepStay[] = [];
  for (const [activity, list] of values) {
    yield;
    const sorted = Float64Array.from(list).sort(), mid = sorted.length >> 1;
    const total = list.reduce((sum, value) => sum + value, 0);
    rows.push({ activity: activities[activity] ?? "?", count: list.length, last: last.get(activity) ?? 0,
      median: sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2, mean: total / list.length, max: sorted[sorted.length - 1], total, share: 0 });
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
export function stepStayTable(stays: readonly StepStay[], working: boolean): SheetTable {
  const unit = working ? "working hours" : "hours";
  return {
    name: "Time at each step",
    columns: [{ header: "Step" }, { header: "Times moved on", kind: "count" }, { header: `Median (${unit})`, kind: "hours" }, { header: `Mean (${unit})`, kind: "hours" },
      { header: `Longest (${unit})`, kind: "hours" }, { header: "Share of all time at steps", kind: "percent" }, { header: "Cases ending there", kind: "count" }],
    rows: stays.map((stay) => [stay.activity, stay.count, hours(stay.median), hours(stay.mean), hours(stay.max), stay.share, stay.last]),
  };
}
