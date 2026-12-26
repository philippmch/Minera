import { type OcelDiscoveryResult } from "./types";

/** The two object-centric graph projections rendered by this module. */
export type OcelGraphKind = "etot" | "otg";
export type OcelGraphRankDirection = "TB" | "BT" | "LR" | "RL";

export interface EtotGraphData {
  activities?: unknown;
  object_types?: unknown;
  edges?: unknown;
}

export interface OtgGraphData {
  object_types?: unknown;
  edges?: unknown;
}

export type OcelGraphInput = OcelDiscoveryResult | EtotGraphData | OtgGraphData;

export interface OcelGraphLayoutOptions {
  kind?: OcelGraphKind;
  rankDirection?: OcelGraphRankDirection;
  frequencyThreshold?: number;
  maxNodes?: number;
  maxEdges?: number;
  annotations?: boolean;
  /** Object types around an oval instead of in ranks, with one line for all relations of a pair ("otg" only). */
  around?: boolean;
  /** Only the edges of this relation, by its native name ("otg" only). */
  relation?: string;
}

export interface OcelGraphNodeLayout {
  id: number;
  name: string;
  displayName: string;
  kind: "activity" | "object_type";
  metric: number;
  metricText: string;
  x: number;
  y: number;
  w: number;
  h: number;
  rank: number;
}

export interface OcelGraphEdgeLayout {
  key: string;
  source: number;
  target: number;
  sourceName: string;
  targetName: string;
  relation: string;
  frequency: number;
  frequencyText: string;
  path: string;
  headPoints: string;
  label: { x: number; y: number };
  /** Set where the layout already placed the label: centred on this point, clear of the other labels. */
  labelPlaced?: boolean;
  width: number;
  opacity: number;
  back: boolean;
}

export interface OcelGraphLayout {
  kind: OcelGraphKind;
  nodes: OcelGraphNodeLayout[];
  edges: OcelGraphEdgeLayout[];
  fit: { x: number; y: number; w: number; h: number };
  rankDirection: OcelGraphRankDirection;
  frequencyThreshold: number;
  inputNodeCount: number;
  inputEdgeCount: number;
  truncatedNodes: boolean;
  truncatedEdges: boolean;
  showLabels: boolean;
}

interface Point {
  x: number;
  y: number;
}

interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

interface CandidateNode {
  key: string;
  name: string;
  kind: "activity" | "object_type";
  metric: number;
}

interface CandidateEdge {
  key: string;
  source: string;
  target: string;
  relation: string;
  frequency: number;
}

export const OCEL_GRAPH_MAX_NODES = 120;
export const OCEL_GRAPH_MAX_EDGES = 360;

function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

function asArray(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

function asRecord(value: unknown): Record<string, unknown> {
  return isRecord(value) ? value : {};
}

function text(value: unknown): string | null {
  return typeof value === "string" && value.length > 0 ? value : null;
}

function finiteNonNegative(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value)
    ? Math.max(0, value)
    : 0;
}

