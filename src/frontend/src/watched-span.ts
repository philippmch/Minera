// Round LM-C355: how long the cases shown were watched, where a filter keeps a time frame.
//
// "Mar 2025" on the Filters panel cut the cases at the month's edges, and each of them was then held against the end of
// the whole log in December: it had stopped in March and not gone on for nine months. So "In short" called 164 cases
// stopped early, and told "since the week of 24 Mar cases take 6.3 days less" of a process in which nothing had changed:
// the later a case began, the more of it lay in April. The same rows opened as a file of their own were read rightly,
// as the file ends with March. Cases that lie wholly in a time frame, or ended in it, are as the file of them would be:
// whatever takes longer is not among them.

import type { FilterOptions } from "./api";
import { parseInstant } from "./log-clock";

export type Span = readonly [number, number];

/** The log's first and last time (ms) as the cases that `filters` keep know it. */
export function watchedSpan(span: Span | null | undefined, filters: Pick<FilterOptions, "timeFrom" | "timeTo" | "timeMode"> | null | undefined): Span | null | undefined {
  const mode = filters?.timeMode ?? "events";
  if (!span || !filters || !filters.timeFrom && !filters.timeTo || mode === "traces_starting" || mode === "traces_intersecting") return span;
  // Of cases that ended in it the time before is seen as well.
  const from = filters.timeFrom && mode !== "traces_completing" ? parseInstant(filters.timeFrom) : null, to = filters.timeTo ? parseInstant(filters.timeTo) : null;
  const first = Math.max(span[0], from ?? -Infinity), last = Math.min(span[1], to ?? Infinity);
  return first < last && (first > span[0] || last < span[1]) ? [first, last] : span;
}

/** Since when (ms) the cases must have been going on that `filters` keep, where they also keep cases begun before then: of those only the ones that took long are there. Null for all others. */
export function keptFrom(filters: Pick<FilterOptions, "timeFrom" | "timeMode"> | null | undefined): number | null {
  const from = filters?.timeFrom && (filters.timeMode === "traces_completing" || filters.timeMode === "traces_intersecting") ? parseInstant(filters.timeFrom) : NaN;
  return from === null || Number.isNaN(from) ? null : from;
}

let shown: number | null = null;
/** Says so of the log on the screen, before anything is worked out from its cases: carried-over.ts goes by it. */
export function showKeptFrom(from: number | null): void { shown = from; }
export const shownKeptFrom = (): number | null => shown;
