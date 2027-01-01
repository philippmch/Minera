import { type ReactNode, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { type ViewBox } from "../layout";
import { outOfView, outOfViewWords, panViewBox, zoomViewBoxAt, type ViewportRect } from "../graph-viewport";
import { useMapFingers } from "../map-fingers";
import { useWholePicture } from "../whole-picture";
import { MapHint } from "./MapHint";

interface GraphPanelProps {
  heading: string;
  /** Caption shown next to the panel title, e.g. the selected miner. */
  title?: string;
  legend: ReactNode;
  /** Extra controls (e.g. an export button) shown in the panel header. */
  actions?: ReactNode;
  /** All of the drawing, and what of it the panel opens on. */
  fit: ViewBox;
  opens: (rect: ViewportRect) => ViewBox;
  /** The steps in it, to say how many of them are out of view. */
  steps: readonly { x: number; y: number; w: number; h: number }[];
  /** What the drawing is called where all of it can be asked for: "tree". */
  whole: string;
  /** How high it stands (px), where that is less than a panel has: a drawing much wider than high. */
  high?: number;
  /** Round RJ: a sentence between its head and the drawing. */
  below?: ReactNode;
  children: ReactNode;
}

/** Round QI: a drawing that is dragged and zoomed in its panel, as a process tree and the flow it stands for are. */
export function GraphPanel({ heading, title, legend, actions, fit, opens, steps, whole, high, below, children }: GraphPanelProps) {
  const svgRef = useRef<SVGSVGElement>(null);
  const [view, setView] = useState<ViewBox>(fit);
  useLayoutEffect(() => { const svg = svgRef.current; setView(svg ? opens(svg.getBoundingClientRect()) : fit); }, [fit]);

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
        const newW = Math.min(Math.max(view.w * factor, 160), fit.w * 4);
        return zoomViewBoxAt(view, rect, event.clientX, event.clientY, newW);
      });
    };
    svg.addEventListener("wheel", onWheel, { passive: false });
    return () => svg.removeEventListener("wheel", onWheel);
  }, [fit]);

  // Round LM-C87: a drawing that opens on its beginning says what lies outside the view, as the process map does.
  const hidden = useMemo(() => {
    const rect = svgRef.current?.getBoundingClientRect();
    return rect ? outOfViewWords(outOfView(view, rect, steps).length, steps.length, []) : null;
  }, [view, steps]);

  const panRef = useRef<{ x: number; y: number } | null>(null);
  useMapFingers(svgRef, setView, 160, fit.w * 4);
  useWholePicture(svgRef, fit);
  const [panning, setPanning] = useState(false);

  return (
    <section className="panel map-panel reveal">
      <div className="panel-head">
        <h2>{heading}</h2>
        {title && <span className="panel-meta">{title}</span>}
        <div className="map-controls">
          {legend}
          {actions}
          <button className="btn-ghost" onClick={() => setView(fit)}>
            Fit
          </button>
        </div>
      </div>
      {below}
      <div className="map-wrap" style={high ? { height: `min(78vh, ${high}px)` } : undefined}>
        <svg
          ref={svgRef}
          className={panning ? "panning" : undefined}
          viewBox={`${view.x} ${view.y} ${view.w} ${view.h}`}
          role="img"
          aria-label={heading}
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
          onDoubleClick={() => setView(fit)}
        >
          {children}
        </svg>
        <div className="map-hint">
          {hidden && <span className="map-hidden">{hidden} <button type="button" onClick={() => setView(fit)}>Show the whole {whole}</button></span>}
          <MapHint />
        </div>
      </div>
    </section>
  );
}
