// Round SH: what changed and is as before again by the end of the log: a season, not a change since some month.
import { sharesApart } from "./compare";
import { wide } from "./share-changes";

/** Cases on each side; standard errors between them; and the part of a change that is gone again where it came back. */
const FEWEST = 20, ERRORS = 4, AS_BEFORE = 0.6;

/**
 * Round SH: whether what changed is as before again in the last periods. "Since Apr 2025 2% of the cases go through “De-iced”,
 * 14% before" was told of a log that ends in November, when the aircraft were de-iced again: a winter, not a change. Given is the first period (its place) from which it is as before, null where it is not.
 */
export function cameBack({ periods, at }: { periods: readonly { cases: number; held: number; usable: boolean }[]; at: number }): number | null {
  const usable = periods.map((period, place) => ({ ...period, place })).filter((period) => period.usable), before = usable.filter(({ place }) => place < at), after = usable.filter(({ place }) => place >= at);
  const all = (of: readonly { cases: number; held: number }[]) => ({ cases: of.reduce((sum, { cases }) => sum + cases, 0), held: of.reduce((sum, { held }) => sum + held, 0) }), first = all(before);
  for (let last = 1; last < after.length; last++) {
    const then = all(after.slice(0, -last)), now = all(after.slice(-last));
    if (Math.min(first.cases, then.cases, now.cases) < FEWEST) continue;
    const [usual, other, again] = [first, then, now].map(({ cases, held }) => held / cases), gap = other - usual;
    if (Math.sign(other - again) === Math.sign(gap) && Math.abs(other - again) >= AS_BEFORE * Math.abs(gap) && wide(other, again) && sharesApart(then.held, then.cases, now.held, now.cases, ERRORS)) return after[after.length - last].place;
  }
  return null;
}
