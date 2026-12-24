// Round LM-C128: the hours a log is worked in, and the days nobody works though their weekday is a working day.
//
// "Count working hours only" counted Monday to Friday, 09:00 to 17:00, whatever hours the log keeps, and a permit
// handed in on 23 December took four working days longer than one of November: 25 and 26 December, Easter Monday and
// the days between the years counted as worked. Both are in the log: when its steps are done, and on which Thursdays
// nothing is done while on the Thursdays around them there is.
//
// What comes in by itself on every day of the week (an online portal, a shop's orders) says nothing of when people
// work, so where most steps rest on some day of the week only those are read.
//
// Round LM-C156: where all invoices are paid on Thursdays, a Thursday has six times the work of a Wednesday, and
// Wednesdays and Fridays were no working days any more. Steps that keep to one or two days say nothing of the others.
import type { FlatCases } from "./flat-cases";
import { clockOffset, severalZones, type LogClock } from "./log-clock";
import { isMadeUp } from "./made-up-day";
import { inChunks, type Slices } from "./slices";

export interface WorkCalendar {
  /** "Mon-Fri 08:00-16:00", as the working hours are written; null where the log does not tell. */
  hours: string | null;
  /** Somebody works at every hour of the day. */
  always: boolean;
  /** Days without work ("2025-12-25"), in order. */
  daysOff: string[];
}

export const NO_CALENDAR: WorkCalendar = { hours: null, always: false, daysOff: [] };

const DAY = 86_400_000, HOUR = 3_600_000, NAMES = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
/** A step with less than this share on its quietest day of the week rests on that day; steps that do so are read alone where they are this much of the log. */
const RESTS = 0.02, RESTING = 0.3;
/** A step keeps to its own days where two of the week hold this share of it; it is left out where the others are this much of the log. */
const OWN_DAYS = 0.95, WITHOUT_THEM = 0.2;
/** A weekday with this share of the busiest one's work is a working day. */
const WORKED = 0.15;
/** The same weekday in so many weeks before and after says what a day would have had. */
const WEEKS = 4;
/** A day off has at most this share of it, and more days without work than this among the working days are no holidays. */
const HARDLY = 0.05, MOST_OFF = 0.12;
/** Of the days off told, so many may be without work by chance. */
const CHANCE = 0.1;
/** An hour with this share of a busy one belongs to the working day, which may pause for so long, and holds this share of the work. */
const BUSY = 0.1, LUNCH = 2, WITHIN = 0.85;
/** Six hours in a row with this share of the work: nobody closes. A day this many hours shorter has hours of its own. */
const AWAKE = 0.05, SHORTER = 2;
const FEWEST_EVENTS = 200, FEWEST_DAYS = 28;

/** 0: Monday, of a day counted from 1 January 1970, a Thursday. */
const weekdayOf = (day: number) => ((day + 3) % 7 + 7) % 7;
const middle = (values: readonly number[]) => { const sorted = [...values].sort((a, b) => a - b), half = sorted.length >> 1; return sorted.length % 2 ? sorted[half] : (sorted[half - 1] + sorted[half]) / 2; };
const total = (values: ArrayLike<number>) => { let sum = 0; for (let at = 0; at < values.length; at++) sum += values[at]; return sum; };

