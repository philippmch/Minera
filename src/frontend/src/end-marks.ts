// Round LM-C118: steps that are an end as well.
//
// A return is over once the money is back; that some items go into stock again afterwards does not make the others
// unfinished. Read from the log alone, a step most cases go on from is no end, and 44% of the returns "stopped early".
// Whether a case is over there only its people know, so they can say it: the step counts as an end wherever cases are
// told as finished, still running or stopped. Kept by the log's name, as targets and rules are.
import { useSyncExternalStore } from "react";
import { readStored, writeStored } from "./storage";

const KEY = "minera.endSteps", OTHER_LOGS = 20, NONE: readonly string[] = [];
interface Stored { log: string; steps: readonly string[]; }
let current: readonly Stored[] | undefined;
/** The log on the screen: its marks hold for all that is worked out from its cases, and for those compared with them. */
let shown = "";
const listeners = new Set<() => void>();

/** Stored steps, without what cannot be read. */
export const readEndMarks = (value: unknown): readonly string[] => { const steps = Array.isArray(value) ? value.filter((step): step is string => typeof step === "string" && step !== "") : []; return steps.length ? [...new Set(steps)] : NONE; };

function snapshot(): readonly Stored[] {
  if (current) return current;
  try {
    const value = JSON.parse(readStored(KEY) ?? "[]") as unknown;
    current = (Array.isArray(value) ? value as Partial<Stored>[] : []).flatMap((item) => { const steps = readEndMarks(item?.steps); return typeof item?.log === "string" && steps.length ? [{ log: item.log, steps }] : []; });
  } catch { current = []; }
  return current;
}
const subscribe = (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; };

export const endMarksOf = (log: string): readonly string[] => snapshot().find((other) => other.log === log)?.steps ?? NONE;
export function setEndMarks(log: string, steps: readonly string[]): void {
  current = [...(steps.length ? [{ log, steps }] : []), ...snapshot().filter((other) => other.log !== log)].slice(0, OTHER_LOGS);
  writeStored(KEY, JSON.stringify(current));
  for (const listener of listeners) listener();
}
/** Forgets the marks read so far (tests start each case from storage). */
export function resetEndMarks(): void { current = undefined; shown = ""; }
/** The next export of a process, or a log set beside this one, ends at the same steps. */
export function carryEndMarks(from: string, to: string): void { if (endMarksOf(from).length && !endMarksOf(to).length) setEndMarks(to, endMarksOf(from)); }
/** The marks with their steps by the names they have now (see followRules). */
export function followEndMarks(steps: readonly string[], follow: (name: string) => readonly string[]): readonly string[] {
  const next = readEndMarks(steps.map((step) => { const names = follow(step); return names.length === 1 ? names[0] : step; }));
  return next.length === steps.length && next.every((step, index) => step === steps[index]) ? steps : next;
}

/** Says which log is on the screen; before anything is worked out from its cases. */
export function showEndMarksOf(log: string): void { shown = log; }
/** The steps marked as ends in the log on the screen: the same list as long as nothing changes. */
export const shownEndMarks = (): readonly string[] => endMarksOf(shown);
export const useShownEndMarks = (): readonly string[] => useSyncExternalStore(subscribe, shownEndMarks, shownEndMarks);
export const markEnd = (step: string): void => { if (!shownEndMarks().includes(step)) setEndMarks(shown, [...shownEndMarks(), step]); };
export const unmarkEnd = (step: string): void => setEndMarks(shown, shownEndMarks().filter((other) => other !== step));

/** 1 for each step that is an end: at least half of the cases with it end there, or it was marked as one. */
export function endSteps(names: readonly string[], ending: ArrayLike<number>, withStep: ArrayLike<number>): Uint8Array {
  const marked = new Set(shownEndMarks());
  return Uint8Array.from(names, (name, step) => Number(ending[step] > 0 && (2 * ending[step] >= withStep[step] || marked.has(name))));
}
