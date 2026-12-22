// Round LM-C66: what is compared, kept while the log is open: picked on the
// Compare view or with "Compare" beside a value on the Event log, and read
// again by the Report.
import { useSyncExternalStore } from "react";
import { NO_CHOICE, type CompareChoice } from "./case-groups";

let current: CompareChoice = NO_CHOICE;
const listeners = new Set<() => void>();
const subscribe = (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; };
const snapshot = () => current;

export function setCompareChoice(next: CompareChoice): void {
  current = next;
  for (const listener of listeners) listener();
}

export const useCompareChoice = (): CompareChoice => useSyncExternalStore(subscribe, snapshot, snapshot);
/** What is compared now, outside a component. */
export const compareChoice = (): CompareChoice => current;
