// Round LM-C97: the cases behind a path or a step of the Process map.
//
// A click on a path said how many cases took it, how long they waited and,
// by amounts, what they come to; which cases those are took a filter and a
// walk to the Event log. They are listed on the card now, the longest wait or
// the largest amount first, each opening in the Event log.

import { eventTimes, type SpanMeasure } from "./attribute-breakdown";
import { amountCell, amountFigures, type AmountFigures, type ChosenAmount } from "./case-amounts";
import { hours, type SheetTable } from "./sheet-export";
import { inChunks, type Slices } from "./slices";
import { caseSteps, type StartSource } from "./step-durations";
import { END, START, type Trace } from "./types";

/** What the time beside each case is: its wait on the path, how long it stayed at the step (or the step took), or from its start to its end. */
export type CaseTimeKind = "wait" | "stay" | "takes" | "case";

export interface CasesOnMap {
  /** Places in the log's traces, in its order. */
  cases: number[];
  /** Each one's time in seconds, the longest where it came by more than once; NaN without one. */
  times: Float64Array;
  kind: CaseTimeKind;
}

const calendar: SpanMeasure = (start, end) => (end - start) / 1000;

/**
 * The cases with the step `target` (`source` null), or those going from `source` straight to `target`, past the steps
 * the map hides. `starts`: how the log records when a step began, where the waits shown run to it.
 */
export function* casesOnMapSlices(traces: readonly Trace[], source: number | null, target: number, { hidden, measure = calendar, starts }: { hidden?: ReadonlySet<number>; measure?: SpanMeasure; starts?: StartSource | null } = {}): Slices<CasesOnMap> {
  const cases: number[] = [], times: number[] = [];
  const kind: CaseTimeKind = source === START || target === END ? "case" : source !== null ? "wait" : starts ? "takes" : "stay";
  const between = (from: number, to: number) => Number.isNaN(from) || Number.isNaN(to) ? NaN : to > from ? measure(from, to) : 0;
  yield* inChunks(traces.length, (lower, upper) => {
    for (let place = lower; place < upper; place++) {
      const trace = traces[place], ends = starts ? null : eventTimes(trace);
      const steps: readonly { activity: number; start: number; end: number }[] = starts ? caseSteps(trace, starts) : trace.events.map(({ activity }, at) => ({ activity, start: ends![at], end: ends![at] }));
      let before = START, left = NaN, found = false, longest = NaN, first = NaN, last = NaN;
      const note = (time: number) => { found = true; if (!(time <= longest)) longest = Number.isNaN(time) ? longest : time; };
      for (let at = 0; at < steps.length; at++) {
        const { activity, start, end } = steps[at];
        if (!(first <= start)) first = Number.isNaN(start) ? first : start;
        if (!(last >= end)) last = Number.isNaN(end) ? last : end;
        if (source === null && activity === target) note(starts ? between(start, end) : at + 1 < steps.length ? between(end, steps[at + 1].start) : NaN);
        if (hidden?.has(activity)) continue;
        if (source !== null && before === source && activity === target) note(between(left, start));
        before = activity; left = end;
      }
      if (source !== null && target === END && before === source) found = true;
      if (!found) continue;
      cases.push(place);
      times.push(kind === "case" ? between(first, last) : longest);
    }
  });
  return { cases, times: Float64Array.from(times), kind };
}

/**
 * Round LM-C98: the cases of a variant: those with these steps in this order, with their time from start to end. `starts`: a
 * column of step starts, where the times shown beside the variants run from the first of them.
 */
export function* casesOfVariantSlices(traces: readonly Trace[], steps: readonly number[], { measure = calendar, starts }: { measure?: SpanMeasure; starts?: StartSource | null } = {}): Slices<CasesOnMap> {
  const cases: number[] = [], times: number[] = [];
  yield* inChunks(traces.length, (lower, upper) => {
    for (let place = lower; place < upper; place++) {
      const trace = traces[place], { events } = trace;
      if (events.length !== steps.length || !events.every(({ activity }, at) => activity === steps[at])) continue;
      const ends = starts ? null : eventTimes(trace), own: readonly { start: number; end: number }[] = starts ? caseSteps(trace, starts) : events.map((_, at) => ({ start: ends![at], end: ends![at] }));
      let first = NaN, last = NaN;
      for (const { start, end } of own) { if (!(first <= start)) first = Number.isNaN(start) ? first : start; if (!(last >= end)) last = Number.isNaN(end) ? last : end; }
      cases.push(place);
      times.push(Number.isNaN(first) || Number.isNaN(last) ? NaN : last > first ? measure(first, last) : 0);
    }
  });
  return { cases, times: Float64Array.from(times), kind: "case" };
}

/** What they are worth together; null where none carries the amount. */
export function worthOfCases({ cases }: CasesOnMap, amount: ChosenAmount | null): AmountFigures | null {
  const figures = amount && amountFigures(cases.map((place) => amount.values[place]));
  return figures?.cases ? figures : null;
}

/** Places in `list.cases`, the largest amount or the longest time first; cases without one last, in the log's order. */
export function orderedCases({ cases, times }: CasesOnMap, amount: ChosenAmount | null): number[] {
  const of = (at: number) => amount ? amount.values[cases[at]] : times[at];
  return cases.map((_, at) => at).sort((a, b) => { const one = of(a), other = of(b); return Number(Number.isNaN(one)) - Number(Number.isNaN(other)) || (Number.isNaN(one) ? 0 : other - one) || a - b; });
}

export const TIME_WORDS: Readonly<Record<CaseTimeKind, { order: string; header: string }>> = {
  wait: { order: "Longest wait first", header: "Wait" },
  stay: { order: "Longest there first", header: "Time until the next step" },
  takes: { order: "Longest first", header: "Time the step took" },
  case: { order: "Longest case first", header: "Time from start to end" },
};

/** All of them for a sheet, in the order shown. */
export function mapCasesTable(list: CasesOnMap, traces: readonly Trace[], order: readonly number[], amount: ChosenAmount | null, name: string, working: boolean): SheetTable {
  return {
    name,
    columns: [{ header: "Case" }, { header: `${TIME_WORDS[list.kind].header} (${working ? "working hours" : "hours"})`, kind: "hours" }, ...(amount ? [{ header: amount.label, kind: "number" as const }] : [])],
    rows: order.map((at) => [traces[list.cases[at]].case_id, Number.isNaN(list.times[at]) ? null : hours(list.times[at]), ...(amount ? [amountCell(amount.values[list.cases[at]])] : [])]),
  };
}
