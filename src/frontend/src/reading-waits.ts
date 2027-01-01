// Round LM-C344: how long it takes from the step on at which a number was read, or until it, from which number on.
//
// Parcels that weigh 25 kg or more at the sorting wait three days for the van that takes them, the others one. Each step has its own number
// there, so that no column of the case says it: the report had "Cases with Weight of 30 or more take longer: typically 3.8 days, the others
// 3.3", and "In short" nothing at all. Here each wait beside a step, and the step itself, is held against the number read at that step.
import { restatesSpan, type AttributeBreakdown, type AttributeValueRow, type SpanMeasure } from "./attribute-breakdown";
import type { CombinedCause } from "./combined-causes";
import type { ComparisonText } from "./compare";
import { caseStarts } from "./event-codes";
import { leastGap, leastOfWaits } from "./least-gap";
import type { SheetTable } from "./sheet-export";
import { bandWords, belowWords, fromWords } from "./number-bands";
import { Counts } from "./step-counts";
import type { LogCases } from "./over-time";
import { numbersReadSlices, readsNumbers } from "./readings";
import type { SaidOutcome } from "./said-outcomes";
import { inChunks, type Slices } from "./slices";
import { inOrder } from "./sorted";
import { jumpOfSlices } from "./step-limits";
import { middleOf } from "./timing-overview";
import { type Beside, type BesideWait, besideWords, casesWith } from "./two-numbers";
import type { Trace } from "./types";

/** From the step with the number to the next one, from the one before to it, and the step itself; round LM-C345: and all of the case. */
export type ReadingWay = "after" | "before" | "work" | "whole";
/** With `key` of `from` or more (`above`), of less, or from `from` to under `until`, at `step`: how long it typically takes (seconds) beside the other times. `ids`: the cases, by their places. */
export interface ReadingWait { key: string; from: number; until?: number; above: boolean; way: ReadingWay; step: number; /** The step at the other end of the wait. */ other: number | null; times: number; median: number; others: number; othersMedian: number; /** All the time beyond the others' (seconds). */ lost: number; ids: Int32Array; /** Round LM-C345: not the number itself, but how far it is from another one. */ beside?: Beside; }

/** Columns, and pairs of steps, looked at; findings told. */
const MOST_COLUMNS = 6, MOST_PAIRS = 16, TOLD = 2;
/** Different numbers of a column at least. */
const FEWEST_NUMBERS = 5;
/** Times on either side of the limit; how many times as long one of them takes as the other. */
const FEWEST = 30, LONGER = 1.5;
/** Times looked at for the limit. */
const SAMPLED = 20_000;

