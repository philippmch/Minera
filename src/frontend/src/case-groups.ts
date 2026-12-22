// Round LM-C66: the groups of cases two of which can be compared: by the
// values of a column, by when the cases started, by a step they go through
// or repeat, by who worked on them, by how long they take, or the cases the
// filters keep against those they leave out.

import { requestTest, tellingColumns, type AttributeBreakdown, type SpanMeasure } from "./attribute-breakdown";
import { flatSpan, type FlatCases, type KeptLog } from "./flat-cases";
import { countTarget, MET, MISSED, targetCasesWords, targetHead, targetLateHead, type TargetResult } from "./case-target";
import type { CaseSides, GroupName, Pair } from "./compare";
import { clockDay, type LogClock } from "./log-clock";
import { inChunks, type Slices } from "./slices";
import type { Trace } from "./types";

/** One group to pick: its cases are found when it is picked (`holds`, by the case's position). */
export interface CaseGroup {
  id: string;
  name: GroupName;
  /** Its cases, when known without looking (shown in the list). */
  cases?: number;
  holds: (index: number) => boolean;
  /** The step every one of its cases goes through (or repeats): no finding of the comparison. */
  given?: number;
  /** Round LM-C68: a period's first day ("2025-03-01"). */
  from?: string;
}

/** Something the cases are told apart by. */
export interface Grouping {
  id: string;
  label: string;
  /** "Columns" of the log, or what Minera reads from every log. */
  column: boolean;
  groups: readonly CaseGroup[];
}

/** The other side when none is picked: every other case. */
export const OTHERS = "others";
/** Round LM-C67: the first side when every group is looked at, each beside all the other cases (group-overview.ts). */
export const EVERY = "\u0000every";
/** Round LM-C67: the cases of this log beside those of a log opened before it. */
export const LOGS = "log";
/** "filter", LOGS, "duration", "start", "step", "resource", or a column ("case:region", "event:Team"). */
export type GroupingId = string;

/** What is compared: a grouping and two of its groups (null: not picked yet, the first one; OTHERS for the rest). */
export interface CompareChoice { by: GroupingId | null; a: string | null; b: string; since: string | null; /** Round LM-C67: steps of two logs that are one under two names. */ same?: readonly (readonly [string, string])[]; }

export const NO_CHOICE: CompareChoice = { by: null, a: null, b: OTHERS, since: null };

/** Whether a grouping's groups can be looked at side by side: more than two of them (of logs too, since LM-C71), and not picked by how long they take. */
export const manyGroups = (grouping: Grouping): boolean => grouping.id !== "duration" && everyGroup(grouping).length > 2;

/** The groups shown side by side: the periods of when cases started (not the two around a day), every value of a column. */
export const everyGroup = (grouping: Grouping): readonly CaseGroup[] => grouping.id === "start" ? grouping.groups.filter((group) => group.id.startsWith("period:")) : grouping.groups;

/** Each case's first and last time (ms; NaN without one) and its duration in seconds. */
export interface CaseSpans { first: Float64Array; last: Float64Array; seconds: Float64Array; }

