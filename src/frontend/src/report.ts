// Round LM-C65: the main findings of a log as one document. The views each
// answer one question; whoever has to tell others what the log says copied
// figures, tables and a picture of the map out of six of them. The report
// gathers what those views show (the same functions compute it) as blocks
// that a page (report-html.ts) and a Word document (report-docx.ts) write.

import { isGiven, type Given } from "./given-steps";
import { WENT_WRONG } from "./verdict-words";
import { hardlyAny } from "./least-gap";
import { handsTogether, handSteps } from "./who-did";
import { cutName } from "./display-label";
import type { FarDates } from "./far-dates";
import { roughly } from "./amount-text";
import { againstWords, amountKind, amountText, amountTextOf, type AgainstPlan, type AmountFigures, type otherSide } from "./case-amounts";
import { targetCasesWords, targetDoes, targetGoal, targetHead, targetHolds, targetLimit, type CaseTarget, type TargetSetting, type TargetColumn, type TargetCount, type TargetValueRow } from "./case-target";
import { brokenSentences, earlySentence, ownApprovalSentence, ruleSentence, smallShare, type BrokenOverTime, type OftenBroken } from "./broken-rules";
import { brokenWords, ruleWords, type RuleResult } from "./case-rules";
import type { EarlyFinding } from "./rule-suggestions";
import { plainText } from "./log-parts";
import { readingCases, readingSentence, type Reading } from "./readings";
import { ANY_STEP, manyStepsTimes } from "./long-by-steps";
import { longTailCases, longTailSentence, type LongTail } from "./long-tails";
import { computeLayout } from "./layout";
import { pathDifference } from "./path-difference";
import { phaseFigures, phaseGraph, type Phase, type PhaseStays } from "./phases";
import { lateSentences, lateWithText, type LateWhy } from "./target-late";
import { doingHead } from "./group-doings";
import { heldCells, overviewSentences, targetSentence, type GroupOverview } from "./group-overview";
import { OWNER_KEY } from "./owner-key";
import { endsInShort, onlyTheseEndSo, slightInShort, strongInShort, toldOfEnds, endShare, type EndBoard } from "./how-they-end";
import { shopGoal, shopGoalSentence } from "./shop-goal";
import { shareOfCases, shareText } from "./share-words";
import { amountLines, comparisonSentences, durationFigures, HELD_BESIDE, eachTime, eachTimeWhy, timesEach, timeWords, type Comparison, type GroupName, type Pair } from "./compare";
import { FILTER_NAMES } from "./case-groups";
import { answersNote } from "./asked-after";
import type { DaysGroup } from "./days-group";
import { type HandsGroup, handsGroupWords, isHandsGroup } from "./hands-group";
import { groupsCovering, pathsOnce, stepRounds, type StepRun, stepRuns } from "./step-runs";
import type { AttributeValueRow, DurationStandOut, StepStandOut, WaitStandOut } from "./attribute-breakdown";
import { furtherWaitWords, waitWords } from "./attribute-breakdown";
import { ownStandOutSentence, timeLost, withoutOwnLonger, type OwnStandOut } from "./own-standouts";
import { whereLongerWords, type PlacedTimes } from "./where-longer";
import { allButOne, onlyTheirsCases, onlyTheirsSentence, type OnlyTheirs } from "./only-theirs";
import { againIds, casesAt, casesOfGroup, casesOfStep, casesWithIds, casesWithValue, type FoundCases } from "./finding-cases";
import { longerWaitText } from "./times-spared";
import { growingCasesWords, growingSentence, type GrowingWait } from "./growing-waits";
import { toldOnce } from "./one-story";
import { inStories, withoutSumOfTwo, type Story } from "./stories";
import { oneThing } from "./one-thing";
import { newStepCases, newStepsBesides, newStepSentence, type NewStep } from "./new-steps";
import { heldUpBeside, heldUpCases, heldUpSentence, withoutHeldOutcomes, type HeldUp } from "./held-up";
import { overdueCases, overdueSentence, type Overdue } from "./overdue";
import { leftOutOverdueText, type OverdueRows } from "./overdue-rows";
import { setDaysSentence, type SetDays } from "./set-days";
import { farAheadCases, farAheadSentence, type FarAhead } from "./far-ahead";
import { itsDaySentence, rhythmNote, shortBeforeCases, shortBeforeSentence, type ItsDay, type ShortBefore } from "./before-date";
import { goesWithCases, goesWithSentence, timeGoesSentence, type OneWay } from "./one-way";
import { onPlanCases, onPlanSentence, toldPlans, type OnPlan } from "./on-plan";
import { standstillCases, standstillSentence, withoutStandstillSpells, type Standstill } from "./standstills";
import { queueCasesWords, queueMostWords, queueSentence, type QueueFinding } from "./queue-waits";
import type { RepeatsOf } from "./repeats-by-kind";
import { resultsSentence, resultsWords, type ResultsBy } from "./results-by";
import { badResultCases, onlyRefused, resultKind, resultsByStep, stepResultsSentence, type StepResults } from "./step-results";
import { endsText, oneOwnerLog, type OwnerEnds } from "./owner-cases";
import { causeCasesWords, causeParts, causeSentence, combinedHead, saysLongerPartOf, saysPartOf, withoutLongerParts, withoutPairs, withoutWaitParts, type Cause, type CombinedCause } from "./combined-causes";
import { keepsOfKinds, kindWaysSentence, saidByWays, type KindWays } from "./kind-ways";
import { originWords, type ValueOrigins } from "./value-origins";
import { BY_WAITS, waitBehindWords, type WaitsBehind } from "./waits-behind";
import { fewCases, fewSentence, longerBesideFew, outcomesBesideFew, waitsBesideFew, type FewOfMany } from "./few-of-many";
import { lateCasesWords, lateOutcomeSentence, type LateOutcome } from "./late-outcomes";
import { extraStepCases, skippedStepSentence, type SkippedStep } from "./skipped-steps";
import { cameOutSentence, cameToNothing, saidAsStopped, saidOutcomeSentence, withoutNextOfCases, withoutNextOfPeople, type CameOut, type SaidOutcome } from "./said-outcomes";
import { ownDaysWords, slowHandsLines, slowOnlyThen, overlap, weekCasesWords, weekLines, weekSentence, type WeekFinding, windowWords } from "./week-times";
import { alwaysThere, forSomeOnly, furtherStep, comesWords, furtherValues, movedLimit, outcomeAmong, outcomeCounts, outcomeShares, outcomeDeed, rarelyApart, whereWords, type OutcomeStandOut } from "./outcomes";
import { otherNumbersWords } from "./numbers-in-order";
import { numberFigures, numberLine, numberRow, numberSentence, roundsDeed, type NumberStandOut } from "./numbers-by-value";
import { sameWords } from "./step-pace";
import { paceSentence, slowWorkers, slowWorkSentence, stepsTooWords, type StepDurationStandOut } from "./path-reasons";
import { cumulativeCoverage } from "./variant-insights";
import { endedOtherwiseWords, type EndedOtherwise } from "./ended-otherwise";
import { bookedPage, bookedSentence, bookedText, bookedTitle, budgetsTitle, GAPS_TITLE, measureTitle, sheetSentences, type Booked } from "./booked-hours";
import { budgetPart, dayName, gapWords } from "./time-sheets";
import { isMadeUp } from "./made-up-day";
import { NO_DATE } from "./csv-row-order";
import { clockDay, sentenceTime, type LogClock } from "./log-clock";
import type { FarCounts } from "./how-far";
import { casesLast, leaversNote, likelyEnd, measuresAnswers, mostStop, worstDropOff, type CaseEndings, type DropOff, type ReachedEnd, type StoppedCases } from "./open-cases";
import type { ResourceWork } from "./resource-work";
import { isWaitingStep, stepShareHeader } from "./waiting-steps";
import { largerJobsSentence, longestWaitedSentence, slowHandsParts, slowHandsSentences, workedSentence, type ResourceWaits, type SlowHands } from "./resource-waits";
import { casesTogether, type HandsCases } from "./hands-cases";
import { handsNextSentence, type HandsNext } from "./hands-next";
import type { StepDuration, StepWait } from "./step-durations";
import { endsWithPeriod, PERIOD_PART, waitingPeriodCases, waitingPeriodSentence, type WaitingPeriod } from "./waiting-period";
import { LAST_PART, lastOfSeveralCases, lastOfSeveralSentence, toldLast, type LastOfSeveral } from "./last-of-several";
import type { StepSpan } from "./step-spans";
import type { FlatCases } from "./flat-cases";
import type { SinceRow } from "./since-export";
import { handWords, systemSentences, withoutPersonSentence, type SystemWork } from "./system-work";
import type { StepStay } from "./step-stays";
import type { DurationBucket, DurationSummary, WaitingStep } from "./timing-overview";
import { mainSteps, type MainStepsPaths } from "./main-steps";
import type { MineraExport } from "./types";
import type { WorkOverTime } from "./work-over-time";
import { nextWords, turnsOf, type ComesNext } from "./work-list";
import { ALL_STAND, aheadWords, standingTotal, standingWords, stoodFor, type StepStanding, type TiedUp, type WorthOverTime } from "./case-worth";
import { filtersAfterCount } from "./condition-names";
import { changesInBrief, furtherTimes, limitMoves, passedShares, passedSpells, shareChanges, toldShares, wholeChangeSentence, type LogChanges, type PassedSpell } from "./log-changes";
import { partChangeSentence } from "./part-changes";
import { periodsBy, shareChangeSentence, type ShareChange } from "./share-changes";
import { valueChangeSentence, valueText, type ValueChange } from "./value-changes";
import { changePicture, endsPicture, mapPicture, periodsPicture, type ReportPicture } from "./report-pictures";
import { namedWithUnit } from "./unit-words";

import { afterWords, farSlowSentence, inAll, mostSlowWords, reasonWords, slowBesideIntro, slowIntro, slowSharedWords, type SlowCases, type SlowShared } from "./slow-where";
export { shareText };

/** A run of text; `b` in bold. */
export type ReportText = string | { b: string };
export interface ReportColumn { header: string; right?: boolean; }

export type ReportBlock =
  | { kind: "text"; text: ReportText[]; small?: boolean }
  | { kind: "subheading"; text: string }
  | { kind: "list"; items: ReportText[][] }
  | { kind: "figures"; items: { value: string; label: string }[] }
  | { kind: "table"; columns: ReportColumn[]; rows: string[][] }
  | ({ kind: "picture" } & ReportPicture);

export type ReportSectionId = "summary" | "processes" | "unusual" | "map" | "variants" | "usual" | "durations" | "waits" | "rules" | "work" | "differences" | "groups" | "ends" | "comparison" | "tables" | "steps" | "resources";

export interface ReportSection { id: ReportSectionId; title: string; blocks: ReportBlock[]; /** Round LM-C272: only if it is asked for: a time sheet's paths and waits. */ asked?: true; }

export interface Report {
  title: string;
  /** Under the title: the log, its time frame, the filters. */
  about: ReportText[][];
  notes: string;
  sections: ReportSection[];
}

export const REPORT_SECTIONS: readonly { id: ReportSectionId; title: string }[] = [
  { id: "summary", title: "In short" },
  { id: "processes", title: "In one process alone" },
  { id: "unusual", title: "Beside the earlier export" },
  { id: "map", title: "Process map" },
  { id: "variants", title: "Most common paths" },
  { id: "usual", title: "Cases that go another way" },
  { id: "durations", title: "How long cases take" },
  { id: "waits", title: "Where the time goes" },
  { id: "rules", title: "Rules cases should keep" },
  { id: "ends", title: "How cases end" },
  { id: "differences", title: "What cases differ by" },
  { id: "groups", title: "Groups of similar cases" },
  { id: "comparison", title: "Groups of cases compared" },
  { id: "tables", title: "Your own tables" },
  { id: "work", title: "Work over time" },
  { id: "steps", title: "Steps" },
  { id: "resources", title: "Who does the work" },
];

/** What the views worked out; the parts a log has nothing for are null or empty. */
export interface ReportFindings {
  data: MineraExport;
  clock: LogClock;
  dateOnly: boolean;
  /** A duration as Timing says it (working hours when they are counted). */
  duration: (seconds: number) => string;
  /** "Mon-Fri 09:00-17:00" while durations count working hours only. */
  workingHours: string | null;
  /** The cases run from their first step's start (a start column), not from its end. */
  fromStarts: boolean;
  /** The first and last time (ms) of the cases shown. */
  span: readonly [number, number] | null;
  /** The filters in words, and the cases of the log as opened, when they leave some of it out. */
  filters: readonly string[];
  allCases: number | null;
  summary: DurationSummary | null;
  /** Round LM-C166: the same of the cases that get to the end, where many leave off on the way. */
  reached?: ReachedEnd | null;
  buckets: readonly DurationBucket[];
  /** Cases with a step more than once, and the step most of them repeat. */
  repeats: { cases: number; step: string; stepCases: number; /** Round LM-C253: a step has a row for its start and one for its end, and rows cannot be counted for steps. */ twoRows?: true; /** Round LM-C252: whose cases (nearly) all of those are. */ by?: RepeatsOf | null } | null;
  /** Round LM-C315: with whom or what more of the results are bad, in a log of nothing but results. */
  results?: readonly ResultsBy[];
  /** Round LM-C316: how often each step comes out well, where a column beside it says so. */
  stepResults?: StepResults | null;
  stepDurations: readonly StepDuration[];
  stays: readonly StepStay[] | null;
  waits: readonly (WaitingStep | StepWait)[];
  /** Round LM-C212: the waits for the customer's answer once a case is done, which `waits` leaves out. */
  answers?: readonly (WaitingStep | StepWait)[];
  /** Round SV: the steps that wait for the last of several others. */
  lasts?: readonly LastOfSeveral[];
  /** Round SY: set times that must go by before a step. */
  setTimes?: readonly WaitingPeriod[];
  /** Round LM-C108: steps that wait for each other while others go on. */
  spans?: readonly StepSpan[];
  endings: CaseEndings | null;
  /** Round LM-C118: the steps marked as an end of the process. */
  endMarks?: readonly string[];
  longer: readonly DurationStandOut[];
  byStep: readonly StepStandOut[];
  waitingLonger: readonly WaitStandOut[];
  /** Round LM-C77: on a log with step starts, the values with which steps themselves take longer or shorter. */
  stepsLonger?: readonly StepDurationStandOut[];
  /** Round QF: the values at whose own steps it takes longer or shorter, whichever steps they are (own-standouts.ts), and whether the log knows when steps start. */
  atOwnSteps?: readonly OwnStandOut[];
  started?: boolean;
  /** Round LM-C200: the values whose cases or steps carry higher or lower numbers (waste, a rating, costs). */
  numbers?: readonly NumberStandOut[];
  /** Round SA: what a few of many customers or products make much of (few-of-many.ts). */
  few?: readonly FewOfMany[];
  /** Round LM-C117: the values whose cases go more or less often through a step, those they end with first. */
  outcomes?: readonly OutcomeStandOut[];
  /** Round OX: what a column says came of the cases with a value (said-outcomes.ts). */
  said?: readonly SaidOutcome[];
  /** Round OZ: how many cases have each value of that column. */
  cameOut?: CameOut | null;
  /** Round LM-C118: after how long a wait the cases go on otherwise. */
  /** Round LM-C161: what goes with a missing value, and with two things only together. */
  combined?: readonly CombinedCause[];
  lateOutcomes?: readonly LateOutcome[];
  /** Round LM-C249: what comes of the cases that leave a step out. */
  skippedSteps?: readonly SkippedStep[];
  /** Round LM-C127: at which hours, on which weekdays or in which days of the month cases wait longer or go another way. */
  weekTimes?: readonly WeekFinding[];
  /** Round LM-C157: the steps that keep cases waiting because many wait for them at once. */
  queues?: readonly QueueFinding[];
  /** Round LM-C158: the steps ever more cases wait for, as more come than get done. */
  growing?: readonly GrowingWait[];
  /** Round LM-C250: the steps nobody did for some time while cases waited (standstills.ts). */
  standstills?: readonly Standstill[];
  /** Round LM-C262: the steps that are new since some day (new-steps.ts). */
  newSteps?: readonly NewStep[];
  /** Events dated years away from all the others (`span` is the others'). */
  far?: FarDates | null;
  work: WorkOverTime | null;
  resourceWork: ReadonlyMap<string, ResourceWork> | null;
  /** Round LM-C270: the hours a column of the log has, by who did them and when. */
  booked?: Booked | null;
  /** Round LM-C169: how each one's cases end, in a log where one person has each case. */
  /** Round OP: whether each case stays with one person, by its cases. */
  oneOwner?: boolean;
  ownerEnds?: ReadonlyMap<string, OwnerEnds> | null;
  /** Round LM-C156: the cases in which somebody approved what they had done themselves, and where that is most of them. */
  ownApprovals?: { result: RuleResult; often: OftenBroken | null } | null;
  /** Round LM-C300: whose cases are left lying longer than hardly any others are (long-tails.ts). */
  longTails?: readonly LongTail[];
  /** Round LM-C301: what comes of readings that went over a limit on the way (readings.ts). */
  readings?: readonly Reading[];
  /** Round LM-C300: cases that went ahead before the approval came. */
  early?: (EarlyFinding & { often: OftenBroken | null }) | null;
  /** Round LM-C114: whom the finished cases wait for. */
  resourceWaits?: ResourceWaits | null;
  /** Round RB: the cases each of its findings is about (hands-cases.ts). */
  handsCases?: ReadonlyMap<SlowHands | HandsNext, HandsCases>;
  /** Round TH: the cases behind an outcome that is told of those that come to a step, by its `after`. */
  outcomeCases?: ReadonlyMap<object, Int32Array>;
  /** Round LM-C214: the teams that those are whom a step waits for longer. */
  handsGroups?: readonly HandsGroup[];
  /** Round LM-C255: the cases that wait longer because one person does the step on certain days only (days-group.ts). */
  daysGroups?: readonly DaysGroup[];
  map: ReportPicture | null;
  /** "24 of 116 paths, the busiest": what the map leaves off. */
  mapNote: string | null;
  bucketsPicture: ReportPicture | null;
  workPictures: readonly { title: string; picture: ReportPicture }[];
  workNote: ReportText[] | null;
  /** Round LM-C68: the targets cases are held to, how many keep them (LM-C69: and, where they differ by a column, for each value). */
  targets?: readonly { target: CaseTarget; kept: TargetCount; values: readonly TargetValueRow[]; lateness?: number; /** Round LM-C288: the places of those that missed it. */ late?: Int32Array;
    /** Round LM-C71: what the late cases have in common, and how early or late the cases are as a picture. */
    why?: LateWhy | null; bands?: ReportPicture | null;
    /** Round LM-C94: what the late cases are worth. */
    lateAmount?: AmountFigures }[];
  /** Round LM-C136: a deadline the log names for each case, which no target is set by yet: how many keep it, and the targets with it added. */
  /** Round LM-C268: the steps that come later than planned (on-plan.ts). */
  onPlan?: readonly OnPlan[];
  /** Round LM-C273: the cases overdue as the log ends. */
  overdue?: readonly Overdue[];
  /** Round LM-C298: rows left out for an empty time whose day has passed. */
  leftOut?: OverdueRows | null;
  /** Round LM-C274: the cases of one kind that are still at a step the others go on from, and the steps all cases take on a few set days. */
  heldUp?: readonly HeldUp[];
  setDays?: readonly SetDays[];
  /** Round LM-C275: where the time of a log goes whose cases are all one thing that lasts, and what goes with how far ahead cases began. */
  oneWay?: OneWay | null;
  /** Round LM-C326: the column whose values have steps of their own (kind-ways.ts), and what the values that make cases longer go with (value-origins.ts). */
  kindWays?: KindWays | null;
  /** Round SD: the steps only the cases with some values of a column go through. */
  onlyTheirs?: OnlyTheirs;
  origins?: ValueOrigins;
  /** Round SC: whose cases go on to a step more often only as they wait longer (waits-behind.ts). */
  waitsBehind?: WaitsBehind;
  farAhead?: readonly FarAhead[];
  /** Round LM-C282: the steps that wait for the day a case names, and what comes of a step done shortly before it. */
  itsDays?: readonly ItsDay[];
  shortBefore?: readonly ShortBefore[];
  ownDate?: { target: CaseTarget; kept: TargetCount; lateness: number; set: readonly TargetSetting[]; often?: LateWhy["often"]; late?: Int32Array } | null;
  /** Round LM-C94: what the cases are worth (`reading`: how a case's own is read where it changes), and all of the log's when they are a part of it. */
  amount?: { label: string; reading: string; figures: AmountFigures; all: AmountFigures | null; /** Round LM-C96: what went out beside what came in, and what is left. */ other?: ReturnType<typeof otherSide>; /** Round LM-C97: what was planned beside what it came to. */ plan?: AgainstPlan | null; /** Round LM-C202: "1.6% of the Quantity". */ share?: string | null; /** Round LM-C98: the case furthest from its plan. */ furthest?: { id: string; planned: number; actual: number } };
  /** Round LM-C95: the unfinished cases by the step they are at, and what waits where on an average day. */
  standing?: readonly StepStanding[];
  /** Round LM-C254: what usually comes next for them, and who does it. */
  comesNext?: ComesNext | null;
  /** Round LM-C236: how long cases are in each of the phases the steps were put into. */
  /** Round QQ: what made the slowest cases slow (slow-where.ts). */
  slowCases?: SlowCases | null;
  /** Round QR: and what the cases with each of its reasons share. */
  slowShared?: readonly (SlowShared | null)[];
  phases?: { stays: PhaseStays; phases: readonly Phase[]; ids: readonly string[] } | null;
  tied?: TiedUp | null;
  /** And what the cases of each period of `work` are worth. */
  worth?: WorthOverTime | null;
  /** Round LM-C109: the rules set, how many cases keep them, who breaks them most often and since when, and the latest that do. */
  rules?: readonly { result: RuleResult; often: OftenBroken | null; over: BrokenOverTime | null; latest: readonly { id: string; what: string; when: string }[] }[];
  /** Round LM-C112: what systems do and what is left to people, where the log has systems. */
  systems?: { work: SystemWork; named: readonly string[]; outsiders: readonly string[] } | null;
  /** Of the figures' list of cases: how each did against each target. */
  targetColumns?: readonly TargetColumn[];
  /** Round LM-C69: the periods the cases started in, when cases take longer or shorter from one of them on. */
  periods?: GroupOverview | null;
  /** Round LM-C102: the parts of the log whose cases take longer or shorter from some period on, while the others do not; LM-C103: the steps and targets taken or kept more or less often. */
  changes?: LogChanges;
  /** Round LM-C66: the filtered cases beside the rest, or the two groups picked on the Compare view. */
  comparison?: ReportComparison | null;
  /** Round LM-C67: or every group side by side, as the Compare view shows them. */
  overview?: { value: GroupOverview; label: string } | null;
  /** Round LM-C152: what became of the cases since the export before, where two are compared. */
  since?: { rows: readonly SinceRow[]; head: string; names: Pair<string>; day: string; table: Pick<FlatCases, "ids"> } | null;
  /** Round NF: while the rest is still worked out: the sections that are complete beside the first ones. */
  complete?: readonly ReportSectionId[];
}

export interface ReportComparison { compared: Comparison; names: Pair<GroupName>; given: Given; byDuration: boolean; byEnd?: boolean; /** Round QC: see begun-before.ts. */ begunBefore?: string; }

const ROWS = 10;
const count = (value: number) => value.toLocaleString("en-US");
/** "Half the cases finish within 3 days, nine in ten within 20 days", and of cases over on the day they began that they are. */
const withinWords = ({ median, p90 }: Pick<DurationSummary, "median" | "p90">, duration: (seconds: number) => string): ReportText[] => {
  const [half, nine] = [duration(median), duration(p90)], sameDay = (words: string) => words === "under a day";
  if (sameDay(nine)) return ["Nine in ten cases are over on the ", { b: "same day" }];
  return sameDay(half) ? ["Half the cases are over on the ", { b: "same day" }, `, nine in ten within ${nine}`] : ["Half the cases finish within ", { b: half }, `, nine in ten within ${nine}`];
};
const counted = (value: number, noun: string) => `${count(value)} ${noun}${value === 1 ? "" : "s"}`;
const upper = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

/** As a table's cell says it: "<1%". */
export const shareCell = (part: number, whole: number) => shareText(part, whole).replace("under ", "<").replace("over ", ">");

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
/** Round LM-C82: whether every event stands on the one made-up date of a table without times: no time frame is said then.
 * Round LM-C99: and so with the made-up day of a table that only says times of day. */
const madeUp = (span: readonly [number, number]) => span[0] === span[1] && span[0] === Date.parse(NO_DATE) || isMadeUp(span[0], span[1]);
/** "from 2 October 2010 to 23 January 2012"; with the times of day where the log is a day or two long. */
export function spanWords(clock: LogClock, span: readonly [number, number], dateOnly: boolean): string {
  if (span[1] - span[0] < 2 * 86_400_000 && !dateOnly) return `from ${sentenceTime(clock, span[0])} to ${sentenceTime(clock, span[1])}`;
  const day = (at: number) => { const [year, month, date] = clockDay(clock, at).split("-").map(Number); return `${date} ${MONTHS[month - 1]} ${year}`; };
  return day(span[0]) === day(span[1]) ? `on ${day(span[0])}` : `from ${day(span[0])} to ${day(span[1])}`;
}

/** Round LM-C65: "1 January 1900 (10 events), 31 December 9999 (75)": the days the far dates carry. */
export function farDaysText(far: FarDates): string {
  const listed = far.days.map(({ time, events }, index) => {
    const date = new Date(time);
    return `${date.getUTCDate()} ${MONTHS[date.getUTCMonth()]} ${String(date.getUTCFullYear()).padStart(4, "0")}${far.events > 1 && far.days.length > 1 ? ` (${count(events)}${index === 0 ? ` event${events === 1 ? "" : "s"}` : ""})` : ""}`;
  });
  const more = far.events - far.days.reduce((sum, day) => sum + day.events, 0);
  return listed.join(", ") + (more > 0 ? ` and ${count(more)} on other days` : "");
}

/** "typically 38 seconds, on average 3.1 days": the average too where a few long ones make it another figure. */
const typical = (f: ReportFindings, times: { median: number; mean: number }) =>
  `typically ${f.duration(times.median)}${times.mean >= 3 * times.median && times.mean > 60 ? `, on average ${f.duration(times.mean)}` : ""}`;

/** So many times the time between the steps the steps themselves take, for a log to be one of stays. */
const IN_STEPS = 5;

/** Of the values that go with longer or shorter cases, the one that matters to most of the log's time. */
export function mainDifference(items: readonly DurationStandOut[]): DurationStandOut | undefined {
  const weight = (item: DurationStandOut) => item.cases * Math.abs(item.median - item.othersMedian);
  const heaviest = (among: readonly DurationStandOut[]) => among.reduce<DurationStandOut | undefined>((best, item) => best && weight(best) >= weight(item) ? best : item, undefined);
  // Round OS: one in fourteen lots has priority 1 and takes 27 days instead of 75: nothing was said of it, as a third of the lots takes 63 days instead of 72 and weighs more.
  const most = heaviest(items);
  return most && apart(most) < NOTABLY_LONGER ? heaviest(items.filter((item) => apart(item) >= FAR_LONGER)) ?? most : most;
}

/** Round SF: how much of what cases took before they must take more or less for that to stand first of what changed. */
const FAR_CHANGED = 0.2;
/** Round TE: how many of a hundred cases must have gone through a step none of them does any more for that to come first of what changed. */
const STOPPED = 20;
/** Round TE: a set time that fewer than this part of the cases run into is left for the report. */
const SELDOM = 0.08;

const sameName = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

/** Of all the time the cases take, what the longer wait of those with a value must hold for the log to open with it; and how many times as long as the others' it is. */
const WAIT_LOST = 0.05, WAIT_LONGER = 1.5;
/** Round LM-C155: and where it is that many times as long, a smaller part: a site that takes three times as long as the others to look at returns held 4% of the time, and was not told. */
const FAR_LOST = 0.03, FAR_WAIT = 2.5;
/** Round OY: a value that many cases of a big log have, and few of all of them. */
/** Round PA: one restaurant of 240 as well, which takes twice as long to cook, but after whose orders are cancelled three times as often. */
const MANY_CASES = 500, ONE_OF_MANY = [0.003, 0.2] as const, ONE_WAITS = 2;
/** Round LM-C174: and where nothing holds that much and there is room: one district's flats waited four days for their contract and the others one, but only a third of the applicants come that far. */
const ROOM_LOST = 0.01;
/** Round PF: how many times as long as the others such cases wait for it to be told where there is room, and how many times as often something comes of them. */
const SLIGHT_LONGER = 2, HALF_AS_MANY = 1.5;
/** Round LM-C275: how far apart shares are at least that say more of cases that take less time than the time does. */
const SOONER_GAP = 0.15;
/** Round LM-C182: a sale's leasehold flats waited 70 days for their contracts and the others 41, 4% of the log's time: with two lines "In short" kept silent about it. */
const ROOM_WAIT = 0.03;
/** Round LM-C219: and of the time beside a wait that takes most of it: one engine takes 3.3 minutes to respond, the others 1.5, of calls that are mostly the time on the scene. */
const ROOM_BESIDE = 0.02;
/** Round LM-C151: the value whose cases lose most time by waiting longer at one place than the others, where that is much. */
export function longestHeld({ waitingLonger, summary }: Pick<ReportFindings, "waitingLonger" | "summary">, farLost = FAR_LOST, longLost = WAIT_LOST): WaitStandOut | undefined {
  // Round LM-C221: Spanish callers wait longer until they are answered or hang up: two places a call can go to, and one wait.
  const from = ({ direction, step, neighbour }: WaitStandOut) => direction === "before" ? neighbour : step, own = (item: WaitStandOut) => item.cases * (item.median - item.othersMedian);
  const lost = (item: WaitStandOut) => own(item) + (from(item) === null ? [] : item.further ?? []).filter((other) => from(other) === from(item) && own(other) > 0).reduce((sum, other) => sum + own(other), 0);
  const all = summary ? summary.mean * summary.count : 0;
  return waitingLonger.filter((item) => lost(item) >= (item.median >= FAR_WAIT * item.othersMedian ? farLost : longLost) * all && lost(item) > 0 && item.median >= WAIT_LONGER * item.othersMedian)
    .reduce<WaitStandOut | undefined>((best, item) => best && lost(best) >= lost(item) ? best : item, undefined);
}

/** Round LM-C223: whether two findings are of one wait, whichever of its two steps each is told at. */
function sameWaitOf(one: WaitStandOut, other: WaitStandOut): boolean {
  const [[from, to], [otherFrom, otherTo]] = [one, other].map(({ step, direction, neighbour }) => direction === "before" ? [neighbour, step] : [step, neighbour]);
  return from === otherFrom && to === otherTo;
}

/** The part of the cases' time one wait must take for the others to be held against what is left. */
const MOST_OF_ALL = 0.5;
/**
 * Round LM-C219: every ticket is closed three days after it is resolved, which is 75% of the time its cases take. That those of one queue
 * wait 6 hours to be assigned, the others 2.5, is little beside it, but much of what anybody can do something about.
 */
function besideTheLongest<F extends Pick<ReportFindings, "waitingLonger" | "summary" | "waits" | "data">>(f: F): F {
  const longest = f.waits.find(({ share }) => share >= MOST_OF_ALL && share < 1);
  if (!longest || !f.summary) return f;
  const stepOf = (name: string) => f.data.activities.findIndex((step) => step.name === name), from = stepOf(longest.from), to = stepOf(longest.to);
  const there = ({ step, direction, neighbour }: WaitStandOut) => direction === "before" ? step === to : step === from && (neighbour === null || neighbour === to);
  return { ...f, summary: { ...f.summary, mean: f.summary.mean * (1 - longest.share) }, waitingLonger: f.waitingLonger.filter((item) => !there(item)) };
}

