// Round LM-C370: bzip2, which browsers cannot unpack and R packs the data of its packages with.
import { wholly, type Slices } from "./slices";

const DAMAGED = "this compressed file is damaged or ends in the middle. Copy or download it again, and open that file.";

/** What each piece must add up to (CRC-32, the highest bit first): a letter gone wrong on the way would stand in the log unseen. */
const SUMS = Uint32Array.from({ length: 256 }, (_, byte) => { let sum = byte << 24; for (let bit = 0; bit < 8; bit++) sum = sum << 1 ^ (sum < 0 ? 0x04c11db7 : 0); return sum; });
const sumOf = (bytes: Uint8Array): number => { let sum = -1; for (let at = 0; at < bytes.length; at++) sum = sum << 8 ^ SUMS[sum >>> 24 ^ bytes[at]]; return ~sum >>> 0; };

/** The bytes a .bz2 holds (several put one after the other count as one). */
export const bunzip2 = (bytes: Uint8Array): Uint8Array<ArrayBuffer> => wholly(bunzip2Slices(bytes));
export function* bunzip2Slices(bytes: Uint8Array): Slices<Uint8Array<ArrayBuffer>> {
  let at = 0, held = 0, count = 0;
  const bits = (wanted: number): number => {
    let value = 0;
    while (wanted > 0) {
      if (!count) { if (at >= bytes.length) throw new Error(DAMAGED); held = bytes[at++]; count = 8; }
      const taken = Math.min(wanted, count);
      value = value * 2 ** taken + (held >> count - taken & (1 << taken) - 1);
      count -= taken; wanted -= taken;
    }
    return value;
  };
  let out = new Uint8Array(Math.max(1 << 16, bytes.length * 6)), filled = 0;
  const put = (byte: number, times: number) => {
    if (filled + times > out.length) { const more = new Uint8Array(Math.max(out.length * 2, filled + times)); more.set(out.subarray(0, filled)); out = more; }
    if (times === 1) out[filled++] = byte; else { out.fill(byte, filled, filled + times); filled += times; }
  };
  while (at < bytes.length) {
    if (bits(24) !== 0x425a68) { if (filled) break; throw new Error(DAMAGED); }
    const size = (bits(8) - 48) * 100_000;
    if (size < 100_000 || size > 900_000) throw new Error(DAMAGED);
    const places = new Uint32Array(size);
    for (;;) {
      const mark = bits(24) * 2 ** 24 + bits(24);
      const sum = bits(32), from = filled;
      if (mark === 0x177245385090) break;
      if (mark !== 0x314159265359 || bits(1)) throw new Error(DAMAGED);
      block(places, size);
      if (sumOf(out.subarray(from, filled)) !== sum) throw new Error(DAMAGED);
      yield;
    }
    count = 0;
  }
  return out.slice(0, filled);

  function block(places: Uint32Array, size: number): void {
    const origin = bits(24), rows = bits(16), letters: number[] = [];
    for (let row = 0; row < 16; row++) if (rows & 0x8000 >> row) { const own = bits(16); for (let bit = 0; bit < 16; bit++) if (own & 0x8000 >> bit) letters.push(row * 16 + bit); }
    const groups = bits(3), chosen: number[] = [], order = Array.from({ length: groups }, (_, index) => index), symbols = letters.length + 2;
    if (!letters.length || groups < 2 || groups > 6) throw new Error(DAMAGED);
    for (let left = bits(15); left > 0; left--) { let place = 0; while (bits(1)) if (++place >= groups) throw new Error(DAMAGED); const [group] = order.splice(place, 1); order.unshift(group); chosen.push(group); }
    // Each table: how many codes there are of each length, the first of these, and the symbols in order.
    const tables = order.map(() => {
      const lengths = new Uint8Array(symbols);
      let length = bits(5);
      for (let symbol = 0; symbol < symbols; symbol++) { while (bits(1)) length += bits(1) ? -1 : 1; if (length < 1 || length > 20) throw new Error(DAMAGED); lengths[symbol] = length; }
      const counts = new Uint32Array(22), sorted: number[] = [];
      for (const one of lengths) counts[one]++;
      for (let one = 1; one <= 20; one++) lengths.forEach((own, symbol) => { if (own === one) sorted.push(symbol); });
      return { counts, sorted };
    });
    const starts = new Uint32Array(257), end = letters.length + 1;
    let length = 0, run = 0, times = 1, group = 0, left = 0, table = tables[0];
    const add = (byte: number, many: number) => { if (length + many > size) throw new Error(DAMAGED); starts[byte + 1] += many; places.fill(byte, length, length + many); length += many; };
    for (;;) {
      if (!left) { if (group >= chosen.length) throw new Error(DAMAGED); table = tables[chosen[group++]]; left = 50; }
      left--;
      let code = 0, first = 0, index = 0, symbol = -1;
      for (let one = 1; one <= 20; one++) {
        code = code << 1 | bits(1); first <<= 1;
        const many = table.counts[one];
        if (code - first < many) { symbol = table.sorted[index + code - first]; break; }
        index += many; first += many;
      }
      if (symbol < 0) throw new Error(DAMAGED);
      // The same letter again, as often as these digits say.
      if (symbol < 2) { run += times << symbol; times *= 2; if (run > size) throw new Error(DAMAGED); continue; }
      if (run) { add(letters[0], run); run = 0; times = 1; }
      if (symbol === end) break;
      const [letter] = letters.splice(symbol - 1, 1);
      letters.unshift(letter);
      add(letter, 1);
    }
    if (origin >= length) throw new Error(DAMAGED);
    for (let byte = 1; byte < 257; byte++) starts[byte] += starts[byte - 1];
    for (let place = 0; place < length; place++) places[starts[places[place] & 255]++] |= place << 8;
    let next = places[origin] >>> 8, same = 0, before = -1;
    for (let place = 0; place < length; place++) {
      const own = places[next], byte = own & 255;
      next = own >>> 8;
      if (same === 4) { if (byte) put(before, byte); same = 0; before = -1; continue; }
      same = byte === before ? same + 1 : 1;
      before = byte;
      put(byte, 1);
    }
  }
}
