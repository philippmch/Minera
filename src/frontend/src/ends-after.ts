// Round LM-C209: the step that brought the cases to where they end.
//
// Of a workshop's repairs "82% end with “Paid”, 13% with “Handed back”", and every repair that is paid was handed back
// before: what the 13% have of their own is that they were "Not worth repairing", two steps earlier. Where the step cases
// end with is one the others go through as well, the step on the way that (nearly) all of them took and (nearly) none of
// the others is named beside it: "13% with “Handed back” after “Not worth repairing”".
import type { FlatCases } from "./flat-cases";
import { inChunks, type Slices } from "./slices";

/** Of the cases that end there the share that must have taken the step, and of the others the share that may have. */
const THEIRS = 0.95, OTHERS = 0.02;
/** Of the others, the share that must come to the end's own step for its name to leave open what became of the cases; and the cases it takes. */
const SHARED = 0.2, FEWEST = 10;

/** `of`: how each case ends, a place in `given` (the step it is, where it is one), or -1. The step to be named beside each end, if any. */
export function* endsAfterSlices({ names, offsets, steps }: Pick<FlatCases, "names" | "offsets" | "steps">, of: ArrayLike<number>, given: readonly (number | undefined)[]): Slices<(number | undefined)[]> {
  const count = names.length, width = given.length, cases = new Float64Array(width), took = new Float64Array(width * count), place = new Float64Array(width * count), met = new Int32Array(count);
  yield* inChunks(of.length, (from, to) => { for (let index = from; index < to; index++) {
    const end = of[index];
    if (end < 0) continue;
    cases[end]++;
    for (let at = offsets[index]; at < offsets[index + 1]; at++) {
      const step = steps[at];
      if (met[step] === index + 1) continue;
      met[step] = index + 1; took[end * count + step]++; place[end * count + step] += at - offsets[index];
    }
  } });
  const over = cases.reduce((sum, own) => sum + own, 0), all = new Float64Array(count);
  took.forEach((own, at) => { all[at % count] += own; });
  return given.map((own, end) => {
    const others = over - cases[end], beside = (step: number) => all[step] - took[end * count + step];
    if (own === undefined || cases[end] < FEWEST || others < FEWEST || beside(own) < SHARED * others) return undefined;
    // Of several the first on the way: what follows it comes of it.
    let best: number | undefined;
    for (let step = 0; step < count; step++) {
      if (step === own || took[end * count + step] < THEIRS * cases[end] || beside(step) > OTHERS * others) continue;
      if (best === undefined || place[end * count + step] / took[end * count + step] < place[end * count + best] / took[end * count + best]) best = step;
    }
    return best;
  });
}
