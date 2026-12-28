import { type MineraExport, START, END, numberFormat } from "./types";
import { oneLine } from "./display-label";
import { MOVE_WORTH, settledOrder } from "./map-order";
import { mapVariants, variantSteps } from "./variant-steps";

export interface NodeLayout {
  id: number;
  name: string;
  /** Round LM-C147: the name as the box shows it: a long one on two or three lines, the last one cut with "…" where that is not enough. */
  lines: readonly string[];
  count: number;
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface TerminalLayout {
  id: number;
  label: string;
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface EdgeLayout {
  key: string;
  source: number;
  target: number;
  count: number;
  back: boolean;
  path: string;
  headPoints: string;
  label: { x: number; y: number };
  width: number;
  opacity: number;
  /** Mean waiting time in seconds, when the log is timed; undefined otherwise. */
  duration?: number;
}

export interface ViewBox {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface GraphLayout {
  nodes: NodeLayout[];
  terminals: TerminalLayout[];
  edges: EdgeLayout[];
  fit: ViewBox;
  showLabels: boolean;
  /** Round LM-C246: laid out from left to right instead of from top to bottom. */
  across?: boolean;
  /** Round LM-C247: it goes on in further lines below the first, as a text does. */
  folded?: boolean;
}

interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

interface WorkEdge {
  source: number;
  target: number;
  count: number;
  back?: boolean;
  x1?: number;
  y1?: number;
  x2?: number;
  y2?: number;
}

interface Point {
  x: number;
  y: number;
}

const NODE_H = 46;
const TERMINAL_H = 24;
const GAP_X = 42;
export const GAP_Y = 86;
/** Waypoints of paths that skip layers: ids at and below this, and their width in a row. */
const WAYPOINT_BASE = -1000;
const WAYPOINT_W = 10;
const WAYPOINT_GAP = 8;
/** Round LM-C88: with their numbers written beside them, paths side by side leave room for a number of two or three digits. */
const LABELLED_GAP = 16;
/** Of more paths than this none is labelled. */
const MOST_LABELLED = 80;

// Round NF: made when it is first needed, as a helper thread (table-worker.ts) that loads this module has no document.
let measureCtx: CanvasRenderingContext2D | undefined;

function textWidth(text: string, font: string): number {
  measureCtx ??= document.createElement("canvas").getContext("2d")!;
  measureCtx.font = font;
  return measureCtx.measureText(text).width;
}

/** A name wider than this (px) takes several lines, at most this many. */
const MAP_NAME_WIDEST = 215;
/** Round LM-C246: from left to right every box takes from the width, so names take their lines sooner; and how far apart the columns stand. */
const ACROSS_NAME_WIDEST = 104;
export const ACROSS_GAP = 54;
/** The longest word that is not parted. */
const WORD_WIDEST = 180;
const NAME_LINES = 3;
export const NAME_LINE_H = 15;

/**
 * Round LM-C147: a step's name in as many lines as it needs. "Back office checks whether the request is complete and all of the
 * mandatory attachments are readable" made a box 700 px wide, and a map of a dozen such steps could only be read a box at a time.
 * The lines are about as long as each other; a word too long for one (or a name without spaces) is parted.
 */
export function nameLines(name: string, width: (text: string) => number, asked = MAP_NAME_WIDEST): string[] {
  const label = oneLine(name);
  if (width(label) <= asked) return [label];
  // Round LM-C248: "Completen / ess check", "Neighbour / s notified": the lines were made alike in length by parting words that fit one. No
  // line is narrower than the longest word now, and a box from left to right is as wide as a long word needs ("Vollständigkeitsprüfung").
  const longest = Math.max(...label.split(/\s+/).map(width)), NAME_WIDEST = longest <= WORD_WIDEST ? Math.max(asked, longest) : asked, whole = longest <= NAME_WIDEST ? longest : 0;
  const fill = (widest: number): string[] => {
    const lines: string[] = [];
    let line = "";
    for (const word of label.split(/\s+/)) {
      let rest = word;
      const longer = line ? `${line} ${rest}` : rest;
      if (width(longer) <= widest) { line = longer; continue; }
      if (line) lines.push(line);
      while (width(rest) > widest) {
        const letters = [...rest];
        let fits = 1;
        while (fits < letters.length && width(letters.slice(0, fits + 1).join("")) <= widest) fits += 1;
        lines.push(letters.slice(0, fits).join(""));
        rest = letters.slice(fits).join("");
      }
      line = rest;
    }
    return line ? [...lines, line] : lines;
  };
  let lines = fill(NAME_WIDEST);
  if (lines.length > NAME_LINES) {
    const last = [...lines[NAME_LINES - 1]];
    while (last.length > 1 && width(`${last.join("").trimEnd()}…`) > NAME_WIDEST) last.pop();
    return [...lines.slice(0, NAME_LINES - 1), `${last.join("").trimEnd()}…`];
  }
  // No line of a single word below a full one.
  for (let widest = NAME_WIDEST - 10; widest >= Math.max(NAME_WIDEST / 2, whole); widest -= 10) {
    const narrower = fill(widest);
    if (narrower.length > lines.length) break;
    lines = narrower;
  }
  return lines;
}

/** Where the lines of a box are written: the baseline of its name's line `line`, and of the figure below them. */
export const nameY = ({ y, h }: Pick<NodeLayout, "y" | "h">, line = 0): number => y - h / 2 + 20 + line * NAME_LINE_H;
export const figureY = ({ y, h }: Pick<NodeLayout, "y" | "h">): number => y + h / 2 - 10;

function cubicPoint(p0: Point, p1: Point, p2: Point, p3: Point, t: number): Point {
  const u = 1 - t;
  return {
    x: u * u * u * p0.x + 3 * u * u * t * p1.x + 3 * u * t * t * p2.x + t * t * t * p3.x,
    y: u * u * u * p0.y + 3 * u * u * t * p1.y + 3 * u * t * t * p2.y + t * t * t * p3.y,
  };
}

/** A self-loop: a small arc on the right side of its box. */
function selfLoopGeometry(box: Box): { p0: Point; p1: Point; p2: Point; p3: Point; label: Point } {
  const x = box.x + box.w / 2;
  const r = 28;
  return {
    p0: { x, y: box.y - box.h * 0.28 },
    p1: { x: x + r, y: box.y - box.h * 0.62 },
    p2: { x: x + r, y: box.y + box.h * 0.62 },
    p3: { x, y: box.y + box.h * 0.28 },
    label: { x: x + r * 0.82, y: box.y },
  };
}

type Segment = { kind: "C"; a: Point; c1: Point; c2: Point; b: Point } | { kind: "L"; a: Point; b: Point };

/** Round LM-C247: how a path gets from the end of a folded map's first line to the start of its second: out to `low`, along `gutter` between the lines, and in from `high`. */
interface Lane { low: number; gutter: number; high: number }

/** How round its turns are. */
const TURN = 8;
function laneSegments(a: Point, b: Point, { low, gutter, high }: Lane): Segment[] {
  const turns: Point[] = [a, { x: a.x, y: low }, { x: gutter, y: low }, { x: gutter, y: high }, { x: b.x, y: high }, b], segments: Segment[] = [];
  const toward = (from: Point, to: Point, far: number): Point => { const long = Math.hypot(to.x - from.x, to.y - from.y) || 1; return { x: from.x + (to.x - from.x) * far / long, y: from.y + (to.y - from.y) * far / long }; };
  const round = (at: number) => at === 0 || at === turns.length - 1 ? 0 : Math.min(TURN, ...[at - 1, at + 1].map((next) => Math.hypot(turns[next].x - turns[at].x, turns[next].y - turns[at].y) / 2));
  for (let at = 1; at < turns.length; at += 1) {
    const from = toward(turns[at - 1], turns[at], round(at - 1)), to = toward(turns[at], turns[at - 1], round(at)), end = at === 1 || at === turns.length - 1;
    // The arrowhead follows the last curve of a path, so its straight ends are curves too.
    segments.push(end ? { kind: "C", a: from, c1: toward(from, to, 1), c2: toward(to, from, 1), b: to } : { kind: "L", a: from, b: to });
    if (at < turns.length - 1) { const out = toward(turns[at], turns[at + 1], round(at)); segments.push({ kind: "C", a: to, c1: turns[at], c2: turns[at], b: out }); }
  }
  return segments;
}

/**
 * A path drawn downwards from the bottom of its upper end (x1, y1) to the top of its lower end (x2, y2): a curve into
 * the top of each waypoint between, straight down through it, and a curve into the lower end. A path back to an
 * earlier activity (rework) runs the same way upwards, so its arrow enters the bottom of its target: loops take the
 * gaps beside the boxes like every other path instead of sweeping round the whole map.
 */
function routedGeometry(edge: WorkEdge, chain: readonly number[], boxes: Map<number, Box>, lanes: readonly Lane[] = []): { segments: Segment[]; label: Point } {
  const curve = (a: Point, b: Point): Segment[] => {
    const lane = lanes.find(({ gutter }) => a.x < gutter && b.x > gutter);
    if (lane) return laneSegments(a, b, lane);
    const stretch = Math.min(52, Math.abs(b.y - a.y) * 0.45);
    return [{ kind: "C", a, c1: { x: a.x, y: a.y + stretch }, c2: { x: b.x, y: b.y - stretch }, b }];
  };
  const segments: Segment[] = [];
  let at: Point = { x: edge.x1!, y: edge.y1! };
  for (const id of chain) {
    const box = boxes.get(id)!;
    const top = { x: box.x, y: box.y - box.h / 2 }, bottom = { x: box.x, y: box.y + box.h / 2 };
    segments.push(...curve(at, top), { kind: "L", a: top, b: bottom });
    at = bottom;
  }
  segments.push(...curve(at, { x: edge.x2!, y: edge.y2! }));
  let label: Point;
  if (lanes.length) label = { x: lanes[0].gutter + 7, y: (lanes[0].low + lanes[0].high) / 2 };
  else if (chain.length > 0) {
    const middle = boxes.get(chain[Math.floor(chain.length / 2)])!;
    label = { x: middle.x + 7, y: middle.y };
  } else {
    const only = segments[0] as Extract<Segment, { kind: "C" }>;
    const mid = cubicPoint(only.a, only.c1, only.c2, only.b, 0.5);
    label = { x: mid.x + 7, y: mid.y };
  }
  if (!edge.back) return { segments, label };
  // Rework: the same route, travelled upwards.
  const reversed = segments.reverse().map((segment): Segment => segment.kind === "L"
    ? { kind: "L", a: segment.b, b: segment.a }
    : { kind: "C", a: segment.b, c1: segment.c2, c2: segment.c1, b: segment.a });
  return { segments: reversed, label };
}

function segmentsPath(segments: readonly Segment[]): string {
  let path = `M ${segments[0].a.x} ${segments[0].a.y}`;
  for (const segment of segments) {
    path += segment.kind === "L"
      ? ` L ${segment.b.x} ${segment.b.y}`
      : ` C ${segment.c1.x} ${segment.c1.y}, ${segment.c2.x} ${segment.c2.y}, ${segment.b.x} ${segment.b.y}`;
  }
  return path;
}

/**
 * Activities in the order they usually happen: by their mean relative position in the cases (each variant weighted
 * by its cases; hidden activities left out of the cases), earlier first; ties by frequency; then moved to where most
 * paths go on (map-order.ts). Undefined without variants.
 */
function activityOrder(data: MineraExport, hidden?: ReadonlySet<number>, worth = MOVE_WORTH): Map<number, number> | undefined {
  const variants = mapVariants(data) ?? [];
  if (variants.length === 0) return undefined;
  const { steps, from, count, size } = variantSteps(variants), off = new Uint8Array(size);
  for (const id of hidden ?? []) if (id < size) off[id] = 1;
  const sum = new Float64Array(size), weight = new Float64Array(size), met = new Uint8Array(size);
  for (let variant = 0; variant < count.length; variant += 1) {
    const begin = from[variant], end = from[variant + 1], cases = count[variant];
    let last = -1, index = 0;
    for (let at = begin; at < end; at += 1) last += 1 - off[steps[at]];
    for (let at = begin; at < end; at += 1) {
      const id = steps[at];
      if (off[id]) continue;
      sum[id] += cases * (last > 0 ? index / last : 0.5);
      weight[id] += cases;
      met[id] = 1;
      index += 1;
    }
  }
  const ids = [...met.keys()].filter((id) => met[id]);
  if (ids.length === 0) return undefined;
  const mean = (id: number) => sum[id] / Math.max(1, weight[id]);
  const ordered = ids.filter((id) => data.activities[id] !== undefined)
    .sort((a, b) => mean(a) - mean(b) || data.activities[b].count - data.activities[a].count || a - b);
  return new Map(settledOrder(ordered, data.edges, worth * data.trace_count, (id) => data.activities[id].start_count > 0).map((id, index) => [id, index]));
}

const NAME_FONT = '600 12.5px "Familjen Grotesk", sans-serif';
const COUNT_FONT = '10.5px "Spline Sans Mono", monospace';

/** The activities' boxes: the lines of each name, and the box around them (START and END are narrow). */
function activityBoxes(data: MineraExport, across: boolean): (id: number) => { w: number; h: number; lines: readonly string[] } {
  const known = new Map<number, { w: number; h: number; lines: readonly string[] }>();
  return (id) => {
    if (id === START || id === END) return { w: across ? 48 : 64, h: TERMINAL_H, lines: [] };
    let box = known.get(id);
    if (!box) {
      const { name, count, figure = numberFormat.format(count) } = data.activities[id], lines = nameLines(name, (text) => textWidth(text, NAME_FONT), across ? ACROSS_NAME_WIDEST : undefined);
      const label = Math.max(...lines.map((line) => textWidth(line, NAME_FONT)), textWidth(figure, COUNT_FONT));
      known.set(id, box = { w: Math.max(across ? 76 : 96, Math.ceil(label) + (across ? 18 : 32)), h: NODE_H + (lines.length - 1) * NAME_LINE_H, lines });
    }
    return box;
  };
}

/** A row wider than this (px) and than 1.6 times the next widest row wraps. */
const WRAP_MIN_WIDTH = 1100;

/**
 * Narrows rows far wider than the rest (see computeLayout): `layer` is changed in place. Every forward edge must run
 * to a lower row before and after; `out` holds each node's outgoing edges.
 */
function balanceRows(
  ids: readonly number[], layer: Map<number, number>, out: Map<number, WorkEdge[]>,
  width: (id: number) => number, count: (id: number) => number,
): void {
  const rowWidth = (members: readonly number[]) =>
    members.reduce((sum, id) => sum + width(id), 0) + Math.max(0, members.length - 1) * GAP_X;
  const rows = () => {
    const result: number[][] = [];
    for (const id of ids) (result[layer.get(id)!] ??= []).push(id);
    return result.map((row) => row ?? []);
  };
  const tooWide = (all: number[][], index: number) => {
    const own = rowWidth(all[index]);
    const others = all.reduce((max, row, i) => i === index ? max : Math.max(max, rowWidth(row)), 0);
    return own > WRAP_MIN_WIDTH && own > 1.6 * others && all[index].length >= 4;
  };
  const end = (id: number) => id === END;
  for (let round = 0; round < 6; round += 1) {
    const all = rows();
    const index = all.findIndex((_, i) => tooWide(all, i));
    if (index < 0) return;
    const row = all[index].filter((id) => id !== START && !end(id));
    if (row.length < 2) return;
    // Rarest first; an activity whose next steps lie two or more rows down
    // moves down one row when that row stays narrower than this one.
    const rarest = [...row].sort((a, b) => count(a) - count(b) || b - a);
    let moved = false;
    for (const id of rarest) {
      const next = (out.get(id) ?? []).filter((edge) => !edge.back && edge.target !== id);
      const slack = next.every((edge) => end(edge.target) || layer.get(edge.target)! >= index + 2);
      const below = all[index + 1] ?? [];
      if (!slack || below.some(end) || index + 1 >= all.length) continue;
      if (rowWidth([...below, id]) >= rowWidth(all[index].filter((other) => other !== id))) continue;
      layer.set(id, index + 1);
      below.push(id);
      all[index] = all[index].filter((other) => other !== id);
      moved = true;
      if (!tooWide(all, index)) break;
    }
    if (moved) continue;
    // Wrap: the rarest activities, up to half the row's width, go to a new row below.
    const half = rowWidth(row) / 2;
    const wrap = new Set<number>();
    let taken = 0;
    for (const id of rarest) {
      if (taken + width(id) > half && wrap.size > 0) break;
      wrap.add(id);
      taken += width(id) + GAP_X;
    }
    if (wrap.size === row.length) wrap.delete(rarest[rarest.length - 1]);
    for (const id of ids) {
      const depth = layer.get(id)!;
      if (depth > index) layer.set(id, depth + 1);
      else if (wrap.has(id)) layer.set(id, depth + 1);
    }
  }
}

export function edgeKey(source: number, target: number): string {
  return `${source}>${target}`;
}

/** What is laid out downwards, turned to run from left to right. */
const turnedPoint = ({ x, y }: Point): Point => ({ x: y, y: x });
const turnedBox = <T extends { x: number; y: number; w: number; h: number }>(box: T): T => ({ ...box, x: box.y, y: box.x, w: box.h, h: box.w });
const turnedSegment = (segment: Segment): Segment => segment.kind === "L" ? { kind: "L", a: turnedPoint(segment.a), b: turnedPoint(segment.b) }
  : { kind: "C", a: turnedPoint(segment.a), c1: turnedPoint(segment.c1), c2: turnedPoint(segment.c2), b: turnedPoint(segment.b) };
/** A step again at once, below its box. */
function loopBelow({ x, y, h }: Box): { segments: Segment[]; label: Point } {
  const low = y + h / 2;
  return { segments: [{ kind: "C", a: { x: x + 14, y: low }, c1: { x: x + 28, y: low + 28 }, c2: { x: x - 28, y: low + 28 }, b: { x: x - 14, y: low } }], label: { x: x + 20, y: low + 13 } };
}

/** What a map is folded for: how much wider than high its room is, into how many lines at most, and how many paths may go from one line to the next: a bundle of them is harder to follow than small type is to read. */
export interface Fold { wider: number; lines: number; bundle: number }
/** A slide's. */
export const SLIDE_FOLD: Fold = { wider: 2.1, lines: 3, bundle: 5 };
/** A map of fewer rows is not folded, nor one of more. */
const FOLD_ROWS = 6, FOLD_MOST_ROWS = 60;
/** How much each path from one line to the next, each line, and one that ends early, speaks against folding there. */
const FOLD_CROSSED = 0.03, FOLD_LINE = 0.08, FOLD_SHORT = 0.4;
/** Every line is as long as this share of the longest at least. */
const FOLD_SHORTEST = 0.4;
/** Between a line's end and the first path that goes round it, and what a step's own loop takes. */
const FOLD_ROOM = 20, FOLD_LOOP = 24;

/**
 * Round LM-C247: the rows from a third or the middle on go beside the others (below them, once the map is turned), and the paths
 * between two lines round their ends. `boxes` are moved in place; the paths' lanes are asked for once their ends are known. A process
 * of twelve steps from left to right took a slide's whole width in type of 7 points, and left its lower half empty.
 */
function foldRows(layers: readonly (readonly number[])[], boxes: Map<number, Box>, edges: readonly WorkEdge[], stops: (edge: WorkEdge) => readonly number[], layer: ReadonlyMap<number, number>, beside: number, { wider, lines, bundle }: Fold): (() => Map<WorkEdge, Lane[]>) | null {
  const count = layers.length;
  if (count < FOLD_ROWS || count > FOLD_MOST_ROWS) return null;
  const rows = layers.map((row) => { const own = row.map((id) => boxes.get(id)!); return { left: Math.min(...own.map(({ x, w }) => x - w / 2)), right: Math.max(...own.map(({ x, w }) => x + w / 2)), top: Math.min(...own.map(({ y, h }) => y - h / 2)), bottom: Math.max(...own.map(({ y, h }) => y + h / 2)) }; });
  const extent = (from: number, to: number) => {
    const all = { left: Infinity, right: -Infinity, top: rows[from].top, bottom: rows[to - 1].bottom };
    for (let at = from; at < to; at += 1) { all.left = Math.min(all.left, rows[at].left); all.right = Math.max(all.right, rows[at].right); }
    return all;
  };
  /** The paths from a row above `at` to it or one below it. */
  const crossing: WorkEdge[][] = rows.map(() => []);
  for (const edge of edges) if (edge.source !== edge.target) { const own = stops(edge); for (let at = layer.get(own[0])! + 1; at <= layer.get(own[own.length - 1])!; at += 1) crossing[at].push(edge); }
  const room = (at: number) => FOLD_ROOM + Math.max(0, crossing[at].length - 1) * beside;
  let best: { cuts: number[]; cost: number } | null = null;
  const weigh = (cuts: number[]) => {
    if (crossing[cuts[cuts.length - 1]].length > bundle) return;
    let long = 0, short = Infinity, last = 0, high = 0, crossed = 0;
    for (let line = 0; line <= cuts.length; line += 1) {
      const from = cuts[line - 1] ?? 0, to = cuts[line] ?? count, own = extent(from, to), length = own.bottom - own.top + (from ? room(from) : 0) + (to < count ? room(to) : 0);
      long = Math.max(long, length);
      if (to < count) short = Math.min(short, length); else last = length;
      high += own.right - own.left + (from ? room(from) + FOLD_ROOM : 0);
      if (from) crossed += crossing[from].length;
    }
    const cost = Math.max(long / wider, high) * (1 + FOLD_CROSSED * crossed + FOLD_LINE * cuts.length + FOLD_SHORT * (1 - short / long));
    if (Math.min(short, last) >= FOLD_SHORTEST * long && (!best || cost < best.cost)) best = { cuts, cost };
    // Each line holds two rows at least.
    if (cuts.length < lines - 1) for (let next = (cuts[cuts.length - 1] ?? 0) + 2; next <= count - 2; next += 1) weigh([...cuts, next]);
  };
  for (let first = 2; first <= count - 2; first += 1) weigh([first]);
  if (!best) return null;
  const { cuts } = best as { cuts: number[] }, line = (id: number) => cuts.filter((at) => layer.get(id)! >= at).length;
  const looped = new Set(edges.flatMap(({ source, target }) => source === target ? [line(source)] : [])), top = rows[0].top;
  /** Where the lines lie: the right end of each and its last row's bottom. */
  let { right } = extent(0, cuts[0]);
  const bends = cuts.map((at, i) => {
    const before = extent(cuts[i - 1] ?? 0, at), own = extent(at, cuts[i + 1] ?? count), gutter = right + (looped.has(i) ? FOLD_LOOP : 0) + FOLD_ROOM, bottom = before.bottom + (i ? top + room(cuts[i - 1]) - before.top : 0);
    const dx = gutter + room(at) - own.left, dy = top + room(at) - own.top;
    for (const id of layers.slice(at, cuts[i + 1] ?? count).flat()) { const box = boxes.get(id)!; boxes.set(id, { ...box, x: box.x + dx, y: box.y + dy }); }
    right = own.right + dx;
    return { at, gutter, bottom };
  });
  return () => {
    const lanes = new Map<WorkEdge, Lane[]>();
    for (const { at, gutter, bottom } of bends) {
      // The last out of a line is the first into the next, as the lines of a bend lie.
      const sides = crossing[at].map((edge) => {
        const own = stops(edge), into = own.findIndex((id) => layer.get(id)! >= at);
        return { edge, out: into === 1 ? edge.x1! : boxes.get(own[into - 1])!.x, into: into === own.length - 1 ? edge.x2! : boxes.get(own[into])!.x };
      }).sort((a, b) => b.out - a.out || b.into - a.into);
      sides.forEach(({ edge }, i) => { const own = lanes.get(edge) ?? []; own.push({ low: bottom + FOLD_ROOM + i * beside, gutter: gutter + i * beside, high: top + i * beside }); lanes.set(edge, own); });
    }
    return lanes;
  };
}

/** `hidden` activities are left off the map (the Process map's activity slider; their paths are already gone); `gapY` px lie between two rows. Round LM-C246: `across`: from left to right, for a slide; round LM-C247: a `Fold`: in several lines below each other. */
export function computeLayout(data: MineraExport, hidden?: ReadonlySet<number>, gapY = GAP_Y, way: boolean | Fold = false, worth?: number): GraphLayout {
  const across = Boolean(way);
  // From left to right it is laid out downwards with its boxes on their sides, and turned at the end.
  const upright = activityBoxes(data, across), boxOf = across ? (id: number) => { const { w, h, lines } = upright(id); return { w: h, h: w, lines }; } : upright;
  const ids = [START, ...data.activities.map((_, id) => id).filter((id) => !hidden?.has(id)), END];

  const edges: WorkEdge[] = data.edges.map((edge) => ({ ...edge }));
  data.activities.forEach((activity, id) => {
    if (activity.start_count > 0) {
      edges.push({ source: START, target: id, count: activity.start_count });
    }
    if (activity.end_count > 0) {
      edges.push({ source: id, target: END, count: activity.end_count });
    }
  });

  // Forward adjacency. Which paths count as rework (back edges, drawn upwards)
  // follows the order activities happen in: each activity's mean position in
  // its cases (0 first, 1 last). A path to an activity that usually happens
  // earlier is a back edge. Without variants (a streamed map) a DFS from START
  // that follows the busiest paths first decides instead.
  const out = new Map<number, WorkEdge[]>(ids.map((id) => [id, []]));
  for (const edge of edges) {
    if (edge.source !== edge.target) out.get(edge.source)!.push(edge);
  }
  for (const list of out.values()) list.sort((a, b) => b.count - a.count);

  const finish: number[] = [];
  const rank = activityOrder(data, hidden, worth);
  if (rank) {
    const order = [START, ...[...rank.keys()].filter((id) => out.has(id)), ...ids.filter((id) => id !== START && id !== END && !rank.has(id)), END];
    const position = new Map(order.map((id, index) => [id, index]));
    for (const edge of edges) {
      if (edge.source !== edge.target && position.get(edge.source)! > position.get(edge.target)!) edge.back = true;
    }
    finish.push(...order.reverse());
  } else {
    const color = new Map<number, number>(ids.map((id) => [id, 0]));
    const dfs = (root: number) => {
      const stack: [number, number][] = [[root, 0]];
      color.set(root, 1);
      while (stack.length > 0) {
        const frame = stack[stack.length - 1];
        const targets = out.get(frame[0])!;
        if (frame[1] < targets.length) {
          const edge = targets[frame[1]++];
          const next = edge.target;
          if (color.get(next) === 1) {
            edge.back = true;
          } else if (color.get(next) === 0) {
            color.set(next, 1);
            stack.push([next, 0]);
          }
        } else {
          color.set(frame[0], 2);
          finish.push(frame[0]);
          stack.pop();
        }
      }
    };
    dfs(START);
    for (const id of ids) {
      if (color.get(id) === 0) dfs(id);
    }
  }

  // Longest-path layering over forward edges, in topological order, from
  // START. An activity no forward path from START reaches (on a reduced map
  // only rework may lead to it) is placed afterwards, in the row above the
  // first activity it leads to, instead of in the first row beside START.
  const layer = new Map<number, number>(ids.map((id) => [id, 0]));
  finish.reverse();
  const reached = new Set<number>([START]);
  for (const id of finish) {
    if (!reached.has(id)) continue;
    for (const edge of out.get(id)!) {
      if (edge.back) continue;
      reached.add(edge.target);
      if (edge.target === END) continue;
      layer.set(edge.target, Math.max(layer.get(edge.target)!, layer.get(id)! + 1));
    }
  }
  let maxLayer = 0;
  for (const id of ids) {
    if (id !== END) maxLayer = Math.max(maxLayer, layer.get(id)!);
  }
  layer.set(END, maxLayer + 1);
  for (const id of [...finish].reverse()) {
    if (id === START || id === END || reached.has(id)) continue;
    const below = out.get(id)!.filter((edge) => !edge.back).map((edge) => layer.get(edge.target)!);
    layer.set(id, Math.max(0, Math.min(maxLayer + 1, ...below) - 1));
  }
  // A row far wider than the others (receipt: eleven rare checks and drafts
  // beside the main step, a map four times wider than high) wraps: first an
  // activity whose next steps all lie two rows further down moves down a row
  // where that row stays narrower, then the rarest activities of the row move
  // to a new row just below it (no path runs between activities of one row,
  // so none turns into rework); the paths of the busier ones skip the new row
  // through thin waypoints.
  balanceRows(ids, layer, out, (id) => boxOf(id).w, (id) => data.activities[id]?.count ?? 0);

  // A rework path into an activity placed that way may now run downwards:
  // it is drawn as an ordinary path then.
  for (const edge of edges) {
    if (edge.back && edge.source !== edge.target && layer.get(edge.source)! < layer.get(edge.target)!) edge.back = false;
  }

  // A forward path that skips layers runs through a thin waypoint in each
  // layer between (the classic dummy nodes): the ordering then keeps it clear
  // of the boxes, and it is drawn down the gap the waypoints hold open.
  const via = new Map<WorkEdge, number[]>();
  const waypoints: number[] = [];
  // Rework (back edges) runs upwards through waypoints in the same way.
  const upper = (edge: WorkEdge) => edge.back ? edge.target : edge.source;
  const lower = (edge: WorkEdge) => edge.back ? edge.source : edge.target;
  for (const edge of edges) {
    if (edge.source === edge.target) continue;
    const from = layer.get(upper(edge))!, to = layer.get(lower(edge))!;
    if (to - from <= 1) continue;
    const chain: number[] = [];
    for (let depth = from + 1; depth < to; depth += 1) {
      const id = WAYPOINT_BASE - waypoints.length;
      waypoints.push(id);
      layer.set(id, depth);
      chain.push(id);
    }
    via.set(edge, chain);
  }
  const placed = [...ids, ...waypoints];

  // Group into layers and order with a few barycenter sweeps.
  const layers: number[][] = [];
  for (const id of placed) {
    const depth = layer.get(id)!;
    (layers[depth] ??= []).push(id);
  }
  const neighbors = new Map<number, number[]>(placed.map((id) => [id, []]));
  for (const edge of edges) {
    if (edge.source === edge.target) continue;
    const chain = [upper(edge), ...(via.get(edge) ?? []), lower(edge)];
    for (let i = 1; i < chain.length; ++i) {
      neighbors.get(chain[i - 1])!.push(chain[i]);
      neighbors.get(chain[i])!.push(chain[i - 1]);
    }
  }
  const pos = new Map<number, number>();
  const reindex = () => {
    for (const row of layers) row.forEach((id, i) => pos.set(id, i));
  };
  reindex();
  const sortRow = (row: number[], refLayer: number) => {
    row.sort((a, b) => {
      const mean = (id: number) => {
        const refs = neighbors.get(id)!.filter((n) => layer.get(n) === refLayer);
        if (refs.length === 0) return pos.get(id)!;
        return refs.reduce((sum, n) => sum + pos.get(n)!, 0) / refs.length;
      };
      return mean(a) - mean(b);
    });
  };
  for (let sweep = 0; sweep < 4; ++sweep) {
    for (let i = 1; i < layers.length; ++i) {
      sortRow(layers[i], i - 1);
      reindex();
    }
    for (let i = layers.length - 2; i >= 0; --i) {
      sortRow(layers[i], i + 1);
      reindex();
    }
  }

  // Coordinates.
  const boxes = new Map<number, Box>();

  const beside = edges.length <= MOST_LABELLED ? LABELLED_GAP : WAYPOINT_GAP;
  let y = 0;
  for (const row of layers) {
    const widths = row.map((id) => id <= WAYPOINT_BASE ? WAYPOINT_W : boxOf(id).w);
    // Waypoints sit closer to each other than boxes do.
    const gap = (i: number) => row[i] <= WAYPOINT_BASE && row[i + 1] <= WAYPOINT_BASE ? beside : GAP_X;
    const total = widths.reduce((a, b) => a + b, 0) + row.slice(1).reduce((sum, _, i) => sum + gap(i), 0);
    let x = -total / 2;
    const rowH = row.length === 1 && (row[0] === START || row[0] === END)
      ? boxOf(row[0]).h
      : Math.max(NODE_H, ...row.map((id) => id <= WAYPOINT_BASE ? 0 : boxOf(id).h));
    row.forEach((id, i) => {
      // A path that skips the row passes the whole of it; lower boxes stand in the middle of it.
      const terminal = id === START || id === END, boxH = id <= WAYPOINT_BASE ? rowH : boxOf(id).h;
      boxes.set(id, { x: x + widths[i] / 2, y: y + (terminal ? boxH : rowH) / 2, w: widths[i], h: boxH });
      x += widths[i] + gap(i);
    });
    y += rowH + gapY;
  }

  const stops = (edge: WorkEdge) => [upper(edge), ...(via.get(edge) ?? []), lower(edge)];
  const fold = typeof way === "object" ? foldRows(layers, boxes, edges, stops, layer, beside, way) : null;

  // Fan edge attach points across node tops/bottoms so paths don't overlap.
  const outBy = new Map<number, WorkEdge[]>(ids.map((id) => [id, []]));
  const inBy = new Map<number, WorkEdge[]>(ids.map((id) => [id, []]));
  for (const edge of edges) {
    if (edge.source === edge.target) continue;
    outBy.get(upper(edge))!.push(edge);
    inBy.get(lower(edge))!.push(edge);
  }
  const firstStop = (edge: WorkEdge) => boxes.get(via.get(edge)?.[0] ?? lower(edge))!;
  const lastStop = (edge: WorkEdge) => boxes.get(via.get(edge)?.at(-1) ?? upper(edge))!;
  for (const [id, list] of outBy) {
    const box = boxes.get(id)!;
    list.sort((a, b) => firstStop(a).x - firstStop(b).x);
    list.forEach((edge, i) => {
      const t = list.length === 1 ? 0.5 : i / (list.length - 1);
      edge.x1 = box.x + (t - 0.5) * box.w * 0.64;
      edge.y1 = box.y + box.h / 2;
    });
  }
  for (const [id, list] of inBy) {
    const box = boxes.get(id)!;
    list.sort((a, b) => lastStop(a).x - lastStop(b).x);
    list.forEach((edge, i) => {
      const t = list.length === 1 ? 0.5 : i / (list.length - 1);
      edge.x2 = box.x + (t - 0.5) * box.w * 0.64;
      edge.y2 = box.y - box.h / 2;
    });
  }

  const routed = new Map(boxes), lanes = fold?.();
  if (across) for (const [id, box] of boxes) boxes.set(id, turnedBox(box));

  // Bounds (self-loops reach 28 px past their box, inside the padding).
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
  for (const box of boxes.values()) {
    minX = Math.min(minX, box.x - box.w / 2);
    maxX = Math.max(maxX, box.x + box.w / 2);
    minY = Math.min(minY, box.y - box.h / 2);
    maxY = Math.max(maxY, box.y + box.h / 2);
  }
  // The paths that go round the lines' ends (turned already).
  for (const { low, gutter, high } of [...lanes?.values() ?? []].flat()) { minX = Math.min(minX, high); maxX = Math.max(maxX, low); minY = Math.min(minY, gutter); maxY = Math.max(maxY, gutter); }
  const pad = 60;
  const fit: ViewBox = {
    x: minX - pad,
    y: minY - pad,
    w: maxX - minX + pad * 2,
    h: maxY - minY + pad * 2,
  };

  // Mean waiting time per real edge, keyed by source>target, so the process map
  // can label edges with time as well as frequency. START/END edges have none.
  const durations = new Map<string, number>();
  for (const edge of data.performance?.edges ?? []) {
    if (edge.stats.count > 0) {
      durations.set(edgeKey(edge.source, edge.target), edge.stats.mean);
    }
  }

  // Render geometry.
  const maxCount = Math.max(...edges.map((e) => e.count));
  const edgeLayouts: EdgeLayout[] = edges.map((edge) => {
    let segments: Segment[], label: Point;
    if (across && edge.source === edge.target) ({ segments, label } = loopBelow(boxes.get(edge.source)!));
    else if (edge.source === edge.target) {
      const loop = selfLoopGeometry(boxes.get(edge.source)!);
      segments = [{ kind: "C", a: loop.p0, c1: loop.p1, c2: loop.p2, b: loop.p3 }];
      label = loop.label;
    } else {
      ({ segments, label } = routedGeometry(edge, via.get(edge) ?? [], routed, lanes?.get(edge)));
      if (across) { segments = segments.map(turnedSegment); label = { x: label.y - 9, y: label.x - 18 }; }
    }
    const last = segments[segments.length - 1] as Extract<Segment, { kind: "C" }>;
    const geo = { p0: last.a, p1: last.c1, p2: last.c2, p3: last.b, label };
    const width = 1 + 4.5 * Math.sqrt(edge.count / maxCount);

    const tip = geo.p3;
    const before = cubicPoint(geo.p0, geo.p1, geo.p2, geo.p3, 0.96);
    const angle = Math.atan2(tip.y - before.y, tip.x - before.x);
    const size = 5 + width * 1.1;
    const half = 2.6 + width * 0.55;
    const bx = tip.x - Math.cos(angle) * size;
    const by = tip.y - Math.sin(angle) * size;
    const nx = -Math.sin(angle);
    const ny = Math.cos(angle);

    return {
      key: edgeKey(edge.source, edge.target),
      source: edge.source,
      target: edge.target,
      count: edge.count,
      back: edge.back ?? false,
      path: segmentsPath(segments),
      headPoints: `${tip.x},${tip.y} ${bx + nx * half},${by + ny * half} ${bx - nx * half},${by - ny * half}`,
      label: geo.label,
      width,
      opacity: 0.3 + 0.65 * (edge.count / maxCount),
      duration: durations.get(edgeKey(edge.source, edge.target)),
    };
  });

  const nodes: NodeLayout[] = data.activities.flatMap((activity, id) => {
    const box = boxes.get(id);
    return box ? [{ id, name: activity.name, lines: boxOf(id).lines, count: activity.count, ...box }] : [];
  });

  const terminals: TerminalLayout[] = [
    { id: START, label: "START", ...boxes.get(START)! },
    { id: END, label: "END", ...boxes.get(END)! },
  ];

  return { nodes, terminals, edges: edgeLayouts, fit, showLabels: edges.length <= MOST_LABELLED, ...(across ? { across } : {}), ...(fold ? { folded: true } : {}) };
}
