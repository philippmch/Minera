// The diagrams of one analysis, laid out on demand. Laying out the process map,
// process tree and workflow nets of a large model blocks the page, so none is
// built when the analysis loads: each is built the first time a view (or an
// export drawn from that view) asks for it, then kept for that analysis. A new analysis (a
// new log, a re-mine, or the display fonts arriving) gets a new ModelLayouts,
// which drops every layout of the previous one.

import { ACROSS_GAP, computeLayout, GAP_Y, type Fold, type GraphLayout } from "./layout";
import type { MapAcross } from "./map-direction";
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
   * Round LM-C247: `across`: from left to right, in a map this wide (map-direction.ts).
   */
  processMap(shown?: ReadonlySet<string>, activities?: number, across?: MapAcross): GraphLayout;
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
  processMap: (data: MineraExport, hidden?: ReadonlySet<number>, across?: MapAcross, turned?: boolean) => GraphLayout;
  tree: (root: NonNullable<MineraExport["process_tree"]>, data: MineraExport) => TreeLayout;
  net: (net: PetriNetModel, data: MineraExport) => PetriLayout;
}

/** Between two rows of a map drawn closer, room for one path's number (`GAP_Y` of layout.ts otherwise). */
const CLOSE_GAP = 36;
/** The scale up to which a map opens whole (readableViewBox), and how much of the window is the map's (.map-wrap in styles.css), without the line below it. */
const OPENS_WHOLE = 1.35, mapRoom = (larger = 1): number => typeof window === "undefined" || !window.innerHeight ? Infinity : (Math.min(0.78 * window.innerHeight, 760) - 26) * OPENS_WHOLE * larger;
/** Round LM-C257: a map from top to bottom may be this much smaller again for its end to be in sight: eleven steps of an invoice opened on the first six. */
const FOR_ITS_END = 1.12;

/**
 * Round LM-C172: a map a little too long for the window is drawn in closer rows, as close as it takes to open with all
 * its steps: on a laptop a process of eight steps opened on its first four, the end of it out of sight.
 */
export function mapInRoom(data: MineraExport, hidden?: ReadonlySet<number>, room = mapRoom(FOR_ITS_END), build: typeof computeLayout = computeLayout): GraphLayout {
  const wide = build(data, hidden);
  // Closer rows save less than half of the height.
  if (wide.fit.h <= room || wide.fit.h > 2 * room) return wide;
  const close = build(data, hidden, CLOSE_GAP);
  if (close.fit.h > room) return wide;
  const rows = (wide.fit.h - close.fit.h) / (GAP_Y - CLOSE_GAP), gap = Math.floor(CLOSE_GAP + (room - close.fit.h) / rows);
  return gap > CLOSE_GAP ? build(data, hidden, gap) : close;
}

/** Into how many lines a map from left to right is folded on the screen, and how many paths may lead from one to the next. */
const SCREEN_FOLD: Omit<Fold, "wider"> = { lines: 5, bundle: 8 };
/** The scale up to which a map in several lines opens whole: a little smaller than others, as its lines are followed from one end to the other. Round LM-C257: any map, as a little less would cut off its outermost steps and paths. */
export const FOLDED_WHOLE = 1.65;
/** How much narrower than the window's a map's lines are asked to be where it cannot be read whole in them: it is dragged down then. */
const TALLER = 0.6;
/**
 * Round LM-C247: the map in the direction asked for: from top to bottom, or from left to right in a map `across` px wide. One too long
 * to open whole goes on in further lines where it does then; else it opens on its start, to be dragged along.
 */
export function mapInDirection(data: MineraExport, hidden: ReadonlySet<number> | undefined, across: MapAcross, height = mapRoom()): GraphLayout {
  if (across === null) return mapInRoom(data, hidden);
  if (typeof across === "object") return mapAsItFits(data, hidden, across.free, false, height);
  const width = across * OPENS_WHOLE, fits = ({ fit }: GraphLayout, larger = 1) => fit.w <= width * larger && fit.h <= height * larger, straight = computeLayout(data, hidden, ACROSS_GAP, true);
  if (fits(straight) || !Number.isFinite(height)) return straight;
  const folded = computeLayout(data, hidden, ACROSS_GAP, { ...SCREEN_FOLD, wider: width / height });
  if (folded.folded && fits(folded, FOLDED_WHOLE / OPENS_WHOLE)) return folded;
  // Round LM-C248: eleven steps of a building permit lay in one line, six of them out of sight and two thirds of the window empty. In lines
  // that fit its width more of them are seen, and the others are below.
  const tall = computeLayout(data, hidden, ACROSS_GAP, { ...SCREEN_FOLD, wider: TALLER * width / height });
  return tall.folded && tall.fit.w <= width && height / tall.fit.h > width / straight.fit.w ? tall : straight;
}

/** Steps up to which a map is tried in both directions: one of more is read in parts whichever way it runs. */
const BOTH_WAYS = 40;
/**
 * Round LM-C264: where nobody chose a direction, a map from top to bottom that opens on its first steps runs from left to right in several
 * lines if all of it can be read that way: fifteen steps of an enrolment opened on five of them on a laptop, with empty space on both sides.
 * `turned`: it already does, and goes on so while its steps and paths are made more or fewer.
 */
function mapAsItFits(data: MineraExport, hidden: ReadonlySet<number> | undefined, width: number, turned: boolean, height = mapRoom()): GraphLayout {
  const whole = ({ fit }: GraphLayout, larger: number) => fit.h <= height * larger && fit.w <= width * FOLDED_WHOLE, down = turned ? null : mapInRoom(data, hidden, height * FOR_ITS_END);
  if (down && (!Number.isFinite(height) || whole(down, FOR_ITS_END) || down.nodes.length > BOTH_WAYS)) return down;
  const across = mapInDirection(data, hidden, width, height);
  return whole(across, FOLDED_WHOLE / OPENS_WHOLE) ? across : down ?? mapInRoom(data, hidden, height * FOR_ITS_END);
}

const BUILDERS: LayoutBuilders = { processMap: (data, hidden, across = null, turned = false) => across !== null && typeof across === "object" ? mapAsItFits(data, hidden, across.free, turned) : mapInDirection(data, hidden, across), tree: computeTreeLayout, net: computePetriLayout };

function netModel(data: MineraExport, net: ModelNet): PetriNetModel | null {
  switch (net) {
    case "alpha": return data.petri_net ?? null;
    case "inductive": return data.inductive_petri_net ?? null;
    case "heuristic": return data.heuristic_petri_net ?? null;
    case "powl": return data.powl_petri_net ?? null;
  }
}

export function modelLayouts(data: MineraExport, builders: LayoutBuilders = BUILDERS): ModelLayouts {
  let processMap: GraphLayout | undefined, turned = false;
  // The maps of the last few path selections (the slider moves back and forth).
  const partial = new Map<string, GraphLayout>();
  let tree: TreeLayout | null | undefined;
  const nets = new Map<ModelNet, PetriLayout | null>();
  return {
    processMap: (shown, activities = 100, across = null) => {
      if (!shown && activities >= 100 && across === null) return (processMap ??= builders.processMap(data));
      const free = typeof across === "object" && across !== null, key = `${free ? `free ${across.free}` : across ?? "down"}|${activities}|${shown ? [...shown].sort().join(" ") : "*"}`;
      let layout = partial.get(key);
      if (!layout) {
        const projected = activitiesAtDetail(data, activities);
        layout = builders.processMap(shown ? withPaths(projected.data, shown) : projected.data, projected.hidden, across, turned);
        if (free) turned ||= Boolean(layout.across);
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
