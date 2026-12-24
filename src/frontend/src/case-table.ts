// Round LM-C53: the cases as a table, one row per case. The Event log
// downloaded its events (one row each) and Cases by attribute its counts, but
// "send the team the 140 slowest VPN tickets with their priority" meant
// rebuilding the case list from the events in a spreadsheet. This table has
// the cases the Event log shows (found by its search, in its order): when
// each started and ended, how long it ran (and in working hours when that is
// on), its events, first and last step, its path, who worked on it, whether
// the log cuts it short, and the columns that hold one value per case.

import type { Trace } from "./types";
import { caseSpan, eventTimes } from "./attribute-breakdown";
import type { StartSource } from "./step-durations";
import { timeLike, type LogClock } from "./log-clock";
import { hours, wallClockMs, type SheetCell, type SheetColumn, type SheetTable } from "./sheet-export";
import { attributeCell, zeroLedKeys } from "./log-csv";
import { amountCell } from "./amount-text";

export type CaseEnding = "end" | "start" | "stopped";

export const CASE_ENDING_TEXT: Record<CaseEnding, string> = {
  end: "running at the end",
  start: "running at the start",
  stopped: "stopped early",
};

export interface CaseTableOptions {
  activities: readonly string[];
  clock: LogClock;
  /** A start column the cases are measured from (see logStartSource); that column is not repeated per case. */
  startSource?: StartSource | null;
  /** Working hours on: the span between two instants in seconds of working time. */
  measure?: (start: number, end: number) => number;
  /** The cases the log's time frame cuts short or that stop early (see caseEndingSlices). */
  endings?: ReadonlyMap<string, CaseEnding>;
  /** The sheet's name. */
  name?: string;
  /** Round LM-C54: the columns left out (by header; Case ID always stays). */
  hidden?: ReadonlySet<string>;
  /** Round LM-C54: steps whose time is a column each: when the case first reached it, and how long after its start. */
  steps?: readonly string[];
  /**
   * Round LM-C55: pairs of steps whose time between is a column each ("Hours from Triage to Resolved"): from the first
   * time the case reached the first step to the first time it reached the second after it.
   */
  spans?: ReadonlyArray<readonly [string, string]>;
  /** Round LM-C95: what each case is worth, where the amount changes on the way or is added up: no column of its own then. */
  amount?: { header: string; of: ReadonlyMap<unknown, number> } | null;
}

/** Round LM-C55: the header of the column of the time between two steps. */
export function spanHeader(from: string, to: string, working: boolean): string {
  return `${working ? "Working hours" : "Hours"} from ${from} to ${to}`;
}

/**
 * Round LM-C55: the time (ms) a case first reached step `from`, and the first time at or after it that it reached
 * step `to`; null when it never reached them in that order.
 */
export function stepToStep(events: Trace["events"], at: Float64Array, from: number, to: number): [number, number] | null {
  let start = NaN;
  for (let index = 0; index < events.length; index++)
    if (events[index].activity === from && !Number.isNaN(at[index]) && !(at[index] >= start)) start = at[index];
  if (Number.isNaN(start)) return null;
  let end = NaN;
  for (let index = 0; index < events.length; index++)
    if (events[index].activity === to && at[index] >= start && !(at[index] >= end)) end = at[index];
  return Number.isNaN(end) ? null : [start, end];
}

/** Round LM-C54: the headers of a step's two columns. */
export function stepHeaders(step: string, working: boolean): [string, string] {
  return [`${step} at`, `${working ? "Working hours" : "Hours"} to ${step}`];
}

/**
 * The event columns that hold at most one value in each case (a ticket's
 * priority written on each of its rows), in the log's order: they belong to
 * the case table. Columns that change within a case (the group that worked on
 * a step) do not, nor the start column the case is measured from.
 */
export function perCaseEventKeys(traces: readonly Trace[], skip: ReadonlySet<string> = new Set()): string[] {
  const order: string[] = [], varying = new Set<string>(), seen = new Set<string>();
  for (const trace of traces) {
    const values = new Map<string, string>();
    for (const event of trace.events) {
      const attributes = event.attributes;
      if (!attributes) continue;
      for (const key in attributes) {
        if (!seen.has(key)) { seen.add(key); if (!skip.has(key)) order.push(key); }
        if (varying.has(key)) continue;
        const value = attributes[key];
        if (value === null || value === undefined || value === "") continue;
        const before = values.get(key);
        if (before === undefined) values.set(key, value);
        else if (before !== value) varying.add(key);
      }
    }
  }
  return order.filter((key) => !varying.has(key));
}

/** The case attributes of the log, in first-seen order. */
function caseKeys(traces: readonly Trace[]): string[] {
  const keys: string[] = [], seen = new Set<string>();
  for (const trace of traces) for (const key in trace.attributes ?? {}) if (!seen.has(key)) { seen.add(key); keys.push(key); }
  return keys;
}

/** The first non-empty value of `key` among a case's events. */
function firstValue(trace: Trace, key: string): string | null {
  for (const event of trace.events) {
    const value = event.attributes?.[key];
    if (value !== null && value !== undefined && value !== "") return value;
  }
  return null;
}

/** A time of the case (ms) as a date cell on the log's own clock, written as its timestamps are. */
function dateCell(time: number | undefined, sample: string | undefined, clock: LogClock): SheetCell {
  if (time === undefined || !Number.isFinite(time) || !sample) return null;
  const wall = wallClockMs(timeLike(time, sample, clock));
  return wall === null ? null : { date: wall };
}

