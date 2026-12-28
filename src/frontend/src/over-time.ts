// Round LM-C69: what the Compare view works out about a log's months and its
// targets, for Timing and the report too: since when cases take longer or
// shorter is a finding of its own, not one to be looked for.

import type { SpanMeasure } from "./attribute-breakdown";
import { caseSpanSlices, everyGroup, startGroupingSlices } from "./case-groups";
import { laterPartSlices, runningCaseSlices, targetResultSlices, type CaseTarget, type TargetResult } from "./case-target";
import { shownEndMarks } from "./end-marks";
import { casesOfLogSlices, flatSpan, type FlatCases } from "./flat-cases";
import { groupOverviewSlices, type GroupOverview } from "./group-overview";
import type { LogClock } from "./log-clock";
import { sharedSlices, type Slices } from "./slices";
import type { Trace } from "./types";

/** The cases shown as arrays, which of them still run, and when the log they are of ends (ms). */
export interface LogCases { table: FlatCases; running: Uint8Array; end: number; /** Round LM-C124: how likely each goes on after all (`laterCaseSlices`). */ later?: Float32Array; /** Round LM-C189: from the step it ended with alone (`laterPartSlices`). */ goOn?: Float32Array; }

/** An end this long after the last case shown is a date that stands for none ("9999-12-31"), not the log's. */
const FAR_END = 5 * 366 * 86_400_000;

/** `logEnd`: when the log as opened ends, for a filtered part of it. */
export function logCasesSlices(traces: readonly Trace[], names: readonly string[], logEnd: number | null = null): Slices<LogCases> {
  // Round NA: worked out once for the views that ask for it, so that what each finds in these cases answers the others too.
  return logCasesOf(traces, [names.join("\u0000"), logEnd, shownEndMarks()], () => readLogCases(traces, names, logEnd));
}
const logCasesOf = sharedSlices<LogCases>();

function* readLogCases(traces: readonly Trace[], names: readonly string[], logEnd: number | null): Slices<LogCases> {
  const table = yield* casesOfLogSlices(traces, names), own = flatSpan(table)?.[1] ?? NaN;
  const end = logEnd !== null && logEnd > own && logEnd - own < FAR_END ? logEnd : own;
  return { table, running: yield* runningCaseSlices(table, end), end, ...yield* laterPartSlices(table, end) };
}

export const targetsOfLogSlices = ({ table, running, end }: LogCases, targets: readonly CaseTarget[], measure: SpanMeasure): Slices<TargetResult[]> =>
  targetResultSlices(table, targets, measure, running, [{ until: table.ids.length, end }]);

/** The months (quarters, years) the cases started in side by side, as the Compare view shows them; null for a log of one. */
export function periodOverviewSlices(cases: Pick<LogCases, "table" | "running" | "later"> & Partial<Pick<LogCases, "end">>, clock: LogClock, measure: SpanMeasure, targets: readonly TargetResult[] = []): Slices<GroupOverview | null> {
  return periodsOf(cases.table, [cases.running, cases.later, cases.end, clock, measure, ...targets], () => overviewPeriods(cases, clock, measure, targets));
}
const periodsOf = sharedSlices<GroupOverview | null>();

function* overviewPeriods({ table, running, later, end }: Pick<LogCases, "table" | "running" | "later"> & Partial<Pick<LogCases, "end">>, clock: LogClock, measure: SpanMeasure, targets: readonly TargetResult[]): Slices<GroupOverview | null> {
  const spans = yield* caseSpanSlices(table, measure), grouping = yield* startGroupingSlices(spans, clock, null);
  yield;
  const periods = grouping ? everyGroup(grouping) : [];
  return periods.length > 1 ? yield* groupOverviewSlices(table, periods, measure, true, { running, later, targets, ...(end === undefined ? {} : { end }) }) : null;
}
