// Round MV: the cells of a big worksheet. A sheet was inflated into one text
// and taken apart with regular expressions in one go: half a million rows held
// the page for seven seconds, and the text of a sheet at Excel's own limit
// (1,048,576 rows) is longer than a browser's longest string, so a full sheet
// "had no header row and data". The rows are now read from the bytes as they
// are inflated, a few thousand at a time, with turns for the page in between.

import { LookTally, type CellLook } from "./row-looks";
import { turnTaker } from "./slices";

/** What a cell's number stands for by its format: a day (with a time or not), a time of day, an amount of time ("[h]:mm"), or false for a number. */
export type NumberShown = "date" | "clock" | "elapsed" | false;

const ENTITY: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };
export function xmlText(text: string): string {
  return text.replace(/&(#x[0-9a-f]+|#\d+|amp|lt|gt|quot|apos);/gi, (whole, name: string) => {
    if (name[0] !== "#") return ENTITY[name.toLowerCase()] ?? whole;
    const code = name[1] === "x" || name[1] === "X" ? parseInt(name.slice(2), 16) : parseInt(name.slice(1), 10);
    return Number.isFinite(code) ? String.fromCodePoint(code) : whole;
  });
}

const LT = 0x3c, GT = 0x3e, SLASH = 0x2f, COLON = 0x3a, AMP = 0x26, QUOTE = 0x22, APOSTROPHE = 0x27, EQUALS = 0x3d;
const isBlank = (byte: number) => byte === 0x20 || byte === 0x0a || byte === 0x0d || byte === 0x09;
/** An element's name (without its prefix: some programs write "x:row") as a number, the last four letters of it. */
const nameCode = (name: string) => [...name].reduce((code, letter) => ((code << 8) | letter.charCodeAt(0)) >>> 0, 0);
const ROW = nameCode("row"), CELL = nameCode("c"), VALUE = nameCode("v"), TEXT = nameCode("t"), PHONETIC = nameCode("rPh"), ITEM = nameCode("si"), DATA = nameCode("sheetData");
const decoder = new TextDecoder();

/** The text of some bytes: a string of its own, not a view that keeps the whole sheet. */
function bytesText(bytes: Uint8Array, from: number, to: number): string {
  if (to - from > 12) { const text = decoder.decode(bytes.subarray(from, to)); return text.includes("&") ? xmlText(text) : text; }
  let text = "";
  for (let at = from; at < to; at++) {
    const byte = bytes[at];
    if (byte >= 0x80 || byte === AMP) return xmlText(decoder.decode(bytes.subarray(from, to)));
    text += String.fromCharCode(byte);
  }
  return text;
}

/** The elements of a sheet or string part, a piece of bytes at a time: `opened` and `closed` for each tag, with where it lies. */
abstract class ElementReader {
  protected bytes = new Uint8Array(1 << 18);
  private held = 0;
  /** Bytes held before they are read; doubled where they hold no whole element. */
  private enough = 1 << 17;

  /** The name of the elements read whole: a piece of bytes is read up to the last one that ends in it. */
  protected constructor(private readonly unit: number) {}

  push(piece: Uint8Array): void {
    if (this.held + piece.length > this.bytes.length) {
      const larger = new Uint8Array(Math.max(this.bytes.length * 2, this.held + piece.length));
      larger.set(this.bytes.subarray(0, this.held));
      this.bytes = larger;
    }
    this.bytes.set(piece, this.held);
    this.held += piece.length;
    if (this.held >= this.enough) this.readTo(this.lastEnd());
  }

  protected finish(): void { this.readTo(this.held); }

  /** Behind the last closing tag of a unit held, 0 for none. */
  private lastEnd(): number {
    const { bytes } = this;
    for (let at = this.held - 1; at > 0; at--) {
      if (bytes[at] !== GT) continue;
      const open = bytes.lastIndexOf(LT, at);
      if (open >= 0 && bytes[open + 1] === SLASH && this.nameAt(open + 2) === this.unit) return at + 1;
      at = Math.max(open, 1);
    }
    return 0;
  }

  /** The code of the name that starts here, its prefix left off. */
  protected nameAt(at: number): number {
    const { bytes, held } = this;
    let code = 0;
    for (; at < held; at++) {
      const byte = bytes[at];
      if (byte === GT || byte === SLASH || isBlank(byte)) break;
      code = byte === COLON ? 0 : ((code << 8) | byte) >>> 0;
    }
    return code;
  }

