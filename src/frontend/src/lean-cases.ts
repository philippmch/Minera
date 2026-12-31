// Round NS: a log's cases as numbers and long texts, which look like the cases the views read.
//
// A helper thread that works out findings (finding-help.ts) holds the cases once more: 500 to 1,000 bytes an event in
// objects. A tab has 4 GB for the objects of its page and its helpers together, so that a log of 3 million events had no
// helper with its cases, and the page did most of the work alone. Here an event is some 60 bytes, nearly all outside
// those 4 GB: numbers in typed arrays, and texts there are too many of put together in long ones. A case's events are
// made when they are asked for, and are gone with the next case's.
import type { ColumnReader, ReadColumn } from "./coded-cases";
import { isNoStart, parseInstant, plainInstant } from "./log-clock";
import { PlainNumbers, type NumbersOfEvents } from "./plain-numbers";
import { formOfTime, isOfForm, textOfTime, type TimeForm } from "./time-forms";
import type { Trace, TraceEvent } from "./types";

/** Texts put together in one: 4,096 of them. */
const PIECE_BITS = 12, PIECE = 1 << PIECE_BITS;

/** Texts by their number, counted from 1. */
export class LongTexts {
  private pieces: string[] = [];
  /** Those of the piece that is not full yet. */
  private held: string[] = [];
  /** Where each begins in its piece. */
  private starts = new Uint32Array(PIECE);
  private length = 0;
  private size = 0;

  /** Round NV: texts put together already, and where each begins in its piece. */
  static of(pieces: string[], starts: Uint32Array<ArrayBuffer>): LongTexts {
    const texts = new LongTexts();
    texts.pieces = pieces; texts.starts = starts; texts.size = starts.length;
    return texts;
  }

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

  /** Round OR: that text read as a number where it stands; null for an empty one, NaN for one that is no plain number. */
  numberAt(number: number, numbers: PlainNumbers): number | null {
    const place = number - 1, piece = place >>> PIECE_BITS;
    if (piece === this.pieces.length) { const text = this.held[place & PIECE - 1]; return text === "" ? null : numbers.read(text); }
    const text = this.pieces[piece], from = this.starts[place], to = (place & PIECE - 1) === PIECE - 1 ? text.length : this.starts[place + 1];
    return from === to ? null : numbers.read(text, from, to);
  }
}

/**
 * Round NT: times all written alike ("2025-01-06 08:00:00"), by the event that has them: a number in place of a text of 19
 * characters or more. Two columns of them were three quarters of what the cases of a big log took of a thread's own memory.
 */
export class TimeTexts {
  readonly times: Float64Array;
  constructor(readonly form: TimeForm, events: number | Float64Array) { this.times = typeof events === "number" ? new Float64Array(events).fill(NaN) : events; }
  /** Puts in the time of an event, if it is written like the others. */
  put(at: number, text: string): boolean {
    const time = isOfForm(text, this.form);
    if (Number.isNaN(time)) return false;
    this.times[at] = time;
    return true;
  }
  at(at: number): string | null { const time = this.times[at]; return Number.isNaN(time) ? null : textOfTime(time, this.form); }
}

/** A field few events have, or that has few different texts: who did it, its lifecycle. Undefined where an event has none. */
export class NamedField {
  private readonly known = new Map<string, number>();

  /** `numbers`: the place of each event's text in `texts`, counted from 1; null where no event has one. */
  constructor(private readonly events: number, public numbers: Uint32Array | null = null, readonly texts: string[] = []) {}

  put(at: number, text: string): void {
    let number = this.known.get(text);
    if (number === undefined) this.known.set(text, number = this.texts.push(text));
    (this.numbers ??= new Uint32Array(this.events))[at] = number;
  }

  at(at: number): string | undefined { const number = this.numbers === null ? 0 : this.numbers[at]; return number ? this.texts[number - 1] : undefined; }
}

/**
 * Round NY: the values of a column, event by event, by numbers: two events with the same number have the same text. Where a
 * column has few of them, `texts` are those of the numbers from 1 on, and 0 stands for none.
 */
export interface ValueMarks { numbers: ArrayLike<number>; texts: readonly string[] | null; at(event: number): string | null | undefined; }

