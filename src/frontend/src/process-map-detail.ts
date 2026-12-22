// How much of the directly-follows graph the Process map draws. A real log's
// map has several paths per activity (Sepsis: 16 activities, 135 paths), and
// drawing all of them at once is a tangle. Like the path slider of Disco or
// Celonis, the map keeps each activity's busiest way in and busiest way out
// (so every activity stays on a route from start to end) and adds the other
// paths most frequent first: at 0% only those, at 100% every path. A small
// map opens whole; a larger one opens at the detail that shows about two
// paths per activity, and the map is laid out from the paths it shows.

import { edgeKey } from "./layout";
import { END, START, type MineraExport } from "./types";

interface PathEdge {source: number; target: number; count: number}

/** Every path of the map, the start and end paths included. */
function mapPaths(data: MineraExport): PathEdge[] {
  const paths: PathEdge[] = data.edges.map(({source, target, count}) => ({source, target, count}));
  data.activities.forEach((activity, id) => {
    if (activity.start_count > 0) paths.push({source: START, target: id, count: activity.start_count});
    if (activity.end_count > 0) paths.push({source: id, target: END, count: activity.end_count});
  });
  return paths;
}

/** Each activity's busiest path in and busiest path out (loops on itself left out; the first listed wins a tie). */
function backbone(paths: readonly PathEdge[]): Set<string> {
  const into = new Map<number, PathEdge>(), out = new Map<number, PathEdge>();
  for (const path of paths) {
    if (path.source === path.target) continue;
    if (path.target !== END && (into.get(path.target)?.count ?? -1) < path.count) into.set(path.target, path);
    if (path.source !== START && (out.get(path.source)?.count ?? -1) < path.count) out.set(path.source, path);
  }
  return new Set([...into.values(), ...out.values()].map((path) => edgeKey(path.source, path.target)));
}

/** The other paths, most frequent first (ties in the order the analysis lists them). */
function ranked(paths: readonly PathEdge[], kept: ReadonlySet<string>): PathEdge[] {
  return paths.filter((path) => !kept.has(edgeKey(path.source, path.target))).sort((a, b) => b.count - a.count);
}

export interface PathDetail {
  /** Keys (edgeKey) of the paths drawn. */
  shown: Set<string>;
  /** How many paths the map has in all. */
  total: number;
}

/** The paths drawn at `percent` (0 to 100) detail, plus any in `extra` (a picked variant's route). */
export function pathsAtDetail(data: MineraExport, percent: number, extra?: ReadonlySet<string>): PathDetail {
  const paths = mapPaths(data), shown = backbone(paths), rest = ranked(paths, shown);
  const count = Math.round(rest.length * Math.min(100, Math.max(0, percent)) / 100);
  for (const path of rest.slice(0, count)) shown.add(edgeKey(path.source, path.target));
  const all = new Set(paths.map((path) => edgeKey(path.source, path.target)));
  for (const key of extra ?? []) if (all.has(key)) shown.add(key);
  return {shown, total: paths.length};
}

/**
 * The detail a map opens at: all of it when it has at most about two and a half paths per activity beside loops,
 * else the detail that shows about two paths per activity (never less than each activity's way in and out).
 */
export function defaultPathDetail(data: MineraExport): number {
  // The activities on the map (an activity slider leaves some off) and start and end.
  const paths = mapPaths(data), nodes = new Set(paths.flatMap((path) => [path.source, path.target])).size;
  const crossing = paths.filter((path) => path.source !== path.target).length;
  if (crossing <= 2.5 * nodes) return 100;
  const kept = backbone(paths).size, rest = paths.length - kept;
  if (rest <= 0) return 100;
  return Math.min(100, Math.max(0, Math.round((2 * nodes - kept) / rest * 100)));
}

/** The analysis with only the shown paths, for laying out the map from them (activities and their counts unchanged). */
export function withPaths(data: MineraExport, shown: ReadonlySet<string>): MineraExport {
  return {
    ...data,
    edges: data.edges.filter((edge) => shown.has(edgeKey(edge.source, edge.target))),
    activities: data.activities.map((activity, id) => ({
      ...activity,
      start_count: shown.has(edgeKey(START, id)) ? activity.start_count : 0,
      end_count: shown.has(edgeKey(id, END)) ? activity.end_count : 0,
    })),
  };
}

export interface ActivityDetail {
  /** The analysis as the map draws it: the paths between the shown activities, through the hidden ones. */
  data: MineraExport;
  /** Activities left off the map. */
  hidden: Set<number>;
  shown: number;
  total: number;
}

/**
 * The map with only the most frequent activities, `percent` (0 to 100) of them and at least two: each variant runs
 * through the shown activities only, so a case that passed a hidden step goes straight from the step before it to
 * the one after (as Disco's activity slider draws it). A path whose count changed loses its waiting time, which was
 * measured between those two steps only. Round LM-C93: `by` cases, the activities most cases have: by events, one that
 * is done over and over in some cases goes before the step every case ends with.
 */
export function activitiesAtDetail(data: MineraExport, percent: number, by: "events" | "cases" = "events"): ActivityDetail {
  const total = data.activities.length;
  const keep = Math.max(Math.min(total, 2), Math.round(total * Math.min(100, Math.max(0, percent)) / 100));
  if (keep >= total) return {data, hidden: new Set(), shown: total, total};
  const cases = data.activities.map(() => 0);
  if (by === "cases") for (const variant of data.variants) for (const id of new Set(variant.activities)) cases[id] += variant.count;
  const order = data.activities.map((_, id) => id).sort((a, b) => cases[b] - cases[a] || data.activities[b].count - data.activities[a].count || a - b);
  const kept = new Set(order.slice(0, keep)), hidden = new Set(order.slice(keep));
  const starts = new Map<number, number>(), ends = new Map<number, number>(), edges = new Map<string, {source: number; target: number; count: number}>();
  const add = (map: Map<number, number>, id: number, count: number) => map.set(id, (map.get(id) ?? 0) + count);
  for (const variant of data.variants) {
    const steps = variant.activities.filter((id) => kept.has(id));
    if (!steps.length) continue;
    add(starts, steps[0], variant.count);
    add(ends, steps[steps.length - 1], variant.count);
    for (let index = 1; index < steps.length; index += 1) {
      const key = edgeKey(steps[index - 1], steps[index]), edge = edges.get(key);
      if (edge) edge.count += variant.count;
      else edges.set(key, {source: steps[index - 1], target: steps[index], count: variant.count});
    }
  }
  const before = new Map(data.edges.map((edge) => [edgeKey(edge.source, edge.target), edge.count]));
  const projected = [...edges.values()];
  return {
    data: {
      ...data,
      activities: data.activities.map((activity, id) => ({...activity, start_count: starts.get(id) ?? 0, end_count: ends.get(id) ?? 0})),
      edges: projected,
      ...(data.performance ? {performance: {...data.performance, edges: data.performance.edges.filter((edge) => {
        const key = edgeKey(edge.source, edge.target);
        return edges.has(key) && edges.get(key)!.count === before.get(key);
      })}} : {}),
    },
    hidden, shown: keep, total,
  };
}

/** A picked variant's steps as the map draws its cases: through the shown activities only. */
export function variantStepsOnMap(steps: readonly number[], hidden?: ReadonlySet<number>): number[] {
  return hidden?.size ? steps.filter((id) => !hidden.has(id)) : [...steps];
}