export function* caseSpanSlices(cases: FlatCases, measure: SpanMeasure): Slices<CaseSpans> {
  const size = cases.ids.length, { offsets, ends, starts } = cases;
  const first = new Float64Array(size).fill(NaN), last = new Float64Array(size).fill(NaN), seconds = new Float64Array(size).fill(NaN);
  yield* inChunks(size, (from, to) => {
    for (let index = from; index < to; index++) {
      let low = Infinity, high = -Infinity;
      for (let at = offsets[index]; at < offsets[index + 1]; at++) {
        const end = ends[at];
        if (Number.isNaN(end)) continue;
        if (end > high) high = end;
        const start = starts && starts[at] <= end ? starts[at] : end;
        if (start < low) low = start;
      }
      if (low <= high) { first[index] = low; last[index] = high; seconds[index] = measure(low, high); }
    }
  });
  return { first, last, seconds };
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
/** Resources and steps listed to pick from. */
const LISTED = 200;

/** Cases by how long they take: the slowest and the fastest quarter, the slowest tenth. Null when they all take as long. */
function durationGrouping(spans: CaseSpans, duration: (seconds: number) => string, targets: readonly TargetResult[]): Grouping | null {
  const { seconds } = spans, sorted = seconds.filter((value) => !Number.isNaN(value)).sort();
  const groups: CaseGroup[] = [];
  // Round LM-C68: the cases that miss their target, and those that keep it (not those still running within it).
  for (const { target, met: did } of targets) for (const met of [false, true]) {
    const state = met ? MET : MISSED, kept = countTarget({ met: did }), cases = met ? kept.met : kept.missed;
    const short = met ? targetHead(target) : targetLateHead(target);
    if (cases > 0 && cases < seconds.length) groups.push({ id: `${met ? "within" : "over"}${target.id === "0" ? "" : target.id}`, cases, holds: (index) => did[index] === state, name: { short, words: targetCasesWords(target, met) } });
  }
  const found = (): Grouping | null => groups.length ? { id: "duration", label: "How long they take", column: false, groups } : null;
  if (sorted.length < 8 || sorted[0] === sorted[sorted.length - 1]) return found();
  const add = (id: string, words: string, share: number, slow: boolean) => {
    const rank = Math.max(1, Math.round(sorted.length * share));
    const limit = slow ? sorted[sorted.length - rank] : sorted[rank - 1];
    // Many cases of one duration at the limit all belong to the group, or (when that makes it far larger) none of them.
    const count = (inside: (value: number) => boolean) => sorted.reduce((sum, value) => sum + (inside(value) ? 1 : 0), 0);
    const wide = slow ? (value: number) => value >= limit : (value: number) => value <= limit;
    const tight = slow ? (value: number) => value > limit : (value: number) => value < limit;
    const inside = count(wide) <= 1.5 * rank ? wide : tight, cases = count(inside);
    if (cases === 0 || cases === sorted.length) return;
    groups.push({ id, cases, holds: (index) => inside(seconds[index]),
      name: { short: words.charAt(0).toUpperCase() + words.slice(1), words: `the ${words} of the cases (${inside === wide ? slow ? `${duration(limit)} or longer` : `up to ${duration(limit)}` : slow ? `over ${duration(limit)}` : `under ${duration(limit)}`})` } });
  };
  add("slow4", "slowest quarter", 0.25, true);
  add("slow10", "slowest tenth", 0.1, true);
  add("fast4", "fastest quarter", 0.25, false);
  return found();
}

/** "2025-03-01" as "1 Mar 2025". */
export function dayWords(day: string): string {
  const [year, month, date] = day.split("-").map(Number);
  return `${date} ${MONTHS[month - 1]} ${year}`;
}

/** Cases by when they started: from a day on (against those before it), or in one month, quarter or year. */
export function startGrouping(spans: CaseSpans, clock: LogClock, since: string | null): Grouping | null {
  const days: string[] = [], known: string[] = [];
  for (const time of spans.first) { const day = Number.isNaN(time) ? "" : clockDay(clock, time); days.push(day); if (day) known.push(day); }
  known.sort();
  if (!known.length || known[0] === known[known.length - 1]) return null;
  const monthOf = (day: string) => Number(day.slice(0, 4)) * 12 + Number(day.slice(5, 7)) - 1;
  const span = monthOf(known[known.length - 1]) - monthOf(known[0]) + 1, size = span <= 24 ? 1 : span <= 72 ? 3 : 12;
  const counts = new Map<number, number>();
  for (const day of known) { const period = Math.floor(monthOf(day) / size); counts.set(period, (counts.get(period) ?? 0) + 1); }
  const day = since && since > known[0] && since <= known[known.length - 1] ? since : middleDay(known);
  const label = (period: number) => {
    const month = period * size, year = Math.floor(month / 12);
    return size === 1 ? `${MONTHS[month % 12]} ${year}` : size === 3 ? `Q${Math.floor((month % 12) / 3) + 1} ${year}` : String(year);
  };
  const later = known.reduce((sum, value) => sum + (value >= day ? 1 : 0), 0);
  return { id: "start", label: "When they started", column: false, groups: [
    { id: "since", cases: later, holds: (index) => days[index] !== "" && days[index] >= day, name: { short: `From ${dayWords(day)} on`, words: `cases started from ${dayWords(day)} on` } },
    { id: "before", cases: known.length - later, holds: (index) => days[index] !== "" && days[index] < day, name: { short: `Before ${dayWords(day)}`, words: `cases started before ${dayWords(day)}` } },
    ...(counts.size > 1 ? [...counts].sort((a, b) => a[0] - b[0]).map(([period, cases]): CaseGroup => ({
      id: `period:${label(period)}`, cases, from: `${String(Math.floor(period * size / 12)).padStart(4, "0")}-${String(period * size % 12 + 1).padStart(2, "0")}-01`, holds: (index) => days[index] !== "" && Math.floor(monthOf(days[index]) / size) === period,
      name: { short: label(period), words: `cases started in ${label(period)}` },
    })) : []),
  ] };
}

/** The day that parts the cases about in half: the first day after the first one with half the cases before it. */
function middleDay(sorted: readonly string[]): string {
  const day = sorted[Math.floor(sorted.length / 2)];
  return day > sorted[0] ? day : sorted.find((other) => other > day)!;
}

/** Cases by a step they go through, or do more than once. */
function stepGrouping(cases: FlatCases): Grouping | null {
  const { names, offsets, steps } = cases, size = cases.ids.length;
  const through = new Int32Array(names.length), again = new Int32Array(names.length), seen = new Int32Array(names.length).fill(-1), twice = new Int32Array(names.length).fill(-1);
  for (let index = 0; index < size; index++) for (let at = offsets[index]; at < offsets[index + 1]; at++) {
    const step = steps[at];
    if (seen[step] !== index) { seen[step] = index; through[step]++; } else if (twice[step] !== index) { twice[step] = index; again[step]++; }
  }
  const times = (index: number, step: number) => { let found = 0; for (let at = offsets[index]; at < offsets[index + 1]; at++) if (steps[at] === step) found++; return found; };
  const listed = (counts: Int32Array) => names.map((_, step) => step).filter((step) => counts[step] > 0 && counts[step] < size).sort((a, b) => counts[b] - counts[a] || a - b).slice(0, LISTED);
  const groups: CaseGroup[] = [
    ...listed(through).map((step): CaseGroup => ({ id: `through:${names[step]}`, cases: through[step], given: step, holds: (index) => times(index, step) > 0,
      name: { short: `With “${names[step]}”`, words: `cases going through “${names[step]}”` } })),
    ...listed(again).map((step): CaseGroup => ({ id: `again:${names[step]}`, cases: again[step], given: step, holds: (index) => times(index, step) > 1,
      name: { short: `“${names[step]}” repeated`, words: `cases doing “${names[step]}” more than once` } })),
  ];
  return groups.length ? { id: "step", label: "The steps they take", column: false, groups } : null;
}

/** Cases by who worked on them. */
function resourceGrouping(traces: readonly Trace[]): Grouping | null {
  const counts = new Map<string, number>();
  for (const trace of traces) {
    const own = new Set<string>();
    for (const event of trace.events) if (event.resource) own.add(event.resource);
    for (const name of own) counts.set(name, (counts.get(name) ?? 0) + 1);
  }
  const groups = [...counts].filter(([, cases]) => cases < traces.length).sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1)).slice(0, LISTED)
    .map(([name, cases]): CaseGroup => ({ id: name, cases, holds: (index) => traces[index].events.some((event) => event.resource === name),
      name: { short: name, words: `cases “${name}” worked on` } }));
  return groups.length ? { id: "resource", label: "Who worked on them", column: false, groups } : null;
}

