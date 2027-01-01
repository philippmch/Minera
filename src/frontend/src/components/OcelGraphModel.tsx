import { type ReactNode, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { readableViewBox, readableViewBoxAt, unmagnifiedViewBox } from "../graph-viewport";
import { useMapFingers } from "../map-fingers";
import { useWholePicture } from "../whole-picture";
import { MapHint } from "./MapHint";
import {
  computeOcelGraphLayout,
  ocelGraphRelations,
  type OcelGraphInput,
  type OcelGraphKind,
  type OcelGraphLayoutOptions,
  type OcelGraphRankDirection,
} from "../ocel-graph-layout";

interface ViewBox {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface OcelGraphModelProps {
  result: OcelGraphInput;
  kind: OcelGraphKind;
  title?: string;
  background?: string;
  rankDirection?: OcelGraphRankDirection;
  options?: Omit<OcelGraphLayoutOptions, "kind" | "rankDirection">;
  actions?: ReactNode;
}

const DIRECTIONS: readonly OcelGraphRankDirection[] = ["TB", "BT", "LR", "RL"];
/** The object types around an oval: their relations link nearly every pair, which ranks draw through the boxes. */
const AROUND = "around";
/** Up to this many edges of several relations are drawn at once; with more, the graph opens with one relation. */
const ALL_RELATIONS_AT_ONCE = 8;

/** The object-type relations in plain words, as edge labels (the native name stays in the edge's tooltip). */
export const RELATION_WORDS: Record<string, string> = {
  object_interaction: "interact",
  object_descendants: "descendant",
  object_inheritance: "hands over",
  object_cobirth: "start together",
  object_codeath: "end together",
};
export function relationLabel(relation: string, frequency: string): string {
  if (relation === "event-to-object-type") return frequency;
  return `${RELATION_WORDS[relation] ?? relation}: ${frequency}`;
}

function maxFinite(values: readonly number[], fallback = 1): number {
  let maximum = fallback;
  for (const value of values) if (Number.isFinite(value)) maximum = Math.max(maximum, value);
  return maximum;
}

function controlValue(value: number, maximum: number): number {
  return Math.max(0, Math.min(maximum, Number.isFinite(value) ? value : 0));
}

/** Render a deterministic ETOT or OTG projection with bounded SVG controls. */
export function OcelGraphModel({
  result,
  kind,
  title = kind === "etot" ? "Event-to-object-type graph" : "Object-type graph",
  background,
  rankDirection: initialDirection,
  options,
  actions,
}: OcelGraphModelProps) {
  const [arrangement, setArrangement] = useState<OcelGraphRankDirection | typeof AROUND>(
    // Activities and object types are two ranks: side by side as columns a
    // dozen activities stay legible, as rows they become one long line.
    initialDirection ?? (kind === "etot" ? "LR" : AROUND),
  );
  const relations = useMemo(() => kind === "otg" ? ocelGraphRelations(result) : [], [result, kind]);
  const [chosenRelation, setChosenRelation] = useState<string | null>(null);
  const fewEdges = relations.reduce((sum, entry) => sum + entry.pairs, 0) <= ALL_RELATIONS_AT_ONCE;
  const known = chosenRelation === "" || relations.some((entry) => entry.relation === chosenRelation);
  // "" stands for every relation.
  const relation = known ? chosenRelation! : fewEdges ? "" : relations[0].relation;
  const [frequencyThreshold, setFrequencyThreshold] = useState(
    options?.frequencyThreshold ?? 0,
  );
  const layout = useMemo(
    () => computeOcelGraphLayout(result, {
      ...options,
      kind,
      rankDirection: arrangement === AROUND ? undefined : arrangement,
      around: arrangement === AROUND,
      relation: relation || undefined,
      frequencyThreshold,
    }),
    [result, kind, options, arrangement, relation, frequencyThreshold],
  );
  const [view, setView] = useState<ViewBox>(layout.fit);
  const svgRef = useRef<SVGSVGElement>(null);
  const panRef = useRef<{ x: number; y: number } | null>(null);
  useMapFingers(svgRef, setView, 120, layout.fit.w * 4);
  useWholePicture(svgRef, layout.fit);
  const [panning, setPanning] = useState(false);
  const [hoverNode, setHoverNode] = useState<number | null>(null);

  // The first view: a small graph at its natural size, a large one at a legible scale from where it starts
  // (Fit and a double click still show all of it).
  useLayoutEffect(() => {
    const svg = svgRef.current;
    const full = layout.fit;
    if (!svg || typeof svg.getBoundingClientRect !== "function") { setView(full); return; }
    const rect = svg.getBoundingClientRect();
    const small = unmagnifiedViewBox(full, rect);
    if (small !== full) { setView(small); return; }
    const centerX = full.x + full.w / 2, centerY = full.y + full.h / 2;
    switch (layout.rankDirection) {
      case "LR": setView(readableViewBoxAt(full, rect, centerY)); break;
      case "RL": { const start = readableViewBoxAt(full, rect, centerY); setView({ ...start, x: full.x + full.w - start.w }); break; }
      case "BT": { const start = readableViewBox(full, rect, centerX); setView({ ...start, y: full.y + full.h - start.h }); break; }
      default: setView(readableViewBox(full, rect, centerX));
    }
  }, [layout]);
  useEffect(() => {
    const svg = svgRef.current;
    if (!svg) return;
    const onWheel = (event: WheelEvent) => {
      event.preventDefault();
      const factor = Math.exp(event.deltaY * 0.0016);
      const rect = svg.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return;
      const px = (event.clientX - rect.left) / rect.width;
      const py = (event.clientY - rect.top) / rect.height;
      setView((current) => {
        const newW = Math.min(Math.max(current.w * factor, 120), layout.fit.w * 4);
        const newH = current.h * (newW / current.w);
        return {
          x: current.x + (current.w - newW) * px,
          y: current.y + (current.h - newH) * py,
          w: newW,
          h: newH,
        };
      });
    };
    svg.addEventListener("wheel", onWheel, { passive: false });
    return () => svg.removeEventListener("wheel", onWheel);
  }, [layout.fit]);

  const highlight = useMemo(() => {
    if (hoverNode === null) return null;
    const edges = new Set<string>();
    const nodes = new Set<number>([hoverNode]);
    for (const edge of layout.edges) {
      if (edge.source === hoverNode || edge.target === hoverNode) {
        edges.add(edge.key);
        nodes.add(edge.source);
        nodes.add(edge.target);
      }
    }
    return { edges, nodes };
  }, [hoverNode, layout.edges]);
  const maximum = maxFinite(layout.edges.map((edge) => edge.frequency));
  // Edges between the same two types (interact, start together, end together…) share a path, so their labels
  // stack one under the other instead of printing over each other.
  const labelOffsets = useMemo(() => {
    const taken = new Map<string, number>();
    const centers = new Map(layout.nodes.map((node) => [node.id, node.x]));
    return layout.edges.map((edge) => {
      if (edge.labelPlaced) return { dy: 0, anchor: "middle" as const, dx: 0 };
      const at = `${Math.round(edge.label.x / 8)}:${Math.round(edge.label.y / 8)}`;
      const index = taken.get(at) ?? 0;
      taken.set(at, index + 1);
      // A label of an edge leaving to the left reads leftwards from it, one leaving to the right rightwards, so
      // two edges fanning out of one type keep their labels apart.
      const drift = (centers.get(edge.target) ?? 0) - (centers.get(edge.source) ?? 0);
      const anchor: "start" | "end" = drift < -4 ? "end" : "start";
      return { dy: index * 13, anchor, dx: anchor === "end" ? -6 : 6 };
    });
  }, [layout.edges]);

  return (
    <section className="panel map-panel reveal">
      <div className="panel-head">
        <h2>{title}</h2>
        <span className="panel-meta">
          {layout.nodes.length}/{layout.inputNodeCount} nodes · {layout.edges.length}/{layout.inputEdgeCount} edges
        </span>
        {layout.truncatedNodes || layout.truncatedEdges ? (
          <span className="panel-meta">bounded view</span>
        ) : null}
        <div className="map-controls">
          {relations.length > 1 && (
            <label className="threshold">
              <span className="threshold-label">relation</span>
              <select aria-label="Relation shown" value={relation} onChange={(event) => setChosenRelation(event.target.value)}>
                {relations.map((entry) => (
                  <option key={entry.relation} value={entry.relation}>
                    {RELATION_WORDS[entry.relation] ?? entry.relation} ({entry.pairs})
                  </option>
                ))}
                <option value="">all relations</option>
              </select>
            </label>
          )}
          <label className="threshold">
            <span className="threshold-label">edge ≥</span>
            <input
              aria-label="Edge frequency threshold"
              type="range"
              min={0}
              max={maximum}
              step={1}
              value={controlValue(frequencyThreshold, maximum)}
              onChange={(event) => setFrequencyThreshold(Number(event.target.value))}
            />
            <span className="threshold-value">{frequencyThreshold.toLocaleString("en-US")}</span>
          </label>
          <label className="threshold">
            <span className="threshold-label">rank</span>
            <select
              aria-label="Rank direction"
              value={arrangement}
              onChange={(event) => setArrangement(event.target.value as OcelGraphRankDirection | typeof AROUND)}
            >
              {kind === "otg" && <option value={AROUND}>{AROUND}</option>}
              {DIRECTIONS.map((direction) => <option key={direction} value={direction}>{direction}</option>)}
            </select>
          </label>
          {actions}
          <button className="btn-ghost" onClick={() => setView(layout.fit)}>Fit</button>
        </div>
      </div>
      <div className="map-wrap" style={{ background }}>
        <svg
          ref={svgRef}
          className={panning ? "panning" : undefined}
          viewBox={`${view.x} ${view.y} ${view.w} ${view.h}`}
          role="img"
          aria-label={title}
          tabIndex={0}
          onPointerDown={(event) => {
            if (event.pointerType === "touch") return; // one finger scrolls the page (map-fingers.ts)
            panRef.current = { x: event.clientX, y: event.clientY };
            setPanning(true);
            event.currentTarget.setPointerCapture(event.pointerId);
          }}
          onPointerMove={(event) => {
            const pan = panRef.current;
            if (!pan) return;
            const rect = event.currentTarget.getBoundingClientRect();
            if (rect.width <= 0) return;
            const scale = view.w / rect.width;
            setView({
              ...view,
              x: view.x - (event.clientX - pan.x) * scale,
              y: view.y - (event.clientY - pan.y) * scale,
            });
            panRef.current = { x: event.clientX, y: event.clientY };
          }}
          onPointerUp={() => {
            panRef.current = null;
            setPanning(false);
          }}
          onPointerCancel={() => {
            panRef.current = null;
            setPanning(false);
          }}
          onDoubleClick={() => setView(layout.fit)}
        >
          <title>{title}</title>
          <desc>{layout.nodes.length} nodes and {layout.edges.length} typed object-centric edges.</desc>
          <g>
            {layout.edges.map((edge) => {
              const dimmed = highlight !== null && !highlight.edges.has(edge.key);
              return (
                <g className={dimmed ? "edge dim" : "edge"} key={edge.key}>
                  <title>
                    {edge.sourceName} → {edge.targetName} · {edge.relation} · frequency: {edge.frequencyText}
                  </title>
                  <path
                    className="edge-path"
                    d={edge.path}
                    strokeWidth={edge.width.toFixed(2)}
                    strokeOpacity={edge.opacity.toFixed(3)}
                    strokeDasharray={edge.back ? "5 3" : undefined}
                  />
                  <polygon className="edge-head" points={edge.headPoints} />
                </g>
              );
            })}
          </g>
          {/* The labels stand over every line, so none is crossed out by a line drawn later. */}
          {layout.showLabels && (
            <g pointerEvents="none">
              {layout.edges.map((edge, index) => (
                <g className={highlight !== null && !highlight.edges.has(edge.key) ? "edge dim" : "edge"} key={edge.key}>
                  <text className={edge.labelPlaced ? "edge-label on-line" : "edge-label"} x={edge.label.x + labelOffsets[index].dx} y={edge.label.y + 3 + labelOffsets[index].dy} textAnchor={labelOffsets[index].anchor}>
                    {relation ? edge.frequencyText : relationLabel(edge.relation, edge.frequencyText)}
                  </text>
                </g>
              ))}
            </g>
          )}
          <g>
            {layout.nodes.map((node) => {
              const dimmed = highlight !== null && !highlight.nodes.has(node.id);
              return (
                <g
                  className={dimmed ? "node dim" : "node"}
                  key={node.id}
                  onMouseEnter={() => setHoverNode(node.id)}
                  onMouseLeave={() => setHoverNode(null)}
                >
                  <title>{node.name} · frequency: {node.metricText}</title>
                  <rect
                    className="node-box"
                    x={node.x - node.w / 2}
                    y={node.y - node.h / 2}
                    width={node.w}
                    height={node.h}
                    rx={3}
                  />
                  <text className="node-name" x={node.x} y={node.y - 3} textAnchor="middle">
                    {node.displayName}
                  </text>
                  <text className="node-count" x={node.x} y={node.y + 13} textAnchor="middle">
                    frequency: {node.metricText}
                  </text>
                </g>
              );
            })}
          </g>
        </svg>
        <div className="map-hint"><MapHint more="labels show edge frequencies" /></div>
      </div>
    </section>
  );
}
