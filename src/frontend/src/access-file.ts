// Round LM-C370: Microsoft Access databases (.accdb, .mdb).
//
// Workshops, clinics, clubs and whole departments keep their orders in Access, and were told to export the table with the log
// as CSV: which one that is, and what the numbers in it stand for, only the database knows. Its tables are read here in the
// browser and open as those of a SQLite database do (sqlite-tables.ts): an id is shown as the name it stands for, by the
// relationships drawn in Access or by the columns' names.
//
// The file is pages of 4 KB (2 KB in Access 97): a table's definition on pages of type 2, its rows on pages of type 1, which
// of these are its own in a bitmap. The layout is the one the mdbtools project has written down; files of every version made
// with Jackcess come out as mdbtools and Jackcess read them.
import type { DatabaseTable, SqliteColumn, TableSource } from "./sqlite-tables";

const DAMAGED = "this Access database is damaged or was still being written when it was copied. Close it in Access (“Compact and Repair Database” puts most of them right), copy the file again and open the copy.";
const PASSWORD = "this Access database is protected by a password. Open it in Access, take the password off under File, Info, “Decrypt Database”, and open that copy, or export the table with the log as Excel.";

/** Whether a file begins as Access writes it, whatever its name says. */
export const isAccessHead = (bytes: Uint8Array): boolean => bytes[0] === 0 && bytes[1] === 1 && /^Standard (?:Jet|ACE) DB/.test(latin(bytes, 4, 20));
const latin = (bytes: Uint8Array, from: number, to: number): string => { let text = ""; for (let at = from; at < Math.min(to, bytes.length); at++) text += String.fromCharCode(bytes[at]); return text; };

interface AccessColumn extends SqliteColumn { kind: number; /** The bit of the row that says whether there is a value. */ bit: number; fixed: boolean; /** Where a value of fixed length stands, or which of the others this is. */ place: number; size: number; scale: number; link: boolean; }
interface AccessTable extends DatabaseTable { columns: AccessColumn[]; page: number; varying: number; pages: number[]; }
/** Kinds of columns, as the file numbers them. */
const YES_NO = 1, BYTE = 2, INTEGER = 3, LONG = 4, CURRENCY = 5, SINGLE = 6, DOUBLE = 7, DATE = 8, TEXT = 10, MEMO = 12, GUID = 15, NUMERIC = 16, BIG = 19, DATE2 = 20;
const TYPES: Record<number, string> = { [YES_NO]: "boolean", [BYTE]: "integer", [INTEGER]: "integer", [LONG]: "integer", [CURRENCY]: "numeric", [SINGLE]: "real", [DOUBLE]: "real", [DATE]: "datetime", [TEXT]: "text", [MEMO]: "text", [GUID]: "text", [NUMERIC]: "numeric", [BIG]: "integer", [DATE2]: "datetime" };

/** RC4, which older versions "encode" a database with: the key stands in the file. */
function uncoded(source: Uint8Array, key: Uint8Array): Uint8Array {
  const state = new Uint8Array(256).map((_, at) => at), out = new Uint8Array(source.length);
  for (let i = 0, j = 0; i < 256; i++) { j = (j + state[i] + key[i % key.length]) & 255; const held = state[i]; state[i] = state[j]; state[j] = held; }
  for (let at = 0, i = 0, j = 0; at < source.length; at++) {
    i = (i + 1) & 255; j = (j + state[i]) & 255;
    const held = state[i]; state[i] = state[j]; state[j] = held;
    out[at] = source[at] ^ state[(state[i] + state[j]) & 255];
  }
  return out;
}

