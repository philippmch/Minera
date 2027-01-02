// Round LM-C68: a promised time ("cases should finish within 5 days") and how
// many cases keep it. It took a duration filter, a look at how many cases were
// left and a sum per region or month. The target is set once, on Timing or
// Compare, and every group, every month and the report say their share.
//
// Round LM-C69: as promises are made. A service desk answers within an hour
// and solves within two days, sooner for a critical ticket: a target can be for
// the time from one step to another, there can be several, and each can differ
// by the values of a column (priority, customer group).
//
// Round LM-C70: and as they are made to one customer: by the case's own date
// (its due date, the promised delivery), for the end of the case or a step.
//
// A case still running when the log ends has not missed its target yet, nor
// kept it, unless it has run longer already: such cases are not counted.
// `runningCaseSlices` tells them as open-cases.ts does, on the flat cases, so
// that it also works for a log opened earlier.

import { askedAfterOf } from "./asked-after";
import { lateEntrySlices } from "./late-entries";
import { otherEndSlices, withTurnedDown } from "./other-ends";
import { overSteps, shownEndMarks } from "./end-marks";
import { withoutLasting } from "./lasting";
import { useSyncExternalStore } from "react";
import { namedOutcome, NO_VALUE, type CaseColumns } from "./case-columns";
import { flatSpan, type FlatCases } from "./flat-cases";
import { leaverSlices } from "./how-far";
import { numbersOf } from "./number-list";
import { inChunks, onceThere, sharedSlices, type Slices } from "./slices";
import { casesOfTable } from "./step-columns";
import { readStored, writeStored } from "./storage";
import { unendedSlices } from "./open-steps";
import { allComplete, onlyOpen, shownStillOpen } from "./still-open";
import { OPEN_WAIT_SHARE, stillUsualSlices, usualWait } from "./usual-waits";
import { isGivenUp } from "./verdict-words";
import type { WorkingSchedule } from "./working-hours";
import { ascending, inOrder, orderOf } from "./sorted";

export type TargetUnit = "seconds" | "minutes" | "hours" | "days";
export const TARGET_UNITS: readonly TargetUnit[] = ["seconds", "minutes", "hours", "days"];

/** As typed; an empty amount is no target. */
export interface TimeLimit { amount: string; unit: TargetUnit; }

export interface TargetSetting extends TimeLimit {
  /** The two steps it is about (the first time each is reached); none: the whole case. */
  span?: readonly [string, string];
  /** The column (case-columns.ts) whose values have times of their own, and those; `amount` holds for the others. */
  by?: string;
  own?: Readonly<Record<string, TimeLimit>>;
  /** Round LM-C70: the column (case-dates.ts) with the date each case is to be done by, in place of a time; and the step it is for (none: the end of the case). */
  due?: string;
  step?: string;
}

export interface CaseTarget {
  /** Its place among the log's targets. */
  id: string;
  /** For cases without a time of their own; null: those are held to none. */
  seconds: number | null;
  allWords: string | null;
  span: readonly [string, string] | null;
  /** The column that decides and the times of its values. */
  by: { id: string; label: string; own: ReadonlyMap<string, number>; words: ReadonlyMap<string, string> } | null;
  /** The date the cases are held to instead of a time, and the step to be reached by it (null: the end of the case). */
  due?: { id: string; label: string; step: string | null };
  /** "5 days", "5 working days"; with times by a column, "4 hours to 5 days". */
  words: string;
}

export const NO_TARGET: TargetSetting = { amount: "", unit: "days" };
/** Round LM-C140: the unit to set a target in: seconds where a case typically takes less than two minutes, minutes below two hours, hours below two days. */
export function usualUnit({ offsets, ends, starts }: FlatCases): TargetUnit {
  const spans: number[] = [];
  for (let index = 0; index + 1 < offsets.length; index++) {
    const from = offsets[index], to = offsets[index + 1];
    if (from === to) continue;
    const begun = starts?.[from] ?? NaN, span = ends[to - 1] - (Number.isNaN(begun) ? ends[from] : begun);
    if (span > 0) spans.push(span);
  }
  if (!spans.length) return NO_TARGET.unit;
  const typical = ascending(spans)[Math.floor(spans.length / 2)] / 3_600_000;
  return typical < 1 / 30 ? "seconds" : typical < 2 ? "minutes" : typical < 48 ? "hours" : "days";
}
const NO_TARGETS: readonly TargetSetting[] = [NO_TARGET];
/** Targets a log can have. */
export const MOST_TARGETS = 6;
const TARGET_KEY = "minera.caseTarget";

/** The targets last set (the first is the whole case's) and the log they were set on: another log's cases have promises of their own. */
interface StoredTargets { log: string; targets: readonly TargetSetting[]; /** Round LM-C73: those of the logs before it, the latest first, for when they are opened again. */ others?: readonly { log: string; targets: readonly TargetSetting[] }[]; }
const OTHER_LOGS = 20;

const isLimit = (value: unknown): value is TimeLimit => {
  const limit = value as Partial<TimeLimit> | null;
  return typeof limit === "object" && limit !== null && typeof limit.amount === "string" && TARGET_UNITS.includes(limit.unit!);
};

