// Round ND: a few cells of each row, read and written without taking every row apart.
//
// A table exported in German, or one whose steps are told in sentences, is gone through once or twice before its
// columns are shown: its amounts and dates are written as numbers and times, its texts read without their values. Each
// pass split every row into all of its cells and joined them again, 12 million cells for 860,000 claims, and the column
// picker came after 9 s. Only the cells asked for are looked up here, and the text between them is copied as it stands.
// What is written is the same text to the last character.
import { closingQuote, csvHeaderNames, RecordEnds } from "./app-logic";

/** A value as a CSV cell: in quotes where it holds the delimiter, a quote or a line break. */
export const csvCell = (value: string, delimiter: string): string => value.includes(delimiter) || /["\r\n]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value;

/** In the place of a cell's new text: the row is written without the cell. */
export const DROPPED = Symbol("dropped");
type NewCell = string | typeof DROPPED | null | undefined;

/**
 * The records of a CSV text in turn (as csvRecords splits them, blank ones left out), with the cells of some columns (as
 * csvHeaderNames reads them), and the text put together again from them.
 */
export class CellRows {
  /** Where the record begins and ends, without its line break. */
  start = 0;
  end = 0;
  /** Which record of the text it is; the header is the first. */
  index = -1;
  private readonly ends: RecordEnds;
  private readonly delimiters: NextPlace;
  private readonly quotes: NextPlace;
  private readonly text: string;
  private readonly last: number;
  /** Where each asked cell begins and ends, quotes included; -1 for a row that is too short. */
  private readonly from: Int32Array;
  private readonly to: Int32Array;
  private following = 0;
  private quoted = false;
  /** The text written so far, and where what is yet to be copied begins. */
  private parts: string[] = [];
  private open = -1;
  private openEnd = -1;

  /** `columns` are the places of the cells asked for, each once and in rising order. */
  constructor(text: string, private readonly delimiter: string, private readonly columns: readonly number[]) {
    this.text = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
    this.ends = new RecordEnds(this.text);
    this.delimiters = new NextPlace(this.text, delimiter);
    this.quotes = new NextPlace(this.text, '"');
    this.last = columns.length ? columns[columns.length - 1] : -1;
    this.from = new Int32Array(columns.length).fill(-1);
    this.to = new Int32Array(columns.length).fill(-1);
  }

  /** Goes on to the next record; false after the last one. */
  next(): boolean {
    const { text } = this;
    for (;;) {
      if (this.following > text.length) return false;
      const start = this.following, found = this.ends.next(start), end = found < 0 ? text.length : found;
      this.following = found < 0 ? text.length + 1 : end + (text.charCodeAt(end) === 13 && text.charCodeAt(end + 1) === 10 ? 2 : 1);
      if (blank(text, start, end)) continue;
      this.start = start;
      this.end = end;
      this.index++;
      this.quoted = this.quotes.from(start) < end;
      this.find();
      return true;
    }
  }

  /** The record as it stands. */
  get record(): string { return this.text.slice(this.start, this.end); }
  /** Whether the record is a single cell (a remark between the rows). */
  get single(): boolean { const at = this.fieldEnd(this.start); return at >= this.end; }
  /** The text of the `at`th cell asked for; undefined where the row is too short. */
  cell(at: number): string | undefined {
    const from = this.from[at];
    return from < 0 ? undefined : this.value(from, this.to[at]);
  }

  /** The record is written as it stands. */
  keep(): void { this.copy(this.start, this.end); this.copy(-1, -1, "\n"); }
  /** The record is written as this text. */
  write(record: string): void { this.copy(-1, -1, record); this.copy(-1, -1, "\n"); }
  /**
   * The record is written with these texts in the place of the cells asked for (null leaves one as it is, DROPPED takes
   * it out), every cell in quotes only where it needs them. A cell the row does not have is not added.
   */
  replace(cells: readonly NewCell[]): void { this.rewrite(cells, null); }
  /** The record is written with further cells behind the last one asked for; a row that ends before it is filled up. */
  insert(added: readonly string[]): void { this.rewrite([], added); }

  /**
   * The record is written without the `at`th cell asked for and with one more cell at its end, a row shorter than
   * `width` filled up before.
   */
  move(at: number, width: number, end: string): void {
    const { text, delimiter } = this, from = this.from[at], to = this.to[at], own = csvCell(end, delimiter);
    let cells = this.columns[at] + 1;
    if (!this.quoted && from >= 0) for (let next = to; next < this.end; cells++) next = this.fieldEnd(next + 1);
    if (this.quoted || cells < width || from < 0) {
      const values = csvHeaderNames(text.slice(this.start, this.end), delimiter);
      while (values.length < width) values.push("");
      this.write([...values.filter((_, column) => column !== this.columns[at]), end].map((value) => csvCell(value, delimiter)).join(delimiter));
      return;
    }
    // With the delimiter behind it, or the one ahead of the last cell.
    this.copy(this.start, to < this.end || from === this.start ? from : from - 1);
    this.copy(to + 1, this.end);
    this.copy(-1, -1, cells > 1 ? delimiter + own : own);
    this.copy(-1, -1, "\n");
  }

  private rewrite(cells: readonly NewCell[], added: readonly string[] | null): void {
    const { text, delimiter, columns } = this, behind = columns.length - 1;
    let copied = this.start, dropped = 0;
    const put = (from: number, to: number, own: string) => { this.copy(copied, from); this.copy(-1, -1, own); copied = to; };
    // A cell goes with the delimiter ahead of it, or behind it where no cell is left ahead.
    const drop = (from: number, to: number, column: number) => { if (dropped++ === column) put(from, Math.min(to + 1, this.end), ""); else put(from - 1, to, ""); };
    const further = added === null ? "" : added.map((value) => delimiter + csvCell(value, delimiter)).join("");
    if (!this.quoted) {
      for (let k = 0; k < columns.length; k++) {
        const own = cells[k];
        if (own === DROPPED) { if (this.from[k] >= 0) drop(this.from[k], this.to[k], columns[k]); }
        else if (own !== null && own !== undefined && this.from[k] >= 0) put(this.from[k], this.to[k], csvCell(own, delimiter));
        if (k === behind && further && this.from[k] >= 0) put(this.to[k], this.to[k], further);
      }
    } else {
      for (let from = this.start, column = 0, k = 0; ; column++) {
        const to = this.fieldEnd(from), asked = k < columns.length && columns[k] === column ? k++ : -1, own = asked < 0 ? null : cells[asked];
        if (own === DROPPED) drop(from, to, column);
        else if (own !== null && own !== undefined) put(from, to, csvCell(own, delimiter));
        else if (this.quotes.from(from) < to) { const value = this.value(from, to); put(from, to, csvCell(value, delimiter)); }
        if (asked === behind && further) put(to, to, further);
        if (to >= this.end) break;
        from = to + 1;
      }
    }
    this.copy(copied, this.end);
    if (further && this.from[behind] < 0) this.copy(-1, -1, delimiter.repeat(this.last + 1 - csvHeaderNames(text.slice(this.start, this.end), delimiter).length) + further);
    this.copy(-1, -1, "\n");
  }

  /** All that was written, each record on a line of its own. */
  written(): string {
    this.flush();
    const text = this.parts.join("");
    this.parts = [];
    return text;
  }

  /** Copies a stretch of the text, or adds a text of its own; stretches that follow each other are copied as one. */
  private copy(from: number, to: number, own?: string): void {
    if (own === undefined) {
      if (from >= to) return;
      if (this.open >= 0 && this.openEnd === from) { this.openEnd = to; return; }
      this.flush();
      this.open = from;
      this.openEnd = to;
    } else if (own === "\n" && this.open >= 0 && this.text.charCodeAt(this.openEnd) === 10) this.openEnd++;
    else { this.flush(); if (own) this.parts.push(own); }
  }
  private flush(): void {
    if (this.open >= 0) this.parts.push(this.text.slice(this.open, this.openEnd));
    this.open = -1;
  }

  private find(): void {
    const { columns, last, from, to } = this;
    let at = this.start, column = 0, k = 0;
    for (; k < columns.length; column++) {
      const end = this.fieldEnd(at);
      if (column === columns[k]) { from[k] = at; to[k] = end; k++; }
      if (column === last || end >= this.end) break;
      at = end + 1;
    }
    for (; k < columns.length; k++) from[k] = -1;
  }
  /** Where the field that begins at `from` ends: at a delimiter, or with the record. */
  private fieldEnd(from: number): number {
    const { text, end } = this;
    let rest = from;
    if (this.quoted && text.charCodeAt(from) === 34) {
      const close = closingQuote(text, from + 1);
      if (close < 0 || close >= end) return end;
      rest = close + 1;
    }
    return Math.min(this.delimiters.from(rest), end);
  }
  private value(from: number, to: number): string {
    const { text } = this;
    if (!this.quoted || text.charCodeAt(from) !== 34 || from >= to) return text.slice(from, to);
    const close = closingQuote(text, from + 1), shut = close >= 0 && close < to, held = text.slice(from + 1, shut ? close : to), own = held.includes('""') ? held.replaceAll('""', '"') : held;
    return shut && close + 1 < to ? own + text.slice(close + 1, to) : own;
  }
}

/** Where a mark comes next: looked for once for all the places before it, as a table without any would be searched whole at every row. */
class NextPlace {
  private asked = 0;
  private found = -1;
  constructor(private readonly text: string, private readonly mark: string) {}
  /** Its first place from `at` on; the text's length where there is none. */
  from(at: number): number {
    if (at < this.asked || at > this.found) { const next = this.text.indexOf(this.mark, at); this.asked = at; this.found = next < 0 ? this.text.length : next; }
    return this.found;
  }
}

const blank = (text: string, from: number, to: number): boolean => {
  for (let at = from; at < to; at++) { const code = text.charCodeAt(at); if (code !== 32 && code !== 9) return false; }
  return true;
};

/**
 * Round MZ: a function of a text worked out once for each of the texts, which come back on row after row. Round ND: of
 * more texts than are kept, still once for one that stands on the rows of a case that follow each other.
 */
export function eachOnce<T>(of: (text: string) => T): (text: string) => T {
  const known = new Map<string, T>();
  let before: string | undefined, last: T;
  return (text) => {
    if (text === before) return last;
    let found = known.get(text);
    if (found === undefined) {
      found = of(text);
      if (known.size < 200_000) known.set(text, found);
    }
    before = text;
    return last = found;
  };
}

/** Round LM-C222: what several columns say of a case together: "CP-001 · 2"; a row that lacks the first of them has no case, as before. */
export const joinedCaseId = ([first, ...others]: readonly string[]): string => first.trim() ? [first, ...others].map((part) => part.trim()).filter(Boolean).join(" · ") : "";
