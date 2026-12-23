// Round LM-C122: the parts of a binary Excel workbook (.xlsb).
//
// People save their largest sheets as "Excel Binary Workbook", as it is half
// the size and opens faster, and were told to save them again as something
// else. Its parts hold the same cells as an .xlsx, written as records: a
// type, a length and that many bytes ([MS-XLSB]). They are read as they are
// inflated, as xlsx-cells.ts reads the XML ones.
import { colourName, INDEXED, LookTally, type CellLook } from "./row-looks";
import type { NumberShown } from "./xlsx-cells";

const decoder = new TextDecoder("utf-16le");

/** Records a piece of bytes at a time: `record` for each, with where its content lies. */
abstract class RecordReader {
  protected bytes = new Uint8Array(1 << 18);
  protected view = new DataView(this.bytes.buffer);
  private held = 0;

  push(piece: Uint8Array): void {
    if (this.held + piece.length > this.bytes.length) {
      const larger = new Uint8Array(Math.max(this.bytes.length * 2, this.held + piece.length));
      larger.set(this.bytes.subarray(0, this.held));
      this.bytes = larger;
      this.view = new DataView(larger.buffer);
    }
    this.bytes.set(piece, this.held);
    this.held += piece.length;
    const { bytes, held } = this;
    let at = 0;
    for (;;) {
      let next = at, type = 0, size = 0, whole = false;
      // The type takes one byte or two, the length up to four, seven bits in each.
      if (next < held) { type = bytes[next++]; if (type & 0x80) { if (next >= held) break; type = (type & 0x7f) | ((bytes[next++] & 0x7f) << 7); } }
      for (let shift = 0; shift < 28 && next < held; shift += 7) { const part = bytes[next++]; size |= (part & 0x7f) << shift; if (!(part & 0x80) || shift === 21) { whole = true; break; } }
      if (!whole || next + size > held) break;
      this.record(type, next, next + size);
      at = next + size;
    }
    bytes.copyWithin(0, at, held);
    this.held = held - at;
  }

  protected abstract record(type: number, from: number, to: number): void;

  /** A text as records hold it, its length in front, cut off at the record's end; `after` is where it ends. */
  protected text(from: number, to: number): string {
    const letters = from + 4 > to ? 0 : this.view.getUint32(from, true), end = Math.min(to, from + 4 + 2 * letters);
    // 0xFFFFFFFF stands for no text at all.
    if (letters === 0 || letters === 0xffffffff) { this.after = from + 4; return ""; }
    this.after = end;
    return decoder.decode(this.bytes.subarray(from + 4, end));
  }
  protected after = 0;
}

/** Record types read here, by the names the format gives them. */
const ROW_HEADER = 0, BLANK = 1, RK = 2, BOOL = 4, REAL = 5, TEXT = 6, SHARED = 7, FORMULA_TEXT = 8, FORMULA_NUMBER = 9, FORMULA_BOOL = 10, FORMULA_ERROR = 11, SHARED_ITEM = 19, FONT = 43, FORMAT = 44, FILL = 45, CELL_STYLE = 47, RICH_TEXT = 62;
/** Cells that stand right behind the one before and leave their column out: the same kinds, this much further on. */
const SHORT = 11, SHORT_FIRST = 12, SHORT_LAST = 18;
const DATA_END = 146, WORKBOOK_PROPERTIES = 153, SHEET = 156, STYLES_BEGIN = 617, STYLES_END = 618;

export interface BinarySheet { name: string; relation: string; hidden: boolean }
/** The workbook's sheets, and whether it counts its days from 1904. */
export class BinaryWorkbookReader extends RecordReader {
  readonly sheets: BinarySheet[] = [];
  date1904 = false;
  protected record(type: number, from: number, to: number): void {
    if (type === WORKBOOK_PROPERTIES) this.date1904 = (this.bytes[from] & 1) === 1;
    else if (type === SHEET) {
      const hidden = this.view.getUint32(from, true) !== 0;
      let relation = this.text(from + 8, to), name = this.text(this.after, to);
      // The first Excel to write these files put four bytes more in front.
      if (!/^\w+$/.test(relation)) { relation = this.text(from + 12, to); name = this.text(this.after, to); }
      this.sheets.push({ name, relation, hidden });
    }
  }
}

/** The texts the cells point to. */
export class BinaryStringReader extends RecordReader {
  readonly texts: string[] = [];
  protected record(type: number, from: number, to: number): void { if (type === SHARED_ITEM) this.texts.push(this.text(from + 1, to)); }
}

/** How each cell style shows a number, and how it looks (null where none is crossed out or filled). */
export class BinaryStyleReader extends RecordReader {
  readonly dates: NumberShown[] = [];
  private readonly looks: (CellLook | null)[] = [];
  private readonly formats = new Map<number, string>();
  private readonly struck: boolean[] = [];
  private readonly fills: (string | null)[] = [];
  private inCells = false;
  constructor(private readonly numberShown: (id: number, code?: string) => NumberShown, private readonly palette: readonly string[]) { super(); }
  get cellLooks(): readonly (CellLook | null)[] | null { return this.looks.some((look) => look !== null) ? this.looks : null; }

