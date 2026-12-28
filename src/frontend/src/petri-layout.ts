import { NAME_LINE_H, nameLines, type ViewBox } from "./layout";
import { oneLine } from "./display-label";
import { joinStops, placeInColumns, stopIn, type Stop } from "./column-lanes";
import { bendPath, netRows, type Bend, type NetColumn, type NetRows } from "./net-rows";
import { type PetriNetModel } from "./types";

export interface PetriPlaceLayout {
  id: number;
  kind: "source" | "sink" | "place";
  x: number;
  y: number;
  r: number;
}

export interface PetriTransitionLayout {
  id: number;
  label: string;
  /** Round LM-C147: the label as its box shows it, a long name on up to three lines. */
  lines: readonly string[];
  silent: boolean;
  /** True for activities the Alpha Miner could not place (short loops). */
  disconnected: boolean;
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface PetriArcLayout {
  key: string;
  path: string;
  transition: number;
  place: number;
  input: boolean;
  /** The arc's weight when it is not 1, else null (no label is drawn). */
  weight: string | null;
  /** Where the weight label sits: the middle of the drawn arc. */
  labelX: number;
  labelY: number;
}

/**
 * The arc objects of one transition side, each with its weight. A compact
 * side lists one occurrence per arc object (parallel arcs included) with its
 * own weight; otherwise an arc of weight w is w repeated endpoints of a place,
 * folded back here into one arc.
 */
export function petriSideArcs(
  places: readonly number[],
  weights: readonly (number | string)[] | undefined,
): { place: number; weight: string }[] {
  if (weights && weights.length === places.length && weights.length > 0)
    return places.map((place, i) => ({ place, weight: String(weights[i]) }));
  const folded: { place: number; weight: number }[] = [];
  for (const place of places) {
    const found = folded.find((arc) => arc.place === place);
    if (found) found.weight += 1;
    else folded.push({ place, weight: 1 });
  }
  return folded.map(({ place, weight }) => ({ place, weight: String(weight) }));
}

export interface PetriLayout {
  places: PetriPlaceLayout[];
  transitions: PetriTransitionLayout[];
  arcs: PetriArcLayout[];
  fit: ViewBox;
  /** Y of the divider above the unconnected lane, or null when none exist. */
  unconnectedY: number | null;
  /** Round LM-C259: goes on in further rows. */
  folded?: boolean;
  /** Round LM-C259: this net for a panel of `width` by `height` px: in rows where it is too long to be read whole in one and more of it can be read so. */
  inRoom?(width: number, height: number): PetriLayout;
}

/** The scale up to which a net opens whole (readableViewBoxAt), and one in rows: a little smaller, as with a folded map. */
const OPENS_WHOLE = 1.35;
export const ROWS_WHOLE = 1.65;

const COL_GAP = 56; // horizontal gap between the inner edges of adjacent layers
const ROW_H = 84; // vertical distance between nodes within a layer
const PLACE_R = 14;
const TRANS_H = 38;
/** The lanes laid out at most, over all arcs and columns. */
const MOST_LANES = 6000;
const PAD = 52; // around the whole net
const LANE_GAP = 88; // distance from the main net down to the unconnected lane

const measureCtx = document.createElement("canvas").getContext("2d")!;
const transFont = '600 12.5px "Familjen Grotesk", sans-serif';

function transitionBox(activity: number | null, label: string): { w: number; h: number; lines: readonly string[] } {
  if (activity === null) return { w: TRANS_H, h: TRANS_H, lines: [label] };
  measureCtx.font = transFont;
  const width = (text: string) => measureCtx.measureText(text).width, lines = nameLines(label, width);
  return { w: Math.max(72, Math.ceil(Math.max(...lines.map(width))) + 34), h: TRANS_H + (lines.length - 1) * NAME_LINE_H, lines };
}

interface ActivityLabels { activities: readonly { name: string }[]; }

function activityLabel(activity: number | null, data: ActivityLabels): string {
  return activity === null
    ? "τ"
    : oneLine(data.activities[activity]?.name ?? "?");
}

// A horizontal S-curve between two points, tangent to the layer axis at both
// ends so arcs read as a left-to-right flow.
function arcPath(x1: number, y1: number, x2: number, y2: number): string {
  const mx = (x1 + x2) / 2;
  return `M ${x1} ${y1} C ${mx} ${y1}, ${mx} ${y2}, ${x2} ${y2}`;
}

// Routes a long "skip" edge through a curved lane bottoming out near `floor`,
// well below the node band, so it clears every node it would otherwise cut
// across on a straight path. Control points are lifted so the curve actually
// reaches the lane depth at its lowest point.
function skipPath(
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  floor: number,
): string {
  const cy = (floor - 0.125 * (y1 + y2)) / 0.75;
  const c1 = x1 + (x2 - x1) * 0.16;
  const c2 = x2 - (x2 - x1) * 0.16;
  return `M ${x1} ${y1} C ${c1} ${cy}, ${c2} ${cy}, ${x2} ${y2}`;
}

/** A lane's part of a column, and the bend that comes before it where a row ends there. */
interface LanePart { from: number; to: number; y: number; bend?: Bend }

/** Through its lane in every column it passes: straight across the column, and a curve in the gap to the next where they are not level. */
function lanePath(s: { x: number; y: number }, t: { x: number; y: number }, lanes: readonly LanePart[], forward: boolean, last?: Bend): string {
  let path = `M ${s.x} ${s.y}`, at = s;
  const go = (x: number, y: number, bend: Bend | undefined) => {
    if (bend) path += bendPath(at, { x, y }, bend, forward);
    else path += at.y === y ? ` L ${x} ${y}` : ` C ${(at.x + x) / 2} ${at.y}, ${(at.x + x) / 2} ${y}, ${x} ${y}`;
    at = { x, y };
  };
  for (const { from, to, y, bend } of lanes) {
    const [near, far] = forward ? [from, to] : [to, from];
    go(near, y, bend);
    path += ` L ${far} ${y}`;
    at = { x: far, y };
  }
  if (last) return path + bendPath(at, t, last, forward);
  // A curve at the end always, for the arrowhead's direction.
  path += ` C ${(at.x + t.x) / 2} ${at.y}, ${(at.x + t.x) / 2} ${t.y}, ${t.x} ${t.y}`;
  return path;
}

// Unified node used during layering; a place or a transition keyed uniquely.
interface Node {
  key: string;
  isPlace: boolean;
  ref: number; // place id or transition index
  halfW: number;
  halfH: number;
  layer: number;
  x: number;
  y: number;
}

export function computePetriLayout(
  net: PetriNetModel,
  data: ActivityLabels,
): PetriLayout {
  const placeKey = (id: number) => `p${id}`;
  const transKey = (index: number) => `t${index}`;

  // Transitions with no arcs are short-loop activities the Alpha Miner could
  // not place; keep them out of the flow layout and show them in a lane below.
  const connected = (index: number) =>
    net.transitions[index].inputs.length > 0 ||
    net.transitions[index].outputs.length > 0;

  const nodes = new Map<string, Node>();
  for (let id = 0; id < net.place_count; id++) {
    nodes.set(placeKey(id), {
      key: placeKey(id),
      isPlace: true,
      ref: id,
      halfW: PLACE_R,
      halfH: PLACE_R,
      layer: -1,
      x: 0,
      y: 0,
    });
  }
  const boxes = new Map<number, ReturnType<typeof transitionBox>>();
  net.transitions.forEach((transition, index) => {
    if (!connected(index)) return;
    const label = activityLabel(transition.activity, data);
    const box = transitionBox(transition.activity, label);
    boxes.set(index, box);
    nodes.set(transKey(index), {
      key: transKey(index),
      isPlace: false,
      ref: index,
      halfW: box.w / 2,
      halfH: box.h / 2,
      layer: -1,
      x: 0,
      y: 0,
    });
  });

  // Directed arcs: input places feed a transition, which feeds its output
  // places. Which node leads to which drives the layering.
  const succ = new Map<string, string[]>();
  const link = (from: string, to: string) => {
    (succ.get(from) ?? succ.set(from, []).get(from)!).push(to);
  };
  // One drawn arc per arc object, labelled with its weight (see
  // petriSideArcs): a weight-2 arc is one arrow marked 2, two parallel arcs
  // are two arrows.
  const arcs: { from: string; to: string; weight: string }[] = [];
  net.transitions.forEach((transition, index) => {
    if (!connected(index)) return;
    for (const { place, weight } of petriSideArcs(transition.inputs, transition.input_weights)) {
      link(placeKey(place), transKey(index));
      arcs.push({ from: placeKey(place), to: transKey(index), weight });
    }
    for (const { place, weight } of petriSideArcs(transition.outputs, transition.output_weights)) {
      link(transKey(index), placeKey(place));
      arcs.push({ from: transKey(index), to: placeKey(place), weight });
    }
  });

  // Layer by longest path from the source so the sink lands to the right of
  // every activity that reaches it. Layering by shortest distance would pull
  // the sink left whenever a short branch (e.g. an early reject) reaches it
  // before the long main flow, forcing later transitions to send arcs back
  // leftward. Back edges (loops) are dropped from this pass via a DFS so cycles
  // cannot stall it; the net stays bipartite, so the parity of the longest path
  // still puts places on even layers and transitions on odd. Every arc is still
  // drawn — this only decides column order.
  const forwardSucc = new Map<string, string[]>();
  const onStack = new Set<string>();
  const visited = new Set<string>();
  const walk = (u: string) => {
    visited.add(u);
    onStack.add(u);
    for (const v of succ.get(u) ?? []) {
      if (onStack.has(v)) continue; // back edge: skip for layering
      (forwardSucc.get(u) ?? forwardSucc.set(u, []).get(u)!).push(v);
      if (!visited.has(v)) walk(v);
    }
    onStack.delete(u);
  };
  walk(placeKey(net.source));
  for (const key of nodes.keys()) if (!visited.has(key)) walk(key);

  // Topological order of the back-edge-free graph, then relax longest paths.
  const topo: string[] = [];
  const finished = new Set<string>();
  const order = (u: string) => {
    if (finished.has(u)) return;
    finished.add(u);
    for (const v of forwardSucc.get(u) ?? []) order(v);
    topo.push(u);
  };
  for (const key of nodes.keys()) order(key);
  topo.reverse();

  for (const node of nodes.values()) node.layer = 0;
  for (const u of topo) {
    const nu = nodes.get(u)!;
    for (const v of forwardSucc.get(u) ?? []) {
      const nv = nodes.get(v)!;
      if (nv.layer < nu.layer + 1) nv.layer = nu.layer + 1;
    }
  }

  const maxLayer = Math.max(0, ...[...nodes.values()].map((n) => n.layer));
  const layers: Node[][] = Array.from({ length: maxLayer + 1 }, () => []);
  for (const node of nodes.values()) layers[node.layer].push(node);
  for (const layer of layers) layer.sort((a, b) => a.ref - b.ref);

  // An arc that passes columns has a lane through each of them; those that pass the fewest first, as long as the net stays small enough to
  // be laid out while one waits. The rest run below the net.
  const layerOf = (key: string) => nodes.get(key)!.layer;
  const stops = new Map<string, Stop>([...nodes.values()].map((node) => [node.key, stopIn(node.layer, node.halfH)]));
  const columns: Stop[][] = layers.map((layer) => layer.map((node) => stops.get(node.key)!));
  const lanes = new Map<number, Stop[]>(), below: number[] = [];
  let free = MOST_LANES;
  arcs.map((arc, index) => ({ arc, index, span: Math.abs(layerOf(arc.to) - layerOf(arc.from)) })).sort((p, q) => p.span - q.span).forEach(({ arc, index, span }) => {
    free -= span - 1;
    if (free < 0) { below.push(index); return; }
    const from = layerOf(arc.from), way = Math.sign(layerOf(arc.to) - from), own = Array.from({ length: Math.max(0, span - 1) }, (_, at) => stopIn(from + way * (at + 1), 0, true));
    for (const stop of own) columns[stop.column].push(stop);
    if (own.length) lanes.set(index, own);
    [stops.get(arc.from)!, ...own, stops.get(arc.to)!].forEach((stop, at, all) => { if (at) { const before = all[at - 1]; if (way > 0) joinStops(before, stop); else if (way < 0) joinStops(stop, before); } });
  });

  // Width-aware columns: each layer's x accounts for the widest node in it and
  // its neighbour, so wide activity labels never overlap the next column.
  const layerHalfW = layers.map((layer) =>
    Math.max(PLACE_R, ...layer.map((n) => n.halfW)),
  );
  const layerX: number[] = [];
  for (let l = 0; l <= maxLayer; l++) {
    layerX[l] =
      l === 0
        ? 0
        : layerX[l - 1] + layerHalfW[l - 1] + COL_GAP + layerHalfW[l];
  }
  // Boxes of several lines keep the distance those of one line have.
  let rowH = ROW_H;
  for (const box of boxes.values()) rowH = Math.max(rowH, ROW_H + box.h - TRANS_H);
  placeInColumns(columns, rowH);
  for (const node of nodes.values()) {
    node.x = layerX[node.layer];
    node.y = stops.get(node.key)!.y;
  }

  // Distribute attachment points along each node's edge: every arc touching a
  // given side gets its own point, fanned out by the vertical position of its
  // other end. Without this, all arcs on a side stack on the edge midpoint, so
  // a returning arc's head lands exactly where the next arc starts (and the
  // arcs converging on the sink pile onto one spot).
  interface Attach {
    side: 1 | -1; // +1 right edge, -1 left edge
    index: number;
    isSource: boolean;
    otherY: number;
  }
  const attachments = new Map<string, Attach[]>();
  const addAttach = (key: string, att: Attach) =>
    (attachments.get(key) ?? attachments.set(key, []).get(key)!).push(att);
  arcs.forEach(({ from, to }, index) => {
    const a = nodes.get(from)!;
    const c = nodes.get(to)!;
    const sourceSide: 1 | -1 = c.x >= a.x ? 1 : -1;
    // The points stand in the order the arcs leave in: by their first lane, or their other end.
    const own = lanes.get(index);
    addAttach(from, { side: sourceSide, index, isSource: true, otherY: own?.[0].y ?? c.y });
    addAttach(to, {
      side: (-sourceSide) as 1 | -1,
      index,
      isSource: false,
      otherY: own?.[own.length - 1].y ?? a.y,
    });
  });

  const srcPoint: { x: number; y: number }[] = new Array(arcs.length);
  const tgtPoint: { x: number; y: number }[] = new Array(arcs.length);
  for (const [key, list] of attachments) {
    const node = nodes.get(key)!;
    for (const side of [1, -1] as const) {
      const group = list
        .filter((att) => att.side === side)
        .sort((p, q) => p.otherY - q.otherY);
      const spread = Math.min(node.halfH * 0.8, 14);
      group.forEach((att, i) => {
        const t = group.length <= 1 ? 0 : (i / (group.length - 1)) * 2 - 1;
        let point: { x: number; y: number };
        if (node.isPlace) {
          // Sit the point on the circle's perimeter, fanned vertically.
          const dirY = t * 0.85;
          const norm = Math.hypot(side, dirY) || 1;
          point = {
            x: node.x + (side / norm) * node.halfW,
            y: node.y + (dirY / norm) * node.halfW,
          };
        } else {
          point = { x: node.x + side * node.halfW, y: node.y + t * spread };
        }
        if (att.isSource) srcPoint[att.index] = point;
        else tgtPoint[att.index] = point;
      });
    }
  }

  // The net in columns, for rows of them; `y` of the arcs that pass there too.
  const columnsOf = (): NetColumn[] => {
    const own = layers.map((_, column) => ({ left: layerX[column] - layerHalfW[column], right: layerX[column] + layerHalfW[column], top: Infinity, bottom: -Infinity, crossing: 0 }));
    const holds = (column: number, y: number, half: number) => { own[column].top = Math.min(own[column].top, y - half); own[column].bottom = Math.max(own[column].bottom, y + half); };
    for (const node of nodes.values()) holds(node.layer, node.y, node.halfH);
    for (const { column, y } of [...lanes.values()].flat()) holds(column, y, 0);
    for (const { from, to } of arcs) for (let at = Math.min(layerOf(from), layerOf(to)) + 1; at <= Math.max(layerOf(from), layerOf(to)); at += 1) own[at].crossing += 1;
    return own;
  };

  /** The net as it stands, or in rows: each column moved to its place, and the arcs between two rows round their ends. */
  const draw = (rows: NetRows | null): PetriLayout => {
    const moved = (column: number) => rows?.shift[column] ?? { dx: 0, dy: 0 };
    const at = (point: { x: number; y: number }, column: number) => { const { dx, dy } = moved(column); return { x: point.x + dx, y: point.y + dy }; };

    const places: PetriPlaceLayout[] = [];
    const transitions: PetriTransitionLayout[] = [];
    for (const node of nodes.values()) {
      const { x, y } = at(node, node.layer);
      if (node.isPlace) {
        places.push({
          id: node.ref,
          kind:
            node.ref === net.source
              ? "source"
              : node.ref === net.sink
                ? "sink"
                : "place",
          x,
          y,
          r: node.halfW,
        });
      } else {
        const transition = net.transitions[node.ref];
        transitions.push({
          id: node.ref,
          label: activityLabel(transition.activity, data),
          lines: boxes.get(node.ref)!.lines,
          silent: transition.activity === null,
          disconnected: false,
          x,
          y,
          w: node.halfW * 2,
          h: node.halfH * 2,
        });
      }
    }

    // The bend each arc takes into a row, by the column the row begins with: the lowest first, as they lie in each other.
    const bends = new Map<number, Map<number, Bend>>();
    for (const start of rows?.starts ?? []) {
      const crossing = arcs.flatMap(({ from, to }, index) => {
        const forward = layerOf(to) > layerOf(from), [low, high] = forward ? [layerOf(from), layerOf(to)] : [layerOf(to), layerOf(from)];
        if (low >= start || high < start) return [];
        const own = lanes.get(index), [first, last] = forward ? [srcPoint[index], tgtPoint[index]] : [tgtPoint[index], srcPoint[index]];
        const y = (column: number, end: { y: number }) => own?.find((stop) => stop.column === column)?.y ?? end.y;
        return [{ index, out: y(start - 1, first), into: y(start, last) }];
      }).sort((p, q) => q.out - p.out || q.into - p.into);
      bends.set(start, new Map(crossing.map(({ index }, place) => [index, rows!.bend(start, place)])));
    }

    // Bounds of the connected net so far, used to seat the unconnected lane.
    const b = { minX: Infinity, maxX: -Infinity, minY: Infinity, maxY: -Infinity };
    const holds = (x: number, y: number, halfW = 0, halfH = 0) => {
      b.minX = Math.min(b.minX, x - halfW);
      b.maxX = Math.max(b.maxX, x + halfW);
      b.minY = Math.min(b.minY, y - halfH);
      b.maxY = Math.max(b.maxY, y + halfH);
    };
    for (const node of nodes.values()) { const { x, y } = at(node, node.layer); holds(x, y, node.halfW, node.halfH); }
    for (const { column, y } of [...lanes.values()].flat()) holds(layerX[column] + moved(column).dx, y + moved(column).dy);
    for (const { right, gutter, left } of [...bends.values()].flatMap((own) => [...own.values()])) { holds(right, gutter); holds(left, gutter); }

    // The arcs without lanes: each through a curve below the net, a deeper one
    // for a longer arc, so that nested ones never overlap one another.
    const SKIP_BASE = 46;
    const SKIP_STEP = 30;
    const skipFloor = new Map<number, number>(
      below.map((index, rank) => [index, b.maxY + SKIP_BASE + rank * SKIP_STEP]),
    );
    const deepestSkip = Math.max(b.maxY, ...skipFloor.values());

    // Unconnected lane: short-loop transitions laid out in a row below everything.
    const orphans = net.transitions
      .map((transition, index) => ({ transition, index }))
      .filter(({ index }) => !connected(index));
    let unconnectedY: number | null = null;
    if (orphans.length > 0) {
      unconnectedY = deepestSkip + LANE_GAP * 0.55;
      const laneY = deepestSkip + LANE_GAP;
      let cursor = b.minX;
      for (const { transition, index } of orphans) {
        const label = activityLabel(transition.activity, data);
        const { w, h, lines } = transitionBox(transition.activity, label);
        transitions.push({
          id: index,
          label,
          lines,
          silent: transition.activity === null,
          disconnected: true,
          x: cursor + w / 2,
          y: laneY + (h - TRANS_H) / 2,
          w,
          h,
        });
        cursor += w + 24;
      }
    }

    const arcLayouts: PetriArcLayout[] = arcs.map(({ from, to, weight }, index) => {
      const s = at(srcPoint[index], layerOf(from));
      const t = at(tgtPoint[index], layerOf(to));
      const floor = skipFloor.get(index), forward = layerOf(to) >= layerOf(from);
      const own = lanes.get(index), middle = own?.[Math.floor(own.length / 2)];
      /** The bend an arc takes to reach this column, if the column is in another row than the one the arc comes from. */
      const into = (column: number) => bends.get(forward ? column : column + 1)?.get(index), last = into(layerOf(to));
      const parts = (own ?? []).map(({ column, y }) => ({ from: layerX[column] - layerHalfW[column] + moved(column).dx, to: layerX[column] + layerHalfW[column] + moved(column).dx, y: y + moved(column).dy, bend: into(column) }));
      const path =
        floor !== undefined ? skipPath(s.x, s.y, t.x, t.y, floor)
        : own || last ? lanePath(s, t, parts, forward, last)
        : arcPath(s.x, s.y, t.x, t.y);
      const input = from.startsWith("p");
      return {
        key: `${from}-${to}-${index}`, path, input,
        transition: Number((input ? to : from).slice(1)),
        place: Number((input ? from : to).slice(1)),
        weight: weight === "1" ? null : weight,
        labelX: middle ? layerX[middle.column] + moved(middle.column).dx : last ? (last.left + last.right) / 2 : (s.x + t.x) / 2,
        labelY: middle ? middle.y + moved(middle.column).dy - 5 : last ? last.gutter - 5 : floor === undefined ? (s.y + t.y) / 2 - 5 : floor - 5,
      };
    });

    let minX = b.minX;
    let maxX = b.maxX;
    let maxY = Math.max(b.maxY, deepestSkip);
    for (const t of transitions) {
      if (!t.disconnected) continue;
      minX = Math.min(minX, t.x - t.w / 2);
      maxX = Math.max(maxX, t.x + t.w / 2);
      maxY = Math.max(maxY, t.y + t.h / 2);
    }
    const fit: ViewBox = {
      x: minX - PAD,
      y: b.minY - PAD,
      w: maxX - minX + PAD * 2,
      h: maxY - b.minY + PAD * 2,
    };

    return { places, transitions, arcs: arcLayouts, fit, unconnectedY, ...(rows ? { folded: true } : {}) };
  };

  const straight = draw(null);
  // The same net for the same panel is asked for whenever its view is opened.
  let asked: { width: number; height: number; layout: PetriLayout } | null = null;
  const inRoom = (width: number, height: number): PetriLayout => {
    const fits = ({ fit }: PetriLayout, scale: number) => fit.w <= width * scale && fit.h <= height * scale;
    if (!(width > 0 && height > 0) || below.length || fits(straight, OPENS_WHOLE)) return straight;
    if (asked?.width === width && asked.height === height) return asked.layout;
    const columns = columnsOf(), inRows = (scale: number) => { const rows = netRows(columns, width * scale - PAD * 2); return rows && draw(rows); };
    // Whole, if it can be; else in rows as wide as can be read, to be moved down through, where they show more of the net than its one line does.
    const close = inRows(OPENS_WHOLE), whole = close && fits(close, ROWS_WHOLE) ? close : inRows(ROWS_WHOLE);
    const seen = (layout: PetriLayout) => Math.min(1, width * OPENS_WHOLE / layout.fit.w) * Math.min(1, height * OPENS_WHOLE / layout.fit.h);
    const layout = whole && fits(whole, ROWS_WHOLE) ? whole : close && seen(close) > seen(straight) ? close : straight;
    asked = { width, height, layout };
    return layout;
  };
  return { ...straight, inRoom };
}
