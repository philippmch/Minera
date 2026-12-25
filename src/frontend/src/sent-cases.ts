// Round NV: a big log's cases as the server sends them for it: numbers, as lean-cases.ts keeps them.
//
// The cases of 3.1 million events came as 250 MB of JSON, and the page and each helper thread made their numbers out of
// it, all cores at work for 10 s before all cases could be listed. The server has the log in memory and makes the numbers
// itself (case_columns.cpp; the layout is told in analysis_json_traces.hpp); here they are taken as they are. What it
// cannot tell in this way it answers in JSON as before, so that a reader has to look at the first byte.
import { ColumnReader, ReadColumn, type CaseTexts, type ReadColumns } from "./coded-cases";
import { keepRead, type CodedColumn } from "./event-codes";
import { parseInstant } from "./log-clock";
import { keepLean, LeanCases, LeanColumn, LongTexts, NamedField, TimeTexts, type LeanLayout } from "./lean-cases";
import type { Slices } from "./slices";
import { formOfTime } from "./time-forms";
import type { Trace } from "./types";

/** The first byte of such an answer; JSON begins with "{". */
const MARK = 77;
const OPENING = 16;
/** Texts put together that are read, and cases made, before the page has a turn. */
const PIECES_AT_ONCE = 32, CASES_AT_ONCE = 20_000;

export const isColumns = (first: Uint8Array): boolean => first[0] === MARK;

interface TextsSent { count: number; starts: number; at: number; pieces: number[]; }
interface NamedSent { numbers: number; texts: [number, number]; }
type ColumnSent = { key: string } & ({ codes: number; texts: [number, number]; empties?: number } | { byCase: boolean; form: string; times: number } | { byCase: boolean; numbers: number; texts: TextsSent });
interface Header {
  trace_count: number; event_count: number;
  starts: number; steps: number; ids: TextsSent; attributes?: [number, number][];
  instants: number; form?: string; stamps?: TextsSent;
  who?: NamedSent; lifecycles?: NamedSent;
  layouts: number[][]; laid: number; columns: ColumnSent[];
}

/** The bytes of such an answer, put where they belong as they come. */
export class ColumnsBody {
  private readonly opening = new Uint8Array(OPENING);
  private parts: Uint8Array<ArrayBuffer>[] = [this.opening];
  private part = 0;
  private filled = 0;
  /** Bytes of numbers and texts, once the first of them have come. */
  size = 0;

  add(piece: Uint8Array): void {
    let from = 0;
    while (from < piece.length) {
      const into = this.parts[this.part];
      if (!into) throw new Error("The backend sent more than its cases.");
      const taken = Math.min(into.length - this.filled, piece.length - from);
      into.set(from || taken < piece.length ? piece.subarray(from, from + taken) : piece, this.filled);
      from += taken;
      this.filled += taken;
      this.goOn();
    }
  }
  private goOn(): void {
    while (this.part < this.parts.length && this.filled === this.parts[this.part].length) {
      if (this.parts[this.part] === this.opening) {
        const sizes = new DataView(this.opening.buffer), at = [4, 8, 12].map((place) => sizes.getUint32(place, true));
        this.parts.push(...at.map((size) => new Uint8Array(size)));
        this.size = at[1] + at[2];
      }
      this.part++;
      this.filled = 0;
    }
  }
  /** Header, numbers and texts, once all have come. */
  get whole(): [Uint8Array, Uint8Array<ArrayBuffer>, Uint8Array] | null { return this.part === 4 ? [this.parts[1], this.parts[2], this.parts[3]] : null; }
}

/** What such an answer says before its cases are made. */
export function columnsHead(body: ColumnsBody): Record<string, unknown> | null {
  try { return body.whole && JSON.parse(new TextDecoder().decode(body.whole[0])) as Record<string, unknown>; } catch { return null; }
}

