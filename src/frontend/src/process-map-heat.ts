/** How the process map's performance mode colours and labels its edges. */
export interface HeatEdge { key: string; count: number; duration?: number; }
export interface EdgeHeat { /** 0 (fastest fifth of the visible waits) to 4 (slowest fifth). */ bucket: number; label: boolean; }

/** Most edge labels the performance view prints when the map is too dense to label every edge. */
export const HEAT_LABELS = 12;

/**
 * Buckets each visible edge's mean wait by rank (so one extreme wait does not wash
 * every other edge grey) and labels all edges on a small map, or on a dense one
 * the edges where cases spend the most time in total (count × mean wait).
 */
export function edgeHeat(edges: readonly HeatEdge[], labelAll: boolean): Map<string, EdgeHeat> {
  const timed = edges.filter(edge => edge.duration !== undefined && Number.isFinite(edge.duration));
  const sorted = [...timed].sort((a, b) => a.duration! - b.duration!);
  const rank = new Map<string, number>();
  sorted.forEach((edge, index) => rank.set(edge.key, sorted.length > 1 ? index / (sorted.length - 1) : 1));
  const heaviest = new Set([...timed].sort((a, b) => b.count * b.duration! - a.count * a.duration!).slice(0, HEAT_LABELS).map(edge => edge.key));
  const heat = new Map<string, EdgeHeat>();
  for (const edge of edges) {
    const position = rank.get(edge.key);
    heat.set(edge.key, { bucket: position === undefined ? -1 : Math.min(4, Math.floor(position * 5)), label: labelAll || heaviest.has(edge.key) });
  }
  return heat;
}