/** Letters read from right to left (Hebrew, Arabic, Syriac, Thaana, N'Ko). */
const RIGHT_TO_LEFT = /[\u0590-\u08ff\ufb1d-\ufdff\ufe70-\ufeff]/;
/** Round LM-C147: the letters of a step's name in a line that has the path only by the way. */
const SHORT_NAME = 48;

/** A path in words, the steps between left out where it is long, a step several times in a row, or steps that go round together, said once; `brief`: names as long as sentences cut. */
export function pathWords(names: readonly string[], most = 12, brief = false): string {
  // Two Arabic names beside each other are one run read from the right, the arrow between them with it: the second step stood first. A mark after the arrow parts them.
  const arrow = names.some((name) => RIGHT_TO_LEFT.test(name)) ? " \u200e→\u200e " : " → ";
  const cut = (name: string) => brief ? cutName(name, SHORT_NAME) : name, same = (one: number, other: number) => names[one] === names[other];
  const said = ({ at, times }: StepRun) => times > 1 ? `${cut(names[at])} (${times}×)` : cut(names[at]);
  // Round LM-C214: "(Proof uploaded → Comments sent) 3×", not the two over and over until the rest is left out.
  const words = stepRounds(stepRuns(names.length, same), same).flatMap(({ runs, times }) => times > 1 ? [`(${runs.map(said).join(arrow)}) ${times}×`] : runs.map(said));
  if (words.length <= most) return words.join(arrow);
  const head = Math.ceil((most - 1) / 2), tail = most - 1 - head;
  return [...words.slice(0, head), `… ${words.length - head - tail} more …`, ...words.slice(-tail)].join(arrow);
}

/** Round RY: where the middle of a long path is left out, two of them read the same: "As 1, but with “Rework” → “Leak test” after “Leak test”". */
function pathCell(paths: readonly { activities: readonly number[]; count: number }[], place: number, name: (id: number) => string): string {
  const names = paths[place].activities.map(name), words = pathWords(names);
  return words === pathWords(names, Infinity) ? words : pathDifference(paths, place, name, (at) => String(at + 1))?.words ?? words;
}

/** "for “Result checked”" where the cases come to it from different steps, "from “Analysed” to “Result checked”" else. */
const waitFor = (item: WaitStandOut, names: readonly string[]) => item.neighbour === null && item.direction === "before" ? `for “${names[item.step]}”` : waitWords(item, names);

/** Round LM-C149: whether the steps (or waits) that hold the time all take about as long as each other: a table of them, or the first of them, says nothing. */
export function evenTimes(times: readonly { share: number; median: number }[]): { shortest: number; longest: number } | null {
  const held = times.filter(({ share }) => share >= 0.05), medians = held.map(({ median }) => median), shortest = Math.min(...medians), longest = Math.max(...medians);
  return held.length >= 3 && held.reduce((sum, { share }) => sum + share, 0) >= 0.85 && longest <= 1.25 * shortest ? { shortest, longest } : null;
}

/** Cases of the most common path once every round counts once, beside those that take one path to the letter, and of all, for it to be told. */
const FAR_MORE_ALIKE = 1.5, OFTEN_ALIKE = 0.1;
/** Round LM-C215: "11% take the most common path" of 2,200 quotes, a third of which differ in how often they were revised alone. */
function onceWords(data: MineraExport): string {
  const once = pathsOnce(data.variants), [first] = once?.groups ?? [];
  if (!once || !first || first.count < FAR_MORE_ALIKE * data.variants[0].count || first.count < OFTEN_ALIKE * data.trace_count) return "";
  const covering = groupsCovering(once, 0.8);
  return ` With every round of steps counted once, ${shareText(first.count, data.trace_count)} take the same path${covering > 1 && covering < once.groups.length ? `, and ${count(covering)} paths cover 80%` : ""}.`;
}

/** Round LM-C215: the same below the report's table of paths, with the path itself. */
function oncePathBlock(data: MineraExport): { kind: "text"; small: true; text: string[] }[] {
  const once = pathsOnce(data.variants);
  if (!once) return [];
  const [first] = once.groups;
  return [{ kind: "text", small: true, text: [`If steps that go round, or come several times in a row, count once, ${once.groups.length === 1 ? "one path is" : `${count(once.groups.length)} paths are`} left; ${shareText(first.count, data.trace_count)} of the cases go ${pathWords(first.activities.map((id) => data.activities[id]?.name ?? "?"))}.`] }];
}

/** The variants needed to cover `share` of the cases. */
export function variantsCovering(data: MineraExport, share: number): number {
  const at = cumulativeCoverage(data.variants, data.trace_count).findIndex((value) => value >= share - 1e-9);
  return at < 0 ? data.variants.length : at + 1;
}

const longerWord = (median: number, others: number) => median > others ? "longer" : "less time";
/** How many times as long the one half takes as the other. */
const apart = ({ median, othersMedian }: { median: number; othersMedian: number }) => Math.max(median, othersMedian) / Math.max(Math.min(1, Math.max(median, othersMedian) / 100) || 1, Math.min(median, othersMedian));

/** Where in the app a sentence of the summary has its figures; none: on the Event log itself. */
interface ToldAt { view: "log" | "timing" | "compare" | "dfg" | "rules" | "resources" | "conformance" | "behavior"; kind?: "news" | "held" | "end" | "path" | "wait" | "work" | "minor" | "slight" | "longer" | "plain" | "here" | "booked"; /** The heading it stands under there. */ part?: string; /** Round TF: somebody left, whose cases lay: of a few of very many it goes below as well. */ left?: true; /** Round LM-C273: it tells cases far apart, which a line of its kind before it is not to hide. */ strong?: boolean; /** Round LM-C322: it says which cases end otherwise than the rest, not how they all do. */ apart?: true; /** Round RO: it tells the usual path, which can be held against how it should go. */ way?: true; /** Round SF: that all cases take far longer or shorter since then: told before the other changes, however many lines there are. Round SS: that a group leaves out an approval meant for its cases: before whose cases take longer. */ most?: true; /** Round ST: that all but one kind of case go through a step is how the process is laid out, and stands below who leaves one out. */ laid?: true; }
const SLOW_PART = "Why the slowest cases take so long", OVERDUE_PART = "Overdue as the log ends", WEEK_PART = "When in the day, the week and the month", QUEUE_PART = "When many cases wait at once", GROWING_PART = "Where ever more cases wait", STANDSTILL_PART = "When a step stood still", NEW_PART = "Steps that are new", PLAN_PART = "Planned and real times", HELD_UP_PART = "Held up as the log ends", SET_DAYS_PART = "Steps on a few set days", ITS_DAY_PART = "Steps that wait for their day", RHYTHM_PART = "Steps that come on a rhythm";
const CHANGED: ToldAt = { view: "timing", kind: "news", part: "What changed" };
export interface SummaryItem { at: ToldAt | null; text: ReportText[]; /** Round LM-C136: the targets that hold the cases to it on every view, where they are not set yet. */ hold?: readonly TargetSetting[]; /** Round LM-C253: the cases it is about. */ cases?: FoundCases; /** Round TG: the days of a set time that can be left out with the step that ends them. */ period?: { step: string; before: string; days: number }; /** Round LM-C327: or the parts it names, each to be kept by itself. */ parts?: readonly { name: string; cases: FoundCases }[]; /** Round QN: the main steps of a log whose cases hardly share a path. */ steps?: Pick<MainStepsPaths, "steps" | "without">; /** Round RB: other values the same cases have ("Trade “Damp and mould”", which one contractor does all of), for no other line to tell of them again. */ also?: readonly string[]; /** Round SK: what the cases come to and whose they are, for what comes of it to stand below (stories.ts). */ story?: Story; /** Round TE: the step it says more or fewer of some cases come to. */ about?: number }

/** Round LM-C309: the part of the cases that must have waited between two steps for that to be where cases wait, up to three of them. */
const HARDLY_ANY_WAIT = 0.005;
/** Round RX: and the part of them below which it is said how few they are. */
const SELDOM_WAIT = 0.02;
/** Round RU: a wait is told as where cases spend most time from this part of it on, or where the slowest ones lost theirs there. */
const MOST_AT_ALL = 0.1;
/** Round RU: "The more steps a case has, the longer it takes: with 65 or more typically 11.2 days, those with 22 or fewer 1.9 days." */
const manyStepsSentence = (item: StepStandOut, duration: (seconds: number) => string): ReportText[] => {
  const [median, few] = manyStepsTimes(item.median, item.few!, duration);
  return [{ b: "The more steps a case has, the longer it takes" }, `: those with ${item.label} typically `, { b: median }, `${few}. ${ANY_STEP}`];
};
/** Round LM-C136: of all the cases' time, what must go by for somebody's being slower for it to be told among the first things. */
const HOLDS_UP = 0.02;
/** Round RB: or how many times as long as for the others is waited for them, where there is room. */
const TWICE_AS_LONG = 2;
/** Round LM-C146: and of all the time worked, what somebody's work must take beyond the others'. */
const WORK_LOST = 0.03;
/** Round LM-C141: how many times as long the cases with a value take as the others for the log to open with it. */
const FAR_LONGER = 1.5;
/** Round LM-C172: and for it to be told there where there is room. */
const NOTABLY_LONGER = 1.25;
/** Round LM-C185: the part of how much longer cases take that a wait makes up for it to be said with it, and the part of these cases that have it. */
const MOST_OF_IT = 0.6, MOST_OF_THEM = 0.8;
/** Round LM-C188: the part of the cases with a value that come to a step of theirs alone for it to be something that happens to them, and not how the process is laid out (up to MOST_OF_THEM). */
const SOME_OF_THEM = 0.1;
/** Round LM-C142: from this far apart on what comes of the cases with a value is told before the last of the news. */
const FAR_APART = 0.3;
/** Round LM-C304: the part of the cases that wait many times as long somewhere, for it to be told however little of all the time it is. */
const SHORT_WAIT_CASES = 0.05;
/** Round LM-C201: or so many times as often, and so far apart: that comes before what is only a figure of the log. */
const MANY_TIMES = 3, MANY_TIMES_GAP = 0.12, /** Round LM-C289: or, of ten times as often. */ TEN_TIMES_GAP = 0.07;
/** Round LM-C263: and of cases that came to nothing: 18% of the patients without a reminder do not come, 6% of the others. */
const NOTHING_TIMES = 2, NOTHING_GAP = 0.1;
/** Round LM-C274: so many cases held up at a step come first of all. */
const MANY_HELD = 20;
/** Round LM-C263: what comes of a step at some hours this much more often than at others stands among the first lines. */
const OFTEN_THEN = { times: 2, apart: 0.15 };
/** Round LM-C262: how far apart what parts after a further step must be to be told too. */
const FURTHER_GAP = 0.2;
/** So many times as long some wait at some hours as at the others, and as others do then, for it to be among the first things; the part of the cases that do, and of what a case takes. */
const NIGHTLY = 5, NIGHTLY_CASES = 0.03, NIGHTLY_WAIT = 0.1;
/** Round LM-C288: or so long (seconds): that emergencies wait 80 minutes for the vet at night and 12 by day is little beside the three weeks an insurer takes to pay. */
const HALF_AN_HOUR = 1800;
/** Round LM-C171: or so many times as often: that 34% of what goes out on a Friday afternoon leads to an incident, else 5%, stood below the most common path. */
const TIMES_APART = 4, APART = 0.2;
/** Round SE: "96% of the cases with Depot “Dresden” on “Picked up” go through “Departed depot”, 90% of the others" took a line from whose deliveries fail: where nearly all do on both sides, those that do not must differ. */
const NEARLY_ALL_DO = 0.85;
const nearlyAllDo = ({ held, cases, othersHeld, others }: Pick<NonNullable<CombinedCause["comes"]>, "held" | "cases" | "others" | "othersHeld">): boolean => {
  const [less, more] = [held / cases, othersHeld / others].sort((a, b) => a - b);
  return less >= NEARLY_ALL_DO && 1 - less < MANY_TIMES * (1 - more);
};
const farApart = ({ held, cases, others, othersHeld, alone }: Pick<NonNullable<CombinedCause["comes"]>, "held" | "cases" | "others" | "othersHeld" | "alone">): boolean => {
  const share = held / cases, beside = alone ? Math.max(...alone.map((side) => side.held / side.cases)) : othersHeld / others;
  return Math.abs(share - beside) >= FAR_APART || share - beside >= APART && share >= TIMES_APART * beside;
};

/** Round LM-C164: "1,173 of 2,400 cases (49%) get to “Account opened”; the others leave off on the way, most often at “Email confirmed”: 26% of those that come to it go no further." */
function howFarSentence({ finished, total, usual }: StoppedCases, along: readonly DropOff[], { activities, variants }: MineraExport): ReportText[] {
  const worst = worstDropOff(along);
  // Round LM-C317: "get to “Project Created”, “Checkout Error”" counted those an error stopped among those that got there.
  const wrong = new Set(usual.filter((name) => WENT_WRONG.test(name))), there = usual.filter((name) => !wrong.has(name));
  let failed = 0;
  if (wrong.size && there.length) for (const { activities: steps, count } of variants) if (wrong.has(activities[steps[steps.length - 1]]?.name)) failed += count;
  const apart = failed > 0 && failed < finished, got = apart ? finished - failed : finished, named = (names: readonly string[]) => names.slice(0, 3).map((name) => `“${name}”`).join(", ");
  return [{ b: `${count(got)} of ${counted(total, "case")} (${shareText(got, total)}) get to ${named(apart ? there : usual)}` },
    ...(apart ? [`, ${count(failed)} end with ${named([...wrong])}`] : []),
    `; the others leave off on the way, most often at “${worst.name}”: ${shareText(worst.ids.length, worst.came)} of those that come to it go no further.`];
}

const quoted = (names: readonly string[], join: string) => names.map((name) => `“${name}”`).join(` ${join} `);

/** Round LM-C300: whether going on otherwise without a step is that the approval came after what it was for, which is told by itself. */
const byEarly = (f: ReportFindings, { to, then }: SkippedStep): boolean => Boolean(f.early && f.data.activities[to]?.name === f.early.result.rule.b && f.data.activities[then]?.name === f.early.result.rule.a);

/** Whether the cases that come to a step nearly always end with it. */
function endsThere({ variants }: MineraExport, step: number): boolean {
  let come = 0, end = 0;
  for (const { activities, count } of variants) if (activities.includes(step)) { come += count; if (activities[activities.length - 1] === step) end += count; }
  return end > 0 && end >= 0.8 * come;
}

/** What is told first of a time sheet that is of no process; the rest of it is in the report. */
const SHEET_KINDS: ReadonlySet<ToldAt["kind"]> = new Set(["booked", "news", "held"]);
/** Round LM-C272: the sections about a process. Where entries follow in no order they say nothing, and are there for who asks for them. */
const OF_PROCESS: ReadonlySet<ReportSectionId> = new Set(["map", "variants", "durations", "waits", "ends", "differences"]);
/** Round LM-C274: what comes of a kind of cases, but for what only says that they are held up. */
const outcomesOf = (f: ReportFindings) => withoutHeldOutcomes(f.outcomes ?? [], f.heldUp ?? []);
const heldUpOf = (f: ReportFindings) => heldUpBeside(f.heldUp ?? [], f.standstills ?? []);
/** Round LM-C306: that 36% of the roofers' tenders end with “Submission am” is that they are called off, which their Status "aufgehoben" says. */
function withoutStops(f: ReportFindings): ReportFindings {
  const overview = f.overview, board = overview?.value.board;
  if (!overview || !board?.told.length || !f.said?.length) return f;
  const told = board.told.filter(([value, end]) => { const { words, cases, over, others } = board.values[value]; return board.ends[end].step === null || !saidAsStopped(f.said!, words.replace(/^cases with /, ""), { cases: over, held: cases[end], others: others.over, othersHeld: others.cases[end] }); });
  return told.length === board.told.length ? f : { ...f, overview: { ...overview, value: { ...overview.value, board: { ...board, told } } } };
}
/** Round SC: how the cases end is told with the waits behind it. */
const withWaitsBehind = (f: ReportFindings): ReportFindings => { const { overview, waitsBehind: waits } = f, board = overview?.value.board; return overview && board && waits?.size ? { ...f, overview: { ...overview, value: { ...overview.value, board: { ...board, waits } } } } : f; };
/**
 * Round LM-C296: that Finance hold the welcome meeting before the access is there, and that since May the goals are agreed before the training is done, is
 * that the access and the training come late there and since then: told of the late step itself, which says why.
 */
function withoutLateOrders(f: ReportFindings): ReportFindings {
  const late = toldPlans(f.onPlan);
  if (!late.length) return f;
  const oneOf = (item: OnPlan, ...steps: number[]) => steps.includes(item.step), order = f.changes?.order?.filter(({ deed, since }) => deed.kind !== "order" || !late.some((item) => oneOf(item, deed.step, deed.then) && item.since?.name.short === since.short));
  const label = ({ often }: OnPlan) => often && `${often.label} “${often.value}”`;
  return { ...f, ...(f.changes ? { changes: { ...f.changes, order } } : {}), ...(f.outcomes ? { outcomes: f.outcomes.filter((item) => item.before === undefined || !late.some((plan) => oneOf(plan, item.step, item.before!) && label(plan) === item.label)) } : {}) };
}

/**
 * Round QF: "Cases with Machine “M03” on “Goods shipped” take longer" and "Cases with Machine “M03” on “Ticket assigned” typically wait" for what is one thing:
 * after its steps the next one comes twice as late, whichever they are. Told of the values that hold much of the time, two of a column at most, in the place of those lines.
 */
function ownStepsTold(f: ReportFindings): OwnStandOut[] {
  const all = f.summary ? f.summary.mean * f.summary.count : 0, worked = f.stepDurations.reduce((sum, { total }) => sum + total, 0);
  // Of what the work itself takes, as of anybody who is slower at it: hours of picking are little beside days of waiting for the lorry.
  const much = (item: OwnStandOut) => timeLost(item) >= (item.found.mean >= FAR_LONGER * item.found.others ? ROOM_LOST : WAIT_LOST) * all || item.found.way === "work" && item.found.mean >= FAR_LONGER * item.found.others && timeLost(item) >= WORK_LOST * worked;
  const slow = (f.atOwnSteps ?? []).filter((item) => timeLost(item) > 0 && much(item)), [first] = slow;
  return first ? slow.filter(({ key, found }) => key === first.key && found.way === first.found.way).slice(0, 2) : [];
}
/** Those lines left out. */
function withoutOwnParts(f: ReportFindings): ReportFindings {
  const told = ownStepsTold(f);
  if (!told.length) return f;
  const its = ({ key, value, row }: { key: string; value: string; row?: AttributeValueRow }) => told.some((own) => own.key === key && (own.value === value || row?.values?.every((one) => told.some((other) => other.value === one))));
  return { ...f, longer: f.longer.filter((item) => item.median < item.othersMedian || !its(item)), waitingLonger: f.waitingLonger.filter((item) => item.median < item.othersMedian || !its(item)),
    ...(f.stepsLonger ? { stepsLonger: f.stepsLonger.filter(({ reason }) => !(reason.kind === "value" && reason.median > reason.othersMedian && its({ key: reason.name, value: reason.value }))) } : {}) };
}

/**
 * Round LM-C315: "Cases with description holding “Reported favorably by Committee on Appropriations” take longer" stood above "Cases going through “Reported favorably by
 * Committee on Appropriations” take longer": the column the steps were read from (csv-step-texts.ts) says again which steps a case has.
 */
function withoutStepTexts(f: ReportFindings): ReportFindings {
  const steps = new Set(f.data.activities.flatMap(({ name }) => [name, ...name.split(", ")]).map((name) => name.toLowerCase())), again = (label: string) => { const held = / holding “([^”]+)”$/u.exec(label)?.[1]; return held !== undefined && steps.has(held.toLowerCase()); };
  const kept = <T extends { label: string }>(items: readonly T[]) => items.some(({ label }) => again(label)) ? items.filter(({ label }) => !again(label)) : items;
  return { ...f, longer: kept(f.longer), waitingLonger: kept(f.waitingLonger), ...(f.outcomes ? { outcomes: kept(f.outcomes) } : {}) };
}

/** Round LM-C326: that each of several processes in a log has steps of its own is one line, and not one for each of them. */
const withoutKindWays = (f: ReportFindings): ReportFindings => f.kindWays && f.outcomes ? { ...f, outcomes: f.outcomes.filter((item) => !saidByWays(f.kindWays, item.key, [item.step, item.twin]) && !laidOut(f.kindWays!, item)) } : f;
/** Round SP: "100% of the cases with Ticket type “Incident” go through “Ticket opened”, none of the others; also with “Service request” (100%)": a step two of four processes have is how those are laid out as well. */
const laidOut = ({ label }: KindWays, { key, held, cases, othersHeld, others, before }: OutcomeStandOut): boolean => { const [less, more] = [held / cases, othersHeld / others].sort((a, b) => a - b); return key === label && before === undefined && less <= 0.02 && more >= 0.8; };

/** Round SD: nor each of four countries by itself, whose parcels alone go through customs and take longer for it. */
function withoutTheirs(f: ReportFindings): ReportFindings {
  const only = f.onlyTheirs;
  if (!only) return f;
  const goes = (step: number | undefined) => step !== undefined && only.steps.includes(step), names = new Set(only.steps.map((step) => f.data.activities[step]?.name)), timed = only.median !== undefined;
  return { ...f, ...(timed ? { byStep: f.byStep.filter(({ step }) => !goes(step)) } : {}),
    ...(f.outcomes ? { outcomes: f.outcomes.filter(({ step, before, after }) => before !== undefined || after || !goes(step)) } : {}), ...(f.said ? { said: f.said.filter(({ next, value }) => !next || !names.has(value)) } : {}) };
}

/** Round SA: without what is said with the few already. */
const withoutFew = (f: ReportFindings): ReportFindings => !f.few?.length ? f : { ...f, ...(f.outcomes ? { outcomes: outcomesBesideFew(f.few, f.outcomes) } : {}), longer: longerBesideFew(f.few, f.longer), waitingLonger: waitsBesideFew(f.few, f.waitingLonger) };

/** Round TF: "Cases going through “Rejected” take longer: typically 180 days, the others 20.9 days" are the 180 days after which the data of refused applicants is deleted, and that is told. */
const withoutSetTimes = (f: ReportFindings): ReportFindings => !f.setTimes?.length ? f : { ...f, byStep: f.byStep.filter((item) => item.kind === "many" || !f.setTimes!.some(({ from, to, idle, cases, waited }) =>
  (item.step === from || item.step === to) && 2 * idle >= cases && item.median > item.othersMedian && item.median - waited <= OTHERWISE * item.othersMedian)) };
const OTHERWISE = 1.25;

