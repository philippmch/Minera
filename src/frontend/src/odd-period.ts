// Round ST: one odd period of everybody's does not hide what one part of the log does since then.
//
// A row of periods is a change where it lies lower before some day and higher from it on. In March a hailstorm made every workshop slow, and since June one of them
// takes 12 days for a repair, 3 before: its own row says high in March as in June, and nothing was told of it, or that the collisions take a little longer, as most of its
// cases are. Beside the others the row is plain. Used for whole cases (part-changes.ts, round SS), for the times between steps (value-changes.ts) and for what cases
// do (share-changes.ts).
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
