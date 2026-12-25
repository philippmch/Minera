// Round NS: a log's cases as numbers and long texts, which look like the cases the views read.
//
// A helper thread that works out findings (finding-help.ts) holds the cases once more: 500 to 1,000 bytes an event in
// objects. A tab has 4 GB for the objects of its page and its helpers together, so that a log of 3 million events had no
// helper with its cases, and the page did most of the work alone. Here an event is some 60 bytes, nearly all outside
// those 4 GB: numbers in typed arrays, and texts there are too many of put together in long ones. A case's events are
// made when they are asked for, and are gone with the next case's.
import type { ColumnReader, ReadColumn } from "./coded-cases";
import type { Trace, TraceEvent } from "./types";

/** Texts put together in one: 4,096 of them. */
const PIECE_BITS = 12, PIECE = 1 << PIECE_BITS;

/** Texts by their number, counted from 1. */
class LongTexts {
  private pieces: string[] = [];
  /** Those of the piece that is not full yet. */
  private held: string[] = [];
  /** Where each begins in its piece. */
  private starts = new Uint32Array(PIECE);
  private length = 0;
  private size = 0;

  add(text: string): number {
    if (this.size === this.starts.length) { const more = new Uint32Array(2 * this.size); more.set(this.starts); this.starts = more; }
    this.starts[this.size++] = this.length;
    this.length += text.length;
    if (this.held.push(text) === PIECE) { this.pieces.push(this.held.join("")); this.held = []; this.length = 0; }
    return this.size;
  }

  at(number: number): string {
    const place = number - 1, piece = place >>> PIECE_BITS;
    if (piece === this.pieces.length) return this.held[place & PIECE - 1];
    return (place & PIECE - 1) === PIECE - 1 ? this.pieces[piece].slice(this.starts[place]) : this.pieces[piece].slice(this.starts[place], this.starts[place + 1]);
  }
}

/** A field few events have, or that has few different texts: who did it, its lifecycle. Undefined where an event has none. */
class NamedField {
  private numbers: Uint32Array | null = null;
  private readonly texts: string[] = [];
  private readonly known = new Map<string, number>();

  constructor(private readonly events: number) {}

  put(at: number, text: string): void {
    let number = this.known.get(text);
    if (number === undefined) this.known.set(text, number = this.texts.push(text));
    (this.numbers ??= new Uint32Array(this.events))[at] = number;
  }

  at(at: number): string | undefined { const number = this.numbers === null ? 0 : this.numbers[at]; return number ? this.texts[number - 1] : undefined; }
}

/** One event column: by the numbers its values are counted by, or where it has too many of them by a text for each. */
class LeanColumn {
  private numbers: Uint32Array | null = null;
  private texts: LongTexts | null = null;
  /** The number of the last event's text; whether that is an empty one, which the columns count as none; and the events that have such a one. */
  private last = 0;
  private empty = false;
  private empties: Uint8Array | null = null;

  constructor(private readonly log: ColumnReader, private readonly read: ReadColumn) {
    read.turned = (codes, texts) => this.turn(codes, texts);
    if (!read.codes) this.turn(null, []);
  }

  take(text: string | null): void {
    this.read.take(text);
    if (this.texts) this.numbers![this.log.at] = this.last = text === null ? 0 : this.texts.add(text);
    else if ((this.empty = text === "")) this.markEmpty();
  }

  again(): void {
    this.read.again();
    if (this.texts) this.numbers![this.log.at] = this.last; else if (this.empty) this.markEmpty();
  }

  private markEmpty(): void { (this.empties ??= new Uint8Array(this.log.events))[this.log.at] = 1; }

  /** From here on each value is a text of its own. */
  private turn(codes: Uint16Array | null, known: readonly string[]): void {
    const { log, empties } = this, texts = this.texts = new LongTexts(), numbers = this.numbers = new Uint32Array(log.events), numberOf = known.map((text) => texts.add(text)), empty = empties ? texts.add("") : 0;
    if (codes) for (let at = 0; at < log.at; at++) numbers[at] = codes[at] ? numberOf[codes[at] - 1] : empties?.[at] ? empty : 0;
    this.empties = null;
  }

  at(at: number): string | null {
    if (this.texts) { const number = this.numbers![at]; return number ? this.texts.at(number) : null; }
    const code = this.read.codes![at];
    return code ? this.read.texts[code - 1] : this.empties?.[at] ? "" : null;
  }
}

/** Columns that events have: `blank` has them all. */
export interface LeanLayout { /** Its place among the layouts, from 1 on. */ number: number; keys: readonly string[]; blank: Record<string, string | null>; columns: readonly LeanColumn[]; }

/** The case whose events were made last, of whichever log. */
let opened: LeanCases | null = null;
/** The cases that `events` are the open one of: what is known of its events is kept there, not by the list, which is made again and again. */
export const openCase = (events: readonly unknown[]): LeanCases | null => opened !== null && opened.events === events ? opened : null;

/** A log's cases, put in event by event as they are read. The cases can be read once all of them are. */
export class LeanCases {
  private cases = 0;
  /** The events of the open case, and its number. */
  events: LeanEvent[] | null = null;
  private index = -1;
  private own: Float64Array | null = null;
  private readonly columns = new Map<string, LeanColumn>();
  private readonly layouts: LeanLayout[] = [];
  /** The layout of each event counted from 1, 0 without columns; below 0 where it has the values of the event before. */
  private readonly laidOut: Int32Array;
  private readonly stamps = new LongTexts();
  private readonly instants: Float64Array;
  private readonly who: NamedField;
  private readonly lifecycles: NamedField;
  /** The times each event began by a column (step-durations.ts), of the cases they were read of. */
  private begun: { by: string; starts: Float64Array; read: Uint8Array } | null = null;

