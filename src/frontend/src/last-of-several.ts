// Round SV: a step that waits for the last of several others.
//
// A bank looks at a loan once the appraisal, the title report and the proof of income are there. They are asked for on the same day, and every table of the app named the wait for each of them;
// which of them the loan was waiting for in the end, and how much sooner it would have gone on without that one, stood nowhere. Of each case it is asked here which came last, and how long
// after the one before it: that is what it takes longer because of the last one, and no day of what the others take is.
import { saysNothing, type SpanMeasure } from "./attribute-breakdown";
import { kindColumns, NO_VALUE } from "./case-columns";
import { errorsAmong } from "./chance";
import { meansDiffer, type ComparisonText } from "./compare";
import type { FlatCases } from "./flat-cases";
import { UTC_CLOCK, type LogClock } from "./log-clock";
import { numberList, placeList } from "./number-list";
import { shareText } from "./share-words";
import { hours, type SheetTable } from "./sheet-export";
import { inChunks, sharedSlices, type Slices } from "./slices";
import { ascending } from "./sorted";
import { stepJoinSlices } from "./step-spans";
import { middleOf } from "./timing-overview";
import { waitingPeriodSlices, type WaitingPeriod } from "./waiting-period";

const DAY = 86_400_000;

/** One of the steps waited for: in so many cases it is the last, then half of them this long after the others (seconds), and what that comes to for each case, those it is not the last in counted too. */
export interface LastOne { step: number; cases: number; median: number; each: number; /** The places of the cases it is last in. */ ids: Int32Array; }
/** Round SW: the cases with one value of a column: in so many of them the first of `from` is the last, and what that comes to for each; and the others. */
export interface LastWith { label: string; value: string; cases: number; last: number; each: number; others: { cases: number; last: number; each: number }; }
export interface LastOfSeveral { to: number; /** The cases that come to the step after two or more of them, and how long they take in all on average. */ cases: number; took: number; /** The one that costs most first. */ from: readonly LastOne[];
  /** Round SW: the steps of `from` only some cases have, and all cases that come to the step. */ some?: readonly number[]; all?: number; /** Round SW: whose cases wait for the first one far longer than the others. */ most?: LastWith;
  /** Round SY: and it comes so many days after this step at the earliest (waiting-period.ts). */ period?: Pick<WaitingPeriod, "from" | "days">;
  /** Round TA: most of the wait for the last one goes by before this step, with which its own way begins. */ begins?: number; }

/** The steps that wait for several others, those where the last one costs the cases most first. */
export function lastOfSeveralSlices(table: FlatCases, measure: SpanMeasure, clock: LogClock = UTC_CLOCK): Slices<LastOfSeveral[]> {
  return lastOnesOf(table, [measure, clock], () => lastOnes(table, measure, clock));
}
const lastOnesOf = sharedSlices<LastOfSeveral[]>();

function* lastOnes(table: FlatCases, measure: SpanMeasure, clock: LogClock): Slices<LastOfSeveral[]> {
  const { offsets, steps, ends, starts, ids, names } = table, out: LastOfSeveral[] = [];
  const joins = yield* stepJoinSlices(table), periods = joins.length ? yield* waitingPeriodSlices(table, clock, measure) : [];
  for (const { to, from, some } of joins) {
    // Round SY: whatever comes before the neighbours' two weeks are over is not what the case was waiting for.
    const period = periods.find((item) => item.to === to);
    const place = new Int32Array(names.length).fill(-1), own = from.map(() => ({ waits: numberList(), ids: placeList(), since: numberList() })), done = new Float64Array(from.length);
    from.forEach((step, at) => { place[step] = at; });
    // Round SW: whether it is asked of a case, and which of the steps it has.
    const held = new Uint8Array(ids.length);
    let cases = 0, took = 0, all = 0;
    yield* inChunks(ids.length, (lower, upper) => { for (let index = lower; index < upper; index++) {
      done.fill(NaN);
      let at = offsets[index], over = -Infinity;
      // Done twice, it is there the last time before the step that waits.
      for (; at < offsets[index + 1] && steps[at] !== to; at++) { const one = place[steps[at]]; if (one >= 0) done[one] = ends[at]; if (steps[at] === period?.from) over = ends[at] + period.days * DAY; }
      if (at === offsets[index + 1]) continue;
      all++;
      let last = -1, before = NaN;
      for (let one = 0; one < done.length; one++) { if (Number.isNaN(done[one])) continue; if (last < 0) last = one; else if (done[one] > done[last]) { before = done[last]; last = one; } else if (!(before >= done[one])) before = done[one]; }
      if (Number.isNaN(before)) continue;
      if (over > before) before = Math.min(over, ends[at]);
      const first = offsets[index], end = offsets[index + 1] - 1, began = starts && starts[first] <= ends[first] ? starts[first] : ends[first];
      held[index] = 1; cases++; took += ends[end] > began ? measure(began, ends[end]) : 0;
      // Two that come at once wait for neither.
      if (done[last] > before) { own[last].waits.push(measure(before, done[last])); own[last].ids.push(index); own[last].since.push(before); }
    } });
    if (!cases) continue;
    const ones = own.map(({ waits, ids: last }, at) => { const sorted = ascending(waits.all()); return { at, step: from[at], cases: sorted.length, median: sorted.length ? middleOf(sorted) : 0, each: sorted.reduce((sum, wait) => sum + wait, 0) / cases, ids: last.all() }; }).sort((a, b) => b.each - a.each || a.step - b.step);
    const first = own[ones[0].at], most = ones[0].cases ? yield* mostOfAll(table, ones[0].step, held, first.ids.all(), first.waits.all(), NOTABLE * took / cases) : undefined, begins = ones[0].cases ? beginsLate(table, from, ones[0].step, first.ids.all(), first.since.all(), first.waits.all(), measure) : undefined;
    out.push({ to, cases, took: took / cases, from: ones.map(({ at: _, ...one }) => one), ...(some ? { some } : {}), all, ...(most ? { most } : {}), ...(period ? { period: { from: period.from, days: period.days } } : {}), ...(begins === undefined ? {} : { begins }) });
  }
  return out.sort((a, b) => b.from[0].each * b.cases - a.from[0].each * a.cases);
}

