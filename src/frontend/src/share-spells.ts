// Round LM-C130: months in which more (or fewer) cases did something than before and after.
//
// A release with a fault had three in ten tickets of March opened again, a hailstorm had the insurer decline every fourth
// claim of June. By April and July all was as ever, so there is no day since which it is otherwise (share-changes.ts), and
// nothing was said. As for how long cases take (slow-spells.ts), each short run of periods is held against those just
// before and just after it: what the cases are, which steps they go through or repeat, and where they end, in the log as
// a whole or in a part of it while the other cases were as ever.
import type { CaseGroup, Grouping } from "./case-groups";
import { RUNNING } from "./case-target";
import { errorsAmong } from "./chance";
import { meansDiffer, sharesApart, type ComparisonText, type Told } from "./compare";
import { leastGap } from "./least-gap";
import { UNFINISHED, type CasePeriods, type LogPart } from "./log-parts";
import type { LogCases } from "./over-time";
import { againWords, deedSlices, endDeedSlices, endElsewhereSlices, kindDeedSlices, less, stepDeedSlices, tallySlices, wide, type CaseDeed, type Deeds, type Tally } from "./share-changes";
import { shareText } from "./share-words";
import { inChunks, type Slices } from "./slices";
import { causeColumns, spellCauseSlices, type SpellCause } from "./spell-causes";
import { clearestRun, joinedYears, over, passes, runsOf, SEASON, whenWords, type Figures, type Run } from "./spells";

export interface ShareSpell {
  deed: CaseDeed;
  /** The part of the cases it is told of; null: all of them. */
  group: CaseGroup | null;
  /** When its cases started, as "Mar 2025", and the first day of it. */
  when: string;
  from: string;
  /** The cases started just before and after, and those started within; those of them that do it, and the same of the other cases. */
  cases: readonly [number, number];
  held: readonly [number, number];
  others: { cases: readonly [number, number]; held: readonly [number, number] } | null;
  /** Round QH: the value of a column whose cases are all there is to it, whenever they come (spell-causes.ts). */
  because?: SpellCause;
  /** How long the finished cases within take on average that do it, and the others, where that is not the same. */
  takes: readonly [number, number] | null;
  /** How much longer (seconds, or less) all cases within took on average for it, where that is all there is to it (slow-spells.ts). */
  slows?: number;
  periods: readonly { name: string; cases: number; held: number; usable: boolean; within: boolean }[];
  /** The periods of it, and those beside it. */
  within: readonly number[];
  around: readonly number[];
  /** The cases within that make the difference: those that do it where more do, else those that do not. */
  behind: Int32Array;
}

/** Standard errors on each side, of all cases and of a part; runs of one thing looked at; how little the other cases may have changed; findings of each kind. */
const ERRORS = 4, PART_ERRORS = 4.5, RUNS = 3, STILL = 0.25, TOLD = 2;
/** Cases that do it, on the side where more do; and of each kind their durations are compared by. */
const HOLDERS = 10, TIMED = 20;

interface Candidate { deed: number; part: LogPart | null; run: Run; gap: number; own: Tally; rest: Tally | null; }

const apart = (errors: number) => (a: Figures, b: Figures) => wide(a.mean, b.mean) && Math.max(a.sum, b.sum) >= HOLDERS && sharesApart(a.sum, a.cases, b.sum, b.cases, errors) && meansDiffer(a.sum, a.square, a.cases, b.sum, b.square, b.cases, errors);

/** `known`: what is told already as changed for good; `groupings`: the log's columns, among whose values a cause is looked for; `back`: what changed and is as before again by the end (`cameBack`), which may have lasted longer. */
export function* shareSpellSlices(cases: LogCases, columns: readonly LogPart[], kinds: readonly LogPart[], when: CasePeriods, cutAtStart: ReadonlySet<string>, known: readonly { deed: CaseDeed }[], groupings: readonly Grouping[] = [], back: readonly { deed: CaseDeed }[] = []): Slices<ShareSpell[]> {
  if (!passes(when.periods)) return [];
  const told = new Uint8Array(when.of.length), found: ShareSpell[] = [], causes = causeColumns(groupings), looked = [
    { deeds: yield* kindDeedSlices(cases, kinds, when), parts: [] },
    { deeds: yield* stepDeedSlices(cases, cutAtStart), parts: columns },
    { deeds: yield* endDeedSlices(cases), parts: columns },
  ];
  for (const { deeds, parts } of looked) if (deeds) found.push(...yield* spellsOf(deeds, parts, cases, when, told, known, causes, back));
  return found;
}

