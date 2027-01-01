// Round LM-C66: two groups of cases side by side. "Why do the partner orders
// take so long", "is it better since March", "what do the slowest cases do
// that the others do not" took two filters, two looks at every view and a
// sheet of paper. A group is a value of a column, a time the cases started,
// a step they go through, who worked on them, their duration, or the cases
// the filters keep; the other is another value or all the other cases.
//
// The time a case takes is the sum of the times between its steps (and of
// the steps themselves, where the log knows their starts), so the difference
// between two groups' average durations is made up of the differences at each
// of them: `times` lists those, the largest first.

import { apart, compareMedians, saysNothing, type SpanMeasure } from "./attribute-breakdown";
import { besideEachOther } from "./amount-text";
import { amountCell, amountFigures, amountKind, amountTextOf, type AmountFigures, type ChosenAmount } from "./case-amounts";
import { brokenApart, smallShare } from "./broken-rules";
import { brokenWords, ruleWords, type CaseRule, type RuleResult } from "./case-rules";
import { alikeInSize, countsOfCases, onlyBySize } from "./case-counts";
import { beyondLuck, errorsAmong } from "./chance";
import { endBehind } from "./ended-otherwise";
import { NO_VALUE } from "./case-columns";
import { MET, MISSED, RUNNING, targetDoes, targetGoal, targetHead, targetLateHead, type CaseTarget, type TargetCount, type TargetResult } from "./case-target";
import type { SlowBeside } from "./slow-where";
import type { FlatCases } from "./flat-cases";
import type { WithinTime } from "./late-starts";
import { isGiven, type Given } from "./given-steps";
import { leastGap, leastGapBeside } from "./least-gap";
import type { MissingValues } from "./missing-values";
import { nextStepSlices, toldNext, type NextShare } from "./next-steps";
import { conditionOn } from "./condition-names";
import { keepsRange } from "./number-bands";
import { numberList, type Numbers } from "./number-list";
import { numberBesideSentence, numberInSheet, numbersBesideSlices, numbersBesideWords, type NumberBeside } from "./numbers-by-value";
import { stepTimesSlices } from "./rounds";
import type { SheetColumnKind, SheetTable } from "./sheet-export";
import { hours } from "./sheet-export";
import { farApart, farGaps, howFarSlices, type FarApart, type HowFar } from "./how-far";
import { ownStepsSentence, ownStepsTable, type OwnSteps } from "./own-steps";
import { phasesOfGap, type PhaseBeside } from "./phase-beside";
import { shareText } from "./share-words";
import { inChunks, wholly, type Slices } from "./slices";
import { Paths } from "./step-counts";
import { partedTimesWalk } from "./step-spans";
import { middleOf } from "./timing-overview";
import { handsNextSentence, type HandsNext } from "./hands-next";
import { followsWork, breaksRule, doesStep, doneBy, endsAt, goesOn, hasValue, stillRuns, worthKeeping, type SideCases } from "./side-cases";
import { whoDidParts, whoDidSlices, type HandShare } from "./who-did";
import { ascending, inOrder, orderOf } from "./sorted";
import { namedWithUnit, unitOf } from "./unit-words";
import { valueByLogSentence, valueByLogTable, type KindsByLog } from "./value-by-log";
import { longByStepsOf } from "./case-groups";
import { ANY_STEP } from "./long-by-steps";

/** Which group a case belongs to: 1 the first, 2 the second, 0 neither. */
export type CaseSides = Uint8Array;

export interface GroupFigures {
  cases: number;
  /** Steps of an average case. */
  steps: number;
  /** Cases with a duration, and theirs (seconds). */
  timed: number;
  median: number;
  mean: number;
  p90: number;
  max: number;
  /** Cases doing a step more than once. */
  repeating: number;
  /** Different paths. */
  paths: number;
}

/** A pair of figures, the first group's and the second's. */
export type Pair<T> = readonly [T, T];

export interface StepShare {
  step: number;
  /** Cases going through it, and those doing it more than once. */
  cases: Pair<number>;
  again: Pair<number>;
  /** Round LM-C177: more or fewer of the first group only go through it as more or fewer of them end with a step that is told of (`toldEnds`). */
  byEnds?: true;
  /** The shares differ by 5 points or more, beyond chance: of going through it, of repeating it. */
  notable: boolean;
  notableAgain: boolean;
}

export interface TimeShare {
  /** The time between two steps, or (from === null) the time step `to` itself takes. */
  from: number | null;
  to: number;
  times: Pair<number>;
  /** Typical seconds each time; NaN where it never happens. */
  median: Pair<number>;
  /** Seconds an average case spends on it (cases without it count 0). */
  perCase: Pair<number>;
  /** The averages differ beyond chance (three standard errors, more among many times). */
  notable: boolean;
  /** Round QD: so do the typical ones: as many of the one group's times lie above the middle of all as chance would not have it. */
  typicalApart?: true;
  /** Round LM-C205: only as the cases of one group have more to do: the column that says how much ("systems"), and whether the first group has more. Among cases with as much the two take about as long. */
  bySize?: { of: string; more: boolean };
}

/** Round LM-C105: the cases of each group with a column's value (`cases`), of those with any (`of`). */
export interface KindShare { id: string; label: string; value: string; cases: Pair<number>; of: Pair<number>; notable: boolean;
  /** Round LM-C133: the steps its cases go through and hardly any other (a crown's impression), told with it instead of once more. */ steps?: readonly number[];
  /** Round LM-C163: the cases without a value in the column; `value` says so. */ none?: true; }
/** How a value that is missing is listed among the values of its column. */
export const NONE_GIVEN = "(no value)";
/** Steps of an average case, in words. */
const eachCase = (steps: number): string => (Math.round(steps * 10) / 10).toLocaleString("en-US");
const kindWords = ({ label, value, none }: KindShare) => none ? `no ${label}` : `${label} “${value}”`;

export interface RuleShare { rule: CaseRule; kept: Pair<TargetCount>; notable: boolean; }

export interface PathShare { steps: readonly number[]; cases: Pair<number>; }

export interface Comparison {
  names: readonly string[];
  groups: Pair<GroupFigures>;
  /** The typical durations differ notably (compareMedians). */
  durationsApart: boolean;
  /** The average durations differ beyond chance. */
  meansApart: boolean;
  /** Every step, the widest difference first. */
  steps: StepShare[];
  /** Round LM-C105: every value of the columns that tell cases apart, the widest difference first. */
  kinds: KindShare[];
  /** Round LM-C136: who does each step in the cases of either; empty where the log names nobody, or the groups are told apart by who worked on them. */
  hands: HandShare[];
  /** Every pair of steps (and step, with starts), the largest difference per case first. */
  times: TimeShare[];
  /** Round LM-C111: some steps go on side by side: `times` counts those from the step they wait for, so the times overlap and add up to more than the duration. */
  overlapping: boolean;
  /** Whether the log knows when steps started: `times` then parts waiting from work. */
  started: boolean;
  /** Round LM-C111: where the cases that come to a step go on from it, the widest difference first. */
  next: NextShare[];
  /** The most common paths of either group, the widest difference first. */
  paths: PathShare[];
  /** Round LM-C68: the targets the cases are held to and how many of each group keep them. */
  targets: readonly { target: CaseTarget; kept: Pair<TargetCount> }[];
  /** Round LM-C110: the rules set, how many cases of each group keep and break them, and whether one breaks it more often beyond chance. */
  rules: readonly RuleShare[];
  /** Round LM-C121: how the cases that are over end. */
  ends: CaseEnds;
  /** Round LM-C165: how far the cases of each get, where cases leave off all along the way, and how long those typically take that get to the end; null in any other log. */
  far?: ComparedFar | null;
  /** Round LM-C201: every number the cases of both carry, those that come of the work first. */
  numbers?: readonly NumberBeside[];
  /** Round LM-C94: what the cases of each are worth, and whether a typical case of one is worth notably more. */
  amount?: { label: string; groups: Pair<AmountFigures>; apart: boolean };
  /** Round LM-C237: how long the cases of each are in the phases of the process, where some are set. */
  phases?: readonly PhaseBeside[];
  /** Round QR: what makes the slow cases of each slow. */
  slow?: SlowBeside;
  /** Round RA: `notable` holds among cases of as many steps (as-many-steps.ts). */
  alikeSteps?: true;
  /** Round RA: of somebody: what comes after their work more or less often than after that of the others who do the step (hands-next.ts). */
  after?: readonly HandsNext[];
  /** Round QE: of a value of single steps (a machine, a person): what it takes at its own steps beside the same ones with others (own-steps.ts). */
  ownSteps?: OwnSteps;
  /** Round QY: of two exports: how many of all their cases were over within the time the later one's had, where few of those had the time all need. */
  within?: WithinTime;
  /** Round QY: of two logs: the kinds of cases that take longer or shorter than the others in one of them only (value-by-log.ts). */
  byLog?: KindsByLog;
  /** Round RU: the cases of the log take longer by how many steps they have, and those of one group have far more; `nothingMore`: the steps (and, from the number of steps on, repeats) that say no more than that. */
  bySteps?: { nothingMore: Uint8Array };
  /** Round QD: the durations are only apart as cases of more steps are likelier to come to what the first group is told by (as-many-steps.ts); "partly": among cases of as many they still are, but no more than chance would have them. */
  asManySteps?: "wholly" | "partly";
  /** Round QW: how many cases each group has, where only those of them that had the same chance are held side by side (exports-beside.ts). */
  all?: Pair<number>;
  /** Round QD: the cases of one group started so late that only the quick ones are over (late-starts.ts): how many were over within the time they had, null in a list of closed cases. */
  soon?: { within: WithinTime | null; /** In place of "of those that started late the log has only the quick ones". */ why?: string; /** Round QW: the cases of the one are read no further than those of the other could be by then: what they come to compares. */ asFar?: true };
}

export interface ComparedFar extends HowFar { apart: FarApart; typical: Pair<number>; durationsApart: boolean; /** Round QD: more or fewer of the one get to the end, as do others that go through as many steps. */ asManySteps?: true; }
/** Two groups told apart by one of these are picked by how far their cases get or how long they take. */
const PICKED_FAR = new Set(["end", "step", "duration"]);
function* farSlices(table: FlatCases, sides: CaseSides, running: Uint8Array | null, measure: SpanMeasure): Slices<ComparedFar | null> {
  const far = yield* howFarSlices(table, running, 2, (index, into) => { if (sides[index]) into(sides[index] - 1); }, measure);
  if (!far) return null;
  const [one, two] = far.groups, took = [ascending(one.took), ascending(two.took)] as const;
  if (took.some((own) => own.length < FEWEST) || !one.left.some(Boolean) && !two.left.some(Boolean)) return null;
  const together = new Float64Array([...took[0], ...took[1]]); inOrder(together);
  return { ...far, apart: farApart(one, two, sharesApart), typical: [middleOf(took[0]), middleOf(took[1])], durationsApart: compareMedians(together, took[0], leastGap(table), false) !== null && apart(together, took[0], QUESTIONS) };
}

const middle = (values: ArrayLike<number>) => {
  if (!values.length) return NaN;
  const sorted = ascending(values);
  return sorted[Math.ceil(0.5 * sorted.length) - 1];
};

/** Cases a group needs before a difference is called one. */
const FEWEST = 5;

/**
 * Round LM-C121: what comes of the cases of each group. "17% of them go through “Declined”" counts the applications nobody
 * has decided on yet as not declined, so of two groups the one with more of them looked the milder: only cases that are over
 * are told apart by the step they end with.
 */
export interface CaseEnds {
  /** The steps cases end with, the widest difference first; one when they all end alike. */
  steps: readonly { step: number; cases: Pair<number>; notable: boolean }[];
  /** Cases of each group that are over, and that probably still run. */
  over: Pair<number>;
  running: Pair<number>;
  /** More of the one group still run: the quick endings came first, and how the rest ends may change the shares. */
  early: boolean;
  /** Round LM-C177: the end (its step) that more, or fewer, of the first group come to, which is all their durations differ by (ended-otherwise.ts). */
  behind?: number;
}

/** Cases end with a step when this share of those over does. */
export const AN_END = 0.02;
/** How much more often the cases of one group may still run. */
const EARLY = 0.1;
/** Where this share of a group still runs, and fewer of the other, how long they took is not compared. */
const MOST_OPEN = 0.5;
/** Whether more of the one group still run, so that how the others ended says little yet. */
export const endedEarly = (running: Pair<number>, cases: Pair<number>): boolean => Math.abs(running[0] / cases[0] - running[1] / cases[1]) > EARLY;

/**
 * Round LM-C159: whether half of the one group still runs, and fewer of the other: what their cases have taken so far does not
 * compare. The 219 that wait for a survey "finished within 16 hours", and the wait none of them is through with was "13 days less".
 */
export const mostlyOpen = ({ ends: { running }, groups: [a, b], soon }: Pick<Comparison, "ends" | "groups" | "soon">): boolean => soon !== undefined || endedEarly(running, [a.cases, b.cases]) && Math.max(running[0] / a.cases, running[1] / b.cases) >= MOST_OPEN;

/**
 * Round QD: two groups one of which had too little time: what its cases take, go through and end with so far is that of the quick ones, and no
 * finding. What kind of cases they are is.
 */
