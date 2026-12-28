// Round LM-C255: a step that rests from some hour on one weekday, while the rest of the house works on.
//
// Whatever reaches a laboratory after Friday noon is registered on Monday, though its measurements go on until five; an
// office takes no applications on Wednesday afternoons. week-times.ts asks by the hour and by the day, each by itself: in
// the hours after noon of all days a fifth of the cases wait long, on a Friday a third do, neither of them the typical one,
// and nothing was said, or that the step two after it takes longer from a Friday on. So the days are held against each
// other here from each hour on: whether a step is hardly done there, though it was in the morning, though it is at that
// time on the other days, and though other steps are done then (or this one, where it is one branch's that rests).
import { NO_VALUE, type CaseColumn } from "./case-columns";
import type { FlatCases } from "./flat-cases";
import type { LogClock } from "./log-clock";
import { numberList } from "./number-list";
import { inChunks, type Slices } from "./slices";
import { ascending } from "./sorted";
import { middleOf } from "./timing-overview";
import { dayOf, hourOf, type WeekFinding } from "./week-times";

/** Every wait of the log: the events it is from and to, its case, and how long it is by the clock asked for. */
export interface NotedWaits { at: ArrayLike<number>; done: ArrayLike<number>; cases: ArrayLike<number>; seconds: ArrayLike<number>; }

/** Times a step is done, and waits on either side, at least; steps looked at. */
const DONE = 240, FEWEST = 30, MOST_STEPS = 200;
/** A day with this share of the step's busiest one is a day it is done on, of which there are this many at least: one or two are told as such (week-times.ts). */
const DONE_ON = 0.15, WORKING_DAYS = 4;
/** The hours it may stop at; how much of it there may still be from then on, and must have been before, and how much of what else is done must go on, all as on the other days. */
const HOURS = [9, 20] as const, HARDLY = 0.1, BEFORE = 0.4, GOES_ON = 0.5;
/** How many times as long is typically waited, and how much longer at least (seconds); in how many weeks. */
const LONGER = 2, LEAST = 6 * 3600, WEEKS = 4;
/** What comes shortly before the last of the day is done waits as well: hours before it looked at, and cases one must have. */
const EARLIER = 4, OF_AN_HOUR = 8;
/** Findings told. Events times columns up to which each value is asked by itself, and counts kept for them (4 bytes each). */
const TOLD = 2, MOST_ASKED = 20_000_000, MOST_COUNTS = 10_000_000;
const WEEK = 7 * 24, WEEK_MS = 7 * 86_400_000;

type Early = WeekFinding & { kind: "wait" };
interface Rest { step: number; day: number; hour: number; column?: CaseColumn; value: number; }