const two = (value: number) => String(value).padStart(2, "0");
/** A day number of Access and the time of day behind its point; before 1900 the time counts on from the day all the same. */
function accessDate(value: number): { day: string; time: string; zero: boolean } | null {
  if (!Number.isFinite(value) || Math.abs(value) > 3_000_000) return null;
  let day = Math.trunc(value), ms = Math.round(Math.abs(value - day) * 86_400_000);
  // Kept as a fraction of a day, a second is a little off.
  if (ms % 1000 <= 1 || ms % 1000 >= 999) ms = Math.round(ms / 1000) * 1000;
  if (ms >= 86_400_000) { ms -= 86_400_000; day++; }
  return { ...written(day - 25_569, ms, 3), zero: day === 0 };
}
/** The day so many days after 1 January 1970, and a time of day. */
function written(days: number, ms: number, digits: number): { day: string; time: string } {
  const date = new Date(days * 86_400_000), part = String(ms % 1000).padStart(digits, "0"), seconds = Math.floor(ms / 1000);
  return { day: `${String(date.getUTCFullYear()).padStart(4, "0")}-${two(date.getUTCMonth() + 1)}-${two(date.getUTCDate())}`, time: `${two(Math.floor(seconds / 3600))}:${two(Math.floor(seconds / 60) % 60)}:${two(seconds % 60)}${ms % 1000 ? `.${part}` : ""}` };
}
/** So many ten-thousandths, or whatever part `scale` digits are, as a number without zeros at its end. */
function decimal(value: bigint, scale: number): string {
  const digits = (value < 0n ? -value : value).toString().padStart(scale + 1, "0"), part = scale ? digits.slice(-scale).replace(/0+$/, "") : "";
  return `${value < 0n ? "-" : ""}${scale ? digits.slice(0, -scale) : digits}${part ? `.${part}` : ""}`;
}
/** A number of four bytes in the few digits it was typed with: 12.3, not 12.300000190734863. */
export function singleText(value: number): string {
  for (let digits = 6; digits < 9; digits++) { const short = Number(value.toPrecision(digits)); if (Math.fround(short) === value) return String(short); }
  return String(value);
}

export class AccessFile implements TableSource {
  readonly tables: AccessTable[] = [];
  /** Names of its queries, which only Access can work out. */
  readonly views: string[] = [];
  /** Other databases its tables are only links to: half of all Access programs are one file with the forms and one with the data. */
  readonly linked: Array<{ name: string; file: string }> = [];
  private readonly size: number;
  /** Access 97: smaller pages, letters of one byte. */
  private readonly old: boolean;
  private readonly key: Uint8Array | null;
  private readonly letters: TextDecoder;
  private readonly held = new Map<number, DataView>();

  constructor(private readonly bytes: Uint8Array) {
    if (!isAccessHead(bytes)) throw new Error(DAMAGED);
    this.old = bytes[0x14] === 0;
    this.size = this.old ? 2048 : 4096;
    if (bytes.length < this.size * 3) throw new Error(DAMAGED);
    const head = bytes.slice(0, this.size);
    head.set(uncoded(head.subarray(0x18, 0x18 + (this.old ? 126 : 128)), Uint8Array.of(0xc7, 0xda, 0x39, 0x6b)), 0x18);
    const view = new DataView(head.buffer), key = head.slice(0x3e, 0x42);
    this.key = key.some((byte) => byte) ? key : null;
    // From Access 2007 on a password encrypts the whole file; before, it only stands at its door.
    if (bytes[0x14] > 1 ? this.key : this.locked(head, view)) throw new Error(PASSWORD);
    const page = this.old ? view.getUint16(0x3c, true) : 0;
    this.letters = this.old ? oldLetters(page) : new TextDecoder("utf-16le");
    const objects = this.definition("MSysObjects", 2), named = objects.columns.filter((column) => column.stored), at = (name: string) => named.findIndex((column) => column.name === name);
    const [id, name, type, flags, database, foreign] = ["Id", "Name", "Type", "Flags", "Database", "ForeignName"].map(at);
    if (id < 0 || name < 0 || type < 0) throw new Error(DAMAGED);
    const own: Array<{ name: string; page: number }> = [];
    for (const row of this.rows(objects)) {
      const kind = Number(row[type]), hidden = (Number(row[flags] || 0) & 0x80000002) !== 0 || /^(?:MSys|~|f_[0-9A-F]{32}_)/i.test(row[name]);
      if (hidden) { if (kind === 1 && row[name] === "MSysRelationships") own.push({ name: row[name], page: Number(row[id]) & 0xffffff }); continue; }
      if (kind === 1) own.push({ name: row[name], page: Number(row[id]) & 0xffffff });
      else if (kind === 5) this.views.push(row[name]);
      else if (kind === 6 || kind === 4) this.linked.push({ name: row[foreign] || row[name], file: row[database] ?? "" });
    }
    const relations = own.find((table) => table.name === "MSysRelationships");
    for (const table of own) if (table !== relations) this.tables.push(this.definition(table.name, table.page));
    if (relations) this.relate(this.definition(relations.name, relations.page));
  }

