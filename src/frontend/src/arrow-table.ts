// Round LM-C370: Arrow's files (.arrow, .feather), which Python's pandas and Polars, and R's arrow, write in place of a CSV.
//
// A file is a list of messages: what the columns are, the words that columns of few words number, and the rows some thousand at a time. Read
// one after the other, the list at the end of the file is not needed. Layout: the "Arrow Columnar Format" of the Apache Arrow project.
import { type DataColumn, type DataTable, clockText, dayText, numberText, zonedText } from "./data-tables";
import { singleText } from "./access-file";
import { zstdDecompress } from "./zstd";

const DAMAGED = "this Arrow file is damaged or ends in the middle. Write it once more, or as CSV or Parquet, and open that file.";
/** A table of a "flatbuffer": its parts by number. */
class Part {
  constructor(private readonly view: DataView, private readonly at: number) {}
  static root(view: DataView): Part { return new Part(view, view.getUint32(0, true)); }
  private place(index: number): number { const list = this.at - this.view.getInt32(this.at, true), at = 4 + index * 2; return at < this.view.getUint16(list, true) ? this.view.getUint16(list + at, true) : 0; }
  private in<T>(index: number, none: T, read: (at: number) => T): T { const place = this.place(index); return place ? read(this.at + place) : none; }
  byte(index: number, none = 0): number { return this.in(index, none, (at) => this.view.getUint8(at)); }
  short(index: number, none = 0): number { return this.in(index, none, (at) => this.view.getInt16(at, true)); }
  int(index: number, none = 0): number { return this.in(index, none, (at) => this.view.getInt32(at, true)); }
  long(index: number): number { return this.in(index, 0, (at) => Number(this.view.getBigInt64(at, true))); }
  part(index: number): Part | null { return this.in<Part | null>(index, null, (at) => new Part(this.view, at + this.view.getUint32(at, true))); }
  text(index: number): string { return this.in(index, "", (at) => { const from = at + this.view.getUint32(at, true); return new TextDecoder().decode(new Uint8Array(this.view.buffer, this.view.byteOffset + from + 4, this.view.getUint32(from, true))); }); }
  parts(index: number): Part[] { return this.in<Part[]>(index, [], (at) => { const from = at + this.view.getUint32(at, true); return Array.from({ length: this.view.getUint32(from, true) }, (_, one) => { const own = from + 4 + one * 4; return new Part(this.view, own + this.view.getUint32(own, true)); }); }); }
  /** A list of whole numbers of eight bytes, `each` to an entry. */
  longs(index: number, each = 1): number[] { return this.in<number[]>(index, [], (at) => { const from = at + this.view.getUint32(at, true); return Array.from({ length: this.view.getUint32(from, true) * each }, (_, one) => Number(this.view.getBigInt64(from + 4 + one * 8, true))); }); }
}
interface Field { name: string; kind: number; of: Part; children: Field[]; dictionary: number | null; index: { wide: number; signed: boolean }; }
type Cell = (row: number) => string | null;

function field(of: Part): Field {
  const dictionary = of.part(4), index = dictionary?.part(1);
  return { name: of.text(0), kind: of.byte(2), of: of.part(3)!, children: of.parts(5).map(field), dictionary: dictionary ? dictionary.long(0) : null, index: { wide: index?.int(0) ?? 32, signed: index ? index.byte(1) !== 0 : true } };
}

/** LZ4 as Arrow packs with it: a frame of blocks, each of which may refer to what came before. */
function lz4(bytes: Uint8Array, size: number): Uint8Array {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.length), out = new Uint8Array(size);
  if (view.getUint32(0, true) !== 0x184d2204) throw new Error(DAMAGED);
  const flags = bytes[4];
  let at = 7 + (flags & 8 ? 8 : 0) + (flags & 1 ? 4 : 0), filled = 0;
  for (let length = view.getUint32(at, true); length; length = view.getUint32(at, true)) {
    at += 4;
    const plain = length >= 2 ** 31, end = at + length % 2 ** 31;
    if (plain) { out.set(bytes.subarray(at, end), filled); filled += end - at; }
    else for (let place = at; place < end;) {
      const token = bytes[place++], more = (count: number) => { if (count < 15) return count; for (let byte = 255; byte === 255;) { byte = bytes[place++]; count += byte; } return count; };
      const own = more(token >> 4);
      out.set(bytes.subarray(place, place + own), filled); filled += own; place += own;
      if (place >= end) break;
      const back = bytes[place] | bytes[place + 1] << 8;
      place += 2;
      const same = more(token & 15) + 4, from = filled - back;
      if (!back || from < 0 || filled + same > size) throw new Error(DAMAGED);
      for (let one = 0; one < same; one++) out[filled++] = out[from + one];
    }
    at = end + (flags & 16 ? 4 : 0);
  }
  return out;
}

export const isArrowHead = (bytes: Uint8Array): boolean => String.fromCharCode(...bytes.subarray(0, 6)) === "ARROW1" || bytes[0] === 255 && bytes[1] === 255 && bytes[2] === 255 && bytes[3] === 255 && bytes[7] === 0;
export const isOldFeather = (bytes: Uint8Array): boolean => String.fromCharCode(...bytes.subarray(0, 4)) === "FEA1";