/** One event column: by the numbers its values are counted by, or where it has too many of them by a text for each (`times`: by a time for each). */
export class LeanColumn {
  private numbers: Uint32Array | null = null;
  private texts: LongTexts | null = null;
  times: TimeTexts | null = null;
  /** The number of the last event's text; whether that is an empty one, which the columns count as none; and the events that have such a one. */
  private last = 0;
  private empty = false;
  private empties: Uint8Array | null = null;

  /** `made` (round NV): what stands for the values, all of them read already; nothing where they are few and `read` has their numbers. */
  constructor(private readonly log: ColumnReader, private readonly read: ReadColumn, made?: { numbers?: Uint32Array; texts?: LongTexts; times?: TimeTexts; empties?: Uint8Array | null }) {
    if (made) {
      this.numbers = made.numbers ?? null; this.texts = made.texts ?? null; this.times = made.times ?? null; this.empties = made.empties ?? null;
      return;
    }
    read.turned = (codes, texts) => this.turn(codes, texts);
    if (!read.codes) this.turn(null, []);
  }

  take(text: string | null): void {
    this.read.take(text);
    if (this.times && text !== null && !this.times.put(this.log.at, text)) this.tellTimes();
    if (this.texts) this.numbers![this.log.at] = this.last = text === null ? 0 : this.texts.add(text);
    else if (!this.times && (this.empty = text === "")) this.markEmpty();
  }

  again(): void {
    this.read.again();
    const { at } = this.log;
    if (this.times) this.times.times[at] = this.times.times[at - 1];
    else if (this.texts) this.numbers![at] = this.last;
    else if (this.empty) this.markEmpty();
  }

  private markEmpty(): void { (this.empties ??= new Uint8Array(this.log.events))[this.log.at] = 1; }

  /** From here on each value is a time or a text of its own. */
  private turn(codes: Uint16Array | null, known: readonly string[]): void {
    const { log, empties } = this;
    if (codes && known.length && !empties) {
      const form = formOfTime(known[0]), own = form && Float64Array.from(known, (text) => isOfForm(text, form));
      if (own && !own.some(Number.isNaN)) {
        const { times } = this.times = new TimeTexts(form!, log.events);
        for (let at = 0; at < log.at; at++) if (codes[at]) times[at] = own[codes[at] - 1];
        return;
      }
    }
    const texts = this.texts = new LongTexts(), numbers = this.numbers = new Uint32Array(log.events), numberOf = known.map((text) => texts.add(text)), empty = empties ? texts.add("") : 0;
    if (codes) for (let at = 0; at < log.at; at++) numbers[at] = codes[at] ? numberOf[codes[at] - 1] : empties?.[at] ? empty : 0;
    this.empties = null;
  }

  /** One of the times is written in another way: all of them are kept as texts. */
  private tellTimes(): void {
    const { log } = this, before = this.times!, texts = this.texts = new LongTexts(), numbers = this.numbers = new Uint32Array(log.events);
    this.times = null;
    for (let at = 0; at < log.at; at++) if (!Number.isNaN(before.times[at])) numbers[at] = texts.add(textOfTime(before.times[at], before.form));
  }

  /** What stands for each event's value where those are few, counted from 1 and 0 for none, and the texts; null where they are not. */
  get coded(): { codes: Uint16Array; texts: readonly string[] } | null { return this.times || this.texts ? null : { codes: this.read.codes!, texts: this.read.texts }; }

  /** Round OR: its values as the numbers they are, where they are too many to be numbered and all of them plain numbers written alike; else null. Read once. */
  get amounts(): NumbersOfEvents | null { return this.known === undefined ? this.known = this.readAmounts() : this.known; }
  private known: NumbersOfEvents | null | undefined;
  private readAmounts(): NumbersOfEvents | null {
    const { texts, numbers } = this;
    if (!texts || !numbers) return null;
    const plain = new PlainNumbers(), values = new Float64Array(numbers.length).fill(NaN);
    for (let at = 0, last = 0, value: number | null = null; at < numbers.length; at++) {
      const number = numbers[at];
      if (number === 0) continue;
      if (number !== last) { last = number; value = texts.numberAt(number, plain); }
      if (value === null) continue;
      if (Number.isNaN(value)) return null;
      values[at] = value;
    }
    return plain.alike ? { values, decimals: plain.decimals } : null;
  }

  /** Round NY: its values by numbers. */
  get marks(): ValueMarks {
    const at = (event: number) => this.at(event);
    return this.times ? { numbers: this.times.times, texts: null, at } : this.texts ? { numbers: this.numbers!, texts: null, at } : { numbers: this.read.codes!, texts: this.read.texts, at };
  }

