import { formatDuration, type OcelDiscoveryResult } from "./types";

/** The activity-side metrics exposed by the object-centric graph export. */
export type OcdfgActivityMetric =
  | "events"
  | "unique_objects"
  | "event_objects"
  | "total_objects";

/** The edge-side metrics exposed by the object-centric graph export. */
export type OcdfgEdgeMetric =
  | "event_couples"
  | "unique_objects"
  | "event_objects"
  | "total_objects"
  | "performance";

export type OcdfgPerformanceAggregation = "mean" | "median" | "min" | "max";
export type OcdfgRankDirection = "TB" | "BT" | "LR" | "RL";

/**
 * A deliberately loose structural view of the validated JSON graph.  The
 * public result envelope currently keeps `result` as a generic record, while
 * the graph serializer has a stable shape.  Keeping this view local lets the
 * renderer tolerate older exports without weakening the shared result
 * validator.
 */
export interface OcdfgActivityMetricData {
  events?: unknown;
  unique_objects?: unknown;
  event_objects?: unknown;
  total_objects?: unknown;
}

export interface OcdfgEdgeMetricData extends OcdfgActivityMetricData {
  source_activity?: unknown;
  target_activity?: unknown;
  event_couples?: unknown;
  performance?: unknown;
  performance_event_couples?: unknown;
  performance_total_objects?: unknown;
}

export interface OcdfgGraphData {
  activities?: unknown;
  object_types?: unknown;
  activities_indep?: unknown;
  activities_ot?: unknown;
  start_activities?: unknown;
  edges?: unknown;
  /** One entry for each flow, over all the object types that take it (the answer of counts). */
  merged_edges?: unknown;
  performance_computed?: unknown;
}

export type OcdfgInput = OcelDiscoveryResult | OcdfgGraphData;

export interface OcdfgLayoutOptions {
  activityMetric?: OcdfgActivityMetric;
  edgeMetric?: OcdfgEdgeMetric;
  activityThreshold?: number;
  edgeThreshold?: number;
  performanceAggregation?: OcdfgPerformanceAggregation;
  rankDirection?: OcdfgRankDirection;
  /** Maximum number of visible activities. Defaults to MAX_NODES. */
  maxNodes?: number;
  /** Maximum number of visible edges. Defaults to MAX_EDGES. */
  maxEdges?: number;
  /**
   * Draw the main flows alone: the most frequent ones, and for every activity
   * the most frequent way into and out of it.
   */
  mainFlows?: boolean;
  /** Force labels on/off; otherwise labels are bounded for dense graphs. */
  annotations?: boolean;
}

export const OCDFG_MAX_NODES = 80;
export const OCDFG_MAX_EDGES = 240;

export interface OcdfgNodeLayout {
  id: number;
  name: string;
  /** Short label used inside the SVG box; the full name is in the title. */
  displayName: string;
  metric: number;
  metricText: string;
  x: number;
  y: number;
  w: number;
  h: number;
  rank: number;
  objectTypes: string[];
}

export interface OcdfgEdgeLayout {
  key: string;
  source: number;
  target: number;
  sourceName: string;
  targetName: string;
  metric: number;
  metricText: string;
  metricAvailable: boolean;
  objectTypes: string[];
  path: string;
  headPoints: string;
  label: { x: number; y: number };
  width: number;
  opacity: number;
  back: boolean;
}

export interface OcdfgLayout {
  nodes: OcdfgNodeLayout[];
  edges: OcdfgEdgeLayout[];
  fit: { x: number; y: number; w: number; h: number };
  activityMetric: OcdfgActivityMetric;
  edgeMetric: OcdfgEdgeMetric;
  performanceAggregation: OcdfgPerformanceAggregation;
  rankDirection: OcdfgRankDirection;
  activityMetricLabel: string;
  edgeMetricLabel: string;
  activityThreshold: number;
  edgeThreshold: number;
  showLabels: boolean;
  inputActivityCount: number;
  inputEdgeCount: number;
  truncatedActivities: boolean;
  truncatedEdges: boolean;
  /** Whether there are more flows between the activities than `mainFlows` draws. */
  hasMoreThanMainFlows: boolean;
}

interface Point {
  x: number;
  y: number;
}

interface MergedEdge {
  source: string;
  target: string;
  objectTypes: Set<string>;
  metric: {
    event_couples: unknown[];
    unique_objects: unknown[];
    event_objects: unknown[];
    total_objects: unknown[];
    performance: number[];
  };
}

/** A flow as the answer of counts holds it (`summary=true`). */
interface CountedEdge {
  source: string;
  target: string;
  objectTypes: Set<string>;
  counts: OcdfgEdgeMetricData;
}

interface CandidateEdge {
  /** How often the flow happens, whatever the edges show. */
  times: number;
  source: string;
  target: string;
  objectTypes: string[];
  value: number | null;
}

const ACTIVITY_LABELS: Record<OcdfgActivityMetric, string> = {
  events: "events",
  unique_objects: "unique objects",
  event_objects: "event-object pairs",
  total_objects: "total-object pairs",
};

const EDGE_LABELS: Record<Exclude<OcdfgEdgeMetric, "performance">, string> = {
  event_couples: "event couples",
  unique_objects: "unique objects",
  event_objects: "event-object triples",
  total_objects: "total-object triples",
};

const ACTIVITY_METRICS: readonly OcdfgActivityMetric[] = [
  "events", "unique_objects", "event_objects", "total_objects",
];
const EDGE_METRICS: readonly OcdfgEdgeMetric[] = [
  "event_couples", "unique_objects", "event_objects", "total_objects", "performance",
];
const PERFORMANCE_AGGREGATIONS: readonly OcdfgPerformanceAggregation[] = [
  "mean", "median", "min", "max",
];
const RANK_DIRECTIONS: readonly OcdfgRankDirection[] = ["TB", "BT", "LR", "RL"];

function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

