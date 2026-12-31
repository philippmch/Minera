// Round LM-C342: where the time goes that the cases with a value take longer.
//
// "Cases with Branch “Lyon” take longer: typically 12.7 days, the others 8.6 days" often ended there. Where one wait from a step to the next
// makes up most of the difference it is said with it; but a third of the older logs told a difference and nothing of where it is. The rest is one
// of three things: the cases go through steps the others do not (a building in the old town is shown to the monuments office, a repair without a
// warranty needs a quote and an answer), they take longer until one step, whichever comes before it, or (nearly) every wait of theirs is longer,
// which asks for another remedy than a single step does.
import { caseValues, rowTest, saysNothing, waitWords, type DurationStandOut, type SpanMeasure, type WaitStandOut } from "./attribute-breakdown";
import { fewestOf } from "./chance";
import { numberList, type Numbers } from "./number-list";
import type { LogCases } from "./over-time";
import type { StepDurationStandOut } from "./path-reasons";
import { workOf } from "./slow-where";
import { shareOfCases } from "./share-words";
import { inOrder } from "./sorted";
import { inChunks, type Slices } from "./slices";
import type { Trace } from "./types";

/** Cases with the value, `held` of them going through a step, and the others. */
interface Through { step: number; held: number; othersHeld: number }
export type ExtraTime =
  | { kind: "through"; steps: readonly Through[]; cases: number; others: number }
  /** Seconds until the step, on average over the cases of each side that come to it; `often`: many come to it more than once, these are all their waits for it. Round LM-C344: `work`: it is no wait, these are the seconds the step itself took. */
  | { kind: "until"; work?: true; step: number; mean: number; othersMean: number; often: boolean }
  /** Of `waits` from one step to the next `apart` take longer (or shorter, as the cases do), most of all the one named: typical seconds. */
  | { kind: "every"; apart: number; waits: number; from: number; to: number; median: number; othersMedian: number };
/** By the column and value told of. */
export type ExtraTimes = ReadonlyMap<string, ExtraTime>;
export const extraTimeKey = ({ key, value }: { key: string; value: string }): string => `${key}\u0000${value}`;

/** Values asked about at most, those whose cases take most of the time first. */
const ASKED = 3;
/** The part of the difference that is most of it; of the typical one the average must be as much. */
const MOST = 0.5;
/** How much more often a step is taken for the time until it to be the detour's; steps of one named at most. */
const MORE_OFTEN = 0.2, NAMED = 2;
/** Standard errors the time until a step must differ by, and how much. */
const SURE = 3, LONGER = 1.15;
/** Times a case comes to a step on average from which on "the time until it" would be read as that until the first. */
const OFTEN = 1.2;
/** Waits a way has at least; the part of the cases that must have one for it to count; how many of them must be longer. */
const FEWEST_WAITS = 4, MOSTLY = 0.5, NEARLY_ALL = 0.8;

/** The part of the difference one wait or step takes to be most of it, and of the cases that come to it. */
const MOST_OF_IT = 0.6, MOST_OF_THEM = 0.8;

const mostOf = (value: DurationStandOut, times: number, apart: number) => times >= MOST_OF_THEM * value.cases && apart * Math.sign(value.median - value.othersMedian) >= MOST_OF_IT * Math.abs(value.median - value.othersMedian);
/** The wait of those found that makes up most of what the cases with a value take longer. */
export const waitBehind = (value: DurationStandOut, waits: readonly WaitStandOut[]): WaitStandOut | undefined => value.within ? undefined
  : waits.find((item) => item.label === value.label && !item.within && mostOf(value, item.cases, item.median - item.othersMedian));
/** And the step that itself does. */
export const stepBehind = (value: DurationStandOut, steps: readonly StepDurationStandOut[]): StepDurationStandOut | undefined => value.within ? undefined
  : steps.find(({ reason, when }) => !when && reason.kind === "value" && reason.short === value.label && mostOf(value, reason.times, reason.median - reason.othersMedian));

const medianOf = (sorted: ArrayLike<number>) => (sorted[(sorted.length - 1) >> 1] + sorted[sorted.length >> 1]) / 2;
const weight = ({ cases, median, othersMedian }: DurationStandOut) => cases * Math.abs(median - othersMedian);

