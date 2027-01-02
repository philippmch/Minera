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
import { inFull, meansDiffer, reasonsText, texts, timeWords, type ComparisonText, type Told } from "./compare";
import { leastGap } from "./least-gap";
import { FEWEST, UNFINISHED, type CasePeriods, type LogPart } from "./log-parts";
import { numbersOf } from "./number-list";
import { clearestRun, joinedYears, over, passes, runsOf, whenWords, type Figures, type Run, type Sums } from "./spells";
import type { SpanMeasure } from "./attribute-breakdown";
import type { LogCases } from "./over-time";
import { timeGapSlices } from "./part-changes";
import { inChunks, type Slices } from "./slices";
import { clockOffset, type LogClock } from "./log-clock";
import { originTimes, type ChangeOrigin } from "./share-changes";
import type { CaseTime } from "./value-changes";
import { daysOffWords } from "./work-calendar";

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
  /** Round LM-C130: its periods, and those beside it. */
  within: readonly number[];
  around: readonly number[];
  /** Round LM-C130: what it comes from (share-spells.ts). */
  origins?: readonly ChangeOrigin[];
  /** Round LM-C130: how much of it (seconds) is days nobody worked, though their weekday is a working day, and which. */
  off?: { seconds: number; days: readonly string[] };
  /** Round LM-C166: only the cases that get to the end are counted (as `PartChange.ended`). */
  ended?: true;
  /** Round ST: not how long the cases take, but how long they typically spend at this place (wait-spells.ts): `mean` and `others` are the middle ones. */
  wait?: CaseTime;
}

/** Standard errors on each side, and how much longer they take at least. */
const ERRORS = 4, PART_ERRORS = 4.5, WIDE = 0.2;
/** Findings at most, of all cases and of parts. */
const TOLD = 2, PARTS_TOLD = 2;
/** Of a spell of the whole log so much lies in one part, or of a part's so little in the others, for it to be that part's. */
const ALONE = 0.65, STILL = 0.3;

/** Of each period also how many of its cases still run. */
interface Tally extends Sums { timed: number[]; sums: number[]; squares: number[]; still: number[]; }

/** Whether the cases of two runs of periods take longer or less than each other. */
const slower = (errors: number, least: number) => (a: Figures, b: Figures) => Math.abs(a.mean - b.mean) >= Math.max(least, WIDE * Math.min(a.mean, b.mean)) && meansDiffer(a.sum, a.square, a.cases, b.sum, b.square, b.cases, errors);