function asArray(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

function asRecord(value: unknown): Record<string, unknown> {
  return isRecord(value) ? value : {};
}

function asMetric(value: unknown): OcdfgActivityMetricData {
  return isRecord(value) ? value as OcdfgActivityMetricData : {};
}

function asEdgeMetric(value: unknown): OcdfgEdgeMetricData {
  return isRecord(value) ? value as OcdfgEdgeMetricData : {};
}

function stringValue(value: unknown): string | null {
  return typeof value === "string" && value.length > 0 ? value : null;
}

function uniqueKey(value: unknown): string {
  if (typeof value === "string") return `s:${value}`;
  if (typeof value === "number" && Number.isFinite(value)) return `n:${value}`;
  try {
    return `j:${JSON.stringify(value)}`;
  } catch {
    return `x:${String(value)}`;
  }
}

function uniqueValues(values: readonly unknown[]): unknown[] {
  const seen = new Set<string>();
  const result: unknown[] = [];
  for (const value of values) {
    const key = uniqueKey(value);
    if (seen.has(key)) continue;
    seen.add(key);
    result.push(value);
  }
  return result;
}

function uniqueStrings(values: unknown): string[] {
  const result = new Set<string>();
  for (const value of asArray(values)) {
    const text = stringValue(value);
    if (text !== null) result.add(text);
  }
  return [...result].sort(compareText);
}

function compareText(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function finiteOrNull(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function safeNonNegative(value: number | null): number {
  return value !== null && Number.isFinite(value) ? Math.max(0, value) : 0;
}

function arrayForMetric(metric: OcdfgActivityMetricData, name: Exclude<OcdfgActivityMetric, "events">): unknown[] {
  const selected = asArray(metric[name]);
  if (selected.length > 0 || metric[name] !== undefined) return selected;
  // Older graph exports did not always carry the explicit total-object field.
  if (name === "total_objects") return asArray(metric.event_objects);
  return selected;
}

function countMetric(metric: OcdfgActivityMetricData, name: OcdfgActivityMetric): number {
  const counted = finiteOrNull(metric[name]);
  if (counted !== null) return counted;
  if (name === "events") return uniqueValues(asArray(metric.events)).length;
  return uniqueValues(arrayForMetric(metric, name)).length;
}

function mergedCollection(metric: MergedEdge["metric"], name: Exclude<OcdfgEdgeMetric, "performance">): unknown[] {
  return uniqueValues(metric[name]);
}

function performanceSamples(metric: OcdfgEdgeMetricData): number[] {
  // The compact `performance` field is the canonical total-object projection
  // emitted by the backend.  Specialized projections are compatibility
  // fallbacks for older or hand-authored graph payloads.
  const candidates = [
    metric.performance,
    metric.performance_total_objects,
    metric.performance_event_couples,
  ];
  for (const candidate of candidates) {
    if (candidate === undefined) continue;
    const values = asArray(candidate)
      .map(finiteOrNull)
      .filter((value): value is number => value !== null);
    // Prefer the first non-empty projection, but allow a legacy field to
    // supply samples when a newer projection is present but empty.
    if (values.length > 0) return values;
  }
  return [];
}

/** Aggregate finite performance samples without mutating the source array. */
export function aggregateOcdfgPerformance(
  samples: readonly unknown[],
  aggregation: OcdfgPerformanceAggregation = "mean",
): number | null {
  const values = samples
    .map(finiteOrNull)
    .filter((value): value is number => value !== null);
  if (values.length === 0) return null;
  if (aggregation === "min") {
    let minimum = values[0];
    for (let index = 1; index < values.length; ++index) minimum = Math.min(minimum, values[index]);
    return minimum;
  }
  if (aggregation === "max") {
    let maximum = values[0];
    for (let index = 1; index < values.length; ++index) maximum = Math.max(maximum, values[index]);
    return maximum;
  }
  if (aggregation === "median") {
    const sorted = [...values].sort((a, b) => a - b);
    const middle = Math.floor(sorted.length / 2);
    const median = sorted.length % 2 === 0
      ? (sorted[middle - 1] + sorted[middle]) / 2
      : sorted[middle];
    return Number.isFinite(median) ? median : null;
  }
  const sum = values.reduce((total, value) => total + value, 0);
  return Number.isFinite(sum) ? sum / values.length : null;
}

export function ocdfgActivityMetricLabel(metric: OcdfgActivityMetric): string {
  return ACTIVITY_LABELS[metric];
}

export function ocdfgEdgeMetricLabel(
  metric: OcdfgEdgeMetric,
  aggregation: OcdfgPerformanceAggregation = "mean",
): string {
  return metric === "performance"
    ? `${aggregation} performance`
    : EDGE_LABELS[metric];
}

/** Friendly aliases for callers that prefer the shorter names. */
export const activityMetricLabel = ocdfgActivityMetricLabel;
export const edgeMetricLabel = ocdfgEdgeMetricLabel;

function unwrapGraph(input: OcdfgInput): OcdfgGraphData {
  if (isRecord(input) && input.family === "OCEL_DISCOVERY" && isRecord(input.result)) {
    return input.result as OcdfgGraphData;
  }
  return input as OcdfgGraphData;
}

function normalizedLimit(value: number | undefined, fallback: number): number {
  if (value === undefined || !Number.isFinite(value)) return fallback;
  return Math.max(0, Math.min(Math.floor(value), fallback));
}

function normalizedThreshold(value: number | undefined): number {
  return value !== undefined && Number.isFinite(value) ? Math.max(0, value) : 0;
}

function activityMetrics(graph: OcdfgGraphData): Record<string, OcdfgActivityMetricData> {
  const result: Record<string, OcdfgActivityMetricData> = {};
  const independent = asRecord(graph.activities_indep);
  for (const [name, metric] of Object.entries(independent)) result[name] = asMetric(metric);
  // If an older export omitted the independent projection, retain a useful
  // aggregate from the per-object-type projection instead.
  if (Object.keys(result).length === 0) {
    const byType = asRecord(graph.activities_ot);
    for (const activities of Object.values(byType)) {
      for (const [name, rawMetric] of Object.entries(asRecord(activities))) {
        const target = result[name] ?? (result[name] = {});
        const metric = asMetric(rawMetric);
        for (const field of ["events", "unique_objects", "event_objects", "total_objects"] as const) {
          const values = uniqueValues([
            ...asArray(target[field]),
            ...asArray(metric[field]),
          ]);
          target[field] = values;
        }
      }
    }
  }
  return result;
}

function edgeSourceTarget(key: string, metric: OcdfgEdgeMetricData): [string, string] | null {
  const source = stringValue(metric.source_activity);
  const target = stringValue(metric.target_activity);
  if (source !== null && target !== null) return [source, target];
  const separator = key.indexOf("->");
  if (separator <= 0 || separator + 2 >= key.length) return null;
  const fallbackSource = key.slice(0, separator);
  const fallbackTarget = key.slice(separator + 2);
  return fallbackSource && fallbackTarget ? [fallbackSource, fallbackTarget] : null;
}

function collectEdges(graph: OcdfgGraphData): MergedEdge[] {
  const merged = new Map<string, MergedEdge>();
  const edgesByType = asRecord(graph.edges);
  const typeEntries = Object.entries(edgesByType).sort(([a], [b]) => compareText(a, b));
  for (const [objectType, rawEdges] of typeEntries) {
    const edgeEntries = Object.entries(asRecord(rawEdges)).sort(([a], [b]) => compareText(a, b));
    for (const [key, rawMetric] of edgeEntries) {
      const metric = asEdgeMetric(rawMetric);
      const pair = edgeSourceTarget(key, metric);
      if (pair === null) continue;
      const [source, target] = pair;
      const mergedKey = `${source}\u0000${target}`;
      let destination = merged.get(mergedKey);
      if (!destination) {
        destination = {
          source,
          target,
          objectTypes: new Set<string>(),
          metric: {
            event_couples: [],
            unique_objects: [],
            event_objects: [],
            total_objects: [],
            performance: [],
          },
        };
        merged.set(mergedKey, destination);
      }
      if (objectType.length > 0) destination.objectTypes.add(objectType);
      for (const field of ["event_couples", "unique_objects", "event_objects", "total_objects"] as const) {
        destination.metric[field].push(...asArray(metric[field]));
        if (field === "total_objects" && metric[field] === undefined) {
          destination.metric[field].push(...asArray(metric.event_objects));
        }
      }
      destination.metric.performance.push(...performanceSamples(metric));
    }
  }
  return [...merged.values()].sort((a, b) =>
    compareText(a.source, b.source) || compareText(a.target, b.target));
}

/** The flows of an answer of counts, or null when the graph holds lists. */
function countedEdges(graph: OcdfgGraphData): CountedEdge[] | null {
  if (!Array.isArray(graph.merged_edges)) return null;
  const edges: CountedEdge[] = [];
  for (const raw of graph.merged_edges) {
    const counts = asEdgeMetric(raw);
    const source = stringValue(counts.source_activity);
    const target = stringValue(counts.target_activity);
    if (source !== null && target !== null) {
      edges.push({ source, target, objectTypes: new Set(uniqueStrings(asRecord(raw).object_types)), counts });
    }
  }
  return edges.sort((a, b) => compareText(a.source, b.source) || compareText(a.target, b.target));
}

function edgeValue(
  edge: MergedEdge | CountedEdge,
  metric: OcdfgEdgeMetric,
  aggregation: OcdfgPerformanceAggregation,
): number | null {
  if ("counts" in edge) {
    if (metric === "performance") return finiteOrNull(asRecord(edge.counts.performance)[aggregation]);
    return finiteOrNull(edge.counts[metric]) ?? 0;
  }
  if (metric === "performance") return aggregateOcdfgPerformance(edge.metric.performance, aggregation);
  return uniqueValues(mergedCollection(edge.metric, metric)).length;
}

function displayName(name: string): string {
  const max = 28;
  return name.length > max ? `${name.slice(0, max - 1)}…` : name;
}

function metricText(value: number | null, metric: OcdfgActivityMetric | OcdfgEdgeMetric): string {
  if (value === null || !Number.isFinite(value)) return "—";
  if (metric === "performance" && value >= 0) return formatDuration(value);
  if (metric === "performance") {
    const rounded = Math.abs(value) <= Number.MAX_VALUE / 1000
      ? Math.round(value * 1000) / 1000
      : value;
    return `${Number.isFinite(rounded) ? rounded : "—"} s`;
  }
  const rounded = Math.max(0, Math.round(value));
  return rounded.toLocaleString("en-US");
}

function cubicPoint(p0: Point, p1: Point, p2: Point, p3: Point, t: number): Point {
  const u = 1 - t;
  return {
    x: u * u * u * p0.x + 3 * u * u * t * p1.x + 3 * u * t * t * p2.x + t * t * t * p3.x,
    y: u * u * u * p0.y + 3 * u * u * t * p1.y + 3 * u * t * t * p2.y + t * t * t * p3.y,
  };
}

function finitePoint(point: Point): Point {
  return {
    x: Number.isFinite(point.x) ? point.x : 0,
    y: Number.isFinite(point.y) ? point.y : 0,
  };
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

interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

type Side = "top" | "bottom" | "left" | "right";

interface EdgePorts {
  exit: Side;
  entry: Side;
}

/** Where an edge leaves its source and enters its target. */
function edgeSides(back: boolean, direction: OcdfgRankDirection, reversed = false): EdgePorts {
  // Forward edges leave on the side facing the next rank.  A return arc to
  // the previous rank leaves and enters on a side face, so it never runs on
  // top of the forward edge between the same two activities; longer return
  // arcs run against the rank direction through their own placeholders.
  if (reversed && !back) {
    switch (direction) {
      case "BT": return { exit: "bottom", entry: "top" };
      case "LR": return { exit: "left", entry: "right" };
      case "RL": return { exit: "right", entry: "left" };
      default: return { exit: "top", entry: "bottom" };
    }
  }
  switch (direction) {
    case "BT": return back ? { exit: "right", entry: "right" } : { exit: "top", entry: "bottom" };
    case "LR": return back ? { exit: "bottom", entry: "bottom" } : { exit: "right", entry: "left" };
    case "RL": return back ? { exit: "bottom", entry: "bottom" } : { exit: "left", entry: "right" };
    default: return back ? { exit: "right", entry: "right" } : { exit: "bottom", entry: "top" };
  }
}

function sidePoint(box: Box, side: Side, offset: number): Point {
  switch (side) {
    case "top": return { x: box.x + offset, y: box.y - box.h / 2 };
    case "bottom": return { x: box.x + offset, y: box.y + box.h / 2 };
    case "left": return { x: box.x - box.w / 2, y: box.y + offset };
    default: return { x: box.x + box.w / 2, y: box.y + offset };
  }
}

function sideNormal(side: Side): Point {
  switch (side) {
    case "top": return { x: 0, y: -1 };
    case "bottom": return { x: 0, y: 1 };
    case "left": return { x: -1, y: 0 };
    default: return { x: 1, y: 0 };
  }
}

/**
 * Spread the edges that share one side of a node over that side, ordered by
 * where the other end lies, so edges fanning out of one activity start apart
 * instead of from a single point (and their labels no longer pile up).
 */
function portOffsets(
  attachments: { key: string; side: Side; order: number }[],
  box: Box,
): Map<string, number> {
  const offsets = new Map<string, number>();
  const bySide = new Map<Side, { key: string; order: number }[]>();
  for (const item of attachments) {
    const list = bySide.get(item.side) ?? [];
    list.push(item);
    bySide.set(item.side, list);
  }
  for (const [side, list] of bySide) {
    list.sort((a, b) => a.order - b.order || compareText(a.key, b.key));
    const length = side === "top" || side === "bottom" ? box.w : box.h;
    const usable = length * 0.7;
    const step = list.length > 1 ? Math.min(22, usable / (list.length - 1)) : 0;
    list.forEach((item, index) => offsets.set(item.key, (index - (list.length - 1) / 2) * step));
  }
  return offsets;
}

type Segment = [Point, Point, Point, Point];

function segmentPath(segments: Segment[]): string {
  if (segments.length === 0) return "";
  const [first] = segments;
  return `M ${first[0].x} ${first[0].y} ` + segments
    .map(([, p1, p2, p3]) => `C ${p1.x} ${p1.y}, ${p2.x} ${p2.y}, ${p3.x} ${p3.y}`)
    .join(" ");
}

function edgeGeometry(
  source: Box,
  target: Box,
  sides: EdgePorts,
  sideArc: boolean,
  direction: OcdfgRankDirection,
  exitOffset = 0,
  entryOffset = 0,
  via: Point[] = [],
): { path: string; headPoints: string; label: Point; segments: Segment[] } {
  if (source.x === target.x && source.y === target.y) {
    const radius = 34;
    const p0 = { x: source.x + source.w / 2, y: source.y - source.h * 0.2 };
    const p1 = { x: source.x + source.w / 2 + radius, y: source.y - source.h * 0.9 };
    const p2 = { x: source.x + source.w / 2 + radius, y: source.y + source.h * 0.9 };
    const p3 = { x: source.x + source.w / 2, y: source.y + source.h * 0.2 };
    const mid = cubicPoint(p0, p1, p2, p3, 0.5);
    const segments: Segment[] = [[p0, p1, p2, p3]];
    return {
      path: segmentPath(segments),
      headPoints: arrowPoints(p3, p2),
      label: { x: mid.x + 5, y: mid.y },
      segments,
    };
  }

  const p0 = sidePoint(source, sides.exit, exitOffset);
  const p3 = sidePoint(target, sides.entry, entryOffset);
  const out = sideNormal(sides.exit);
  const into = sideNormal(sides.entry);
  if (sideArc) {
    // Return arcs bow outwards, further for longer arcs, so nested cycles
    // stay apart.
    const span = Math.hypot(p3.x - p0.x, p3.y - p0.y);
    const bend = Math.min(150, 34 + span * 0.22);
    const segments: Segment[] = [[
      p0,
      { x: p0.x + out.x * bend, y: p0.y + out.y * bend },
      { x: p3.x + into.x * bend, y: p3.y + into.y * bend },
      p3,
    ]];
    return {
      path: segmentPath(segments),
      headPoints: arrowPoints(p3, segments[0][2]),
      label: finitePoint(cubicPoint(...segments[0], 0.5)),
      segments,
    };
  }
  // Through the placeholders: each piece leaves and arrives along the rank
  // axis, so the curve stays smooth at every placeholder.
  const horizontal = direction === "LR" || direction === "RL";
  const points = [p0, ...via, p3];
  const segments: Segment[] = [];
  for (let index = 0; index + 1 < points.length; ++index) {
    const a = points[index];
    const b = points[index + 1];
    const distance = Math.abs(horizontal ? b.x - a.x : b.y - a.y);
    const bend = index === 0 || index + 2 === points.length
      ? Math.min(54, Math.max(22, distance * 0.45))
      : distance * 0.45;
    const sign = horizontal ? Math.sign(b.x - a.x) || 1 : Math.sign(b.y - a.y) || 1;
    const c1 = index === 0
      ? { x: a.x + out.x * bend, y: a.y + out.y * bend }
      : horizontal ? { x: a.x + sign * bend, y: a.y } : { x: a.x, y: a.y + sign * bend };
    const c2 = index + 2 === points.length
      ? { x: b.x + into.x * bend, y: b.y + into.y * bend }
      : horizontal ? { x: b.x - sign * bend, y: b.y } : { x: b.x, y: b.y - sign * bend };
    segments.push([a, c1, c2, b]);
  }
  const middle = segments[Math.floor((segments.length - 1) / 2)];
  const last = segments[segments.length - 1];
  return {
    path: segmentPath(segments),
    headPoints: arrowPoints(p3, last[2]),
    label: finitePoint(cubicPoint(...middle, segments.length % 2 === 1 ? 0.5 : 1)),
    segments,
  };
}

/**
 * Order every rank to reduce edge crossings: a few barycenter sweeps down
 * and up, keeping the best order seen.  Rows hold slots (activities and the
 * placeholders of long edges); links join slots in adjacent ranks.
 */
function orderRows(rows: Map<number, number[]>, ranks: number[], links: [number, number][], slotRank: number[]): void {
  const up = new Map<number, number[]>();
  const down = new Map<number, number[]>();
  for (const [a, b] of links) {
    const [low, high] = slotRank[a] < slotRank[b] ? [a, b] : [b, a];
    (down.get(low) ?? (down.set(low, []), down.get(low)!)).push(high);
    (up.get(high) ?? (up.set(high, []), up.get(high)!)).push(low);
  }
  const position = new Map<number, number>();
  const index = () => {
    for (const rank of ranks) rows.get(rank)!.forEach((slot, i) => position.set(slot, i));
  };
  const crossings = () => {
    let total = 0;
    for (let r = 0; r + 1 < ranks.length; ++r) {
      const pairs: [number, number][] = [];
      for (const slot of rows.get(ranks[r])!) for (const next of down.get(slot) ?? []) {
        if (slotRank[next] === ranks[r + 1]) pairs.push([position.get(slot)!, position.get(next)!]);
      }
      for (let i = 0; i < pairs.length; ++i) for (let j = i + 1; j < pairs.length; ++j) {
        const [a1, b1] = pairs[i];
        const [a2, b2] = pairs[j];
        if ((a1 - a2) * (b1 - b2) < 0) ++total;
      }
    }
    return total;
  };
  const sweep = (order: number[], neighbours: Map<number, number[]>) => {
    for (const rank of order) {
      const row = rows.get(rank)!;
      const weight = new Map<number, number>();
      row.forEach((slot, i) => {
        const near = neighbours.get(slot) ?? [];
        weight.set(slot, near.length
          ? near.reduce((sum, other) => sum + position.get(other)!, 0) / near.length
          : i);
      });
      row.sort((a, b) => weight.get(a)! - weight.get(b)! || position.get(a)! - position.get(b)!);
      row.forEach((slot, i) => position.set(slot, i));
    }
  };
  index();
  let best = crossings();
  let bestRows = new Map([...rows].map(([rank, row]) => [rank, [...row]]));
  for (let round = 0; round < 6 && best > 0; ++round) {
    sweep(ranks.slice(1), up);
    sweep(ranks.slice(0, -1).reverse(), down);
    const count = crossings();
    if (count < best) {
      best = count;
      bestRows = new Map([...rows].map(([rank, row]) => [rank, [...row]]));
    }
  }
  for (const [rank, row] of bestRows) rows.set(rank, row);
}

interface LabelBox {
  x: number;
  y: number;
  w: number;
  h: number;
}

const LABEL_HEIGHT = 13;

/** Rough rendered width of an edge label (10px monospace). */
export function ocdfgLabelWidth(text: string): number {
  return text.length * 6.1 + 6;
}

function overlapArea(a: LabelBox, b: LabelBox): number {
  const w = Math.min(a.x + a.w / 2, b.x + b.w / 2) - Math.max(a.x - a.w / 2, b.x - b.w / 2);
  const h = Math.min(a.y + a.h / 2, b.y + b.h / 2) - Math.max(a.y - a.h / 2, b.y - b.h / 2);
  return w > 0 && h > 0 ? w * h : 0;
}

/**
 * Place each label (centred on its curve) at the first point along the curve
 * that overlaps neither an activity box nor an already placed label.  Edges
 * come in importance order, so the heaviest flows get the middle of their
 * curve.  When every point collides the least crowded one wins.
 */
function placeLabels(
  curves: { segments: Segment[]; text: string; fallback: Point }[],
  nodes: Box[],
): Point[] {
  const placed: LabelBox[] = [];
  const steps = [0.5, 0.42, 0.58, 0.34, 0.66, 0.27, 0.73, 0.2, 0.8];
  return curves.map(({ segments, text, fallback }) => {
    const w = ocdfgLabelWidth(text);
    let best: LabelBox | null = null;
    let bestCost = Infinity;
    for (const step of steps) {
      // A position along the whole curve, across its pieces.
      const along = step * segments.length;
      const piece = Math.min(segments.length - 1, Math.floor(along));
      const p = segments[piece];
      if (!p) break;
      const t = along - piece;
      const point = finitePoint(cubicPoint(p[0], p[1], p[2], p[3], t));
      const box = { x: point.x, y: point.y, w, h: LABEL_HEIGHT };
      let cost = 0;
      for (const node of nodes) cost += overlapArea(box, { x: node.x, y: node.y, w: node.w + 4, h: node.h + 4 }) * 2;
      for (const other of placed) cost += overlapArea(box, other);
      // Prefer the middle of the curve among equally free points.
      cost += Math.abs(step - 0.5) * 0.01;
      if (cost < bestCost) {
        best = box;
        bestCost = cost;
        if (cost < 0.01) break;
      }
    }
    const chosen = best ?? { x: fallback.x, y: fallback.y, w, h: LABEL_HEIGHT };
    placed.push(chosen);
    return { x: chosen.x, y: chosen.y };
  });
}

/** How many objects start with each activity. */
function startingObjects(graph: OcdfgGraphData): Map<string, number> {
  const starts = new Map<string, number>();
  for (const byActivity of Object.values(asRecord(graph.start_activities))) {
    for (const [name, metric] of Object.entries(asRecord(byActivity))) {
      starts.set(name, (starts.get(name) ?? 0) + countMetric(asRecord(metric), "unique_objects"));
    }
  }
  return starts;
}

// Round MT: the walk that finds the flows running backwards begins where most
// objects begin and follows the most frequent flows, so that a process starts at
// the top ("place order" was drawn last, after the steps it leads to).
function rankNodes(names: string[], edges: CandidateEdge[], starts: ReadonlyMap<string, number>): { ranks: number[]; backKeys: Set<string> } {
  const ids = new Map(names.map((name, index) => [name, index]));
  const adjacency = names.map(() => [] as number[]);
  const times = new Map<string, number>();
  for (const edge of edges) {
    const source = ids.get(edge.source);
    const target = ids.get(edge.target);
    if (source === undefined || target === undefined) continue;
    adjacency[source].push(target);
    times.set(`${source}\u0000${target}`, edge.times);
  }
  adjacency.forEach((row, source) => row.sort((a, b) =>
    times.get(`${source}\u0000${b}`)! - times.get(`${source}\u0000${a}`)! || a - b));
  const state = names.map(() => 0);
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
  const begins = (id: number) => starts.get(names[id]) ?? 0;
  const order = names.map((_, id) => id).sort((a, b) => begins(b) - begins(a) || a - b);
  for (const id of order) if (state[id] === 0) visit(id);

  const forward = names.map(() => [] as number[]);
  for (const edge of edges) {
    const source = ids.get(edge.source);
    const target = ids.get(edge.target);
    if (source === undefined || target === undefined || backKeys.has(`${source}\u0000${target}`)) continue;
    forward[source].push(target);
  }
  const indegree = forward.map(() => 0);
  for (const row of forward) for (const target of row) indegree[target]++;
  const queue = indegree.map((degree, id) => degree === 0 ? id : -1).filter((id) => id >= 0);
  const ranks = names.map(() => 0);
  for (let cursor = 0; cursor < queue.length; ++cursor) {
    const source = queue[cursor];
    for (const target of forward[source]) {
      ranks[target] = Math.max(ranks[target], ranks[source] + 1);
      if (--indegree[target] === 0) queue.push(target);
    }
  }
  return { ranks, backKeys };
}

function finiteLayoutNumber(value: number, fallback = 0): number {
  return Number.isFinite(value) ? value : fallback;
}

/** How many flows a map of so many activities can show and still be read. */
export function ocdfgMainFlowCount(activities: number): number {
  return Math.max(12, activities * 2);
}

/** Of flows sorted by how often they happen, the most frequent and each activity's way in and out. */
function mainFlows<Flow extends { source: string; target: string }>(flows: readonly Flow[], activities: number): Set<Flow> {
  const chosen = new Set<Flow>();
  const left = new Set<string>(), entered = new Set<string>();
  for (const flow of flows) {
    if (flow.source === flow.target) continue;
    if (!left.has(flow.source) || !entered.has(flow.target)) chosen.add(flow);
    left.add(flow.source);
    entered.add(flow.target);
  }
  for (const flow of flows) {
    if (chosen.size >= ocdfgMainFlowCount(activities)) break;
    chosen.add(flow);
  }
  return chosen;
}

/** Build a deterministic, bounded SVG geometry model from a graph result. */
export function computeOcdfgLayout(input: OcdfgInput, options: OcdfgLayoutOptions = {}): OcdfgLayout {
  const graph = unwrapGraph(input);
  const requestedActivityMetric = options.activityMetric ?? "events";
  const requestedEdgeMetric = options.edgeMetric ?? "event_couples";
  const requestedAggregation = options.performanceAggregation ?? "mean";
  const activityMetric = ACTIVITY_METRICS.includes(requestedActivityMetric) ? requestedActivityMetric : "events";
  const edgeMetric = EDGE_METRICS.includes(requestedEdgeMetric) ? requestedEdgeMetric : "event_couples";
  const performanceAggregation = PERFORMANCE_AGGREGATIONS.includes(requestedAggregation) ? requestedAggregation : "mean";
  const requestedDirection = options.rankDirection ?? "TB";
  const rankDirection = RANK_DIRECTIONS.includes(requestedDirection) ? requestedDirection : "TB";
  const activityThreshold = normalizedThreshold(options.activityThreshold);
  const edgeThreshold = normalizedThreshold(options.edgeThreshold);
  const maxNodes = normalizedLimit(options.maxNodes, OCDFG_MAX_NODES);
  const maxEdges = normalizedLimit(options.maxEdges, OCDFG_MAX_EDGES);
  const metricMap = activityMetrics(graph);
  const listedActivities = uniqueStrings(graph.activities);
  const activityNames = listedActivities.length > 0
    ? listedActivities
    : Object.keys(metricMap).sort(compareText);
  const inputActivityCount = activityNames.length;

  const rankedActivities = activityNames
    .map((name) => ({ name, value: countMetric(metricMap[name] ?? {}, activityMetric) }))
    .filter((entry) => entry.value >= activityThreshold)
    .sort((a, b) => b.value - a.value || compareText(a.name, b.name));
  const selectedActivities = rankedActivities.slice(0, maxNodes);
  const selectedNames = new Set(selectedActivities.map((entry) => entry.name));
  const truncatedActivities = rankedActivities.length > selectedActivities.length;

  const mergedEdges: (MergedEdge | CountedEdge)[] = countedEdges(graph) ?? collectEdges(graph);
  const connecting = mergedEdges.filter((edge) => selectedNames.has(edge.source) && selectedNames.has(edge.target));
  const hasMoreThanMainFlows = connecting.length > ocdfgMainFlowCount(selectedActivities.length);
  const main = options.mainFlows && hasMoreThanMainFlows
    ? mainFlows(connecting.map((edge) => ({ edge, source: edge.source, target: edge.target, times: edgeValue(edge, "event_couples", "mean") ?? 0 }))
      .sort((a, b) => b.times - a.times || compareText(a.source, b.source) || compareText(a.target, b.target)), selectedActivities.length)
    : null;
  const shownEdges = main ? [...main].map((flow) => flow.edge) : connecting;
  const candidateEdges = shownEdges
    .map((edge): CandidateEdge => ({
      times: edgeValue(edge, "event_couples", "mean") ?? 0,
      source: edge.source,
      target: edge.target,
      objectTypes: [...edge.objectTypes].sort(compareText),
      value: edgeValue(edge, edgeMetric, performanceAggregation),
    }))
    .filter((edge) => edge.value !== null && edge.value >= edgeThreshold)
    .sort((a, b) => (b.value! - a.value!) || compareText(a.source, b.source) || compareText(a.target, b.target) || compareText(a.objectTypes.join("\u0000"), b.objectTypes.join("\u0000")));
  const inputEdgeCount = mergedEdges.length;
  const selectedEdges = candidateEdges.slice(0, maxEdges);
  const truncatedEdges = candidateEdges.length > selectedEdges.length;

  // Put nodes into deterministic longest-path ranks after removing DFS back
  // edges.  This keeps cycles finite while retaining their visible return arc.
  const names = selectedActivities.map((entry) => entry.name).sort(compareText);
  const { ranks: rawRanks, backKeys } = rankNodes(names, selectedEdges, startingObjects(graph));
  const idByName = new Map(names.map((name, id) => [name, id]));

  const nodeWidths = names.map((name) => {
    const value = countMetric(metricMap[name] ?? {}, activityMetric);
    const textWidth = Math.max(
      name.length * 7.1,
      `${ocdfgActivityMetricLabel(activityMetric)}: ${value}`.length * 6.4,
    );
    return Math.max(96, Math.min(260, Math.ceil(textWidth + 30)));
  });
  const horizontal = rankDirection === "LR" || rankDirection === "RL";
  const rowHeight = 46;
  const rankGap = 72;
  const nodeGap = horizontal ? 34 : 52;
  const dummySize = 18;
  const dummyGap = 10;

  // Edges spanning several ranks run through placeholder slots in every rank
  // they cross (a layered "Sugiyama" layout), so they bend around the
  // activities in between instead of running through them.
  const edgeEnds = selectedEdges.map((edge) => {
    const source = idByName.get(edge.source)!;
    const target = idByName.get(edge.target)!;
    const back = backKeys.has(`${source}\u0000${target}`);
    return { edge, source, target, back, key: `${edge.source}\u0000${edge.target}`, chain: [] as number[] };
  });
  type Slot = { node: number } | { edge: number };
  const slots: Slot[] = names.map((_, id) => ({ node: id }));
  const slotRank: number[] = [...rawRanks];
  const links: [number, number][] = [];
  edgeEnds.forEach((end, index) => {
    if (end.source === end.target) return;
    const low = end.back ? end.target : end.source;
    const high = end.back ? end.source : end.target;
    let previous = low;
    for (let rank = rawRanks[low] + 1; rank < rawRanks[high]; ++rank) {
      const slot = slots.length;
      slots.push({ edge: index });
      slotRank.push(rank);
      links.push([previous, slot]);
      // Chains run from the source to the target.
      if (end.back) end.chain.unshift(slot);
      else end.chain.push(slot);
      previous = slot;
    }
    links.push([previous, high]);
  });
  const rows = new Map<number, number[]>();
  for (let slot = 0; slot < slots.length; ++slot) {
    const rank = slotRank[slot];
    (rows.get(rank) ?? (rows.set(rank, []), rows.get(rank)!)).push(slot);
  }
  const orderedRanks = [...rows.keys()].sort((x, y) => x - y);
  orderRows(rows, orderedRanks, links, slotRank);

  const crossSize = (slot: number) => {
    const entry = slots[slot];
    if ("edge" in entry) return dummySize;
    return horizontal ? rowHeight : nodeWidths[entry.node];
  };
  const gapBetween = (left: number, right: number) =>
    "node" in slots[left] && "node" in slots[right] ? nodeGap : dummyGap;
  const rowExtent = (row: number[]) => row.reduce((sum, slot, index) =>
    sum + crossSize(slot) + (index > 0 ? gapBetween(row[index - 1], slot) : 0), 0);
  const crossExtent = Math.max(horizontal ? rowHeight : 96, ...[...rows.values()].map(rowExtent));

  const rankOffsets = new Map<number, number>();
  const rankSizes = new Map<number, number>();
  let rankCursor = 0;
  for (const rank of orderedRanks) {
    const row = rows.get(rank)!;
    // In horizontal layouts the node width is along the rank axis.  Advance
    // by the widest node in the rank so long labels cannot overlap the next
    // rank.  Vertical layouts use the fixed node height instead.
    const rankSize = horizontal
      ? Math.max(rowHeight, ...row.map((slot) => {
        const entry = slots[slot];
        return "node" in entry ? nodeWidths[entry.node] : 0;
      }))
      : rowHeight;
    rankOffsets.set(rank, rankCursor);
    rankSizes.set(rank, rankSize);
    rankCursor += rankSize + rankGap;
  }
  const mainExtent = Math.max(horizontal ? 96 : rowHeight, rankCursor - (rows.size > 0 ? rankGap : 0));
  const slotPoints = new Map<number, Point>();
  for (const rank of orderedRanks) {
    const row = rows.get(rank)!;
    let cross = (crossExtent - rowExtent(row)) / 2;
    const mainCenter = (rankOffsets.get(rank) ?? 0) + (rankSizes.get(rank) ?? rowHeight) / 2;
    row.forEach((slot, index) => {
      if (index > 0) cross += gapBetween(row[index - 1], slot);
      const size = crossSize(slot);
      const center = cross + size / 2;
      cross += size;
      const main = rankDirection === "BT" || rankDirection === "RL" ? mainExtent - mainCenter : mainCenter;
      slotPoints.set(slot, horizontal ? { x: main, y: center } : { x: center, y: main });
    });
  }
  const coordinates = new Map<number, Point>();
  const boxes = new Map<number, Box>();
  for (let id = 0; id < names.length; ++id) {
    const point = slotPoints.get(id)!;
    coordinates.set(id, point);
    boxes.set(id, { x: point.x, y: point.y, w: nodeWidths[id], h: rowHeight });
  }

  const maxMetric = Math.max(1, ...selectedEdges.map((edge) => safeNonNegative(edge.value)));
  // Ports: every edge end attached to a node side, ordered along that side
  // by where the edge goes next (its first placeholder or the other node).
  const attachments = new Map<number, { key: string; side: Side; order: number }[]>();
  const attach = (node: number, key: string, side: Side, toward: Point) => {
    const order = side === "top" || side === "bottom" ? toward.x : toward.y;
    (attachments.get(node) ?? (attachments.set(node, []), attachments.get(node)!)).push({ key, side, order });
  };
  const sidesOf = (end: typeof edgeEnds[number]) => edgeSides(end.back && end.chain.length === 0, rankDirection, end.back);
  for (const end of edgeEnds) {
    if (end.source === end.target) continue;
    const sides = sidesOf(end);
    const first = end.chain.length ? slotPoints.get(end.chain[0])! : coordinates.get(end.target)!;
    const last = end.chain.length ? slotPoints.get(end.chain[end.chain.length - 1])! : coordinates.get(end.source)!;
    attach(end.source, `out\u0000${end.key}`, sides.exit, first);
    attach(end.target, `in\u0000${end.key}`, sides.entry, last);
  }
  const offsets = new Map<string, number>();
  for (const [node, list] of attachments) for (const [key, value] of portOffsets(list, boxes.get(node)!)) offsets.set(key, value);
  const geometries = edgeEnds.map((end) => edgeGeometry(
    boxes.get(end.source)!,
    boxes.get(end.target)!,
    sidesOf(end),
    end.back && end.chain.length === 0,
    rankDirection,
    offsets.get(`out\u0000${end.key}`) ?? 0,
    offsets.get(`in\u0000${end.key}`) ?? 0,
    end.chain.map((slot) => slotPoints.get(slot)!),
  ));
  const labelPoints = placeLabels(
    edgeEnds.map((end, index) => ({
      segments: geometries[index].segments,
      text: metricText(end.edge.value, edgeMetric),
      fallback: geometries[index].label,
    })),
    [...boxes.values()],
  );
  const visibleEdges: OcdfgEdgeLayout[] = edgeEnds.map(({ edge, source, target, back, key }, index) => {
    const geometry = geometries[index];
    const numericValue = finiteLayoutNumber(edge.value ?? 0);
    const width = finiteLayoutNumber(1.1 + 3.1 * Math.sqrt(safeNonNegative(edge.value) / maxMetric), 1.1);
    return {
      key,
      source,
      target,
      sourceName: edge.source,
      targetName: edge.target,
      metric: numericValue,
      metricText: metricText(edge.value, edgeMetric),
      metricAvailable: edge.value !== null && Number.isFinite(edge.value),
      objectTypes: edge.objectTypes,
      path: geometry.path,
      headPoints: geometry.headPoints,
      label: {
        x: finiteLayoutNumber(labelPoints[index].x),
        y: finiteLayoutNumber(labelPoints[index].y),
      },
      width,
      opacity: finiteLayoutNumber(0.52 + 0.44 * Math.sqrt(safeNonNegative(edge.value) / maxMetric), 0.52),
      back,
    };
  });

  const nodes: OcdfgNodeLayout[] = names.map((name, id) => {
    const value = countMetric(metricMap[name] ?? {}, activityMetric);
    const objectTypes = new Set<string>();
    for (const edge of selectedEdges) {
      if (edge.source === name || edge.target === name) for (const type of edge.objectTypes) objectTypes.add(type);
    }
    const box = boxes.get(id)!;
    const point = coordinates.get(id)!;
    return {
      id,
      name,
      displayName: displayName(name),
      metric: finiteLayoutNumber(value),
      metricText: metricText(value, activityMetric),
      x: finiteLayoutNumber(point.x),
      y: finiteLayoutNumber(point.y),
      w: finiteLayoutNumber(box.w, 96),
      h: finiteLayoutNumber(box.h, 46),
      rank: rawRanks[id],
      objectTypes: [...objectTypes].sort(compareText),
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
  // Return arcs and their labels can bow past the outermost activities.
  visibleEdges.forEach((edge, index) => {
    for (const p of geometries[index].segments) for (const t of [0.25, 0.5, 0.75]) {
      const point = finitePoint(cubicPoint(p[0], p[1], p[2], p[3], t));
      minX = Math.min(minX, point.x);
      maxX = Math.max(maxX, point.x);
      minY = Math.min(minY, point.y);
      maxY = Math.max(maxY, point.y);
    }
    const half = ocdfgLabelWidth(edge.metricText) / 2;
    minX = Math.min(minX, edge.label.x - half);
    maxX = Math.max(maxX, edge.label.x + half);
  });
  if (nodes.length === 0) {
    minX = -48;
    maxX = 48;
    minY = -32;
    maxY = 32;
  }
  const pad = 58;
  const fit = {
    x: finiteLayoutNumber(minX - pad, -100),
    y: finiteLayoutNumber(minY - pad, -100),
    w: finiteLayoutNumber(Math.max(1, maxX - minX + pad * 2), 200),
    h: finiteLayoutNumber(Math.max(1, maxY - minY + pad * 2), 180),
  };
  const showLabels = options.annotations ?? selectedEdges.length <= 80;
  return {
    nodes,
    edges: visibleEdges,
    fit,
    activityMetric,
    edgeMetric,
    performanceAggregation,
    rankDirection,
    activityMetricLabel: ocdfgActivityMetricLabel(activityMetric),
    edgeMetricLabel: ocdfgEdgeMetricLabel(edgeMetric, performanceAggregation),
    activityThreshold,
    edgeThreshold,
    showLabels,
    inputActivityCount,
    inputEdgeCount,
    truncatedActivities,
    truncatedEdges,
    hasMoreThanMainFlows,
  };
}
