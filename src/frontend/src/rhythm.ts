// Round RX: steps that come back on a rhythm: a contract's monthly invoice, a patient's weekly dialysis, a machine's yearly service.
//
// 16,000 contracts billed every month opened with "Cases spend most time between “Payment received” and “Invoice sent”: typically
// 27.1 days, 73% of all the time", and Resources said that 97% of the time goes by waiting for the system that sends them. Nobody waits
// there: the next invoice is due in a month, however quickly this one was paid. What does say something, that some customers pay after
// six days and others after three, stood below it or was not told.
//
// Such a step is found by its times alone: from one time a case comes to it to the next it is about as long nearly always, whatever
// happens between. The time up to it is told as the rhythm it is and counts for no wait (before-date.ts), and each round can be read as a
// case of its own (log-rounds.ts), which shows how a round goes and whose do not go that way.
import type { FlatCases } from "./flat-cases";
import { inChunks, sharedSlices, spreadCases, type Slices } from "./slices";
import { ascending } from "./sorted";

export interface Rhythm {
  step: number;
  /** Seconds from one time to the next, on average of those that are even. */
  apart: number;
  /** How often cases typically come to it, of those that do so more than once. */
  times: number;
  /** Round RZ: it comes on the same days of each week, so many of them; 0 where that differs by case. */
  weekly?: number;
}

const HOUR = 3_600_000;
/** Shorter than this it is the pace of a machine, which log-rounds.ts finds. */
const SHORTEST = 20 * HOUR;
/** Times from one to the next needed, and cases they are of; the part of these cases among all, and how often they come to the step. */
const FEWEST = 30, CASES = 5, CASES_PART = 0.2, TIMES = 4;
/** The part of those times that must lie so near the middle one: a month has 28 to 31 days, and what is due on a Sunday comes on Monday. */
const EVEN = 0.75, NEAR = 0.15;
/** Two steps of a round are as even as each other where this lies between them: the one waited for longer is the one the others follow. */
const AS_EVEN = 0.01;
/**
 * Round RZ: Monday, Wednesday and Friday: two days and three days apart, and even all the same: from each time to the one so many times later it
 * is a week, to a few hours. "Cases spend most time between “Left” and “Arrived”: 88% of all the time" was said of dialysis three times a week.
 */
const WEEK = 168 * HOUR, WEEKLY = 6 * HOUR, DAYS_A_WEEK = [2, 3, 4, 5, 6] as const;
/** The part of the cases with as many days a week for that to be said of all. */
const ALIKE = 0.85;
/** Cases and events looked at, evenly over the log. */
const LOOKED_AT = { cases: 20_000, events: 400_000 };

const known = sharedSlices<Rhythm[]>();
/** The steps that come on a rhythm, one for each length of it, the shortest first. */
export const rhythmSlices = (table: Pick<FlatCases, "names" | "offsets" | "steps" | "ends">): Slices<Rhythm[]> => known(table.steps, [], () => readRhythms(table));

const middle = (sorted: Float64Array) => sorted[sorted.length >> 1];

