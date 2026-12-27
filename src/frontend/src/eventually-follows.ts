import { type ActivityStat, type EdgeStat } from "./types";

/** The eventually-follows matrix, ordered for display. */
export interface EfgMatrix {
  /** Activity ids (indexes into MineraExport.activities), most frequent first. */
  order: number[];
  /** counts[row][col]: how often order[row] eventually precedes order[col], of the rows and columns asked for. */
  counts: number[][];
  /** The largest cell, for shading; 0 when the matrix is empty. */
  max: number;
}

/**
 * Arranges the eventually-follows edges into a dense matrix over the observed
 * activities (zero-count registry entries — e.g. from an imported model — are
 * left out), sorted most-frequent-first on both axes so the busy pairs sit in
 * the top-left corner. Round OP: `most`: the counts of so many of them only; all pairs of 13,000 steps took the page 1.5 GB, those of
 * 77,000 more than it can have, and 50 are shown.
 */
export function buildEfgMatrix(
  activities: ActivityStat[],
  edges: EdgeStat[],
  most = Infinity,
): EfgMatrix {
  const order = activities
    .map((activity, id) => ({ id, count: activity.count }))
    .filter((entry) => entry.count > 0)
    .sort((a, b) => b.count - a.count)
    .map((entry) => entry.id);

  const row = new Map(order.map((id, index) => [id, index]));
  const first = order.slice(0, most), counts = first.map(() => first.map(() => 0));
  let max = 0;
  for (const edge of edges) {
    const source = row.get(edge.source);
    const target = row.get(edge.target);
    if (source === undefined || target === undefined) continue;
    if (source < first.length && target < first.length) counts[source][target] = edge.count;
    if (edge.count > max) max = edge.count;
  }
  return { order, counts, max };
}

/**
 * Activities the matrix shows at first, and adds per click. Round MO: a log of
 * 300 different steps put 90,000 cells under the process map, which held the
 * page for three seconds each time the view was opened.
 */
export const EFG_STEP = 50;

/** The activities shown: the most frequent `limit`, or all when only a few more are left. */
export function efgShown(order: readonly number[], limit: number): readonly number[] {
  return order.length <= limit + 10 ? order : order.slice(0, limit);
}