/** Cases by a column's values, ranges, periods or list items, and those without one. */
export function columnGrouping(traces: readonly Trace[], entry: AttributeBreakdown): Grouping | null {
  const { key, level } = entry;
  const groups = entry.values.filter((row) => row.cases < traces.length).map((row): CaseGroup => {
    const test = requestTest({ key, level, row });
    return { id: row.value, cases: row.cases, holds: (index) => test(traces[index]),
      name: { short: row.label, words: `cases with ${key} ${row.band || row.period ? `in ${row.label}` : row.item ? `holding “${row.label}”` : `“${row.label}”`}` } };
  });
  const without = traces.length - entry.cases;
  if (groups.length && without > 0) groups.push({ id: "\u0000none", cases: without, name: { short: `No ${key}`, words: `cases without ${key}` },
    holds: (index) => level === "case" ? !traces[index].attributes?.[key] : !traces[index].events.some((event) => event.attributes?.[key]) });
  return groups.length ? { id: `${level}:${key}`, label: key, column: true, groups } : null;
}

/** Everything the cases shown can be told apart by; `breakdowns` (attributeBreakdowns) are the log's columns. */
export function* groupingSlices(traces: readonly Trace[], cases: FlatCases, breakdowns: readonly AttributeBreakdown[], options: {
  measure: SpanMeasure; clock: LogClock; duration: (seconds: number) => string; since: string | null;
  /** Round LM-C68: how the cases do against their targets. */
  targets?: readonly TargetResult[];
}): Slices<Grouping[]> {
  const spans = yield* caseSpanSlices(cases, options.measure);
  const found: (Grouping | null)[] = [durationGrouping(spans, options.duration, options.targets ?? [])];
  yield;
  found.push(startGrouping(spans, options.clock, options.since));
  yield;
  found.push(stepGrouping(cases));
  yield;
  found.push(resourceGrouping(traces));
  yield;
  for (const entry of tellingColumns(breakdowns)) found.push(columnGrouping(traces, entry));
  return found.filter((grouping): grouping is Grouping => grouping !== null);
}

