// The diagrams of one analysis, laid out on demand. Laying out the process map,
// process tree and workflow nets of a large model blocks the page, so none is
// built when the analysis loads: each is built the first time a view (or an
// export drawn from that view) asks for it, then kept for that analysis. A new analysis (a
// new log, a re-mine, or the display fonts arriving) gets a new ModelLayouts,
// which drops every layout of the previous one.

import { computeLayout, GAP_Y, type GraphLayout } from "./layout";
import { activitiesAtDetail, withPaths } from "./process-map-detail";
import { computePetriLayout, type PetriLayout } from "./petri-layout";
import { computeTreeLayout, type TreeLayout } from "./tree-layout";
import type { MineraExport, PetriNetModel } from "./types";

/** The workflow nets an analysis may carry, by the miner they belong to. */
export type ModelNet = "alpha" | "inductive" | "heuristic" | "powl";

export interface ModelLayouts {
  /**
   * The directly-follows process map: every path, or only the paths in `shown` (edgeKey keys, see process-map-detail;
   * pass none for all), of the map with the most frequent `activities` percent of the activities (activitiesAtDetail).
   */
  processMap(shown?: ReadonlySet<string>, activities?: number): GraphLayout;
  /** Whether the analysis carries a process tree (without laying it out). */
  hasTree(): boolean;
  /** The inductive miner's process tree, or null when the analysis has none. */
  tree(): TreeLayout | null;
  /** Whether the analysis carries that miner's workflow net (without laying it out). */
  hasNet(net: ModelNet): boolean;
  /** That miner's workflow net, or null when the analysis has none. */
  net(net: ModelNet): PetriLayout | null;
}

/** The layout functions; tests pass counting stand-ins. */
export interface LayoutBuilders {
  processMap: (data: MineraExport, hidden?: ReadonlySet<number>) => GraphLayout;
  tree: (root: NonNullable<MineraExport["process_tree"]>, data: MineraExport) => TreeLayout;
  net: (net: PetriNetModel, data: MineraExport) => PetriLayout;
}

/** Between two rows of a map drawn closer, room for one path's number (`GAP_Y` of layout.ts otherwise). */
const CLOSE_GAP = 36;
/** The scale up to which a map opens whole (readableViewBox), and how much of the window is the map's (.map-wrap in styles.css), without the line below it. */
const OPENS_WHOLE = 1.35, mapRoom = (): number => typeof window === "undefined" || !window.innerHeight ? Infinity : (Math.min(0.78 * window.innerHeight, 760) - 26) * OPENS_WHOLE;

/**
 * Round LM-C172: a map a little too long for the window is drawn in closer rows, as close as it takes to open with all
 * its steps: on a laptop a process of eight steps opened on its first four, the end of it out of sight.
 */
export function mapInRoom(data: MineraExport, hidden?: ReadonlySet<number>, room = mapRoom(), build: typeof computeLayout = computeLayout): GraphLayout {
  const wide = build(data, hidden);
  // Closer rows save less than half of the height.
  if (wide.fit.h <= room || wide.fit.h > 2 * room) return wide;
  const close = build(data, hidden, CLOSE_GAP);
  if (close.fit.h > room) return wide;
  const rows = (wide.fit.h - close.fit.h) / (GAP_Y - CLOSE_GAP), gap = Math.floor(CLOSE_GAP + (room - close.fit.h) / rows);
  return gap > CLOSE_GAP ? build(data, hidden, gap) : close;
}

const BUILDERS: LayoutBuilders = { processMap: (data, hidden) => mapInRoom(data, hidden), tree: computeTreeLayout, net: computePetriLayout };

function netModel(data: MineraExport, net: ModelNet): PetriNetModel | null {
  switch (net) {
    case "alpha": return data.petri_net ?? null;
    case "inductive": return data.inductive_petri_net ?? null;
    case "heuristic": return data.heuristic_petri_net ?? null;
    case "powl": return data.powl_petri_net ?? null;
  }
}

export function modelLayouts(data: MineraExport, builders: LayoutBuilders = BUILDERS): ModelLayouts {
  let processMap: GraphLayout | undefined;
  // The maps of the last few path selections (the slider moves back and forth).
  const partial = new Map<string, GraphLayout>();
  let tree: TreeLayout | null | undefined;
  const nets = new Map<ModelNet, PetriLayout | null>();
  return {
    processMap: (shown, activities = 100) => {
      if (!shown && activities >= 100) return (processMap ??= builders.processMap(data));
      const key = `${activities}|${shown ? [...shown].sort().join(" ") : "*"}`;
      let layout = partial.get(key);
      if (!layout) {
        const projected = activitiesAtDetail(data, activities);
        layout = builders.processMap(shown ? withPaths(projected.data, shown) : projected.data, projected.hidden);
        if (partial.size >= 8) partial.delete(partial.keys().next().value as string);
        partial.set(key, layout);
      }
      return layout;
    },
    hasTree: () => Boolean(data.process_tree),
    tree: () => {
      if (tree === undefined) tree = data.process_tree ? builders.tree(data.process_tree, data) : null;
      return tree;
    },
    hasNet: (net) => netModel(data, net) !== null,
    net: (net) => {
      if (!nets.has(net)) {
        const model = netModel(data, net);
        nets.set(net, model ? builders.net(model, data) : null);
      }
      return nets.get(net) ?? null;
    },
  };
}
