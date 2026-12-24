// Round NF: numbers and places in order. A list sorted with a comparator calls it a dozen times or more for each number;
// a typed array sorts itself, five times as fast on the hundred thousand waits of a large log.

/** The numbers from the lowest up, as a list of their own (NaN last). */
export const ascending = (values: ArrayLike<number>): Float64Array => new Float64Array(values).sort();

/** The first place in `sorted` whose number is not below `value`. */
function firstFrom(sorted: Float64Array, value: number): number {
  let low = 0, high = sorted.length;
  while (low < high) { const mid = (low + high) >> 1; if (sorted[mid] < value) low = mid + 1; else high = mid; }
  return low;
}

/** The places of the numbers from the lowest up, equal ones as they stand. None may be NaN. */
export function orderOf(values: ArrayLike<number>): Int32Array {
  const sorted = ascending(values), order = new Int32Array(sorted.length), taken = new Int32Array(sorted.length);
  for (let at = 0; at < sorted.length; at++) { const first = firstFrom(sorted, values[at]); order[first + taken[first]++] = at; }
  return order;
}

/** Each number's place in order, from 0 on; equal numbers share the middle of theirs. None may be NaN. */
export function ranks(values: ArrayLike<number>): Float64Array {
  const sorted = ascending(values), size = sorted.length, out = new Float64Array(size), shared = new Float64Array(size);
  for (let from = 0, to = 0; from < size; from = to) {
    while (to < size && sorted[to] === sorted[from]) to++;
    shared[from] = (from + to - 1) / 2;
  }
  for (let at = 0; at < size; at++) out[at] = shared[firstFrom(sorted, values[at])];
  return out;
}

/** The same as a share of all of them, above 0 and below 1. */
export const shareRanks = (values: ArrayLike<number>): Float64Array => ranks(values).map((place) => (place + 0.5) / values.length);
