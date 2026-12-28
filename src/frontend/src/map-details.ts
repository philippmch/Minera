// What a click on the Process map tells: for an activity, how often it
// happens and in how many cases, where cases start and end with it, how often
// it repeats and how long it takes; for a path, how often it is taken, in how
// many cases and how long the wait between the two steps is. Case counts come
// from the variants (each variant's cases), on a map with hidden activities
// from the variants as the map draws them (through the shown activities).

import { edgeKey } from "./layout";
import { END, START, type DurationStats, type MineraExport } from "./types";
import { mapVariants } from "./variant-steps";

export interface ActivityDetails {
  id: number;
  name: string;
  events: number;
  /** Cases with this activity, from the variants; null when the analysis lists no variants. */
  cases: number | null;
  /** All cases of the variants (the share's base). */
  totalCases: number;
  starts: number;
  ends: number;
  /** Cases in which it happens more than once. */
  reworkCases?: number;
  /** Service time (lifecycle start to complete), where the log records both. */
  service?: DurationStats;
}

export interface PathDetails {
  source: number;
  target: number;
  from: string;
  to: string;
  times: number;
  cases: number | null;
  totalCases: number;
  /** Waiting time between the two steps; absent on untimed logs and on paths through hidden activities. */
  wait?: DurationStats;
  /** False when the map draws this path through hidden activities: the log has no such direct step. */
  direct: boolean;
}

function variantSteps(variants: MineraExport["variants"] | undefined, hidden?: ReadonlySet<number>): Array<{steps: number[]; count: number}> {
  return (variants ?? []).map((variant) => ({
    steps: hidden?.size ? variant.activities.filter((id) => !hidden.has(id)) : variant.activities,
    count: variant.count,
  }));
}

/** Details of activity `id` on the map drawn from `data` (with `hidden` activities left off). */
export function activityDetails(data: MineraExport, id: number, hidden?: ReadonlySet<number>): ActivityDetails {
  const activity = data.activities[id];
  const variants = variantSteps(data.variants, hidden);
  const totalCases = variants.reduce((sum, variant) => sum + variant.count, 0);
  const cases = variants.length ? variants.reduce((sum, variant) => sum + (variant.steps.includes(id) ? variant.count : 0), 0) : null;
  const service = data.performance?.activities?.find((entry) => entry.activity === id)?.stats;
  return {
    id, name: activity.name, events: activity.count, cases, totalCases,
    starts: activity.start_count, ends: activity.end_count,
    ...(activity.rework_cases !== undefined ? {reworkCases: activity.rework_cases} : {}),
    ...(service && service.count > 0 ? {service} : {}),
  };
}

/**
 * Details of the path `source` -> `target` on the map drawn from `shown` (the analysis as the map draws it), with
 * `original` the analysis of the log itself: a path the original lists with the same count is a direct step.
 */
export function pathDetails(shown: MineraExport, original: MineraExport, source: number, target: number, hidden?: ReadonlySet<number>): PathDetails {
  const name = (id: number) => id === START ? "START" : id === END ? "END" : shown.activities[id]?.name ?? String(id);
  const variants = variantSteps(source === START || target === END ? shown.variants : mapVariants(shown), hidden);
  const totalCases = variants.reduce((sum, variant) => sum + variant.count, 0);
  const hasPath = (steps: readonly number[]) => {
    if (source === START) return steps[0] === target;
    if (target === END) return steps.length > 0 && steps[steps.length - 1] === source;
    for (let index = 1; index < steps.length; index += 1) if (steps[index - 1] === source && steps[index] === target) return true;
    return false;
  };
  const cases = variants.length ? variants.reduce((sum, variant) => sum + (hasPath(variant.steps) ? variant.count : 0), 0) : null;
  let times: number;
  if (source === START) times = shown.activities[target]?.start_count ?? 0;
  else if (target === END) times = shown.activities[source]?.end_count ?? 0;
  else times = shown.edges.find((edge) => edge.source === source && edge.target === target)?.count ?? 0;
  const before = source === START ? original.activities[target]?.start_count
    : target === END ? original.activities[source]?.end_count
    : original.edges.find((edge) => edge.source === source && edge.target === target)?.count;
  const direct = before === times;
  const key = edgeKey(source, target);
  const wait = direct ? original.performance?.edges.find((edge) => edgeKey(edge.source, edge.target) === key)?.stats : undefined;
  return {
    source, target, from: name(source), to: name(target), times, cases, totalCases, direct,
    ...(wait && wait.count > 0 ? {wait} : {}),
  };
}

/**
 * Round LM-C11: a wait as the bound of a "slow waits" filter, rounded the way
 * the card words it (longDuration, or workingDuration for working time with a
 * working day of `dayHours`), so "Keep cases waiting 2.3d or longer" filters
 * at 2.3 days and the form reads back "2.3 days", not 196,234 seconds.
 */
export function waitBound(seconds: number, dayHours?: number): number {
  if (!Number.isFinite(seconds) || seconds <= 0) return 0;
  const step = (size: number) => Math.round(seconds / size) * size;
  if (dayHours !== undefined && seconds >= 2 * 3600) {
    const hours = seconds / 3600;
    if (!(dayHours > 0) || hours < 2 * dayHours) return hours >= 10 ? step(3600) : step(360);
    const day = dayHours * 3600;
    return seconds / day >= 10 ? step(day) : Math.round(seconds / day * 10) / 10 * day;
  }
  if (seconds < 60) return Math.max(1, Math.round(seconds));
  if (seconds < 3600) return step(seconds < 600 ? 6 : 60);
  if (seconds < 86400) return step(seconds < 36_000 ? 360 : 3600);
  return step(8640);
}
