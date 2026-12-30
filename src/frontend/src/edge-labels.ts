// Edge labels of the Process map placed so they do not print over each other
// or over the activity boxes: paths that run side by side (rework between two
// steps, several paths into END) put their labels at almost the same point,
// which read as one long number ("142587383"). Busier paths keep their spot;
// the others move a line up or down, or to the right, to the nearest free one.
//
// Round LM-C88: a label that knows its path stays beside it. In a bundle of
// paths a few pixels apart the middle of each lies between its neighbours, and
// a number there stood on the next path or read as its own. It now slides
// along its own path to where the fewest others pass through it.

export interface LabelSpot {
  key: string;
  /** Left end of the text and its baseline-centred y, as the layout puts it. */
  x: number;
  y: number;
  text: string;
  /** Busier paths are placed first. */
  weight: number;
  /** The path it belongs to, as drawn (SVG "M", "C" and "L" with absolute points). */
  path?: string;
}

interface Point { x: number; y: number }
interface Rect { x1: number; y1: number; x2: number; y2: number }

/** About the width of the map's 10 px monospace digits. */
const CHAR_W = 6.1;
const LINE_H = 11;

function overlaps(a: Rect, b: Rect): boolean {
  return a.x1 < b.x2 && b.x1 < a.x2 && a.y1 < b.y2 && b.y1 < a.y2;
}

/** How far apart the points of a path are at most: closer than a label is high, so no path slips through one. */
const STEP = 5;
/** A label's gap to its path, as the layout leaves it. */
const BESIDE = 7;
const ASLANT = [0, 5, 10];
/** Its distance to either end of the path: past the box and the arrowhead. */
const FROM_END = 16;

/** Points along a drawn path, evenly close. */
export function pathPoints(path: string): Point[] {
  const points: Point[] = [];
  let at: Point = { x: 0, y: 0 };
  for (const [, kind, numbers] of path.matchAll(/([MCL])([^MCL]*)/g)) {
    const n = (numbers.match(/-?[\d.]+(?:e[-+]?\d+)?/gi) ?? []).map(Number), end = { x: n[n.length - 2], y: n[n.length - 1] };
    if (kind === "M") points.push(end);
    else {
      const turns = kind === "C" ? [at, { x: n[0], y: n[1] }, { x: n[2], y: n[3] }, end] : [at, end];
      const length = turns.slice(1).reduce((sum, turn, i) => sum + Math.hypot(turn.x - turns[i].x, turn.y - turns[i].y), 0), steps = Math.max(1, Math.ceil(length / STEP));
      for (let i = 1; i <= steps; i++) {
        const t = i / steps, u = 1 - t;
        points.push(kind === "L" ? { x: u * at.x + t * end.x, y: u * at.y + t * end.y } : {
          x: u ** 3 * at.x + 3 * u * u * t * n[0] + 3 * u * t * t * n[2] + t ** 3 * end.x,
          y: u ** 3 * at.y + 3 * u * u * t * n[1] + 3 * u * t * t * n[3] + t ** 3 * end.y,
        });
      }
    }
    at = end;
  }
  return points;
}

/** The paths drawn, looked up by place. */
function pathsAt(lines: ReadonlyMap<string, readonly Point[]>): (rect: Rect) => Set<string> {
  const cell = 24, cells = new Map<string, Array<Point & { key: string }>>();
  for (const [key, points] of lines) for (const point of points) {
    const at = `${Math.floor(point.x / cell)}:${Math.floor(point.y / cell)}`, held = cells.get(at);
    if (held) held.push({ ...point, key }); else cells.set(at, [{ ...point, key }]);
  }
  return (rect) => {
    const found = new Set<string>();
    for (let x = Math.floor(rect.x1 / cell); x <= Math.floor(rect.x2 / cell); x++) for (let y = Math.floor(rect.y1 / cell); y <= Math.floor(rect.y2 / cell); y++) {
      for (const point of cells.get(`${x}:${y}`) ?? []) if (point.x > rect.x1 && point.x < rect.x2 && point.y > rect.y1 && point.y < rect.y2) found.add(point.key);
    }
    return found;
  };
}

