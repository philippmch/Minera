// Round QR: newer events held against what was set on the open log. Whoever says on Rules what every case should keep, and on
// Timing how long it may take, asks of next week's export first which cases break that now. It took opening both files as one
// log, whose lists hold every case that ever did.
import { breaches } from "./broken-rules";
import { ruleResultSlices, ruleWords, type CaseRule } from "./case-rules";
import { columnLabel, countTarget, MET, MISSED, targetHead, type CaseTarget, type TargetCount } from "./case-target";
import type { SpanMeasure } from "./attribute-breakdown";
import { stepsIn } from "./lean-cases";
import { timeLike, type LogClock } from "./log-clock";
import { continued, LIFECYCLE, WHO, type NewerCase, type Oddity } from "./newer-events";
import { begunCaseSlices } from "./open-cases";
import { logCasesSlices, targetsOfLogSlices } from "./over-time";
import type { SheetTable } from "./sheet-export";
import { inChunks, sharedSlices, type Slices } from "./slices";
import { findStartSource } from "./step-durations";
import type { MineraExport, Trace, TraceEvent } from "./types";

/** The columns of a newer file these rules and targets are read by, beside those of the case, the step and its time. */
export function columnsToKeep(rules: readonly CaseRule[], targets: readonly CaseTarget[], traces: readonly Trace[]): string[] {
  const start = findStartSource(traces);
  // Round QT: who did a step and when it began also without any: whom the slow ones wait for is told, and a step written as two rows is one.
  return [...new Set([WHO, ...start || rules.length + targets.length ? [LIFECYCLE] : [], ...start?.kind === "column" ? [`event:${start.key}`] : [],
    ...rules.flatMap(({ columns, when }) => [...columns ?? [], ...when ? [when.column] : []]), ...targets.flatMap(({ by, due }) => [...by ? [by.id] : [], ...due ? [due.id] : []])])];
}

/** Round QV: something a case did: a step, one behind another, or a step once more. */
export type Deed = Oddity | { kind: "again"; step: string };
/** What whoever breaks the rule does; null where a step is left out, or either of two may be the wrong one. */
const ruleDeed = ({ kind, a, b }: CaseRule): Deed | null => kind === "before" || kind === "people" ? { kind: "step", step: b } : kind === "once" ? { kind: "again", step: a } : null;

/** Round QY: the step a target is for, by whom it is asked where it came late; null where that is the whole case. */
const targetDeed = ({ span, due }: CaseTarget): Deed | null => { const step = span?.[1] ?? due?.step; return step ? { kind: "step", step } : null; };

/** One rule or target and how the newer cases do. */
export interface KeptNow {
  words: string; rule: boolean; /** The target is for a step to be reached, not for the end of the case. */ toStep: boolean;
  /** Of the newer cases it can be told of, but for those that broke or missed it in the open log already. */ now: TargetCount;
  /** Beside those: cases that have not got there yet and are over the time already. */ waiting: number;
  /** A step or column a rule names that no case has. */ missing: string | null;
  /** Of the open log's. */ before: TargetCount;
  /** Round QU: the newer cases that break it now or are over the time, and those that do not (of cases it can be told of). */ broke: string[]; held: string[];
  /** Round QV: the open log's cases that broke it (1) and that kept it (0), -1 for the others; and the step with which a rule is broken, by whom is asked. */ there: Int8Array; deed: Deed | null;
}
export interface BrokenNow { id: string; /** The open log has it as well. */ known: boolean; what: { words: string; how: string }[]; last: string; }
export interface NewerKept { each: KeptNow[]; broken: BrokenNow[]; /** Newer cases that broke or missed one in the open log already. */ already: number; }

