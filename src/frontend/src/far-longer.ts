// Round QS: from which case on a few take far longer than all the others.
//
// Nine in ten of 4,200 payouts are on their way for 14 to 15 days, and 132 for six weeks. The slowest tenth begins at 15.2 days
// there, an ordinary time, and the slowest quarter is three quarters ordinary cases: neither says anything of those 132.

/** So many times as long as half of the cases, and so many times the width of the middle half above it (as outliers are told); so many cases at least, and at most this part of all. */
const TIMES = 1.5, WIDTHS = 3, FEWEST = 5, PART = 0.1;
/** The slowest tenth is clearly slower than the others where its fastest case takes so many times as long as half of all do. */
export const CLEARLY = 1.2;

/** Far above: so many times the median, and so many widths of the middle half above that. */
const above = (sorted: ArrayLike<number>, median: number): number => { const size = sorted.length, upper = sorted[Math.floor(0.75 * size)]; return Math.max(TIMES * median, upper + WIDTHS * (upper - sorted[size >> 2])); };
/** Round QT: the duration above which another case takes far longer than these do: far above, and longer than 95% of them. */
export const clearlyAbove = (sorted: ArrayLike<number>): number | null => { const size = sorted.length, median = sorted[size >> 1]; return median > 0 ? Math.max(above(sorted, median), sorted[Math.floor(0.95 * size)]) : null; };

/** The duration above which so few cases lie, by all durations in order; null where none or too many do. */
export function farLimit(sorted: ArrayLike<number>): number | null {
  const size = sorted.length, median = sorted[size >> 1];
  // Of a median of no time at all everything is far above.
  if (!(median > 0)) return null;
  const limit = above(sorted, median);
  return sorted[size - FEWEST] > limit && !(sorted[size - Math.floor(PART * size) - 1] > limit) ? limit : null;
}
/** The same, where the slowest tenth begins at an ordinary time: those few are what is slow in this log. */
export const onlyFewSlow = (sorted: ArrayLike<number>): number | null => sorted[sorted.length - Math.floor(PART * sorted.length) - 1] > CLEARLY * sorted[sorted.length >> 1] ? null : farLimit(sorted);