export const tooSoonToTell = (compared: Comparison, soon: NonNullable<Comparison["soon"]>): Comparison => soon.asFar ? { ...compared, soon, far: null, durationsApart: false, meansApart: false, ends: { ...compared.ends, behind: undefined } } : ({
  ...compared, soon, far: null, durationsApart: false, meansApart: false, ends: { ...compared.ends, early: true, behind: undefined, steps: compared.ends.steps.map((step) => ({ ...step, notable: false })) },
  steps: compared.steps.map((step) => ({ ...step, notable: false, notableAgain: false })), times: compared.times.map((time) => ({ ...time, notable: false })), next: compared.next.map((way) => ({ ...way, notable: false })),
  ...(compared.phases ? { phases: compared.phases.map((phase) => ({ ...phase, notable: false, notableAgain: false })) } : {}),
});

/** Round QW: cases of two exports held side by side by those of `sides`, with what all of them are (`every`) counted and worth. */
export const withEvery = (compared: Comparison, sides: CaseSides, every: CaseSides, amount: ChosenAmount | null): Comparison => {
  const all: Pair<number> = [0, 0].map((_, side) => every.reduce((sum, own) => sum + Number(own === side + 1), 0)) as [number, number];
  return sides === every ? compared : { ...compared, all, ...(compared.amount && amount ? { amount: { ...compared.amount, groups: [1, 2].map((side) => amountFigures(amount.values, (index) => every[index] === side)) as unknown as Pair<AmountFigures> } } : {}) };
};
/** What the rows on how many cases there are are headed. */
export const HELD_BESIDE = "Of them held side by side";

/** How long the cases of each take, a row a figure: of those that mostly still run, how long they have taken so far. */
export function durationFigures(compared: Pick<Comparison, "ends" | "groups" | "far" | "names" | "soon">, shown: (seconds: number) => string): [string, string, string][] {
  const [a, b] = compared.groups, { far } = compared;
  // Round LM-C165: whoever leaves off at the second step was not quick.
  if (far && !mostlyOpen(compared)) { const end = far.steps.length - 1, [one, two] = far.groups.map(({ came, of }) => shareText(came[end], of[end])); return [[`Get to “${compared.names[far.steps[end]]}”`, one, two], ["Typical duration of those that get to the end", shown(far.typical[0]), shown(far.typical[1])]]; }
  return mostlyOpen(compared) ? [["Typically taken so far", shown(a.median), shown(b.median)]]
    : [["Half finish within", shown(a.median), shown(b.median)], ["Nine in ten finish within", shown(a.p90), shown(b.p90)], ["Average duration", shown(a.mean), shown(b.mean)]];
}

/** Round LM-C178: the end that their durations differ by and that is told of as the reason; not one the first group was picked by (`given`). */
const endTold = ({ ends, durationsApart, meansApart }: Pick<Comparison, "ends" | "durationsApart" | "meansApart">, given?: Given) =>
  !durationsApart && !meansApart || ends.behind === undefined || isGiven(given, ends.behind) ? undefined : ends.steps.find(({ step }) => step === ends.behind);

/**
 * Round LM-C165: whether an average case says nothing of the two: many still run, or left off before it came to the waits. How long each wait takes does.
 * Round LM-C178: or more of the one are cancelled: below "as more of them end with “Cancelled”" stood that they spend 11 days less until “Check-in”, where nobody who cancels gets.
 * Round LM-C179: or none of the one comes to the steps the others wait for.
 */
export const eachTime = (compared: Comparison, given?: Given): boolean => mostlyOpen(compared) || Boolean(compared.far) || endTold(compared, given) !== undefined || neverReached(compared).length > 0;

/** Why it is told how long each time takes, where that is how the cases end: "More of the cases shown end with “Cancelled” and never come to the waits after it, which an average case would count as time saved. " */
export function eachTimeWhy(compared: Comparison, group: Pair<GroupName>, given?: Given): string {
  const end = mostlyOpen(compared) || compared.far ? undefined : endTold(compared, given), { over } = compared.ends;
  const more = end && group[end.cases[0] / over[0] > end.cases[1] / over[1] ? 0 : 1].words;
  const [beyond] = end || mostlyOpen(compared) || compared.far ? [] : neverReached(compared);
  if (beyond) return `None of ${group[0].words.startsWith("cases ") ? "the " : ""}${group[0].words} comes to “${compared.names[beyond.step]}”: an average case would count what is waited for there as time saved. `;
  return end ? `More of ${more!.startsWith("cases ") ? "the " : ""}${more} end with “${compared.names[end.step]}” and never come to the waits after it, which an average case would count as time saved. ` : "";
}

/** Of cases that mostly still run: the times both have been through often enough, the widest difference between two typical ones first. */
export const timesEach = ({ times }: Pick<Comparison, "times">): TimeShare[] => {
  const gap = ({ median: [a, b] }: TimeShare) => Math.abs(a - b);
  return times.filter(({ times: [a, b], median }) => Math.min(a, b) >= FEWEST && Math.max(...median) > 0).sort((a, b) => gap(b) - gap(a));
};

/** Round LM-C122: picked by the step they end with, how they end is no finding. */
const byEnd = (by: string | null) => by === "end";

function endsOf(last: Pair<Int32Array>, running: Pair<number>, cases: Pair<number>): CaseEnds {
  const over: Pair<number> = [cases[0] - running[0], cases[1] - running[1]], early = endedEarly(running, cases);
  const share = (step: number, side: 0 | 1) => last[side][step] / Math.max(1, over[side]);
  const steps = [...last[0].keys()].filter((step) => last[0][step] + last[1][step] > 0 && Math.max(share(step, 0), share(step, 1)) >= AN_END);
  const errors = errorsAmong(steps.length);
  return { over, running, early, steps: steps.map((step) => ({ step, cases: [last[0][step], last[1][step]] as const, notable: !early && sharesApart(last[0][step], over[0], last[1][step], over[1], errors) }))
    .sort((a, b) => Math.abs(share(b.step, 0) - share(b.step, 1)) - Math.abs(share(a.step, 0) - share(a.step, 1))) };
}

/** Cases of the rarer kind to be expected in the smaller group from which on the standard errors hold. */
const ENOUGH = 20;
/** Whether two shares differ by 5 points (`least`) or more, beyond chance (three standard errors of their difference; more among many, chance.ts). */
export function sharesApart(a: number, ofA: number, b: number, ofB: number, errors = 3, least = 0.05): boolean {
  if (ofA < FEWEST || ofB < FEWEST) return false;
  const gap = Math.abs(a / ofA - b / ofB), all = (a + b) / (ofA + ofB);
  if (!(gap >= least && gap >= errors * Math.sqrt(all * (1 - all) * (1 / ofA + 1 / ofB)))) return false;
  // Round QB: standard errors make too much of a few: that 5 of a vendor's 32 orders skip a step 2% skip was 5.6 of them, and is luck once in 1,500.
  return Math.min(all, 1 - all) * Math.min(ofA, ofB) >= ENOUGH || beyondLuck(a, ofA, b, ofB, errors);
}

/** Round SV: whether one time makes up (nearly) all of it: of 5.6 days longer "6 days more between “Appraisal ordered” and “Appraisal received”" need no "and 1.4 days more" of what goes on meanwhile. */
export const saysItAll = (most: number, gap: number): boolean => most / gap >= 0.95;
/** The part of a longer wait that must be left once what else comes after the same step is set against it. */
const LEFT_OVER = 0.5;
/**
 * Round SV: where loans take longer, more of them are held at their rate before they are paid out: "they spend 3 days more between “Approved” and “Rate lock extended”", and as much less between
 * “Approved” and “Loan funded”. Only which step comes next has changed there, not how long it takes to go on. `gaps`: the change of each time between steps, per case.
 */
export function goesOnLater(gaps: readonly { from: number | null; gap: number }[]): (time: { from: number | null; gap: number }) => boolean {
  const after = new Map<number | null, number>();
  for (const { from, gap } of gaps) after.set(from, (after.get(from) ?? 0) + gap);
  return ({ from, gap }) => after.get(from)! / gap >= LEFT_OVER;
}

/** Whether two averages differ beyond chance, from their sums and sums of squares over `ofA` and `ofB` cases. */
export function meansDiffer(sumA: number, squaresA: number, ofA: number, sumB: number, squaresB: number, ofB: number, errors = 3): boolean {
  if (ofA < FEWEST || ofB < FEWEST) return false;
  const meanA = sumA / ofA, meanB = sumB / ofB;
  const variance = Math.max(0, squaresA / ofA - meanA * meanA) / ofA + Math.max(0, squaresB / ofB - meanB * meanB) / ofB;
  const gap = Math.abs(meanA - meanB);
  return gap > 0 && gap >= errors * Math.sqrt(variance);
}

/** Round QD: Compare asks some ten such questions of any two groups (how long they take, where, what they go through, how they end), and what a value is held against stands alone on its page. */
export const QUESTIONS = 10;
/**
 * Round QD: the same, by how far the cases of both lie apart all in all: eight cases that happen to have been quick lie close to each other, and
 * "on average they take 8.4 days shorter" was told of them by how little they differ. More than A_FEW_CASES tell their spread themselves.
 */
export function averagesApart(sumA: number, squaresA: number, ofA: number, sumB: number, squaresB: number, ofB: number, errors: number): boolean {
  if (!meansDiffer(sumA, squaresA, ofA, sumB, squaresB, ofB, errors)) return false;
  if (Math.min(ofA, ofB) >= A_FEW_CASES) return true;
  const mean = (sumA + sumB) / (ofA + ofB), variance = Math.max(0, (squaresA + squaresB) / (ofA + ofB) - mean * mean);
  return Math.abs(sumA / ofA - sumB / ofB) >= errors * Math.sqrt(variance * (1 / ofA + 1 / ofB));
}
const A_FEW_CASES = 2000;

/**
 * The times a case is made up of, in order: between each two steps (`from`, `to`), and of the steps themselves (`from`
 * null) where their starts are known. `shown` is how long it took, `own` the part of the case's duration it accounts
 * for (a step worked on beside the one before counts once). Returns the case's duration, NaN without a time.
 */
export function walkCaseTimes(table: FlatCases, index: number, measure: SpanMeasure, visit: (from: number | null, to: number, shown: number, own: number) => void): number {
  const { offsets, steps, ends, starts } = table;
  let first = Infinity, last = -Infinity, before = -1;
  for (let at = offsets[index]; at < offsets[index + 1]; at++) {
    const ended = ends[at];
    if (Number.isNaN(ended)) continue;
    const step = steps[at], own = starts ? starts[at] : NaN, started = own <= ended ? own : NaN;
    if (ended > last) last = ended;
    if ((Number.isNaN(started) ? ended : started) < first) first = Number.isNaN(started) ? ended : started;
    const previous = before < 0 ? NaN : ends[before];
    if (!Number.isNaN(started)) {
      // The part of the step's work not already covered by the step before.
      const from = previous > started ? Math.min(previous, ended) : started;
      visit(null, step, measure(started, ended), measure(from, ended));
    }
    if (before >= 0) {
      const until = Number.isNaN(started) ? ended : started, wait = until > previous ? measure(previous, until) : 0;
      visit(steps[before], step, wait, wait);
    }
    before = at;
  }
  return first <= last ? measure(first, last) : NaN;
}

const gapOfKind = ({ cases, of }: Pick<KindShare, "cases" | "of">) => cases[0] / of[0] - cases[1] / of[1];

/** Times looked at for how much there is to do. */
const SIZED = 3;
/**
 * Round LM-C205: "On average they take 9.4 hours more between “Security review” and “Access granted”", and two lines on "They
 * have higher systems": that a department asks for three systems at once where the others ask for one is all of it. Marks the
 * times of which hardly anything is left among cases with as much to do.
 */
function* timesBySize(table: FlatCases, sides: CaseSides, by: string | null, measure: SpanMeasure, times: readonly TimeShare[]): Slices<void> {
  const counts = countsOfCases(table.amounts).filter(({ id }) => id !== by), asked = counts.length ? times.filter(({ notable }) => notable).slice(0, SIZED) : [];
  if (!asked.length) return;
  // Round PJ: each case's times only once a size may be behind one of them.
  let own: Float64Array[] | null = null;
  for (const { label, sizes } of counts) {
    const alike = alikeInSize(sizes);
    yield;
    if (!alike) continue;
    const middles = [1, 2].map((side) => middleOf(ascending(sizes.filter((size, index) => size > 0 && sides[index] === side))));
    for (const [at, time] of asked.entries()) if (!time.bySize && Math.sign(middles[0] - middles[1]) === Math.sign(time.perCase[0] - time.perCase[1]) && onlyBySize(alike, (own ??= yield* eachOf(asked))[at], sides)) time.bySize = { of: label, more: middles[0] > middles[1] };
  }

  function* eachOf(times: readonly TimeShare[]): Slices<Float64Array[]> {
    // Time `at` of those asked, by the steps it lies between (`from` none: 0).
    const width = table.names.length, keyOf = (from: number | null, to: number) => ((from ?? -1) + 1) * width + to, place = new Map(times.map(({ from, to }, at) => [keyOf(from, to), at])), own = times.map(() => new Float64Array(table.ids.length).fill(NaN)), walk = yield* partedTimesWalk(table, measure);
    yield* inChunks(table.ids.length, (lower, upper) => { for (let index = lower; index < upper; index++) {
      if (!sides[index]) continue;
      const timed = walk(index, (from, to, _shown, seconds, part) => { if (part === "piece") return; const at = place.get(keyOf(from, to)); if (at !== undefined) own[at][index] = (own[at][index] || 0) + seconds; });
      // As the averages told have it: a case without the time spends none on it.
      for (const seconds of own) if (Number.isNaN(timed)) seconds[index] = NaN; else if (Number.isNaN(seconds[index])) seconds[index] = 0;
    } });
    return own;
  }
}

