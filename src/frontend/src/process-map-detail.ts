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
import { mapVariants, variantSteps } from "./variant-steps";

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

/** A path of fewer cases than one in so many is a trickle: the map opens without it unless it is a step's only way in or out. */
const TRICKLE = 100;

/**
 * The detail a map opens at: all of it when it has at most about two and a half paths per activity beside loops,
 * else the detail that shows about two paths per activity (never less than each activity's way in and out).
 * Round LM-C257: never the paths under 1% of the cases take: the few still running at each step drew a line from every
 * box to the end, round the whole map, and the way of nearly all cases was one line among them.
 */
export function defaultPathDetail(data: MineraExport, /** Trickles too, as on a page that has the room. */ trickles = false): number {
  // The activities on the map (an activity slider leaves some off) and start and end.
  const paths = mapPaths(data), nodes = new Set(paths.flatMap((path) => [path.source, path.target])).size;
  const crossing = paths.filter((path) => path.source !== path.target).length;
  const main = backbone(paths), kept = main.size, rest = paths.length - kept;
  if (rest <= 0) return 100;
  const taken = trickles ? 100 : Math.round(100 * ranked(paths, main).filter(({ count }) => !(count * TRICKLE < data.trace_count)).length / rest);
  if (crossing <= 2.5 * nodes) return taken;
  return Math.min(taken, Math.max(0, Math.round((2 * nodes - kept) / rest * 100)));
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
  const { steps, from, count, size: highest, cases: withStep } = variantSteps(data.variants), size = Math.max(highest, total);
  const cases = (id: number) => by === "cases" ? withStep[id] ?? 0 : 0;
  const order = data.activities.map((_, id) => id).sort((a, b) => cases(b) - cases(a) || data.activities[b].count - data.activities[a].count || a - b);
  // Round ON: a shown activity's place among them, 0 for a hidden one: the table of the edges below is as wide as what is
  // shown, not as the log (1,500 steps: 9 MB written anew for each of the 40 maps a report's page tries).
  const kept = new Int32Array(size), hidden = new Set(order.slice(keep));
  order.slice(0, keep).forEach((id, place) => { kept[id] = place + 1; });
  const starts = new Float64Array(size), ends = new Float64Array(size), edges: {source: number; target: number; count: number}[] = [];
  // Which of the edges runs from one step to another, counted from one: a table for all but a log of very many steps.
  const wide = keep + 1, known = wide <= 2048 ? new Int32Array(wide * wide) : new Map<number, number>();
  const edgeAt = (key: number) => (known instanceof Map ? known.get(key) : known[key]) ?? 0;
  // Round LM-C258: the paths by when steps started, where they have starts; what a case begins and ends with by when they ended, as on the whole map.
  const ways = mapVariants(data), own = ways === data.variants;
  if (!own) for (let variant = 0; variant < count.length; variant += 1) {
    let first = -1, last = -1;
    for (let at = from[variant]; at < from[variant + 1]; at += 1) if (kept[steps[at]]) { if (first < 0) first = steps[at]; last = steps[at]; }
    if (last >= 0) { starts[first] += count[variant]; ends[last] += count[variant]; }
  }
  const path = variantSteps(ways);
  for (let variant = 0; variant < path.count.length; variant += 1) {
    let last = -1;
    for (let at = path.from[variant]; at < path.from[variant + 1]; at += 1) {
      const id = path.steps[at];
      if (!kept[id]) continue;
      if (last < 0) { if (own) starts[id] += path.count[variant]; } else {
        const key = kept[last] * wide + kept[id], edge = edgeAt(key);
        if (edge) edges[edge - 1].count += path.count[variant];
        else {
          edges.push({source: last, target: id, count: path.count[variant]});
          if (known instanceof Map) known.set(key, edges.length); else known[key] = edges.length;
        }
      }
      last = id;
    }
    if (own && last >= 0) ends[last] += path.count[variant];
  }
  const before = new Map(data.edges.map((edge) => [edgeKey(edge.source, edge.target), edge.count]));
  return {
    data: {
      ...data,
      activities: data.activities.map((activity, id) => ({...activity, start_count: starts[id], end_count: ends[id]})),
      edges,
      ...(data.performance ? {performance: {...data.performance, edges: data.performance.edges.filter((edge) => {
        const shown = kept[edge.source] && kept[edge.target] ? edgeAt(kept[edge.source] * wide + kept[edge.target]) : 0;
        return shown > 0 && edges[shown - 1].count === before.get(edgeKey(edge.source, edge.target));
      })}} : {}),
    },
    hidden, shown: keep, total,
  };
}

