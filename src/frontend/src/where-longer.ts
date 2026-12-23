// Round LM-C120: where the cases of a value take longer. "Priority “High” takes 9 days, the others 4" may be so of every
// case, or of the ones from one branch only, and whoever wants to do something about it needs to know which. As outcomes.ts
// says it of what cases come to, each finding about a time is held here against the values of the other columns: the one
// with which nearly all of the difference lies is named, with the typical times there and elsewhere.
import { errorsAmong } from "./chance";
import { inChunks, type Slices } from "./slices";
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

/** The times of a finding's cases and of the others, for each value of a column and for the cases without one. */
type Sides = [number[], number[]];
function* parted({ times, own }: TimedFinding, column: PlaceColumn, stride: number): Slices<{ rows: Sides[]; none: Sides }> {
  const rows = column.labels.map((): Sides => [[], []]), none: Sides = [[], []];
  yield* inChunks(Math.ceil(times.length / stride), (from, to) => { for (let index = from * stride; index < to * stride && index < times.length; index += stride) {
    if (own[index] < 0 || Number.isNaN(times[index])) continue;
    (column.of[index] < 0 ? none : rows[column.of[index]])[own[index] ? 0 : 1].push(times[index]);
  } });
  return { rows, none };
}
const elsewhereOf = ({ rows, none }: { rows: Sides[]; none: Sides }, row: number): Sides => {
  const others = rows.filter((_, other) => other !== row);
  return [none[0].concat(...others.map((side) => side[0])), none[1].concat(...others.map((side) => side[1]))];
};

/** For each finding, the value of another column with which nearly all of its difference lies, or null. */
export function* whereLongerSlices(findings: readonly TimedFinding[], columns: readonly PlaceColumn[]): Slices<(PlacedTimes | null)[]> {
  const best = findings.map((): { column: PlaceColumn; row: number; sure: number } | null => null);
  let tried = 0;
  // Which place it is shows in a part of a log of hundreds of thousands of cases; the times told are those of all.
  const strides = findings.map(({ times }) => Math.max(1, Math.floor(times.length / STANDING_TIMES)));
  for (const [at, finding] of findings.entries()) {
    let whole = NaN;
    for (const column of columns) {
      if (column.id === finding.column) continue;
      yield;
      const sides = yield* parted(finding, column, strides[at]);
      if (Number.isNaN(whole)) { const all = beside(...elsewhereOf(sides, -1)).told; whole = all.median - all.othersMedian; }
      for (const [row, there] of sides.rows.entries()) {
        if (column.labels[row] === null || there[0].length < FEWEST || there[1].length < FEWEST) continue;
        const elsewhere = elsewhereOf(sides, row);
        if (elsewhere[0].length < FEWEST || elsewhere[1].length < FEWEST) continue;
        tried++;
        const [own, others] = [beside(...there), beside(...elsewhere)], wide = own.told.median - own.told.othersMedian, left = others.told.median - others.told.othersMedian;
        yield;
        if (wide * whole <= 0 || Math.abs(wide) < THERE * Math.abs(whole) || Math.abs(left) > ELSEWHERE * Math.abs(wide)) continue;
        const sure = Math.abs(own.above - others.above) / Math.sqrt(own.error + others.error), known = best[at];
        if (!known || sure > known.sure) best[at] = { column, row, sure };
      }
    }
  }
  const bar = errorsAmong(Math.max(1, tried)), places: (PlacedTimes | null)[] = [];
  for (const [at, place] of best.entries()) {
    if (!place || place.sure < bar) { places.push(null); continue; }
    const sides = yield* parted(findings[at], place.column, 1);
    places.push({ label: place.column.labels[place.row]!, there: beside(...sides.rows[place.row]).told, elsewhere: beside(...elsewhereOf(sides, place.row)).told });
    yield;
  }
  return places;
}

/** Two groups' typical times, how much more of the first lies above the middle of both, and that difference's error, squared. */
function beside(own: readonly number[], others: readonly number[]): { told: TimesBeside; above: number; error: number } {
  const middle = middleOf(Float64Array.from([...own, ...others]).sort());
  const share = (times: readonly number[]) => { let above = 0; for (const time of times) if (time > middle) above++; return (above + 0.5) / (times.length + 1); };
  const [a, b] = [share(own), share(others)];
  return {
    told: { cases: own.length, median: middleOf(Float64Array.from(own).sort()), others: others.length, othersMedian: middleOf(Float64Array.from(others).sort()) },
    above: a - b, error: a * (1 - a) / own.length + b * (1 - b) / others.length,
  };
}

/** "Above all with Branch “North”: 9 days, the others there 4 days; elsewhere 4 days and 4 days", or nothing. */
export const whereLongerWords = (place: PlacedTimes | undefined, duration: (seconds: number) => string): string => place
  ? `Above all with ${place.label}: ${duration(place.there.median)}, the others there ${duration(place.there.othersMedian)}; elsewhere ${duration(place.elsewhere.median)} and ${duration(place.elsewhere.othersMedian)}` : "";
/** The same for a sheet whose other columns are in hours. */
export const inHours = (seconds: number): string => `${(seconds / 3600).toLocaleString("en-US", { maximumFractionDigits: 1 })} hours`;