/** Round TA: the part of the cases that must come to a step meanwhile, and of the wait that must be over by then. */
const MEANWHILE = 0.75, MOST_OF_IT = 0.6;
/**
 * Round TA: "“Invoice entered” is the last of them in 85% of the cases, typically 4 days after the goods" read as if whoever enters invoices took four days: for all but hours of these the invoice had not come in yet. The first
 * step cases come to between the others and the last one, where most of the wait is over by then.
 */
function beginsLate({ offsets, steps, ends, names }: FlatCases, from: readonly number[], last: number, ids: Int32Array, since: Float64Array, waits: Float64Array, measure: SpanMeasure): number | undefined {
  const held = new Int32Array(names.length), gone = new Float64Array(names.length), seen = new Int32Array(names.length).fill(-1);
  ids.forEach((index, at) => { for (let event = offsets[index]; event < offsets[index + 1] && steps[event] !== last; event++) if (ends[event] > since[at] && seen[steps[event]] !== at) { const step = steps[event]; seen[step] = at; held[step]++; gone[step] += measure(since[at], ends[event]); } });
  const all = waits.reduce((sum, wait) => sum + wait, 0), [first] = names.map((_, step) => step).filter((step) => !from.includes(step) && held[step] >= MEANWHILE * ids.length && gone[step] >= MOST_OF_IT * all).sort((a, b) => gone[a] - gone[b]);
  return first;
}

/** Round SW: how many times as much waiting for the last one must cost the cases with a value as the others; what part of how long cases take it must be more; and the cases on each side, at least. */
const TWICE = 2, NOTABLE = 0.05, FEWEST_WITH = 50;
/**
 * Round SW: "“Permit granted” is the last of them in 62% of the cases" was said of all orders, and that those of one part of the town wait twice as long for it stood elsewhere, if anywhere.
 * The value whose cases lose most more by it than the others do; of a step only some cases have, asked of those that have it.
 */
function* mostOfAll({ offsets, steps, columns, people }: FlatCases, step: number, held: Uint8Array, ids: Int32Array, waits: Float64Array, notable: number): Slices<LastWith | undefined> {
  const wait = new Float64Array(held.length), asked = new Uint8Array(held.length), kinds = kindColumns(columns, people?.names ?? []).filter((column) => column.tells && !column.late && column.came === undefined);
  ids.forEach((index, at) => { wait[index] = waits[at]; });
  if (!kinds.length) return undefined;
  yield* inChunks(held.length, (from, to) => { for (let index = from; index < to; index++) if (held[index]) for (let at = offsets[index]; at < offsets[index + 1]; at++) if (steps[at] === step) { asked[index] = 1; break; } });
  const errors = errorsAmong(Math.max(1, kinds.reduce((sum, { values }) => sum + values.length, 0)));
  let best: LastWith | undefined, worth = 0;
  for (const { label, values, of } of kinds) {
    const width = NO_VALUE + 1, cases = new Float64Array(width), last = new Float64Array(width), sum = new Float64Array(width), squares = new Float64Array(width), all = [0, 0, 0, 0];
    yield* inChunks(held.length, (from, to) => { for (let index = from; index < to; index++) if (asked[index]) { const own = of[index], took = wait[index]; cases[own]++; sum[own] += took; squares[own] += took * took; if (took > 0) last[own]++; } });
    [cases, last, sum, squares].forEach((list, at) => { all[at] = list.reduce((total, one) => total + one, 0); });
    values.forEach((value, own) => {
      const rest = all[0] - cases[own], each = sum[own] / cases[own], other = (all[2] - sum[own]) / rest, more = (each - other) * cases[own];
      if (saysNothing(value) || Math.min(cases[own], rest) < FEWEST_WITH || each < TWICE * other || each - other < notable || more <= worth || !meansDiffer(sum[own], squares[own], cases[own], all[2] - sum[own], all[3] - squares[own], rest, errors)) return;
      worth = more; best = { label, value, cases: cases[own], last: last[own], each, others: { cases: rest, last: all[1] - last[own], each: other } };
    });
  }
  return best;
}