/** For each of the values whose cases take longer (or less long): where most of that is, if it lies anywhere. */
export function* extraTimeSlices(traces: readonly Trace[], { table, running }: LogCases, measure: SpanMeasure, told: readonly DurationStandOut[], asked = ASKED): Slices<ExtraTimes> {
  const found = new Map<string, ExtraTime>();
  for (const item of [...told].sort((a, b) => weight(b) - weight(a)).slice(0, asked)) {
    const own = yield* extraTimeOf(traces, { table, running }, measure, item);
    if (own) found.set(extraTimeKey(item), own);
  }
  return found;
}

function* extraTimeOf(traces: readonly Trace[], { table, running }: Pick<LogCases, "table" | "running">, measure: SpanMeasure, item: DurationStandOut): Slices<ExtraTime | null> {
  const { offsets, steps, ends, names } = table, size = traces.length, wide = names.length, holds = rowTest(item.row), valueOf = caseValues(traces, item), up = Math.sign(item.median - item.othersMedian);
  // By side and step: the time until it of all cases, its squares, and the cases that have it.
  const sum = new Float64Array(2 * wide), squares = new Float64Array(2 * wide), held = new Int32Array(2 * wide), taken = new Int32Array(2 * wide), cases = [0, 0], waits = new Map<number, [own: Numbers, others: Numbers]>();
  const until = new Float64Array(wide), worked = new Float64Array(2 * wide), seen = new Int32Array(wide), here: number[] = [];
  yield* inChunks(size, (first, end) => { for (let index = first; index < end; index++) {
    if (running[index]) continue;
    const value = valueOf(index);
    if (!value || saysNothing(value)) continue;
    const side = holds(value) ? 0 : 1;
    cases[side]++; here.length = 0;
    for (let at = offsets[index]; at < offsets[index + 1]; at++) {
      const step = steps[at];
      taken[side * wide + step]++;
      if (seen[step] !== index + 1) { seen[step] = index + 1; until[step] = 0; here.push(step); }
      if (at === offsets[index] || !(ends[at] >= ends[at - 1])) continue;
      const seconds = measure(ends[at - 1], ends[at]), wait = steps[at - 1] * wide + step;
      until[step] += seconds;
      if (table.starts) worked[side * wide + step] += workOf(table, at, measure);
      let times = waits.get(wait);
      if (!times) waits.set(wait, times = [numberList(), numberList()]);
      times[side].push(seconds);
    }
    for (const step of here) { const place = side * wide + step; sum[place] += until[step]; squares[place] += until[step] ** 2; held[place]++; }
  } });
  const [own, others] = cases, fewest = fewestOf(size);
  if (own < fewest || others < fewest) return null;
  const mean = (side: number, step: number) => sum[side * wide + step] / cases[side], error = (side: number, step: number) => (squares[side * wide + step] / cases[side] - mean(side, step) ** 2) / cases[side];
  const share = (side: number, step: number) => held[side * wide + step] / cases[side], gaps = names.map((_, step) => (mean(0, step) - mean(1, step)) * up), whole = gaps.reduce((all, gap) => all + gap, 0);
  if (!(whole >= MOST * Math.abs(item.median - item.othersMedian))) return null;
  const byGap = gaps.map((_, step) => step).sort((a, b) => gaps[b] - gaps[a]);
  // What the detour takes off the steps the others go to instead is no longer time of theirs.
  const detour = byGap.filter((step) => gaps[step] > 0 && (share(0, step) - share(1, step)) * up >= MORE_OFTEN).slice(0, NAMED), saved = gaps.reduce((all, gap) => all + Math.min(0, gap), 0);
  const [alone] = detour, enough = (some: readonly number[]) => some.length > 0 && some.reduce((all, step) => all + gaps[step], saved) >= MOST * whole;
  const through = (some: readonly number[]): ExtraTime => ({ kind: "through", cases: own, others, steps: some.map((step) => ({ step, held: held[step], othersHeld: held[wide + step] })) });
  if (alone !== undefined && enough([alone])) return through([alone]);
  if (enough(detour)) return through(detour);
  // Said of the cases that come to it: a reminder that half of them get is not sent after half the time.
  const [step] = byGap, [itsMean, theirMean] = [0, 1].map((side) => sum[side * wide + step] / held[side * wide + step]);
  if (gaps[step] + saved >= MOST * whole && gaps[step] >= SURE * Math.sqrt(error(0, step) + error(1, step)) && (up > 0 ? itsMean >= LONGER * theirMean : theirMean >= LONGER * itsMean)) {
    // Printing 800 g takes nine hours; "the time until “Print”" was read as a wait for the printer.
    const [work, theirWork] = [0, 1].map((side) => worked[side * wide + step] / held[side * wide + step]), itself = (work - theirWork) * up >= MOST_OF_IT * (itsMean - theirMean) * up;
    return { kind: "until", ...(itself ? { work: itself, step, mean: work, othersMean: theirWork } : { step, mean: itsMean, othersMean: theirMean }), often: taken[step] + taken[wide + step] >= OFTEN * (held[step] + held[wide + step]) };
  }
  yield;
  return everyWait(waits, own, fewest, wide, up);
}

