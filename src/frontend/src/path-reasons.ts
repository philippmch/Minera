// Round LM-C25: why a path of the Process map waits, and how the cases
// ending at a step end.
//
// A click on a path shows how long cases wait between the two steps. The
// wait often depends on what the case did before: on receipt.xes the wait
// from "T04 Determine confirmation of receipt" to "T05 Print and send
// confirmation of receipt" is 23 seconds, unless the case went through "T10
// Determine necessity to stop indication" first (6 hours). Each step a case
// took before the path's first step is compared, on that same path, with the
// times the path was taken without it: only the history differs, not the
// way in (comparing all waits before "T05" mixes up which step came right
// before it, and the map shows that already). Who did the first step, the
// columns it carried and the case's own columns are compared the same way.

import { apart, compareMedians, DURATION_CASES, eventTimes, type SpanMeasure } from "./attribute-breakdown";
import type { Trace } from "./types";

export interface PathWaitReason {
  /** "step": the case went through `step` before; "value": the path's first step had the value (`level` "event"), or the case has it ("case"). */
  kind: "step" | "value";
  /** The earlier step, by index in the log's activities (-1 for a value). */
  step: number;
  /** The step's name, or the column's. */
  name: string;
  /** The value ("Risk"); "" for a step. */
  value: string;
  level?: "case" | "event";
  /** "after “Escalate”", "Team “Risk” on “Approve”", "Channel “Partner”". */
  label: string;
  /** The same without the step a value is on (the path's first step): "Team “Risk”". */
  short: string;
  /** Times the path was taken after the step (with the value), and their median wait (seconds). */
  times: number;
  median: number;
  /** The other times the path was taken, and theirs. */
  others: number;
  othersMedian: number;
  /** Others taken (nearly) the same times, named once in this line. */
  also?: string[];
  /** The cases with these times, for a filter by value (ids; empty for a step, filtered by its name). */
  ids: string[];
}

/** Two sets of times this alike (shared over either's size) are one finding. */
const SAME_TIMES = 0.9;
/** The findings told apart from each other before the few shown are picked. */
const SHORTLIST = 12;
/** A column with more values than this on the path is not compared (an id per event). */
const PATH_VALUES = 100;
/** Columns that name the step, its time or its lifecycle, not something the wait could depend on. */
const NOT_COMPARED = new Set(["concept:name", "time:timestamp", "lifecycle:transition", "start_timestamp", "case:concept:name", "@@index", "@@case_index"]);

const calendar: SpanMeasure = (start, end) => (end - start) / 1000;

/** XES' organisational keys in words ("Resource" for org:resource); other columns by their own names. */
export function columnWords(key: string): string {
  const words: Record<string, string> = { "org:resource": "Resource", "org:group": "Group", "org:role": "Role" };
  return words[key] ?? key;
}

interface Candidate {
  kind: "step" | "value";
  step: number;
  name: string;
  value: string;
  level?: "case" | "event";
  label: string;
  short: string;
  members: number[];
}

/**
 * The earlier steps after which the path `from` -> `to` (directly, in each
 * case's order of events with a time) takes notably longer or shorter, and
 * the values of the path's first step (who did it, a team, a channel) or of
 * its case that do: the same test as the stand-outs of the Event log (Mood's
 * test, medians 10 % and a minute apart), the most time apart first (the
 * gap over the smaller side's times), longer before shorter. One that
 * differs only through one named before it is left out (Web orders look
 * quick only beside slow Partner ones); one through nearly the same times is
 * named in its line.
 */