  /** Whether the database has a password: it stands in the file, mixed with the day it was made. */
  private locked(head: Uint8Array, view: DataView): boolean {
    const word = head.slice(0x42, 0x42 + (this.old ? 20 : 40));
    if (!this.old) { const mask = new DataView(new ArrayBuffer(4)); mask.setInt32(0, Math.floor(view.getFloat64(0x72, true)), true); word.forEach((byte, at) => { word[at] = byte ^ mask.getUint8(at % 4); }); }
    return word.some((byte) => byte);
  }

  private page(number: number): DataView {
    const held = this.held.get(number);
    if (held) return held;
    const from = number * this.size;
    if (number < 1 || from + this.size > this.bytes.length) throw new Error(DAMAGED);
    let page = this.bytes.subarray(from, from + this.size);
    if (this.key) { const key = this.key.slice(), by = new DataView(key.buffer); by.setUint32(0, by.getUint32(0, true) ^ number, true); page = uncoded(page, key); }
    const view = new DataView(page.buffer, page.byteOffset, page.length);
    if (this.held.size > 32) this.held.clear();
    this.held.set(number, view);
    return view;
  }

  /** A row by its place: the page, and its number there in the last byte. */
  private at(place: number): Uint8Array {
    const page = this.page(place >>> 8), found = this.span(page, place & 255);
    return new Uint8Array(page.buffer, page.byteOffset + found.from, found.to - found.from);
  }
  /** Where a row of a page begins and ends; rows are written from the page's end on. */
  private span(page: DataView, row: number): { from: number; to: number; flags: number } {
    const list = this.old ? 8 : 12;
    if (row >= page.getUint16(list, true)) throw new Error(DAMAGED);
    const own = page.getUint16(list + 2 + row * 2, true), to = row ? page.getUint16(list + row * 2, true) & 0x1fff : this.size, from = own & 0x1fff;
    if (from > to || to > this.size) throw new Error(DAMAGED);
    return { from, to, flags: own };
  }

  private text(bytes: Uint8Array): string {
    if (this.old || bytes.length < 2 || bytes[0] !== 0xff || bytes[1] !== 0xfe) return this.letters.decode(bytes);
    // Plain letters are kept in one byte each; a zero changes over to two and back.
    let text = "", short = true;
    for (let at = 2; at < bytes.length;) {
      if (bytes[at] === 0) { short = !short; at++; continue; }
      if (short) text += String.fromCharCode(bytes[at++]);
      else { if (at + 1 < bytes.length) text += String.fromCharCode(bytes[at] | bytes[at + 1] << 8); at += 2; }
    }
    return text;
  }

