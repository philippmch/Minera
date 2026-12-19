// A Zstandard decoder (RFC 8878) for Parquet pages: Polars writes Parquet
// with zstd by default and browsers' DecompressionStream does not read it.
// Frames without a dictionary only, which is what Parquet writers produce.

const ERR = "damaged zstd data in the Parquet file";

/** Bits read forward, least significant first (FSE table descriptions). */
class ForwardBits {
  bit = 0;
  constructor(private readonly bytes: Uint8Array, private readonly start: number) {}
  peek(n: number): number {
    let value = 0;
    for (let i = 0; i < n; i++) {
      const pos = this.bit + i;
      const byte = this.bytes[this.start + (pos >> 3)] ?? 0;
      value += ((byte >> (pos & 7)) & 1) * 2 ** i;
    }
    return value;
  }
  skip(n: number) { this.bit += n; }
  read(n: number) { const v = this.peek(n); this.bit += n; return v; }
  get bytesUsed() { return (this.bit + 7) >> 3; }
}

/** Bits read backward from the end of a stream that ends with a padding marker (Huffman and FSE streams). */
class BackwardBits {
  private remaining: number;
  constructor(private readonly bytes: Uint8Array, private readonly start: number, end: number) {
    const last = bytes[end - 1];
    if (!last) throw new Error(ERR);
    this.remaining = (end - start - 1) * 8 + (31 - Math.clz32(last));
  }
  /** The next n bits (most significant first in the stream), zero-padded past the start. */
  peek(n: number): number {
    let value = 0;
    for (let i = 0; i < n; i++) {
      const pos = this.remaining - 1 - i;
      const bit = pos < 0 ? 0 : (this.bytes[this.start + (pos >> 3)] >> (pos & 7)) & 1;
      value = value * 2 + bit;
    }
    return value;
  }
  read(n: number): number { const v = this.peek(n); this.remaining -= n; return v; }
  get overflow() { return this.remaining < 0; }
  get done() { return this.remaining <= 0; }
}

interface FseTable { log: number; symbol: Uint16Array; bits: Uint8Array; base: Uint16Array; }

function highBit(n: number) { return 31 - Math.clz32(n); }

function buildFse(counts: readonly number[], log: number): FseTable {
  const size = 1 << log;
  const symbol = new Uint16Array(size), bits = new Uint8Array(size), base = new Uint16Array(size);
  const next = new Array<number>(counts.length);
  let high = size - 1;
  counts.forEach((count, s) => {
    if (count === -1) { symbol[high--] = s; next[s] = 1; } else next[s] = count;
  });
  const step = (size >> 1) + (size >> 3) + 3, mask = size - 1;
  let pos = 0;
  counts.forEach((count, s) => {
    for (let i = 0; i < count; i++) {
      symbol[pos] = s;
      do pos = (pos + step) & mask; while (pos > high);
    }
  });
  if (pos !== 0) throw new Error(ERR);
  for (let u = 0; u < size; u++) {
    const state = next[symbol[u]]++;
    const n = log - highBit(state);
    bits[u] = n;
    base[u] = (state << n) - size;
  }
  return { log, symbol, bits, base };
}

function rleFse(symbolValue: number): FseTable {
  return { log: 0, symbol: Uint16Array.of(symbolValue), bits: Uint8Array.of(0), base: Uint16Array.of(0) };
}

/** An FSE table description; returns the table and the bytes it took. */
function readFse(bytes: Uint8Array, at: number, maxLog: number, maxSymbol: number): [FseTable, number] {
  const reader = new ForwardBits(bytes, at);
  const log = reader.read(4) + 5;
  if (log > maxLog) throw new Error(ERR);
  let remaining = (1 << log) + 1, threshold = 1 << log, nbBits = log + 1;
  const counts: number[] = [];
  while (remaining > 1 && counts.length <= maxSymbol) {
    const max = 2 * threshold - 1 - remaining;
    let count: number;
    const low = reader.peek(nbBits - 1);
    if (low < max) { count = low; reader.skip(nbBits - 1); }
    else { count = reader.peek(nbBits); if (count >= threshold) count -= max; reader.skip(nbBits); }
    count--;
    remaining -= Math.abs(count);
    counts.push(count);
    if (count === 0) {
      for (;;) {
        const repeat = reader.read(2);
        for (let i = 0; i < repeat; i++) counts.push(0);
        if (repeat !== 3) break;
      }
    }
    while (remaining < threshold && nbBits > 1) { nbBits--; threshold >>= 1; }
  }
  if (remaining !== 1 || counts.length > maxSymbol + 1) throw new Error(ERR);
  return [buildFse(counts, log), reader.bytesUsed];
}

