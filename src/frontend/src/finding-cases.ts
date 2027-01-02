// Round LM-C253: from a sentence of "In short" to its cases.
//
// "53 cases wait for “Goods receipt posted”" stood at the top of the Event log with a link to Timing, where the same sentence had to be
// found again among a dozen to keep the 53; "48% of the cases with no PO Number are blocked" had no link at all, being told once more
// further down the same page. Every sentence that is about some of the cases knows them now, by the value they have where the filters can
// say it (a saved filter set and the next export then find theirs), else by their ids.
import { PERIOD_KEEP_VALUES, requestTest, type AttributeValueRow, type BreakdownFilterRequest } from "./attribute-breakdown";
import type { CaseGroup } from "./case-groups";
import type { FlatCases } from "./flat-cases";
import { placeList } from "./number-list";
import type { OutcomeStandOut } from "./outcomes";
import { inChunks, type Slices } from "./slices";
import type { Trace } from "./types";

/** The cases a finding is about. */
export interface FoundCases {
  /** How many of the cases shown. */
  count: number;
  /** "cases with Plant “Lyon” that wait for “Goods receipt posted”". */
  words: string;
  /** What keeps them, as the views' own Keep asks for it; `traces` are the cases shown. */
  request: (traces: readonly Trace[]) => BreakdownFilterRequest;
}

type OfValue = { key: string; level: "case" | "event"; row: AttributeValueRow; label: string };

/** Those with a value (or in a range) of a column, on one step where it changes within the cases; undefined where every case has it, or more values than a filter takes. */
export function casesWithValue({ key, level, row, label }: OfValue, total: number, step: { index: number; name: string } | null = null): FoundCases | undefined {
  if (!(row.cases > 0) || row.cases >= total || (row.period?.members.length ?? 0) > PERIOD_KEEP_VALUES || (row.item?.members.length ?? 0) > PERIOD_KEEP_VALUES) return undefined;
  return { count: row.cases, words: `cases with ${label}`, request: (traces) => ({ key, level, keep: true, row, shown: traces, ...(step ? { activity: step.name, activityIndex: step.index } : {}) }) };
}

/** Those at some places of the log; `parts`: what they have in common, where the filters can say that. */
export function casesAt(places: ArrayLike<number>, words: string, total: number, parts?: (traces: readonly Trace[]) => BreakdownFilterRequest["parts"] | null): FoundCases | undefined {
  if (!places.length || places.length >= total) return undefined;
  return { count: places.length, words, request: (traces) => picked(words, Array.from(places, (index) => traces[index].case_id), traces, parts?.(traces) ?? undefined) };
}

/**
 * Round TH: the places of the cases behind "39% of the cases with Customer type “Household” that come to “First reminder” go on to “Second reminder”": "Keep only those 249,508" under it kept every household,
 * three in four of which pay in time and never see a reminder. By what is counted among them (`after`), which the same finding has in all its copies.
 */
export function* cameCasesSlices(items: readonly Pick<OutcomeStandOut, "key" | "level" | "row" | "after">[], { offsets, steps }: Pick<FlatCases, "offsets" | "steps">, traces: readonly Trace[]): Slices<Map<object, Int32Array>> {
  const found = new Map<object, Int32Array>();
  for (const { key, level, row, after } of items) if (after) {
    const has = requestTest({ key, level, row }), places = placeList();
    yield* inChunks(traces.length, (from, to) => { for (let index = from; index < to; index++) for (let at = offsets[index]; at < offsets[index + 1]; at++) if (steps[at] === after.step) { if (has(traces[index])) places.push(index); break; } });
    found.set(after, places.all());
  }
  return found;
}

/** Those with these ids. */
export function casesWithIds(ids: readonly string[], words: string, total: number): FoundCases | undefined {
  return !ids.length || ids.length >= total ? undefined : { count: ids.length, words, request: (traces) => picked(words, [...ids], traces) };
}

/** Those of a part of the log. */
export function casesOfGroup({ cases, holds, name: { words } }: Pick<CaseGroup, "cases" | "holds" | "name">, total: number): FoundCases | undefined {
  if (!cases || cases >= total) return undefined;
  return { count: cases, words, request: (traces) => picked(words, traces.flatMap(({ case_id }, index) => holds(index) ? [case_id] : []), traces) };
}

/** Those going through a step (`through`), or a list of them by their ids. */
export function casesOfStep(kind: "through" | "ends" | "again", { index, name }: { index: number; name: string }, ids: { count: number; of: (traces: readonly Trace[]) => string[] }, total: number): FoundCases | undefined {
  if (!(ids.count > 0) || ids.count >= total) return undefined;
  const words = kind === "through" ? `cases going through “${name}”` : kind === "ends" ? `cases ending with “${name}”` : `cases with “${name}” more than once`;
  return { count: ids.count, words, request: (traces) => {
    const row: AttributeValueRow = { label: name, value: name, cases: ids.count, events: 0, median: null, mean: null, ...(kind === "through" ? {} : { picked: { ids: ids.of(traces), text: words } }) };
    return { key: "concept:name", level: "event", keep: true, row, shown: traces, ...(kind === "through" ? { valueStep: index } : kind === "ends" ? { endsThere: true } : {}) };
  } };
}

const picked = (words: string, ids: string[], shown: readonly Trace[], parts?: BreakdownFilterRequest["parts"]): BreakdownFilterRequest =>
  ({ key: words, level: "case", keep: true, row: { label: words, value: words, cases: ids.length, events: 0, median: null, mean: null, picked: { ids, text: words } }, shown, ...(parts ? { parts } : {}) });

/** The ids of the cases that do a step more than once. */
export const againIds = (step: number) => (traces: readonly Trace[]): string[] =>
  traces.flatMap(({ case_id, events }) => { let times = 0; for (const { activity } of events) if (activity === step && ++times > 1) return [case_id]; return []; });
