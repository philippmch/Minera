// Edge labels of the Process map placed so they do not print over each other
// or over the activity boxes: paths that run side by side (rework between two
// steps, several paths into END) put their labels at almost the same point,
// which read as one long number ("142587383"). Busier paths keep their spot;
// the others move a line up or down, or to the right, to the nearest free one.

export interface LabelSpot {
  key: string;
  /** Left end of the text and its baseline-centred y, as the layout puts it. */
  x: number;
  y: number;
  text: string;
  /** Busier paths are placed first. */
  weight: number;
}

interface Rect { x1: number; y1: number; x2: number; y2: number }

/** About the width of the map's 10 px monospace digits. */
const CHAR_W = 6.1;
const LINE_H = 11;

function overlaps(a: Rect, b: Rect): boolean {
  return a.x1 < b.x2 && b.x1 < a.x2 && a.y1 < b.y2 && b.y1 < a.y2;
}

/** Positions for each label (by key); `boxes` are the activity and terminal boxes (centre x/y, width, height). */
export function placeEdgeLabels(labels: readonly LabelSpot[], boxes: ReadonlyArray<{x: number; y: number; w: number; h: number}>): Map<string, {x: number; y: number}> {
  const taken: Rect[] = boxes.map((box) => ({x1: box.x - box.w / 2, y1: box.y - box.h / 2, x2: box.x + box.w / 2, y2: box.y + box.h / 2}));
  const placed = new Map<string, {x: number; y: number}>();
  const order = [...labels].sort((a, b) => b.weight - a.weight);
  for (const label of order) {
    const width = label.text.length * CHAR_W + 2;
    const rect = (x: number, y: number): Rect => ({x1: x - 1, y1: y - LINE_H / 2, x2: x + width, y2: y + LINE_H / 2});
    let spot = {x: label.x, y: label.y};
    search: for (const dx of [0, width + 4, -(width + 14)]) {
      for (const dy of [0, LINE_H, -LINE_H, 2 * LINE_H, -2 * LINE_H, 3 * LINE_H, -3 * LINE_H]) {
        const candidate = rect(label.x + dx, label.y + dy);
        if (!taken.some((other) => overlaps(candidate, other))) {
          spot = {x: label.x + dx, y: label.y + dy};
          break search;
        }
      }
    }
    taken.push(rect(spot.x, spot.y));
    placed.set(label.key, spot);
  }
  return placed;
}