export function* workCalendarSlices({ names, offsets, steps, ends }: Pick<FlatCases, "names" | "offsets" | "steps" | "ends">, clock: LogClock): Slices<WorkCalendar> {
  const size = offsets.length - 1, walls = new Float64Array(steps.length).fill(NaN), week = names.map(() => new Float64Array(7));
  let first = Infinity, last = -Infinity, midnight = 0, timed = 0;
  yield* inChunks(size, (from, to) => { for (let at = offsets[from]; at < offsets[to]; at++) {
    if (Number.isNaN(ends[at])) continue;
    const wall = walls[at] = ends[at] + clockOffset(clock, ends[at]) * 60_000, day = Math.floor(wall / DAY);
    timed++; week[steps[at]][weekdayOf(day)]++;
    if (wall === day * DAY) midnight++;
    if (wall < first) first = wall;
    if (wall > last) last = wall;
  } });
  if (timed < FEWEST_EVENTS || last - first < FEWEST_DAYS * DAY || isMadeUp(first, last)) return NO_CALENDAR;
  const resting = week.map((days) => { const all = total(days); return all >= 30 && Math.min(...days) < RESTS * all; }), rest = week.reduce((sum, days, step) => sum + (resting[step] ? total(days) : 0), 0), all = rest >= RESTING * timed ? resting : resting.map(() => true);
  const kept = week.map((days, step) => { const [first, second] = [...days].sort((a, b) => b - a), sum = total(days); return all[step] && !(sum >= 30 && first + second >= OWN_DAYS * sum); });
  const others = week.reduce((sum, days, step) => sum + (kept[step] ? total(days) : 0), 0), read = others >= Math.max(FEWEST_EVENTS / 2, WITHOUT_THEM * timed) ? kept : all;

  // Cases worked on each day, so that a case with ten steps in an hour is no ten times as busy a day.
  // Round LM-C160: written on the clocks of several places, a log can have office hours in each and be worked on without a pause: when Berlin goes home, Denver takes over.
  if (severalZones(clock)) {
    const everywhere = new Float64Array(24);
    yield* inChunks(size, (from, to) => { for (let at = offsets[from]; at < offsets[to]; at++) if (!Number.isNaN(ends[at]) && read[steps[at]]) everywhere[Math.floor((ends[at] % DAY) / HOUR)]++; });
    if (aroundTheClock(everywhere)) return { hours: null, always: true, daysOff: [] };
  }
  const start = Math.floor(first / DAY), days = Math.floor(last / DAY) - start + 1, counts = new Float64Array(days), hours = Array.from({ length: 7 }, () => new Float64Array(24)), seen = new Int32Array(days).fill(-1);
  yield* inChunks(size, (from, to) => { for (let index = from; index < to; index++) for (let at = offsets[index]; at < offsets[index + 1]; at++) {
    if (Number.isNaN(walls[at]) || !read[steps[at]]) continue;
    const day = Math.floor(walls[at] / DAY);
    hours[weekdayOf(day)][Math.floor((walls[at] - day * DAY) / HOUR)]++;
    if (seen[day - start] !== index) { seen[day - start] = index; counts[day - start]++; }
  } });
  const byDay = hours.map(total), busiest = Math.max(...byDay), worked = byDay.map((count) => count >= WORKED * busiest);
  return { daysOff: daysOff(counts, start, worked), ...(midnight >= 0.3 * timed ? { hours: null, always: false } : usualHours(hours, worked)) };
}

/** The working days on which (nearly) nothing is done though the same weekday of the weeks around has work. */
function daysOff(counts: Float64Array, start: number, worked: readonly boolean[]): string[] {
  const asked: { at: number; usual: number }[] = [], spread: number[] = [];
  for (let at = 0; at < counts.length; at++) {
    if (!worked[weekdayOf(start + at)]) continue;
    const beside = [-1, 1].map((side) => Array.from({ length: WEEKS }, (_, week) => counts[at + side * 7 * (week + 1)]).filter((count) => count !== undefined));
    // Before its first and after its last weeks a log has nothing to compare with.
    if (beside.some((weeks) => !weeks.length)) continue;
    const usual = Math.min(...beside.map(middle));
    if (usual <= 0) continue;
    asked.push({ at, usual }); spread.push((counts[at] - usual) ** 2 / usual);
  }
  if (!asked.length) return [];
  // How much more days differ than work coming in by chance would (1): 0.455 is the middle of such squares.
  const uneven = Math.max(1, middle(spread) / 0.455), likely = asked.map((day) => ({ ...day, chance: Math.exp(-day.usual / uneven) })).sort((a, b) => a.chance - b.chance);
  // Of the days told, few may be such that only by chance nothing was done.
  const off: number[] = [];
  let byChance = 0, told = 0;
  for (const { at, usual, chance } of likely) { byChance += chance; if (counts[at] <= HARDLY * usual) { off.push(at); if (byChance <= CHANCE * off.length) told = off.length; } }
  return told > Math.max(3, MOST_OFF * asked.length) ? [] : off.slice(0, told).sort((a, b) => a - b).map((at) => new Date((start + at) * DAY).toISOString().slice(0, 10));
}

