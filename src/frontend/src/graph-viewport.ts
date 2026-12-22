import { numberFormat } from "./types";
import { type ViewBox } from "./layout";

/** The on-screen box of a graph's SVG element. */
export interface ViewportRect {
  left: number;
  top: number;
  width: number;
  height: number;
}

// Graph SVGs keep the default preserveAspectRatio ("xMidYMid meet"): the view
// box is scaled uniformly by the tighter axis and centred, leaving unused bands
// on the other axis. Pointer math must go through that fit, not through the
// element width alone, or a tall diagram in a wide panel drags far too slowly.
function fit(view: ViewBox, rect: ViewportRect) {
  const scale = Math.max(view.w / rect.width, view.h / rect.height);
  return {
    scale,
    offsetX: (rect.width - view.w / scale) / 2,
    offsetY: (rect.height - view.h / scale) / 2,
  };
}

function usable(view: ViewBox, rect: ViewportRect) {
  return rect.width > 0 && rect.height > 0 && view.w > 0 && view.h > 0;
}

/** View-box units per screen pixel. */
export function viewBoxScale(view: ViewBox, rect: ViewportRect): number {
  return usable(view, rect) ? fit(view, rect).scale : 1;
}

/** The view-box point drawn under a client (screen) position. */
export function clientToViewBox(
  view: ViewBox, rect: ViewportRect, clientX: number, clientY: number,
): { x: number; y: number } {
  if (!usable(view, rect)) return { x: view.x, y: view.y };
  const { scale, offsetX, offsetY } = fit(view, rect);
  return {
    x: view.x + (clientX - rect.left - offsetX) * scale,
    y: view.y + (clientY - rect.top - offsetY) * scale,
  };
}

/** Moves the drawing with a pointer drag of (dx, dy) screen pixels. */
export function panViewBox(view: ViewBox, rect: ViewportRect, dx: number, dy: number): ViewBox {
  const scale = viewBoxScale(view, rect);
  return { ...view, x: view.x - dx * scale, y: view.y - dy * scale };
}

/**
 * Resizes the view box to width `newW` (keeping its aspect ratio) so that the
 * point under the cursor stays under the cursor.
 */
export function zoomViewBoxAt(
  view: ViewBox, rect: ViewportRect, clientX: number, clientY: number, newW: number,
): ViewBox {
  const newH = view.h * (newW / view.w);
  if (!usable(view, rect)) return { ...view, w: newW, h: newH };
  const anchor = clientToViewBox(view, rect, clientX, clientY);
  const next = { x: 0, y: 0, w: newW, h: newH };
  const { scale, offsetX, offsetY } = fit(next, rect);
  next.x = anchor.x - (clientX - rect.left - offsetX) * scale;
  next.y = anchor.y - (clientY - rect.top - offsetY) * scale;
  return next;
}

/**
 * The first view of a graph: the whole fit when its labels stay readable, or
 * else the top of the graph (where cases start) at the largest scale that
 * keeps them legible, centred horizontally, so a long map opens readable and
 * Fit still shows everything.
 */
export function readableViewBox(full: ViewBox, rect: ViewportRect, centerX = full.x + full.w / 2, maxScale = 1.35): ViewBox {
  if (!usable(full, rect) || fit(full, rect).scale <= maxScale) return unmagnifiedViewBox(full, rect); // Round LM-C87: a small graph at its own size
  const w = Math.min(full.w, rect.width * maxScale);
  const h = Math.min(full.h, rect.height * maxScale);
  const x = Math.min(Math.max(centerX - w / 2, full.x), full.x + full.w - w);
  return { x, y: full.y, w, h };
}

/**
 * The first view of a left-to-right model graph that is too large to read
 * when fitted: its left edge at a legible scale, vertically centred on the
 * start node (a wide rank can push the start far below the top).
 */
export function readableViewBoxAt(full: ViewBox, rect: ViewportRect, anchorY: number, maxScale = 1.35): ViewBox {
  if (!usable(full, rect) || fit(full, rect).scale <= maxScale) return unmagnifiedViewBox(full, rect); // Round LM-C87: a small graph at its own size
  const w = Math.min(full.w, rect.width * maxScale);
  const h = Math.min(full.h, rect.height * maxScale);
  const y = Math.min(Math.max(anchorY - h / 2, full.y), full.y + full.h - h);
  return { x: full.x, y, w, h };
}

/**
 * A first view that does not blow a small graph up: when the fit would draw it
 * larger than `maxZoom` screen pixels a unit (three object types filled the
 * panel with 30 px labels), the view widens around the graph's centre so it
 * is drawn at that size instead.
 */
export function unmagnifiedViewBox(full: ViewBox, rect: ViewportRect, maxZoom = 1.2): ViewBox {
  if (!usable(full, rect) || fit(full, rect).scale * maxZoom >= 1) return full;
  const w = rect.width / maxZoom, h = rect.height / maxZoom;
  return { x: full.x + full.w / 2 - w / 2, y: full.y + full.h / 2 - h / 2, w, h };
}

/** Round LM-C86: the boxes (given by their centres) no more than half of which the view shows, with the bands beside the fitted view box counted as seen. */
export function outOfView<Box extends { x: number; y: number; w: number; h: number }>(view: ViewBox, rect: ViewportRect, boxes: readonly Box[]): Box[] {
  if (!usable(view, rect)) return [];
  const from = clientToViewBox(view, rect, rect.left, rect.top), to = clientToViewBox(view, rect, rect.left + rect.width, rect.top + rect.height);
  return boxes.filter((box) => box.x < from.x || box.x > to.x || box.y < from.y || box.y > to.y);
}

/** Round LM-C86: what of the map lies outside the view, in words ("5 of 14 activities and the end are out of view."); null when nothing does. */
export function outOfViewWords(activities: number, of: number, terminals: readonly string[]): string | null {
  const parts = [
    ...(activities ? [activities === of ? "all activities" : `${numberFormat.format(activities)} of ${numberFormat.format(of)} activities`] : []),
    ...(terminals.includes("START") ? ["the start"] : []), ...(terminals.includes("END") ? ["the end"] : []),
  ];
  if (!parts.length) return null;
  return `${parts.length < 2 ? parts[0] : `${parts.slice(0, -1).join(", ")} and ${parts[parts.length - 1]}`} ${activities > 1 || parts.length > 1 ? "are" : "is"} out of view.`.replace(/^./, (first) => first.toUpperCase());
}