/** The spells of a log and of its parts, those of all cases first. */
export function* slowSpellSlices({ table, running }: Pick<LogCases, "table" | "running">, parts: readonly LogPart[], { periods, of, seconds, recent }: CasePeriods, measure: SpanMeasure): Slices<SlowSpell[]> {
  // Of days and hours the weekend and the night would be told.
  if (!passes(periods)) return [];
  const size = table.ids.length, count = periods.length, least = leastGap(table);
  function* tally(members: Int32Array | null): Slices<Tally> {
    const to: Tally = { timed: periods.map(() => 0), sums: periods.map(() => 0), squares: periods.map(() => 0), still: periods.map(() => 0) };
    yield* inChunks(members?.length ?? size, (start, until) => { for (let place = start; place < until; place++) {
      const index = members ? members[place] : place, at = of[index], took = seconds[index];
      if (at < 0) continue;
      to.timed[at]++; to.sums[at] += took; to.squares[at] += took * took;
      if (running[index] === RUNNING) to.still[at]++;
    } });
    return to;
  }
  const less = (all: Tally, own: Tally): Tally => { const without = (key: keyof Tally) => all[key].map((value, at) => value - own[key][at]); return { timed: without("timed"), sums: without("sums"), squares: without("squares"), still: without("still") }; };
  const usableOf = (own: Tally) => periods.map((_, at) => at).filter((at) => own.timed[at] > 0 && own.still[at] < UNFINISHED * own.timed[at] && !recent?.[at]);
  const whole = yield* tally(null), tries = runsOf(count), sums = new Map<LogPart, Tally>();
  for (const part of parts) sums.set(part, yield* tally(part.cases));
  /** How much longer than around it the cases of a run take. */
  const gapOf = (own: Sums, { within, around }: Run) => over(own, within).mean - over(own, around).mean;

  const found: { part: LogPart | null; run: Run }[] = [], taken = new Set<number>(), usable = usableOf(whole);
  while (found.length < 2 * TOLD) {
    const run = clearestRun(whole, usable, slower(Math.max(ERRORS, errorsAmong(tries)), least), taken);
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
    const own = sums.get(part)!, rest = less(whole, own), run = clearestRun(own, usableOf(own), slower(errors, least), taken);
    yield;
    if (!run || over(rest, run.within).cases < FEWEST || over(rest, run.around).cases < FEWEST) continue;
    const gap = run.mean[1] - run.mean[0], beside = gapOf(rest, run);
    if (Math.sign(gap) * beside <= STILL * Math.abs(gap)) candidates.push({ part, run });
  }
  candidates.sort((a, b) => b.run.weight - a.run.weight);
  // A value that stands for the same cases ("Region North" for "Office Oslo"), or shares them, had the same spell.
  const own: typeof candidates = [];
  for (const item of candidates) if (own.length < PARTS_TOLD && !own.some(({ run }) => run.within.some((at) => item.run.within.includes(at)))) own.push(item);

  const told = joinedYears([...found, ...own], periods), out: SlowSpell[] = [];
  for (const { part, within, around } of told.slice(0, TOLD + PARTS_TOLD)) {
    const inside = new Set(within), beside = new Set(around), figures = part ? sums.get(part)! : whole, rest = part && less(whole, figures), slow = over(figures, within), usual = over(figures, around), counted = new Set(usableOf(figures)), behind: number[] = [];
    const members = part?.cases ?? numbersOf(Int32Array, size, (_, index) => index);
    yield* inChunks(members.length, (from, to) => { for (let place = from; place < to; place++) if (inside.has(of[members[place]])) behind.push(members[place]); });
    out.push({
      group: part?.group ?? null, when: whenWords(within, periods), from: periods[within[0]].from!, cases: [usual.cases, slow.cases], mean: [usual.mean, slow.mean], others: rest && [over(rest, around).mean, over(rest, within).mean],
      reasons: yield* timeGapSlices(table, members, (index) => inside.has(of[index]) ? 1 : beside.has(of[index]) ? 0 : -1, [usual.cases, slow.cases], slow.mean - usual.mean, measure),
      periods: periods.map(({ name }, at) => ({ name: name.short, cases: figures.timed[at], mean: figures.timed[at] ? figures.sums[at] / figures.timed[at] : NaN, usable: counted.has(at), within: inside.has(at) })), behind: Int32Array.from(behind), within, around,
    });
  }
  return out;
}

/** "Cases started in Aug 2024 and Aug 2025 took 5 days longer than those before and after: 15 days on average, 10 days otherwise. 4 days more between …" */
export const slowSpellSentence = (spell: SlowSpell, names: readonly string[], duration: (seconds: number) => string): ComparisonText[] => inFull(slowSpellTold(spell, names, duration));