/** The hours around the busiest one in which work is done, with a pause at noon; null where they hold too little of it. */
function dayHours(hours: ArrayLike<number>): readonly [from: number, to: number] | null {
  const all = total(hours);
  let peak = 0;
  for (let hour = 1; hour < 24; hour++) if (hours[hour] > hours[peak]) peak = hour;
  const least = BUSY * middle([...Array.from(hours)].sort((a, b) => b - a).slice(0, 6)), busy = (hour: number) => hour >= 0 && hour < 24 && hours[hour] > 0 && hours[hour] >= least;
  let from = peak, to = peak;
  for (let hour = peak - 1; hour >= from - 1 - LUNCH; hour--) if (busy(hour)) from = hour;
  for (let hour = peak + 1; hour <= to + 1 + LUNCH; hour++) if (busy(hour)) to = hour;
  let within = 0;
  for (let hour = from; hour <= to; hour++) within += hours[hour];
  return within >= WITHIN * all ? [from, to + 1] : null;
}

/** Whether no six hours of the day are (nearly) without work. */
function aroundTheClock(hours: ArrayLike<number>): boolean {
  let quietest = Infinity;
  for (let from = 0; from < 24; from++) { let six = 0; for (let at = 0; at < 6; at++) six += hours[(from + at) % 24]; quietest = Math.min(quietest, six); }
  return quietest >= AWAKE * total(hours);
}
const clockHour = (hour: number) => `${String(hour).padStart(2, "0")}:00`;
/** "Mon-Fri 08:00-18:00, Sat 09:00-13:00", of the days worked. */
function usualHours(hours: readonly Float64Array[], worked: readonly boolean[]): Pick<WorkCalendar, "hours" | "always"> {
  const sum = Array.from({ length: 24 }, (_, hour) => hours.reduce((all, day) => all + day[hour], 0));
  if (aroundTheClock(sum)) return { hours: null, always: true };
  const common = dayHours(Array.from({ length: 24 }, (_, hour) => hours.reduce((all, day, at) => all + (worked[at] ? day[hour] : 0), 0)));
  if (!common) return { hours: null, always: false };
  const own = hours.map((day, at) => {
    if (!worked[at]) return "";
    const its = total(day) >= FEWEST_EVENTS / 2 ? dayHours(day) : null, [from, to] = its && its[1] - its[0] <= common[1] - common[0] - SHORTER ? its : common;
    return `${clockHour(from)}-${clockHour(to)}`;
  });
  const parts: string[] = [];
  for (let day = 0; day < 7;) {
    let until = day;
    while (until + 1 < 7 && own[until + 1] === own[day]) until++;
    if (own[day]) parts.push(`${NAMES[day]}${until > day ? `-${NAMES[until]}` : ""} ${own[day]}`);
    day = until + 1;
  }
  return { hours: parts.join(", "), always: false };
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
/** "18–21 Apr, 1 May, 24 Dec 2025 – 1 Jan 2026": days with nothing but a weekend between them as one stretch. */
export function daysOffWords(days: readonly string[]): string {
  const runs: [from: number, to: number][] = [];
  for (const text of days) {
    const day = Math.floor(Date.parse(text) / DAY), run = runs[runs.length - 1];
    if (run && (day - run[1] === 1 || day - run[1] <= 3 && weekdayOf(day) === 0 && weekdayOf(run[1]) >= 4)) run[1] = day; else runs.push([day, day]);
  }
  const parts = (day: number) => { const date = new Date(day * DAY); return { day: date.getUTCDate(), month: MONTHS[date.getUTCMonth()], year: date.getUTCFullYear() }; };
  // A year is said once, behind the last of its days.
  return runs.map(([from, to], index) => {
    const a = parts(from), b = parts(to), next = runs[index + 1] && parts(runs[index + 1][0]), year = next && next.year === b.year ? "" : ` ${b.year}`;
    return from === to ? `${b.day} ${b.month}${year}` : a.month === b.month ? `${a.day}–${b.day} ${b.month}${year}` : `${a.day} ${a.month}${a.year === b.year ? "" : ` ${a.year}`} – ${b.day} ${b.month}${a.year === b.year ? year : ` ${b.year}`}`;
  }).join(", ");
}
