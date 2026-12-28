import { BoxName } from "./NodeName";
import { type ReactNode, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { type ViewBox } from "../layout";
import { outOfView, outOfViewWords, panViewBox, readableViewBox, zoomViewBoxAt } from "../graph-viewport";
import { type TreeLayout } from "../tree-layout";

const OPERATOR_NAME: Record<string, string> = {
  sequence: "Sequence",
  exclusive: "Exclusive choice",
  inclusive_or: "Inclusive choice",
  parallel: "Parallel",
  interleaving: "Interleaving",
  loop: "Loop",
};

/** The scale up to which a tree opens whole: as with a folded map and a net in rows (FOLDED_WHOLE, ROWS_WHOLE). */
const TREE_WHOLE = 1.65;

interface ProcessTreeProps {
  layout: TreeLayout;
  /** Caption shown next to the panel title, e.g. the selected miner. */
  title?: string;
  /** Extra controls (e.g. an export button) shown in the panel header. */
  actions?: ReactNode;
}

export function ProcessTree({ layout, title, actions }: ProcessTreeProps) {
  const svgRef = useRef<SVGSVGElement>(null);
  const [view, setView] = useState<ViewBox>(layout.fit);

  // A large tree opens on its root at a readable size; Fit shows all of it.
  useLayoutEffect(() => {
    const svg = svgRef.current;
    if (!svg) { setView(layout.fit); return; }
    // Start at the left edge of what the first screen shows (every node in
    // its rows, not only the root's children: a deeper first step can sit
    // further left, and Sepsis' tree opened with it cut off), so the first
    // steps of the process read left to right from there.
    const rect = svg.getBoundingClientRect();
    const width = Math.min(layout.fit.w, rect.width * 1.35);
    const height = Math.min(layout.fit.h, rect.height * 1.35);
    const seen = layout.nodes.filter((node) => node.y - node.h / 2 < layout.fit.y + height);
    const xs = seen.map((node) => node.x - node.w / 2), right = Math.max(...seen.map((node) => node.x + node.w / 2));
    // The root stays on the first screen (round LM-B): IMf's tree of receipt is wider to the left of its root
    // than a screen, and opened on a deep left branch with the root and the first step off to the right.
    const root = layout.nodes[0];
    let left = xs.length ? Math.min(...xs) - 40 : undefined;
    if (left !== undefined && root && root.x + root.w / 2 + 40 > left + width) left = root.x - width * 0.3;
    // Round LM-C261: a tree a little too large for its panel opens whole and a little smaller, as nets in rows do, rather than without its last steps.
    const whole = Math.max(layout.fit.w / rect.width, layout.fit.h / rect.height) <= TREE_WHOLE;
    const opened = readableViewBox(layout.fit, rect, left !== undefined ? left + width / 2 : undefined, whole ? TREE_WHOLE : undefined);
    // Round LM-C258: rows that take less than the width stand in its middle, not at its left with half of the panel empty.
    const from = left !== undefined && right + 40 - left < width && opened.h < layout.fit.h && opened.y === layout.fit.y ? (left + right + 40 - opened.w) / 2 : opened.x;
    setView({ ...opened, x: from });
  }, [layout]);

  // React attaches wheel listeners as passive; a manual non-passive listener is
  // needed to preventDefault page scrolling while zooming.
  useEffect(() => {
    const svg = svgRef.current;
    if (!svg) return;
    const onWheel = (event: WheelEvent) => {
      event.preventDefault();
      const factor = Math.exp(event.deltaY * 0.0016);
      const rect = svg.getBoundingClientRect();
      setView((view) => {
        const newW = Math.min(Math.max(view.w * factor, 160), layout.fit.w * 4);
        return zoomViewBoxAt(view, rect, event.clientX, event.clientY, newW);
      });
    };
    svg.addEventListener("wheel", onWheel, { passive: false });
    return () => svg.removeEventListener("wheel", onWheel);
  }, [layout]);

  // Round LM-C87: a tree that opens on its root says what lies outside the view, as the process map does.
  const hidden = useMemo(() => {
    const rect = svgRef.current?.getBoundingClientRect(), steps = layout.nodes.filter((node) => node.kind !== "operator" && node.kind !== "tau");
    return rect ? outOfViewWords(outOfView(view, rect, steps).length, steps.length, []) : null;
  }, [view, layout]);

  const panRef = useRef<{ x: number; y: number } | null>(null);
  const [panning, setPanning] = useState(false);

  return (
    <section className="panel map-panel reveal">
      <div className="panel-head">
        <h2>Process tree</h2>
        {title && <span className="panel-meta">{title}</span>}
        <div className="map-controls">
          <div className="tree-legend">
            <span><i className="tree-legend-op">→</i> sequence</span>
            <span><i className="tree-legend-op">×</i> choice</span>
            <span><i className="tree-legend-op">⊻</i> inclusive choice</span>
            <span><i className="tree-legend-op">∧</i> parallel</span>
            <span><i className="tree-legend-op">↔</i> interleaving</span>
            <span><i className="tree-legend-op">↺</i> loop</span>
          </div>
          {actions}
          <button className="btn-ghost" onClick={() => setView(layout.fit)}>
            Fit
          </button>
        </div>
      </div>
      <div className="map-wrap">
        <svg
          ref={svgRef}
          className={panning ? "panning" : undefined}
          viewBox={`${view.x} ${view.y} ${view.w} ${view.h}`}
          role="img"
          aria-label="Process tree"
          onPointerDown={(event) => {
            panRef.current = { x: event.clientX, y: event.clientY };
            setPanning(true);
            event.currentTarget.setPointerCapture(event.pointerId);
          }}
          onPointerMove={(event) => {
            const pan = panRef.current;
            if (!pan) return;
            const rect = event.currentTarget.getBoundingClientRect();
            setView(panViewBox(view, rect, event.clientX - pan.x, event.clientY - pan.y));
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
          <g>
            {layout.edges.map((edge) => (
              <path
                key={edge.key}
                className={edge.redo ? "tree-edge redo" : "tree-edge"}
                d={edge.path}
              />
            ))}
          </g>
          <g>
            {layout.nodes.map((node) => {
              if (node.kind === "operator") {
                return (
                  <g className={`tree-op op-${node.operator}`} key={node.id}>
                    <title>{OPERATOR_NAME[node.operator] ?? node.operator}</title>
                    <circle
                      className="tree-op-box"
                      cx={node.x}
                      cy={node.y}
                      r={node.w / 2}
                    />
                    <text
                      className="tree-op-symbol"
                      x={node.x}
                      y={node.y}
                      textAnchor="middle"
                      dominantBaseline="central"
                    >
                      {node.label}
                    </text>
                  </g>
                );
              }
              if (node.kind === "tau") {
                return (
                  <g className="tree-tau" key={node.id}>
                    <title>Silent step (τ)</title>
                    <rect
                      className="tree-tau-box"
                      x={node.x - node.w / 2}
                      y={node.y - node.h / 2}
                      width={node.w}
                      height={node.h}
                      rx={3}
                    />
                    <text
                      className="tree-tau-label"
                      x={node.x}
                      y={node.y}
                      textAnchor="middle"
                      dominantBaseline="central"
                    >
                      τ
                    </text>
                  </g>
                );
              }
              return (
                <g className="tree-leaf" key={node.id}>
                  <rect
                    className="tree-leaf-box"
                    x={node.x - node.w / 2}
                    y={node.y - node.h / 2}
                    width={node.w}
                    height={node.h}
                    rx={3}
                  />
                  {node.lines[node.lines.length - 1].endsWith("…") && <title>{node.label}</title>}
                  <BoxName box={node} className="tree-leaf-name" />
                </g>
              );
            })}
          </g>
        </svg>
        <div className="map-hint">
          {hidden && <span className="map-hidden">{hidden} <button type="button" onClick={() => setView(layout.fit)}>Show the whole tree</button></span>}
          <span>scroll to zoom · drag to pan</span>
        </div>
      </div>
    </section>
  );
}
