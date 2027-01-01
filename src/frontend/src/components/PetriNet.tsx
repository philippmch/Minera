import { BoxName } from "./NodeName";
import { type ReactNode, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import { type ViewBox } from "../layout";
import { outOfView, outOfViewWords, panViewBox, readableViewBoxAt, zoomViewBoxAt } from "../graph-viewport";
import { useMapFingers } from "../map-fingers";
import { choosePart, useWholePicture } from "../whole-picture";
import { MapHint } from "./MapHint";
import { ROWS_WHOLE, type PetriLayout } from "../petri-layout";
import {
  decorationCoverage,
  decorationNotice,
  hasTimedDecoration,
  placeTooltip,
  placeWaitLabel,
  transitionCountLabel,
} from "../petri-decoration";
import { type PetriDecoration } from "../types";

export type NetMode = "plain" | "frequency" | "performance";

interface PetriNetProps {
  layout: PetriLayout;
  heading?: string;
  /** Caption shown next to the panel title, e.g. the selected miner. */
  title?: string;
  /** Extra controls (e.g. an export button) shown in the panel header. */
  actions?: ReactNode;
  /** Replay annotations (firing counts, place waits); null on older exports. */
  decoration?: PetriDecoration | null;
  annotations?: {
    variableTransitions?: ReadonlySet<number>;
    variableTransitionDescription?: string;
    transitionLabels?: ReadonlyMap<number, string>;
    transitionTooltips?: ReadonlyMap<number, string>;
    placeTooltips?: ReadonlyMap<number, string>;
    placeColors?: ReadonlyMap<number, string>;
  };
  disconnectedDescription?: string;
  /** The annotation mode, when the parent keeps it (so it survives the net being unmounted). */
  mode?: NetMode;
  onModeChange?: (mode: NetMode) => void;
}

// Renders an Alpha Miner workflow net: places as circles (source and sink
// marked), transitions as labeled boxes, arcs as arrowed curves. Pan/zoom
// behaviour mirrors the process-tree view. With a replay decoration the view
// gains the process map's frequency/performance modes: frequency badges each
// transition with how often it fired, performance labels each place with the
// mean time tokens rested there.
export function PetriNet({ layout: net, title, actions, decoration, annotations,
  heading = "Petri net", disconnectedDescription = "short-loop activities the Alpha Miner cannot place", mode: controlledMode, onModeChange }: PetriNetProps) {
  const arrowId = `petri-arrow-${useId().replace(/[^a-zA-Z0-9_-]/g, "")}`;
  const svgRef = useRef<SVGSVGElement>(null);
  // Round LM-C259: a long net goes on in rows, as many as its panel asks for once it stands.
  const [roomy, setRoomy] = useState({ net, layout: net }), layout = roomy.net === net ? roomy.layout : net;
  const [view, setView] = useState<ViewBox>(net.fit);
  const [ownMode, setOwnMode] = useState<NetMode>("plain");
  const mode = controlledMode ?? ownMode;
  const setMode = (next: NetMode) => { setOwnMode(next); onModeChange?.(next); };
  const decorated = decoration && decoration.decorated_traces > 0 ? decoration : null;
  const timed = hasTimedDecoration(decorated);
  const showCounts = mode === "frequency" && decorated !== null;
  const showWaits = mode === "performance" && decorated !== null && timed;
  const zoomBy = (factor: number) => { choosePart(svgRef.current); zoom(factor); };
  const zoom = (factor: number) => setView(current => {
    const w = Math.min(Math.max(current.w * factor, 120), layout.fit.w * 4);
    const h = current.h * w / current.w;
    return { x: current.x + (current.w-w)/2, y: current.y + (current.h-h)/2, w,h };
  });

  // A large net opens on its source place at a readable size (as the process
  // map does); Fit and a double click still show all of it.
  useLayoutEffect(() => {
    const svg = svgRef.current;
    if (!svg) { setView(net.fit); return; }
    const rect = svg.getBoundingClientRect(), own = net.inRoom?.(rect.width, rect.height) ?? net;
    setRoomy({ net, layout: own });
    const start = own.places.find((place) => place.kind === "source") ?? own.places[0], whole = own.folded && Math.max(own.fit.w / rect.width, own.fit.h / rect.height) <= ROWS_WHOLE;
    setView(readableViewBoxAt(own.fit, rect, start ? start.y : own.fit.y + own.fit.h / 2, whole ? ROWS_WHOLE : undefined));
  }, [net]);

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

  // Round LM-C87: a net that opens on its start says what lies outside the view, as the process map does.
  const hidden = useMemo(() => {
    const rect = svgRef.current?.getBoundingClientRect();
    if (!rect) return null;
    const steps = layout.transitions.filter((transition) => !transition.silent), ends = layout.places.filter((place) => place.kind !== "place").map((place) => ({ ...place, w: 0, h: 0 }));
    return outOfViewWords(outOfView(view, rect, steps).length, steps.length, outOfView(view, rect, ends).map((place) => place.kind === "source" ? "START" : "END"));
  }, [view, layout]);

  const panRef = useRef<{ x: number; y: number } | null>(null);
  useMapFingers(svgRef, setView, 160, layout.fit.w * 4);
  useWholePicture(svgRef, layout.fit);
  const [panning, setPanning] = useState(false);

  return (
    <section className="panel map-panel reveal">
      <div className="panel-head">
        <h2>{heading}</h2>
        {title && <span className="panel-meta">{title}</span>}
        <div className="map-controls">
          {decorated && (
            <div className="map-mode" role="group" aria-label="Net annotation">
              <button
                className={mode === "plain" ? "mode-btn active" : "mode-btn"} aria-pressed={mode === "plain"}
                onClick={() => setMode("plain")}
              >
                Plain
              </button>
              <button
                className={mode === "frequency" ? "mode-btn active" : "mode-btn"} aria-pressed={mode === "frequency"}
                onClick={() => setMode("frequency")}
              >
                Frequency
              </button>
              {timed && (
                <button
                  className={
                    mode === "performance" ? "mode-btn active" : "mode-btn"
                  } aria-pressed={mode === "performance"}
                  onClick={() => setMode("performance")}
                >
                  Performance
                </button>
              )}
            </div>
          )}
          {decorated && mode !== "plain" && (
            <span
              className="map-stat"
              title="Annotations come from token replay of the cases that fit the model"
            >
              {decorationCoverage(decorated)}
            </span>
          )}
          {decorationNotice(decoration) && (decorated === null || mode !== "plain") && (
            <span className="map-stat" role="note">
              {decorationNotice(decoration)}
            </span>
          )}
          <div className="tree-legend">
            <span><i className="petri-legend-place" /> place</span>
            <span><i className="petri-legend-trans" /> activity</span>
            {layout.transitions.some(({ silent }) => silent) && <span title="The model goes on here without a step of the log: a way around, a way back, or where ways part and meet"><i className="petri-legend-silent" /> moves on, no step done</span>}
          </div>
          {actions}
          <button className="btn-ghost" aria-label="Zoom in" onClick={() => zoomBy(.72)}>+</button>
          <button className="btn-ghost" aria-label="Zoom out" onClick={() => zoomBy(1/.72)}>−</button>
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
          aria-label={heading}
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
          <defs>
            <marker
              id={arrowId}
              viewBox="0 0 10 10"
              refX="9"
              refY="5"
              markerWidth="7"
              markerHeight="7"
              orient="auto-start-reverse"
            >
              <path className="petri-arrowhead" d="M 0 0 L 10 5 L 0 10 z" />
            </marker>
          </defs>
          <g>
            {layout.arcs.map((arc) => (
              <path
                key={arc.key}
                className={`petri-arc${annotations?.variableTransitions?.has(arc.transition) ? " variable" : ""}`}
                d={arc.path}
                markerEnd={`url(#${arrowId})`}
              >
                {annotations?.variableTransitions?.has(arc.transition) && <title>{annotations.variableTransitionDescription??'Variable object count'}</title>}
              </path>
            ))}
            {layout.arcs.filter((arc) => arc.weight !== null).map((arc) => (
              <text key={`${arc.key}-weight`} className="petri-arc-weight" x={arc.labelX} y={arc.labelY} textAnchor="middle">
                {arc.weight}
              </text>
            ))}
          </g>
          <g>
            {layout.places.map((place) => {
              const tooltip = decorated ? placeTooltip(decorated, place.id) : null;
              const waitLabel =
                showWaits && decorated ? placeWaitLabel(decorated, place.id) : null;
              return (
                <g className={`petri-place ${place.kind}`} key={`p${place.id}`}>
                  <title>
                    {(place.kind === "source"
                      ? "Source place (initial marking)"
                      : place.kind === "sink"
                        ? "Sink place (final marking)"
                        : "Place") + (tooltip ? ` — ${tooltip}` : "") +
                        (annotations?.placeTooltips?.has(place.id) ? ` — ${annotations.placeTooltips.get(place.id)}` : "")}
                  </title>
                  <circle
                    className="petri-place-box"
                    cx={place.x}
                    cy={place.y}
                    r={place.r}
                    style={annotations?.placeColors?.has(place.id) ? { stroke: annotations.placeColors.get(place.id) } : undefined}
                  />
                  {place.kind === "source" && (
                    <circle
                      className="petri-token"
                      cx={place.x}
                      cy={place.y}
                      r={place.r * 0.4}
                    />
                  )}
                  {waitLabel && (
                    <text
                      className="petri-wait-label"
                      x={place.x}
                      y={place.y + place.r + 13}
                      textAnchor="middle"
                    >
                      {waitLabel}
                    </text>
                  )}
                </g>
              );
            })}
          </g>
          {layout.unconnectedY !== null && (
            <g className="petri-lane">
              <line
                x1={layout.fit.x + 12}
                y1={layout.unconnectedY}
                x2={layout.fit.x + layout.fit.w - 12}
                y2={layout.unconnectedY}
              />
              <text
                className="petri-lane-label"
                x={layout.fit.x + 16}
                y={layout.unconnectedY + 16}
              >
                unconnected — {disconnectedDescription}
              </text>
            </g>
          )}
          <g>
            {layout.transitions.map((transition) => {
              const classes = ["petri-trans"];
              if (transition.silent) classes.push("silent");
              if (transition.disconnected) classes.push("disconnected");
              const count =
                showCounts && decorated
                  ? transitionCountLabel(decorated, transition.id)
                  : null;
              if (count === "0") classes.push("unfired");
              return (
                <g className={classes.join(" ")} key={`t${transition.id}`}>
                  <title>
                    {(transition.silent
                      ? "Silent step (τ)"
                      : transition.disconnected
                        ? `${transition.label} — ${disconnectedDescription}`
                        : transition.label) +
                      (count !== null ? ` — fired ${count}×` : "") +
                      (annotations?.transitionTooltips?.has(transition.id) ? ` — ${annotations.transitionTooltips.get(transition.id)}` : "")}
                  </title>
                  <rect
                    className="petri-trans-box"
                    x={transition.x - transition.w / 2}
                    y={transition.y - transition.h / 2}
                    width={transition.w}
                    height={transition.h}
                    rx={3}
                  />
                  <BoxName box={transition} className="petri-trans-label" />
                  {count !== null && (
                    <text
                      className="petri-count-label"
                      x={transition.x}
                      y={transition.y - transition.h / 2 - 6}
                      textAnchor="middle"
                    >
                      {count}
                    </text>
                  )}
                  {annotations?.transitionLabels?.has(transition.id) && (
                    <text className="petri-count-label" x={transition.x} y={transition.y - transition.h / 2 - 7} textAnchor="middle">
                      {annotations.transitionLabels.get(transition.id)}
                    </text>
                  )}
                </g>
              );
            })}
          </g>
        </svg>
        <div className="map-hint">
          {hidden && <span className="map-hidden">{hidden} <button type="button" onClick={() => setView(layout.fit)}>Show the whole net</button></span>}
          <MapHint />
        </div>
      </div>
    </section>
  );
}