/** Round QT: the newer cases as they go on from the open log: `all` holds its cases, each with what the newer file adds to it, then those only that file has (`fresh`); `own` says where in it each of the newer cases is. */
export interface NewerJoined { all: Trace[]; own: Int32Array; fresh: Trace[]; activities: readonly string[]; }
const joinedOf = sharedSlices<NewerJoined>();
/** `columns`: what the cases' `more` holds. */
export const newerJoinedSlices = (newer: readonly NewerCase[], columns: readonly string[], data: Pick<MineraExport, "activities">, traces: readonly Trace[], clock: LogClock): Slices<NewerJoined> =>
  joinedOf(newer, [columns, data, traces, clock], () => joinNewer(newer, columns, data, traces, clock));
function* joinNewer(newer: readonly NewerCase[], columns: readonly string[], data: Pick<MineraExport, "activities">, traces: readonly Trace[], clock: LogClock): Slices<NewerJoined> {
  const names = data.activities.map(({ name }) => name);
  // Every case of the open log with what the newer file adds to it, then the cases only that file has.
  const all: Trace[] = [], places = new Map<string, number>(), wanted = new Set(newer.map(({ id }) => id)), activities = [...names], numbers = new Map(names.map((name, index) => [name, index]));
  yield* inChunks(traces.length, (from, to) => { for (let index = from; index < to; index++) { all.push(traces[index]); if (wanted.has(traces[index].case_id)) places.set(traces[index].case_id, index); } });
  const like = traces.find(({ events }) => events[0]?.timestamp)?.events[0].timestamp ?? "", events = eventsOf(columns, (step) => { let number = numbers.get(step); if (number === undefined) { numbers.set(step, number = activities.length); activities.push(step); } return number; }, (at) => Number.isNaN(at) ? "" : timeLike(at, like, clock));
  const own = new Int32Array(newer.length), fresh: Trace[] = [];
  yield* inChunks(newer.length, (from, to) => {
    for (let index = from; index < to; index++) {
      const each = newer[index], place = places.get(each.id), added = events(each);
      if (place === undefined) { own[index] = all.length; all.push(added); fresh.push(added); continue; }
      own[index] = place;
      const old = traces[place], { steps, from: start } = continued(Array.from(stepsIn(old), (step) => names[step]), each.steps), count = steps.length - start;
      if (count) all[place] = { case_id: each.id, attributes: { ...added.attributes, ...old.attributes }, events: [...start ? old.events : [], ...added.events.slice(added.events.length - count)] };
    }
  });
  return { all, own, fresh, activities };
}