/** The groups a choice stands for among `groupings`, or null when it names none of them. */
export function pickGroups(groupings: readonly Grouping[], choice: CompareChoice): { grouping: Grouping; a: CaseGroup; b: CaseGroup | null; every: boolean } | null {
  const picked = pickPair(groupings, choice);
  return picked && { ...picked, every: choice.a === EVERY && picked.grouping.id === choice.by && manyGroups(picked.grouping) };
}

function pickPair(groupings: readonly Grouping[], choice: CompareChoice): { grouping: Grouping; a: CaseGroup; b: CaseGroup | null } | null {
  const grouping = groupings.find((item) => item.id === choice.by) ?? groupings[0];
  if (!grouping) return null;
  const chosen = grouping.id === choice.by;
  const a = (chosen && grouping.groups.find((group) => group.id === choice.a)) || grouping.groups[0];
  const b = chosen && choice.b !== OTHERS && choice.b !== a.id ? grouping.groups.find((group) => group.id === choice.b) ?? null : null;
  return { grouping, a, b };
}

/** Each case's side: in `a` (a case in both counts there), in `b` (or not in `a`, without one), or neither. */
export function groupSides(size: number, a: CaseGroup, b: CaseGroup | null): { sides: CaseSides; both: number } {
  const sides = new Uint8Array(size);
  let both = 0;
  for (let index = 0; index < size; index++) {
    const first = a.holds(index), second = b ? b.holds(index) : !first;
    if (first && second) both++;
    sides[index] = first ? 1 : second ? 2 : 0;
  }
  return { sides, both };
}

/** How the two are named; "the other cases" for the rest. */
export const groupNames = (a: CaseGroup, b: CaseGroup | null): Pair<GroupName> => [a.name, b ? b.name : { short: "The others", words: "the other cases" }];

/**
 * The logs that can be compared, as groups to pick two of: this one (its cases shown) and those opened before it, each
 * named by its file and, where two are named alike, the time it covers.
 */
export function logGroups(own: { name: string; table: FlatCases; filtered: boolean; clock: LogClock }, others: readonly KeptLog[]): Grouping {
  const all = [{ id: "this", ...own }, ...others.map((log, index) => ({ ...log, id: `other:${index}` }))];
  return { id: LOGS, label: "Another log", column: false, groups: all.map(({ id, name, table, filtered, clock }): CaseGroup => {
    const alike = all.filter((log) => log.name === name && log.filtered === filtered).length > 1, span = alike ? flatSpan(table) : null;
    const told = span ? `${name}, ${dayWords(clockDay(clock, span[0]))} to ${dayWords(clockDay(clock, span[1]))}` : name;
    return { id, cases: table.ids.length, holds: () => false, name: { short: filtered ? `${told} (filtered)` : told, words: `cases of “${told}”${filtered ? " the filters keep" : ""}` } };
  }) };
}

/** The cases the filters keep (1) and leave out (2) of the log as opened, or null when they leave no case out. */
export function filterSides(whole: FlatCases, shown: readonly Trace[]): CaseSides | null {
  const kept = new Set(shown.map((trace) => trace.case_id)), sides = new Uint8Array(whole.ids.length);
  let first = 0;
  whole.ids.forEach((id, index) => { const inside = kept.has(id); sides[index] = inside ? 1 : 2; if (inside) first++; });
  return first > 0 && first < sides.length ? sides : null;
}

export const FILTER_NAMES: Pair<GroupName> = [{ short: "The cases shown", words: "the cases shown" }, { short: "Left out", words: "the cases the filters leave out" }];
