// Round LM-C9: "Count working hours only", shared by the Timing view and the
// Process map's performance view. One remembered setting (on/off and the
// schedule), so turning it on in one view shows the other in working hours too.
import { useSyncExternalStore } from "react";
import { businessHoursText, parseBusinessHours, weeklySecondsText, workingSeconds, type WeeklySlots } from "./business-hours";
import { clockOffset, eventInstants, type LogClock } from "./log-clock";
import { inChunks, wholly, type Slices } from "./slices";
import { readStored, writeStored } from "./storage";
import { type Measure } from "./timing-overview";
import { NO_CALENDAR, type WorkCalendar } from "./work-calendar";
import { formatDuration, type DurationStats, type Trace } from "./types";
import { edgeKey } from "./layout";

export const WORKING_KEY = "minera.timing.workingHours";
export const DEFAULT_WORKING_HOURS = "Mon-Fri 09:00-17:00";

export interface WorkingSetting {
  on: boolean; text: string;
  /** Round LM-C128: days off count as working days all the same. */
  everyDay?: boolean;
}
/** The setting with the days off of the log shown, which it keeps from counting. */
export interface WorkingNow extends WorkingSetting { daysOff?: readonly string[]; }

function storedWorkingHours(): WorkingSetting {
  try {
    const value = JSON.parse(readStored(WORKING_KEY) ?? "null") as { on?: unknown; text?: unknown; everyDay?: unknown } | null;
    return { on: value?.on === true, text: typeof value?.text === "string" && value.text.trim() ? value.text : DEFAULT_WORKING_HOURS, ...(value?.everyDay === true ? { everyDay: true } : {}) };
  } catch {
    return { on: false, text: DEFAULT_WORKING_HOURS };
  }
}

let current: WorkingNow | null = null;
const listeners = new Set<() => void>();
const told = () => { for (const listener of listeners) listener(); };
const withDaysOff = ({ on, text, everyDay }: WorkingSetting): WorkingNow => ({ on, text, ...(everyDay ? { everyDay } : shown.daysOff.length ? { daysOff: shown.daysOff } : {}) });
const snapshot = () => (current ??= withDaysOff(storedWorkingHours()));
const subscribe = (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; };

export function setWorkingHours({ on, text, everyDay }: WorkingSetting): void {
  const next = { on, text, ...(everyDay ? { everyDay } : {}) };
  current = withDaysOff(next);
  writeStored(WORKING_KEY, JSON.stringify(next));
  told();
}

/** Round LM-C128: the hours and days off of the log shown (work-calendar.ts), and of which log they are: a filtered log's cases are too few to tell them. */
let shown: WorkCalendar = NO_CALENDAR, shownOf: string | undefined;
const CALENDARS_KEY = "minera.workCalendars", CALENDARS_KEPT = 12;
/** A calendar with the log it is of, as it is kept and saved with an analysis. */
export interface KeptCalendar extends WorkCalendar { id: string; }
/** The calendar of the log `id` names, once it is known: read from it, or kept from before the page was loaded again. */
export function showWorkCalendar(id: string | undefined, calendar?: WorkCalendar): void {
  if (calendar && id !== undefined) keepWorkCalendar({ id, ...calendar });
  else if (id === shownOf) return;
  shown = calendar ?? keptCalendars().find((kept) => kept.id === id) ?? NO_CALENDAR; shownOf = id;
  current = withDaysOff(snapshot());
  told();
}
export function keepWorkCalendar(calendar: KeptCalendar): void {
  writeStored(CALENDARS_KEY, JSON.stringify([calendar, ...keptCalendars().filter((kept) => kept.id !== calendar.id)].slice(0, CALENDARS_KEPT)));
}
/** That of the log shown, for an analysis saved as a file. */
export const shownCalendar = (): KeptCalendar | undefined => shownOf === undefined || shown === NO_CALENDAR ? undefined : { id: shownOf, hours: shown.hours, always: shown.always, daysOff: shown.daysOff };
export function readCalendar(value: unknown): KeptCalendar | undefined {
  if (typeof value !== "object" || value === null) return undefined;
  const { id, hours, always, daysOff } = value as Record<keyof KeptCalendar, unknown>;
  return typeof id !== "string" ? undefined : { id, hours: typeof hours === "string" ? hours : null, always: always === true, daysOff: Array.isArray(daysOff) ? daysOff.filter((day): day is string => typeof day === "string" && /^\d{4}-\d\d-\d\d$/.test(day)).sort() : [] };
}
function keptCalendars(): KeptCalendar[] {
  try { const kept: unknown = JSON.parse(readStored(CALENDARS_KEY) ?? "[]"); return Array.isArray(kept) ? kept.flatMap((value) => readCalendar(value) ?? []) : []; } catch { return []; }
}
export const useWorkCalendar = (): WorkCalendar => useSyncExternalStore(subscribe, () => shown, () => shown);

/** The remembered setting, outside a component. */
export const workingHours = (): WorkingNow => snapshot();

/** Forgets the setting read so far (tests start each case from storage). */
export function resetWorkingHours(): void { current = null; shown = NO_CALENDAR; shownOf = undefined; }

/** The remembered working-hours setting and its setter, the same in every view. */
export function useWorkingHours(): [WorkingNow, (next: WorkingSetting) => void] {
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
export function workingSchedule(setting: WorkingNow, clock: LogClock): WorkingSchedule | null {
  if (!setting.on) return null;
  const parsed = parseBusinessHours(setting.text);
  if ("error" in parsed || !parsed.slots.length) return null;
  // Round MV: one schedule for the views of a log: what one of them worked out by its measure answers the others.
  const known = schedules.get(clock);
  if (known?.text === setting.text && known.daysOff === setting.daysOff) return known.schedule;
  const schedule = { measure: workingSeconds(parsed.slots, time => clockOffset(clock, time), setting.daysOff), dayHours: scheduleDayHours(parsed.slots) };
  schedules.set(clock, { text: setting.text, daysOff: setting.daysOff, schedule });
  countedBy.set(schedule.measure, { setting: { on: true, text: setting.text, ...(setting.daysOff ? { daysOff: setting.daysOff } : {}) }, clock });
  return schedule;
}
const countedBy = new WeakMap<Measure, { setting: WorkingNow; clock: LogClock }>();
/** Round NH: the setting and the clock a schedule's measure counts by, for a helper thread, which cannot be handed the function. */
export const measuredBy = (measure: Measure): { setting: WorkingNow; clock: LogClock } | undefined => countedBy.get(measure);
const schedules = new WeakMap<LogClock, { text: string; daysOff: WorkingNow["daysOff"]; schedule: WorkingSchedule }>();

/**
 * The schedule the case-duration filter counts in (round LM-C10): the weekly
 * seconds the server takes (with the days off), the hours of a working day and the schedule in
 * words, or why the text is no schedule (whether or not the views count
 * working hours: the filter's unit asks for it).
 */
export function workingFilterSchedule({ text, daysOff = [] }: Pick<WorkingNow, "text" | "daysOff">): { wire: string; dayHours: number; words: string } | { error: string } {
  const parsed = parseBusinessHours(text.trim() ? text : DEFAULT_WORKING_HOURS);
  if ("error" in parsed) return { error: parsed.error };
  if (!parsed.slots.length) return { error: "The working hours are empty, so every case would last 0 working hours." };
  return { wire: `${weeklySecondsText(parsed.slots)}${daysOff.length ? ` except ${daysOff.join(",")}` : ""}`, dayHours: scheduleDayHours(parsed.slots), words: businessHoursText(parsed.slots) };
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