/** A stored target, without what cannot be read of it. */
function readTarget(value: unknown): TargetSetting | null {
  if (!isLimit(value)) return null;
  const { amount, unit, span, by, own, due, step } = value as TargetSetting;
  return {
    amount, unit,
    ...(Array.isArray(span) && span.length === 2 && span.every((name) => typeof name === "string") ? { span: [span[0], span[1]] as const } : {}),
    ...(typeof by === "string" ? { by } : {}),
    ...(typeof own === "object" && own !== null ? { own: Object.fromEntries(Object.entries(own).filter(([, limit]) => isLimit(limit))) } : {}),
    ...(typeof due === "string" ? { due } : {}), ...(typeof step === "string" ? { step } : {}),
  };
}

/** A list of stored targets, without what cannot be read. */
export const readTargets = (value: unknown): TargetSetting[] => (Array.isArray(value) ? value : []).map(readTarget).filter((target): target is TargetSetting => target !== null).slice(0, MOST_TARGETS);
const anySet = (targets: readonly TargetSetting[]) => targets.some((target) => target.span || target.due || caseTarget(target, null));

function storedTargets(): StoredTargets | null {
  try {
    const value = JSON.parse(readStored(TARGET_KEY) ?? "null") as { log?: unknown; targets?: unknown; others?: unknown } | null;
    if (!value || typeof value.log !== "string") return null;
    // As LM-C68 stored the only one.
    const targets = readTargets(Array.isArray(value.targets) ? value.targets : [value]);
    const others = (Array.isArray(value.others) ? value.others as { log?: unknown; targets?: unknown }[] : []).flatMap((other) => {
      const found = typeof other?.log === "string" ? readTargets(other.targets) : [];
      return found.length ? [{ log: other.log as string, targets: found }] : [];
    });
    return targets.length || others.length ? { log: value.log, targets, ...(others.length ? { others } : {}) } : null;
  } catch {
    return null;
  }
}

let current: StoredTargets | null | undefined;
const listeners = new Set<() => void>();
const snapshot = () => current === undefined ? current = storedTargets() : current;
const subscribe = (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; };

export function setCaseTargets(log: string, targets: readonly TargetSetting[]): void {
  const before = snapshot(), others = [...before && before.log !== log && anySet(before.targets) ? [{ log: before.log, targets: before.targets }] : [], ...before?.others ?? []].filter((other) => other.log !== log).slice(0, OTHER_LOGS);
  current = { log, targets, ...(others.length ? { others } : {}) };
  writeStored(TARGET_KEY, JSON.stringify(current));
  for (const listener of listeners) listener();
}

/** Forgets the targets read so far (tests start each case from storage). */
export function resetCaseTargets(): void { current = undefined; }

/** A log opened to be compared with the one before it is held to the same targets. */
export function carryCaseTargets(from: string, to: string): void {
  const targets = caseTargetsOf(from);
  if (targets.some((target) => target.span || caseTarget(target, null))) setCaseTargets(to, targets);
}

/** Round LM-C109: the targets with their steps by the names they have now (`follow`: a step's names after a rename; one that has several keeps its old one). */
export function followTargets(targets: readonly TargetSetting[], follow: (name: string) => readonly string[]): readonly TargetSetting[] {
  const one = (name: string) => { const found = name ? follow(name) : []; return found.length === 1 ? found[0] : name; };
  const next = targets.map((target): TargetSetting => target.span ? { ...target, span: [one(target.span[0]), one(target.span[1])] } : target.step ? { ...target, step: one(target.step) } : target);
  return JSON.stringify(next) === JSON.stringify(targets) ? targets : next;
}

const targetsIn = (kept: StoredTargets | null, log: string) => {
  const targets = kept?.log === log ? kept.targets : kept?.others?.find((other) => other.log === log)?.targets;
  return targets?.length ? targets : undefined;
};
/** Round LM-C73: the targets set on `log`, for a file of its analysis. */
export const caseTargetsOf = (log: string): readonly TargetSetting[] => { const targets = targetsIn(snapshot(), log); return targets && anySet(targets) ? targets : []; };

/** The targets set on `log` (the first is the whole case's, perhaps empty), and their setter, the same in every view. */
export function useCaseTargets(log: string): [readonly TargetSetting[], (next: readonly TargetSetting[]) => void] {
  const kept = useSyncExternalStore(subscribe, snapshot, snapshot);
  return [targetsIn(kept, log) ?? NO_TARGETS, (next) => setCaseTargets(log, next)];
}

/** Adds a target for the time between two steps, unless there is one already (or too many); round LM-C118: `limit`, where it is known. */
export function withSpanTarget(targets: readonly TargetSetting[], from: string, to: string, limit: TimeLimit = { amount: "", unit: "hours" }): readonly TargetSetting[] {
  if (targets.length >= MOST_TARGETS || targets.some(({ span }) => span?.[0] === from && span[1] === to)) return targets;
  return [...targets, { ...limit, span: [from, to] }];
}

/** Round LM-C70: adds a target by a date the cases have, for `step` (null: their end). */
export const withDueTarget = (targets: readonly TargetSetting[], due: string, step: string | null): readonly TargetSetting[] =>
  targets.length >= MOST_TARGETS ? targets : [...targets, { amount: "", unit: "days", due, ...(step === null ? {} : { step }) }];

