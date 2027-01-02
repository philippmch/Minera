// Round LM-C370: SPSS's files (.sav, .zsav).
//
// Clinics, insurers and schools hand over their cases as SPSS keeps them: numbers with words for their codes ("1" is "Admitted"), times as
// seconds since 1582. The words are shown, as SPSS shows them, and the times as dates. The layout is the one the PSPP project has written down.
import { type DataColumn, type DataTable, SPSS_START, clockText, numberText, timesOrDays } from "./data-tables";

const DAMAGED = "this SPSS file is damaged or ends in the middle. Save it in SPSS once more, or there with Save As as CSV, and open that file.";
const PAGES: Record<number, string> = { 2: "windows-1252", 3: "windows-1252", 65001: "utf-8", 28591: "windows-1252", 20127: "utf-8", 932: "shift_jis", 936: "gbk", 949: "euc-kr", 950: "big5", 54936: "gb18030" };
const DAYS = new Set([20, 23, 24, 38, 39]), MOMENTS = new Set([22, 41]), CLOCKS = new Set([21, 25, 40]);
interface Variable { name: string; place: number; width: number; format: number; labels?: Map<string | number, string>; }

export const isSpssHead = (bytes: Uint8Array): boolean => bytes[0] === 0x24 && bytes[1] === 0x46 && bytes[2] === 0x4c && (bytes[3] === 0x32 || bytes[3] === 0x33);

async function inflated(bytes: Uint8Array<ArrayBuffer>): Promise<Uint8Array> {
  return new Uint8Array(await new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream("deflate"))).arrayBuffer());
}

export async function spssTable(bytes: Uint8Array<ArrayBuffer>, name: string): Promise<DataTable> {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.length);
  try { return await read(bytes, view, name); } catch (cause) { if (cause instanceof RangeError || cause instanceof TypeError) throw new Error(DAMAGED); throw cause; }
}

async function read(bytes: Uint8Array<ArrayBuffer>, view: DataView, name: string): Promise<DataTable> {
  const layout = view.getInt32(64, true), little = layout === 2 || layout === 3, int = (at: number) => view.getInt32(at, little), float = (at: number) => view.getFloat64(at, little);
  const packed = int(72), said = int(80), bias = float(84);
  const variables: Variable[] = [], units: Array<Variable | null> = [], labelled: Array<{ labels: Array<[Uint8Array, Uint8Array]>; units: number[] }> = [], latin = new TextDecoder("latin1");
  let at = 176, letters = "", page = 0, longNames: Uint8Array | null = null, longTexts: Uint8Array | null = null;
  for (let kind = int(at); kind !== 999; kind = int(at)) {
    at += 4;
    if (kind === 2) {
      const width = int(at), label = int(at + 4), none = int(at + 8), format = int(at + 12);
      const own = latin.decode(bytes.subarray(at + 20, at + 28)).trimEnd();
      at += 28;
      if (label) at += 4 + Math.ceil(int(at) / 4) * 4;
      at += Math.abs(none) * 8;
      // A text of more than eight letters goes on in the next places.
      if (width < 0) { units.push(null); continue; }
      const variable = { name: own, place: units.length, width, format: format >> 16 & 255 };
      variables.push(variable); units.push(variable);
    } else if (kind === 3) {
      const count = int(at), labels: Array<[Uint8Array, Uint8Array]> = [];
      at += 4;
      for (let index = 0; index < count; index++) { const size = bytes[at + 8]; labels.push([bytes.slice(at, at + 8), bytes.subarray(at + 9, at + 9 + size)]); at += 8 + Math.ceil((size + 1) / 8) * 8; }
      if (int(at) !== 4) throw new Error(DAMAGED);
      labelled.push({ labels, units: Array.from({ length: int(at + 4) }, (_, index) => int(at + 8 + index * 4) - 1) });
      at += 8 + int(at + 4) * 4;
    } else if (kind === 6) at += 4 + int(at) * 80;
    else if (kind === 7) {
      const part = int(at), size = int(at + 4) * int(at + 8), body = bytes.subarray(at + 12, at + 12 + size);
      if (part === 3) page = int(at + 12 + 28);
      if (part === 13) longNames = body;
      if (part === 14) longTexts = body;
      if (part === 20) letters = latin.decode(body).trim();
      at += 12 + size;
    } else throw new Error(DAMAGED);
    if (at > bytes.length) throw new Error(DAMAGED);
  }
  at += 8;
  let decoder: TextDecoder;
  try { decoder = new TextDecoder(letters || (PAGES[page] ?? (page ? `windows-${page}` : "windows-1252"))); } catch { decoder = new TextDecoder("windows-1252"); }
  const text = (from: Uint8Array) => decoder.decode(from).replace(/[\s\0]+$/, "");

  const cells = await unpacked(bytes, view, at, packed, units.length, said, bias, little), held = new DataView(cells.buffer, cells.byteOffset, cells.length), wide = units.length * 8;
  const rows = wide ? Math.floor(cells.length / wide) : 0;
  // A file cut short would open without its last rows, and nobody would know.
  if (said > rows) throw new Error(DAMAGED);
  for (const { labels, units: places } of labelled) for (const place of places) {
    const variable = units[place];
    if (variable) variable.labels = new Map(labels.map(([value, word]) => [variable.width ? text(value) : new DataView(value.buffer, value.byteOffset).getFloat64(0, little), text(word)]));
  }
  // Longer texts are kept as several columns, the others right behind the first.
  const sizes = new Map((longTexts ? decoder.decode(longTexts).split(/\0?\t/) : []).map((pair) => pair.replace(/\0/g, "").split("=")).filter((pair) => pair.length === 2).map(([of, size]) => [of, Number(size)]));
  const names = new Map((longNames ? decoder.decode(longNames).split("\t") : []).map((pair) => { const cut = pair.indexOf("="); return [pair.slice(0, cut), pair.slice(cut + 1).replace(/\0/g, "")]; }));
  const columns: DataColumn[] = [];
  for (let index = 0; index < variables.length; index++) {
    const variable = variables[index], size = sizes.get(variable.name), parts = size !== undefined && size > 255 ? variables.slice(index, index += Math.ceil(size / 252)) : [variable];
    if (parts.length > 1) index--;
    columns.push({ name: names.get(variable.name) ?? variable.name, at: shown(variable, parts) });
  }
  return { name, rows, columns, skipped: [] };

  function shown(variable: Variable, parts: readonly Variable[]): (row: number) => string {
    const { place, width, labels, format } = variable;
    if (width) return (row) => {
      const pieces = parts.map((part) => cells.subarray(row * wide + part.place * 8, row * wide + part.place * 8 + part.width));
      const own = pieces.length === 1 ? pieces[0] : Uint8Array.from(pieces.flatMap((piece) => [...piece])), value = text(own);
      return labels?.get(value) ?? value;
    };
    // The smallest number there is stands for none.
    const number = (row: number): number | null => { const value = held.getFloat64(row * wide + place * 8, little); return value > -1.79e308 && value < 1.79e308 ? value : null; };
    if (DAYS.has(format) || MOMENTS.has(format)) return timesOrDays((row) => { const value = number(row); return value === null ? null : value * 1000 + SPSS_START; }, rows);
    return (row) => { const value = number(row); return value === null ? "" : CLOCKS.has(format) ? clockText(value) : labels?.get(value) ?? numberText(value); };
  }
}

