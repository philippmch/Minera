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
