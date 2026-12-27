// Round LM-C40: how long cases take on a log whose steps' starts come from a
// column of their own ("Beginn", "Start Time"), measured as Timing and the
// Event log measure them: from each case's first step start to its last
// end. The server's figures (the overview's median case duration, the
// Process map's "cases take ... typically") go from the first end, a
// step's work short of what Timing showed beside them.

import { caseSpan, logStartSource } from "./attribute-breakdown";
import { caseDurationWithStartSlices, caseSteps, parseStartTime, stepStartNamed, type StartSource } from "./step-durations";
import { calendarSeconds, type Measure } from "./timing-overview";
import type { DurationStats, Trace } from "./types";
import { durationStats, statsOfPaths } from "./working-hours";
import { hiddenKey, inChunks, sharedSlices, wholly, type Slices } from "./slices";
import { edgeKey } from "./layout";
import { countsFromStarts, type CaseCondition } from "./case-conditions";
import { stepsIn } from "./lean-cases";
import type { AddedColumn, ColumnTerm } from "./added-columns";

const calendar = new WeakMap<readonly Trace[], DurationStats | null>();

/** Case duration statistics from the first step start, or null when the log's starts are not a column. */
export const startCaseDurationStats = (traces: readonly Trace[], measure?: Measure): DurationStats | null => wholly(startCaseDurationStatSlices(traces, measure));

/** Round LM-C70: startCaseDurationStats in slices, for a big log. */
export function* startCaseDurationStatSlices(traces: readonly Trace[], measure?: Measure): Slices<DurationStats | null> {
  if (!traces.length) return null;
  const source = logStartSource(traces);
  if (source?.kind !== "column") return null;
  const onCalendar = !measure || measure === calendarSeconds, known = onCalendar ? calendar.get(traces) : undefined;
  if (known !== undefined) return known;
  const stats = durationStats((yield* caseDurationWithStartSlices(traces, source, measure)).map((entry) => entry.seconds));
  if (onCalendar) calendar.set(traces, stats);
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
  pathPredecessor?: string; pathSuccessor?: string; pathTimestampAttribute?: string;
  pathMinPerformance?: number; pathMaxPerformance?: number;
  pathStartColumn?: string; pathStartDayFirst?: boolean;
  caseConditions?: CaseCondition[][];
  addedColumns?: AddedColumn[];
};

const caseTime = (term: ColumnTerm) => term.kind === "time" && term.from?.kind === "start" && term.to?.kind === "end";
/** Round LM-C235: whether an added column asks how long a case takes (LM-C237: or is in a phase). */
const takesDuration = ({ rules, terms }: AddedColumn): boolean => Boolean(rules?.some(({ when }) => when.some((line) => line.some(countsFromStarts))) || terms?.some(caseTime));

/** Whether these filters bound the case duration (so they need the log's step-start column). */
export function boundsCaseDuration(filters: DurationFilters): boolean {
  return filters.caseDurationMin !== undefined || filters.caseDurationMax !== undefined;
}

/** Round LM-C42: whether these filters bound the wait on one path of the log's own times (so they need the start column). */
export function boundsPathWait(filters: DurationFilters): boolean {
  return Boolean(filters.pathPredecessor && filters.pathSuccessor && !filters.pathTimestampAttribute &&
    (filters.pathMinPerformance !== undefined || filters.pathMaxPerformance !== undefined));
}

/** Round LM-C42: whether these filters measure anything a step-start column changes (a case's duration, a path's wait). */
export function needsStartColumn(filters: DurationFilters): boolean {
  return boundsCaseDuration(filters) || boundsPathWait(filters) || Boolean(filters.caseConditions?.some((line) => line.some(countsFromStarts)) || filters.addedColumns?.some(takesDuration));
}

/**
 * Round LM-C41: the filters with the case duration bounds counting from each
 * case's first step start on a log with a start column ("Beginn" beside
 * "Ende"), as Timing's bands and the Event log measure it; a column carried
 * from another log is dropped, and without bounds nothing is added. Round
 * LM-C42: a path's wait bounds likewise run from the end of one step to the
 * start of the next (the Process map's and Timing's waits), not end to end.
 */