/** Those of the newer cases that break a rule or miss a target of the open log now, and did not there. */
export function* newerKeptSlices(newer: readonly NewerCase[], columns: readonly string[], data: Pick<MineraExport, "activities">, traces: readonly Trace[],
  { rules, targets, measure, clock, words }: { rules: readonly CaseRule[]; targets: readonly CaseTarget[]; measure: SpanMeasure; clock: LogClock; words: (seconds: number) => string }): Slices<NewerKept> {
  const { all, own, fresh, activities } = yield* newerJoinedSlices(newer, columns, data, traces, clock), names = data.activities.map(({ name }) => name);
  const before = yield* logCasesSlices(traces, names), begun = yield* begunCaseSlices(traces, names);
  const oldRules = yield* ruleResultSlices(traces, before.table, before.running, rules, begun), oldTargets = yield* targetsOfLogSlices(before, targets, measure);
  const after = yield* logCasesSlices(all, activities), cut = new Uint8Array(all.length);
  cut.set(begun);
  // A file that begins long after the open log ends has cases whose first steps are in neither.
  if (fresh.length) { const late = yield* begunCaseSlices(fresh, activities), from = all.length - fresh.length; late.forEach((is, index) => { cut[from + index] = is; }); }
  const nowRules = yield* ruleResultSlices(all, after.table, after.running, rules, cut), nowTargets = yield* targetsOfLogSlices(after, targets, measure);
  const each: KeptNow[] = [], broken = new Map<number, BrokenNow["what"]>(), already = new Set<number>();
  const hold = (head: string, target: CaseTarget | null, met: Int8Array, old: Int8Array, kept: TargetCount, how: (place: number) => string, { waits = null, missing = null, deed = null }: { waits?: Uint8Array | null; missing?: string | null; deed?: Deed | null } = {}) => {
    const now: TargetCount = { met: 0, missed: 0 }, broke: string[] = [], held: string[] = [];
    let waiting = 0;
    for (const place of own) {
      if (place < old.length && old[place] === MISSED) { already.add(place); continue; }
      if (met[place] === MET) { now.met++; held.push(all[place].case_id); }
      if (met[place] !== MISSED) continue;
      broke.push(all[place].case_id);
      if (waits?.[place]) waiting++; else now.missed++;
      const what = broken.get(place), one = { words: head, how: how(place) };
      if (what) what.push(one); else broken.set(place, [one]);
    }
    const there = Int8Array.from(old, (state) => state === MISSED ? 1 : state === MET ? 0 : -1);
    each.push({ words: head, there, deed, rule: !target, toStep: !!(target?.span || target?.due?.step), waiting, now, before: kept, missing, broke, held });
  };
  for (const [at, result] of nowRules.entries()) {
    const said = new Map<number, string>(), mine = new Set(own), old = oldRules[at];
    for (const { index, what } of breaches({ ...result, broken: result.broken.filter((place) => mine.has(place)) }, all, after.table, words)) said.set(index, what);
    hold(ruleWords(result.rule), null, result.met, old.met, old.kept, (place) => said.get(place) ?? "", { missing: result.missing, deed: ruleDeed(result.rule) });
    yield;
  }
  for (const [at, { target, met, took, waits }] of nowTargets.entries()) {
    const old = oldTargets[at], there = old.met.map((state, place) => state === MISSED && old.waits[place] ? NOT_THERE : state);
    hold(targetHead(target), target, met, old.met, countTarget({ met: there }), (place) => `${words(took[place])}${target.due ? " late" : ""}${waits[place] ? " so far" : ""}`, { waits, deed: targetDeed(target) });
    yield;
  }
  const lasts = new Map(newer.map(({ steps }, index) => [own[index], steps[steps.length - 1]]));
  return { each, already: already.size, broken: [...broken].map(([place, what]) => ({ id: all[place].case_id, known: place < traces.length, what, last: lasts.get(place)! })) };
}
/** No verdict that counts among the cases that got there. */
const NOT_THERE = -1;

/** The newer cases as cases of a log: `columns` say what stands in each event's `more`. */
function eventsOf(columns: readonly string[], number: (step: string) => number, time: (at: number) => string): (each: NewerCase) => Trace {
  const who = columns.indexOf(WHO), life = columns.indexOf(LIFECYCLE), others = columns.flatMap((id, at) => id === WHO || id === LIFECYCLE ? [] : [{ at, label: columnLabel(id), ofCase: id.startsWith("case:") }]);
  return ({ id, steps, at, more }) => {
    const attributes: Record<string, string> = {};
    const events = steps.map((step, place): TraceEvent => {
      const cells = more?.[place], own: Record<string, string> = {};
      for (const { at: column, label, ofCase } of others) { const text = cells?.[column]; if (text) { if (!ofCase) own[label] = text; else attributes[label] ??= text; } }
      return { activity: number(step), timestamp: time(at[place]), attributes: own, ...(cells?.[who] ? { resource: cells[who] } : {}), ...(cells?.[life] ? { lifecycle: cells[life] } : {}) };
    });
    return { case_id: id, events, attributes };
  };
}

/** What each of these cases does not keep, one row for each rule and target. */
export const keptTables = ({ broken }: Pick<NewerKept, "broken">, own: string): SheetTable[] => !broken.length ? [] : [{ name: "Rules and targets not kept",
  columns: [{ header: "Case" }, { header: "Rule or target" }, { header: "What it did" }, { header: "Last step" }, { header: `Begun in ${own}` }],
  rows: broken.flatMap(({ id, known, what, last }) => what.map(({ words, how }) => [id, words, how, last, known ? "yes" : "no"])) }];
