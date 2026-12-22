// Round LM-C68: a promised time ("cases should finish within 5 days") and how
// many cases keep it. It took a duration filter, a look at how many cases were
// left and a sum per region or month. The target is set once, on Timing or
// Compare, and every group, every month and the report say their share.
//
// A case still running when the log ends has not missed its target yet, nor
// kept it, unless it has run longer already: such cases are not counted.
// `runningCaseSlices` tells them as open-cases.ts does, on the flat cases, so
// that it also works for a log opened earlier.

import { useSyncExternalStore } from "react";
import type { FlatCases } from "./flat-cases";
import { OPEN_WAIT_SHARE } from "./open-cases";
import { inChunks, type Slices } from "./slices";
import { readStored, writeStored } from "./storage";
import type { WorkingSchedule } from "./working-hours";

export type TargetUnit = "minutes" | "hours" | "days";
export const TARGET_UNITS: readonly TargetUnit[] = ["minutes", "hours", "days"];

/** As typed; an empty amount is no target. */
export interface TargetSetting { amount: string; unit: TargetUnit; }

export interface CaseTarget {
  seconds: number;
  /** "5 days", "5 working days". */
  words: string;
}

export const NO_TARGET: TargetSetting = { amount: "", unit: "days" };
const TARGET_KEY = "minera.caseTarget";

/** The target last set and the log it was set on: another log's cases have promises of their own. */
interface StoredTarget extends TargetSetting { log: string; }

function storedTarget(): StoredTarget | null {
  try {
    const value = JSON.parse(readStored(TARGET_KEY) ?? "null") as Partial<StoredTarget> | null;
    return value && typeof value.log === "string" && typeof value.amount === "string" && TARGET_UNITS.includes(value.unit!) ? { log: value.log, amount: value.amount, unit: value.unit! } : null;
  } catch {
    return null;
  }
}

let current: StoredTarget | null | undefined;
const listeners = new Set<() => void>();
const snapshot = () => current === undefined ? current = storedTarget() : current;
const subscribe = (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; };

export function setCaseTarget(log: string, setting: TargetSetting): void {
  current = { log, amount: setting.amount, unit: setting.unit };
  writeStored(TARGET_KEY, JSON.stringify(current));
  for (const listener of listeners) listener();
}

/** Forgets the target read so far (tests start each case from storage). */
export function resetCaseTarget(): void { current = undefined; }

/** A log opened to be compared with the one before it is held to the same target. */
export function carryCaseTarget(from: string, to: string): void {
  const kept = snapshot();
  if (kept?.log === from && kept.amount.trim()) setCaseTarget(to, kept);
}

/** The target set on `log`, and its setter, the same in every view. */
export function useCaseTarget(log: string): [TargetSetting, (next: TargetSetting) => void] {
  const kept = useSyncExternalStore(subscribe, snapshot, snapshot);
  return [kept?.log === log ? kept : NO_TARGET, (next) => setCaseTarget(log, next)];
}

/** The amount typed ("5", "1.5", "1,5"), or null for none or one that is no time. */
export function targetAmount(text: string): number | null {
  const plain = text.trim().replace(/^(\d+),(\d{1,2})$/, "$1.$2");
  if (!/^(?:\d+\.?\d*|\.\d+)$/.test(plain)) return null;
  const amount = Number(plain);
  return amount > 0 && Number.isFinite(amount) ? amount : null;
}

/** The target in effect; a day is a working day while working hours are counted. */
export function caseTarget(setting: TargetSetting, schedule: Pick<WorkingSchedule, "dayHours"> | null): CaseTarget | null {
  const amount = targetAmount(setting.amount);
  if (amount === null) return null;
  const unit = setting.unit === "minutes" ? 60 : setting.unit === "hours" ? 3600 : 3600 * (schedule ? schedule.dayHours : 24);
  const name = amount === 1 ? setting.unit.slice(0, -1) : setting.unit;
  return { seconds: amount * unit, words: `${amount.toLocaleString("en-US", { maximumFractionDigits: 2 })} ${schedule ? "working " : ""}${name}` };
}

/** Cases that kept the target and that missed it; the others are still running, or have no time. */
export interface TargetCount { met: number; missed: number; }

/** What became of a case: whether it kept the target, or null while that is open. */
export function targetMet(seconds: number, running: boolean, target: number): boolean | null {
  if (Number.isNaN(seconds)) return null;
  // A thousandth of a second is lost in the sum of a case's working hours.
  if (seconds > target + 0.001) return false;
  return running ? null : true;
}

/** Of some cases' durations, how many keep the target; `running` holds the ids of those still running. */
export function countTarget(durations: Iterable<{ caseId: string; seconds: number }>, running: Iterable<string>, target: CaseTarget): TargetCount {
  const still = new Set(running), kept = { met: 0, missed: 0 };
  for (const { caseId, seconds } of durations) {
    const met = targetMet(seconds, still.has(caseId), target.seconds);
    if (met === true) kept.met++; else if (met === false) kept.missed++;
  }
  return kept;
}

/**
 * 1 for each case probably still running when its log ends (`end`, ms; null: the table's last time): its last step is
 * one most cases go on from, and it came less than that step's usual wait before the end.
 */
export function* runningCaseSlices(table: FlatCases, end: number | null = null): Slices<Uint8Array> {
  const { offsets, steps, ends, names } = table, size = table.ids.length, count = names.length;
  const withStep = new Int32Array(count), ending = new Int32Array(count), seen = new Int32Array(count).fill(-1);
  const waits: number[][] = Array.from({ length: count }, () => []);
  const lastStep = new Int32Array(size).fill(-1), lastTime = new Float64Array(size).fill(NaN), running = new Uint8Array(size);
  let logEnd = end ?? -Infinity;
  yield* inChunks(size, (from, to) => {
    for (let index = from; index < to; index++) {
      let before = -1, last = -1;
      for (let at = offsets[index]; at < offsets[index + 1]; at++) {
        const step = steps[at];
        if (seen[step] !== index) { seen[step] = index; withStep[step]++; }
        if (Number.isNaN(ends[at])) continue;
        if (before >= 0 && ends[at] >= ends[before]) waits[steps[before]].push(ends[at] - ends[before]);
        if (last < 0 || ends[at] >= ends[last]) last = at;
        before = at;
      }
      if (last < 0) continue;
      lastStep[index] = steps[last]; lastTime[index] = ends[last]; ending[steps[last]]++;
      if (ends[last] > logEnd) logEnd = ends[last];
    }
  });
  const within = new Float64Array(count).fill(NaN);
  for (let step = 0; step < count; step++) {
    if (!ending[step] || 2 * ending[step] >= withStep[step] || !waits[step].length) continue;
    const sorted = Float64Array.from(waits[step]).sort();
    within[step] = sorted[Math.min(sorted.length - 1, Math.floor(OPEN_WAIT_SHARE * sorted.length))];
    yield;
  }
  for (let index = 0; index < size; index++) if (lastStep[index] >= 0 && logEnd - lastTime[index] <= within[lastStep[index]]) running[index] = 1;
  return running;
}
