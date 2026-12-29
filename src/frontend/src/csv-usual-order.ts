// Round LM-C89: steps of one day in no order.
//
// A table that keeps days, not times, has several steps of a case on one day
// and nothing that says which came first; they stood in the order of the
// file's rows, without a word. A permit office's 400 cases of four steps in
// one order opened with 14 variants and paths leading back that nobody took.
// Where steps have a day of their own, the log shows which one usually comes
// first: one click puts those that share a day in that order too.
import { csvHeaderNames, csvRecords } from "./app-logic";
import type { OrderColumns } from "./csv-newest-first";
import { forEachPieceOf } from "./csv-date-time";
import { keepStepsTogether } from "./csv-step-marks";
import { leanLog } from "./lean-cases";
import { inChunks, inSlices, type Slices } from "./slices";
import { dayFirstColumn, parseStartTime } from "./step-durations";

/** An event as it is placed: its step, and a time that is the same for steps nothing tells apart. */
export interface Placed<S> { step: S; when: string | number }
/** Cases that must show a pair's order, and the share of them that must agree. */
const ENOUGH_CASES = 5, AGREED = 0.8;
/** Kinds of step of one case that are compared with each other. */
const MOST_KINDS = 60;

/** The times at which a case has one step more than once: rework within a day, whose order no other case tells. */
function repeating<S>(events: readonly Placed<S>[]): Set<string | number> {
  const seen = new Map<string | number, Set<S>>(), again = new Set<string | number>();
  for (const { step, when } of events) { let steps = seen.get(when); if (!steps) seen.set(when, steps = new Set()); if (steps.has(step)) again.add(when); steps.add(step); }
  return again;
}

/** Round PY: what UsualOrder.learn found, to be sent to another thread and added up. */
export type LearnedOrder<S> = ReadonlyMap<S, ReadonlyMap<S, number>>;

/** How often each step was first reached before each other one, on days of their own. */
export class UsualOrder<S> {
  private before = new Map<S, Map<S, number>>();
  /** Steps at one time that stand as they usually come, and against it. */
  right = 0; wrong = 0;
  /** The same of steps at different times: how often cases go another way for real. */
  private kept = 0; private against = 0;
  private count(a: S, b: S): number { return this.before.get(a)?.get(b) ?? 0; }

  learn(events: readonly Placed<S>[]): void {
    const first = new Map<S, string | number>();
    for (const { step, when } of events) { const known = first.get(step); if (known === undefined || when < known) first.set(step, when); }
    if (first.size > MOST_KINDS) return;
    const steps = [...first];
    for (let i = 0; i < steps.length; i++) for (let j = i + 1; j < steps.length; j++) {
      const [a, at] = steps[i], [b, then] = steps[j];
      if (at === then) continue;
      const [one, other] = at < then ? [a, b] : [b, a];
      let row = this.before.get(one);
      if (!row) this.before.set(one, row = new Map());
      row.set(other, (row.get(other) ?? 0) + 1);
    }
  }
  learned(): LearnedOrder<S> { return this.before; }
  add(learned: LearnedOrder<S>): void {
    for (const [one, others] of learned) {
      let row = this.before.get(one);
      if (!row) this.before.set(one, row = new Map());
      for (const [other, times] of others) row.set(other, (row.get(other) ?? 0) + times);
    }
  }
  /** Below 0 where `a` usually comes before `b`, above where after; 0 where the cases do not say. */
  compare(a: S, b: S): number {
    if (a === b) return 0;
    const forth = this.count(a, b), back = this.count(b, a), all = forth + back;
    return all < ENOUGH_CASES ? 0 : forth >= AGREED * all ? -1 : back >= AGREED * all ? 1 : 0;
  }
  /** The places of `events` (steps at one time) in their usual order; steps no case tells apart keep theirs. */
  arranged(events: readonly S[]): number[] {
    const score = events.map((step) => events.reduce((sum, other) => sum + this.compare(step, other), 0));
    return events.map((_, at) => at).sort((a, b) => score[a] - score[b] || a - b);
  }
  /** Counts how the steps of a case (in order) stand to their usual order. */
  look(events: readonly Placed<S>[]): boolean {
    const wrong = this.wrong, again = repeating(events);
    for (let i = 1; i < events.length; i++) {
      const order = this.compare(events[i - 1].step, events[i].step);
      if (!order) continue;
      if (events[i - 1].when !== events[i].when) { if (order < 0) this.kept++; else this.against++; }
      else if (again.has(events[i].when)) continue;
      else if (order < 0) this.right++; else this.wrong++;
    }
    return this.wrong > wrong;
  }
  /** Whether the steps at one time stand in no order: against the usual one well beyond what cases do for real. */
  get mixed(): boolean {
    const tied = this.right + this.wrong, apart = this.kept + this.against;
    return this.wrong >= 10 && this.wrong >= tied * ((apart ? this.against / apart : 0) + 0.1);
  }
}

const sharesTime = (events: readonly Placed<number>[]): boolean => { for (let i = 1; i < events.length; i++) if (events[i].when === events[i - 1].when) return true; return false; };