/** What kind of cases each side has: the share with each value of the columns, but for the one (`by`) the sides are told apart by. */
function* kindSlices({ columns, ids }: FlatCases, sides: CaseSides, by: string | null, missing: readonly MissingValues[]): Slices<KindShare[]> {
  const found: KindShare[] = [];
  for (const [id, { label, values, of: valueOf, tells }] of columns ?? []) {
    if (!tells || id === by) continue;
    const held = [new Int32Array(values.length), new Int32Array(values.length)], of = [0, 0];
    yield* inChunks(ids.length, (from, to) => { for (let index = from; index < to; index++) { const side = sides[index] - 1, value = valueOf[index]; if (side >= 0 && value !== NO_VALUE) { held[side][value]++; of[side]++; } } });
    if (of[0] < FEWEST || of[1] < FEWEST) continue;
    const own = values.map((value, place): KindShare => ({ id, label, value, cases: [held[0][place], held[1][place]], of: [of[0], of[1]], notable: false })).filter(({ value, cases }) => cases[0] + cases[1] > 0 && !saysNothing(value));
    if (own.length + values.filter(saysNothing).length < 2) continue;
    // Of two values the one says what the other does.
    found.push(...(values.length === 2 && own.length === 2 ? [gapOfKind(own[0]) >= 0 ? own[0] : own[1]] : own));
  }
  // Round LM-C163: two thirds of the blocked invoices have no order number, 4% of the others.
  for (const { id, key, lacks } of missing) {
    if (id === by) continue;
    const without = [0, 0], of = [0, 0];
    yield* inChunks(ids.length, (from, to) => { for (let index = from; index < to; index++) { const side = sides[index] - 1; if (side >= 0) { of[side]++; without[side] += lacks[index]; } } });
    if (of[0] >= FEWEST && of[1] >= FEWEST && without[0] + without[1]) found.push({ id, label: key, value: NONE_GIVEN, cases: [without[0], without[1]], of: [of[0], of[1]], notable: false, none: true });
  }
  const errors = errorsAmong(found.length);
  for (const kind of found) kind.notable = sharesApart(kind.cases[0], kind.of[0], kind.cases[1], kind.of[1], errors);
  return found.sort((a, b) => Math.abs(gapOfKind(b)) - Math.abs(gapOfKind(a)));
}

/** Kinds looked at for steps of their own; the share of a step's cases that must be of the kind, and of the kind's that go through it (some still run). */
const LOOKED = 8, ITS_OWN = 0.95, OF_KIND = 0.85;
/** Round LM-C133: the steps that are only for cases of a kind the sides differ in: "33% are crowns" and "33% go through “Crown received”" say one thing. */
function* ownSteps({ columns, ids, offsets, steps, names }: FlatCases, sides: CaseSides, kinds: readonly KindShare[], shares: readonly StepShare[]): Slices<void> {
  const looked = kinds.filter((kind) => kind.notable).slice(0, LOOKED).flatMap((kind) => { const column = columns?.get(kind.id), at = column ? column.values.indexOf(kind.value) : -1; return column && at >= 0 ? [{ kind, of: column.of, at, both: new Int32Array(names.length) }] : []; });
  if (!looked.length || !shares.some((share) => share.notable)) return;
  const seen = new Int32Array(names.length).fill(-1);
  yield* inChunks(ids.length, (from, to) => {
    for (let index = from; index < to; index++) {
      const own = sides[index] ? looked.filter(({ of, at }) => of[index] === at) : [];
      if (own.length) for (let at = offsets[index]; at < offsets[index + 1]; at++) if (seen[steps[at]] !== index) { seen[steps[at]] = index; for (const { both } of own) both[steps[at]]++; }
    }
  });
  for (const { kind, both } of looked) {
    const theirs = shares.filter(({ step, cases, notable }) => notable && both[step] >= ITS_OWN * (cases[0] + cases[1]) && both[step] >= OF_KIND * (kind.cases[0] + kind.cases[1])).map(({ step }) => step);
    if (theirs.length) kind.steps = theirs;
  }
}

/** Paths listed at most. */
const PATHS = 50;

/** Round LM-C177: the end behind a difference between the durations of two groups, by the places of these in the order of all. */
function endsBehind({ steps }: CaseEnds, durations: Pair<readonly number[]>, lasts: Pair<readonly number[]>, sorted: Float64Array): number | null {
  if (steps.length < 2) return null;
  const place = new Map(steps.map(({ step }, at) => [step, at]));
  const [own, others] = ([0, 1] as const).map((side) => {
    const cases = new Float64Array(steps.length), sum = new Float64Array(steps.length);
    // Round NW: from the shortest up, so that the place of each is found on the way.
    let below = 0;
    for (const at of orderOf(durations[side])) {
      const took = durations[side][at], end = place.get(lasts[side][at]);
      while (sorted[below] < took) below++;
      if (end !== undefined) { cases[end]++; sum[end] += below; }
    }
    return { cases, sum };
  });
  const at = endBehind(own, others);
  return at === null ? null : steps[at].step;
}

/** What must be left of a difference between two shares without the cases with an end that is told of. */
const LEFT = 0.4;
/**
 * Round LM-C177: "56% of them go through “Check-in”, “Check-out” and “Invoice paid”, 87% of the others", "18% go through
 * “Review received”, 28%" and "8% go through “Room service”, 15%" stood below "40% end with “Cancelled”, 8%", which is
 * all three: whoever cancels does not check in. Such steps are marked: among the cases that end otherwise as many of
 * both go through them.
 */
function* followEnds({ offsets, steps, ids, names }: FlatCases, sides: CaseSides, running: Uint8Array | null, ends: CaseEnds, shares: readonly StepShare[], came: Pair<Int32Array>): Slices<void> {
  if (!shares.some(({ notable }) => notable)) return;
  // First what follows from the end behind their durations, other ends among it: as fewer are cancelled, more are paid.
  const first = ends.behind === undefined ? [] : [ends.behind];
  if (first.length) yield* mark(new Set(first));
  const others = toldEnds(ends, null).map(({ step }) => step).filter((step) => !first.includes(step) && !shares.some((share) => share.step === step && share.byEnds));
  if (others.length) yield* mark(new Set([...first, ...others]));

  function* mark(told: ReadonlySet<number>): Slices<void> {
    const of = [0, 0], held = [new Int32Array(names.length), new Int32Array(names.length)], seen = new Int32Array(names.length).fill(-1);
    yield* inChunks(ids.length, (from, to) => { for (let index = from; index < to; index++) {
      const side = sides[index] - 1, end = offsets[index + 1];
      if (side < 0 || running?.[index] === RUNNING || end === offsets[index] || !told.has(steps[end - 1])) continue;
      of[side]++;
      for (let at = offsets[index]; at < end; at++) if (seen[steps[at]] !== index) { seen[steps[at]] = index; held[side][steps[at]]++; }
    } });
    for (const share of shares) {
      if (!share.notable || told.has(share.step)) continue;
      const all = ends.over, over = ([0, 1] as const).map((side) => share.cases[side] - came[side][share.step]), left = over.map((cases, side) => cases - held[side][share.step]), rest = ([0, 1] as const).map((side) => all[side] - of[side]);
      if (rest.some((cases) => cases < FEWEST)) continue;
      const gap = over[0] / all[0] - over[1] / all[1], still = left[0] / rest[0] - left[1] / rest[1];
      if (Math.sign(gap) * still < LEFT * Math.abs(gap) || !sharesApart(left[0], rest[0], left[1], rest[1])) share.byEnds = true;
    }
  }
}

