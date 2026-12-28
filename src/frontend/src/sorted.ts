// Round NF: numbers and places in order. A list sorted with a comparator calls it a dozen times or more for each number;
// a typed array sorts itself, five times as fast on the hundred thousand waits of a large log.

/** Fewer numbers than this are sorted as quickly by the browser; bits looked at in one round, and how many different ones they can be. */
const FEWEST = 2_000, BITS = 11, DIGITS = 1 << BITS;
/**
 * Lists of up to this many share their working space, which grows as they need it (2 to 32 MB). Round NQ: the browser looks
 * through all a log's objects again after every 64 MB of new arrays, half a second each time with 3.1 million events, and
 * the space for sorting them was a quarter of all arrays "In short" makes.
 */
const LEAST = 1 << 17, SHARED = 1 << 21;
let space: Uint32Array | null = null;
function roomFor(size: number): Uint32Array {
  if (size > SHARED) return new Uint32Array(4 * size);
  if (!space || space.length < 4 * size) space = new Uint32Array(4 * Math.max(LEAST, 2 ** Math.ceil(Math.log2(size))));
  return space;
}
/**
 * Round NL: whole numbers from 0 to 4 billion (seconds, nearly always) in order, sorted by their last 11 bits, then by the
 * next ones: a fifth of the time the browser takes for a long list. `order`: their places too, equal ones as they stand.
 * Null for other numbers and short lists. Both are only good until the next sort.
 */
function byDigits(values: ArrayLike<number>, places: boolean): { keys: Uint32Array; order: Uint32Array } | null {
  const size = values.length;
  if (size < FEWEST) return null;
  const room = roomFor(size);
  let keys = room.subarray(0, size), order = room.subarray(size, 2 * size), nextKeys = room.subarray(2 * size, 3 * size), nextOrder = room.subarray(3 * size, 4 * size), bits = 0;
  const counts = new Uint32Array(3 * DIGITS);
  for (let at = 0; at < size; at++) {
    const value = values[at], key = value >>> 0;
    if (key !== value) return null;
    keys[at] = key; bits |= key;
    counts[key & DIGITS - 1]++; counts[DIGITS + (key >>> BITS & DIGITS - 1)]++; counts[2 * DIGITS + (key >>> 2 * BITS)]++;
  }
  if (places) for (let at = 0; at < size; at++) order[at] = at;
  for (let round = 0; round < 3; round++) {
    const shift = round * BITS, from = round * DIGITS;
    if (!(bits >>> shift & DIGITS - 1)) continue;
    for (let digit = from, before = 0; digit < from + DIGITS; digit++) { const count = counts[digit]; counts[digit] = before; before += count; }
    if (places) for (let at = 0; at < size; at++) { const key = keys[at], to = counts[from + (key >>> shift & DIGITS - 1)]++; nextKeys[to] = key; nextOrder[to] = order[at]; }
    else for (let at = 0; at < size; at++) { const key = keys[at]; nextKeys[counts[from + (key >>> shift & DIGITS - 1)]++] = key; }
    [keys, nextKeys, order, nextOrder] = [nextKeys, keys, nextOrder, order];
  }
  return { keys, order };
}

/** Below this a number is held exactly. */
const EXACT = 2 ** 53;
/** Units of a time in milliseconds, the longest first: seconds of 136 years are few enough numbers, milliseconds of 49 days. */
const OF_TIMES = [1000, 1];
/**
 * Round PJ: times (milliseconds since 1970) as whole seconds since the first of them, or as milliseconds: they are too large
 * for `byDigits`, and were sorted by both halves of how they are held, or by the browser, in three to five times as long.
 */
function sinceFirst(values: ArrayLike<number>): { whole: Float64Array; from: number; unit: number } | null {
  const size = values.length;
  let from = Infinity, to = -Infinity;
  for (let at = 0; at < size; at++) { const value = values[at]; if (value !== Math.floor(value)) return null; if (value < from) from = value; if (value > to) to = value; }
  if (!(Math.max(-from, to) < EXACT)) return null;
  const whole = new Float64Array(size);
  for (const unit of OF_TIMES) {
    if ((to - from) / unit >= 2 ** 32) return null;
    let at = 0;
    for (; at < size; at++) { const own = (values[at] - from) / unit; if (own !== Math.floor(own)) break; whole[at] = own; }
    if (at === size) return { whole, from, unit };
  }
  return null;
}
/** Round NW: amounts with cents as the whole numbers of cents they are, which sort as quickly as seconds do; null where one is no such number, or the list is short. Round OT: and seconds with milliseconds. */
function inUnits(values: ArrayLike<number>): { whole: Float64Array; from?: number; unit: number } | null {
  const size = values.length;
  if (size < FEWEST) return null;
  const times = sinceFirst(values);
  if (times) return times;
  const whole = new Float64Array(size);
  for (const unit of [100, 1000]) {
    let at = 0;
    for (; at < size; at++) {
      const value = values[at], own = Math.round(value * unit);
      if (!(own >= 0 && own < 2 ** 32) || own / unit !== value) break;
      whole[at] = own;
    }
    if (at === size) return { whole, unit };
  }
  return null;
}
const byUnits = (values: ArrayLike<number>) => { const units = inUnits(values); return units && byDigits(units.whole, true); };

