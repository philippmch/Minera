// Round NR: a log's event columns as numbers, made while its cases are read.
//
// Counting the columns of 3.1 million events took the page 8 s, and "Cases by attribute" and Compare waited for it: each
// event's values were read by the column's name once more and looked up by their text. The server's answer says of each
// value that it is the one before in three of four places (mine-traces.ts), so that their numbers cost next to nothing
// there. A column with too many values for that is kept as one text a case where every case has only one (the number of
// a policy), and is read by its name as before where not (a remark, a time).
import { MOST_CODES, MOST_CODED, type CodedColumn } from "./event-codes";

/** A column with one value through each case, and more different ones than are numbered: the value of each case, null without. */
export type CaseTexts = readonly (string | null)[];
/** What was made of a log's event columns while its cases were read; `left`: those to be read by their names. */
export interface ReadColumns { starts: Int32Array; steps: Int32Array; width: number; coded: ReadonlyMap<string, CodedColumn>; byCase: ReadonlyMap<string, CaseTexts>; left: readonly string[]; }

/** Values from which on it is asked whether a column has too many to keep them all (attribute-breakdown.ts). */
export const FEWEST_APART = 10_000;

/** The most values a column is numbered by in a log of so many cases. With more than half the cases' it may be one that is not broken down. */
export const mostCodes = (cases: number): number => Math.min(MOST_CODES, Math.max(FEWEST_APART, Math.floor(cases / 2) + 1) - 1);

/** One column. */
export class ReadColumn {
  codes: Uint16Array | null = null;
  texts: string[] = [];
  /** Round NS: told of the numbers given so far where the values become too many for them (lean-cases.ts). */
  turned: ((codes: Uint16Array, texts: readonly string[]) => void) | null = null;
  private known = new Map<string, number>();
  private byCase: (string | null)[] | null = null;
  /** The number of its value at the event read last (once it is kept by case: whether there was one). */
  private code = 0;
  /** Events that have a value. */
  private events = 0;

  constructor(private readonly log: ColumnReader, readonly key: string) { if (log.room >= log.events) { log.room -= log.events; this.codes = new Uint16Array(log.events); } }

  /** Round NV: a column numbered already, or (null) one with too many values for that. */
  static of(log: ColumnReader, key: string, codes: Uint16Array | null, texts: string[]): ReadColumn {
    const column = new ReadColumn(log, key);
    column.codes = codes; column.texts = texts;
    return column;
  }

  /** The value of the event being read, null or empty for none; gives the text to keep, one for all events that have it. */
  take(text: string | null): string | null {
    if (text === null || text === "") { this.code = 0; return text; }
    if (this.codes) {
      let code = this.known.get(text);
      if (code === undefined && this.texts.length < this.log.most) this.known.set(text, code = this.texts.push(text));
      if (code !== undefined) { this.codes[this.log.at] = this.code = code; return this.texts[code - 1]; }
      this.turnByCase();
    }
    if (this.byCase) {
      const own = this.byCase[this.log.index];
      if (own !== null && own !== undefined && own !== text) { this.byCase = null; return text; }
      this.byCase[this.log.index] = own ?? text;
      this.code = 1; this.events++;
      return own ?? text;
    }
    return text;
  }

  /** The event being read has what the one before it in its case had. */
  again(): void {
    if (this.codes) this.codes[this.log.at] = this.code; else this.events += this.code;
  }

  /** Too many values to number them: from here on one text a case, if each has had only one so far. */
  private turnByCase(): void {
    const { codes, texts, log } = this, { starts, index, at } = log, byCase: (string | null)[] = [];
    this.turned?.(codes!, texts);
    this.codes = null; this.known = new Map(); this.texts = [];
    log.room += log.events;
    let events = 0;
    for (let c = 0; c <= index; c++) {
      let own = 0;
      for (let event = starts[c]; event < (c < index ? starts[c + 1] : at); event++) if (codes![event]) {
        if (own && own !== codes![event]) return;
        own = codes![event]; events++;
      }
      byCase.push(own ? texts[own - 1] : null);
    }
    this.byCase = byCase; this.events = events;
  }

  /** Whether any event has a value: a column that is named and nowhere filled in is none. */
  get empty(): boolean { return this.codes !== null && this.texts.length === 0; }

  made(): { codes: CodedColumn } | { byCase: CaseTexts } | null {
    if (this.codes) return { codes: { codes: this.codes, texts: this.texts } };
    const { byCase } = this, { starts, index } = this.log;
    if (!byCase) return null;
    // One that some events of a case lack is counted by its name.
    let events = 0;
    for (let c = 0; c <= index; c++) if (byCase[c] === undefined || byCase[c] === null) byCase[c] = null; else events += starts[c + 1] - starts[c];
    return events === this.events ? { byCase } : null;
  }
}

/** The columns of a log whose cases are being read: `events` and `cases` it is to have. */
export class ColumnReader {
  /** The event being read among all of the log's, its case, and where the cases begin. */
  at = -1;
  index = -1;
  readonly starts: Int32Array;
  readonly steps: Int32Array;
  private readonly columns = new Map<string, ReadColumn>();
  readonly most: number;
  room = MOST_CODED;

  /** `given` (round NV): all of them are read already. */
  constructor(readonly events: number, cases: number, given?: { starts: Int32Array; steps: Int32Array }) {
    this.starts = given?.starts ?? new Int32Array(cases + 1); this.steps = given?.steps ?? new Int32Array(events);
    this.most = mostCodes(cases);
    if (given) { this.at = events - 1; this.index = cases - 1; this.room = 0; }
  }

  column(key: string): ReadColumn { let column = this.columns.get(key); if (!column) this.columns.set(key, column = new ReadColumn(this, key)); return column; }
  nextCase(): void { this.starts[++this.index] = this.at + 1; }
  nextEvent(step: number): void { this.steps[++this.at] = step; }

  /** Whether as many events and cases were read as were to come. */
  get whole(): boolean { return this.at === this.events - 1 && this.index === this.starts.length - 2; }

  /** All of them, once every case is read; null where there were others than were to come. */
  finish(): ReadColumns | null {
    const { starts, steps, events } = this;
    if (!this.whole) return null;
    starts[this.index + 1] = events;
    const coded = new Map<string, CodedColumn>(), byCase = new Map<string, CaseTexts>(), left: string[] = [];
    for (const [key, column] of this.columns) if (!column.empty) { const made = column.made(); if (!made) left.push(key); else if ("codes" in made) coded.set(key, made.codes); else byCase.set(key, made.byCase); }
    let last = -1;
    for (let at = 0; at < events; at++) if (steps[at] > last) last = steps[at];
    return { starts, steps, width: last + 1, coded, byCase, left };
  }
}
