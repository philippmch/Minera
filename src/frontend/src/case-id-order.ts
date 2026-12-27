// The order the cases are listed in: by their ids, as a person would sort them ("C2" before "C10").
import { orderOf } from "./sorted";
import type { Slices } from "./slices";

const caseIdCollator = new Intl.Collator("en", { numeric: true });
const plainNumber = /^[+-]?(?:\d+\.?\d*|\.\d+)$/;
const isDigit = (code: number) => code >= 48 && code <= 57;
/** The place of an ASCII letter in the alphabet, 0 for anything else. */
const letterOf = (code: number) => code >= 97 && code <= 122 ? code - 96 : code >= 65 && code <= 90 ? code - 64 : 0;
/**
 * Round OR: the order of two ids that differ first in a letter or in a number, without the collator, which took 1.5 s for
 * a million ids; null where it has to be asked: what may be a number with a sign or decimals, zeros in front, other scripts, letters that differ in case.
 */
function plainOrder(a: string, b: string): number | null {
  const length = Math.min(a.length, b.length);
  let at = 0, first = 0, sign = false;
  for (; at < length; at++) {
    const code = a.charCodeAt(at);
    if (code !== b.charCodeAt(at)) break;
    if (code < 32 || code > 126) return null;
    if (!isDigit(code)) { first = at + 1; if (code === 46 || code === 45 || code === 43) sign = true; }
  }
  const one = at < a.length ? a.charCodeAt(at) : -1, other = at < b.length ? b.charCodeAt(at) : -1;
  if (one < 0 || other < 0 || at + 1 < a.length && a.charCodeAt(at + 1) > 126 || at + 1 < b.length && b.charCodeAt(at + 1) > 126) return null;
  if (!isDigit(one) && !isDigit(other)) { const d = letterOf(one) - letterOf(other); return letterOf(one) && letterOf(other) && d ? d : null; }
  if (sign && !letterOf(a.charCodeAt(0)) || first === at && !(isDigit(one) && isDigit(other)) || (first < at ? a.charCodeAt(first) : Math.min(one, other)) === 48) return null;
  if (!isDigit(one)) return letterOf(one) ? -1 : null;
  if (!isDigit(other)) return letterOf(other) ? 1 : null;
  let end = at + 1;
  while (end < a.length && end < b.length && isDigit(a.charCodeAt(end)) && isDigit(b.charCodeAt(end))) end++;
  const longer = end < a.length && isDigit(a.charCodeAt(end)), others = end < b.length && isDigit(b.charCodeAt(end));
  return longer ? 1 : others ? -1 : one - other;
}
/** Natural case-id order: two plain numbers by value (-10 before -3), anything else by numeric-aware collation. */
export function compareCaseIds(a: string, b: string): number {
  const plain = plainOrder(a, b);
  if (plain !== null) return plain;
  if (plainNumber.test(a) && plainNumber.test(b)) { const d = Number(a) - Number(b); if (d !== 0) return d < 0 ? -1 : 1; }
  return caseIdCollator.compare(a, b);
}

/** The signs of ASCII in the collator's order, from 1 up; 0 for letters, digits and what it passes over. */
const signs = new Uint8Array(128);
[..." !\"#$%&'()*+,-./:;<=>?@[\\]^_`{|}~"].sort(caseIdCollator.compare).forEach((sign, at) => { signs[sign.charCodeAt(0)] = at + 1; });
/** Where the lengths of numbers and the letters stand among the marks of a key: after the signs, as the collator has them. */
const NUMBERS = 34, LONGEST = 60, LETTERS = NUMBERS + LONGEST, MARK_BITS = 7, DIGIT_BITS = 4;

/**
 * Round OT: how each id begins, as two whole numbers that are in the order of the ids wherever they differ: a mark for each
 * letter and sign, and for a number how long it is and its digits. A million ids in no order (a bike trip's
 * "E3B99C58CAE64FA6") were compared 22 million times, which took three seconds before anything else was worked out.
 * Null where an id has other letters than ASCII's, or may be a number with a sign or decimals, which goes by its value.
 */
