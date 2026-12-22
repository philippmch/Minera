// Round KS: everyday tasks of Transform's "Case paths & waiting work" group.
// How cases unfold from their first step (a prefix tree with case counts,
// read from the log's variants), and which cases were waiting between two
// steps at a moment (the native open-path intervals, matched here so the
// moment can move without a new request).
import { csvBlob } from "./download";
import { clockText, UTC_CLOCK, wallToInstant, type LogClock } from "./log-clock";
import { type IntervalTreeResult, type OpenPathInterval } from "./types";

export interface PathNode {
  id: string;
  activity: string;
  depth: number;
  /** Cases whose path passes through this node. */
  cases: number;
  /** Cases whose path ends here. */
  ends: number;
  children: PathNode[];
}

export interface PathTree {
  root: PathNode;
  /** Cases the variants cover (the log's case count when the variant list is complete). */
  cases: number;
  variants: number;
  nodes: number;
}

/** The prefix tree of the variants, children by case count (most first, then name). */
export function casePathTree(data: { activities: readonly { name: string }[]; variants: readonly { activities: readonly number[]; count: number }[] }): PathTree {
  const root: PathNode = { id: "root", activity: "", depth: 0, cases: 0, ends: 0, children: [] };
  const index = new Map<PathNode, Map<string, PathNode>>();
  let nodes = 1;
  for (const variant of data.variants) {
    if (!(variant.count > 0)) continue;
    root.cases += variant.count;
    let node = root;
    for (const activity of variant.activities) {
      const name = data.activities[activity]?.name ?? String(activity);
      let children = index.get(node);
      if (!children) { children = new Map(); index.set(node, children); }
      let child = children.get(name);
      if (!child) {
        child = { id: node.id + "/" + node.children.length, activity: name, depth: node.depth + 1, cases: 0, ends: 0, children: [] };
        children.set(name, child); node.children.push(child); nodes++;
      }
      child.cases += variant.count;
      node = child;
    }
    node.ends += variant.count;
  }
  const sort = (node: PathNode) => {
    node.children.sort((a, b) => b.cases - a.cases || a.activity.localeCompare(b.activity));
    for (const child of node.children) sort(child);
  };
  sort(root);
  return { root, cases: root.cases, variants: data.variants.filter((variant) => variant.count > 0).length, nodes };
}

/** Nodes open at first: every node that holds at least `share` of all cases, down to `maxDepth`. */
export function initiallyOpen(tree: PathTree, share = 0.05, maxDepth = 30): Set<string> {
  const open = new Set<string>(["root"]);
  const walk = (node: PathNode) => {
    for (const child of node.children) {
      if (child.depth < maxDepth && child.cases >= share * tree.cases && child.children.length) { open.add(child.id); walk(child); }
    }
  };
  walk(tree.root);
  return open;
}

const pct = (part: number, whole: number) => {
  if (!whole) return "0%";
  const value = (part / whole) * 100;
  return value >= 99.95 && part < whole ? "99.9%" : value > 0 && value < 0.1 ? "<0.1%" : (value >= 10 ? Math.round(value) : Math.round(value * 10) / 10) + "%";
};
export const sharePercent = pct;

/** Plain sentences on how cases start and branch. */
export function casePathSummary(tree: PathTree): string[] {
  const { root } = tree;
  if (!root.cases) return ["The log has no cases with events."];
  const lines: string[] = [];
  const first = root.children;
  if (first.length === 1) lines.push(`All ${root.cases.toLocaleString("en-US")} cases start with ${first[0].activity}.`);
  else lines.push(`Cases start with ${first.slice(0, 3).map((node) => `${node.activity} (${pct(node.cases, root.cases)})`).join(", ")}${first.length > 3 ? ` or ${first.length - 3} other ${first.length - 3 === 1 ? "activity" : "activities"}` : ""}.`);
  // The shared beginning: follow the only (or a 90%) next step while it holds.
  const chain: string[] = [];
  let node = root;
  while (node.children.length && node.children[0].cases >= 0.9 * node.cases && chain.length < 12) { node = node.children[0]; chain.push(node.activity); }
  if (chain.length > 1) lines.push(`${node.cases === root.cases ? "Every case" : `${pct(node.cases, root.cases)} of cases`} begin${node.cases === root.cases ? "s" : ""} the same way: ${chain.join(" → ")}.`);
  const split = node.children.filter((child) => child.cases >= 0.05 * root.cases);
  if (node.children.length > 1 && split.length > 1) lines.push(`Then they split: ${split.slice(0, 4).map((child) => `${child.activity} (${pct(child.cases, node.cases)})`).join(", ")}${node.ends ? `, and ${pct(node.ends, node.cases)} end there` : ""}.`);
  lines.push(`${tree.variants.toLocaleString("en-US")} different ${tree.variants === 1 ? "path" : "paths"} in all.`);
  return lines;
}