  at(at: number): string | null {
    if (this.times) return this.times.at(at);
    if (this.texts) { const number = this.numbers![at]; return number ? this.texts.at(number) : null; }
    const code = this.read.codes![at];
    return code ? this.read.texts[code - 1] : this.empties?.[at] ? "" : null;
  }
}

/** Columns that events have: `blank` has them all. */
export interface LeanLayout { /** Its place among the layouts, from 1 on. */ number: number; keys: readonly string[]; blank: Record<string, string | null>; columns: readonly LeanColumn[]; }

export interface NamedColumn { key: string; column: LeanColumn; }
const named = new WeakMap<LeanLayout, readonly NamedColumn[]>();
/** A layout's columns in the order of an event's attributes. */
export function namedColumns(layout: LeanLayout): readonly NamedColumn[] {
  let own = named.get(layout);
  if (!own) named.set(layout, own = Object.keys(layout.blank).map((key) => ({ key, column: layout.columns[layout.keys.indexOf(key)] })));
  return own;
}

/** The case whose events were made last, of whichever log. */
let opened: LeanCases | null = null;
/** The cases that `events` are the open one of: what is known of its events is kept there, not by the list, which is made again and again. */
export const openCase = (events: readonly unknown[]): LeanCases | null => opened !== null && opened.events === events ? opened : null;

/** Round NV: what is kept of a log's events, by the names LeanCases has for it. */
export interface AllEvents { laidOut: Int32Array; instants: Float64Array; form: TimeForm | null; stamps: LongTexts | null; who: NamedField; lifecycles: NamedField; layouts: LeanLayout[]; columns: Map<string, LeanColumn>; }

/** A log's cases, put in event by event as they are read. The cases can be read once all of them are. */
export class LeanCases {
  cases = 0;
  /** The events of the open case, and its number. */
  events: LeanEvent[] | null = null;
  private index = -1;
  private own: Float64Array | null = null;
  private readonly columns: Map<string, LeanColumn>;
  private readonly layouts: LeanLayout[];
  /** The layout of each event counted from 1, 0 without columns; below 0 where it has the values of the event before. */
  private readonly laidOut: Int32Array;
  /** How all timestamps are written, null before the first one; else each one's text. */
  form: TimeForm | null = null;
  private stamps: LongTexts | null = null;
  /** When each event was (ms), NaN where that cannot be read. */
  readonly instants: Float64Array;
  readonly who: NamedField;
  private readonly lifecycles: NamedField;
  /** The times each event began by a column (step-durations.ts), and the cases they were read of, null for all. */
  private begun: { by: string; all: Float64Array; known: Uint8Array | null } | null = null;
  /** First and last time of each case (attribute-breakdown.ts), by where steps begin. */
  readonly spans = new Map<string, { firsts: Float64Array; lasts: Float64Array }>();

  /** `made`: all events, read already; the cases are still to be ended. */
  constructor(readonly reader: ColumnReader, made?: AllEvents) {
    const { events } = reader;
    this.laidOut = made?.laidOut ?? new Int32Array(events); this.instants = made?.instants ?? new Float64Array(events);
    this.who = made?.who ?? new NamedField(events); this.lifecycles = made?.lifecycles ?? new NamedField(events);
    this.columns = made?.columns ?? new Map(); this.layouts = made?.layouts ?? [];
    this.form = made?.form ?? null; this.stamps = made?.stamps ?? null;
  }

  layout(keys: readonly string[], blank: Record<string, string | null>): LeanLayout {
    const layout: LeanLayout = { number: this.layouts.length + 1, keys, blank, columns: keys.map((key) => { let column = this.columns.get(key); if (!column) this.columns.set(key, column = new LeanColumn(this.reader, this.reader.column(key))); return column; }) };
    this.layouts.push(layout);
    return layout;
  }

