// Round LM-C355: a step cases seem to begin with only because the log is shorter than they take.
//
// A removal is booked weeks before the van is loaded. Of one month's events most cases that come to "Loading started" have
// nothing before it, so it read as a step cases begin with, beside "Inquiry received", and as cases booked within the month come
// to it only later on, "since the week of 16 Jun 79% of the cases go through “Inquiry received”, 57% before" was told of a
// process that never changed. Where cases do begin with a step, as many of those that come to it have come from another one
// at first as later on.
import { inChunks, type Slices } from "./slices";

/** Cases that come to the step at least, and how unlikely it must be that those from an earlier step come as late as the others by chance (standard deviations). */
const FEWEST = 30, SURE = 4;
/** So many of the last third come from an earlier step at least; of the first sixth at most this part of that. */
const IN_THE_END = 0.1, AT_FIRST = 0.25;
/** Cases that may begin with the step or come to it from another come from there as often in the last third as in the one before. Here ever more do, or most in the end. */
const MOST = 0.65, MORE = 1.3, LIKELY = 2;
/** Cases begin with another step from the log's first sixth on, at this part of their usual rate at least: else that step is new, and the cases did begin with this one. */
const FROM_THE_START = 0.3;

/** Whether cases come to a step from an earlier one ever more often as the log goes on, from hardly ever: `times` when they first come to it, `before` 1 where they did a step before it. `known`: another step shows already that the log is shorter than its cases. */
export function comesFromBefore(times: readonly number[], before: readonly number[], known = false): boolean {
  const size = times.length;
  if (size < FEWEST) return false;
  const order = Array.from(times.keys()).sort((a, b) => times[a] - times[b]), sixth = Math.floor(size / 6), third = Math.floor(size / 3);
  let first = 0, middle = 0, last = 0, later = 0, ranks = 0;
  order.forEach((index, rank) => {
    if (!before[index]) return;
    later++; ranks += rank + 1;
    if (rank < sixth) first++;
    if (rank >= size - third) last++; else if (rank >= size - 2 * third) middle++;
  });
  if (last < IN_THE_END * third || first / sixth > AT_FIRST * last / third) return false;
  const share = (middle + last) / (2 * third);
  if (!known && last < MOST * third && !(last >= MORE * middle && last - middle > LIKELY * Math.sqrt(2 * third * share * (1 - share)))) return false;
  const others = size - later;
  return ranks - later * (size + 1) / 2 > (known ? LIKELY : SURE) * Math.sqrt(later * others * (size + 1) / 12);
}

/** Whether cases begin from the log's start on as they do later: `starts` when those begin that begin with a step taken for a beginning. */
export function beginsFromTheStart(starts: readonly number[], [from, to]: readonly [number, number]): boolean {
  const until = from + (to - from) / 6;
  let early = 0;
  for (const time of starts) if (time <= until) early++;
  return starts.length >= FEWEST && early >= FROM_THE_START * starts.length / 6;
}

/** A step fewer cases than this come to from another one is where they begin. */
const LATER = 0.02;

/** What is asked of a log: how many cases there are, the step each begins with and when, and the steps of a case with their times (ms). */
export interface Beginnings { cases: number; step: (index: number) => number; time: (index: number) => number; eachOf: (index: number, tell: (step: number, time: number) => void) => void; span: readonly [number, number]; }

/** `begins` (1 for each step cases begin with) without those that only seem so. `withStep`, `starting`: the cases that come to each step, and that begin with it. */
export function* withoutLateBeginnings(begins: Uint8Array, withStep: ArrayLike<number>, starting: ArrayLike<number>, { cases, step, time, eachOf, span }: Beginnings): Slices<Uint8Array> {
  const asked = [...begins.keys()].filter((own) => begins[own] && withStep[own] >= FEWEST && withStep[own] - starting[own] >= LATER * withStep[own]);
  if (!asked.length || !begins.some((is, own) => is > 0 && !asked.includes(own))) return begins;
  const places = new Int32Array(begins.length).fill(-1), came = asked.map(() => ({ times: [] as number[], before: [] as number[] })), at = new Float64Array(asked.length);
  asked.forEach((own, place) => { places[own] = place; });
  yield* inChunks(cases, (from, to) => { for (let index = from; index < to; index++) {
    at.fill(Infinity);
    eachOf(index, (own, when) => { const place = places[own] ?? -1; if (place >= 0 && when < at[place]) at[place] = when; });
    for (let place = 0; place < at.length; place++) if (at[place] < Infinity) { came[place].times.push(at[place]); came[place].before.push(Number(step(index) !== asked[place])); }
  } });
  yield;
  const comes = (known: boolean) => asked.filter((_, place) => comesFromBefore(came[place].times, came[place].before, known));
  if (!comes(false).length) return begins;
  const late = new Set(comes(true));
  const starts: number[] = [];
  for (let index = 0; index < cases; index++) { const own = step(index); if (own >= 0 && begins[own] && !late.has(own)) starts.push(time(index)); }
  return beginsFromTheStart(starts, span) ? begins.map((is, own) => late.has(own) ? 0 : is) : begins;
}
