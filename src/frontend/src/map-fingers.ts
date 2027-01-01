import { type Dispatch, type RefObject, type SetStateAction, useEffect } from "react";
import { type ViewBox } from "./layout";
import { panViewBox, zoomViewBoxAt, type ViewportRect } from "./graph-viewport";

// Round LM-C351: a map on a phone. A finger on one scrolled the page and the map stayed where it was: one that opened on
// its first steps could not be moved to the others, nor be made larger. One finger still scrolls the page, or nobody
// would get past a map as high as the screen; two fingers move and zoom the map.

export interface Finger { clientX: number; clientY: number }

/** The view after two fingers went from `before` to `now`: what was between them stays between them. */
export function fingersViewBox(view: ViewBox, rect: ViewportRect, before: readonly [Finger, Finger], now: readonly [Finger, Finger], least: number, most: number): ViewBox {
  const middle = ([a, b]: readonly [Finger, Finger]) => ({ x: (a.clientX + b.clientX) / 2, y: (a.clientY + b.clientY) / 2 });
  const apart = ([a, b]: readonly [Finger, Finger]) => Math.max(1, Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY));
  const from = middle(before), to = middle(now), moved = panViewBox(view, rect, to.x - from.x, to.y - from.y);
  return zoomViewBoxAt(moved, rect, to.x, to.y, Math.min(Math.max(view.w * apart(before) / apart(now), least), most));
}

const pair = (touches: TouchList): [Finger, Finger] => [touches[0], touches[1]].map(({ clientX, clientY }) => ({ clientX, clientY })) as [Finger, Finger];

/** Two fingers on the drawing move and zoom it; its width stays between `least` and `most`. */
export function useMapFingers(drawing: RefObject<SVGSVGElement | null>, setView: Dispatch<SetStateAction<ViewBox>>, least: number, most: number) {
  useEffect(() => {
    const svg = drawing.current;
    if (!svg) return;
    let before: [Finger, Finger] | null = null;
    const begin = (event: TouchEvent) => { before = event.touches.length === 2 ? pair(event.touches) : null; };
    // React attaches touch listeners as passive; only a manual one can keep the page from moving along.
    const move = (event: TouchEvent) => {
      if (!before || event.touches.length !== 2) return;
      event.preventDefault();
      const from = before, now = pair(event.touches), rect = svg.getBoundingClientRect();
      before = now;
      setView((view) => fingersViewBox(view, rect, from, now, least, most));
    };
    svg.addEventListener("touchstart", begin, { passive: true });
    svg.addEventListener("touchmove", move, { passive: false });
    svg.addEventListener("touchend", begin, { passive: true });
    svg.addEventListener("touchcancel", begin, { passive: true });
    return () => {
      svg.removeEventListener("touchstart", begin);
      svg.removeEventListener("touchmove", move);
      svg.removeEventListener("touchend", begin);
      svg.removeEventListener("touchcancel", begin);
    };
  }, [drawing, setView, least, most]);
}