/** The tree as CSV rows: path, step, cases through, cases ending. */
export function casePathCsv(tree: PathTree): Blob {
  const quote = (text: string) => /[",\r\n]/.test(text) ? '"' + text.replaceAll('"', '""') + '"' : text;
  const lines = ["path,step,cases,share_of_cases,cases_ending_here"];
  const walk = (node: PathNode, path: string[]) => {
    for (const child of node.children) {
      const next = [...path, child.activity];
      lines.push([quote(next.join(" → ")), child.depth, child.cases, (child.cases / tree.cases).toFixed(4), child.ends].join(","));
      walk(child, next);
    }
  };
  walk(tree.root, []);
  return csvBlob([lines.join("\r\n") + "\r\n"]);
}

// ---- waiting work ----

export interface WaitingCase { index: number; interval: OpenPathInterval; waitedSoFar: number; totalWait: number; }

/** Intervals open at `moment` (seconds), as the native point query matches them (inclusive, bounds widened by epsilon); longest waiting first. */
export function waitingAt(result: IntervalTreeResult, moment: number, epsilon = 0.00001): WaitingCase[] {
  const out: WaitingCase[] = [];
  result.intervals.forEach((interval, index) => {
    if (interval.end > interval.start && interval.start - epsilon <= moment && moment <= interval.end + epsilon)
      out.push({ index, interval, waitedSoFar: Math.max(0, moment - interval.start), totalWait: interval.end - interval.start });
  });
  return out.sort((a, b) => b.waitedSoFar - a.waitedSoFar || a.index - b.index);
}

/** Waits at a moment grouped by hand-off (finished activity → next activity), most cases first. */
export function waitingHandOffs(waiting: readonly WaitingCase[]): { from: string; to: string; cases: number }[] {
  const groups = new Map<string, { from: string; to: string; cases: number }>();
  for (const item of waiting) {
    const key = item.interval.source_activity + "\u0000" + item.interval.target_activity;
    const group = groups.get(key) ?? { from: item.interval.source_activity, to: item.interval.target_activity, cases: 0 };
    group.cases++; groups.set(key, group);
  }
  return [...groups.values()].sort((a, b) => b.cases - a.cases || a.from.localeCompare(b.from));
}

/** How many cases waited between two steps over time, sampled at `buckets` points (the most open in each bucket). */
export function waitingOverTime(result: IntervalTreeResult, buckets = 240): { min: number; max: number; points: { time: number; open: number }[]; peak: { time: number; open: number } } {
  const changes: [number, number][] = [];
  let min = Infinity, max = -Infinity;
  for (const interval of result.intervals) {
    if (!(interval.end > interval.start)) continue;
    changes.push([interval.start, 1], [interval.end, -1]);
    min = Math.min(min, interval.start); max = Math.max(max, interval.end);
  }
  if (!changes.length) return { min: 0, max: 0, points: [], peak: { time: 0, open: 0 } };
  // Ends before starts at the same instant: a wait that ends as another begins is not counted twice.
  changes.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const span = Math.max(max - min, 1), size = span / buckets;
  const points: { time: number; open: number }[] = [];
  let open = 0, next = 0, peak = { time: min, open: 0 };
  for (let i = 0; i < buckets; i++) {
    const end = i === buckets - 1 ? Infinity : min + (i + 1) * size;
    let most = open;
    while (next < changes.length && changes[next][0] < end) {
      open += changes[next][1];
      if (open > most) most = open;
      if (open > peak.open) peak = { time: changes[next][0], open };
      next++;
    }
    points.push({ time: min + (i + 0.5) * size, open: most });
  }
  return { min, max, points, peak };
}

/** A duration in seconds as a short phrase: "3 days 4 h", "2 h 5 min", "40 s". */
export function waitText(seconds: number): string {
  if (!Number.isFinite(seconds)) return "–";
  const s = Math.max(0, Math.round(seconds));
  const d = Math.floor(s / 86400), h = Math.floor((s % 86400) / 3600), m = Math.floor((s % 3600) / 60);
  if (d >= 1) return `${d} ${d === 1 ? "day" : "days"}${h ? ` ${h} h` : ""}`;
  if (h >= 1) return `${h} h${m ? ` ${m} min` : ""}`;
  if (m >= 1) return `${m} min`;
  return `${s} s`;
}

/** Epoch seconds as "2011-03-15 10:04" on the log's clock (UTC by default; round LM-C3). */
export function momentText(seconds: number, clock: LogClock = UTC_CLOCK): string {
  const time = seconds * 1000;
  return Number.isFinite(new Date(time).getTime()) ? clockText(clock, time, "minute") : String(seconds);
}
/** Epoch seconds as a datetime-local value on the log's clock, and back. */
export function momentInput(seconds: number, clock: LogClock = UTC_CLOCK): string { const time = seconds * 1000; return Number.isFinite(new Date(time).getTime()) ? clockText(clock, time, "minute").replace(" ", "T") : ""; }
export function momentFromInput(value: string, clock: LogClock = UTC_CLOCK): number | null { const wall = Date.parse(value + (value.length === 16 ? ":00Z" : "Z")); return Number.isFinite(wall) ? wallToInstant(clock, wall) / 1000 : null; }
