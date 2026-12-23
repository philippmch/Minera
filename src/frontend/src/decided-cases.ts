// Round LM-C125: when it is settled how a case ends.
//
// A quote that is not answered is reminded after ten days. "42% of the cases going through “Reminder sent” end with “Order
// confirmed”, 60% of those that go on without it" was told of it, as if the reminder kept customers from ordering: the
// others had mostly answered before the ten days were over. What a step leads to can be asked only of cases for which it
// was still open how they end by then. That is settled with the first step after which (nearly) all cases end the same way
// ("Order received", before the "Order confirmed" they end with), or else with the last one.
import type { FlatCases } from "./flat-cases";
import { inChunks, type Slices } from "./slices";

/** The share of a step's cases that end one way for it to settle that, and how much rarer other ends must be among them than among all. */
const SETTLES = 0.95, RARER = 0.25;

/** The time (ms) at which each case that is over was settled, NaN for the others. `of`: how each ends, a place below `width`, or -1. */
export function* decidedSlices({ names, offsets, steps, ends, ids }: FlatCases, of: ArrayLike<number>, width: number): Slices<Float64Array> {
  const size = ids.length, count = names.length, held = new Float64Array(count * width), seen = new Int32Array(count).fill(-1), all = new Float64Array(width);
  let over = 0;
  yield* inChunks(size, (from, to) => { for (let index = from; index < to; index++) {
    if (of[index] < 0) continue;
    over++; all[of[index]]++;
    for (let at = offsets[index]; at < offsets[index + 1]; at++) if (seen[steps[at]] !== index) { seen[steps[at]] = index; held[steps[at] * width + of[index]]++; }
  } });
  // The end each step settles, -1 for one that leaves it open.
  const settles = new Int32Array(count).fill(-1);
  for (let step = 0; step < count; step++) {
    let cases = 0, most = 0;
    for (let end = 0; end < width; end++) { cases += held[step * width + end]; if (held[step * width + end] > held[step * width + most]) most = end; }
    const others = 1 - held[step * width + most] / cases;
    if (cases && others <= 1 - SETTLES && others <= RARER * (1 - all[most] / over)) settles[step] = most;
  }
  const decided = new Float64Array(size).fill(NaN);
  yield* inChunks(size, (from, to) => { for (let index = from; index < to; index++) {
    if (of[index] < 0) continue;
    for (let at = offsets[index]; at < offsets[index + 1]; at++) if (!Number.isNaN(ends[at])) { decided[index] = ends[at]; if (settles[steps[at]] === of[index]) break; }
  } });
  return decided;
}
