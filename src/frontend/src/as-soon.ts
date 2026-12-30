// Round OX: whether what cases do since some period is news of them, or only of the day the file was made.
//
// A city's list of violations goes up to December. Of those found in its last year the ones closed within weeks are in it as closed
// and the slow ones are still open, so "Since Q2 2023 cases with Class “A” take 42.7 days less" stood there though nothing had
// changed. Leaving out the periods a tenth of whose cases still run is not enough: that tenth are the slowest ones.
//
// So the earlier cases are read as the file would have had them if it had been made as soon after they began as it was after the
// later ones: each gets the time that one of the later cases had, and what it did after that is left out. What is left of the
// difference then is the cases'; where hardly any is, nothing is told.
import type { SpanMeasure } from "./attribute-breakdown";
import { caseSpanSlices } from "./case-groups";
import { meansDiffer } from "./compare";
import { flatSpan, type FlatCases } from "./flat-cases";
import { ascending } from "./sorted";
import { inChunks, type Slices } from "./slices";
import { caseTimesWalk } from "./step-spans";

/** On which side of a change a case is, -1 for neither. */
export type SideOf = (index: number) => number;
export const BEFORE = 0, SINCE = 1;

/** The part of a difference that must be there still, and the standard errors it must be beyond chance by. */
const STILL_THERE = 1 / 3, ERRORS = 3;
/** Each case before a change gets the time of another one since then, spread evenly over all of them (the golden ratio's multiples). */
const SPREAD = (Math.sqrt(5) - 1) / 2;

/** The cases of both sides, those from before only as far as they were then; `cut`: 1 for those that went on after it. */
export interface AsSoon { table: FlatCases; cut: Uint8Array; }

/**
 * The log with its earlier cases read no further than the later ones could be, null where that leaves nothing out.
 * `end`: when the log was made; `from`: the step the cases are followed from, where not from their start.
 */
export function* asSoonSlices(table: FlatCases, side: SideOf, end: number | undefined, from: number | null = null): Slices<AsSoon | null> {
  const { offsets, steps, ends, starts, ids } = table, size = ids.length, until = end ?? flatSpan(table)?.[1] ?? NaN, begins = new Float64Array(size).fill(NaN), had: number[] = [];
  if (Number.isNaN(until)) return null;
  yield* inChunks(size, (low, high) => { for (let index = low; index < high; index++) {
    const own = side(index);
    if (own !== BEFORE && own !== SINCE) continue;
    let first = Infinity;
    for (let at = offsets[index]; at < offsets[index + 1]; at++) {
      if (from !== null && steps[at] !== from) continue;
      const began = from === null && starts && starts[at] <= ends[at] ? starts[at] : ends[at];
      if (began < first) first = began;
      if (from !== null && first < Infinity) break;
    }
    if (first === Infinity) continue;
    begins[index] = first;
    if (own === SINCE) had.push(Math.max(0, until - first));
  } });
  if (!had.length) return null;
  const cut = new Uint8Array(size), stops = new Int32Array(size + 1), kept = new Int32Array(steps.length), keptEnds = new Float64Array(steps.length), keptStarts = starts && new Float64Array(steps.length);
  let place = 0, turn = 0, some = false;
  yield* inChunks(size, (low, high) => { for (let index = low; index < high; index++) {
    const own = side(index), last = own === BEFORE && !Number.isNaN(begins[index]) ? begins[index] + had[Math.floor(turn++ * SPREAD % 1 * had.length)] : Infinity;
    if (own === BEFORE || own === SINCE) for (let at = offsets[index]; at < offsets[index + 1]; at++) {
      if (ends[at] > last) { cut[index] = 1; some = true; continue; }
      kept[place] = steps[at]; keptEnds[place] = ends[at];
      if (keptStarts) keptStarts[place] = starts![at];
      place++;
    }
    stops[index + 1] = place;
  } });
  return some ? { table: { names: table.names, ids, offsets: stops, steps: kept.subarray(0, place), ends: keptEnds.subarray(0, place), starts: keptStarts && keptStarts.subarray(0, place) }, cut } : null;
}

/** Whether enough of a difference is there still. */
const remains = (told: number, left: number): boolean => Math.sign(left) === Math.sign(told) && Math.abs(left) >= STILL_THERE * Math.abs(told);