  protected record(type: number, from: number, to: number): void {
    const { view, bytes } = this;
    if (type === FORMAT) this.formats.set(view.getUint16(from, true), this.text(from + 2, to));
    else if (type === FONT) this.struck.push((bytes[from + 2] & 8) !== 0);
    else if (type === FILL) {
      // The pattern (none, solid, …), then the colour: how it is given, a place in the palette, how much lighter, and its red, green and blue.
      const pattern = view.getUint32(from, true), kind = bytes[from + 4] >> 1, index = bytes[from + 5], tint = view.getInt16(from + 6, true) / 32767;
      const rgb = [...bytes.subarray(from + 8, from + 11)].map((part) => part.toString(16).padStart(2, "0")).join("");
      const code = kind === 3 ? this.palette[index] : kind === 2 ? rgb : kind === 1 ? INDEXED[index < 8 ? index : index - 8] : undefined;
      this.fills.push(pattern === 0 || pattern === 17 || !code ? null : colourName(code, tint));
    } else if (type === STYLES_BEGIN) this.inCells = true;
    else if (type === STYLES_END) this.inCells = false;
    else if (type === CELL_STYLE && this.inCells) {
      const id = view.getUint16(from + 2, true), look = { struck: this.struck[view.getUint16(from + 4, true)] ?? false, fill: this.fills[view.getUint16(from + 6, true)] ?? null };
      this.dates.push(this.numberShown(id, this.formats.get(id)));
      this.looks.push(look.struck || look.fill ? look : null);
    }
  }
}

/** The rows of a worksheet. */
export class BinarySheetReader extends RecordReader {
  private readonly rows: string[][] = [];
  private row: string[] | null = null;
  private done = false;
  /** The column of the cell read last. */
  private column = -1;
  private readonly shape = new LookTally();
  constructor(private readonly shared: readonly string[], private readonly dates: readonly NumberShown[], private readonly shownNumber: (serial: number, shown: Exclude<NumberShown, false>) => string, private readonly looks: readonly (CellLook | null)[] | null = null) { super(); }

  /** Every row, those without a value at the end left out. */
  end(): string[][] {
    this.closeRow();
    const { rows } = this;
    while (rows.length && rows[rows.length - 1].every((text) => text === "")) rows.pop();
    return rows;
  }

  private closeRow(): void { if (this.row) this.shape.keep(this.row); this.row = null; }

  protected record(type: number, from: number, to: number): void {
    if (this.done) return;
    const { view, bytes } = this;
    if (type === ROW_HEADER) {
      this.closeRow();
      this.shape.begin(to - from > 11 && (bytes[from + 11] & 0x10) !== 0);
      this.rows.push(this.row = []);
      this.column = -1;
    } else if (type === DATA_END) { this.closeRow(); this.done = true; }
    else if (this.row && (type >= BLANK && type <= SHORT_LAST && type !== FORMULA_ERROR || type === RICH_TEXT)) {
      const short = type >= SHORT_FIRST && type <= SHORT_LAST, at = from + (short ? 4 : 8), column = short ? this.column + 1 : view.getUint32(from, true), style = view.getUint32(at - 4, true) & 0xffffff;
      this.column = column;
      if (short) type -= SHORT;
      if (type === BLANK) return;
      const text = type === RK ? this.number(rkNumber(view.getUint32(at, true)), style) : type === REAL || type === FORMULA_NUMBER ? this.number(view.getFloat64(at, true), style)
        : type === SHARED ? this.shared[view.getUint32(at, true)] ?? "" : type === TEXT || type === FORMULA_TEXT ? this.text(at, to) : type === RICH_TEXT ? this.text(at + 1, to) : type === BOOL || type === FORMULA_BOOL ? bytes[at] ? "TRUE" : "FALSE" : "";
      while (this.row.length < column) this.row.push("");
      this.row[column] = text;
      if (text !== "") this.shape.cell(this.looks?.[style]);
    }
  }

  /** A number as .xlsx writes it: to fifteen places, as Excel shows it. */
  private number(value: number, style: number): string {
    const shown = this.dates[style];
    return shown && Number.isFinite(value) ? this.shownNumber(value, shown) : String(Number(value.toPrecision(15)));
  }
}

/** A number packed into 30 bits: whole or the front half of a long one, maybe in hundredths. */
export function rkNumber(packed: number): number {
  let value: number;
  if (packed & 2) value = (packed | 0) >> 2;
  else { const view = new DataView(new ArrayBuffer(8)); view.setUint32(4, (packed & 0xfffffffc) >>> 0, true); value = view.getFloat64(0, true); }
  return packed & 1 ? value / 100 : value;
}