  constructor(readonly reader: ColumnReader) {
    const { events } = reader;
    this.laidOut = new Int32Array(events); this.instants = new Float64Array(events);
    this.who = new NamedField(events); this.lifecycles = new NamedField(events);
  }

  layout(keys: readonly string[], blank: Record<string, string | null>): LeanLayout {
    const layout: LeanLayout = { number: this.layouts.length + 1, keys, blank, columns: keys.map((key) => { let column = this.columns.get(key); if (!column) this.columns.set(key, column = new LeanColumn(this.reader, this.reader.column(key))); return column; }) };
    this.layouts.push(layout);
    return layout;
  }

  /** The next event of the case being read, after the reader has come to it: `instant` is its time in ms, NaN where it cannot be read. */
  event(timestamp: string, instant: number, resource: string | null | undefined, lifecycle: string | null | undefined): void {
    const { at } = this.reader;
    this.stamps.add(timestamp);
    this.instants[at] = instant;
    if (typeof resource === "string") this.who.put(at, resource);
    if (typeof lifecycle === "string") this.lifecycles.put(at, lifecycle);
  }
  /** The columns that event has, once their values are read; `alike`: all as in the event before. */
  laid(layout: LeanLayout, alike: boolean): void { const { at } = this.reader; this.laidOut[at] = alike ? -1 : layout.number; }
  /** All events of a case are read: the case. */
  end(caseId: string, attributes: Record<string, string | null> | undefined): Trace { return new LeanTrace(this, this.cases++, caseId, attributes); }

  open(index: number): TraceEvent[] {
    if (this.index !== index || !this.events) {
      const { starts } = this.reader, from = starts[index], events = new Array<LeanEvent>(starts[index + 1] - from);
      for (let place = 0; place < events.length; place++) events[place] = new LeanEvent(this, from + place);
      this.events = events;
      this.index = index;
      this.own = null;
    }
    opened = this;
    return this.events;
  }

  /** The times of the open case's events (ms). */
  times(): Float64Array { const { starts } = this.reader; return this.own ??= this.instants.subarray(starts[this.index], starts[this.index + 1]); }

  /** When the open case's events began, by the column `by` names; `read` tells it the first time. */
  beginnings(by: string, read: (into: Float64Array) => void): Float64Array {
    const { starts, events } = this.reader;
    if (this.begun?.by !== by) this.begun = { by, starts: new Float64Array(events), read: new Uint8Array(this.cases) };
    const own = this.begun.starts.subarray(starts[this.index], starts[this.index + 1]);
    if (!this.begun.read[this.index]) { read(own); this.begun.read[this.index] = 1; }
    return own;
  }

  stepAt(at: number): number { return this.reader.steps[at]; }
  stampAt(at: number): string { return this.stamps.at(at + 1); }
  whoAt(at: number): string | undefined { return this.who.at(at); }
  lifecycleAt(at: number): string | undefined { return this.lifecycles.at(at); }

  /** One value of an event, undefined without the column. */
  cellAt(at: number, key: string): string | null | undefined {
    const { laidOut } = this;
    if (!laidOut[at]) return undefined;
    while (laidOut[at] < 0) at--;
    const { keys, columns } = this.layouts[laidOut[at] - 1], place = keys.indexOf(key);
    return place < 0 ? undefined : columns[place].at(at);
  }

  attributesAt(at: number): Record<string, string | null> | undefined {
    const { laidOut } = this;
    if (!laidOut[at]) return undefined;
    let first = at;
    while (laidOut[first] < 0) first--;
    // Events with the same values share one object, as they do where the cases are objects.
    if (first < at) { const from = this.reader.starts[this.index], head = this.events?.[first - from]; if (head?.at === first) return head.attributes; }
    const { keys, blank, columns } = this.layouts[laidOut[first] - 1], attributes = { ...blank };
    for (let place = 0; place < keys.length; place++) attributes[keys[place]] = columns[place].at(first);
    return attributes;
  }
}

class LeanEvent implements TraceEvent {
  private made: Record<string, string | null> | undefined;
  constructor(private readonly log: LeanCases, readonly at: number) {}
  get activity(): number { return this.log.stepAt(this.at); }
  get timestamp(): string { return this.log.stampAt(this.at); }
  get resource(): string | undefined { return this.log.whoAt(this.at); }
  get lifecycle(): string | undefined { return this.log.lifecycleAt(this.at); }
  get attributes(): Record<string, string | null> | undefined { return this.made ??= this.log.attributesAt(this.at); }
  cell(key: string): string | null | undefined { return this.made ? this.made[key] : this.log.cellAt(this.at, key); }
}

/** One value of an event: where only that is asked for, its other columns need not be read. */
export const cellAt = (event: TraceEvent, key: string): string | null | undefined => event instanceof LeanEvent ? event.cell(key) : event.attributes?.[key];

class LeanTrace implements Trace {
  constructor(private readonly log: LeanCases, private readonly index: number, readonly case_id: string, readonly attributes: Record<string, string | null> | undefined) {}
  get events(): TraceEvent[] { return this.log.open(this.index); }
}
