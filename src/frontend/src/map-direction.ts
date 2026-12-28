// Round LM-C247: whether the Process map runs from top to bottom or from left to right. One choice, remembered in this
// browser for every log and for the map of the phases too.
import { useSyncExternalStore } from "react";
import { readStored, writeStored } from "./storage";

export const DIRECTION_KEY = "minera.map.direction";
/** How wide the map is taken to be (px) before it is drawn, and in what steps, so that a scroll bar does not lay it out anew. */
const WIDTH = 680, STEP = 20;
const stepped = (width: number): number => Math.floor(width / STEP) * STEP || WIDTH;
/** The map's width where it runs from left to right, null where it runs from top to bottom; round LM-C264: where nobody has chosen, `free` is its width, and it runs as more of it can be seen (`mapInDirection`). */
export type MapAcross = number | null | { free: number };
const isFree = (across: MapAcross): across is { free: number } => typeof across === "object" && across !== null;
let current: MapAcross | undefined;
const listeners = new Set<() => void>();
const stored = (): MapAcross => { const said = readStored(DIRECTION_KEY); return said === "across" ? WIDTH : said === "down" ? null : { free: WIDTH }; };
const snapshot = () => current === undefined ? current = stored() : current;
const subscribe = (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; };
const turn = (next: MapAcross) => { current = next; for (const listener of listeners) listener(); };

/** The map turned; `width`: how wide it is on the screen (0: not known). */
export function setMapAcross(across: boolean, width = 0): void {
  const next = across ? stepped(width) : null, before = snapshot();
  if (next === before) return;
  if (isFree(before) || across !== (before !== null)) writeStored(DIRECTION_KEY, across ? "across" : "down");
  turn(next);
}

/** How wide the map turned out to be once it was drawn. */
export function setMapWidth(width: number): void {
  const before = snapshot(), next = stepped(width);
  if (!width || before === null || next === (isFree(before) ? before.free : before)) return;
  turn(isFree(before) ? { free: next } : next);
}

const DOWN: MapAcross = null;
export const useMapAcross = (): MapAcross => useSyncExternalStore(subscribe, snapshot, () => DOWN);