/** "cases in which “Appraisal received” is the last thing “Underwriting started” waits for", as a filter names them. */
export const lastOfSeveralCases = ({ to, from: [most] }: LastOfSeveral, names: readonly string[]): string => `cases in which “${names[most.step]}” is the last thing “${names[to]}” waits for`;

/** The part of what cases take that waiting for the last one must make up for it to be told, and of the cases in which it is that one. */
const WORTH = 0.03, OFTEN = 0.2;
/** Those worth a line of their own: where one step is often what the next one waits for, and cases would be over sooner without that. */
export const toldLast = (found: readonly LastOfSeveral[]): LastOfSeveral[] => found.filter(({ from: [most], cases, took, all = cases }) => most.each * cases >= WORTH * took * all && most.cases >= OFTEN * cases);

const listed = (words: readonly string[]) => words.length < 3 ? words.join(" and ") : `${words.slice(0, -1).join(", ")} and ${words[words.length - 1]}`;
/** "“Underwriting started” waits for “Title report received”, “Income verified” and “Appraisal received”, which are done side by side. In 52% of the cases “Appraisal received” is the last of them, typically 1.9 days after the others: with it as soon as they are, cases would go on 1.1 days sooner on average." */
export function lastOfSeveralSentence({ to, cases, from, some = [], all = cases, most: whose, period, begins }: LastOfSeveral, names: readonly string[], duration: (seconds: number) => string): ComparisonText[] {
  const [most] = from, named = (which: (step: number) => boolean) => from.map(({ step }) => step).filter(which).sort((a, b) => a - b).map((step) => `“${names[step]}”`), always = named((step) => !some.includes(step));
  // Round SW: what only some cases have. Where one step is left that all have, only those wait for the last of several.
  const few = some.length > 0 && always.length === 1, last: ComparisonText = { b: `“${names[most.step]}” is the last of them in ${shareText(most.cases, cases)} of the cases` };
  const with_: ComparisonText[] = whose ? [" With ", { b: `${whose.label} “${whose.value}”` }, ` it is in ${shareText(whose.last, whose.cases)}, which costs them ${duration(whose.each)} on average, the others ${duration(whose.others.each)}.`] : [];
  const days = period ? `, and until ${period.days} days after “${names[period.from]}” are over` : "";
  // Round TA: what the last one itself waited for.
  if (begins !== undefined) with_.unshift(` Most of that time goes by before “${names[begins]}”.`);
  if (few) return [`“${names[to]}” waits for ${always[0]} and, in ${shareText(cases, all)} of the cases, for ${listed(named((step) => some.includes(step)))} as well${days}. Of these `, { b: `“${names[most.step]}” is the last in ${shareText(most.cases, cases)}` }, `, typically ${duration(most.median)} after the ${from.length > 2 ? "others" : "other one"}: if it were there as soon, they would go on ${duration(most.each)} sooner on average.`, ...with_];
  return [`“${names[to]}” waits for ${listed(always)}${some.length ? `, and some cases for ${listed(named((step) => some.includes(step)))} as well` : ""}, which go on side by side${days}. `, last, `, typically ${duration(most.median)} after the others: if it were there as soon as they are, cases would go on ${duration(most.each)} sooner on average.`, ...with_];
}

export const LAST_PART = "What a step waits for last";
export const lastOfSeveralTable = (found: readonly LastOfSeveral[], names: readonly string[], working: boolean): SheetTable => {
  const unit = working ? "working hours" : "hours";
  return { name: "What a step waits for last", columns: [{ header: "Step" }, { header: "Waits for" }, { header: "Cases", kind: "count" }, { header: "It is the last in", kind: "count" }, { header: `Then typically later than the others by (${unit})`, kind: "hours" }, { header: `Cases go on later by, on average (${unit})`, kind: "hours" }, { header: "Most of all with" }, { header: `These by (${unit})`, kind: "hours" }],
    rows: found.flatMap(({ to, cases, from, most }) => from.map((one, at) => [names[to], names[one.step], cases, one.cases, hours(one.median), hours(one.each), ...(most && !at ? [`${most.label} “${most.value}”`, hours(most.each)] : [null, null])])) };
};