/** Round RU: so many times the steps of the others. */
const FAR_MORE_STEPS = 1.25;
export function* compareSlices(table: FlatCases, sides: CaseSides, measure: SpanMeasure, targets: readonly TargetResult[] = [], amount: ChosenAmount | null = null, by: string | null = null, rules: readonly RuleResult[] = [], running: Uint8Array | null = null, missing: readonly MissingValues[] = []): Slices<Comparison | null> {
  const kept = targets.map((): Pair<TargetCount> => [{ met: 0, missed: 0 }, { met: 0, missed: 0 }]);
  const held = rules.map((): Pair<TargetCount> => [{ met: 0, missed: 0 }, { met: 0, missed: 0 }]);
  const { names, offsets, steps, starts } = table, count = names.length;
  // Round LM-C177: the step each case with a duration ended with, -1 while it runs.
  const lasts: [number[], number[]] = [[], []];
  const cases = [0, 0], events = [0, 0], repeating = [0, 0], open = [0, 0], last = [new Int32Array(count), new Int32Array(count)] as const;
  const durations: [number[], number[]] = [[], []];
  const through = [new Int32Array(count), new Int32Array(count)], came = [new Int32Array(count), new Int32Array(count)], still = [0, 0], again = [new Int32Array(count), new Int32Array(count)];
  // Times by from * (count + 1) + to; from === count for a step's own time.
  interface Entry { from: number | null; to: number; values: [Numbers, Numbers]; sum: [number, number]; squares: [number, number]; inCase: number; lastCase: number; }
  const entries = new Map<number, Entry>(), listed: (Entry | undefined)[] | null = count < 1000 ? new Array<Entry | undefined>((count + 1) ** 2).fill(undefined) : null;
  const touched: Entry[] = [];
  const paths = new Paths(steps), taken: [number, number][] = [];
  const seen = new Int32Array(count).fill(-1), repeated = new Int32Array(count).fill(-1);
  const add = (index: number, side: number, from: number | null, to: number, shown: number, seconds: number) => {
    const key = (from ?? count) * (count + 1) + to;
    let entry = listed ? listed[key] : entries.get(key);
    if (!entry) { entries.set(key, entry = { from, to, values: [numberList(), numberList()], sum: [0, 0], squares: [0, 0], inCase: 0, lastCase: -1 }); if (listed) listed[key] = entry; }
    if (!Number.isNaN(shown)) entry.values[side].push(shown);
    if (entry.lastCase !== index) { entry.lastCase = index; entry.inCase = 0; touched.push(entry); }
    entry.inCase += seconds;
  };
  // Round LM-C111: three reviews done at once were told as "9 days longer between “Fire review completed” and “Structural
  // review completed”", whichever two happened to end after each other: the time from the step each waits for.
  const walk = yield* partedTimesWalk(table, measure);
  let overlapping = false;
  yield* inChunks(table.ids.length, (lower, upper) => {
    for (let index = lower; index < upper; index++) {
      const side = sides[index] - 1;
      if (side < 0) continue;
      const begin = offsets[index], end = offsets[index + 1];
      cases[side]++; events[side] += end - begin;
      let repeats = false;
      const runs = running?.[index] === RUNNING;
      if (runs) still[side]++;
      for (let at = begin; at < end; at++) {
        const step = steps[at];
        if (seen[step] !== index) { seen[step] = index; through[side][step]++; if (runs) came[side][step]++; }
        else if (repeated[step] !== index) { repeated[step] = index; again[side][step]++; repeats = true; }
      }
      if (repeats) repeating[side]++;
      if (runs || begin === end) open[side]++; else last[side][steps[end - 1]]++;
      const seconds = walk(index, (from, to, shown, own, part) => { if (part === "wait") overlapping = true; if (part !== "piece") add(index, side, from, to, shown, own); });
      if (!Number.isNaN(seconds)) { durations[side].push(seconds); lasts[side].push(runs || begin === end ? -1 : steps[end - 1]); }
      targets.forEach(({ met }, place) => { if (met[index] === MET) kept[place][side].met++; else if (met[index] === MISSED) kept[place][side].missed++; });
      rules.forEach(({ met }, place) => { if (met[index] === MET) held[place][side].met++; else if (met[index] === MISSED) held[place][side].missed++; });
      for (const entry of touched) { entry.sum[side] += entry.inCase; entry.squares[side] += entry.inCase * entry.inCase; }
      touched.length = 0;
      const path = paths.of(begin, end);
      if (path === taken.length) taken.push([0, 0]);
      taken[path][side]++;
    }
  });
  if (!cases[0] || !cases[1]) return null;
  yield;
  const sorted = durations.map((values) => ascending(values));
  const figures = [0, 1].map((side): GroupFigures => {
    const all = sorted[side], size = all.length;
    let distinct = 0;
    for (const share of taken) if (share[side]) distinct++;
    return {
      cases: cases[side], steps: events[side] / cases[side], timed: size, repeating: repeating[side], paths: distinct,
      median: middleOf(all), p90: size ? all[Math.ceil(0.9 * size) - 1] : NaN,
      mean: size ? all.reduce((sum, value) => sum + value, 0) / size : NaN, max: size ? all[size - 1] : NaN,
    };
  });
  yield;
  const together = new Float64Array(sorted[0].length + sorted[1].length);
  together.set(sorted[0]); together.set(sorted[1], sorted[0].length); inOrder(together);
  const total = (values: Float64Array) => values.reduce((sum, value) => sum + value, 0), squares = (values: Float64Array) => values.reduce((sum, value) => sum + value * value, 0);
  yield;
  const gapOf = (pair: Pair<number>) => Math.abs(pair[0] / cases[0] - pair[1] / cases[1]);
  // Round LM-C78: steps every case (or none) of both groups goes through once are nothing to look at.
  const between = (some: number, others: number) => some + others > 0 && some + others < cases[0] + cases[1];
  let looked = 0;
  for (let step = 0; step < count; step++) looked += Number(between(through[0][step], through[1][step])) + Number(between(again[0][step], again[1][step]));
  const timesLooked = QUESTIONS * [...entries.values()].filter(({ values: [a, b] }) => a.length + b.length >= 2 * FEWEST).length, stepErrors = errorsAmong(looked), timeErrors = errorsAmong(timesLooked);
  // Round LM-C133: "over 99% go through “Paid”, 92% of the other cases" said no more than that some of the others still run: a case that may yet come to a step is none that goes without.
  const known = (step: number, side: 0 | 1) => cases[side] - still[side] + came[side][step];
  const shares: StepShare[] = names.map((_, step) => ({
    step, cases: [through[0][step], through[1][step]] as const, again: [again[0][step], again[1][step]] as const,
    notable: sharesApart(through[0][step], cases[0], through[1][step], cases[1], stepErrors) && sharesApart(through[0][step], known(step, 0), through[1][step], known(step, 1), stepErrors), notableAgain: sharesApart(again[0][step], cases[0], again[1][step], cases[1], stepErrors),
  })).filter((share) => share.cases[0] + share.cases[1] > 0)
    .sort((a, b) => Math.max(gapOf(b.cases), gapOf(b.again)) - Math.max(gapOf(a.cases), gapOf(a.again)) || b.cases[0] + b.cases[1] - a.cases[0] - a.cases[1] || a.step - b.step);
  const worth = amount ? [1, 2].map((side) => amountFigures(amount.values, (index) => sides[index] === side)) : null;
  yield;
  const timed: Pair<number> = [Math.max(1, sorted[0].length), Math.max(1, sorted[1].length)];
  const times: TimeShare[] = [];
  for (const entry of entries.values()) {
    if (!entry.sum[0] && !entry.sum[1]) continue;
    const notable = averagesApart(entry.sum[0], entry.squares[0], timed[0], entry.sum[1], entry.squares[1], timed[1], timeErrors), typicalApart = notable && timesApart(entry.values[0].all(), entry.values[1].all(), timesLooked);
    times.push({
      from: entry.from, to: entry.to, times: [entry.values[0].length, entry.values[1].length], median: [middle(entry.values[0].all()), middle(entry.values[1].all())],
      perCase: [entry.sum[0] / timed[0], entry.sum[1] / timed[1]],
      notable, ...(typicalApart ? { typicalApart } : {}),
    });
  }
  const gain = (time: TimeShare) => Math.abs(time.perCase[0] - time.perCase[1]);
  times.sort((a, b) => gain(b) - gain(a) || b.times[0] + b.times[1] - a.times[0] - a.times[1]);
  yield;
  const common = taken.map((share, path) => [path, share] as const).sort((a, b) => Math.max(b[1][0] / cases[0], b[1][1] / cases[1]) - Math.max(a[1][0] / cases[0], a[1][1] / cases[1]))
    .slice(0, PATHS).filter(([, share]) => share[0] + share[1] > 1)
    .map(([path, share]): PathShare => ({ steps: [...paths.stepsOf(path)], cases: share }))
    .sort((a, b) => gapOf(b.cases) - gapOf(a.cases));
  const kinds = yield* kindSlices(table, sides, by, missing), next = yield* nextStepSlices(table, sides, running), hands = by === "resource" || by === "systems" ? [] : yield* whoDidSlices(table, sides, by !== null && Boolean(table.columns?.has(by)));
  yield* ownSteps(table, sides, kinds, shares);
  // Round LM-C214: every design had its proof uploaded more than once; that agencies' go round five times and the others' three is what sets them apart.
  // Of a step done twice at most, how many do it more than once says the same more plainly.
  const rounds = yield* stepTimesSlices({ table, running: running ?? new Uint8Array(table.ids.length) }), numbers = yield* numbersBesideSlices(table, sides, by, rounds.filter(({ times }) => times.some((time) => time > 2)), names);
  yield* timesBySize(table, sides, by, measure, times);
  const far = by !== null && PICKED_FAR.has(by) ? null : yield* farSlices(table, sides, running, measure);
  const endings = endsOf(last, [open[0], open[1]], [cases[0], cases[1]]), behind = endings.early || byEnd(by) || far ? null : endsBehind(endings, durations, lasts, together), ended = behind === null ? endings : { ...endings, behind };
  if (!byEnd(by)) yield* followEnds(table, sides, running, ended, shares, [came[0], came[1]]);
  const eachHas = [events[0] / cases[0], events[1] / cases[1]], bySteps = !far && Math.max(...eachHas) >= FAR_MORE_STEPS * Math.min(...eachHas) ? yield* longByStepsOf(table, measure) : null;
  const ruled = rules.map(({ rule }, place) => ({ rule, kept: held[place] })).filter(({ kept: [a, b] }) => a.met + a.missed > 0 && b.met + b.missed > 0);
  return {
    ...(bySteps ? { bySteps: { nothingMore: bySteps.nothingMore } } : {}),
    names, groups: [figures[0], figures[1]], kinds, hands, numbers, next, far, ends: byEnd(by) ? { ...ended, steps: [] } : ended,
    // Round LM-C129: as the Event log tells it of the cases through a step, which said "7.1 days, the others 8.2: shorter" of what was "no more apart than chance would have them" here.
    durationsApart: compareMedians(together, sorted[0], leastGap(table), false) !== null && apart(together, sorted[0], QUESTIONS),
    meansApart: averagesApart(total(sorted[0]), squares(sorted[0]), timed[0], total(sorted[1]), squares(sorted[1]), timed[1], errorsAmong(QUESTIONS)),
    steps: shares, times, overlapping, started: starts !== null, paths: common, targets: targets.map(({ target }, place) => ({ target, kept: kept[place] })), rules: ruled.map((item) => ({ ...item, notable: brokenApart(...item.kept, ruled.length) })),
    ...(amount && worth && worth[0].cases && worth[1].cases ? { amount: { label: amount.label, groups: [worth[0], worth[1]] as const, apart: worthApart(amount.values, sides) } } : {}),
  };
}

/** Whether two groups' times lie on different sides of the middle of all of them, beyond chance. */
function timesApart(own: ArrayLike<number>, others: ArrayLike<number>, looked: number): boolean {
  if (own.length < FEWEST || others.length < FEWEST) return false;
  const all = new Float64Array(own.length + others.length);
  all.set(own); all.set(others, own.length);
  return apart(inOrder(all), own, looked);
}

/** Whether a typical case of the first group is worth notably more or less than one of the second. */
function worthApart(values: Float64Array, sides: CaseSides): boolean {
  const own = values.filter((value, index) => sides[index] === 1 && !Number.isNaN(value)), all = values.filter((value, index) => sides[index] > 0 && !Number.isNaN(value));
  return compareMedians(inOrder(all), inOrder(own), 0) !== null;
}

export const compareCases = (table: FlatCases, sides: CaseSides, measure: SpanMeasure, targets: readonly TargetResult[] = [], amount: ChosenAmount | null = null): Comparison | null => wholly(compareSlices(table, sides, measure, targets, amount));

/** A group's names: its column in a table ("Partner"), and in a sentence ("cases with Channel “Partner”"). */
export interface GroupName { short: string; words: string; /** After "Since", where that is not `short`. */ since?: string; }

/** What all the cases but the group's are called. */
export const THE_OTHERS = "the other cases";

const upper = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

/** Where a time is spent, in words. */
export function timeWords(time: Pick<TimeShare, "from" | "to">, names: readonly string[]): string {
  const name = (step: number) => `“${names[step] ?? "?"}”`;
  return time.from === null ? `working on ${name(time.to)}` : time.from === time.to ? `between ${name(time.to)} and doing it again` : `between ${name(time.from)} and ${name(time.to)}`;
}

/** "3.2 days more" / "2 hours less" of an average case's time. */
export function gapWords(pair: Pair<number>, duration: (seconds: number) => string): string {
  const gap = pair[0] - pair[1];
  return Math.abs(gap) < 1 ? "the same" : `${duration(Math.abs(gap))} ${gap > 0 ? "more" : "less"}`;
}

/** Round SL: the kinds without the columns the cases were kept by: "Category: MRO 100%, 0%, Packaging 0%, 22%, …" took the whole table to say which filter is set. */
export const kindsBesides = (kinds: readonly KindShare[], keptBy: readonly string[]): KindShare[] => {
  const split = new Map<string, boolean>();
  for (const { id, cases } of kinds) split.set(id, (split.get(id) ?? true) && !(cases[0] && cases[1]));
  return kinds.filter(({ id, label }) => !keptBy.some((text) => keepsRange(text, label) || conditionOn(text, label) || split.get(id) && text.includes(`${label} “`)));
};

export type ComparisonText = string | { b: string };

/** Round LM-C136: a finding in two: what is otherwise, as one sentence, and what else there is to it (`why`: of that, what it comes from, for a page that only says it in short). */
export interface Told { head: ComparisonText[]; rest: ComparisonText[]; why: ComparisonText[]; }
export const inFull = ({ head, rest }: Told): ComparisonText[] => [...head, ...rest];
export const inBrief = ({ head, why }: Told): ComparisonText[] => [...head, ...why];
/** Round SH: the part of the first reason the second must be: "19 minutes more between … and 2.6 minutes more between …" only takes longer to read. */
const WORTH = 0.15;
/** " They spend 2 days more between “Send order” and “Goods receipt” and 3 hours more working on “Check”." Round LM-C279: nothing where a log has only two steps, as all of its time lies between them. */
export const reasonsText = (reasons: readonly (Pick<TimeShare, "from" | "to"> & { gap: number })[], names: readonly string[], duration: (seconds: number) => string, spend = "spend"): string =>
  reasons.length && !(names.length === 2 && reasons.every(({ from, to }) => from !== to)) ? ` They ${spend} ${oneWait(reasons, names, duration) ?? reasons.filter(({ gap }) => Math.abs(gap) >= WORTH * Math.abs(reasons[0].gap)).map((reason) => `${gapWords([reason.gap, 0], duration)} ${timeWords(reason, names)}`).join(" and ")}.` : "";
/**
 * Round LM-C285: "They spend 13 minutes more between “Started” and “Repaired” and 6.6 minutes more between “Started” and “Not repaired”" is one thing, as a repair
 * ends as one or the other: "20 minutes more between “Started” and “Repaired” or “Not repaired”". Null where they are not all from one step to the ways on from it.
 */
function oneWait(reasons: readonly (Pick<TimeShare, "from" | "to"> & { gap: number })[], names: readonly string[], duration: (seconds: number) => string): string | null {
  const [first, second] = reasons;
  if (reasons.length !== 2 || first.from === null || first.to === null || second.to === null || first.from !== second.from || first.to === second.to || [first.to, second.to].includes(first.from) || !(first.gap * second.gap > 0)) return null;
  return `${gapWords([first.gap + second.gap, 0], duration)} ${timeWords(first, names)} or “${names[second.to]}”`;
}
/** The texts that say something, as runs. */
export const texts = (...lines: readonly (string | false | 0 | null | undefined)[]): ComparisonText[] => lines.filter((line): line is string => Boolean(line));

/** Ways on from a step told in a sentence at most. */
const WAYS = 3;
/** Sentences about steps at most, and steps named in one of them. */
const STEPS = 3, TOGETHER = 3;
/** By how much a wait must be longer, and what of a case's time it must be, to be told where the cases take as long all in all. */
const A_LONGER = 0.2, OF_A_CASE = 0.02;
/** Of cases picked by how they end: the share of its cases that must have a wait for it to be told, and of the others for it to be theirs. */
const OFTEN = 0.5;
/** The part of the cases that come to a step for it to be one of all of them. */
const NEARLY_ALL = 0.9;
/** Round LM-C252: a step that this many more of the one group go through comes before who they are. */
const FAR_MORE = 0.3;
/** Kinds of cases told in a sentence at most. */
const KINDS = 2;

/** Round LM-C164: how much of the time the first group takes less must lie before steps it never comes to, and how often the others must come to one. */
const LIES_BEYOND = 0.6, COME_THERE = 0.2;
/** The part of a group's finished cases that must end with a step for it to be the end of all of them. */
const ALL_END = 0.98;
/** The steps none of the first group comes to, though the others often do, where that is what makes its cases shorter; those most of the others come to first. */
function neverReached(compared: Comparison): StepShare[] {
  const [a, b] = compared.groups, less = b.mean - a.mean;
  if (!compared.durationsApart && !compared.meansApart || !(less > 0)) return [];
  // Where they do something else in its place they go another way (or the other log names the step differently).
  // Round LM-C179: the step all of them end with is not such a one: kept to "Withdrawn", applications took "3.2 days less between “Documents checked” and “Decision”".
  const { steps: ends, over } = compared.ends, ended = ends.find(({ cases }) => cases[0] >= ALL_END * over[0] && cases[0] >= FEWEST);
  if (compared.steps.some(({ step, cases }) => step !== ended?.step && cases[1] === 0 && cases[0] >= COME_THERE * a.cases)) return [];
  const found = compared.steps.filter(({ cases }) => cases[0] === 0 && cases[1] >= COME_THERE * b.cases), never = new Set(found.map(({ step }) => step));
  // Another end in its place is another way too ("Ship" of this year's log, "Send off" of the last): an early one leaves out a step before the others' last.
  if (ended && compared.steps.some(({ step, cases }) => step === ended.step && cases[1] === 0) && !found.some(({ step }) => !ends.some((end) => end.step === step && end.cases[1] >= ALL_END * over[1]))) return [];
  const lies = compared.times.filter(({ to }) => never.has(to)).reduce((sum, { perCase }) => sum + perCase[1], 0);
  return lies >= LIES_BEYOND * less ? found.sort((x, y) => y.cases[1] - x.cases[1]) : [];
}
/**
 * Round LM-C177: the times of an average case, with those around a step that none of one group and nearly all of the other
 * go through as one: shipments within the country go from “Picked up” to “Arrived at hub”, the others by the customs, and
 * "2.2 days shorter: 9.3 days less between “Customs cleared” and “Arrived at hub” and 1.3 days less between “Picked up” and
 * “Customs cleared”" is what it takes them less from the one to the other.
 */
