// Round LM-C208: columns of dates that only say when a case started.
//
// Of the twelve rows "Which cases end how" had for a town's 1,434 permits eight were months: the deadline, the planned end
// and the start in December 2010, each ending the same way, since things were done otherwise until April 2011. That is told
// of the cases by when they started, in a picture of its own. A date that is not tied to the start (since when a customer
// has a contract) is a matter of its own and stays.

/** The part of how far apart the cases started that the months of a date account for, and the cases read. */
const TIED = 0.8, SAMPLED = 20_000;

/** Whether the groups of a date (`group`, -1: none) are (nearly) the times the cases started at (`start`, NaN: not known). */
export function tellsWhenStarted(size: number, group: (index: number) => number, start: (index: number) => number): boolean {
  const every = Math.max(1, Math.ceil(size / SAMPLED)), counts = new Map<number, number>(), means = new Map<number, number>();
  let read = 0, mean = 0, all = 0, within = 0;
  for (let index = 0; index < size; index += every) {
    const own = group(index), at = own < 0 ? NaN : start(index);
    if (Number.isNaN(at)) continue;
    const gap = at - mean, count = (counts.get(own) ?? 0) + 1, before = means.get(own) ?? 0, off = at - before;
    mean += gap / ++read;
    all += gap * (at - mean);
    counts.set(own, count);
    means.set(own, before + off / count);
    within += off * (at - before - off / count);
  }
  return counts.size > 1 && read >= 4 * counts.size && all > 0 && 1 - within / all >= TIED;
}