function* readRhythms({ names, offsets, steps, ends }: Pick<FlatCases, "names" | "offsets" | "steps" | "ends">): Slices<Rhythm[]> {
  const size = offsets.length - 1, width = names.length;
  if (size < CASES || steps.length < FEWEST) return [];
  // Steps that come as often as cases do have no rhythm: most logs are done here.
  const counts = new Int32Array(width);
  yield* inChunks(size, (from, to) => { for (let at = offsets[from]; at < offsets[to]; at++) counts[steps[at]]++; });
  const asked = counts.map((times) => Number(times >= TIMES * CASES_PART * size && times >= FEWEST));
  if (!asked.some(Boolean)) return [];
  const last = new Float64Array(width), seen = new Int32Array(width).fill(-1), came = new Int32Array(width), gaps = names.map(() => [] as number[]), starts = names.map(() => [] as number[]), before = names.map(() => [] as number[]), often = names.map(() => [] as number[]);
  let looked = 0;
  yield* spreadCases(size, steps.length / size, LOOKED_AT, (index) => {
    looked++;
    const own: number[] = [];
    let previous = NaN;
    for (let at = offsets[index]; at < offsets[index + 1]; at++) {
      const step = steps[at], time = ends[at];
      if (Number.isNaN(time)) continue;
      if (asked[step]) {
        if (seen[step] === index) { gaps[step].push(time - last[step]); before[step].push(time - previous); came[step]++; }
        else { seen[step] = index; came[step] = 1; own.push(step); }
        last[step] = time;
      }
      previous = time;
    }
    for (const step of own) if (came[step] > 1) { often[step].push(came[step]); starts[step].push(gaps[step].length - came[step] + 1); }
  });
  const found: (Rhythm & { off: number; waited: number })[] = [];
  const add = (step: number, times: number, rhythm: Pick<Rhythm, "apart" | "weekly">, off: number) => { found.push({ step, times, ...rhythm, off, waited: middle(ascending(before[step])) }); };
  for (let step = 0; step < width; step++) {
    if (gaps[step].length < FEWEST || often[step].length < Math.max(CASES, CASES_PART * looked)) continue;
    yield;
    const apart = middle(ascending(gaps[step])), times = middle(ascending(often[step]));
    if (!(apart >= SHORTEST) || times < TIMES) continue;
    const even = gaps[step].filter((gap) => Math.abs(gap - apart) <= NEAR * apart);
    if (even.length >= EVEN * gaps[step].length) { add(step, times, { apart: even.reduce((sum, gap) => sum + gap, 0) / even.length / 1000 }, middle(ascending(gaps[step].map((gap) => Math.abs(gap - apart) / apart)))); continue; }
    const weekly = apart < WEEK ? onWeekdays(gaps[step], starts[step]) : null;
    if (weekly) add(step, times, weekly, weekly.off);
  }
  // A payment three days after each invoice comes on its rhythm: the invoice is what it goes by.
  const told: typeof found = [];
  for (const item of found.sort((a, b) => a.off - b.off)) {
    const same = told.findIndex(({ apart }) => Math.abs(item.apart - apart) <= NEAR * apart);
    if (same < 0) told.push(item);
    else if (item.off - told[same].off <= AS_EVEN && item.waited > told[same].waited) told[same] = { ...item, off: told[same].off };
  }
  return told.sort((a, b) => a.apart - b.apart).map(({ step, apart, times, weekly }) => ({ step, apart, times, ...(weekly === undefined ? {} : { weekly }) }));
}

/** Whether a step comes on the same days of each week in nearly every case; `gaps`: the times between, those of a case beside one another from one of `starts` on. */
function onWeekdays(gaps: readonly number[], starts: readonly number[]): (Required<Pick<Rhythm, "apart" | "weekly">> & { off: number }) | null {
  const days = new Map<number, number>(), offs: number[] = [];
  let spans = 0, even = 0, cases = 0, sum = 0;
  starts.forEach((start, at) => {
    const end = starts[at + 1] ?? gaps.length;
    let best: { days: number; even: number; offs: number[] } | null = null;
    for (const count of DAYS_A_WEEK) {
      // One span alone is a week by luck.
      if (end - start < count + 1) break;
      const own: number[] = [];
      let span = 0, held = 0;
      for (let gap = start; gap < end; gap++) {
        span += gaps[gap];
        if (gap - start >= count) span -= gaps[gap - count];
        if (gap - start >= count - 1) { const off = Math.abs(span - WEEK); own.push(off / WEEK); if (off <= WEEKLY) held++; }
      }
      if (!best || held / own.length > best.even / best.offs.length) best = { days: count, even: held, offs: own };
    }
    if (!best) return;
    cases++; spans += best.offs.length; even += best.even; sum += WEEK / best.days / 1000;
    for (const off of best.offs) offs.push(off);
    days.set(best.days, (days.get(best.days) ?? 0) + 1);
  });
  if (spans < FEWEST || cases < CASES || even < EVEN * spans) return null;
  const [usual, held] = [...days].sort((a, b) => b[1] - a[1])[0], alike = held >= ALIKE * cases;
  return { apart: alike ? WEEK / usual / 1000 : sum / cases, weekly: alike ? usual : 0, off: middle(ascending(offs)) };
}