function summaryItems(found: ReportFindings): SummaryItem[] {
  const f = withoutSetTimes(withoutFew(withoutOwnParts(withoutStops(withoutLateOrders(withoutStepTexts(withoutTheirs(withoutKindWays(withWaitsBehind(found))))))))), { data, duration } = f, items: SummaryItem[] = [];
  const tell = (at: ToldAt | null, ...lines: ReportText[][]) => { for (const text of lines) items.push({ at, text }); };
  // Round LM-C253: and which cases the line told last is about, so that they can be kept where it is read.
  const total = data.trace_count, of = (cases: FoundCases | undefined) => { if (cases) items[items.length - 1].cases = cases; };
  tell(null, [
    { b: `${counted(data.trace_count, "case")} with ${counted(data.event_count, "event")}` },
    f.span && !madeUp(f.span) ? ` ${spanWords(f.clock, f.span, f.dateOnly)}` : "",
    `, going through ${counted(data.activities.length, "different step")}.`,
  ]);
  if (f.booked?.sheet) {
    tell({ view: "resources", kind: "booked", part: bookedTitle(f.booked) }, bookedSentence(f.booked));
    // Round LM-C271: how much of it can be billed, who has weeks without entries, what is over its budget.
    const { billable, gaps, budgets } = sheetSentences(f.booked);
    if (billable) tell({ view: "resources", kind: "booked", part: bookedTitle(f.booked) }, billable);
    if (budgets) { tell({ view: "resources", kind: "booked", part: budgetsTitle(f.booked.budgets!) }, budgets); const { over, label } = f.booked.budgets!; if (over) of(casesAt(over, `cases over their “${label}”`, total)); }
    if (gaps) tell({ view: "resources", kind: "booked", part: GAPS_TITLE }, gaps);
  }
  if (f.far) tell(null, [
    { b: `${counted(f.far.events, "event")} ${f.far.events === 1 ? "is" : "are"} dated far from all the others` }, `: ${farDaysText(f.far)}. ${f.far.cases.length === 1 ? "Its case reads" : `Their ${counted(f.far.cases.length, "case")} read`} much too long.`,
  ]);
  // Round LM-C254: those that wait at such hours too; that a payment run is on Thursdays is of no cases in particular.
  const ofWeek = (item: WeekFinding) => { if (item.kind !== "days" || item.by || item.where || item.theirs) of(casesAt(item.ids, weekCasesWords(item, activityNames), total)); };
  // Round LM-C252: of cases kept as they wait, where they stand says more than the path they have come so far and the waits behind them.
  const stand = allStand(f) ? standSentence(f.standing!, data.trace_count, duration) : null;
  if (stand && f.summary && f.summary.max > 0) tell(null, [
    "Up to the last step so far half the cases took ", { b: duration(f.summary.median) }, ` or less, nine in ten ${duration(f.summary.p90)} or less; the longest ${duration(f.summary.max)}.`,
  ]);
  // Round LM-C278: "half the cases finish within 275 days" of policies was how long ago they had been taken out.
  else if (casesLast(f.endings)) { const { othersMedian, ids } = f.endings!.open!; if (othersMedian !== null && ids.length < total) tell(null, ["The cases that are over typically took ", { b: duration(othersMedian) }, "."]); }
  else if (f.summary && f.summary.max > 0 && !f.reached && !f.booked?.noProcess) tell(null, [
    // Round LM-C308: not "within same day".
    ...withinWords(f.summary, duration), `; the longest took ${duration(f.summary.max)}.`,
  ]);
  if (f.amount) {
    const { label, reading, figures: { cases, total, median, mean }, all, other, plan, share, furthest } = f.amount, { name, say } = namedWithUnit(label), said = (value: number) => say(amountTextOf(label)(value));
    tell(null, [`${name}${reading && ` (${reading})`}: `, { b: said(total) }, ` in all${cases < data.trace_count ? ` for the ${counted(cases, "case")} that ${cases === 1 ? "carries" : "carry"} one` : ""}`,
      cases > 1 ? `, typically ${said(median)} a case${median > 0 && mean >= 1.5 * median ? `, on average ${said(mean)}` : ""}` : "", all && all.total > 0 ? `; ${shareText(total, all.total)} of the ${said(all.total)} of all cases.` : ".",
      ...(share ? [" That is ", { b: share }, "."] : []),
      ...(other ? [` ${other.label}: `, { b: amountText(other.total) }, `; ${other.net.label}: `, { b: amountText(other.net.total) }, "."] : [])]);
    if (plan) tell(null, [`${plan.names.actual} against ${plan.names.planned}: `, { b: againstWords(plan) }, ` (${amountText(plan.actual)} against ${amountText(plan.planned)}${plan.cases < data.trace_count ? ` in the ${counted(plan.cases, "case")} with both` : ""}); more in ${counted(plan.more, "case")}, less in ${count(plan.less)}.${furthest ? ` ${plan.far.cases.length === plan.cases ? "Each of them is" : `${count(plan.far.cases.length)} of them ${plan.far.cases.length === 1 ? "is" : "are"}`} ${plan.far.past ? "over" : "under"} by 10% or more${plan.far.cases.length > 1 ? ", most of all" : ":"} ${furthest.id} (${againstWords(furthest)}: ${amountText(furthest.actual)} against ${amountText(furthest.planned)}).` : ""}`]);
  }
  const activityNames = data.activities.map((activity) => activity.name), thing = oneThing(data),
    // Round LM-C251: of a step nobody does any more that is said, and not that fewer are done than come.
    [grows] = (f.growing ?? []).filter(({ step }) => !f.standstills?.some((item) => item.still && item.step === step)),
    // Round LM-C158: that a step is behind, and since when, says why cases wait longer for it.
    behind = grows && ` and “${activityNames[grows.step]}”`, news = (f.changes ? changesInBrief(f.periods, withoutStandstillSpells(f.changes, f.standstills), activityNames, duration) : []).filter(({ first, text }) => !(first && behind && text.some((run) => (typeof run === "string" ? run : run.b).includes(behind))));
  // Round LM-C139: not what the news says already ("more cases with Trade “Damp” go through “Survey”").
  // Round QH: nor does a month in which more was done with one supplier's lot say what that lot does.
  const newly = news.filter(({ because }) => !because).map(({ text }) => text.map((run) => typeof run === "string" ? run : run.b).join(""));
  // Round LM-C161: that 16% of one model's repairs fail their test is said of one technician's repairs of it, 45%.
  const combined = f.combined ?? [], partly = (step: number, part: Parameters<typeof saysPartOf>[2]) => combined.some((item) => saysPartOf(item, step, part));
  // Round LM-C162: nor that cases of one hall take longer, or one surgeon's operations, where it is those of low priority, or the hernias.
  const partlyLonger = (from: number | null, to: number | null, part: Parameters<typeof saysLongerPartOf>[2]) => combined.some((item) => saysLongerPartOf(item, { from, to }, part));
  // Round LM-C181: but what 14% of some cases and 1% of the others come to is laid out for nobody: it happens to them.
  const happensToSome = (item: OutcomeStandOut) => { const { held, cases, othersHeld, others } = outcomeCounts(item); return othersHeld > 0 && held <= 0.5 * cases && held * others > othersHeld * cases; };
  // Round LM-C188: nor is what a third of them and none of the others come to: "38% of the laptops of one model go through “Imaging failed”, none of the others" and
  // "18% of the refunds by bank transfer go through “payout_failed”" stood in the report alone. It comes after what the others do as well.
  // Round LM-C254: the tickets of one site wait 13 hours in the evenings, 39 minutes else: below six lines, and one of them that 38% of the laptops go through "Waiting for vendor".
  const nightly = f.weekTimes?.find((item) => item.kind === "wait" && Boolean(item.where ?? item.by ?? item.sent) && item.median[0] >= NIGHTLY * item.median[1] && !(item.median[0] < NIGHTLY * (item.where ?? item.by ?? item.sent)!.others[0]) && item.cases[0] >= NIGHTLY_CASES * data.trace_count && (item.median[0] >= NIGHTLY_WAIT * (f.summary?.median ?? Infinity) || item.median[0] >= HALF_AN_HOUR));
  const onlyTheirs = (item: OutcomeStandOut) => { const { held, cases } = outcomeCounts(item); return forSomeOnly(item) && !happensToSome(item) && held >= SOME_OF_THEM * cases && held <= MOST_OF_THEM * cases && !endsThere(data, item.step); };
  // Round LM-C142: a step for some cases only is how the process is laid out, but where it is the end of them it is what comes of them.
  // Round LM-C183: that texts into Spanish come back more often is one translator's, who is told by name.
  const byOne = ({ within }: OutcomeStandOut) => within?.by !== undefined && Boolean(f.resourceWaits?.next.some(({ people }) => people.some(({ name }) => name === within.by)));
  // Round LM-C219: that fewer of the structure fires are in one battalion since October does not say that they take three times as long.
  const newlyLonger = (label: string) => newly.some((line) => line.includes(label) && /\b(?:takes?|spends?|waits?|longer|shorter|slower|quicker|faster)\b/.test(line));
  // Round LM-C254: that one recruiter's cases go through the phone screen half as often, and are turned down more often after the first interview, is said with the screen left out.
  const skipped = f.skippedSteps?.find(({ extra }) => !extra), skippedBy = (step: number, label: string) => skipped?.mostly?.label === label && (step === skipped.step || step === skipped.then || step === skipped.twin);
  // Round LM-C255: nor that 79% of the loans of 400,000 or more get a second opinion, where it is said who leaves it out there.
  const meantFor = (step: number, label: string) => f.resourceWaits?.next.some(({ among, skips }) => among === label && skips === step);
  // Round LM-C262: "97% of the rounds with driver “Aydin” go through “Not at home”, 71% of the others" is that nobody is at home at 30% of the stops, not 11%.
  const ofEach = ({ row, step, twin }: OutcomeStandOut) => Boolean(f.resourceWaits?.next.some(({ each, then, people }) => each && people.length === 1 && [step, twin].includes(then) && sameName(row.value, people[0].name)));
  const comeOf = withoutPairs(outcomesOf(f), combined).filter((item) => { const { limit, before, label, step } = item; return !ofEach(item) && !skippedBy(step, label) && !meantFor(step, label) && (!limit && !(forSomeOnly(item) && !happensToSome(item) && !onlyTheirs(item)) && !alwaysThere(item) || endsThere(data, step)) && before === undefined && !byOne(item) && !partly(step, { label }) && !newly.some((line) => line.includes(label) && activityNames.some((name, other) => thing.same(step, other) && line.includes(`“${name}”`))); });
  // Round LM-C179: that only repairs out of warranty have a quote to refuse is how the process is laid out, and hid that half of the quotes from 200 on are refused, 11% of the others.
  const allThatCome = (item: OutcomeStandOut) => !item.after && forSomeOnly(item) && comeOf.some(({ step, after }) => after && step === item.step && Math.abs(after.cases + after.others - item.cases) <= 0.05 * item.cases);
  const comes = comeOf.filter((item) => !allThatCome(item)), telling = [...comes.filter((item) => !onlyTheirs(item)), ...comes.filter(onlyTheirs)], [outcome] = telling;
  // Round LM-C145: how much more often the cases that come to a step end so says more than how much more often all of them do.
  // Round LM-C146: referrals are hired four times as often, and night shifts lose six in ten to a withdrawal: only the first was told.
  const gap = (item: OutcomeStandOut) => { const { held, cases, othersHeld, others } = outcomeCounts(item); return Math.abs(held / cases - othersHeld / others); };
  const also = outcome && telling.filter((item) => item.key !== outcome.key && item.step !== outcome.step && item.step !== outcome.twin && item.twin !== outcome.step && gap(item) >= FAR_APART), further = also?.[0]?.after ? also[0] : undefined;
  // Round LM-C181: 12% of the ENT patients are brought back to the theatre, 2% of the others, and 17% of those under a general anaesthetic: less than ten points, and a log with room for five lines more did not say it.
  const tellsMuch = (item: OutcomeStandOut) => { const { held, cases, othersHeld, others } = outcomeCounts(item), share = held / cases, beside = othersHeld / others; return gap(item) >= 0.1 || share - beside >= 0.05 && share >= MANY_TIMES * beside || rarelyApart(share, beside, cases + others) || Boolean(item.within && item.within.there.held / item.within.there.cases - item.within.there.othersHeld / item.within.there.others >= 0.1 && share >= 2 * beside); };
  // Round LM-C164: that Cork's deviations end with “Effectiveness checked” is said by their doing it after “Closed”.
  const turned = outcomesOf(f).find(({ before }) => before !== undefined), saysEnd = (label: string, end: number | null) => turned !== undefined && label === `cases with ${turned.label}` && [turned.step, turned.before].some((step) => step === end);
  const every = f.overview?.value.board, all = every && turned ? { ...every, told: every.told.filter(([value, end]) => !saysEnd(every.values[value].words, every.ends[end].step)) } : every,
    // Round LM-C177: nor that 12% of the cases with Patient “New” end with “No-show”, where it is those of them without a reminder, 27%.
    ofPair = (item: EndBoard, value: number, end: number) => { const words = item.values[value].words, step = item.ends[end].step; return step !== null && words.startsWith("cases with ") && partly(step, { label: words.slice(11) }); },
    // Round LM-C194: nor that 19% of the claims from the South are rejected, right below "Since Aug 2026 29% of the cases with Region “South” go through “Claim rejected”, 11% before".
    isNews = (item: EndBoard, value: number, end: number) => { const step = item.ends[end].step; return step !== null && newly.some((line) => line.includes(item.values[value].words) && line.includes(`“${activityNames[step]}”`)); },
    // Round SA: nor one or two of the few, whichever way their cases end, where all of them are told together.
    ofFew = (item: EndBoard, value: number) => Boolean(f.few?.some(({ key, values }) => item.values[value].column === key && values.some((one) => item.values[value].words === `cases with ${key} “${one.value}”`))),
    // Round LM-C182: nor that 85% of the freehold sales are completed, where half of the leasehold ones fall through is told.
    otherWayOut = (item: EndBoard, value: number, end: number) => outcome !== undefined && item.values[value].column === outcome.key && item.ends[end].step !== outcome.step && item.ends.some(({ step }) => step === outcome.step) && tellsMuch(outcome),
    better = [outcome, further].filter((item) => item?.after), board = all && (better.length || combined.length || outcome || newly.length || f.few?.length) ? { ...all, told: all.told.filter(([value, end]) => !isNews(all, value, end) && !ofFew(all, value) && !ofPair(all, value, end) && !otherWayOut(all, value, end) && !better.some((item) => all.values[value].words === `cases with ${item!.label}` && all.ends[end].step === item!.step)) } : all;
  // Round LM-C164: of a sign-up it is told how many get to the end and where most leave off; the Event log has it above.
  const along = f.endings?.stopped?.along;
  if (along) tell(null, howFarSentence(f.endings!.stopped!, along, f.data));
  if (f.reached && f.reached.summary.max > 0) tell({ view: "timing" }, [`Half of those that get to “${f.reached.name}” are there within `, { b: duration(f.reached.summary.median) }, `, nine in ten within ${duration(f.reached.summary.p90)}; the longest took ${duration(f.reached.summary.max)}.`]);
  // Round LM-C185: nor that 68% of the claims for a delay under 200 end with "paid", where it is told that half of those under 150 are rejected: the same two columns, and the other way the cases end.
  // And that 11% of the existing customers with 20% off or more are refused, "57% of the others of them", is the same as of the new ones.
  const sameWay = ({ key, sought }: Cause & { kind: "value" }, side: string) => side.includes(`with ${key} `) && (!sought || "value" in sought || ("below" in sought) === ["under", "up to", "before"].some((below) => side.includes(`with ${key} ${below} `)));
  // Round LM-C176: that 40% of the flexible bookings from Booking.com end with "Cancelled" is told below, beside those with either alone.
  const samePair = ({ causes, comes }: CombinedCause, { words, among, end }: EndBoard["together"][number]) => comes !== undefined && !comes.again && causes.length === 2 && ([comes.step, comes.twin].includes(board!.ends[end].step ?? -1) || board!.ends.some(({ step }) => step === comes.step))
    && causes.every((cause) => cause.kind === "value" && [words, among].some((side) => sameWay(cause, side)));
  const endPairs = board ? combined.filter((pair) => board.together.some((item) => samePair(pair, item))) : [], 
    // Round LM-C249: "86% of the cases end with “Test run” and 14% with “Repair done”, before “Order closed”" is that some leave the test run out, which is told with what comes of it.
    leftOut = board && f.skippedSteps?.some(({ step, from, extra }) => !extra && board.ends.every((end) => end.step === step || end.step === from)),
    ownPairs = board && endPairs.length ? { ...board, together: board.together.filter((item) => !endPairs.some((pair) => samePair(pair, item))) } : board,
    // Round LM-C326: that "Job Requisition" ends with "Recruiter Review" and none of the others is what it means to be a process of its own.
    shownBoard = leftOut ? null : ownPairs && f.kindWays ? { ...ownPairs, told: ownPairs.told.filter(([value]) => ownPairs.values[value].column !== f.kindWays!.label) } : ownPairs;
  // Round LM-C309: how many of a shop's visits buy, before where the others close the page.
  const goal = along ? null : shopGoal(data);
  if (goal && !endsThere(data, goal.step)) tell({ view: "log", kind: "end" }, shopGoalSentence(goal, activityNames));
  if (shownBoard) {
    const slight = slightInShort(shownBoard), strong = strongInShort(shownBoard), lines = endsInShort(shownBoard, activityNames, along && activityNames.indexOf(along[along.length - 1].name));
    lines.forEach((line, at) => { if (at || !along) tell({ view: "compare", kind: slight[at] ? "slight" : "end", ...(at > 0 && { apart: true as const }), ...(strong[at] && { strong: true }) }, line); });
  }
  // Round SS: that one of several was away for a fortnight, which the others saw little of, takes no line from what has changed for good.
  // Round TF: but that one left for good has: told right after what changed most.
  const tellStandstill = (item: Standstill) => { tell({ view: "timing", kind: item.whose && !item.whose.left ? "longer" : "news", part: STANDSTILL_PART, ...(item.whose?.left ? { left: true as const } : {}) }, standstillSentence(item, activityNames, f.clock, duration)); of(casesAt(item.ids, standstillCases(item, activityNames, f.clock), total)); };
  for (const item of f.standstills ?? []) if (!item.whose?.left) tellStandstill(item);
  // Round LM-C158: that a step is behind and falls further behind comes before what cases took longer for it.
  // Round LM-C284: since when they wait longer for it, and who does not, where "What changed" has that: its line is left out here.
  const longer = grows && f.changes?.times.find(({ value, group, median }) => !group && value.kind === "time" && value.to === grows.step && median[1] > median[0]);
  if (grows) { tell({ view: "timing", kind: "news", part: GROWING_PART }, [...growingSentence(grows, activityNames, f.clock, duration), ...(longer ? longerWaitText(longer, !grows.always) : [])]); of(casesAt(grows.ids, growingCasesWords(grows, activityNames), total)); }
  // Round LM-C274: what a kind of cases waits for now is still to be helped.
  for (const item of heldUpOf(f)) { tell({ view: "timing", kind: item.ids.length >= MANY_HELD ? "news" : "longer", part: HELD_UP_PART }, heldUpSentence(item, activityNames, duration)); of(casesAt(item.ids, heldUpCases(item, activityNames), total)); }
  let newStep: Parameters<typeof toldOnce>[1]["newStep"] = null;
  for (const item of newStepsBesides(f.newSteps ?? [], f.changes).slice(0, 1)) if (!newly.some((line) => line.includes(`“${activityNames[item.step]}”`))) { tell({ view: "timing", kind: "news", part: NEW_PART }, newStepSentence(item, activityNames, f.clock)); of(casesAt(item.ids, newStepCases(item, activityNames), total)); newStep = { item: items[items.length - 1], step: item.step }; }
  const causedBy: { item: SummaryItem; label: string }[] = [];
  const meanOf = f.periods?.change?.mean, farChanged = meanOf && Math.abs(meanOf[1] - meanOf[0]) >= FAR_CHANGED * meanOf[0];
  // Round TE: that no quote of one region is followed by a reminder any more, 36% before, stood in the report alone, as three kinds of cases took some days longer: somebody can switch it on again.
  const noneNow = (text: readonly ReportText[]) => { const before = /^Since [^,.;]+? none of the .+? go (?:through|on to) “[^”]*”, (\d+)% before/u.exec(plainText(text))?.[1]; return before !== undefined && Number(before) >= STOPPED; };
  const tellNews = (told: typeof news) => { for (const { first, text, cases, because, slight } of told) { tell(slight ? { ...CHANGED, kind: "slight" } : first && !cases && !because && farChanged || noneNow(text) ? { ...CHANGED, most: true } : CHANGED, text); if (because) causedBy.push({ item: items[items.length - 1], label: because.replace(/^cases with /, "") }); if (cases) of("group" in cases ? casesOfGroup(cases.group, total) : casesAt(cases.places, cases.words, total));  const line = plainText(text), step = /\b(?:fewer|no longer|less often)\b/.test(line) ? -1 : activityNames.findIndex((name) => line.includes(` go through “${name}”`)); if (step >= 0) items[items.length - 1].story = { leads: { step } }; } };
  const [mainly, ...others] = news.filter(({ first }) => first);
  if (mainly) tellNews([mainly]);
  for (const item of f.standstills ?? []) if (item.whose?.left) tellStandstill(item);
  tellNews(others);
  const alone = f.systems && f.systems.work.without > 0 ? withoutPersonSentence(f.systems.work, duration, activityNames) : null;
  // Round LM-C176: one case in fifty is for the report.
  if (alone) tell({ view: "resources", ...(f.systems!.work.endsAt !== null || f.systems!.work.without < 0.05 * f.systems!.work.cases ? { kind: "minor" } as const : {}) }, alone);
  // Round LM-C273: of the late ones those that are not there yet are the ones to see to.
  const stillDue = (line: ReportText[] | null, { due }: CaseTarget) => { const open = due && f.overdue?.find((item) => item.label === due.label && item.step === due.step), last = line?.at(-1); return open && typeof last === "string" && last.endsWith(".") ? [...line!.slice(0, -1), `${last.slice(0, -1)}, and `, { b: count(open.ids.length) }, ` of them ${open.step === null ? open.ids.length === 1 ? "is not over" : "are not over" : `${open.ids.length === 1 ? "has" : "have"} still to get there`}.`] : line; };
  // Round LM-C288: "100 are late" had no way to these 100, unless they were overdue still, or held against a planned time.
  const lateOnes = (late: Int32Array | undefined, target: CaseTarget) => of(late && casesAt(late, targetCasesWords(target, false), total));
  for (const { target, kept, lateness, late } of f.targets ?? []) { const line = targetSentence(kept, target, lateness ? f.duration(lateness) : undefined); if (line) { tell({ view: "timing", kind: "held" }, stillDue(line, target)!); lateOnes(late, target); } }
  if (f.ownDate) { const { target, kept, lateness, set, often, late } = f.ownDate, line = targetSentence(kept, target, kept.missed ? duration(lateness) : undefined); if (line) { items.push({ at: { view: "timing", kind: kept.missed ? "held" : "minor" }, text: [...stillDue(line, target)!, ...(often ? lateWithText(often) : [])], hold: set }); lateOnes(late, target); } }
  for (const item of toldPlans(f.onPlan)) { tell({ view: "timing", kind: "held", part: PLAN_PART }, onPlanSentence(item, activityNames)); of(casesAt(item.late, onPlanCases(item, activityNames), total)); }
  const dues = [f.ownDate?.target.due, ...(f.targets ?? []).map(({ target }) => target.due)];
  // Round LM-C273: of cases kept because they are overdue that all of them are is no news.
  for (const item of f.overdue ?? []) if (item.ids.length < total && !dues.some((due) => due?.label === item.label && due.step === item.step)) { tell({ view: "timing", kind: "held", part: OVERDUE_PART }, overdueSentence(item)); of(casesAt(item.ids, overdueCases(item), total)); }
  if (f.leftOut) tell({ view: "log", kind: "held" }, leftOutOverdueText(f.leftOut));
  for (const { result } of (f.rules ?? []).filter(({ result: { kept } }) => kept.missed).slice(0, 3)) { tell({ view: "rules", kind: "held" }, ruleSentence(result)!); of(casesAt(result.broken, brokenWords(result.rule), total)); }
  // Unless whose cases do so is told already (turned-orders.ts).
  if (f.early && !(turned && activityNames[turned.step] === f.early.result.rule.b && activityNames[turned.before!] === f.early.result.rule.a)) { tell({ view: "rules", kind: "held" }, earlySentence(f.early, f.early.often)); of(casesAt(f.early.result.broken, brokenWords(f.early.result.rule), total)); }
  if (f.ownApprovals) { tell({ view: "rules", kind: "held" }, ownApprovalSentence(f.ownApprovals.result, f.ownApprovals.often)); of(casesAt(f.ownApprovals.result.broken, brokenWords(f.ownApprovals.result.rule), total)); }
  tellNews(news.filter(({ first }) => !first));
  if (stand) tell({ view: "timing", kind: "wait", part: "Where the unfinished cases are" }, stand);
  const top = stand ? undefined : data.variants[0];
  // Round LM-C218: calls that are one step each: "66% end with “Answered”" is all there is to say of their paths.
  const oneStep = shownBoard !== null && shownBoard !== undefined && !along && data.variants.every(({ activities }) => activities.length < 2);
  if (top && oneStep) { /* Told by how they end. */ }
  else if (top && data.variants.length > 1) {
    const names = top.activities.map((id) => data.activities[id]?.name ?? "?");
    const covering = variantsCovering(data, 0.8);
    // Round LM-C208: "2% of the cases take the most common path; 76 of the 96 different paths cover 80%" is that nearly each has its own.
    if (top.count > 1 && top.count < 0.05 * data.trace_count && data.variants.length >= 0.5 * data.trace_count) tell({ view: "dfg", kind: "path", part: "Variants" }, [
      { b: "Most cases take a path of their own" }, `: ${count(data.variants.length)} different ones for ${count(data.trace_count)} cases, and no more than ${count(top.count)} take the same.${onceWords(data)}`,
    ]);
    else tell({ view: "dfg", kind: "path", part: "Variants" }, top.count > 1 ? [
      { b: `${shareText(top.count, data.trace_count)} of the cases` }, ` take the most common path (${pathWords(names, 8, true)})`,
      // Round LM-C148: not "2 of the 2 different paths cover all cases".
      data.variants.length === 2 ? "; the others all take the same other path."
        // Round LM-C171: nor "83% take the most common path; 1 of the 4 different paths covers 80%".
        : covering === data.variants.length || covering === 1 ? `; the others take ${count(data.variants.length - 1)} different paths.`
          : `; ${count(covering)} of the ${count(data.variants.length)} different paths cover 80%.${onceWords(data)}`,
    ] : [{ b: "No two cases take the same path" }, ` (${count(data.variants.length)} different ones).`]);
    const main = mainSteps(data), told = items.at(-1);
    if (told?.at && top.count > 1 && names.length > 2 && !oneStep) told.at.way = true;
    if (main && told) { told.steps = main; told.text = [...told.text, ` ${main.steps.length} of the ${main.steps.length + main.without.length} steps are done once by most cases, the others at any time between them.`]; }
  } else if (top) {
    // Round LM-C275: that a stop ends with the machine running again is no news; until it is known what else there is to say, it is left out too.
    tell({ view: "dfg", kind: top.activities.length <= 2 && f.oneWay !== null ? "minor" : "path", part: "Variants" }, [{ b: "Every case takes the same path" }, "."]);
    if (f.cameOut) tell({ view: "log", kind: "end" }, cameOutSentence(f.cameOut));
  }
  // Round LM-C326: beside the usual path, as that is the one of the largest of them.
  if (f.kindWays) { tell({ view: "log", kind: "path" }, kindWaysSentence(f.kindWays, activityNames)); items[items.length - 1].parts = keepsOfKinds(f.kindWays, total); }
  // Round SD: which countries' parcels go through customs, and how much longer these take, in place of a line for each country.
  const only = f.onlyTheirs;
  if (only) { tell({ view: "log", kind: only.median === undefined ? "minor" : "longer", ...(allButOne(only) && { laid: true as const }) }, onlyTheirsSentence(only, activityNames, duration)); of(onlyTheirsCases(only, total)); }
  // Round LM-C316: how many come through at the first go, and where the others fail: what a test line, a build server and an approval are looked at for.
  // Of the cases kept for a bad result, "None of the cases go well at every step" is what was asked for; which step it is stands in the table.
  if (f.stepResults && f.stepResults.bad.length < f.stepResults.cases) { const { bad, cases } = f.stepResults; tell({ view: "log", kind: bad.length >= SOME_FAIL * cases ? "end" : "here", strong: true }, stepResultsSentence(f.stepResults, activityNames)); of(casesAt(bad, badResultCases(f.stepResults), total)); }
  // Round LM-C135: a step done twice in one case of a hundred is news for the report alone. Round LM-C139: so is one that all cases take two or three times.
  // Round SE: nor is it worth a line anywhere that every bag is loaded twice: that is the usual way.
  const everyTime = f.repeats && f.repeats.cases > 0.9 * data.trace_count && top && repeatedSteps([{ steps: top.activities, cases: 1 }], activityNames) !== null;
  if (f.repeats && f.repeats.cases > 0 && !everyTime) { tell({ view: "dfg", ...(f.repeats.cases < 0.05 * data.trace_count || f.repeats.cases > 0.9 * data.trace_count ? { kind: "minor" } as const : {}) }, [
    { b: shareText(f.repeats.cases, data.trace_count) }, ` of the cases do a step more than once, most often “${f.repeats.step}” (${counted(f.repeats.stepCases, "case")}${f.repeats.by ? ", " : ")."}`,
    ...(f.repeats.by ? [`${f.repeats.by.cases === f.repeats.stepCases ? "all" : shareText(f.repeats.by.cases, f.repeats.stepCases)} of them with `, { b: f.repeats.by.label }, ")."] : []),
  ]); const { step, stepCases, twoRows } = f.repeats, index = activityNames.indexOf(step); if (!twoRows && index >= 0) of(casesOfStep("again", { index, name: step }, { count: stepCases, of: againIds(index) }, total)); }
  const againItem = f.repeats && f.repeats.cases > 0 && !everyTime ? items.at(-1) : undefined, repeated = f.repeats?.by ? againItem : undefined;
  // Round LM-C186: of patients who go from ward to ward it was told that the half hour between two wards is "18% of all the time
  // spent waiting", and not where they stay for days: where the steps themselves take nearly all of the time, that is told.
  // Round OQ: a step that is a wait by its name ("Waiting for bed", "Hold") is not told of as work.
  const waited = f.stepDurations.filter(({ activity }) => isWaitingStep(activity)), ofWork = waited.length ? f.stepDurations.filter((step) => !waited.includes(step)) : f.stepDurations;
  const [work] = f.stepDurations, [mostWork] = ofWork, [mostWaited] = waited, spent = ([first]: readonly { total: number; share: number }[]) => first && first.share > 0 ? first.total / first.share : 0;
  const inSteps = !!work && !(work.held && work.held >= work.total / 2) && spent(f.stepDurations) >= IN_STEPS * spent(f.waits);
  if (stand) { /* Told above. */ }
  else if (inSteps) tell({ view: "timing", kind: "wait", part: "How long each step takes" }, ["Cases spend most time in ", { b: `“${work.activity}”` }, `: ${typical(f, work)} each time, ${shareText(work.share, 1)} of the time all steps take.`]);
  if (f.phases) tell({ view: "timing", kind: "wait", part: PHASE_PART }, ...phaseSentences(f));
  const asked = f.endings?.asked, [wait] = asked ? f.waits.filter(({ to }) => !asked.asked.includes(to)) : f.waits, onDays = f.weekTimes?.find((item): item is WeekFinding & { kind: "days" } => item.kind === "days" && !item.by && !item.where);
  // Round LM-C274: school places are offered on 3 March, whenever a family applied.
  const setDays = (f.setDays ?? []).filter(({ step }) => onDays?.step !== step), forDays = !stand && !inSteps && setDays.some(({ step }) => activityNames[step] === wait?.to);
  for (const item of setDays) tell({ view: "timing", ...(forDays || stand ? { kind: "wait" } as const : {}), part: SET_DAYS_PART }, setDaysSentence(item, activityNames, duration));
  // Round LM-C282: nor is a month until the evening of the performance a wait for anybody.
  const itsDays = f.itsDays ?? [], forItsDay = !stand && !inSteps && itsDays.some(({ step, share }) => wait ? activityNames[step] === wait.to : share >= 0.5);
  for (const item of itsDays.filter(({ every }) => !every).slice(0, 1)) tell({ view: "timing", kind: forItsDay || stand ? "wait" : "minor", part: ITS_DAY_PART }, itsDaySentence(item, activityNames, duration));
  // Round LM-C309: "Cases spend most time between “Grove St PATH” and “North St”: typically 3.8 days, 10%" was of one bike trip in 4,268.
  const ofHardlyAny = wait !== undefined && wait.count < Math.min(3, total * HARDLY_ANY_WAIT);
  // Round RU: "Cases spend most time between “Discharge letter” and “Discharge”: typically 2.1 hours, 2% of all the time" was said of hospital stays that take longer the more is done in them.
  const manySteps = f.byStep.find((item) => item.kind === "many"), slowWords = wait && f.slowCases ? mostSlowWords(f.slowCases, activityNames, duration, wait.to) : "", hardlyMost = wait !== undefined && wait.share < MOST_AT_ALL && !slowWords;
  // Round RX: that payments "spend most time between “Settled” and “Recall requested”: typically 6.1 days, 54% of all the time" read as if they all did: 688 of 330,000 are recalled.
  const seldomWords = wait && wait.count < SELDOM_WAIT * total ? ` That is ${counted(wait.count, "time")} in ${counted(total, "case")}.` : "";
  if (manySteps) { tell({ view: "log", kind: "wait", strong: true }, manyStepsSentence(manySteps, duration)); of(casesWithIds(manySteps.ids, `cases with ${manySteps.label}`, total)); }
  // Round LM-C275: that all the time of a machine's stops goes from “Stopped” to “Running again” is what a stop is.
  if (f.oneWay && !stand) tell({ view: "log", kind: "wait" }, timeGoesSentence(f.oneWay, activityNames, duration));
  for (const item of f.oneWay?.with ?? []) { tell({ view: "log", kind: "plain" }, goesWithSentence(item)); of(casesAt(item.ids, goesWithCases(item), total)); }
  for (const item of f.farAhead ?? []) { tell({ view: "log", kind: item.late ? "held" : "plain" }, farAheadSentence(item, activityNames)); of(casesAt(item.ids, farAheadCases(item, activityNames), total)); }
  for (const item of f.shortBefore ?? []) { tell({ view: "log", kind: "plain" }, shortBeforeSentence(item, activityNames)); of(casesAt(item.ids, shortBeforeCases(item, activityNames), total)); }
  // Round LM-C275: that a donor's gifts come a month apart left no room for whose cancel twice as often.
  // Round LM-C148: where any step follows any other, no two of them hold a share of the time worth telling.
  // Round LM-C157: nor what is said again with its reason: that “Paid with payroll” comes on the 25th only.
  // Round RX: that contracts "spend most time between “Payment received” and “Invoice sent”: typically 27.1 days, 73% of all the time" said that a month is a month long.
  const rhythm = stand || inSteps || f.oneWay ? undefined : itsDays.find(({ step, every }) => every && step !== onDays?.step && !setDays.some((item) => item.step === step)), mostTime = rhythm ? "Apart from that, cases spend most time " : "Cases spend most time ";
  if (wait && !stand && !inSteps && !forDays && !forItsDay && !f.oneWay && !ofHardlyAny && !hardlyMost && wait.share >= 0.02 && !evenTimes(f.waits) && !(onDays && activityNames[onDays.step] === wait.to)) tell({ view: "timing", kind: wait.from === wait.to && !rhythm ? "here" : "wait", part: "Where cases wait longest" }, [
    ...(rhythm ? [...itsDaySentence(rhythm, activityNames, duration), " "] : []),
    ...(wait.from === wait.to ? [`${mostTime}from one `, { b: `“${wait.from}”` }, " to the next"] : [`${mostTime}between `, { b: `“${wait.from}” and “${wait.to}”` }]), `: ${typical(f, wait)}, ${shareText(wait.share, 1)} of ${rhythm ? "the rest" : `all the time ${f.stepDurations.length ? "spent waiting" : "between steps"}`}.${slowWords.includes(`“${wait.to}”`) ? "" : seldomWords}${slowWords}`,
  ]);
  else if (rhythm) tell({ view: "timing", kind: "wait", part: RHYTHM_PART }, itsDaySentence(rhythm, activityNames, duration));
  // Round LM-C93: a step that mostly rests is no work.
  if (inSteps || stand) { /* told above */ }
  else if (work && work.held && work.held >= work.total / 2) tell({ view: "timing", kind: "wait" }, [{ b: `“${work.activity}”` }, ` is open longest: ${typical(f, work)} each time, ${shareText(work.share, 1)} of the time all steps take, but on hold for ${shareText(work.held, work.total)} of it.`]);
  else if (mostWaited) {
    const all = spent(f.stepDurations), working = all - waited.reduce((sum, { total }) => sum + total, 0);
    tell({ view: "timing", kind: "wait" }, ["Cases wait longest in ", { b: `“${mostWaited.activity}”` }, `: ${typical(f, mostWaited)} each time, ${shareText(mostWaited.share, 1)} of the time all steps take.`]);
    if (mostWork && working > 0) tell({ view: "timing", kind: "work" }, [{ b: `“${mostWork.activity}”` }, ` takes the most work: ${typical(f, mostWork)} each time, ${shareText(mostWork.total, working)} of all the time worked.`]);
  }
  // Round LM-C224: of an aircraft's turnaround only boarding says when it began and ended: that is no "most work, 100% of all the time worked".
  else if (work && f.stepDurations.length === 1 && Object.keys(data.activities).length > 1) tell({ view: "timing", kind: "wait" }, [{ b: `“${work.activity}”` }, ` takes ${typical(f, work)} each time. No other step says how long it takes.`]);
  else if (work) tell({ view: "timing", kind: "work" }, [{ b: `“${work.activity}”` }, ` takes the most work: ${typical(f, work)} each time, ${shareText(work.share, 1)} of all the time worked.`]);
  // Round SV: which of the steps that go on side by side the next one waits for.
  // Round SY: and that nothing but a set time is waited for.
  // Round TE: and where that is where cases spend most time it is one line, not "typically 7 days" twice. What only the unanswered come to stands beside it.
  const setTimes = f.setTimes ?? [], mostWait = items.find(({ at }) => at?.part === "Where cases wait longest");
  for (const item of [...setTimes.filter(({ unanswered }) => !unanswered).slice(0, 1), ...setTimes.filter(({ unanswered }) => unanswered).slice(0, 1)]) {
    const text = waitingPeriodSentence(item, activityNames, duration), found = casesAt(item.ids, waitingPeriodCases(item, activityNames), total), period = endsWithPeriod(item) ? { step: activityNames[item.to], before: activityNames[item.from], days: item.days } : undefined;
    if (mostWait && wait && wait.from === activityNames[item.from] && wait.to === activityNames[item.to]) { mostWait.text = [...mostWait.text, " ", ...text.map((run) => typeof run === "string" ? run : run.b)]; mostWait.cases = found; if (period) mostWait.period = period; continue; }
    // What one in twenty runs into took the line of whose refunds take four days longer.
    tell({ view: "timing", kind: item.unanswered && item.ids.length < SELDOM * item.unanswered.of ? "minor" : "wait", part: PERIOD_PART }, text); of(found); if (period) items.at(-1)!.period = period;
  }
  for (const item of toldLast(f.lasts ?? []).slice(0, 1)) { tell({ view: "timing", kind: "wait", part: LAST_PART }, lastOfSeveralSentence(item, activityNames, duration)); of(casesAt(item.from[0].ids, lastOfSeveralCases(item, activityNames), total)); }
  // Round LM-C157: what holds the cases up there is the others in front of them. Where more come at some hours, those are named with it.
  const [when] = f.weekTimes ?? [], [queue] = f.queues ?? [], sameWait = queue && when?.kind === "wait" && !when.where && !when.sent && when.to === queue.step;
  if (queue) { tell({ view: "timing", part: QUEUE_PART }, [...queueSentence(queue, activityNames, duration), ...(sameWait ? [` That is mostly ${windowWords(when.window)}.`] : [])]); of(casesAt(queue.ids, queueCasesWords(queue, activityNames), total)); }
  // Round LM-C136: who keeps a step waiting longer than the others who do it.
  // Round RB: "Cases with Branch “Bonn” wait 6 days for “Valued”. Stein does it there, on Wednesdays only" says why, and that Stein is slower does not.
  const onItsDays = (step: number, { label, values }: NonNullable<SlowHands["only"]>) => f.daysGroups?.some((group) => group.step === step && values.some((value) => group.label === `${label} “${value}”`));
  const holdUps = (f.resourceWaits?.slow ?? []).filter(({ step, people, work, after, alone, only }) => !alone && !(only && onItsDays(step, only)) && !(work && people.length === 1 && partlyLonger(null, step, people[0])) && !(queue?.by && !after && queue.step === step && people.some(({ name }) => name === queue.by!.trim().toLowerCase()))), holding = holdUps.filter(({ lost = 0 }) => lost >= HOLDS_UP), spelledNames = (data.resources?.resources ?? []).map(({ name }) => name);
  const [firstHeld] = slowHandsParts(holding, spelledNames, activityNames, duration), slow = firstHeld?.text;
  /** Round RB: the cases a sentence on somebody's work is about. */
  const theirs = (about: readonly (SlowHands | HandsNext)[]) => { const found = casesTogether(about.map((item) => f.handsCases?.get(item)), total); if (found) of(casesAt(found.places, found.words, total)); };
  // Round RB: that the quotes of one district wait 8 days for the one who approves them there, the others 3, is little of all the time, and was in no first line though there was room.
  const quieter = holding.length ? undefined : holdUps.find(({ people, others, work }) => !work && people[0].typical >= TWICE_AS_LONG * others && people.reduce((sum, { times }) => sum + times, 0) >= FEW_CASES * total);
  // Round LM-C156: slow in the evenings only is said so.
  const then = slow && slowOnlyThen(holding[0], f.weekTimes ?? []);
  // Round LM-C173: that one recruiter's CVs wait three times as long was only "1 more in the report".
  const farBehind = slow && holding[0].people[0].typical >= FAR_LONGER * holding[0].others ? { kind: "longer" } as const : {};
  if (then) { tell({ view: "timing", part: WEEK_PART, ...farBehind }, weekSentence(then, activityNames, duration)); ofWeek(then); }
  // Round LM-C214: the two doctors a review waits for longer are the group in the north, which had a line of its own.
  const team = slow && !then ? f.handsGroups?.find(({ step }) => step === holding[0].step) : undefined;
  // Round LM-C263: nor that the check waits for a site manager, right after that since September their cases spend ten days more up to it.
  const newlyHolds = holding[0]?.people.length === 1 && newly.some((line) => line.includes(`“${activityNames[holding[0].step]}”`) && line.toLowerCase().includes(`“${holding[0].people[0].name.toLowerCase()}”`));
  const handsAt = items.length;
  if (!then && slow && !newlyHolds) { tell({ view: "resources", ...farBehind }, team ? [...slow, handsGroupWords(team, holding[0].people.length)] : slow); theirs(firstHeld.slow); }
  if (quieter && !newly.some((line) => line.includes(`“${activityNames[quieter.step]}”`) && quieter.people.some(({ name }) => line.toLowerCase().includes(name)))) { const [{ text, slow: about }] = slowHandsParts([quieter], spelledNames, activityNames, duration); tell({ view: "resources", kind: "here" }, text); theirs(about); }
  // Round LM-C146: a surgeon whose operations take twice as long holds up no case of a week, but the theatre: held against the time all work.
  const worked = ofWork.reduce((sum, { total }) => sum + total, 0);
  // Round LM-C205: held against as many pieces, a quarter longer is enough: a press at 1.45 times the others' stood in the report alone, below that printing takes 2.6 minutes for every 100 sheets.
  const longerWork = (reason: StepDurationStandOut["reason"]) => apart(reason) >= (reason.same ? NOTABLY_LONGER : FAR_LONGER);
  const longWork = slowWorkers(f.stepsLonger ?? []).find(({ when, step, reason }) => !(when && f.weekTimes?.length) && longerWork(reason) && (reason.median - reason.othersMedian) * reason.times >= WORK_LOST * worked
    && !partlyLonger(null, step, { name: reason.value }) && !holding.some((item) => item.step === step && item.people.some(({ name }) => name === reason.value.trim().toLowerCase())));
  const slowCases = ({ reason: { ids, label } }: StepDurationStandOut) => casesWithIds(ids, `cases with ${label}`, total);
  if (longWork) { tell({ view: "resources", kind: "longer" }, slowWorkSentence(longWork, activityNames, duration)); of(slowCases(longWork)); }
  // Round LM-C217: the same where a step's start and end are two steps of the log ("Risk review started", "Risk review finished"), which knows no other starts.
  const pairedWork = f.stepDurations.length ? undefined : f.resourceWaits?.slow.find(({ alone, people, others }) => alone && people[0].typical >= FAR_LONGER * others);
  if (pairedWork) tell({ view: "resources", kind: "longer" }, slowHandsSentences([pairedWork], (data.resources?.resources ?? []).map(({ name }) => name), activityNames, duration)[0]);
  // Round LM-C137: and after whose work something else follows, where that is ten points or more.
  // Round LM-C178: nor, where a carrier answers, that fewer go on to the refund there: more of its cases go on to “Claim denied”, which is told.
  const rightAfter = (one: number, other: number) => data.variants.some(({ activities }) => activities.some((step, at) => step === one && activities[at + 1] === other));
  // Round LM-C261: nor what the news says of them already, with since when.
  const newlyAfter = (step: number, name: string) => Boolean(f.changes?.steps.some(({ after }) => after && after.step === step && sameName(after.name, name)));
  const next = f.resourceWaits?.next.filter((item) => !toldOfThen(f.combined, item) && !(item.people.length === 1 && followsResult(f.said, activityNames[item.step], item.people[0].name, item.people[0].times / item.people[0].of, item.others.times / item.others.of)) && !(item.people.length === 1 && newlyAfter(item.step, item.people[0].name)) && !(skipped?.mostly && item.people.every(({ name }) => (skipped.mostly!.by ? skipped.mostly!.label.trim().toLowerCase() === name : skipped.mostly!.label.toLowerCase().endsWith(` “${name.toLowerCase()}”`))) && (item.step === skipped.to && item.then === skipped.then || item.step === skipped.from && [skipped.to, skipped.step].includes(item.then)))).find((item) => { const { step, people: [first], others, then } = item; return Math.abs(first.times / first.of - others.times / others.of) >= 0.1 && !combined.some(({ comes }) => comes && [comes.step, comes.twin].includes(then) && partly(then, { name: first.name }))
    // Round LM-C168: of whoever has their cases from start to end it is said what comes of these. Round LM-C262: but not of what somebody does many times a case.
    && (item.each || !(f.outcomes ?? []).some(({ row, step: comes, twin }) => ([comes, twin].includes(then) || rightAfter(step, comes)) && sameName(row.value, first.name))); });
  // Round LM-C195: 30% of one technician's test runs are done again, 5% of the others': that stood below which step takes the most work, and so in the report alone.
  const farMoreOften = ({ less, people: [first], others }: NonNullable<typeof next>) => !less && farApart({ held: first.times, cases: first.of, othersHeld: others.times, others: others.of });
  // Round LM-C262: at three in ten of one driver's stops nobody is at home, at one in ten of the others': thousands of times, and it stood below six lines.
  const manyTimes = ({ each, less, people: [first], others }: NonNullable<typeof next>) => each && !less && first.times / first.of - others.times / others.of >= MANY_TIMES_GAP && first.times / first.of >= 2 * others.times / others.of;
  // Round TD: a third of the tickets one engineer solves are opened again, 9% of the others': that stood below which cases go to a printer's vendor.
  const comesFarMoreOften = ({ people: [first], others }: NonNullable<typeof next>) => first.times / first.of >= TIMES_AS_OFTEN * others.times / others.of;
  // Round LM-C192: that nobody approves an order after the last of its approvers is their part in the process, and for the report.
  if (next) { tell({ view: "resources", ...(next.less && !next.rather && next.people.every(({ times }) => times === 0) ? { kind: "minor" } as const : manyTimes(next) ? { kind: "plain" } as const : farMoreOften(next) || !next.less && comesFarMoreOften(next) ? { kind: "longer", ...(next.group || comesFarMoreOften(next) ? { most: true } as const : {}) } as const : {}) }, handsNextSentence(next, (data.resources?.resources ?? []).map(({ name }) => name), activityNames)); theirs([next]);
    // Round LM-C255: the offers that went out without it are what somebody has to look at again.
    if (next.ids) of(casesAt(next.ids, next.group ? `cases with ${next.among} and ${next.people[0].name} without “${activityNames[next.skips!]}”` : `cases without “${activityNames[next.skips!]}” by ${(data.resources?.resources ?? []).find(({ name }) => sameName(name, next.people[0].name))?.name ?? next.people[0].name}, with ${next.among}`, total));
  }
  // Round LM-C173: that loans rated 5 take a day and the others a week is that they are refused, told already. Round LM-C177: and one portal's bookings are not quicker, but cancelled.
  const endsSooner = (item: DurationStandOut) => Boolean(board && item.median < item.othersMedian && toldOfEnds(board, { ...item, step: item.step ?? -1 }));
  // Round PF: that "Reserve stock" takes three times as long with one version is a line of its own: the cases with it there taking longer by just that stood in the place of the region whose cases do.
  const inTheStep = ({ step: at, label, median, othersMedian }: DurationStandOut) => at !== null && Boolean(f.stepsLonger?.some(({ reason, when }) => !when && reason.label === label && (reason.median - reason.othersMedian) * Math.sign(median - othersMedian) >= MOST_OF_IT * Math.abs(median - othersMedian)));
  const longerCases = withoutLongerParts(f.longer, combined).filter((item) => !endsSooner(item) && !item.ends && !isHandsGroup(team, item)), besideSteps = longerCases.filter((item) => !inTheStep(item));
  const main = mainDifference(besideSteps.length ? besideSteps : longerCases), [step] = f.byStep.filter(({ kind }) => kind !== "many");
  // Round LM-C214: "Cases with Instrument “GC-2” take longer" stood beside the wait of those with “GC-2” or “GC-4”, as if the second were none of them.
  const value = main && !main.row.values && f.waitingLonger.some(({ key, level, row, median, othersMedian }) => key === main.key && level === main.level && row.values?.includes(main.value) && (median > othersMedian) === (main.median > main.othersMedian)) ? undefined : main;
  // Round LM-C141: that loans from 250,000 on take ten days longer is what a log is opened for, and stood below its first lines.
  // Round LM-C172: nor is that "cases that start on a Friday take 8.1 days, the others 6.3" told, and not that those with one category take 8.8.
  const whole = f.weekTimes?.[0]?.kind === "case" ? f.weekTimes[0] : undefined, opensWith = (item: DurationStandOut) => apart(item) >= FAR_LONGER || Boolean(whole && Math.abs(item.median - item.othersMedian) >= Math.abs(whole.median[0] - whole.median[1]));
  // Round LM-C192: one of eight suppliers' orders take 27 days, the others 21, all of it waiting to be paid: 4% of the log's time, and that a tenth of the orders have a second delivery stood there instead.
  const longStanding = (item: DurationStandOut) => item.median > item.othersMedian && apart(item) >= NOTABLY_LONGER;
  // Round LM-C185: that rush orders take 9 days, the others 5, leaves open where: the wait that makes up most of it is said with it.
  const lostAt = value && (!value.within || value.within.not) ? f.waitingLonger.find((item) => item.label === value.label && (!item.within || item.within.not) && item.cases >= MOST_OF_THEM * value.cases && (item.median - item.othersMedian) * Math.sign(value.median - value.othersMedian) >= MOST_OF_IT * Math.abs(value.median - value.othersMedian)) : undefined;
  // Round LM-C187: or the step that does: that builders' rentals take 10.9 days, the others 5.1, is that they keep the machine for 8 days instead of 2.
  const longStep = value && !value.within && !lostAt ? f.stepsLonger?.find(({ reason, when }) => !when && reason.kind === "value" && reason.short === value.label && reason.times >= MOST_OF_THEM * value.cases && (reason.median - reason.othersMedian) * Math.sign(value.median - value.othersMedian) >= MOST_OF_IT * Math.abs(value.median - value.othersMedian)) : undefined;
  const opens = value !== undefined && (opensWith(value) || lostAt !== undefined && longestHeld({ ...f, waitingLonger: [lostAt] }, FAR_LOST, longStanding(value) ? FAR_LOST : WAIT_LOST) !== undefined);
  // Round LM-C151: a district whose approvals take 67 days instead of 22 made its cases a third longer: too little for the line above, and the log's first lines were silent about it.
  // Round LM-C168: nor that the loans of one advisor wait longer for an offer, right after that the offers wait longer for that advisor.
  const heldBy = holding[0] ?? quieter, waitsUntold = heldBy ? f.waitingLonger.filter(({ step, direction, neighbour, key, value: whose, row, onStep }) => !((direction === "before" ? step : neighbour) === heldBy.step && ((row.values ?? [whose]).every((one) => heldBy.people.some(({ name }) => sameName(one, name))) || heldBy.only?.label === key.replace(/^case:/, "") && (row.values ?? [whose]).every((one) => heldBy.only!.values.includes(one)))) && !(onStep && isHandsGroup(team, { step, key, value: whose }))) : f.waitingLonger;
  const waitsBeside = combined.length ? waitsUntold.filter(({ step: at, direction, neighbour, label }) => neighbour === null || !partlyLonger(direction === "before" ? neighbour : at, direction === "before" ? at : neighbour, { label })) : waitsUntold;
  // Round LM-C317: that a unit that fails takes three times as long, waits after the test that it fails and does it again was three lines, and with which fixture units fail stood below them.
  const ofBadResult = ({ key, value: held, row }: Pick<DurationStandOut, "key" | "value" | "row">) => key === f.stepResults?.column && (row.values ?? [held]).every((one) => resultKind(one) === "bad");
  const waitsApart = longerCases.some((item) => item.median > item.othersMedian && ofBadResult(item)) ? waitsBeside.filter((item) => !ofBadResult(item)) : waitsBeside;
  const held = longestHeld({ ...f, waitingLonger: waitsApart });
  // Round LM-C166: that routine work waits a day for its approval hid that one vendor's parts take twice as long to come: another column, and another wait.
  // Round LM-C223: orders of one restaurant are ready after 26 minutes, the others' after 12: that was silent for the wait one courier begins from there, as if it were the same one.
  const besideWait = (first: WaitStandOut) => ({ ...f, waitingLonger: waitsApart.filter((item) => item.key !== first.key && !(item.step === first.step && item.direction === first.direction) && !sameWaitOf(item, first)) });
  // Round LM-C219: with room, held against the time beside the one wait that takes most of it.
  const roomy = (among: typeof f) => { const beside = besideTheLongest(among); return longestHeld(beside, ROOM_LOST, beside === among ? ROOM_WAIT : ROOM_BESIDE); };
  const alsoHeld = held ? longestHeld(besideWait(held)) ?? (besideTheLongest(f) === f ? undefined : roomy(besideWait(held))) : roomy({ ...f, waitingLonger: waitsApart });
  // Round LM-C182: with room there is one for a second wait of another kind of cases too: the dearer houses wait 46 days for an offer, the others 19.
  // Round LM-C212: and of what waits at the same place for a reason of its own: requests of a low priority wait two days to be begun, and so do those for the network team.
  const samePlace = (first: WaitStandOut) => ({ ...f, waitingLonger: waitsApart.filter((item) => item.key !== first.key && item.step === first.step && item.direction === first.direction && item.neighbour === first.neighbour) });
  const thirdHeld = !held && alsoHeld ? roomy(besideWait(alsoHeld)) ?? roomy(samePlace(alsoHeld)) : undefined;
  // Round LM-C212: a wait that has its place there with room is told with the cases it makes longer: neither line stood there, each left to the other.
  const amongFirst = value !== undefined && (opens || apart(value) >= NOTABLY_LONGER || lostAt !== undefined && lostAt === alsoHeld);
  // Round LM-C214: what makes agencies' designs take longer is that they go round five times, not a wait from the first comments to the approval.
  const goesRound = value && toldNumbers(f).find((item) => item.rounds !== undefined && item.label === value.label && (item.figure > item.othersFigure) === (value.median > value.othersMedian));
  // Round LM-C326: and what such cases have in common, once for each value.
  const withOrigin = new Set<string>(), origin = ({ key, value }: { key: string; value: string }) => { const words = withOrigin.has(`${key} ${value}`) ? "" : originWords(f.origins, key, value); if (words) withOrigin.add(`${key} ${value}`); return words; };
  const stepAt = (index: number | null) => index === null ? null : { index, name: activityNames[index] };
  // Round LM-C275: that donors recruited in the street "take less time" is that 44% of them cancel, 23% of the others: that stood in the report alone.
  const cancelled = value && value.median < value.othersMedian && !newlyLonger(value.label) ? telling.find((item) => { const { held, cases, othersHeld, others } = outcomeCounts(item); return item.label === value.label && gap(item) >= SOONER_GAP && held / cases >= HALF_AS_MANY * othersHeld / others; }) : undefined;
  // Round LM-C275: that the certificates wait 14 days for "Metrolab", 3.9 for the others, stood right before that the cases of that provider take longer, most of it that wait. Of whoever has the cases in hand it stays: there it is the person that counts.
  // Round LM-C306: nor that after a payment is passed on by one bank the next step comes later, right before that the cases of that bank take longer, most of it the wait from there.
  if (!then && slow && !newlyHolds && !team && value && value.key !== OWNER_KEY && lostAt && amongFirst && !newlyLonger(value.label) && holding.length === 1 && holding[0].people.length === 1 && sameName(holding[0].people[0].name, value.value) && (lostAt.direction === "before" === !holding[0].after ? lostAt.step : lostAt.neighbour) === holding[0].step) items.splice(handsAt, 1);
  // Round QF: what one machine does at all its steps, before what a part of its cases shows of it.
  const [ownFirst, ownNext] = ownStepsTold(f), ownLine = ownFirst && !newlyLonger(ownFirst.label) && ownStandOutSentence(ownFirst, Boolean(f.started), activityNames, duration);
  if (ownLine) { tell({ view: "log", kind: ownFirst.found.mean >= FAR_LONGER * ownFirst.found.others && timeLost(ownFirst) >= FAR_LOST * (f.summary ? f.summary.mean * f.summary.count : 0) ? "longer" : "here" }, [...ownLine, ...(ownNext ? [` With ${ownNext.label} it is ${duration(ownNext.found.mean)}.`] : [])]); of(casesWithValue(ownFirst, total)); }
  if (value) { tell(amongFirst && !newlyLonger(value.label) ? { view: "log", kind: cancelled ? "slight" : opens ? "longer" : "here" } : null, [
    "Cases with ", { b: value.label }, `${value.reached ? " that get to the end" : ""} take ${longerWord(value.median, value.othersMedian)}: typically ${duration(value.median)}, the others ${duration(value.othersMedian)}.${goesRound ? ` They ${roundsDeed(goesRound)}.` : value.within ? ` ${whereLongerWords(value.within, duration)}.` : ""}${goesRound || f.oneWay ? "" : lostAt ? ` Most of that is the wait ${waitFor(lostAt, activityNames)}: ${duration(lostAt.median)}, the others ${duration(lostAt.othersMedian)}.` : ""}${longStep ? ` Most of that is “${activityNames[longStep.step]}” itself: ${duration(longStep.reason.median)}, the others ${duration(longStep.reason.othersMedian)}.` : ""}${origin(value)}`,
  ]); of(casesWithValue(value, total, stepAt(value.step))); }
  // Round LM-C255: whose days make them wait is said right with them, and not once more below.
  const daysWords = (reason?: DaysGroup): ReportText[] => !reason ? [] : reason.days.by ? [" ", { b: reason.days.by.name }, ` does it there, ${ownDaysWords(reason.days)} only.`] : [` “${activityNames[reason.step]}” is done there ${ownDaysWords(reason.days)} only.`];
  const daysTold: WeekFinding[] = [], daysOf = (item: WaitStandOut) => f.daysGroups?.find(({ label, step: at }) => label === item.label && at === (item.direction === "before" ? item.step : item.neighbour));
  // Round LM-C189: nor the wait that has just been named as what makes these cases longer: it stood below them once more.
  const told = (item: WaitStandOut | undefined) => item !== undefined && (item === lostAt || value && opens && (value.label === item.label || Boolean(value.within && !value.within.not)));
  for (const [at, item] of [held, alsoHeld, thirdHeld].entries()) if (item && !told(item) && !newlyLonger(item.label)) { const reason = daysOf(item); if (reason) daysTold.push(...reason.all ?? [reason.days]); tell({ view: "log", kind: at ? "here" : "longer" }, [
    "Cases with ", { b: item.label }, ` typically wait ${duration(item.median)} ${waitFor(item, activityNames)}, the others ${duration(item.othersMedian)}.${reason ? "" : item.within ? ` ${whereLongerWords(item.within, duration)}.` : ""}`, ...daysWords(reason), origin(item),
  ]); of(casesWithValue(item, total, stepAt(item.onStep ? item.step : null))); }
  // Round PF: the patients of one ward of five wait 20 hours to go home, the others 7: a fiftieth of all the time, told where there is room.
  // Round LM-C296: and beside one other: that one crew's systems wait 12 days to be switched on, the others' 3, was silent for a network operator that takes its time.
  const slightWait = held && alsoHeld || thirdHeld ? undefined : longestHeld({ ...f, waitingLonger: waitsApart.filter((item) => !told(item) && ![held, alsoHeld].some((other) => other && (other.key === item.key || other.step === item.step && other.direction === item.direction || sameWaitOf(item, other))) && item.label !== value?.label && item.median >= SLIGHT_LONGER * item.othersMedian) }, ROOM_LOST, ROOM_LOST);
  // Round OY: one of 44 stations is on the scene after 8 minutes, the others after 3: too little of all the time for the lines above, and what a big log is opened for.
  // Round SF: up to two of them. That patients of 80 or more, a ninth of all, wait 5.6 days to go home and the others 2 was left out for a surgeon who takes 1.4 hours longer.
  // The second not by a number: that bags with four hours until their next flight wait longer to be loaded is how it should be.
  const ofMany = waitsApart.filter((item) => !told(item) && item.median >= ONE_WAITS * item.othersMedian && item.cases >= Math.max(MANY_CASES, ONE_OF_MANY[0] * data.trace_count) && item.cases <= ONE_OF_MANY[1] * data.trace_count), toldOfMany: WaitStandOut[] = [];
  const mostOfMany = longestHeld({ ...f, waitingLonger: ofMany }, 0, 0);
  for (const item of [mostOfMany, mostOfMany && longestHeld({ ...f, waitingLonger: ofMany.filter((other) => !other.row.band && other.key !== mostOfMany.key && !sameWaitOf(other, mostOfMany)) }, 0, 0)]) if (item && ![held, alsoHeld, thirdHeld].includes(item) && item.label !== value?.label && !newlyLonger(item.label)) {
    const reason = daysOf(item);
    if (reason) daysTold.push(...reason.all ?? [reason.days]);
    toldOfMany.push(item);
    tell({ view: "log", kind: item.median >= FAR_WAIT * item.othersMedian ? "longer" : "here" }, [
      "Cases with ", { b: item.label }, ` typically wait ${duration(item.median)} ${waitFor(item, activityNames)}, the others ${duration(item.othersMedian)}.`, ...daysWords(reason),
    ]); of(casesWithValue(item, total, stepAt(item.onStep ? item.step : null)));
  }
  if (slightWait && !toldOfMany.includes(slightWait) && !newlyLonger(slightWait.label)) { const reason = daysOf(slightWait); if (reason) daysTold.push(...reason.all ?? [reason.days]); tell({ view: "log", kind: "slight" }, [
    "Cases with ", { b: slightWait.label }, ` typically wait ${duration(slightWait.median)} ${waitFor(slightWait, activityNames)}, the others ${duration(slightWait.othersMedian)}.`, ...daysWords(reason),
  ]); of(casesWithValue(slightWait, total, stepAt(slightWait.onStep ? slightWait.step : null))); }
  // Round SE: "From “Handed to courier” with station “MAD” to “Delivered to address” it takes 4.3 days on average" and "Cases with destination “MAD” typically wait 4.1 days from “Handed to courier” to “Delivered to address”" are one wait.
  const ownText = ownLine || [], ownWait = ownFirst?.found.at;
  if (ownText.length && ownWait?.all && ownWait.from !== null) {
    const ofOther = ` “${ownFirst!.value}”`, betweenThem = `from “${activityNames[ownWait.from]}” to “${activityNames[ownWait.to]}”`, at = items.findIndex(({ text }) => text.length >= ownText.length && ownText.every((run, place) => run === text[place]));
    const twice = items.some(({ text }) => { const whose = typeof text[1] === "string" ? "" : text[1]?.b ?? "", line = plainText(text); return whose.endsWith(ofOther) && !whose.startsWith(`${ownFirst!.key} `) && (line.includes(" typically wait ") || line.includes("Most of that is the wait ")) && line.includes(betweenThem); });
    if (at >= 0 && twice) items.splice(at, 1);
  }
  // Round LM-C199: that milling takes 7.6 hours on one of four machines, 4.2 on the others, stood below the first lines, where whoever does the steps is another column.
  // Round LM-C204: that painting takes 42 minutes for each part comes after a machine that is slower at the same number of them.
  // Round LM-C205: what the report alone says of whole cases too comes last, where there is room, unless it was asked at the same number of pieces.
  const saidOfCases = (item: StepDurationStandOut) => item === longStep || item.reason.short === value?.label, lastOf = (item: StepDurationStandOut) => saidOfCases(item) && !item.reason.same, placeOf = (item: StepDurationStandOut) => lastOf(item) ? 2 : item.reason.pace ? 1 : 0;
  const elsewhere = longWork ? undefined : [...f.stepsLonger ?? []].sort((a, b) => placeOf(a) - placeOf(b)).find((item) => !item.when && item.reason.kind === "value" && item.reason.name !== "org:resource" && !(amongFirst && saidOfCases(item)) && item.reason.median > item.reason.othersMedian && longerWork(item.reason)
    && (item.reason.median - item.reason.othersMedian) * item.reason.times >= WORK_LOST * worked && !partlyLonger(null, item.step, { label: item.reason.short }));
  if (elsewhere) { tell({ view: "log", kind: lastOf(elsewhere) ? "slight" : "here" }, slowWorkSentence(elsewhere, activityNames, duration)); of(slowCases(elsewhere)); }
  // Round LM-C117: and what comes of them, where it is ten points or more apart.
  // Round LM-C139: whose visits fail twice as often stood far down the Event log, while its first lines had room for it.
  // Round LM-C255: that half of one broker's loans go through “Unterlagen nachgefordert”, 13% of the others, and that a quarter do it more than once, none of the others, were two lines.
  const againOf = (item: OutcomeStandOut) => combined.find(({ causes: [cause, other], comes }) => comes?.again && !other && cause.kind === "value" && (comes.step === item.step || comes.step === item.twin) && item.label === `${cause.key} ${cause.words}`)?.comes;
  // Round LM-C281: whose grants are returned for their budget twice hand them in again twice as well: one line, not two.
  const againElsewhere = (item: OutcomeStandOut) => againOf(item) && combined.find(({ causes: [cause, other], comes }) => comes?.again && !other && cause.kind === "value" && comes.step !== item.step && comes.step !== item.twin && item.label === `${cause.key} ${cause.words}`);
  const againToo = (item: OutcomeStandOut) => {
    const again = againOf(item);
    if (!again) return "";
    const share = again.held / again.cases, beside = again.othersHeld / again.others;
    if (item.twin === undefined && !againElsewhere(item) && share - beside < FAR_APART && !(again.after === undefined && share - beside >= MANY_TIMES_GAP && share >= MANY_TIMES * beside)) return "";
    // Round LM-C281: "24% go through “Awaria ponowna”; 32% do it more than once" are 32% of those that come to it.
    return again.after === undefined ? `; ${shareOfCases(again.held, again.cases)} do “${activityNames[again.step]}” more than once, ${shareOfCases(again.othersHeld, again.others)} of the others`
      : `; of those that come to “${activityNames[again.after]}” ${shareOfCases(again.held, again.cases)} do it more than once, ${shareOfCases(again.othersHeld, again.others)} of the others`;
  };
  const byWaits = (item: OutcomeStandOut) => item.before === undefined && !item.after ? waitBehindWords(f.waitsBehind, item.label, item.step, activityNames) : "";
  const storyOf = (story: Story) => { items[items.length - 1].story = story; }, whoseOf = (item: OutcomeStandOut) => { const { held, cases, othersHeld, others } = outcomeCounts(item); return { label: item.label, share: held / cases, beside: othersHeld / others }; };
  // Round TH: those that come to the step it is counted from, where not all with the value do.
  const theirsOf = (item: OutcomeStandOut) => { const came = item.after && f.outcomeCases?.get(item.after); return came && came.length < item.row.cases ? casesAt(came, `cases with ${item.label}${outcomeAmong(item, activityNames)}`, total) : casesWithValue(item, total); };
  const tellOutcome = (item: OutcomeStandOut, kind: "plain" | "longer" | "here" | "slight") => { const [share, others] = outcomeShares(item, true); tell({ view: "log", kind, ...(kind === "plain" && (meantToBe(item) || onlyOthersDo(item)) && { laid: true as const }) }, [`${share} of the cases with `, { b: item.label }, `${outcomeAmong(item, activityNames)} ${outcomeDeed(item, activityNames)}, ${others} of the others${furtherValues(item)}${furtherStep(item, activityNames)}${comesWords(item, activityNames, duration)}${againToo(item)}.${item.within || item.except ? ` ${whereWords(item)}` : ""}${byWaits(item)}`]); of(theirsOf(item)); items[items.length - 1].about = item.step; if (item.also?.length) items.at(-1)!.also = item.also; storyOf({ leads: { step: item.step, ...(item.before !== undefined && { before: item.before }) }, ...(item.after && { given: { step: item.after.step } }), whose: whoseOf(item) }); };
  // Round TA: that 97% of the invoices without an order are sent for approval is how they are meant to go, and stood before whose prices differ.
  function meantToBe(item: OutcomeStandOut): boolean { const { held, cases } = outcomeCounts(item); return held >= NEARLY_ALL_OF_THEM * cases && !endsThere(data, item.step); }
  // Round TE: nor that 12% of the tickets for access are passed on, as all the others are: what the service desk settles by itself stays there.
  function onlyOthersDo(item: OutcomeStandOut): boolean { const { held, cases, othersHeld, others } = outcomeCounts(item); return othersHeld >= LAID_OUT * others && held <= HARDLY_THEIRS * cases && !endsThere(data, item.step); }
  // Round TE: or that the service desk passes tickets on and nobody else ever does: who has the case when a step is done is how the work is shared out.
  const theirsToDo = ({ causes: [cause, other], comes }: CombinedCause) => !other && cause.kind === "on" && comes !== undefined && !comes.again && comes.after === cause.step && comes.othersHeld <= NEVER_ELSE * comes.others && !endsThere(data, comes.step);
  // Round LM-C166: that fewer phones with the long form come to the price is that more of them leave off at the step before.
  const leftSooner = ({ causes, comes }: CombinedCause) => along && comes && board?.together.some(({ words, among }) => causes.every((cause) => cause.kind === "value" && [words, among].some((side) => side.endsWith(` with ${cause.key} ${cause.words}`) || side === `with ${cause.key} ${cause.words}`)));
  // Round LM-C175: that inspections of cars below 150,000 km need no parts is how the process is laid out, and stood first of all.
  const goesWithout = ({ comes }: CombinedCause) => comes !== undefined && comes.held <= GOES_WITHOUT * comes.cases && !endsThere(data, comes.step);
  const known = (item: OutcomeStandOut) => Boolean(board && toldOfEnds(board, item));
  // Round LM-C178: that visas for students need an interview hid that a third of those for business are withdrawn, 8% of the others: a value of the same column, and an end.
  const otherEnd = (item: OutcomeStandOut) => item.label !== outcome.label && endsThere(data, item.step) && !endsThere(data, outcome.step);
  // Round LM-C201: that 27% of the orders made with one tool are reworked, 6% of the others, stood below how often a step is done again and which takes the most work.
  // Round LM-C289: nor that things mould in one of five fridges: 12% of what lies there, under 1% elsewhere.
  const timesAsOften = (item: OutcomeStandOut) => { const { held, cases, othersHeld, others } = outcomeCounts(item); return gap(item) >= MANY_TIMES_GAP && held / cases >= MANY_TIMES * othersHeld / others || gap(item) >= TEN_TIMES_GAP && held / cases >= 10 * othersHeld / others; };
  // Round LM-C260: that repairs out of warranty are quoted, and none of the others, left no room for the bikes of 6,000 km and more whose quotes are declined nine times as often.
  const alsoTold = (item: OutcomeStandOut) => outcome !== undefined && (item.key !== outcome.key || otherEnd(item)) && ![outcome.step, outcome.twin].includes(item.step) && item.twin !== outcome.step && tellsMuch(item) && !known(item);
  const apartFrom = also?.find((item) => !known(item)), second = apartFrom && onlyTheirs(apartFrom) && telling.some((item) => alsoTold(item) && !onlyTheirs(item) && timesAsOften(item)) ? undefined : apartFrom;
  // Round LM-C187: that none of those with sepsis go to rehabilitation is that only those with a stroke or a broken hip do, which the
  // board says: of them it is told what else they go through, where there is something.
  const besidesRest = (item: OutcomeStandOut): OutcomeStandOut | undefined => {
    if (!board || item.after || item.held > 0 || !onlyTheseEndSo(board, item)) return item;
    return item.further && { ...item, step: item.further.step, twin: item.further.twin, last: item.further.last, held: item.further.held, othersHeld: item.further.othersHeld, further: undefined };
  };
  // Round LM-C176: a library's log had room for four lines more, and that students renew twice as often stood in the report alone.
  const third = second ? undefined : telling.find(alsoTold);
  const first = outcome && !known(outcome) && tellsMuch(outcome) ? besidesRest(outcome) : undefined, outcomesTold = [first, second, third].filter((item) => item !== undefined);
  // Round LM-C176: that 29% of the payments' tickets are reopened, 9% of the others, and that 13% of them are more than once, is one thing.
  const saidAsOutcome = ({ causes: [cause, other], comes }: CombinedCause) => Boolean(comes?.again && !other && cause.kind === "value" && outcomesTold.some((item) => (item.step === comes.step || item.twin === comes.step || againElsewhere(item)?.comes === comes) && item.label === `${cause.key} ${cause.words}`));
  // Round LM-C182: that all changes of a medium risk go to the board, unless they are urgent, is how the process is laid out, and stood before which ones are rolled back.
  // Round LM-C192: so is it that all orders of 5,000 or more whose price was changed are approved twice, which three lines told, one an approver.
  const laidOut = ({ causes, comes }: CombinedCause) => comes !== undefined && (!comes.again || causes.length > 1) && comes.held >= LAID_OUT * comes.cases && !endsThere(data, comes.step);
  // Round LM-C261: a third of one contractor's repairs in one district come back, under a tenth with either alone: below six lines, where 18% and 5% with one value stood among them.
  const pairManyTimes = ({ comes }: CombinedCause) => { if (!comes) return false; const share = comes.held / comes.cases, beside = Math.max(comes.othersHeld / comes.others, ...(comes.alone ?? []).map(({ held, cases }) => held / cases)); return share - beside >= MANY_TIMES_GAP && share >= MANY_TIMES * beside; };
  // That some of these do so more than once is no further line among the first.
  const onceMore = (item: CombinedCause) => Boolean(item.comes?.again) && pairs.some(({ comes, causes }) => comes && !comes.again && comes.step === item.comes!.step && causes.length === item.causes.length && causes.every((cause) => item.causes.some((other) => cause.kind === other.kind && JSON.stringify(cause) === JSON.stringify(other))));
  /**
   * Round RB: nor that a third of one contractor's jobs that come to “Follow-up visit needed” come to it again, right below that since June 39% of their
   * jobs do, 12% before: who has to come back more often has to do so the second time too. It stood in the place of what else is amiss.
   */
  const againOfNews = ({ causes: [cause, other], comes }: CombinedCause) => Boolean(comes?.again && (comes.after === undefined || comes.after === comes.step) && !other && cause.kind === "value" && newly.some((line) => line.includes(`${cause.key} ${cause.words}`) && [`go through “${activityNames[comes.step]}”`, `more cases going through “${activityNames[comes.step]}”`].some((words) => line.includes(words))));
  const pairKind = (item: CombinedCause) => againOfNews(item) ? "slight" : item.comes && nearlyAllDo(item.comes) || rarerOfFew(item.comes, data.activities, total) ? "minor" : onceMore(item) || goesWithout(item) || laidOut(item) ? "here" : farApart(item.comes!) ? "plain" : pairManyTimes(item) ? "longer" : "here";
  // Round LM-C274: nor that 31% of the calls with Menu “Other” and Topic “Billing” are answered more than once, where 41% of them are transferred, to be answered again.
  const saidOfPair = ({ causes, comes }: CombinedCause) => causes.length === 2 && comes !== undefined && Boolean(comes.again) && combined.some((other) => other.comes && !other.comes.again && other.comes.held * comes.cases >= comes.held * other.comes.cases && other.causes.length === 2 && JSON.stringify(other.causes) === JSON.stringify(causes));
  const saidByResult = ({ causes: [cause, other], comes }: CombinedCause) => !other && comes !== undefined && !comes.again && (cause.kind === "on" || cause.kind === "who") && followsResult(f.said, activityNames[cause.step], cause.kind === "on" ? `${cause.key} ${cause.words}` : cause.name, comes.held / comes.cases, comes.othersHeld / comes.others);
  // Round RC: nor that the evening idents with one provider, and then all idents with it, are done again, where a third of those evening ones fail and that is what most are done again after.
  const sameCause = (one: Cause, other: Cause) => one.kind === "when" && other.kind === "when" ? one.step === other.step && one.window.unit === other.window.unit && overlap(one.window, other.window) >= 0.5 : one.kind === "value" && other.kind === "value" ? one.key === other.key && one.words === other.words : JSON.stringify(one) === JSON.stringify(other);
  const againAfterPair = ({ causes, comes }: CombinedCause) => comes !== undefined && Boolean(comes.again) && combined.some((other) => other.causes.length === 2 && other.comes && !other.comes.again && other.comes.held * other.comes.others > other.comes.othersHeld * other.comes.cases
    && causes.every((cause) => other.causes.some((also) => sameCause(cause, also))) && againThrough(data, comes.step, [other.comes.step, other.comes.twin]));
  const tellPairs = (pairs: readonly CombinedCause[]) => { for (const item of pairs) { tell({ view: "log", kind: !item.comes || endPairs.includes(item) ? "plain" : pairKind(item), ...(theirsToDo(item) && { laid: true as const }) }, causeSentence(item, activityNames, duration)); if (item.comes) items[items.length - 1].about = item.comes.step; of(casesAt(item.ids, causeCasesWords(item, activityNames), total, item.causes.length === 2 ? (traces) => causeParts(item, traces) : undefined)); if (item.comes && !item.comes.again && item.comes.after !== undefined) storyOf({ leads: { step: item.comes.step }, given: { step: item.comes.after } }); } }, pairs = combined.filter((pair) => !saidByResult(pair) && !leftSooner(pair) && !saidAsOutcome(pair) && !saidOfPair(pair) && !againAfterPair(pair));
  const placed = (item: OutcomeStandOut) => item === cancelled ? "longer" : onlyTheirs(item) ? gap(item) >= FAR_APART && !nightly ? "longer" : "here" : gap(item) >= FAR_APART ? "plain" : timesAsOften(item) ? "longer" : "here";
  // Round PF: 14% of a mailing's readers click on a link in one program, 6% in the others, which is no ten points: told where there is room.
  // Round LM-C289: what is so many times as often is no slight thing: that the volunteers' samples are sent back in 31%, 3% of the others, was told last of all.
  const slightly = telling.find((item) => { if (outcomesTold.some(({ key, step, twin }) => key === item.key || step === item.step || twin === item.step || item.twin === step)) return false; const { held, cases, othersHeld, others } = outcomeCounts(item); return held / cases >= HALF_AS_MANY * othersHeld / others && !known(item) && (onlyTheirs(item) || !timesAsOften(item)); });
  if (slightly) tellOutcome(slightly, "slight");
  const afterOthers: OutcomeStandOut[] = [];
  // Round LM-C262: that failed payments by card end with a cancellation left out that students cancel after a new price, and that payments by direct debit fail: what parts after a step none of those told part after.
  // Round LM-C264: nor that a quarter of one contractor's repairs are opened again, 4% of the others: below whose claims are looked into and which lack a photo.
  const parts = outcomesTold.some(({ after }) => after);
  for (const item of telling) {
    const told = [...outcomesTold, ...afterOthers, ...(slightly ? [slightly] : [])], { held, cases, othersHeld, others } = outcomeCounts(item);
    if (known(item) || onlyTheirs(item) || !(timesAsOften(item) && !outcomesTold.some(({ step, twin }) => step === item.step || twin === item.step)) && !(parts && item.after && gap(item) >= FURTHER_GAP && held / cases >= HALF_AS_MANY * othersHeld / others) || told.some(({ after, label }) => label === item.label || item.after && after?.step === item.after.step)) continue;
    afterOthers.push(item);
    if (afterOthers.length === 2) break;
  }
  for (const item of afterOthers) tellOutcome(item, "longer");
  // What comes of them before what they go through, where both are of one column.
  const ending = third && third.key === outcome.key ? third : undefined;
  // Round LM-C192: that 76% of the offers with a credit score of 0 are cancelled, under 1% of the others, came after two lines on those with such a score and one thing more.
  const plainer = ({ causes, comes }: CombinedCause) => first !== undefined && comes !== undefined && causes.length > 1 && causes.some((cause) => cause.kind === "value" && cause.key === first.key) && gap(first) >= Math.abs(comes.held / comes.cases - comes.othersHeld / comes.others);
  const leads = !ending && first !== undefined && placed(first) === "plain" && pairs.some(plainer);
  // Round SA: before what only two things together, or one value alone, come to.
  for (const item of (f.few ?? []).slice(0, FEW_TOLD)) { tell({ view: "log", kind: "plain" }, fewSentence(item, activityNames, duration)); of(fewCases(item, total)); }
  if (leads) tellOutcome(first, "plain");
  tellPairs(pairs.filter((pair) => !laidOut(pair)));
  if (ending) tellOutcome(ending, "plain");
  if (first && !leads) tellOutcome(first, ending ? "here" : placed(first));
  if (second) tellOutcome(second, onlyTheirs(second) ? placed(second) : "plain");
  // Round LM-C251: that one technician stands before a closed door four times as often as the others stood in the report alone, below which step takes the most work.
  if (third && !ending) tellOutcome(third, !onlyTheirs(third) && timesAsOften(third) ? "longer" : "here");
  // Round OX: one bank answers late seven times as often, which is no step; of each column the clearest.
  for (const item of withoutNextOfPeople(withoutNextOfCases(f.said ?? [], combined, activityNames, f.outcomes ?? []), next ? [next] : [], activityNames).filter(({ column, on }, at, all) => all.findIndex((other) => other.column === column && other.on === on) === at).slice(0, 2)) {
    const [own, others] = [item.held / item.cases, item.othersHeld / item.others], apart = Math.abs(own - others), often = apart >= MANY_TIMES_GAP && own >= MANY_TIMES * others || cameToNothing(item.value) && apart >= NOTHING_GAP && own >= NOTHING_TIMES * others;
    // Round SU: nor does it say anything of Carla that 72% of the refunds are “Goodwill” where Carla pays them, when three more pay as many such: it is what those people are there for, the others are paid by the system.
    const theirWork = item.key === "org:resource" && (item.more?.length ?? 0) >= 2 && resultKind(item.value) !== "bad";
    // Round TE: that the service desk passes tickets on where nobody else ever does is how the work is shared out (theirsToDo).
    const then = item.next ? activityNames.indexOf(item.value) : -1, theirs = then >= 0 && item.key !== "org:resource" && item.othersHeld <= NEVER_ELSE * item.others && !endsThere(data, then);
    tell({ view: "log", kind: theirWork ? "minor" : apart >= FAR_APART || often && item.column === f.stepResults?.column && resultKind(item.value) === "bad" ? "plain" : often ? "longer" : "here", ...(theirs && { laid: true as const }) }, saidOutcomeSentence(item));
    if (then >= 0) items[items.length - 1].about = then;
    // Round LM-C306: that a third of the roofers' tenders are called off was read, and could not be kept from there as every other line can.
    const at = item.on === undefined ? -1 : activityNames.indexOf(item.on);
    if (item.keep && (item.on === undefined || at >= 0)) of(casesWithValue({ key: item.key, label: item.label, ...item.keep }, total, item.on !== undefined && item.keep.level === "event" ? { index: at, name: item.on } : null));
  }
  tellPairs(pairs.filter(laidOut));
  // Round LM-C249: that 30% of the repairs closed without a test run are opened again, 5% of the others.
  // Round LM-C300: nor that those without a second approval "go on to “Approved by manager”", of the cases paid before the first one.
  if (skipped && !byEarly(f, skipped)) { tell({ view: "rules", kind: "plain" }, skippedStepSentence(skipped, activityNames)); of(casesAt(skipped.ids, `cases without “${activityNames[skipped.step]}”${skipped.branch ? "" : ` before “${activityNames[skipped.to]}”`}`, total)); }
  // Round LM-C138: and whose cases take two steps the other way round.
  // Round LM-C192: that half of the orders for services have their invoice before the goods receipt, and none of the others, was not among the log's first lines.
  // Round LM-C264: but after what comes of leaving a step out: that some pay before they are confirmed is how they book, that others never pay loses the hotel their stay.
  // Round LM-C250: not again where it is said since when they do.
  // Round TA: nor is it among the first where hardly a case has both: of 80,000 containers the 1,700 with plants and no customs agent had them looked at before the papers were in, which holds up nobody.
  if (turned && !newly.some((line) => line.includes(turned.label) && line.includes(`“${activityNames[turned.step]}” before “${activityNames[turned.before!]}”`))) { const [share, others] = outcomeShares(turned, true); tell({ view: "rules", ...(gap(turned) >= FAR_APART && turned.cases >= TURNED_OF_ALL * total ? { kind: "plain" } as const : {}) }, [`${share} of the cases with `, { b: turned.label }, `${outcomeAmong(turned, activityNames)} ${outcomeDeed(turned, activityNames)}, ${others} of the others${comesWords(turned, activityNames, duration)}.`]); of(casesWithValue(turned, total)); storyOf({ leads: { step: turned.step, before: turned.before }, whose: whoseOf(turned) }); }
  // Round LM-C301: that nearly all pallets that got warmer than 8 degrees on the way are turned down, beside what else ends that way.
  for (const item of f.readings ?? []) { tell({ view: "log" }, readingSentence(item, activityNames)); of(casesAt(item.ids, readingCases(item, activityNames), total)); }
  // Round LM-C161: what is collected on a Friday comes late: said already with whose it is.
  const late = f.lateOutcomes?.find(({ then: comes, value: said }) => said || !combined.some(({ causes, comes: own }) => own && !own.again && [own.step, own.twin].includes(comes) && causes.some(({ kind }) => kind === "day")));
  // Round SC: nor what a value told of comes to only by such a wait: that line says both.
  if (late && !items.some(({ text }) => { const line = plainText(text); return line.includes(BY_WAITS) && line.includes(`“${activityNames[late.then]}”`); })) { // Round LM-C261: "14%, otherwise 8%" took the last line there was from what is reported in the evening waiting 15 hours, 2.5 at other times.
    const slight = Math.abs(late.late.held / late.late.cases - late.soon.held / late.soon.cases) < 0.1; tell({ view: "timing", part: "What long waits lead to", ...(slight ? { kind: "slight" } as const : {}) }, lateOutcomeSentence(late, activityNames)); of(casesAt(late.ids, lateCasesWords(late, activityNames), total)); }
  // Round LM-C263: that 30% of the callers put through call again, 6% of the others; not beside a long wait that leads to the same.
  const extra = f.skippedSteps?.find((item) => item.extra && ![late?.then, skipped?.then].includes(item.then));
  if (extra) { tell({ view: "rules", kind: "longer" }, skippedStepSentence(extra, activityNames)); of(casesAt(extra.ids, extraStepCases(extra, activityNames), total)); storyOf({ leads: { step: extra.then }, given: { step: extra.step, ...(!extra.after && { before: extra.to }) } }); }
  // Round LM-C171: what comes of a step done at a weekend is said already where it is that of one kind of cases, or of the Friday's afternoons.
  // Round LM-C179: nor that 17% of the visits that start between 17:00 and 23:00 are left without being seen, after "42% of those with Triage “Green” and “Triage” between 17:00 and 23:00".
  const sameWindow = (one: WeekFinding["window"], other: WeekFinding["window"]) => one.from === other.from && one.length === other.length;
  // Round LM-C180: nor, after that Dev's samples prepared at night are prepared again, that those analysed at night are analysed again.
  const saidOfWhen = (item: WeekFinding) => item.kind === "step" && combined.some(({ causes, comes }) => comes && comes.again && item.at === item.step && causes.some((cause) => cause.kind === "when" && cause.window.unit === item.window.unit && overlap(cause.window, item.window) >= 0.5) || comes && [comes.step, comes.twin].includes(item.step) && causes.some((cause) => cause.kind === "when" && cause.window.unit === item.window.unit && (cause.step === (item.at ?? null) || sameWindow(cause.window, item.window))));
  // Round RC: nor, after that the idents of one provider fail in the evening, that idents of the evening are done again: again is what comes of a failed one.
  const againForThat = (item: WeekFinding) => item.kind === "step" && item.at === item.step && item.held[0] * item.cases[1] > item.held[1] * item.cases[0] && combined.some(({ causes, comes }) => comes !== undefined && !comes.again && comes.held * comes.others > comes.othersHeld * comes.cases
    && causes.some((cause) => cause.kind === "when" && cause.step === item.step && cause.window.unit === item.window.unit && overlap(cause.window, item.window) >= 0.5) && againThrough(data, item.step, [comes.step, comes.twin]));
  /**
   * Round LM-C197: nor, after that the callers to Billing between 16:00 and 19:00 give up more often, that more of those who call
   * between 8:00 and 16:00 are answered: another time of the same step, and nearly all that miss the one step come to the other.
   */
  const otherSideOfWhen = (item: WeekFinding) => item.kind === "step" && combined.some(({ causes, comes }) => comes !== undefined && !comes.again && !comes.after && comes.step !== item.step && causes.length === 2
    && causes.some((cause) => cause.kind === "when" && cause.step === (item.at ?? null) && cause.window.unit === item.window.unit && overlap(cause.window, item.window) === 0)
    && comes.held * comes.others > comes.othersHeld * comes.cases && item.held[0] * item.cases[1] > item.held[1] * item.cases[0] && comesInstead(data, comes.step, item.step));
  const moment = f.weekTimes?.find((item) => item !== when && item.kind === "step" && (item.at ?? item.instead) !== undefined && Math.abs(item.held[0] / item.cases[0] - item.held[1] / item.cases[1]) >= 0.1 && !saidOfWhen(item) && !againForThat(item) && !otherSideOfWhen(item));
  // Round LM-C263: that 33% of the repairs done at night fail again, 13% of the others, stood below how often a step is done again.
  // Round LM-C274: nor that 30% of the calls that come in between 12:00 and 14:00 are given up, 8% of the others.
  const oftenThen = (item: WeekFinding) => item.kind === "step" && ((item.at ?? item.instead) !== undefined || item.last === true) && item.held[0] / item.cases[0] >= Math.max(OFTEN_THEN.times * item.held[1] / item.cases[1], OFTEN_THEN.apart + item.held[1] / item.cases[1]);
  if (moment) { tell({ view: "timing", part: WEEK_PART, ...(oftenThen(moment) ? { kind: "longer" } as const : {}) }, weekSentence(moment, activityNames, duration)); ofWeek(moment); }
  // Round LM-C176: that a laboratory's longest wait is that for the validation after 18:00, 2.8 hours instead of 37 minutes, was only in the report.
  const longestThen = when?.kind === "wait" && !when.where && !when.sent && wait !== undefined && activityNames[when.from] === wait.from && activityNames[when.to] === wait.to && when.median[0] >= FAR_LONGER * when.median[1];
// Round LM-C255: what comes in on a Friday afternoon waits until Monday, whoever has days of their own besides.
  const restsEarly = (item: WeekFinding) => item.kind === "wait" && item.window.after !== undefined && item.cases[0] >= RESTS_CASES * data.trace_count;
  if (when && when !== then && !daysTold.includes(when) && !sameWait && !saidOfWhen(when) && !againForThat(when) && !otherSideOfWhen(when) && !(when.kind === "step" && when.window.unit === "day" && when.window.length === 1 && partly(when.step, { day: (when.window.from + 1) % 7 }))) { tell({ view: "timing", part: WEEK_PART, ...(longestThen || when === nightly || restsEarly(when) || oftenThen(when) ? { kind: "longer" } as const : {}) }, weekSentence(when, activityNames, duration)); ofWeek(when); }
  const early = f.weekTimes?.find((item) => item !== when && item !== then && restsEarly(item));
  if (early) { tell({ view: "timing", part: WEEK_PART, kind: "longer" }, weekSentence(early, activityNames, duration)); ofWeek(early); }
  // Round SG: nor does anybody give out dates for one region at weekends, as others do: cases wait two days for it there, and only the report said so.
  const shut = f.weekTimes?.find((item) => item.kind === "wait" && Boolean(item.off) && ![when, then, early].includes(item) && !daysTold.includes(item));
  if (shut) { tell({ view: "timing", part: WEEK_PART, kind: "longer" }, weekSentence(shut, activityNames, duration)); ofWeek(shut); }
  // Round LM-C300: a quarter of one branch's deposits lie for over a month, though its cases typically wait no longer than the others.
  const [lying] = tailsUntold(f, activityNames, duration, [...newly, ...items.map((item) => plainText(item.text))]);
  if (lying) { tell({ view: "timing", kind: "longer" }, longTailSentence(lying, activityNames)); of(casesAt(lying.ids, longTailCases(lying, activityNames), total)); }
  // Round QS: 132 of 4,200 payouts took three times as long as the others, and nothing said so: typically all take a fortnight.
  const farSlow = f.slowCases?.far ? f.slowCases : null, [whatSlows] = farSlow ? [...farSlow.reasons].sort((a, b) => b.cases.length - a.cases.length) : [];
  if (farSlow && !(lying && whatSlows.kind === "wait" && whatSlows.step === lying.to && lying.held >= farSlow.slow.length / 2)) { tell({ view: "timing", kind: "longer", part: SLOW_PART }, farSlowSentence(farSlow, f.slowShared, activityNames, duration)); of(casesAt(farSlow.slow, "cases that took far longer than the others", total)); }
  // Round LM-C102: the steps tell more than the columns where they part the cases further.
  if (step && (!value || apart(step) > apart(value))) tell(null, [
    step.kind === "again" ? "Cases with " : step.kind === "ends" ? "Cases " : "Cases going ", { b: step.label },
    ` take ${longerWord(step.median, step.othersMedian)}: typically ${duration(step.median)}, the others ${duration(step.othersMedian)}.`,
  ]);
  const running = f.endings?.open?.end?.ids.length ?? 0, stopped = f.endings?.stopped?.ids.length ?? 0;
  // Round LM-C310: "half the cases finish within 31 days" of accounts most of which are still active says little: how long those took that are over does.
  const open = f.endings?.open, seen = open?.end?.seen, over = open && open.othersMedian && open.allMedian !== null && 2 * running > open.total && duration(open.othersMedian) !== duration(open.allMedian) ? duration(open.othersMedian) : null;
  if (running && !mostStop(f.endings?.stopped) && !casesLast(f.endings)) tell(null, [{ b: counted(running, "case") }, ` ${seen ? running === 1 ? "is" : "are" : running === 1 ? "was" : "were"} ${seen ? "not over when the file last shows them" : "probably still running when the log ends"}, so ${running === 1 ? "its duration reads" : "their durations read"} short${over ? ": those that are over typically took " : "."}`, ...(over ? [{ b: over }, "."] : [])]);
  if (!along && mostStop(f.endings?.stopped)) {
    // Round LM-C87: where most cases leave off, how many get to the end is the finding.
    const { finished, total, usual, steps } = f.endings!.stopped!;
    tell(null, [{ b: finished && usual.length ? `${finished.toLocaleString("en-US")} of ${counted(total, "case")} (${shareText(finished, total)}) end with ${usual.slice(0, 3).map((name) => `“${name}”`).join(", ")}` : `Most cases (${shareText(stopped!, total)}) leave off on the way` },
      `; the others leave off earlier, most often at ${steps.slice(0, 2).map((step) => `“${step.name}” (${step.cases.toLocaleString("en-US")})`).join(" and ")}.`]);
  } else if (stopped && !along) { const over = likelyEnd(f.endings!.stopped!); tell(null, over ? [{ b: `${counted(over.cases, "case")} (${shareText(over.cases, f.endings!.stopped!.total)})` }, ` end with “${over.name}”, though most cases go on from there${stopped > over.cases ? `; ${counted(stopped - over.cases, "other")} stop${stopped - over.cases === 1 ? "s" : ""} early too` : ""}.`] : [{ b: `${counted(stopped, "case")} (${shareText(stopped, f.endings!.stopped!.total)})` }, ` stop${stopped === 1 ? "s" : ""} at a step most cases go on from, long before the log ends.`]); }
  // Round LM-C211: the rating comes once the order is delivered, whenever the customer finds the time.
  if (asked) tell(null, [`Cases are finished with ${quoted(asked.done, "or")}: ${quoted(asked.asked, "and")} ${asked.asked.length === 1 ? "is" : "are"} up to the customer, and ${asked.asked.length === 1 ? "comes" : "come"} after that in `, { b: shareText(asked.cases, asked.total) }, ` of them.${measuresAnswers(asked) ? ` Up to there a case typically takes ${duration(asked.doneMedian!)}, with the wait for an answer ${duration(asked.median!)}.` : ""}`]);
  if (f.endMarks?.length) tell(null, [`Cases that end with ${f.endMarks.map((step) => `“${step}”`).join(" or ")} are counted as finished, though most cases go on from there.`]);
  // Round LM-C200: that one line's batches lose twice as much as the others', and the night shift's; what a case is given is for the report.
  const written = items.map(({ text }) => text.map((run) => typeof run === "string" ? run : run.b).join(""));
  // Round LM-C280: "“Lesson cancelled” is done again right away more often after Morel (23% of the times)", and below it that his cases do it 5.6 times, the others' 1.8 times.
  const doneAgain = ({ rounds, label }: NumberStandOut) => rounds !== undefined && Boolean(next) && activityNames[next!.then] === rounds && next!.people.some(({ name }) => label.toLowerCase().includes(`“${name.toLowerCase()}”`));
  const [most, besides] = toldNumbers(f).filter((item) => item.result && item !== goesRound && !doneAgain(item) && !written.some((line) => line.includes(item.label) && line.includes(numberFigures(item).name))), farOff = ({ figure, othersFigure }: NumberStandOut) => Math.max(figure, othersFigure) >= FAR_LONGER * Math.min(figure, othersFigure);
  // Round PA: that the restaurant whose orders wait twice as long is rated lower follows from it, and stood in place of it.
  const waitsSo = (item: NumberStandOut) => written.some((line) => line.startsWith(`Cases with ${item.label} typically wait `));
  if (most) tell({ view: "log", kind: most.kind !== "adds" && farOff(most) && !waitsSo(most) ? "longer" : "here" }, numberSentence(most));
  if (besides) tell({ view: "log", kind: "here" }, numberSentence(besides));
  // Round LM-C196: a rule of the process is no news, but where nothing else is told of what cases differ by (58 grants, those of 50,000 or more to the board) it is what there is to say.
  const rule = f.outcomes?.find(({ limit, moved }) => limit && !moved);
  const nothingDiffers = !items.some(({ at }) => at && (at.kind === "news" || at.kind === "longer" || at.kind === "plain" || at.kind === "here"));
  if (rule && nothingDiffers) tellOutcome(rule, "here");
  // Round OX: nor that one of a trial's forty sites takes six days to answer a query, the others less than two: little time of all, and all there was to say.
  const farthest = rule || !nothingDiffers ? undefined : longestHeld({ ...f, waitingLonger: waitsApart.filter((item) => item.median >= MANY_TIMES * item.othersMedian) }, 0, 0);
  // Round LM-C304: nor, last and where there is room, that one station's crews take 4 minutes to set off, the others' under one, beside an hour at the hospital.
  const besideFar = [held, alsoHeld, thirdHeld, slightWait, ...toldOfMany], shortWait = farthest || rule && nothingDiffers ? undefined : longestHeld({ ...f, waitingLonger: waitsApart.filter((item) => !told(item) && item.label !== value?.label && item.median >= MANY_TIMES * item.othersMedian && item.cases >= SHORT_WAIT_CASES * total && !besideFar.some((other) => other && (other === item || other.label === item.label || sameWaitOf(item, other)))) }, 0, 0);
  if (farthest) tell({ view: "log", kind: "here" }, ["Cases with ", { b: farthest.label }, ` typically wait ${duration(farthest.median)} ${waitFor(farthest, activityNames)}, the others ${duration(farthest.othersMedian)}.`]);
  if (shortWait && !newlyLonger(shortWait.label)) { tell({ view: "log", kind: "slight" }, ["Cases with ", { b: shortWait.label }, ` typically wait ${duration(shortWait.median)} ${waitFor(shortWait, activityNames)}, the others ${duration(shortWait.othersMedian)}.`]); of(casesWithValue(shortWait, total, stepAt(shortWait.onStep ? shortWait.step : null))); }
  // Round LM-C315: of a queue's or a test bench's results, where the bad ones come from.
  for (const item of f.results ?? []) if (!items.some(({ text }) => plainText(text).includes(item.label))) { tell({ view: "log", kind: "plain" }, resultsSentence(item)); of(casesAt(item.cases, resultsWords(item), total)); }
  // "over 99%" begins a sentence like any other word.
  // Round LM-C252: whose cases do a step again is among the first lines, unless another line tells what is with these cases, or since when more do it.
  // Round LM-C289: where another line does, it comes last, if there is room: that a third of the volunteers' samples go back for labels is why they are received twice.
  if (repeated?.at && !repeated.at.kind) {
    const label = f.repeats!.by!.label, known = newly.some((line) => line.includes(`do “${f.repeats!.step}” more than once`)) || items.some((item) => item !== repeated && item.at && item.text.some((run) => (typeof run === "string" ? run : run.b).includes(label)));
    repeated.at = { ...repeated.at, kind: known ? "slight" : "plain" };
  }
  // Round QH: where a line says what that lot does, the month in which more was done with it comes last.
  for (const { item, label } of causedBy) if (items.some((other) => other !== item && other.at && other.at.kind !== "slight" && !causedBy.some((one) => one.item === other) && plainText(other.text).includes(label))) item.at = { ...item.at!, kind: "slight" };
  // Round LM-C271: that no two projects take the same path, or how long goes by from one entry to the next, is nothing a time sheet is opened for.
  // Round LM-C272: nor in the report, where all of it still stood.
  const once = toldOnce(withoutSumOfTwo(items, data.variants), { names: activityNames, thing, combined, newStep, repeat: againItem && { item: againItem, step: activityNames.indexOf(f.repeats!.step) }, isChange: ({ at }) => at?.part === CHANGED.part, duration }, data.variants);
  return (f.booked?.noProcess ? once.filter(({ at }) => !at || SHEET_KINDS.has(at.kind)) : once).map(({ text: [run, ...rest], ...item }) => ({ ...item, text: [typeof run === "string" ? upper(run) : { b: upper(run.b) }, ...rest] }));
}

