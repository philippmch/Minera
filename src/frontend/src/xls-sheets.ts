// Round LM-C63: Excel 97-2003 workbooks (.xls) open as logs.
//
// ERP, ticket and hospital systems of that age still export them, and they
// were refused ("Save the sheet as .xlsx"). A .xls is a compound file (a
// small file system of 512-byte sectors) whose "Workbook" stream holds
// records of a type and a length: the sheets' names, the shared strings, the
// number formats and each cell. The cells, texts and date formats are all
// this reads; date cells become "YYYY-MM-DD HH:MM:SS" as those of .xlsx do.

import { asShown } from "./xlsx-cells";
import { numberShown, shownNumber, type NumberShown, type WorkbookSheet } from "./xlsx-table";

const DAMAGED = "the workbook is damaged. Save the sheet as .xlsx or as CSV (UTF-8) and open that file.";
export const PROTECTED = "the workbook is protected by a password. Open it in Excel, save it without the password and open that file.";

const u16 = (bytes: Uint8Array, at: number) => bytes[at] | (bytes[at + 1] << 8);
const u32 = (bytes: Uint8Array, at: number) => (bytes[at] | (bytes[at + 1] << 8) | (bytes[at + 2] << 16) | (bytes[at + 3] << 24)) >>> 0;

/** The compound file header: .xls, but also .doc, .msi and an .xlsx saved with a password. */
export const isCompoundHead = (bytes: Uint8Array): boolean =>
  bytes.length >= 8 && u32(bytes, 0) === 0xe011cfd0 && u32(bytes, 4) === 0xe11ab1a1;

/** The streams of a compound file by name (the first of each name), read when asked for. */
export function compoundStreams(bytes: Uint8Array): Map<string, () => Uint8Array> {
  const sector = 1 << u16(bytes, 30), mini = 1 << u16(bytes, 32);
  if (sector < 512 || sector > 4096 || mini > sector) throw new Error(DAMAGED);
  const at = (index: number) => (index + 1) * sector;
  const limit = Math.ceil(bytes.length / sector) + 1;
  const table: number[] = [];
  // The sectors that hold the allocation table: 109 in the header, the rest in a chain of their own.
  const fat: number[] = [];
  for (let i = 0; i < 109; i++) { const index = u32(bytes, 76 + 4 * i); if (index < 0xfffffffa) fat.push(index); }
  for (let next = u32(bytes, 68), seen = 0; next < 0xfffffffa && seen < limit; seen++) {
    for (let i = 0; i < sector / 4 - 1; i++) { const index = u32(bytes, at(next) + 4 * i); if (index < 0xfffffffa) fat.push(index); }
    next = u32(bytes, at(next) + sector - 4);
  }
  for (const index of fat) for (let i = 0; i < sector / 4; i++) table.push(u32(bytes, at(index) + 4 * i));
  const chain = (first: number, links: readonly number[]) => {
    const list: number[] = [];
    for (let index = first; index < 0xfffffffa; index = links[index]) {
      if (index >= links.length || list.length > links.length) throw new Error(DAMAGED);
      list.push(index);
    }
    return list;
  };
  const joined = (source: Uint8Array, places: readonly number[], length: number, size: number) => {
    const out = new Uint8Array(Math.min(size, places.length * length));
    if (places.some((place) => place >= source.length)) throw new Error(DAMAGED);
    places.forEach((place, i) => { if (i * length < out.length) out.set(source.subarray(place, place + Math.min(length, out.length - i * length)), i * length); });
    return out;
  };
  const read = (first: number, size: number) => joined(bytes, chain(first, table).map(at), sector, size);
  const directory = read(u32(bytes, 48), Infinity);
  const small: number[] = [];
  const smallTable = u32(bytes, 60) < 0xfffffffa ? read(u32(bytes, 60), Infinity) : new Uint8Array();
  for (let i = 0; i + 4 <= smallTable.length; i += 4) small.push(u32(smallTable, i));
  const cutoff = u32(bytes, 56);
  let smallData: Uint8Array | null = null;
  const streams = new Map<string, () => Uint8Array>();
  for (let entry = 0; entry + 128 <= directory.length; entry += 128) {
    if (directory[entry + 66] !== 2) continue;
    const name = new TextDecoder("utf-16le").decode(directory.subarray(entry, entry + Math.max(0, u16(directory, entry + 64) - 2)));
    const first = u32(directory, entry + 116), size = u32(directory, entry + 120);
    if (streams.has(name)) continue;
    streams.set(name, () => {
      if (size >= cutoff) return read(first, size);
      smallData ??= read(u32(directory, 116), u32(directory, 120));
      return joined(smallData, chain(first, small).map((index) => index * mini), mini, size);
    });
  }
  return streams;
}

