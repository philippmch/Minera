// Round SX: a wait that differs only because another step has come to lie in it.
//
// Since June a parcel service tells online shops' customers by message when it will come, the evening before. "Since June cases typically
// spend 5.4 hours between “Arrived at depot” and “Out for delivery”, 21 before" was told of it, and "Sender type “Business” or “Private”: 17 hours,
// the others 10": a wait is counted from one step right to the next, so of the parcels with a message only those were left that went out without one
// having come in between, the late ones. All of them go out the next morning as ever. Where a step lies between two others far more often on one
// side than on the other, the sides are held against each other from the one to the other, whatever lies between.
import type { SpanMeasure } from "./attribute-breakdown";
import type { FlatCases } from "./flat-cases";
import { numberList } from "./number-list";
import { inChunks, type Slices } from "./slices";
import { ascending } from "./sorted";
import { middleOf } from "./timing-overview";

/** By how much more of the one side's cases something must lie in between, the cases needed, and the part of the difference that must be left with it. */
const MORE_OFTEN = 0.1, FEWEST = 30, LEFT = 0.5;

/**
 * Whether the cases of side 1 wait `gap` seconds longer (or less: below 0) from `from` right to `to` than those of side 0 only because something else
 * lies in between more often on the one side: counted over whatever does, less than half of that is left.
 */
export function* onlyPartedSlices({ offsets, steps, ends, starts }: Pick<FlatCases, "offsets" | "steps" | "ends" | "starts">, from: number, to: number, sideOf: (index: number) => number, gap: number, measure: SpanMeasure): Slices<boolean> {
  if (from === to) return false;
  const whole = [numberList(), numberList()], right = [0, 0];
  yield* inChunks(offsets.length - 1, (low, high) => { for (let index = low; index < high; index++) {
    // From the last time the case was at `from` before it first comes to `to`.
    let since = -1, at = offsets[index];
    for (; at < offsets[index + 1]; at++) if (steps[at] === from) since = at; else if (steps[at] === to && since >= 0) break;
    if (at === offsets[index + 1]) continue;
    const side = sideOf(index), begun = starts && starts[at] <= ends[at] ? starts[at] : ends[at];
    if (side < 0 || Number.isNaN(begun) || Number.isNaN(ends[since])) continue;
    whole[side].push(begun > ends[since] ? measure(ends[since], begun) : 0);
    if (since === at - 1) right[side]++;
  } });
  if (Math.min(whole[0].length, whole[1].length) < FEWEST || Math.abs(right[0] / whole[0].length - right[1] / whole[1].length) < MORE_OFTEN) return false;
  const [others, own] = whole.map((times) => middleOf(ascending(times.all())));
  return (own - others) * Math.sign(gap) < LEFT * Math.abs(gap);
}