function pastSkipped({ steps, times, groups }: Comparison): readonly TimeShare[] {
  let out = times;
  for (const { step, cases } of steps) {
    const side = cases[0] === 0 ? 1 : cases[1] === 0 ? 0 : null;
    if (side === null || cases[side] < NEARLY_ALL * groups[side].cases) continue;
    // Nearly always between the same two, which the other group goes through one after the other.
    const usual = (which: (time: TimeShare) => boolean) => { const own = out.filter(which), most = own.reduce<TimeShare | undefined>((best, time) => best && best.times[side] >= time.times[side] ? best : time, undefined); return most && most.times[side] >= NEARLY_ALL * own.reduce((sum, time) => sum + time.times[side], 0) ? most : undefined; };
    const before = usual((time) => time.to === step && time.from !== null && time.from !== step), after = usual((time) => time.from === step && time.to !== step), direct = before && after && out.find((time) => time.from === before.from && time.to === after.to);
    if (!before || !after || !direct) continue;
    const joined: TimeShare = { ...direct, perCase: [direct.perCase[0] + before.perCase[0] + after.perCase[0], direct.perCase[1] + before.perCase[1] + after.perCase[1]], notable: before.notable || after.notable };
    out = out.filter((time) => time !== before && time !== after).map((time) => time === direct ? joined : time);
  }
  const gain = ({ perCase }: TimeShare) => Math.abs(perCase[0] - perCase[1]);
  return out === times ? times : [...out].sort((a, b) => gain(b) - gain(a));
}

/**
 * Round QD: "Within 9 days of their start 48% of the cases started from 1 Dec 2024 on had come to “Claim closed”, 47% of the other cases: no
 * notable difference. The later ones have not had more time yet." of two groups one of which had too little of it.
 */
function soonLine({ within, why }: NonNullable<Comparison["soon"]>, names: readonly string[], group: Pair<GroupName>, share: (part: number, whole: number) => string, duration: (seconds: number) => string): ComparisonText[] {
  if (!within || !(within.seconds > 0) || Math.min(...within.of) < FEWEST) return ["How long cases take ", { b: "does not compare" }, `: ${why ?? "of those that started late the log has only the quick ones, which are over already"}.`];
  const { over, of, step } = within;
  return [`Within ${duration(within.seconds)} of their start `, { b: share(over[0], of[0]) }, ` of the ${group[0].words} ${step === null ? "were over" : `had come to “${names[step]}”`}, ${share(over[1], of[1])} of ${group[1].words}${sharesApart(over[0], of[0], over[1], of[1], errorsAmong(QUESTIONS)) ? "" : ": no notable difference"}. The later ones have not had more time yet, so how long they take in the end does not compare.`];
}

/**
 * Whether the two do the same steps in another order: of the common paths made of the same steps, one more often than the other group. Round QD: any
 * path that more of the one took was told as that, also where the others only had not come to its last step.
 */
function otherOrder(paths: readonly PathShare[]): boolean {
  const alike = new Map<string, PathShare[]>();
  for (const path of paths) { const key = [...path.steps].sort((a, b) => a - b).join(" "), own = alike.get(key); if (own) own.push(path); else alike.set(key, [path]); }
  return [...alike.values()].some((own) => {
    const of = ([0, 1] as const).map((side) => own.reduce((sum, { cases }) => sum + cases[side], 0));
    return own.length > 1 && own.some(({ cases }) => sharesApart(cases[0], of[0], cases[1], of[1]));
  });
}

/**
 * What the two groups differ in, a sentence each: how long they take, where that comes from, what they do
 * that the others do not. `given` is the step the first group was picked by, `byDuration` that it was picked by
 * how long its cases take (neither is news then).
 */