/** Round LM-C300: the cases left lying of which nothing else says why: that a quarter of Pune's tickets wait over two hours for somebody is that nobody is there at night. */
const tailsUntold = (f: ReportFindings, names: readonly string[], duration: (seconds: number) => string, lines: readonly string[]): readonly LongTail[] => {
  if (!f.longTails?.length) return [];
  const told = [...lines, ...[...(f.combined ?? []).map((item) => causeSentence(item, names, duration)), ...(f.weekTimes ? weekLines(f.weekTimes, names, duration) : []), ...heldUpOf(f).map((item) => heldUpSentence(item, names, duration))].map((text) => plainText(text))];
  // Nor what those are told as that are still there: "22 cases with Area “East” are still at “Notice requested”, typically for 42 days now".
  const held = heldUpOf(f);
  return f.longTails.filter(({ label, from, to }) => !held.some((item) => item.label === label && item.step === from) && !told.some((line) => line.includes(label) && line.includes(`“${names[to]}”`)));
};

/** Round LM-C262: the numbers that stand out, without how often a round's steps are done by someone of whom it is told what comes next there each time: whoever finds nobody at home delivers less. */
const toldNumbers = ({ numbers = [], resourceWaits, data }: ReportFindings): readonly NumberStandOut[] => {
  const each = (resourceWaits?.next ?? []).filter((item) => item.each && item.people.length === 1).map(({ people: [{ name }] }) => `“${name}”`);
  // Round LM-C263: nor that an agent's callers are talked to 2.5 times, the others 1.6: that is that she puts a third of them through.
  const after = (resourceWaits?.next ?? []).filter((item) => item.people.length === 1 && item.people[0].times / item.people[0].of > item.others.times / item.others.of).map(({ step, people: [{ name }] }) => ` “${name}” on “${data.activities[step]?.name.toLowerCase()}”`);
  return numbers.filter((item) => (item.rounds === undefined || !each.some((name) => item.label.toLowerCase().includes(name))) && !after.some((whose) => item.label.toLowerCase().endsWith(whose)));
};