  private readTo(stop: number): void {
    const { bytes } = this;
    if (stop === 0) { this.enough = this.held * 2; return; }
    for (let at = bytes.indexOf(LT); at >= 0 && at < stop;) {
      let end = at + 1;
      // A ">" inside an attribute's value ends no tag; a comment ("<!-- it's -->") has no such values.
      if (bytes[end] === 0x21) while (end < stop && bytes[end] !== GT) end++;
      else for (let quote = 0; end < stop; end++) {
        const byte = bytes[end];
        if (quote) { if (byte === quote) quote = 0; } else if (byte === GT) break; else if (byte === QUOTE || byte === APOSTROPHE) quote = byte;
      }
      let next = end + 1;
      while (next < stop && bytes[next] !== LT) next++;
      if (bytes[at + 1] === SLASH) this.closed(this.nameAt(at + 2));
      else this.opened(this.nameAt(at + 1), at, end, bytes[end - 1] === SLASH, end + 1, next);
      at = next;
    }
    bytes.copyWithin(0, stop, this.held);
    this.held -= stop;
    this.enough = Math.max(1 << 17, this.held * 2);
  }

  /** A tag from `at` to its ">" at `end`, whether it closes itself, and the text behind it. */
  protected abstract opened(name: number, at: number, end: number, empty: boolean, from: number, to: number): void;
  protected abstract closed(name: number): void;
}

/** The rows of a worksheet. */
export class SheetReader extends ElementReader {
  private readonly rows: string[][] = [];
  private row: string[] | null = null;
  /** Behind the rows: what else a sheet holds (rules, drawings) may name rows of its own. */
  private done = false;
  private next = 0;
  private inCell = false;
  private index = 0;
  private style = 0;
  private type = "n";
  private value: string | undefined;
  private phonetic = false;
  private inline = "";
  private readonly shape = new LookTally();

  constructor(private readonly shared: readonly string[], private readonly dates: readonly NumberShown[], private readonly shownNumber: (serial: number, shown: Exclude<NumberShown, false>) => string, private readonly looks: readonly (CellLook | null)[] | null = null) { super(ROW); }

  /** Every row, those without a value at the end left out. */
  end(): string[][] {
    this.finish();
    const { rows } = this;
    while (rows.length && rows[rows.length - 1].every((text) => text === "")) rows.pop();
    return rows;
  }

  protected opened(name: number, at: number, end: number, empty: boolean, from: number, to: number): void {
    if (this.inCell) {
      if (name === VALUE) { if (!empty && this.value === undefined) this.value = this.valueText(from, to); }
      else if (name === TEXT) { if (!empty && !this.phonetic && this.type === "inlineStr") this.inline += bytesText(this.bytes, from, to); }
      else if (name === PHONETIC) this.phonetic = !empty;
    } else if (name === CELL && this.row) {
      this.cellTag(at, end);
      this.next = this.index + 1;
      if (empty) this.keep(""); else this.inCell = true;
    } else if (name === ROW && !this.done) {
      this.row = [];
      this.rows.push(this.row);
      this.next = 0;
      this.shape.begin(this.hiddenRow(at, end));
      if (empty) this.row = null;
    }
  }

  protected closed(name: number): void {
    if (name === CELL && this.inCell) { this.inCell = false; this.keep(this.type === "inlineStr" ? this.inline : this.value ?? ""); }
    else if (name === ROW) { if (this.row) this.shape.keep(this.row); this.row = null; }
    else if (name === DATA) this.done = true;
    else if (name === PHONETIC) this.phonetic = false;
  }

  private keep(text: string): void {
    const row = this.row!;
    while (row.length < this.index) row.push("");
    row[this.index] = text;
    if (text !== "") this.shape.cell(this.looks?.[this.style]);
  }

  /** Whether a row's tag says hidden="1", as a filter left on in the workbook leaves it. */
  private hiddenRow(at: number, end: number): boolean {
    const { bytes } = this;
    for (at += 4; at + 8 < end; at++) if (bytes[at] === 0x68 && isBlank(bytes[at - 1]) && bytes[at + 1] === 0x69 && bytes[at + 5] === 0x6e && bytes[at + 6] === EQUALS) return bytes[at + 8] === 0x31 || bytes[at + 8] === 0x74; // hidden="1" or "true"
    return false;
  }

