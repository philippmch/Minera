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
  const last = new Float64Array(width), seen = new Int32Array(width).fill(-1), came = new Int32Array(width), gaps = names.map(() => [] as number[]), before = names.map(() => [] as number[]), often = names.map(() => [] as number[]);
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
    for (const step of own) if (came[step] > 1) often[step].push(came[step]);
  });
  const found: (Rhythm & { off: number; waited: number })[] = [];
  for (let step = 0; step < width; step++) {
    if (gaps[step].length < FEWEST || often[step].length < Math.max(CASES, CASES_PART * looked)) continue;
    yield;
    const apart = middle(ascending(gaps[step])), times = middle(ascending(often[step]));
    if (!(apart >= SHORTEST) || times < TIMES) continue;
    const even = gaps[step].filter((gap) => Math.abs(gap - apart) <= NEAR * apart);
    if (even.length < EVEN * gaps[step].length) continue;
    found.push({ step, apart: even.reduce((sum, gap) => sum + gap, 0) / even.length / 1000, times, off: middle(ascending(gaps[step].map((gap) => Math.abs(gap - apart) / apart))), waited: middle(ascending(before[step])) });
  }
  // A payment three days after each invoice comes on its rhythm: the invoice is what it goes by.
  const told: typeof found = [];
  for (const item of found.sort((a, b) => a.off - b.off)) {
    const same = told.findIndex(({ apart }) => Math.abs(item.apart - apart) <= NEAR * apart);
    if (same < 0) told.push(item);
    else if (item.off - told[same].off <= AS_EVEN && item.waited > told[same].waited) told[same] = { ...item, off: told[same].off };
  }
  return told.sort((a, b) => a.apart - b.apart).map(({ step, apart, times }) => ({ step, apart, times }));
}

const DAY = 86_400;
/** Lengths with a word of their own, in days, and how far the average may be off it: a month's is 30.44 days, and "every 30 days" is another one. */
const WORDS: readonly (readonly [days: number, off: number, words: string])[] = [
  [1, 0.03, "every day"], [7, 0.1, "every week"], [14, 0.15, "every two weeks"], [21, 0.2, "every three weeks"], [28, 0.2, "every four weeks"], [30.44, 0.2, "every month"], [60.9, 0.5, "every two months"], [91.3, 0.8, "every three months"], [182.6, 1.5, "every six months"], [365.25, 2, "every year"],
];
/** "every month", "every 10 days". */
export function everyWords(apart: number): string {
  const days = apart / DAY, word = WORDS.find(([length, off]) => Math.abs(days - length) <= off);
  if (word) return word[2];
  return days >= 1.95 ? `every ${Math.round(days).toLocaleString("en-US")} days` : `every ${Math.round(apart / 3600)} hours`;
}

/** Whether a round is worth a case of its own: nearly all that happens lies in rounds, most cases have them, and more happens in one than that it begins. */
const IN_ROUNDS = 0.7, MOST_CASES = 0.6, IN_ONE = 1.8;
/** Shorter than this it is a day's pace, such as the vital signs taken every morning of a stay: csv-visits.ts cuts at days. */
const SHORTEST_ROUND = 5 * 86_400;
export interface RhythmRounds extends Rhythm { /** The cases there are with one for each round, and for what lies before the first. */ rounds: number; whole: number }
const roundsOf = sharedSlices<RhythmRounds | null>();
/** The rhythm the cases of a log can be cut at; null where there is none, or where little of the log lies in its rounds. */
export const rhythmRoundSlices = (table: Pick<FlatCases, "names" | "offsets" | "steps" | "ends">): Slices<RhythmRounds | null> => roundsOf(table.steps, [], function* () {
  const size = table.offsets.length - 1;
  let best: (RhythmRounds & { held: number }) | null = null;
  for (const rhythm of yield* rhythmSlices(table)) {
    if (rhythm.apart < SHORTEST_ROUND) continue;
    let have = 0, held = 0, begin = 0, led = 0;
    yield* inChunks(size, (from, to) => { for (let index = from; index < to; index++) {
      const start = table.offsets[index], end = table.offsets[index + 1];
      let first = start;
      while (first < end && table.steps[first] !== rhythm.step) first++;
      if (first > start) led++;
      if (first === end) continue;
      have++; held += end - first;
      for (let at = first; at < end; at++) if (table.steps[at] === rhythm.step) begin++;
    } });
    if (have < MOST_CASES * size || held < IN_ROUNDS * table.steps.length || held < IN_ONE * begin) continue;
    if (!best || held > best.held) best = { ...rhythm, rounds: begin + led, whole: size, held };
  }
  return best && { step: best.step, apart: best.apart, times: best.times, rounds: best.rounds, whole: best.whole };
});