/** Round SY: "the other cases spent 7.8 days, not 7.9 days" is as ever. */
const AS_EVER = 0.03;
export function slowSpellTold({ group, when, mean, others, reasons, origins, off, ended, wait }: SlowSpell, names: readonly string[], duration: (seconds: number) => string): Told {
  if (wait) {
    const [around, within] = mean.map(duration), [usual, then] = others?.map(duration) ?? [];
    return { head: [`${group ? `${group.name.words.charAt(0).toUpperCase()}${group.name.words.slice(1)}` : "Cases"} started in `, { b: when }, " typically spent ", { b: `${within} ${timeWords(wait, names)}` }, `, ${around} before and after.`], why: [], rest: texts(others && ` The other cases spent ${usual === then || Math.abs(others[1] - others[0]) < AS_EVER * others[0] ? `${then} as ever` : `${then}, not ${usual}`}.`) };
  }
  const gap = mean[1] - mean[0], who = `${group ? group.name.words : "cases"}${ended ? " that get to the end," : ""}`, [around, within] = others?.map(duration) ?? [];
  const where = reasonsText(reasons, names, duration, "spent"), from = originTimes(origins, gap, names, duration);
  const free = off ? ` ${off.seconds >= MOSTLY * Math.abs(gap) ? "That comes from" : `${duration(off.seconds)} of that ${duration(off.seconds) === "1 day" ? "is" : "are"}`} days nobody worked: ${daysOffWords(off.days)}.` : "";
  return { head: [{ b: `${who.charAt(0).toUpperCase()}${who.slice(1)} started in ${when}` }, " took ", { b: `${duration(Math.abs(gap))} ${gap > 0 ? "longer" : "less"}` }, ` than those before and after: ${duration(mean[1])} on average, not ${duration(mean[0])}.`],
    rest: texts(where, free, from, others && ` The other cases took ${within === around || others && Math.abs(others[1] - others[0]) < AS_EVER * others[0] ? `${within} as ever` : `${within}, not ${around}`}.`), why: texts(free || from || where) };
}

/** Days off count as why a spell was slow from this share of it on, and as all there is to it from this one on; a day is named where so many of the cases last over it. */
const PARTLY = 0.2, MOSTLY = 0.8, LASTED = 0.1;

/**
 * Round LM-C130: "Cases started in Dec 2024 took 5.3 days longer" sent its reader looking for who was slow. The office was
 * closed between the years: how much more of such days the cases within last over than those beside them is that much of it.
 */
export function* withDaysOffSlices(spell: SlowSpell, { offsets, ends, starts }: LogCases["table"], { of }: CasePeriods, daysOff: readonly string[], clock: LogClock): Slices<SlowSpell> {
  if (!daysOff.length || spell.mean[1] < spell.mean[0]) return spell;
  const inside = new Set(spell.within), beside = new Set(spell.around), from = daysOff.map((day) => { const wall = Date.parse(day); return wall - clockOffset(clock, wall) * 60_000; });
  const cases = [0, 0], sums = [0, 0], lasted = daysOff.map(() => 0);
  yield* inChunks(of.length, (first, until) => { for (let index = first; index < until; index++) {
    const side = inside.has(of[index]) ? 1 : beside.has(of[index]) ? 0 : -1;
    if (side < 0 || spell.group && !spell.group.holds(index)) continue;
    let start = Infinity, end = -Infinity;
    for (let at = offsets[index]; at < offsets[index + 1]; at++) { start = Math.min(start, Number.isNaN(starts?.[at] ?? NaN) ? Infinity : starts![at], Number.isNaN(ends[at]) ? Infinity : ends[at]); if (ends[at] > end) end = ends[at]; }
    if (end < start) continue;
    cases[side]++;
    from.forEach((day, place) => { const over = Math.min(end, day + DAY) - Math.max(start, day); if (over > 0) { sums[side] += over / 1000; if (side) lasted[place]++; } });
  } });
  const seconds = sums[1] / cases[1] - sums[0] / cases[0], days = daysOff.filter((_, place) => lasted[place] >= LASTED * cases[1]);
  return days.length && seconds >= PARTLY * (spell.mean[1] - spell.mean[0]) ? { ...spell, off: { seconds, days } } : spell;
}
const DAY = 86_400_000;

/** The cases of a spell, as the filters name them. */
export const slowSpellCases = ({ group, when }: SlowSpell): string => `${group?.name.words ?? "cases"} started in ${when}`;