/** The amount typed ("5", "1.5", "1,5"), or null for none or one that is no time. */
export function targetAmount(text: string): number | null {
  const plain = text.trim().replace(/^(\d+),(\d{1,2})$/, "$1.$2");
  if (!/^(?:\d+\.?\d*|\.\d+)$/.test(plain)) return null;
  const amount = Number(plain);
  return amount > 0 && Number.isFinite(amount) ? amount : null;
}

type DayHours = Pick<WorkingSchedule, "dayHours"> | null;

/** A time as typed, in seconds; a day is a working day while working hours are counted. */
export function limitOf({ amount: text, unit }: TimeLimit, schedule: DayHours): { seconds: number; words: string } | null {
  const amount = targetAmount(text);
  if (amount === null) return null;
  const size = unit === "seconds" ? 1 : unit === "minutes" ? 60 : unit === "hours" ? 3600 : 3600 * (schedule ? schedule.dayHours : 24);
  return { seconds: amount * size, words: `${amount.toLocaleString("en-US", { maximumFractionDigits: unit === "seconds" ? 3 : 2 })} ${schedule ? "working " : ""}${amount === 1 ? unit.slice(0, -1) : unit}` };
}

/** The name of a column from its id ("event:Priority"). */
export const columnLabel = (id: string) => id.slice(id.indexOf(":") + 1);

/** A target in effect, or null for one without a time (or steps). */
export function caseTarget(setting: TargetSetting, schedule: DayHours, id = "0"): CaseTarget | null {
  const { span = null, by, own, due, step } = setting;
  if (due !== undefined) return { id, seconds: null, allWords: null, span: null, by: null, due: { id: due, label: columnLabel(due), step: step || null }, words: columnLabel(due) };
  if (span && (!span[0] || !span[1])) return null;
  const all = limitOf(setting, schedule), ownLimits = by && own ? Object.entries(own).flatMap(([value, limit]) => { const read = limitOf(limit, schedule); return read ? [[value, read] as const] : []; }) : [];
  if (!all && !ownLimits.length) return null;
  const limits = [...ownLimits.map(([, limit]) => limit), ...(all ? [all] : [])].sort((a, b) => a.seconds - b.seconds), least = limits[0], most = limits[limits.length - 1];
  return {
    id, seconds: all?.seconds ?? null, allWords: all?.words ?? null, span,
    by: ownLimits.length ? { id: by!, label: columnLabel(by!), own: new Map(ownLimits.map(([value, { seconds }]) => [value, seconds])), words: new Map(ownLimits.map(([value, { words }]) => [value, words])) } : null,
    words: least.seconds === most.seconds ? least.words : `${least.words} to ${most.words}`,
  };
}

/** All of a log's targets in effect. */
export const caseTargets = (settings: readonly TargetSetting[], schedule: DayHours): CaseTarget[] =>
  settings.map((setting, index) => caseTarget(setting, schedule, String(index))).filter((target): target is CaseTarget => target !== null);

/** Round LM-C175: a date called "Decide before" or "Reply by" in quotes: "by their “Decide before”". */
const dueName = (label: string) => /(?:^|\W)(?:by|for|before|until|till|bis|le|del?|senast|senest)$/i.test(label) ? `“${label}”` : label;
/** What a case does ("finish", "get from “Open” to “Reply”", "get to “Ship”"), and in what time ("within the target of 5 days", "by their Due date"). */
export const targetDoes = ({ span, due }: CaseTarget) => span ? `get from “${span[0]}” to “${span[1]}”` : due?.step ? `get to “${due.step}”` : "finish";
export const targetGoal = ({ by, due, words }: CaseTarget) => due ? `by their ${dueName(due.label)}` : by ? `within the target for their ${by.label} (${words})` : `within the target of ${words}`;
/** In a line: "within 5 days", "“Open” to “Reply” within 4 hours", "in time by Priority", "“Ship” by Due date"; and as a column heads it. */
export function targetInLine({ span, by, due, words }: CaseTarget): string {
  if (due) return `${due.step ? `“${due.step}” ` : ""}by ${due.label}`;
  const within = by ? `in time by ${by.label}` : `within ${words}`;
  return span ? `“${span[0]}” to “${span[1]}” ${within}` : within;
}
export function targetHead(target: CaseTarget): string { const line = targetInLine(target); return line.charAt(0).toUpperCase() + line.slice(1); }
/** As a column of the cases that miss it is headed, and one of the share that keeps it. */
export const targetLateHead = (target: CaseTarget) => target.due ? target.due.step ? `“${target.due.step}” after ${dueName(target.due.label)}` : `After ${dueName(target.due.label)}`
  : target.by ? `${target.span ? `“${target.span[0]}” to “${target.span[1]}” late` : "Late"} by ${target.by.label}` : target.span ? `Late: ${targetHead(target)}` : `Over ${target.words}`;
export const targetShareHead = (target: CaseTarget) => `Share ${targetInLine(target)}`;
/** What it holds ("The whole case", "“Open” to “Reply”", "“Ship”"), and to what ("5 days", "by Priority", "by Due date"), as a table lists it. */
export const targetHolds = ({ span, due }: CaseTarget) => span ? `“${span[0]}” to “${span[1]}”` : due?.step ? `“${due.step}”` : "The whole case";
export const targetLimit = ({ by, due, words }: CaseTarget) => by ? `by ${by.label}` : due ? `by ${dueName(due.label)}` : words;
/** The cases that keep it or miss it, in words. */
export function targetCasesWords({ span, by, due, words }: CaseTarget, met: boolean): string {
  if (due) return `cases that ${met ? "keep" : "miss"} their ${due.label}${due.step ? ` with “${due.step}”` : ""}`;
  const between = span ? ` from “${span[0]}” to “${span[1]}”` : "";
  if (by) return `cases that ${met ? "keep" : "miss"} the target${between} for their ${by.label}`;
  return met ? span ? `cases that get${between} within ${words}` : `cases that finish within ${words}` : `cases that take over ${words}${between}`;
}