interface BiffRecord { type: number; data: Uint8Array; }

/** `count` characters, one or two bytes each. */
const characters = (bytes: Uint8Array, at: number, count: number, wide: boolean) => {
  if (wide) return new TextDecoder("utf-16le", { ignoreBOM: true }).decode(bytes.subarray(at, at + 2 * count));
  // The high bytes left out are zero: Latin-1, not the Windows-1252 a TextDecoder would read.
  let text = "";
  for (let i = 0; i < count && at + i < bytes.length; i++) text += String.fromCharCode(bytes[at + i]);
  return text;
};
/** A string with a 2-byte length and a flags byte. */
const longString = (bytes: Uint8Array, at: number) => characters(bytes, at + 3, u16(bytes, at), (bytes[at + 2] & 1) !== 0);

/** The shared strings: they run on over the "continue" records, a string cut in its characters starting anew with a flags byte. */
function sharedStrings(parts: readonly Uint8Array[]): string[] {
  const strings: string[] = [], unique = u32(parts[0], 4);
  let part = 0, at = 8;
  const settle = () => { while (part < parts.length && at >= parts[part].length) { at -= parts[part].length; part++; } };
  const byte = () => { settle(); if (part >= parts.length) throw new Error(DAMAGED); return parts[part][at++]; };
  const number = (bytes: number) => { let value = 0; for (let i = 0; i < bytes; i++) value += byte() * 2 ** (8 * i); return value; };
  while (strings.length < unique) {
    settle();
    if (part >= parts.length) break;
    let left = number(2);
    const flags = byte();
    const runs = flags & 8 ? number(2) : 0, extra = flags & 4 ? number(4) : 0;
    let wide = (flags & 1) !== 0, text = "";
    while (left > 0) {
      if (at >= parts[part].length) {
        part++; at = 0;
        if (part >= parts.length) throw new Error(DAMAGED);
        wide = (parts[part][at++] & 1) !== 0;
      }
      const fits = Math.min(left, wide ? (parts[part].length - at) >> 1 : parts[part].length - at);
      if (fits <= 0) throw new Error(DAMAGED);
      text += characters(parts[part], at, fits, wide);
      at += wide ? 2 * fits : fits;
      left -= fits;
    }
    strings.push(text);
    at += 4 * runs + extra;
  }
  return strings;
}

const ERRORS: Record<number, string> = { 0: "#NULL!", 7: "#DIV/0!", 15: "#VALUE!", 23: "#REF!", 29: "#NAME?", 36: "#NUM!", 42: "#N/A" };

/** Every worksheet of an Excel 97-2003 workbook, in workbook order. */
export function xlsSheets(bytes: Uint8Array): WorkbookSheet[] {
  try { return readSheets(bytes); } catch (cause) {
    // Reading past the end of a cut file.
    throw cause instanceof RangeError || cause instanceof TypeError ? new Error(DAMAGED) : cause;
  }
}

