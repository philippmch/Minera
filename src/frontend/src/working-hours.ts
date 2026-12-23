// Round LM-C9: "Count working hours only", shared by the Timing view and the
// Process map's performance view. One remembered setting (on/off and the
// schedule), so turning it on in one view shows the other in working hours too.
import { useSyncExternalStore } from "react";
import { businessHoursText, parseBusinessHours, weeklySecondsText, workingSeconds, type WeeklySlots } from "./business-hours";
import { clockOffset, eventInstants, type LogClock } from "./log-clock";
import { inChunks, wholly, type Slices } from "./slices";
import { readStored, writeStored } from "./storage";
import { type Measure } from "./timing-overview";
import { formatDuration, type DurationStats, type Trace } from "./types";
import { edgeKey } from "./layout";

export const WORKING_KEY = "minera.timing.workingHours";
export const DEFAULT_WORKING_HOURS = "Mon-Fri 09:00-17:00";

export interface WorkingSetting { on: boolean; text: string; }

function storedWorkingHours(): WorkingSetting {
  try {
    const value = JSON.parse(readStored(WORKING_KEY) ?? "null") as { on?: unknown; text?: unknown } | null;
    return { on: value?.on === true, text: typeof value?.text === "string" && value.text.trim() ? value.text : DEFAULT_WORKING_HOURS };
  } catch {
    return { on: false, text: DEFAULT_WORKING_HOURS };
  }
}

let current: WorkingSetting | null = null;
const listeners = new Set<() => void>();
const snapshot = () => (current ??= storedWorkingHours());
const subscribe = (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; };

export function setWorkingHours(next: WorkingSetting): void {
  current = next;
  writeStored(WORKING_KEY, JSON.stringify(next));
  for (const listener of listeners) listener();
}

/** The remembered setting, outside a component. */
export const workingHours = (): WorkingSetting => snapshot();

/** Forgets the setting read so far (tests start each case from storage). */
export function resetWorkingHours(): void { current = null; }

/** The remembered working-hours setting and its setter, the same in every view. */
export function useWorkingHours(): [WorkingSetting, (next: WorkingSetting) => void] {
  return [useSyncExternalStore(subscribe, snapshot, snapshot), setWorkingHours];
}

export interface WorkingSchedule {
  measure: Measure;
  /** Hours of a working day of the schedule (8 for Mon-Fri 09:00-17:00). */
  dayHours: number;
}

/** Hours of a working day of a schedule: its weekly hours over the days it works (8 for Mon-Fri 09:00-17:00). */
export function scheduleDayHours(slots: WeeklySlots): number {
  const days = new Set(slots.flatMap(([from, to]) => { const out: number[] = []; for (let at = from; at < to; at += 3600) out.push(Math.floor(at / 86400)); return out; })).size;
  const weekly = slots.reduce((sum, [from, to]) => sum + to - from, 0) / 3600;
  return days ? weekly / days : 8;
}

/** The schedule a setting puts in effect, read on the log's clock; null when off or unreadable. */
export function workingSchedule(setting: WorkingSetting, clock: LogClock): WorkingSchedule | null {
  if (!setting.on) return null;
  const parsed = parseBusinessHours(setting.text);
  if ("error" in parsed || !parsed.slots.length) return null;
  // Round MV: one schedule for the views of a log: what one of them worked out by its measure answers the others.
  const known = schedules.get(clock);
  if (known?.text === setting.text) return known.schedule;
  const schedule = { measure: workingSeconds(parsed.slots, time => clockOffset(clock, time)), dayHours: scheduleDayHours(parsed.slots) };
  schedules.set(clock, { text: setting.text, schedule });
  return schedule;
}
const schedules = new WeakMap<LogClock, { text: string; schedule: WorkingSchedule }>();

/**
 * The schedule the case-duration filter counts in (round LM-C10): the weekly
 * seconds the server takes, the hours of a working day and the schedule in
 * words, or why the text is no schedule (whether or not the views count
 * working hours: the filter's unit asks for it).
 */
export function workingFilterSchedule(text: string): { wire: string; dayHours: number; words: string } | { error: string } {
  const parsed = parseBusinessHours(text.trim() ? text : DEFAULT_WORKING_HOURS);
  if ("error" in parsed) return { error: parsed.error };
  if (!parsed.slots.length) return { error: "The working hours are empty, so every case would last 0 working hours." };
  return { wire: weeklySecondsText(parsed.slots), dayHours: scheduleDayHours(parsed.slots), words: businessHoursText(parsed.slots) };
}

/** Count, total, mean, median (middle of two), min and max of some durations; null for none. */
export function durationStats(values: readonly number[]): DurationStats | null {
  if (!values.length) return null;
  const sorted = Float64Array.from(values).sort(), mid = sorted.length >> 1;
  let total = 0;
  for (const value of sorted) total += value;
  return { count: sorted.length, total, mean: total / sorted.length, median: sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2, min: sorted[0], max: sorted[sorted.length - 1] };
}

/**
 * The wait on every path of the Process map, measured on the cases: from
 * one event to the next one of an activity the map shows (hidden activities
 * are passed through, as the map draws them), keyed like the map's edges. A
 * step back in time waits 0, events without a readable time are skipped.
 */
export const pathWaits = (traces: readonly Trace[], measure: Measure, hidden?: ReadonlySet<number>): Map<string, DurationStats> => wholly(pathWaitSlices(traces, measure, hidden));

/** Round LM-C70: pathWaits in slices (0.5 s at once on 150,000 cases as "Count working hours only" was ticked). */
export function* pathWaitSlices(traces: readonly Trace[], measure: Measure, hidden?: ReadonlySet<number>): Slices<Map<string, DurationStats>> {
  const values = new Map<string, number[]>();
  yield* inChunks(traces.length, (from, to) => {
    for (let place = from; place < to; place++) {
      const events = traces[place].events, times = eventInstants(events);
      let previous: {activity: number; time: number} | null = null;
      for (let index = 0; index < events.length; index++) {
        const activity = events[index].activity, time = times[index];
        if (hidden?.has(activity) || !Number.isFinite(time)) continue;
        if (previous) {
          const key = edgeKey(previous.activity, activity);
          let list = values.get(key);
          if (!list) values.set(key, list = []);
          list.push(time > previous.time ? measure(previous.time, time) : 0);
        }
        previous = {activity, time};
      }
    }
  });
  return yield* statsOfPaths(values);
}

/** Each path's waits as their statistics, a path at a time. */
export function* statsOfPaths(values: ReadonlyMap<string, readonly number[]>): Slices<Map<string, DurationStats>> {
  const out = new Map<string, DurationStats>();
  for (const [key, list] of values) { yield; out.set(key, durationStats(list)!); }
  return out;
}

/**
 * A short working duration for a map label: like the calendar labels up to
 * two hours, then working hours ("4.6 wh"), then working days of the
 * schedule ("3.1 wd") from two of them on.
 */
export function shortWorking(seconds: number | null | undefined, dayHours: number): string {
  if (seconds === null || seconds === undefined || !Number.isFinite(seconds) || seconds < 0) return "—";
  if (seconds < 2 * 3600) return formatDuration(seconds);
  const hours = seconds / 3600;
  const round = (value: number) => value >= 10 ? String(Math.round(value)) : (Math.round(value * 10) / 10).toFixed(1);
  if (!(dayHours > 0) || hours < 2 * dayHours) return `${round(hours)} wh`;
  return `${round(hours / dayHours)} wd`;
}
