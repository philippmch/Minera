// Parquet files (.parquet) open as logs: the table is read in the browser and
// handed on as a CSV, like Excel workbooks (round LM-C). pandas, Polars,
// DuckDB, Spark and pm4py's own test data write event logs as Parquet; before
// this the file was refused as "not an event log". Plain columns are read as
// they are, a record's fields as columns of their own, a list as "[a, b]" and
// a map as "{k: v}" text (rounds LM-C2, LM-C4); deeper nesting (lists of
// records, lists in lists) is left out and named. Snappy, gzip, zstd and uncompressed pages are read; dictionary, plain,
// RLE and delta encodings are decoded. Timestamps become
// "YYYY-MM-DD HH:MM:SS[.fff]" (with "+00:00" when stored as UTC instants, as
// pandas writes them to CSV), dates "YYYY-MM-DD".

import { turnTaker } from "./slices";
import { zstdDecompress } from "./zstd";

// ---------------------------------------------------------------- Thrift (compact protocol)

type ThriftValue = boolean | number | bigint | Uint8Array | ThriftStruct | ThriftValue[];
/** A Thrift struct by field id. */
export type ThriftStruct = Map<number, ThriftValue>;

class ThriftReader {
  at: number;
  constructor(private readonly bytes: Uint8Array, start = 0) { this.at = start; }

  private byte(): number {
    if (this.at >= this.bytes.length) throw new Error("truncated metadata");
    return this.bytes[this.at++];
  }
  varint(): number {
    let result = 0, shift = 0;
    for (;;) {
      const b = this.byte();
      result += (b & 0x7f) * 2 ** shift;
      if (!(b & 0x80)) return result;
      shift += 7;
      if (shift > 63) throw new Error("bad varint");
    }
  }
  private varintBig(): bigint {
    let result = 0n, shift = 0n;
    for (;;) {
      const b = this.byte();
      result |= BigInt(b & 0x7f) << shift;
      if (!(b & 0x80)) return result;
      shift += 7n;
      if (shift > 70n) throw new Error("bad varint");
    }
  }
  private zigzag(): number { const n = this.varint(); return n % 2 ? -(n + 1) / 2 : n / 2; }
  private zigzagBig(): bigint { const n = this.varintBig(); return n & 1n ? -((n + 1n) >> 1n) : n >> 1n; }

  private value(type: number): ThriftValue {
    switch (type) {
      case 1: return true;
      case 2: return false;
      case 3: { const b = this.byte(); return b > 127 ? b - 256 : b; }
      case 4: case 5: return this.zigzag();
      case 6: { const v = this.zigzagBig(); return v >= BigInt(Number.MIN_SAFE_INTEGER) && v <= BigInt(Number.MAX_SAFE_INTEGER) ? Number(v) : v; }
      case 7: { const view = new DataView(this.bytes.buffer, this.bytes.byteOffset + this.at, 8); this.at += 8; return view.getFloat64(0, true); }
      case 8: { const length = this.varint(); const out = this.bytes.subarray(this.at, this.at + length); this.at += length; return out; }
      case 9: case 10: {
        const head = this.byte();
        let size = head >> 4;
        if (size === 15) size = this.varint();
        const elementType = head & 15;
        const list: ThriftValue[] = [];
        // Booleans inside a list take a byte each.
        for (let i = 0; i < size; i++) list.push(elementType === 1 || elementType === 2 ? this.byte() === 1 : this.value(elementType));
        return list;
      }
      case 11: {
        const size = this.varint();
        if (size === 0) return [];
        const types = this.byte();
        const entries: ThriftValue[] = [];
        for (let i = 0; i < size; i++) entries.push([this.value(types >> 4), this.value(types & 15)]);
        return entries;
      }
      case 12: return this.struct();
      default: throw new Error(`unknown metadata type ${type}`);
    }
  }

  struct(): ThriftStruct {
    const fields: ThriftStruct = new Map();
    let id = 0;
    for (;;) {
      const head = this.byte();
      if (head === 0) return fields;
      const delta = head >> 4;
      id = delta ? id + delta : this.zigzag();
      fields.set(id, this.value(head & 15));
    }
  }
}