export const same = (a: CaseDeed, b: CaseDeed) => a.kind === b.kind && (a.kind === "of" ? a.group.id === (b as typeof a).group.id && a.group.name.words === (b as typeof a).group.name.words : "step" in a && "step" in b && a.step === b.step);

function* spellsOf(deeds: Deeds, parts: readonly LogPart[], { table, running }: LogCases, when: CasePeriods, told: Uint8Array, known: readonly { deed: CaseDeed }[], causes: readonly Grouping[], back: readonly { deed: CaseDeed }[]): Slices<ShareSpell[]> {
  const { periods, of, seconds, recent } = when, count = periods.length, size = of.length, asked = deeds.deeds.map((deed) => !known.some((other) => same(other.deed, deed))), lasts = deeds.deeds.map((deed) => back.some((other) => same(other.deed, deed)) ? SEASON : undefined);
  // Of a column's values every case is known; else those over, and those that did it already.
  const kinds = deeds.deeds[0].kind === "of";
  const figuresOf = ({ all, open, held, heldOpen }: Tally, deed: number) => { const sums = held.subarray(deed * count, (deed + 1) * count); return { timed: all.map((cases, at) => kinds ? cases : cases - open[at] + heldOpen[deed * count + at]), sums, squares: sums }; };
  const gapOf = (tally: Tally, deed: number, { within, around }: Pick<Run, "within" | "around">) => { const own = figuresOf(tally, deed); return over(own, within).mean - over(own, around).mean; };
  const enough = (tally: Tally, deed: number, { within, around }: Pick<Run, "within" | "around">) => { const own = figuresOf(tally, deed); return Math.min(over(own, within).cases, over(own, around).cases) >= TIMED; };
  const nothing = new Uint8Array(size), whole = yield* tallySlices(deeds, when, nothing, null), tries = runsOf(count) * deeds.deeds.length;
  let candidates: Candidate[] = [];
  for (const part of [null, ...parts]) {
    const own = part ? yield* tallySlices(deeds, when, nothing, part.cases) : whole, rest = part ? less(whole, own) : null, test = apart(part ? Math.max(PART_ERRORS, errorsAmong(tries * parts.length)) : Math.max(ERRORS, errorsAmong(tries)));
    const usable = periods.map((_, at) => at).filter((at) => own.all[at] > 0 && own.open[at] < UNFINISHED * own.all[at] && !(deeds.later && recent?.[at]));
    deeds.deeds.forEach((_, deed) => {
      if (!asked[deed]) return;
      const taken = new Set<number>(), figures = figuresOf(own, deed);
      for (let runs = 0; runs < RUNS; runs++) {
        const run = clearestRun(figures, usable, test, taken, undefined, lasts[deed]);
        if (!run) break;
        for (const at of run.within) taken.add(at);
        const gap = run.mean[1] - run.mean[0];
        if (!rest || enough(rest, deed, run) && Math.sign(gap) * gapOf(rest, deed, run) <= STILL * Math.abs(gap)) candidates.push({ deed, part, run, gap, own, rest });
      }
    });
    yield;
  }
  const meets = (a: Candidate, b: Candidate) => a.run.within.some((at) => b.run.within.includes(at));
  // What more cases do says more than what fewer do in its place, a step they come to more than one they come back to.
  const telling = ({ deed, gap, run }: Candidate) => run.weight / Math.sqrt(Math.max(0.01, run.mean[0] * (1 - run.mean[0]))) * (gap > 0 ? deeds.deeds[deed].kind === "again" ? 1.03 : 1.05 : 1);
  const clearest = (among: readonly Candidate[]) => among.reduce<Candidate | null>((best, item) => !best || telling(item) > telling(best) ? item : best, null);
  const chosen: Candidate[] = [];
  if (told.includes(1)) candidates = yield* holding(candidates);
  while (chosen.length < TOLD * RUNS && candidates.length) {
    const first = clearest(candidates)!, alike = candidates.filter((item) => item.deed === first.deed && Math.sign(item.gap) === Math.sign(first.gap) && meets(item, first));
    // A part in which it was so makes the whole log differ a little: it is the part that is told.
    const strongest = clearest(alike.filter(({ part }) => part)) ?? alike.find(({ part }) => !part) ?? first, { place } = deeds;
    // Of steps as many more cases go through then, the one they come to first.
    const best = !place ? strongest : candidates.filter((item) => item.part === strongest.part && deeds.deeds[item.deed].kind === deeds.deeds[strongest.deed].kind && meets(item, strongest) && Math.abs(item.gap - strongest.gap) <= 0.1 * Math.abs(strongest.gap)).reduce((one, item) => place(item.deed) < place(one.deed) ? item : one, strongest);
    chosen.push(best);
    // Whoever does what is told does whatever goes with it: another finding must hold for the other cases of those periods as well.
    const inside = new Set([...best.run.within, ...best.run.around]), group = best.part?.group ?? null;
    yield* inChunks(size, (from, to) => { for (let index = from; index < to; index++) {
      if (!inside.has(of[index]) || group && !group.holds(index)) continue;
      let does = false;
      deeds.visit(index, (deed) => { if (deed === best.deed) does = true; });
      if (does === best.gap > 0) told[index] = 1;
    } });
    candidates = yield* holding(candidates.filter((item) => item !== best));
  }
  // The same thing in the same months of two years is one finding, and of one thing no more than that is told.
  const joined = joinedYears(chosen.map((item) => ({ part: chosen.find((other) => other.deed === item.deed && other.part === item.part)!, run: item.run })), periods), out: ShareSpell[] = [];
  for (const { part: { deed, part, own, rest, gap }, within, around } of joined) {
    if (out.length === TOLD) break;
    const inside = new Set(within), figures = figuresOf(own, deed), sides = (tally: Tally) => { const all = figuresOf(tally, deed), [beside, spell] = [over(all, around), over(all, within)]; return { cases: [beside.cases, spell.cases], held: [beside.sum, spell.sum] } as const; };
    const { cases: ofCases, held: ofHeld } = sides(own);
    const behind: number[] = [], times = [0, 0], sums = [0, 0], squares = [0, 0], took = new Int8Array(size).fill(-1), does = yield* deedSlices(deeds.deeds[deed], table), group = part?.group ?? null, usable = (at: number) => own.all[at] > 0 && own.open[at] < UNFINISHED * own.all[at] && !(deeds.later && recent?.[at]);
    yield* inChunks(size, (from, to) => { for (let index = from; index < to; index++) {
      if (!inside.has(of[index]) || group && !group.holds(index) || !deeds.counts(index)) continue;
      if (gap > 0 ? does[index] : !does[index] && !deeds.open(index)) behind.push(index);
      if (running[index] === RUNNING || Number.isNaN(seconds[index])) continue;
      const side = does[index] ? 0 : 1;
      took[index] = side; times[side]++; sums[side] += seconds[index]; squares[side] += seconds[index] ** 2;
    } });
    let because: SpellCause | null = null;
    if (!kinds && causes.length) {
      const side = new Int8Array(size).fill(-1);
      yield* inChunks(size, (from, to) => { for (let index = from; index < to; index++) if (of[index] >= 0 && (!group || group.holds(index)) && deeds.counts(index) && (does[index] || !deeds.open(index))) side[index] = inside.has(of[index]) ? 1 : 0; });
      because = yield* spellCauseSlices({ side, does: (index) => does[index] > 0, usual: ofHeld[0] / ofCases[0], column: part?.by }, causes);
      // The same lot in April and in July, or in two kinds of boards, is one finding.
      if (because && out.some((other) => other.because?.group === because!.group && same(other.deed, deeds.deeds[deed]))) continue;
    }
    const [doing, without] = [sums[0] / times[0], sums[1] / times[1]], timed = deeds.deeds[deed].kind !== "ends" && Math.min(...times) >= TIMED && Math.abs(doing - without) >= Math.max(leastGap(table), 0.1 * Math.max(doing, without)) && meansDiffer(sums[0], squares[0], times[0], sums[1], squares[1], times[1], ERRORS) && !(yield* endElsewhereSlices(table, took, doing < without ? 0 : 1));
    out.push({
      deed: deeds.deeds[deed], group, when: whenWords(within, periods), from: periods[within[0]].from!, ...sides(own), others: rest && sides(rest), takes: timed ? [doing, without] : null, within, around, behind: Int32Array.from(behind), ...(because ? { because } : {}),
      periods: periods.map(({ name }, at) => ({ name: name.short, cases: figures.timed[at], held: figures.sums[at], usable: usable(at), within: inside.has(at) })),
    });
  }
  return out;

  /** The candidates that hold without the cases told of: by half of their difference or more. */
  function* holding(among: readonly Candidate[]): Slices<Candidate[]> {
    const tallies = new Map<LogPart | null, Tally>(), left: Candidate[] = [];
    for (const item of among) {
      let others = tallies.get(item.part);
      if (!others) tallies.set(item.part, others = yield* tallySlices(deeds, when, told, item.part?.cases ?? null));
      if (enough(others, item.deed, item.run) && Math.sign(item.gap) * gapOf(others, item.deed, item.run) >= 0.5 * Math.abs(item.gap)) left.push(item);
    }
    return left;
  }
}