const DAY = 86_400;
/** Lengths with a word of their own, in days, and how far the average may be off it: a month's is 30.44 days, and "every 30 days" is another one. */
const WORDS: readonly (readonly [days: number, off: number, words: string])[] = [
  [1, 0.03, "every day"], [7, 0.1, "every week"], [14, 0.15, "every two weeks"], [21, 0.2, "every three weeks"], [28, 0.2, "every four weeks"], [30.44, 0.2, "every month"], [60.9, 0.5, "every two months"], [91.3, 0.8, "every three months"], [182.6, 1.5, "every six months"], [365.25, 2, "every year"],
];
const A_WEEK = ["", "", "twice", "three times", "four times", "five times", "six times"];
/** "every month", "every 10 days", "three times a week". */
export function everyWords({ apart, weekly }: Pick<Rhythm, "apart" | "weekly">): string {
  if (weekly !== undefined) return weekly ? `${A_WEEK[weekly]} a week` : "on set days of the week";
  const days = apart / DAY, word = WORDS.find(([length, off]) => Math.abs(days - length) <= off);
  if (word) return word[2];
  return days >= 1.95 ? `every ${Math.round(days).toLocaleString("en-US")} days` : `every ${Math.round(apart / 3600)} hours`;
}

/** Whether a round is worth a case of its own: nearly all that happens lies in rounds, most cases have them, and more happens in one than that it begins. */
const IN_ROUNDS = 0.7, MOST_CASES = 0.6, IN_ONE = 1.8;
/** Shorter than this it is a day's pace, such as the vital signs taken every morning of a stay: csv-visits.ts cuts at days. */
const SHORTEST_ROUND = 5 * 86_400;
/** Round RZ: unless a round is a visit: a dialysis is over in five hours and the next one begins in two days. The part of the way to the next it takes at most, and of the rounds that do. */
const OF_THE_WAY = 0.4, VISITS = 0.9;
export interface RhythmRounds extends Rhythm { /** The rounds there are, and the events before the first of each case, which are no round. */ rounds: number; before: number; whole: number }
const roundsOf = sharedSlices<RhythmRounds | null>();
/** The rhythm the cases of a log can be cut at; null where there is none, or where little of the log lies in its rounds. */
export const rhythmRoundSlices = (table: Pick<FlatCases, "names" | "offsets" | "steps" | "ends">): Slices<RhythmRounds | null> => roundsOf(table.steps, [], function* () {
  const size = table.offsets.length - 1;
  let best: (RhythmRounds & { held: number }) | null = null;
  for (const rhythm of yield* rhythmSlices(table)) {
    const visits = rhythm.apart < SHORTEST_ROUND, longest = OF_THE_WAY * rhythm.apart * 1000;
    let have = 0, held = 0, begin = 0, before = 0, over = 0;
    yield* inChunks(size, (from, to) => { for (let index = from; index < to; index++) {
      const start = table.offsets[index], end = table.offsets[index + 1];
      let first = start;
      while (first < end && table.steps[first] !== rhythm.step) first++;
      before += first - start;
      if (first === end) continue;
      have++; held += end - first;
      let began = NaN, last = NaN;
      for (let at = first; at < end; at++) {
        if (table.steps[at] === rhythm.step) { if (last - began <= longest) over++; begin++; began = table.ends[at]; }
        if (!Number.isNaN(table.ends[at])) last = table.ends[at];
      }
      if (last - began <= longest) over++;
    } });
    if (visits && over < VISITS * begin) continue;
    if (have < MOST_CASES * size || held < IN_ROUNDS * table.steps.length || held < IN_ONE * begin) continue;
    if (!best || held > best.held) best = { ...rhythm, rounds: begin, before, whole: size, held };
  }
  if (!best) return null;
  const { held: _, ...told } = best;
  return told;
});
