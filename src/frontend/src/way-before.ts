// Round LM-C278: what is told of the hour a step was done at, though it is what the case had been through by then.
//
// "65% of the visits paid between 16:00 and 0:00 that start on a Saturday go through “Recheck done”, 30% of the others paid then": a visit with an
// operation is paid for hours later than one without, and it is the operations that are looked at again. Held against cases that had been
// through the same step before it was done, nothing is left of the hour.
import type { FlatCases } from "./flat-cases";

/** Cases with and without the earlier step, at least, and beside those told of; the part of them that must have others beside them, and of the difference that must be left. */
const FEWEST = 20, OTHERS = 5, BESIDE = 0.5, LEFT = 0.5;

/**
 * Whether one step the cases had been through says (most of) why more of some go on to another one (`but`: not that one). `cases`: those that come to the step told of,
 * `at`: where they first do; `own`, `does`: whether each is told of, and goes on so.
 */
export function saidByWayBefore({ names, offsets, steps }: Pick<FlatCases, "names" | "offsets" | "steps">, cases: ArrayLike<number>, at: ArrayLike<number>, own: ArrayLike<number>, does: ArrayLike<number>, but = -1): boolean {
  // By step: the cases told of and the others that had been through it, and how many of either go on so.
  const width = names.length, came = new Float64Array(4 * width), straight = new Float64Array(4 * width), twoBefore = new Float64Array(4 * width), all = [0, 0, 0, 0], seen = new Int32Array(width);
  for (let place = 0; place < cases.length; place++) {
    const side = own[place] ? 0 : 2, done = does[place] ? 1 : 0;
    all[side]++; all[side + 1] += done;
    for (let event = offsets[cases[place]]; event < at[place]; event++) if (seen[steps[event]] !== place + 1) { seen[steps[event]] = place + 1; came[4 * steps[event] + side]++; came[4 * steps[event] + side + 1] += done; }
    for (const [back, counts] of [[1, straight], [2, twoBefore]] as const) if (at[place] - back >= offsets[cases[place]]) { const step = steps[at[place] - back]; counts[4 * step + side]++; counts[4 * step + side + 1] += done; }
  }
  const gap = all[1] / all[0] - all[3] / all[2];
  // Round TA: or the step they came straight from, or the one before that: "12% of the cases with “Invoice matched” between 22:00 and 7:00 lose their discount, 2% of the others" were those that had waited for the goods, which are booked from six on.
  for (const counts of [came, straight, twoBefore]) for (let step = 0; step < width; step++) {
    if (step === but) continue;
    const through = [0, 1, 2, 3].map((part) => counts[4 * step + part]), without = through.map((count, part) => all[part] - count);
    if (through[0] + through[2] < FEWEST || without[0] + without[2] < FEWEST) continue;
    let beside = 0, more = 0;
    for (const [cases, held, others, othersHeld] of [through, without]) if (others >= OTHERS) { beside += cases; more += held - cases * othersHeld / others; }
    if (beside >= BESIDE * all[0] && more / beside * Math.sign(gap) < LEFT * Math.abs(gap)) return true;
  }
  return false;
}

/**
 * Round SP: whether the cases that do not go on to a step had mostly come to it before (`beside`: those not told of). "95% of the cases with “Consent signed” between 7:00 and 18:00
 * go through “Moved to ward”, none of the others" was that who signs too late signs in the evening after the surgery, on the ward.
 */
export function cameToItBefore({ offsets, steps }: Pick<FlatCases, "offsets" | "steps">, cases: ArrayLike<number>, at: ArrayLike<number>, beside: ArrayLike<number>, does: ArrayLike<number>, to: number): boolean {
  let left = 0, before = 0;
  for (let place = 0; place < cases.length; place++) if (beside[place] && !does[place]) {
    left++;
    for (let event = offsets[cases[place]]; event < at[place]; event++) if (steps[event] === to) { before++; break; }
  }
  return left > 0 && before >= BEFORE * left;
}
/** The part of them that had. */
const BEFORE = 0.5;