/** Cases that kept the target and that missed it; the others are still running, or have no time. */
export interface TargetCount { met: number; missed: number; /** Round LM-C166: only cases that get to the end are counted, as many leave off on the way. */ ended?: true; /** Round QD: and cases as likely to be in the group keep it as often. */ alike?: true; }

/** What became of a case: it kept the target, missed it, is still running within it, or the target is not for it. */
export const RUNNING = 1, STOPPED = 2;
export const MET = 1, MISSED = 0, OPEN = -1, NOT_FOR = -2;

export interface TargetResult {
  target: CaseTarget;
  /** MET, MISSED, OPEN or NOT_FOR for each case of the table. */
  met: Int8Array;
  /** The time each took (seconds; so far, for a case still running past its target), NaN without one. Of a target by a date: how long after it (0 for those in time). */
  took: Float64Array;
  /** Round LM-C71: 1 for a case late without having got there yet (its time so far). */
  waits: Uint8Array;
  /** Round LM-C166: the target is for the cases that get to the end: one that leaves off early did not finish in time. */
  ended?: true;
  /** Of a target by a date: seconds of the calendar from the date to when the case got there, less than 0 for those early. */
  margin?: Float64Array;
}

// A thousandth of a second is lost in the sum of a case's working hours.
const over = (seconds: number, limit: number) => seconds > limit + 0.001;

/**
 * Round LM-C322: the cases a column says were given up ("Status: Fallen through"): what they never came to is not late. Of a law firm's sales that fell
 * through, each was "late" for the completion there will never be: "With Status “Fallen through” 100% are late".
 */
function givenUpOf(columns: CaseColumns | undefined): ((index: number) => boolean) | null {
  const told = [...columns?.values() ?? []].flatMap(({ label, values, of }) => {
    if (!namedOutcome(label)) return [];
    const over = values.map(isGivenUp);
    return over.includes(true) ? [{ over, of }] : [];
  });
  return told.length ? (index) => told.some(({ over, of }) => of[index] !== NO_VALUE && over[of[index]]) : null;
}

/**
 * How each case of `table` does against each target. `running` (runningCaseSlices) marks the cases still running, and
 * `logEnds` says when each case's log ends: that of the cases up to `until` (two logs in one table end at two times).
 * Round QX: `known`: of logs held against each other, up to when each case is known (ms). One that has not had the time of the target is then not
 * counted for it: of the cases begun in an export's last week those over in time are there, and those that will be late are not late yet.
 */
export function* targetResultSlices(table: FlatCases, targets: readonly CaseTarget[], measure: (start: number, end: number) => number, running: Uint8Array,
  logEnds: readonly { until: number; end: number }[] = [{ until: table.ids.length, end: flatSpan(table)?.[1] ?? NaN }], known?: (index: number) => number): Slices<TargetResult[]> {
  const { offsets, steps, ends, starts, names } = table, size = table.ids.length;
  const results: TargetResult[] = [], whole = targets.some(({ span, due }) => !span && !due?.step), leavers = whole ? yield* leaverSlices(table, running) : null;
  // Round LM-C211: an order delivered within the hour was in time, whenever its customer rates it.
  const asked = whole ? yield* askedAfterOf(table) : null, isAfter = (index: number, step: number) => asked !== null && asked.endsAt[index] >= 0 && asked.asked.includes(step), gaveUp = targets.some(({ span, due }) => span || due) ? givenUpOf(table.columns) : null;
  for (const target of targets) {
    const met = new Int8Array(size).fill(NOT_FOR), took = new Float64Array(size).fill(NaN), waits = new Uint8Array(size);
    if (target.due) { const margin = new Float64Array(size).fill(NaN); yield* dueSlices(table, target.due, { met, took, waits, margin }, measure, running, logEnds, isAfter, gaveUp); results.push(finished({ target, met, took, waits, margin })); continue; }
    const column = target.by ? table.columns?.get(target.by.id) : undefined, own = column?.values.map((value) => target.by!.own.get(value) ?? target.seconds);
    const from = target.span ? names.indexOf(target.span[0]) : -1, to = target.span ? names.indexOf(target.span[1]) : -1;
    let log = 0;
    yield* inChunks(size, (lower, upper) => {
      for (let index = lower; index < upper; index++) {
        while (index >= logEnds[log].until && log < logEnds.length - 1) log++;
        const place = column ? column.of[index] : NO_VALUE, limit = place === NO_VALUE ? target.seconds : own![place];
        if (limit === null) continue;
        let first = Infinity, last = -Infinity;
        if (target.span) {
          // As the filter "Time from one step to another": the first time at `from`, then the first at `to` from then on.
          for (let at = offsets[index]; at < offsets[index + 1]; at++) if (steps[at] === from && ends[at] < first) first = ends[at];
          if (first === Infinity) continue;
          let reached = Infinity;
          for (let at = offsets[index]; at < offsets[index + 1]; at++) if (steps[at] === to && ends[at] >= first && ends[at] < reached) reached = ends[at];
          if (reached === Infinity) {
            // Not there yet: late once the time is up, however long it waits by now. A case that ended without it is held to nothing.
            if (!running[index] || gaveUp?.(index)) continue;
            const waited = measure(first, logEnds[log].end);
            if (over(waited, limit)) { met[index] = MISSED; took[index] = waited; waits[index] = 1; } else met[index] = OPEN;
            continue;
          }
          last = reached;
        } else {
          for (let at = offsets[index]; at < offsets[index + 1]; at++) {
            const end = ends[at];
            if (Number.isNaN(end) || isAfter(index, steps[at])) continue;
            const start = starts && starts[at] <= end ? starts[at] : end;
            if (start < first) first = start;
            if (end > last) last = end;
          }
          if (first > last) continue;
        }
        const seconds = last > first ? measure(first, last) : 0;
        met[index] = over(seconds, limit) ? MISSED : running[index] === RUNNING && !target.span ? OPEN : MET;
        took[index] = seconds;
        if (known && met[index] === MET && measure(first, known(index)) < limit) met[index] = OPEN;
        if (met[index] === MISSED && running[index] === RUNNING && !target.span) waits[index] = 1;
      }
    });
    results.push(finished({ target, met, took, waits }));
  }
  return results;

  function finished(result: TargetResult): TargetResult {
    if (!leavers || result.target.span || result.target.due?.step) return result;
    leavers.left.forEach((left, index) => { if (left) { result.met[index] = NOT_FOR; result.took[index] = NaN; result.waits[index] = 0; if (result.margin) result.margin[index] = NaN; } });
    return { ...result, ended: true };
  }
}