/** Puts the numbers themselves in order, from the lowest up (NaN last). */
export function inOrder(values: Float64Array): Float64Array {
  const digits = byDigits(values, false);
  if (digits) { values.set(digits.keys); return values; }
  const units = inUnits(values);
  if (!units) return values.sort();
  const { keys } = byDigits(units.whole, false)!, { from, unit } = units;
  if (from === undefined) for (let at = 0; at < keys.length; at++) values[at] = keys[at] / unit;
  else for (let at = 0; at < keys.length; at++) values[at] = from + keys[at] * unit;
  return values;
}
/** The numbers from the lowest up, as a list of their own (NaN last). */
export const ascending = (values: ArrayLike<number>): Float64Array => inOrder(new Float64Array(values));

/** The first place in `sorted` whose number is not below `value`. */
function firstFrom(sorted: Float64Array, value: number): number {
  let low = 0, high = sorted.length;
  while (low < high) { const mid = (low + high) >> 1; if (sorted[mid] < value) low = mid + 1; else high = mid; }
  return low;
}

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

/** Which half of a number comes first in memory. */
const LITTLE = new Uint8Array(new Uint32Array([1]).buffer)[0] === 1;
/**
 * Round OT: any other numbers (degrees of latitude, times to the millisecond) by the two halves of how they are held, the
 * lower one first: what is held of positive numbers is in their order, of negative ones the other way round. Looking each
 * of a million numbers up among the sorted ones took half a second. Null for a short list.
 */
function byHalves(values: ArrayLike<number>): Int32Array | null {
  const size = values.length;
  if (size < FEWEST) return null;
  const held = new Float64Array(1), [low, high] = LITTLE ? [0, 1] : [1, 0], halves = new Uint32Array(held.buffer), lower = new Uint32Array(size), upper = new Uint32Array(size);
  for (let at = 0; at < size; at++) {
    held[0] = values[at] + 0;
    const below = halves[high] >>> 31;
    lower[at] = below ? ~halves[low] : halves[low];
    upper[at] = below ? ~halves[high] : halves[high] | 2 ** 31;
  }
  const first = new Int32Array(byDigits(lower, true)!.order), { order } = byDigits(upper.map((_, at) => upper[first[at]]), true)!, places = new Int32Array(size);
  for (let at = 0; at < size; at++) places[at] = first[order[at]];
  return places;
}

/** The places of the numbers from the lowest up, equal ones as they stand. None may be NaN. */
export function orderOf(values: ArrayLike<number>): Int32Array {
  const digits = byDigits(values, true) ?? byUnits(values);
  if (digits) return new Int32Array(digits.order);
  const halves = byHalves(values);
  if (halves) return halves;
  const order = new Int32Array(values.length), whole = withPlaces(values);
  if (whole) { for (let at = 0; at < order.length; at++) order[at] = whole.held[at] % whole.unit; return order; }
  const sorted = ascending(values), taken = new Int32Array(sorted.length);
  for (let at = 0; at < sorted.length; at++) { const first = firstFrom(sorted, values[at]); order[first + taken[first]++] = at; }
  return order;
}

/** Each number's place in order, from 0 on; equal numbers share the middle of theirs. None may be NaN. */
export function ranks(values: ArrayLike<number>): Float64Array {
  const size = values.length, out = new Float64Array(size), digits = byDigits(values, true) ?? byUnits(values);
  if (digits) {
    const { keys, order } = digits;
    for (let from = 0, to = 0; from < size; from = to) {
      while (to < size && keys[to] === keys[from]) to++;
      for (let at = from; at < to; at++) out[order[at]] = (from + to - 1) / 2;
    }
    return out;
  }
  const halves = byHalves(values);
  if (halves) {
    for (let from = 0, to = 0; from < size; from = to) {
      const value = values[halves[from]];
      while (to < size && values[halves[to]] === value) to++;
      for (let at = from; at < to; at++) out[halves[at]] = (from + to - 1) / 2;
    }
    return out;
  }
  const whole = withPlaces(values);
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
export const shareRanks = (values: ArrayLike<number>): Float64Array => {
  const places = ranks(values), size = values.length;
  for (let at = 0; at < size; at++) places[at] = (places[at] + 0.5) / size;
  return places;
};
