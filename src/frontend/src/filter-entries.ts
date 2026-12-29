// Round LM-C298: Back takes off the filter set last.
//
// Keep on a value, look, press Back: the view before came up with the filter still on it, or the page asked whether to close the log. Every
// change of the filters is a page of its own in the browser's history now, as in a shop, and each page there knows the filters it was seen with.
import { sameOptions, type AppliedOptions } from "./filter-parts";

/** What stands in `history.state.filters`. */
export interface FilterEntry {
  /** The file and how it was read: another log's filters are nothing to this one. */
  log: string;
  applied?: AppliedOptions;
  /** Lists of thousands of cases are kept here and not in the browser's history, where every step to another view would copy them. */
  large?: number;
  /** The entry before it is the same view without this change. */
  changed?: true;
  /** Written while the filters were still being applied. */
  asked?: true;
}

const LARGEST = 20_000;
const large: AppliedOptions[] = [];
/** So many large ones are kept: the older pages of the history then keep the filters that are shown. */
const MOST = 50;

export function filterEntry(log: string, applied: AppliedOptions, how: Pick<FilterEntry, "changed" | "asked"> = {}): FilterEntry {
  const set = Object.fromEntries(Object.entries(applied).filter(([, value]) => value !== undefined)) as AppliedOptions;
  if (JSON.stringify(set).length <= LARGEST) return { log, applied: set, ...how };
  let at = large.lastIndexOf(applied);
  if (at < 0) { at = large.push(applied) - 1; if (at >= MOST) delete large[at - MOST]; }
  return { log, large: at, ...how };
}

export function entryOf(state: unknown): FilterEntry | null {
  const entry = state && typeof state === "object" ? (state as { filters?: unknown }).filters : null;
  return entry && typeof entry === "object" && typeof (entry as FilterEntry).log === "string" ? entry as FilterEntry : null;
}

/** The filters a page of the history was seen with, if it is one of this log and they are still known. */
export function filtersAt(state: unknown, log: string): AppliedOptions | null {
  const entry = entryOf(state);
  return !entry || entry.log !== log ? null : entry.applied ?? (entry.large === undefined ? null : large[entry.large] ?? null);
}

/** What to do with the page's entry once `applied` are the filters shown; `changed`: they are others than when it was last asked. */
export function entryStep(state: unknown, log: string, applied: AppliedOptions, changed: boolean): "stay" | "replace" | "push" {
  const entry = entryOf(state), known = filtersAt(state, log);
  if (known && !entry!.asked && sameOptions(known, applied)) return "stay";
  return changed && entry && entry.log === log && !entry.asked ? "push" : "replace";
}