/** Of the cases this many steps on average, for one with a single step not to have run its course. */
const SOME_STEPS = 1.5;
/**
 * Round LM-C286: the cases whose only step is told at the time something was planned for: a visit that was cancelled, or missed, has no other one
 * (csv-milestones.ts). Each was over by its "Planned end", so 35% of an agency's visits seemed to be, where it is 23% of those that were made.
 */
function onlyPlannedOf({ offsets, ends, ids, dates }: FlatCases): ((index: number) => boolean) | null {
  const all = [...dates?.values() ?? []];
  if (!all.length || ends.length < SOME_STEPS * ids.length) return null;
  return (index) => { const time = ends[offsets[index]]; return offsets[index + 1] - offsets[index] === 1 && all.some(({ at, days }) => days ? at[index] >= time && at[index] - time < 86_400_000 : at[index] === time); };
}

/** Round LM-C70: the same for a target by each case's date: against its last step, or the last time it reached the target's. */
function* dueSlices(table: FlatCases, due: NonNullable<CaseTarget["due"]>, { met, took, waits: waiting, margin }: Required<Omit<TargetResult, "target" | "ended">>, measure: (start: number, end: number) => number, running: Uint8Array,
  logEnds: readonly { until: number; end: number }[], isAfter: (index: number, step: number) => boolean, gaveUp: ((index: number) => boolean) | null): Slices<void> {
  const { offsets, steps, ends } = table, dates = table.dates?.get(due.id)?.at, wanted = due.step === null ? -1 : table.names.indexOf(due.step);
  if (!dates || (due.step !== null && wanted < 0)) return;
  const neverCame = wanted < 0 ? onlyPlannedOf(table) : null;
  let log = 0;
  yield* inChunks(met.length, (lower, upper) => {
    for (let index = lower; index < upper; index++) {
      while (index >= logEnds[log].until && log < logEnds.length - 1) log++;
      const date = dates[index];
      if (Number.isNaN(date) || neverCame?.(index)) continue;
      let reached = -Infinity;
      for (let at = offsets[index]; at < offsets[index + 1]; at++) if ((wanted < 0 ? !isAfter(index, steps[at]) : steps[at] === wanted) && ends[at] > reached) reached = ends[at];
      // Not there yet: late once the date has passed. A case that stopped long ago is done when all of it counts, and never got to a step.
      // Round LM-C360: an invoice reminded of after its day is not paid by that: "37 of them are not over", where 31 more had got a reminder since.
      const waits = wanted < 0 ? running[index] === RUNNING && (reached <= date || !gaveUp?.(index)) : reached === -Infinity;
      if (waits && (!running[index] || gaveUp?.(index))) continue;
      if (waits) { reached = logEnds[log].end; if (reached <= date) { met[index] = OPEN; continue; } waiting[index] = 1; }
      if (reached === -Infinity) continue;
      met[index] = reached > date ? MISSED : MET;
      took[index] = reached > date ? measure(date, reached) : 0;
      margin[index] = (reached - date) / 1000;
    }
  });
}

/** Of a target by a date: how late half of its late cases are at most (seconds), NaN without any. */
export function targetLateness({ target, met, took }: TargetResult): number {
  if (!target.due) return NaN;
  const late = took.filter((_, index) => met[index] === MISSED).sort();
  return late.length ? late[Math.ceil(0.5 * late.length) - 1] : NaN;
}

