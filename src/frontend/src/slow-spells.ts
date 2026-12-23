// Round LM-C129: months in which cases took longer than before and after.
//
// Half the office is away in August, and whatever comes in then takes two weeks instead of one, year after year; a
// partner's system was down in March. "What changed" looks for a day from which on things are otherwise, and of what
// passed again it said nothing: the average of all cases was what August made of it. Here each short run of the periods
// is held against those just before and just after it: cases of both must have been quicker (or slower), in the log as a
// whole or in a part of it while the other cases were as ever. The same months of two years are told as one.
import { errorsAmong } from "./chance";
import type { CaseGroup } from "./case-groups";
import { RUNNING } from "./case-target";
import { gapWords, meansDiffer, timeWords, type ComparisonText } from "./compare";
import { FEWEST, UNFINISHED, type CasePeriods, type LogPart } from "./log-parts";
import type { SpanMeasure } from "./attribute-breakdown";
import type { LogCases } from "./over-time";
import { timeGapSlices } from "./part-changes";
import { inChunks, type Slices } from "./slices";
import type { CaseTime } from "./value-changes";

export interface SlowSpell {
  /** The part of the cases it is told of; null: all of them. */
  group: CaseGroup | null;
  /** When its cases started, as "Aug 2025" or "Aug 2024 and Jul to Aug 2025", and the first day of it. */
  when: string;
  from: string;
  /** The cases started just before and after, and those started within; how long they take on average. */
  cases: readonly [number, number];
  mean: readonly [number, number];
  /** Of a part: how long the other cases take on average, around and within. */
  others: readonly [number, number] | null;
  reasons: readonly (CaseTime & { gap: number })[];
  periods: readonly { name: string; cases: number; mean: number; usable: boolean; within: boolean }[];
  /** The cases started within. */
  behind: Int32Array;
}

/** Standard errors on each side, how much longer they take at least, the part of all periods a spell may last and the periods beside it that are asked. */
const ERRORS = 4, PART_ERRORS = 4.5, WIDE = 0.2, LASTS = 1 / 4, BESIDE = 3;
/** Findings at most, of all cases and of parts. */
const TOLD = 2, PARTS_TOLD = 2;
/** Of a spell of the whole log so much lies in one part, or of a part's so little in the others, for it to be that part's. */
const ALONE = 0.65, STILL = 0.3;

interface Sums { timed: number[]; sums: number[]; squares: number[]; still: number[]; }
interface Figures { cases: number; sum: number; square: number; mean: number; }
interface Run { within: number[]; around: number[]; weight: number; mean: readonly [number, number]; cases: readonly [number, number]; }

const over = ({ timed, sums, squares }: Sums, places: readonly number[]): Figures => {
  let cases = 0, sum = 0, square = 0;
  for (const at of places) { cases += timed[at]; sum += sums[at]; square += squares[at]; }
  return { cases, sum, square, mean: sum / cases };
};
const apart = (a: Figures, b: Figures, errors: number) => Math.abs(a.mean - b.mean) >= Math.max(60, WIDE * Math.min(a.mean, b.mean)) && meansDiffer(a.sum, a.square, a.cases, b.sum, b.square, b.cases, errors);

/** The clearest run of periods whose cases take longer (or shorter) than those of the periods before and of those after it. */
function clearest(own: Sums, usable: readonly number[], errors: number, taken: ReadonlySet<number>): Run | null {
  const count = usable.length, longest = Math.max(1, Math.floor(count * LASTS));
  let best: Run | null = null;
  for (let first = 1; first < count - 1; first++) for (let last = first; last < Math.min(count - 1, first + longest); last++) {
    const within = usable.slice(first, last + 1);
    if (within.some((at) => taken.has(at))) break;
    const before = usable.slice(0, first).filter((at) => !taken.has(at)).slice(-BESIDE), after = usable.slice(last + 1).filter((at) => !taken.has(at)).slice(0, BESIDE);
    const spell = over(own, within), a = over(own, before), b = over(own, after), sign = Math.sign(spell.mean - a.mean);
    if (Math.min(a.cases, b.cases, spell.cases) < FEWEST || sign !== Math.sign(spell.mean - b.mean) || !apart(spell, a, errors) || !apart(spell, b, errors)) continue;
    const around = [...before, ...after], beside = over(own, around), middle = (spell.mean + beside.mean) / 2;
    // Every period of it is one of the slow ones, and none beside it.
    if (within.some((at) => sign * (own.sums[at] / own.timed[at] - middle) <= 0) || around.some((at) => own.timed[at] >= FEWEST && sign * (own.sums[at] / own.timed[at] - middle) > 0)) continue;
    const weight = Math.abs(spell.mean - beside.mean) * Math.sqrt(spell.cases);
    if (!best || weight > best.weight) best = { within, around, weight, mean: [beside.mean, spell.mean], cases: [beside.cases, spell.cases] };
  }
  return best;
}