export const comparisonSentences = (...asked: Parameters<typeof comparisonLines>): ComparisonText[][] => comparisonLines(...asked).map(({ text }) => text);
/** Round RA: a sentence, and which of the first group's cases it is about, where there are more of them than among the others (side-cases.ts). */
export interface ComparisonLine { text: ComparisonText[]; cases?: SideCases }
export function comparisonLines(compared: Comparison, group: Pair<GroupName>, options: {
  duration: (seconds: number) => string; share: (part: number, whole: number) => string; given?: Given; byDuration?: boolean;
  /** Round LM-C122: the first group is the cases of one end: how far they come, and what they never get to, is no news. */ byEnd?: boolean;
  /** Round LM-C157: the filters the first group is kept by, in words. Where they name a step, one that all or none of these cases go through is what they were kept by ("0% of them go through “Question”" of approvals that came right after the entry); and so is an amount they name. */ keptBy?: readonly string[];
}): ComparisonLine[] {
  const { duration, keptBy = [] } = options, [a, b] = compared.groups, { names } = compared, out: ComparisonText[][] = [];
  const those = new Map<ComparisonText[], SideCases>(), about = (text: ComparisonText[], [count, others]: Pair<number>, [of, ofOthers]: Pair<number>, words: string, holds: SideCases["holds"]): ComparisonText[] => {
    if (worthKeeping(count, of, others, ofOthers, a.cases)) those.set(text, { count, words, holds });
    return text;
  };
  // Round LM-C188: "25% of them go through “Intensive care”, none of the other cases", as the Event log says it, not "0% of".
  const share = (part: number, whole: number) => part > 0 || !(whole > 0) ? options.share(part, whole) : "none";
  const byStep = keptBy.some((text) => names.some((name) => text.includes(`“${name}”`)));
  const first = upper(group[0].words), others = group[1].words, phases = (compared.phases ?? []).filter(({ name }) => !keptBy.some((text) => text.includes(`phase “${name}”`)));
  // Round LM-C158: "the cases shown typically take 16 hours, the others 23.8 days" was told of the 219 that wait longest of all, as none of them is through.
  const { ends } = compared, open = mostlyOpen(compared);
  // Round LM-C164: the applications left at “Email confirmed” "take 1.1 days shorter: 12 hours less between “Identity verified” and “Contract signed”", which they never come to.
  const far = open || options.byEnd ? null : compared.far ?? null, beyond = open || options.byEnd || far ? [] : neverReached(compared), byEnd = options.byEnd || beyond.length > 0 || far !== null;
  // Round LM-C177: bookings of one portal are not quicker, but cancelled.
  const behind = open || byEnd ? undefined : endTold(compared, options.given);
  const why = behind && `as ${behind.cases[0] / ends.over[0] > behind.cases[1] / ends.over[1] ? "more" : "fewer"} of them end with “${names[behind.step]}”: ${share(behind.cases[0], ends.over[0])}${ends.running[0] + ends.running[1] ? " of those that are over" : ""}, ${share(behind.cases[1], ends.over[1])} of ${others}`;
  const endedSo = (text: ComparisonText[]) => behind ? about(text, behind.cases, ends.over, `that end with “${names[behind.step]}”`, endsAt(behind.step)) : text;
  if (far) out.push(...farLines(far, names, first, others, duration, (text, step) => { const { steps, groups: [one, two] } = far; about(text, [one.left[step], two.left[step]], [one.past[step], two.past[step]], `that leave off at “${names[steps[step]]}”`, endsAt(steps[step], true)); }));
  else if (beyond.length) {
    const more = beyond.length > TOGETHER ? beyond.length - TOGETHER + 1 : 0, named = beyond.slice(0, more ? TOGETHER - 1 : TOGETHER).map(({ step }) => `“${names[step]}”`).join(", ");
    out.push([`${first} typically take `, { b: duration(a.median) }, ", as ", { b: "none of them comes to" }, ` ${more ? `${named} or ${more} more steps` : named.replace(/, (“[^“]*”)$/, " or $1")}; ${others} typically take ${duration(b.median)}, and ${share(beyond[0].cases[1], b.cases)} of them come to “${names[beyond[0].step]}”.`]);
  }
  else if (compared.soon) out.push(soonLine(compared.soon, names, group, share, duration));
  else if (open) out.push(about([{ b: ends.running[0] === a.cases ? "All" : share(ends.running[0], a.cases) }, ` of ${group[0].words} probably still run, ${share(ends.running[1], b.cases)} of ${others}: how long they have taken so far does not compare.`], ends.running, [a.cases, b.cases], "that probably still run", stillRuns));
  // Round QD: "cases with Machine “M08” typically take 7.8 days, the other cases 6.9 days", and so those with any machine.
  else if (compared.asManySteps && duration(a.median) !== duration(b.median)) {
    const more = a.steps > b.steps ? `they have ${eachCase(a.steps)} steps, ${others} ${eachCase(b.steps)}` : null;
    out.push([`${first} typically take ${duration(a.median)}, ${others} ${duration(b.median)}, `, ...(compared.asManySteps === "wholly"
      ? ["but ", { b: "so do cases of as many steps" }, `: ${more ? `${more}, and the more a case has, the likelier it is to be among them` : "which steps a case goes through decides whether it is among them"}.`]
      : [`but ${more ? `${more}, and ` : ""}among cases that go through as many the two are `, { b: "no more apart than chance" }, " would have them."])]);
  }
  else if (a.timed && b.timed && (a.max > 0 || b.max > 0)) {
    if (compared.durationsApart) out.push(endedSo([`${first} typically take `, { b: duration(a.median) }, `, ${others} ${duration(b.median)}${behind ? `, ${why}` : ""}.`]));
    else if (duration(a.median) === duration(b.median)) out.push([`${first} and ${others} take equally long: typically ${duration(a.median)}.`]);
    // Round LM-C171: "take about as long: typically 12.8 days and 10 days. On average they take 2 days longer" said two things.
    else if (compared.meansApart && Math.abs(a.median - b.median) >= A_LONGER * Math.min(a.median, b.median)) out.push([`${first} typically take ${duration(a.median)}, ${others} ${duration(b.median)}.`]);
    else out.push([`${first} take about as long as ${others}: typically ${duration(a.median)} and ${duration(b.median)}${compared.meansApart ? "" : ", no more apart than chance would have them"}.`]);
  }
  // Round LM-C205: "They have more systems (typically 6, the others 2), and among cases with as many hardly any of that is left."
  let sized: string | null = null;
  const sizeText = (parts: readonly TimeShare[]): string[] => {
    const part = parts.find(({ bySize }) => bySize);
    if (!part) return [];
    const { of, more } = part.bySize!, much = amountKind(of) === 1 || unitOf(of) !== undefined, beside = compared.numbers?.find(({ name, notable }) => notable && name === of);
    sized = beside?.id ?? null;
    return [` They have ${more ? "more" : much ? "less" : "fewer"} ${namedWithUnit(of).name}${beside ? ` (${numbersBesideWords(beside, others)})` : ""}, and among cases with as ${much ? "much" : "many"} hardly any of ${parts.every(({ bySize }) => bySize) ? "that" : `the difference ${timeWords(part, names)}`} is left.`];
  };
  // Round RU: "1.8 days more between “Triage” and “Blood test”, 1.7 days more between “Triage” and “Lab: LDH”", "“Medication given” 9 times", "“Lab: ASAT” and 20 more steps" of the slowest hospital stays was one thing: more is done in them.
  const bySteps = !open && !byEnd && !behind && !compared.asManySteps && (compared.durationsApart || compared.meansApart) && (a.steps - b.steps) * (a.median - b.median) > 0 ? compared.bySteps ?? null : null;
  const nothingMore = (step: number, again = false) => bySteps?.nothingMore[again ? names.length + step : step] === 1;
  if (bySteps) out.push(["They have ", { b: `${a.steps > b.steps ? "more" : "fewer"} steps` }, `: ${eachCase(a.steps)} on average, ${others} ${eachCase(b.steps)}. The more steps a case of this log has, the longer it takes. ${ANY_STEP}`]);
  // Where the difference between the averages comes from: the notable parts that go its way.
  const gap = a.mean - b.mean, least = leastGapBeside(Math.min(a.median, b.median));
  // Of cases that end early, the waits they never come to made up all of it: where both wait, and how long.
  if (!open && byEnd) {
    if (!beyond.length && !far && compared.meansApart && !compared.durationsApart && Math.abs(gap) >= least) out.push(["On average they take ", { b: `${duration(Math.abs(gap))} ${gap > 0 ? "longer" : "less"}` }, "."]);
    const waits = compared.times.filter((time) => time.notable && time.typicalApart && time.times[0] >= Math.max(FEWEST, OFTEN * a.cases) && time.times[1] >= FEWEST && Math.abs(time.median[0] - time.median[1]) >= A_LONGER * Math.min(...time.median)
      && Math.sign(time.median[0] - time.median[1]) === Math.sign(time.perCase[0] - time.perCase[1]) && duration(time.median[0]) !== duration(time.median[1])).slice(0, 2);
    for (const time of waits) out.push(["They typically spend ", { b: `${duration(time.median[0])} ${timeWords(time, names)}` }, `, ${others}${time.times[1] < OFTEN * b.cases ? " that come to both" : ""} ${duration(time.median[1])}.`]);
  }
  // Round LM-C177: where the time goes that nobody has who cancels is no question.
  else if (behind) { if (!compared.durationsApart) out.push(endedSo(["On average they take ", { b: `${duration(Math.abs(gap))} ${gap > 0 ? "longer" : "shorter"}` }, `, ${why}.`])); }
  else if (!open && compared.meansApart && Math.abs(gap) >= least) {
    const parts = pastSkipped(compared).filter((time) => !bySteps && time.notable && Math.sign(time.perCase[0] - time.perCase[1]) === Math.sign(gap)
      && Math.abs(time.perCase[0] - time.perCase[1]) >= 0.1 * Math.abs(gap)).slice(0, 3);
    const line: ComparisonText[] = [`On average they take `, { b: `${duration(Math.abs(gap))} ${gap > 0 ? "longer" : "shorter"}` }];
    parts.forEach((time, index) => {
      line.push(index === 0 ? ": " : index === parts.length - 1 ? " and " : ", ", `${gapWords(time.perCase, duration)} `, { b: timeWords(time, names) });
    });
    // Round SL: "13 hours longer: 3.8 days more …, 1.7 days more …" does not add up without the 5.8 days less.
    const of = (time: TimeShare) => time.perCase[0] - time.perCase[1], [besides] = parts.length ? pastSkipped(compared).filter((time) => time.notable && of(time) * gap < 0 && Math.abs(of(time)) >= Math.abs(gap)).sort((x, y) => Math.abs(of(y)) - Math.abs(of(x))) : [];
    if (besides) line.push(", but ", `${gapWords(besides.perCase, duration)} `, { b: timeWords(besides, names) });
    line.push(".", ...sizeText(parts));
    out.push(line);
    // Round LM-C237: and in the reader's own words, which phase of the process that is.
    const held = phasesOfGap(phases, gap);
    if (held.length) out.push(["By phase, ", ...held.flatMap((phase, index): ComparisonText[] => [index ? " and " : "", { b: `“${phase.name}”` }, ` takes ${gapWords(phase.perCase, duration).replace(/ (less|more)$/, (_, way) => way === "less" ? " shorter" : " longer")}`]), " in an average case."]);
  }
  // Round LM-C114: cases that take as long all in all may still wait longer somewhere, made up for elsewhere: the one place where most of that is.
  else if (!open && !compared.durationsApart && a.timed && b.timed) {
    const time = compared.times.find((time) => time.notable && time.typicalApart && Math.min(...time.times) >= FEWEST && Math.abs(time.median[0] - time.median[1]) >= A_LONGER * Math.min(...time.median) && Math.abs(time.perCase[0] - time.perCase[1]) >= OF_A_CASE * b.mean
      && Math.sign(time.median[0] - time.median[1]) === Math.sign(time.perCase[0] - time.perCase[1]) && duration(time.median[0]) !== duration(time.median[1]));
    if (time) out.push(["But they typically spend ", { b: `${duration(time.median[0])} ${timeWords(time, names)}` }, `, ${others} ${duration(time.median[1])}.`, ...sizeText([time])]);
  }
  // Round QE: a machine after which everything waits twice as long, though its cases take hardly longer, as they come to others as well.
  const own = compared.ownSteps && ownStepsSentence(compared.ownSteps, group[0].words, group[1].words === THE_OTHERS ? null : group[1].words, compared.started, names, duration);
  if (own) out.push(own);
  // Round RA: a crew after whose work every third inspection fails, one in seventeen after the others', "go through the same steps about as often".
  for (const next of compared.after ?? []) {
    const { step, then, people, later, less, own: theirs, each, skips, others: rest } = next, name = group[0].short, mine = people.find((one) => one.name.trim().toLowerCase() === name.trim().toLowerCase()), text = handsNextSentence(next, [name], names);
    out.push(mine && !less && !theirs && !each && skips === undefined ? about(text, [mine.times, rest.times], [mine.of, rest.of], `with “${names[then]}” after “${names[step]}” by ${name}`, followsWork(step, name, then, later === true)) : text);
  }
  if (compared.within && !open && !compared.durationsApart && !compared.meansApart) {
    const { seconds, over, of, step } = compared.within;
    if (Math.min(...of) >= FEWEST && sharesApart(over[0], of[0], over[1], of[1], errorsAmong(QUESTIONS))) out.push([`But of all that had ${duration(seconds)} `, { b: share(over[0], of[0]) }, ` ${step === null ? "were over" : `had come to “${names[step]}”`} by then, ${share(over[1], of[1])} of ${others}.`]);
  }
  if (compared.byLog) { const { found, logs, follow } = compared.byLog; out.push(...found.map((one) => valueByLogSentence(one, logs, follow, names, duration, Math.min(a.mean, b.mean)))); }
  // Round LM-C237: who goes back to a phase had more to be done over.
  for (const { name, cases, again } of phases.filter(({ notableAgain }) => notableAgain).sort((x, y) => Math.abs(y.again[0] / y.cases[0] - y.again[1] / y.cases[1]) - Math.abs(x.again[0] / x.cases[0] - x.again[1] / x.cases[1])).slice(0, 1))
    out.push([{ b: share(again[0], cases[0]) }, " of them come back to the phase ", { b: `“${name}”` }, `, ${share(again[1], cases[1])} of ${others}.`]);
  // Picked by how long they take, the groups keep a target or miss it by that.
  if (!options.byDuration) for (const { target, kept } of compared.targets) {
    const [of, ofOthers] = kept.map((count) => count.met + count.missed);
    if (of && ofOthers) out.push([{ b: share(kept[0].met, of) }, ` of them ${targetDoes(target)} ${targetGoal(target)}, ${share(kept[1].met, ofOthers)} of ${others}${sharesApart(kept[0].met, of, kept[1].met, ofOthers) ? "" : ", no notable difference"}.`]);
  }
  out.push(...ruleLines(compared.rules, others, (text, { rule, kept: [own, other] }) => about(text, [own.missed, other.missed], [own.met + own.missed, other.met + other.missed], brokenWords(rule).replace(/^cases /, ""), breaksRule(rule))));
  if (compared.amount?.apart && !keptBy.some((text) => text.includes(compared.amount!.label))) {
    const [own, other] = compared.amount.groups;
    const { name, say } = namedWithUnit(compared.amount.label), [ours, theirs] = besideEachOther([own.median, other.median]).map((value) => say(amountTextOf(compared.amount!.label)(value)));
    out.push([`${name} of a typical case: `, { b: ours }, `, ${theirs} for ${others}.`]);
  }
  // Round LM-C201: and what else they have more or less of, what comes of the work first.
  const numbers = numbersTold(compared, keptBy).filter(({ id, round }) => id !== sized && !(bySteps && round?.length)), ofNumber = new Set([...numbers.map(({ id }) => id), ...(sized === null ? [] : [sized])]);
  out.push(...numbers.map((item) => numberBesideSentence(item, others)));
  // Round LM-C105: who they are, before what they do: more of a kind says more than fewer of another. What all of the one and
  // none of the others are is what they were picked by; round LM-C111: and then its other values are no news either ("0% of
  // the cases shown are Bench 2" with a filter for Bench 4).
  const kinds: KindShare[] = [], shared = new Set(compared.kinds.filter(({ cases }) => cases[0] > 0 && cases[1] > 0).map(({ id }) => id));
  const has = (side: 0 | 1) => new Set(compared.kinds.filter(({ cases }) => cases[side] > 0).map(({ id }) => id)), one = has(0), two = has(1);
  const parts = (id: string) => !shared.has(id) && one.has(id) && two.has(id);
  // Round LM-C159: nor "100% of them are cases with CompanyCode “2000”" of the cases with “Paid” and CompanyCode “2000”.
  // Round LM-C171: nor "41% are cases with Hub “York”, 0% of the cases the filters leave out" once some of Hub “Hull” are left out.
  // Round LM-C181: nor "0% of them are cases with no fragile" of the cases with fragile “yes”.
  // Round LM-C195: nor "None of them are cases with no Tags" of the cases kept for Tags holding “damp”.
  // Round LM-C269: nor "46% of them are cases with Country “India”, 16% of the cases the filters leave out" of the cases kept for Country “India”, “China” or “USA”.
  const picked = ({ label, value, cases, of, none }: KindShare) => keptBy.some((text) => keepsRange(text, label) || conditionOn(text, label) || !none && text.includes(`${label} “`) && text.includes(`“${value}”`)) || ([0, 1] as const).some((side) => cases[side] === 0 || cases[side] === of[side]) && keptBy.some((text) => text.includes(`${label} “`) || text.includes(`${label} holding “`) || none && text.includes(`no ${label}`));
  for (const kind of [...compared.kinds].sort((x, y) => Number(gapOfKind(y) > 0) - Number(gapOfKind(x) > 0))) {
    const { cases, of } = kind;
    // Round LM-C252: "100% of them are cases with no vendor, 84% of the others" is that none of them waits for one.
    if (kind.none && compared.steps.some(({ step, notable, cases: through }) => notable && !isGiven(options.given, step) && through.every((count, side) => Math.abs(compared.groups[side].cases - count - cases[side]) <= 0.02 * compared.groups[side].cases + 1))) continue;
    if (kinds.length === KINDS || !kind.notable || Math.abs(cases[0] / of[0] - cases[1] / of[1]) === 1 || parts(kind.id) || picked(kind) || ofNumber.has(kind.id)) continue;
    if (!kinds.some((other) => other.id === kind.id || other.cases[0] === cases[0] && other.cases[1] === cases[1])) kinds.push(kind);
  }
  // Round LM-C133: with the steps only these go through, which need no sentence of their own then.
  const theirs = new Set(kinds.flatMap(({ steps = [] }) => steps)), inOrder = (x: number, y: number) => { const path = compared.paths.find(({ steps }) => steps.includes(x) && steps.includes(y)); return path ? path.steps.indexOf(x) - path.steps.indexOf(y) : 0; };
  const beforeKinds = out.length, widestKind = Math.max(0, ...kinds.map(({ cases, of }) => Math.abs(cases[0] / of[0] - cases[1] / of[1])));
  for (const kind of kinds) {
    const { cases, of, steps = [] } = kind;
    const all = steps.filter((step) => !isGiven(options.given, step)).sort(inOrder), more = all.length > TOGETHER ? all.length - TOGETHER + 1 : 0, named = (more ? all.slice(0, TOGETHER - 1) : all).map((step) => `“${names[step]}”`);
    const these = named.length ? ` It is these that go through ${more ? `${named.join(", ")} and ${more} more steps` : named.join(", ").replace(/, (“[^“]*”)$/, " and $1")}.` : "";
    out.push(about([{ b: share(cases[0], of[0]) }, " of them are cases with ", { b: kindWords(kind) }, `, ${share(cases[1], of[1])} of ${others}.${these}`], cases, of, `with ${kindWords(kind)}`, hasValue(kind.id, kind.value, kind.none === true)));
  }
  // Round LM-C136: and in whose hands they are.
  // Round LM-C176: of the bookings kept for their source “Booking.com”, "Booking.com does “Booking created” in 100% of them" is the filter over again.
  const pickedBy = [...keptBy, ...group.map(({ words }) => words)].join(" ").toLowerCase();
  // Round LM-C268: nor is what one of them does in every case the filters keep ("Press 2 does “Printing” in 100% of them" of
  // the cases kept from a finding about Press 2, whose filter lists cases and names no press).
  const handPicked = ({ who, cases, of }: HandShare) => pickedBy.includes(`“${who.toLowerCase()}”`) || keptBy.length > 0 && cases[0] === of[0];
  out.push(...whoDidParts(compared.hands.filter((hand) => !handPicked(hand)), [a.cases, b.cases], names, others, share, kinds.map(({ cases }) => cases), compared.times.filter((time) => time.notable && time.perCase[0] > time.perCase[1]).map(({ to }) => to)).map(({ text, hand: { who, step, cases, of } }) => about(text, cases, of, `with “${names[step]}” by ${who}`, doneBy(step, who))));
  // What (nearly) as many of both do is one thing: whoever goes through "Reopened" does "Closed" more than once (round
  // LM-C106), and where "Documents requested" stands, "Documents checked" does too (round LM-C113).
  const alike = (x: Pair<number>, y: Pair<number>) => x.every((count, side) => Math.abs(count - y[side]) <= 0.05 * Math.max(count, y[side]) + 1);
  const told: StepShare[][] = [];
  // Round LM-C121: what comes of them, before what they do on the way there.
  // Round LM-C180: nor "0% of those that are over end with “Paid out”" of the cases kept for ending with “Offer expired”.
  const echoes = (cases: Pair<number>, of: Pair<number>) => byStep && (cases[0] === 0 || cases[0] === of[0]);
  const onTheWay = new Set(far?.steps), ended = beyond.length || far ? [] : toldEnds(compared.ends, options.given).filter(({ step, cases }) => !echoes(cases, compared.ends.over) && (!behind || step !== behind.step && !compared.steps.some((share) => share.step === step && share.byEnds))), { over, running } = compared.ends, endsTold = ended.length > 0 || behind !== undefined;
  for (const { step, cases } of ended) out.push(about([
    { b: share(cases[0], over[0]) }, ` of ${running[0] + running[1] ? "those that are over" : "them"} end with `, { b: `“${names[step]}”` }, `, ${share(cases[1], over[1])} of ${others}.`,
  ], cases, over, `that end with “${names[step]}”`, endsAt(step)));
  const throughAll = (from: number) => compared.steps.some(({ step, cases }) => step === from && cases[0] >= NEARLY_ALL * a.cases && cases[1] >= NEARLY_ALL * b.cases);
  // Every case that goes through the step ends with it, or with the one right after: said already.
  const endSaid = (step: StepShare) => ended.some((end) => { const own = compared.steps.find((item) => item.step === end.step); return own && (own === step || alike(own.cases, step.cases)) && alike(own.cases, end.cases); });
  const never = (cases: Pair<number>, of: Pair<number>) => echoes(cases, of) || byEnd === true && (cases[0] <= 0.01 * of[0] || cases[1] <= 0.01 * of[1] || cases[0] >= 0.99 * of[0]);
  // Round LM-C150: whoever does not go through "Transfer in" goes through "Check-in": the other side of what was said.
  const instead = compared.steps.filter(({ step }) => theirs.has(step)).map(({ cases }): Pair<number> => [a.cases - cases[0], b.cases - cases[1]]);
  // Round LM-C177: of those admitted the ones who do not end with "Enrolled" decline: the other way on from there, told below.
  const otherWay = ({ step, cases }: StepShare) => ended.some((end) => end.step !== step && compared.steps.some((gate) => gate.step !== step && gate.step !== end.step && !throughAll(gate.step) && alike(gate.cases, [cases[0] + end.cases[0], cases[1] + end.cases[1]])
    && compared.next.some(({ from, to, notable }) => notable && from === gate.step && (to === step || to === end.step))));
  /** Whether nearly all of both sides that come to one step go on to the other, and hardly anyone comes there another way. */
  const leadsTo = (from: StepShare, to: StepShare) => from.cases.every((count, side) => count > 0 && to.cases[side] <= count && to.cases[side] >= 0.8 * count) 
    && compared.times.some((time) => time.from === from.step && time.to === to.step) && compared.next.every((way) => way.from !== from.step || way.to !== to.step || way.cases.every((count, side) => count >= 0.8 * way.of[side]));
  for (const step of compared.steps) {
    if (!step.notable || nothingMore(step.step) || otherWay(step) || isGiven(options.given, step.step) || theirs.has(step.step) || onTheWay.has(step.step) || instead.some((rest) => alike(rest, step.cases)) || endsTold && step.byEnds || behind?.step === step.step || endSaid(step) || never(step.cases, [a.cases, b.cases])) continue;
    // Round LM-C219: nor are "89% go through “CAPA completed”, 15%" and "89% go through “CAPA assigned”, 18%" two things, where a few of those assigned still run.
    const same = told.find(([first]) => alike(first.cases, step.cases)) ?? told.find((steps) => steps.some((other) => leadsTo(other, step) || leadsTo(step, other)));
    if (same) same.push(step); else if (told.length < STEPS) told.push([step]);
  }
  // Round LM-C252: that all of them are handed on, and a quarter of the others, stood below four lines on who they are and in whose hands. It comes first where it parts them far more.
  const ahead: ComparisonText[][] = [];
  for (const all of told) {
    // Who goes through all of them: as many as through the one the fewest come to.
    const first = all.reduce((least, step) => step.cases[0] + step.cases[1] < least.cases[0] + least.cases[1] ? step : least), steps = [...all].sort((x, y) => inOrder(x.step, y.step)), more = steps.length > TOGETHER ? steps.length - TOGETHER + 1 : 0, named = more ? steps.slice(0, TOGETHER - 1) : steps;
    const line: ComparisonText[] = [{ b: share(first.cases[0], a.cases) }, ` of them go through `];
    named.forEach((step, index) => line.push(...(index ? [!more && index === named.length - 1 ? " and " : ", "] : []), { b: `“${names[step.step]}”` }));
    if (more) line.push(` and ${more} more steps`);
    const apart = Math.abs(first.cases[0] / a.cases - first.cases[1] / b.cases);
    (apart >= FAR_MORE && apart >= 2 * widestKind ? ahead : out).push(about([...line, `, ${share(first.cases[1], b.cases)} of ${others}.`], first.cases, [a.cases, b.cases], `that go through “${names[first.step]}”`, doesStep(first.step)));
  }
  out.splice(beforeKinds, 0, ...ahead);
  // Round LM-C177: whoever is not asked for more papers goes on to the check at once: the other side of what was said.
  const otherSide = ({ from, cases }: NextShare) => throughAll(from) && told.some(([first]) => alike(cases, [a.cases - first.cases[0], b.cases - first.cases[1]]));
  const marked = (step: number) => compared.steps.some((share) => share.step === step && share.byEnds);
  // Round LM-C111: and of those that come to a step, where they go on: a share of all cases also counts how many come so far.
  const ways = toldNext(byEnd || byStep ? compared.next.filter(({ cases, of }) => !never(cases, of)) : compared.next, options.given, WAYS)
    // Where nearly all come to the step, going on from it says what going through the next one said.
    .filter(({ from, to }) => !theirs.has(to) && !(onTheWay.has(from) && onTheWay.has(to)))
    .filter(({ to, cases, of }) => !told.some((steps) => [steps[0], ...steps.filter(({ step }) => step === to)].some((own) => steps.some(({ step }) => step === to) && alike(own.cases, cases)
      && of.every((come, side) => Math.abs(cases[side] / come - own.cases[side] / compared.groups[side].cases) <= 0.1))))
    // Round LM-C177: that more of them go on to "Check-in" is that fewer are cancelled.
    .filter((way) => !(endsTold && marked(way.to) && !marked(way.from)) && !otherSide(way))
    // As many of those that come to it as end there.
    .filter(({ to, cases, of }) => ![...ended, ...(behind ? [behind] : [])].some((end) => end.step === to && of.every((come, side) => Math.abs(cases[side] / come - end.cases[side] / over[side]) <= 0.1)));
  // Round LM-C177: nor from a step nearly all of both come to: that more of them go on to "Cancelled" is that more end with it.
  const endToo = (to: number) => behind?.step === to || ended.some(({ step }) => step === to);
  for (const { from, to, cases, of, straight } of ways.filter(({ from, to }) => !(endToo(to) && throughAll(from)))) out.push(about([
    { b: share(cases[0], of[0]) }, ` of those that come to “${names[from]}” go ${straight ? "straight " : ""}on to `, { b: `“${names[to]}”` }, `, ${share(cases[1], of[1])} of ${others}.`,
  ], cases, of, `that go on from “${names[from]}” to “${names[to]}”`, goesOn(from, to)));
  // Round LM-C114: what is asked for again is sent again, but for the few cases that end there: about as many of both, told once.
  const again: StepShare[][] = [], together = (x: Pair<number>, y: Pair<number>) => x.every((count, side) => Math.abs(count - y[side]) <= Math.max(0.15 * Math.max(count, y[side]), 0.01 * compared.groups[side].cases));
  // Round LM-C176: "0% of them do “In progress” more than once" of those that never come to it says nothing of its own.
  // Round LM-C214: nor where it is told how often each does it.
  const inRounds = new Set(numbers.flatMap(({ round = [] }) => round));
  for (const step of compared.steps.filter((step) => step.notableAgain && !nothingMore(step.step, true) && !isGiven(options.given, step.step) && step.cases[0] > 0 && !inRounds.has(step.step)).sort((x, y) => Math.abs(y.again[0] / a.cases - y.again[1] / b.cases) - Math.abs(x.again[0] / a.cases - x.again[1] / b.cases))) {
    const same = again.find(([first]) => together(first.again, step.again));
    if (same) { if (same.length < 2) same.push(step); }
    else if (again.length < 2 && !told.some(([{ cases }]) => alike(cases, step.again)) && !ways.some(({ cases }) => together(cases, step.again))) again.push([step]);
  }
  for (const steps of again) out.push(about([
    { b: share(steps[0].again[0], a.cases) }, ` of them do `, ...[...steps].sort((x, y) => inOrder(x.step, y.step)).flatMap(({ step }, place): ComparisonText[] => [...(place ? [" and "] : []), { b: `“${names[step]}”` }]), ` more than once, ${share(steps[0].again[1], b.cases)} of ${others}.`,
  ], steps[0].again, [a.cases, b.cases], `that do “${names[steps[0].step]}” more than once`, doesStep(steps[0].step, 2)));
  // Round LM-C252: nor of cases that mostly still run: they have not come to the steps the others went through.
  if (!open && !bySteps && !compared.after?.length && !told.length && !theirs.size && !again.length && !inRounds.size && !ways.length && !endsTold && !byEnd && !(byStep && compared.steps.some((step) => step.notable && echoes(step.cases, [a.cases, b.cases])))) out.push([otherOrder(compared.paths)
    ? `They go through the same steps about as often, but not in the same order.` : compared.alikeSteps ? `Among cases of as many steps they go through the same ones about as often as ${others}.` : `They go through the same steps about as often as ${others}.`]);
  // "over 99%" and "under 1%" begin a sentence like any other word.
  return out.map((text) => { const [run, ...rest] = text, cases = those.get(text); return { text: [typeof run === "string" ? upper(run) : { b: upper(run.b) }, ...rest], ...(cases ? { cases } : {}) }; });
}

