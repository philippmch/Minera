// Round LM-C370: dBase's and FoxPro's tables (.dbf), which older programs of shops, workshops and warehouses still keep their orders in.
import { type DataColumn, type DataTable, clockText, dayText, looseText } from "./data-tables";
import { pieceDecoder } from "./text-encoding";

const DAMAGED = "this dBase table is damaged or ends in the middle. Copy it again while its program is closed, and open the copy.";
/** The letters, as the program that wrote it numbers them. */
const LETTERS: Record<number, string> = { 0x01: "ibm850", 0x02: "ibm850", 0x03: "windows-1252", 0x04: "macintosh", 0x57: "windows-1252", 0x58: "windows-1252", 0x59: "windows-1252", 0x64: "ibm852", 0x65: "ibm866", 0x26: "ibm866", 0x78: "big5", 0x79: "euc-kr", 0x7a: "gb18030", 0x7b: "shift_jis", 0x13: "shift_jis", 0x4d: "gb18030", 0x4e: "euc-kr", 0x4f: "big5", 0xc8: "windows-1250", 0xc9: "windows-1251", 0xca: "windows-1254", 0xcb: "windows-1253", 0x7d: "windows-1255", 0x7e: "windows-1256" };
const KINDS = new Set([0x02, 0x03, 0x04, 0x05, 0x30, 0x31, 0x32, 0x43, 0x63, 0x83, 0x8b, 0x8e, 0xcb, 0xe5, 0xf5, 0xfb]);

export const isDbaseHead = (bytes: Uint8Array): boolean => KINDS.has(bytes[0]) && bytes[2] >= 1 && bytes[2] <= 12 && bytes[3] >= 1 && bytes[3] <= 31;

/** `picked`: the letters chosen for the file. */
export function dbaseTable(bytes: Uint8Array, name: string, picked?: string): DataTable {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.length);
  if (bytes.length < 64 || !isDbaseHead(bytes)) throw new Error(DAMAGED);
  const start = view.getUint16(8, true), wide = view.getUint16(10, true), count = view.getUint32(4, true);
  // Its first bytes say how many rows follow: with fewer, it was cut short.
  if (!wide || start < 33 || start + count * wide > bytes.length) throw new Error(DAMAGED);
  const fields: Array<{ name: string; kind: string; at: number; size: number; bit: number; hidden: boolean }> = [];
  // Without a word of it in the file, what is no UTF-8 is read as the old letters of DOS.
  const named = picked ?? LETTERS[bytes[29]], other = (piece: Uint8Array) => pieceDecoder(named ?? "ibm850")(piece, true), decode = named ? other : looseText(other);
  const text = (from: number, size: number) => { const piece = bytes.subarray(from, from + size), end = piece.indexOf(0); return decode(end < 0 ? piece : piece.subarray(0, end)); };
  const fox = bytes[0] >= 0x30 && bytes[0] <= 0x32;
  let place = 1, bits = 0;
  for (let at = 32; at + 32 <= start && bytes[at] !== 0x0d; at += 32) {
    const kind = String.fromCharCode(bytes[at + 11]), long = kind === "C" ? bytes[at + 16] + bytes[at + 17] * 256 : bytes[at + 16], flags = fox ? bytes[at + 18] : 0;
    // Texts of Clipper and FoxPro may have more than 255 letters, the rest of the count where numbers keep their decimals.
    fields.push({ name: text(at, 11).trim(), kind, at: place, size: long, bit: flags & 2 ? bits++ : -1, hidden: kind === "0" });
    if (kind === "V" || kind === "Q") bits++;
    place += long;
  }
  const empty = fields.find((field) => field.hidden), rows: number[] = [];
  for (let row = 0; row < count; row++) { const from = start + row * wide; if (bytes[from] === 0x1a) break; if (bytes[from] !== 0x2a) rows.push(from); }
  const columns: DataColumn[] = [], skipped: string[] = [];
  for (const { name: called, kind, at, size, bit, hidden } of fields) {
    if (hidden) continue;
    const own = (read: (from: number) => string): void => { columns.push({ name: called, at: (row) => { const from = rows[row]; return bit >= 0 && empty && bytes[from + empty.at + (bit >> 3)] & 1 << (bit & 7) ? "" : read(from + at); } }); };
    switch (kind) {
      case "C": own((from) => text(from, size).trimEnd()); break;
      case "N": case "F": own((from) => { const value = text(from, size).trim(); return value.includes("*") ? "" : value.replace(/^(-?)\./, "$10.").replace(/(\.\d*?)0+$/, "$1").replace(/\.$/, ""); }); break;
      case "D": own((from) => { const [, year, month, day] = /^(\d{4})(\d\d)(\d\d)$/.exec(text(from, size)) ?? []; return year && month !== "00" ? `${year}-${month}-${day}` : ""; }); break;
      case "L": own((from) => { const value = String.fromCharCode(bytes[from]); return /[yt]/i.test(value) ? "Yes" : /[nf]/i.test(value) ? "No" : ""; }); break;
      case "I": case "+": own((from) => String(view.getInt32(from, true))); break;
      case "B": if (size === 8 && fox) own((from) => String(view.getFloat64(from, true))); else skipped.push(called); break;
      case "O": own((from) => String(view.getFloat64(from, true))); break;
      case "Y": own((from) => String(Number(view.getBigInt64(from, true)) / 10_000)); break;
      // A day counted from 4713 before our time, and milliseconds since midnight.
      case "T": case "@": own((from) => { const day = view.getInt32(from, true), ms = view.getInt32(from + 4, true); return day ? `${dayText(day - 2_440_588)} ${clockText(Math.round(ms / 1000))}` : ""; }); break;
      // Long texts are in a file of their own beside this one.
      default: skipped.push(called);
    }
  }
  return { name, rows: rows.length, columns, skipped };
}