export function* readingWaitSlices(traces: readonly Trace[], { table }: Pick<LogCases, "table">, breakdowns: readonly AttributeBreakdown[], measure: SpanMeasure): Slices<ReadingWait[]> {
  const { names, offsets, steps, ends, starts } = table, size = table.ids.length, width = names.length, columns = breakdowns.filter((entry) => readsNumbers(entry, FEWEST_NUMBERS)).slice(0, MOST_COLUMNS);
  if (!columns.length || caseStarts(traces)[size] !== offsets[size]) return [];
  const begun = (at: number): number => starts && starts[at] <= ends[at] ? starts[at] : ends[at];
  const pairs = new Counts(width * width), works = new Int32Array(width);
  yield* inChunks(size, (from, to) => { for (let index = from; index < to; index++) for (let at = offsets[index]; at < offsets[index + 1]; at++) {
    if (starts && starts[at] < ends[at]) works[steps[at]]++;
    if (at > offsets[index] && begun(at) >= ends[at - 1]) pairs.add(steps[at - 1] * width + steps[at]);
  } });
  const asked = [...pairs].filter(([, times]) => times >= 2 * FEWEST).sort((a, b) => b[1] - a[1]).slice(0, MOST_PAIRS).map(([pair]) => pair), worked = names.map((_, step) => step).filter((step) => works[step] >= 2 * FEWEST).sort((a, b) => works[b] - works[a]).slice(0, MOST_PAIRS);
  const placeOf = new Map(asked.map((pair, place) => [pair, place])), workOf = new Map(worked.map((step, place) => [step, asked.length + place]));
  if (!asked.length && !worked.length) return [];
  // The events that end each of those times, one after the other for each, and how long they are.
  const ofPair: number[][] = [...asked, ...worked].map(() => []), least = leastOfWaits(leastGap(table)), found: ReadingWait[] = [];
  yield* inChunks(size, (from, to) => { for (let index = from; index < to; index++) for (let at = offsets[index]; at < offsets[index + 1]; at++) {
    const work = starts && starts[at] < ends[at] ? workOf.get(steps[at]) : undefined, pair = at > offsets[index] && begun(at) >= ends[at - 1] ? placeOf.get(steps[at - 1] * width + steps[at]) : undefined;
    if (work !== undefined) ofPair[work].push(at);
    if (pair !== undefined) ofPair[pair].push(at);
  } });
  const took = ofPair.map((events, place) => Float64Array.from(events, (at) => place < asked.length ? measure(ends[at - 1], begun(at)) : measure(begun(at), ends[at])));
  const middles = took.map((seconds) => middleOf(inOrder(seconds.slice())));
  for (const { key } of columns) {
    const numbers = yield* numbersReadSlices(traces, offsets, key), own: ReadingWait[] = [];
    for (const [place, events] of ofPair.entries()) for (const way of place < asked.length ? ["after", "before"] as const : ["work"] as const) {
      yield;
      const seconds = took[place], numberOf = (one: number) => numbers[way === "after" ? events[one] - 1 : events[one]], stride = Math.max(1, Math.ceil(events.length / SAMPLED)), read: number[] = [];
      for (let one = 0; one < events.length; one += stride) if (!Number.isNaN(numberOf(one))) read.push(one);
      if (read.length < 2 * FEWEST || restatesSpan(read.length, (one) => String(numberOf(read[one])), (one) => seconds[read[one]], 1)) continue;
      const jump = yield* jumpOfSlices(read.map(numberOf), (one) => seconds[read[one]] > middles[place] ? 1 : 0);
      if (!jump) continue;
      const { at: from, until } = jump, sides: number[][] = [[], []], beyond: number[][] = [[], []];
      for (let one = 0; one < events.length; one++) { const number = numberOf(one); if (!Number.isNaN(number)) { const side = Number(until === undefined ? number >= from : number >= Math.min(from, until) && number < Math.max(from, until)); sides[side].push(seconds[one]); beyond[side].push(events[one]); } }
      const [below, over] = sides.map((side) => middleOf(inOrder(Float64Array.from(side))));
      const slow = over > below ? 1 : 0, median = Math.max(over, below), othersMedian = Math.min(over, below), times = sides[slow].length, others = sides[1 - slow].length;
      // Within a range it is told of the range alone: "from 5 to 10 it is shorter" has no simple other side.
      if (Math.min(times, others) < FEWEST || until !== undefined && !slow || median < LONGER * othersMedian || median - othersMedian < least(median, othersMedian)) continue;
      const mean = (of: readonly number[]) => of.reduce((sum, one) => sum + one, 0) / of.length, pair = asked[place], [first, last] = place < asked.length ? [Math.floor(pair / width), pair % width] : [worked[place - asked.length], null];
      own.push({ key, from: until === undefined ? from : Math.min(from, until), ...(until === undefined ? {} : { until: Math.max(from, until) }), above: Boolean(slow), way, step: way === "before" ? last! : first, other: way === "work" ? null : way === "before" ? first : last, times, median, others, othersMedian,
        lost: (mean(sides[slow]) - mean(sides[1 - slow])) * times, ids: casesOf(beyond[slow], offsets) });
    }
    // A number that stays the same from one step to the next says the same of the wait between them at both ends; of each column the wait most time is lost at.
    own.sort((a, b) => b.lost - a.lost);
    if (own[0]) found.push(own[0]);
  }
  return found.sort((a, b) => b.lost - a.lost).slice(0, TOLD);
}

/** Round LM-C345: those of two numbers held against each other (two-numbers.ts) among them; of a wait from one step to another the one more time is lost by. */
export function withBesideWaits(waits: readonly ReadingWait[], beside: readonly BesideWait[]): ReadingWait[] {
  const all = [...waits, ...beside.map(({ step, ...item }): ReadingWait => ({ ...item, key: item.beside.key, from: item.beside.limit, above: item.beside.above, way: step === null ? "whole" : "after", step: step ?? 0 }))].sort((a, b) => b.lost - a.lost);
  const sameWait = (one: ReadingWait, two: ReadingWait) => { const [from, to] = [one, two].map(({ way, step, other }) => way === "before" ? `${other} ${step}` : `${step} ${other}`); return from === to && [one, two].every(({ way }) => way === "after" || way === "before"); };
  return all.filter((item, at) => !all.slice(0, at).some((other) => (item.beside || other.beside) && (other.key === item.key || sameWait(other, item)))).slice(0, TOLD);
}

