// Round LM-C120: where the cases of a value take longer. "Priority “High” takes 9 days, the others 4" may be so of every
// case, or of the ones from one branch only, and whoever wants to do something about it needs to know which. As outcomes.ts
// says it of what cases come to, each finding about a time is held here against the values of the other columns: the one
// with which nearly all of the difference lies is named, with the typical times there and elsewhere.
import { errorsAmong } from "./chance";
import type { Slices } from "./slices";
import { STANDING_TIMES } from "./stand-ins";

/** Typical seconds of the cases with a value and of the others. */
export interface TimesBeside { cases: number; median: number; others: number; othersMedian: number; }
export interface PlacedTimes { label: string; there: TimesBeside; elsewhere: TimesBeside; }

/** A finding: each case's time (NaN without one) and whether it has the value (0 no, 1 yes, -1 not compared). */
export interface TimedFinding { times: Float64Array; own: Int8Array; /** Its column, which is no place of its own. */ column: string; }
/** A column whose values may be the place: each case's value (-1 without one). */
export interface PlaceColumn { id: string; labels: readonly (string | null)[]; of: Int16Array; }

/** Cases on each of the four sides at least. */
const FEWEST = 30;
/** The part of the difference left elsewhere at most, and how much wider it is there than all in all. */
const ELSEWHERE = 0.3, THERE = 1.25;

const middleOf = (sorted: ArrayLike<number>) => { const half = sorted.length >> 1; return sorted.length % 2 ? sorted[half] : (sorted[half - 1] + sorted[half]) / 2; };

/**
 * Round LM-C126: a finding's cases in the order of their times, every `stride`th of them. Walked for each column and value,
 * so the times on each side come out sorted: sorting each side anew took a fifth of the report of a log of 60,000 cases.
 */
function inOrder({ times, own }: TimedFinding, stride: number): Int32Array {
  const cases: number[] = [];
  for (let index = 0; index < times.length; index += stride) if (own[index] >= 0 && !Number.isNaN(times[index])) cases.push(index);
  // Sorted as numbers, each with its case behind it, is much quicker than by a comparing function.
  const sorted = Float64Array.from(cases, (index) => times[index]).sort(), first = new Map<number, number>(), order = new Int32Array(cases.length);
  for (let at = sorted.length - 1; at >= 0; at--) first.set(sorted[at], at);
  for (const index of cases) { const at = first.get(times[index])!; order[at] = index; first.set(times[index], at + 1); }
  return order;
}

/** The times of a finding's cases (0) and of the others (1), sorted: with one value of a column, or with all but it. */
type Sides = [number[], number[]];
function parted({ times, own }: TimedFinding, column: PlaceColumn, order: Int32Array): { there: (row: number) => Sides; elsewhere: (row: number) => Sides; counts: Int32Array } {
  const counts = new Int32Array(2 * column.labels.length);
  for (const index of order) if (column.of[index] >= 0) counts[2 * column.of[index] + (own[index] ? 0 : 1)]++;
  const take = (holds: (row: number) => boolean): Sides => { const sides: Sides = [[], []]; for (const index of order) if (holds(column.of[index])) sides[own[index] ? 0 : 1].push(times[index]); return sides; };
  return { counts, there: (row) => take((other) => other === row), elsewhere: (row) => take((other) => other !== row) };
}

/** For each finding, the value of another column with which nearly all of its difference lies, or null. */
export function* whereLongerSlices(findings: readonly TimedFinding[], columns: readonly PlaceColumn[]): Slices<(PlacedTimes | null)[]> {
  const best = findings.map((): { column: PlaceColumn; row: number; sure: number } | null => null);
  let tried = 0;
  // Which place it is shows in a part of a log of hundreds of thousands of cases; the times told are those of all.
  const strides = findings.map(({ times }) => Math.max(1, Math.floor(times.length / STANDING_TIMES)));
  for (const [at, finding] of findings.entries()) {
    const order = inOrder(finding, strides[at]), compared = order.reduce((sum, index) => sum + finding.own[index], 0);
    yield;
    let whole = NaN;
    for (const column of columns) {
      if (column.id === finding.column) continue;
      yield;
      const sides = parted(finding, column, order);
      if (Number.isNaN(whole)) { const all = beside(...sides.elsewhere(NaN)).told; whole = all.median - all.othersMedian; }
      for (const [row, label] of column.labels.entries()) {
        const [cases, others] = [sides.counts[2 * row], sides.counts[2 * row + 1]];
        if (label === null || Math.min(cases, others, compared - cases, order.length - compared - others) < FEWEST) continue;
        tried++;
        const [there, elsewhere] = [beside(...sides.there(row)), beside(...sides.elsewhere(row))], wide = there.told.median - there.told.othersMedian, left = elsewhere.told.median - elsewhere.told.othersMedian;
        yield;
        if (wide * whole <= 0 || Math.abs(wide) < THERE * Math.abs(whole) || Math.abs(left) > ELSEWHERE * Math.abs(wide)) continue;
        const sure = Math.abs(there.above - elsewhere.above) / Math.sqrt(there.error + elsewhere.error), known = best[at];
        if (!known || sure > known.sure) best[at] = { column, row, sure };
      }
    }
  }
  const bar = errorsAmong(Math.max(1, tried)), places: (PlacedTimes | null)[] = [];
  for (const [at, place] of best.entries()) {
    if (!place || place.sure < bar) { places.push(null); continue; }
    const sides = parted(findings[at], place.column, inOrder(findings[at], 1));
    places.push({ label: place.column.labels[place.row]!, there: beside(...sides.there(place.row)).told, elsewhere: beside(...sides.elsewhere(place.row)).told });
    yield;
  }
  return places;
}

/** Two groups' typical times (both sorted), how much more of the first lies above the middle of both, and that difference's error, squared. */
function beside(own: readonly number[], others: readonly number[]): { told: TimesBeside; above: number; error: number } {
  // Up to the middle of both: how many of each lie below.
  const size = own.length + others.length, half = size >> 1;
  let left = 0, right = 0, before = NaN, middle = NaN;
  while (left + right <= half && left + right < size) { before = middle; middle = right >= others.length || own[left] <= others[right] ? own[left++] : others[right++]; }
  if (size % 2 === 0) middle = (before + middle) / 2;
  const share = (times: readonly number[]) => {
    let low = 0, high = times.length;
    while (low < high) { const at = (low + high) >> 1; if (times[at] > middle) high = at; else low = at + 1; }
    return (times.length - low + 0.5) / (times.length + 1);
  };
  const [a, b] = [share(own), share(others)];
  return {
    told: { cases: own.length, median: middleOf(own), others: others.length, othersMedian: middleOf(others) },
    above: a - b, error: a * (1 - a) / own.length + b * (1 - b) / others.length,
  };
}

/** "Above all with Branch “North”: 9 days, the others there 4 days; elsewhere 4 days and 4 days", or nothing. */
export const whereLongerWords = (place: PlacedTimes | undefined, duration: (seconds: number) => string): string => place
  ? `Above all with ${place.label}: ${duration(place.there.median)}, the others there ${duration(place.there.othersMedian)}; elsewhere ${duration(place.elsewhere.median)} and ${duration(place.elsewhere.othersMedian)}` : "";
/** The same for a sheet whose other columns are in hours. */
export const inHours = (seconds: number): string => `${(seconds / 3600).toLocaleString("en-US", { maximumFractionDigits: 1 })} hours`;