  private definition(name: string, first: number): AccessTable {
    const pages: Uint8Array[] = [];
    for (let next = first; next; ) {
      const page = this.page(next);
      if (page.getUint8(0) !== 2 || pages.length > 500) throw new Error(DAMAGED);
      pages.push(new Uint8Array(page.buffer, page.byteOffset + (pages.length ? 8 : 0), this.size - (pages.length ? 8 : 0)));
      next = page.getUint32(4, true);
    }
    const bytes = new Uint8Array(pages.reduce((sum, page) => sum + page.length, 0));
    let filled = 0;
    for (const page of pages) { bytes.set(page, filled); filled += page.length; }
    const view = new DataView(bytes.buffer), old = this.old;
    const count = view.getUint16(old ? 25 : 45, true), varying = view.getUint16(old ? 23 : 43, true), logical = view.getInt32(old ? 27 : 47, true), real = view.getInt32(old ? 31 : 51, true);
    const width = old ? 18 : 25, start = (old ? 43 : 63) + real * (old ? 8 : 12), columns: Array<AccessColumn & { order: number }> = [];
    let at = start + count * width;
    for (let index = 0; index < count; index++) {
      const from = start + index * width, length = old ? view.getUint8(at) : view.getUint16(at, true), kind = view.getUint8(from), flags = view.getUint8(from + (old ? 13 : 15));
      at += old ? 1 : 2;
      const called = this.text(bytes.subarray(at, at + length)), fixed = (flags & 1) !== 0;
      at += length;
      columns.push({ name: called, type: TYPES[kind] ?? "", primaryKey: 0, fallback: "", stored: kind in TYPES, kind, fixed, order: view.getUint16(from + (old ? 5 : 9), true),
        bit: view.getUint16(from + (old ? 1 : 5), true), place: view.getUint16(from + (fixed ? old ? 14 : 21 : old ? 3 : 7), true), size: view.getUint16(from + (old ? 16 : 23), true), scale: view.getUint8(from + 12), link: kind === MEMO && (flags & 0x80) !== 0 });
    }
    // The key: an index has up to ten columns; which index is the key stands in the list behind them.
    const indexes = at, wide = old ? 39 : 52, listed = indexes + real * wide, each = old ? 20 : 28;
    for (let index = 0; index < logical && listed + (index + 1) * each <= bytes.length; index++) {
      const from = listed + index * each;
      if (view.getUint8(from + (old ? 19 : 23)) !== 1) continue;
      const of = indexes + view.getUint32(from + (old ? 4 : 8), true) * wide + (old ? 0 : 4);
      for (let place = 0; place < 10 && of + place * 3 + 2 < bytes.length; place++) {
        const number = view.getUint16(of + place * 3, true), column = number === 0xffff ? undefined : columns.find((one) => one.bit === number);
        if (column) column.primaryKey = place + 1;
      }
    }
    // As they stand in Access from left to right.
    columns.sort((a, b) => a.order - b.order);
    return { name, columns, page: first, varying, pages: this.pagesOf(this.at(view.getUint32(old ? 35 : 55, true))) };
  }

  /** The pages a bitmap names: one that fits a row, or pages of them. */
  private pagesOf(map: Uint8Array): number[] {
    const pages: number[] = [], view = new DataView(map.buffer, map.byteOffset, map.length);
    const add = (bits: Uint8Array, first: number) => bits.forEach((byte, at) => { for (let bit = 0; byte; bit++, byte >>= 1) if (byte & 1) pages.push(first + at * 8 + bit); });
    if (map[0] === 0) add(map.subarray(5), view.getUint32(1, true));
    else for (let index = 0; 5 + index * 4 <= map.length; index++) {
      const number = view.getUint32(1 + index * 4, true);
      if (!number) continue;
      const page = this.page(number);
      add(new Uint8Array(page.buffer, page.byteOffset + 4, this.size - 4), index * (this.size - 4) * 8);
    }
    return pages.filter((page) => (page + 1) * this.size <= this.bytes.length);
  }

  /** The rows of a table as they stand in the file. */
  private *records(table: AccessTable): Generator<Uint8Array> {
    for (const number of table.pages) {
      const page = this.page(number);
      // A page given up by the table, or not yet written to.
      if (page.getUint8(0) !== 1 || page.getUint32(4, true) !== table.page) continue;
      const rows = page.getUint16(this.old ? 8 : 12, true);
      for (let row = 0; row < rows; row++) {
        const { from, to, flags } = this.span(page, row);
        if (flags & 0x8000) continue;
        const bytes = new Uint8Array(page.buffer, page.byteOffset + from, to - from);
        // One that outgrew its page has left where it went.
        yield flags & 0x4000 ? this.at(new DataView(bytes.buffer, bytes.byteOffset, 4).getUint32(0, true)) : bytes;
      }
    }
  }