/** Round LM-C197: whether (nearly) all cases that do not come to one step come to the other. */
function comesInstead({ variants }: Pick<MineraExport, "variants">, step: number, without: number): boolean {
  let lacking = 0, there = 0;
  for (const { activities, count: cases } of variants) if (!activities.includes(without)) { lacking += cases; if (activities.includes(step)) there += cases; }
  return lacking > 0 && there >= INSTEAD * lacking;
}
const INSTEAD = 0.8;
/** Round LM-C316: the part of the cases with a bad result from which on it stands with how the process goes. */
const SOME_FAIL = 0.02;
/** Whether of the cases that do a step more than once most have been through one of these in between. */
function againThrough({ variants }: Pick<MineraExport, "variants">, step: number, by: readonly (number | undefined)[]): boolean {
  let again = 0, through = 0;
  for (const { activities, count: cases } of variants) {
    const first = activities.indexOf(step), last = activities.lastIndexOf(step);
    if (first === last) continue;
    again += cases;
    if (activities.slice(first + 1, last).some((between) => by.includes(between))) through += cases;
  }
  return again > 0 && through >= INSTEAD * again;
}
/** The part of the cases at most that comes to a step such cases go without. */
const GOES_WITHOUT = 0.02;
/** Round LM-C182: and from which on nearly all of them go through it. */
const LAID_OUT = 0.98;
/** Round TE: where all others go through a step, the part of some cases up to which they are not meant to; and the part of the others up to which a step is nobody else's. */
const HARDLY_THEIRS = 0.2, NEVER_ELSE = 0.001;
/** Round TA: the part of the log's cases that have both steps of a turned order, and the value it is told of, for it to be among the first lines. */
const TURNED_OF_ALL = 0.05;
/** Round TA: of a value's cases that go through a step, for that to be how they are meant to go and told after what happens to some. */
const NEARLY_ALL_OF_THEM = 0.9;
/** Round SA: of what a few of many make much of, so much is told in short. */
const FEW_TOLD = 2;
/** Findings the Event log opens with. */
const MOST_IN_SHORT = 6, MOST_NEWS = 3;
/** Round LM-C255: whose cases wait or who leaves a step out is what a log is opened for: so many of these lines more, where the six are taken. "2 more in the report" stood there instead. */
const BESIDES = 2;
/** Round SF: and up to so many that tell cases apart, what does so a little less takes the places left: of 95,000 operations four lines stood there and "4 more in the report", one of them that twice as many are put off with a blood thinner. */
const WITH_SLIGHT = 5;
/** Round LM-C259: what is told of a smaller part of the cases than this stands below how the process goes and where it waits, but for a step nobody did for a while or whose queue grows: that is the process itself. */
const FEW_CASES = 0.02;
/** Round SU: and a step fewer come to than this is a rare one (as FEW_COME in outcomes.ts). */
const FEW_ASKED = 0.1;
/** Round LM-C255: the part of the cases that wait for a step which rests from some hour of one weekday on, for a line there. */
const RESTS_CASES = 0.03;
/** Round TD: how many times as often as after the others a step comes after somebody's work for that to come first of what tells cases apart. */
const TIMES_AS_OFTEN = 3;
/** Round LM-C171: of what goes with one kind of cases before how the process goes and where it waits. */
const MOST_PLAIN = 3;
/** Round LM-C252: where the cases kept stand is told where (nearly) all are unfinished, naming so many steps. */
const STANDS = 3;
/** Lines that set the cases filtered for apart from those left out. */
const MOST_BESIDE = 3;

