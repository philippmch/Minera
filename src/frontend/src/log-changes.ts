// Round LM-C103: everything that changed since some day in a log, for Timing and the report: the cases as a whole take
// longer (over-time.ts), a part of them does (part-changes.ts), they do a step or keep a target more or less often
// (share-changes.ts).
import type { AttributeBreakdown, SpanMeasure } from "./attribute-breakdown";
import { partGroupingSlices } from "./case-groups";
import type { TargetResult } from "./case-target";
import { changeSentence, type GroupOverview } from "./group-overview";
import type { LogClock } from "./log-clock";
import { casePeriodSlices, logPartSlices, plainText } from "./log-parts";
import type { LogCases } from "./over-time";
import { partChangeSentence, partChangeSlices, type PartChange } from "./part-changes";
import { shareChangeSentence, stepChangeSlices, targetChangeSlices, type ShareChange } from "./share-changes";
import { hours, type SheetTable } from "./sheet-export";
import type { Slices } from "./slices";
import type { Trace } from "./types";

export interface LogChanges { parts: readonly PartChange[]; steps: readonly ShareChange[]; targets: readonly ShareChange[]; }

const NONE: LogChanges = { parts: [], steps: [], targets: [] };

export function* logChangeSlices(traces: readonly Trace[], cases: LogCases, breakdowns: readonly AttributeBreakdown[], clock: LogClock, measure: SpanMeasure, results: readonly TargetResult[] = [], cutAtStart: readonly string[] = []): Slices<LogChanges> {
  const when = yield* casePeriodSlices(cases.table, clock, measure);
  if (!when) return NONE;
  const parts = yield* logPartSlices(yield* partGroupingSlices(traces, cases.table, breakdowns), traces.length);
  // Of what a case does its columns are asked: a step or a person stands for what is done there itself.
  const columns = parts.filter((part) => part.column);
  return { parts: yield* partChangeSlices(cases, parts, when), steps: yield* stepChangeSlices(cases, columns, when, new Set(cutAtStart)), targets: yield* targetChangeSlices(results, columns, when) };
}

export const anyChange = (periods: GroupOverview | null | undefined, changes: LogChanges | null | undefined): boolean =>
  Boolean(periods?.change || changes && changes.parts.length + changes.steps.length + changes.targets.length);

/** What changed and since when, a row a finding, and the periods behind each. */
export function changeTables(periods: GroupOverview | null | undefined, changes: LogChanges, names: readonly string[], duration: (seconds: number) => string, working = false): SheetTable[] {
  if (!anyChange(periods, changes)) return [];
  const unit = working ? "working hours" : "hours", found: (string | number | null)[][] = [], behind: (string | number | null)[][] = [];
  const whole = periods && changeSentence(periods, duration);
  if (periods?.change && whole) {
    const { change, rows } = periods;
    found.push([1, plainText(whole), rows[change.row].from ?? null, change.cases[0], change.cases[1], hours(change.mean[0]), hours(change.mean[1]), null, null]);
    for (const row of rows) behind.push([1, row.name.short, row.timed, hours(row.mean), null, row.unfinished ? "no, many still running" : "yes"]);
  }
  for (const part of changes.parts) {
    const place = found.length + 1;
    found.push([place, plainText(partChangeSentence(part, duration)), part.from, part.cases[0], part.cases[1], hours(part.mean[0]), hours(part.mean[1]), null, null]);
    for (const row of part.periods) behind.push([place, row.name, row.cases, hours(row.mean), null, row.usable ? "yes" : "no, many still running"]);
  }
  for (const item of [...changes.targets, ...changes.steps]) {
    const place = found.length + 1;
    found.push([place, plainText(shareChangeSentence(item, names)), item.from, item.cases[0], item.cases[1], null, null, item.held[0] / item.cases[0], item.held[1] / item.cases[1]]);
    for (const row of item.periods) behind.push([place, row.name, row.cases, null, row.cases ? row.held / row.cases : null, row.usable ? "yes" : "no, many still running"]);
  }
  return [
    { name: "What changed", columns: [{ header: "No.", kind: "count" }, { header: "Finding" }, { header: "Since" }, { header: "Cases before", kind: "count" }, { header: "Cases since", kind: "count" }, { header: `Average before (${unit})`, kind: "hours" }, { header: `Average since (${unit})`, kind: "hours" }, { header: "Share before", kind: "percent" }, { header: "Share since", kind: "percent" }], rows: found },
    { name: "Changes by period", columns: [{ header: "No.", kind: "count" }, { header: "Cases started in" }, { header: "Cases", kind: "count" }, { header: `Average duration (${unit})`, kind: "hours" }, { header: "Share", kind: "percent" }, { header: "Counted" }], rows: behind },
  ];
}
