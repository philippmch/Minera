import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { copiesPictures, copyPicture } from "../copy-picture";
import { downloadBlob } from "../download";
import { prepareVisualizationDownload, type VisualizationDownloadFormat } from "../visualization-download";
import { visualizationTargets, type VisualizationTarget } from "../visualization-explanation";

/** How long the button stays once the mouse has left its part of the page (ms), and a word about what was done. */
const STAYS = 250, TOLD = 4000;
/** How far above the heading of a part further down it sits (px). */
const ABOVE = 20;
/** For how long what a panel holds is taken as known (ms). */
const LOOKED = 300;
const same = (one: VisualizationTarget, other: VisualizationTarget | null) => one.element === other?.element && one.title === other.title && one.part?.[0] === other.part?.[0] && one.svgCount === other.svgCount;
type Doing = { kind: "busy" | "done" | "error"; text: string };

/** Where the button sits: on the upper edge of the part, at its right end, over nothing that the part says. */
const placeOf = ({ element, part }: VisualizationTarget) => {
  const box = element.getBoundingClientRect(), top = part && part[0] !== element.firstElementChild ? part[0].getBoundingClientRect().top - ABOVE : box.top;
  return { top: top + window.scrollY, left: box.right + window.scrollX };
};

/**
 * Round LM-C352: "Picture" on the edge of the chart or table under the mouse, to copy or save it right there. Before, one
 * went up to "Export or explain", looked for the part in a list and pressed a button beside it. That way stays, for
 * keyboards, fingers and questions to a model.
 */
export function PanelPicture({ busy = false }: { busy?: boolean }) {
  const [target, setTarget] = useState<VisualizationTarget | null>(null), [place, setPlace] = useState({ top: 0, left: 0 });
  const [open, setOpen] = useState(false), [doing, setDoing] = useState<Doing | null>(null);
  const own = useRef<HTMLDivElement | null>(null), request = useRef<AbortController | null>(null);
  /** While the list is open or a picture is being made the button stays where it is. */
  const held = useRef(false);
  held.current = open || doing?.kind === "busy";
  /** The part shown left the page: the panel under the mouse is looked at anew. */
  const gone = useRef(false);

  useEffect(() => {
    let over: Element | null = null, leaving = 0, looked = 0, found: VisualizationTarget[] = [], shown: VisualizationTarget | null = null;
    const look = (event: PointerEvent) => {
      if (event.pointerType !== "mouse" || held.current || event.buttons > 0) return;
      const at = event.target as Element | null;
      if (own.current?.contains(at)) { window.clearTimeout(leaving); return; }
      const panel = at?.closest?.("main .panel, .shell-main .panel") ?? null;
      window.clearTimeout(leaving);
      // A view fills in after the mouse came to it.
      if (panel !== over || gone.current || event.timeStamp - looked > LOOKED) {
        if (panel !== over || gone.current) shown = null;
        gone.current = false; over = panel; looked = event.timeStamp;
        found = panel ? visualizationTargets(panel.parentElement!).filter(({ element }) => element === panel) : [];
      }
      if (!found.length) { leaving = window.setTimeout(() => { if (!held.current) setTarget(null); }, STAYS); return; }
      // Of a panel of several parts the one under the mouse, beside them the whole; in the gap between two nothing changes.
      const [whole, ...parts] = found, next = parts.find(({ part }) => part!.some((own) => own.contains(at))) ?? (at === panel && shown && found.find((own) => same(own, shown)) || whole);
      if (same(next, shown)) return;
      shown = next;
      setDoing(null); setTarget(next); setPlace(placeOf(next));
    };
    document.addEventListener("pointerover", look);
    return () => { document.removeEventListener("pointerover", look); window.clearTimeout(leaving); request.current?.abort(); };
  }, []);

  // What is above it grows or goes, or the part itself does.
  useEffect(() => {
    if (!target) return;
    const settle = () => { if (target.element.isConnected && (target.part?.[0].isConnected ?? true)) setPlace((before) => { const now = placeOf(target); return now.top === before.top && now.left === before.left ? before : now; }); else { gone.current = true; request.current?.abort(); setOpen(false); setTarget(null); } };
    const sizes = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(settle), timer = window.setInterval(settle, 500);
    sizes?.observe(document.body);
    return () => { sizes?.disconnect(); window.clearInterval(timer); };
  }, [target]);

  useEffect(() => {
    if (!open) return;
    const away = (event: Event) => { if (!own.current?.contains(event.target as Node)) setOpen(false); };
    const escape = (event: KeyboardEvent) => { if (event.key === "Escape") { event.stopPropagation(); setOpen(false); own.current?.querySelector("button")?.focus(); } };
    document.addEventListener("pointerdown", away); document.addEventListener("keydown", escape, true);
    return () => { document.removeEventListener("pointerdown", away); document.removeEventListener("keydown", escape, true); };
  }, [open]);

  useEffect(() => {
    if (!doing || doing.kind === "busy") return;
    const timer = window.setTimeout(() => setDoing(null), doing.kind === "error" ? 2 * TOLD : TOLD);
    return () => window.clearTimeout(timer);
  }, [doing]);

  if (!target || busy) return null;
  const make = async (how: "copy" | VisualizationDownloadFormat) => {
    // What it holds may have changed since the mouse came to it.
    const now = visualizationTargets(target.element.parentElement!).find((own) => own.element === target.element && own.title === target.title && !own.part === !target.part) ?? target, stop = new AbortController();
    request.current = stop; setOpen(false); setDoing({ kind: "busy", text: "Making the picture…" });
    try {
      if (how === "copy") await copyPicture(now, stop.signal);
      else { const { blob, name } = await prepareVisualizationDownload(now, how, stop.signal); stop.signal.throwIfAborted(); downloadBlob(blob, name); }
      if (!stop.signal.aborted) setDoing({ kind: "done", text: how === "copy" ? "Copied: paste it into a slide, a mail or a chat" : "Saved" });
    } catch (cause) { if (!stop.signal.aborted) setDoing({ kind: "error", text: cause instanceof Error ? cause.message : String(cause) }); }
  };
  const ways: (readonly ["copy" | VisualizationDownloadFormat, string])[] = [...(copiesPictures() ? [["copy", "Copy picture"] as const] : []), ["png", "Save as PNG"],
    ...(target.svgCount === 1 ? [["svg", "Save as SVG (sharp at any size)"] as const] : []), ["pdf", "Save as PDF"]];
  return createPortal(
    <div ref={own} className="panel-picture" style={place} data-export-ignore>
      {doing ? <span className={`panel-picture-note ${doing.kind}`} role={doing.kind === "error" ? "alert" : "status"}>{doing.text}</span>
        : <button type="button" className="panel-picture-button" aria-expanded={open} title={`A picture of “${target.title}”, to paste or to save`} onClick={() => setOpen(!open)}>Picture</button>}
      {open && !doing && <div className="panel-picture-ways" role="group" aria-label={`Picture of ${target.title}`}>
        {ways.map(([how, text]) => <button key={how} type="button" onClick={() => void make(how)}>{text}</button>)}
      </div>}
    </div>, document.body);
}