  count(table: DatabaseTable): number {
    let rows = 0;
    for (const _ of this.records(table as AccessTable)) rows++;
    return rows;
  }

  private readonly dated = new Map<DatabaseTable, Set<AccessColumn>>();
  /** The columns of dates in which some have a time of day: the others there are midnight, elsewhere they are days. */
  private timed(table: AccessTable): Set<AccessColumn> {
    let found = this.dated.get(table);
    if (found) return found;
    this.dated.set(table, found = new Set());
    const open = new Set(table.columns.filter((column) => column.kind === DATE && column.fixed));
    if (open.size) for (const row of this.records(table)) {
      const view = new DataView(row.buffer, row.byteOffset, row.length), head = this.old ? 1 : 2;
      for (const column of open) {
        const at = head + column.place;
        if (!this.has(row, column) || at + 8 > row.length) continue;
        const value = view.getFloat64(at, true);
        if (Math.trunc(value) !== 0 && !Number.isInteger(value)) { found.add(column); open.delete(column); }
      }
      if (!open.size) break;
    }
    return found;
  }

  private has(row: Uint8Array, column: AccessColumn): boolean {
    const count = this.old ? row[0] : row[0] | row[1] << 8;
    return column.bit < count && (row[row.length - ((count + 7) >> 3) + (column.bit >> 3)] & 1 << (column.bit & 7)) !== 0;
  }

  *rows(table: DatabaseTable): Generator<string[]> {
    const own = table as AccessTable, columns = own.columns.filter((column) => column.stored), timed = this.timed(own), head = this.old ? 1 : 2;
    for (const row of this.records(own)) {
      if (row.length < head + 1) throw new Error(DAMAGED);
      const view = new DataView(row.buffer, row.byteOffset, row.length), ends = own.varying ? this.ends(row, view) : [];
      yield columns.map((column) => {
        const has = this.has(row, column);
        if (column.kind === YES_NO) return has ? "Yes" : "No";
        if (!has) return "";
        const from = column.fixed ? head + column.place : ends[column.place], to = column.fixed ? from + column.size : ends[column.place + 1];
        // A column added after the row was written.
        if (from === undefined || to === undefined) return "";
        if (to < from || to > row.length) throw new Error(DAMAGED);
        return this.value(column, row.subarray(from, to), timed.has(column));
      });
    }
  }

  /** Where the values of no fixed length begin, and the last one ends. */
  private ends(row: Uint8Array, view: DataView): number[] {
    const mask = ((this.old ? row[0] : view.getUint16(0, true)) + 7) >> 3, last = row.length - 1 - mask, ends: number[] = [];
    if (!this.old) { const count = view.getUint16(last - 1, true); for (let index = 0; index <= count && last - 3 - index * 2 >= 0; index++) ends.push(view.getUint16(last - 3 - index * 2, true)); return ends; }
    // One byte each, and before them from which value on 256 is to be added.
    const count = row[last];
    let jumps = Math.floor((row.length - 1) / 256);
    const list = last - jumps - 1;
    if ((list - count) / 256 < jumps) jumps--;
    for (let index = 0, used = 0; index <= count && list - index >= 0; index++) {
      while (used < jumps && index === row[last - 1 - used]) used++;
      ends.push(row[list - index] + used * 256);
    }
    return ends;
  }

