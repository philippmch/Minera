// Round LM-C290: a time of day something was agreed for.
//
// A practice's list has the "Appointment" of each visit as "09:15" beside the day, a festival's the "Shift start" of each volunteer, a loading dock its
// "Zeitfenster". Round LM-C289 keeps such a column beside the steps, but how long after it patients are called in, and that half of those at the
// car park check in late, was not told: only columns that name a day as well were held to their steps (on-plan.ts). Here they are read as a time on
// the case's day.

import { plannedColumnName } from "./csv-column-guess";
import { clockSeconds, looksLikeTimeOfDay } from "./csv-date-time";
import type { FlatCases } from "./flat-cases";
import { cellAt, eventsIn, leanLog } from "./lean-cases";
import { clockWall, logClock, wallToInstant } from "./log-clock";
import { inChunks, sharedSlices, type Slices } from "./slices";
import { SEEN_UNTIL } from "./step-durations";
import type { Trace } from "./types";

export interface ClockPlan {
  /** The column's name ("Appointment"). */
  label: string;
  /** That time of day on the day of the case's last step (ms), NaN without one. */
  at: Float64Array;
}

const SAMPLED = 400, DAY = 86_400_000;
/** The part of a column's cells that must be times of day, and of those the part that must be on the quarter of an hour, as what is agreed is. */
const CLOCKS = 0.95, QUARTERS = 0.95, FEWEST = 50;

/** The time of day a case was agreed for, on the day nearest to a moment. */
export const nearestDay = (planned: number, time: number): number => planned + Math.round((time - planned) / DAY) * DAY;

const filled = (value: string | null | undefined): value is string => value !== null && value !== undefined && value !== "";
const plansOf = sharedSlices<ClockPlan[]>();
/** The columns that hold one time of day a case, planned by their name or as they are all on the quarter of an hour. */
export const clockPlanSlices = (traces: readonly Trace[], table: FlatCases): Slices<ClockPlan[]> => plansOf(traces, [table], () => findClocks(traces, table));

function* findClocks(traces: readonly Trace[], { offsets, ends }: FlatCases): Slices<ClockPlan[]> {
  const size = traces.length, seen = new Map<string, { level: "case" | "event"; key: string; cells: number; clocks: number; quarters: number }>();
  const see = (level: "case" | "event", key: string, value: string | null | undefined) => {
    if (!filled(value)) return;
    const id = `${level}:${key}`;
    let column = seen.get(id);
    if (!column) seen.set(id, column = { level, key, cells: 0, clocks: 0, quarters: 0 });
    column.cells++;
    if (value.length > 11 || !looksLikeTimeOfDay(value)) return;
    column.clocks++;
    if (clockSeconds(value) % 900 === 0) column.quarters++;
  };
  for (let index = 0, step = Math.max(1, Math.floor(size / SAMPLED)); index < size; index += step) {
    const { attributes, events } = traces[index], last = events[events.length - 1]?.attributes;
    if (attributes) for (const key in attributes) see("case", key, attributes[key]);
    if (last) for (const key in last) see("event", key, last[key]);
  }
  const found: ClockPlan[] = [], lean = leanLog(traces), clock = logClock(traces);
  for (const { level, key, cells, clocks, quarters } of seen.values()) {
    if (key === SEEN_UNTIL || clocks < CLOCKS * cells || quarters < QUARTERS * clocks && !plannedColumnName(key)) continue;
    yield;
    const at = new Float64Array(size).fill(NaN);
    let known = 0, moved = 0;
    yield* inChunks(size, (from, to) => {
      for (let index = from; index < to; index++) {
        let text: string | null = null, same = true;
        if (level === "case") text = traces[index].attributes?.[key] ?? null;
        else for (let place = eventsIn(traces[index]) - 1; place >= 0; place--) {
          const value = lean ? lean.cellAt(lean.reader.starts[index] + place, key) : cellAt(traces[index].events[place], key);
          if (!filled(value)) continue;
          if (text === null) text = value; else if (text !== value) { same = false; break; }
        }
        // One time a case: what changes from row to row is the step's own.
        if (!same) { moved++; continue; }
        const seconds = filled(text) ? clockSeconds(text) : NaN, last = ends[offsets[index + 1] - 1];
        if (Number.isNaN(seconds) || !(offsets[index + 1] > offsets[index]) || Number.isNaN(last)) continue;
        at[index] = wallToInstant(clock, Math.floor(clockWall(clock, last).getTime() / DAY) * DAY + seconds * 1000);
        known++;
      }
    });
    if (known >= FEWEST && moved <= 0.05 * known) found.push({ label: key, at });
  }
  return found;
}