const num = (s: ThriftStruct | undefined, id: number): number | undefined => {
  const v = s?.get(id);
  return typeof v === "number" ? v : typeof v === "bigint" ? Number(v) : undefined;
};
const sub = (s: ThriftStruct | undefined, id: number): ThriftStruct | undefined => {
  const v = s?.get(id);
  return v instanceof Map ? v : undefined;
};
const list = (s: ThriftStruct | undefined, id: number): ThriftValue[] => {
  const v = s?.get(id);
  return Array.isArray(v) ? v : [];
};
const utf8 = new TextDecoder();
const text = (s: ThriftStruct | undefined, id: number): string => {
  const v = s?.get(id);
  return v instanceof Uint8Array ? utf8.decode(v) : "";
};

// ---------------------------------------------------------------- Schema

/** How a column's cells are written to the CSV. */
type CellKind =
  | { kind: "string" } | { kind: "bytes" } | { kind: "bool" } | { kind: "int" } | { kind: "float" }
  | { kind: "date" } | { kind: "time"; unit: bigint }
  | { kind: "timestamp"; unit: bigint; utc: boolean } | { kind: "int96" } | { kind: "decimal"; scale: number };

interface LeafColumn {
  name: string;
  path: string;
  physical: number;
  typeLength: number;
  maxDefinition: number;
  maxRepetition: number;
  /** For a list column: the definition level of its repeated node (an element is there at or above it). */
  repeatedDefinition: number;
  /** For a list column: below this definition level the list itself is null (at or above it, empty or filled). */
  listDefinition: number;
  cell: CellKind;
}

const NANOS = 1_000_000_000n, MICROS = 1_000_000n, MILLIS = 1_000n;

function cellKind(element: ThriftStruct): CellKind {
  const physical = num(element, 1) ?? -1;
  const converted = num(element, 6);
  const logical = sub(element, 10);
  const scale = num(element, 7) ?? 0;
  if (logical) {
    if (logical.has(1) || logical.has(4) || logical.has(12)) return { kind: "string" };
    if (logical.has(5)) return { kind: "decimal", scale: num(sub(logical, 5), 1) ?? scale };
    if (logical.has(6)) return { kind: "date" };
    const unitOf = (timestamp: ThriftStruct | undefined) => {
      const unit = sub(timestamp, 2);
      return unit?.has(1) ? MILLIS : unit?.has(2) ? MICROS : NANOS;
    };
    if (logical.has(7)) return { kind: "time", unit: unitOf(sub(logical, 7)) };
    if (logical.has(8)) { const timestamp = sub(logical, 8); return { kind: "timestamp", unit: unitOf(timestamp), utc: timestamp?.get(1) === true }; }
  }
  switch (converted) {
    case 0: case 4: case 19: return { kind: "string" };
    case 5: return { kind: "decimal", scale };
    case 6: return { kind: "date" };
    case 7: return { kind: "time", unit: MILLIS };
    case 8: return { kind: "time", unit: MICROS };
    case 9: return { kind: "timestamp", unit: MILLIS, utc: true };
    case 10: return { kind: "timestamp", unit: MICROS, utc: true };
  }
  switch (physical) {
    case 0: return { kind: "bool" };
    case 1: case 2: return { kind: "int" };
    case 3: return { kind: "int96" };
    case 4: case 5: return { kind: "float" };
    // Untyped byte arrays are text in nearly every log written by pandas or Spark.
    default: return { kind: physical === 6 ? "string" : "bytes" };
  }
}

/** The leaf columns in schema order; nested ones are marked by their path or repetition. */
function leafColumns(schema: ThriftStruct[]): LeafColumn[] {
  const leaves: LeafColumn[] = [];
  let at = 1;
  // `list` is the definition level below which a list is null, `repeated`
  // the level of its (first) repeated node; both -1 until one is seen.
  const walk = (prefix: string[], definition: number, repetition: number, list: number, repeated: number) => {
    const element = schema[at++];
    if (!element) throw new Error("the schema is damaged");
    const name = text(element, 4);
    const kind = num(element, 3) ?? 0;
    const def = definition + (kind === 0 ? 0 : 1), rep = repetition + (kind === 2 ? 1 : 0);
    // The top-level node holds the list: a null list is below its level (a
    // repeated top-level field cannot be null, so an empty one is level 0).
    const listDef = prefix.length === 0 ? (kind === 2 ? def - 1 : def) : list;
    const repeatedDef = kind === 2 && repeated < 0 ? def : repeated;
    const children = num(element, 5) ?? 0;
    if (children > 0) {
      for (let i = 0; i < children; i++) walk([...prefix, name], def, rep, listDef, repeatedDef);
      return;
    }
    leaves.push({
      name, path: [...prefix, name].join("."), physical: num(element, 1) ?? -1, typeLength: num(element, 2) ?? 0,
      maxDefinition: def, maxRepetition: rep, repeatedDefinition: repeatedDef, listDefinition: listDef, cell: cellKind(element),
    });
  };
  const rootChildren = num(schema[0], 5) ?? 0;
  for (let i = 0; i < rootChildren; i++) walk([], 0, 0, -1, -1);
  return leaves;
}

