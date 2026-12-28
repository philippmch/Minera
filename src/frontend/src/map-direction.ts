// Round LM-C247: whether the Process map runs from top to bottom or from left to right. One choice, remembered in this
// browser for every log and for the map of the phases too.
import { useSyncExternalStore } from "react";
import { readStored, writeStored } from "./storage";

export const DIRECTION_KEY = "minera.map.direction";
/** How wide the map is taken to be (px) before it is drawn, and in what steps, so that a scroll bar does not lay it out anew. */
const WIDTH = 680, STEP = 20;
/** The map's width where it runs from left to right, null where it runs from top to bottom. */
let current: number | null | undefined;
const listeners = new Set<() => void>();
const snapshot = () => current === undefined ? current = readStored(DIRECTION_KEY) === "across" ? WIDTH : null : current;
const subscribe = (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; };

/** The map turned; `width`: how wide it is on the screen (0: not known). */
export function setMapAcross(across: boolean, width = 0): void {
  const next = across ? Math.floor(width / STEP) * STEP || WIDTH : null;
  if (next === snapshot()) return;
  if (across !== (current !== null)) writeStored(DIRECTION_KEY, across ? "across" : "down");
  current = next;
  for (const listener of listeners) listener();
}

export const useMapAcross = (): number | null => useSyncExternalStore(subscribe, snapshot, () => null);