const LL_DEFAULT = buildFse([4, 3, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 1, 1, 1, 2, 2, 2, 2, 2, 2, 2, 2, 2, 3, 2, 1, 1, 1, 1, 1, -1, -1, -1, -1], 6);
const ML_DEFAULT = buildFse([1, 4, 3, 2, 2, 2, 2, 2, 2, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, -1, -1, -1, -1, -1, -1, -1], 6);
const OF_DEFAULT = buildFse([1, 1, 1, 1, 1, 1, 2, 2, 2, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, -1, -1, -1, -1, -1], 5);

const LL_BASE = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 18, 20, 22, 24, 28, 32, 40, 48, 64, 128, 256, 512, 1024, 2048, 4096, 8192, 16384, 32768, 65536];
const LL_BITS = [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 2, 2, 3, 3, 4, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16];
const ML_BASE = [3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23, 24, 25, 26, 27, 28, 29, 30, 31, 32, 33, 34,
  35, 37, 39, 41, 43, 47, 51, 59, 67, 83, 99, 131, 259, 515, 1027, 2051, 4099, 8195, 16387, 32771, 65539];
const ML_BITS = [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0,
  1, 1, 1, 1, 2, 2, 3, 3, 4, 4, 5, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16];

interface Huffman { maxBits: number; symbol: Uint8Array; bits: Uint8Array; }

function buildHuffman(weights: number[]): Huffman {
  let total = 0;
  for (const w of weights) if (w) total += 1 << (w - 1);
  if (!total) throw new Error(ERR);
  const maxBits = highBit(total) + 1;
  const leftover = (1 << maxBits) - total;
  if (leftover & (leftover - 1)) throw new Error(ERR);
  weights.push(highBit(leftover) + 1);
  const size = 1 << maxBits;
  const symbol = new Uint8Array(size), bits = new Uint8Array(size);
  let pos = 0;
  for (let w = 1; w <= maxBits; w++) {
    for (let s = 0; s < weights.length; s++) {
      if (weights[s] !== w) continue;
      const n = maxBits + 1 - w, span = 1 << (maxBits - n);
      symbol.fill(s, pos, pos + span);
      bits.fill(n, pos, pos + span);
      pos += span;
    }
  }
  if (pos !== size) throw new Error(ERR);
  return { maxBits, symbol, bits };
}

/** A Huffman tree description; returns the tree and the bytes it took. */
function readHuffman(bytes: Uint8Array, at: number): [Huffman, number] {
  const head = bytes[at];
  const weights: number[] = [];
  if (head >= 128) {
    const count = head - 127;
    for (let i = 0; i < count; i++) {
      const byte = bytes[at + 1 + (i >> 1)];
      weights.push(i & 1 ? byte & 15 : byte >> 4);
    }
    return [buildHuffman(weights), 1 + ((count + 1) >> 1)];
  }
  const [table, used] = readFse(bytes, at + 1, 6, 255);
  const stream = new BackwardBits(bytes, at + 1 + used, at + 1 + head);
  let s1 = stream.read(table.log), s2 = stream.read(table.log);
  const step = (state: number) => table.base[state] + stream.read(table.bits[state]);
  for (;;) {
    weights.push(table.symbol[s1]); s1 = step(s1);
    if (stream.overflow) { weights.push(table.symbol[s2]); break; }
    weights.push(table.symbol[s2]); s2 = step(s2);
    if (stream.overflow) { weights.push(table.symbol[s1]); break; }
    if (weights.length > 255) throw new Error(ERR);
  }
  return [buildHuffman(weights), 1 + head];
}

function huffmanStream(bytes: Uint8Array, start: number, end: number, tree: Huffman, out: Uint8Array, outAt: number, count: number) {
  const stream = new BackwardBits(bytes, start, end);
  for (let i = 0; i < count; i++) {
    const index = stream.peek(tree.maxBits);
    out[outAt + i] = tree.symbol[index];
    stream.read(tree.bits[index]);
  }
}