/** Up to this many steps a map is opened with all of them: it can be seen whole. */
const FEW_ACTIVITIES = 15;
/** A step in fewer than one of so many cases is a rare one, by how often it is done; and so much of the log the rare ones may hold together. */
const RARE = 20, RARE_EVENTS = 0.1;
/** At least so many steps stay on the map, and for fewer than so many rare ones none is left off. */
const LEAST_KEPT = 5, LEAST_RARE = 4;

/**
 * The share of the activities a map opens with: all of them up to 100, above that the 50 most frequent ones.
 * Round OG: a column of remarks taken for the step made a map of 2,000 boxes nobody can read, and the page stood still
 * for 26 seconds. Round ON: nobody read the 300 boxes it opened with after that either. The slider still goes to all.
 * Round LM-C257: and without the rare steps where there are many: a town's permits have six steps every case goes through and 21
 * that 1 to 4% do, and the map opened on ten boxes of 27, most of them rare ones, with the way of nearly all cases out of sight.
 */
export function defaultActivityDetail(data: MineraExport): number {
  const total = data.activities.length;
  if (total > 100) return 5_000 / total;
  if (total <= FEW_ACTIVITIES) return 100;
  const rare = data.activities.filter(({ count }) => count * RARE < data.trace_count), kept = total - rare.length;
  const events = rare.reduce((sum, { count }) => sum + count, 0);
  return rare.length < LEAST_RARE || kept < LEAST_KEPT || events > RARE_EVENTS * data.event_count ? 100 : 100 * kept / total;
}

/** What is said beside a map that opened without some of the steps, and whether all of them can be asked for at once; null where it opened with all. */
export function rareStepsNote(data: MineraExport, { hidden, total }: ActivityDetail): { text: string; all: boolean } | null {
  if (!hidden.size) return null;
  const rare = [...hidden].every((id) => data.activities[id].count * RARE < data.trace_count);
  return { text: `${hidden.size.toLocaleString("en-US")} ${rare ? `rare steps are left off, each in under ${100 / RARE}% of the cases.` : "steps done less often are left off."}`, all: total <= 100 };
}

/** From here on (variants) the walks over them are worth shortening. */
const MANY_VARIANTS = 5_000;

/**
 * Round ON: the log's variants through the `most` steps most cases have, those that are the same without the others
 * taken together: what `activitiesAtDetail` by cases and the layout find for that many steps or fewer comes from them as
 * well. A page's map is tried with one step fewer until it fits, and each try walked through 87,000 variants of the log.
 */
export function withCommonVariants(data: MineraExport, most: number): MineraExport {
  if (data.variants.length < MANY_VARIANTS) return data;
  const { size, cases } = variantSteps(data.variants), shown = new Uint16Array(Math.max(size, data.activities.length));
  data.activities.map((_, id) => id)
    .sort((a, b) => (cases[b] ?? 0) - (cases[a] ?? 0) || data.activities[b].count - data.activities[a].count || a - b)
    .slice(0, most).forEach((id, place) => { shown[id] = place + 1; });
  const joined = (variants: MineraExport["variants"]): MineraExport["variants"] => {
    const { steps, from, count } = variantSteps(variants), merged = new Map<string, MineraExport["variants"][number]>();
    for (let variant = 0; variant < count.length; variant += 1) {
      const activities: number[] = [];
      let key = "";
      for (let at = from[variant]; at < from[variant + 1]; at += 1) {
        const id = steps[at];
        if (shown[id]) { activities.push(id); key += String.fromCharCode(shown[id]); }
      }
      if (!key) continue;
      const same = merged.get(key);
      if (same) same.count += count[variant];
      else merged.set(key, { ...variants[variant], activities, count: count[variant] });
    }
    return [...merged.values()];
  };
  // Round OP: nor are the paths of the other steps asked for: 730,000 of them were put in a table for each try.
  const among = <Edge extends { source: number; target: number }>(edges: readonly Edge[]) => edges.filter(({ source, target }) => shown[source] > 0 && shown[target] > 0);
  return { ...data, variants: joined(data.variants), ...(data.path_variants ? { path_variants: joined(data.path_variants) } : {}), edges: among(data.edges), ...(data.performance ? { performance: { ...data.performance, edges: among(data.performance.edges) } } : {}) };
}

/** A picked variant's steps as the map draws its cases: through the shown activities only. */
export function variantStepsOnMap(steps: readonly number[], hidden?: ReadonlySet<number>): number[] {
  return hidden?.size ? steps.filter((id) => !hidden.has(id)) : [...steps];
}