/** The spells of a log and of its parts, those of all cases first. */
export function* slowSpellSlices({ table, running }: Pick<LogCases, "table" | "running">, parts: readonly LogPart[], { periods, of, seconds, recent }: CasePeriods, measure: SpanMeasure): Slices<SlowSpell[]> {
  // Of days and hours the weekend and the night would be told.
  if (periods.length < 4 || !periods.every(({ name, from }) => from && name.words.startsWith("cases started in "))) return [];
  const size = table.ids.length, count = periods.length;
  function* tally(members: Int32Array | null): Slices<Sums> {
    const to: Sums = { timed: periods.map(() => 0), sums: periods.map(() => 0), squares: periods.map(() => 0), still: periods.map(() => 0) };
    yield* inChunks(members?.length ?? size, (start, until) => { for (let place = start; place < until; place++) {
      const index = members ? members[place] : place, at = of[index], took = seconds[index];
      if (at < 0) continue;
      to.timed[at]++; to.sums[at] += took; to.squares[at] += took * took;
      if (running[index] === RUNNING) to.still[at]++;
    } });
    return to;
  }
  const less = (all: Sums, own: Sums): Sums => { const without = (key: keyof Sums) => all[key].map((value, at) => value - own[key][at]); return { timed: without("timed"), sums: without("sums"), squares: without("squares"), still: without("still") }; };
  const usableOf = (own: Sums) => periods.map((_, at) => at).filter((at) => own.timed[at] > 0 && own.still[at] < UNFINISHED * own.timed[at] && !recent?.[at]);
  const whole = yield* tally(null), tries = count * Math.max(1, Math.floor(count * LASTS)), sums = new Map<LogPart, Sums>();
  for (const part of parts) sums.set(part, yield* tally(part.cases));
  /** How much longer than around it the cases of a run take. */
  const gapOf = (own: Sums, { within, around }: Run) => over(own, within).mean - over(own, around).mean;

  const found: { part: LogPart | null; run: Run }[] = [], taken = new Set<number>(), usable = usableOf(whole);
  while (found.length < 2 * TOLD) {
    const run = clearest(whole, usable, Math.max(ERRORS, errorsAmong(tries)), taken);
    if (!run) break;
    for (const at of run.within) taken.add(at);
    // Where the others were as ever it is told of the part it lies in.
    const gap = run.mean[1] - run.mean[0], own = parts.map((part) => ({ part, gap: gapOf(sums.get(part)!, run), share: over(sums.get(part)!, run.within).cases / run.cases[1], rest: gapOf(less(whole, sums.get(part)!), run) }))
      .filter(({ part, gap: held, share, rest }) => over(less(whole, sums.get(part)!), run.within).cases >= FEWEST && held * share / gap >= ALONE && Math.abs(rest) <= STILL * Math.abs(gap)).sort((a, b) => Math.abs(a.rest) - Math.abs(b.rest))[0];
    found.push({ part: own?.part ?? null, run });
    yield;
  }
  const candidates: { part: LogPart; run: Run }[] = [], errors = Math.max(PART_ERRORS, errorsAmong(Math.max(1, tries * parts.length)));
  for (const part of parts) {
    const own = sums.get(part)!, rest = less(whole, own), run = clearest(own, usableOf(own), errors, taken);
    yield;
    if (!run || over(rest, run.within).cases < FEWEST || over(rest, run.around).cases < FEWEST) continue;
    const gap = run.mean[1] - run.mean[0], beside = gapOf(rest, run);
    if (Math.sign(gap) * beside <= STILL * Math.abs(gap)) candidates.push({ part, run });
  }
  candidates.sort((a, b) => b.run.weight - a.run.weight);
  // A value that stands for the same cases ("Region North" for "Office Oslo"), or shares them, had the same spell.
  const own: typeof candidates = [];
  for (const item of candidates) if (own.length < PARTS_TOLD && !own.some(({ run }) => run.within.some((at) => item.run.within.includes(at)))) own.push(item);

  const told = joinedYears([...found, ...own]), out: SlowSpell[] = [];
  for (const { part, within, around } of told.slice(0, TOLD + PARTS_TOLD)) {
    const inside = new Set(within), beside = new Set(around), figures = part ? sums.get(part)! : whole, rest = part && less(whole, figures), slow = over(figures, within), usual = over(figures, around), counted = new Set(usableOf(figures)), behind: number[] = [];
    const members = part?.cases ?? Int32Array.from({ length: size }, (_, index) => index);
    yield* inChunks(members.length, (from, to) => { for (let place = from; place < to; place++) if (inside.has(of[members[place]])) behind.push(members[place]); });
    out.push({
      group: part?.group ?? null, when: whenWords(within, periods), from: periods[within[0]].from!, cases: [usual.cases, slow.cases], mean: [usual.mean, slow.mean], others: rest && [over(rest, around).mean, over(rest, within).mean],
      reasons: yield* timeGapSlices(table, members, (index) => inside.has(of[index]) ? 1 : beside.has(of[index]) ? 0 : -1, [usual.cases, slow.cases], slow.mean - usual.mean, measure),
      periods: periods.map(({ name }, at) => ({ name: name.short, cases: figures.timed[at], mean: figures.timed[at] ? figures.sums[at] / figures.timed[at] : NaN, usable: counted.has(at), within: inside.has(at) })), behind: Int32Array.from(behind),
    });
  }
  return out;

  /** The same months of several years as one finding, where both took longer or both less: August, and July and August a year later. */
  function joinedYears(all: readonly { part: LogPart | null; run: Run }[]): { part: LogPart | null; within: number[]; around: number[] }[] {
    const joined: { part: LogPart | null; within: number[]; around: number[]; sign: number; months: string[] }[] = [];
    for (const { part, run } of all) {
      const sign = Math.sign(run.mean[1] - run.mean[0]), months = run.within.map((at) => periods[at].from!.slice(5)), last = joined.find((other) => other.part === part && other.sign === sign && other.months.some((month) => months.includes(month)));
      if (last) { last.within = [...last.within, ...run.within].sort((a, b) => a - b); last.around = [...new Set([...last.around, ...run.around])].filter((at) => !last.within.includes(at)).sort((a, b) => a - b); }
      else joined.push({ part, within: [...run.within], around: [...run.around], sign, months });
    }
    return joined;
  }
}

