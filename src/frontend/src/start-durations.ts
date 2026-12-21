// Round LM-C40: how long cases take on a log whose steps' starts come from a
// column of their own ("Beginn", "Start Time"), measured as Timing and the
// Event log measure them: from each case's first step start to its last
// end. The server's figures (the overview's median case duration, the
// Process map's "cases take ... typically") go from the first end, a
// step's work short of what Timing showed beside them.

import { logStartSource } from "./attribute-breakdown";
import { caseDurationsWithStarts, caseSteps, START_NAME, type StartSource } from "./step-durations";
import { calendarSeconds, type Measure } from "./timing-overview";
import type { DurationStats, Trace } from "./types";
import { durationStats } from "./working-hours";
import { edgeKey } from "./layout";

const calendar = new WeakMap<readonly Trace[], DurationStats | null>();

/** Case duration statistics from the first step start, or null when the log's starts are not a column. */
export function startCaseDurationStats(traces: readonly Trace[], measure?: Measure): DurationStats | null {
  if (!traces.length) return null;
  const source = logStartSource(traces);
  if (source?.kind !== "column") return null;
  if (measure && measure !== calendarSeconds) return durationStats(caseDurationsWithStarts(traces, source, measure).map((entry) => entry.seconds));
  let stats = calendar.get(traces);
  if (stats === undefined) calendar.set(traces, stats = durationStats(caseDurationsWithStarts(traces, source).map((entry) => entry.seconds)));
  return stats;
}

/** Round LM-C41: the step-start column the server's case duration filter counts from. */
export interface DurationStartColumn { key: string; dayFirst: boolean }

/** The log's step-start column (see findStartSource), or null when its starts are lifecycle events or absent. */
export function durationStartColumn(traces: readonly Trace[]): DurationStartColumn | null {
  if (!traces.length) return null;
  const source = logStartSource(traces);
  return source?.kind === "column" ? { key: source.key, dayFirst: source.dayFirst } : null;
}

type DurationFilters = {
  caseDurationMin?: number; caseDurationMax?: number;
  caseDurationStartColumn?: string; caseDurationStartDayFirst?: boolean;
};

/** Whether these filters bound the case duration (so they need the log's step-start column). */
export function boundsCaseDuration(filters: DurationFilters): boolean {
  return filters.caseDurationMin !== undefined || filters.caseDurationMax !== undefined;
}

/**
 * Round LM-C41: the filters with the case duration bounds counting from each
 * case's first step start on a log with a start column ("Beginn" beside
 * "Ende"), as Timing's bands and the Event log measure it; a column carried
 * from another log is dropped, and without bounds nothing is added.
 */
export function withDurationStart<T extends DurationFilters>(filters: T, column: DurationStartColumn | null): T {
  const { caseDurationStartColumn: _key, caseDurationStartDayFirst: _dayFirst, ...rest } = filters;
  if (!column || !boundsCaseDuration(filters)) return rest as T;
  return { ...rest, caseDurationStartColumn: column.key, ...(column.dayFirst ? { caseDurationStartDayFirst: true } : {}) } as T;
}

type ColumnSource = Extract<StartSource, { kind: "column" }>;

/** Round LM-C41: whether a log's event columns include one named like a step start (so the map loads its cases). */
export function mayHaveStartColumn(keys: Iterable<string>): boolean {
  for (const key of keys) if (START_NAME.test(key)) return true;
  return false;
}

/**
 * Round LM-C41: the wait on every path of the Process map on a log with a
 * start column, as Timing measures it: from the end of one step to the start
 * of the next one the map shows (steps in the order they ended, hidden
 * activities passed through), keyed like the map's edges. The server's
 * figures go from one end to the next, the next step's own work included
 * (Aufnahme → Prüfung "11.4h" beside Timing's 7.3 hours). A start before the
 * previous end waits 0.
 */
export function startPathWaits(traces: readonly Trace[], source: ColumnSource, measure: Measure = calendarSeconds, hidden?: ReadonlySet<number>): Map<string, DurationStats> {
  const values = new Map<string, number[]>();
  for (const trace of traces) {
    let previous: { activity: number; end: number } | null = null;
    for (const step of caseSteps(trace, source)) {
      if (hidden?.has(step.activity)) continue;
      if (previous) {
        const key = edgeKey(previous.activity, step.activity);
        let list = values.get(key);
        if (!list) values.set(key, list = []);
        list.push(step.start > previous.end ? measure(previous.end, step.start) : 0);
      }
      previous = { activity: step.activity, end: step.end };
    }
  }
  const out = new Map<string, DurationStats>();
  for (const [key, list] of values) out.set(key, durationStats(list)!);
  return out;
}

/**
 * Round LM-C41: the cases in which `to` directly follows `from` (in the
 * order the steps ended) after a wait in the bounds, from the end of `from`
 * to the start of `to` (a map path's "Keep cases waiting ... or more" on a
 * log with a start column; the server's path filter measures end to end).
 */
export function startPathWaitCases(traces: readonly Trace[], source: ColumnSource, from: number, to: number,
  bounds: { min?: number; max?: number }, measure: Measure = calendarSeconds): string[] {
  const ids: string[] = [];
  for (const trace of traces) {
    const steps = caseSteps(trace, source);
    for (let index = 1; index < steps.length; index++) {
      const previous = steps[index - 1], step = steps[index];
      if (previous.activity !== from || step.activity !== to) continue;
      const wait = step.start > previous.end ? measure(previous.end, step.start) : 0;
      if ((bounds.min === undefined || wait >= bounds.min) && (bounds.max === undefined || wait <= bounds.max)) { ids.push(trace.case_id); break; }
    }
  }
  return ids;
}
