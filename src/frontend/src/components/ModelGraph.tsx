import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { readableViewBox, readableViewBoxAt } from "../graph-viewport";
import { useMapFingers } from "../map-fingers";
import { choosePart, useWholePicture } from "../whole-picture";
import { modelGraphLayout, strongTieMinimum, type ModelGraph as Graph } from "../model-graph";
import { oneLine } from "../display-label";

/** Round LM-C77: people stand in a ring, so the upper half of one says little: smaller names before a part of it. */
const NETWORK_SCALE = 2.2;
const shorten = (text: string, max: number) => text.length > max ? text.slice(0, max - 1) + "…" : text;

export function ModelGraph({ graph, title, style = "flow", selected, onSelect, actions, minimumLabel = "Minimum absolute tie weight", minimumScale = 1, heading: Heading = "h2" }: { /** Under a heading of its own. */ heading?: "h2" | "h3"; graph: Graph; title: string; style?: "flow" | "network"; selected?: string; onSelect?: (id: string) => void; actions?: ReactNode; minimumLabel?: string; /** Round LM-C72: what the field shows for a weight of 1 (100: percent). */ minimumScale?: number }) {
  // A network opens on its strongest ties; the minimum field shows the rest.
  const strong = useMemo(() => style === "network" ? strongTieMinimum(graph) : 0, [graph, style]);
  // Round RD: the arrows of a tree or a partial order all weigh the same, so there is nothing to leave out by weight.
  const weighted = useMemo(() => graph.edges.some(({ value }) => Math.abs(value) !== Math.abs(graph.edges[0].value)), [graph]);
  const [minimum, setMinimum] = useState(strong);
  useEffect(() => setMinimum(strong), [strong]);
  const layout = useMemo(() => modelGraphLayout(graph, style, minimum, selected), [graph, style, minimum, selected]);
  // Round LM-C47: a tie's tooltip names its ends ("Huber → Kaya"), not their ids ("r3 → r5").
  const names = useMemo(() => new Map(graph.nodes.map(node => [node.id, oneLine(node.label)])), [graph]);
  const [view, setView] = useState(layout.fit);
  const svg = useRef<SVGSVGElement>(null);
  const pan = useRef<{ x: number; y: number } | null>(null);
  useMapFingers(svg, setView, 100, layout.fit.w * 4);
  useWholePicture(svg, layout.fit);
  const arrow = useId().replace(/:/g, "") + "arrow";
  // A large model opens on its start at a readable size; Fit shows all of it.
  useLayoutEffect(() => {
    const element = svg.current; if (!element) { setView(layout.fit); return; }
    const rect = element.getBoundingClientRect(), start = layout.nodes.find(node => node.start) ?? layout.nodes[0];
    setView(style === "flow" && start ? readableViewBoxAt(layout.fit, rect, start.y) : readableViewBox(layout.fit, rect, undefined, NETWORK_SCALE));
  }, [layout.fit]);
  useEffect(() => {
    const element = svg.current; if (!element) return;
    const wheel = (event: WheelEvent) => {
      event.preventDefault(); const rect = element.getBoundingClientRect(); if (!rect.width) return;
      const px = (event.clientX-rect.left)/rect.width, py = (event.clientY-rect.top)/rect.height;
      setView(current => { const w = Math.min(layout.fit.w * 4, Math.max(100, current.w * Math.exp(event.deltaY*0.0015))); const h = current.h*w/current.w; return { x: current.x+(current.w-w)*px, y: current.y+(current.h-h)*py, w, h }; });
    };
    element.addEventListener("wheel", wheel, { passive: false }); return () => element.removeEventListener("wheel", wheel);
  }, [layout.fit]);
  const zoomBy = (factor: number) => { choosePart(svg.current); zoom(factor); };
  const zoom = (factor: number) => setView(current => { const w = Math.min(layout.fit.w*4, Math.max(100, current.w*factor)); const h = current.h*w/current.w; return { x: current.x+(current.w-w)/2, y: current.y+(current.h-h)/2, w, h }; });
  return <section className="panel model-graph-panel">
    <div className="panel-head"><Heading>{title}</Heading><div className="model-graph-toolbar">
      <button className="btn-ghost" aria-label={`Zoom in ${title}`} onClick={() => zoomBy(0.8)}>+</button>
      <button className="btn-ghost" aria-label={`Zoom out ${title}`} onClick={() => zoomBy(1.25)}>−</button>
      <button className="btn-ghost" onClick={() => setView(layout.fit)}>Fit graph</button>{actions}
    </div></div>
    <div className="model-graph-controls"><span className="panel-meta">{layout.nodes.length < layout.totalNodes ? `${layout.nodes.length} of ${layout.totalNodes}` : layout.totalNodes} {style === "network" ? "people or teams" : "nodes"} · {layout.edges.length < layout.totalEdges ? `${layout.edges.length} of ${layout.totalEdges}` : layout.totalEdges} {style === "network" ? "ties" : "arrows"}</span>
      {weighted && <label>{minimumLabel} <input type="number" min="0" step="any" value={Number((minimum * minimumScale).toPrecision(12))} onChange={event => { const value = Number(event.target.value) / minimumScale; setMinimum(Number.isFinite(value) && value >= 0 ? value : 0); }} /></label>}
    </div>
    {strong > 0 && minimum === strong && <p className="model-graph-note">Showing the {layout.edges.length} strongest of {layout.totalEdges} ties. <button className="btn-ghost" onClick={() => setMinimum(0)}>Show every tie</button></p>}
    {(layout.edges.length < layout.qualifiedEdges || (minimum === 0 && layout.nodes.length < layout.totalNodes)) && <p className="model-graph-note">The drawing shows a selection. The tables and the JSON hold everything; picking a node brings its neighbours into view.</p>}
    {!layout.nodes.length ? <p className="model-empty">No nodes in this model.</p> : <div className="model-graph-wrap">
      <svg ref={svg} role="group" aria-label={`${title} diagram`} viewBox={`${view.x} ${view.y} ${view.w} ${view.h}`}
        onPointerDown={event => { if (event.button !== 0 || event.pointerType === "touch" || (event.target as Element).closest(".model-graph-node")) return; pan.current = {x:event.clientX,y:event.clientY}; event.currentTarget.setPointerCapture(event.pointerId); }}
        onPointerMove={event => { const p = pan.current; if (!p) return; const rect = event.currentTarget.getBoundingClientRect(); if (!rect.width) return; setView(current => ({...current,x:current.x-(event.clientX-p.x)*current.w/rect.width,y:current.y-(event.clientY-p.y)*current.w/rect.width})); pan.current = {x:event.clientX,y:event.clientY}; }}
        onPointerUp={() => {pan.current=null;}} onPointerCancel={() => {pan.current=null;}} onDoubleClick={() => setView(layout.fit)}>
        <defs><marker id={arrow} viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse"><path d="M 0 0 L 10 5 L 0 10 Z" fill="currentColor" /></marker></defs>
        {layout.edges.map(edge => <g key={edge.id} className={edge.value < 0 ? "model-graph-edge negative" : "model-graph-edge"}><title>{`${names.get(edge.source) ?? edge.source} → ${names.get(edge.target) ?? edge.target}: ${edge.label}`}</title><path d={edge.path} fill="none" strokeWidth={edge.width} markerEnd={edge.directed ? `url(#${arrow})` : undefined} /><text x={edge.x} y={edge.y} textAnchor="middle">{shorten(oneLine(edge.label), 32)}</text></g>)}
        {layout.nodes.map(node => <g key={node.id} role={onSelect ? "button" : undefined} tabIndex={onSelect ? 0 : undefined} aria-label={`${node.id}: ${node.label}`} className={`model-graph-node${selected === node.id ? " selected" : ""}${node.outsideRoot ? " outside-root" : ""}`} onClick={() => onSelect?.(node.id)} onKeyDown={event => { if (event.key === "Enter" || event.key === " ") {event.preventDefault();onSelect?.(node.id);} }}>
          <title>{`${oneLine(node.label)}${node.detail ? ` — ${node.detail}` : ""}`}</title>
          <rect x={node.x-node.w/2} y={node.y-node.h/2} width={node.w} height={node.h} rx={style === "network" ? 32 : 8} />
          {node.start && <path className="model-graph-boundary" d={`M ${node.x-node.w/2-18} ${node.y} L ${node.x-node.w/2-4} ${node.y} M ${node.x-node.w/2-9} ${node.y-4} L ${node.x-node.w/2-4} ${node.y} L ${node.x-node.w/2-9} ${node.y+4}`} />}
          {node.end && <rect className="model-graph-end" x={node.x-node.w/2+5} y={node.y-node.h/2+5} width={node.w-10} height={node.h-10} rx={5} />}
          <text x={node.x} y={node.y-7} textAnchor="middle">{shorten(oneLine(node.label), 26)}</text>
          <text x={node.x} y={node.y+16} textAnchor="middle" className="model-graph-detail">{node.detail?.slice(0,32) ?? node.id}</text>
        </g>)}
      </svg>
    </div>}
    <p className="model-graph-note"><span className="with-mouse">Scroll to zoom, drag the background to pan.</span><span className="with-finger">Two fingers move and zoom it.</span>{graph.edges.some(edge=>edge.value<0) ? " Dashed ties have negative weights." : ""}{graph.nodes.some(node=>node.outsideRoot) ? " Dashed nodes are outside the root state set." : ""}</p>
  </section>;
}