class Output {
  data: Uint8Array;
  length = 0;
  constructor(capacity: number) { this.data = new Uint8Array(Math.max(capacity, 64)); }
  ensure(extra: number) {
    if (this.length + extra <= this.data.length) return;
    const grown = new Uint8Array(Math.max(this.data.length * 2, this.length + extra));
    grown.set(this.data.subarray(0, this.length));
    this.data = grown;
  }
  push(bytes: Uint8Array) { this.ensure(bytes.length); this.data.set(bytes, this.length); this.length += bytes.length; }
  copy(offset: number, length: number) {
    if (offset > this.length || offset <= 0) throw new Error(ERR);
    this.ensure(length);
    const data = this.data;
    for (let i = 0, from = this.length - offset; i < length; i++) data[this.length++] = data[from + i];
  }
}

interface FrameState {
  huffman?: Huffman;
  ll?: FseTable; of?: FseTable; ml?: FseTable;
  repeat: [number, number, number];
}

function decodeBlock(bytes: Uint8Array, at: number, end: number, out: Output, state: FrameState) {
  // Literals section.
  const b0 = bytes[at];
  const literalsType = b0 & 3, sizeFormat = (b0 >> 2) & 3;
  let literals: Uint8Array;
  if (literalsType === 0 || literalsType === 1) {
    let size: number, header: number;
    if ((sizeFormat & 1) === 0) { size = b0 >> 3; header = 1; }
    else if (sizeFormat === 1) { size = (b0 >> 4) + (bytes[at + 1] << 4); header = 2; }
    else { size = (b0 >> 4) + (bytes[at + 1] << 4) + (bytes[at + 2] << 12); header = 3; }
    at += header;
    if (literalsType === 0) { literals = bytes.subarray(at, at + size); at += size; }
    else { literals = new Uint8Array(size).fill(bytes[at]); at += 1; }
  } else {
    const headerBytes = sizeFormat <= 1 ? 3 : sizeFormat === 2 ? 4 : 5;
    const fieldBits = sizeFormat <= 1 ? 10 : sizeFormat === 2 ? 14 : 18;
    let value = 0;
    for (let i = 0; i < headerBytes; i++) value += bytes[at + i] * 2 ** (8 * i);
    const regenerated = Math.floor(value / 16) % 2 ** fieldBits;
    const compressed = Math.floor(value / 2 ** (4 + fieldBits)) % 2 ** fieldBits;
    at += headerBytes;
    const sectionEnd = at + compressed;
    if (literalsType === 2) { const [tree, used] = readHuffman(bytes, at); state.huffman = tree; at += used; }
    if (!state.huffman) throw new Error(ERR);
    literals = new Uint8Array(regenerated);
    if (sizeFormat === 0) huffmanStream(bytes, at, sectionEnd, state.huffman, literals, 0, regenerated);
    else {
      const s1 = bytes[at] | (bytes[at + 1] << 8), s2 = bytes[at + 2] | (bytes[at + 3] << 8), s3 = bytes[at + 4] | (bytes[at + 5] << 8);
      const per = Math.ceil(regenerated / 4);
      let pos = at + 6;
      const sizes = [s1, s2, s3, sectionEnd - (at + 6 + s1 + s2 + s3)];
      for (let i = 0; i < 4; i++) {
        const count = i < 3 ? per : regenerated - 3 * per;
        huffmanStream(bytes, pos, pos + sizes[i], state.huffman, literals, i * per, count);
        pos += sizes[i];
      }
    }
    at = sectionEnd;
  }

  // Sequences section.
  let sequences = bytes[at++];
  if (sequences >= 128) {
    if (sequences < 255) sequences = ((sequences - 128) << 8) + bytes[at++];
    else { sequences = bytes[at] + (bytes[at + 1] << 8) + 0x7f00; at += 2; }
  }
  if (sequences === 0) { out.push(literals); return; }
  const modes = bytes[at++];
  const table = (mode: number, fallback: FseTable, previous: FseTable | undefined, maxLog: number, maxSymbol: number): FseTable => {
    if (mode === 0) return fallback;
    if (mode === 1) return rleFse(bytes[at++]);
    if (mode === 2) { const [t, used] = readFse(bytes, at, maxLog, maxSymbol); at += used; return t; }
    if (!previous) throw new Error(ERR);
    return previous;
  };
  state.ll = table(modes >> 6, LL_DEFAULT, state.ll, 9, 35);
  state.of = table((modes >> 4) & 3, OF_DEFAULT, state.of, 8, 31);
  state.ml = table((modes >> 2) & 3, ML_DEFAULT, state.ml, 9, 52);
  const { ll, of, ml } = state;
  const stream = new BackwardBits(bytes, at, end);
  let llState = stream.read(ll.log), ofState = stream.read(of.log), mlState = stream.read(ml.log);
  let literalAt = 0;
  const repeat = state.repeat;
  for (let i = 0; i < sequences; i++) {
    const ofCode = of.symbol[ofState], mlCode = ml.symbol[mlState], llCode = ll.symbol[llState];
    if (llCode > 35 || mlCode > 52 || ofCode > 31) throw new Error(ERR);
    const offsetValue = 2 ** ofCode + stream.read(ofCode);
    const matchLength = ML_BASE[mlCode] + stream.read(ML_BITS[mlCode]);
    const literalLength = LL_BASE[llCode] + stream.read(LL_BITS[llCode]);
    let offset: number;
    if (offsetValue > 3) { offset = offsetValue - 3; repeat[2] = repeat[1]; repeat[1] = repeat[0]; repeat[0] = offset; }
    else {
      const index = offsetValue + (literalLength === 0 ? 1 : 0);
      if (index === 1) offset = repeat[0];
      else if (index === 2) { offset = repeat[1]; repeat[1] = repeat[0]; repeat[0] = offset; }
      else { offset = index === 3 ? repeat[2] : repeat[0] - 1; repeat[2] = repeat[1]; repeat[1] = repeat[0]; repeat[0] = offset; }
    }
    if (literalAt + literalLength > literals.length) throw new Error(ERR);
    out.push(literals.subarray(literalAt, literalAt + literalLength));
    literalAt += literalLength;
    out.copy(offset, matchLength);
    if (i + 1 < sequences) {
      llState = ll.base[llState] + stream.read(ll.bits[llState]);
      mlState = ml.base[mlState] + stream.read(ml.bits[mlState]);
      ofState = of.base[ofState] + stream.read(of.bits[ofState]);
    }
  }
  if (stream.overflow) throw new Error(ERR);
  out.push(literals.subarray(literalAt));
}

