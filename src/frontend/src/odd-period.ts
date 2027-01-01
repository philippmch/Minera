// Round ST: one odd period of everybody's does not hide what one part of the log does since then.
//
// A row of periods is a change where it lies lower before some day and higher from it on. In March a hailstorm made every workshop slow, and since June one of them
// takes 12 days for a repair, 3 before: its own row says high in March as in June, and nothing was told of it, or that the collisions take a little longer, as most of its
// cases are. Beside the others the row is plain. Used for whole cases (part-changes.ts, round SS), for the times between steps (value-changes.ts) and for what cases
// do (share-changes.ts).
import { meansDiffer } from "./compare";
import type { ChangePoint } from "./group-overview";
import { ascending } from "./sorted";
import { middleOf } from "./timing-overview";

/** How much of what a part changed beside the others its cases must have changed as they are. */
const AS_THEY_ARE = 0.5;

/** A part's cases by period, with the sums and the sums of squares of what is asked of them. */
export interface PeriodRow { timed: readonly number[]; sums: readonly number[]; squares: readonly number[]; }

/**
 * Where a part's row of periods parts in two beside the `others` (their average in each period), if one period of these lies `spell` or more off their usual one; else
 * null. `find` parts a row. A spell is over by then: where the others are quicker for good since some month, the part did not get slower. `back`: how near their usual one
 * the others must be again, in spells.
 */
export function besideOddPeriod({ timed, sums, squares }: PeriodRow, others: readonly number[], spell: (usual: number) => number, back: number, find: (row: PeriodRow) => ChangePoint | null): ChangePoint | null {
  if (!others.length || others.some(Number.isNaN)) return null;
  const usual = middleOf(ascending([...others])), off = others.map((mean) => mean - usual), far = spell(usual);
  if (!off.some((gap) => Math.abs(gap) >= far)) return null;
  const point = find({ timed, sums: sums.map((sum, at) => sum - off[at] * timed[at]), squares: squares.map((square, at) => square - 2 * off[at] * sums[at] + timed[at] * off[at] ** 2) });
  if (!point || off.some((gap, at) => at >= point.at && Math.abs(gap) >= back * far)) return null;
  const side = (from: number, to: number) => { let cases = 0, sum = 0; for (let at = from; at < to; at++) { cases += timed[at]; sum += sums[at]; } return sum / cases; };
  const mean = [side(0, point.at), side(point.at, timed.length)] as const, beside = point.mean[1] - point.mean[0];
  return Math.sign(beside) * (mean[1] - mean[0]) >= AS_THEY_ARE * Math.abs(beside) ? { ...point, mean } : null;
}

/** Round SU: of an odd period, how near each other what comes before and after it must lie, in parts of how far off it is. */
const AS_BEFORE = 0.5;
/** And the standard errors it must be off by; how many periods in a row may be odd, and one of how many in all. */
const SURELY = 5, IN_A_ROW = 2, ONE_OF = 5;

/**
 * Round SU: the places of a row's odd periods: one or two in a row that lie `spell` or more off both what comes before and what comes after, which are much the same.
 * In January a shop's returns took four days longer, after Christmas, and since March those with one carrier do: "Since Jan 2026 cases with Carrier “Hermes” take 2.9 days
 * longer: 11.9 days on average, 9 days before" had both in one, two months early. A change is looked for, and its figures told, without such a period. Neither the first nor
 * the last one is odd: nobody knows what came before or comes after it.
 */
export function oddPeriods({ timed, sums, squares }: PeriodRow, spell: (usual: number) => number): number[] {
  const size = timed.length, odd = new Set<number>(), most = Math.floor(size / ONE_OF);
  const over = (places: readonly number[]) => { let cases = 0, sum = 0, square = 0; for (const at of places) { cases += timed[at]; sum += sums[at]; square += squares[at]; } return { cases, sum, square, mean: sum / cases }; };
  /** Up to two periods beside one, on one side, that are not odd themselves. */
  const beside = (from: number, step: 1 | -1) => { const places: number[] = []; for (let at = from; at >= 0 && at < size && places.length < 2; at += step) if (!odd.has(at)) places.push(at); return over(places); };
  while (odd.size < most) {
    let best: { places: number[]; off: number } | null = null;
    for (let first = 1; first < size - 1; first++) for (let last = first; last < Math.min(size - 1, first + IN_A_ROW) && odd.size + last - first < most; last++) {
      const places = Array.from({ length: last - first + 1 }, (_, at) => first + at);
      if (places.some((at) => odd.has(at))) continue;
      const before = beside(first - 1, -1), after = beside(last + 1, 1), run = over(places), way = Math.sign(run.mean - before.mean), off = Math.min(way * (run.mean - before.mean), way * (run.mean - after.mean));
      if (!(off > 0) || Math.abs(after.mean - before.mean) > AS_BEFORE * off || off < spell((before.mean + after.mean) / 2) || off <= (best?.off ?? 0)) continue;
      if (!places.every((at) => way * (sums[at] / timed[at] - before.mean) >= AS_BEFORE * off && way * (sums[at] / timed[at] - after.mean) >= AS_BEFORE * off)) continue;
      // The periods right beside it are not as far off themselves.
      if ([first - 1, last + 1].some((at) => !odd.has(at) && way * (run.mean - sums[at] / timed[at]) < AS_BEFORE * off)) continue;
      const around = { cases: before.cases + after.cases, sum: before.sum + after.sum, square: before.square + after.square };
      if (meansDiffer(run.sum, run.square, run.cases, around.sum, around.square, around.cases, SURELY)) best = { places, off };
    }
    if (!best) break;
    for (const at of best.places) odd.add(at);
  }
  return [...odd].sort((a, b) => a - b);
}

/** " These figures leave out Jan 2026, which was unusual for all cases." */
export const oddText = (periods: readonly { name: string; odd?: true }[]): string => {
  const names = periods.filter(({ odd }) => odd).map(({ name }) => name);
  return names.length ? ` These figures leave out ${names.length > 1 ? `${names.slice(0, -1).join(", ")} and ${names.at(-1)}` : names[0]}, which ${names.length > 1 ? "were" : "was"} unusual for all cases.` : "";
};