function everyWait(waits: ReadonlyMap<number, readonly [Numbers, Numbers]>, cases: number, fewest: number, wide: number, up: number): ExtraTime | null {
  const gaps: { from: number; to: number; median: number; othersMedian: number; gap: number; apart: boolean }[] = [];
  for (const [wait, sides] of waits) {
    if (sides[0].length < Math.max(fewest, MOSTLY * cases) || sides[1].length < fewest) continue;
    const [own, others] = sides.map((side) => inOrder(side.all())), [median, othersMedian] = [medianOf(own), medianOf(others)];
    // Of these times so many must lie beyond the others' typical one that luck is no reason (two standard errors).
    const beyond = own.reduce((sum, seconds) => sum + Number((seconds - othersMedian) * up > 0), 0) / own.length;
    gaps.push({ from: Math.floor(wait / wide), to: wait % wide, median, othersMedian, gap: (median - othersMedian) * up, apart: Math.max(median, othersMedian) >= LONGER * Math.min(median, othersMedian) && beyond >= 0.5 + 1 / Math.sqrt(own.length) });
  }
  const apart = gaps.filter((gap) => gap.apart).length, [most] = gaps.sort((a, b) => b.gap - a.gap);
  if (gaps.length < FEWEST_WAITS || apart < NEARLY_ALL * gaps.length) return null;
  const { from, to, median, othersMedian } = most;
  return { kind: "every", apart, waits: gaps.length, from, to, median, othersMedian };
}

/** " Most of that is “Avis ABF reçu”: 99% of them go through it, 2% of the others."; empty where nothing was found. */
export function extraTimeWords(found: ExtraTimes | undefined, item: DurationStandOut, names: readonly string[], duration: (seconds: number) => string): string {
  const own = found?.get(extraTimeKey(item)), longer = item.median > item.othersMedian;
  if (!own) return "";
  if (own.kind === "until" && own.work) return ` Most of that is “${names[own.step]}” itself${own.often ? ", all its times together" : ""}: ${duration(own.mean)} on average, the others ${duration(own.othersMean)}.`;
  if (own.kind === "until" && own.often) return ` Most of that is all their waits for “${names[own.step]}” together: ${duration(own.mean)} on average, the others ${duration(own.othersMean)}.`;
  if (own.kind === "until") return ` Most of that is the time until “${names[own.step]}”: ${duration(own.mean)} on average, the others ${duration(own.othersMean)}.`;
  if (own.kind === "every") return ` No single step is why: ${own.apart === own.waits ? `all ${own.waits}` : `${own.apart} of the ${own.waits}`} waits on their way are ${longer ? "longer" : "shorter"}, most of all from “${names[own.from]}” to “${names[own.to]}” (${duration(own.median)}, the others ${duration(own.othersMedian)}).`;
  const { steps, cases, others } = own, among = (of: (step: Through) => number, all: number) => [...new Set(steps.map((step) => shareOfCases(of(step), all)))].join(" and ");
  return ` Most of that is ${steps.map(({ step }) => `“${names[step]}”`).join(" and ")}: ${among(({ held }) => held, cases)} of them go through ${steps.length > 1 ? "these" : "it"}, ${among(({ othersHeld }) => othersHeld, others)} of the others.`;
}

/** Round LM-C343: the same beside a list of such values (Cases by attribute, the workbooks), where the wait or the step that is most of it stands in a list of its own. */
export function extraTimeBeside(item: DurationStandOut, { times, waits = [], steps = [] }: { times?: ExtraTimes | null; waits?: readonly WaitStandOut[] | null; steps?: readonly StepDurationStandOut[] | null }, names: readonly string[], duration: (seconds: number) => string): string {
  if (item.within || item.step !== null) return "";
  const wait = waitBehind(item, waits ?? []), step = !wait && stepBehind(item, steps ?? []);
  return wait ? `Most of that is the wait ${waitWords(wait, names)}` : step ? `Most of that is “${names[step.step]}” itself` : extraTimeWords(times ?? undefined, item, names, duration).trim().replace(/\.$/, "");
}