const quoted = (step: number, names: readonly string[]) => `“${names[step] ?? "?"}”`;
/** "went through “Opened again”", of the cases that do it. */
function didWords(deed: CaseDeed, names: readonly string[]): string {
  if (deed.kind === "of") return `were ${deed.group.name.words.replace(/^cases /, "ones ")}`;
  const step = "step" in deed ? quoted(deed.step, names) : "?";
  return deed.kind === "again" ? `did ${step} ${againWords(deed)}` : deed.kind === "ends" ? `went no further than ${step}` : `went through ${step}`;
}

/** "30% of the cases started in Mar 2025 went through “Opened again”, 6% of those before and after. They took 1.2 days longer: …" */
export function shareSpellTold({ deed, group, when, cases, held, others, takes, slows, because }: ShareSpell, names: readonly string[], duration?: (seconds: number) => string): Told {
  const said = (text: string) => text === "0%" ? "none" : text === "100%" ? "all" : text, share = (of: Pick<ShareSpell, "cases" | "held">, side: 0 | 1) => said(shareText(of.held[side], of.cases[side]));
  const now = share({ cases, held }, 1), head: ComparisonText[] = [{ b: `${now.charAt(0).toUpperCase()}${now.slice(1)}` }, ` of the ${group?.name.words ?? "cases"} started in ${when} `, { b: didWords(deed, names) }, `, ${share({ cases, held }, 0)} of those before and after.`], line: ComparisonText[] = [];
  if (takes && duration) line.push(deed.kind === "of" ? " They took " : " Those that did took ", { b: `${duration(Math.abs(takes[0] - takes[1]))} ${takes[0] > takes[1] ? "longer" : "less"}` }, ` than the others: ${duration(takes[0])} on average, not ${duration(takes[1])}.`);
  if (slows && duration) line.push(` That made ${group ? "them all" : "the cases of then"} `, { b: `${duration(Math.abs(slows))} ${slows > 0 ? "longer" : "shorter"}` }, " on average.");
  // Round QH: "7% of the cases with PartNumber “PCB-108” started in Apr 2025 …" of one lot that was used up in those days.
  if (because) line.push(` That comes from the ${because.group.name.words}: `, { b: `${share(because, 0)} of them did` }, `, ${share(because, 1)} of the others then.`);
  const why = [...line];
  if (others && !because) { const then = share(others, 1), usual = share(others, 0); line.push(` Of the other cases ${then} did, ${then === usual ? "as ever" : `${usual} before and after`}.`); }
  return { head, rest: line, why };
}

/** The cases behind it, as the filters name them. */
export function shareSpellCases({ deed, group, when, cases, held }: ShareSpell, names: readonly string[]): string {
  const more = held[1] / cases[1] > held[0] / cases[0], step = "step" in deed ? quoted(deed.step, names) : "";
  if (deed.kind === "of") return `${more ? "" : "cases other than "}${deed.group.name.words} started in ${when}`;
  return `${group?.name.words ?? "cases"} started in ${when} ${more ? "" : "not "}${deed.kind === "again" ? `doing ${step} ${againWords(deed)}` : deed.kind === "ends" ? `ending with ${step}` : `going through ${step}`}`;
}
