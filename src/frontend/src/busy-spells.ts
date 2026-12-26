// Round LM-C130: months in which far more (or fewer) cases started than before and after.
//
// Three times as many claims after a hailstorm, a third of the orders while the shop was moved: whoever reads that cases
// of June took longer, or were declined more often, wants to know that first. How much one month differs from the next
// anyway is read from the log itself: where each does, no month is told.
import { errorsAmong } from "./chance";
import type { ComparisonText, Told } from "./compare";
import { FEWEST, type CasePeriods, type LogPart } from "./log-parts";
import type { CaseGroup } from "./case-groups";
import { inChunks, type Slices } from "./slices";
import { clearestRun, joinedYears, over, passes, runsOf, whenWords, type Figures, type Run } from "./spells";

export interface BusySpell {
  /** When, as "Jun 2025", and the first day of it. */
  when: string;
  from: string;
  /** "month", "week"... */
  unit: string;
  /** Cases started a period, before and after and within, on average. */
  mean: readonly [number, number];
  /** All of them. */
  cases: readonly [number, number];
  periods: readonly { name: string; cases: number; mean: number; usable: boolean; within: boolean }[];
  behind: Int32Array;
  within: readonly number[];
  /** Round LM-C131: the kind most of the additional cases are of, and how many of it start a period, before and after and within. */
  kind?: { group: CaseGroup; mean: readonly [number, number] };
}

/** Of the additional cases so many are of one kind, and it is so much more common among all cases then, for it to be named. */
const MOST = 0.5, MORE_COMMON = 1.4;
/** Standard errors, how many times as many at least, and findings at most. */
const ERRORS = 4, TIMES = 1.5, TOLD = 2;

const middle = (values: readonly number[]) => { const sorted = [...values].sort((a, b) => a - b), half = sorted.length >> 1; return sorted.length % 2 ? sorted[half] : (sorted[half - 1] + sorted[half]) / 2; };
const unitOf = (name: string) => /^\d{4}$/.test(name) ? "year" : /^Q\d/.test(name) ? "quarter" : /week/.test(name) ? "week" : "month";

/** The share of the days from Monday to Friday, from `from` until `until`, that are among the days off. */
function closed(from: string, until: string, off: ReadonlySet<string>): number {
  let days = 0, without = 0;
  for (let at = Date.parse(from); at < Date.parse(until); at += 86_400_000) { const day = new Date(at); if (day.getUTCDay() % 6) { days++; if (off.has(day.toISOString().slice(0, 10))) without++; } }
  return days ? without / days : 0;
}