/** Numbers told in a sentence at most, and of those that only say what kind of cases they are (an order's weight). */
const NUMBERS = 2, GIVEN_NUMBERS = 1;
/** Round LM-C201: the numbers that differ, but for the amount told already and those the cases were kept by. */
function numbersTold({ numbers = [], amount }: Comparison, keptBy: readonly string[]): NumberBeside[] {
  const apart = numbers.filter(({ name, notable }) => notable && !(amount?.apart && amount.label === name) && !keptBy.some((text) => text.includes(name) || keepsRange(text, name)));
  const results = apart.filter(({ result }) => result);
  return [...results, ...(amount?.apart ? [] : apart.filter(({ result }) => !result).slice(0, GIVEN_NUMBERS))].slice(0, NUMBERS);
}

/** Steps told at which the cases of one leave off more often. */
const LEFT_AT = 2;
/** Round LM-C165: "42% of cases with Device “Phone” get to “Account opened”, 59% of the other cases. 29% of those that come to “Email confirmed” leave off there, 9% of the other cases." */
function farLines(far: ComparedFar, names: readonly string[], first: string, others: string, duration: (seconds: number) => string, leaves: (text: ComparisonText[], at: number) => void): ComparisonText[][] {
  const { steps, groups: [a, b], apart, typical } = far, end = steps.length - 1, name = (at: number) => `“${names[steps[at]]}”`, came = [a, b].map((own) => shareText(own.came[end], own.of[end])), out: ComparisonText[][] = [];
  const at = farGaps(a, b, apart).slice(0, LEFT_AT);
  out.push(apart.came[end] ? [`${first}: `, { b: came[0] }, " get to ", { b: name(end) }, `, ${came[1]} of ${others}.`]
    : far.asManySteps ? [`${first}: ${came[0]} get to ${name(end)}, ${came[1]} of ${others}, but `, { b: "so do cases of as many steps" }, "."]
    : [`${first} get to ${name(end)} about as often as ${others}: ${came[0] === came[1] ? came[0] : `${came[0]} and ${came[1]}`}.`]);
  for (const step of at) { const line: ComparisonText[] = [{ b: shareText(a.left[step], a.past[step]) }, " of those that come to ", { b: name(step) }, ` leave off there, ${shareText(b.left[step], b.past[step])} of ${others}.`]; leaves(line, step); out.push(line); }
  if (typical[0] > 0 || typical[1] > 0) out.push(far.durationsApart ? ["Those that get to the end typically take ", { b: duration(typical[0]) }, `, ${duration(typical[1])} with ${others}.`]
    : [`Those that get to the end take about as long: typically ${duration(typical[0]) === duration(typical[1]) ? duration(typical[0]) : `${duration(typical[0])} and ${duration(typical[1])}`}.`]);
  return out;
}

/** Ends told in a sentence at most. */
const ENDS = 2;

/** Round LM-C121: the ends the first group comes to more often, else the one it comes to less often; not the step it was picked by, nor what all of one and none of the other do. */
function toldEnds({ steps, over }: CaseEnds, given: Given): CaseEnds["steps"] {
  const gap = ({ cases }: CaseEnds["steps"][number]) => cases[0] / over[0] - cases[1] / over[1];
  const apart = steps.filter((end) => end.notable && Math.abs(gap(end)) < 1);
  if (steps.some(({ step }) => isGiven(given, step))) return [];
  const more = apart.filter((end) => gap(end) > 0);
  return more.length ? more.slice(0, ENDS) : apart.slice(0, 1);
}

/** Rules told in a sentence at most. */
const RULES = 3;
export const brokenShare = ({ met, missed }: TargetCount): number => met + missed ? missed / (met + missed) : NaN;