// ---------------------------------------------------------------- Decompression

/** Raw Snappy blocks, as Parquet stores them. */
export function snappyDecompress(input: Uint8Array): Uint8Array {
  let at = 0, length = 0, shift = 0;
  for (;;) {
    const b = input[at++];
    length += (b & 0x7f) * 2 ** shift;
    if (!(b & 0x80)) break;
    shift += 7;
  }
  const out = new Uint8Array(length);
  let pos = 0;
  while (at < input.length) {
    const tag = input[at++];
    const type = tag & 3;
    if (type === 0) {
      let len = tag >> 2;
      if (len >= 60) {
        const extra = len - 59;
        len = 0;
        for (let i = 0; i < extra; i++) len |= input[at + i] << (8 * i);
        at += extra;
      }
      len += 1;
      out.set(input.subarray(at, at + len), pos);
      at += len;
      pos += len;
      continue;
    }
    let len: number, offset: number;
    if (type === 1) { len = ((tag >> 2) & 7) + 4; offset = ((tag >> 5) << 8) | input[at++]; }
    else if (type === 2) { len = (tag >> 2) + 1; offset = input[at] | (input[at + 1] << 8); at += 2; }
    else { len = (tag >> 2) + 1; offset = (input[at] | (input[at + 1] << 8) | (input[at + 2] << 16) | (input[at + 3] << 24)) >>> 0; at += 4; }
    if (offset === 0 || offset > pos) throw new Error("damaged Snappy data");
    for (let i = 0; i < len; i++, pos++) out[pos] = out[pos - offset];
  }
  if (pos !== length) throw new Error("damaged Snappy data");
  return out;
}