/** Round LM-C288: the places of the cases that missed it, for them to be kept where their number is told. */
export const missedPlaces = ({ met }: Pick<TargetResult, "met">): Int32Array => Int32Array.from(met.keys()).filter((index) => met[index] === MISSED);
/** How many cases (of those `holds` names) kept and missed a target. */
export function countTarget({ met, ended }: Pick<TargetResult, "met" | "ended">, holds?: (index: number) => boolean): TargetCount {
  const kept: TargetCount = { met: 0, missed: 0, ...(ended ? { ended } : {}) };
  for (let index = 0; index < met.length; index++) {
    if (holds && !holds(index)) continue;
    if (met[index] === MET) kept.met++; else if (met[index] === MISSED) kept.missed++;
  }
  return kept;
}

/** Of a target with times by a column: each value with its time, how many of its cases kept it and how long half of them took. */
export interface TargetValueRow { value: string; words: string; kept: TargetCount; median: number; }

export function targetByValue({ target, met, took }: TargetResult, columns: CaseColumns | undefined): TargetValueRow[] {
  const column = target.by && columns?.get(target.by.id);
  if (!column) return [];
  const rows = [...column.values.map((value) => ({ value, words: target.by!.words.get(value) ?? target.allWords })), { value: `No ${column.label}`, words: target.allWords }];
  const kept = rows.map(() => ({ met: 0, missed: 0 })), times: number[][] = rows.map(() => []);
  for (let index = 0; index < met.length; index++) {
    if (met[index] !== MET && met[index] !== MISSED) continue;
    const row = column.of[index] === NO_VALUE ? rows.length - 1 : column.of[index];
    if (met[index] === MET) kept[row].met++; else kept[row].missed++;
    times[row].push(took[index]);
  }
  return rows.flatMap(({ value, words }, row) => {
    if (words === null || !times[row].length) return [];
    const sorted = ascending(times[row]);
    return [{ value, words, kept: kept[row], median: sorted[Math.ceil(0.5 * sorted.length) - 1] }];
  });
}

/**
 * 1 for each case probably still running when its log ends (`end`, ms; null: the table's last time): its last step is
 * one most cases go on from, and it came less than that step's usual wait before the end; or it has not ended (open-steps.ts). Round LM-C69: 2 (STOPPED) where
 * it came longer before the end: such a case goes on no more, or waits far longer than others do (round LM-C159: than those of
 * its kind do, see usual-waits.ts).
 */
export function* runningCaseSlices(table: FlatCases, end: number | null = null): Slices<Uint8Array> { return (yield* markedOf(table, end)).running; }
/** Round LM-C252: those of them that wait for a step nobody has done since, longer than usual, though they have not stopped. */
export function* stalledCasesOf(table: FlatCases, end: number | null = null): Slices<ReadonlySet<number>> { return (yield* markedOf(table, end)).stalled; }

/**
 * Round PE: what the cases' states go by, kept by when the steps ended: the log as opened is held for its filtered views
 * as a table of its own with the same steps (KeepWholeCases.tsx), and all was worked out again for it after the first filter.
 */
const statesBy = ({ steps, offsets, starts, names, columns }: FlatCases, end: number | undefined) => [steps, offsets, starts, names, columns, end, shownEndMarks(), shownStillOpen()];
// Round NA: worked out once for the views that ask for it.
const markedOf = (table: FlatCases, end: number | null) => markRunningOf(table.ends, statesBy(table, end ?? flatSpan(table)?.[1]), () => onceThere(casesOfTable(table) ?? table, () => markRunning(table, end)));
const markRunningOf = sharedSlices<{ running: Uint8Array; stalled: ReadonlySet<number> }>();

function* markRunning(table: FlatCases, end: number | null = null): Slices<{ running: Uint8Array; stalled: ReadonlySet<number> }> {
  const { lastStep, lastTime, ending, withStep, usual, waits, logEnd } = yield* lastStepsOf(table, end), size = lastStep.length, count = ending.length, running = new Uint8Array(size), within = new Float64Array(count).fill(NaN);
  if (allComplete()) return { running, stalled: new Set() };
  // Round LM-C357: all of a list of open cases are running, and those longer at a step than others needed are what such a list is opened for. (Where hardly any go on, what comes next is not in it, nor how long that takes.)
  const open = onlyOpen();
  for (let step = 0; step < count; step++) {
    if (!ending[step] || usual[step] || !waits[step].length) continue;
    within[step] = usualWait(waits[step]);
    yield;
  }
  const stopped: { index: number; step: number; waited: number }[] = [], stalled = new Set<number>();
  for (let index = 0; index < size; index++) {
    const step = lastStep[index], waited = logEnd - lastTime[index];
    if (step < 0 || Number.isNaN(within[step])) continue;
    running[index] = waited <= within[step] ? RUNNING : STOPPED;
  }
  // Round LM-C207: a machine not worth repairing is over once it is handed back, though the others are paid after that.
  const { offsets, steps, names } = table, over = withTurnedDown(yield* otherEndSlices({ cases: size, names, length: (index) => offsets[index + 1] - offsets[index], step: (index, at) => steps[offsets[index] + at] }, lastStep, ending, withStep, usual, (index) => running[index] === STOPPED, function* () { return table.columns; }), table.turned);
  for (let index = 0; index < size; index++) if (over?.[index]) running[index] = 0; else if (running[index] === STOPPED) stopped.push({ index, step: lastStep[index], waited: logEnd - lastTime[index] });
  // Round LM-C187: and those whose last step has started and not ended, whether cases usually end there or not.
  const unended = yield* unendedSlices(table, logEnd);
  if (open) {
    const waiting = new Set<number>(), still = yield* stillUsualSlices(table, stopped, waiting);
    for (const { index } of stopped) if (!still.has(index) || waiting.has(index)) stalled.add(index);
    return { running: running.fill(RUNNING), stalled };
  }
  // Round LM-C281: how many stopped at a step counts here (`waitLongerSlices`): the same ones as open-cases.ts asks of.
  for (const index of yield* stillUsualSlices(table, unended ? stopped.filter((item) => !unended[item.index]) : stopped, stalled)) running[index] = RUNNING;
  if (unended) for (let index = 0; index < size; index++) if (unended[index]) running[index] = RUNNING;
  return { running, stalled };
}