/** Positions for each label (by key); `boxes` are the activity and terminal boxes (centre x/y, width, height), `paths` every path drawn. */
export function placeEdgeLabels(labels: readonly LabelSpot[], boxes: ReadonlyArray<{x: number; y: number; w: number; h: number}>, paths: ReadonlyArray<{key: string; path: string}> = [], across = false): Map<string, {x: number; y: number}> {
  const taken: Rect[] = boxes.map((box) => ({x1: box.x - box.w / 2, y1: box.y - box.h / 2, x2: box.x + box.w / 2, y2: box.y + box.h / 2}));
  const placed = new Map<string, {x: number; y: number}>();
  const lines = new Map(paths.map(({ key, path }) => [key, pathPoints(path)])), passing = pathsAt(lines);
  const order = [...labels].sort((a, b) => b.weight - a.weight);
  for (const label of order) {
    const width = label.text.length * CHAR_W + 2;
    const rect = (x: number, y: number): Rect => ({x1: x - 1, y1: y - LINE_H / 2, x2: x + width, y2: y + LINE_H / 2});
    const free = (spot: Point) => { const own = rect(spot.x, spot.y); return !taken.some((other) => overlaps(own, other)); };
    let spot: Point | null = null, least = Infinity;
    // Every path through the label, its own too, weighs more than any way along its own path.
    const weigh = (candidate: Point, away: number) => {
      if (away >= least || !free(candidate)) return;
      const cost = passing(rect(candidate.x, candidate.y)).size + away;
      if (cost < least) { least = cost; spot = candidate; }
    };
    const own = label.path ? pathPoints(label.path) : [];
    if (own.length) {
      weigh({ x: label.x, y: label.y }, 0);
      const middle = (own.length - 1) / 2, ends = Math.ceil(FROM_END / STEP);
      for (let i = ends; i < own.length - ends && least > 0; i++) {
        const away = 0.1 + 0.8 * Math.abs(i - middle) / middle;
        // Further off where the path runs aslant, or it would strike its own number through.
        for (const off of ASLANT) {
          // Round LM-C246: above or below a path that runs from left to right.
          if (across) for (const side of [-1, 1]) weigh({ x: own[i].x - width / 2, y: own[i].y + side * (LINE_H / 2 + 3 + off) }, away + off / 40 + (side > 0 ? 0.05 : 0));
          weigh({ x: own[i].x + BESIDE + off, y: own[i].y }, away + off / 40);
          weigh({ x: own[i].x - BESIDE - off - width, y: own[i].y }, away + off / 40 + 0.05);
        }
      }
    }
    if (!spot) search: for (const dx of [0, width + 4, -(width + 14)]) {
      for (const dy of [0, LINE_H, -LINE_H, 2 * LINE_H, -2 * LINE_H, 3 * LINE_H, -3 * LINE_H]) {
        const candidate = {x: label.x + dx, y: label.y + dy};
        if (free(candidate)) { spot = candidate; break search; }
      }
    }
    // Round RE: between two boxes that stand close, above or below both.
    spot ??= [4, -4, 5, -5].map((lines) => ({ x: label.x, y: label.y + lines * LINE_H })).find(free) ?? { x: label.x, y: label.y };
    taken.push(rect(spot.x, spot.y));
    placed.set(label.key, spot);
  }
  return placed;
}

/** The labels of a map laid out by layout.ts, beside their paths. */
export function placeMapLabels(layout: { nodes: ReadonlyArray<{x: number; y: number; w: number; h: number}>; terminals: ReadonlyArray<{x: number; y: number; w: number; h: number}>; across?: boolean }, drawn: ReadonlyArray<{key: string; path: string; label: Point; count: number}>, textOf: (key: string) => string | null): Map<string, {x: number; y: number}> {
  return placeEdgeLabels(drawn.flatMap((edge) => { const text = textOf(edge.key); return text === null ? [] : [{ key: edge.key, x: edge.label.x, y: edge.label.y, text, weight: edge.count, path: edge.path }]; }),
    [...layout.nodes, ...layout.terminals], drawn, layout.across);
}
