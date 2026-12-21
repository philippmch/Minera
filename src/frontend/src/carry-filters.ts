// Round LM-C14: the filters of the log open before, offered on the next one.
// A monthly export opened next to last month's (or a log opened again with
// other columns) started over without its filters: the reader had to set the
// same time frame, dropped activities and durations once more, field by field.
// The new log now offers "Apply the same filters", says what they are, and
// names what would match nothing in it (an activity it does not have, a time
// frame outside its dates).
import { renamedSteps } from "./step-names";
import type { FilterOptions, MinerOptions } from "./api";
import { describeFilters } from "./filter-summary";
import { parseInstant } from "./log-clock";
import { hasActiveFilters, hasActiveMinerOptions } from "./app-logic";

export interface CarriedFilters {
  /** The log the filters were applied to. */
  from: string;
  filters: FilterOptions & MinerOptions;
}

export interface CarriedFiltersOffer {
  /** The filters in words, as under the Filters bar. */
  phrases: string[];
  /** What in them this log lacks, in words ("has no activity “Cancel”"). */
  missing: string[];
  /** True when a "keep only" filter names nothing this log has (so applying them keeps no case). */
  keepsNothing: boolean;
  /**
   * When only the time frame misses this log (next month's export of the same
   * process), the other filters on their own, or null.
   */
  withoutTimeFrame: (FilterOptions & MinerOptions) | null;
}

const quoted = (values: readonly string[]) => values.map((value) => `“${value}”`).join(", ");

/**
 * What applying `carried` to a log with these activities, resources and time
 * span would mean. Names are matched exactly, as the filters match them.
 */
export function carriedFiltersOffer(carried: CarriedFilters, log: { activities: readonly string[]; resources: readonly string[]; span?: readonly [number, number] | null; dataset?: string }): CarriedFiltersOffer {
  const f = carried.filters;
  // Round LM-C43: the other filters name the steps as they read after the renames; the renames name the log's own.
  // Round LM-C44: resources the same way.
  const activities = new Set(renamedSteps(log.activities, f.renameActivities)), resources = new Set(renamedSteps(log.resources, f.renameResources));
  const unknownActivities = new Set<string>(), unknownResources = new Set<string>();
  let keepsNothing = false;
  const named = [
    ...(f.removeActivities ?? []), ...(f.keepActivities ?? []), ...(f.startActivities ?? []), ...(f.endActivities ?? []),
    f.reworkActivity, f.attributeActivity, f.betweenStart, f.betweenEnd, f.prefixActivity, f.suffixActivity, f.pathPredecessor, f.pathSuccessor,
    ...(f.keepDirectlyFollows ?? []).flatMap((pair) => pair.split(" -> ")), ...(f.keepEventuallyFollows ?? []).flatMap((pair) => pair.split(" -> ")),
    ...(f.admittedVariantLists ?? []).flat(),
    // Round LM-C55: the steps of a further condition, and the steps it is read on.
    ...(f.attributeConditions ?? []).flatMap((condition) => [...(condition.key === "concept:name" ? [...condition.keep ?? [], ...condition.remove ?? []] : []), condition.activity]),
    // Round LM-C56: the two steps of the time between them.
    f.stepSpan?.from, f.stepSpan?.to,
  ];
  if (!f.activityWithLifecycle && log.activities.length)
    for (const [from] of f.renameActivities ?? []) if (!log.activities.includes(from)) unknownActivities.add(from);
  // Steps named by status ("Approve+complete") are not the log's activity names.
  if (!f.activityWithLifecycle && log.activities.length)
    for (const name of named) if (name && !activities.has(name)) unknownActivities.add(name);
  if (log.resources.length) for (const name of [...(f.removeResources ?? []), ...(f.keepResources ?? [])]) if (!resources.has(name)) unknownResources.add(name);
  if (log.resources.length) for (const [from] of f.renameResources ?? []) if (!log.resources.includes(from)) unknownResources.add(from);
  // Round LM-C46: the resources of a handover kept or left out; a kept handover between resources the log lacks keeps nothing.
  if (log.resources.length) for (const [from, to] of [...(f.keepHandovers ?? []), ...(f.removeHandovers ?? [])]) for (const name of [from, to]) if (!resources.has(name)) unknownResources.add(name);
  if (log.resources.length && f.keepHandovers?.length && f.keepHandovers.every(([from, to]) => !resources.has(from) || !resources.has(to))) keepsNothing = true;
  // Round LM-C55: a further condition keeping only steps or resources this log lacks keeps nothing.
  for (const condition of f.attributeConditions ?? []) {
    if (condition.key === "org:resource" && log.resources.length) for (const name of [...condition.keep ?? [], ...condition.remove ?? []]) if (!resources.has(name)) unknownResources.add(name);
    if (condition.keep?.length && condition.key === "concept:name" && !f.activityWithLifecycle && log.activities.length && condition.keep.every((name) => !activities.has(name))) keepsNothing = true;
    if (condition.keep?.length && condition.key === "org:resource" && log.resources.length && condition.keep.every((name) => !resources.has(name))) keepsNothing = true;
  }
  if (!f.activityWithLifecycle && log.activities.length && f.stepSpan && !f.stepSpan.remove && (!activities.has(f.stepSpan.from) || !activities.has(f.stepSpan.to))) keepsNothing = true;
  if (!f.activityWithLifecycle && log.activities.length && f.keepActivities?.length && f.keepActivities.every((name) => !activities.has(name))) keepsNothing = true;
  if (log.resources.length && f.keepResources?.length && f.keepResources.every((name) => !resources.has(name))) keepsNothing = true;
  if (!f.activityWithLifecycle && log.activities.length && f.startActivities?.length && f.startActivitiesPositive !== false && f.startActivities.every((name) => !activities.has(name))) keepsNothing = true;
  if (!f.activityWithLifecycle && log.activities.length && f.endActivities?.length && f.endActivitiesPositive !== false && f.endActivities.every((name) => !activities.has(name))) keepsNothing = true;
  const missing: string[] = [];
  let withoutTimeFrame: (FilterOptions & MinerOptions) | null = null;
  if (unknownActivities.size) missing.push(`has no ${unknownActivities.size === 1 ? "activity" : "activities"} ${quoted([...unknownActivities])}`);
  if (unknownResources.size) missing.push(`has no ${unknownResources.size === 1 ? "resource" : "resources"} ${quoted([...unknownResources])}`);
  // Round LM-C17: cases picked by id belong to the log they were picked in.
  if ((f.keepCaseIds?.length || f.removeCaseIds?.length) && log.dataset !== undefined && carried.from && log.dataset !== carried.from)
    missing.push(`may not hold the cases picked by their id in ${carried.from}`);
  // A time frame wholly before or after this log's events keeps nothing.
  if (log.span && (f.timeFrom || f.timeTo)) {
    const from = f.timeFrom ? parseInstant(f.timeFrom) : null, to = f.timeTo ? parseInstant(f.timeTo) : null;
    const slack = 86_400_000;
    if ((from !== null && from > log.span[1] + slack) || (to !== null && to < log.span[0] - slack)) {
      const day = (time: number) => new Date(time).toISOString().slice(0, 10);
      missing.push(`has no events in that time frame (its events run from ${day(log.span[0])} to ${day(log.span[1])})`);
      const { timeFrom: _from, timeTo: _to, timeMode: _mode, ...rest } = f;
      if (!keepsNothing && (hasActiveFilters(rest) || hasActiveMinerOptions(rest))) withoutTimeFrame = rest;
      keepsNothing = true;
    }
  }
  return { phrases: describeFilters(f), missing, keepsNothing, withoutTimeFrame };
}
