// Round SV: a step that waits for the last of several others.
//
// A bank looks at a loan once the appraisal, the title report and the proof of income are there. They are asked for on the same day, and every table of the app named the wait for each of them;
// which of them the loan was waiting for in the end, and how much sooner it would have gone on without that one, stood nowhere. Of each case it is asked here which came last, and how long
// after the one before it: that is what it takes longer because of the last one, and no day of what the others take is.
import type { SpanMeasure } from "./attribute-breakdown";
import type { ComparisonText } from "./compare";
import type { FlatCases } from "./flat-cases";
import { numberList, placeList } from "./number-list";
import { shareText } from "./share-words";
import { hours, type SheetTable } from "./sheet-export";
import { inChunks, sharedSlices, type Slices } from "./slices";
import { ascending } from "./sorted";
import { stepJoinSlices } from "./step-spans";
import { middleOf } from "./timing-overview";

/** One of the steps waited for: in so many cases it is the last, then half of them this long after the others (seconds), and what that comes to for each case, those it is not the last in counted too. */
export interface LastOne { step: number; cases: number; median: number; each: number; /** The places of the cases it is last in. */ ids: Int32Array; }
export interface LastOfSeveral { to: number; /** The cases that come to the step after two or more of them, and how long they take in all on average. */ cases: number; took: number; /** The one that costs most first. */ from: readonly LastOne[]; }

/** The steps that wait for several others, those where the last one costs the cases most first. */
export function lastOfSeveralSlices(table: FlatCases, measure: SpanMeasure): Slices<LastOfSeveral[]> {
  return lastOnesOf(table, [measure], () => lastOnes(table, measure));
}
const lastOnesOf = sharedSlices<LastOfSeveral[]>();

function* lastOnes(table: FlatCases, measure: SpanMeasure): Slices<LastOfSeveral[]> {
  const { offsets, steps, ends, starts, ids, names } = table, out: LastOfSeveral[] = [];
  for (const { to, from } of yield* stepJoinSlices(table)) {
    const place = new Int32Array(names.length).fill(-1), own = from.map(() => ({ waits: numberList(), ids: placeList() })), done = new Float64Array(from.length);
    from.forEach((step, at) => { place[step] = at; });
    let cases = 0, took = 0;
    yield* inChunks(ids.length, (lower, upper) => { for (let index = lower; index < upper; index++) {
      done.fill(NaN);
      let at = offsets[index];
      // Done twice, it is there the last time before the step that waits.
      for (; at < offsets[index + 1] && steps[at] !== to; at++) { const one = place[steps[at]]; if (one >= 0) done[one] = ends[at]; }
      if (at === offsets[index + 1]) continue;
      let last = -1, before = NaN;
      for (let one = 0; one < done.length; one++) { if (Number.isNaN(done[one])) continue; if (last < 0) last = one; else if (done[one] > done[last]) { before = done[last]; last = one; } else if (!(before >= done[one])) before = done[one]; }
      if (Number.isNaN(before)) continue;
      const first = offsets[index], end = offsets[index + 1] - 1, began = starts && starts[first] <= ends[first] ? starts[first] : ends[first];
      cases++; took += ends[end] > began ? measure(began, ends[end]) : 0;
      // Two that come at once wait for neither.
      if (done[last] > before) { own[last].waits.push(measure(before, done[last])); own[last].ids.push(index); }
    } });
    if (!cases) continue;
    out.push({ to, cases, took: took / cases, from: own.map(({ waits, ids: last }, at) => { const all = ascending(waits.all()); return { step: from[at], cases: all.length, median: all.length ? middleOf(all) : 0, each: all.reduce((sum, wait) => sum + wait, 0) / cases, ids: last.all() }; }).sort((a, b) => b.each - a.each || a.step - b.step) });
  }
  return out.sort((a, b) => b.from[0].each * b.cases - a.from[0].each * a.cases);
}

/** "cases in which “Appraisal received” is the last thing “Underwriting started” waits for", as a filter names them. */
export const lastOfSeveralCases = ({ to, from: [most] }: LastOfSeveral, names: readonly string[]): string => `cases in which “${names[most.step]}” is the last thing “${names[to]}” waits for`;

/** The part of what cases take that waiting for the last one must make up for it to be told, and of the cases in which it is that one. */
const WORTH = 0.03, OFTEN = 0.2;
/** Those worth a line of their own: where one step is often what the next one waits for, and cases would be over sooner without that. */
export const toldLast = (found: readonly LastOfSeveral[]): LastOfSeveral[] => found.filter(({ from: [most], cases, took }) => most.each >= WORTH * took && most.cases >= OFTEN * cases);

const listed = (words: readonly string[]) => words.length < 3 ? words.join(" and ") : `${words.slice(0, -1).join(", ")} and ${words[words.length - 1]}`;
/** "“Underwriting started” waits for “Title report received”, “Income verified” and “Appraisal received”, which are done side by side. In 52% of the cases “Appraisal received” is the last of them, typically 1.9 days after the others: with it as soon as they are, cases would go on 1.1 days sooner on average." */
export function lastOfSeveralSentence({ to, cases, from }: LastOfSeveral, names: readonly string[], duration: (seconds: number) => string): ComparisonText[] {
  const [most] = from, all = from.map(({ step }) => step).sort((a, b) => a - b).map((step) => `“${names[step]}”`);
  return [`“${names[to]}” waits for ${listed(all)}, which go on side by side. `, { b: `“${names[most.step]}” is the last of them in ${shareText(most.cases, cases)} of the cases` }, `, typically ${duration(most.median)} after the others: if it were there as soon as they are, cases would go on ${duration(most.each)} sooner on average.`];
}

export const LAST_PART = "What a step waits for last";
export const lastOfSeveralTable = (found: readonly LastOfSeveral[], names: readonly string[], working: boolean): SheetTable => {
  const unit = working ? "working hours" : "hours";
  return { name: "What a step waits for last", columns: [{ header: "Step" }, { header: "Waits for" }, { header: "Cases", kind: "count" }, { header: "It is the last in", kind: "count" }, { header: `Then typically later than the others by (${unit})`, kind: "hours" }, { header: `All cases go on later by, on average (${unit})`, kind: "hours" }],
    rows: found.flatMap(({ to, cases, from }) => from.map((one) => [names[to], names[one.step], cases, one.cases, hours(one.median), hours(one.each)])) };
};