/** "Aug 2025", "Jul to Sep 2025", "Aug 2024 and Aug 2025". */
function whenWords(within: readonly number[], periods: readonly CaseGroup[]): string {
  const runs: number[][] = [], name = (at: number) => periods[at].name.words.replace("cases started in ", "");
  for (const at of within) if (runs.at(-1)?.at(-1) === at - 1) runs.at(-1)!.push(at); else runs.push([at]);
  const words = (run: readonly number[]) => { const first = name(run[0]), last = name(run.at(-1)!), year = / \d{4}$/.exec(last)?.[0]; return run.length === 1 ? first : `${year && first.endsWith(year) ? first.slice(0, -year.length) : first} to ${last}`; };
  return runs.map(words).join(", ").replace(/, ([^,]*)$/, " and $1");
}

/** "Cases started in Aug 2024 and Aug 2025 took 5 days longer than those before and after: 15 days on average, 10 days otherwise. 4 days more between …" */
export function slowSpellSentence({ group, when, mean, others, reasons }: SlowSpell, names: readonly string[], duration: (seconds: number) => string): ComparisonText[] {
  const gap = mean[1] - mean[0], who = group ? group.name.words : "cases", [around, within] = others?.map(duration) ?? [];
  return [{ b: `${who.charAt(0).toUpperCase()}${who.slice(1)} started in ${when}` }, " took ", { b: `${duration(Math.abs(gap))} ${gap > 0 ? "longer" : "less"}` }, ` than those before and after: ${duration(mean[1])} on average, not ${duration(mean[0])}`,
    ...(reasons.length ? [`: ${reasons.map((reason) => `${gapWords([reason.gap, 0], duration)} ${timeWords(reason, names)}`).join(" and ")}`] : []), ".", ...(others ? [` The other cases took ${within === around ? `${within} as ever` : `${within}, not ${around}`}.`] : [])];
}

/** The cases of a spell, as the filters name them. */
export const slowSpellCases = ({ group, when }: SlowSpell): string => `${group?.name.words ?? "cases"} started in ${when}`;
