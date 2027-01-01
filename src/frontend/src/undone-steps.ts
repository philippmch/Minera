// Round SG: the cases that leave a step out, as one of two things that come together.
//
// Large baskets that went out without the bag check lacked something in 30% of the orders, small ones and checked ones in 4%. What is
// told of two things (combined-causes.ts) knew who did a step, when and with what, but not that it was not done at all: the log said
// "11% of the orders of 8 items or more", and of the check nothing, as most orders are small and do not need it.
import type { LogCases } from "./over-time";
import { inChunks, type Slices } from "./slices";

/** For each case whether it came to the step that usually follows (`to`) without `step` (0) or with it (1), -1 where neither can be said; `at`: where it came there. */
export interface UndoneStep { step: number; to: number; of: Int16Array; at: Int32Array; /** Round SH: whether a step comes after `to`, or is it: only the waits from there on can come of it. */ onward: Uint8Array; }

/** Steps looked at, and the cases with and without one. */
const MOST_STEPS = 100, MOST = 4, FEWEST = 60;
/** The part of the cases that do the step on their way, at least, and at most; and how many of the others may do it after the next one all the same. */
const DO_IT = 0.25, NOT_ALL = 0.97, LATER = 0.1;
/** Of the cases without the step, the part that did some other one instead, and how many times as often as the others. */
const INSTEAD = 0.5, TIMES = 2;
/** Round SH: the part of the cases with both steps that do one after the other, for it to come after it. */
const ONWARD = 0.9;

/** Of the steps that lead to another one in most cases the few that are left out most, or done by few enough to tell the cases apart. */
export function* undoneStepSlices({ names, offsets, steps }: Pick<LogCases["table"], "names" | "offsets" | "steps">, over: ArrayLike<number>, /** Round SH: only these cases are asked, whether they are over or not. */ among?: ArrayLike<number>): Slices<UndoneStep[]> {
  const width = names.length, size = offsets.length - 1;
  if (width < 4 || width > MOST_STEPS) return [];
  const next = new Int32Array(width * width), reached = new Int32Array(width), earlier = new Int32Array(width * width), seen = new Int32Array(width), firsts: number[] = [];
  yield* inChunks(size, (from, until) => { for (let index = from; index < until; index++) if (over[index] && (!among || among[index])) {
    firsts.length = 0;
    for (let at = offsets[index]; at < offsets[index + 1]; at++) {
      const step = steps[at];
      if (seen[step] === index + 1) continue;
      seen[step] = index + 1; reached[step]++;
      for (const other of firsts) earlier[other * width + step]++;
      if (at + 1 < offsets[index + 1]) next[step * width + steps[at + 1]]++;
      firsts.push(step);
    }
  } });
  const found: { step: number; to: number; weight: number }[] = [];
  for (let step = 0; step < width; step++) {
    let to = -1;
    for (let other = 0; other < width; other++) if (other !== step && next[step * width + other] > (to < 0 ? 0 : next[step * width + to])) to = other;
    if (to < 0) continue;
    const did = earlier[step * width + to], lacking = reached[to] - did;
    if (Math.min(did, lacking) >= FEWEST && did >= DO_IT * reached[to] && did <= NOT_ALL * reached[to]) found.push({ step, to, weight: Math.min(did, lacking) });
  }
  const out: UndoneStep[] = [];
  for (const { step, to } of found.sort((a, b) => b.weight - a.weight)) {
    if (out.length === MOST) break;
    const of = new Int16Array(size).fill(-1), at = new Int32Array(size).fill(-1), cases = [0, 0], passed = [new Int32Array(width), new Int32Array(width)], mark = new Int32Array(width).fill(-1);
    let later = 0;
    yield* inChunks(size, (from, until) => { for (let index = from; index < until; index++) {
      if (among && !among[index]) continue;
      let place = offsets[index], without = 1;
      for (; place < offsets[index + 1] && steps[place] !== to; place++) if (steps[place] === step) without = 0;
      if (place === offsets[index + 1]) continue;
      // Done only after the next one it is late, and not left out.
      if (without) { let after = place + 1; while (after < offsets[index + 1] && steps[after] !== step) after++; if (after < offsets[index + 1]) { later++; continue; } }
      of[index] = 1 - without; at[index] = place; cases[without]++;
      for (let own = offsets[index]; own < place; own++) if (mark[steps[own]] !== index) { mark[steps[own]] = index; passed[without][steps[own]]++; }
    } });
    if (Math.min(...cases) < FEWEST || later > LATER * (cases[1] + later)) continue;
    // Another way to the same place leaves nothing out.
    if (names.some((_, other) => other !== step && passed[1][other] >= INSTEAD * cases[1] && passed[1][other] * cases[0] >= TIMES * passed[0][other] * cases[1])) continue;
    out.push({ step, to, of, at, onward: Uint8Array.from(names, (_, other) => Number(other === to || other !== step && earlier[to * width + other] > ONWARD * (earlier[to * width + other] + earlier[other * width + to]))) });
  }
  return out;
}