/**
 * Round LM-C146: whoever keeps the referrals asks what is different about them, and the first lines told of the night shifts
 * among them. What Compare and the report say of the cases shown beside the rest comes first now, where there is anything
 * to say; its first sentence names both sides.
 */
export function besideTheRest({ comparison, duration, filters }: Pick<ReportFindings, "comparison" | "duration" | "filters">): SummaryItem[] {
  if (!comparison || comparison.names[0].words !== FILTER_NAMES[0].words) return [];
  const { compared, names, given, byDuration, byEnd } = comparison, lines = comparisonSentences(compared, names, { duration, share: shareText, given, byDuration, byEnd, keptBy: filters });
  const [first] = lines, apart = compared.durationsApart || compared.meansApart || lines.length > 2 || lines.length === 2 && lines[1].length > 1;
  if (!apart || !first.some((run) => typeof run === "string" && run.includes(names[1].words))) return [];
  // Round LM-C174: that a target is kept as often as by the others is no news, and how often it is kept has a line of its own.
  const shown = lines.filter((line) => !(typeof line.at(-1) === "string" && (line.at(-1) as string).endsWith(", no notable difference."))).slice(0, MOST_BESIDE);
  const told = differenceFirst(shown, names, compared.durationsApart || compared.meansApart);
  return told.map((text, index) => ({ at: { view: index === told.length - 1 ? "compare" : "log" }, text }));
}

/**
 * Round LM-C289: "The cases shown take about as long as the cases the filters leave out: typically 62 days and 59 days, no more apart than chance would have them" was the first thing said of a
 * volunteers' samples, a third of which are sent back for labels. Where they take as long, what does set them apart comes first.
 */
function differenceFirst(lines: readonly SummaryItem["text"][], names: NonNullable<ReportFindings["comparison"]>["names"], apart: boolean): readonly SummaryItem["text"][] {
  const [length, ...rest] = lines, but = rest.filter(([run]) => typeof run === "string" && run.startsWith("But they ")), [first, ...more] = rest.filter((line) => !but.includes(line)), ours = names[0].words;
  if (apart || !first || typeof length[0] !== "string" || !length[0].startsWith(`${upper(ours)} `)) return lines;
  const [run, next, ...others] = first;
  const named: SummaryItem["text"] | null = typeof run === "string" ? /^They (?!go through the same)/.test(run) ? [run.replace("They", upper(ours)), ...first.slice(1)] : null : typeof next === "string" && next.startsWith(" of them ") ? [run, next.replace("them", ours), ...others] : null;
  return named ? [named, ...more, [length[0].replace(upper(ours), "They"), ...length.slice(1)], ...but] : lines;
}

/**
 * Round SU: many customers ask where a warehouse is slow, and so fewer of those who ask have lost a parcel there: that says nothing of its parcels. Whether the step that what is told is
 * counted from is one few cases ever come to, and it comes less often after it.
 */
export const rarerOfFew = (comes: CombinedCause["comes"], activities: readonly { count: number }[], total: number): boolean => comes?.after !== undefined && !comes.again && activities[comes.after].count < FEW_ASKED * total && comes.held / comes.cases < comes.othersHeld / comes.others;

/**
 * Round SU: whether two lines of what changed are of one step that more cases come to, or of two ranges of one number: that more of the larger claims are looked into for fraud was told
 * of two ranges of the estimate and of what was paid, three lines of one change.
 */
export function sameNews(one: string, other: string): boolean {
  const alike = (said: RegExp) => { const [first, second] = [one, other].map((line) => said.exec(line)?.[1]); return first !== undefined && second !== undefined && (first.startsWith(second) || second.startsWith(first)); };
  return alike(/% of the cases with .+? go through “([^”]*)”/u) || alike(/% of the cases with ([^“”]+?) (?:of|in|under) [\d.,]/u);
}

/**
 * Round LM-C135: what a log's other views found, for the page it opens on: what changed, what misses its target or
 * breaks a rule, the usual path and the longest wait. What the Event log says itself is left out, but for whose cases
 * take far longer, and whose go another way: before the last of the news where that is far more of them, else where there is room. `more`: findings only the report has.
 */
export function inShort(f: ReportFindings): { shown: SummaryItem[]; more: number; /** Round SE: what else was found of some of the cases. */ besides: SummaryItem[] } {
  const beside = besideTheRest(f), written = ({ text }: SummaryItem) => text.map((run) => typeof run === "string" ? run : run.b).join("");
  // Round LM-C175: "80% of them finish by their Due date, 94% of the cases the filters leave out" and right below "80% of the cases finish by their Due date; 34 are late".
  const held = (f.targets ?? []).map(({ target }) => ` ${targetDoes(target)} ${targetGoal(target)}`).filter((goal) => beside.some((item) => written(item).includes(goal)));
  const all = summaryItems(f).filter((item) => item.at !== null && !(item.at.kind === "held" && held.some((goal) => written(item).includes(goal)))), kinds = (kind: ToldAt["kind"]) => { const own = all.filter(({ at }) => at!.kind === kind); return kind === "longer" ? [...own.filter(({ at }) => at!.most), ...own.filter(({ at }) => !at!.most && !at!.laid), ...own.filter(({ at }) => at!.laid)] : kind === "plain" ? [...own.filter(({ at }) => !at!.laid), ...own.filter(({ at }) => at!.laid)] : own; };
  // Round LM-C142: three changes left no room for 92% of the old tools' claims being rejected.
  // Round PA: three lines on what takes longer in one repository since September left no room for whose tests fail four times as often: the first of them says it, the others come after all else.
  // Round SS: nor what the month of the hailstorm took longer because of its many claims for hail, right below that there were so many: it took the line of a workshop that has needed twice as long since October.
  const ofMore = (item: SummaryItem, before: readonly SummaryItem[]) => { const of = / comes from more cases with ([^“]*“[^”]*”)/u.exec(written(item))?.[1]; return of !== undefined && before.some((other) => written(other).includes(` additional ones were with ${of}`)); };
  // Round SU: and what still is so comes before a month that is over: that January had twice as many returns stood before the warehouse that has taken five days since August.
  const isOver = (item: SummaryItem) => item.at!.part === CHANGED.part && !written(item).startsWith("Since ");
  // Round TE: and that Iberia's quotes lie unanswered is what comes of no reminder being sent there any more: in two lines it took the place of whose quotes take 8 days longer.
  const waitsForThat = (item: SummaryItem, others: readonly SummaryItem[]) => { const whose = item.at!.part === HELD_UP_PART && / cases (with [^“]*“[^”]*”) /u.exec(written(item))?.[1]; return Boolean(whose) && others.some((other) => other.at!.most && written(other).includes(`none of the cases ${whose} `)); };
  const opening = (item: SummaryItem) => /^Since .+? cases with [^“]*“[^”]*”/u.exec(written(item))?.[0], changes = kinds("news").sort((a, b) => Number(isOver(a)) - Number(isOver(b))), again = changes.filter((item, at) => { const own = opening(item); return own !== undefined && changes.findIndex((other) => opening(other) === own) < at || changes.slice(0, at).some((other) => sameNews(written(item), written(other))) || ofMore(item, changes.slice(0, at)) || waitsForThat(item, changes); });
  // Round LM-C251: which step takes the most work is told where nothing says where cases wait, else after what tells cases or people apart.
  const joined = kinds("wait").filter(({ at }) => at!.part === LAST_PART || at!.part === PERIOD_PART), waiting = kinds("wait").filter((item) => !joined.includes(item)), waits = waiting.length ? waiting : kinds("work"), work = kinds("work").filter((item) => item !== waits[0]);
  // Round TE: that SAP's tickets are passed on twice, that those for access hardly ever are and that the service desk does it was said of one step in three lines, before whose tickets come back.
  const asLaid = kinds("plain").filter((item, at, all) => item.at!.laid && item.about !== undefined && all.slice(0, at).some(({ about }) => about === item.about)); again.push(...asLaid);
  const plain = kinds("plain").filter((item) => !asLaid.includes(item)), ends = kinds("end"), first = [...kinds("booked"), ...changes.filter((item) => !again.includes(item)).sort((a, b) => Number(b.at!.most ?? false) - Number(a.at!.most ?? false)).slice(0, Math.max(1, MOST_NEWS - plain.length)), ...plain.slice(0, MOST_PLAIN), ...kinds("held").slice(0, 1), ...ends.slice(0, 1), ...ends.slice(1).filter(({ at }) => at!.strong).slice(0, 1), ...kinds("path"), ...waits.slice(0, 1), ...joined, ...(changes.length > 1 ? kinds("longer").slice(0, 1) : kinds("longer"))];
  // Round LM-C288: that 12% do a step more than once, of nobody in particular, stood in the place of whose cases wait four times as long.
  const repeats = all.filter(({ at }) => at!.view === "dfg" && !at!.kind), redone = f.repeats?.by ? [] : repeats;
  const here = kinds("here"), below = [...kinds("longer").filter(({ at }) => at!.view === "log"), ...plain, ...here], rest = changes.filter((item) => !first.includes(item) && !again.includes(item)), ranked = [...first, ...rest, ...all.filter((item) => !first.includes(item) && !rest.includes(item) && !here.includes(item) && !work.includes(item) && !again.includes(item) && !redone.includes(item) && item.at!.kind !== "minor" && item.at!.kind !== "slight"), ...work, ...here, ...redone, ...again, ...kinds("slight")], most = MOST_IN_SHORT - beside.length, shown = ranked.slice(0, most);
  // Round SS: and the next of what has changed: that a workshop takes twice as long since October was left for the report by what has always been so.
  // Round TD: and one line more for whose work is followed by a step several times as often as the others': it is to take no place from whose refunds wait for a Tuesday.
  shown.push(...[...rest.filter((item) => !shown.includes(item)).filter((item, place) => place < (changes.length > 1 && !isOver(item) ? BESIDES : 1)), ...kinds("longer")].filter((item) => !shown.includes(item)).slice(0, BESIDES + Number(kinds("longer").some(({ at }) => at!.most && at!.view === "resources"))));
  // Round LM-C288: nor does the usual path, which says how the process goes and not what is amiss, take the place of whose cases differ: one line more for that.
  const figures = [...work, ...repeats, ...kinds("slight"), ...ends, ...waits, ...joined], left = ranked.find((item) => !shown.includes(item) && !figures.includes(item));
  if (left && shown.length < most + BESIDES && shown.some(({ at }) => at!.kind === "path")) shown.push(left);
  // Round SE: how the process goes stands in a column of its own (inShortParts) and takes no line from what is amiss: three of those of a million bags were about that, and beside the
  // four others stood "3 more in the report", one of them that a handler damages eight times as many bags as the others.
  for (const item of ranked) if (beside.length + inShortParts(shown).apart.length < MOST_IN_SHORT && !shown.includes(item) && !figures.includes(item) && !work.includes(item) && !again.includes(item) && (item.cases || item.at!.most)) shown.push(item);
  for (const item of kinds("slight")) if (beside.length + inShortParts(shown).apart.length < WITH_SLIGHT && !shown.includes(item) && item.cases && item.at!.view === "log") shown.push(item);
  // Round SV: nor what the next of several steps waits for: below where cases wait most, in that column.
  // Round TA: nor where most of the time goes: that invoices wait for the day they are due, 65% of all the time, stood in the report alone, as six lines told of what is amiss.
  for (const item of [...waiting.slice(0, 1), ...joined]) if (!shown.includes(item)) { const place = shown.reduce((last, { at }, index) => at!.kind === "path" || waits.slice(0, 1).includes(shown[index]) ? index + 1 : last, 0); shown.splice(place || shown.length, 0, item); }
  // Round LM-C259: of 7,554 incidents the first two lines were about 66 and 69 of them, and which way the others go stood below.
  const few = shown.filter((item) => (item.at!.kind === "plain" || item.at!.kind === "news" && (item.at!.part !== STANDSTILL_PART || item.at!.left) && item.at!.part !== GROWING_PART && item.at!.part !== HELD_UP_PART) && item.cases && item.cases.count < FEW_CASES * f.data.trace_count), others = shown.filter((item) => !few.includes(item)), after = others.reduce((last, { at }, place) => at!.kind === "path" || at!.kind === "wait" || at!.kind === "work" ? place + 1 : last, 0);
  if (after) shown.splice(0, shown.length, ...others.slice(0, after), ...few, ...others.slice(after));
  // Round SK: whose cases come to a step, and below it what comes of that.
  shown.splice(0, shown.length, ...inStories(shown, all, f.data.variants));
  return { shown: [...beside, ...shown], more: all.filter((item) => !shown.includes(item) && !below.includes(item)).length, besides: all.filter((item) => !shown.includes(item) && item.at!.kind !== "minor") };
}

const USUAL_KINDS: ReadonlySet<ToldAt["kind"]> = new Set(["path", "wait", "work"]);
/**
 * Round QM: of the lines of `inShort`, how the process goes (its usual path, how its cases end, where they wait most) and what stands out in it.
 * Round LM-C322: that 73% of the alerts of one kind are false ones, 25% of the others, stood below "How it usually goes", as the last line there.
 */
export function inShortParts(items: readonly SummaryItem[]): { usual: SummaryItem[]; apart: SummaryItem[] } {
  const usual = items.filter(({ at }) => at && (USUAL_KINDS.has(at.kind) || at.kind === "end" && !at.strong && !at.apart));
  return { usual, apart: items.filter((item) => !usual.includes(item)) };
}

/** Round NI: the lines of `inShort` that are known long before the others (soonFindingSlices), in its words and order. */
export const inShortSoon = (f: ReportFindings): SummaryItem[] => {
  const items = summaryItems(f), of = (kind: ToldAt["kind"]) => items.filter(({ at }) => at?.kind === kind);
  return [...of("path"), ...(of("wait").length ? of("wait") : of("work")).slice(0, 1)];
};

/** Lines that stand there while others are still looked for, and what they are of: with six of any kind, two that came first were gone again at the end for what weighs more. */
const MOST_SO_FAR = 4, SO_FAR: ReadonlySet<ToldAt["kind"]> = new Set(["booked", "news", "plain", "held", "end", "path", "wait", "longer"]);
/** Round PE: and below what sets filtered cases apart from the rest, where three lines are left at the end. */
const SO_FAR_BESIDE: ReadonlySet<ToldAt["kind"]> = new Set(["news", "plain"]);
/**
 * Round PC: the lines of `inShort` for what is found so far (reportFindingSlices, `tellEach`) below those that stand there already
 * (`before`), which stay in their place as long as they hold, also where they say more by now: whoever reads them is not to look for them again.
 * Round PE: with a filter's `comparison` they begin with what sets its cases apart, as `inShort` does.
 * Round LM-C272: what comes of a value "above all where ana does it" waits for the pairs: told as one of them, its line was gone again.
 */
export function inShortSoFar(found: ReportFindings, before: readonly SummaryItem[]): SummaryItem[] {
  const f = withWaitsBehind(found.combined || !found.outcomes ? found : { ...found, outcomes: found.outcomes.filter(({ within }) => !within) });
  const written = ({ text }: SummaryItem) => text.map((run) => typeof run === "string" ? run : run.b).join(""), beside = besideTheRest(f), all = [...beside, ...summaryItems(f).filter(({ at }) => at !== null)], kinds = beside.length ? SO_FAR_BESIDE : SO_FAR;
  const stay = before.flatMap((item) => all.find((now) => written(now).startsWith(written(item))) ?? []), there = new Set(stay.map(written));
  return [...stay, ...inShort(f).shown.filter((item) => (kinds.has(item.at!.kind) || beside.some((own) => written(own) === written(item))) && !there.has(written(item)))].slice(0, Math.max(MOST_SO_FAR, stay.length));
}

/** The sections that stand before everything is worked out (firstFindingSlices). */
const FIRST_SECTIONS: ReadonlySet<ReportSectionId> = new Set(["summary", "map", "variants", "durations", "steps"]);
/** Round ND: those sections and (round NF) the further ones complete by now, the summary with its figures but without what is still to be found. Round SB: `lines` of it are found already. */
export const firstSections = (f: ReportFindings, lines: readonly SummaryItem[] = []): ReportSection[] =>
  reportSections(f).filter(({ id }) => FIRST_SECTIONS.has(id) || f.complete?.includes(id)).map((section) => section.id === "summary" ? { ...section, blocks: [...section.blocks.filter(({ kind }) => kind === "figures"), ...(lines.length ? [{ kind: "list" as const, items: lines.map(({ text }) => text) }] : [])] } : section);

/** Lines of "In short" up to which they are one list, and those left for a list of their own. Round SE: with six lines first that set some cases apart, two or three are left more often, and 17 in one list had the step done twice before whose cases take longest. */
const SHORT_ENOUGH = 16, WORTH_A_LIST = 2;
/**
 * Round LM-C309: "In short" of 6,449 travel declarations was a list of 43 lines, and which path most cases take was the 31st. What the
 * Event log opens with comes first there now, with the log's figures; the rest of what was found stands below it under a heading.
 */
export function summaryBlocks(items: readonly SummaryItem[], opened: readonly SummaryItem[]): ReportBlock[] {
  const whole: ReportBlock[] = [{ kind: "list", items: items.map(({ text }) => text) }];
  if (items.length <= SHORT_ENOUGH) return whole;
  const written = ({ text }: SummaryItem) => JSON.stringify(text), shown = new Set(opened.map(written)), first = items.filter((item) => item.at === null || shown.has(written(item))), rest = items.filter((item) => !first.includes(item));
  return rest.length < WORTH_A_LIST ? whole : [{ kind: "list", items: first.map(({ text }) => text) }, ...alsoFound(rest)];
}

/**
 * Round LM-C310: below it stood 40 lines on what changed, how long cases take and which way they go, all mixed. Each has a heading of its own
 * where there are many; what only a line or two is about stays with the last.
 */
const FOR_HEADINGS = 10, UNDER_ONE = 3;
const IN_TIME = /^Since |^In (?:\p{Lu}\p{L}{2} )?\d{4}|^Cases .* started in |^\S+ of the cases started in | is new since | has not come since /u, LONG = /\btypically (?:wait|spend|take)|\btakes? (?:much )?(?:longer|less time|more than)|^Cases spend|\bdurations? read|\bwaits? /u;
function alsoFound(items: readonly SummaryItem[]): ReportBlock[] {
  const groups: [heading: string, items: SummaryItem[]][] = [["How long cases take", []], ["What changed over time", []], ["Which way cases go", []]];
  for (const item of items) { const text = plainText(item.text); groups[IN_TIME.test(text) ? 1 : LONG.test(text) || item.at?.view === "timing" && !/ go on to | comes instead /.test(text) ? 0 : 2][1].push(item); }
  const list = (own: readonly SummaryItem[]): ReportBlock => ({ kind: "list", items: own.map(({ text }) => text) }), told = groups.filter(([, own]) => own.length >= UNDER_ONE);
  if (items.length < FOR_HEADINGS || told.length < 2) return [{ kind: "subheading", text: "Also found" }, list(items)];
  const few = items.filter((item) => !told.some(([, own]) => own.includes(item)));
  return told.flatMap(([heading, own], at) => [{ kind: "subheading", text: `Also found: ${heading.charAt(0).toLowerCase()}${heading.slice(1)}` }, list(at === told.length - 1 ? [...own, ...few] : own)]);
}

/** The sections a log has something to say in, in the order of REPORT_SECTIONS. */
/** Round QQ: what made the slowest cases slow. */
function slowBlocks({ slowCases: slow, slowShared, data, duration }: ReportFindings): ReportBlock[] {
  if (!slow) return [];
  const names = data.activities.map((activity) => activity.name), shared = slow.reasons.map((reason, place) => { const words = slowSharedWords(reason, slowShared?.[place]).join("; "); return words.charAt(0).toUpperCase() + words.slice(1); }), common = shared.some(Boolean);
  return [
    { kind: "subheading", text: SLOW_PART },
    { kind: "text", small: true, text: [slowIntro(slow, duration)] },
    { kind: "table", columns: [{ header: "What made them slow" }, { header: "Slow cases", right: true }, { header: "After" }, { header: "Their wait", right: true }, { header: "Usual wait", right: true }, ...common ? [{ header: "What many of them share" }] : []],
      rows: slow.reasons.map((reason, place) => [reasonWords(reason, names), `${count(reason.cases.length)} (${shareText(reason.cases.length, slow.slow.length)})${inAll(reason) === null ? "" : `, in all ${shareText(inAll(reason)!, slow.slow.length)}`}`, ...reason.kind === "wait" ? [afterWords(reason, names), duration(reason.here), duration(reason.usual)] : ["", "", ""], ...common ? [shared[place]] : []]) },
  ];
}