function* idKeys(ids: readonly string[]): Slices<readonly [Uint32Array, Uint32Array] | null> {
  // What all of them begin with ("CASE-2024-") tells nothing, up to a number that may not end there.
  let same = ids[0]?.length ?? 0;
  for (let at = 0; at < ids.length; at++) {
    const id = ids[at];
    let equal = 0;
    while (equal < same && equal < id.length && id.charCodeAt(equal) === ids[0].charCodeAt(equal)) equal++;
    same = equal;
    if (at % AT_ONCE === 0) yield;
  }
  while (same > 0 && isDigit(ids[0].charCodeAt(same - 1))) same--;
  const first = new Uint32Array(ids.length), second = new Uint32Array(ids.length);
  // The beginning is not looked at below.
  for (let at = 0; at < same; at++) { const code = ids[0].charCodeAt(at); if (code > 126 || !letterOf(code) && !isDigit(code) && !signs[code]) return null; }
  for (let index = 0; index < ids.length; index++) {
    const id = ids[index];
    let words = false, sign = false, key = 0, left = 32, full = 0;
    // A mark that has no room left goes to the second number; ids that are alike so far have the same room.
    const put = (mark: number, bits: number) => {
      if (full > 1) return;
      if (bits > left) { if (full++) { second[index] = (key << left) >>> 0; return; } first[index] = (key << left) >>> 0; key = 0; left = 32; }
      key = key << bits | mark; left -= bits;
    };
    for (let at = 0; at < id.length; at++) {
      const code = id.charCodeAt(at), told = at >= same;
      if (isDigit(code)) {
        if (!told) continue;
        let from = at, end = at + 1;
        while (end < id.length && isDigit(id.charCodeAt(end))) end++;
        while (from < end - 1 && id.charCodeAt(from) === 48) from++;
        if (end - from >= LONGEST) return null;
        put(NUMBERS + end - from, MARK_BITS);
        for (; from < end; from++) put(id.charCodeAt(from) - 48, DIGIT_BITS);
        at = end - 1;
        continue;
      }
      const letter = letterOf(code);
      if (letter) words = true;
      else if (code > 126 || !signs[code]) return null;
      else if (code === 43 || code === 45 || code === 46) sign = true;
      if (told) put(letter ? LETTERS + letter : signs[code], MARK_BITS);
    }
    if (sign && !words && plainNumber.test(id)) return null;
    if (full < 2) { if (left < 32) key = (key << left) >>> 0; (full ? second : first)[index] = key; }
    if (index % AT_ONCE === 0) yield;
  }
  return [first, second];
}

/** Ids read, sorted, or put together, at a time. */
const AT_ONCE = 4096;
/** The places of the cases in the order of their ids, those with the same id as they come. */
export function* orderOfIds(traces: readonly { case_id: string }[]): Slices<Int32Array> {
  const size = traces.length, ids = traces.map(({ case_id }) => case_id);
  let order: Int32Array = Int32Array.from({ length: size }, (_, at) => at), next: Int32Array = new Int32Array(size), sorted = true;
  for (let at = 1; sorted && at < Math.min(size, AT_ONCE); at++) sorted = compareCaseIds(ids[at - 1], ids[at]) <= 0;
  const keys = sorted ? null : yield* idKeys(ids);
  yield;
  if (keys) {
    const [first, second] = keys;
    order = orderOf(second);
    yield;
    const firsts = first.map((_, at) => first[order[at]]);
    yield;
    order = orderOf(firsts).map((place) => order[place]);
    yield;
  }
  const compare = keys ? (a: number, b: number) => keys[0][a] - keys[0][b] || keys[1][a] - keys[1][b] || compareCaseIds(ids[a], ids[b]) : (a: number, b: number) => compareCaseIds(ids[a], ids[b]);
  for (let from = 0; from < size; from += AT_ONCE) {
    const run = Array.from(order.subarray(from, from + AT_ONCE));
    order.set(run.sort((a, b) => compare(a, b) || a - b), from);
    yield;
  }
  // Two runs beside each other become one, until there is one.
  for (let width = AT_ONCE; width < size; width *= 2) {
    for (let from = 0; from < size; from += 2 * width) {
      const middle = Math.min(size, from + width), to = Math.min(size, middle + width);
      if (middle === to || compare(order[middle - 1], order[middle]) <= 0) { next.set(order.subarray(from, to), from); continue; }
      for (let at = from, left = from, right = middle; at < to; at++) {
        next[at] = right === to || left < middle && compare(order[left], order[right]) <= 0 ? order[left++] : order[right++];
        if (at % AT_ONCE === 0) yield;
      }
    }
    [order, next] = [next, order];
    yield;
  }
  return order;
}