export function pathWaitReasons(traces: readonly Trace[], activities: readonly string[], from: number, to: number, measure: SpanMeasure = calendar, limit = 3): PathWaitReason[] {
  const waits: number[] = [];
  /** The case (position in `traces`) of each time. */
  const caseOf: number[] = [];
  const candidates = new Map<string, Candidate>();
  /** Distinct values per column, to pass over columns with one per event. */
  const columnValues = new Map<string, Set<string>>();
  const fromName = activities[from] ?? `step ${from + 1}`;
  const add = (id: string, make: () => Omit<Candidate, "members">, position: number) => {
    let found = candidates.get(id);
    if (!found) candidates.set(id, found = { ...make(), members: [] });
    found.members.push(position);
  };
  const addValue = (level: "case" | "event", key: string, value: string | null | undefined, position: number) => {
    if (value === null || value === undefined || value === "" || NOT_COMPARED.has(key)) return;
    const column = `${level}\u0000${key}`;
    let values = columnValues.get(column);
    if (!values) columnValues.set(column, values = new Set());
    if (values.size > PATH_VALUES) return;
    values.add(value);
    add(`${column}\u0000${value}`, () => ({ kind: "value", step: -1, name: key, value, level, label: level === "case" ? `${columnWords(key)} “${value}”` : `${columnWords(key)} “${value}” on “${fromName}”`, short: `${columnWords(key)} “${value}”` }), position);
  };
  const seen = new Map<number, number>();
  let mark = 0;
  traces.forEach((trace, caseIndex) => {
    const events = trace.events;
    if (events.length < 2) return;
    const at = eventTimes(trace);
    mark++;
    let previous = -1;
    for (let index = 0; index < events.length; index++) {
      if (Number.isNaN(at[index])) continue;
      if (previous >= 0 && events[previous].activity === from && events[index].activity === to && at[index] >= at[previous]) {
        const wait = measure === calendar ? (at[index] - at[previous]) / 1000 : measure(at[previous], at[index]);
        if (Number.isFinite(wait)) {
          const position = waits.push(wait) - 1;
          caseOf.push(caseIndex);
          // The steps the case took before this path's first step (not the path's own two steps).
          for (const [step, when] of seen) {
            if (when !== mark || step === from || step === to) continue;
            add(`s${step}`, () => ({ kind: "step", step, name: activities[step] ?? `step ${step + 1}`, value: "", label: `after “${activities[step] ?? `step ${step + 1}`}”`, short: `after “${activities[step] ?? `step ${step + 1}`}”` }), position);
          }
          // Who did the path's first step and what it carried, and the case's own columns.
          const first = events[previous];
          if (first.resource && !first.attributes?.["org:resource"]) addValue("event", "org:resource", first.resource, position);
          if (first.attributes) for (const key in first.attributes) addValue("event", key, first.attributes[key], position);
          if (trace.attributes) for (const key in trace.attributes) addValue("case", key, trace.attributes[key], position);
        }
      }
      // The step before `previous` is now behind the path's first step: count it as taken before.
      if (previous >= 0) seen.set(events[previous].activity, mark);
      previous = index;
    }
  });
  if (waits.length < 2 * DURATION_CASES) return [];
  const sorted = (positions: Iterable<number>) => Float64Array.from(positions, (position) => waits[position]).sort();
  const all = sorted(waits.keys());
  type Found = Omit<PathWaitReason, "ids"> & { members: number[] };
  const found: Found[] = [];
  for (const candidate of candidates.values()) {
    const members = candidate.members;
    if (candidate.kind === "value" && (columnValues.get(`${candidate.level}\u0000${candidate.name}`)?.size ?? 0) > PATH_VALUES) continue;
    if (members.length < DURATION_CASES || waits.length - members.length < DURATION_CASES) continue;
    const part = sorted(members);
    const compared = apart(all, part) ? compareMedians(all, part, false) : null;
    if (compared) found.push({ kind: candidate.kind, step: candidate.step, name: candidate.name, value: candidate.value, ...(candidate.level ? { level: candidate.level } : {}), label: candidate.label, short: candidate.short,
      times: compared.cases, median: compared.median, others: compared.others, othersMedian: compared.othersMedian, members });
  }
  const gap = (item: Found) => item.median - item.othersMedian;
  // The time a finding accounts for: its gap over the smaller side (a resource on 42 of 17,228 times
  // with a gap of four days tells less than a step on 929 with three); of two sides alike the rarer leads.
  const weight = (item: Found) => Math.abs(gap(item)) * Math.min(item.times, item.others);
  const byWeight = (a: Found, b: Found) => weight(b) - weight(a) || a.times - b.times || (a.label < b.label ? -1 : 1);
  // The weightiest few are told apart widest gap first: the cause has the widest (Risk approvals at 2.2d, not
  // Finance ones at 5.0h, which look quick only beside them), and its echoes are then left out.
  const shortlist = found.sort(byWeight).slice(0, SHORTLIST).sort((a, b) => Math.abs(gap(b)) - Math.abs(gap(a)) || byWeight(a, b));
  const kept: Found[] = [];
  const marks = new Uint8Array(waits.length);
  for (const item of shortlist) {
    let echo = false;
    for (const lead of kept) {
      marks.fill(0);
      for (const position of lead.members) marks[position] = 1;
      let shared = 0;
      for (const position of item.members) shared += marks[position];
      if (Math.sign(gap(item)) === Math.sign(gap(lead)) && shared >= SAME_TIMES * Math.max(item.members.length, lead.members.length)) {
        (lead.also ??= []).push(item.short); echo = true; break;
      }
      // Still apart, the same way, once the lead's times are set aside?
      const rest = sorted([...waits.keys()].filter((position) => !marks[position]));
      const part = sorted(item.members.filter((position) => !marks[position]));
      const again = apart(rest, part) ? compareMedians(rest, part, false) : null;
      if (!again || Math.sign(again.median - again.othersMedian) !== Math.sign(gap(item))) { echo = true; break; }
    }
    if (!echo) kept.push(item);
  }
  return kept.sort(byWeight).slice(0, limit)
    .sort((a, b) => Number(b.median > b.othersMedian) - Number(a.median > a.othersMedian) || weight(b) - weight(a))
    .map(({ members, ...item }) => ({ ...item, ids: item.kind === "value" ? [...new Set(members.map((position) => traces[caseOf[position]].case_id))] : [] }));
}