/** Whether as large a part of the cases does something else since then, by which cases do it in the log and in the one read as soon. `gap`: by how much, as it would be told. */
export function* shareHoldsSlices(gap: number, side: SideOf, since: Doing, before: Doing): Slices<boolean> {
  const cases = [0, 0], held = [0, 0];
  yield* inChunks(since.does.length, (from, to) => { for (let index = from; index < to; index++) {
    const own = side(index), read = own === BEFORE ? before : own === SINCE ? since : null;
    if (!read?.counts(index)) continue;
    cases[own]++; held[own] += read.does[index];
  } });
  if (!cases[0] || !cases[1]) return false;
  const [one, other] = held.map((sum, at) => sum / cases[at]), all = (held[0] + held[1]) / (cases[0] + cases[1]);
  return remains(gap, other - one) && Math.abs(other - one) >= ERRORS * Math.sqrt(all * (1 - all) * (1 / cases[0] + 1 / cases[1]));
}
/** How much of each case does something (0 or 1, or how likely it does), and which cases are asked. */
export interface Doing { does: ArrayLike<number>; counts: (index: number) => boolean; }

/** Round QC: of the cases that would still run since then, if they were as those before, the part that must be there for the file to have them. */
const STILL_RUN = 1 / 3;

/**
 * Whether cases take less since then by themselves; `stays`: which cases are among those told of, as they are in a table.
 * Round QC: `runs`: which cases still run. A list of closed cases has none: of the last months the slow ones are not in it at all, and "since Jul 2025
 * cases take 2 days less" was told as few that take over half a year could be. Then those from before that would not have been over are no cases of it either.
 */
export function* spanHoldsSlices(gap: number, table: FlatCases, side: SideOf, end: number | undefined, measure: SpanMeasure, stays: (index: number, table: FlatCases, cut: boolean) => boolean = () => true, runs?: (index: number) => boolean): Slices<boolean> {
  const soon = yield* asSoonSlices(table, side, end);
  if (!soon) return true;
  const { seconds } = yield* caseSpanSlices(table, measure), { seconds: short } = yield* caseSpanSlices(soon.table, measure), cases = [0, 0], sums = [0, 0], squares = [0, 0], all = [0, 0];
  let cut = 0, running = 0;
  if (runs) yield* inChunks(seconds.length, (from, to) => { for (let index = from; index < to; index++) { const own = side(index); if (own === BEFORE) { all[own]++; cut += soon.cut[index]; } else if (own === SINCE) { all[own]++; if (runs(index)) running++; } } });
  const closed = runs !== undefined && running * all[BEFORE] < STILL_RUN * cut * all[SINCE];
  yield* inChunks(seconds.length, (from, to) => { for (let index = from; index < to; index++) {
    const own = side(index);
    if (own !== BEFORE && own !== SINCE || closed && own === BEFORE && soon.cut[index]) continue;
    const took = own === BEFORE ? short[index] : seconds[index];
    if (Number.isNaN(took) || (own === BEFORE ? !stays(index, soon.table, soon.cut[index] === 1) : !stays(index, table, false))) continue;
    cases[own]++; sums[own] += took; squares[own] += took * took;
  } });
  return cases[0] > 0 && cases[1] > 0 && remains(gap, sums[1] / cases[1] - sums[0] / cases[0]) && (Math.min(...cases) < A_FEW || meansDiffer(sums[0], squares[0], cases[0], sums[1], squares[1], cases[1], ERRORS));
}
const A_FEW = 30;

/** Whether cases typically spend less time between two steps (`from` null: on `to` itself) since then by themselves. */
export function* timeHoldsSlices(gap: number, table: FlatCases, side: SideOf, end: number | undefined, measure: SpanMeasure, from: number | null, to: number): Slices<boolean> {
  const soon = yield* asSoonSlices(table, side, end);
  if (!soon) return true;
  const middles: number[] = [];
  for (const [own, of] of [[BEFORE, soon.table], [SINCE, table]] as const) {
    const walk = yield* caseTimesWalk(of, measure, table), found: number[] = [];
    yield* inChunks(of.ids.length, (low, high) => { for (let index = low; index < high; index++) {
      if (side(index) !== own) continue;
      let sum = 0, times = 0;
      walk(index, (before, step, seconds) => { if (before === from && step === to) { sum += seconds; times++; } });
      if (times) found.push(sum / times);
    } });
    middles.push(found.length ? ascending(found)[found.length - 1 >> 1] : NaN);
  }
  return remains(gap, middles[1] - middles[0]);
}