export function arrowTable(bytes: Uint8Array, name: string): DataTable {
  try { return read(bytes, name); } catch (cause) { if (cause instanceof RangeError || cause instanceof TypeError) throw new Error(DAMAGED); throw cause; }
}

const DIGITS = [0, 3, 6, 9];
/** A point in time with the parts of a second it has, "2025-03-04 08:05:30.250001+00:00". */
function instant(unit: number, zone: string | null): (value: bigint) => string {
  const digits = DIGITS[unit], one = 10n ** BigInt(digits), zoned = zone === null ? null : zonedText(zone);
  return (value) => {
    const part = ((value % one) + one) % one, text = (zoned ?? zonedText(""))(Number((value - part) / one) * 1000), rest = part ? `.${part.toString().padStart(digits, "0").replace(/0+$/, "")}` : "";
    return `${text.slice(0, -6)}${rest}${zoned ? text.slice(-6) : ""}`;
  };
}

function read(bytes: Uint8Array, name: string): DataTable {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.length), words = new Map<number, Cell[]>(), lengths = new Map<number, number[]>();
  const batches: Array<{ rows: number; cells: Array<Cell | null> }> = [], decoder = new TextDecoder();
  let fields: Field[] | null = null;
  for (let at = bytes[0] === 0x41 ? 8 : 0; at + 8 <= bytes.length;) {
    if (view.getUint32(at, true) === 0xffffffff) at += 4;
    const size = view.getInt32(at, true);
    at += 4;
    if (size <= 0) break;
    const message = Part.root(new DataView(bytes.buffer, bytes.byteOffset + at, size)), kind = message.byte(1), head = message.part(2)!, body = at + size;
    at = body + message.long(3);
    if (at > bytes.length) throw new Error(DAMAGED);
    if (kind === 1) { if (head.short(0)) throw new Error(DAMAGED); fields = head.parts(1).map(field); }
    if (!fields) throw new Error(DAMAGED);
    if (kind === 2) {
      const id = head.long(0), own = named(fields, id), batch = head.part(1)!;
      if (!own) continue;
      const cell = batchOf(batch, body).column({ ...own, dictionary: null }) ?? (() => null);
      if (head.byte(2)) { words.get(id)?.push(cell); lengths.get(id)?.push(batch.long(0)); } else { words.set(id, [cell]); lengths.set(id, [batch.long(0)]); }
    }
    if (kind === 3) { const batch = batchOf(head, body); batches.push({ rows: head.long(0), cells: fields.map(batch.column) }); }
  }
  if (!fields) throw new Error(DAMAGED);
  const starts: number[] = [];
  const rows = batches.reduce((sum, batch) => { starts.push(sum); return sum + batch.rows; }, 0);
  // The rows are asked for one after the other: nearly always in the batch of the last one.
  let now = 0;
  const batchAt = (row: number) => { while (row < starts[now]) now--; while (now + 1 < starts.length && row >= starts[now + 1]) now++; return now; };
  const columns: DataColumn[] = [], skipped: string[] = [];
  fields.forEach((own, index) => {
    // pandas keeps the numbers of its rows as a column.
    if (/^__index_level_\d+__$/.test(own.name)) return;
    if (batches.some((batch) => batch.cells[index] === null)) skipped.push(own.name);
    else columns.push({ name: own.name, at: (row) => { const batch = batchAt(row); return batches[batch].cells[index]!(row - starts[batch]) ?? ""; } });
  });
  return { name, rows, columns, skipped };

  function named(list: readonly Field[], id: number): Field | null { for (const one of list) { const found = one.dictionary === id ? one : named(one.children, id); if (found) return found; } return null; }

  /** The columns of some thousand rows, to be asked for in their order. */
  function batchOf(batch: Part, body: number): { column: (own: Field) => Cell | null } {
    const places = batch.longs(2, 2), packed = batch.part(3), many = batch.longs(4);
    let next = 0;
    const buffer = (): DataView => {
      const from = body + places[next * 2], size = places[next * 2 + 1];
      next++;
      if (from === undefined || size === undefined || from + size > bytes.length) throw new Error(DAMAGED);
      if (!packed || !size) return new DataView(bytes.buffer, bytes.byteOffset + from, size);
      const whole = Number(view.getBigInt64(from, true)), own = bytes.subarray(from + 8, from + size);
      if (whole === -1) return new DataView(own.buffer, own.byteOffset, own.length);
      const out = packed.byte(0) === 1 ? zstdDecompress(own, whole) : lz4(own, whole);
      return new DataView(out.buffer, out.byteOffset, out.length);
    };
    const column = (own: Field): Cell | null => {
      if (own.kind === 1) return () => "";
      const there = buffer(), has = (row: number) => !there.byteLength || (there.getUint8(row >> 3) & 1 << (row & 7)) !== 0;
      const when = (read: (row: number) => string): Cell => (row) => has(row) ? read(row) : null;
      if (own.dictionary !== null) {
        const data = buffer(), { wide, signed } = own.index, id = own.dictionary;
        const number = (row: number) => wide === 8 ? signed ? data.getInt8(row) : data.getUint8(row) : wide === 16 ? signed ? data.getInt16(row * 2, true) : data.getUint16(row * 2, true) : wide === 32 ? signed ? data.getInt32(row * 4, true) : data.getUint32(row * 4, true) : Number(data.getBigInt64(row * 8, true));
        const list = words.get(id) ?? [], sizes = lengths.get(id) ?? [];
        return when((row) => { let at = number(row), part = 0; while (part < sizes.length - 1 && at >= sizes[part]) at -= sizes[part++]; return list[part]?.(at) ?? ""; });
      }
      const { of } = own;
      switch (own.kind) {
        case 2: { const data = buffer(), wide = of.int(0), signed = of.byte(1) !== 0; return when(wide === 8 ? (row) => String(signed ? data.getInt8(row) : data.getUint8(row)) : wide === 16 ? (row) => String(signed ? data.getInt16(row * 2, true) : data.getUint16(row * 2, true)) : wide === 32 ? (row) => String(signed ? data.getInt32(row * 4, true) : data.getUint32(row * 4, true)) : (row) => String(signed ? data.getBigInt64(row * 8, true) : data.getBigUint64(row * 8, true))); }
        case 3: { const data = buffer(), precision = of.short(0); if (precision === 0) return null; return when((row) => { const value = precision === 1 ? data.getFloat32(row * 4, true) : data.getFloat64(row * 8, true); return Number.isNaN(value) ? "" : precision === 1 ? singleText(value) : numberText(value); }); }
        case 5: case 20: { const ends = buffer(), data = buffer(), end = own.kind === 5 ? (row: number) => ends.getInt32(row * 4, true) : (row: number) => Number(ends.getBigInt64(row * 8, true)); return when((row) => decoder.decode(new Uint8Array(data.buffer, data.byteOffset + end(row), end(row + 1) - end(row)))); }
        case 24: {
          const views = buffer(), parts = Array.from({ length: many.shift() ?? 0 }, buffer);
          return when((row) => { const at = row * 16, size = views.getInt32(at, true); if (size <= 12) return decoder.decode(new Uint8Array(views.buffer, views.byteOffset + at + 4, size)); const part = parts[views.getInt32(at + 8, true)]; return decoder.decode(new Uint8Array(part.buffer, part.byteOffset + views.getInt32(at + 12, true), size)); });
        }
        case 6: { const data = buffer(); return when((row) => data.getUint8(row >> 3) & 1 << (row & 7) ? "True" : "False"); }
        case 7: {
          const data = buffer(), scale = of.int(1), wide = of.int(2, 128) / 8;
          return when((row) => { let value = wide % 8 ? BigInt(data.getInt32(row * wide, true)) : data.getBigInt64((row + 1) * wide - 8, true); for (let at = (row + 1) * wide - 16; at >= row * wide && wide % 8 === 0; at -= 8) value = value << 64n | data.getBigUint64(at, true); const digits = (value < 0n ? -value : value).toString().padStart(scale + 1, "0"); return `${value < 0n ? "-" : ""}${scale > 0 ? `${digits.slice(0, -scale)}.${digits.slice(-scale)}` : digits}`; });
        }
        case 8: { const data = buffer(), days = of.short(0, 1) === 0; return when((row) => dayText(days ? data.getInt32(row * 4, true) : Number(data.getBigInt64(row * 8, true)) / 86_400_000)); }
        case 9: { const data = buffer(), one = 10 ** DIGITS[of.short(0, 1)], wide = of.int(1, 32); return when((row) => clockText((wide === 32 ? data.getInt32(row * 4, true) : Number(data.getBigInt64(row * 8, true))) / one)); }
        case 10: { const data = buffer(), zone = of.text(1), text = instant(of.short(0), zone || null); return when((row) => text(data.getBigInt64(row * 8, true))); }
        // How long something took, in seconds.
        case 18: { const data = buffer(), one = 10 ** DIGITS[of.short(0, 1)]; return when((row) => numberText(Number(data.getBigInt64(row * 8, true)) / one)); }
        case 12: case 21: { const ends = buffer(), end = own.kind === 12 ? (row: number) => ends.getInt32(row * 4, true) : (row: number) => Number(ends.getBigInt64(row * 8, true)), child = column(own.children[0]); return child && when((row) => { const items: string[] = []; for (let at = end(row); at < end(row + 1); at++) items.push(child(at) ?? ""); return items.join(", "); }); }
        // Parts under names, bytes and the like are passed over, as their places must be.
        case 13: own.children.map(column); return null;
        case 16: own.children.map(column); return null;
        case 17: buffer(); own.children.map(column); return null;
        case 4: case 19: buffer(); buffer(); return null;
        case 23: buffer(); for (let left = many.shift() ?? 0; left > 0; left--) buffer(); return null;
        case 11: case 15: buffer(); return null;
        default: throw new Error(`the column “${own.name}” is of a kind that cannot be read. Write the table as CSV or Parquet, and open that file.`);
      }
    };
    return { column };
  }
}