/** How the cases ending (starting) at a step most cases go on from (come to from another) end. */
export interface StepEnding {
  /** Cases that stop at the step long before the log ends. */
  stopped: number;
  /** Cases probably still running when the log ends (already running when it begins). */
  open: number;
}

/**
 * Round LM-C25: of the cases ending at `step`, how many stop early and how
 * many were probably still running at the log's end (`caseEndings`' ids
 * counted by the case's last step); the start side counts those already
 * running at the log's start.
 */
export function stepEnding(traces: readonly Trace[], step: number, end: boolean, endings: { open: { end: { ids: string[] } | null; start: { ids: string[] } | null } | null; stopped: { ids: string[] } | null } | null): StepEnding | null {
  if (!endings) return null;
  const stopped = new Set(end ? endings.stopped?.ids ?? [] : []);
  const open = new Set((end ? endings.open?.end?.ids : endings.open?.start?.ids) ?? []);
  if (!stopped.size && !open.size) return { stopped: 0, open: 0 };
  let stoppedHere = 0, openHere = 0;
  for (const trace of traces) {
    const isStopped = stopped.has(trace.case_id), isOpen = open.has(trace.case_id);
    if (!isStopped && !isOpen) continue;
    const at = eventTimes(trace);
    let edge = -1, time = end ? -Infinity : Infinity;
    for (let index = 0; index < at.length; index++) {
      if (Number.isNaN(at[index])) continue;
      if (end ? at[index] >= time : at[index] < time) { time = at[index]; edge = index; }
    }
    if (edge < 0 || trace.events[edge].activity !== step) continue;
    if (isStopped) stoppedHere++; else openHere++;
  }
  return { stopped: stoppedHere, open: openHere };
}