/** One row per case of `traces` (in their order): see the file's head. */
export function caseTable(traces: readonly Trace[], options: CaseTableOptions): SheetTable {
  const { activities, clock, startSource, measure, endings } = options;
  const skip = new Set<string>(startSource?.kind === "column" ? [startSource.key] : []);
  const ownKeys = caseKeys(traces);
  for (const key of ownKeys) skip.add(key);
  const eventKeys = perCaseEventKeys(traces, skip), ids = zeroLedKeys(traces);
  const hasResource = traces.some((trace) => trace.events.some((event) => event.resource));
  const hasEndings = !!endings && endings.size > 0;
  // Round LM-C54: the steps asked for that the log has, each with its first time and the hours from the case's start.
  const stepIndex = new Map(activities.map((name, index) => [name, index] as const));
  const steps = (options.steps ?? []).filter((step) => stepIndex.has(step));
  const spans = (options.spans ?? []).filter(([from, to]) => stepIndex.has(from) && stepIndex.has(to) && from !== to);
  const columns: SheetColumn[] = [
    { header: "Case ID" }, { header: "Started", kind: "date" }, { header: "Ended", kind: "date" },
    { header: "Duration (hours)", kind: "hours" },
    ...(measure ? [{ header: "Working hours", kind: "hours" as const }] : []),
    { header: "Events", kind: "count" }, { header: "First step" }, { header: "Last step" }, { header: "Path" },
    ...steps.flatMap((step) => { const [at, to] = stepHeaders(step, !!measure); return [{ header: at, kind: "date" as const }, { header: to, kind: "hours" as const }]; }),
    ...spans.map(([from, to]) => ({ header: spanHeader(from, to, !!measure), kind: "hours" as const })),
    ...(hasResource ? [{ header: "Resources" }] : []),
    ...(hasEndings ? [{ header: "Cut short" }] : []),
    ...(options.amount ? [{ header: options.amount.header }] : []),
    ...ownKeys.map((header) => ({ header })), ...eventKeys.map((header) => ({ header })),
  ];
  const hidden = options.hidden;
  const kept = columns.map((column, index) => index === 0 || !hidden?.has(column.header));
  const allKept = kept.every(Boolean);
  function* rows(): Generator<SheetCell[]> {
    for (const trace of traces) {
      const events = trace.events, span = caseSpan(trace, startSource);
      const sample = events.find((event) => event.timestamp)?.timestamp;
      // The first and last step by time, as the span reads them (an unsorted case keeps its order in Path).
      const at = eventTimes(trace);
      let firstIndex = events.length ? 0 : -1, lastIndex = events.length - 1;
      for (let index = 0; index < events.length; index++) {
        if (Number.isNaN(at[index])) continue;
        if (Number.isNaN(at[firstIndex]) || at[index] < at[firstIndex]) firstIndex = index;
        if (Number.isNaN(at[lastIndex]) || at[index] >= at[lastIndex]) lastIndex = index;
      }
      const seconds = span ? (span.last - span.first) / 1000 : null;
      const row: SheetCell[] = [
        trace.case_id, dateCell(span?.first, sample, clock), dateCell(span?.last, sample, clock), hours(seconds),
      ];
      if (measure) row.push(span ? hours(span.last > span.first ? measure(span.first, span.last) : 0) : null);
      row.push(events.length, firstIndex >= 0 ? activities[events[firstIndex].activity] ?? "" : null,
        lastIndex >= 0 ? activities[events[lastIndex].activity] ?? "" : null,
        events.map((event) => activities[event.activity] ?? "").join(" → "));
      for (const step of steps) {
        const wanted = stepIndex.get(step)!;
        let reached = NaN;
        for (let index = 0; index < events.length; index++) {
          if (events[index].activity === wanted && !Number.isNaN(at[index]) && !(at[index] >= reached)) reached = at[index];
        }
        if (Number.isNaN(reached)) { row.push(null, null); continue; }
        const from = span?.first ?? reached;
        row.push(dateCell(reached, sample, clock), hours(reached > from ? (measure ? measure(from, reached) : (reached - from) / 1000) : 0));
      }
      for (const [from, to] of spans) {
        const between = stepToStep(events, at, stepIndex.get(from)!, stepIndex.get(to)!);
        row.push(between === null ? null : hours(between[1] > between[0] ? (measure ? measure(between[0], between[1]) : (between[1] - between[0]) / 1000) : 0));
      }
      if (hasResource) {
        const who = new Set<string>();
        for (const event of events) if (event.resource) who.add(event.resource);
        row.push([...who].join(", ") || null);
      }
      if (hasEndings) { const ending = endings!.get(trace.case_id); row.push(ending ? CASE_ENDING_TEXT[ending] : null); }
      if (options.amount) row.push(amountCell(options.amount.of.get(trace) ?? NaN));
      for (const key of ownKeys) row.push(attributeCell(trace.attributes?.[key], ids.has(key)));
      for (const key of eventKeys) row.push(attributeCell(firstValue(trace, key), ids.has(key)));
      yield allKept ? row : row.filter((_, index) => kept[index]);
    }
  }
  return { name: options.name ?? "Cases", columns: allKept ? columns : columns.filter((_, index) => kept[index]), rows: { [Symbol.iterator]: rows }, size: traces.length };
}