export function withDurationStart<T extends DurationFilters>(filters: T, column: DurationStartColumn | null): T {
  const { caseDurationStartColumn: _key, caseDurationStartDayFirst: _dayFirst, pathStartColumn: _path, pathStartDayFirst: _pathDayFirst, ...rest } = filters;
  // Round LM-C233: a duration among the combined conditions the same way.
  const started = <C extends { startColumn?: string; startDayFirst?: boolean }>(own: C): C => {
    const { startColumn: _start, startDayFirst: _first, ...bare } = own;
    return (column ? { ...bare, startColumn: column.key, ...(column.dayFirst ? { startDayFirst: true } : {}) } : bare) as C;
  };
  const measured = (lines: CaseCondition[][]) => lines.map((line) => line.map((condition) => countsFromStarts(condition) ? started(condition) : condition));
  if (rest.caseConditions) rest.caseConditions = measured(rest.caseConditions);
  if (rest.addedColumns?.some(takesDuration)) rest.addedColumns = rest.addedColumns.map((own) => !takesDuration(own) ? own : {
    ...own, ...(own.rules ? { rules: own.rules.map((rule) => ({ ...rule, when: measured(rule.when) })) } : {}), ...(own.terms ? { terms: own.terms.map((term) => caseTime(term) ? started(term) : term) } : {}),
  });
  if (!column) return rest as T;
  const dayFirst = column.dayFirst;
  return {
    ...rest,
    ...(boundsCaseDuration(filters) ? { caseDurationStartColumn: column.key, ...(dayFirst ? { caseDurationStartDayFirst: true } : {}) } : {}),
    ...(boundsPathWait(filters) ? { pathStartColumn: column.key, ...(dayFirst ? { pathStartDayFirst: true } : {}) } : {}),
  } as T;
}

type ColumnSource = Extract<StartSource, { kind: "column" }>;

/** Round LM-C41: whether a log's event columns include one named like a step start (so the map loads its cases). */
export function mayHaveStartColumn(keys: Iterable<string>): boolean {
  for (const key of keys) if (stepStartNamed(key)) return true;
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
export const startPathWaits = (traces: readonly Trace[], source: ColumnSource, measure: Measure = calendarSeconds, hidden?: ReadonlySet<number>): Map<string, DurationStats> => wholly(startPathWaitSlices(traces, source, measure, hidden));

/** Round LM-C70: startPathWaits in slices, for a big log. */
export const startPathWaitSlices = (traces: readonly Trace[], source: ColumnSource, measure: Measure = calendarSeconds, hidden?: ReadonlySet<number>): Slices<Map<string, DurationStats>> =>
  pathWaitsOf(traces, [source, measure, hiddenKey(hidden)], () => readStartPathWaits(traces, source, measure, hidden));
const pathWaitsOf = sharedSlices<Map<string, DurationStats>>();

function* readStartPathWaits(traces: readonly Trace[], source: ColumnSource, measure: Measure, hidden?: ReadonlySet<number>): Slices<Map<string, DurationStats>> {
  const values = new Map<string, number[]>();
  yield* inChunks(traces.length, (from, to) => {
    for (let place = from; place < to; place++) {
      let previous: { activity: number; end: number } | null = null;
      for (const step of caseSteps(traces[place], source)) {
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
  });
  return yield* statsOfPaths(values);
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

/**
 * Round LM-C42: each variant's case durations from the first step start on a
 * log with a start column, in the order of `variants` (null where none of its
 * cases is at hand, so the server's figure stands): the Process map's variant
 * list and the Variants sheet said "1.9d" from the first end while Timing,
 * the overview and the Event log measured the same cases from their starts.
 * A case belongs to the variant of its steps in the log's order.
 */
export const startVariantDurations = (traces: readonly Trace[], source: ColumnSource, variants: readonly { activities: readonly number[] }[]): (DurationStats | null)[] =>
  wholly(startVariantDurationSlices(traces, source, variants));

/** Round NY: the same in slices. */
export function* startVariantDurationSlices(traces: readonly Trace[], source: ColumnSource,
  variants: readonly { activities: readonly number[] }[]): Slices<(DurationStats | null)[]> {
  const index = new Map<string, number>();
  variants.forEach((variant, at) => index.set(variant.activities.join(","), at));
  const lists: number[][] = variants.map(() => []);
  yield* inChunks(traces.length, (from, to) => { for (let place = from; place < to; place++) {
    const at = index.get(Array.prototype.join.call(stepsIn(traces[place]), ","));
    if (at === undefined) continue;
    const span = caseSpan(traces[place], source);
    if (span) lists[at].push(calendarSeconds(span.first, span.last));
  } });
  return lists.map((list) => list.length ? durationStats(list) : null);
}

/**
 * Round LM-C43: the event column a log's step starts likely come from, read off the attribute summary the log opened
 * with (no cases loaded): named like a start ("Beginn", "Start Time") and its listed values read as times. The
 * Filters form says with it that the case duration and a path's wait count from the starts, before anything applies.
 */
export function likelyStartColumn(attributes: readonly { key: string; values: readonly { value: string }[] }[]): string | null {
  for (const attribute of attributes) {
    if (!stepStartNamed(attribute.key) || !attribute.values.length) continue;
    const values = attribute.values.slice(0, 20).map((entry) => entry.value);
    const read = (dayFirst: boolean) => values.filter((value) => /\d/.test(value) && /[:T]\d\d/.test(value) && Number.isFinite(parseStartTime(value, dayFirst))).length;
    if (Math.max(read(true), read(false)) >= Math.ceil(values.length * 0.8)) return attribute.key;
  }
  return null;
}