function readSheets(bytes: Uint8Array): WorkbookSheet[] {
  const streams = compoundStreams(bytes);
  if (streams.has("EncryptedPackage")) throw new Error(PROTECTED);
  const stream = streams.get("Workbook") ?? streams.get("WORKBOOK");
  if (!stream) throw new Error(streams.has("Book")
    ? "this workbook is of Excel 95 or older, which cannot be opened directly. Save the sheet as .xlsx or as CSV (UTF-8) and open that file."
    : "the file is not an Excel workbook. Save the sheet as .xlsx or as CSV (UTF-8) and open that file.");
  const book = stream(), view = new DataView(book.buffer, book.byteOffset, book.byteLength);
  const records = function* (from: number): Generator<BiffRecord & { next: number }> {
    for (let at = from; at + 4 <= book.length;) {
      const next = at + 4 + u16(book, at + 2);
      yield { type: u16(book, at), data: book.subarray(at + 4, next), next };
      at = next;
    }
  };
  const formats = new Map<number, string>(), dates: NumberShown[] = [], cellFormats: number[] = [];
  const bound: { name: string; hidden: boolean; at: number }[] = [];
  let date1904 = false, strings: string[] = [], open: Uint8Array[] | null = null;
  for (const { type, data } of records(0)) {
    if (type === 0x3c) { open?.push(data); continue; }
    if (open) { strings = sharedStrings(open); open = null; }
    if (type === 0x0a) break;
    if (type === 0x2f) throw new Error(PROTECTED);
    if (type === 0x22) date1904 = u16(data, 0) === 1;
    else if (type === 0x41e) formats.set(u16(data, 0), longString(data, 2));
    else if (type === 0xe0) cellFormats.push(u16(data, 2));
    else if (type === 0xfc) open = [data];
    // A sheet of cells only (no chart or macro sheet).
    else if (type === 0x85 && data[5] === 0) bound.push({ at: u32(data, 0), hidden: (data[4] & 3) !== 0, name: characters(data, 8, data[6], (data[7] & 1) !== 0) });
  }
  for (const id of cellFormats) dates.push(numberShown(id, formats.get(id)));
  const numberText = (value: number, format: number) => { const shown = dates[format]; return shown ? shownNumber(value, shown, date1904) : asShown(String(value)); };
  const packed = (value: number) => {
    let number: number;
    if (value & 2) number = (value | 0) >> 2;
    else { const buffer = new DataView(new ArrayBuffer(8)); buffer.setUint32(4, (value & 0xfffffffc) >>> 0, true); number = buffer.getFloat64(0, true); }
    return value & 1 ? number / 100 : number;
  };
  return bound.map(({ name, hidden, at }) => {
    const rows: string[][] = [];
    const put = (row: number, column: number, text: string) => {
      while (rows.length <= row) rows.push([]);
      const cells = rows[row];
      while (cells.length < column) cells.push("");
      cells[column] = text;
    };
    let depth = 0, formula: [number, number] | null = null;
    for (const { type, data, next } of records(at)) {
      // A chart on the sheet is a sheet within the sheet.
      if (type === 0x809) { depth++; continue; }
      if (type === 0x0a) { if (--depth <= 0) break; continue; }
      if (depth !== 1) continue;
      const row = u16(data, 0), column = u16(data, 2), format = u16(data, 4);
      if (type === 0xfd) put(row, column, strings[u32(data, 6)] ?? "");
      else if (type === 0x203) put(row, column, numberText(view.getFloat64(next - data.length + 6, true), format));
      else if (type === 0x27e) put(row, column, numberText(packed(u32(data, 6)), format));
      else if (type === 0xbd) for (let i = 0; 4 + 6 * i + 6 <= data.length - 2; i++) put(row, column + i, numberText(packed(u32(data, 6 + 6 * i)), u16(data, 4 + 6 * i)));
      else if (type === 0x204 || type === 0xd6) put(row, column, longString(data, 6));
      else if (type === 0x205) put(row, column, data[7] ? ERRORS[data[6]] ?? "" : data[6] ? "TRUE" : "FALSE");
      else if (type === 0x06) {
        // A formula's last result: a number, or (its last two bytes 0xffff) a text in the next record, a boolean or an error.
        if (u16(data, 12) !== 0xffff) put(row, column, numberText(view.getFloat64(next - data.length + 6, true), format));
        else if (data[6] === 0) formula = [row, column];
        else if (data[6] === 1) put(row, column, data[8] ? "TRUE" : "FALSE");
        else if (data[6] === 2) put(row, column, ERRORS[data[8]] ?? "");
      } else if (type === 0x207 && formula) { put(formula[0], formula[1], longString(data, 0)); formula = null; }
    }
    while (rows.length && rows[rows.length - 1].every((text) => text === "")) rows.pop();
    return { name, hidden, rows };
  });
}
