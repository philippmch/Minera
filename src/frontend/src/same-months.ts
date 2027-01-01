// Round LM-C119: values that stand out only because their cases came at another time.
//
// A housing association's tenants report repairs by app since February, and materials take a week instead of four days since
// April. "Channel “App”: typically 6.8d from “Materials ordered” to “Materials received”, the other cases 5.3d" was said
// of a channel that has nothing to do with it: most of its cases simply came after April. So a value is held against the
// others that started in the same month (week or day, in a short log) too, and left out where little of its difference is
// left there. A value that took over from another ("System B") has hardly any others beside it in the same months: nothing
// can be told from them, and it stays.
import { numbersOf } from "./number-list";

const DAY = 86_400_000;
/** The part of a difference that must be left among cases of the same months. */
const OWN_SHARE = 0.4;
/** Others a month needs to hold the value's cases against, and the share of these that such months must have. */
const BESIDE = 5, HELD_AGAINST = 0.5;

/** The month (week, day) each of these times falls in, counted from the first; -1 for none. All one where they span too little to tell. */
export function startPeriods(times: ArrayLike<number>): Int32Array {
  let first = Infinity, last = -Infinity;
  for (let index = 0; index < times.length; index++) if (times[index] < first) first = times[index];
  for (let index = 0; index < times.length; index++) if (times[index] > last) last = times[index];
  const span = last - first, length = span >= 120 * DAY ? 30.4375 * DAY : span >= 28 * DAY ? 7 * DAY : span >= 4 * DAY ? DAY : Infinity;
  return numbersOf(Int32Array, times, (time) => Number.isNaN(time) ? -1 : length === Infinity ? 0 : Math.floor((time - first) / length));
}

/**
 * Whether a difference between the cases with a value (`holds` 1) and the others (0; -1 for neither) is one of when they
 * came: `amounts` are what differs, each case's place by duration or whether it goes through a step (1 or 0).
 */
export function onlyOtherMonths(amounts: ArrayLike<number>, holds: ArrayLike<number>, periods: ArrayLike<number>): boolean {
  let most = 0;
  for (let index = 0; index < periods.length; index++) if (periods[index] > most) most = periods[index];
  const count = [new Float64Array(most + 1), new Float64Array(most + 1)], sum = [new Float64Array(most + 1), new Float64Array(most + 1)], cases = [0, 0], total = [0, 0];
  for (let index = 0; index < holds.length; index++) {
    const side = holds[index], period = periods[index];
    if (side < 0 || period < 0) continue;
    count[side][period]++; sum[side][period] += amounts[index]; cases[side]++; total[side] += amounts[index];
  }
  if (!cases[0] || !cases[1]) return false;
  let against = 0, weights = 0, left = 0;
  for (let period = 0; period <= most; period++) {
    const [others, held] = [count[0][period], count[1][period]];
    if (!held || others < BESIDE) continue;
    const weight = held * others / (held + others);
    against += held; weights += weight; left += weight * (sum[1][period] / held - sum[0][period] / others);
  }
  return against >= HELD_AGAINST * cases[1] && left / weights / (total[1] / cases[1] - total[0] / cases[0]) < OWN_SHARE;
}

/**
 * Round SW: of cases on several sides (-1: none) the share of each that `does` something, all counted as many a month as those of the first side; null where too few of these have some of each beside them.
 * Since June the employed's income is verified without papers, and since April one appraiser is slow: "31% of the cases with Appraiser “Norwood” and without “Income documents received” go through “Customer
 * called”; with only the first of the two 16%" held those of the summer against those of the whole year, and the papers have nothing to do with it.
 */
export function sharesOfSameMonths(side: ArrayLike<number>, does: ArrayLike<number>, periods: ArrayLike<number>, sides: number): number[] | null {
  let most = 0;
  for (let index = 0; index < periods.length; index++) if (periods[index] > most) most = periods[index];
  const width = most + 1, count = new Float64Array(sides * width), held = new Float64Array(sides * width);
  for (let index = 0; index < side.length; index++) { if (side[index] < 0 || periods[index] < 0) continue; const cell = side[index] * width + periods[index]; count[cell]++; held[cell] += does[index]; }
  const own = count.subarray(0, width).reduce((sum, cases) => sum + cases, 0), shares = new Array<number>(sides).fill(0);
  let against = 0;
  for (let period = 0; period < width; period++) {
    if (!count[period] || Array.from({ length: sides }, (_, one) => count[one * width + period]).some((cases, one) => one > 0 && cases < BESIDE)) continue;
    against += count[period];
    for (let one = 0; one < sides; one++) shares[one] += count[period] * held[one * width + period] / count[one * width + period];
  }
  return against >= HELD_AGAINST * own && against > 0 ? shares.map((sum) => sum / against) : null;
}