  private value(column: AccessColumn, bytes: Uint8Array, timed: boolean): string {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.length);
    switch (column.kind) {
      case BYTE: return String(view.getUint8(0));
      case INTEGER: return String(view.getInt16(0, true));
      case LONG: return String(view.getInt32(0, true));
      case BIG: return String(view.getBigInt64(0, true));
      case CURRENCY: return decimal(view.getBigInt64(0, true), 4);
      case SINGLE: return singleText(view.getFloat32(0, true));
      case DOUBLE: return String(view.getFloat64(0, true));
      case NUMERIC: { let value = 0n; for (let at = 1; at < 17; at += 4) value = value << 32n | BigInt(view.getUint32(at, true)); return decimal(bytes[0] & 0x80 ? -value : value, column.scale); }
      case DATE: { const date = accessDate(view.getFloat64(0, true)); return !date ? "" : date.zero ? date.time : timed ? `${date.day} ${date.time}` : date.day; }
      case DATE2: {
        // "Date/Time Extended": days since the year 1, seconds and tenths of microseconds, written as letters.
        const [, days, seconds, part] = /^(\d+):(\d{12})(\d{7})/.exec(latin(bytes, 0, bytes.length)) ?? [];
        if (days === undefined) return "";
        const { day, time } = written(Number(days) - 719_162, Number(seconds) * 1000, 3);
        return `${day} ${time}${/[1-9]/.test(part) ? `.${part.replace(/0+$/, "")}` : ""}`;
      }
      case GUID: { const hex = [3, 2, 1, 0, 5, 4, 7, 6, 8, 9, 10, 11, 12, 13, 14, 15].map((at) => bytes[at].toString(16).padStart(2, "0")).join(""); return hex.replace(/^(.{8})(.{4})(.{4})(.{4})/, "$1-$2-$3-$4-"); }
      case MEMO: { const text = this.long(bytes, view); return column.link ? linkText(text) : text; }
      default: return this.text(bytes);
    }
  }

  /** A long text: in the row, in another one, or in several, each of which names the next. */
  private long(bytes: Uint8Array, view: DataView): string {
    if (bytes.length < 12) return "";
    const length = view.getUint32(0, true) & 0x3fffffff, where = bytes[3] & 0xc0;
    if (where === 0x80) return this.text(bytes.subarray(12, 12 + length));
    let next = view.getUint32(4, true);
    if (where === 0x40) return this.text(this.at(next).subarray(0, length));
    const parts = new Uint8Array(length);
    for (let filled = 0; next && filled < length;) {
      const part = this.at(next);
      if (part.length <= 4) throw new Error(DAMAGED);
      next = new DataView(part.buffer, part.byteOffset, 4).getUint32(0, true);
      const rest = part.subarray(4, 4 + length - filled);
      parts.set(rest, filled);
      filled += rest.length;
    }
    return this.text(parts);
  }

  /** What refers to what, as drawn under “Relationships” or made by the lookup wizard. */
  private relate(relations: AccessTable): void {
    const names = relations.columns.filter((column) => column.stored).map((column) => column.name.toLowerCase()), [table, column, to, key, columns] = ["szobject", "szcolumn", "szreferencedobject", "szreferencedcolumn", "ccolumn"].map((name) => names.indexOf(name));
    if ([table, column, to, key].some((at) => at < 0)) return;
    for (const row of this.rows(relations)) {
      if (columns >= 0 && Number(row[columns]) > 1) continue;
      const own = this.tables.find((one) => one.name.toLowerCase() === row[table].toLowerCase())?.columns.find((one) => one.name.toLowerCase() === row[column].toLowerCase());
      if (own) own.references = { table: row[to], column: row[key] };
    }
  }
}

/** A hyperlink is kept as "text shown#address#place in it#". */
const linkText = (text: string): string => { const [shown, address] = text.split("#"); return shown || address || ""; };
const oldLetters = (page: number): TextDecoder => { try { return new TextDecoder(page === 932 ? "shift_jis" : page === 936 ? "gbk" : page === 949 ? "euc-kr" : page === 950 ? "big5" : `windows-${page || 1252}`); } catch { return new TextDecoder("windows-1252"); } };