export function reportSections(found: ReportFindings): ReportSection[] {
  const f = withWaitsBehind(withoutStepTexts(found));
  const { data, duration } = f, sections: ReportSection[] = [];
  const add = (id: ReportSectionId, blocks: ReportBlock[]) => {
    if (blocks.length) sections.push({ id, title: REPORT_SECTIONS.find((section) => section.id === id)!.title, blocks, ...(f.booked?.noProcess && OF_PROCESS.has(id) ? { asked: true as const } : {}) });
  };
  const measured = f.workingHours ? ` Durations count working hours only (${f.workingHours}).` : "";
  const name = (id: number) => data.activities[id]?.name ?? "?", summary = summaryItems(f);

  add("summary", [
    { kind: "figures", items: [
      { value: count(data.trace_count), label: "cases" }, { value: count(data.event_count), label: "events" },
      { value: count(data.activities.length), label: data.activities.length === 1 ? "step" : "different steps" }, { value: count(data.variants.length), label: data.variants.length === 1 ? "path" : "different paths" },
      ...(f.summary && f.summary.max > 0 ? [f.reached ? { value: duration(f.reached.summary.median), label: `typically to “${f.reached.name}”` } : { value: duration(f.summary.median), label: soFar(f) ? "typical duration so far" : "typical case duration" }] : []),
      ...(f.amount ? [{ value: amountText(f.amount.figures.total), label: `${f.amount.label}, total` }] : []),
    ] },
    ...summaryBlocks(inStories(summary, summary, data.variants), inShort(f).shown),
  ]);

  if (f.map) add("map", [
    { kind: "text", text: [`The steps and how often one directly follows another; thicker arrows are taken more often.${f.mapNote ? ` ${f.mapNote}` : ""}`], small: true },
    { kind: "picture", ...f.map },
  ]);

  // Where no two cases take the same path there is no common one (the summary says so).
  if (data.variants.some((variant) => variant.count > 1) || data.variants.length === 1) {
    const coverage = cumulativeCoverage(data.variants, data.trace_count), shown = data.variants.slice(0, ROWS);
    const timed = shown.some((variant) => variant.duration && variant.duration.count > 0) && !f.workingHours && !f.fromStarts;
    add("variants", [
      { kind: "table",
        columns: [{ header: "", right: true }, { header: "Path" }, { header: "Cases", right: true }, { header: "Share", right: true }, ...(timed ? [{ header: "Typical duration", right: true }] : [])],
        rows: shown.map((variant, index) => [String(index + 1), pathCell(data.variants, index, name), count(variant.count), shareCell(variant.count, data.trace_count),
          ...(timed ? [variant.duration && variant.duration.count > 0 ? duration(variant.duration.median) : "–"] : [])]) },
      ...(data.variants.length > ROWS ? [{ kind: "text" as const, small: true, text: [`The ${ROWS} most common of ${count(data.variants.length)} paths; together they cover ${shareText(coverage[ROWS - 1] ?? 0, 1)} of the cases.`] }] : []),
      ...oncePathBlock(data),
    ]);
  }

  const took = (f.reached?.summary ?? f.summary)!;
  if (f.summary && f.summary.max > 0) add("durations", [
    { kind: "text", text: [`From each case's ${f.fromStarts ? "first step's start to its last step's end" : "first to its last event"}.${measured}`], small: true },
    { kind: "figures", items: [
      { value: duration(took.median), label: f.reached ? "half are there within" : soFar(f) ? "half have taken this or less so far" : "half the cases finish within" }, { value: duration(took.p90), label: f.reached ? "nine in ten are there within" : soFar(f) ? "nine in ten this or less" : "nine in ten finish within" },
      { value: duration(took.mean), label: "average" }, { value: duration(took.max), label: "longest case" },
    ] },
    ...(f.reached ? [{ kind: "text" as const, small: true, text: [leaversNote(f.reached, f.summary.median, duration)] }] : []),
    ...(f.bucketsPicture ? [{ kind: "picture" as const, ...f.bucketsPicture }] : []),
    ...targetBlocks(f),
    ...periodBlocks(f),
    ...phaseBlocks(f),
    ...slowBlocks(f),
    ...changeBlocks(f),
    ...standingBlocks(f),
  ]);

  const roundsNote = rhythmNote(f.itsDays, data.activities.map(({ name }) => name));
  const waits: ReportBlock[] = [], even = f.stepDurations.length || f.amount && f.tied ? null : evenTimes(f.waits);
  // Round LM-C93: how much of a step's time it was paused, as Timing shows it.
  const held = f.stepDurations.some((step) => step.held);
  if (f.stepDurations.length) waits.push(
    { kind: "subheading", text: "How long each step takes" },
    { kind: "table", columns: [{ header: "Step" }, { header: "Times", right: true }, { header: "Typical", right: true }, { header: "Average", right: true }, { header: stepShareHeader(f.stepDurations), right: true }, ...(held ? [{ header: "On hold", right: true }] : [])],
      rows: f.stepDurations.slice(0, ROWS).map((step) => [step.activity, count(step.count), duration(step.median), duration(step.mean), shareCell(step.share, 1), ...(held ? [step.held ? shareCell(step.held, step.total) : "–"] : [])]) });
  else if (even) waits.push({ kind: "text", text: ["The time is spread evenly: from each step to the next it is typically ", { b: duration(even.shortest) === duration(even.longest) ? duration(even.longest) : `${duration(even.shortest)} to ${duration(even.longest)}` }, ", and no step stands out."] });
  else if (f.stays?.length) waits.push(
    { kind: "subheading", text: "How long cases stay at each step" },
    { kind: "text", small: true, text: [`From reaching a step to the case's next step, the longest in all first.${roundsNote ? ` ${roundsNote}` : ""}`] },
    { kind: "table", columns: [{ header: "Step" }, { header: "Times", right: true }, { header: "Typical", right: true }, { header: "Average", right: true }, { header: "Share of the time", right: true }],
      rows: f.stays.slice(0, ROWS).map((stay) => [stay.activity, count(stay.count), duration(stay.median), duration(stay.mean), shareCell(stay.share, 1)]) });
  // Round LM-C95: and what the cases waiting there on an average day are worth.
  const tied = f.amount && f.tied;
  if (f.waits.length && !even) waits.push(
    { kind: "subheading", text: "Where cases wait longest" },
    ...(f.answers?.length ? [{ kind: "text" as const, small: true, text: [answersNote(f.answers, duration)!] }] : []),
    ...(roundsNote ? [{ kind: "text" as const, small: true, text: [roundsNote] }] : []),
    ...(tied ? [{ kind: "text" as const, small: true, text: [`On an average day of the log, the cases in progress add up to ${namedWithUnit(f.amount!.label).say(amountText(roughly(tied.all)))} (${namedWithUnit(f.amount!.label).name}); the last column says how much of it waits where.`] }] : []),
    { kind: "table", columns: [{ header: "From" }, { header: "To" }, { header: "Times", right: true }, { header: "Typical wait", right: true }, { header: "Average wait", right: true }, { header: "Share of all waiting", right: true }, ...(tied ? [{ header: "Tied up", right: true }] : [])],
      rows: f.waits.slice(0, ROWS).map((wait) => [wait.from, wait.to, count(wait.count), duration(wait.median), duration(wait.mean), shareCell(wait.share, 1), ...(tied ? [amountText(tied.waits.get(`${wait.from}\u0000${wait.to}`) ?? 0)] : [])]) });
  if (f.setTimes?.length) waits.push({ kind: "subheading", text: PERIOD_PART }, { kind: "list", items: f.setTimes.map((item) => waitingPeriodSentence(item, data.activities.map((activity) => activity.name), duration)) });
  if (f.lasts?.length) waits.push(
    { kind: "subheading", text: LAST_PART },
    { kind: "text", small: true, text: ["Steps that go on side by side before another one can begin. The last column says how much sooner the cases that wait for more than one of them would go on, on average, if that one were there as soon as the others."] },
    { kind: "table", columns: [{ header: "Step" }, { header: "Waits for" }, { header: "Is the last in", right: true }, { header: "Then later by, typically", right: true }, { header: "Each case, on average", right: true }],
      rows: f.lasts.slice(0, ROWS).flatMap(({ to, cases, from }) => from.map((one, at) => [at ? "" : name(to), name(one.step), shareCell(one.cases, cases), one.cases ? duration(one.median) : "–", one.cases ? duration(one.each) : "–"])) });
  if (f.spans?.length) waits.push(
    { kind: "subheading", text: "Steps that wait for each other while others go on" },
    { kind: "text", small: true, text: ["Other steps often come between these, so the waits above show only parts of this time."] },
    { kind: "table", columns: [{ header: "From" }, { header: "To" }, { header: "Cases", right: true }, { header: "Half within", right: true }, { header: "Nine in ten within", right: true }],
      rows: f.spans.slice(0, ROWS).map((span) => [name(span.from), name(span.to), count(span.cases), duration(span.median), duration(span.p90)]) });
  if (waits.length && measured) waits.unshift({ kind: "text", small: true, text: [measured.trim()] });
  add("waits", waits);
  add("rules", ruleBlocks(f));

  const compared = (label: string, median: number, cases: string, others: string, otherCount: number, within?: PlacedTimes, numbers?: Parameters<typeof otherNumbersWords>[0], ends?: EndedOtherwise, from = ""): ReportText[] =>
    [{ b: label }, `: typically ${duration(median)} (${cases}), the others ${others} (${count(otherCount)})${ends ? `, ${endedOtherwiseWords(ends)}` : ""}${numbers ? `; ${otherNumbersWords(numbers, duration)}` : ""}.${within ? ` ${whereLongerWords(within, duration)}.` : ""}${from}`];
  const differences: ReportBlock[] = [];
  if (f.kindWays) differences.push({ kind: "list", items: [kindWaysSentence(f.kindWays, data.activities.map((activity) => activity.name))] });
  const only = f.onlyTheirs;
  if (only) differences.push({ kind: "list", items: [onlyTheirsSentence(only, data.activities.map((activity) => activity.name), duration)] });
  const besideTheirs = withoutTheirs(f), cases = [
    ...withoutOwnLonger(withoutLongerParts(longerBesideFew(f.few, f.longer), f.combined ?? []), f.atOwnSteps ?? []).map((item) => compared(item.reached ? `${item.label}, of those that get to the end` : item.label, item.median, counted(item.cases, "case"), duration(item.othersMedian), item.others, item.within, item.numbers, item.ends, originWords(f.origins, item.key, item.value))),
    ...besideTheirs.byStep.map((item) => compared(upper(item.label), item.median, counted(item.cases, "case"), duration(item.othersMedian), item.others)),
  ];
  const limits = f.outcomes?.filter(({ limit }) => limit) ?? [], outcomes = withoutPairs(outcomesOf(withoutFew(withoutKindWays(besideTheirs))), f.combined ?? []).filter(({ limit }) => !limit);
  if (limits.length) differences.push({ kind: "text", text: [`${limits.length === 1 ? "One step is" : "Some steps are"} for some cases only, by a number they carry:`] }, { kind: "list", items: limits.map((item) => {
    const [share, others] = outcomeShares(item);
    return [{ b: item.label }, `: ${movedLimit(item)[0]}${share} of the ${counted(item.cases, "case")} ${outcomeDeed(item, data.activities.map((activity) => activity.name))}, ${others} of the ${count(item.others)} others${movedLimit(item)[1]}.`];
  }) });
  if (f.few?.length) differences.push({ kind: "text", text: ["A few make much of it:"] }, { kind: "list", items: f.few.map((item) => fewSentence(item, data.activities.map((activity) => activity.name), duration, 12)) });
  if (outcomes.length) differences.push({ kind: "text", text: [`Cases go notably more or less often through some steps${outcomes.some(({ before }) => before !== undefined) ? ", or take them in another order," : ""} with (${stillCounted(f)}):`] }, { kind: "list", items: outcomes.map((item) => {
    const [share, others] = outcomeShares(item);
    const { cases, others: rest } = outcomeCounts(item), names = data.activities.map((activity) => activity.name);
    return [{ b: item.label }, `: ${share} of the ${counted(cases, "case")}${outcomeAmong(item, names)} ${outcomeDeed(item, names)}, ${others} of the ${count(rest)} others${furtherValues(item)}${furtherStep(item, data.activities.map((activity) => activity.name))}${comesWords(item, names, duration)}.${item.within || item.except ? ` ${whereWords(item)}` : ""}${!f.overview?.value.board && item.before === undefined && !item.after ? waitBehindWords(f.waitsBehind, item.label, item.step, names) : ""}`];
  }) });
  const ofCases = f.said?.filter(({ on }) => on === undefined) ?? [], ofSteps = withoutNextOfCases(f.said ?? [], f.combined ?? [], data.activities.map((activity) => activity.name), f.outcomes ?? []).filter(({ on }) => on !== undefined);
  if (ofCases.length) differences.push({ kind: "text", text: [`What came of the cases (${stillCounted(f)}):`] }, { kind: "list", items: ofCases.map(saidOutcomeSentence) });
  if (ofSteps.length) differences.push({ kind: "text", text: ["What came of single steps:"] }, { kind: "list", items: ofSteps.map(saidOutcomeSentence) });
  if (f.results?.length) differences.push({ kind: "text", text: ["More of the results are bad with:"] }, { kind: "list", items: f.results.map(resultsSentence) });
  if (f.combined?.length) differences.push({ kind: "text", text: [`${combinedHead(f.combined)}:`] }, { kind: "list", items: f.combined.map((item) => causeSentence(item, data.activities.map((activity) => activity.name), duration)) });
  for (const [head, items] of [["Cases that leave a step out go on otherwise than those of the same kind that do it:", f.skippedSteps?.filter((item) => !item.extra && !byEarly(f, item))], ["Cases that take a step only some do go on otherwise than those of the same kind without it:", f.skippedSteps?.filter(({ extra }) => extra)]] as const)
    if (items?.length) differences.push({ kind: "text", text: [head] }, { kind: "list", items: items.map((item) => skippedStepSentence(item, data.activities.map((activity) => activity.name))) });
  if (f.lateOutcomes?.length) differences.push({ kind: "text", text: ["Cases that waited long go on otherwise than the quicker ones of the same kind:"] }, { kind: "list", items: f.lateOutcomes.map((item) => lateOutcomeSentence(item, data.activities.map((activity) => activity.name))) });
  if (f.readings?.length) differences.push({ kind: "text", text: ["What comes of cases by what was read on the way:"] }, { kind: "list", items: f.readings.map((item) => readingSentence(item, data.activities.map((activity) => activity.name))) });
  for (const [head, items] of [["Steps nobody did for some time, while cases waited for them:", f.standstills?.filter(({ whose }) => !whose)], ["People or machines that did nothing for some time, while cases waited for them:", f.standstills?.filter(({ whose }) => whose)]] as const)
    if (items?.length) differences.push({ kind: "text", text: [head] }, { kind: "list", items: items.map((item) => standstillSentence(item, data.activities.map((activity) => activity.name), f.clock, duration)) });
  const begun = newStepsBesides(f.newSteps ?? [], f.changes);
  if (begun.length) differences.push({ kind: "text", text: ["Steps that came in while the log went on:"] }, { kind: "list", items: begun.map((item) => newStepSentence(item, data.activities.map((activity) => activity.name), f.clock)) });
  if (toldPlans(f.onPlan).length) differences.push({ kind: "text", text: ["Steps come later than they were planned for:"] }, { kind: "list", items: toldPlans(f.onPlan).map((item) => onPlanSentence(item, data.activities.map((activity) => activity.name))) });
  if (f.overdue?.length || f.leftOut) differences.push({ kind: "text", text: ["Cases whose day has passed without what was due:"] }, { kind: "list", items: [...(f.overdue ?? []).map(overdueSentence), ...f.leftOut ? [leftOutOverdueText(f.leftOut)] : []] });
  if (heldUpOf(f).length) differences.push({ kind: "text", text: ["Cases that are still at a step others of their time have gone on from:"] }, { kind: "list", items: heldUpOf(f).map((item) => heldUpSentence(item, data.activities.map((activity) => activity.name), duration)) });
  // Round SY: not those told below as done on that day of the week only, as on Timing.
  const onSetDays = (f.setDays ?? []).filter(({ step }) => !f.weekTimes?.some((item) => item.kind === "days" && !item.by && !item.where && item.step === step));
  if (onSetDays.length) differences.push({ kind: "text", text: ["Steps that all cases take on a few set days:"] }, { kind: "list", items: onSetDays.map((item) => setDaysSentence(item, data.activities.map((activity) => activity.name), duration)) });
  for (const [head, own] of [["Steps that wait for a day the case names:", f.itsDays?.filter(({ every }) => !every)], ["Steps that come on a rhythm:", f.itsDays?.filter(({ every }) => every)]] as const)
    if (own?.length) differences.push({ kind: "text", text: [head] }, { kind: "list", items: own.map((item) => itsDaySentence(item, data.activities.map((activity) => activity.name), duration)) });
  if (f.shortBefore?.length) differences.push({ kind: "text", text: ["What comes of steps done shortly before a day the case names:"] }, { kind: "list", items: f.shortBefore.map((item) => shortBeforeSentence(item, data.activities.map((activity) => activity.name))) });
  if (f.farAhead?.length) differences.push({ kind: "text", text: ["How far ahead cases began of a day they name:"] }, { kind: "list", items: f.farAhead.map((item) => farAheadSentence(item, data.activities.map((activity) => activity.name))) });
  if (f.oneWay?.goes && f.oneWay.with.length) differences.push({ kind: "text", text: [`What ${f.oneWay.goes.label} it is more often:`] }, { kind: "list", items: f.oneWay.with.map(goesWithSentence) });
  if (f.growing?.length) differences.push({ kind: "text", text: ["Ever more cases wait for some steps:"] }, { kind: "list", items: f.growing.map((item) => growingSentence(item, data.activities.map((activity) => activity.name), f.clock, duration)) });
  if (f.queues?.length) differences.push({ kind: "text", text: ["Some steps keep cases waiting because many wait for them at once:"] }, { kind: "list", items: f.queues.map((item) => [...queueSentence(item, data.activities.map((activity) => activity.name), duration), ` ${queueMostWords(item, f.clock)}`]) });
  if (f.weekTimes?.length) differences.push({ kind: "text", text: ["At some times of the day, the week or the month it goes otherwise:"] }, { kind: "list", items: weekLines(f.weekTimes, data.activities.map((activity) => activity.name), duration) });
  const ownLines = (f.atOwnSteps ?? []).map((item) => ownStandOutSentence(item, Boolean(f.started), data.activities.map((activity) => activity.name), duration)).filter((line) => line !== null);
  if (ownLines.length) differences.push({ kind: "text", text: ["At all steps with a value together it takes notably longer or shorter:"] }, { kind: "list", items: ownLines });
  if (cases.length) differences.push({ kind: "text", text: ["Cases take notably longer or shorter with:"] }, { kind: "list", items: cases });
  const waiting = withoutWaitParts(waitsBesideFew(f.few, f.waitingLonger), f.combined ?? []);
  if (waiting.length) differences.push({ kind: "text", text: ["Cases wait notably longer or shorter with:"] }, { kind: "list", items: waiting.map((item) => [
    { b: item.label }, `, ${waitWords(item, data.activities.map((activity) => activity.name))}: typically ${duration(item.median)} (${counted(item.cases, "case")}), the others ${duration(item.othersMedian)} (${count(item.others)})${item.numbers ? `; ${otherNumbersWords(item.numbers, duration)}` : ""}.${item.further ? ` Also ${item.median > item.othersMedian ? "longer" : "shorter"} ${furtherWaitWords(item, data.activities.map((activity) => activity.name), duration)}.` : ""}${item.within ? ` ${whereLongerWords(item.within, duration)}.` : ""}${f.longer.some(({ key, value }) => key === item.key && value === item.value) ? "" : originWords(f.origins, item.key, item.value)}`,
  ]) });
  const lying = f.longTails?.length ? tailsUntold(f, data.activities.map((activity) => activity.name), duration, summaryItems({ ...f, longTails: [] }).map((item) => plainText(item.text))) : [];
  if (lying.length) differences.push({ kind: "text", text: ["Some cases wait far longer, though most like them wait no longer than the others:"] }, { kind: "list", items: lying.map((item) => longTailSentence(item, data.activities.map((activity) => activity.name))) });
  // Round LM-C143: who is slow at some hours or days only is told of with those, above.
  const stepsLonger = f.stepsLonger?.filter(({ when }) => !when || !f.weekTimes?.length) ?? [];
  if (stepsLonger.length) differences.push({ kind: "text", text: ["Steps take notably longer or shorter with:"] }, { kind: "list", items: stepsLonger.map(({ step, reason, too, numbers }) => reason.pace ? paceSentence({ step, reason, too }, data.activities.map((activity) => activity.name), duration) : [
    { b: reason.short }, `: “${name(step)}” typically takes ${duration(reason.median)} (${counted(reason.times, "time")}), its other times ${duration(reason.othersMedian)} (${count(reason.others)})${reason.same ? sameWords(reason.same) : ""}${numbers ? `; ${otherNumbersWords(numbers, duration)}` : ""}`,
    too ? `, and so ${too.length === 1 ? "does" : "do"} ${stepsTooWords(too.map((other) => other.step), data.activities.map((activity) => activity.name))}.` : ".",
  ]) });
  const higher = toldNumbers(f);
  if (higher.length) differences.push({ kind: "text", text: ["Some numbers are notably higher or lower with:"] }, { kind: "list", items: higher.map(numberLine) });
  if (differences.length) differences.push({ kind: "text", small: true, text: ["Differences go together with these values; they need not be caused by them."] });
  add("differences", differences);

  // Round LM-C164: how many get how far, in a log whose cases leave off all along the way.
  const far = f.endings?.stopped?.along ? howFarBlocks(f.endings.stopped) : [], board = !f.comparison && f.overview?.value.board;
  if (far.length && !board) add("ends", far);
  if (f.comparison) add("comparison", [...sinceBlocks(f), ...comparisonBlocks(f, f.comparison)]);
  else if (f.overview) add(f.overview.value.board ? "ends" : "comparison", [...(board ? far : []), ...sinceBlocks(f), ...overviewBlocks(f, f.overview)]);

  if (f.workPictures.length) add("work", [
    ...(f.workNote ? [{ kind: "text" as const, text: f.workNote }] : []),
    ...f.workPictures.flatMap(({ title, picture }): ReportBlock[] => [{ kind: "subheading", text: title }, { kind: "picture", ...picture }]),
  ]);

  const activities = data.activities.map((activity, id) => ({ ...activity, id })).sort((a, b) => b.count - a.count || a.id - b.id);
  const steps = activities.slice(0, 2 * ROWS), rework = steps.some((step) => step.rework_cases !== undefined);
  add("steps", steps.length ? [
    { kind: "table",
      columns: [{ header: "Step" }, { header: "Events", right: true }, { header: "Share", right: true }, { header: "Cases start with it", right: true }, { header: "Cases end with it", right: true }, ...(rework ? [{ header: "Cases repeating it", right: true }] : [])],
      rows: steps.map((step) => [step.name, count(step.count), shareCell(step.count, data.event_count), count(step.start_count), count(step.end_count), ...(rework ? [count(step.rework_cases ?? 0)] : [])]) },
    ...(activities.length > steps.length ? [{ kind: "text" as const, small: true, text: [`The ${steps.length} most frequent of ${count(activities.length)} steps.`] }] : []),
    ...(f.stepResults ? stepResultBlocks(f.stepResults, data.activities.map((activity) => activity.name)) : []),
  ] : []);

  const people = [...(data.resources?.resources ?? [])].sort((a, b) => b.event_count - a.event_count);
  if (people.length) {
    const total = people.reduce((sum, person) => sum + person.event_count, 0), work = f.resourceWork, waits = f.booked?.noProcess ? null : f.resourceWaits ?? null, shown = people.slice(0, ROWS), all = people.map((person) => person.name), names = data.activities.map((activity) => activity.name);
    const oneOwner = f.oneOwner ?? oneOwnerLog(data.resources), ends = f.ownerEnds ?? null, mostWaited = waits && !oneOwner && longestWaitedSentence(waits, all, names, f.duration, f.itsDays), worked = waits && workedSentence(waits, all, f.duration), said = waits ? [...(worked ? [worked] : []), ...(mostWaited ? [mostWaited] : []), ...slowHandsLines(waits.slow, f.weekTimes ?? [], all, names, f.duration, f.stepsLonger ?? []), ...(waits.larger ?? []).map((item) => largerJobsSentence(item, all, names, f.duration)), ...waits.next.filter((next) => !toldOfThen(f.combined, next)).map((next) => handsNextSentence(next, all, names))] : [];
    add("resources", [
      ...(f.booked ? bookedBlocks(f.booked) : []),
      // Round LM-C114: whom the cases wait for, and who takes longer at a step than the others who do it.
      ...(said.length ? [{ kind: "list" as const, items: said }] : []),
      { kind: "table",
        columns: [{ header: "Resource" }, { header: "Events", right: true }, { header: "Share", right: true }, ...(work ? [{ header: "Cases", right: true }] : []), ...(waits ? [{ header: "Cases' time waiting for them", right: true }, { header: "Typical wait", right: true }] : []), ...(waits?.worked ? [{ header: "Their work on them", right: true }, { header: "Typical work", right: true }] : []), ...(work || ends ? [{ header: ends ? "How their cases end" : "Main steps" }] : [])],
        rows: shown.map((person) => {
          const own = work?.get(person.name), wait = waits?.of.get(person.name.trim().toLowerCase());
          return [person.name, count(person.event_count), shareCell(person.event_count, total),
            ...(work ? [own ? count(own.cases) : "–"] : []), ...(waits ? [wait?.sum ? shareText(wait.sum, waits.total) : "–", wait?.sum ? f.duration(wait.typical) : "–"] : []), ...(waits?.worked ? [wait?.work ? shareText(wait.work.sum, waits.total) : "–", wait?.work ? f.duration(wait.work.typical) : "–"] : []), ...(ends ? [ends.has(person.name) ? endsText(ends.get(person.name)!, names) : "–"] : work ? [own?.steps.map((step) => step.name).join(", ") ?? ""] : [])];
        }) },
      ...(people.length > shown.length ? [{ kind: "text" as const, small: true, text: [`The ${shown.length} busiest of ${count(people.length)}; together they did ${shareText(shown.reduce((sum, person) => sum + person.event_count, 0), total)} of the events.`] }] : []),
      ...systemBlocks(f),
    ]);
  }
  return sections.sort((a, b) => order(a.id) - order(b.id));
}

/** Round LM-C270: who worked how long in each month, and what it came to. */
/** Lines of each of the two further tables of a time sheet. */
const SHEET_LINES = 15;
function bookedBlocks(booked: Booked): ReportBlock[] {
  const { measures, gaps, budgets } = booked, own = sheetSentences(booked), small = (text: string): ReportBlock => ({ kind: "text", small: true, text: [text] }), money = (value: number) => budgets?.hours ? bookedText({ hours: true }, value) : amountText(value);
  return [
    ...measures.filter(({ billable }) => !billable).slice(0, 3).flatMap((measure): ReportBlock[] => {
      const { head, rows, left } = bookedPage(booked, measure);
      return [{ kind: "subheading", text: measureTitle(booked, measure) }, { kind: "table", columns: head.map((header, at) => ({ header, ...(at ? { right: true } : {}) })), rows },
        ...(left ? [small(`The latest ${booked.periods.length - left} of ${booked.periods.length} ${booked.unit}s; “All” is of all of them.`)] : [])];
    }),
    ...(budgets ? [{ kind: "subheading" as const, text: budgetsTitle(budgets) }, { kind: "table" as const,
      columns: [{ header: budgets.of ?? "Case" }, { header: "Booked", right: true }, { header: budgets.label, right: true }, { header: "Used", right: true }, { header: "Over since" }],
      rows: budgets.lines.slice(0, SHEET_LINES).map((line) => [line.name, money(line.spent), money(line.budget), budgetPart(line), line.since === null ? "–" : dayName(line.since)]) },
    ...(budgets.lines.length > SHEET_LINES ? [small(`The ${SHEET_LINES} of ${count(budgets.lines.length)} that have used the most of theirs.`)] : [])] : []),
    ...(gaps && own.gaps ? [{ kind: "subheading" as const, text: GAPS_TITLE }, { kind: "table" as const, columns: [{ header: "Person" }, { header: "Weeks", right: true }, { header: "Which" }],
      rows: gaps.filter(({ weeks }) => weeks.length).slice(0, SHEET_LINES).map(({ name, weeks }) => [name, count(weeks.length), gapWords(weeks)]) }, small("Weeks in which most of the others have entries: a holiday, or not written down.")] : []),
  ];
}

/** Round LM-C316: how each step comes out: how often it goes wrong, and how many cases have it right at the first go. */
function stepResultBlocks(results: StepResults, names: readonly string[]): ReportBlock[] {
  const rows = resultsByStep(results), shown = rows.slice(0, 2 * ROWS), refused = onlyRefused(results);
  return [{ kind: "subheading", text: `How each step comes out, by its ${results.column}` },
    { kind: "table", columns: [{ header: "Step" }, { header: "Times", right: true }, { header: refused ? "Turned down" : "Bad", right: true }, { header: "Share", right: true }, { header: refused ? "Through at the first go" : "Right at the first go", right: true }, { header: "Most often" }],
      rows: shown.map((item) => [names[item.step], count(item.times), count(item.bad), shareCell(item.bad, item.times), shareCell(item.cases - item.firstBad, item.cases), item.worst ?? ""]) },
    ...(rows.length > shown.length ? [{ kind: "text" as const, small: true, text: [`The ${shown.length} of ${count(rows.length)} steps that ${refused ? "are turned down" : "go wrong"} most often.`] }] : [])];
}

/** Round LM-C316: how far apart two shares are at most that are one finding, counted by times and by cases. */
const ONE_FINDING = 0.04;
/**
 * Round LM-C316: "31% of the times “Functional Test” is done with Fixture “FX-3” its Result is “FAIL”" and "32% of the cases with Fixture “FX-3” on “Functional Test” go through
 * “Rework”" is one thing: what fails goes there. The result says why, so what follows on it is not told beside it.
 */
const followsResult = (said: ReportFindings["said"], step: string | undefined, label: string, held: number, others: number): boolean => Boolean(said?.some((item) =>
  item.on !== undefined && item.on === step && !item.next && resultKind(item.value) === "bad" && item.label.toLowerCase() === label.toLowerCase() && [held, 1 - held].some((share, less) => Math.abs(item.held / item.cases - share) <= ONE_FINDING && Math.abs(item.othersHeld / item.others - (less ? 1 - others : others)) <= ONE_FINDING)));

/** Round LM-C180: whether it is told of one, and only of some hours or days: Dev's samples have to be prepared again where they were prepared at night, not "more often after Dev". Round SX: or after this step, whatever they did before: "after “Out for delivery” by CityFlitzer “Nobody at home” comes next more often" was said again. */
const toldOfThen = (combined: ReportFindings["combined"], { step, then, people }: HandsNext): boolean => people.length === 1 && Boolean(combined?.some(({ causes, comes }) =>
  comes && (comes.again ? comes.step === step && then === step : comes.step === then || comes.twin === then) && causes.some((cause) => cause.kind === "when") && causes.some((cause) => cause.kind === "who" && (cause.step === step || comes.instead?.from === step) && cause.name.trim().toLowerCase() === people[0].name.trim().toLowerCase())));

/** Round LM-C112: what systems do of each step, those most left to people first. */
function systemBlocks(f: ReportFindings): ReportBlock[] {
  if (!f.systems) return [];
  const { work, named, outsiders } = f.systems, said = handWords(work), names = f.data.activities.map((activity) => activity.name), shown = work.steps.slice(0, ROWS);
  return [
    { kind: "subheading", text: "People and systems" },
    { kind: "list", items: systemSentences(work, named, names, f.duration, outsiders) },
    { kind: "table", columns: [{ header: "Step" }, { header: `By ${said.people}`, right: true }, { header: "By systems", right: true }, ...(work.outside ? [{ header: "By people outside", right: true }] : []), { header: "Systems' share", right: true }, { header: `Cases ${said.people} did only this step of`, right: true }],
      rows: shown.map(({ step, people, system, outside, nobody, only }) => [names[step], count(people), count(system), ...(work.outside ? [count(outside)] : []), shareCell(system, people + system + outside + nobody), only ? count(only) : "–"]) },
    ...(work.steps.length > shown.length ? [{ kind: "text" as const, small: true, text: [`The ${shown.length} steps ${said.people} do most often, of ${count(work.steps.length)}.`] }] : []),
  ];
}

/** Round LM-C152: what became of the cases of the earlier export, and what is new. */
function sinceBlocks({ since }: ReportFindings): ReportBlock[] {
  return since?.rows.length ? [
    { kind: "subheading", text: `Since ${since.day}` },
    { kind: "text", text: [{ b: since.names[1] }, " goes on from ", { b: since.names[0] }, `, which ends on ${since.day}: ${since.head}.`] },
    { kind: "table", columns: [{ header: "What the cases did" }, { header: "Cases", right: true }, { header: "Of those open then", right: true }, { header: "" }],
      rows: since.rows.map(({ what, cases, of, more }) => [what, count(cases.length), of ? shareCell(cases.length, of) : "", more]) },
    { kind: "subheading", text: "The two side by side" },
  ] : [];
}

/** Two groups of cases side by side: the sentences and figures of the Compare view, and its first rows. */
function comparisonBlocks(f: ReportFindings, { compared, names, given, byDuration, byEnd, begunBefore }: ReportComparison): ReportBlock[] {
  const { duration } = f, [a, b] = compared.groups, steps = compared.names, time = (seconds: number) => Number.isNaN(seconds) ? "–" : duration(seconds);
  const timed = a.timed > 0 && b.timed > 0 && (a.max > 0 || b.max > 0), took = Math.max(a.median, b.median), spent = (seconds: number) => hardlyAny(seconds, took) ? "0" : duration(seconds);
  const heads: ReportColumn[] = names.map((name) => ({ header: name.short, right: true }));
  // A few minutes beside days say nothing on a page.
  const gapOf = (item: { perCase: Pair<number> }) => Math.abs(item.perCase[0] - item.perCase[1]), least = 0.01 * gapOf(compared.times[0] ?? { perCase: [0, 0] });
  const open = eachTime(compared, given), { far } = compared, each = timed && open ? timesEach(compared).slice(0, ROWS) : [], times = timed && !open ? compared.times.filter((item) => item.notable && gapOf(item) >= least).slice(0, ROWS) : [], kinds = compared.kinds.filter((item) => item.notable).slice(0, ROWS), taken = compared.steps.filter((item) => !isGiven(given, item.step) && (item.notable || item.notableAgain)).slice(0, ROWS);
  const numbers = (compared.numbers ?? []).filter((item) => item.notable).slice(0, ROWS), hands = compared.hands.filter((item) => item.notable).slice(0, ROWS), next = compared.next.filter((item) => item.notable && !isGiven(given, item.from) && !isGiven(given, item.to)).slice(0, ROWS), { ends } = compared;
  return [
    { kind: "text", text: [`${count(compared.all?.[0] ?? a.cases)} beside ${count(compared.all?.[1] ?? b.cases)} cases: ${names[0].words} and ${names[1].words}.${f.workingHours ? ` Durations count working hours only (${f.workingHours}).` : ""}`] },
    { kind: "list", items: comparisonSentences(compared, names, { duration, share: shareText, given, byDuration, byEnd, ...(names[0].words === FILTER_NAMES[0].words ? { keptBy: f.filters } : {}) }) },
    ...(begunBefore ? [{ kind: "text" as const, small: true, text: [begunBefore] }] : []),
    { kind: "table", columns: [{ header: "" }, ...heads], rows: [
      ...(compared.all ? [["Cases", ...compared.all.map(count)]] : []),
      [compared.all ? HELD_BESIDE : "Cases", count(a.cases), count(b.cases)],
      ...(timed ? durationFigures(compared, time) : []),
      ["Steps per case", (Math.round(a.steps * 10) / 10).toLocaleString("en-US"), (Math.round(b.steps * 10) / 10).toLocaleString("en-US")],
      ["Do a step more than once", shareCell(a.repeating, a.cases), shareCell(b.repeating, b.cases)],
      ...compared.targets.map(({ target, kept }) => [targetHead(target), ...kept.map(keptCell)]),
      ...(compared.amount ? amountLines(compared.amount) : []),
    ] },
    ...(far ? [
      { kind: "subheading" as const, text: "How far they get" },
      { kind: "text" as const, small: true, text: ["The share of the cases that come to each step, and of those the share that leave off there."] },
      { kind: "table" as const, columns: [{ header: "Step" }, ...heads, ...names.map((name) => ({ header: `Leave off: ${name.short}`, right: true }))],
        rows: far.steps.map((step, at) => [steps[step], ...far.groups.map(({ came, of }) => shareCell(came[at], of[at])), ...far.groups.map(({ left, past }) => left[at] ? shareCell(left[at], past[at]) : "–")]) },
    ] : []),
    ...(compared.rules.length ? [
      { kind: "subheading" as const, text: "How they keep the rules" },
      { kind: "text" as const, small: true, text: ["The share of the cases a rule is for that break it."] },
      { kind: "table" as const, columns: [{ header: "Rule" }, ...heads], rows: compared.rules.slice(0, ROWS).map(({ rule, kept }) => [ruleWords(rule), ...kept.map(({ met, missed }) => smallShare(missed, met + missed))]) },
    ] : []),
    ...(times.length ? [
      { kind: "subheading" as const, text: "Where the difference comes from" },
      { kind: "text" as const, small: true, text: ["The time an average case spends, the largest difference first; small ones, and those no larger than chance, are left out."] },
      { kind: "table" as const, columns: [{ header: "Time" }, ...heads, { header: "Difference", right: true }],
        rows: times.map((item) => { const gap = item.perCase[0] - item.perCase[1]; return [upper(timeWords(item, steps)), spent(item.perCase[0]), spent(item.perCase[1]), `${gap > 0 ? "+" : "−"}${spent(Math.abs(gap))}`]; }) },
    ] : []),
    ...(timed && compared.phases ? [
      { kind: "subheading" as const, text: "How long they are in each phase" },
      { kind: "text" as const, small: true, text: [open ? "What each time in a phase typically took where it is over." : "The time an average case spends in each phase of the process."] },
      { kind: "table" as const, columns: [{ header: "Phase" }, ...heads, ...(open ? [] : [{ header: "Difference", right: true }])],
        rows: compared.phases.map(({ name, perCase, median }) => { const gap = perCase[0] - perCase[1]; return open ? [name, ...median.map(time)] : [name, spent(perCase[0]), spent(perCase[1]), hardlyAny(gap, took) ? "0" : `${gap > 0 ? "+" : "−"}${duration(Math.abs(gap))}`]; }) },
    ] : []),
    ...(each.length ? [
      { kind: "subheading" as const, text: "How long each step is waited for" },
      { kind: "text" as const, small: true, text: [`${eachTimeWhy(compared, names, given)}What each time typically took where it is over, the widest difference first.`] },
      { kind: "table" as const, columns: [{ header: "Time" }, ...heads], rows: each.map((item) => [upper(timeWords(item, steps)), spent(item.median[0]), spent(item.median[1])]) },
    ] : []),
    ...(compared.slow?.rows.some(({ notable }) => notable) ? [
      { kind: "subheading" as const, text: "Why their slowest cases take so long" },
      { kind: "text" as const, small: true, text: [slowBesideIntro(compared.slow, names, duration)] },
      { kind: "table" as const, columns: [{ header: "What made them slow" }, ...heads], rows: compared.slow.rows.slice(0, ROWS).map(({ words, cases }) => [words, ...cases.map((own, side) => shareCell(own, compared.slow!.slow[side]))]) },
    ] : []),
    ...(kinds.length ? [
      { kind: "subheading" as const, text: "What kind of cases they are" },
      { kind: "text" as const, small: true, text: ["The share of the cases with a column's value, where the two differ beyond chance."] },
      { kind: "table" as const, columns: [{ header: "Column" }, { header: "Value" }, ...heads], rows: kinds.map((item) => [item.label, item.value, shareCell(item.cases[0], item.of[0]), shareCell(item.cases[1], item.of[1])]) },
    ] : []),
    ...(numbers.length ? [
      { kind: "subheading" as const, text: "What they typically have" },
      { kind: "text" as const, small: true, text: ["What a typical case has of each number (on average, where these are few and small), where the two differ beyond chance."] },
      { kind: "table" as const, columns: [{ header: "Number" }, ...heads], rows: numbers.map((item) => numberRow(item)) },
    ] : []),
    ...(hands.length ? [
      { kind: "subheading" as const, text: "Who does the steps" },
      { kind: "text" as const, small: true, text: ["Of the cases in which somebody is named for the step, the share in which it is this one, where the two differ beyond chance."] },
      { kind: "table" as const, columns: [{ header: "Step" }, { header: "Who" }, ...heads], rows: handsTogether(hands).map(({ steps: own, who, cases, of }) => [handSteps(own, steps), who, shareCell(cases[0], of[0]), shareCell(cases[1], of[1])]) },
    ] : []),
    ...(ends.steps.some(({ notable }) => notable) ? [
      { kind: "subheading" as const, text: "How they end" },
      { kind: "text" as const, small: true, text: [`The share of the cases that are over${ends.running[0] + ends.running[1] ? ` (${count(ends.running[0])} and ${count(ends.running[1])} probably still run)` : ""}, by the step they end with.`] },
      { kind: "table" as const, columns: [{ header: "Ends with" }, ...heads], rows: ends.steps.slice(0, ROWS).map(({ step, cases }) => [steps[step], shareCell(cases[0], ends.over[0]), shareCell(cases[1], ends.over[1])]) },
    ] : []),
    ...(taken.length ? [
      { kind: "subheading" as const, text: "What each does" },
      { kind: "text" as const, small: true, text: ["The share of the cases that go through a step, where the two differ beyond chance."] },
      { kind: "table" as const, columns: [{ header: "Step" }, ...heads, { header: `Repeat it: ${names[0].short}`, right: true }, { header: `Repeat it: ${names[1].short}`, right: true }],
        rows: taken.map((item) => [steps[item.step], shareCell(item.cases[0], a.cases), shareCell(item.cases[1], b.cases), shareCell(item.again[0], a.cases), shareCell(item.again[1], b.cases)]) },
    ] : []),
    ...(next.length ? [
      { kind: "subheading" as const, text: "What comes next" },
      { kind: "text" as const, small: true, text: ["Of the cases that come to a step, the share that go on to another right after it, where the two differ beyond chance."] },
      { kind: "table" as const, columns: [{ header: "From" }, { header: "On to" }, ...heads], rows: next.map(({ from, to, cases, of }) => [steps[from], steps[to], shareCell(cases[0], of[0]), shareCell(cases[1], of[1])]) },
    ] : []),
  ];
}