export function* earlyRestSlices(table: FlatCases, clock: LogClock, kinds: readonly CaseColumn[], waits: NotedWaits): Slices<Early[]> {
  const { names, offsets, steps, ends, starts } = table, width = names.length, size = table.ids.length;
  if (width < 2 || width > MOST_STEPS || steps.length < DONE) return [];
  const moment = (at: number) => starts && starts[at] <= ends[at] ? starts[at] : ends[at], columns = steps.length * kinds.length <= MOST_ASKED && kinds.reduce((sum, { values }) => sum + values.length, 0) * width * WEEK <= MOST_COUNTS ? kinds : [];
  // What is done in each hour of the week, of each step, and of each value of a column.
  let many = 0;
  const firsts = columns.map(({ values }) => { const first = many; many += values.length; return first; });
  const all = new Float64Array(WEEK), done = new Float64Array(width * WEEK), apart = new Int32Array(many * width * WEEK), place = new Uint8Array(steps.length).fill(WEEK);
  yield* inChunks(size, (from, to) => { for (let index = from; index < to; index++) for (let at = offsets[index]; at < offsets[index + 1]; at++) {
    const time = moment(at);
    if (Number.isNaN(time)) continue;
    const hour = 24 * dayOf(clock, time) + hourOf(clock, time);
    place[at] = hour; all[hour]++; done[steps[at] * WEEK + hour]++;
    for (let one = 0; one < columns.length; one++) { const value = columns[one].of[index]; if (value !== NO_VALUE) apart[((firsts[one] + value) * width + steps[at]) * WEEK + hour]++; }
  } });
  const rests: Rest[] = [];
  for (let step = 0; step < width; step++) {
    const own = done.subarray(step * WEEK, (step + 1) * WEEK), found = restOf(own, all);
    if (found) { rests.push({ step, value: -1, ...found }); continue; }
    if (!many) continue;
    columns.forEach((column, one) => column.values.forEach((_, value) => {
      const from = ((firsts[one] + value) * width + step) * WEEK, rest = restOf(apart.subarray(from, from + WEEK), own);
      if (rest) rests.push({ step, column, value, ...rest });
    }));
    yield;
  }
  if (!rests.length) return [];
  const found: { item: Early; weight: number }[] = [];
  for (const rest of rests) { const item = yield* waitedFor(rest); if (item) found.push({ item, weight: item.cases[0] * (item.median[0] - item.median[1]) }); }
  found.sort((a, b) => b.weight - a.weight);
  // The branch in Bonn has a town, a manager and a number of its own: one finding a step.
  return found.filter(({ item }, at) => found.findIndex((other) => other.item.to === item.to) === at).slice(0, TOLD).map(({ item }) => item);

  /** The day and the earliest hour from which on nearly nothing of these is done, though of all it is. */
  function restOf(own: ArrayLike<number>, whole: ArrayLike<number>): { day: number; hour: number } | null {
    const sum = (counts: ArrayLike<number>, day: number, from: number, to: number) => { let total = 0; for (let hour = from; hour < to; hour++) total += counts[24 * day + hour]; return total; };
    const days = Array.from({ length: 7 }, (_, day) => sum(own, day, 0, 24)), busiest = Math.max(...days);
    if (days.reduce((total, count) => total + count, 0) < DONE) return null;
    const working = days.flatMap((count, day) => count >= DONE_ON * busiest ? [day] : []);
    if (working.length < WORKING_DAYS) return null;
    let best: { day: number; hour: number; lost: number } | null = null;
    for (const day of working) {
      const others = working.filter((other) => other !== day), typical = (of: (day: number) => number) => middleOf(ascending(others.map(of)));
      for (let hour = HOURS[0]; hour <= HOURS[1]; hour++) {
        const due = typical((other) => sum(own, other, hour, 24)), late = sum(own, day, hour, 24), beside = (other: number) => sum(whole, other, hour, 24) - sum(own, other, hour, 24);
        if (due < FEWEST || late > HARDLY * due) continue;
        if (sum(own, day, 0, hour) >= BEFORE * typical((other) => sum(own, other, 0, hour)) && beside(day) >= GOES_ON * typical(beside) && beside(day) >= FEWEST && (!best || due - late > best.lost)) best = { day, hour, lost: due - late };
        break;
      }
    }
    return best;
  }

  /** How long those that came then waited for it, and those that came at the same time on other days. */
  function* waitedFor({ step, day, hour: stopped, column, value }: Rest): Slices<Early | null> {
    const often = new Float64Array(width), { at, done: until, cases, seconds } = waits, mine = (index: number) => !column || column.of[index] === value;
    let hour = stopped;
    const isThen = (one: number) => place[one] >= 24 * day + hour && place[one] < 24 * (day + 1), late = (one: number) => place[one] < WEEK && place[one] % 24 >= hour;
    yield* inChunks(at.length, (lower, upper) => { for (let one = lower; one < upper; one++) if (at[one] !== until[one] && steps[until[one]] === step && isThen(at[one]) && mine(cases[one])) often[steps[at[one]]]++; });
    const before = often.indexOf(Math.max(...often));
    if (often[before] < FEWEST) return null;
    // By the hour they came at, on that day and on the others.
    const byHour = Array.from({ length: EARLIER }, () => [numberList(), numberList()]);
    yield* inChunks(at.length, (lower, upper) => { for (let one = lower; one < upper; one++) {
      const came = place[at[one]], ago = stopped - 1 - came % 24;
      if (came < WEEK && ago >= 0 && ago < EARLIER && at[one] !== until[one] && steps[until[one]] === step && steps[at[one]] === before && mine(cases[one])) byHour[ago][Math.floor(came / 24) === day ? 0 : 1].push(seconds[one]);
    } });
    for (const sides of byHour) {
      const [then, otherwise] = sides.map((side) => side.length < OF_AN_HOUR ? NaN : middleOf(ascending(side.all())));
      if (!(then >= LONGER * otherwise && then - otherwise >= LEAST)) break;
      hour--;
    }
    const sides = [numberList(), numberList()], others = [numberList(), numberList()], ids = new Set<number>(), weeks = new Set<number>();
    yield* inChunks(at.length, (lower, upper) => { for (let one = lower; one < upper; one++) {
      if (at[one] === until[one] || steps[until[one]] !== step || steps[at[one]] !== before || !late(at[one])) continue;
      const side = isThen(at[one]) ? 0 : 1;
      if (!mine(cases[one])) { others[side].push(seconds[one]); continue; }
      sides[side].push(seconds[one]);
      if (!side) { ids.add(cases[one]); weeks.add(Math.floor(ends[at[one]] / WEEK_MS)); }
    } });
    if (sides.some(({ length }) => length < FEWEST) || weeks.size < WEEKS) return null;
    const [then, otherwise] = sides.map((side) => ascending(side.all())), median: [number, number] = [middleOf(then), middleOf(otherwise)], mean = (values: Float64Array) => values.reduce((total, seconds) => total + seconds, 0) / values.length;
    if (!(median[0] >= LONGER * median[1] && median[0] - median[1] >= LEAST)) return null;
    const theirs = others.map((side) => side.length ? middleOf(ascending(side.all())) : NaN) as [number, number];
    return { kind: "wait", window: { unit: "day", from: day, length: 1, after: hour }, from: before, to: step, cases: [then.length, otherwise.length], ids: Int32Array.from(ids).sort(), median, mean: [mean(then), mean(otherwise)],
      ...(column ? { where: { label: column.label, value: column.values[value], others: theirs } } : {}) };
  }
}
