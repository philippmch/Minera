import { type RefObject, useEffect } from "react";
import { type ViewBox } from "./layout";

// Round LM-C351: a map too large for the screen opens on its first steps, and a saved picture had only those: on a phone
// 5 of 11 steps, in a file that did not say so. Until somebody moves or zooms the map, a saved picture has all of it.

/** The attribute that holds all of a drawing while it is as it opened. */
const WHOLE = "data-whole";
/** The most of a picture, in pixels of the screen: a graph of hundreds of steps is drawn smaller. */
const MOST = 12_000_000;

/** From here on a saved picture shows the part that was chosen. */
export function choosePart(svg: Element | null): void { svg?.removeAttribute(WHOLE); }

/** Marks a drawing with all there is of it (`whole`) until it is moved or zoomed by hand. */
export function useWholePicture(drawing: RefObject<SVGSVGElement | null>, whole: ViewBox) {
  useEffect(() => {
    const svg = drawing.current;
    if (!svg) return;
    svg.setAttribute(WHOLE, `${whole.x} ${whole.y} ${whole.w} ${whole.h}`);
    const chosen = (event: Event) => {
      if (event instanceof WheelEvent || (event instanceof PointerEvent ? event.pointerType !== "touch" && event.buttons > 0 : (event as TouchEvent).touches.length === 2)) choosePart(svg);
    };
    const events = ["wheel", "pointermove", "touchmove"] as const;
    for (const name of events) svg.addEventListener(name, chosen, { passive: true });
    return () => { for (const name of events) svg.removeEventListener(name, chosen); };
  }, [drawing, whole]);
}

/** All of a drawing at the size it is seen in: null where what is seen is all of it, or a part somebody chose. */
export function wholePicture(whole: string | null, view: string | null, width: number, height: number): { viewBox: string; width: number; height: number } | null {
  const all = whole?.split(" ").map(Number) ?? [], seen = view?.split(" ").map(Number) ?? [];
  if (all.length !== 4 || seen.length !== 4 || ![...all, ...seen].every(Number.isFinite) || !(all[2] > 0 && all[3] > 0 && seen[2] > 0 && seen[3] > 0)) return null;
  let scale = Math.min(width / seen[2], height / seen[3]);
  // The room beside the view is seen as well: half of it on either side.
  const wide = width / scale, high = height / scale, left = seen[0] - (wide - seen[2]) / 2, top = seen[1] - (high - seen[3]) / 2;
  if (all[0] >= left - 1 && all[1] >= top - 1 && all[0] + all[2] <= left + wide + 1 && all[1] + all[3] <= top + high + 1) return null;
  scale = Math.min(scale, Math.sqrt(MOST / (all[2] * all[3])));
  return { viewBox: all.join(" "), width: Math.max(width, Math.ceil(all[2] * scale)), height: Math.ceil(all[3] * scale) };
}

/** The same of a drawing on the page or in the copy of it that a picture is made of. */
export function wholePictureOf(svg: Element): ReturnType<typeof wholePicture> {
  const { width, height } = svg.getBoundingClientRect();
  return wholePicture(svg.getAttribute(WHOLE), svg.getAttribute("viewBox"), width, height);
}

/** In the copy of a page that a picture is made of: `view` is as large as all of its drawings need. */
export function drawWhole(view: HTMLElement): void {
  for (const svg of view.querySelectorAll<SVGSVGElement>(`svg[${WHOLE}]`)) {
    const all = wholePictureOf(svg);
    if (!all) continue;
    const before = svg.getBoundingClientRect().width;
    if (all.width > before) view.style.width = `${view.getBoundingClientRect().width + all.width - before}px`;
    // What holds the drawing is as high as the screen allows.
    for (let holder = svg.parentElement; holder && holder !== view; holder = holder.parentElement) { holder.style.height = "auto"; holder.style.maxHeight = "none"; }
    svg.setAttribute("viewBox", all.viewBox);
    svg.style.flex = "none";
    svg.style.width = `${all.width}px`;
    svg.style.height = `${all.height}px`;
  }
}
