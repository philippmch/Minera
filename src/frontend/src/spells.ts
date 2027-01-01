// Round LM-C130: runs of periods in which something was otherwise than before and after: how long cases take
// (slow-spells.ts, where this was written for round LM-C129), what they do (share-spells.ts), how many come (busy-spells.ts).
import type { CaseGroup } from "./case-groups";
import { FEWEST } from "./log-parts";

/** The part of all periods a spell may last, and the periods on each side of it that are asked. */
const LASTS = 1 / 4, BESIDE = 3;
/** Round SH: the same of what is known to have come back (share-spells.ts): a summer without de-icing is seven months of a year. */
export const SEASON = 3 / 4;

/** Of each period: its cases, and the sum of what is measured of them and of its squares. */
export interface Sums { timed: ArrayLike<number>; sums: ArrayLike<number>; squares: ArrayLike<number>; }
export interface Figures { cases: number; sum: number; square: number; mean: number; }
/** The periods of a spell and those beside it; averages and cases of [beside, within]. */
export interface Run { within: number[]; around: number[]; weight: number; mean: readonly [number, number]; cases: readonly [number, number]; }

const add = (to: Figures, { timed, sums, squares }: Sums, at: number) => { to.cases += timed[at]; to.sum += sums[at]; to.square += squares[at]; to.mean = to.sum / to.cases; };
export const over = (of: Sums, places: readonly number[]): Figures => {
  const all: Figures = { cases: 0, sum: 0, square: 0, mean: NaN };
  for (const at of places) add(all, of, at);
  return all;
};

/** The longest run of so many periods, and how many runs there are to look at. */
const longestOf = (count: number, lasts = LASTS) => Math.max(1, Math.floor(count * lasts));
export const runsOf = (count: number, lasts = LASTS): number => count * longestOf(count, lasts);
/** Of days and hours the weekend and the night would be told. */
export const passes = (periods: readonly CaseGroup[]): boolean => periods.length >= 4 && periods.every(({ name, from }) => from && name.words.startsWith("cases started in "));

/** The clearest run of periods whose cases are `apart` from those of the periods before it and from those after it, the same way; `fewest`: the cases of each side; `lasts`: the part of all periods it may be. */
export function clearestRun(own: Sums, usable: readonly number[], apart: (a: Figures, b: Figures) => boolean, taken: ReadonlySet<number>, fewest = FEWEST, lasts = LASTS): Run | null {
  const count = usable.length, longest = longestOf(count, lasts);
  let best: Run | null = null;
  for (let first = 1; first < count - 1; first++) {
    if (taken.has(usable[first])) continue;
    const before = usable.slice(0, first).filter((at) => !taken.has(at)).slice(-BESIDE), a = over(own, before), spell = over(own, []);
    if (a.cases < fewest) continue;
    for (let last = first; last < Math.min(count - 1, first + longest) && !taken.has(usable[last]); last++) {
      add(spell, own, usable[last]);
      if (spell.cases < fewest || !apart(spell, a)) continue;
      const after = usable.slice(last + 1).filter((at) => !taken.has(at)).slice(0, BESIDE), b = over(own, after), sign = Math.sign(spell.mean - a.mean);
      if (b.cases < fewest || sign !== Math.sign(spell.mean - b.mean) || !apart(spell, b)) continue;
      const within = usable.slice(first, last + 1), around = [...before, ...after], beside = over(own, around), middle = (spell.mean + beside.mean) / 2, far = (at: number) => sign * (own.sums[at] / own.timed[at] - middle);
      // Every period of it is one of those that differ, and none beside it.
      if (within.some((at) => far(at) <= 0) || around.some((at) => own.timed[at] >= fewest && far(at) > 0)) continue;
      const weight = Math.abs(spell.mean - beside.mean) * Math.sqrt(spell.cases);
      if (!best || weight > best.weight) best = { within, around, weight, mean: [beside.mean, spell.mean], cases: [beside.cases, spell.cases] };
    }
  }
  return best;
}

/**
 * The same months of several years as one finding of `part`, where they differ the same way: August, and July and August a year later.
 * `like`: whether a period differs so too (round LM-C131): the last winter of a log has no months after it to be held against.
 */