/** A step is known to be gone on from once this many cases did. */
const WENT_ON = 5;

/**
 * Round LM-C124: how likely each case that is over goes on after all, 0 to 1. Three in ten customers have a service visit
 * a hundred days after "Handed over": of those handed over last month none had one yet, and "since September cases take 29
 * days less" was told of a process in which nothing had changed. A case that stopped at a step cases may end with is held
 * against how many of those that stood there long ago went on from it, and how many of those had done so by now.
 */
export function* laterCaseSlices(table: FlatCases, end: number | null = null): Slices<Float32Array> { return (yield* laterPartSlices(table, end)).later; }
/** Round LM-C189: the same with how likely each goes on from the step it ended with alone (`goOn`), without the cases the file does not have. */
export function laterPartSlices(table: FlatCases, end: number | null = null): Slices<{ later: Float32Array; goOn: Float32Array }> {
  // Round NA: worked out once for the views that ask for it.
  return weighLaterOf(table.ends, statesBy(table, end ?? flatSpan(table)?.[1]), () => onceThere(casesOfTable(table) ?? table, () => weighLater(table, end)));
}
const weighLaterOf = sharedSlices<{ later: Float32Array; goOn: Float32Array }>();

/** Round PC: which cases still run and how likely each goes on, for another thread (sent-table.ts). */
export interface SentStates { end: number; marked: { running: Uint8Array; stalled: ReadonlySet<number> }; weighed: { later: Float32Array; goOn: Float32Array }; }
export function* statesToSend(table: FlatCases, end: number): Slices<SentStates> { return { end, marked: yield* markedOf(table, end), weighed: yield* laterPartSlices(table, end) }; }
export function takeStates(table: FlatCases, { end, marked, weighed }: SentStates): void {
  const by = statesBy(table, end);
  markRunningOf.tell(table.ends, by, marked); weighLaterOf.tell(table.ends, by, weighed);
}

function* weighLater(table: FlatCases, end: number | null = null): Slices<{ later: Float32Array; goOn: Float32Array }> {
  const { lastStep, lastTime, ending, usual, waits, logEnd } = yield* lastStepsOf(table, end), size = lastStep.length, later = new Float32Array(size), goOn = new Float32Array(size), sorted = waits.map((own, step) => usual[step] && ending[step] && own.length >= WENT_ON ? ascending(own) : null);
  yield* missingLonger(table, lastTime, logEnd, later);
  if (!sorted.some(Boolean)) return { later, goOn };
  yield;
  const settled = new Float64Array(sorted.length), longest = sorted.map((own) => own ? own[Math.min(own.length - 1, Math.floor(OPEN_WAIT_SHARE * own.length))] : NaN);
  for (let index = 0; index < size; index++) if (lastStep[index] >= 0 && logEnd - lastTime[index] > longest[lastStep[index]]) settled[lastStep[index]]++;
  for (let index = 0; index < size; index++) {
    const own = lastStep[index] >= 0 ? sorted[lastStep[index]] : null, waited = logEnd - lastTime[index];
    if (!own || waited >= own[own.length - 1]) continue;
    let low = 0, high = own.length;
    while (low < high) { const middle = low + high >> 1; if (own[middle] <= waited) low = middle + 1; else high = middle; }
    const share = own.length / (own.length + settled[lastStep[index]]), gone = low / own.length;
    goOn[index] = share * (1 - gone) / (1 - share * gone);
    later[index] = Math.max(later[index], goOn[index]);
  }
  return { later, goOn };
}

/** Cases started one after another that are looked at together; earlier ones they are held against, at least and at most. */
const STARTED_TOGETHER = 40, EARLIER_FEWEST = 10, EARLIER_MOST = 2000;
/** The slowest twentieth of cases that took this much of the time left to them, or more: it may be the log's end that kept them so short. */
const PRESSED = 0.35;
/** And this share of them, at least, is missing. */
const MISSING = 0.01;

/**
 * The same for the cases that are not there. A list of closed cases holds those of last month that closed within the
 * month, and "since July cases take 12 days less" was told of a process in which nothing had changed: whatever took
 * longer was still open, and so left out. Each case counts as likely to have gone on as earlier ones took longer than
 * the time from its start to the log's end, where the slowest cases started beside it come near that end.
 */
