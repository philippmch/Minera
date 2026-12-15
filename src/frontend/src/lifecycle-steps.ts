import type { FilterOptions, MinerOptions } from "./api";
import { hasActiveFilters, hasActiveMinerOptions } from "./app-logic";

/**
 * A log that records each step as several events (schedule, start,
 * complete) counts every step up to three times on the process map and
 * draws a loop from a step to itself. `complete` is the transition that
 * keeps one event per step; `others` are the ones to drop for that.
 * Null for atomic logs and logs without a complete transition.
 */
export function lifecycleSteps(lifecycles: readonly string[]): {complete: string; others: string[]} | null {
  const complete = lifecycles.filter((name) => name.trim().toLowerCase() === "complete");
  if (complete.length !== 1) return null;
  const others = lifecycles.filter((name) => name !== complete[0]);
  return others.length ? {complete: complete[0], others} : null;
}

/** The filters that keep one event per step. */
export function oneEventPerStepFilters(lifecycles: readonly string[]): FilterOptions | null {
  const steps = lifecycleSteps(lifecycles);
  return steps ? {removeLifecycles: steps.others} : null;
}

/**
 * Where the open log stands: "offer" when every lifecycle event is shown and
 * no filter is applied, "merged" when the only applied filter drops all
 * transitions but complete, null otherwise (other filters decide).
 */
export function lifecycleStepsState(lifecycles: readonly string[], applied: (FilterOptions & MinerOptions) | null): "offer" | "merged" | null {
  const steps = lifecycleSteps(lifecycles);
  if (!steps) return null;
  if (!applied || (!hasActiveFilters(applied) && !hasActiveMinerOptions(applied))) return "offer";
  const removed = new Set(applied.removeLifecycles ?? []);
  const merged = removed.size === steps.others.length && steps.others.every((name) => removed.has(name)) && !applied.keepLifecycles?.length;
  if (!merged) return null;
  const rest: FilterOptions & MinerOptions = {...applied, removeLifecycles: undefined};
  return hasActiveFilters(rest) || hasActiveMinerOptions(rest) ? null : "merged";
}