/** Decompresses one or more zstd frames; `expected` sizes the output (it grows if needed). */
export function zstdDecompress(bytes: Uint8Array, expected = 0): Uint8Array {
  const out = new Output(expected || bytes.length * 4);
  let at = 0;
  const u32 = (pos: number) => (bytes[pos] | (bytes[pos + 1] << 8) | (bytes[pos + 2] << 16) | (bytes[pos + 3] << 24)) >>> 0;
  while (at + 4 <= bytes.length) {
    const magic = u32(at);
    if ((magic & 0xfffffff0) === 0x184d2a50) { at += 8 + u32(at + 4); continue; }
    if (magic !== 0xfd2fb528) throw new Error(ERR);
    at += 4;
    const descriptor = bytes[at++];
    const fcsFlag = descriptor >> 6, single = (descriptor >> 5) & 1, checksum = (descriptor >> 2) & 1, dictFlag = descriptor & 3;
    if (!single) at++;
    if (dictFlag) {
      const dictBytes = [0, 1, 2, 4][dictFlag];
      let id = 0;
      for (let i = 0; i < dictBytes; i++) id += bytes[at + i] * 2 ** (8 * i);
      if (id !== 0) throw new Error("this Parquet file uses zstd dictionaries, which Minera cannot read. Save it with Snappy compression, or as CSV, and open that file.");
      at += dictBytes;
    }
    at += [single ? 1 : 0, 2, 4, 8][fcsFlag];
    const state: FrameState = { repeat: [1, 4, 8] };
    for (;;) {
      const header = bytes[at] | (bytes[at + 1] << 8) | (bytes[at + 2] << 16);
      at += 3;
      const last = header & 1, type = (header >> 1) & 3, size = header >> 3;
      if (type === 0) { out.push(bytes.subarray(at, at + size)); at += size; }
      else if (type === 1) { out.ensure(size); out.data.fill(bytes[at], out.length, out.length + size); out.length += size; at += 1; }
      else if (type === 2) { decodeBlock(bytes, at, at + size, out, state); at += size; }
      else throw new Error(ERR);
      if (at > bytes.length) throw new Error(ERR);
      if (last) break;
    }
    if (checksum) at += 4;
  }
  return out.data.length === out.length ? out.data : out.data.subarray(0, out.length);
}