function* missingLonger(table: FlatCases, lastTime: Float64Array, logEnd: number, later: Float32Array): Slices<void> {
  const { offsets, starts, ends } = table, size = lastTime.length, first = new Float64Array(size).fill(NaN);
  yield* inChunks(size, (from, to) => { for (let index = from; index < to; index++) for (let at = offsets[index]; at < offsets[index + 1]; at++) {
    const moment = starts && starts[at] <= ends[at] ? starts[at] : ends[at];
    if (!Number.isNaN(moment) && !(first[index] <= moment)) first[index] = moment;
  } });
  const timed = numbersOf(Int32Array, size, (_, index) => index).filter((index) => !Number.isNaN(first[index]) && lastTime[index] >= first[index]), order = numbersOf(Int32Array, orderOf(numbersOf(Float64Array, timed, (index) => first[index])), (place) => timed[place]);
  const together = Math.max(3 * EARLIER_FEWEST, Math.ceil(order.length / STARTED_TOGETHER));
  // A log often starts with a few cases over a long time: fewer are looked at together there.
  for (let from = EARLIER_FEWEST, until; from < order.length; from = until) {
    yield;
    until = from + Math.min(from, together);
    const own = order.subarray(from, until), every = Math.max(1, from / EARLIER_MOST), earlier = new Float64Array(Math.floor(from / every));
    for (let place = 0; place < earlier.length; place++) { const index = order[Math.floor(place * every)]; earlier[place] = lastTime[index] - first[index]; }
    inOrder(earlier);
    const near = numbersOf(Float64Array, own, (index) => logEnd > first[index] ? (lastTime[index] - first[index]) / (logEnd - first[index]) : 1).sort();
    if (near[Math.ceil(0.95 * near.length) - 1] < PRESSED) continue;
    const shares = numbersOf(Float64Array, own, (index) => {
      let low = 0, high = earlier.length;
      while (low < high) { const middle = low + high >> 1; if (earlier[middle] <= logEnd - first[index]) low = middle + 1; else high = middle; }
      return 1 - low / earlier.length;
    });
    if (shares.reduce((sum, share) => sum + share, 0) >= MISSING * own.length) shares.forEach((share, place) => { later[own[place]] = share; });
  }
}

/** The step each case stopped at and when, whether cases usually end there, and how long those waited that went on from it. */
function* lastStepsOf(table: FlatCases, end: number | null) {
  const { offsets, steps, ends, names } = table, size = table.ids.length, count = names.length;
  const withStep = new Int32Array(count), ending = new Int32Array(count), seen = new Int32Array(count).fill(-1);
  const waits: number[][] = Array.from({ length: count }, () => []);
  const lastStep = new Int32Array(size).fill(-1), lastTime = new Float64Array(size).fill(NaN);
  let logEnd = end ?? -Infinity, each = NaN;
  yield* inChunks(size, (from, to) => {
    for (let index = from; index < to; index++) {
      let before = -1, last = -1, done = 0;
      for (let at = offsets[index]; at < offsets[index + 1]; at++) {
        const step = steps[at];
        if (seen[step] !== index) { seen[step] = index; withStep[step]++; }
        if (Number.isNaN(ends[at])) continue;
        done++;
        if (before >= 0 && ends[at] >= ends[before]) waits[steps[before]].push(ends[at] - ends[before]);
        if (last < 0 || ends[at] >= ends[last]) last = at;
        before = at;
      }
      each = Number.isNaN(each) || each === done ? done : -1;
      if (last < 0) continue;
      lastStep[index] = steps[last]; lastTime[index] = ends[last]; ending[steps[last]]++;
      if (ends[last] > logEnd) logEnd = ends[last];
    }
  });
  // Round LM-C107: a case with a late entry after its end is over.
  yield* lateEntrySlices({ cases: size, names, length: (index) => offsets[index + 1] - offsets[index], step: (index, at) => steps[offsets[index] + at] }, lastStep, ending, withStep);
  // Round LM-C278: a policy whose last premium was collected a month ago is not over.
  const usual = withoutLasting(names, overSteps(names, ending, withStep, each >= 0 && size > 1), ending, waits, (tell) => lastStep.forEach((step, index) => { if (step >= 0) tell(step, lastTime[index]); }), [flatSpan(table)?.[0] ?? NaN, logEnd]);
  return { lastStep, lastTime, ending, withStep, usual, waits, logEnd };
}

/** Round LM-C69: for a workbook's list of cases, how each did against the targets. */
export const targetColumns = (ids: readonly string[], results: readonly TargetResult[]): TargetColumn[] =>
  results.flatMap(({ target, met, margin }): TargetColumn[] => [
    { header: targetHead(target), of: new Map(ids.map((id, index) => [id, met[index] === MET ? "yes" : met[index] === MISSED ? "no" : met[index] === OPEN ? "still running" : ""])) },
    // Round LM-C71: and by how much, as a number to sort and average by.
    ...(margin && target.due ? [{ header: `Hours ${target.due.step ? `“${target.due.step}” is ` : ""}after ${target.due.label} (less than 0: before)`, kind: "hours" as const, of: new Map(ids.flatMap((id, index): [string, number][] => Number.isNaN(margin[index]) ? [] : [[id, margin[index] / 3600]])) }] : []),
  ]);

/** A column of a workbook's list of cases, by case id. */
export interface TargetColumn { header: string; kind?: "hours"; of: ReadonlyMap<string, string | number>; }