/** The last step of each case, -1 for none. */
const lastOf = ({ offsets, steps }: FlatCases, index: number): number => offsets[index] < offsets[index + 1] ? steps[offsets[index + 1] - 1] : -1;

/** Cases of before the change that stand at a step, at least, for what their status is to be known; and the part of a status' cases that do a step, and of the others at most, for it to come with that step. */
const KNOWN = 10, COMES_WITH = 0.98, BY_OTHERS = 0.5;
/**
 * What a status would have been had it been written down as soon ("Open" of what is closed by now): how many of the cases from before the
 * change that stand at the same step have it. `has`: which cases do in the file.
 * Round QH: where none stands there for good, a status that comes with a later step is not there yet. Of a city's permits none stays at "Filed", as
 * each gets a step with its last status, and those that had been filed only by then were taken for complete already: "since Q1 2025 19% of
 * the new constructions have Current Status “complete”, 55% before" was the first thing said, and as many of the earlier ones had come as far by then.
 */
export function* statusAsSoonSlices(has: Uint8Array, table: FlatCases, { table: short, cut }: AsSoon, side: SideOf): Slices<Float64Array> {
  const size = has.length, width = table.names.length, stand = new Float64Array(width), held = new Float64Array(width), would = new Float64Array(size), did = [new Float64Array(width), new Float64Array(width)], of = [0, 0], seen = new Int32Array(width).fill(-1);
  yield* inChunks(size, (low, high) => { for (let index = low; index < high; index++) {
    const last = lastOf(table, index);
    if (last < 0 || side(index) !== BEFORE) continue;
    stand[last]++; held[last] += has[index];
    of[has[index]]++;
    for (let at = table.offsets[index]; at < table.offsets[index + 1]; at++) if (seen[table.steps[at]] !== index) { seen[table.steps[at]] = index; did[has[index]][table.steps[at]]++; }
  } });
  const needed = of[1] >= KNOWN ? [...stand.keys()].filter((step) => did[1][step] >= COMES_WITH * of[1] && did[0][step] <= BY_OTHERS * of[0]) : [];
  const notYet = (index: number) => needed.some((step) => { for (let at = short.offsets[index]; at < short.offsets[index + 1]; at++) if (short.steps[at] === step) return false; return true; });
  yield* inChunks(size, (low, high) => { for (let index = low; index < high; index++) { const last = cut[index] ? lastOf(short, index) : -1; would[index] = last < 0 ? has[index] : stand[last] >= KNOWN ? held[last] / stand[last] : has[index] && notYet(index) ? 0 : has[index]; } });
  return would;
}

/** Of a value's cases the part that must stand at steps others go on from, and of those others the part that does. */
const STANDING = 0.5, PASSED = 0.8;
/**
 * Whether a column says how far its cases have come: those with "Open" stand where the ones with "Close" went on from. Which cases
 * have which value is another matter on the next day: no change is told of the ones with either, nor that those with "Close" take longer.
 * `values`: the cases of each value.
 */
export function* tellsHowFarSlices(values: readonly ArrayLike<number>[], stepsOf: (index: number) => ArrayLike<number>): Slices<boolean> {
  const came = values.map((): number[] => []), stood = values.map((): number[] => []), seen: number[] = [], add = (counts: number[], step: number) => { counts[step] = (counts[step] ?? 0) + 1; };
  for (let value = 0; value < values.length; value++) yield* inChunks(values[value].length, (low, high) => { for (let place = low; place < high; place++) {
    const index = values[value][place], steps = stepsOf(index);
    for (let at = 0; at < steps.length; at++) if (seen[steps[at]] !== index) { seen[steps[at]] = index; add(came[value], steps[at]); }
    if (steps.length) add(stood[value], steps[steps.length - 1]);
  } });
  const all = (counts: readonly number[][], step: number, but: number) => counts.reduce((sum, own, value) => value === but ? sum : sum + (own[step] ?? 0), 0);
  return values.some((cases, value) => {
    let behind = 0;
    stood[value].forEach((standing, step) => { const others = all(came, step, value); if (others >= KNOWN && others - all(stood, step, value) >= PASSED * others) behind += standing; });
    return cases.length >= KNOWN && behind >= STANDING * cases.length;
  });
}
