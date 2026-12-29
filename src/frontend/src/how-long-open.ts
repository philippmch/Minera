// Round LM-C276: steps that the cases which last longest have most of.
//
// "90% of the cases going through “Did not attend” end with “Invoiced”, 78% of those that go on without it" was told of a
// physiotherapist's patients, as if it did them good to miss a treatment. Whoever breaks off after the second one had two to miss,
// whoever stays to the end six. So where a step comes in between the times of another one that cases do over and over, the cases are
// held against each other at each of those times: of all that came to the fourth treatment, those that had missed one by then
// against those that had not. What is left of the difference there is the step's; the rest is that cases which go on come to it.
//
// Only of ends that come late: that cases with a failed payment are cancelled more often is no matter of how long they had been open.
import type { FlatCases } from "./flat-cases";
import { inChunks, type Slices } from "./slices";

/** The part of its cases that must do a step again for it to go round, and the times of it looked at. */
const ROUND = 1 / 3, TIMES = 30;
/** Cases with the step and without it at one of these times, for them to be held against each other, and all of those with it. */
const FEWEST = 5, ENOUGH = 30;

/**
 * What part of a difference in how cases end is left at each time alike; 1 where nothing speaks against it, null where the step
 * lies between no such times. `side`: a case with the step (`again`: done more than once), 1, one without it, 0, or neither, -1.
 */
export function* lastedSlices({ names, offsets, steps }: Pick<FlatCases, "names" | "offsets" | "steps">, step: number, again: boolean, side: (index: number) => number): Slices<((of: ArrayLike<number>, end: number, gap: number) => number) | null> {
  const size = offsets.length - 1, width = names.length, before = new Int32Array(width);
  yield* inChunks(size, (from, to) => { for (let index = from; index < to; index++) for (let at = offsets[index] + 1; at < offsets[index + 1]; at++) if (steps[at] === step && steps[at - 1] !== step) before[steps[at - 1]]++; });
  const round = before.reduce((most, count, other) => count > (most < 0 ? 0 : before[most]) ? other : most, -1);
  if (round < 0) return null;
  // How often each case did that, and at which of these times it first had the step behind it.
  const did = new Int32Array(size), since = new Int32Array(size).fill(TIMES + 1), least = again ? 2 : 1, once = new Int32Array(size).fill(TIMES + 1);
  let came = 0, repeated = 0;
  yield* inChunks(size, (from, to) => { for (let index = from; index < to; index++) {
    let times = 0, had = 0;
    for (let at = offsets[index]; at < offsets[index + 1]; at++) {
      if (steps[at] === step) { had++; if (had === 1) once[index] = times + 1; if (had === least) since[index] = times + 1; } else if (steps[at] === round) times++;
    }
    did[index] = Math.min(times, TIMES);
    if (times) { came++; if (times > 1) repeated++; }
  } });
  if (repeated < ROUND * came) return null;
  return (of, end, gap) => {
    // Whether cases that end so did it more often than the others.
    const all = [0, 0], sums = [0, 0], cases = [new Float64Array(TIMES + 1), new Float64Array(TIMES + 1)], held = [new Float64Array(TIMES + 1), new Float64Array(TIMES + 1)];
    for (let index = 0; index < size; index++) {
      if (side(index) < 0) continue;
      const own = Number(of[index] === end);
      all[own]++; sums[own] += did[index];
      for (let time = 1; time <= did[index]; time++) {
        // Of a step done more than once, those that had done it once by then.
        if (again && once[index] > time) continue;
        const one = Number(since[index] <= time);
        cases[one][time]++; held[one][time] += own;
      }
    }
    if ((sums[1] / all[1] - sums[0] / all[0]) * gap <= 0) return 1;
    let weight = 0, left = 0, most = 0;
    for (let time = 1; time <= TIMES; time++) {
      const [without, withIt] = [cases[0][time], cases[1][time]];
      if (without < FEWEST || withIt < FEWEST) continue;
      const own = without * withIt / (without + withIt);
      weight += own; left += own * (held[1][time] / withIt - held[0][time] / without); most = Math.max(most, withIt);
    }
    return most < ENOUGH ? 1 : left / weight / gap;
  };
}