/** Round LM-C110: the rules one of two groups breaks more often; else that they break them alike. All of the one and none of the other is what they were picked by. */
function ruleLines(rules: readonly RuleShare[], others: string, breaks: (text: ComparisonText[], item: RuleShare) => ComparisonText[]): ComparisonText[][] {
  const gap = ({ kept: [a, b] }: RuleShare) => brokenShare(a) - brokenShare(b), broken = rules.filter(({ kept: [a, b] }) => a.missed + b.missed > 0);
  const apart = broken.filter((item) => item.notable && Math.abs(gap(item)) < 1).sort((x, y) => Math.abs(gap(y)) - Math.abs(gap(x))).slice(0, RULES);
  const of = ({ met, missed }: TargetCount) => smallShare(missed, met + missed);
  if (apart.length) return apart.map((item) => { const { rule, kept: [a, b] } = item; return breaks([{ b: a.missed ? of(a) : "None" }, ` of them ${a.missed && a.met + a.missed === 1 ? "breaks" : "break"} the rule ${ruleWords(rule)}, ${b.missed ? of(b) : "none"} of ${others}.`], item); });
  return broken.length && !broken.some(({ notable }) => notable) ? [[`They break the ${rules.length === 1 ? "rule" : "rules"} about as often as ${others}.`]] : [];
}

/** What a group is worth, a row each: in all, a typical case, an average one. */
export const amountRows = (label: string): [string, (figures: AmountFigures) => number][] => [[`${label}, total`, (f) => f.total], [`${label}, typical case`, (f) => f.median], [`${label}, average case`, (f) => f.mean]];

/** Round LM-C198: the same as a page and the report write them: "Weight, total", "17,508 kg"; both groups with cents or both without. */
export const amountLines = ({ label, groups }: NonNullable<Comparison["amount"]>): [string, string, string][] => {
  const { name, say } = namedWithUnit(label), text = amountTextOf(label);
  // Round LM-C200: whole things (tablets, defects) come to "1.5 a case" on average, not to "1.48".
  const whole = amountKind(label) !== 2 && groups.every(({ total, median }) => Number.isInteger(total) && Number.isInteger(2 * median)), round = (value: number) => whole ? Math.round(value * 10) / 10 : value;
  const apart = (figures: number[]) => { const rounded = figures.map(round); return rounded[0] === rounded[1] ? figures : rounded; };
  return amountRows(name).map(([head, of]) => [head, ...besideEachOther(apart(groups.map(of))).map((value) => say(text(value)))] as [string, string, string]);
};

/** The comparison as sheets: figures, times, steps and paths, every row. */
export function comparisonTables(compared: Comparison, group: Pair<GroupName>, working = false): SheetTable[] {
  const [a, b] = compared.groups, { names } = compared, unit = working ? "working hours" : "hours";
  // Two groups of one name (a value of two columns) still head columns of their own.
  const [first, second] = group[0].short === group[1].short ? [group[0].short, `${group[1].short} (2)`] : [group[0].short, group[1].short];
  // Round LM-C293: "Share, the others", not "Share, The others"; a town "The Hague" keeps its name.
  const [one, two] = [first, second].map((name, at) => group[at].words.startsWith("the ") ? name.replace(/^(?:The|Left) /, (word) => word.toLowerCase()) : name);
  const open = mostlyOpen(compared), soFar = open ? " so far" : "";
  const lines: (SheetColumnKind | undefined)[] = [], as = <Row,>(kind: SheetColumnKind | undefined, row: Row): Row => { lines.push(kind); return row; };
  const row = (label: string, of: (figures: GroupFigures) => number | null) => as(label.endsWith(`(${unit})`) ? "hours" : label === "Steps per case" ? undefined : "count", [label, of(a), of(b)]);
  const written = <Row,>(rows: Row[], kind: SheetColumnKind | undefined): Row[] => rows.map((own) => as(kind, own));
  return [
    { name: "Comparison", lines, columns: [{ header: "" }, { header: first, kind: "number" }, { header: second, kind: "number" }], rows: [
      ...(compared.all ? [as("count", ["Cases", ...compared.all])] : []), row(compared.all ? HELD_BESIDE : "Cases", (f) => f.cases), row("Steps per case", (f) => f.steps),
      row(`Typical duration${soFar} (${unit})`, (f) => hours(f.median)), row(`Average duration${soFar} (${unit})`, (f) => hours(f.mean)),
      ...(open ? [as("count", ["Probably still running", ...compared.ends.running])] : [row(`Nine in ten finish within (${unit})`, (f) => hours(f.p90))]), row(`Longest case${soFar} (${unit})`, (f) => hours(f.max)),
      ...(compared.far ? [as("count", [`Cases that get to “${names[compared.far.steps[compared.far.steps.length - 1]]}”`, ...compared.far.groups.map(({ came }) => came[came.length - 1])]), as("hours", [`Typical duration of those that get to the end (${unit})`, ...compared.far.typical.map(hours)])] : []),
      row("Cases doing a step more than once", (f) => f.repeating), row("Different paths", (f) => f.paths),
      ...compared.targets.flatMap(({ target, kept }) => written([[targetHead(target), kept[0].met, kept[1].met], [targetLateHead(target), kept[0].missed, kept[1].missed]], "count")),
      ...(compared.amount ? written(amountRows(compared.amount.label).map(([label, of]) => [label, ...compared.amount!.groups.map((figures) => amountCell(of(figures)))]), undefined) : []),
    ] },
    ...(compared.far ? [{ name: "How far they get", columns: [{ header: "Step" }, ...[one, two].flatMap((name) => [{ header: `Get there, ${name}`, kind: "count" as const }, { header: `Share of all, ${name}`, kind: "percent" as const }, { header: `Leave off there, ${name}`, kind: "count" as const }, { header: `Of those that come to it, ${name}`, kind: "percent" as const }]), { header: "Leave off beyond chance" }],
      rows: compared.far.steps.map((step, at) => [names[step], ...compared.far!.groups.flatMap(({ of, came, past, left }) => [came[at], came[at] / Math.max(1, of[at]), left[at], left[at] / Math.max(1, past[at])]), compared.far!.apart.left[at] ? "yes" : "no"]) }] : []),
    ...(compared.phases ? [{ name: "Phases", columns: [{ header: "Phase" }, ...(open ? [] : [{ header: `Average case, ${one} (${unit})`, kind: "hours" as const }, { header: `Average case, ${two} (${unit})`, kind: "hours" as const }, { header: `Difference (${unit})`, kind: "hours" as const }, { header: "Beyond chance" }]),
      { header: `Typical, ${one} (${unit})`, kind: "hours" as const }, { header: `Typical, ${two} (${unit})`, kind: "hours" as const }, { header: `Cases, ${one}`, kind: "count" as const }, { header: `Cases, ${two}`, kind: "count" as const }, { header: `Came back, ${one}`, kind: "count" as const }, { header: `Came back, ${two}`, kind: "count" as const }],
      rows: compared.phases.map(({ name, perCase, median, cases, again, notable }) => [name, ...(open ? [] : [hours(perCase[0]), hours(perCase[1]), hours(perCase[0] - perCase[1]), notable ? "yes" : "no"]), ...median.map((own) => Number.isNaN(own) ? null : hours(own)), ...cases, ...again]) }] : []),
    { name: "Where the time goes", columns: [{ header: "From" }, { header: "To" },
      ...(open ? [] : [{ header: `Average case, ${one} (${unit})`, kind: "hours" as const }, { header: `Average case, ${two} (${unit})`, kind: "hours" as const }, { header: `Difference (${unit})`, kind: "hours" as const }, { header: "Beyond chance" }]),
      { header: `Typical, ${one} (${unit})`, kind: "hours" }, { header: `Typical, ${two} (${unit})`, kind: "hours" }, { header: `Times, ${one}`, kind: "count" }, { header: `Times, ${two}`, kind: "count" }],
      rows: compared.times.map((time) => [time.from === null ? "(the step itself)" : names[time.from], names[time.to], ...(open ? [] : [hours(time.perCase[0]), hours(time.perCase[1]), hours(time.perCase[0] - time.perCase[1]), time.notable ? "yes" : "no"]),
        hours(time.median[0]), hours(time.median[1]), time.times[0], time.times[1]]) },
    ...(compared.slow ? [{ name: "Slowest cases compared", columns: [{ header: "What made them slow" }, ...[one, two].flatMap((name) => [{ header: `Slow cases, ${name}`, kind: "count" as const }, { header: `Share of the slow ones, ${name}`, kind: "percent" as const }]), { header: "Beyond chance" }],
      rows: compared.slow.rows.map(({ words, cases, notable }) => [words, ...cases.flatMap((own, side) => [own, own / compared.slow!.slow[side]]), notable ? "yes" : "no"]) }] : []),
    ...(compared.ownSteps ? [ownStepsTable([{ of: [group[0].short], found: compared.ownSteps }], ["Cases"], names, unit)] : []),
    ...(compared.numbers?.length ? [{ name: "Numbers", columns: [{ header: "Number" }, { header: "Compared" }, ...[one, two].flatMap((name) => [{ header: `Cases with one, ${name}`, kind: "count" as const }, { header: `Typical, ${name}` }]), { header: "Beyond chance" }],
      rows: compared.numbers.map(({ name, per, mean, cases, figures, notable }) => [numberInSheet({ name, per }), mean ? "average" : "median", ...cases.flatMap((own, side) => [own, Number(figures[side].toPrecision(6))]), notable ? "yes" : "no"]) }] : []),
    ...(compared.byLog ? [valueByLogTable(compared.byLog.found, compared.byLog.logs, unit)] : []),
    ...(compared.kinds.length ? [{ name: "Kinds of cases", columns: [{ header: "Column" }, { header: "Value" }, { header: `Cases, ${one}`, kind: "count" as const }, { header: `Cases, ${two}`, kind: "count" as const }, { header: `Share, ${one}`, kind: "percent" as const }, { header: `Share, ${two}`, kind: "percent" as const }, { header: "Beyond chance" }],
      rows: compared.kinds.map(({ label, value, cases, of, notable }) => [label, value, cases[0], cases[1], cases[0] / of[0], cases[1] / of[1], notable ? "yes" : "no"]) }] : []),
    ...(compared.hands.length ? [{ name: "Who does the steps", columns: [{ header: "Step" }, { header: "Who" }, ...[one, two].flatMap((name) => [{ header: `Cases with the step, ${name}`, kind: "count" as const }, { header: `Done by them, ${name}`, kind: "count" as const }, { header: `Share, ${name}`, kind: "percent" as const }]), { header: "Beyond chance" }],
      rows: compared.hands.map(({ step, who, cases, of, notable }) => [names[step], who, of[0], cases[0], cases[0] / of[0], of[1], cases[1], cases[1] / of[1], notable ? "yes" : "no"]) }] : []),
    ...(compared.rules.length ? [{ name: "Rules compared", columns: [{ header: "Rule" }, ...[one, two].flatMap((name) => [{ header: `Cases it is for, ${name}`, kind: "count" as const }, { header: `Broken, ${name}`, kind: "count" as const }, { header: `Share broken, ${name}`, kind: "percent" as const }]), { header: "Beyond chance" }],
      rows: compared.rules.map(({ rule, kept, notable }) => [ruleWords(rule), ...kept.flatMap((own) => [own.met + own.missed, own.missed, brokenShare(own)]), notable ? "yes" : "no"]) }] : []),
    ...(compared.ends.steps.length > 1 ? [{ name: "How they end", columns: [{ header: "Ends with" }, ...[one, two].flatMap((name) => [{ header: `Cases, ${name}`, kind: "count" as const }, { header: `Share of those over, ${name}`, kind: "percent" as const }]), { header: "Beyond chance" }],
      rows: [...compared.ends.steps.map(({ step, cases, notable }) => [names[step], ...cases.flatMap((own, side) => [own, own / Math.max(1, compared.ends.over[side])]), notable ? "yes" : "no"]),
        ...(compared.ends.running[0] + compared.ends.running[1] ? [["(probably still running)", compared.ends.running[0], null, compared.ends.running[1], null, ""]] : [])] }] : []),
    { name: "Steps taken", columns: [{ header: "Step" }, { header: `Cases, ${one}`, kind: "count" }, { header: `Cases, ${two}`, kind: "count" }, { header: `Share, ${one}`, kind: "percent" }, { header: `Share, ${two}`, kind: "percent" },
      { header: "Beyond chance" }, { header: `More than once, ${one}`, kind: "percent" }, { header: `More than once, ${two}`, kind: "percent" }],
      rows: compared.steps.map((step) => [names[step.step], step.cases[0], step.cases[1], step.cases[0] / a.cases, step.cases[1] / b.cases, step.notable || step.notableAgain ? "yes" : "no", step.again[0] / a.cases, step.again[1] / b.cases]) },
    ...(compared.next.length ? [{ name: "What comes next", columns: [{ header: "From" }, { header: "On to" }, ...[one, two].flatMap((name) => [{ header: `Cases that come to it, ${name}`, kind: "count" as const }, { header: `Go straight on to it, ${name}`, kind: "count" as const }, { header: `Share, ${name}`, kind: "percent" as const }]), { header: "Beyond chance" }],
      rows: compared.next.map(({ from, to, cases, of, notable }) => [names[from], names[to], of[0], cases[0], cases[0] / of[0], of[1], cases[1], cases[1] / of[1], notable ? "yes" : "no"]) }] : []),
    { name: "Common paths", columns: [{ header: "Path" }, { header: `Cases, ${one}`, kind: "count" }, { header: `Cases, ${two}`, kind: "count" }, { header: `Share, ${one}`, kind: "percent" }, { header: `Share, ${two}`, kind: "percent" }],
      rows: compared.paths.map((path) => [path.steps.map((step) => names[step]).join(" → "), path.cases[0], path.cases[1], path.cases[0] / a.cases, path.cases[1] / b.cases]) },
  ];
}
