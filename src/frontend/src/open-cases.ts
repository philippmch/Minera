// Round LM-C23: cases the log's time frame cuts short.
//
// A log is exported on some day, often for a time frame: the cases started
// shortly before the export stop at whatever step they had reached, and the
// cases that began before the frame start at whatever step they had come to.
// Their durations are cut short, so they make the median case duration, the
// longer/shorter cases and the waits look quicker than the process is.
//
// A case still running at the log's end
//  - stops at a step most cases go on from (fewer than half of the cases
//    with the step end there), and
//  - its last event came less than that step's usual wait (95 % of the times
//    a case went on from the step it did within it) before the log's last
//    time.
// A case stopping at such a step long before the end stopped for good (or
// ended early) and is not counted: receipt.xes' 387 cases ending at "T05
// Print and send confirmation" months before the log ends are left alone.
// A case already running at the log's start is the mirror: it starts at a
// step most cases come to from an earlier one, less than that step's usual
// wait after the log's first time.

import { caseSpan, eventTimes, type SpanMeasure } from "./attribute-breakdown";
import type { Trace } from "./types";

/** The share of the times a case went on from a step (came to it) within that step's usual wait. */
export const OPEN_WAIT_SHARE = 0.95;

export interface CutStep {
  /** The step's index in the log's activities. */
  activity: number;
  name: string;
  /** Cases cut short at this step. */
  cases: number;
  /** The times a case went on from the step (came to it from another), and the wait 95 % of them took at most (seconds). */
  goOn: number;
  within: number;
}

export interface CutSide {
  /** The cases' ids, in log order. */
  ids: string[];
  /** By the step they stop (start) at, most cases first. */
  steps: CutStep[];
  /** The log's last (first) time, ms. */
  at: number;
  /** The steps cases usually end (start) with: at least half of the cases with them end (start) there, most cases first. */
  usual: string[];
}

export interface OpenCases {
  /** The cases still running at the log's end, or null. */
  end: CutSide | null;
  /** The cases already running at the log's start, or null. */
  start: CutSide | null;
  /** Both, in log order. */
  ids: string[];
  /** Median duration (seconds, first to last event) of these cases and of the others. */
  median: number | null;
  othersMedian: number | null;
  /** Median duration of all the cases (what the overview shows). */
  allMedian: number | null;
  /** The cases with a readable time. */
  total: number;
}

const median = (values: number[]) => {
  if (!values.length) return null;
  values.sort((a, b) => a - b);
  const middle = values.length >> 1;
  return values.length % 2 ? values[middle] : (values[middle - 1] + values[middle]) / 2;
};

/** The case's last (first) step with a readable time, as [activity, time]; [-1, NaN] when none has one. */
function edgeStep(trace: Trace, at: Float64Array, last: boolean): [number, number] {
  let index = -1, time = last ? -Infinity : Infinity;
  for (let i = 0; i < at.length; i++) {
    if (Number.isNaN(at[i])) continue;
    if (last ? at[i] >= time : at[i] < time) { time = at[i]; index = i; }
  }
  return index < 0 ? [-1, NaN] : [trace.events[index].activity, time];
}

const percentile = (values: number[]) => {
  const sorted = Float64Array.from(values).sort();
  return sorted[Math.min(sorted.length - 1, Math.floor(OPEN_WAIT_SHARE * sorted.length))];
};

/**
 * The cases the log's time frame cuts short, or null when there are none (or
 * no times). `span` is the whole log's first and last time (ms) when the
 * cases shown are filtered; `measure` how the durations are counted
 * (working hours).
 */