/** The values as they would stand without packing: eight bytes each, row by row. */
async function unpacked(bytes: Uint8Array<ArrayBuffer>, view: DataView, from: number, packed: number, units: number, said: number, bias: number, little: boolean): Promise<Uint8Array> {
  if (!packed) return bytes.subarray(from);
  let source: Uint8Array = bytes.subarray(from);
  if (packed === 2) {
    // ".zsav": pieces packed once more, listed at the end of the file.
    const list = Number(view.getBigInt64(from + 8, little)), count = view.getInt32(list + 20, little), pieces: Uint8Array[] = [];
    for (let index = 0; index < count; index++) { const at = list + 24 + index * 24, start = Number(view.getBigInt64(at + 8, little)); pieces.push(await inflated(bytes.subarray(start, start + view.getInt32(at + 20, little)))); }
    source = new Uint8Array(pieces.reduce((sum, piece) => sum + piece.length, 0));
    let filled = 0;
    for (const piece of pieces) { source.set(piece, filled); filled += piece.length; }
  }
  const row = units * 8;
  let out = new Uint8Array(Math.max(row, said > 0 && said * row < 2 ** 31 ? said * row : source.length * 4)), place = 0;
  const small = new DataView(new ArrayBuffer(8)), none = new Uint8Array(8);
  small.setFloat64(0, -Number.MAX_VALUE, little); none.set(new Uint8Array(small.buffer));
  const numbers = Array.from({ length: 252 }, (_, code) => { small.setFloat64(0, code - bias, little); return new Uint8Array(small.buffer.slice(0)); });
  for (let at = 0; at + 8 <= source.length;) {
    const codes = at;
    at += 8;
    for (let index = 0; index < 8; index++) {
      const code = source[codes + index];
      if (code === 0) continue;
      if (code === 252) return out.subarray(0, place);
      if (place + 8 > out.length) { const more = new Uint8Array(out.length * 2); more.set(out); out = more; }
      if (code === 253) { if (at + 8 > source.length) return out.subarray(0, place); out.set(source.subarray(at, at + 8), place); at += 8; }
      else if (code === 254) out.fill(32, place, place + 8);
      else out.set(code === 255 ? none : numbers[code], place);
      place += 8;
    }
  }
  return out.subarray(0, place);
}