/** The cases of such an answer, with all that is kept beside them; null where a step has no name among `activities`. */
export function* columnsCases(body: ColumnsBody, head: Record<string, unknown>, activities: number): Slices<Trace[] | null> {
  const [, numbers, bytes] = body.whole!, buffer = numbers.buffer, sent = head as unknown as Header, { trace_count: cases, event_count: events } = sent;
  const decoder = new TextDecoder("utf-8", { ignoreBOM: true }), read = ([at, size]: readonly [number, number]) => JSON.parse(decoder.decode(bytes.subarray(at, at + size))) as unknown;
  const list = (place: readonly [number, number]) => read(place) as string[];
  const doubles = (at: number) => new Float64Array(buffer, at, events), places = (at: number) => new Uint32Array(buffer, at, events);
  function* longTexts({ count, starts, at, pieces }: TextsSent): Slices<LongTexts> {
    const texts: string[] = [];
    for (let piece = 0; piece + 1 < pieces.length; piece++) {
      texts.push(decoder.decode(bytes.subarray(at + pieces[piece], at + pieces[piece + 1])));
      if (piece % PIECES_AT_ONCE === PIECES_AT_ONCE - 1) yield;
    }
    return LongTexts.of(texts, new Uint32Array(buffer, starts, count));
  }

  const starts = new Int32Array(buffer, sent.starts, cases + 1), steps = new Int32Array(buffer, sent.steps, events);
  let last = -1;
  for (let at = 0; at < events; at++) if (steps[at] > last) last = steps[at];
  if (last >= activities) return null;
  const reader = new ColumnReader(events, cases, { starts, steps });
  yield;

  const coded = new Map<string, CodedColumn>(), byCase = new Map<string, CaseTexts>(), left: string[] = [], columns: LeanColumn[] = [];
  for (const own of sent.columns) {
    const { key } = own;
    if ("codes" in own) {
      const codes = new Uint16Array(buffer, own.codes, events), texts = list(own.texts);
      columns.push(new LeanColumn(reader, ReadColumn.of(reader, key, codes, texts), { empties: own.empties === undefined ? null : new Uint8Array(buffer, own.empties, events) }));
      if (texts.length) coded.set(key, { codes, texts });
    } else {
      const column = new LeanColumn(reader, ReadColumn.of(reader, key, null, []), "times" in own ? { times: new TimeTexts(formOfTime(own.form)!, doubles(own.times)) } : { numbers: places(own.numbers), texts: yield* longTexts(own.texts) });
      columns.push(column);
      if (own.byCase) {
        const texts = new Array<string | null>(cases);
        for (let index = 0; index < cases; index++) { texts[index] = starts[index] < starts[index + 1] ? column.at(starts[index]) || null : null; if (index % CASES_AT_ONCE === CASES_AT_ONCE - 1) yield; }
        byCase.set(key, texts);
      } else left.push(key);
    }
    yield;
  }
  const layouts = sent.layouts.map((own, place): LeanLayout => { const keys = own.map((column) => sent.columns[column].key); return { number: place + 1, keys, blank: Object.fromEntries(keys.map((key) => [key, null])), columns: own.map((column) => columns[column]) }; });
  const field = (own: NamedSent | undefined) => own ? new NamedField(events, places(own.numbers), list(own.texts)) : new NamedField(events);
  const instants = doubles(sent.instants), stamps = sent.stamps ? yield* longTexts(sent.stamps) : null;
  if (stamps) for (let at = 0; at < events; at++) {
    // Written as the server does not read them.
    if (Number.isNaN(instants[at])) instants[at] = parseInstant(stamps.at(at + 1)) ?? NaN;
    if (at % CASES_AT_ONCE === CASES_AT_ONCE - 1) yield;
  }
  const log = new LeanCases(reader, {
    laidOut: new Int32Array(buffer, sent.laid, events), instants, form: sent.form === undefined ? null : formOfTime(sent.form), stamps,
    who: field(sent.who), lifecycles: field(sent.lifecycles), layouts, columns: new Map(sent.columns.map(({ key }, place) => [key, columns[place]])),
  });
  yield;

  const ids = yield* longTexts(sent.ids), attributes: unknown[] = [];
  for (const piece of sent.attributes ?? []) { for (const own of read(piece) as unknown[]) attributes.push(own); yield; }
  const traces = new Array<Trace>(cases);
  for (let index = 0; index < cases; index++) {
    traces[index] = log.end(ids.at(index + 1), (attributes[index] || undefined) as Record<string, string | null> | undefined);
    if (index % CASES_AT_ONCE === CASES_AT_ONCE - 1) yield;
  }
  keepRead(traces, { starts, steps, width: last + 1, coded, byCase, left } satisfies ReadColumns);
  keepLean(traces, log);
  return traces;
}