/** `daysOff`: the days nobody worked though their weekday is a working day (work-calendar.ts). */
export function* busySpellSlices({ periods, of }: CasePeriods, daysOff: () => Slices<readonly string[]> = function* () { return []; }, kinds: readonly LogPart[] = []): Slices<BusySpell[]> {
  if (!passes(periods)) return [];
  const counts = periods.map(() => 0);
  yield* inChunks(of.length, (from, to) => { for (let index = from; index < to; index++) if (of[index] >= 0) counts[of[index]]++; });
  // The log may begin or end within its first and last period.
  const usable = periods.map((_, at) => at).slice(1, -1), unit = unitOf(periods[1].name.words.replace("cases started in ", ""));
  if (usable.length < 4) return [];
  const own = { timed: periods.map(() => 1), sums: counts, squares: counts.map((count) => count * count) };
  // How much more periods differ than cases coming by chance would (1): 0.455 is the middle of such squares.
  const uneven = Math.max(1, middle(usable.slice(1, -1).map((at) => { const usual = Math.max(1, (counts[at - 1] + counts[at + 1]) / 2); return (counts[at] - usual) ** 2 / (1.5 * usual); })) / 0.455), errors = Math.max(ERRORS, errorsAmong(runsOf(periods.length)));
  const apart = (a: Figures, b: Figures) => { const [few, many] = [Math.min(a.mean, b.mean), Math.max(a.mean, b.mean)]; return many >= TIMES * few && Math.max(a.sum, b.sum) >= FEWEST && many - few >= errors * Math.sqrt(uneven * (a.mean / a.cases + b.mean / b.cases)); };
  const taken = new Set<number>(), found: { part: null; run: Run }[] = [];
  while (found.length < 2 * TOLD) {
    const run = clearestRun(own, usable, apart, taken, 1);
    if (!run) break;
    for (const at of run.within) taken.add(at);
    // Weeks with holidays have fewer cases, and that is no news.
    if (run.mean[1] < run.mean[0]) {
      const off = new Set(yield* daysOff()), without = run.within.reduce((sum, at) => sum + closed(periods[at].from!, periods[at + 1].from!, off), 0) / run.within.length;
      if (without && TIMES * run.mean[1] >= (1 - without) * run.mean[0]) continue;
    }
    found.push({ part: null, run });
  }
  const alike = (at: number, { mean: [usual, then] }: Run) => at > 0 && at < periods.length - 1 && (then > usual ? counts[at] >= TIMES * usual : TIMES * counts[at] <= usual);
  return joinedYears(found, periods, alike).slice(0, TOLD).map(({ within, around }) => {
    const inside = new Set(within), beside = over(own, around), spell = over(own, within);
    const more = kinds.flatMap(({ group, cases }) => {
      const each = periods.map(() => 0);
      for (const index of cases) if (of[index] >= 0) each[of[index]]++;
      const mean = [around, within].map((places) => places.reduce((sum, at) => sum + each[at], 0) / places.length) as [number, number], part = (mean[1] - mean[0]) / (spell.mean - beside.mean);
      return spell.mean > beside.mean && part >= MOST && mean[1] / spell.mean >= MORE_COMMON * mean[0] / beside.mean ? [{ group, mean, part }] : [];
    }).sort((a, b) => b.part - a.part)[0];
    return {
      within, ...(more ? { kind: { group: more.group, mean: more.mean } } : {}),
      when: whenWords(within, periods), from: periods[within[0]].from!, unit, mean: [beside.mean, spell.mean], cases: [beside.sum, spell.sum],
      periods: periods.map(({ name }, at) => ({ name: name.short, cases: counts[at], mean: counts[at], usable: usable.includes(at), within: inside.has(at) })),
      behind: Int32Array.from(Array.from(of.keys()).filter((index) => inside.has(of[index]))),
    };
  });
}

/** "In Jun 2025", and round LM-C209 "From Sep 2010 to Jul 2012, except Aug 2011,", not "In Sep 2010 to Jul 2012 except Aug 2011". */
const inWhen = (when: string): string => / to /.test(when) && !/^the |, | and /.test(when) ? `From ${when.replace(/ except (.*)$/u, ", except $1,")}` : `In ${when}`;
/** "In Jun 2025 2.9 times as many cases started as before and after: 505, not 174 a month." */
export function busySpellTold({ when, unit, mean: [usual, now], periods, kind }: BusySpell): Told {
  const count = (value: number) => Math.round(value).toLocaleString("en-US"), each = periods.filter(({ within }) => within).length > 1 ? ` a ${unit}` : "";
  const of: ComparisonText[] = kind ? [" Most of the additional ones were ", { b: kind.group.name.words.replace(/^cases /, "") }, `: ${count(kind.mean[1])}${each}, not ${count(kind.mean[0])}.`] : [];
  // Of next to none before and after how many times as many says nothing.
  if (now > 20 * usual) return { head: [`${inWhen(when)} `, { b: `${count(now)} cases started${each}` }, `, hardly any before and after.`], rest: of, why: of };
  return now > usual
    ? { head: [`${inWhen(when)} `, { b: `${(now / usual).toFixed(1).replace(/\.0$/, "")} times as many cases started` }, ` as before and after: ${count(now)}${each}, not ${count(usual)}${each || ` a ${unit}`}.`], rest: of, why: of }
    : { rest: [], why: [], head: [`${inWhen(when)} `, { b: `only ${count(now)} cases started${each}` }, `, not ${count(usual)}${each ? "" : ` a ${unit}`} as before and after.`] };
}

/** Its cases, as the filters name them. */
export const busySpellCases = ({ when }: BusySpell): string => `cases started in ${when}`;