export function openCases(traces: readonly Trace[], activities: readonly string[], span?: readonly [number, number] | null, measure?: SpanMeasure): OpenCases | null {
  const steps = activities.length;
  const withStep = new Uint32Array(steps), ending = new Uint32Array(steps), starting = new Uint32Array(steps);
  const seen = new Int32Array(steps).fill(-1);
  const after: number[][] = Array.from({ length: steps }, () => []), before: number[][] = Array.from({ length: steps }, () => []);
  const lasts: Array<[number, number]> = new Array(traces.length), firsts: Array<[number, number]> = new Array(traces.length);
  let logEnd = -Infinity, logStart = Infinity;
  for (let c = 0; c < traces.length; c++) {
    const trace = traces[c], at = eventTimes(trace), events = trace.events;
    for (let i = 0; i < events.length; i++) {
      const step = events[i].activity;
      if (step < 0 || step >= steps) continue;
      if (seen[step] !== c) { seen[step] = c; withStep[step]++; }
      if (Number.isNaN(at[i])) continue;
      // The wait to the case's next step with a time (from its step before): how long cases take to go on from (come to) this one.
      for (let j = i + 1; j < events.length; j++) if (!Number.isNaN(at[j])) { if (at[j] >= at[i]) after[step].push(at[j] - at[i]); break; }
      for (let j = i - 1; j >= 0; j--) if (!Number.isNaN(at[j])) { if (at[i] >= at[j]) before[step].push(at[i] - at[j]); break; }
    }
    const last = edgeStep(trace, at, true), first = edgeStep(trace, at, false);
    lasts[c] = last; firsts[c] = first;
    if (last[0] >= 0 && last[0] < steps) ending[last[0]]++;
    if (first[0] >= 0 && first[0] < steps) starting[first[0]]++;
    if (last[1] > logEnd) logEnd = last[1];
    if (first[1] < logStart) logStart = first[1];
  }
  if (!Number.isFinite(logEnd)) return null;
  const end = span && Number.isFinite(span[1]) && span[1] > logEnd ? span[1] : logEnd;
  const start = span && Number.isFinite(span[0]) && span[0] < logStart ? span[0] : logStart;
  const side = (edges: Array<[number, number]>, counts: Uint32Array, waits: number[][], distance: (time: number) => number, at: number): CutSide | null => {
    // The wait within which 95 % of the cases going on from (coming to) a step do so, for the steps most cases go on from (come to).
    const within = new Float64Array(steps).fill(NaN);
    for (let step = 0; step < steps; step++)
      if (counts[step] && 2 * counts[step] < withStep[step] && waits[step].length) within[step] = percentile(waits[step]);
    const ids: string[] = [], count = new Uint32Array(steps);
    for (let c = 0; c < traces.length; c++) {
      const [step, time] = edges[c];
      if (step >= 0 && step < steps && distance(time) <= within[step]) { ids.push(traces[c].case_id); count[step]++; }
    }
    if (!ids.length) return null;
    const found: CutStep[] = [];
    for (let step = 0; step < steps; step++) if (count[step]) found.push({ activity: step, name: activities[step], cases: count[step], goOn: waits[step].length, within: within[step] / 1000 });
    found.sort((a, b) => b.cases - a.cases || a.name.localeCompare(b.name));
    const usual: Array<[string, number]> = [];
    for (let step = 0; step < steps; step++) if (counts[step] && 2 * counts[step] >= withStep[step]) usual.push([activities[step], counts[step]]);
    usual.sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
    return { ids, steps: found, at, usual: usual.map(([name]) => name) };
  };
  const atEnd = side(lasts, ending, after, (time) => end - time, end);
  const atStart = side(firsts, starting, before, (time) => time - start, start);
  if (!atEnd && !atStart) return null;
  const cut = new Set([...(atEnd?.ids ?? []), ...(atStart?.ids ?? [])]);
  const ids: string[] = [], open: number[] = [], others: number[] = [];
  const length = measure ?? ((from: number, to: number) => (to - from) / 1000);
  let total = 0;
  for (const trace of traces) {
    const bounds = caseSpan(trace);
    if (!bounds) continue;
    total++;
    const duration = length(bounds.first, bounds.last);
    const isCut = cut.has(trace.case_id);
    if (isCut) ids.push(trace.case_id);
    if (Number.isFinite(duration)) (isCut ? open : others).push(duration);
  }
  const all = [...open, ...others];
  return { end: atEnd, start: atStart, ids, median: median(open), othersMedian: median(others), allMedian: median(all), total };
}
