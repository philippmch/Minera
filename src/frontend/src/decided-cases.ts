// Round LM-C125: when it is settled how a case ends.
//
// A quote that is not answered is reminded after ten days. "42% of the cases going through “Reminder sent” end with “Order
// confirmed”, 60% of those that go on without it" was told of it, as if the reminder kept customers from ordering: the
// others had mostly answered before the ten days were over. What a step leads to can be asked only of cases for which it
// was still open how they end by then. That is settled with the first step after which (nearly) all cases end the same way
// ("Order received", before the "Order confirmed" they end with), or else with the last one.
import type { FlatCases } from "./flat-cases";
import { numberList } from "./number-list";
import { inChunks, type Slices } from "./slices";
import { ascending } from "./sorted";

/** The share of a step's cases that end one way for it to settle that, and how much rarer other ends must be among them than among all. */
const SETTLES = 0.95, RARER = 0.25;

/** Cases that went on from a step, at least, for how long that takes to be known; and the part of them that had by then. */
const GOING_ON = 20, NEARLY_ALL = 0.95;

/** The time (ms) at which each case that is over was settled, NaN for the others. `of`: how each ends, a place below `width`, or -1. */
export function* decidedSlices({ names, offsets, steps, ends, ids }: FlatCases, of: ArrayLike<number>, width: number): Slices<Float64Array> {
  const size = ids.length, count = names.length, held = new Float64Array(count * width), seen = new Int32Array(count).fill(-1), all = new Float64Array(width);
  let over = 0;
  yield* inChunks(size, (from, to) => { for (let index = from; index < to; index++) {
    if (of[index] < 0) continue;
    over++; all[of[index]]++;
    for (let at = offsets[index]; at < offsets[index + 1]; at++) if (seen[steps[at]] !== index) { seen[steps[at]] = index; held[steps[at] * width + of[index]]++; }
  } });
  // The end each step settles, -1 for one that leaves it open.
  const settles = new Int32Array(count).fill(-1);
  for (let step = 0; step < count; step++) {
    let cases = 0, most = 0;
    for (let end = 0; end < width; end++) { cases += held[step * width + end]; if (held[step * width + end] > held[step * width + most]) most = end; }
    const others = 1 - held[step * width + most] / cases;
    if (cases && others <= 1 - SETTLES && others <= RARER * (1 - all[most] / over)) settles[step] = most;
  }
  const decided = new Float64Array(size).fill(NaN), unsettled = new Uint8Array(count);
  let any = false, logEnd = -Infinity;
  yield* inChunks(size, (from, to) => { for (let index = from; index < to; index++) {
    for (let at = offsets[index]; at < offsets[index + 1]; at++) if (ends[at] > logEnd) logEnd = ends[at];
    if (of[index] < 0) continue;
    let sure = false;
    for (let at = offsets[index]; at < offsets[index + 1] && !sure; at++) if (!Number.isNaN(ends[at])) { decided[index] = ends[at]; sure = settles[steps[at]] === of[index]; }
    if (!sure && offsets[index + 1] > offsets[index]) { unsettled[steps[offsets[index + 1] - 1]] = 1; any = true; }
  } });
  if (!any) return decided;
  // Round LM-C277: a member who has had an induction and goes on training has no step after it, and may still cancel. Such a case was taken
  // for settled with its last step: "22% of the cases going through “Payment failed” end with “Cancelled”, 81% of those that were open as
  // long without it", as of the others only those who cancelled were seen to be open. It is as long as cases take to go on from there.
  const waits = Array.from(names, (_, step) => unsettled[step] ? numberList() : null);
  yield* inChunks(size, (from, to) => { for (let index = from; index < to; index++) for (let at = offsets[index]; at < offsets[index + 1] - 1; at++) { const wait = ends[at + 1] - ends[at]; if (wait >= 0) waits[steps[at]]?.push(wait); } });
  const open = waits.map((list) => { if (!list) return 0; const sorted = ascending(list.all()); return sorted.length >= GOING_ON ? sorted[Math.floor(NEARLY_ALL * (sorted.length - 1))] : 0; });
  yield* inChunks(size, (from, to) => { for (let index = from; index < to; index++) {
    const last = offsets[index + 1] - 1, step = steps[last];
    if (of[index] >= 0 && last >= offsets[index] && unsettled[step] && settles[step] !== of[index] && decided[index] === ends[last]) decided[index] = Math.max(decided[index], Math.min(logEnd, decided[index] + open[step]));
  } });
  return decided;
}