  /** The next event of the case being read, after the reader has come to it. */
  event(timestamp: string, resource: string | null | undefined, lifecycle: string | null | undefined): void {
    const { at } = this.reader;
    const plain = plainInstant(timestamp);
    this.instants[at] = Number.isNaN(plain) ? parseInstant(timestamp) ?? NaN : plain;
    if (this.stamps) this.stamps.add(timestamp);
    else {
      if (at === 0) this.form = formOfTime(timestamp);
      if (!this.form || Number.isNaN(isOfForm(timestamp, this.form, plain))) this.tellStamps(at, timestamp);
    }
    if (typeof resource === "string") this.who.put(at, resource);
    if (typeof lifecycle === "string") this.lifecycles.put(at, lifecycle);
  }
  /** A timestamp written unlike those before it: from here on each is a text of its own. */
  private tellStamps(at: number, timestamp: string): void {
    const { form, instants } = this, stamps = this.stamps = new LongTexts();
    for (let before = 0; before < at; before++) stamps.add(textOfTime(instants[before], form!));
    this.form = null;
    stamps.add(timestamp);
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

  /** The times of a case's events (ms). */
  times(index = this.index): Float64Array {
    if (index === this.index && this.own) return this.own;
    const { starts } = this.reader, times = this.instants.subarray(starts[index], starts[index + 1]);
    return index === this.index ? this.own = times : times;
  }

  /** When a case's events began, by the column `key`, each text of it as `read` reads it the first time. */
  beginnings({ key, dayFirst }: { key: string; dayFirst: boolean }, read: (text: string) => number, index = this.index): Float64Array {
    const { starts } = this.reader, { all, known } = this.beginningsBy(key, dayFirst), own = all.subarray(starts[index], starts[index + 1]);
    if (known && !known[index]) { this.readBeginnings(key, all, index, read); known[index] = 1; }
    return own;
  }
  /** Of all cases, one after the other. */
  allBeginnings({ key, dayFirst }: { key: string; dayFirst: boolean }, read: (text: string) => number): Float64Array {
    const begun = this.beginningsBy(key, dayFirst);
    if (begun.known) for (let index = 0; index < this.cases; index++) if (!begun.known[index]) this.readBeginnings(key, begun.all, index, read);
    begun.known = null;
    return begun.all;
  }
  private readBeginnings(key: string, all: Float64Array, index: number, read: (text: string) => number): void {
    const { starts } = this.reader;
    for (let at = starts[index]; at < starts[index + 1]; at++) { const text = this.cellAt(at, key); all[at] = text ? read(text) : NaN; }
  }
  private beginningsBy(key: string, dayFirst: boolean): NonNullable<LeanCases["begun"]> {
    const by = `${key}\u0000${dayFirst}`;
    if (this.begun?.by !== by) {
      // Kept as times already: those are what `read` would make of them, as the year stands first.
      const read = this.columns.get(key)?.times?.times, times = read?.some(isNoStart) ? read.map((time) => isNoStart(time) ? NaN : time) : read;
      this.begun = { by, all: times ?? new Float64Array(this.reader.events), known: times ? null : new Uint8Array(this.cases) };
    }
    return this.begun!;
  }

  /** When each event was (ms) where all timestamps are written alike: the same number is the same text then, and a later one the later text. */
  get alike(): Float64Array | null { return this.form && !this.stamps ? this.instants : null; }

  /** The columns events have, in the order they come up, and how many events have each. */
  columnEvents(): Map<string, number> {
    const { laidOut } = this, events = new Array<number>(this.layouts.length + 1).fill(0), order: number[] = [], columns = new Map<string, number>();
    let number = 0;
    for (let at = 0; at < laidOut.length; at++) { if (laidOut[at] >= 0) number = laidOut[at]; if (number && !events[number]++) order.push(number); }
    for (const own of order) for (const key in this.layouts[own - 1].blank) columns.set(key, (columns.get(key) ?? 0) + events[own]);
    return columns;
  }
  /** Tells the events of a case that have values of their own, not those of the event before, and of which columns: in the order of an event's attributes. */
  eachOwn(index: number, tell: (at: number, columns: readonly NamedColumn[]) => void): void {
    const { laidOut, reader: { starts } } = this;
    for (let at = starts[index]; at < starts[index + 1]; at++) if (laidOut[at] > 0) tell(at, namedColumns(this.layouts[laidOut[at] - 1]));
  }
  /** All columns with a value somewhere, by where the first one stands: `at` the event, in the order of its attributes. */
  firstValues(): { key: string; column: LeanColumn; at: number }[] {
    const { events } = this.reader, found = [...this.columns].flatMap(([key, column]) => { let at = 0; while (at < events && !column.at(at)) at++; return at < events ? [{ key, column, at }] : []; });
    const place = ({ key, at }: { key: string; at: number }) => namedColumns(this.layoutAt(at)!).findIndex((own) => own.key === key);
    return found.sort((a, b) => a.at - b.at || place(a) - place(b));
  }
  /** Round NY: the values of a column, or (null) who did each event; null where no event has any. */
  marks(key: string | null): ValueMarks | null {
    if (key !== null) return this.columns.get(key)?.marks ?? null;
    const { numbers, texts } = this.who;
    return numbers && { numbers, texts, at: (event) => this.who.at(event) };
  }
  /** Round OR: the values of a column as numbers (`amounts` of LeanColumn). */
  amounts(key: string): NumbersOfEvents | null { return this.columns.get(key)?.amounts ?? null; }
  /** Round OZ: whether any event says who did it, whether it starts or ends its step, and anything else: no event need be made for that. */
  says(): { resource: boolean; lifecycle: boolean; attributes: boolean } {
    const { events } = this.reader, some = (test: (at: number) => unknown) => { for (let at = 0; at < events; at++) if (test(at)) return true; return false; };
    return { resource: some((at) => this.who.at(at)), lifecycle: some((at) => this.lifecycles.at(at)), attributes: some((at) => this.laidOut[at]) };
  }
  /** Whether any event has the column. */
  hasColumn(key: string): boolean { return this.columns.has(key); }
  /** Round NW: whether a column has different values within one of the cases; events without a value do not count. */
  changesWithin(key: string): boolean {
    const column = this.columns.get(key), { starts } = this.reader;
    if (!column) return false;
    const { coded } = column, valueAt = coded ? (at: number) => coded.codes[at] : (at: number) => column.at(at);
    for (let index = 0; index < this.cases; index++) {
      let seen: number | string | null = null;
      for (let at = starts[index]; at < starts[index + 1]; at++) {
        const value = valueAt(at);
        if (!value) continue;
        if (seen !== null && value !== seen) return true;
        seen = value;
      }
    }
    return false;
  }
  /** The columns of an event, null without any. */
  layoutAt(at: number): LeanLayout | null { const own = this.headOf(at); return own < 0 ? null : this.layouts[this.laidOut[own] - 1]; }
  /** The event that has its values (itself, or one before it with the same), below 0 without any. */
  headOf(at: number): number {
    const { laidOut } = this;
    if (!laidOut[at]) return -1;
    while (laidOut[at] < 0) at--;
    return at;
  }

  stepAt(at: number): number { return this.reader.steps[at]; }
  stampAt(at: number): string { return this.stamps ? this.stamps.at(at + 1) : textOfTime(this.instants[at], this.form!); }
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
  get columns(): Record<string, unknown> | undefined { return this.log.layoutAt(this.at)?.blank; }
  cell(key: string): string | null | undefined { return this.made ? this.made[key] : this.log.cellAt(this.at, key); }
}

/** One value of an event: where only that is asked for, its other columns need not be read. */
export const cellAt = (event: TraceEvent, key: string): string | null | undefined => event instanceof LeanEvent ? event.cell(key) : event.attributes?.[key];

/** The columns an event has, by their names: to ask whether it has one, not for its values. */
export const columnsOf = (event: TraceEvent): Record<string, unknown> | undefined => event instanceof LeanEvent ? event.columns : event.attributes;

export class LeanTrace implements Trace {
  constructor(readonly log: LeanCases, readonly index: number, readonly case_id: string, readonly attributes: Record<string, string | null> | undefined) {}
  get events(): TraceEvent[] { return this.log.open(this.index); }
  /** Round NT: how many events the case has: none of them need be made for that. */
  get size(): number { const { starts } = this.log.reader; return starts[this.index + 1] - starts[this.index]; }
}
/** The step of each event of a case. */
export function stepsIn(trace: Trace): ArrayLike<number> {
  if (!(trace instanceof LeanTrace)) return trace.events.map(({ activity }) => activity);
  const { starts, steps } = trace.log.reader;
  return steps.subarray(starts[trace.index], starts[trace.index + 1]);
}
/** Round OR: the step of the event at a place of the case, undefined where it has none there. */
export function stepAt(trace: Trace, place: number): number | undefined {
  if (!(trace instanceof LeanTrace)) return trace.events[place]?.activity;
  const { starts, steps } = trace.log.reader, at = starts[trace.index] + place;
  return place < 0 || at >= starts[trace.index + 1] ? undefined : steps[at];
}
/** Round OR: the place of the case's first event of a step, -1 for none. */
export function firstOf(trace: Trace, step: number): number {
  if (!(trace instanceof LeanTrace)) return trace.events.findIndex(({ activity }) => activity === step);
  const { starts, steps } = trace.log.reader, from = starts[trace.index], to = starts[trace.index + 1];
  for (let at = from; at < to; at++) if (steps[at] === step) return at - from;
  return -1;
}
/** Round NW: the first value the case has in a column of its events; none of them need be made for that. */
export function firstCell(trace: Trace, key: string): string | null {
  if (!(trace instanceof LeanTrace)) { for (const { attributes } of trace.events) { const value = attributes?.[key]; if (value) return value; } return null; }
  const { log, index } = trace, { starts } = log.reader;
  for (let at = starts[index]; at < starts[index + 1]; at++) { const value = log.cellAt(at, key); if (value) return value; }
  return null;
}
/** Round LM-C291: the value the event at a place of a case has in a column; the event need not be made for that. */
export const cellIn = (trace: Trace, place: number, key: string): string | null | undefined =>
  trace instanceof LeanTrace ? trace.log.cellAt(trace.log.reader.starts[trace.index] + place, key) : trace.events[place]?.attributes?.[key];
/** Round NY: the first timestamp of a case, undefined without any. */
export function firstStamp(trace: Trace): string | undefined {
  if (!(trace instanceof LeanTrace)) return trace.events.find((event) => event.timestamp)?.timestamp;
  const { log, index } = trace, { starts } = log.reader;
  for (let at = starts[index]; at < starts[index + 1]; at++) { const stamp = log.stampAt(at); if (stamp) return stamp; }
  return undefined;
}
/** Who did an event of a case: by the places of the case and of the event in it. */
export function doerIn(traces: readonly Trace[]): (index: number, event: number) => string | undefined {
  const log = leanLog(traces);
  return log ? (index, event) => log.whoAt(log.reader.starts[index] + event) : (index, event) => traces[index].events[event].resource;
}
export const eventsIn = (trace: Trace): number => trace instanceof LeanTrace ? trace.size : trace.events.length;

const sizes = new WeakMap<readonly Trace[], number>();
/** Round NU: how many events the cases have, added up once: every view asks for it. */
export function eventsOf(traces: readonly Trace[]): number {
  let all = sizes.get(traces);
  if (all === undefined) { all = 0; for (const trace of traces) all += eventsIn(trace); sizes.set(traces, all); }
  return all;
}

const logs = new WeakMap<object, LeanCases>();
/** Round NT: all cases of a log are read: what goes through every event of it can do so by the numbers. */
export function keepLean(traces: readonly Trace[], log: LeanCases): void { logs.set(traces, log); }
export const leanLog = (traces: object): LeanCases | null => logs.get(traces) ?? null;
/** Round NY: the big log that all of these cases are of, in whatever order and however many of them; null where there is none. */
export function logOf(traces: readonly Trace[]): LeanCases | null {
  const whole = leanLog(traces), first = traces[0];
  if (whole || !(first instanceof LeanTrace)) return whole;
  return traces.every((trace) => trace instanceof LeanTrace && trace.log === first.log) ? first.log : null;
}
/** Round NY: whether each value of a column meets a test, asked once for a value however many events have it. */
export function testedOnce({ numbers, texts, at }: ValueMarks, test: (text: string) => boolean): (event: number) => boolean {
  if (!texts) {
    let last = NaN, met = false;
    return (event) => { const number = numbers[event]; if (number !== last) { last = number; const text = at(event); met = !!text && test(text); } return met; };
  }
  const known = new Uint8Array(texts.length + 1);
  return (event) => { const number = numbers[event]; return (known[number] ||= number && texts[number - 1] && test(texts[number - 1]) ? 2 : 1) === 2; };
}
/** Round NY: tells every text of a column, one of many events once (or, where nearly each has its own, once for each run of them). */
export function tellTexts({ numbers, texts, at }: ValueMarks, tell: (text: string) => void): void {
  if (texts) { for (const text of texts) if (text) tell(text); return; }
  let last = NaN;
  for (let event = 0; event < numbers.length; event++) { const number = numbers[event]; if (number === last) continue; last = number; const text = at(event); if (text) tell(text); }
}
