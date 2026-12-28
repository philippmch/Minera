// Round LM-C52: one person's or one group's work on the Process map. The Resources view said how much a person or a
// team did and how long their cases take, but not where in the process they work, nor how long work waits before they
// pick it up. The map lights the steps they did and the paths into and out of them, names how many of each step's
// events were theirs, and how long work handed to them typically waited for their first step.

import { cellAt } from "./lean-cases";
import type { Trace } from "./types";
import { END, START } from "./types";
import { ascending } from "./sorted";
import { edgeKey } from "./layout";
import { parseInstant } from "./log-clock";

/** Whose work: the events' resource, or an event column holding a group ("Assignment Group", "org:group"). */
export type MapWho = { kind: "resource" } | { kind: "event"; key: string };

/** Asked for from the Resources view: show this person's or group's work on the Process map (numbered, so asking again applies it again). */
export interface MapFocusRequest { who: MapWho; value: string; serial: number; }

export interface WorkOnMap {
  /** The activities with at least one of their events, as drawn on the map. */
  nodes: Set<number>;
  /** The paths into and out of their events (START and END included), as drawn on the map. */
  edges: Set<string>;
  /** How often each of those paths led into or out of one of their events. */
  edgeCounts: Map<string, number>;
  /** The mean wait along each of those paths, in seconds, over the times both events had a time (the map's paths show means). */
  edgeWaits: Map<string, number>;
  /** Their events of each step against all of the step's events, most of theirs first. */
  steps: { activity: number; events: number; all: number }[];
  /** Their events, and the cases with at least one. */
  events: number;
  cases: number;
  /** Cases read. */
  total: number;
  /**
   * Work handed to them: the typical (median) time from another's step (or a step without a value) to their next step,
   * in seconds, and how many such handovers had both times; null when none did.
   */
  pickup: { median: number; count: number } | null;
}

/** The value of `who` on an event (null: none). */
export function whoOf(event: Trace["events"][number], who: MapWho): string | null {
  const value = who.kind === "resource" ? event.resource : cellAt(event, who.key);
  return value === null || value === undefined || value === "" ? null : value;
}

/** Whether `value` did any of the case's events. */
export function caseHasWho(trace: Trace, who: MapWho, value: string): boolean {
  return trace.events.some((event) => whoOf(event, who) === value);
}

/**
 * Where `value` works on the map: the steps with their events, the paths into and out of those events (a hidden
 * activity is passed through, as the map draws its cases), each step's share, and the typical wait before work handed
 * to them was picked up.
 */
export function workOnMap(traces: readonly Trace[], who: MapWho, value: string, hidden?: ReadonlySet<number>): WorkOnMap {
  const nodes = new Set<number>(), edges = new Set<string>(), edgeCounts = new Map<string, number>();
  const waitSums = new Map<string, { sum: number; count: number }>();
  const light = (key: string, wait: number | null = null) => {
    edges.add(key);
    edgeCounts.set(key, (edgeCounts.get(key) ?? 0) + 1);
    if (wait === null) return;
    const entry = waitSums.get(key) ?? { sum: 0, count: 0 };
    entry.sum += wait; entry.count++;
    waitSums.set(key, entry);
  };
  const theirs = new Map<number, number>(), all = new Map<number, number>();
  const waits: number[] = [];
  let events = 0, cases = 0;
  for (const trace of traces) {
    let inCase = false;
    // The previous drawn step and whether it was theirs; START before the first.
    let before = START, beforeMine = false, beforeTime: number | null = null;
    // The previous event (drawn or not) for the wait: its time and whether it was theirs.
    let lastTime: number | null = null, lastMine: boolean | null = null;
    for (const event of trace.events) {
      const mine = whoOf(event, who) === value;
      const activity = event.activity;
      const time = parseInstant(event.timestamp);
      if (mine) {
        events++;
        inCase = true;
        theirs.set(activity, (theirs.get(activity) ?? 0) + 1);
        if (lastMine === false && lastTime !== null && time !== null && time >= lastTime) waits.push((time - lastTime) / 1000);
      }
      all.set(activity, (all.get(activity) ?? 0) + 1);
      if (time !== null) lastTime = time;
      lastMine = mine;
      if (hidden?.has(activity)) continue;
      if (mine) nodes.add(activity);
      if (mine || beforeMine) light(edgeKey(before, activity), before !== START && beforeTime !== null && time !== null && time >= beforeTime ? (time - beforeTime) / 1000 : null);
      before = activity;
      beforeMine = mine;
      beforeTime = time;
    }
    if (beforeMine) light(edgeKey(before, END));
    if (inCase) cases++;
  }
  const sorted = ascending(waits), mid = sorted.length >> 1;
  return {
    nodes, edges, edgeCounts, events, cases,
    edgeWaits: new Map([...waitSums].map(([key, entry]) => [key, entry.sum / entry.count])), total: traces.length,
    steps: [...theirs].map(([activity, count]) => ({ activity, events: count, all: all.get(activity) ?? count }))
      .sort((a, b) => b.events - a.events || a.activity - b.activity),
    pickup: waits.length ? { median: sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2, count: waits.length } : null,
  };
}