export interface UnorderedSteps { cases: number; of: number }
type Traces = readonly { events: readonly { activity: number; timestamp?: string | null }[] }[];
/** The cases whose steps at one time stand against their usual order; null where there are too few to say. */
export function* unorderedStepsSlices(traces: Traces): Slices<UnorderedSteps | null> {
  const order = new UsualOrder<number>(), lean = leanLog(traces), alike = lean?.alike;
  // Round NT: a big log's times by their numbers, where they are written alike.
  const placed: (index: number) => Placed<number>[] = alike ? (index) => {
    const { starts, steps } = lean!.reader, events: Placed<number>[] = [];
    for (let at = starts[index]; at < starts[index + 1]; at++) events.push({ step: steps[at], when: alike[at] });
    return events;
  } : (index) => traces[index].events.flatMap(({ activity, timestamp }) => timestamp ? [{ step: activity, when: timestamp }] : []);
  // First whether steps share a time at all: how they usually come is of no use else.
  let shared = false, cases = 0;
  yield* inChunks(traces.length, (from, to) => { for (let index = from; index < to && !shared; index++) shared = sharesTime(placed(index)); });
  if (!shared) return null;
  yield* inChunks(traces.length, (from, to) => { for (let index = from; index < to; index++) order.learn(placed(index)); });
  yield* inChunks(traces.length, (from, to) => { for (let index = from; index < to; index++) if (order.look(placed(index))) cases++; });
  return order.mixed && cases >= traces.length * 0.02 ? { cases, of: traces.length } : null;
}

/** Which of a case's events (each at a place of its own) stands where once those at one time are in their usual order: [place, the place it comes from], for those that move. */
export function usualMoves<S>(events: ReadonlyArray<Placed<S> & { place: number }>, order: UsualOrder<S>): Array<[number, number]> {
  const times = new Map<string | number, Array<Placed<S> & { place: number }>>(), again = repeating(events), moves: Array<[number, number]> = [];
  for (const event of events) { const list = times.get(event.when); if (list) list.push(event); else times.set(event.when, [event]); }
  for (const group of times.values()) {
    if (group.length < 2 || again.has(group[0].when)) continue;
    order.arranged(group.map((event) => event.step)).forEach((source, index) => { if (source !== index) moves.push([group[index].place, group[source].place]); });
  }
  return moves;
}
export const usualOrderText = (cases: number) => `Steps of a case at the same time are in the order they usually come in (${cases.toLocaleString("en-US")} ${cases === 1 ? "case" : "cases"} changed).`;

/** The records with the steps of a case at one time in their usual order, among the places they stand at. */
export function* usuallyOrderedSlices(records: readonly string[], delimiter: string, at: { id: number; step: number; time: number }): Slices<{ rows: string[]; cases: number }> {
  const cases = new Map<string, Array<{ place: number; step: string; when: number }>>();
  let dayFirst = false;
  yield* inChunks(records.length, (from, to) => {
    const cells = records.slice(from, to).map((record) => csvHeaderNames(record, delimiter));
    if (!from) dayFirst = dayFirstColumn(records.slice(0, 1000).map((record) => csvHeaderNames(record, delimiter)[at.time] ?? ""));
    cells.forEach((row, i) => {
      const when = parseStartTime(row[at.time] ?? "", dayFirst), id = (row[at.id] ?? "").trim();
      if (!id || !Number.isFinite(when)) return;
      const item = { place: from + i, step: (row[at.step] ?? "").trim(), when }, list = cases.get(id);
      if (list) list.push(item); else cases.set(id, [item]);
    });
  });
  const order = new UsualOrder<string>(), all = [...cases.values()], rows = [...records];
  yield* inChunks(all.length, (from, to) => { for (const events of all.slice(from, to)) order.learn(events); });
  let changed = 0;
  yield* inChunks(all.length, (from, to) => {
    for (const events of all.slice(from, to)) {
      const moves = usualMoves(events, order);
      for (const [place, from] of moves) rows[place] = records[from];
      if (moves.length) changed++;
    }
  });
  return { rows, cases: changed };
}

/** The table with the steps of a case at one time in their usual order; `apart` is the file as picked, to go back to. */
export async function fileInUsualOrder(file: File, delimiter: string, columns: OrderColumns, apart: File): Promise<File> {
  const records: string[] = [];
  let header = "";
  await forEachPieceOf(file, (text) => { const [first, ...rows] = csvRecords(text, false, Number.POSITIVE_INFINITY); header ||= first; for (const row of rows) records.push(row); });
  const names = csvHeaderNames(header, delimiter), { rows, cases } = await inSlices(usuallyOrderedSlices(records, delimiter, { id: names.indexOf(columns.id), step: names.indexOf(columns.step), time: names.indexOf(columns.time) }));
  const parts: string[] = [`${header}\n`];
  for (let start = 0; start < rows.length; start += 20_000) parts.push(`${rows.slice(start, start + 20_000).join("\n")}\n`);
  const written = new File(parts, file.name, { type: file.type || "text/csv", lastModified: file.lastModified });
  keepStepsTogether(written, { apart, text: usualOrderText(cases), back: "Keep the order of the file" });
  return written;
}