async function inflate(data: Uint8Array, format: "gzip"): Promise<Uint8Array> {
  if (typeof DecompressionStream === "undefined") throw new Error("this browser cannot read gzip-compressed Parquet. Save the table as CSV and open that file.");
  const stream = new Blob([data as Uint8Array<ArrayBuffer>]).stream().pipeThrough(new DecompressionStream(format));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

const CODECS = ["uncompressed", "Snappy", "gzip", "LZO", "Brotli", "LZ4", "zstd", "LZ4"];

async function decompress(data: Uint8Array, codec: number, size: number): Promise<Uint8Array> {
  switch (codec) {
    case 0: return data;
    case 1: return snappyDecompress(data);
    case 2: return inflate(data, "gzip");
    case 6: return zstdDecompress(data, size);
    default:
      throw new Error(`this Parquet file is compressed with ${CODECS[codec] ?? `codec ${codec}`}, which Minera cannot read. Save it with Snappy, gzip or zstd compression (the defaults of pandas, Polars and DuckDB), or as CSV, and open that file.`);
  }
}

// ---------------------------------------------------------------- Encodings

/** RLE / bit-packed hybrid values (definition levels, dictionary indices, booleans). */
function readHybrid(bytes: Uint8Array, start: number, end: number, bitWidth: number, count: number, out: Int32Array): void {
  let at = start, n = 0;
  const byteWidth = (bitWidth + 7) >> 3;
  while (n < count && at < end) {
    let header = 0, shift = 0;
    for (;;) {
      const b = bytes[at++];
      header += (b & 0x7f) * 2 ** shift;
      if (!(b & 0x80)) break;
      shift += 7;
    }
    if (header & 1) {
      const values = Math.floor(header / 2) * 8;
      let buffer = 0, bits = 0;
      for (let i = 0; i < values; i++) {
        while (bits < bitWidth) { buffer += (bytes[at++] ?? 0) * 2 ** bits; bits += 8; }
        const value = buffer % 2 ** bitWidth;
        buffer = Math.floor(buffer / 2 ** bitWidth);
        bits -= bitWidth;
        if (n < count) out[n++] = value;
      }
    } else {
      const run = Math.floor(header / 2);
      let value = 0;
      for (let i = 0; i < byteWidth; i++) value += bytes[at++] * 2 ** (8 * i);
      for (let i = 0; i < run && n < count; i++) out[n++] = value;
    }
  }
  if (n < count) throw new Error("a data page ends early");
}

const bitWidthOf = (max: number) => (max === 0 ? 0 : 32 - Math.clz32(max));

/** DELTA_BINARY_PACKED integers; returns them and where the encoded run ends. */
function readDelta(bytes: Uint8Array, start: number): { values: bigint[]; end: number } {
  let at = start;
  const varint = (): bigint => {
    let result = 0n, shift = 0n;
    for (;;) {
      const b = bytes[at++];
      result |= BigInt(b & 0x7f) << shift;
      if (!(b & 0x80)) return result;
      shift += 7n;
    }
  };
  const zigzag = () => { const n = varint(); return n & 1n ? -((n + 1n) >> 1n) : n >> 1n; };
  const blockSize = Number(varint()), miniblocks = Number(varint()), total = Number(varint());
  let last = zigzag();
  const values: bigint[] = total > 0 ? [last] : [];
  const perMiniblock = blockSize / miniblocks;
  while (values.length < total) {
    const minDelta = zigzag();
    const widths = Array.from(bytes.subarray(at, at + miniblocks));
    at += miniblocks;
    for (const width of widths) {
      if (values.length >= total) { at += (perMiniblock * width) / 8; continue; }
      let buffer = 0n, bits = 0;
      for (let i = 0; i < perMiniblock; i++) {
        while (bits < width) { buffer |= BigInt(bytes[at++] ?? 0) << BigInt(bits); bits += 8; }
        const packed = width === 0 ? 0n : buffer & ((1n << BigInt(width)) - 1n);
        buffer >>= BigInt(width);
        bits -= width;
        if (values.length < total) { last += minDelta + packed; values.push(last); }
      }
    }
  }
  return { values, end: at };
}

// ---------------------------------------------------------------- Cells

const pad = (n: number | bigint, width: number) => String(n).padStart(width, "0");

function floorDiv(a: bigint, b: bigint): [bigint, bigint] {
  let q = a / b, r = a % b;
  if (r < 0n) { q -= 1n; r += b; }
  return [q, r];
}

function fraction(rest: bigint, unit: bigint): string {
  if (rest === 0n) return "";
  const digits = unit === MILLIS ? 3 : unit === MICROS ? 6 : 9;
  let frac = pad(rest, digits);
  // pandas trims to milli-, micro- or nanoseconds.
  while (frac.length > 3 && frac.endsWith("000")) frac = frac.slice(0, -3);
  return `.${frac}`;
}

function formatInstant(value: bigint, unit: bigint, utc: boolean): string {
  const [seconds, rest] = floorDiv(value, unit);
  const date = new Date(Number(seconds) * 1000);
  if (Number.isNaN(date.getTime())) return "";
  const iso = date.toISOString();
  return `${iso.slice(0, 10)} ${iso.slice(11, 19)}${fraction(rest, unit)}${utc ? "+00:00" : ""}`;
}

function formatDecimal(value: bigint, scale: number): string {
  if (scale <= 0) return String(value * 10n ** BigInt(-scale));
  const negative = value < 0n;
  const digits = pad(negative ? -value : value, scale + 1);
  return `${negative ? "-" : ""}${digits.slice(0, -scale)}.${digits.slice(-scale)}`;
}

function bigFromBytes(bytes: Uint8Array): bigint {
  let value = 0n;
  for (const b of bytes) value = (value << 8n) | BigInt(b);
  return bytes.length && bytes[0] & 0x80 ? value - (1n << BigInt(bytes.length * 8)) : value;
}

const floatText = (value: number) => (Number.isFinite(value) ? String(value) : Number.isNaN(value) ? "" : value > 0 ? "inf" : "-inf");

function formatInteger(value: number | bigint, cell: CellKind): string {
  switch (cell.kind) {
    case "date": {
      const iso = new Date(Number(value) * 86_400_000).toISOString();
      return iso.slice(0, 10);
    }
    case "time": {
      const [seconds, rest] = floorDiv(BigInt(value), cell.unit);
      const s = Number(seconds);
      return `${pad(Math.floor(s / 3600), 2)}:${pad(Math.floor(s / 60) % 60, 2)}:${pad(s % 60, 2)}${fraction(rest, cell.unit)}`;
    }
    case "timestamp": return formatInstant(BigInt(value), cell.unit, cell.utc);
    case "decimal": return formatDecimal(BigInt(value), cell.scale);
    case "bool": return value ? "True" : "False";
    default: return String(value);
  }
}

/** Plain-encoded values of a page or dictionary, as CSV cell text. */
function readPlain(bytes: Uint8Array, start: number, count: number, column: LeafColumn): string[] {
  const out: string[] = new Array(count);
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let at = start;
  switch (column.physical) {
    case 0:
      for (let i = 0; i < count; i++) out[i] = (bytes[start + (i >> 3)] >> (i & 7)) & 1 ? "True" : "False";
      return out;
    case 1:
      for (let i = 0; i < count; i++, at += 4) out[i] = formatInteger(view.getInt32(at, true), column.cell);
      return out;
    case 2:
      for (let i = 0; i < count; i++, at += 8) {
        const big = view.getBigInt64(at, true);
        out[i] = column.cell.kind === "int" && big >= -9007199254740991n && big <= 9007199254740991n ? String(Number(big)) : formatInteger(big, column.cell);
      }
      return out;
    case 3:
      for (let i = 0; i < count; i++, at += 12) {
        const nanos = view.getBigUint64(at, true), day = view.getUint32(at + 8, true);
        out[i] = formatInstant(BigInt(day - 2440588) * 86_400n * NANOS + nanos, NANOS, false);
      }
      return out;
    case 4:
      for (let i = 0; i < count; i++, at += 4) out[i] = floatText(Number(view.getFloat32(at, true).toPrecision(7)));
      return out;
    case 5:
      for (let i = 0; i < count; i++, at += 8) out[i] = floatText(view.getFloat64(at, true));
      return out;
    case 6:
      for (let i = 0; i < count; i++) {
        const length = view.getUint32(at, true);
        out[i] = byteCell(bytes.subarray(at + 4, at + 4 + length), column.cell);
        at += 4 + length;
      }
      return out;
    case 7:
      for (let i = 0; i < count; i++, at += column.typeLength) out[i] = byteCell(bytes.subarray(at, at + column.typeLength), column.cell);
      return out;
    default:
      throw new Error(`column "${column.path}" has an unknown type`);
  }
}

function byteCell(value: Uint8Array, cell: CellKind): string {
  if (cell.kind === "decimal") return formatDecimal(bigFromBytes(value), cell.scale);
  if (cell.kind === "string") return utf8.decode(value);
  return Array.from(value, (b) => b.toString(16).padStart(2, "0")).join("");
}

function deltaCells(values: readonly bigint[], column: LeafColumn): string[] {
  return values.map((value) => (column.cell.kind === "int" ? String(value) : formatInteger(value, column.cell)));
}

function byteArraysCells(arrays: readonly Uint8Array[], column: LeafColumn): string[] {
  return arrays.map((value) => byteCell(value, column.cell));
}

// ---------------------------------------------------------------- Column chunks

const ENCODINGS = ["plain", "", "dictionary", "RLE", "bit-packed", "delta", "delta length", "delta strings", "dictionary", "byte stream split"];

/** One column of a row group: a cell text per row, null for a missing value. */
async function readColumnChunk(bytes: Uint8Array, meta: ThriftStruct, column: LeafColumn, rows: number, turn: () => Promise<void> | undefined): Promise<(string | null)[]>;
async function readColumnChunk(bytes: Uint8Array, meta: ThriftStruct, column: LeafColumn, rows: number, turn: () => Promise<void> | undefined, lists: true): Promise<(string[] | null)[]>;
async function readColumnChunk(bytes: Uint8Array, meta: ThriftStruct, column: LeafColumn, rows: number, turn: () => Promise<void> | undefined, lists = false): Promise<(string | string[] | null)[]> {
  const codec = num(meta, 4) ?? 0;
  const total = num(meta, 5) ?? 0;
  const dataOffset = num(meta, 9) ?? 0;
  const dictionaryOffset = num(meta, 11);
  let at = dictionaryOffset !== undefined && dictionaryOffset > 0 && dictionaryOffset < dataOffset ? dictionaryOffset : dataOffset;
  const cells: (string | string[] | null)[] = [];
  let dictionary: string[] = [];
  let seen = 0;
  const bitWidth = bitWidthOf(column.maxDefinition);
  const repetitionWidth = bitWidthOf(column.maxRepetition);
  // A list column's cell under construction (its row continues on the next page when it spans pages).
  let open: string[] | null = null;
  let openNull = false;
  const closeList = () => {
    if (open || openNull) cells.push(openNull ? null : lists ? open! : listCell(open!));
    open = null; openNull = false;
  };
  while (seen < total) {
    await turn();
    const reader = new ThriftReader(bytes, at);
    const header = reader.struct();
    const pageType = num(header, 1) ?? 0;
    const uncompressedSize = num(header, 2) ?? 0;
    const compressedSize = num(header, 3) ?? 0;
    const start = reader.at;
    at = start + compressedSize;
    if (at > bytes.length) throw new Error("the file is cut short");
    const raw = bytes.subarray(start, at);
    if (pageType === 2) {
      const dictionaryHeader = sub(header, 7);
      const page = await decompress(raw, codec, uncompressedSize);
      dictionary = readPlain(page, 0, num(dictionaryHeader, 1) ?? 0, column);
      continue;
    }
    if (pageType !== 0 && pageType !== 3) continue;
    let page: Uint8Array, valuesStart: number, count: number, encoding: number;
    const definitions = new Int32Array(0);
    let levels: Int32Array = definitions, repetitions: Int32Array = definitions;
    if (pageType === 0) {
      const dataHeader = sub(header, 5);
      count = num(dataHeader, 1) ?? 0;
      encoding = num(dataHeader, 2) ?? 0;
      page = await decompress(raw, codec, uncompressedSize);
      let pos = 0;
      if (column.maxRepetition > 0) {
        const length = new DataView(page.buffer, page.byteOffset).getUint32(pos, true);
        repetitions = new Int32Array(count);
        readHybrid(page, pos + 4, pos + 4 + length, repetitionWidth, count, repetitions);
        pos += 4 + length;
      }
      if (column.maxDefinition > 0) {
        const length = new DataView(page.buffer, page.byteOffset).getUint32(pos, true);
        levels = new Int32Array(count);
        readHybrid(page, pos + 4, pos + 4 + length, bitWidth, count, levels);
        pos += 4 + length;
      }
      valuesStart = pos;
    } else {
      const v2 = sub(header, 8);
      count = num(v2, 1) ?? 0;
      encoding = num(v2, 4) ?? 0;
      const definitionBytes = num(v2, 5) ?? 0, repetitionBytes = num(v2, 6) ?? 0;
      const compressed = v2?.get(7) !== false;
      if (column.maxRepetition > 0) {
        repetitions = new Int32Array(count);
        readHybrid(raw, 0, repetitionBytes, repetitionWidth, count, repetitions);
      }
      if (column.maxDefinition > 0) {
        levels = new Int32Array(count);
        readHybrid(raw, repetitionBytes, repetitionBytes + definitionBytes, bitWidth, count, levels);
      }
      const body = raw.subarray(repetitionBytes + definitionBytes);
      page = compressed && codec !== 0 ? await decompress(body, codec, uncompressedSize - repetitionBytes - definitionBytes) : body;
      valuesStart = 0;
    }
    let present = count;
    if (column.maxDefinition > 0) { present = 0; for (let i = 0; i < count; i++) if (levels[i] === column.maxDefinition) present++; }
    let values: string[];
    if (encoding === 2 || encoding === 8) {
      const width = page[valuesStart];
      const indices = new Int32Array(present);
      if (present) readHybrid(page, valuesStart + 1, page.length, width, present, indices);
      values = new Array(present);
      for (let i = 0; i < present; i++) {
        const value = dictionary[indices[i]];
        if (value === undefined) throw new Error(`column "${column.path}" refers to a missing dictionary entry`);
        values[i] = value;
      }
    } else if (encoding === 0) {
      values = readPlain(page, valuesStart, present, column);
    } else if (encoding === 3 && column.physical === 0) {
      const bits = new Int32Array(present);
      readHybrid(page, valuesStart + 4, page.length, 1, present, bits);
      values = Array.from(bits, (bit) => (bit ? "True" : "False"));
    } else if (encoding === 5) {
      values = deltaCells(readDelta(page, valuesStart).values, column);
    } else if (encoding === 6) {
      const lengths = readDelta(page, valuesStart);
      let pos = lengths.end;
      values = byteArraysCells(lengths.values.map((length) => { const value = page.subarray(pos, pos + Number(length)); pos += Number(length); return value; }), column);
    } else if (encoding === 7) {
      const prefixes = readDelta(page, valuesStart);
      const suffixLengths = readDelta(page, prefixes.end);
      let pos = suffixLengths.end;
      let previous = new Uint8Array(0);
      const arrays = prefixes.values.map((prefix, i) => {
        const suffix = page.subarray(pos, pos + Number(suffixLengths.values[i]));
        pos += suffix.length;
        const value = new Uint8Array(Number(prefix) + suffix.length);
        value.set(previous.subarray(0, Number(prefix)));
        value.set(suffix, Number(prefix));
        previous = value;
        return value;
      });
      values = byteArraysCells(arrays, column);
    } else {
      throw new Error(`column "${column.path}" uses the ${ENCODINGS[encoding] || `#${encoding}`} encoding, which Minera cannot read. Save the table as CSV and open that file.`);
    }
    if (column.maxRepetition > 0) {
      // A list column: a repetition level of 0 starts the next row's list.
      let v = 0;
      for (let i = 0; i < count; i++) {
        if (repetitions[i] === 0) closeList();
        const level = column.maxDefinition > 0 ? levels[i] : 0;
        if (level < column.listDefinition) { openNull = true; continue; }
        open ??= [];
        if (level < column.repeatedDefinition) continue;
        open.push(level === column.maxDefinition ? values[v++] : "null");
      }
    } else if (column.maxDefinition > 0) {
      let v = 0;
      for (let i = 0; i < count; i++) cells.push(levels[i] === column.maxDefinition ? values[v++] : null);
    } else {
      for (const value of values) cells.push(value);
    }
    seen += count;
  }
  if (column.maxRepetition > 0) closeList();
  if (cells.length < rows) throw new Error(`column "${column.path}" has fewer values than the table has rows`);
  return cells;
}

// ---------------------------------------------------------------- Table

/** A list's cell: its values in brackets, as "[a, b]" ("[]" for an empty list). */
function listCell(values: readonly string[]): string {
  return `[${values.join(", ")}]`;
}

/** A map's cell: its entries in braces, as "{a: 1, b: null}" ("{}" for an empty map). */
function mapCell(keys: readonly string[], values: readonly string[]): string {
  return `{${keys.map((key, index) => `${key}: ${values[index] ?? "null"}`).join(", ")}}`;
}

const csvCell = (value: string) => (/[",\r\n]/.test(value) || value !== value.trim() ? `"${value.replace(/"/g, '""')}"` : value);

/** Whether the bytes are a Parquet file (they start and end with "PAR1"). */
export function isParquet(bytes: Uint8Array): boolean {
  const magic = (at: number) => bytes[at] === 0x50 && bytes[at + 1] === 0x41 && bytes[at + 2] === 0x52 && bytes[at + 3] === 0x31;
  return bytes.length >= 12 && magic(0) && magic(bytes.length - 4);
}

export interface ParquetCsv {
  /** The table as CSV text pieces (a header row, then rows), to join or wrap in a Blob. */
  parts: string[];
  rows: number;
  /**
   * Nested columns that were left out: lists of lists or of records, maps
   * of records. A record (struct) column gives a column per field
   * ("address.city"), a list of plain values one cell of them ("[a, b]") and
   * a map of plain values one cell ("{a: 1, b: 2}").
   */
  skipped: string[];
}

/** A flat Parquet table as CSV text. Rows are written a row group at a time, so big files need little more memory than their CSV. */
export async function parquetCsv(data: ArrayBuffer, signal?: AbortSignal): Promise<ParquetCsv> {
  const turn = turnTaker(signal);
  const bytes = new Uint8Array(data);
  const tail = bytes.length >= 8 ? String.fromCharCode(...bytes.subarray(bytes.length - 4)) : "";
  if (tail === "PARE") throw new Error("this Parquet file is encrypted. Save it without encryption, or as CSV, and open that file.");
  if (!isParquet(bytes)) {
    const starts = bytes.length >= 4 && bytes[0] === 0x50 && bytes[1] === 0x41 && bytes[2] === 0x52 && bytes[3] === 0x31;
    throw new Error(starts
      ? "the Parquet file is incomplete (it stops before its end, as a download or copy that was cut off). Save or download it again and open the new file."
      : "the file is not a Parquet file. Save the table as Parquet or as CSV (UTF-8) and open that file.");
  }
  const metaLength = new DataView(data).getUint32(bytes.length - 8, true);
  const metaStart = bytes.length - 8 - metaLength;
  if (metaStart < 4) throw new Error("the Parquet file is damaged (its footer is cut). Save the table again and open that file.");
  let meta: ThriftStruct;
  try { meta = new ThriftReader(bytes.subarray(metaStart, bytes.length - 8)).struct(); }
  catch { throw new Error("the Parquet file is damaged (its footer cannot be read). Save the table again and open that file."); }
  const schema = list(meta, 2).filter((entry): entry is ThriftStruct => entry instanceof Map);
  if (!schema.length) throw new Error("the Parquet file has no columns.");
  const leaves = leafColumns(schema);
  // Plain columns and the fields of records (structs) give a column each,
  // named by their path; a list of plain values gives one column of lists
  // (round LM-C2: they were left out). Any other top-level column with more
  // than one leaf under a list (a list of records) or lists in lists is left out.
  const top = (leaf: LeafColumn) => leaf.path.split(".")[0];
  const leavesOf = new Map<string, number>();
  for (const leaf of leaves) leavesOf.set(top(leaf), (leavesOf.get(top(leaf)) ?? 0) + 1);
  // Round LM-C4: a map of plain keys and values (key_value.key and
  // key_value.value under one top-level column) is one column of
  // "{key: value, ...}" text, read from its two leaves.
  const mapParts = (leaf: LeafColumn) => /^([^.]+)\.[^.]+\.(key|value)$/.exec(leaf.path);
  const isMapLeaf = (leaf: LeafColumn) => leaf.maxRepetition === 1 && leavesOf.get(top(leaf)) === 2 && !!mapParts(leaf) &&
    leaves.filter((other) => top(other) === top(leaf)).map((other) => mapParts(other)?.[2]).sort().join() === "key,value";
  const flat = leaves.filter((leaf) => leaf.maxRepetition === 0 || (leaf.maxRepetition === 1 && leavesOf.get(top(leaf)) === 1) ||
    (isMapLeaf(leaf) && mapParts(leaf)![2] === "key"));
  const mapValueOf = new Map<LeafColumn, LeafColumn>();
  for (const leaf of flat) if (leaf.maxRepetition === 1 && leavesOf.get(top(leaf)) === 2)
    mapValueOf.set(leaf, leaves.find((other) => top(other) === top(leaf) && mapParts(other)?.[2] === "value")!);
  const skipped = [...new Set(leaves.filter((leaf) => !flat.includes(leaf) && !(isMapLeaf(leaf))).map(top))];
  if (!flat.length) throw new Error("the Parquet file has only nested columns (lists of records or of lists); an event log needs one value per cell.");
  // A list column is named by its top-level name ("items", not "items.list.element").
  const columnName = (leaf: LeafColumn) => (leaf.maxRepetition > 0 ? top(leaf) : leaf.path);
  const parts = [flat.map((leaf) => csvCell(columnName(leaf))).join(",") + "\n"];
  let rows = 0;
  for (const group of list(meta, 4)) {
    if (!(group instanceof Map)) continue;
    const groupRows = num(group, 3) ?? 0;
    if (!groupRows) continue;
    const chunks = list(group, 1).filter((chunk): chunk is ThriftStruct => chunk instanceof Map);
    const byPath = new Map<string, ThriftStruct>();
    for (const chunk of chunks) {
      if (text(chunk, 1)) throw new Error("this Parquet file keeps its data in other files; open the folder's files one by one or save the table as one file.");
      const chunkMeta = sub(chunk, 3);
      const path = list(chunkMeta, 3).map((part) => (part instanceof Uint8Array ? utf8.decode(part) : "")).join(".");
      if (chunkMeta) byPath.set(path, chunkMeta);
    }
    const columns: (string | null)[][] = [];
    for (const leaf of flat) {
      const chunkMeta = byPath.get(leaf.path);
      if (!chunkMeta) throw new Error(`the Parquet file is damaged (column "${leaf.path}" is missing in a row group).`);
      const valueLeaf = mapValueOf.get(leaf);
      if (valueLeaf) {
        const valueMeta = byPath.get(valueLeaf.path);
        if (!valueMeta) throw new Error(`the Parquet file is damaged (column "${valueLeaf.path}" is missing in a row group).`);
        const keys = await readColumnChunk(bytes, chunkMeta, leaf, groupRows, turn, true);
        const values = await readColumnChunk(bytes, valueMeta, valueLeaf, groupRows, turn, true);
        columns.push(keys.map((row, index) => (row === null ? null : mapCell(row, values[index] ?? []))));
        continue;
      }
      columns.push(await readColumnChunk(bytes, chunkMeta, leaf, groupRows, turn));
    }
    // Rows in pieces of 5,000, so no single string grows past what the browser allows.
    for (let start = 0; start < groupRows; start += 5_000) {
      const end = Math.min(groupRows, start + 5_000);
      const lines: string[] = [];
      for (let row = start; row < end; row++) {
        let line = "";
        for (let c = 0; c < columns.length; c++) {
          const value = columns[c][row];
          if (c) line += ",";
          if (value !== null) line += csvCell(value);
        }
        lines.push(line);
      }
      parts.push(lines.join("\n") + "\n");
      await turn();
    }
    rows += groupRows;
  }
  return { parts, rows, skipped };
}