  /** Where the cell stands (its reference "AB12", or behind the last one), its style and its type. */
  private cellTag(at: number, end: number): void {
    const { bytes } = this;
    this.index = this.next; this.style = 0; this.type = "n"; this.value = undefined; this.inline = ""; this.phonetic = false;
    while (at < end && !isBlank(bytes[at])) at++;
    while (at < end) {
      while (at < end && isBlank(bytes[at])) at++;
      const name = at;
      while (at < end && bytes[at] !== EQUALS) at++;
      let from = at + 1;
      while (from < end && isBlank(bytes[from])) from++;
      const quote = bytes[from++];
      let to = from;
      while (to < end && bytes[to] !== quote) to++;
      if (at - name === 1 && to < end) {
        if (bytes[name] === 0x72) { // r
          let index = 0;
          for (let letter = from; letter < to; letter++) { const code = bytes[letter] & 0xdf; if (code < 65 || code > 90) break; index = index * 26 + code - 64; }
          this.index = index > 0 ? index - 1 : this.next;
        } else if (bytes[name] === 0x73) { let style = 0; for (let digit = from; digit < to; digit++) style = style * 10 + bytes[digit] - 48; this.style = style; } // s
        else if (bytes[name] === 0x74) this.type = bytesText(bytes, from, to); // t
      }
      at = to + 1;
    }
  }

  private valueText(from: number, to: number): string {
    const { bytes, type } = this;
    if (type === "s") {
      let index = 0;
      for (let at = from; at < to; at++) { const digit = bytes[at] - 48; if (digit < 0 || digit > 9) { index = Number(bytesText(bytes, from, to)); break; } index = index * 10 + digit; }
      return this.shared[index] ?? "";
    }
    const text = bytesText(bytes, from, to);
    if (type === "b") return text === "1" ? "TRUE" : text === "0" ? "FALSE" : "";
    if (type !== "n" || text === "") return text;
    const shown = this.dates[this.style];
    if (!shown) return asShown(text);
    const number = Number(text);
    return Number.isFinite(number) ? this.shownNumber(number, shown) : text;
  }
}

/** Round LM-C176: Excel keeps 17 digits of a number and shows 15: "9.1038599999999992" is 9.10386 to whoever made the sheet. Ids and numbers in powers of ten stay as they are. */
export function asShown(text: string): string {
  if (text.length <= 16 || !/^-?\d+\.\d+$/.test(text)) return text;
  const shown = String(Number(Number(text).toPrecision(15)));
  return shown.includes("e") ? text : shown;
}

/** The texts a workbook's cells point to: every run of an item, without phonetic hints. */
export class SharedStringReader extends ElementReader {
  private readonly texts: string[] = [];
  private text = "";
  private phonetic = false;

  constructor() { super(ITEM); }

  end(): string[] { this.finish(); return this.texts; }

  protected opened(name: number, _at: number, _end: number, empty: boolean, from: number, to: number): void {
    if (name === ITEM) { if (empty) this.texts.push(""); this.text = ""; this.phonetic = false; }
    else if (name === TEXT) { if (!empty && !this.phonetic) this.text += bytesText(this.bytes, from, to); }
    else if (name === PHONETIC) this.phonetic = !empty;
  }

  protected closed(name: number): void {
    if (name === ITEM) this.texts.push(this.text);
    else if (name === PHONETIC) this.phonetic = false;
  }
}

/** Bytes read at a time: a stored (not compressed) sheet comes in larger pieces. */
const PIECE = 1 << 17;

/** Reads a part's bytes to their end, with turns for the page. */
export async function readThrough(stream: ReadableStream<Uint8Array>, reader: { push(piece: Uint8Array): void }, signal?: AbortSignal): Promise<void> {
  const source = stream.getReader(), turn = turnTaker(signal);
  try {
    for (;;) {
      const { done, value } = await source.read();
      signal?.throwIfAborted();
      if (done) return;
      for (let at = 0; at < value.length; at += PIECE) {
        reader.push(value.subarray(at, at + PIECE));
        await turn();
      }
    }
  } finally {
    source.cancel().catch(() => undefined);
  }
}