/** Round LM-C69: who keeps the targets, one row a target, or one for each value it differs by. */
function targetBlocks(f: ReportFindings): ReportBlock[] {
  const rows = (f.targets ?? []).flatMap(({ target, kept, values, lateAmount }) => {
    if (kept.met + kept.missed === 0) return [];
    const row = (what: string, within: string, own: TargetCount) => [what, within, count(own.met + own.missed), keptCell(own), count(own.missed), ...(f.amount ? [own === kept && lateAmount?.cases ? amountText(lateAmount.total) : ""] : [])];
    const what = targetHolds(target);
    return [row(what, targetLimit(target), kept), ...values.map((value) => row(`${what}, ${target.by!.label} ${value.value}`, value.words, value.kept))];
  });
  return rows.length ? [{ kind: "subheading", text: "Targets" }, { kind: "table", columns: [{ header: "Time" }, { header: "Target" }, { header: "Cases", right: true }, { header: "In time", right: true }, { header: "Late", right: true }, ...(f.amount ? [{ header: `${f.amount.label} of the late`, right: true }] : [])], rows },
    ...(f.targets ?? []).flatMap(({ target, why, bands }): ReportBlock[] => {
      const told = why ? lateSentences(why, target, f.duration) : [];
      return told.length || bands ? [
        { kind: "subheading", text: `Late cases: ${targetHolds(target)} ${target.due || target.by ? "" : "within "}${targetLimit(target)}` },
        ...(told.length ? [{ kind: "list" as const, items: told }] : []), ...(bands ? [{ kind: "picture" as const, ...bands }] : []),
      ] : [];
    })] : [];
}

/** Round LM-C109: each rule with its counts, and of those broken who does it, since when, and the latest cases. */
function ruleBlocks({ rules = [] }: ReportFindings): ReportBlock[] {
  const told = rules.filter(({ result: { kept, missing } }) => missing === null && kept.met + kept.missed > 0);
  return told.length ? [
    { kind: "table", columns: [{ header: "Rule" }, { header: "Cases", right: true }, { header: "Break it", right: true }, { header: "Share", right: true }],
      rows: told.map(({ result: { rule, kept } }) => [ruleWords(rule), count(kept.met + kept.missed), count(kept.missed), smallShare(kept.missed, kept.met + kept.missed)]) },
    ...told.filter(({ result }) => result.kept.missed).flatMap(({ result, often, over, latest }): ReportBlock[] => {
      const lines = brokenSentences(result, often, over);
      return [{ kind: "subheading", text: ruleWords(result.rule) }, ...(lines.length ? [{ kind: "list" as const, items: lines }] : []),
        { kind: "table", columns: [{ header: "Case" }, { header: "What happened" }, { header: "When" }], rows: latest.map(({ id, what, when }) => [id, what, when]) },
        ...(result.kept.missed > latest.length ? [{ kind: "text" as const, small: true, text: [`The latest ${latest.length} of ${count(result.kept.missed)}; the Excel figures hold them all.`] }] : [])];
    }),
  ] : [];
}

/** Round LM-C164: how many cases come to each step of the usual way, and how many go no further. */
function howFarBlocks({ along, total }: StoppedCases): ReportBlock[] {
  return along ? [
    { kind: "subheading", text: "How far the cases get" },
    { kind: "table", columns: [{ header: "Step" }, { header: "Cases that get there", right: true }, { header: "Of all", right: true }, { header: "Leave off there", right: true }, { header: "Of those that come to it", right: true }],
      rows: along.map(({ name, came, ids }) => [name, count(came), shareCell(came, total), ids.length ? count(ids.length) : "–", ids.length ? shareCell(ids.length, came) : "–"]) },
  ] : [];
}

/** Round LM-C95: the unfinished cases by the step they are at. */
const PHASE_PART = "How long cases are in each phase";
/** Round LM-C237: the phase that takes most of the time, who comes back to it, and where the unfinished cases are. */
function phaseSentences({ phases: found, duration }: ReportFindings): ReportText[][] {
  const rows = (found?.stays.rows ?? []).filter(({ over }) => over), [top] = [...rows].sort((a, b) => b.share - a.share);
  if (rows.length < 2 || !(top.share > 0)) return [];
  const open = [...found!.stays.rows].sort((a, b) => b.standing.length - a.standing.length)[0], standing = found!.stays.rows.reduce((sum, row) => sum + row.standing.length, 0);
  return [[`Cases spend most time in the phase `, { b: `“${top.name}”` }, `: typically ${duration(top.median)}, ${shareText(top.share, 1)} of all their time.`,
    ...(top.again.length >= COMES_BACK * top.cases ? [` ${upper(shareText(top.again.length, top.cases))} of those that come to it come back to it later${top.from ? `, mostly from “${top.from}”` : ""}.`] : []),
    ...(standing >= 5 ? [` Of the ${counted(standing, "unfinished case")}, ${count(open.standing.length)} ${open.standing.length === 1 ? "is" : "are"} in ${open === top ? "it" : `“${open.name}”`} now.`] : [])]];
}
/** The phases stand closer in the report than steps on the map, for a slide to hold them. */
const CLOSE = 50;
/** This share of the cases coming back to a phase is told beside how long it takes. */
const COMES_BACK = 0.1;
function phaseBlocks({ phases: found, duration }: ReportFindings): ReportBlock[] {
  if (!found) return [];
  const { stays, phases } = found, { rows } = stays, figures = phaseFigures(stays, duration), graph = phaseGraph(stays, figures), unused = new Set(graph.activities.flatMap(({ count: visits }, phase) => visits ? [] : [phase])), back = rows.some((row) => row.again.length), standing = rows.some((row) => row.standing.length);
  return [
    { kind: "subheading", text: PHASE_PART },
    { kind: "text", small: true, text: ["A case is in a phase from its first step there until it comes to a step of another one, waiting included."] },
    { kind: "table", columns: [{ header: "Phase" }, { header: "Cases", right: true }, { header: "Typical", right: true }, { header: "Average", right: true }, { header: "Share of the time", right: true }, ...(back ? [{ header: "Came back", right: true }] : []), ...(standing ? [{ header: "In it now", right: true }] : [])],
      rows: rows.map((row) => [row.name, count(row.cases), row.over ? duration(row.median) : "–", row.over ? duration(row.mean) : "–", shareCell(row.share, 1), ...(back ? [row.again.length ? `${count(row.again.length)} (${shareText(row.again.length, row.cases)})` : "–"] : []), ...(standing ? [row.standing.length ? count(row.standing.length) : "–"] : [])]) },
    { kind: "list", items: phases.map(({ name, steps }): ReportText[] => [{ b: name }, `: ${steps.slice(0, 8).join(", ")}${steps.length > 8 ? ` and ${count(steps.length - 8)} more steps` : ""}.`]) },
    // Round LM-C237: how cases go from one to the next, which a page has room for where forty steps are a tangle.
    ...(graph.edges.length ? [{ kind: "text" as const, small: true, text: ["How cases go from one phase to the next. In each box: the cases that come to it, and how long they typically are in it."] }, { kind: "picture" as const, ...mapPicture(computeLayout(graph, unused, CLOSE), figures, "phases") }] : []),
  ];
}
/** Round LM-C278: whether the cases that still go on are among those counted: where they last until something ends them, they are most of all. */
const stillCounted = (f: ReportFindings): string => casesLast(f.endings) ? "those that still go on are counted as well" : "those still running are not counted";
/** Whether how long cases take is how long they took so far: the filters keep unfinished ones alone, or they last until something ends them. */
const soFar = (f: ReportFindings): boolean => allStand(f) || casesLast(f.endings);
/** Round LM-C252: whether the filters keep (nearly) nothing but unfinished cases. */
const allStand = ({ allCases, standing, data }: ReportFindings): boolean => Boolean(allCases) && standingTotal(standing ?? []).cases >= ALL_STAND * data.trace_count;
/** "They stand at “Invoice registered” (50 cases, typically for 18.2 days so far) and “Block removed” (3, for 12 days)." */
function standSentence(standing: readonly StepStanding[], cases: number, duration: (seconds: number) => string): ReportText[] {
  const rows = [...standing].sort((a, b) => b.cases.length - a.cases.length), named = rows.slice(0, rows.length > STANDS ? STANDS - 1 : STANDS), others = rows.slice(named.length).reduce((sum, row) => sum + row.cases.length, 0);
  const every = rows.length === 1 && rows[0].cases.length === cases, last = named.length - 1 + Number(others > 0);
  return ["They stand at ", ...named.flatMap(({ activity, cases: own, median }, at): ReportText[] => [at === 0 ? "" : at === last ? " and " : ", ", { b: `“${activity}”` }, ` (${every ? "all" : at ? count(own.length) : counted(own.length, "case")}, ${at ? "" : "typically "}${median < 1 ? "just arrived" : `for ${duration(median)}${at ? "" : " so far"}`})`]), ...(others ? [` and ${count(others)} at other steps`] : []), "."];
}
function standingBlocks({ standing, amount, duration, data, comesNext, endings }: ReportFindings): ReportBlock[] {
  if (!standing?.length) return [];
  const total = standingTotal(standing), rows = standing.slice(0, ROWS), one = total.cases === 1, turns = comesNext ? turnsOf(standing, comesNext, null) : [];
  // Round LM-C197: what is tied up in them is money; that the parcels on their way weigh 5,323 in all says nothing.
  const named = amount && namedWithUnit(amount.label), money = amount && amountKind(amount.label) === 2;
  return [
    { kind: "subheading", text: "Where the unfinished cases are" },
    { kind: "text", text: [{ b: counted(total.cases, "case") }, ` (${shareText(total.cases, data.trace_count)}) ${standingWords(standing, casesLast(endings))} when the log ends.`,
      ...(money && total.carrying ? [` ${one ? "Its" : "Their"} ${named!.name} comes to `, { b: named!.say(amountText(total.worth)) }, "."] : []),
      ...(aheadWords(standing) ? [aheadWords(standing)] : []),
      ...(total.long ? [` ${total.long === total.cases ? one ? "It has" : "All of them have" : `${count(total.long)} of them ${total.long === 1 ? "has" : "have"}`} been there longer than nearly all others needed to go on.`] : [])] },
    { kind: "table", columns: [{ header: "Step they are at" }, { header: "Cases", right: true }, { header: "Longer than usual", right: true }, { header: "There for", right: true }, ...(amount ? [{ header: amount.label, right: true }] : []), ...(comesNext?.size ? [{ header: "Usually comes next" }] : [])],
      rows: rows.map((row) => [row.activity, count(row.cases.length), row.long ? count(row.long) : "–", stoodFor(row.median, duration), ...(amount ? [row.worth?.cases ? amountText(row.worth.total) : "–"] : []), ...(comesNext?.size ? [nextWords(row.cases, comesNext) || "–"] : [])]) },
    ...(standing.length > rows.length ? [{ kind: "text" as const, small: true, text: [`The first ${rows.length} of ${count(standing.length)} steps.`] }] : []),
    ...(turns.length ? [{ kind: "text" as const, small: true, text: ["Whose turn it usually is, by who did lately what comes next for such cases:"] },
      { kind: "table" as const, columns: [{ header: "Usually goes on with them" }, { header: "What comes next" }, { header: "Cases", right: true }, { header: "Longer than usual", right: true }, { header: "Waiting for", right: true }],
        rows: turns.slice(0, ROWS).map((row) => [row.activity, nextWords(row.cases, comesNext!) || "–", count(row.cases.length), row.long ? count(row.long) : "–", stoodFor(row.median, duration)]) }] : []),
    ...(turns.length > ROWS ? [{ kind: "text" as const, small: true, text: [`The first ${ROWS} of ${count(turns.length)}.`] }] : []),
  ];
}

/** Round LM-C69: the periods as a picture when cases take longer or shorter from one of them on, unless the comparison shows them. */
function periodBlocks(f: ReportFindings): ReportBlock[] {
  if (!f.periods?.change || f.overview?.label === "When they started") return [];
  const line = wholeChangeSentence(f.periods, f.changes, f.data.activities.map((activity) => activity.name), f.duration), drawn = periodsPicture(f.periods, f.duration);
  return line && drawn ? [{ kind: "subheading", text: "By when cases started" }, { kind: "text", text: line }, { kind: "picture", ...drawn }] : [];
}

/** Round LM-C103: what a part of the cases, or all of them, do otherwise than before, each finding with its periods as a picture. */
function changeBlocks({ changes: found, standstills, periods, data, duration }: ReportFindings): ReportBlock[] {
  if (!found) return [];
  const changes = withoutStandstillSpells(found, standstills);
  const names = data.activities.map((activity) => activity.name), blocks: ReportBlock[] = [];
  const shareBlocks = (list: readonly ShareChange[]) => { for (const share of list) blocks.push({ kind: "text", text: shareChangeSentence(share, names, duration) }, { kind: "picture", ...changePicture(share.periods.map((row) => ({ name: row.name, value: row.cases ? row.held / row.cases : 0, words: row.cases ? shareCell(row.held, row.cases) : "–", counted: row.usable || row.odd === true })), share.at, `Share of the cases that do, by ${periodsBy(share, names)}`, "share") }); };
  shareBlocks(limitMoves(changes));
  for (const part of changes.parts) blocks.push({ kind: "text", text: partChangeSentence(part, duration, names) }, { kind: "picture", ...changePicture(part.periods.map((row) => ({ name: row.name, value: row.mean, words: row.cases ? duration(row.mean) : "–", counted: row.usable || row.odd === true })), part.at, `Average duration of the ${part.group.name.words}, by when they started`, duration) });
  const spellBlocks = (list: readonly PassedSpell[]) => { for (const { text, periods: own, figure, what } of list) blocks.push({ kind: "text", text }, { kind: "picture", ...changePicture(own.map((row) => ({ name: row.name, value: row.value, words: figure === "cases" ? count(row.cases) : !row.cases ? "–" : figure === "share" ? shareCell(row.held!, row.cases) : duration(row.value), counted: row.usable })), (at) => own[at].within, what, figure === "cases" ? "count" : figure === "share" ? "share" : duration) }); };
  spellBlocks(passedSpells(changes, names, duration));
  const further = furtherTimes(periods, changes), valueBlocks = (list: readonly ValueChange[]) => { for (const change of list) blocks.push({ kind: "text", text: valueChangeSentence(change, names, duration) }, { kind: "picture", ...changePicture(change.periods.map((row) => ({ name: row.name, value: row.cases ? row.median : 0, words: row.cases ? valueText(change, row.median, duration) : "–", counted: row.usable || row.odd === true })), change.at, `${change.value.kind === "time" ? `Typical time ${timeWords(change.value, names)}` : `${change.value.label} of a typical case`}${change.group ? ` of the ${change.group.name.words}` : ""}, by when ${!change.started ? "they started" : "it began"}`, change.value.kind === "time" ? duration : "amount") }); };
  valueBlocks(further);
  shareBlocks(toldShares(changes));
  valueBlocks(changes.amounts);
  spellBlocks(passedShares(changes, names, duration));
  const pale = [...changes.parts, ...(changes.spells ?? []), ...(changes.passed ?? []), ...further, ...limitMoves(changes), ...shareChanges(changes), ...changes.amounts].some((item) => item.periods.some((row) => !row.usable && !("odd" in row && row.odd)));
  return blocks.length ? [{ kind: "subheading", text: "What changed" }, ...blocks, ...(pale ? [{ kind: "text" as const, small: true, text: ["The periods drawn paler are too recent: many of their cases still run or may yet go on when the log ends. They are not counted in the sentences."] }] : [])] : [];
}

/** The share of the cases that keep a target; a dash while none has finished. */
const keptCell = (kept: TargetCount) => kept.met + kept.missed ? shareCell(kept.met, kept.met + kept.missed) : "–";

/** What Minera reads from every log, not a column's name (case-groups.ts). */
const OWN_GROUPS: ReadonlySet<string> = new Set(["When they started", "The steps they take", "How they end", "Who worked on them"]);
/** Groups in the report's tables, and the times beside them. */
const OVERVIEW_ROWS = 20, OVERVIEW_TIMES = 4;

/** Every group side by side: how long its cases take, and the times the groups differ most at. */
function overviewBlocks(f: ReportFindings, { value, label }: { value: GroupOverview; label: string }): ReportBlock[] {
  const { duration } = f, time = (seconds: number) => Number.isNaN(seconds) ? "–" : hardlyAny(seconds, value.all.mean) ? "0" : duration(seconds);
  const last = value.smaller ? value.rows.slice(-1) : [], rows = [...value.rows.slice(0, value.smaller ? Math.min(OVERVIEW_ROWS, value.rows.length - 1) : OVERVIEW_ROWS), ...last], times = value.times.slice(0, OVERVIEW_TIMES), left = value.rows.length + value.more - rows.length;
  const worth = (own: AmountFigures | undefined) => value.amount ? [own?.cases ? amountText(own.total) : "–"] : [];
  const drawn = label === "When they started" ? periodsPicture(value, duration) : null, { board } = value, ended = board ? endsPicture(board) : null, unfinished = value.rows.some((row) => row.unfinished && !row.early), early = value.rows.some((row) => row.early && !row.halfway), halfway = value.rows.some((row) => row.halfway);
  return [
    // Round LM-C125: how the cases end is a part of its own, told without a detour over Compare.
    ...(board ? [] : [{ kind: "text" as const, text: [`Groups of cases (${OWN_GROUPS.has(label) ? label.charAt(0).toLowerCase() + label.slice(1) : `by ${label}`}), each beside all the others.${f.workingHours ? ` Durations count working hours only (${f.workingHours}).` : ""}`] }]),
    { kind: "list", items: overviewSentences(value, duration) },
    ...(ended ? [{ kind: "subheading" as const, text: "How they ended, by when they started" }, { kind: "picture" as const, ...ended }] : []),
    ...(board?.periods.some((period) => period.unfinished) ? [{ kind: "text" as const, small: true, text: ["Many cases of the periods drawn paler still run or may yet go on, and those over so soon may end otherwise than the rest will."] }] : []),
    ...(drawn ? [{ kind: "subheading" as const, text: "Average duration by when cases started" }, { kind: "picture" as const, ...drawn }] : []),
    ...(unfinished ? [{ kind: "text" as const, small: true, text: ["The periods drawn paler are too recent: many of their cases still run or may yet go on when the log ends, so they read shorter than they will be; nothing is said of them above."] }] : []),
    ...(early ? [{ kind: "text" as const, small: true, text: ["Of the periods marked “only those still open” the log holds just the cases that were not over when its own time began, so mostly the slow ones; nothing is said of them above."] }] : []),
    ...(halfway ? [{ kind: "text" as const, small: true, text: ["Many cases of the periods marked “under way before” had begun before the log does: it lacks their first steps, so they read shorter than they were; nothing is said of these periods above."] }] : []),
    ...(value.far?.ended ? [{ kind: "text" as const, small: true, text: ["How long they take is of the cases that get to the end: one that leaves off early was not quick."] }] : []),
    ...(value.beside ? [{ kind: "text" as const, small: true, text: [value.beside] }] : []),
    // Round SN: which of many groups these are is said where they are read, not after the last table.
    ...(value.smaller && left > 0 ? [{ kind: "text" as const, small: true, text: [`${count(rows.length - 1)} of the ${count(value.rows.length - 1)} with the most cases; the other ${count(value.smaller)} are together in the last row before all cases.`] }] : []),
    { kind: "table", columns: [{ header: label }, { header: "Cases", right: true }, ...(value.beside ? [{ header: HELD_BESIDE, right: true }] : []), { header: "Half finish within", right: true }, { header: "Average", right: true }, ...value.targets.map((target) => ({ header: targetHead(target), right: true })), ...(value.amount ? [{ header: `${value.amount}, total`, right: true }] : []), { header: board ? "Of those that are over" : "Against the others", right: true }],
      rows: [...rows.map((row) => [row.name.short, ...heldCells(row).map(count), time(row.median), time(row.mean), ...row.targets.map(keptCell), ...worth(row.amount), board ? endShare(board, row.id) : row.unfinished ? row.halfway ? "under way before" : row.early ? "only those still open" : row.recent ? "too recent" : "still running" : row.apart && Math.abs(row.gap) >= 60 ? `${row.gap > 0 ? "+" : "−"}${duration(Math.abs(row.gap))}` : "no notable difference"]),
        ["All cases", ...heldCells(value.all).map(count), time(value.all.median), time(value.all.mean), ...value.all.targets.map(keptCell), ...worth(value.all.amount), ""]] },
    ...(value.far ? [
      { kind: "subheading" as const, text: "How far they get" },
      { kind: "text" as const, small: true, text: ["The share of the cases that come to each step."] },
      { kind: "table" as const, columns: [{ header: label }, ...value.far.steps.map((step) => ({ header: value.names[step], right: true }))],
        rows: [...rows.flatMap(({ name, far }) => far ? [{ name: name.short, far: far as FarCounts }] : []), { name: "All cases", far: value.far.all }].map(({ name, far }) => [name, ...far.came.map((came, at) => far.of[at] ? shareCell(came, far.of[at]) : "–")]) },
    ] : []),
    ...(value.rules.length ? [
      { kind: "subheading" as const, text: "How they keep the rules" },
      { kind: "text" as const, small: true, text: ["The share of the cases a rule is for that break it."] },
      { kind: "table" as const, columns: [{ header: label }, ...value.rules.slice(0, OVERVIEW_TIMES).map((rule) => ({ header: ruleWords(rule), right: true }))],
        rows: [...rows.map((row) => [row.name.short, ...row.rules.slice(0, OVERVIEW_TIMES).map(({ met, missed }) => met + missed ? smallShare(missed, met + missed) : "–")]), ["All cases", ...value.all.rules.slice(0, OVERVIEW_TIMES).map(({ met, missed }) => smallShare(missed, met + missed))]] },
    ] : []),
    ...(value.doings ? [
      { kind: "subheading" as const, text: "What they do differently" },
      { kind: "text" as const, small: true, text: [`The share of the cases${value.all.running ? " that are over and" : " that"} go through each step, or do it more than once: the steps the groups differ most in.`] },
      { kind: "table" as const, columns: [{ header: label }, ...value.doings.doings.slice(0, OVERVIEW_TIMES).map((doing) => ({ header: doingHead(doing, value.names), right: true }))],
        rows: [...rows.map((row) => ({ name: row.name.short, own: value.doings!.rows.get(row.id) })), { name: "All cases", own: value.doings.all }].map(({ name, own }) => [name, ...value.doings!.doings.slice(0, OVERVIEW_TIMES).map((_, place) => own?.over ? shareCell(own.cases[place], own.over) : "–")]) },
    ] : []),
    ...(value.ends.length && rows.some((row) => row.ends.apart.some(Boolean)) ? [
      { kind: "subheading" as const, text: "How they end" },
      { kind: "text" as const, small: true, text: [`The share of the cases that are over, by the step they end with${value.all.running ? `; ${count(value.all.running)} probably still run` : ""}.`] },
      { kind: "table" as const, columns: [{ header: label }, ...value.ends.slice(0, OVERVIEW_TIMES).map((step) => ({ header: value.names[step], right: true }))],
        rows: [...rows.map((row) => [row.name.short, ...row.ends.cases.slice(0, OVERVIEW_TIMES).map((own) => row.ends.over ? shareCell(own, row.ends.over) : "–")]), ["All cases", ...value.all.ends.cases.slice(0, OVERVIEW_TIMES).map((own) => shareCell(own, value.all.ends.over))]] },
    ] : []),
    ...(board?.values.length ? [
      { kind: "subheading" as const, text: "Which cases end how" },
      { kind: "text" as const, small: true, text: [`The share of the cases with each value that end with each step; more or less often than those with another value${board.values.some(({ way }) => way) ? ", or those that came as far and went on without the step," : ""} where the figure has an arrow.`] },
      { kind: "table" as const, columns: [{ header: "Cases with" }, ...board.ends.slice(0, OVERVIEW_TIMES).map(({ name }) => ({ header: name, right: true }))],
        rows: [...board.values.map((own) => [`${own.column}: ${own.name}`, ...own.cases.slice(0, OVERVIEW_TIMES).map((cases, end) => `${own.apart[end] > 0 ? "↑ " : own.apart[end] < 0 ? "↓ " : ""}${shareCell(cases, own.over)}`)]), ["All cases", ...board.all.cases.slice(0, OVERVIEW_TIMES).map((cases) => shareCell(cases, board.all.over))]] },
    ] : []),
    ...(times.length && !board ? [
      { kind: "subheading" as const, text: "Where their time goes" },
      { kind: "text" as const, small: true, text: [`What an average case of each${value.far?.ended ? " that gets to the end" : ""} spends at the ${times.length === 1 ? "time" : `${times.length} times`} the groups differ most at.`] },
      { kind: "table" as const, columns: [{ header: label }, ...times.map((item) => ({ header: upper(timeWords(item, value.names)), right: true }))],
        rows: rows.map((row) => [row.name.short, ...times.map((_, index) => time(row.perCase[index]))]) },
    ] : []),
    ...(left > 0 && !value.smaller ? [{ kind: "text" as const, small: true, text: [`${count(left)} more groups are left out.`] }] : []),
  ];
}

const order = (id: ReportSectionId) => REPORT_SECTIONS.findIndex((section) => section.id === id);

/** The lines under the title: the log's name, its time frame, and the filters it is seen through. */
export function reportAbout(f: Pick<ReportFindings, "data" | "clock" | "dateOnly" | "span" | "filters" | "allCases">, dataset: string, written: Date): ReportText[][] {
  const about: ReportText[][] = [[
    { b: dataset }, f.span && !madeUp(f.span) ? ` · ${spanWords(f.clock, f.span, f.dateOnly).replace(/^(?:from|on) /, "")}` : "",
    ` · written on ${written.toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric" })}`,
  ]];
  // Round OC: names given anew leave nothing out ("A part of the log: 120,000 of 120,000 cases, “Assess” named “Assess claim”").
  if (f.filters.length) about.push([f.allCases === null ? `The whole log, with ${f.filters.join("; ")}.`
    : `A part of the log: ${count(f.data.trace_count)} of ${count(f.allCases)} cases, ${filtersAfterCount(f.filters)}.`]);
  return about;
}

/** Cases that do a step more than once, and the step most of them repeat; null when `paths` is empty. */
export function repeatedSteps(paths: Iterable<{ steps: readonly number[]; cases: number }>, activities: readonly string[]): { cases: number; step: string; stepCases: number } | null {
  const repeating = new Map<number, number>();
  let cases = 0;
  for (const path of paths) {
    const seen = new Set<number>(), again = new Set<number>();
    for (const step of path.steps) { if (seen.has(step)) again.add(step); else seen.add(step); }
    if (again.size) cases += path.cases;
    for (const step of again) repeating.set(step, (repeating.get(step) ?? 0) + path.cases);
  }
  let top: [number, number] | null = null;
  for (const entry of repeating) if (!top || entry[1] > top[1]) top = entry;
  return top ? { cases, step: activities[top[0]] ?? "?", stepCases: top[1] } : null;
}

/** Left-out steps up to this many are named; of more only the number is given. */
const NAMED_STEPS = 6;

/**
 * What the map leaves off (its sliders below 100%), in words; null when it shows everything. Round LM-C88: a few steps
 * left off are named with how often they happen (`activities`, the whole log's), so nobody takes them for not done.
 */
export function reportMapNote(paths: { shown: ReadonlySet<string>; total: number } | null, steps: { shown: number; total: number; hidden?: ReadonlySet<number> } | null, activities: ReadonlyArray<{ name: string; count: number }> = []): string | null {
  const parts = [
    ...(steps && steps.shown < steps.total ? [`${count(steps.shown)} of ${count(steps.total)} steps`] : []),
    ...(paths && paths.shown.size < paths.total ? [`${count(paths.shown.size)} of ${count(paths.total)} arrows`] : []),
  ];
  if (!parts.length) return null;
  const left = [...steps?.hidden ?? []].flatMap((id) => activities[id] ?? []).sort((a, b) => b.count - a.count);
  const named = left.length > 0 && left.length <= NAMED_STEPS ? left.map((step, at) => `“${step.name}” (${at ? count(step.count) : counted(step.count, "time")})`) : [];
  return `Shown: the ${parts.join(" and ")} taken most.${named.length ? ` Not on it: ${named.length > 1 ? `${named.slice(0, -1).join(", ")} and ` : ""}${named[named.length - 1]}.` : ""}`;
}

/** The text before a list, a table or a picture stays on its page. */
export const leadsOn = (blocks: readonly ReportBlock[], index: number): boolean => blocks[index].kind === "text" && blocks[index + 1] !== undefined && blocks[index + 1].kind !== "text";
