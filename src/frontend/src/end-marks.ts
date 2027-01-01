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
/** Round LM-C358: the same for a log set beside this one: what was said of all cases of this file is not so of that one. */
export function carryEndSteps(from: string, to: string): void { const steps = endMarkSteps(endMarksOf(from)); if (steps.length && !endMarksOf(to).length) setEndMarks(to, steps); }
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
/** Round LM-C357: stands among the marks where somebody says that not all cases of a list are open (open-list.ts), whichever step they are over with. */
export const SOME_OVER = "\u0000some over";
/**
 * Round LM-C358: and here where somebody says that all of them are open. The times of a list of open orders give it away in about half of such files; of the others the page
 * went on telling how many "stop early" and "end with “Invoice received”", and nothing could be done about it.
 */
export const ALL_OPEN = "\u0000all open";
export const markAllOpen = (): void => setEndMarks(shown, [...shownEndMarks().filter((step) => step !== SOME_OVER && step !== ALL_OPEN), ALL_OPEN]);
/** The marks that are steps. */
export const endMarkSteps = (marks: readonly string[]): readonly string[] => marks.filter((step) => step !== SOME_OVER && step !== ALL_OPEN);
export const unmarkEnd = (step: string): void => setEndMarks(shown, shownEndMarks().filter((other) => other !== step));

/** 1 for each step that is an end: at least half of the cases with it end there, or it was marked as one. */
export function endSteps(names: readonly string[], ending: ArrayLike<number>, withStep: ArrayLike<number>): Uint8Array {
  const marked = new Set(shownEndMarks());
  return Uint8Array.from(names, (name, step) => Number(ending[step] > 0 && (2 * ending[step] >= withStep[step] || marked.has(name))));
}

/** Ends from which on, where they are half of the steps and none holds this part of the cases, they are only where cases happen to be last. */
const MANY_ENDS = 10, MAIN_END = 0.2;
/**
 * Round LM-C309: the steps cases are over with, for telling who stopped before them. Of bike trips, each from one station to another, "1,520 cases (36%) stop early"
 * was said, and of a company car's days "49% end with “Baldwin at Montgomery” or 28 other steps; the others leave off earlier": where all cases have as many
 * steps (`asLong`), or go from place to place with no end more usual than others, whichever step comes last is the end.
 */
export function overSteps(names: readonly string[], ending: ArrayLike<number>, withStep: ArrayLike<number>, asLong: boolean): Uint8Array {
  const usual = endSteps(names, ending, withStep);
  let ends = 0, cases = 0, most = 0;
  for (let step = 0; step < names.length; step++) { ends += usual[step]; cases += ending[step]; if (ending[step] > most) most = ending[step]; }
  return asLong || ends >= MANY_ENDS && 2 * ends >= names.length && most < MAIN_END * cases && !names.some((name) => shownEndMarks().includes(name)) ? Uint8Array.from(names, (_, step) => Number(ending[step] > 0)) : usual;
}
