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

/**
 * A log whose transitions are statuses of a step rather than its start and
 * end (BPIC 2013 incidents: "Accepted" with "In Progress", "Wait - User",
 * "Assigned"…) draws a few steps that loop to themselves. Naming each step
 * by activity and status ("Accepted+In Progress") shows the flow. True when
 * the log has two or more transitions and no single "complete" among others
 * (those logs get "Count each step once" instead).
 */
export function hasStatusSteps(lifecycles: readonly string[]): boolean {
  const named = lifecycles.filter((name) => name.trim() !== "");
  return named.length >= 2 && !lifecycleSteps(named);
}

/**
 * "offer" when the log has status steps and nothing is applied, "merged"
 * when the only applied option names steps by activity and status, null
 * otherwise (other filters decide).
 */
export function lifecycleStatusState(lifecycles: readonly string[], applied: (FilterOptions & MinerOptions) | null): "offer" | "merged" | null {
  if (!hasStatusSteps(lifecycles)) return null;
  if (!applied || (!hasActiveFilters(applied) && !hasActiveMinerOptions(applied))) return "offer";
  if (!applied.activityWithLifecycle) return null;
  const rest: FilterOptions & MinerOptions = {...applied, activityWithLifecycle: undefined};
  return hasActiveFilters(rest) || hasActiveMinerOptions(rest) ? null : "merged";
}