export function joinedYears<Part>(all: readonly { part: Part; run: Run }[], periods: readonly CaseGroup[], like?: (at: number, run: Run) => boolean): { part: Part; within: number[]; around: number[]; run: Run }[] {
  const joined: { part: Part; within: number[]; around: number[]; run: Run; sign: number; months: string[] }[] = [];
  for (const { part, run } of all) {
    const sign = Math.sign(run.mean[1] - run.mean[0]), months = run.within.map((at) => periods[at].from!.slice(5)), last = joined.find((other) => other.part === part && other.sign === sign && other.months.some((month) => months.includes(month)));
    if (last) { last.within = [...last.within, ...run.within].sort((a, b) => a - b); last.around = [...new Set([...last.around, ...run.around])].filter((at) => !last.within.includes(at)).sort((a, b) => a - b); }
    else joined.push({ part, within: [...run.within], around: [...run.around], run, sign, months });
  }
  if (like) for (const found of joined) {
    const wanted = new Set(found.within.map((at) => periods[at].from!.slice(5))), years = new Set(found.within.map((at) => periods[at].from!.slice(0, 4)));
    if (years.size < 2) continue;
    // All of a year's months in a row, or none of them.
    for (let at = 0; at < periods.length; at++) {
      const run: number[] = [];
      while (at + run.length < periods.length && wanted.has(periods[at + run.length].from!.slice(5))) run.push(at + run.length);
      if (run.length === wanted.size && !run.some((place) => found.within.includes(place) || found.around.includes(place)) && run.every((place) => like(place, found.run))) found.within = [...found.within, ...run].sort((a, b) => a - b);
      at += run.length;
    }
  }
  return joined;
}

const WEEK = "the week of ";
/** Months in a row on either side of one that is left out for that one to be named instead. */
const LONG_RUN = 4;
/** "Aug 2025", "Jul to Sep 2025", "Aug 2024 and Aug 2025", "the weeks of 15 to 22 Dec 2025" (round LM-C149). */
export function whenWords(within: readonly number[], periods: readonly CaseGroup[]): string {
  const runs: number[][] = [], name = (at: number) => periods[at].name.words.replace("cases started in ", "");
  for (const at of within) if (runs.at(-1)?.at(-1) === at - 1) runs.at(-1)!.push(at); else runs.push([at]);
  const words = (run: readonly number[]) => { const first = name(run[0]), last = name(run.at(-1)!), year = / \d{4}$/.exec(last)?.[0];
    if (run.length > 1 && first.startsWith(WEEK)) return `the weeks of ${first.slice(WEEK.length, year && first.endsWith(year) ? -year.length : undefined).replace(first.split(" ").at(-2) === last.split(" ").at(-2) && year && first.endsWith(year) ? / \p{L}+$/u : /$/, "")} to ${last.slice(WEEK.length)}`;
    return run.length === 1 ? first : `${year && first.endsWith(year) ? first.slice(0, -year.length) : first} to ${last}`; };
  // Round LM-C131: "Dec to Jan of each year", where the log has no other of them.
  const months = runs.map((run) => run.map((at) => periods[at].from!.slice(5)).join()), short = (run: readonly number[]) => words(run).replace(/ \d{4}/g, "");
  if (runs.length > 2 && months.every((each) => each === months[0]) && /^\p{L}+ \d{4}$/u.test(name(within[0]))
    && !periods.some(({ from }, at) => !within.includes(at) && months[0].split(",").includes(from!.slice(5)))) return `${short(runs[0])} of each year`;
  // Round LM-C191: "Sep 2010 to Jul 2011 and Sep 2011 to Jul 2012" is two years but one month, which is quicker read as that.
  const [first, second] = runs;
  if (runs.length === 2 && Math.min(first.length, second.length) >= LONG_RUN && second[0] - first.at(-1)! === 2) return `${words([first[0], second.at(-1)!])} except ${name(first.at(-1)! + 1)}`;
  return runs.map(words).join(", ").replace(/, ([^,]*)$/, " and $1");
}