/** The cases some events are of, each once. */
function casesOf(events: readonly number[], offsets: Int32Array): Int32Array {
  const ids: number[] = [];
  let index = 0;
  for (const at of events) { while (offsets[index + 1] <= at) index++; if (ids.at(-1) !== index) ids.push(index); }
  return Int32Array.from(ids);
}

/** "Weight of 25 or more", "Temperature of 2 to under 8". */
export function readingLimitWords({ key, from, until, above, beside, step }: Pick<ReadingWait, "key" | "from" | "until" | "above" | "beside"> & { step?: number }, names: readonly string[] = []): string {
  if (beside) return besideWords(beside, names, true, step).join("");
  const number = (value: number) => value.toLocaleString("en-US", { maximumFractionDigits: 2 });
  return `${key} ${until === undefined ? bandWords(above ? fromWords(from) : belowWords(from)) : `of ${number(from)} to under ${number(until)}`}`;
}
export const readingWaitCases = (item: ReadingWait, names: readonly string[]): string => `cases ${casesWith(item.beside)}${item.beside ? besideWords(item.beside, names).join("") : `${readingLimitWords(item, names)} at “${names[item.step]}”`}`;

/** "From “Checked” with Temperature of 70 or more to “Approved” it typically takes 3.8 days, otherwise 1.1 days." */
export function readingWaitSentence(item: ReadingWait, names: readonly string[], duration: (seconds: number) => string): ComparisonText[] {
  const { way, step, other, median, othersMedian } = item, own = `“${names[step]}”`, beside = other === null ? "" : other === step ? "doing it again" : `“${names[other]}”`, words = readingLimitWords(item, names), end = `, otherwise ${duration(othersMedian)}.`;
  if (way === "whole") return [`Cases ${casesWith(item.beside)}`, { b: words }, ` typically take ${duration(median)}${end}`];
  // Round LM-C348: that is of the case, not of the step.
  if (item.beside?.by === "again") return [`From ${own} to ${beside} it typically takes ${duration(median)} in cases `, { b: words }, end];
  return way === "work" ? [`${own} with `, { b: words }, ` typically takes ${duration(median)}${end}`]
    : way === "after" ? [`From ${own} with `, { b: words }, ` to ${beside} it typically takes ${duration(median)}${end}`]
    : [`From ${other === step ? own : beside} to ${other === step ? "doing it again" : own} with `, { b: words }, ` it typically takes ${duration(median)}${end}`];
}

/** The same as rows of a sheet. */
export const readingWaitTable = (items: readonly ReadingWait[], names: readonly string[]): SheetTable => ({
  name: "Longer from a number on",
  about: "From which number on, read at a step, the wait before or after that step or the step itself takes longer",
  columns: [{ header: "Number" }, { header: "Read at" }, { header: "Time" }, { header: "Times", kind: "count" }, { header: "Median (hours)", kind: "hours" }, { header: "Other times", kind: "count" }, { header: "Median of the others (hours)", kind: "hours" }],
  rows: items.map((item) => { const { step, other, way, times, median, others, othersMedian } = item, beside = other === null ? "" : `“${names[other]}”`; return [readingLimitWords(item, names), way === "whole" ? "" : names[step], way === "whole" ? "the whole case" : way === "work" ? "the step itself" : way === "after" ? `from there to ${beside}` : `from ${beside} to there`, times, median / 3600, others, othersMedian / 3600]; }),
});

/** Whether what comes next is told of `key` from which number on, of the step `next` where it is given. */
export const nextLimitTold = (said: readonly SaidOutcome[], names: readonly string[]): ((key: string, next?: number) => boolean) => {
  const limits = said.filter(({ next, on, keep }) => next && on !== undefined && keep?.row.band);
  return (key, to) => limits.some((item) => item.key === key && (to === undefined || item.value === names[to]));
};
/** What goes with things only together, without what comes behind one number on a step where it is told from which number on it does. */
export const withoutNumberCauses = (combined: readonly CombinedCause[], told: (key: string, next?: number) => boolean): CombinedCause[] =>
  combined.filter(({ causes: [cause, other], comes }) => other || !comes || cause.kind !== "on" || !/^“[\d.]+”$/u.test(cause.words) || !told(cause.key, comes.step));
/** What is told of each number by itself, without the columns of which it is told from which number on it takes longer. `ranges`: nor of a range of them. */
export const withoutReadNumbers = <T extends { key: string; row?: Pick<AttributeValueRow, "band"> }>(items: readonly T[], keys: ReadonlySet<string>, ranges = false): T[] => items.filter(({ key, row }) => !keys.has(key) || row?.band && !ranges);
