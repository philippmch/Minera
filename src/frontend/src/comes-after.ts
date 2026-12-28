// Round LM-C145: which steps cases come to only after another one that not all of them take. A subscription is cancelled
// after a payment that failed, a wagon scrapped after a crack was found: what differs about those steps shows among the
// cases that came to the one before, not among all (outcomes.ts, step-limits.ts).
import { inChunks, type Slices } from "./slices";

/** Of a step's cases so many have been at the other before, and that one is asked for where no more than so many of all cases take it. */
const ONLY_AFTER = 0.95;
export const SOME_TAKE = 0.7;
/** Different steps looked at at most: each is held against each. */
const MOST = 400;

/**
 * For each step (below `width`) those its cases have come to before it and that only some of all cases take, the rarest
 * first. `did` holds what each case did in the order it first came to it, from `from[case]` on; `cases` which are read.
 * `some`: the part of all cases that may take such a step.
 */
export function* comesAfterSlices(from: Int32Array, did: ArrayLike<number>, cases: ArrayLike<number>, width: number, some = SOME_TAKE): Slices<number[][]> {
  if (width > MOST) return Array.from({ length: width }, () => []);
  const before = new Int32Array(width * width), through = new Int32Array(width);
  yield* inChunks(cases.length, (start, to) => { for (let place = start; place < to; place++) for (let index = cases[place], at = from[index]; at < from[index + 1]; at++) {
    through[did[at]]++;
    for (let earlier = from[index]; earlier < at; earlier++) before[did[at] * width + did[earlier]]++;
  } });
  const steps = Array.from({ length: width }, (_, step) => step);
  return steps.map((step) => through[step] === 0 ? [] : steps.filter((gate) => gate !== step && through[gate] > 0 && through[gate] <= some * cases.length && before[step * width + gate] >= ONLY_AFTER * through[step]).sort((a, b) => through[a] - through[b] || a - b));
}
