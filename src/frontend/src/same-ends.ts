// Round LM-C209: two last steps that are done in either order are one end.
//
// An order is delivered and its payment confirmed, now this first and now that: "68% of the cases end with “confirm
// payment”, 21% with “make delivery” and 11% with “cancel order”". What becomes of an order is one of two things, and the
// line told of three. Where (nearly) all cases that end with one step have the other behind them, and the other way round,
// both are one end: "89% of the cases end with “make delivery” and “confirm payment”".
import type { FlatCases } from "./flat-cases";
import { saysOver } from "./said-over";
import { inChunks, type Slices } from "./slices";

/** The part of the cases with either end that must have been through the other's step, and the cases and the part of all an end needs to be asked. */
const BOTH = 0.95, FEWEST = 10, A_WAY = 0.01;

/** Of each step the ends it is one of, the commonest last; null where there are none. `ends`: the step each case ends with, or -1. */
export function* sameEndSlices({ names, offsets, steps }: Pick<FlatCases, "names" | "offsets" | "steps">, ends: ArrayLike<number>): Slices<ReadonlyMap<number, readonly number[]> | null> {
  const count = names.length, ended = new Int32Array(count);
  let over = 0;
  yield* inChunks(ends.length, (from, to) => { for (let index = from; index < to; index++) if (ends[index] >= 0) { ended[ends[index]]++; over++; } });
  // A case that is declined and one that is not end differently whatever else was done.
  const asked = names.map((_, step) => step).filter((step) => ended[step] >= FEWEST && ended[step] >= A_WAY * over && !saysOver(names[step])).sort((a, b) => ended[b] - ended[a] || a - b), width = asked.length;
  if (width < 2) return null;
  const place = new Int32Array(count).fill(-1), seen = new Int32Array(count).fill(-1), went = new Int32Array(width * width);
  asked.forEach((step, at) => { place[step] = at; });
  yield* inChunks(ends.length, (from, to) => { for (let index = from; index < to; index++) {
    const end = ends[index] < 0 ? -1 : place[ends[index]];
    if (end < 0) continue;
    for (let at = offsets[index]; at < offsets[index + 1]; at++) { const step = steps[at]; if (place[step] >= 0 && seen[step] !== index) { seen[step] = index; went[end * width + place[step]]++; } }
  } });
  const both = (a: number, b: number) => went[a * width + b] >= BOTH * ended[asked[a]] && went[b * width + a] >= BOTH * ended[asked[b]];
  const found = new Map<number, readonly number[]>();
  for (let first = 0; first < width; first++) {
    if (found.has(asked[first])) continue;
    const own = [first];
    for (let other = first + 1; other < width; other++) if (!found.has(asked[other]) && own.every((one) => both(one, other))) own.push(other);
    if (own.length > 1) { const one = own.map((at) => asked[at]).reverse(); for (const step of one) found.set(step, one); }
  }
  return found.size ? found : null;
}