function compareText(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function displayName(name: string): string {
  const max = 28;
  return name.length > max ? `${name.slice(0, max - 1)}…` : name;
}

function normalizedLimit(value: number | undefined, fallback: number): number {
  if (value === undefined || !Number.isFinite(value)) return fallback;
  return Math.max(0, Math.min(Math.floor(value), fallback));
}

function normalizedThreshold(value: number | undefined): number {
  return value !== undefined && Number.isFinite(value) ? Math.max(0, value) : 0;
}

function unwrap(input: OcelGraphInput, requestedKind?: OcelGraphKind): {
  kind: OcelGraphKind;
  graph: EtotGraphData | OtgGraphData;
} {
  if (isRecord(input) && input.family === "OCEL_DISCOVERY" && isRecord(input.result)) {
    const kind = input.variant === "etot" || input.variant === "otg"
      ? input.variant
      : requestedKind ?? "etot";
    return { kind, graph: input.result as EtotGraphData | OtgGraphData };
  }
  return { kind: requestedKind ?? "etot", graph: input as EtotGraphData | OtgGraphData };
}

function numberText(value: number): string {
  return value.toLocaleString("en-US", { maximumFractionDigits: 3 });
}

/** The relations a graph of object types holds with how many pairs of types each links, most pairs first. */
export function ocelGraphRelations(input: OcelGraphInput): Array<{ relation: string; pairs: number }> {
  const { kind, graph } = unwrap(input, "otg");
  if (kind !== "otg") return [];
  const pairs = new Map<string, number>();
  for (const edge of graphCandidates("otg", graph).edges) {
    pairs.set(edge.relation, (pairs.get(edge.relation) ?? 0) + 1);
  }
  return [...pairs].map(([relation, count]) => ({ relation, pairs: count }))
    .sort((a, b) => b.pairs - a.pairs || compareText(a.relation, b.relation));
}

function arrowPoints(end: Point, before: Point): string {
  const dx = end.x - before.x;
  const dy = end.y - before.y;
  const length = Math.hypot(dx, dy);
  if (!Number.isFinite(length) || length < 0.001) {
    return `${end.x},${end.y - 5} ${end.x + 5},${end.y + 5} ${end.x - 5},${end.y + 5}`;
  }
  const ux = dx / length;
  const uy = dy / length;
  const size = 8;
  const baseX = end.x - ux * size;
  const baseY = end.y - uy * size;
  const px = -uy * 4;
  const py = ux * 4;
  return `${end.x},${end.y} ${baseX + px},${baseY + py} ${baseX - px},${baseY - py}`;
}

function cubicPoint(p0: Point, p1: Point, p2: Point, p3: Point, t: number): Point {
  const u = 1 - t;
  return {
    x: u * u * u * p0.x + 3 * u * u * t * p1.x + 3 * u * t * t * p2.x + t * t * t * p3.x,
    y: u * u * u * p0.y + 3 * u * u * t * p1.y + 3 * u * t * t * p2.y + t * t * t * p3.y,
  };
}

function edgeGeometry(source: Box, target: Box, back: boolean,
                     direction: OcelGraphRankDirection, labelAt = 0.5): {
  path: string;
  headPoints: string;
  label: Point;
} {
  if (source.x === target.x && source.y === target.y) {
    const radius = 34;
    const p0 = { x: source.x + source.w / 2, y: source.y - source.h * 0.2 };
    const p1 = { x: source.x + source.w / 2 + radius, y: source.y - source.h * 0.9 };
    const p2 = { x: source.x + source.w / 2 + radius, y: source.y + source.h * 0.9 };
    const p3 = { x: source.x + source.w / 2, y: source.y + source.h * 0.2 };
    const mid = cubicPoint(p0, p1, p2, p3, 0.5);
    return {
      path: `M ${p0.x} ${p0.y} C ${p1.x} ${p1.y}, ${p2.x} ${p2.y}, ${p3.x} ${p3.y}`,
      headPoints: arrowPoints(p3, p2),
      label: { x: mid.x + 5, y: mid.y },
    };
  }
  const horizontal = direction === "LR" || direction === "RL";
  let p0: Point;
  let p3: Point;
  if (horizontal) {
    const sign = target.x >= source.x ? 1 : -1;
    p0 = { x: source.x + sign * source.w / 2, y: source.y };
    p3 = { x: target.x - sign * target.w / 2, y: target.y };
  } else {
    const sign = target.y >= source.y ? 1 : -1;
    p0 = { x: source.x, y: source.y + sign * source.h / 2 };
    p3 = { x: target.x, y: target.y - sign * target.h / 2 };
  }
  const bend = back
    ? 46
    : Math.min(54, Math.max(22, Math.abs(horizontal ? p3.x - p0.x : p3.y - p0.y) * 0.35));
  const p1 = horizontal
    ? { x: p0.x + (p3.x >= p0.x ? bend : -bend), y: p0.y }
    : { x: p0.x, y: p0.y + (p3.y >= p0.y ? bend : -bend) };
  const p2 = horizontal
    ? { x: p3.x - (p3.x >= p0.x ? bend : -bend), y: p3.y }
    : { x: p3.x, y: p3.y - (p3.y >= p0.y ? bend : -bend) };
  const mid = cubicPoint(p0, p1, p2, p3, labelAt);
  return {
    path: `M ${p0.x} ${p0.y} C ${p1.x} ${p1.y}, ${p2.x} ${p2.y}, ${p3.x} ${p3.y}`,
    headPoints: arrowPoints(p3, p2),
    label: { x: mid.x + (horizontal ? 0 : 7), y: mid.y + (horizontal ? -6 : 0) },
  };
}

const LABEL_LINE = 13;
const LABEL_LETTER = 6.1;

/** Where the line from a box's centre towards a point leaves the box. */
function boxExit(box: Box, towards: Point): Point {
  const dx = towards.x - box.x;
  const dy = towards.y - box.y;
  if (dx === 0 && dy === 0) return { x: box.x, y: box.y };
  const scale = Math.min(box.w / 2 / Math.max(Math.abs(dx), 1e-9), box.h / 2 / Math.max(Math.abs(dy), 1e-9));
  return { x: box.x + dx * scale, y: box.y + dy * scale };
}

/**
 * Boxes evenly around an oval, the first at the top, with room between them for the labels of their lines, which have
 * up to `labelLines` lines of text.
 */
function ovalBoxes(widths: readonly number[], height: number, labelLines: number): Map<number, Box> {
  const count = widths.length;
  const widest = Math.max(96, ...widths);
  const spread = 1 + 0.2 * Math.min(4, Math.max(0, labelLines - 1));
  const radiusX = count < 2 ? 0 : spread * Math.max(widest * 1.5, count * widest * 0.36);
  const radiusY = count < 2 ? 0 : spread * Math.max(130, count * 36);
  return new Map(widths.map((w, id) => {
    // Two types stand side by side.
    const angle = count === 2 ? Math.PI * (1 + id) : -Math.PI / 2 + (2 * Math.PI * id) / count;
    return [id, { x: radiusX * Math.cos(angle), y: radiusY * Math.sin(angle), w, h: height }];
  }));
}

interface PairLine {
  path: string;
  headPoints: string;
  at: (t: number) => Point;
}

/** A slightly bent line between two boxes; the lines of the two directions bend to different sides. */
function pairLine(source: Box, target: Box): PairLine {
  if (source === target) {
    // A type related to itself: a loop on the side away from the middle.
    const side = source.y > 1 ? 1 : -1;
    const y = source.y + side * source.h / 2;
    const p0 = { x: source.x - 16, y };
    const p1 = { x: source.x - 34, y: y + side * 44 };
    const p2 = { x: source.x + 34, y: y + side * 44 };
    const p3 = { x: source.x + 16, y };
    return {
      path: `M ${p0.x} ${p0.y} C ${p1.x} ${p1.y}, ${p2.x} ${p2.y}, ${p3.x} ${p3.y}`,
      headPoints: arrowPoints(p3, p2),
      at: (t) => cubicPoint(p0, p1, p2, p3, t),
    };
  }
  const dx = target.x - source.x;
  const dy = target.y - source.y;
  const length = Math.max(1, Math.hypot(dx, dy));
  const bend = Math.min(26, length * 0.09);
  const middle = { x: source.x + dx / 2 - (dy / length) * bend, y: source.y + dy / 2 + (dx / length) * bend };
  const start = boxExit(source, middle);
  const end = boxExit(target, middle);
  // The same curve as a cubic one, so that cubicPoint finds its points.
  const p1 = { x: start.x + (middle.x - start.x) * 2 / 3, y: start.y + (middle.y - start.y) * 2 / 3 };
  const p2 = { x: end.x + (middle.x - end.x) * 2 / 3, y: end.y + (middle.y - end.y) * 2 / 3 };
  return {
    path: `M ${start.x} ${start.y} C ${p1.x} ${p1.y}, ${p2.x} ${p2.y}, ${end.x} ${end.y}`,
    headPoints: arrowPoints(end, p2),
    at: (t) => cubicPoint(start, p1, p2, end, t),
  };
}

function overlap(a: Box, b: Box): number {
  const x = Math.min(a.x + a.w / 2, b.x + b.w / 2) - Math.max(a.x - a.w / 2, b.x - b.w / 2);
  const y = Math.min(a.y + a.h / 2, b.y + b.h / 2) - Math.max(a.y - a.h / 2, b.y - b.h / 2);
  return x > 0 && y > 0 ? x * y : 0;
}

/**
 * Draws the edges between types around an oval: the relations of one pair and direction share a line, and their
 * labels stand as one block on it, moved along the line to where they cover no box and no other label.
 */
function drawAround(edges: OcelGraphEdgeLayout[], boxes: Map<number, Box>, named: boolean): Box[] {
  const lines = new Map<string, OcelGraphEdgeLayout[]>();
  for (const edge of edges) {
    const key = `${edge.source} ${edge.target}`;
    const line = lines.get(key);
    if (line) line.push(edge);
    else lines.set(key, [edge]);
  }
  const taken: Box[] = [...boxes.values()].map((box) => ({ ...box, w: box.w + 8, h: box.h + 6 }));
  const labels: Box[] = [];
  // The largest blocks choose first: they are the hardest to place.
  for (const group of [...lines.values()].sort((a, b) => b.length - a.length)) {
    const line = pairLine(boxes.get(group[0].source)!, boxes.get(group[0].target)!);
    const w = Math.max(...group.map((edge) => ((named ? edge.relation.length : 0) + edge.frequencyText.length) * LABEL_LETTER)) + 6;
    const h = group.length * LABEL_LINE;
    let best: Box | null = null;
    let least = Infinity;
    for (const t of [0.5, 0.42, 0.58, 0.34, 0.66, 0.27, 0.73, 0.2, 0.8]) {
      const point = line.at(t);
      const box = { x: point.x, y: point.y, w, h };
      const covered = taken.reduce((sum, other) => sum + overlap(box, other), 0);
      if (covered < least) { best = box; least = covered; }
      if (covered === 0) break;
    }
    taken.push(best!);
    labels.push(best!);
    group.forEach((edge, index) => {
      edge.path = line.path;
      edge.headPoints = line.headPoints;
      edge.label = { x: best!.x, y: best!.y - h / 2 + LABEL_LINE * (index + 0.5) };
      edge.labelPlaced = true;
      edge.back = false;
    });
  }
  return labels;
}

// Orders each rank's nodes by the mean position of their neighbours in the
// rank before (then after), weighted by edge frequency, so the edges between
// two ranks cross less than in name order (an activity mostly about items
// sits next to "items"). Deterministic: ties keep the current order.
function orderRowsByBarycenter(
  rows: Map<number, number[]>,
  orderedRanks: number[],
  nodes: CandidateNode[],
  edges: CandidateEdge[],
): void {
  if (orderedRanks.length < 2) return;
  const ids = new Map(nodes.map((node, index) => [node.key, index]));
  const neighbours = nodes.map(() => [] as Array<[number, number]>);
  for (const edge of edges) {
    const source = ids.get(edge.source);
    const target = ids.get(edge.target);
    if (source === undefined || target === undefined || source === target) continue;
    const weight = Math.max(edge.frequency, 1e-9);
    neighbours[source].push([target, weight]);
    neighbours[target].push([source, weight]);
  }
  const position = new Map<number, number>();
  const place = (row: number[]) => row.forEach((id, index) => position.set(id, index));
  for (const rank of orderedRanks) place(rows.get(rank)!);
  const reorder = (rank: number, reference: number) => {
    const row = rows.get(rank)!;
    const inReference = new Set(rows.get(reference)!);
    const keyed = row.map((id, index) => {
      let sum = 0;
      let weight = 0;
      for (const [other, w] of neighbours[id]) {
        if (!inReference.has(other)) continue;
        sum += position.get(other)! * w;
        weight += w;
      }
      return { id, index, key: weight > 0 ? sum / weight : index * (rows.get(reference)!.length / Math.max(1, row.length)) };
    });
    keyed.sort((a, b) => a.key - b.key || a.index - b.index);
    const ordered = keyed.map((entry) => entry.id);
    rows.set(rank, ordered);
    place(ordered);
  };
  for (let sweep = 0; sweep < 3; ++sweep) {
    for (let i = 1; i < orderedRanks.length; ++i) reorder(orderedRanks[i], orderedRanks[i - 1]);
    for (let i = orderedRanks.length - 2; i >= 0; --i) reorder(orderedRanks[i], orderedRanks[i + 1]);
  }
}

function rankNodes(nodes: CandidateNode[], edges: CandidateEdge[]): {
  ranks: number[];
  backKeys: Set<string>;
} {
  const ids = new Map(nodes.map((node, index) => [node.key, index]));
  const adjacency = nodes.map(() => [] as number[]);
  for (const edge of edges) {
    const source = ids.get(edge.source);
    const target = ids.get(edge.target);
    if (source === undefined || target === undefined) continue;
    adjacency[source].push(target);
  }
  for (const row of adjacency) row.sort((a, b) => a - b);
  const state = nodes.map(() => 0);
  const backKeys = new Set<string>();
  const visit = (source: number) => {
    state[source] = 1;
    for (const target of adjacency[source]) {
      const key = `${source}\u0000${target}`;
      if (state[target] === 1) backKeys.add(key);
      else if (state[target] === 0) visit(target);
    }
    state[source] = 2;
  };
  for (let id = 0; id < nodes.length; ++id) if (state[id] === 0) visit(id);

  const forward = nodes.map(() => [] as number[]);
  for (const edge of edges) {
    const source = ids.get(edge.source);
    const target = ids.get(edge.target);
    if (source === undefined || target === undefined ||
        backKeys.has(`${source}\u0000${target}`)) continue;
    forward[source].push(target);
  }
  const indegree = forward.map(() => 0);
  for (const row of forward) for (const target of row) indegree[target]++;
  const queue = indegree.map((degree, id) => degree === 0 ? id : -1)
    .filter((id) => id >= 0);
  // A strongly connected component can leave no zero-indegree node after
  // removing DFS back edges. Starting those components at rank zero keeps the
  // geometry finite and still leaves the original edge visible as a return.
  if (queue.length === 0 && nodes.length > 0) queue.push(0);
  const ranks = nodes.map(() => 0);
  for (let cursor = 0; cursor < queue.length; ++cursor) {
    const source = queue[cursor];
    for (const target of forward[source]) {
      ranks[target] = Math.max(ranks[target], ranks[source] + 1);
      if (--indegree[target] === 0) queue.push(target);
    }
  }
  for (let id = 0; id < nodes.length; ++id) {
    if (indegree[id] > 0 && !queue.includes(id)) {
      queue.push(id);
      ranks[id] = 0;
    }
  }
  for (let cursor = 0; cursor < queue.length; ++cursor) {
    const source = queue[cursor];
    for (const target of forward[source]) {
      ranks[target] = Math.max(ranks[target], ranks[source] + 1);
      if (indegree[target] > 0) indegree[target] = 0;
    }
  }
  return { ranks, backKeys };
}

function graphCandidates(kind: OcelGraphKind, graph: EtotGraphData | OtgGraphData, relation?: string): {
  nodes: CandidateNode[];
  edges: CandidateEdge[];
} {
  const nodes = new Map<string, CandidateNode>();
  const edges: CandidateEdge[] = [];
  const ensure = (key: string, name: string, nodeKind: CandidateNode["kind"]) => {
    const existing = nodes.get(key);
    if (existing) return existing;
    const created: CandidateNode = { key, name, kind: nodeKind, metric: 0 };
    nodes.set(key, created);
    return created;
  };
  if (kind === "etot") {
    const etot = graph as EtotGraphData;
    for (const activity of asArray(etot.activities)) {
      const name = text(activity);
      if (name !== null) ensure(`activity:${name}`, name, "activity");
    }
    for (const objectType of asArray(etot.object_types)) {
      const name = text(objectType);
      if (name !== null) ensure(`object:${name}`, name, "object_type");
    }
    for (const raw of asArray(etot.edges)) {
      const edge = asRecord(raw);
      const activity = text(edge.activity);
      const objectType = text(edge.object_type);
      if (activity === null || objectType === null) continue;
      const source = ensure(`activity:${activity}`, activity, "activity");
      const target = ensure(`object:${objectType}`, objectType, "object_type");
      const frequency = finiteNonNegative(edge.frequency);
      source.metric += frequency;
      target.metric += frequency;
      edges.push({
        key: `${source.key}\u0000${target.key}`,
        source: source.key,
        target: target.key,
        relation: "event-to-object-type",
        frequency,
      });
    }
  } else {
    const otg = graph as OtgGraphData;
    for (const objectType of asArray(otg.object_types)) {
      const name = text(objectType);
      if (name !== null) ensure(`object:${name}`, name, "object_type");
    }
    for (const raw of asArray(otg.edges)) {
      const edge = asRecord(raw);
      const sourceType = text(edge.source_type);
      const targetType = text(edge.target_type);
      if (sourceType === null || targetType === null) continue;
      if (relation !== undefined && (text(edge.relation) ?? "relation") !== relation) continue;
      const source = ensure(`object:${sourceType}`, sourceType, "object_type");
      const target = ensure(`object:${targetType}`, targetType, "object_type");
      const frequency = finiteNonNegative(edge.frequency);
      source.metric += frequency;
      target.metric += frequency;
      edges.push({
        key: `${source.key}\u0000${edge.relation ?? ""}\u0000${target.key}`,
        source: source.key,
        target: target.key,
        relation: text(edge.relation) ?? "relation",
        frequency,
      });
    }
  }
  const deduplicated = new Map<string, CandidateEdge>();
  for (const edge of edges) {
    const existing = deduplicated.get(edge.key);
    if (existing) existing.frequency += edge.frequency;
    else deduplicated.set(edge.key, { ...edge });
  }
  return {
    nodes: [...nodes.values()].sort((a, b) => compareText(a.key, b.key)),
    edges: [...deduplicated.values()].sort((a, b) =>
      compareText(a.source, b.source) || compareText(a.target, b.target) ||
      compareText(a.relation, b.relation)),
  };
}

/** Build deterministic, bounded SVG geometry for an ETOT or OTG projection. */
export function computeOcelGraphLayout(
  input: OcelGraphInput,
  options: OcelGraphLayoutOptions = {},
): OcelGraphLayout {
  const { kind, graph } = unwrap(input, options.kind);
  const requestedDirection = options.rankDirection ?? "TB";
  const rankDirection: OcelGraphRankDirection =
    ["TB", "BT", "LR", "RL"].includes(requestedDirection)
      ? requestedDirection
      : "TB";
  const frequencyThreshold = normalizedThreshold(options.frequencyThreshold);
  const maxNodes = normalizedLimit(options.maxNodes, OCEL_GRAPH_MAX_NODES);
  const maxEdges = normalizedLimit(options.maxEdges, OCEL_GRAPH_MAX_EDGES);
  const candidates = graphCandidates(kind, graph, options.relation);
  const rankedNodes = candidates.nodes
    .filter((node) => node.metric >= 0)
    .sort((a, b) => b.metric - a.metric || compareText(a.key, b.key));
  // Select by metric first, then restore lexical key order so node ids and
  // serialized geometry do not depend on the ranking scores.
  const selectedNodes = rankedNodes.slice(0, maxNodes)
    .sort((a, b) => compareText(a.key, b.key));
  const selectedKeys = new Set(selectedNodes.map((node) => node.key));
  const truncatedNodes = rankedNodes.length > selectedNodes.length;
  const rankedEdges = candidates.edges
    .filter((edge) => edge.frequency >= frequencyThreshold &&
      selectedKeys.has(edge.source) && selectedKeys.has(edge.target))
    .sort((a, b) => b.frequency - a.frequency || compareText(a.key, b.key));
  const selectedEdges = rankedEdges.slice(0, maxEdges);
  const truncatedEdges = rankedEdges.length > selectedEdges.length;
  const nodeByKey = new Map(selectedNodes.map((node) => [node.key, node]));
  const { ranks: rawRanks, backKeys } = rankNodes(selectedNodes, selectedEdges);

  const nodeWidths = selectedNodes.map((node) => {
    const labelWidth = Math.max(node.name.length * 7.1,
      `frequency: ${numberText(node.metric)}`.length * 6.4);
    return Math.max(96, Math.min(260, Math.ceil(labelWidth + 30)));
  });
  const horizontal = rankDirection === "LR" || rankDirection === "RL";
  // Side by side in a row the boxes need room for their labels; stacked in a
  // column (left to right) they only need a little air, and the gap between
  // the columns holds the edges' count labels.
  const rowGap = horizontal ? 18 : 44;
  const rowHeight = 46;
  const rankGap = horizontal ? (kind === "etot" ? 220 : 140) : 72;
  const rows = new Map<number, number[]>();
  for (let id = 0; id < selectedNodes.length; ++id) {
    const row = rows.get(rawRanks[id]);
    if (row) row.push(id);
    else rows.set(rawRanks[id], [id]);
  }
  const orderedRanks = [...rows.keys()].sort((a, b) => a - b);
  orderRowsByBarycenter(rows, orderedRanks, selectedNodes, selectedEdges);
  const rankOffsets = new Map<number, number>();
  let rankCursor = 0;
  for (const rank of orderedRanks) {
    const row = rows.get(rank)!;
    rankOffsets.set(rank, rankCursor);
    const rankSize = horizontal
      ? Math.max(rowHeight, ...row.map((id) => nodeWidths[id]))
      : rowHeight;
    rankCursor += rankSize + rankGap;
  }
  const extentWidth = Math.max(96, ...[...rows.values()].map((row) =>
    row.reduce((sum, id) => sum + nodeWidths[id], 0) +
    rowGap * Math.max(0, row.length - 1)));
  const rankExtent = Math.max(0, rankCursor - (rows.size > 0 ? rankGap : 0));
  const extentHeight = horizontal
    ? Math.max(rowHeight, ...[...rows.values()].map((row) =>
      row.length * rowHeight + rowGap * Math.max(0, row.length - 1)))
    : Math.max(rowHeight, rankExtent);
  const horizontalExtent = horizontal ? Math.max(96, rankExtent) : extentWidth;
  const around = options.around === true && kind === "otg";
  const pairLines = new Map<string, number>();
  if (around) for (const edge of selectedEdges) {
    const pair = `${edge.source}\u0000${edge.target}`;
    pairLines.set(pair, (pairLines.get(pair) ?? 0) + 1);
  }
  const boxes = around ? ovalBoxes(nodeWidths, rowHeight, Math.max(1, ...pairLines.values())) : new Map<number, Box>();
  for (const rank of around ? [] : orderedRanks) {
    const row = rows.get(rank)!;
    if (horizontal) {
      const totalHeight = row.length * rowHeight + rowGap * Math.max(0, row.length - 1);
      let y = (extentHeight - totalHeight) / 2;
      const rankSize = Math.max(rowHeight, ...row.map((id) => nodeWidths[id]));
      for (const id of row) {
        const x = (rankOffsets.get(rank) ?? 0) + rankSize / 2;
        const point = { x: rankDirection === "RL" ? horizontalExtent - x : x,
          y: y + rowHeight / 2 };
        boxes.set(id, { x: point.x, y: point.y, w: nodeWidths[id], h: rowHeight });
        y += rowHeight + rowGap;
      }
    } else {
      const rowWidth = row.reduce((sum, id) => sum + nodeWidths[id], 0) +
        rowGap * Math.max(0, row.length - 1);
      let x = (extentWidth - rowWidth) / 2;
      for (const id of row) {
        const width = nodeWidths[id];
        const y = (rankOffsets.get(rank) ?? 0) + rowHeight / 2;
        const point = { x: x + width / 2,
          y: rankDirection === "BT" ? extentHeight - y : y };
        boxes.set(id, { x: point.x, y: point.y, w: width, h: rowHeight });
        x += width + rowGap;
      }
    }
  }
  const maxFrequency = Math.max(1, ...selectedEdges.map((edge) => edge.frequency));
  const nodeIndex = new Map(selectedNodes.map((node, index) => [node.key, index]));
  const edges: OcelGraphEdgeLayout[] = selectedEdges.map((edge) => {
    const source = nodeIndex.get(edge.source)!;
    const target = nodeIndex.get(edge.target)!;
    const back = backKeys.has(`${source}\u0000${target}`);
    // Many activities share few object types, so the edges meet at the types:
    // their counts sit near the activity end, where the edges are apart.
    const geometry = edgeGeometry(boxes.get(source)!, boxes.get(target)!, back, rankDirection,
      kind === "etot" ? 0.2 : 0.5);
    return {
      key: edge.key,
      source,
      target,
      sourceName: nodeByKey.get(edge.source)!.name,
      targetName: nodeByKey.get(edge.target)!.name,
      relation: edge.relation,
      frequency: edge.frequency,
      frequencyText: numberText(edge.frequency),
      path: geometry.path,
      headPoints: geometry.headPoints,
      label: geometry.label,
      width: 1.1 + 3.1 * Math.sqrt(edge.frequency / maxFrequency),
      opacity: 0.52 + 0.44 * Math.sqrt(edge.frequency / maxFrequency),
      back,
    };
  });
  // Counts of edges leaving one activity start at the same point: stack them
  // in the order of their targets so none prints over another.
  if (kind === "etot") {
    const bySource = new Map<number, OcelGraphEdgeLayout[]>();
    for (const edge of edges) {
      if (edge.source === edge.target) continue;
      const group = bySource.get(edge.source);
      if (group) group.push(edge);
      else bySource.set(edge.source, [edge]);
    }
    const across = horizontal ? "y" : "x";
    const gap = horizontal ? 13 : 26;
    for (const group of bySource.values()) {
      if (group.length < 2) continue;
      group.sort((a, b) => a.label[across] - b.label[across] || a.target - b.target);
      for (let i = 1; i < group.length; ++i) {
        const before = group[i - 1].label[across];
        if (group[i].label[across] < before + gap) group[i].label = { ...group[i].label, [across]: before + gap };
      }
    }
  }
  const labelBoxes = around ? drawAround(edges, boxes, options.relation === undefined) : [];
  const nodes: OcelGraphNodeLayout[] = selectedNodes.map((node, id) => {
    const box = boxes.get(id) ?? { x: 0, y: 0, w: 96, h: rowHeight };
    return {
      id,
      name: node.name,
      displayName: displayName(node.name),
      kind: node.kind,
      metric: node.metric,
      metricText: numberText(node.metric),
      x: box.x,
      y: box.y,
      w: box.w,
      h: box.h,
      rank: rawRanks[id] ?? 0,
    };
  });
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  for (const node of nodes) {
    minX = Math.min(minX, node.x - node.w / 2);
    maxX = Math.max(maxX, node.x + node.w / 2);
    minY = Math.min(minY, node.y - node.h / 2);
    maxY = Math.max(maxY, node.y + node.h / 2);
  }
  for (const label of labelBoxes) {
    minX = Math.min(minX, label.x - label.w / 2);
    maxX = Math.max(maxX, label.x + label.w / 2);
    minY = Math.min(minY, label.y - label.h / 2);
    maxY = Math.max(maxY, label.y + label.h / 2);
  }
  if (nodes.length === 0) {
    minX = -48;
    maxX = 48;
    minY = -32;
    maxY = 32;
  }
  const pad = 58;
  return {
    kind,
    nodes,
    edges,
    fit: {
      x: minX - pad,
      y: minY - pad,
      w: Math.max(1, maxX - minX + pad * 2),
      h: Math.max(1, maxY - minY + pad * 2),
    },
    rankDirection,
    frequencyThreshold,
    inputNodeCount: candidates.nodes.length,
    inputEdgeCount: candidates.edges.length,
    truncatedNodes,
    truncatedEdges,
    showLabels: options.annotations ?? selectedEdges.length <= 100,
  };
}
