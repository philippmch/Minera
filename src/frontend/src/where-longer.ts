// Round LM-C120: where the cases of a value take longer. "Priority “High” takes 9 days, the others 4" may be so of every
// case, or of the ones from one branch only, and whoever wants to do something about it needs to know which. As outcomes.ts
// says it of what cases come to, each finding about a time is held here against the values of the other columns: the one
// with which nearly all of the difference lies is named, with the typical times there and elsewhere.
import { errorsAmong } from "./chance";
import { numbersOf } from "./number-list";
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

/** Times in order, asked for by their place. */
interface Times { length: number; at: (place: number) => number; }
/** The times of a finding's cases and of the others. */
type Sides = readonly [Times, Times];
/** A finding's cases ([0]) and the others ([1]) by their time: the cases' places in the log and their times. */
type InOrder = readonly { cases: Int32Array; times: Float64Array }[];

/** Round NA: every place asked about is a part of the same cases: put in order once, none of its parts is sorted again. */
function inOrder({ times, own }: TimedFinding, stride: number): InOrder {
  return [1, 0].map((side) => {
    const cases: number[] = [];
    for (let index = 0; index < times.length; index += stride) if (own[index] === side && !Number.isNaN(times[index])) cases.push(index);
    // Sorted as numbers, each with its case behind it, is much quicker than by a comparing function (round LM-C126).
    const sorted = numbersOf(Float64Array, cases, (index) => times[index]).sort(), first = new Map<number, number>(), order = new Int32Array(cases.length);
    for (let at = sorted.length - 1; at >= 0; at--) first.set(sorted[at], at);
    for (const index of cases) { const at = first.get(times[index])!; order[at] = index; first.set(times[index], at + 1); }
    return { cases: order, times: sorted };
  });
}

/** Where in their order the cases of each value of a column lie. */
const parted = (order: InOrder, { labels, of }: PlaceColumn): number[][][] => order.map(({ cases }) => {
  const rows = labels.map((): number[] => []);
  for (let place = 0; place < cases.length; place++) if (of[cases[place]] >= 0) rows[of[cases[place]]].push(place);
  return rows;
});
const thereOf = (order: InOrder, rows: readonly number[][][], row: number): Sides => order.map(({ times }, side) => ({ length: rows[side][row].length, at: (place: number) => times[rows[side][row][place]] })) as unknown as Sides;
/** The others' times: those before the one asked for that are left out are passed over (as many as lie before it). */
const elsewhereOf = (order: InOrder, rows: readonly number[][][], row: number): Sides => order.map(({ times }, side) => {
  const out = rows[side][row] ?? [];
  return { length: times.length - out.length, at: (place: number) => {
    let low = 0, high = out.length;
    while (low < high) { const middle = (low + high) >> 1; if (out[middle] - middle > place) high = middle; else low = middle + 1; }
    return times[place + low];
  } };
}) as unknown as Sides;

const middleOf = ({ length, at }: Times) => { const half = length >> 1; return length % 2 ? at(half) : (at(half - 1) + at(half)) / 2; };
/** Two lists of times as one. */
const together = (a: Times, b: Times): Times => ({ length: a.length + b.length, at: (place) => {
  let low = Math.max(0, place - b.length), high = Math.min(place, a.length);
  while (low < high) { const middle = (low + high) >> 1; if (a.at(middle) < b.at(place - middle - 1)) low = middle + 1; else high = middle; }
  return Math.min(low < a.length ? a.at(low) : Infinity, place - low < b.length ? b.at(place - low) : Infinity);
} });
const above = ({ length, at }: Times, time: number) => { let low = 0, high = length; while (low < high) { const middle = (low + high) >> 1; if (at(middle) > time) high = middle; else low = middle + 1; } return length - low; };

