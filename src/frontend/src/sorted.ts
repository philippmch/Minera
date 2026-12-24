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

/** Below this a number is held exactly. */
const EXACT = 2 ** 53;
/**
 * Round NK: whole numbers from 0 on (seconds, nearly always) with their places in one number each, which sorts both at
 * once: looking a hundred thousand numbers up among the sorted ones took as long again as sorting them. Null for others.
 * `unit`: number `at` holds the place `held[at] % unit` and the value `(held[at] - place) / unit`.
 */
function withPlaces(values: ArrayLike<number>): { held: Float64Array; unit: number } | null {
  const size = values.length, unit = 2 ** Math.ceil(Math.log2(Math.max(2, size))), most = EXACT / unit - 1, held = new Float64Array(size);
  for (let at = 0; at < size; at++) {
    const value = values[at];
    if (!(value >= 0 && value <= most) || value !== Math.floor(value)) return null;
    held[at] = value * unit + at;
  }
  return { held: held.sort(), unit };
}

/** The places of the numbers from the lowest up, equal ones as they stand. None may be NaN. */
export function orderOf(values: ArrayLike<number>): Int32Array {
  const order = new Int32Array(values.length), whole = withPlaces(values);
  if (whole) { for (let at = 0; at < order.length; at++) order[at] = whole.held[at] % whole.unit; return order; }
  const sorted = ascending(values), taken = new Int32Array(sorted.length);
  for (let at = 0; at < sorted.length; at++) { const first = firstFrom(sorted, values[at]); order[first + taken[first]++] = at; }
  return order;
}

/** Each number's place in order, from 0 on; equal numbers share the middle of theirs. None may be NaN. */
export function ranks(values: ArrayLike<number>): Float64Array {
  const size = values.length, out = new Float64Array(size), whole = withPlaces(values);
  if (whole) {
    const { held, unit } = whole;
    for (let from = 0, to = 0; from < size; from = to) {
      const past = (Math.floor(held[from] / unit) + 1) * unit;
      while (to < size && held[to] < past) to++;
      for (let at = from; at < to; at++) out[held[at] % unit] = (from + to - 1) / 2;
    }
    return out;
  }
  const sorted = ascending(values), shared = new Float64Array(size);
  for (let from = 0, to = 0; from < size; from = to) {
    while (to < size && sorted[to] === sorted[from]) to++;
    shared[from] = (from + to - 1) / 2;
  }
  for (let at = 0; at < size; at++) out[at] = shared[firstFrom(sorted, values[at])];
  return out;
}

/** Up to so many numbers are sorted to find one of them. */
const FEW = 600;
/**
 * Round NK: the number at `place` of `values` once they are in order, for whoever wants no more of them than that: a
 * third of the time of sorting them all. They are the caller's to change, and are left in another order. None may be NaN.
 */
export function placed(values: Float64Array, place: number): number {
  let low = 0, high = values.length - 1;
  while (high - low > FEW) {
    // The middle one of three, and all numbers on their side of it.
    const a = values[low], b = values[(low + high) >> 1], c = values[high], pivot = a < b ? (b < c ? b : a < c ? c : a) : a < c ? a : b < c ? c : b;
    let from = low, to = high;
    while (from <= to) {
      while (values[from] < pivot) from++;
      while (values[to] > pivot) to--;
      if (from > to) break;
      const other = values[from]; values[from++] = values[to]; values[to--] = other;
    }
    if (place <= to) high = to; else if (place >= from) low = from; else return pivot;
  }
  return values.subarray(low, high + 1).sort()[place - low];
}

/** The same as a share of all of them, above 0 and below 1. */
export const shareRanks = (values: ArrayLike<number>): Float64Array => ranks(values).map((place) => (place + 0.5) / values.length);