/** All of a finding's times there, or elsewhere. */
const every = ({ times, own }: TimedFinding, { column: { of }, row }: { column: PlaceColumn; row: number }, there: boolean): Sides => [1, 0].map((side): Times => {
  const sorted = times.filter((time, index) => own[index] === side && !Number.isNaN(time) && (of[index] === row) === there).sort();
  return { length: sorted.length, at: (place) => sorted[place] };
}) as unknown as Sides;

/** For each finding, the value of another column with which nearly all of its difference lies, or null. */
export function* whereLongerSlices(findings: readonly TimedFinding[], columns: readonly PlaceColumn[]): Slices<(PlacedTimes | null)[]> {
  const best = findings.map((): { column: PlaceColumn; row: number; sure: number } | null => null);
  let tried = 0;
  // Which place it is shows in a part of a log of hundreds of thousands of cases; the times told are those of all.
  const strides = findings.map(({ times }) => Math.max(1, Math.floor(times.length / STANDING_TIMES)));
  for (const [at, finding] of findings.entries()) {
    const order = inOrder(finding, strides[at]);
    const { told: all } = beside(...elsewhereOf(order, [[], []], -1)), whole = all.median - all.othersMedian;
    for (const column of columns) {
      if (column.id === finding.column) continue;
      yield;
      const rows = parted(order, column);
      for (let row = 0; row < column.labels.length; row++) {
        const there = thereOf(order, rows, row);
        if (column.labels[row] === null || there[0].length < FEWEST || there[1].length < FEWEST) continue;
        const elsewhere = elsewhereOf(order, rows, row);
        if (elsewhere[0].length < FEWEST || elsewhere[1].length < FEWEST) continue;
        tried++;
        const [own, others] = [beside(...there), beside(...elsewhere)], wide = own.told.median - own.told.othersMedian, left = others.told.median - others.told.othersMedian;
        if (wide * whole <= 0 || Math.abs(wide) < THERE * Math.abs(whole) || Math.abs(left) > ELSEWHERE * Math.abs(wide)) continue;
        const sure = Math.abs(own.above - others.above) / Math.sqrt(own.error + others.error), known = best[at];
        if (!known || sure > known.sure) best[at] = { column, row, sure };
      }
    }
  }
  const bar = errorsAmong(Math.max(1, tried)), places: (PlacedTimes | null)[] = [];
  for (const [at, place] of best.entries()) {
    if (!place || place.sure < bar) { places.push(null); continue; }
    places.push({ label: place.column.labels[place.row]!, there: beside(...every(findings[at], place, true)).told, elsewhere: beside(...every(findings[at], place, false)).told });
    yield;
  }
  return places;
}

/** Two groups' typical times, how much more of the first lies above the middle of both, and that difference's error, squared. */
function beside(own: Times, others: Times): { told: TimesBeside; above: number; error: number } {
  const middle = middleOf(together(own, others)), [a, b] = [own, others].map((times) => (above(times, middle) + 0.5) / (times.length + 1));
  return {
    told: { cases: own.length, median: middleOf(own), others: others.length, othersMedian: middleOf(others) },
    above: a - b, error: a * (1 - a) / own.length + b * (1 - b) / others.length,
  };
}

/** "Above all with Branch “North”: 9 days against 4 days for the others there; elsewhere 4 days against 5 days", or nothing. Round LM-C380: "and" between the two did not say which was whose. */
export const whereLongerWords = (place: PlacedTimes | undefined, duration: (seconds: number) => string): string => place
  ? `Above all with ${place.label}: ${duration(place.there.median)} against ${duration(place.there.othersMedian)} for the others there; elsewhere ${bothWays(duration(place.elsewhere.median), duration(place.elsewhere.othersMedian))}` : "";
/** Round LM-C141: "4 days against 5 days"; "4 days either way" where both are the same. */
export const bothWays = (own: string, others: string): string => own === others ? `${own} either way` : `${own} against ${others}`;
/** The same for a sheet whose other columns are in hours. */
export const inHours = (seconds: number): string => `${(seconds / 3600).toLocaleString("en-US", { maximumFractionDigits: 1 })} hours`;
