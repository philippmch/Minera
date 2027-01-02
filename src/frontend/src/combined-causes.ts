// Round LM-C161: what goes wrong where a value is missing, and where two things come together.
//
// Each value of a column was held against the others, one column at a time, and a case without a value was in neither
// group. So a supplier's log said nothing of the meter number: of the orders without one 70% were refused, 5% of the
// others. And of a workshop's repairs it said that those of one model fail their test more often (16% against 7%), where
// it is one technician's repairs of that model (45%), and neither his others nor the others' of that model.
//
// Looked at here are the columns with a value that some cases lack (a gap), and any two of: a column's value, who did a
// step, the weekday a case starts on. What is told of two things together must differ from the cases with either one
// alone, by more than the two add up to.
//
// Round LM-C162: not only a step they come to or one wait, but how long the whole case takes and how long a step itself
// takes. Repairs of low priority in one hall were slower at every step, by too little at any of them to be told.
//
// Round LM-C169: and what a step was done with, where that changes within the cases. A laboratory names the analyst and the
// instrument of each measurement: that one instrument's have to be repeated in 35%, the others' in 4%, was said nowhere,
// as only a value the whole case has was held against what comes of it, and of a step only who did it.
//
// Round LM-C171: and when a step was done (step-moments.ts), with a value or the weekday together with the hour: databases changed at a
// weekend are rolled back in 45%, and what goes out on a Friday afternoon leads to an incident in 38%. Of what a step was done with, by
// whom and when also that it has to be done again, where no other step says so.
//
// Round LM-C185: and what comes after a step that not all cases take, among those that take it, as outcomes.ts does for one thing alone: of the
// payment plans agreed for 9 instalments or more and 800 or more 40% are broken, of the others 10%, and as most cases never agree on a plan
// that was lost among all cases. The other way round, that most orders with a discount of 25% go through "Approved" is only that they are asked for.
import { plannedColumnName } from "./csv-column-guess";
import { caseValues, stepsNamedLike, compareMedians, countsUp, LISTED_WHOLE, OWNER_KEY, itemColumns, restatesSpan, rowsOfCases, saysNothing, severalAmounts, tellingColumns, type AttributeBreakdown, type AttributeValueRow, type BreakdownFilterRequest, type SpanMeasure } from "./attribute-breakdown";
import { countsPieces, onlyLarger } from "./by-size";
import { cameOfCases, saysOutcome } from "./case-columns";
import { leastGap } from "./least-gap";
import { comesOfWork } from "./numbers-by-value";
import { paidForSteps } from "./paid-for";
import { columnGrouping } from "./case-groups";
import { RUNNING as OPEN } from "./case-target";
import { beyondLuck, errorsAmong } from "./chance";
import { comesAfterSlices } from "./comes-after";
import { meansDiffer, sharesApart, type ComparisonText } from "./compare";
import { givenAfter } from "./given-late";
import { clockWall, type LogClock } from "./log-clock";
import { fewerGiven, missingValueSlices, type MissingValues } from "./missing-values";
import { againCauseSlices } from "./done-again";
import { isYear, bandWords, belowWords, fromWords, roundest } from "./number-bands";
import { numbersOf } from "./number-list";
import { followsKindSlices, kindStepsSlices } from "./steps-of-a-kind";
import type { LogCases } from "./over-time";
import type { OutcomeStandOut } from "./outcomes";
import { onlyOtherMonths, sharesOfSameMonths, startPeriods } from "./same-months";
import { shareOfCases } from "./share-words";
import { cellAt, cellIn, stepsIn } from "./lean-cases";
import { hours as hoursCell, type SheetTable } from "./sheet-export";
import { inChunks, type Slices } from "./slices";
import { inOrder, orderOf } from "./sorted";
import { comesTo, firstTwin, lastThere, twinWords } from "./step-twins";
import { atUsual, mayCount, paceOf, sameWords } from "./step-pace";
import type { Trace } from "./types";
import { EITHER_WAY, momentSteps, momentTallySlices, stepsDoneAgain } from "./step-moments";
import { saidByWayBefore } from "./way-before";
import { caseTimesWalk, pairTimes, stepPairSlices } from "./step-spans";
import { helpingStepSlices } from "./helping-steps";
import { eitherLog, eitherSteps } from "./either-step";
import { forkedStepSlices, undoneStepSlices } from "./undone-steps";
import { dayOf, hourOf, overlap, ownHours, weekUnits, windowWords, type WeekWindow } from "./week-times";
import { givenAsTheyEnd } from "./values-of-an-end";
import { givenNumber } from "./zero-unset";

export type Sought = { level: AttributeBreakdown["level"] } & ({ value: string; /** Round LM-C184: other values that go the same way. */ or?: readonly string[]; /** Round LM-C193: it is an item of a list. */ item?: AttributeValueRow["item"] } | { from: number; years?: true } | { below: number; years?: true; /** Round LM-C209: a 0 stands for none given (zero-unset.ts). */ unset?: true });

/** One thing the cases have in common. */
export type Cause =
  | { kind: "gap"; key: string; /** Other columns the same cases lack. */ also?: readonly string[]; /** Round LM-C181: told of the cases that have a value, which are fewer. */ given?: true }
  | { kind: "value"; key: string; /** "“Blood”", "of 200 or more". */ words: string; /** Round LM-C182: what a filter asks for: a value as written, or numbers from one on or below one. */ sought?: Sought }
  | { kind: "who"; name: string; step: number; /** Round SX: on this step or, as often as not, that one (either-step.ts). */ or?: number }
  /** Round LM-C169: what a step was done with the first time: "Instrument “LC-2” on “Measured”". */
  | { kind: "on"; key: string; /** "“LC-2”". */ words: string; step: number; or?: number }
  | { kind: "day"; day: number }
  /** Round SG: that a step was left out: "without “Bag checked”". */
  | { kind: "undone"; step: number }
  /** Round LM-C171: when a step was done the first time, or (`step` null) the case started: "“Implement” at the weekend". */
  | { kind: "when"; step: number | null; window: WeekWindow; or?: number };

export interface CombinedCause {
  causes: readonly [Cause] | readonly [Cause, Cause];
  /** Every case it is told of, running ones too, by its place in the log. */
  ids: Int32Array;
  /** Of the cases that are over: so many go through the step. */
  comes?: { step: number; twin?: number; /** Round SX: after the step `from` it is this one and not `of`; counted are the cases that come to either (either-step.ts). */ instead?: { of: number; from: number }; /** Round LM-C185: counted are the cases that come to this step, which it comes only after. */ after?: number; /** Round LM-C182: every case that comes to it ends with it. */ last?: true; /** Round LM-C170: not that they come to it, but that they do it more than once (done-again.ts). */ again?: true; cases: number; held: number; others: number; othersHeld: number; /** Round SH: `others` are those with the first thing alone: no other cases have such a step. */ ofKind?: true; /** Those with the first thing alone, and with the second. */ alone?: readonly [Share, Share] };
  /** Or they wait longer from one step to the next (seconds). Round LM-C162: or a step itself takes longer (`from` null), or the whole case (`to` null too). */
  waits?: Way & { cases: number; median: number; others: number; othersMedian: number; alone?: readonly [Wait, Wait]; /** Round LM-C204: they are the times at the same count of a column the step's times grow with. */ same?: Same; /** Round LM-C287: `others` are those with the first thing alone, the kind of case within which the second one counts. */ ofKind?: true; /** Round LM-C188: of a whole case that takes longer, the one wait or step that makes up most of it. */ mostly?: Way & { median: number; othersMedian: number } };
}
interface Way { from: number | null; to: number | null; }
interface Same { of: string; usual: number; }
interface Share { cases: number; held: number; }
interface Wait { cases: number; median: number; }

/** Round LM-C179: by which part of its cases two counts of a finding may differ and be the same (a pair knows a number by ranges, "210 or more" for 200). */
const SAME_CASES = 0.08;
/** Round TA: the part of one side that goes through a step for it to be how the process is meant to go; nothing is meant to be done again. */
const ROUTINE = 0.9;
/** Cases on either side, columns, steps by who does them and ways from step to step looked at, and what is told of each kind. */
const FEWEST = 30, MOST_COLUMNS = 14, MOST_HANDS = 5, MOST_WAYS = 12, MOST_STEPS = 40, TOLD = 3, TOLD_NEWS = 4;
/** Round LM-C193: items of the log's lists looked at beside another thing. */
const MOST_TAGS = 6;
/** Cases read to look for pairs; what is found is counted among all. */
const SEARCHED = 40_000;
/** Round LM-C188: the part of how much longer cases take that one wait or step makes up for it to be said with it, and the part of these cases that have it (as in report.ts). */
const MOST_OF_IT = 0.6, MOST_HAVE = 0.8;
/** A step (nearly) all of them go through and (nearly) none of the others is how the process is laid out, or what filled the column in. */
const ALWAYS = 0.98, NEVER = 0.02, FILLED_IN = 0.5;
/** How much more of a value's cases may still run than of the others. */
const RUNNING = 0.1;
/** How far the two together must go beyond what each adds alone, and how much of it must be left without the cases told of before. */
const BEYOND = 1.6, LEFT = 0.6;
/** How many times as long the cases must wait, or a step take, or the whole case. */
const LONGER = 1.5, LONGER_STEP = 1.3, LONGER_CASE = 1.2;
/** Round LM-C183: the cases two things together need for what comes of them: 8 of the 27 business customers of a high risk are rejected, 2% of all others. */
const FEWEST_BOTH = 20;
/** Round LM-C191: from how many on the errors of a share say how sure it is: 13 of the 72 fines of one district sent on a Monday, 4% of its others, are less sure than they look. The more so as what is sent on one Monday goes the same way. */
const PLENTY = 500;
/** Round LM-C183: how much surer a pair with whoever does a step must be to be told before one of two columns. */
const BY_WHOM = 0.95;
/** Round LM-C290: and how much one with a number counts, so that a kind that picks nearly the same cases is told instead. */
const BY_NUMBER = 0.95;
/** Round LM-C183: of how many cases a column must say whether another has a value. */
const FOLLOWS = 0.98;
/** Round QA: the part of the errors asked for that must be left once few cases are taken for few (`surelyLonger`). */
const SURE_OF_FEW = 0.9;
const longerOf = ({ from, to }: Way) => to === null ? LONGER_CASE : from === null ? LONGER_STEP : LONGER;
/** Round LM-C177: columns with cases that lack a value looked at together with the others. */
const MOST_GAPS = 4;
/** Steps whose own time is looked at. */
const MOST_WORK = 8;
/** By how many standard errors more a gap must differ, as few columns are asked (or by as many more as if so many times as many were), and the two together from what they add up to. */
const SURER = 0.75, MOST_LOOKED = 20, ADDED = 3;
/** Round LM-C203: so many times as many of the larger cases come to a step, for it to grow with the size. */
const GROWS = 1.2;
/** Round LM-C169: columns that change within the cases, the values one may have, the steps of each looked at, and how many of them are looked at beside another thing. */
const MOST_CHANGING = 8, MOST_VALUES = LISTED_WHOLE, MOST_PLACES = 4, MOST_PAIRED = 5;
/** A value (nearly) all of whose cases go on to a step says what came of the one it stands at ("Fail"), or where they are sent. */
const SAYS_IT = 0.9;
/** Round LM-C171: steps by when they are done, of each unit, and the lengths of the hours asked for. The share of the cases that may do a step again for it to be work done over. */
/** That a step is done again says less than the step that comes between, where there is one. */
const AGAIN = 0.8;
const MOST_MOMENTS = 4, HOURS_LONG = [2, 3, 4, 5, 6, 8, 10, 12], USUAL = 1 / 3;
/** What must be left of a difference among cases of the same kind, and of how many of them there must be others. */
const STAYS = 0.6, BESIDE = 0.5;
/** Round LM-C176: what kind of case explains two things together as in outcomes.ts: cases beside them a kind must have, of how many of them, and what is left of the difference. */
const SAME_KIND = 5, BESIDE_KIND = 0.6, LEFT_KIND = 0.4;
/** Round LM-C198: how much less often is far less often. */
const FAR_LESS = 0.5;
/** Round LM-C254: others are of another kind where so many of them are of one kind and at most so many of the cases told are. */
const NEARLY_ALL = 0.8, FEW_OF_THEM = 0.5;
const WEEK = 7 * 86_400_000;
/** What is told of two things must be there without the two weeks that show it most, in a log of so many. */
const WORST_WEEKS = 2, FEWEST_WEEKS = 6;
/** Round LM-C287: an emergency called in on a Saturday or a Sunday waits 19 hours for the engineer, on any other day 3: told of the Saturday alone it was half of it. */
const WEEKEND: Facet["picks"][number] = { from: 6, to: 0, cause: { kind: "when", step: null, window: { unit: "day", from: 5, length: 2 } }, within: true };
const DAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

/** Round LM-C265: the part of what the clearest step before says that another one must say to be told instead; and of a difference, what must be left of it among cases alike in another column. */
const AS_MUCH = 0.85, LEFT_ALIKE = 0.6;

const wide = (a: number, b: number) => { const gap = Math.abs(a - b); return gap >= 0.05 && gap >= 0.25 * Math.min(a, b, 1 - a, 1 - b); };

/** What the cases are told apart by: each one's place among the bins, -1 for one that says nothing. */
interface Facet { of: Int16Array; bins: number; picks: readonly { from: number; to: number; cause: Cause; /** Round LM-C287: looked at only within a kind of case. */ within?: true }[]; /** For who did a step: where in the case it was first done. */ at?: Int32Array; step?: number; /** Round SG: it is whether a step was done before the one that usually follows (`step`). Round SH: and which steps come from there on. */ undone?: Uint8Array; /** Round SI: and which step that is. */ leaves?: number; /** Earlier steps the same people do in the same cases. */ too?: number[]; /** Its values are people: whose case it is, not of what kind. */ people?: true; /** Round LM-C176: it is a number, looked at in ranges. */ number?: true; /** Round LM-C201: it comes of the work (scrap, a rating): no reason for how long that takes. */ result?: true; /** Round LM-C180: the number of each case. */ numbers?: Float64Array; /** Of a few values, each a bin of its own. */ few?: true; /** Round LM-C263: its values are counted through ("5. OG"), each a bin in that order, and told together where they lie side by side. */ counted?: true; /** Round RY: how much the step's values say of what comes later (tellingPlaces), and of how many steps to each one looked at it was chosen. */ telling?: Telling; among?: number; /** Round LM-C171: when the step was done, by the hour or the day. */ moment?: "hour" | "day"; /** Round LM-C189: whether the cases get their value only after a step: it is no reason for a wait up to there. */ after?: (step: number) => boolean; }

/** Every step's and every way's figures of the cases looked at. */
interface Read { size: number; /** Round SV: the steps timed from the one they always come after, whatever is done in between (step-spans.ts). */ paired: ReadonlySet<number>; /** What is worth telling of a time (least-gap.ts). */ least: number; steps: number[]; /** Round LM-C171: those some cases do more than once, by their places in `steps`: 1 where nearly all cases go through it, so that only doing it again is asked of it, 2 for the others. */ again: Uint8Array; /** What each case that is over did: the step's place in `steps` and the last time it did it. */ start: Int32Array; did: Int16Array; last: Int32Array; /** And the first time. */ first: Int32Array; over: Uint8Array; ways: (Way & { waits: Float64Array; /** Round LM-C204: the times as they are, where `waits` are those at the same count of a column (step-pace.ts). */ raw?: Float64Array; same?: Same; /** Round SI: the way past a step, for whether that was left out alone. */ past?: number })[]; periods: Int32Array; /** The week each case starts in, counted from the first. */ weeks: Int32Array; }

export function* combinedCauseSlices(traces: readonly Trace[], { table, running, later }: Pick<LogCases, "table" | "running" | "later">, breakdowns: readonly AttributeBreakdown[], clock: LogClock, measure: SpanMeasure): Slices<CombinedCause[]> {
  if (traces.length < 3 * FEWEST) return [];
  const read = yield* readCases({ table, running }, measure), columns = tellingColumns(breakdowns).filter((entry) => (entry.level === "case" || entry.perCase) && !entry.list && !cameOfCases(entry, traces.length) && !paidForSteps(traces, entry) && entry.key !== OWNER_KEY).slice(0, 60);
  if (!read.steps.length && !read.ways.length) return [];
  const facets = yield* facetSlices(traces, columns, itemColumns(tellingColumns(breakdowns).filter((entry) => !cameOfCases(entry, traces.length) && !paidForSteps(traces, entry)), traces.length, FEWEST, MOST_TAGS), table, clock, read), changing = yield* changingSlices(traces, breakdowns, table, facets, read);
  // Round SW: a value given as a case ended is no reason for what it did before.
  const given: { facet: Facet; pick: Facet["picks"][number]; key: string; cases: Int32Array }[] = [];
  for (const facet of facets) for (const pick of facet.picks) if (!facet.at && !facet.number && pick.from === pick.to && pick.cause.kind === "value" && pick.cause.sought?.level === "event" && "value" in pick.cause.sought && !pick.cause.sought.item) given.push({ facet, pick, key: pick.cause.key, cases: idsOf((index) => facet.of[index] === pick.from, read.size) });
  const atTheEnd = yield* givenAsTheyEnd(given, traces, table), ended = new Set(given.filter((_, at) => atTheEnd[at]).map(({ pick }) => pick));
  if (ended.size) for (const facet of new Set(given.map(({ facet }) => facet))) if (facet.picks.some((pick) => ended.has(pick))) { const at = facets.indexOf(facet), picks = facet.picks.filter((pick) => !ended.has(pick)); facets.splice(at, 1, ...(picks.length ? [{ ...facet, picks }] : [])); }
  yield* pacedWays(read, facets);
  const { told, lacking } = yield* gapSlices(traces, columns, table, read, facets.filter(({ at }) => !at));
  const undone = yield* undoneFacetSlices(table, read, measure);
  const all = [...facets, ...lacking, ...mostTelling(changing, MOST_PAIRED, ({ telling }) => telling!), ...yield* momentFacetSlices(table, read, clock), ...undone.facets], pairs = [...yield* ownStepSlices(facets, read, table, measure), ...yield* pairSlices(all, { ...read, ways: [...read.ways, ...undone.ways] }, table, clock)], alone = [...yield* leftOutSlices(undone, facets.filter(({ at, people, number }) => !at && !people && !number), pairs, read), ...yield* aloneSlices(changing, facets, pairs, read, table)];
  // Round LM-C170: and whose cases do a step again: the columns and the weekday, as who does a step is held against what comes later (hands-next.ts).
  const kinds = facets.filter(({ at, people }) => !at && !people), again = yield* againCauseSlices(traces, { table, running, later }, breakdowns, function* (made) { return yield* pairSlices(kinds, { ...yield* readCases(made, measure), ways: [] }, made.table); });
  // Round LM-C177: that patients without a reminder stay away is said of the new ones among them.
  const gaps = told.filter(({ causes: [gap], comes, waits }) => !pairs.some((pair) => pair.causes.some((cause) => cause.kind === gap.kind && "key" in cause && "key" in gap && cause.key === gap.key) && (comes ? pair.comes?.step === comes.step : pair.waits !== undefined && pair.waits.from === waits!.from && pair.waits.to === waits!.to)));
  // Round LM-C201: two pairs of plan and price told of an onboarding call that is for 20 seats or more, without exception: a step with a limit of its own has nothing left to explain.
  // Round TA: also where the limit was another one before: 42% of the large orders of raw materials are approved twice, 11% and 19% with either alone, as raw materials cost more.
  const ruled = new Set(breakdowns.flatMap(({ limits }) => limits?.map(({ step }) => step) ?? []));
  const byRule = ({ causes, comes }: CombinedCause) => comes !== undefined && causes.length > 1 && !comes.again && [comes.step, comes.twin].some((step) => step !== undefined && ruled.has(step)) && comes.held * comes.others > comes.othersHeld * comes.cases;
  // Round SJ: a step that saves cases: 15% of the orders whose payment failed are abandoned with a reminder, 60% without.
  const helped = (yield* helpingStepSlices(table, read.over, read.periods)).map(({ gate, step, end, passing, cases, held, others, othersHeld, side }): CombinedCause => ({ causes: [{ kind: "undone", step }], ids: idsOf((index) => side[index] === 1, side.length), comes: { step: end, after: gate, ...(!passing && { last: true as const }), cases, held, others, othersHeld } }));
  const either = yield* eitherCauseSlices(traces, { table, running }, breakdowns, columns, clock, measure);
  return [...either, ...gaps, ...helped, ...alone, ...pairs.filter((pair) => !byRule(pair) && !byOneNumber(pair, kinds, read, table) && !byWay(pair, kinds, table, read.over) && !byDayWaited(pair, table, read, clock)).filter((pair, place, kept) => !kept.slice(0, place).some((other) => sameHours(pair, other))), ...again.filter((item) => !either.some((told) => failsMoreOften(told, item)))];
}

/**
 * Round SX: whose visits fail more often are also those with more than one that did: "13% of the cases with Contractor “Arges” that come to “Visit failed” do it more than once, 6% of
 * the others" stood right below "After “Appointment booked” it is “Visit failed” instead of “Line installed” in 17% of the cases with Contractor “Arges” between 13:00 and 17:00".
 */
const failsMoreOften = (told: CombinedCause, { causes, comes }: CombinedCause): boolean => comes?.again === true && told.comes?.step === comes.step && causes.every((cause) => told.causes.some((other) => sameCause(cause, other)));
const sameCause = (a: Cause, b: Cause): boolean => "words" in a && "words" in b ? a.key === b.key && a.words === b.words : a.kind === "who" && b.kind === "who" && a.name === b.name;

/** Round SX: what is told of the steps that are one of two: of each, and of all of them. */
const TOLD_EITHER = 1, TOLD_OF_EITHER = 2;
/** Round SX: who, where and when it is the rarer one of two steps that are done by the same people (either-step.ts).
 * Round TF: the hour and the weekday alone say when each of the two is done, and not what one of them comes to: refusals go out at any hour, and interviews wait for the morning.
 * "After “Screened” it is “Phone interview” instead of “Rejected” in 59% of the cases between 8:00 and 10:00 on a Monday" was 41% whenever an application was screened. */
function* eitherCauseSlices(traces: readonly Trace[], { table, running }: Pick<LogCases, "table" | "running">, breakdowns: readonly AttributeBreakdown[], columns: readonly AttributeBreakdown[], clock: LogClock, measure: SpanMeasure): Slices<CombinedCause[]> {
  const inEvents = tellingColumns(breakdowns).filter(({ level }) => level === "event"), told: CombinedCause[] = [];
  for (const either of yield* eitherSteps(traces, table, inEvents.filter(({ perCase }) => !perCase).map(({ key }) => key), yield* kindStepsSlices({ table, running }))) {
    if (told.length >= TOLD_OF_EITHER) break;
    const own = yield* eitherLog(traces, table, either, inEvents.map(({ key }) => key)), read = { ...yield* readCases({ table: own.table, running: new Uint8Array(traces.length) }, measure), ways: [] };
    if (!read.steps.length) continue;
    const kinds = (yield* facetSlices(own.traces, columns, [], own.table, clock, read)).filter(({ picks }) => picks[0]?.cause.kind !== "day"), changing = yield* changingSlices(own.traces, breakdowns, own.table, kinds, read);
    const pairs = (yield* pairSlices([...kinds, ...changing, ...yield* momentFacetSlices(own.table, read, clock)], read, own.table, clock)).filter(({ causes }) => causes.some((cause) => "step" in cause && cause.step === 1) && !causes.every(({ kind }) => kind === "when"));
    const named = <T extends Cause>(cause: T): T => "step" in cause && cause.step === 1 ? { ...cause, step: either.usual, or: either.rarer } : cause;
    for (const { causes, ids, comes } of [...pairs, ...yield* aloneSlices(changing, kinds, pairs, read, own.table)].slice(0, TOLD_EITHER)) told.push({ causes: causes.map(named) as unknown as CombinedCause["causes"], ids, comes: { ...comes!, step: either.rarer, twin: undefined, last: undefined, instead: { of: either.usual, from: either.from } } });
  }
  return told;
}

/** So much of two windows of hours in both of them, and they are about the same. */
const SAME_HOURS = 0.5;
/**
 * Round LM-C323: whether two pairs tell of the same hours, once by when the cases start and once by a step: "36% of the cases with Provider “IDQuick” and “Video
 * ident done” between 18:00 and 4:00 go through “Ident failed”" and "35% of the cases with Provider “IDQuick” that start between 17:00 and 3:00".
 */
export function sameHours(a: Pick<CombinedCause, "causes" | "comes" | "waits">, b: Pick<CombinedCause, "causes" | "comes" | "waits">): boolean {
  const of = ({ causes }: Pick<CombinedCause, "causes">) => causes.find((cause) => cause.kind === "when" && cause.window.unit === "hour"), [one, other] = [of(a), of(b)];
  if (one?.kind !== "when" || other?.kind !== "when" || (one.step === null) === (other.step === null) || overlap(one.window, other.window) < SAME_HOURS) return false;
  const rest = ({ causes }: Pick<CombinedCause, "causes">, own: Cause) => JSON.stringify(causes.filter((cause) => cause !== own));
  return rest(a, one) === rest(b, other) && (a.comes ? a.comes.step === b.comes?.step && a.comes.again === b.comes.again : a.waits?.from === b.waits?.from && a.waits?.to === b.waits?.to && !b.comes);
}

/**
 * Round LM-C278: whether the wait is as long for whatever comes to its first step on that day. What is asked for on a Thursday is given back on a Monday,
 * and it is the Monday's returns that lie for days: "Cases with condition “good” that start on a Thursday typically wait 2.7 days from “returned” to “shelved”".
 */
function byDayWaited({ causes, waits, ids }: CombinedCause, { offsets, steps, ends }: LogCases["table"], { ways, least }: Read, clock: LogClock): boolean {
  // Where the whole case takes longer, by the wait that most of that is.
  const { from = null, to = null } = waits?.to === null ? waits.mostly ?? {} : waits ?? {};
  if (from === null || to === null || !causes.some(({ kind }) => kind === "day")) return false;
  const way = ways.find((own) => own.from === from && own.to === to);
  if (!way) return false;
  // By weekday: the cases told of and the others, and how long they wait (the logarithms, as few wait for weeks).
  const told = new Uint8Array(way.waits.length), cases = new Float64Array(14), sums = new Float64Array(14);
  for (const index of ids) told[index] = 1;
  for (let index = 0; index < told.length; index++) {
    if (Number.isNaN(way.waits[index])) continue;
    let at = offsets[index] + 1;
    while (at < offsets[index + 1] && !(steps[at - 1] === from && steps[at] === to)) at++;
    if (at === offsets[index + 1]) continue;
    const place = 2 * dayOf(clock, ends[at - 1]) + told[index];
    cases[place]++; sums[place] += Math.log(least + way.waits[index]);
  }
  const total = (counts: Float64Array, side: number) => counts.reduce((sum, count, place) => place % 2 === side ? sum + count : sum, 0), all = total(sums, 1) / total(cases, 1) - total(sums, 0) / total(cases, 0);
  let beside = 0, longer = 0;
  for (let place = 0; place < 14; place += 2) if (cases[place] >= SAME_KIND && cases[place + 1]) { beside += cases[place + 1]; longer += sums[place + 1] - cases[place + 1] * sums[place] / cases[place]; }
  return beside >= BESIDE * total(cases, 1) && longer / beside < BESIDE * all;
}

/**
 * Round LM-C282: whether one number says as much as the two things together. Refunds are asked for orders of 6 seats or more, and as a seat in the balcony costs 23, "38% of the cases with
 * Area “Balcony” and Order total of 100 or more go through “Refund requested”" says so of a part of them; that a load weighs 5 tonnes was told as "Tara under 7,800 and Brutto of 11,400 or more".
 */
function byOneNumber({ causes, comes, ids }: CombinedCause, facets: readonly Facet[], read: Read, table: LogCases["table"]): boolean {
  if (!comes || comes.again || comes.after !== undefined || causes.length < 2 || !causes.some((cause) => cause.kind === "value" && cause.sought && !("value" in cause.sought))) return false;
  const does = casesThrough(table, comes.step), told = new Uint8Array(read.size);
  for (const index of ids) told[index] = 1;
  return facets.some(({ numbers, picks }) => {
    if (!numbers || picks.some(({ cause }) => causes.some((own) => own.kind === "value" && cause.kind === "value" && own.key === cause.key))) return false;
    const known = idsOf((index) => read.over[index] === 1 && !Number.isNaN(numbers[index]), read.size), size = known.length;
    if (size < NEARLY_ALL * read.over.reduce((sum, own) => sum + own, 0)) return false;
    let through = 0, both = 0, held = 0;
    for (const index of known) { through += does[index]; if (told[index]) { both++; held += does[index]; } }
    const parted = (cases: number, own: number) => likely(own, cases) + likely(through - own, size - cases), asMuch = parted(both, held);
    known.sort((a, b) => numbers[a] - numbers[b]);
    for (let at = 0, own = 0; at < size - 1; at++) { own += does[known[at]]; if (numbers[known[at]] !== numbers[known[at + 1]] && at + 1 >= FEWEST && size - at - 1 >= FEWEST && parted(at + 1, own) >= asMuch) return true; }
    return false;
  });
}

/** Round LM-C278: whether it is what the cases had been through by then that more of them go on so, and not the hour or the day a step was done (way-before.ts). */
function byWay({ causes, comes, ids }: CombinedCause, facets: readonly Facet[], table: LogCases["table"], over: Uint8Array): boolean {
  const when = causes.find((cause) => cause.kind === "when" && cause.step !== null);
  // Round TA: also among those alone that share the other thing: a cash discount is lost only where there is one, whatever the hour.
  const sides = causes.filter((cause) => cause !== when).flatMap((cause) => { for (const { of, picks } of facets) { const pick = picks.find((own) => own.cause === cause); if (pick) return [{ of, from: pick.from, to: pick.to }]; } return []; });
  const alike = (index: number) => sides.every(({ of, from, to }) => of[index] >= from && of[index] <= to);
  if (!comes || when?.kind !== "when") return false;
  const { offsets, steps } = table, told = new Uint8Array(over.length);
  for (const index of ids) told[index] = 1;
  return [() => true, ...(sides.length ? [alike] : [])].some((counts) => {
    const cases: number[] = [], at: number[] = [], own: number[] = [], does: number[] = [];
    for (let index = 0; index < over.length; index++) {
      const first = over[index] && counts(index) ? steps.subarray(offsets[index], offsets[index + 1]).indexOf(when.step!) : -1;
      if (first < 0) continue;
      cases.push(index); at.push(offsets[index] + first); own.push(told[index]); does.push(Number(steps.subarray(offsets[index] + first + 1, offsets[index + 1]).includes(comes.step)));
    }
    return saidByWayBefore(table, cases, at, own, does);
  });
}

function* readCases({ table, running }: Pick<LogCases, "table" | "running">, measure: SpanMeasure): Slices<Read> {
  const { names, offsets, steps, ends, starts } = table, size = offsets.length - 1, width = names.length, over = new Uint8Array(size), through = new Int32Array(width), seen = new Int32Array(width);
  // Round SV: a step done while others go on waits for the one it always comes after, as everywhere else (caseTimesWalk): "Cases without “Income documents received” typically wait
  // 5 days from “Income verified” to “Title report received”" told of a land registry that had been asked days before and knows nothing of anybody's income.
  const ways = wayTable(width), pairs = yield* stepPairSlices(table), paired = new Set(pairs.map(({ to }) => to)), spans = pairs.length ? pairTimes(table, pairs, (from, to) => to - from) : null;
  let finished = 0;
  yield* inChunks(size, (from, to) => { for (let index = from; index < to; index++) {
    if (running[index] !== OPEN && offsets[index] < offsets[index + 1]) { over[index] = 1; finished++; }
    for (let at = offsets[index]; at < offsets[index + 1]; at++) {
      if (over[index] && seen[steps[at]] !== index + 1) { seen[steps[at]] = index + 1; through[steps[at]]++; }
      if (at === offsets[index] || paired.has(steps[at])) continue;
      ways.add(steps[at - 1] * width + steps[at], (starts && starts[at] <= ends[at] ? starts[at] : ends[at]) - ends[at - 1]);
    }
    spans?.(index, (pair, wait) => ways.add(pairs[pair].from * width + pairs[pair].to, wait));
  } });
  const asked = names.map((_, step) => step).filter((step) => through[step] >= FEWEST / 2 && finished - through[step] >= FEWEST / 2).sort((a, b) => through[b] - through[a]).slice(0, MOST_STEPS);
  const repeated = stepsDoneAgain({ names, offsets, steps }, idsOf((index) => over[index] === 1, size), FEWEST, USUAL), usual = asked.length;
  for (const step of repeated) if (!asked.includes(step)) asked.push(step);
  const again = Uint8Array.from(asked, (step, at) => at >= usual ? 1 : repeated.has(step) ? 2 : 0);
  const place = new Int32Array(width).fill(-1), start = new Int32Array(size + 1), did = new Int16Array(steps.length), last = new Int32Array(steps.length), first = new Int32Array(steps.length), where = new Int32Array(width);
  let listed = 0;
  asked.forEach((step, at) => { place[step] = at; });
  seen.fill(0);
  yield* inChunks(size, (from, to) => { for (let index = from; index < to; index++) {
    if (over[index]) for (let at = offsets[index]; at < offsets[index + 1]; at++) {
      const step = steps[at];
      if (place[step] < 0) continue;
      if (seen[step] !== index + 1) { seen[step] = index + 1; where[step] = listed; did[listed] = place[step]; last[listed] = first[listed] = at; listed++; } else last[where[step]] = at;
    }
    start[index + 1] = listed;
  } });
  const longest = ways.all().filter(({ times }) => times >= 2 * FEWEST).sort((a, b) => b.sum - a.sum).slice(0, MOST_WAYS).map(({ way }) => ({ from: Math.floor(way / width), to: way % width, waits: new Float64Array(size).fill(NaN), at: new Int32Array(size).fill(-1) }));
  const wayOf = new Map(longest.filter(({ to }) => !paired.has(to)).map((way) => [way.from * width + way.to, way])), whole = longest.filter(({ to }) => paired.has(to)), asPair = whole.length ? pairTimes(table, whole, measure) : null;
  if (asPair) yield* inChunks(size, (from, to) => { for (let index = from; index < to; index++) asPair(index, (own, wait, _, at) => { whole[own].at[index] = at; whole[own].waits[index] = wait; }); });
  yield* inChunks(size, (from, to) => { for (let index = from; index < to; index++) for (let at = offsets[index] + 1; at < offsets[index + 1]; at++) {
    const way = wayOf.get(steps[at - 1] * width + steps[at]);
    if (!way || way.at[index] >= 0) continue;
    const begun = starts && starts[at] <= ends[at] ? starts[at] : ends[at];
    way.at[index] = at;
    if (begun >= ends[at - 1]) way.waits[index] = measure(ends[at - 1], begun);
  } });
  const began = numbersOf(Float64Array, size, (_, index) => offsets[index] < offsets[index + 1] ? ends[offsets[index]] : NaN), earliest = began.reduce((least, time) => time < least ? time : least, Infinity);
  const spent: Read["ways"] = [...longest.map(({ from, to, waits }) => ({ from, to, waits })), ...yield* workTimes({ names, offsets, steps, ends, starts }, measure), { from: null, to: null, waits: yield* caseTimes({ offsets, ends, starts }, over, measure) }];
  return { size, paired, least: leastGap(table), steps: asked, again, start, did: did.slice(0, listed), last: last.slice(0, listed), first: first.slice(0, listed), over, ways: spent, periods: startPeriods(began), weeks: numbersOf(Int32Array, began, (time) => Number.isNaN(time) ? -1 : Math.floor((time - earliest) / WEEK)) };
}

/** How long each case waits from one step to the next the first time it goes that way, NaN where it never does. */
export function waitsOf({ offsets, steps, ends, starts }: Pick<LogCases["table"], "offsets" | "steps" | "ends" | "starts">, from: number, to: number, measure: SpanMeasure, /** Round SV: whatever is done in between. */ whole = false): Float64Array {
  return numbersOf(Float64Array, offsets.length - 1, (_, index) => {
    if (whole) { const at = [from, to].map((step) => { let place = offsets[index]; while (place < offsets[index + 1] && steps[place] !== step) place++; return place; }); if (at[0] >= at[1] || at[1] === offsets[index + 1]) return NaN; const begun = starts && starts[at[1]] <= ends[at[1]] ? starts[at[1]] : ends[at[1]]; return begun >= ends[at[0]] ? measure(ends[at[0]], begun) : NaN; }
    for (let at = offsets[index] + 1; at < offsets[index + 1]; at++) if (steps[at - 1] === from && steps[at] === to) {
      const begun = starts && starts[at] <= ends[at] ? starts[at] : ends[at];
      return begun >= ends[at - 1] ? measure(ends[at - 1], begun) : NaN;
    }
    return NaN;
  });
}

/** How often each way (a step after another) is taken and how long is waited on it, listed as they are first met: in tables, but of a log of many hundred steps. */
function wayTable(width: number): { add: (way: number, wait: number) => void; all: () => { way: number; times: number; sum: number }[] } {
  const place = width <= WIDEST ? new Int32Array(width * width) : null, places = place ? null : new Map<number, number>(), met: { way: number; times: number; sum: number }[] = [];
  return {
    add: (way, wait) => {
      let at = place ? place[way] : places!.get(way) ?? 0;
      if (!at) { at = met.push({ way, times: 0, sum: 0 }); if (place) place[way] = at; else places!.set(way, at); }
      const own = met[at - 1];
      own.times++;
      if (wait > 0) own.sum += wait;
    },
    all: () => met,
  };
}
const WIDEST = 1000;

/**
 * Round LM-C204: "“Pick” typically takes 1.6 hours in cases with Customer class “Key account” and Lines of 20 or more" was only that key accounts
 * order more lines: where a step takes its time by the piece, its times are held against each other as they would be at the same count.
 */
function* pacedWays(read: Read, facets: readonly Facet[]): Slices<void> {
  const counts = facets.flatMap(({ numbers, picks: [first] }) => numbers && first?.cause.kind === "value" && mayCount(first.cause.key) ? [{ label: first.cause.key, numbers }] : []);
  if (!counts.length) return;
  for (const [place, way] of read.ways.entries()) {
    if (way.from !== null || way.to === null) continue;
    const known = idsOf((index) => !Number.isNaN(way.waits[index]), read.size), own = numbersOf(Float64Array, known, (index) => way.waits[index]);
    const pace = paceOf(own, counts.map(({ label, numbers }) => ({ label, sizes: numbersOf(Float64Array, known, (index) => numbers[index]) })));
    yield;
    if (!pace) continue;
    const waits = new Float64Array(read.size).fill(NaN);
    atUsual(own, pace).forEach((seconds, at) => { waits[known[at]] = seconds; });
    read.ways[place] = { ...way, waits, raw: way.waits, same: { of: pace.of, usual: pace.usual } };
  }
}

/** How long the steps that take most of the time worked take, the first time a case does them; none where the log does not know when they start. */
function* workTimes({ names, offsets, steps, ends, starts }: Pick<LogCases["table"], "names" | "offsets" | "steps" | "ends" | "starts">, measure: SpanMeasure): Slices<Read["ways"]> {
  if (!starts) return [];
  const size = offsets.length - 1, sums = new Float64Array(names.length), times = new Int32Array(names.length);
  yield* inChunks(steps.length, (from, to) => { for (let at = from; at < to; at++) if (starts[at] < ends[at]) { sums[steps[at]] += ends[at] - starts[at]; times[steps[at]]++; } });
  const asked = names.map((_, step) => step).filter((step) => times[step] >= 2 * FEWEST).sort((a, b) => sums[b] - sums[a]).slice(0, MOST_WORK), of = asked.map((step) => ({ from: null, to: step, waits: new Float64Array(size).fill(NaN) })), place = new Int32Array(names.length).fill(-1);
  asked.forEach((step, at) => { place[step] = at; });
  yield* inChunks(size, (from, to) => { for (let index = from; index < to; index++) for (let at = offsets[index]; at < offsets[index + 1]; at++) {
    const own = place[steps[at]];
    if (own >= 0 && starts[at] <= ends[at] && Number.isNaN(of[own].waits[index])) of[own].waits[index] = measure(starts[at], ends[at]);
  } });
  return of;
}

/** How long each case that is over takes from its first time to its last. */
function* caseTimes({ offsets, ends, starts }: Pick<LogCases["table"], "offsets" | "ends" | "starts">, over: Uint8Array, measure: SpanMeasure): Slices<Float64Array> {
  const size = offsets.length - 1, seconds = new Float64Array(size).fill(NaN);
  yield* inChunks(size, (from, to) => { for (let index = from; index < to; index++) {
    if (!over[index]) continue;
    let low = Infinity, high = -Infinity;
    for (let at = offsets[index]; at < offsets[index + 1]; at++) {
      const begun = starts && starts[at] <= ends[at] ? starts[at] : ends[at];
      if (begun < low) low = begun;
      if (ends[at] > high) high = ends[at];
    }
    if (low <= high) seconds[index] = measure(low, high);
  } });
  return seconds;
}

/**
 * The weeks that do most for a finding: those in which more of its cases (`side` 0) lie on its side of the others than
 * `share` of them. One bad week makes a hundred alike cases, all of them of a Tuesday.
 */
function worstWeeks({ weeks }: Read, side: Int8Array, like: (index: number) => boolean, counted: (index: number) => boolean, share: number): Set<number> {
  const more = new Map<number, number>();
  for (let index = 0; index < side.length; index++) if (side[index] === 0 && counted(index)) more.set(weeks[index], (more.get(weeks[index]) ?? 0) + (like(index) ? 1 - share : -share));
  return more.size < FEWEST_WEEKS ? new Set() : new Set([...more].sort(([, a], [, b]) => b - a).slice(0, WORST_WEEKS).map(([week]) => week));
}

/** Whether each case goes through a step (after `at`, where one is given). */
function goThrough({ size, start, did, last }: Read, step: number, at?: Int32Array): Uint8Array {
  const does = new Uint8Array(size);
  for (let index = 0; index < size; index++) for (let place = start[index]; place < start[index + 1]; place++) if (did[place] === step && (!at || last[place] > at[index])) does[index] = 1;
  return does;
}
/** Round RB: where in each case a step first comes, kept once asked for: a log's findings ask again and again for the same few (a sixth of a second on 20,000 events). */
const knownPlaces = new WeakMap<Read, Map<number, Float64Array>>();
function firstPlaces(read: Read, step: number): Float64Array {
  const known = knownPlaces.get(read) ?? new Map<number, Float64Array>();
  knownPlaces.set(read, known);
  let times = known.get(step);
  if (!times) {
    const { size, start, did, first } = read;
    known.set(step, times = new Float64Array(size).fill(NaN));
    for (let index = 0; index < size; index++) for (let own = start[index]; own < start[index + 1]; own++) if (did[own] === step) times[index] = first[own];
  }
  return times;
}
/** Whether the cases on one of the sides 0 to 2, those that come to both, had often been at the step before `at` already. */
function cameBefore(read: Read, step: number, at: Int32Array, side: Int8Array): boolean {
  const { over } = read, times = firstPlaces(read, step), both = [0, 0, 0], before = [0, 0, 0];
  for (let index = 0; index < side.length; index++) {
    const place = side[index], time = times[index];
    if (place < 0 || place > 2 || !over[index] || at[index] < 0 || time !== time) continue;
    both[place]++;
    if (time < at[index]) before[place]++;
  }
  return both.some((of, place) => before[place] > EITHER_WAY * of);
}
/** Round LM-C171: which steps can be said to come after the one these cases are told apart at: 1 for each that most of them have not come to before, and for itself where it is done again. "Scheduled" a second time is not what they "go through"; and of two steps beside each other the time of the day says which comes later. */
function comeAfter({ steps, again, start, did, first, over }: Read, { of, at, step, moment }: Facet): Uint8Array {
  const before = new Int32Array(steps.length), both = new Int32Array(steps.length);
  for (let index = 0; index < of.length; index++) if (of[index] >= 0 && over[index]) for (let place = start[index]; place < start[index + 1]; place++) { both[did[place]]++; if (first[place] < at![index]) before[did[place]]++; }
  return Uint8Array.from(steps, (own, place) => Number(own === step ? again[place] > 0 : again[place] !== 1 && before[place] < (moment ? EITHER_WAY : 0.5) * both[place]));
}
function idsOf(which: (index: number) => boolean, size: number): Int32Array {
  const ids = new Int32Array(size);
  let many = 0;
  for (let index = 0; index < size; index++) if (which(index)) ids[many++] = index;
  return ids.slice(0, many);
}

/** What the cases without a value are told as, or (round LM-C181), where they are fewer, those that have one: by the value, where it is always the same. */
const gapCause = (gap: MissingValues): Cause => fewerGiven(gap) && gap.only !== undefined ? { kind: "value", key: gap.key, words: `“${gap.only}”` } : { kind: "gap", key: gap.key, ...(gap.also.length ? { also: gap.also } : {}), ...(fewerGiven(gap) ? { given: true as const } : {}) };

/** The columns some cases have no value in, and what those cases come to or wait for more than the others; round LM-C177: and each of them as something to be looked at together with another (`lacking`): new patients who got no reminder. */
function* gapSlices(traces: readonly Trace[], columns: readonly AttributeBreakdown[], table: LogCases["table"], read: Read, kinds: readonly Facet[]): Slices<{ told: CombinedCause[]; lacking: Facet[] }> {
  const shortest = Math.min(1, read.least);
  const { size, steps, again, start, did, over, ways, periods } = read, found = yield* missingValueSlices(traces, columns);
  interface Told { gap: (typeof found)[0]; weight: number; comes?: CombinedCause["comes"]; waits?: CombinedCause["waits"]; }
  const counted: { gap: (typeof found)[0]; cases: number[]; sides: number[]; held: Int32Array[] }[] = [], late = new Set<string>();
  // Round LM-C324: "Call 3: No answer" and "Call 3: Booked" are one call: who made it is known of all who were called a third time.
  const parted = table.names.map((name) => /^(.+?): /.exec(name)?.[1] ?? ""), whole = [...new Set(parted)].filter((name) => name && parted.indexOf(name) !== parted.lastIndexOf(name)), partOf = Int32Array.from(parted, (name) => whole.indexOf(name));
  for (const gap of found) {
    const { lacks } = gap, any = [new Int32Array(whole.length), new Int32Array(whole.length)], last = new Int32Array(whole.length).fill(-1), cases = [0, 0], sides = [0, 0], held = [new Int32Array(steps.length), new Int32Array(steps.length)];
    yield* inChunks(size, (from, to) => { for (let index = from; index < to; index++) {
      const side = lacks[index];
      sides[side]++;
      if (!over[index]) continue;
      cases[side]++;
      for (let at = start[index]; at < start[index + 1]; at++) held[side][did[at]]++;
      if (whole.length) for (let at = table.offsets[index]; at < table.offsets[index + 1]; at++) { const part = partOf[table.steps[at]]; if (part >= 0 && last[part] !== index) { last[part] = index; any[side][part]++; } }
    } });
    // "Refusal reason" is given once a case is refused, and an invoice number once there is an invoice.
    const comesLate = whole.some((_, part) => any[1][part] <= NEVER * cases[1] && any[0][part] >= ALWAYS * cases[0]);
    if (Math.min(...cases) >= FEWEST && (comesLate || steps.some((_, step) => { const share = held[1][step] / cases[1], beside = held[0][step] / cases[0]; return again[step] !== 1 && (beside >= ALWAYS && share <= FILLED_IN || share >= ALWAYS && beside <= NEVER); }))) late.add(gap.key);
    else counted.push({ gap, cases, sides, held });
  }
  // What else the cases may differ in: the other columns, and the month they began in.
  // Round LM-C280: a lost bag has no courier, as nobody brings it: that among the bags without one nearly all are paid for, tagged or not, does not say
  // that the missing tag number is nothing.
  const keyOf = ({ picks }: Facet) => picks[0]?.cause.kind === "value" ? picks[0].cause.key : "";
  const others = found.length ? [...kinds.filter((kind) => !late.has(keyOf(kind))), { of: Int16Array.from(periods), bins: periods.reduce((most, period) => Math.max(most, period), 0) + 1 }] : [];
  const all: Told[] = [], lacking: Facet[] = [], errors = errorsAmong(Math.max(1, found.length * (steps.length + ways.length))) + SURER;
  for (const { gap, cases, sides, held } of counted) {
    if (kinds.some((kind) => insteadOfGap(kind, gap.lacks))) continue;
    const own = fewerGiven(gap) ? 0 : 1, rest = 1 - own, { lacks } = gap;
    const told: Told[] = [], unsure = Math.abs(cases[0] / sides[0] - cases[1] / sides[1]) > RUNNING;
    // Round LM-C314: that a mortgage offer nobody planned for never comes is what the missing plan means.
    const planned = plannedColumnName(gap.key) ? stepsNamedLike(gap.key, steps.map((step) => table.names[step])) : null;
    const byValue = kinds.find((kind) => !kind.number && kind.bins > 2 && kind.picks.some(({ cause }) => cause.kind === "value" && cause.key === gap.key));
    for (let step = 0; step < steps.length && Math.min(...cases) >= FEWEST; step++) {
      if (again[step] === 1 || planned?.[step]) continue;
      const share = held[1][step] / cases[1], beside = held[0][step] / cases[0];
      if (unsure || !wide(share, beside) || !sharesApart(held[1][step], cases[1], held[0][step], cases[0], errors)) continue;
      const does = goThrough(read, step);
      if (byValue && oneValueDoes(byValue, (index) => over[index] === 1 && !lacks[index], (among) => { let some = 0, all = 0; for (let index = 0; index < size; index++) if (among(index)) { all++; some += does[index]; } return all < FEWEST ? null : wide(some / all, share); })) continue;
      if (!besideOthers((index) => over[index] ? lacks[index] : -1, periods) || onlyOtherMonths(does, numbersOf(Int8Array, lacks, (side, index) => over[index] ? side : -1), periods) || ofAnotherColumn(others, (index) => over[index] ? lacks[index] : -1, does)) continue;
      const beyond = Math.abs(Math.asin(Math.sqrt(share)) - Math.asin(Math.sqrt(beside))) * 2 * Math.sqrt(cases[0] * cases[1] / (cases[0] + cases[1]));
      told.push({ gap, weight: beyond * (own === 1 === share > beside ? 1.5 : 1), comes: { step: steps[step], twin: firstTwin(table, steps[step]), ...lastThere(table, steps[step]), cases: cases[own], held: held[own][step], others: cases[rest], othersHeld: held[rest][step] } });
    }
    const after = unsure ? null : yield* afterGate(gap, own, planned);
    if (after && told.every(({ weight }) => weight < AS_MUCH * after.weight)) told.push(after);
    if (lacking.length < MOST_GAPS) lacking.push({ of: Int16Array.from(lacks), bins: 2, picks: [{ from: own, to: own, cause: gapCause(gap) }] });
    // Round LM-C181: how long the cases with the one value wait is told with the other values (waitStandOutSlices).
    if (!told.length) for (const way of ways) {
      if (own === 0 && gap.only !== undefined && way.from !== null) continue;
      yield;
      // Where more of the others still run, theirs are the short ones that are over.
      if (way.to === null && unsure) continue;
      const waits = way.waits, part = sorted(waits, (index) => lacks[index] === own), apart = compareMedians(sorted(waits, () => true), part, read.least, true, MOST_LOOKED * found.length * (steps.length + ways.length));
      if (!apart || apart.cases < FEWEST || !far(apart.median, apart.othersMedian, longerOf(way), read.least) || own === 1 && apart.median < apart.othersMedian
        || byValue && oneValueDoes(byValue, (index) => !lacks[index] && !Number.isNaN(waits[index]), (among) => { const times = sorted(waits, among); return times.length < FEWEST ? null : far(middle(times), own === 1 ? apart.median : apart.othersMedian, longerOf(way), read.least); })
        || !besideOthers((index) => Number.isNaN(waits[index]) ? -1 : lacks[index], periods) || onlyOtherMonths(waits.map((wait) => Number.isNaN(wait) ? 0 : wait), numbersOf(Int8Array, lacks, (side, index) => Number.isNaN(waits[index]) ? -1 : side), periods)) continue;
      told.push({ gap, weight: Math.abs(Math.log(Math.max(shortest, apart.median) / Math.max(shortest, apart.othersMedian))) * Math.sqrt(apart.cases), waits: { from: way.from, to: way.to, ...apart, ...(way.same ? { same: way.same } : {}) } });
    }
    const [most] = told.sort((a, b) => b.weight - a.weight);
    if (most) all.push(most);
  }
  /**
   * Round LM-C265: what those cases go on to from a step only some come to. A coffee machine whose serial number nobody wrote down gets the wrong
   * part: 27% of those a part is fitted to are called for again, 11% of the others; among all repairs, most of which need no part, it was 13% and 9%.
   */
  function* afterGate(gap: (typeof found)[0], own: number, planned: readonly boolean[] | null): Slices<Told | null> {
    const count = steps.length, rest = 1 - own, came = [new Int32Array(count), new Int32Array(count)], next = [new Int32Array(count * count), new Int32Array(count * count)], right = new Int32Array(count * count), back = new Int32Array(count * count);
    yield* inChunks(size, (from, to) => { for (let index = from; index < to; index++) if (over[index]) for (let at = start[index]; at < start[index + 1]; at++) {
      came[gap.lacks[index]][did[at]]++;
      if (at > start[index]) right[did[at - 1] * count + did[at]]++;
      for (let later = at + 1; later < start[index + 1]; later++) { next[gap.lacks[index]][did[at] * count + did[later]]++; back[did[later] * count + did[at]]++; }
    } });
    const sure = errorsAmong(Math.max(1, found.length * count * count)) + SURER, ways: { gate: number; step: number; weight: number }[] = [];
    for (let gate = 0; gate < count; gate++) for (let step = 0; step < count; step++) {
      const way = gate * count + step, cases = came.map((side) => side[gate]);
      if (gate === step || planned?.[step] || again[step] === 1 || again[gate] === 1 || Math.min(...cases) < FEWEST || back[way] > EITHER_WAY * (next[0][way] + next[1][way])) continue;
      const [beside, share] = next.map((side, which) => side[way] / cases[which]);
      if (Math.max(share, beside) >= ALWAYS || !wide(share, beside) || !sharesApart(next[1][way], cases[1], next[0][way], cases[0], sure)) continue;
      ways.push({ gate, step, weight: Math.abs(Math.asin(Math.sqrt(share)) - Math.asin(Math.sqrt(beside))) * 2 * Math.sqrt(cases[0] * cases[1] / (cases[0] + cases[1])) * (own === 1 === share > beside ? 1.5 : 1) });
    }
    if (!ways.length) return null;
    // Of the steps on the way there that say as much, the one it mostly follows on.
    const most = ways.reduce((best, way) => way.weight > best.weight ? way : best), { gate, step, weight } = ways.filter((way) => way.step === most.step && way.weight >= AS_MUCH * most.weight).reduce((best, way) => right[way.gate * count + way.step] > right[best.gate * count + best.step] ? way : best);
    const does = new Uint8Array(size), there = new Int8Array(size).fill(-1);
    yield* inChunks(size, (from, to) => { for (let index = from; index < to; index++) if (over[index]) for (let at = start[index]; at < start[index + 1]; at++) if (did[at] === gate) there[index] = gap.lacks[index]; else if (did[at] === step && there[index] >= 0) does[index] = 1; });
    if (!besideOthers((index) => there[index], periods) || onlyOtherMonths(does, there, periods) || ofAnotherColumn(others, (index) => there[index], does)) return null;
    const held = next.map((side) => side[gate * count + step]);
    return { gap, weight, comes: { step: steps[step], twin: firstTwin(table, steps[step]), ...lastThere(table, steps[step]), after: steps[gate], cases: came[own][gate], held: held[own], others: came[rest][gate], othersHeld: held[rest] } };
  }
  return { lacking, told: all.sort((a, b) => b.weight - a.weight).slice(0, TOLD).map(({ gap, comes, waits }) => ({ causes: [gapCause(gap)], ids: idsOf((index) => gap.lacks[index] === (fewerGiven(gap) ? 0 : 1), size), ...(comes ? { comes } : { waits }) })) };
}

/**
 * Round LM-C183: whether a column says why the value is missing, and more: only the app's customers have a "device_os", and
 * "32% of the cases with no device_os go through “Identified in branch”, none of the others" is that all of the branch's do,
 * and none of the website's. What comes of either is told of the channel.
 */
function insteadOfGap({ of, bins }: Facet, lacks: Uint8Array): boolean {
  const count = new Float64Array(2 * (bins + 1));
  for (let index = 0; index < of.length; index++) count[2 * (of[index] + 1) + lacks[index]]++;
  let follows = 0, without = 0;
  for (let bin = 0; bin <= bins; bin++) { const [given, lacking] = [count[2 * bin], count[2 * bin + 1]]; follows += Math.max(given, lacking); if (lacking > given && lacking >= FEWEST) without++; }
  return without > 1 && follows >= FOLLOWS * of.length;
}

/**
 * Round LM-C265: whether the cases without a value do something more often only because they are of another kind: most of the coffee machines have
 * no serial number, and coffee machines come back, with a number or without. Among the cases alike in that column little of the difference is left then.
 */
function ofAnotherColumn(kinds: readonly Pick<Facet, "of" | "bins">[], side: (index: number) => number, does: Uint8Array): boolean {
  /** The difference between the two sides among cases of one bin each, by how much each bin can say of it, and how much all of them can. */
  const among = (bins: number, bin: (index: number) => number) => {
    const count = new Float64Array(4 * bins);
    for (let index = 0; index < does.length; index++) { const own = side(index); if (own >= 0) count[4 * bin(index) + 2 * own + does[index]]++; }
    let apart = 0, weight = 0;
    for (let at = 0; at < count.length; at += 4) {
      const given = count[at] + count[at + 1], lacking = count[at + 2] + count[at + 3], says = given && lacking ? given * lacking / (given + lacking) : 0;
      if (says) { weight += says; apart += says * (count[at + 3] / lacking - count[at + 1] / given); }
    }
    return { apart: weight ? apart / weight : 0, weight };
  };
  const all = among(1, () => 0);
  // Where next to no cases of the same kind are on both sides, nothing can be said of them.
  return kinds.some(({ of, bins }) => { const alike = among(bins + 1, (index) => of[index] + 1); return alike.weight >= 0.25 * all.weight && alike.apart * Math.sign(all.apart) < LEFT_ALIKE * Math.abs(all.apart); });
}

/**
 * Round LM-C217: whether what sets the cases with a value apart from those without is one value's doing. "35% of the cases with
 * Risk flag filled in go through “Enhanced check started”, none of the others" was all of those with “PEP” and none of those with
 * “Address mismatch”: `differ` says whether some of the cases with a value still differ from those without one, null for too few.
 */
function oneValueDoes({ of, picks }: Facet, counted: (index: number) => boolean, differ: (among: (index: number) => boolean) => boolean | null): boolean {
  return picks.some(({ from, to, cause }) => cause.kind === "value" && differ((index) => counted(index) && of[index] >= from && of[index] <= to) === true && differ((index) => counted(index) && (of[index] < from || of[index] > to)) === false);
}

/** Whether most of the cases without a value came in months in which others had one: a column that is there since June only parts the log by its time. */
function besideOthers(side: (index: number) => number, periods: Int32Array): boolean {
  const counts = new Map<number, [number, number]>();
  let all = 0, beside = 0;
  periods.forEach((period, index) => { const own = side(index); if (own < 0) return; const count = counts.get(period) ?? [0, 0]; count[own]++; counts.set(period, count); all += own; });
  for (const [given, lacking] of counts.values()) if (given >= 5) beside += lacking;
  return beside >= 0.5 * all;
}

/** `least`: what is worth telling in this log (leastGap). */
const far = (a: number, b: number, longer: number, least: number) => Math.max(a, b) >= longer * Math.max(least, Math.min(a, b));
function sorted(values: Float64Array, which: (index: number) => boolean): Float64Array {
  const kept = new Float64Array(values.length);
  let many = 0;
  for (let index = 0; index < values.length; index++) if (!Number.isNaN(values[index]) && which(index)) kept[many++] = values[index];
  return inOrder(kept.slice(0, many));
}
/** Two lists of numbers in order as one. */
function merged(a: Float64Array, b: Float64Array): Float64Array {
  const out = new Float64Array(a.length + b.length);
  for (let at = 0, i = 0, j = 0; at < out.length; at++) out[at] = j === b.length || i < a.length && a[i] <= b[j] ? a[i++] : b[j++];
  return out;
}

/** The place of each of `count` numbers among those listed, or one after the last of them. */
function binsOf(count: number, listed: readonly number[]): Int16Array {
  const bins = new Int16Array(count).fill(listed.length);
  listed.forEach((one, at) => { bins[one] = at; });
  return bins;
}

/** The cases with a number from one on, or below one, of a column with these numbers, as a cause. */
function partCause(key: string, sought: Extract<Sought, { from: number } | { below: number }>, numbers: Float64Array): Cause {
  // Round LM-C209: where nothing lies between, it is "of 0" and not "under 0.01".
  const none = "below" in sought && sought.below > 0 && !numbers.some((number) => number < sought.below && number !== 0);
  return { kind: "value", key, words: none ? bandWords("0") : bandWords("from" in sought ? fromWords(sought.from, sought.years) : belowWords(sought.below, sought.years)), sought };
}

/** Round LM-C288: a car's "Énergie" is "Électrique" or "Diesel": what it runs on, and not what the work used up. */
const FUEL = /energ|énerg/iu;
/** What two things can be looked for among: the values of the columns, who did a step, the weekday a case starts on. */
function* facetSlices(traces: readonly Trace[], columns: readonly AttributeBreakdown[], tags: readonly AttributeBreakdown[], table: LogCases["table"], clock: LogClock, read: Read): Slices<Facet[]> {
  const size = traces.length, facets: Facet[] = [], { offsets, steps, ends, starts, people, names } = table, known = new Set(people?.names);
  for (const entry of columns) {
    if (facets.length >= MOST_COLUMNS) break;
    if (entry.dates || entry.values.length < 2) continue;
    yield;
    const of = new Int16Array(size).fill(-1), late = givenAfter(traces, entry), after = { ...(late ? { after: late } : {}), ...(comesOfWork(entry.key) && !(FUEL.test(entry.key) && !entry.numeric) ? { result: true as const } : {}) };
    // Round LM-C180: "Minutes to connect “55”" of connections of 35, 45, 55, 70 or 90 minutes: a few numbers are less than one of them as well.
    // Round LM-C184: and "items “6”" of parcels of shoes, where those of four or more are graded twice.
    const few = entry.numeric && !entry.values.some(({ band }) => band) && entry.values.length < 13 && !entry.more && [severalAmounts, countsUp].some((counts) => counts(entry.key, entry.values.map(({ value }) => Number(value))));
    if (few || entry.values.some(({ band }) => band)) {
      const valueOf = caseValues(traces, entry), numbers = numbersOf(Float64Array, size, (_, index) => givenNumber(valueOf(index), entry.unset)), only = few ? null : fewNumbers(numbers), cuts = only ?? (few ? entry.values.map(({ value }) => Number(value)).sort((x, y) => x - y).slice(1) : withLimits(tenths(numbers), numbers, [...(entry.limits ?? []).map(({ from }) => from), ...[entry.jump, entry.jumpAfter, entry.jumpUntil].filter((number) => number != null)]));
      if (!cuts.length) continue;
      const years = numbers.every((value) => Number.isNaN(value) || isYear(value));
      yield* inChunks(size, (from, to) => { for (let index = from; index < to; index++) if (!Number.isNaN(numbers[index])) { let bin = 0; while (bin < cuts.length && numbers[index] >= cuts[bin]) bin++; of[index] = bin; } });
      facets.push({ of, ...after, bins: cuts.length + 1, number: true, numbers, ...(few || only ? { few: true as const } : {}), picks: [...cuts.flatMap((cut, at) => [{ from: at + 1, to: cuts.length, cause: partCause(entry.key, { level: entry.level, from: cut, ...(years ? { years } : {}) }, numbers) }, { from: 0, to: at, cause: partCause(entry.key, { level: entry.level, below: cut, ...(years ? { years } : {}), ...(entry.unset ? { unset: true } : {}) }, numbers) }]),
        // One of a few by itself: "Nights “2”" where the offer is for two nights, no more and no fewer.
        ...(few ? cuts.slice(0, -1).map((cut, at) => ({ from: at + 1, to: at + 1, cause: { kind: "value", key: entry.key, words: `“${entry.values.find(({ value }) => Number(value) === cut)!.label}”`, sought: { level: entry.level, value: entry.values.find(({ value }) => Number(value) === cut)!.value } } as Cause })) : [])] });
      continue;
    }
    const grouping = columnGrouping(traces, entry), rows = entry.values.filter((row) => row.cases < size);
    if (!grouping?.placesOf || !rows.length) continue;
    yield* inChunks(size, (from, to) => { for (let index = from; index < to; index++) {
      // A value that is not listed is one of the others.
      let bin = rows.length;
      grouping.placesOf!(index, (at) => { if (bin === rows.length) bin = at < rows.length ? at : -1; });
      of[index] = bin;
    } });
    const named = rows.filter(({ value }) => known.has(value.trim().toLowerCase())).length;
    // Round LM-C263: plumbing waits 18 days from the fifth floor up, and "Geschoss “8. OG” or “7. OG”" was told: each floor was held against the others, half of which wait as long.
    const inTurn = 2 * named >= rows.length || namedOnes(rows) ? null : countedThrough(rows.map(({ label }) => label));
    if (inTurn) {
      const binOf = new Int16Array(rows.length + 1), last = inTurn.counted - 1;
      inTurn.order.forEach((row, bin) => { binOf[row] = bin; });
      binOf[rows.length] = rows.length;
      for (let index = 0; index < size; index++) if (of[index] >= 0) of[index] = binOf[of[index]];
      const among = (from: number, to: number) => inTurn.order.slice(from, to + 1).map((row) => rows[row]), pick = (from: number, to: number) => {
        const [first, ...more] = among(from, to), end = more.at(-1);
        return { from, to, cause: { kind: "value", key: entry.key, words: `“${first.label}”${end ? ` ${more.length > 1 ? "to" : "or"} “${end.label}”` : ""}`, sought: { level: entry.level, value: first.value, ...(more.length ? { or: more.map(({ value }) => value) } : {}) } } as Cause };
      };
      facets.push({ of, ...after, bins: rows.length + 1, counted: true, picks: [
        ...rows.flatMap((_, bin) => among(bin, bin)[0].cases < FEWEST || saysNothing(among(bin, bin)[0].value) ? [] : [pick(bin, bin)]),
        ...Array.from({ length: last }, (_, at) => at).flatMap((at) => [...(at >= 1 ? [pick(0, at)] : []), ...(at + 1 < last ? [pick(at + 1, last)] : [])])] });
      continue;
    }
    facets.push({ of, ...after, bins: rows.length + 1, ...(2 * named >= rows.length ? { people: true } : {}), picks: rows.flatMap((row, at) => row.cases < FEWEST || saysNothing(row.value) ? [] : [{ from: at, to: at, cause: { kind: "value", key: entry.key, words: `“${row.label}”`, sought: { level: entry.level, value: row.value } } as Cause }]) });
  }
  // Round LM-C193: a request for a laptop takes long in one office only: the labels a case may hold several of were asked of nothing else.
  for (const entry of tags) {
    yield;
    const [row] = entry.values, rows = rowsOfCases(traces, entry), late = givenAfter(traces, entry);
    facets.push({ of: numbersOf(Int16Array, rows, (at) => at === 0 ? 0 : 1), ...(late ? { after: late } : {}), bins: 2, picks: [{ from: 0, to: 0, cause: { kind: "value", key: entry.key, words: `holding “${row.label}”`, sought: { level: entry.level, value: row.value, item: row.item } } }] });
  }
  // Round LM-C180: a log without other columns still names who does what and when.
  if (!facets.length && !people) return [];
  const days = new Int16Array(size).fill(-1), onDay = new Int32Array(7);
  yield* inChunks(size, (from, to) => { for (let index = from; index < to; index++) {
    const at = offsets[index], time = at < offsets[index + 1] ? starts && starts[at] <= ends[at] ? starts[at] : ends[at] : NaN;
    if (!Number.isNaN(time)) onDay[days[index] = new Date(clockWall(clock, time)).getUTCDay()]++;
  } });
  if (onDay.filter((cases) => cases >= FEWEST).length > 1) facets.push({ of: days, bins: 7, picks: DAYS.flatMap((_, day) => onDay[day] < FEWEST ? [] : [{ from: day, to: day, cause: { kind: "day", day } as Cause }]).concat(onDay[6] >= FEWEST / 2 && onDay[0] >= FEWEST / 2 ? [WEEKEND] : []) });
  if (!people) return facets;
  // The first time each step is done in each case; of two steps the same people do in the same cases, the later one.
  const does = new Int32Array(names.length), spots = new Float64Array(names.length);
  for (let index = 0; index < size; index++) for (let at = offsets[index]; at < offsets[index + 1]; at++) if (people.of[at] >= 0) { does[steps[at]]++; spots[steps[at]] += at - offsets[index]; }
  const hands: Facet[] = [], through = new Int32Array(names.length), seen = new Int32Array(names.length).fill(-1);
  for (let index = 0; index < size; index++) for (let at = offsets[index]; at < offsets[index + 1]; at++) if (seen[steps[at]] !== index) { seen[steps[at]] = index; through[steps[at]]++; }
  // Round LM-C266: the paper jams on the press that prints, before "Printing" is done: what only some cases go through and the same one does right before a step came of
  // their having it by then. That it is one press with one paper was said nowhere, as what goes wrong there comes before the step they are known by.
  const begun = (index: number, at: number): number => { const last = at; while (at > offsets[index] + 1 && people.of[at - 1] === people.of[at] && steps[at - 1] !== steps[at] && through[steps[at - 1]] <= USUAL * size) at--; return at === last ? at : at - 1; };
  const latest = names.map((_, step) => step).filter((step) => does[step] >= 2 * FEWEST).sort((a, b) => spots[b] / does[b] - spots[a] / does[a]), order = new Map(latest.map((step, place) => [step, place]));
  // Round RY: of a process of twelve steps those who do the last five were looked at, and never who had entered the data.
  const telling = latest.length > MOST_HANDS ? yield* tellingPlaces(latest.map((step) => handsSearched(step, people, table, begun)), read) : [], first = telling.length ? mostTellingFirst(telling).map((place) => latest[place]) : latest;
  for (const step of first) {
    if (hands.length === MOST_HANDS) break;
    yield;
    const who = new Int32Array(size).fill(-1), where = new Int32Array(size).fill(-1), counts = new Map<number, number>();
    for (let index = 0; index < size; index++) for (let at = offsets[index]; at < offsets[index + 1]; at++) if (steps[at] === step && people.of[at] >= 0) { who[index] = people.of[at]; where[index] = begun(index, at); counts.set(who[index], (counts.get(who[index]) ?? 0) + 1); break; }
    const busy = [...counts].filter(([, cases]) => cases >= FEWEST).sort(([, a], [, b]) => b - a).slice(0, 20).map(([person]) => person);
    if (busy.length < 2) continue;
    const bin = binsOf(people.names.length, busy), of = numbersOf(Int16Array, who, (person) => person < 0 ? -1 : bin[person]);
    // Round SZ: a port's boxes are declared by their agent and fetched by their haulier, and each of these has a column: whoever that names took three of the five places, and that one crane breaks the small boxes was not asked. Where there are places for all, who does it is asked as well.
    if (telling.length && facets.some((column) => !column.numbers && !column.number && saysWho(column, of, busy.length + 1))) continue;
    const facet: Facet = { of, bins: busy.length + 1, at: where, step, among: Math.max(1, latest.length / MOST_HANDS), picks: busy.map((person, at) => ({ from: at, to: at, cause: { kind: "who", name: (people.spelled ?? people.names)[person], step } })) };
    const same = hands.find((other) => { let alike = 0, both = 0; for (let index = 0; index < size; index++) if (who[index] >= 0 && other.of[index] >= 0) { both++; const own = facet.picks[of[index]]?.cause, their = other.picks[other.of[index]]?.cause; if (own?.kind === "who" && their?.kind === "who" && own.name === their.name) alike++; } return both >= 0.9 * does[step] && does[step] - both < FEWEST / 2 && alike >= 0.95 * both; });
    if (!same) { hands.push(facet); continue; }
    // Round SX: nor the later one where few come to it: who has “Found broken” is who did “Sorted”, one parcel in forty, and that Belt 2 breaks them was asked of those that were broken.
    const few = does[step] < 0.9 * does[same.step!];
    if (few || order.get(step)! > order.get(same.step!)!) { (same.too ??= []).push(step); continue; }
    hands[hands.indexOf(same)] = { ...facet, too: [...same.too ?? [], same.step!] };
  }
  return [...facets, ...hands];
}

/** Round SZ: the part of a step's cases in which whoever did it is the one a column's value always means, from which on the column says it. */
const SAID_BY_COLUMN = 0.97;
function saysWho({ of: value, bins }: Pick<Facet, "of" | "bins">, who: Int16Array, people: number): boolean {
  const count = new Int32Array(bins * people);
  let all = 0, said = 0;
  for (let index = 0; index < who.length; index++) if (who[index] >= 0 && value[index] >= 0) { count[value[index] * people + who[index]]++; all++; }
  for (let bin = 0; bin < bins; bin++) { let most = 0; for (let person = 0; person < people; person++) most = Math.max(most, count[bin * people + person]); said += most; }
  // One who does nearly all of it is no column's doing.
  const each = new Int32Array(people);
  count.forEach((cases, cell) => { each[cell % people] += cases; });
  return said >= SAID_BY_COLUMN * all && Math.max(...each) < SAID_BY_COLUMN * all;
}

/** Round RY: who does a step first, and where, in the cases searched. */
function handsSearched(step: number, { names, of: who }: NonNullable<LogCases["table"]["people"]>, { offsets, steps }: LogCases["table"], begun: (index: number, at: number) => number): Parameters<typeof tellingPlaces>[0][number] {
  const every = searchedOf(offsets.length - 1), many = Math.ceil((offsets.length - 1) / every), at = new Int32Array(many).fill(-1), counts = new Map<number, number>();
  for (let one = 0; one < many; one++) for (let place = offsets[one * every]; place < offsets[one * every + 1]; place++) if (steps[place] === step && who[place] >= 0) { at[one] = place; counts.set(who[place], (counts.get(who[place]) ?? 0) + 1); break; }
  const busy = [...counts].filter(([, cases]) => cases * every >= FEWEST).sort(([, a], [, b]) => b - a).slice(0, 20).map(([person]) => person), bin = binsOf(names.length, busy);
  return { step, bins: busy.length + 1, of: numbersOf(Int16Array, at, (place) => place < 0 ? -1 : bin[who[place]]), at: at.map((place, one) => place < 0 ? -1 : begun(one * every, place)) };
}

/**
 * Round LM-C169: the columns that change within the cases (the instrument, the room, the line a step is done on), each by
 * what stands at a step the first time a case comes to it. The first time only: a case that comes to it again has been on
 * more of them, and each would seem to lead there. Not one that only says who did the step, or what came of it.
 */
function* changingSlices(traces: readonly Trace[], breakdowns: readonly AttributeBreakdown[], { offsets, steps, people, names }: LogCases["table"], known: readonly Facet[], read: Read): Slices<Facet[]> {
  const size = traces.length, facets: Facet[] = [];
  const columns = tellingColumns(breakdowns).filter((entry) => entry.level === "event" && !entry.perCase && !entry.dates && !entry.list && !saysOutcome(entry.key) && entry.key !== OWNER_KEY && entry.distinct > 1 && entry.distinct <= MOST_VALUES && entry.values.length > 1 && entry.values.every(({ band, period }) => !band && !period));
  for (const { key, values } of columns.slice(0, MOST_CHANGING)) {
    const labels = new Map(values.filter(({ value }) => !saysNothing(value)).map(({ value, label }) => [value, label])), codes = new Map<string, number>(), nothing = new Set<string>(), at = new Map<number, Int32Array>(), counts = new Map<number, Map<number, number>>(), seen = new Int32Array(names.length);
    // Round QG: no event is made for one value of it, and what is counted at a step is found by its number.
    const own = new Array<{ codes: Int32Array; count: Map<number, number> } | undefined>(names.length);
    yield* inChunks(size, (from, to) => { for (let index = from; index < to; index++) {
      const trace = traces[index], acts = stepsIn(trace);
      for (let place = 0; place < acts.length; place++) {
        const activity = acts[place];
        if (seen[activity] === index + 1) continue;
        const value = cellIn(trace, place, key);
        if (!value) continue;
        let code = codes.get(value);
        if (code === undefined) { if (nothing.has(value)) continue; if (saysNothing(value)) { nothing.add(value); continue; } codes.set(value, code = codes.size); }
        seen[activity] = index + 1;
        let here = own[activity];
        if (!here) { own[activity] = here = { codes: new Int32Array(size).fill(-1), count: new Map() }; at.set(activity, here.codes); counts.set(activity, here.count); }
        here.codes[index] = code;
        here.count.set(code, (here.count.get(code) ?? 0) + 1);
      }
    } });
    const listed = [...codes.keys()], places = [...counts].map(([step, count]) => ({ step, busy: [...count].filter(([code, cases]) => cases >= FEWEST && labels.has(listed[code])).sort(([, a], [, b]) => b - a).slice(0, 20), cases: [...count.values()].reduce((sum, cases) => sum + cases, 0) }))
      .filter(({ busy }) => busy.length > 1).sort((a, b) => b.cases - a.cases), bins = places.map(({ busy }) => binsOf(listed.length, busy.map(([code]) => code))), told: Facet[] = [];
    // Round RY: of a line of eight stations the four busiest were looked at, and as every unit comes to each of them those were the first four.
    const telling = places.length > 1 ? yield* tellingPlaces(places.map(({ step, busy }, row) => {
      const every = searchedOf(size), codes = at.get(step)!, first = numbersOf(Int32Array, Math.ceil(size / every), (_, one) => { for (let place = offsets[one * every]; place < offsets[one * every + 1]; place++) if (steps[place] === step) return place; return -1; });
      return { step, bins: busy.length + 1, of: numbersOf(Int16Array, first, (_, one) => codes[one * every] < 0 ? -1 : bins[row][codes[one * every]]), at: first };
    }), read) : [{ comes: 0, waits: 0 }];
    // Of several steps that say the same (the room a patient is in at each) one is looked at, and then the next that tells something.
    for (const row of places.length > MOST_PLACES ? mostTellingFirst(telling).slice(0, 3 * MOST_PLACES) : places.keys()) {
      if (told.length === MOST_PLACES) break;
      const { step, busy } = places[row], bin = bins[row];
      yield;
      const of = numbersOf(Int16Array, at.get(step)!, (code) => code < 0 ? -1 : bin[code]), where = new Int32Array(size).fill(-1), who = new Int32Array(size).fill(-1);
      for (let index = 0; index < size; index++) for (let place = offsets[index]; place < offsets[index + 1]; place++) if (steps[place] === step) { where[index] = place; who[index] = people?.of[place] ?? -1; break; }
      const facet: Facet = { of, bins: busy.length + 1, at: where, step, telling: telling[row], among: Math.max(1, places.length / MOST_PLACES), picks: busy.map(([code], place) => ({ from: place, to: place, cause: { kind: "on", key, words: `“${labels.get(listed[code])}”`, step } })) };
      // Each one's own bench, the same room at two steps, a column that says for these cases what another does already.
      if (!tellsAlike(of, who) && ![...told, ...facets, ...known].some((other) => tellsAlike(of, other.of))) told.push(facet);
    }
    facets.push(...told);
  }
  return facets;
}

/** Every how manieth case is searched. */
const searchedOf = (size: number): number => Math.max(1, Math.ceil(size / SEARCHED));

/** Round RY: how much what a step is done with says of what comes later, and of the waits beside it, in errors beyond luck. */
interface Telling { comes: number; waits: number; }
/** From how many errors on something comes of it, and each how manieth one looked at is one with other waits: every machine of a plant is a little quicker or slower than the next, which says less than what comes of it. */
const COMES_OF_IT = 3, FOR_WAITS = 3;
/** Their places, those that tell the most first. */
function mostTellingFirst(telling: readonly Telling[]): number[] {
  const all = [...telling.keys()], comes = all.filter((at) => telling[at].comes > COMES_OF_IT).sort((a, b) => telling[b].comes - telling[a].comes), waits = all.sort((a, b) => telling[b].waits - telling[a].waits), first = new Set<number>();
  for (let turn = 1; first.size < all.length; turn++) { const next = (turn % FOR_WAITS ? comes : waits).find((at) => !first.has(at)) ?? waits.find((at) => !first.has(at))!; first.add(next); }
  return [...first];
}

/** The `most` of them that tell the most, in the order they are listed in. */
function mostTelling<T>(from: readonly T[], most: number, telling: (item: T) => Telling): T[] {
  if (from.length <= most) return [...from];
  const kept = new Set(mostTellingFirst(from.map(telling)).slice(0, most));
  return from.filter((_, at) => kept.has(at));
}

/**
 * Round RY: what each step is done with, by what comes later and by the waits beside it: what is there of two things together shows in each by itself. 75,000 circuit boards go through eight stations, and that one kind of them fails at one of four testers stood nowhere.
 */
function* tellingPlaces(places: readonly { step: number; bins: number; /** The value and the place of the cases searched, one after the other. */ of: Int16Array; at: Int32Array }[], { size, steps: later, start, did, last, over, ways, least }: Read): Slices<Telling[]> {
  const every = searchedOf(size), wide = later.length;
  const tallies = places.map(({ step, bins }) => {
    const own = ways.flatMap((way) => way.from === step || way.to === step ? [way.waits] : []);
    return { cases: new Float64Array(bins), held: new Float64Array(bins * wide), own, times: new Float64Array(bins * own.length), sums: new Float64Array(bins * own.length), squares: new Float64Array(own.length) };
  });
  for (const [row, { of, at }] of places.entries()) {
    const { cases, held, own: waits, times, sums, squares } = tallies[row];
    yield* inChunks(of.length, (from, to) => { for (let one = from; one < to; one++) {
      const own = of[one], index = one * every;
      if (own < 0) continue;
      if (over[index]) { cases[own]++; for (let next = start[index]; next < start[index + 1]; next++) if (last[next] > at[one]) held[own * wide + did[next]]++; }
      for (let way = 0; way < waits.length; way++) {
        const wait = waits[way][index];
        if (wait !== wait) continue;
        const log = Math.log(least + wait), cell = own * waits.length + way;
        times[cell]++; sums[cell] += log; squares[way] += log * log;
      }
    } });
  }
  return tallies.map(({ cases, held, own, times, sums, squares }) => {
    const bins = cases.length, all = cases.reduce((sum, count) => sum + count, 0);
    // As if each value were like all the others: the squares are as many as there are values less one, give or take.
    const errors = (sum: number, values: number) => values > 1 ? (sum - (values - 1)) / Math.sqrt(2 * (values - 1)) : 0;
    let comes = 0, longer = 0;
    for (let next = 0; next < wide; next++) {
      let through = 0, sum = 0, values = 0;
      for (let bin = 0; bin < bins; bin++) through += held[bin * wide + next];
      const share = through / all;
      if (!(share > 0 && share < 1)) continue;
      for (let bin = 0; bin < bins; bin++) if (cases[bin]) { values++; sum += (held[bin * wide + next] - share * cases[bin]) ** 2 / (cases[bin] * share * (1 - share)); }
      comes = Math.max(comes, errors(sum, values));
    }
    for (let way = 0; way < own.length; way++) {
      let count = 0, total = 0, between = 0, values = 0;
      for (let bin = 0; bin < bins; bin++) { const cell = bin * own.length + way; if (times[cell]) { values++; count += times[cell]; total += sums[cell]; between += sums[cell] ** 2 / times[cell]; } }
      if (count <= values) continue;
      const within = (squares[way] - between) / (count - values);
      if (within > 0) longer = Math.max(longer, errors((between - total ** 2 / count) / within, values));
    }
    return { comes, waits: longer };
  });
}

/** Round LM-C171: when the steps after which something comes more often at some hours or on some days than else are done, by the first time a case comes to each. */
function* momentFacetSlices(table: LogCases["table"], { size, steps, over }: Read, clock: LogClock): Slices<Facet[]> {
  const units = weekUnits(table, clock), { offsets, ends, starts } = table, finished = idsOf((index) => over[index] === 1, size), facets: Facet[] = [];
  if (!units.length || !steps.length) return [];
  // Round LM-C323: and when the cases start, by the hour, as the weekday they start on is a column of its own: "31% of the cases with Unit “5 North” go through “Escalated”"
  // and "25% of the cases that start between 22:00 and 6:00" were both 81% of that unit's at night.
  const laterOn = momentSteps(table, finished, 4 * FEWEST, table.names.length), starting = momentSteps(table, finished, 4 * FEWEST, table.names.length, true).find((step) => !laterOn.includes(step));
  const moments = [...laterOn.slice(0, MOST_STEPS), ...(starting === undefined ? [] : [starting])], moment = (at: number) => starts && starts[at] <= ends[at] ? starts[at] : ends[at];
  const asked = units.map((unit) => ({ places: unit === "hour" ? 24 : 7, placeOf: (at: number) => { const time = moment(at); return Number.isNaN(time) ? 0 : unit === "hour" ? hourOf(clock, time) : dayOf(clock, time); } }));
  const tallies = yield* momentTallySlices(table, finished, moments, steps, asked);
  for (const [which, unit] of units.entries()) {
    const { places, placeOf } = asked[which], { cases, held } = tallies[which];
    // How far any one place is from all of them, in what comes later.
    const apart = moments.map((_, row) => {
      const counts = cases.subarray(row * places, (row + 1) * places), all = counts.reduce((sum, count) => sum + count, 0);
      let most = 0;
      for (let to = 0; to < steps.length; to++) {
        let through = 0, squares = 0;
        for (let place = 0; place < places; place++) through += held[(row * places + place) * steps.length + to];
        const share = through / all;
        if (share < NEVER || share > 1 - NEVER) continue;
        for (let place = 0; place < places; place++) if (counts[place]) squares += (held[(row * places + place) * steps.length + to] - share * counts[place]) ** 2 / (counts[place] * share * (1 - share));
        most = Math.max(most, squares);
      }
      return { row, most, counts };
    });
    // Of a very large log only times that differ at all: what is there of two things together shows in each by itself.
    const least = size > SEARCHED ? places + 5 * Math.sqrt(2 * places) : 0;
    const farthest = apart.filter(({ row, most }) => most >= least && (moments[row] !== starting || unit === "hour")).sort((a, b) => b.most - a.most);
    for (const { row, counts } of [...farthest.filter(({ row }) => moments[row] !== starting).slice(0, MOST_MOMENTS), ...farthest.filter(({ row }) => moments[row] === starting)]) {
      yield;
      const of = new Int16Array(size).fill(-1), at = new Int32Array(size).fill(-1), step = moments[row];
      for (let index = 0; index < size; index++) for (let place = offsets[index]; place < offsets[index + 1]; place++) if (table.steps[place] === step) { at[index] = place; of[index] = placeOf(place); break; }
      const all = counts.reduce((sum, count) => sum + count, 0), picks = Array.from({ length: places }, (_, from) => from).flatMap((from) => (unit === "hour" ? HOURS_LONG : [1, 2]).flatMap((length) => {
        const to = (from + length - 1) % places, own = Array.from({ length }, (_, place) => counts[(from + place) % places]).reduce((sum, count) => sum + count, 0);
        return own < FEWEST || all - own < FEWEST || !counts[from] || !counts[to] ? [] : [{ from, to, cause: { kind: "when", step: step === starting ? null : step, window: { unit, from, length } } as Cause }];
      }));
      if (picks.length) facets.push({ of, bins: places, at, step, picks, moment: unit });
    }
  }
  return facets;
}

/** Round SG: whether a step was left out on the way to the next one. Round SI: and how long that way took, with it or without. */
const undoneFacetSlices = function* (table: LogCases["table"], { over, paired }: Read, measure: SpanMeasure): Slices<{ facets: Facet[]; ways: Read["ways"] }> {
  const left = yield* undoneStepSlices(table, over, undefined, measure);
  return {
    facets: left.map(({ step, to, of, at, onward }) => ({ of, bins: 2, at, step: to, undone: onward, leaves: step, picks: [{ from: 0, to: 0, cause: { kind: "undone", step } }] })),
    ways: left.flatMap(({ step, to, around }) => around && !paired.has(to) ? [{ from: around.from, to, waits: around.waits, past: step }] : []),
  };
};

/**
 * Round SI: a step left out that makes whichever case wait longer. Where nobody reminds the approver an approval takes 12 days, 3 with a reminder, large account or
 * small: told was where a step left out goes with something else, what comes of it (skipped-steps.ts) and who leaves it out, and of this nothing at all.
 */
function* leftOutSlices({ facets, ways }: { facets: readonly Facet[]; ways: Read["ways"] }, kinds: readonly Facet[], pairs: readonly CombinedCause[], read: Read): Slices<CombinedCause[]> {
  const told: (CombinedCause & { weight: number })[] = [], asked = [...ways, ...read.ways], errors = errorsAmong(Math.max(1, facets.length * asked.length)) + SURER, logOf = (wait: number) => Math.log(read.least + wait);
  for (const { of, undone, leaves, picks: [{ cause }] } of facets) {
    let best: (CombinedCause & { weight: number }) | undefined;
    for (const { from, to, waits, past } of asked) {
      if (from === null || to === null || (past === undefined ? !undone![from] : past !== leaves)) continue;
      // What it does only with something else is told of the two.
      if (pairs.some((pair) => pair.waits && pair.waits.from === from && pair.waits.to === to && pair.causes.some((other) => other.kind === "undone" && other.step === leaves))) continue;
      yield;
      const without = sorted(waits, (index) => of[index] === 0), rest = sorted(waits, (index) => of[index] === 1);
      if (Math.min(without.length, rest.length) < FEWEST || middle(without) < middle(rest) || !far(middle(without), middle(rest), LONGER, read.least) || !compareMedians(merged(without, rest), without, read.least) || surelyLonger(without, rest, logOf) < SURE_OF_FEW * errors) continue;
      const weight = (middle(without) - middle(rest)) * without.length, side = numbersOf(Int8Array, of, (did, index) => did < 0 || Number.isNaN(waits[index]) ? -1 : 1 - did);
      if (best && weight <= best.weight || onlyOtherMonths(waits.map((wait) => Number.isNaN(wait) ? 0 : wait), side, read.periods) || kinds.length && onlyItsKind(kinds, side, numbersOf(Float64Array, waits, logOf))) continue;
      best = { causes: [cause], ids: idsOf((index) => side[index] === 1, read.size), waits: { from, to, cases: without.length, median: middle(without), others: rest.length, othersMedian: middle(rest) }, weight };
    }
    // Two steps left out together are one finding.
    if (best && !told.some(({ waits }) => waits!.from === best!.waits!.from && waits!.to === best!.waits!.to)) told.push(best);
  }
  return told.sort((a, b) => b.weight - a.weight).slice(0, TOLD).map(({ weight: _, ...item }) => item);
}

/** Whether what one says of the cases follows from what the other does, in nearly all of them. Round QG: counted in one table: with a Map for each value of the other this took a fifth of all the search. */
/** Round SH: the part of a step's cases that have a value, for it to be a step of that kind of case only. */
const ITS_OWN = 0.98;
/**
 * Round SH: a step only one kind of case has, left out. Passengers of aircraft parked away from the gate wait 27 minutes at the door where nobody ordered the
 * buses, 9 where somebody did; as no other aircraft need a bus the two things could not be held against each other, and "stand “Remote”: 14 minutes, the others 9" was said.
 */
function* ownStepSlices(facets: readonly Facet[], read: Read, table: LogCases["table"], measure: SpanMeasure): Slices<CombinedCause[]> {
  const { size, over, steps, periods, start, did } = read, kinds = facets.filter(({ at, number }) => !at && !number), through = new Int32Array(table.names.length), told: CombinedCause[] = [];
  const asked: { kind: Facet; pick: Facet["picks"][number]; own: Set<number>; cases: number }[] = [];
  for (let index = 0; index < size; index++) for (let at = start[index]; at < start[index + 1]; at++) through[steps[did[at]]]++;
  for (const kind of kinds) {
    yield;
    const held = new Int32Array(steps.length * kind.bins), cases = new Int32Array(kind.bins);
    for (let index = 0; index < size; index++) { const bin = kind.of[index]; if (!over[index] || bin < 0) continue; cases[bin]++; for (let at = start[index]; at < start[index + 1]; at++) held[did[at] * kind.bins + bin]++; }
    for (const pick of kind.picks) if (pick.from === pick.to && cases[pick.from] >= 2 * FEWEST) {
      const own = steps.filter((step, place) => held[place * kind.bins + pick.from] >= Math.max(FEWEST, ITS_OWN * through[step]));
      if (own.length) asked.push({ kind, pick, own: new Set(own), cases: cases[pick.from] });
    }
  }
  // The same step belongs to the narrowest kind that has it.
  const taken = new Set<number>(), /** Round SS: what comes of leaving it out is told, or was asked where it is decided how a case goes on. */ forked = new Set<number>(), walk = asked.length ? yield* caseTimesWalk(table, measure) : null;
  for (const { kind, pick, own } of asked.sort((a, b) => a.cases - b.cases)) {
    const among = Uint8Array.from(kind.of, (bin) => Number(bin === pick.from)), others = kinds.filter((facet) => facet !== kind);
    /** What comes of the cases without the step more often; `to`: the step that follows it anyway. */
    const comesOf = function* (step: number, to: number, side: Int8Array, onward: Uint8Array): Slices<CombinedCause | undefined> {
      const causes = [pick.cause, { kind: "undone", step }] as const, errors = errorsAmong(Math.max(1, MOST_HANDS * (steps.length + read.ways.length)));
      let comes: CombinedCause | undefined, wider = 0;
      for (const [place, then] of steps.entries()) {
        if (then === step || then === to || !onward[then] || read.again[place] === 1) continue;
        yield;
        const does = goThrough(read, place), { cases, held } = countSides(Int8Array.from(side, (own) => own < 0 ? 3 : own), over, does), [own, rest] = [held[0] / cases[0], held[1] / cases[1]];
        if (Math.min(cases[0], cases[1]) < FEWEST || own <= rest || own - rest <= wider || !wide(own, rest) || rest > 0.5 || !sharesApart(held[0], cases[0], held[1], cases[1], errors)) continue;
        const sides = side.map((own, index) => own < 0 || !over[index] ? -1 : 1 - own);
        if (onlyOtherMonths(does, sides, periods) || others.length && onlyItsKind(others, sides, Float64Array.from(does))) continue;
        wider = own - rest;
        comes = { causes, ids: idsOf((index) => side[index] === 0, size), comes: { step: then, twin: firstTwin(table, then), ...lastThere(table, then), cases: cases[0], held: held[0], others: cases[1], othersHeld: held[1], ofKind: true } };
      }
      return comes;
    };
    for (const { step, to, of, onward } of yield* undoneStepSlices(table, over, among)) {
      if (!own.has(step) || taken.has(step)) continue;
      taken.add(step);
      const causes = [pick.cause, { kind: "undone", step }] as const, side = Int8Array.from(of, (did) => did < 0 ? -1 : did), errors = errorsAmong(Math.max(1, MOST_HANDS * (steps.length + read.ways.length))), logOf = (wait: number) => Math.log(read.least + wait);
      // Steps go on side by side: a wait is from the step that it is for, not from whichever happened to be the last before it.
      const ways = new Map<number, Float64Array>();
      yield* inChunks(size, (low, high) => { for (let index = low; index < high; index++) if (side[index] >= 0) walk!(index, (from, until, seconds) => {
        if (from === null || from === until || !onward[from]) return;
        const key = from * onward.length + until, waits = ways.get(key) ?? ways.set(key, new Float64Array(size).fill(NaN)).get(key)!;
        if (Number.isNaN(waits[index])) waits[index] = seconds;
      }); });
      let wait: CombinedCause | undefined, gap = 0;
      for (const [key, waits] of ways) {
        yield;
        const from = Math.floor(key / onward.length), until = key % onward.length;
        const both = sorted(waits, (index) => side[index] === 0), rest = sorted(waits, (index) => side[index] === 1);
        if (Math.min(both.length, rest.length) < FEWEST || !compareMedians(merged(both, rest), both, read.least) || !far(middle(both), middle(rest), LONGER, read.least) || middle(both) < middle(rest) || surelyLonger(both, rest, logOf) < SURE_OF_FEW * errors) continue;
        const sides = side.map((own, index) => own < 0 || Number.isNaN(waits[index]) ? -1 : 1 - own);
        if (onlyOtherMonths(waits.map((time) => Number.isNaN(time) ? 0 : time), sides, periods) || others.length && onlyItsKind(others, sides, numbersOf(Float64Array, waits, logOf))) continue;
        const longer = (middle(both) - middle(rest)) * both.length;
        if (longer > gap) { gap = longer; wait = { causes, ids: idsOf((index) => side[index] === 0, size), waits: { from, to: until, cases: both.length, median: middle(both), others: rest.length, othersMedian: middle(rest), ofKind: true } }; }
      }
      if (wait) told.push(wait);
      const comes = yield* comesOf(step, to, side, onward);
      if (comes) { told.push(comes); forked.add(step); }
    }
    for (const step of own) if (!forked.has(step)) {
      forked.add(step);
      const fork = yield* forkedStepSlices(table, over, among, step);
      if (!fork) continue;
      const comes = yield* comesOf(step, -1, Int8Array.from(fork.of), fork.onward);
      if (comes) told.push(comes);
    }
  }
  return told.slice(0, TOLD);
}

function tellsAlike(of: ArrayLike<number>, other: ArrayLike<number>): boolean {
  let width = 0, rows = 0, cases = 0, same = 0, beside = 0;
  for (let index = 0; index < of.length; index++) { if (of[index] >= width) width = of[index] + 1; if (other[index] >= rows) rows = other[index] + 1; }
  const both = new Uint32Array(width * rows);
  for (let index = 0; index < of.length; index++) {
    if (of[index] < 0) continue;
    cases++;
    if (other[index] < 0) continue;
    beside++;
    both[other[index] * width + of[index]]++;
  }
  for (let row = 0; row < both.length; row += width) { let most = 0; for (let at = row; at < row + width; at++) if (both[at] > most) most = both[at]; same += most; }
  return beside >= 0.95 * cases && same >= 0.95 * beside;
}

/** Round LM-C169: what a step was done with that is followed by another step more, or less, often than anything else it is done with, and among cases of the same kind too. */
function* aloneSlices(changing: readonly Facet[], kinds: readonly Facet[], pairs: readonly CombinedCause[], read: Read, table: LogCases["table"]): Slices<CombinedCause[]> {
  const { size, steps, start, did, last, over, periods } = read;
  interface Lead { facet: Facet; pick: number; step: number; weight: number; comes: NonNullable<CombinedCause["comes"]>; }
  const found: Lead[] = [], tallies: { facet: Facet; cases: Float64Array; held: Float64Array; over: Uint8Array }[] = [];
  let looked = 0;
  for (const facet of changing) {
    const cases = new Float64Array(facet.bins), held = new Float64Array(facet.bins * steps.length);
    yield* inChunks(size, (from, to) => { for (let index = from; index < to; index++) {
      const bin = facet.of[index];
      if (bin < 0 || !over[index]) continue;
      cases[bin]++;
      for (let at = start[index]; at < start[index + 1]; at++) if (last[at] > facet.at![index]) held[bin * steps.length + did[at]]++;
    } });
    tallies.push({ facet, cases, held, over: endedByThen(facet, over, table) });
    looked += facet.picks.length * steps.length * (facet.among ?? 1);
  }
  const errors = errorsAmong(Math.max(1, looked)) + SURER;
  const ended = new Map(tallies.map(({ facet, over }) => [facet, over]));
  for (const { facet, cases: ofBins, held } of tallies) for (let step = 0, after = comeAfter(read, facet); step < steps.length; step++) {
    if (!after[step]) continue;
    // Whether a step is done again is asked of the cases that go on.
    const none = steps[step] === facet.step ? ended.get(facet)! : undefined, cases = none?.includes(1) ? ofBins.map((count, bin) => none[bin] ? 0 : count) : ofBins;
    const all = cases.reduce((sum, count) => sum + count, 0), allHeld = cases.reduce((sum, count, bin) => sum + (count ? held[bin * steps.length + step] : 0), 0), shares = [...cases].map((count, bin) => held[bin * steps.length + step] / count);
    if (shares.some((share, bin) => cases[bin] >= FEWEST && share >= SAYS_IT && shares.some((other, beside) => cases[beside] >= FEWEST && other <= 1 - SAYS_IT))) continue;
    facet.picks.forEach((_, pick) => {
      const own = cases[pick], through = held[pick * steps.length + step], others = all - own, othersHeld = allHeld - through;
      if (own < FEWEST || others < FEWEST || !wide(through / own, othersHeld / others) || !sharesApart(through, own, othersHeld, others, errors)) return;
      const beyond = Math.abs(Math.asin(Math.sqrt(through / own)) - Math.asin(Math.sqrt(othersHeld / others))) * 2 * Math.sqrt(own * others / all);
      found.push({ facet, pick, step, weight: beyond * (through / own > othersHeld / others ? 1.5 : 1) * (facet.step === steps[step] ? AGAIN : 1), comes: { step: steps[step], cases: own, held: through, others, othersHeld } });
    });
  }
  const told: CombinedCause[] = [], columns = new Set<string>();
  for (const { facet, pick, step, comes } of found.sort((a, b) => b.weight - a.weight)) {
    if (told.length === TOLD) break;
    const cause = facet.picks[pick].cause as Extract<Cause, { kind: "on" }>;
    // One finding of a column; where it holds only together with another thing, that is told of the two.
    if (columns.has(cause.key) || pairs.some((pair) => pair.comes && pair.causes.some((other) => other.kind === "on" && other.key === cause.key) && (pair.comes.step === steps[step] || steps[step] === facet.step
      // Round SX: nor by the step that one always comes with: "6% of the cases with Place “Graz” … go through “Found broken” and “Wrapped again”, 1% of the others" is what Belt 2 breaks there, 17%.
      || pair.comes.twin === steps[step] || pair.comes.step === firstTwin(table, steps[step])))) continue;
    yield;
    const none = steps[step] === facet.step ? ended.get(facet)! : undefined;
    const does = goThrough(read, step, facet.at), side = numbersOf(Int8Array, facet.of, (bin, index) => bin < 0 || !over[index] || none?.[bin] ? -1 : Number(bin === pick));
    if (onlyOtherMonths(does, side, periods)) continue;
    let stays = true;
    for (const kind of kinds) { if (!stays) break; yield; stays = kind.at?.some((at, index) => at > facet.at![index] && facet.of[index] >= 0) || staysWithin(kind, side, does, comes); }
    if (!stays) continue;
    columns.add(cause.key);
    told.push({ causes: [cause], ids: idsOf((index) => facet.of[index] === pick, size), comes: steps[step] === facet.step ? { ...comes, again: true } : { ...comes, twin: firstTwin(table, steps[step]), ...lastThere(table, steps[step]) } });
  }
  return told;
}

/**
 * Round PG: the values (1) whose cases mostly end with a step the others hardly end with. "None of the cases with
 * Ablehnungsgrund “Vertragsbindung” on “Anmeldung abgelehnt” do it more than once" only says that those are cancelled;
 * and held against them too, every other reason seems to lead there more often.
 */
function endedByThen({ of, bins }: Facet, over: ArrayLike<number>, { offsets, steps, names }: LogCases["table"]): Uint8Array {
  const cases = new Float64Array(bins), ends = new Float64Array(bins * names.length), all = new Float64Array(names.length);
  let size = 0;
  for (let index = 0; index < of.length; index++) {
    const bin = of[index];
    if (bin < 0 || !over[index] || offsets[index + 1] === offsets[index]) continue;
    const last = steps[offsets[index + 1] - 1];
    size++; cases[bin]++; all[last]++; ends[bin * names.length + last]++;
  }
  return Uint8Array.from(cases, (own, bin) => Number(own > 0 && size > own && names.some((_, step) => {
    const held = ends[bin * names.length + step];
    return held / own - (all[step] - held) / (size - own) >= 0.5;
  })));
}

/** Whether most of a difference is there among cases of one kind too: an instrument that gets all the soil has the soil's repeats. Where most of its cases have no others of their kind nothing can be said. */
function staysWithin({ of, bins }: Facet, side: Int8Array, does: Uint8Array, { cases, held, others, othersHeld }: NonNullable<CombinedCause["comes"]>): boolean {
  const count = new Float64Array(4 * (bins + 1));
  for (let index = 0; index < side.length; index++) if (side[index] >= 0) count[4 * (of[index] + 1) + 2 * side[index] + does[index]]++;
  let compared = 0, gap = 0;
  for (let at = 0; at < count.length; at += 4) {
    const own = count[at + 2] + count[at + 3], beside = count[at] + count[at + 1];
    if (!own || beside < 5) continue;
    compared += own;
    gap += count[at + 3] - own * count[at + 1] / beside;
  }
  const all = held / cases - othersHeld / others;
  return compared >= BESIDE * cases && gap / compared * Math.sign(all) >= STAYS * Math.abs(all);
}

/**
 * Round LM-C176: whether two things together, one of them a range of a number, only name a kind of case: that 41% of the
 * bookings of 2 nights for 400 or more order from the room service, 11% and 15% of the others, is that they are the suites.
 * What is left of the difference among cases of one kind is then little. A column that decides the step wholly may only say
 * that it was taken. Round SQ: not one of which several values always have it and several never do: of a bank's payments the
 * instant and the foreign ones are all notified, no others, and "11% of the cases with “Settled” on a Monday between 4:00 and 12:00
 * end with “Customer notified”; 38% of the others" was how many of which are settled then.
 */
const onlyItsKind = (kinds: readonly Pick<Facet, "of" | "bins">[], side: Int8Array, values: Float64Array): boolean => kindBehind(kinds, side, values) !== undefined;
/** The first of these kinds it only names, if any. */
function kindBehind<T extends Pick<Facet, "of" | "bins">>(kinds: readonly T[], side: Int8Array, values: Float64Array): T | undefined {
  const mean = (of: number) => { let sum = 0, cases = 0; for (let index = 0; index < side.length; index++) if (side[index] === of) { sum += values[index]; cases++; } return { cases, mean: sum / cases }; };
  const own = mean(1), all = own.mean - mean(0).mean;
  return kinds.find(({ of, bins }) => {
    const count = new Float64Array(2 * (bins + 1)), sum = new Float64Array(count.length);
    for (let index = 0; index < side.length; index++) if (side[index] >= 0) { const at = 2 * (of[index] + 1) + side[index]; count[at]++; sum[at] += values[index]; }
    return namesKind(count, sum, own.cases, all);
  });
}
/** The same of cases counted by kind, each time those without both things and then those with them (`own` of them); `all`: how far apart the two are as a whole. */
function namesKind(count: Float64Array, sum: Float64Array, own: number, all: number): boolean {
  let compared = 0, weights = 0, gap = 0, decides = true, never = 0, always = 0;
  for (let at = 0; at < count.length; at += 2) {
    const share = (sum[at] + sum[at + 1]) / (count[at] + count[at + 1]);
    if (count[at] + count[at + 1] >= SAME_KIND) { if (share !== 0 && share !== 1) decides = false; else if (at) { if (share) always++; else never++; } }
    if (!count[at + 1] || count[at] < SAME_KIND) continue;
    const weight = count[at] * count[at + 1] / (count[at] + count[at + 1]);
    compared += count[at + 1]; weights += weight;
    gap += weight * (sum[at + 1] / count[at + 1] - sum[at] / count[at]);
  }
  return (!decides || never > 1 && always > 1) && compared >= BESIDE_KIND * own && gap / weights * Math.sign(all) < LEFT_KIND * Math.abs(all);
}

/**
 * Round LM-C178: whether a number goes further by itself, from another limit on, than it does here with something else. "73%
 * of the cases with Erstantrag “nein” and Betrag of 3,800 or more go to the board, 45% of the others of 3,800 or more" was
 * told of a board that decides from 5,000 on: 83% of those go there, and none below.
 */
function furtherAlone({ of, picks }: Facet, asked: (index: number) => boolean, does: Uint8Array, share: number, more: number): boolean {
  const bins = Math.max(...picks.map(({ to }) => to)) + 1, cases = new Float64Array(bins), held = new Float64Array(bins);
  for (let index = 0; index < of.length; index++) if (asked(index)) { cases[of[index]]++; held[of[index]] += does[index]; }
  return picks.some(({ from, to }) => { let all = 0, own = 0; for (let bin = from; bin <= to; bin++) { all += cases[bin]; own += held[bin]; } return all >= FEWEST && more * (own / all - share) >= 0; });
}

/** Round SG: the numbers from the second on of a column that has two to four of them, or null: lines of 50, 100, 250 or 1,000 Mbit are told by ranges, and as they have no tenths nothing was asked of them beside another thing. */
function fewNumbers(numbers: Float64Array): number[] | null {
  const cases = new Map<number, number>();
  for (const number of numbers) if (Number.isFinite(number)) { cases.set(number, (cases.get(number) ?? 0) + 1); if (cases.size > 4) return null; }
  const listed = [...cases.keys()].sort((a, b) => a - b);
  return listed.length < 2 ? null : listed.slice(1);
}
/** Round numbers near each tenth of the values. */
function tenths(numbers: Float64Array): number[] {
  const values = inOrder(numbers.filter((value) => Number.isFinite(value))), cuts: number[] = [];
  if (values.length < 4 * FEWEST) return [];
  let distinct = 1;
  for (let at = 1; at < values.length && distinct < 5; at++) if (values[at] !== values[at - 1]) distinct++;
  if (distinct < 5) return [];
  const at = (part: number) => values[Math.min(values.length - 1, Math.floor(part * values.length))];
  for (let tenth = 1; tenth < 10; tenth++) {
    const cut = roundest(at(tenth / 10 - 0.03), at(tenth / 10 + 0.03), at(tenth / 10));
    if (cut !== null && cut > (cuts.at(-1) ?? values[0]) && cut <= values[values.length - 1]) cuts.push(cut);
  }
  return cuts;
}

/** Round LM-C180: with the numbers from which on a step is taken instead of those beside them: "Refund approved" is for 30 or more, and with another thing it read "29 or more". */
function withLimits(cuts: readonly number[], numbers: Float64Array, limits: readonly number[]): number[] {
  if (!cuts.length || !limits.length) return [...cuts];
  const values = numbers.filter((value) => Number.isFinite(value)).sort(), below = (cut: number) => { let low = 0, high = values.length; while (low < high) { const mid = (low + high) >> 1; if (values[mid] < cut) low = mid + 1; else high = mid; } return low; };
  const own = [...new Set(limits)].filter((limit) => below(limit) >= FEWEST && values.length - below(limit) >= FEWEST);
  return [...cuts.filter((cut) => !own.some((limit) => Math.abs(below(limit) - below(cut)) < 0.05 * values.length)), ...own].sort((a, b) => a - b);
}
/**
 * Round LM-C185: a range of a number that begins (or ends) where the cases with the other thing part most surely. Of claims for medical care
 * those of 1,000 or more go to an external review, and "65% of the cases with category “Medical” and amount of 700 or more" do. `valueOf`: what
 * is asked of a case, NaN where it does not count. The limit stays where it is nearly as sure as any.
 */
function fromOwnLimit(facet: Facet, pick: Facet["picks"][number], order: Int32Array, valueOf: (index: number) => number, share: boolean): [Facet, Facet["picks"][number]] {
  const { cause } = pick, sought = cause.kind === "value" ? cause.sought : undefined, numbers = facet.numbers!;
  if (cause.kind !== "value" || !sought || "value" in sought) return [facet, pick];
  const values = new Float64Array(order.length), cases = new Float64Array(order.length);
  let many = 0, all = 0, squares = 0;
  for (const index of order) { const value = valueOf(index); if (Number.isNaN(value)) continue; cases[many] = numbers[index]; values[many++] = value; all += value; squares += value * value; }
  const spread = share ? 1 : Math.sqrt(Math.max(1e-9, squares / many - (all / many) ** 2));
  const up = "from" in sought, now = up ? sought.from : sought.below, cuts: { at: number; low: number; sure: number }[] = [];
  let sum = 0, way = 0;
  for (let at = 0; at < many; at++) {
    if (at >= FEWEST_BOTH && many - at >= FEWEST_BOTH && cases[at] !== cases[at - 1]) {
      const gap = (all - sum) / (many - at) - sum / at;
      // Of shares by how much likelier two of them are than one: none of those without a discount are refused, which by the squares alone would draw the limit there.
      cuts.push({ at: cases[at], low: cases[at - 1], sure: share ? Math.sign(gap) * Math.sqrt(2 * Math.max(0, likely(sum, at) + likely(all - sum, many - at) - likely(all, many))) : gap / spread * Math.sqrt(at * (many - at) / many) });
      // Which way it goes at the limit as it is: another limit has to part them the same way.
      if (cases[at] <= now || !way) way = Math.sign(gap);
    }
    sum += values[at];
  }
  const sureness = cuts.map(({ sure }) => sure * way), best = sureness.reduce((most, sure, at) => sure > sureness[most] ? at : most, 0);
  if (!cuts.length || sureness[best] <= 0) return [facet, pick];
  let low = best, high = best;
  while (low > 0 && sureness[low - 1] > 0 && sureness[low - 1] ** 2 >= sureness[best] ** 2 - AS_SURE) low--;
  while (high < cuts.length - 1 && sureness[high + 1] > 0 && sureness[high + 1] ** 2 >= sureness[best] ** 2 - AS_SURE) high++;
  if (now > cuts[low].low && now <= cuts[high].at) return [facet, pick];
  if (facet.few) { const near = facet.picks.find(({ cause: other }) => other.kind === "value" && other.sought && (up ? "from" in other.sought && other.sought.from === cuts[best].at : "below" in other.sought && other.sought.below === cuts[best].at)); return near ? [facet, near] : [facet, pick]; }
  const cut = roundest(cuts[low].low, cuts[high].at, cuts[best].at) ?? cuts[best].at, years = sought.years, { level } = sought;
  return [{ ...facet, of: numbersOf(Int16Array, numbers, (number) => Number.isNaN(number) ? -1 : Number(number >= cut)), bins: 2, picks: [] },
    { from: Number(up), to: Number(up), cause: partCause((cause as Cause & { kind: "value" }).key, up ? { level, from: cut, ...(years ? { years } : {}) } : { level, below: cut, ...(years ? { years } : {}), ...("unset" in sought ? { unset: true } : {}) }, numbers) }];
}
/** The logarithm of how likely it is that so many of the cases do it, at the share that do. */
const likely = (held: number, cases: number): number => [held, cases - held].reduce((sum, count) => count > 0 ? sum + count * Math.log(count / cases) : sum, 0);
/** By how much less the square of a limit's errors may be for it to be as good as the surest. */
const AS_SURE = 7;
/** Where each case lies of two things: with both (0), the first alone (1), the second alone (2), neither (3), or it says nothing of one (-1). */
function sidesOf(a: Facet, own: Range, b: Facet, other: Range): Int8Array {
  const inA = Uint8Array.from({ length: a.bins }, (_, bin) => within(own, bin) ? 0 : 2), inB = Uint8Array.from({ length: b.bins }, (_, bin) => within(other, bin) ? 0 : 1), size = a.of.length, side = new Int8Array(size);
  for (let index = 0; index < size; index++) side[index] = a.of[index] < 0 || b.of[index] < 0 ? -1 : inA[a.of[index]] + inB[b.of[index]];
  return side;
}
/** The cases that are over by the bins they are in of two things, and how many of them do it; `kind`: and by what they are of a third, the ones it says nothing of first. */
function countCells(a: Facet, b: Facet, over: Uint8Array, does: Uint8Array, { out, kind }: { /** Cases left out. */ out?: Uint8Array; kind?: Facet } = {}): { cases: Int32Array; held: Int32Array } {
  const { of: ofA } = a, { of: ofB, bins } = b, deep = kind ? kind.bins + 1 : 1, cases = new Int32Array(a.bins * bins * deep), held = new Int32Array(cases.length);
  for (let index = 0; index < over.length; index++) {
    if (!over[index] || out?.[index] || ofA[index] < 0 || ofB[index] < 0) continue;
    const cell = (ofA[index] * bins + ofB[index]) * deep + (kind ? kind.of[index] + 1 : 0);
    cases[cell]++; held[cell] += does[index];
  }
  return { cases, held };
}
/** Cells of such counts kept at once. */
const CELLS_KEPT = 4_000_000, MOST_CELLS = 200_000;
/** The cases that are over on each side, and how many of them do it. */
function countSides(side: Int8Array, over: Uint8Array, does: Uint8Array): { cases: number[]; held: number[] } {
  const cases = [0, 0, 0, 0], held = [0, 0, 0, 0];
  for (let index = 0; index < side.length; index++) if (side[index] >= 0 && over[index]) { cases[side[index]]++; held[side[index]] += does[index]; }
  return { cases, held };
}
/** The cases with a time, by it from the shortest up; and the times of some of them in that order. */
function timesInOrder(values: Float64Array): Int32Array {
  const known = idsOf((index) => !Number.isNaN(values[index]), values.length);
  return numbersOf(Int32Array, orderOf(numbersOf(Float64Array, known, (index) => values[index])), (at) => known[at]);
}
function sortedBy(order: Int32Array, values: Float64Array, which: (index: number) => boolean): Float64Array {
  const kept = new Float64Array(order.length);
  let many = 0;
  for (let at = 0; at < order.length; at++) if (which(order[at])) kept[many++] = values[order[at]];
  return kept.slice(0, many);
}

/** Values that count something through, at least, and the others beside them at most ("EG" beside "1. OG" to "8. OG"). */
const COUNTED = 5, UNCOUNTED = 2;
/** Round LM-C313: many numbers with a few cases each are the names of things, not how far something has come: two items go with "delivery116", and "delivery “delivery116” to “delivery199”" was told of them. */
const ONES = 20, OF_ONE = 10;
export const namedOnes = (rows: readonly { cases: number }[]): boolean => rows.length > ONES && rows.reduce((sum, { cases }) => sum + cases, 0) < OF_ONE * rows.length;
/** Round LM-C263: the places of these labels in the order they count in, the ones without a number last; null where they do not differ by one number alone. */
export function countedThrough(labels: readonly string[]): { order: number[]; counted: number } | null {
  const parts = labels.map((label) => /^(\D*)(\d{1,3})(\D*)$/.exec(label.trim())), kinds = new Map<string, number>();
  for (const part of parts) if (part) { const kind = `${part[1]}\u0000${part[3]}`; kinds.set(kind, (kinds.get(kind) ?? 0) + 1); }
  const [kind, counted] = [...kinds].sort((a, b) => b[1] - a[1])[0] ?? ["", 0], number = parts.map((part) => part && `${part[1]}\u0000${part[3]}` === kind ? Number(part[2]) : Infinity);
  if (counted < COUNTED || labels.length - counted > UNCOUNTED || new Set(number.filter(Number.isFinite)).size < counted) return null;
  return { order: labels.map((_, at) => at).sort((a, b) => number[a] === number[b] ? a - b : number[a] - number[b]), counted };
}

/**
 * Round QA: by how many standard errors these cases wait longer than the others. Of 60 made-up logs in which nothing goes with anything four said that the 30 to 40 cases of one shop on one
 * weekday do: so few that happen to lie close together look surer than they are. They are taken to lie as far apart as the others do, and to be as few as they are (from Student's t to the normal).
 */
function surelyLonger(those: ArrayLike<number>, others: ArrayLike<number>, scale: (wait: number) => number): number {
  const figures = (waits: ArrayLike<number>) => {
    let sum = 0, squares = 0;
    for (let at = 0; at < waits.length; at++) { const own = scale(waits[at]); sum += own; squares += own * own; }
    const mean = sum / waits.length;
    return { mean, spread: Math.max(0, squares / waits.length - mean * mean) };
  };
  const mine = figures(those), theirs = figures(others), free = Math.min(those.length, others.length) - 1;
  const t = (mine.mean - theirs.mean) / Math.sqrt(Math.max(1e-9, Math.max(mine.spread, theirs.spread) * (1 / those.length + 1 / others.length)));
  return Math.sign(t) * Math.sqrt(free * Math.log1p(t * t / free)) * (1 - 2 / (8 * free + 3));
}

/**
 * Round SX: whether the one is who (which belt) did a step and the other where (in which hub), said at this step or another one. "Belt 3" is there in each of four hubs, and only in
 * Cologne it damages parcels: 7% of those sorted on it, under 1% of all others. Nothing was told of it, as no two things said on a step were held against each other.
 */
const machineAt = (a: Facet, b: Facet): boolean => [a, b].some(({ picks: [pick] }) => pick?.cause.kind === "who") && [a, b].some(({ picks: [pick] }) => pick?.cause.kind === "on");
/** The two things that together, and neither of them alone, go with a step or a long wait. */
function* pairSlices(facets: readonly Facet[], read: Read, table: LogCases["table"], clock?: LogClock): Slices<CombinedCause[]> {
  const { size, steps, again, start, did, last, over, ways, periods } = read, every = searchedOf(size);
  interface Candidate { a: Facet; b: Facet; own: Facet["picks"][number]; other: Facet["picks"][number]; step?: number; /** Round LM-C185: its place among the steps: only the cases that come to it are counted. */ gate?: number; way?: number; /** Round LM-C287: the one of the two (0, 1) that is the kind of case the other is held against within. */ kind?: 0 | 1; weight: number; /** Round TA: one of the four sides (nearly) always goes through the step. */ routine?: boolean; }
  const candidates: Candidate[] = [], logOf = (wait: number) => Math.log(read.least + wait), logs = new Map<number, Float64Array>(), logsOf = (way: number) => logs.get(way) ?? logs.set(way, numbersOf(Float64Array, ways[way].waits, logOf)).get(way)!;
  // Round LM-C171: many times of the day are asked for, which must not hide what lies in the columns alone.
  const afters = new Map<Facet, Uint8Array>();
  // Round SX: of two things said at two steps, what comes after both.
  const later = new Map<Facet, Map<Facet, Int32Array>>(), placesBoth = (a: Facet, b: Facet): Int32Array | undefined => {
    if (!a.at || !b.at || a.step === b.step) return b.at ?? a.at;
    const of = later.get(a) ?? later.set(a, new Map()).get(a)!;
    return of.get(b) ?? of.set(b, a.at.map((at, index) => Math.max(at, b.at![index]))).get(b)!;
  };
  let looked = 0, timed = 0;
  const straight = ways.filter(({ past }) => past === undefined).length;
  // Round NT: the cases searched one after the other, with all that is asked of them: every pair goes through them again, and of a big log they are few and lie far apart.
  const many = Math.ceil(size / every), ended = new Uint8Array(many), begin = new Int32Array(many + 1), waited = new Float64Array(many * ways.length), known = facets.map(({ of }) => numbersOf(Int32Array, many, (_, row) => of[row * every]));
  for (let row = 0, index = 0; row < many; row++, index += every) { ended[row] = over[index]; begin[row + 1] = begin[row] + start[index + 1] - start[index]; for (let way = 0; way < ways.length; way++) waited[row * ways.length + way] = logOf(ways[way].waits[index]); }
  const done = new Int32Array(begin[many]), latest = new Int32Array(begin[many]);
  for (let row = 0, index = 0; row < many; row++, index += every) for (let at = start[index], to = begin[row]; at < start[index + 1]; at++, to++) { done[to] = did[at]; latest[to] = last[at]; }
  /** Adds the cases searched up by the bins they are in of the two; `at`: only what comes after it. A function of its own, as the browser runs a loop in a generator slower. */
  const countPair = (ofA: Int32Array, ofB: Int32Array, bins: number, at: Int32Array | undefined, /** The ways asked: those past a step left out stand last. */ asked: number, { cases, held, times, sums, squares }: Record<"cases" | "held" | "times" | "sums" | "squares", Float64Array>) => {
    const wide = steps.length, width = ways.length;
    for (let row = 0; row < many; row++) {
      if (ofA[row] < 0 || ofB[row] < 0) continue;
      const cell = ofA[row] * bins + ofB[row];
      if (ended[row]) {
        cases[cell]++;
        const reached = at ? at[row * every] : -1, own = cell * wide;
        for (let next = begin[row]; next < begin[row + 1]; next++) if (latest[next] > reached) held[own + done[next]]++;
      }
      for (let from = row * width, to = from + asked, place = cell * width; from < to; from++, place++) { const wait = waited[from]; if (wait === wait) { times[place]++; sums[place] += wait; squares[place] += wait * wait; } }
    }
  };
  // Round LM-C185: the step each comes only after, by their places: the one the fewest cases take.
  const gateOf = steps.length ? (yield* comesAfterSlices(start, did, Int32Array.from(over.keys()).filter((index) => over[index] === 1), steps.length)).map(([gate], step) => again[step] || gate === undefined || again[gate] ? undefined : gate) : [];
  const ofOneKind = yield* kindStepsSlices({ table, running: over.map((one) => 1 - one) }), oneValues = steps.map((step) => ofOneKind.has(step)), ofTheirs = yield* followsKindSlices(table, ofOneKind), onThatWay = steps.map((step) => ofTheirs.has(step));
  // First what might be: figures of every two bins, added up for ranges of numbers. How sure it must be is known only once all are read.
  for (let first = 0; first < facets.length; first++) for (let second = first + 1; second < facets.length; second++) {
    const a = facets[first], b = facets[second];
    // Round LM-C180: and one who does a step with the time it is done at: only Dev's samples prepared at night have to be done again, in 42%.
    // Round LM-C191: the day a case starts on with the day a step is done on is how long it took to get there.
    if ([[a, b], [b, a]].some(([one, other]) => one.picks[0]?.cause.kind === "day" && other.picks[0]?.cause.kind === "when" && other.picks[0].cause.window.unit === "day")) continue;
    if (!a.undone && !b.undone && (a.at || a.people) && (b.at || b.people) && !(a.at && b.at && (a.step === b.step ? a.moment ? a.moment !== b.moment : true : machineAt(a, b)))) continue;
    // Round SG: who or when it was the next step would be three things. Round SH: whose case it is (an insurer that approves its own repairs) is not.
    if ([a, b].some(({ undone }) => undone) && ([a, b].every(({ undone }) => undone) || [a, b].some(({ at, undone }) => !undone && at))) continue;
    yield;
    const cells = a.bins * b.bins, cases = new Float64Array(cells), held = new Float64Array(cells * steps.length), times = new Float64Array(cells * ways.length), sums = new Float64Array(times.length), squares = new Float64Array(times.length), doer = b.at ? b : a.at ? a : null, place = placesBoth(a, b), after = doer && (a.at && b.at && a.step !== b.step ? comeAfter(read, { ...doer, at: place }) : afters.get(doer) ?? afters.set(doer, comeAfter(read, doer)).get(doer)!);
    countPair(known[first], known[second], b.bins, place, doer?.undone ? ways.length : straight, { cases, held, times, sums, squares });
    // Added up from the first bins on, so that any range of them is four figures: two columns of 200 values each are 40,000 pairs.
    const across = b.bins + 1, addedUp = (from: Float64Array, width: number) => {
      const sums = new Float64Array((a.bins + 1) * across * width);
      for (let row = 0; row < a.bins; row++) for (let column = 0; column < b.bins; column++) for (let at = 0; at < width; at++)
        sums[((row + 1) * across + column + 1) * width + at] = from[(row * b.bins + column) * width + at] + sums[(row * across + column + 1) * width + at] + sums[((row + 1) * across + column) * width + at] - sums[(row * across + column) * width + at];
      return sums;
    };
    const casesTo = addedUp(cases, 1), heldTo = addedUp(held, steps.length), timesTo = addedUp(times, ways.length), sumsTo = addedUp(sums, ways.length), squaresTo = addedUp(squares, ways.length);
    const added = (to: Float64Array, width: number, at: number, rows: Range | null, columns: Range | null): number => {
      // From 22:00 to 6:00: all but the hours between.
      if (rows && rows.from > rows.to) return added(to, width, at, null, columns) - added(to, width, at, { from: rows.to + 1, to: rows.from - 1 }, columns);
      if (columns && columns.from > columns.to) return added(to, width, at, rows, null) - added(to, width, at, rows, { from: columns.to + 1, to: columns.from - 1 });
      const top = (rows?.from ?? 0) * across, bottom = ((rows?.to ?? a.bins - 1) + 1) * across, left = columns?.from ?? 0, right = (columns?.to ?? b.bins - 1) + 1;
      return to[(bottom + right) * width + at] - to[(top + right) * width + at] - to[(bottom + left) * width + at] + to[(top + left) * width + at];
    };
    /** Of both, of the first alone, of the second alone, of neither. */
    const four = (from: Float64Array, width: number, at: number, own: Facet["picks"][number], other: Facet["picks"][number]) => { const both = added(from, width, at, own, other), one = added(from, width, at, own, null) - both, two = added(from, width, at, null, other) - both; return [both, one, two, added(from, width, at, null, null) - both - one - two]; };
    for (const own of a.picks) { yield; for (const other of b.picks) {
      const of = four(casesTo, 1, 0, own, other), inKind = own.within || other.within;
      if (!inKind && Math.min(...of) * every >= FEWEST_BOTH) for (let step = 0; step < steps.length; step++) {
        // Round SZ: what comes only after such a step is asked among those that did it, below.
        if (oneValues[step] || !doer && onThatWay[step]) continue;
        if (after ? !after[step] : again[step] === 1) continue;
        if (doer?.moment) timed++; else looked += doer?.among ?? 1;
        const [both, one, two, none] = four(heldTo, steps.length, step, own, other).map((count, side) => count / of[side]);
        if (!together(both, one, two, none) || laidOutSo(both, one, two, none)) continue;
        const sure = sureOf([both, one, two, none], of);
        if (sure >= 3) candidates.push({ a, b, own, other, step, weight: sure * (both > none ? 1.5 : 1) * (doer?.step === steps[step] ? AGAIN : 1), routine: !again[step] && Math.max(both, one, two, none) >= ROUTINE });
      }
      if (!doer && !inKind) for (let step = 0; step < steps.length; step++) {
        const gate = gateOf[step];
        if (gate === undefined || oneValues[step]) continue;
        const came = four(heldTo, steps.length, gate, own, other);
        if (Math.min(...came) * every < FEWEST_BOTH) continue;
        looked++;
        const shares = four(heldTo, steps.length, step, own, other).map((count, side) => Math.min(1, count / came[side])) as [number, number, number, number], sure = together(...shares) && !laidOutSo(...shares) ? sureOf(shares, came) : 0;
        if (sure >= 3) candidates.push({ a, b, own, other, step, gate, weight: sure * (shares[0] > shares[3] ? 1.5 : 1), routine: !again[step] && Math.max(...shares) >= ROUTINE });
      }
      // When it takes longer, and with whom, is week-times.ts.
      // Round LM-C201: "“Moulding” typically takes 5.4 hours in cases with Quantity of 2,000 or more and Scrap (pcs) of 40 or more": the scrap is counted once the parts are made.
      // Round SH: of a step left out only the waits from the next one on: without the photographs an insurer takes 9 days to approve a repair, 3 with them.
      const onward = doer?.undone;
      if (!doer?.moment && !(a.at && b.at) && !a.result && !b.result) for (let way = 0; way < (onward ? ways.length : straight); way++) {
        if (ways[way].past !== undefined ? ways[way].past !== doer!.leaves : onward && (ways[way].from === null || ways[way].to === null || !onward[ways[way].from!])) continue;
        // Of who does a step only the waits for it, and right after it.
        if ([a, b].some(({ after }) => after && (ways[way].to === null || after(ways[way].to!)))) continue;
        if (doer && !onward && ways[way].to !== null && ways[way].from !== doer.step && ways[way].to !== doer.step && !(ways[way].from === null && doer.too?.includes(ways[way].to!))) continue;
        const count = four(timesTo, ways.length, way, own, other);
        if (Math.min(...count) * every < FEWEST) continue;
        looked++;
        const sum = four(sumsTo, ways.length, way, own, other), square = four(squaresTo, ways.length, way, own, other), mean = sum.map((value, side) => value / count[side]);
        // Only what takes longer: that the others are quicker says the same.
        // Round LM-C287: what one thing does within a kind of case that is quicker than the others anyway.
        const kind = !doer && !a.numbers && !b.numbers && ways[way].to !== null ? withinKind(mean, Math.log(WITHIN_KIND)) : undefined;
        if (kind !== undefined) {
          const beside = kind + 1, sure = (mean[0] - mean[beside]) / Math.sqrt([0, beside].reduce((all, at) => all + Math.max(0, square[at] / count[at] - mean[at] ** 2) / count[at], 1e-9));
          if (sure >= 3 && meansDiffer(sum[0], square[0], count[0], sum[beside], square[beside], count[beside])) candidates.push({ a, b, own, other, way, kind, weight: sure });
          continue;
        }
        if (inKind || mean[0] - Math.max(mean[1], mean[2]) < Math.log(longerOf(ways[way])) || mean[0] - mean[3] < BEYOND * (Math.max(0, mean[1] - mean[3]) + Math.max(0, mean[2] - mean[3]))) continue;
        const sure = Math.min(...[1, 2].map((side) => (mean[0] - mean[side]) / Math.sqrt([0, side].reduce((sum, at) => sum + Math.max(0, square[at] / count[at] - mean[at] ** 2) / count[at], 1e-9))));
        if (sure >= 3 && [1, 2].every((side) => meansDiffer(sum[0], square[0], count[0], sum[side], square[side], count[side]))) candidates.push({ a, b, own, other, way, weight: sure });
      }
    } }
  }
  // Round LM-C290: lorries that wait at night were named by "Height (m) of 3.5 or more", which picks the same vehicles as "Vehicle type “Lorry”" says in plain words.
  for (const candidate of candidates) for (const { number } of [candidate.a, candidate.b]) if (number) candidate.weight *= BY_NUMBER;
  // Round NW: the same steps and waits are asked of in one candidate after another: who goes through each, and its waits in order.
  const through = new Map<Int32Array | undefined, Map<number, Uint8Array>>(), going = (step: number, at: Int32Array | undefined) => { const own = through.get(at) ?? through.set(at, new Map()).get(at)!; return own.get(step) ?? own.set(step, goThrough(read, step, at)).get(step)!; };
  const orders = new Map<number, Int32Array>(), placesOf = (way: number) => orders.get(way) ?? orders.set(way, timesInOrder(ways[way].waits)).get(way)!;
  // Round LM-C185: the cases that are over and came to a step.
  const reached = new Map<number, Uint8Array>(), overAt = (gate: number) => { let own = reached.get(gate); if (!own) reached.set(gate, own = goThrough(read, gate).map((came, index) => came & over[index])); return own; };
  // Round LM-C198: also the steps that nearly all cases take: a sample of too little blood is never measured, so "30% of the cases with Analyser “Cobas B” and
  // volume_ml of 2 or more go through “Re-measured”, 6% of the others with Analyser “Cobas B”" was only the analyser.
  const gatesOf = function* (): Slices<number[][]> { return gates ??= yield* comesAfterSlices(start, did, Int32Array.from(read.over.keys()).filter((index) => read.over[index] === 1), steps.length, ALWAYS); };
  let sameSteps: Int32Array | undefined;
  const pathsOf = function* (): Slices<Int32Array> { return sameSteps ??= yield* stepSets(read); };
  let gates: number[][] | undefined, office: [{ measure: SpanMeasure } | null] | undefined;
  const pieces = facets.flatMap(({ numbers, picks }) => { const [first] = picks; return numbers && first?.cause.kind === "value" && countsPieces(first.cause.key, numbers) ? [numbers] : []; });
  const asKinds = facets.filter(({ at, people, number }) => !at && !people && !number);
  // Round LM-C183: where the works do all the street lights, the two say the same: the column's value, which a filter can keep, before who does it.
  const rank = ({ a, b, weight }: Candidate) => weight * ([a, b].some(({ at, moment }) => at && !moment) ? BY_WHOM : 1);
  const plainly = errorsAmong(Math.max(1, looked)), byTime = errorsAmong(Math.max(1, looked + timed)), told: CombinedCause[] = [], sides: Int8Array[] = [], out = new Uint8Array(size);
  const byNumber = new Map<Facet, Int32Array>(), numbersInOrder = (facet: Facet) => byNumber.get(facet) ?? byNumber.set(facet, timesInOrder(facet.numbers!)).get(facet)!, tried = new Set<string>();
  /**
   * Round SP: of the cases that are over (and came to the step at `gate`), how many lie on each side, and how many of them go through the step. Thousands of ranges of the same two
   * columns are asked for the same step, each of which went through every case: of 90,000 stays in a hospital that took 40 s. They are counted by both columns' values once.
   */
  const tables = new Map<string, ReturnType<typeof countCells>>(), placeOf = new Map(facets.map((facet, at) => [facet, at]));
  let cellsKept = 0;
  const cellsOf = (a: Facet, b: Facet, step: number, gate: number | undefined, does: Uint8Array, more: { untold?: boolean; kind?: Facet } = {}) => {
    // A limit of a number's own (fromOwnLimit) is asked for once.
    const places = [a, b, ...(more.kind ? [more.kind] : [])].map((facet) => placeOf.get(facet)), name = places.includes(undefined) ? null : [step, gate, more.untold ? told.length : 0, ...places].join(" ");
    const known = name === null ? undefined : tables.get(name);
    if (known) return known;
    const made = countCells(a, b, gate === undefined ? over : overAt(gate), does, { kind: more.kind, ...(more.untold ? { out } : {}) });
    if (name === null) return made;
    if (cellsKept > CELLS_KEPT) { tables.clear(); cellsKept = 0; }
    tables.set(name, made); cellsKept += made.cases.length;
    return made;
  };
  const countedSides = (a: Facet, own: Range, b: Facet, other: Range, step: number, gate: number | undefined, does: Uint8Array, /** Without the cases already told of. */ untold = false): { cases: number[]; held: number[] } => {
    const table = cellsOf(a, b, step, gate, does, { untold }), cases = [0, 0, 0, 0], held = [0, 0, 0, 0];
    for (let row = 0, cell = 0; row < a.bins; row++) for (let column = 0, outside = within(own, row) ? 0 : 2; column < b.bins; column++, cell++) { const side = outside + (within(other, column) ? 0 : 1); cases[side] += table.cases[cell]; held[side] += table.held[cell]; }
    return { cases, held };
  };
  /** Whether the two only name this kind of case (onlyItsKind), by the counts alone; no where these would be too many. */
  const namesThis = (kind: Facet, a: Facet, own: Range, b: Facet, other: Range, step: number, gate: number | undefined, does: Uint8Array, { cases, held }: { cases: number[]; held: number[] }): boolean => {
    const deep = kind.bins + 1;
    if (a.bins * b.bins * deep > MOST_CELLS) return false;
    const table = cellsOf(a, b, step, gate, does, { kind }), count = new Float64Array(2 * deep), sum = new Float64Array(2 * deep);
    for (let row = 0, cell = 0; row < a.bins; row++) for (let column = 0, mine = within(own, row); column < b.bins; column++) { const both = Number(mine && within(other, column)); for (let at = 0; at < deep; at++, cell++) { count[2 * at + both] += table.cases[cell]; sum[2 * at + both] += table.held[cell]; } }
    return namesKind(count, sum, cases[0], held[0] / cases[0] - (held[1] + held[2] + held[3]) / (cases[1] + cases[2] + cases[3]));
  };
  /** How long the cases of each side take or wait there: 0 both things, 1 and 2 one of them alone, 3 neither. */
  const timesTold = (way: number, side: Int8Array, causes: CombinedCause["causes"]): NonNullable<CombinedCause["waits"]> => {
    const { from, to, waits, same, raw } = ways[way], part = (which: (index: number) => boolean) => sortedBy(placesOf(way), waits, which), both = part((index) => side[index] === 0), alone = [1, 2].map((place) => part((index) => side[index] === place));
    // Who operates also closes: of how long the operation takes that is told, not who closes.
    const others = part((index) => side[index] > 0);
    // Round LM-C188: "Cases with Material “Steel” and Product “Pro” typically take 6.2 days" left open where they lose them, as of one value it is told.
    const lost = middle(both) - middle(others);
    let mostly: NonNullable<CombinedCause["waits"]>["mostly"];
    if (to === null) for (let at = 0; at < straight; at++) {
      const { from: before, to: after, waits, raw: own = waits } = ways[at];
      if (after === null) continue;
      const order = own === waits ? placesOf(at) : timesInOrder(own), theirs = sortedBy(order, own, (index) => side[index] === 0), usual = sortedBy(order, own, (index) => side[index] > 0);
      if (theirs.length < MOST_HAVE * both.length || usual.length < FEWEST) continue;
      const more = middle(theirs) - middle(usual);
      if (more >= MOST_OF_IT * lost && more > (mostly ? mostly.median - mostly.othersMedian : 0)) mostly = { from: before, to: after, median: middle(theirs), othersMedian: middle(usual) };
    }
    // Round LM-C204: of large quantities no times are told as they would be at the same quantity.
    const asTheyAre = same && causes.some((cause) => cause.kind === "value" && cause.key === same.of) ? raw! : null, order = asTheyAre && timesInOrder(asTheyAre), typical = (which: (place: number) => boolean, times: Float64Array) => middle(asTheyAre ? sortedBy(order!, asTheyAre, (index) => which(side[index])) : times);
    const alones = ([0, 1] as const).map((at) => ({ cases: alone[at].length, median: typical((place) => place === at + 1, alone[at]) })) as [Wait, Wait];
    return { from, to, cases: both.length, median: typical((place) => place === 0, both), others: others.length, othersMedian: typical((place) => place > 0, others), alone: alones, ...(same && !asTheyAre ? { same } : {}), ...(mostly ? { mostly } : {}) };
  };
  let behind: Facet | undefined;
  // Round TA: which invoices need a goods receipt and which an approval is the surest of all, and how the process is meant to go: three such pairs left out that prices differ on a third of the Polish hauliers' invoices.
  const newsFirst = candidates.sort((x, y) => Number(x.routine ?? false) - Number(y.routine ?? false) || rank(y) - rank(x));
  for (const candidate of newsFirst) {
    const { step, gate: only, way, kind, weight } = candidate;
    if (told.length >= (candidate.routine ? TOLD : TOLD_NEWS)) break;
    const errors = candidate.a.moment || candidate.b.moment ? byTime : plainly;
    if (weight < errors * (every > 1 ? 0.8 : 1)) continue;
    yield;
    let { a, b, own, other } = candidate;
    // Round LM-C185: a number is told from where on it counts with the other thing, not from the tenth of all cases nearest to that.
    if ((a.numbers || b.numbers) && [a, b].every(({ at, undone }) => !at || undone)) {
      const does = step === undefined ? null : going(step, a.at ?? b.at), counted = only === undefined ? over : overAt(only), value = does ? (index: number) => counted[index] ? does[index] : NaN : (index: number) => logOf(ways[way!].waits[index]);
      if (a.numbers) [a, own] = fromOwnLimit(a, own, numbersInOrder(a), (index) => within(other, b.of[index]) ? value(index) : NaN, does !== null);
      const first = a, ofFirst = own;
      if (b.numbers) [b, other] = fromOwnLimit(b, other, numbersInOrder(b), (index) => within(ofFirst, first.of[index]) ? value(index) : NaN, does !== null);
      const words = [own, other].map(({ cause }) => cause.kind === "value" ? `${cause.key}\u0000${cause.words}` : JSON.stringify(cause)).join("\u0001"), asked = `${words}\u0001${step}\u0001${only}\u0001${way}`;
      if (tried.has(asked)) continue;
      tried.add(asked);
    }
    const at = placesBoth(a, b), does = step === undefined ? null : going(step, at), before = step === undefined || only !== undefined ? undefined : gateOf[step] ?? (again[step] ? undefined : (yield* gatesOf())[step].find((gate) => !again[gate]));
    let cases: number[] = [], held: number[] = [], more = 0;
    if (does) {
      // Most of them end here: by their counts alone, before anything is asked of each case.
      ({ cases, held } = countedSides(a, own, b, other, step!, only, does));
      if (!together(held[0] / cases[0], held[1] / cases[1], held[2] / cases[2], held[3] / cases[3]) || laidOutSo(held[0] / cases[0], held[1] / cases[1], held[2] / cases[2], held[3] / cases[3]) || ![1, 2].every((place) => sharesApart(held[0], cases[0], held[place], cases[place], errors))) continue;
      // Round LM-C185: who comes to the step at all is told of the one it comes after.
      const there = before === undefined ? undefined : countedSides(a, own, b, other, step!, before, does);
      if (there && (Math.min(...there.cases) >= FEWEST_BOTH ? !apartThere(there) : onlyComesTo(there.cases, cases))) continue;
      const shares = held.map((value, place) => value / cases[place]) as [number, number, number, number];
      // Two that each add their share make up for the most of it by themselves.
      if (Math.abs(shares[0] - shares[1] - shares[2] + shares[3]) < ADDED * Math.sqrt(shares.reduce((sum, share, place) => sum + Math.max(0.02, share * (1 - share)) / cases[place], 0))) continue;
      more = Math.sign(shares[0] - shares[3]);
      // What is left of it without the cases already told of. Round LM-C191: from the nearer of the two also where fewer do, and the same way: a role and a team
      // that are the same people were told one after the other, as the two dozen cases left went the other way.
      if (told.length) {
        const { cases: few, held: still } = countedSides(a, own, b, other, step!, only, does, true), left = still.map((value, place) => value / few[place]) as [number, number, number, number];
        if (Math.min(...few) < FEWEST_BOTH || Math.sign(left[0] - left[1]) !== more || beyond(left) < LEFT * beyond(shares) || !together(...left)) continue;
      }
      // Round SP: what the kind of case behind the last one is behind as well: of 1,211 pairs in a hospital's log nearly all were whose stay is an emergency, asked at last after ten other questions to every case.
      if (behind && behind !== candidate.a && behind !== candidate.b && namesThis(behind, a, own, b, other, step!, only, does, { cases, held })) continue;
    }
    let side = sidesOf(a, own, b, other);
    // Both: 0; the first alone: 1; the second alone: 2; neither: 3.
    let causes: readonly [Cause, Cause] = [own.cause, other.cause];
    // Round LM-C276: articles handed in "between 8:00 and 20:00", "between 9:00 and 21:00" and "between 10:00 and 22:00" are copy-edited: that is one thing.
    if (told.some((item) => (step === undefined ? item.waits && item.waits.from === ways[way!].from && item.waits.to === ways[way!].to : item.comes?.step === steps[step]) && hoursMoved(item.causes, causes))) continue;
    // Round LM-C272: a hotel's floor 3 and its room 301 together are its suites, which take longer on every floor: that is asked of any two values, not only of numbers.
    const kinds = asKinds.filter((kind) => kind !== candidate.a && kind !== candidate.b);
    // Round LM-C263: values side by side are told together only where each of them is so by itself, beside those of the other thing without them.
    if (([[a, own], [b, other]] as const).some(([facet, range]) => facet.counted && range.from !== range.to && !eachAlike(facet, range, side, step === undefined ? (index) => ways[way!].waits[index] : ((does) => (index: number) => over[index] ? does[index] : NaN)(going(step, undefined)), step === undefined))) continue;
    if (step !== undefined && does) {
      // Round LM-C250: of all cases hardly any is refunded before the goods are inspected, but a quarter of the Dutch are. That those inspected on
      // a Friday "go through “Refund calculated”" less often was that the Friday is the day after they are paid.
      const timed = a.moment ? a : b.moment ? b : null;
      if (timed && steps[step] !== timed.step && cameBefore(read, step, timed.at!, side)) continue;
      const over = only === undefined ? read.over : overAt(only), count = (which: (index: number) => boolean) => { const cases = [0, 0, 0, 0], held = [0, 0, 0, 0]; for (let index = 0; index < size; index++) if (side[index] >= 0 && over[index] && which(index)) { cases[side[index]]++; held[side[index]] += does[index]; } return { cases, held }; };
      const shares = held.map((value, place) => value / cases[place]);
      if (cases[0] < PLENTY && !beyondLuck(held[0], cases[0], held[1] + held[2] + held[3], cases[1] + cases[2] + cases[3], errors + (causes.some(ofADay) ? SURER : 0))) continue;
      // Round LM-C203: "with carrier “Polar” and boxes of 18 or more": that carrier's boxes get warm more often, and each of them as often in a small delivery
      // as in a large one. So with "destination “Hospital”", whose deliveries are the large ones, by the column that counts the boxes, and with a large invoice.
      // Where the cases of the others come to it no more often for being larger, it is not the size alone.
      const less = shares[0] < shares[3], isAsked = (index: number) => over[index] === 1 && side[index] >= 0, both = (index: number) => side[index] === 0;
      const grows = (alone: number) => less ? 1 - shares[alone] >= GROWS * (1 - shares[3]) : shares[alone] >= GROWS * shares[3];
      if (([[a, b, other, 1], [b, a, own, 2]] as const).some(([facet, beside, range, alone]) => grows(alone) && (facet.numbers && pieces.includes(facet.numbers) ? [facet.numbers] : pieces).some((numbers) => onlyLarger(numbers, does, (index) => isAsked(index) && within(range, beside.of[index]), both, less)))) continue;
      // Round LM-C213: "5% of the cases with Haulier “Lyra” and Weight t of 6 or more go through “Sent to office”; 12% of the others with Weight t of
      // 6 or more" was what all hauliers have but one, whose papers are missing every fourth time.
      if (less && ([[a, own], [b, other]] as const).some(([facet, range]) => { const rest = facet.numbers ? null : withoutOneValue(facet, range, side, over, does); return rest !== null && !together(...rest); })) continue;
      // Round LM-C180: "Nights under 3" where it is those of two nights alone, and one night is like the others.
      if (([[a, own], [b, other]] as const).some(([facet, range]) => facet.few && range.from !== range.to && Array.from({ length: facet.bins }, (_, bin) => bin).some((bin) => {
        if (!within(range, bin)) return false;
        const only = count((index) => side[index] === 0 && facet.of[index] === bin);
        return only.cases[0] >= FEWEST && Math.abs(only.held[0] / only.cases[0] - shares[0]) > Math.abs(only.held[0] / only.cases[0] - (shares[0] > shares[3] ? Math.max(shares[1], shares[2]) : Math.min(shares[1], shares[2])));
      }))) continue;
      const worst = worstWeeks(read, side, (index) => (does[index] === 1) === more > 0, (index) => over[index] === 1, more > 0 ? Math.max(shares[1], shares[2]) : 1 - Math.min(shares[1], shares[2]));
      if (worst.size) { const rest = count((index) => side[index] !== 0 || !worst.has(read.weeks[index])); if (rest.cases[0] < FEWEST / 2 || !together(...rest.held.map((value, place) => value / rest.cases[place]) as [number, number, number, number])) continue; }
      if (onlyOtherMonths(does, side.map((place, index) => place < 0 || !over[index] ? -1 : Number(place === 0)), periods)) continue;
      // Round SW: each of the two came up in a month of its own, and both together only after that.
      const alike = sharesOfSameMonths(side.map((place, index) => over[index] ? place : -1), does, periods, 4);
      if (alike && !together(...alike as [number, number, number, number])) continue;
      const named = kinds.length ? kindBehind(kinds, side.map((place, index) => place < 0 || !over[index] ? -1 : Number(place === 0)), Float64Array.from(does)) : undefined;
      if (named) { behind = named; continue; }
      // Round LM-C254: a system confirms the cover of broken windscreens at any hour, people that of the others from 8 to 17 h: "22% of the cases with amount under 1,300 and
      // “Cover confirmed” between 11:00 and 23:00 go through “Estimate received”" was who had confirmed it, and nothing of the hour.
      if (timed) {
        const doers = doersOf(table, timed), others = asKinds.filter((facet) => facet !== candidate.a && facet !== candidate.b);
        const beside = [1, 2].map((alone) => side.map((place, index) => !over[index] || place !== 0 && place !== alone ? -1 : Number(place === 0)));
        if (beside.some((sides) => doers && onlyItsKind([doers], sides, Float64Array.from(does)) || (doers ? [doers, ...others] : others).some((kind) => ofAnotherKind(kind, sides)))) continue;
      }
      const numbers = [candidate.a, candidate.b].filter(({ number }) => number), asked = (index: number) => side[index] >= 0 && over[index] === 1;
      if (numbers.some((facet) => furtherAlone(facet, asked, does, shares[0], more))) continue;
      if (numbers.length) {
        // Those refused at once never came to where the number decides, and only how many these are lies in the other thing.
        const [gate] = only !== undefined ? [] : (yield* gatesOf())[step];
        if (gate !== undefined) { const came = goThrough(read, gate), there = count((index) => came[index] === 1); if (there.cases[0] >= FEWEST && numbers.some((facet) => furtherAlone(facet, (index) => asked(index) && came[index] === 1, does, there.held[0] / there.cases[0], more))) continue; }
      }
      const came = only === undefined ? undefined : casesThrough(table, steps[only]), all = withLikeValues([a, b], causes, side, over, does);
      if (all) ({ causes, side, cases, held } = all);
      told.push({ causes, ids: idsOf((index) => side[index] === 0 && (!came || came[index] === 1), size), comes: { step: steps[step], ...(only === undefined ? {} : { after: steps[only] }), ...((a.at ? a : b).step === steps[step] ? { again: true as const } : { twin: firstTwin(table, steps[step]), ...lastThere(table, steps[step]) }), cases: cases[0], held: held[0], others: cases[1] + cases[2] + cases[3], othersHeld: held[1] + held[2] + held[3], alone: [{ cases: cases[1], held: held[1] }, { cases: cases[2], held: held[2] }] } });
    } else {
      // Round LM-C180: "Cases with nights of 2 or more and total_price of 220 or more wait 2.8 days from “Check-in” to “Check-out”": they booked them.
      if ([a, b].some(({ numbers }) => numbers && restatesSpan(size, (index) => Number.isNaN(numbers[index]) ? null : String(numbers[index]), (index) => ways[way!].waits[index], 1))) continue;
      if (kind !== undefined) {
        // Only the cases of that kind are held against each other, everywhere below.
        const beside = kind + 1, { from, to, waits } = ways[way!], all = side, own = all.map((place) => place === 0 ? 0 : place === beside ? 1 : -1), part = (which: (index: number) => boolean) => sortedBy(placesOf(way!), waits, which);
        const both = part((index) => own[index] === 0), rest = part((index) => own[index] === 1), usual = middle(rest), asked = own.map((place, index) => place < 0 || Number.isNaN(waits[index]) ? -1 : Number(place === 0));
        if (both.length < FEWEST || surelyLonger(both, rest, logOf) < SURE_OF_FEW * errors || !compareMedians(merged(both, rest), both, read.least) || !far(middle(both), usual, WITHIN_KIND, read.least)) continue;
        const worst = worstWeeks(read, own, (index) => waits[index] > WITHIN_KIND * usual, (index) => !Number.isNaN(waits[index]), 0.25), calm = part((index) => own[index] === 0 && !worst.has(read.weeks[index]));
        if (calm.length < FEWEST / 2 || !far(middle(calm), usual, WITHIN_KIND, read.least)) continue;
        if (told.length) { const left = part((index) => own[index] === 0 && !out[index]); if (left.length < FEWEST || !far(middle(left), usual, WITHIN_KIND, read.least)) continue; }
        if (onlyOtherMonths(waits.map((wait) => Number.isNaN(wait) ? 0 : wait), asked, periods) || kinds.length && onlyItsKind(kinds, asked, logsOf(way!))) continue;
        // Round LM-C287: both must be there among cases alike in the other: patients by ambulance are seen sooner only as they are the urgent ones, and those of the third level wait however they come.
        const pair = [candidate.a, candidate.b].map((facet, at) => ({ facet, pick: at ? candidate.other : candidate.own })), of = pair[kind], more = pair[1 - kind];
        if (longerAlike(logsOf(way!), of, more, true) < STAYS * Math.log(WITHIN_KIND) || longerAlike(logsOf(way!), more, of, false) < STAYS * Math.log(WITHIN_KIND)) continue;
        const [first, second] = kind ? [causes[1], causes[0]] : causes;
        told.push({ causes: [first, second], ids: idsOf((index) => own[index] === 0, size), waits: { from, to, cases: both.length, median: middle(both), others: rest.length, othersMedian: usual, ofKind: true } });
        for (const index of told.at(-1)!.ids) out[index] = 1;
        sides.push(all);
        continue;
      }
      const { from, to, waits } = ways[way!], longer = longerOf(ways[way!]), part = (which: (index: number) => boolean) => sortedBy(placesOf(way!), waits, which), both = part((index) => side[index] === 0), alone = [1, 2].map((place) => part((index) => side[index] === place));
      const apart = alone.map((rest) => compareMedians(merged(both, rest), both, read.least) && { cases: rest.length, median: middle(rest) });
      if (!apart[0] || !apart[1] || apart.some((rest) => !far(middle(both), rest!.median, longer, read.least) || middle(both) < rest!.median)) continue;
      if (alone.some((rest) => surelyLonger(both, rest, logOf) < SURE_OF_FEW * errors)) continue;
      const level = Math.max(...apart.map((rest) => rest!.median)), worst = worstWeeks(read, side, (index) => waits[index] > longer * level, (index) => !Number.isNaN(waits[index]), 0.25), rest = part((index) => side[index] === 0 && !worst.has(read.weeks[index]));
      if (rest.length < FEWEST / 2 || !far(middle(rest), level, longer, read.least) || middle(rest) < level) continue;
      if (told.length) { const left = part((index) => side[index] === 0 && !out[index]); if (left.length < FEWEST || !alone.every((rest) => far(middle(left), middle(rest), longer, read.least))) continue; }
      // Round LM-C185: reports that are no emergency wait a day for somebody, those of a Friday 2.6: that is the weekend, not the Friday.
      if (clock && !(from === null && to !== null) && causes.some(({ kind }) => kind === "day")) {
        office ??= [yield* ownHours(table, clock)];
        const worked = office[0] && (to === null ? yield* caseTimes(table, over, office[0].measure) : waitsOf(table, from!, to, office[0].measure, read.paired.has(to))), of = (place: number) => middle(inOrder(worked!.filter((wait, index) => side[index] === place && !Number.isNaN(wait))));
        if (worked && of(0) < longer * Math.max(of(1), of(2))) continue;
      }
      if (to === null && restRuns(side, over)) continue;
      if (to === null && (onlyItsEnd(table, side, logsOf(way!)) || onlyItsEnd(table, side, logsOf(way!), yield* pathsOf()))) continue;
      if (onlyOtherMonths(waits.map((wait) => Number.isNaN(wait) ? 0 : wait), side.map((place, index) => place < 0 || Number.isNaN(waits[index]) ? -1 : Number(place === 0)), periods)) continue;
      // Round SW: nor of a wait that got longer in one month and papers no longer asked for since another.
      const beside = side.map((place, index) => place > 2 || Number.isNaN(waits[index]) ? -1 : place), logs = logsOf(way!), [crude, alike] = [new Uint8Array(size), periods].map((when) => sharesOfSameMonths(beside, logs, when, 3)), more = (means: number[]) => means[0] - Math.max(means[1], means[2]);
      if (crude && alike && more(alike) < LEFT_SAME_MONTHS * more(crude)) continue;
      if (kinds.length && onlyItsKind(kinds, side.map((place, index) => place < 0 || Number.isNaN(waits[index]) ? -1 : Number(place === 0)), logsOf(way!))) continue;
      // Who operates also closes: of how long the operation takes that is told, not who closes.
      const doing = from === null && to !== null ? causes.map((cause) => cause.kind === "who" ? { ...cause, step: to } : cause) as [Cause, Cause] : causes;
      told.push({ causes: doing, ids: idsOf((index) => side[index] === 0, size), waits: timesTold(way!, side, causes) });
    }
    for (const index of told.at(-1)!.ids) out[index] = 1;
    sides.push(side);
  }
  return withValuesJoined(told, sides, ({ comes }, side) => countSides(side, comes!.after === undefined ? over : overAt(steps.indexOf(comes!.after)), going(steps.indexOf(comes!.step), undefined)),
    ({ waits }, side, causes) => { const there = ({ from, to, past }: Read["ways"][number], asked: number | undefined) => from === waits!.from && to === waits!.to && past === asked, left = causes.find((cause) => cause.kind === "undone")?.step, past = left === undefined ? -1 : ways.findIndex((own) => there(own, left)), way = past >= 0 ? past : ways.findIndex((own) => there(own, undefined)), times = timesTold(way, side, causes); return times.alone!.every(({ median }) => far(times.median, median, longerOf(ways[way]), read.least)) ? times : null; });
}

/** Values told as one at most, the cases each must have with the other thing, and by how many standard errors it must stand off from the values left out. */
const MOST_ALIKE = 5, FEWEST_ALIKE = 10, OFF_THE_REST = 2.5;
/**
 * Round LM-C269: with all the values of a column that go the same way beside the other thing. Applicants from India with no English test have to
 * hand in documents in 63%, and so do those from China, Nigeria and the USA: that were a log's first two lines and its fifth, and Nigeria was left
 * out, as three such pairs are told. The values are parted by whether they lie nearer to those told or to the rest; null where no other goes along.
 */
function withLikeValues(facets: readonly [Facet, Facet], causes: readonly [Cause, Cause], side: Int8Array, over: Uint8Array, does: Uint8Array): { causes: [Cause, Cause]; side: Int8Array; cases: number[]; held: number[] } | null {
  let best: { causes: [Cause, Cause]; side: Int8Array; cases: number[]; held: number[] } | null = null;
  for (const which of [0, 1]) {
    const facet = facets[which], cause = causes[which], told = facet.picks.find((pick) => pick.cause === cause);
    if (!told || told.from !== told.to || cause.kind !== "value" || !cause.sought || !("value" in cause.sought) || cause.sought.or || cause.sought.item || facet.number || facet.counted) continue;
    // Of each value: the cases with the other thing, and without it.
    const { of, bins } = facet, cases = [new Float64Array(bins), new Float64Array(bins)], held = [new Float64Array(bins), new Float64Array(bins)], beside = (place: number) => place === 0 || place === 2 - which;
    for (let index = 0; index < side.length; index++) if (side[index] >= 0 && over[index]) { const without = Number(!beside(side[index])); cases[without][of[index]]++; held[without][of[index]] += does[index]; }
    const share = (bin: number, without = 0) => held[without][bin] / cases[without][bin], own = share(told.from), known = new Map(facet.picks.flatMap(({ from, to, cause: other }) => from === to && other.kind === "value" && other.sought && "value" in other.sought && !other.sought.item ? [[from, other] as const] : []));
    const level = (which: (bin: number) => boolean) => { let all = 0, through = 0; for (let bin = 0; bin < bins; bin++) if (which(bin)) { all += cases[0][bin]; through += held[0][bin]; } return { cases: all, share: through / all }; };
    let group = new Set([told.from]);
    for (let round = 0; round < bins; round++) {
      const mine = level((bin) => group.has(bin)), rest = level((bin) => !group.has(bin));
      if (rest.cases < FEWEST_BOTH) break;
      const next = new Set([told.from]);
      for (const bin of known.keys()) {
        const alike = share(bin), many = cases[0][bin], apart = Math.abs(alike - rest.share);
        // Beside the other thing as often as those told, and without it far less, as with them.
        if (many >= FEWEST_ALIKE && Math.abs(alike - mine.share) < apart && apart >= OFF_THE_REST * Math.sqrt(Math.max(0.02, rest.share * (1 - rest.share)) / many) && cases[1][bin] > 0 && wide(alike, share(bin, 1)) && (alike - share(bin, 1)) * (own - share(told.from, 1)) > 0) next.add(bin);
      }
      const settled = next.size === group.size && [...next].every((bin) => group.has(bin));
      group = next;
      if (settled) break;
    }
    if (group.size < 2 || group.size > MOST_ALIKE) continue;
    const both = Int8Array.from(side, (place, index) => place < 0 ? -1 : (beside(place) ? 0 : 1 + which) + (group.has(of[index]) ? 0 : 2 - which)), counted = countSides(both, over, does), shares = counted.held.map((through, place) => through / counted.cases[place]);
    if (Math.min(...counted.cases) < FEWEST_BOTH || !together(shares[0], shares[1], shares[2], shares[3]) || best && best.cases[0] >= counted.cases[0]) continue;
    const values = [...group].sort((x, y) => Number(y === told.from) - Number(x === told.from) || cases[0][y] - cases[0][x]).map((bin) => known.get(bin) as Extract<Cause, { kind: "value" }>), sought = values.map((value) => (value.sought as Extract<Sought, { value: string }>).value);
    const joined: Cause = { ...cause, words: orWords(values.map(({ words }) => words)), sought: { ...cause.sought, or: sought.slice(1) } };
    best = { causes: which ? [causes[0], joined] : [joined, causes[1]], side: both, ...counted };
  }
  return best;
}

/** Round LM-C263: whether the cases with each value of a range stand nearer to all with the range than to the others with the same other thing. */
function eachAlike({ of }: Facet, { from, to }: Range, side: Int8Array, value: (index: number) => number, times: boolean): boolean {
  const all: number[] = [], beside = [[], []] as number[][], each = Array.from({ length: to - from + 1 }, (): number[] => []);
  for (let index = 0; index < side.length; index++) {
    const own = value(index);
    if (Number.isNaN(own) || side[index] < 0 || side[index] > 2) continue;
    if (side[index]) beside[side[index] - 1].push(own); else { all.push(own); each[of[index] - from].push(own); }
  }
  const level = (values: number[]) => values.length ? times ? middle(Float64Array.from(values).sort()) : values.reduce((sum, value) => sum + value, 0) / values.length : NaN, together = level(all), others = Math.max(...beside.map(level));
  return each.every((values) => values.length < FEWEST_BOTH / 2 || Math.abs(level(values) - together) < Math.abs(level(values) - others));
}

/** Round LM-C254: whether the others (0) are nearly all of one kind that few of the cases themselves (1) are of: what sets the two apart may then as well be the kind. */
function ofAnotherKind({ of, bins }: Pick<Facet, "of" | "bins">, side: Int8Array): boolean {
  const count = [new Float64Array(bins), new Float64Array(bins)], cases = [0, 0];
  for (let index = 0; index < side.length; index++) if (side[index] >= 0) { cases[side[index]]++; if (of[index] >= 0) count[side[index]][of[index]]++; }
  return count[0].some((held, kind) => held >= NEARLY_ALL * cases[0] && count[1][kind] <= FEW_OF_THEM * cases[1]);
}

/** Round LM-C254: who did the step a case is told by the time of; null where nobody is named. */
function doersOf({ people }: LogCases["table"], { at, of }: Facet): Pick<Facet, "of" | "bins"> | null {
  if (!people || !at || people.names.length > 0x7fff) return null;
  return { bins: people.names.length, of: Int16Array.from(at, (event, index) => of[index] < 0 || event < 0 ? -1 : people.of[event]) };
}

/** Round LM-C198: whether, where too few are left to tell, one of the two mostly says who comes to the step before at all: those without it do so far less often. */
const onlyComesTo = (there: readonly number[], cases: readonly number[]): boolean => [1, 2].some((alone) => there[0] >= FEWEST_BOTH && there[alone] >= FEWEST_BOTH && [3 - alone, 3].every((side) => there[side] / cases[side] <= FAR_LESS * there[0] / cases[0]));
/** Round LM-C213: the shares of the four sides without the one other value of a column whose cases do it most often; null where too few are left to tell. */
function withoutOneValue({ of, bins }: Facet, range: Range, side: Int8Array, over: Uint8Array, does: Uint8Array): [number, number, number, number] | null {
  const cases = new Float64Array(bins), held = new Float64Array(bins), asked = (index: number) => side[index] >= 0 && over[index] === 1 && of[index] >= 0;
  for (let index = 0; index < side.length; index++) if (asked(index)) { cases[of[index]]++; held[of[index]] += does[index]; }
  let most = -1;
  for (let bin = 0; bin < bins; bin++) if (!within(range, bin) && cases[bin] >= FEWEST_BOTH && (most < 0 || held[bin] / cases[bin] > held[most] / cases[most])) most = bin;
  if (most < 0) return null;
  const left = [0, 0, 0, 0], do_ = [0, 0, 0, 0];
  for (let index = 0; index < side.length; index++) if (asked(index) && of[index] !== most) { left[side[index]]++; do_[side[index]] += does[index]; }
  return Math.min(...left) < FEWEST_BOTH ? null : do_.map((count, place) => count / left[place]) as [number, number, number, number];
}
const ofADay = (cause: Cause): boolean => cause.kind === "day" || cause.kind === "when" && cause.window.unit === "day";
/** How far the share of both lies from that of either alone, the nearer of them. */
const beyond = ([both, one, two]: readonly number[]): number => Math.min(Math.abs(both - one), Math.abs(both - two));
/** By how many standard errors the share of both lies from that of either alone, the nearer of them. */
const sureOf = ([both, one, two]: readonly number[], of: readonly number[]): number => Math.min(...[[one, of[1]], [two, of[2]]].map(([share, others]) => Math.abs(both - share) / Math.sqrt(Math.max(0.02, pooled(both, of[0], share, others)) * (1 / of[0] + 1 / others))));
/** Whether the two together still stand apart from either alone among these cases. */
const apartThere = ({ cases, held }: { cases: readonly number[]; held: readonly number[] }): boolean => { const [both, one, two] = held.map((value, side) => value / cases[side]); return wide(both, one) && wide(both, two) && (both - one) * (both - two) > 0; };
/** Whether each case comes to a step, running ones too. */
function casesThrough({ offsets, steps }: Pick<LogCases["table"], "offsets" | "steps">, step: number): Uint8Array {
  const does = new Uint8Array(offsets.length - 1);
  for (let index = 0; index < does.length; index++) for (let at = offsets[index]; at < offsets[index + 1]; at++) if (steps[at] === step) { does[index] = 1; break; }
  return does;
}

/**
 * Round LM-C184: two values of a column that go the same way with one of another, told as one: "100% of the cases with plan “No” and
 * type “New” go through “Neighbours heard”; 29% of the others with plan “No”", and the same again of type “Extension”: the 29% were
 * mostly the other line's. Now "with plan “No” and type “New” or “Extension”: 100%; 2% of the others with plan “No”".
 * Round LM-C205: and two by which something takes as long: that loading without a lift takes 7.4 hours on floor 5 and 7.5 hours on floor 4 were a log's first two lines.
 */
function withValuesJoined(told: readonly CombinedCause[], sides: readonly Int8Array[], count: (item: CombinedCause, side: Int8Array) => { cases: number[]; held: number[] }, timed: (item: CombinedCause, side: Int8Array, causes: CombinedCause["causes"]) => CombinedCause["waits"] | null): CombinedCause[] {
  // Round LM-C269: the thing they share may be any: a value missing, a time of the day, who did a step.
  const out: CombinedCause[] = [], taken = new Set<number>(), same = (a: Cause, b: Cause) => a.kind === "value" ? b.kind === "value" && a.key === b.key && a.words === b.words : JSON.stringify(a) === JSON.stringify(b);
  told.forEach((item, first) => {
    if (taken.has(first)) return;
    let joined = item, side = sides[first];
    for (let next = first + 1; next < told.length; next++) {
      const other = told[next];
      if (taken.has(next) || joined.causes.length !== 2 || other.causes.length !== 2) continue;
      const asEnds = joined.comes && !joined.comes.again && other.comes && !other.comes.again && other.comes.step === joined.comes.step && other.comes.after === joined.comes.after;
      if (joined.waits?.ofKind || other.waits?.ofKind || !asEnds && !(joined.waits && other.waits && joined.waits.from === other.waits.from && joined.waits.to === other.waits.to)) continue;
      const own = [0, 1].find((at) => other.causes.some((cause) => same(cause, joined.causes[at])));
      if (own === undefined) continue;
      const shared = joined.causes[own], value = joined.causes[1 - own]!, at = other.causes.findIndex((cause) => same(cause, shared)), more = other.causes[1 - at]!, days = besideDays(value, more);
      if (!days && (value.kind !== "value" || more.kind !== "value" || value.key !== more.key || !value.sought || !more.sought || !("value" in value.sought) || !("value" in more.sought) || value.sought.item || more.sought.item)) continue;
      // 0: both; 1: the first thing alone; 2: the second alone. Here the thing they share is the first, whichever it was.
      const withShared = (from: Int8Array, place: number, index: number) => from[index] === 0 || from[index] === 1 + place, withValue = (from: Int8Array, place: number, index: number) => from[index] === 0 || from[index] === 2 - place, before = side, beside = sides[next];
      const both = Int8Array.from(before, (_, index) => before[index] < 0 || beside[index] < 0 ? -1 : (withShared(before, own, index) ? 0 : 2) + (withValue(before, own, index) || withValue(beside, at, index) ? 0 : 1));
      const causes = [shared, days ?? withWords(value as OfValue, more as OfValue)] as const, ids = Int32Array.from(new Set([...joined.ids, ...other.ids])).sort();
      if (asEnds) {
        const { cases, held } = count(joined, both), shares = held.map((one, place) => one / cases[place]), [mine, theirs] = [joined.comes!, other.comes!].map((comes) => comes.held / comes.cases);
        // Only two that go alike, and by which the cases without either stand as far off as before.
        if (Math.min(...cases.slice(0, 3)) === 0 || Math.abs(mine - theirs) > ALIKE || !together(shares[0], shares[1], shares[2], cases[3] ? shares[3] : Math.min(shares[1], shares[2]))) continue;
        joined = { causes, ids, comes: { ...joined.comes!, cases: cases[0], held: held[0], others: cases[1] + cases[2] + cases[3], othersHeld: held[1] + held[2] + held[3], alone: [{ cases: cases[1], held: held[1] }, { cases: cases[2], held: held[2] }] } };
      } else {
        const [mine, theirs] = [joined.waits!.median, other.waits!.median], waits = Math.max(mine, theirs) <= (days ? DAYS_AS_LONG : AS_LONG) * Math.min(mine, theirs) ? timed(joined, both, causes) : null;
        if (!waits) continue;
        joined = { causes, ids, waits };
      }
      taken.add(next);
      side = Int8Array.from(both);
    }
    out.push(joined);
  });
  return out;
}
/** What two windows have in common, of the shorter one; `over`: of both taken together. */
const shares = (over: number, a: number, b: number) => over * (a + b) / (1 + over) / Math.min(a, b);
/** Round LM-C276: whether two pairs are the same thing beside (mostly) the same hours or days of the same step. */
function hoursMoved(told: CombinedCause["causes"], own: CombinedCause["causes"]): boolean {
  const moment = (causes: CombinedCause["causes"]) => causes.find((cause) => cause.kind === "when"), rest = (causes: CombinedCause["causes"]) => JSON.stringify(causes.filter((cause) => cause.kind !== "when")), [a, b] = [moment(told), moment(own)];
  return a !== undefined && b !== undefined && a.step === b.step && told.length === own.length && rest(told) === rest(own) && shares(overlap(a.window, b.window), a.window.length, b.window.length) >= 0.5;
}
/** "“A”, “B” or “C”"; numbers from the smallest up. */
const orWords = (parts: readonly string[]): string => {
  const numbers = parts.map((part) => Number(part.replace(/[“”]/gu, "").trim() || NaN)), listed = numbers.some(Number.isNaN) ? parts : parts.map((_, at) => at).sort((a, b) => numbers[a] - numbers[b]).map((at) => parts[at]);
  return listed.length > 1 ? `${listed.slice(0, -1).join(", ")} or ${listed.at(-1)}` : listed[0];
};
/** Each of them again. */
const orParts = (words: string): string[] => words.split(/ or |(?<=”), (?=“)/u);
/** By how much two values' shares may differ and be told as one. */
const ALIKE = 0.1;
/** And how many times as long the one's times may be as the other's; round LM-C304: of two days beside each other. */
const AS_LONG = 1.2, DAYS_AS_LONG = 1.5;
type OfValue = Extract<Cause, { kind: "value" }> & { sought: Extract<Sought, { value: string }> };
const withWords = (value: OfValue, more: OfValue): Cause => ({ ...value, words: orWords([...orParts(value.words), ...orParts(more.words)]), sought: { ...value.sought, or: [...(value.sought.or ?? []), more.sought.value, ...(more.sought.or ?? [])] } });
/** The days cases start on that a cause names, from Monday on (0). */
const startDays = (cause: Cause): { from: number; length: number } | null => cause.kind === "day" ? { from: (cause.day + 6) % 7, length: 1 } : cause.kind === "when" && cause.step === null && cause.window.unit === "day" ? cause.window : null;
/**
 * Round LM-C304: two days beside each other as one: what comes from a kitchen's grill takes 15 minutes on a Saturday and 12 on a Friday, 7 on other days,
 * and these were the first two lines of the log.
 */
function besideDays(a: Cause, b: Cause): Cause | null {
  const [one, other] = [startDays(a), startDays(b)];
  if (!one || !other) return null;
  const from = (one.from + one.length) % 7 === other.from ? one.from : (other.from + other.length) % 7 === one.from ? other.from : -1;
  return from < 0 ? null : { kind: "when", step: null, window: { unit: "day", from, length: one.length + other.length } };
}

/**
 * Round LM-C179: whether the cases of both take no longer than those of one of the two alone that end the same way. Half of the
 * quotes from 200 on are refused, and what is refused is over soon: "Cases with Warranty “no” and Cost under 210 typically take
 * 5.9 days, the others with Warranty “no” 3" was about how they end, which is told by itself.
 * Round LM-C203: `paths`: or no longer than those that go through the same steps: large deliveries of one carrier take a day, as they are more often put in quarantine.
 */
function onlyItsEnd({ offsets, steps }: Pick<LogCases["table"], "offsets" | "steps">, side: Int8Array, logs: Float64Array, paths?: Int32Array): boolean {
  const ends = new Map<number, { cases: number[]; sums: number[] }>(), cases = [0, 0, 0], sums = [0, 0, 0];
  side.forEach((place, index) => {
    if (place < 0 || place > 2 || Number.isNaN(logs[index]) || offsets[index] === offsets[index + 1]) return;
    const step = paths ? paths[index] : steps[offsets[index + 1] - 1], end = ends.get(step) ?? { cases: [0, 0, 0], sums: [0, 0, 0] };
    end.cases[place]++; end.sums[place] += logs[index]; cases[place]++; sums[place] += logs[index];
    ends.set(step, end);
  });
  return [1, 2].some((place) => {
    let beside = 0, gap = 0;
    for (const end of ends.values()) if (end.cases[0] && end.cases[place] >= SAME_KIND) { beside += end.cases[0]; gap += end.cases[0] * (end.sums[0] / end.cases[0] - end.sums[place] / end.cases[place]); }
    return beside >= BESIDE_KIND * cases[0] && gap / beside < LEFT_KIND * (sums[0] / cases[0] - sums[place] / cases[place]);
  });
}

/** Each case's number for the steps it goes through, of those not all cases take: the same for the same ones. */
function* stepSets({ size, start, did }: Read): Slices<Int32Array> {
  const sets = new Int32Array(size), known = new Map<string, number>();
  yield* inChunks(size, (from, to) => { for (let index = from; index < to; index++) {
    const key = did.slice(start[index], start[index + 1]).sort().join(","), own = known.get(key);
    if (own === undefined) known.set(key, sets[index] = known.size); else sets[index] = own;
  } });
  return sets;
}

/** Whether more of the others still run than of the cases of both: theirs that are over are the short ones. */
function restRuns(side: Int8Array, over: Uint8Array): boolean {
  const cases = [0, 0], open = [0, 0];
  side.forEach((place, index) => { if (place < 0) return; const own = Number(place > 0); cases[own]++; if (!over[index]) open[own]++; });
  return open[1] / cases[1] > open[0] / cases[0] + RUNNING;
}

type Range = Pick<Facet["picks"][number], "from" | "to">;
const within = ({ from, to }: Range, bin: number) => from <= to ? bin >= from && bin <= to : bin >= from || bin <= to;
const middle = (values: Float64Array): number => values.length ? (values[(values.length - 1) >> 1] + values[values.length >> 1]) / 2 : NaN;
const pooled = (a: number, ofA: number, b: number, ofB: number) => { const share = (a * ofA + b * ofB) / (ofA + ofB); return share * (1 - share); };

/** Round LM-C287: how many times as long a wait is with a thing within a kind of case as without it there; and the part of that it may make among the other cases. */
const WITHIN_KIND = 1.8, OUTSIDE = 0.25;
/**
 * Round LM-C287: which of two things (0 the first, 1 the second) is the kind of case within which alone the other makes cases wait. Urgent faults have
 * somebody there after 1.2 hours, the others after 7; in one region the urgent ones wait 5. As that is less than the others wait there, the two together were
 * no longer than either alone, and nothing was said. The kind itself is quicker; without it the other thing changes hardly anything.
 */
function withinKind([both, one, two, none]: readonly number[], longer: number): 0 | 1 | undefined {
  return ([0, 1] as const).find((kind) => { const [beside, outside] = kind ? [two, one] : [one, two], more = both - beside; return more >= longer && none - beside >= longer && Math.abs(outside - none) <= OUTSIDE * more; });
}

/**
 * How much longer (of the logarithms `logs`) cases wait with one thing than without it, held against each other only where they have the same value of the other
 * column: in the values the other thing is made of, or (`outside`: of the kind of case, which is quicker) in all the others, there how much longer those without it wait.
 */
function longerAlike(logs: Float64Array, own: { facet: Facet; pick: Facet["picks"][number] }, other: { facet: Facet; pick: Facet["picks"][number] }, outside: boolean): number {
  const { bins } = other.facet, cases = new Float64Array(2 * bins), sums = new Float64Array(2 * bins);
  for (let index = 0; index < logs.length; index++) {
    const bin = other.facet.of[index], mine = own.facet.of[index];
    if (bin < 0 || mine < 0 || Number.isNaN(logs[index]) || within(other.pick, bin) === outside) continue;
    const place = 2 * bin + Number(within(own.pick, mine));
    cases[place]++; sums[place] += logs[index];
  }
  let beside = 0, longer = 0;
  for (let place = 0; place < 2 * bins; place += 2) if (cases[place] >= SAME_KIND && cases[place + 1] >= SAME_KIND) {
    const weight = 1 / (1 / cases[place] + 1 / cases[place + 1]);
    beside += weight; longer += weight * (sums[place + 1] / cases[place + 1] - sums[place] / cases[place]);
  }
  return beside ? (outside ? -longer : longer) / beside : 0;
}

/**
 * A step (nearly) all of those with both things go through and (nearly) none of the others, or the other way round: that is the process. Round SS: also of those that came
 * to the one before, and one that none with both go through and all with only one: a theft has no "Appraisal done", so "None of the cases with Estimate of 2,000 or more
 * and without “Appraisal done” go through “Repair started”; with only one of the two it is 100%" said that a stolen car is not repaired.
 */
export const laidOutSo = (both: number, one: number, two: number, none: number): boolean => Math.min(both, 1 - both) <= NEVER && (Math.min(Math.max(one, two, none), 1 - Math.min(one, two, none)) <= NEVER || Math.abs(both - Math.min(one, two)) >= 1 - NEVER && Math.abs(both - Math.max(one, two)) >= 1 - NEVER);
/** Round SW: the part of how much longer a wait is with two things that must be left among the cases of the same months. */
const LEFT_SAME_MONTHS = 0.5;
/** Whether the share of both is on one side of the shares of either alone, and further from that of neither than the two add up to. */
function together(both: number, one: number, two: number, none: number): boolean {
  const way = Math.sign(both - none);
  return way !== 0 && wide(both, one) && wide(both, two) && way * (both - one) > 0 && way * (both - two) > 0 && way * (both - none) >= BEYOND * (Math.max(0, way * (one - none)) + Math.max(0, way * (two - none)));
}

const whenRuns = (cause: Extract<Cause, { kind: "when" }>, names: readonly string[], joined: boolean): ComparisonText[] => cause.step === null ? ["that start ", { b: windowWords(cause.window) }] : [joined ? "and " : "with ", { b: `“${names[cause.step]}” ${windowWords(cause.window)}` }];
/** "with no “Zählernummer”", "with Model “WM-300”", "where Novak does “Repaired”", "that start on a Friday". */
const causeRuns = (cause: Cause, names: readonly string[], joined: boolean, itself?: number): ComparisonText[] =>
  cause.kind === "when" ? whenRuns(cause, names, joined) : cause.kind === "gap" ? [joined ? "and " : "with ", { b: cause.given ? `${cause.key} filled in` : `no ${cause.key}` }] : cause.kind === "value" ? [joined ? "and " : "with ", { b: `${cause.key} ${cause.words}` }]
    : cause.kind === "on" ? [joined ? "and " : "with ", { b: `${cause.key} ${cause.words} on “${names[cause.step]}”` }] : cause.kind === "undone" ? [joined ? "and without " : "without ", { b: `“${names[cause.step]}”` }] : cause.kind === "who" ? ["where ", { b: `${cause.name}` }, cause.step === itself ? " does it" : ` does “${names[cause.step]}”`] : ["that start on a ", { b: DAYS[cause.day] }];
/** Columns first, then the day, then who. */
const ORDER = { gap: 0, value: 0, undone: 0.3, on: 0.5, when: 0.7, day: 1, who: 2 };
function runsOf({ causes }: Pick<CombinedCause, "causes">, names: readonly string[], itself?: number): ComparisonText[] {
  const own = [...causes].sort((a, b) => ORDER[a.kind] - ORDER[b.kind]);
  // "with “Deployed” on a Friday between 15:00 and 19:00".
  if (own[0].kind === "when" && own[1]?.kind === "when") { const [day, hour] = own[0].window.unit === "day" ? [own[0], own[1]] : [own[1], own[0]]; return [...whenRuns(day, names, false), " ", { b: windowWords(hour.window) }]; }
  // Round LM-C323: "that start on a Monday between 8:00 and 10:00".
  if (own[0].kind === "when" && own[0].step === null && own[0].window.unit === "hour" && own[1]?.kind === "day") return [...causeRuns(own[1], names, false), " ", { b: windowWords(own[0].window) }];
  // Round LM-C180: "where Dev does “Prepare” between 22:00 and 6:00".
  if (own[0].kind === "when" && own[1]?.kind === "who" && own[0].step === own[1].step) return ["where ", { b: own[1].name }, ` does “${names[own[1].step]}” `, { b: windowWords(own[0].window) }];
  return own.flatMap((cause, at) => [...(at ? [" "] : []), ...causeRuns(cause, names, at > 0 && (own[at - 1].kind === "value" || own[at - 1].kind === "gap"), itself)]);
}
/** Round SX: "with Contractor “Arges” and Slot “Afternoon”", "by CityFlitzer between 15:00 and 18:00": of a step that is one of two. */
function eitherRuns(causes: readonly Cause[], names: readonly string[]): ComparisonText[] {
  const own = [...causes].sort((a, b) => (a.kind === "who" ? -1 : ORDER[a.kind]) - (b.kind === "who" ? -1 : ORDER[b.kind]));
  return own.flatMap((cause, at): ComparisonText[] => {
    const before = own[at - 1]?.kind, joined = before !== undefined && before !== "who" && cause.kind !== "when";
    return [...(at ? [" "] : []), ...(cause.kind === "on" ? [joined ? "and " : "with ", { b: `${cause.key} ${cause.words}` }] : cause.kind === "who" ? ["by ", { b: cause.name }] : cause.kind === "when" ? [{ b: windowWords(cause.window) }] : causeRuns(cause, names, joined))];
  });
}
const plain = (runs: readonly ComparisonText[]): string => runs.map((run) => typeof run === "string" ? run : run.b).join("");
/** "cases with Model “WM-300” where Novak does “Repaired”". */
export const causeCasesWords = (item: CombinedCause, names: readonly string[]): string => item.comes?.instead ? `cases ${plain(eitherRuns(item.causes, names))} at “${names[item.comes.instead.of]}” or “${names[item.comes.step]}”` : `cases ${plain(runsOf(item, names))}${amongWords(item, names)}`;
/** Round LM-C185: " that come to “Payment plan agreed”", where only those are counted. */
const amongWords = ({ comes }: Pick<CombinedCause, "comes">, names: readonly string[]): string => comes?.after === undefined ? "" : ` that come to “${names[comes.after]}”`;

/**
 * Round LM-C260: what is so with either of the two things alone. "69% of the others with organization country “pl”, 58% of the others with
 * Role “V3_2” on “Accepted”" named both a second time, and the sentence had to be read twice.
 */
function onlyOne({ causes }: Pick<CombinedCause, "causes">, names: readonly string[], figures: readonly [string, string], long: (figure: string, others: string) => string): string {
  const [one, two] = causes as readonly [Cause, Cause];
  // "where Dev does “Prepare” between 22:00 and 6:00" is not read as two things: they are named.
  if (one.kind === "when" && two.kind !== "value" && two.kind !== "gap" || two.kind === "when" && one.kind !== "value" && one.kind !== "gap") return figures.map((figure, at) => long(figure, plain(causeRuns(causes[at]!, names, false)))).join(", ");
  const [first, second] = ORDER[one.kind] <= ORDER[two.kind] ? figures : [figures[1], figures[0]];
  return first === second ? `with only one of the two it is ${first}` : `with only the first of the two it is ${first}, with only the second ${second}`;
}

/**
 * "70% of the cases with no Zählernummer go through “Abgelehnt”, 5% of the others.",
 * "45% of the cases with Model “WM-300” where Novak does “Repaired” go through “Test failed”; with only the first of the two it is 7%, with only the second 6%.",
 * "Cases with Hall “3” and Priority “Low” typically take 9 days; with only one of the two it is 6 days.",
 * "“Surgery” typically takes 1.5 hours in cases with Procedure “Hernia” where Dr. Costa does it; with only the first of the two it is 50 minutes, with only the second 1.1 hours."
 */
export function causeSentence(item: CombinedCause, names: readonly string[], duration: (seconds: number) => string): ComparisonText[] {
  if (item.comes?.instead) {
    const { causes, comes: { step, instead, cases, held, others, othersHeld, alone } } = item, by = [...causes].sort((a, b) => (a.kind === "who" ? -1 : ORDER[a.kind]) - (b.kind === "who" ? -1 : ORDER[b.kind]));
    const [one, other] = (alone ?? []).map(({ cases, held }) => shareOfCases(held, cases)), [first, second] = by[0] === causes[0] ? [one, other] : [other, one];
    return [`After “${names[instead.from]}” it is “${names[step]}” instead of “${names[instead.of]}” in `, { b: shareOfCases(held, cases) }, " of the cases ", ...eitherRuns(causes, names), !alone ? `, in ${shareOfCases(othersHeld, others)} of the others.` : first === second ? `; with only one of the two in ${first}.` : `; with only the first of the two in ${first}, with only the second in ${second}.`];
  }
  const { causes, comes, waits } = item, runs = runsOf(item, names), [first] = causes, also = first.kind === "gap" && first.also?.length ? ` (${first.also.join(", ")} ${first.given ? "filled in" : "missing"} too)` : "";
  if (comes) {
    const { step, again, cases, held, alone } = comes;
    // Round LM-C183: "where Hold B does “Reparation” do it more than once", not its name twice in a row.
    return [{ b: shareOfCases(held, cases, true) }, " of the cases ", ...runs, `${also}${amongWords(item, names)} ${comes.after !== undefined && !again ? `go on to ${twinWords(names, step, comes.twin)}` : again ? `do ${comes.after !== undefined || plain(runs).includes(`“${names[step]}”`) ? "it" : `“${names[step]}”`} more than once` : comesTo(names, comes)}${alone && comes.othersHeld ? `; ${onlyOne(item, names, [shareOfCases(alone[0].held, alone[0].cases), shareOfCases(alone[1].held, alone[1].cases)], (share, rest) => `${share} of the others ${rest}`)}` : `, ${shareOfCases(comes.othersHeld, comes.others)} of ${comes.after !== undefined && causes.length === 1 && first.kind === "undone" ? "those with it" : "the others"}${comes.ofKind ? ` ${plain(causeRuns(first, names, false))}` : ""}`}.`];
  }
  const { from, to, median, othersMedian, alone, mostly, same } = waits!;
  if (waits!.ofKind) return ["Cases ", ...runsOf(item, names, to!), " typically wait ", { b: duration(median) }, ` from “${names[from!]}” to “${names[to!]}”; the others ${plain(causeRuns(first, names, false))} ${duration(othersMedian)}.`];
  if (to !== null && from === null) {
    return [`“${names[to]}” typically takes `, { b: duration(median) }, " in cases ", ...runsOf(item, names, to), `${also}; ${alone ? onlyOne(item, names, [duration(alone[0].median), duration(alone[1].median)], (time, rest) => `${time} in the others ${rest}`) : `${duration(othersMedian)} in the others`}${same ? sameWords(same) : ""}.`];
  }
  return ["Cases ", ...runs, `${also} typically ${to === null ? "take" : "wait"} `, { b: duration(median) }, `${to === null ? "" : ` from “${names[from!]}” to “${names[to]}”`}; ${alone ? onlyOne(item, names, [duration(alone[0].median), duration(alone[1].median)], (time, rest) => `the others ${rest} ${time}`) : `the others ${duration(othersMedian)}`}.${mostly ? ` Most of that is ${mostly.from === null ? `“${names[mostly.to!]}” itself` : `the wait from “${names[mostly.from]}” to “${names[mostly.to!]}”`}: ${duration(mostly.median)}, the others ${duration(mostly.othersMedian)}.` : ""}`];
}

/** Round LM-C195: how far apart two limits of one column may lie and be the same: a pair says "of 123 or more" where the value beside it says 120. */
const SAME_LIMIT = 0.1;
/** The number a label such as "Amount of 1,200 or more" or "Amount under 1,200" ends its range at. */
const limitIn = (words: string) => Number(/-?\d[\d,]*(?:\.\d+)?/.exec(words)?.[0].replace(/,/g, "") ?? NaN);
/** Whether a cause is this range of its column, or one that begins (or ends) about where it does. */
function saysRange({ key, sought }: Cause & { kind: "value" }, label: string): boolean {
  if (!sought || "value" in sought || sought.years || !label.startsWith(`${key} `)) return false;
  const words = label.slice(key.length + 1), up = "from" in sought, mine = up ? sought.from : sought.below, limit = limitIn(words);
  // Round LM-C198: "items_count “6”" and "items_count “7”" are two of the "6 or more" the pair is told of.
  // Round SG: and "Bandwidth of 1,000", the largest there is, of the "1,000 or more".
  if (/^“-?\d+(?:\.\d+)?”$/u.test(words) || /^of -?\d[\d,]*(?:\.\d+)?$/.test(words)) return up ? limit >= mine : limit < mine;
  return (up ? /^(of .+ or more|over \S+)$/ : /^(under|up to) \S+$/).test(words) && Math.abs(limit - mine) <= SAME_LIMIT * Math.abs(mine);
}
/** Whether a cause is the value of this label, or (round LM-C184) one of the values it joins. */
const saysValue = (cause: Cause, label: string): boolean => cause.kind === "value" && (`${cause.key} ${cause.words}` === label || saysRange(cause, label) || cause.sought !== undefined && "or" in cause.sought && orParts(cause.words).some((words) => `${cause.key} ${words}` === label));

/** Whether a finding about one value, one person or one weekday says a part of this one: that the technician's repairs fail their test more often, or those of the model. */
export const saysPartOf = ({ causes, comes }: CombinedCause, step: number, part: { label: string } | { name: string } | { day: number }): boolean =>
  causes.length === 2 && comes !== undefined && !comes.again && (comes.step === step || comes.twin === step) && causes.some((cause) => "label" in part ? saysValue(cause, part.label)
    // Round LM-C176: a booking's first step is done by "Booking.com", which is its source as well.
    : "name" in part ? (cause.kind === "who" ? cause.name : cause.kind === "value" ? cause.words.replace(/^“|”$/g, "") : "").trim().toLowerCase() === part.name.trim().toLowerCase() : cause.kind === "day" && cause.day === part.day);

/** Round LM-C166: the values that part the cases at a step, without those that do above all with a value of the other column of a pair told of there: "Supplier “Kern”: 19%, above all with Group “Electronics”: 67%" is that pair, 67%. */
export const withoutPairs = <T extends { key: string; step: number; twin?: number; before?: number; within?: { label: string }; except?: { label: string } }>(items: readonly T[], combined: readonly CombinedCause[]): T[] => items.filter(({ key, step, twin, before, within, except }) => !within && !except || before !== undefined || !combined.some(({ causes, comes }) =>
  // Round LM-C193: the pair may be told of the first of two such steps ("Damage reported") and the value of the second ("Replacement sent").
  comes && !comes.again && (comes.step === step || comes.twin === step || twin !== undefined && comes.step === twin) && causes.length === 2 && causes.every((cause) => cause.kind === "value") && causes.some((cause, at) => { const other = causes[1 - at] as typeof cause; return cause.kind === "value" && other.kind === "value" && cause.key === key
    // Round SJ: "pay “Transfer” …, not so with country “NL”" is the pair with the countries “DE” or “FR”, where these are so few that it names them.
    && (within ? saysValue(other, within.label) : except!.label.startsWith(`${other.key} `) && !saysValue(other, except!.label)); })));

/**
 * Round LM-C179: the pairs without those that are one number among the cases that come to a step: only repairs out of warranty
 * are quoted, and 43% of the quotes of 200 or more are refused, so "57% of the cases with Sous garantie “non” and Coût of 200
 * or more go through “Réparation”" is that once more, the other way round and with a column that has nothing to do with it.
 */
export const withoutSaidAfter = (combined: readonly CombinedCause[], outcomes: readonly Pick<OutcomeStandOut, "key" | "after">[]): CombinedCause[] => combined.filter(({ causes, comes }) => !comes || comes.again || causes.length < 2 || !outcomes.some(({ key, after }) => {
  if (!after || !causes.some((cause) => cause.kind === "value" && cause.key === key)) return false;
  const near = (one: number, other: number) => Math.abs(one - other) <= SAME_CASES * comes.cases;
  return ([[after.cases, after.held], [after.others, after.othersHeld]] as const).some(([cases, held]) => near(cases, comes.cases) && (near(held, comes.held) || near(cases - held, comes.held)));
}));

/** Round SG: what comes of a step left out, without where it is told with what makes it matter: "30% of the cases with items of 8 or more and without “Bag checked” go through “Item missing”". */
export const withoutPairedSkips = <T extends { step: number; then: number; twin?: number; extra?: true }>(skipped: readonly T[], combined: readonly CombinedCause[]): T[] => skipped.filter(({ step, then, twin, extra }) => extra || !combined.some(({ causes, comes }) =>
  comes && !comes.again && causes.length > 1 && (comes.step === then || comes.twin === then || twin !== undefined && comes.step === twin) && causes.some((cause) => cause.kind === "undone" && cause.step === step)));

/** Round SJ: and a step that saves cases, without where it is told as one left out, with who does so. */
export const withoutToldSkips = (combined: readonly CombinedCause[], skipped: readonly { step: number; then: number; twin?: number }[]): CombinedCause[] => combined.filter(({ causes: [cause, other], comes }) => other || cause.kind !== "undone" || !comes || !skipped.some(({ step, then, twin }) => step === cause.step && (then === comes.step || twin === comes.step)));

/** Round LM-C162: the same of a finding about time: that cases with one of the two take longer, wait longer there, or that a step takes longer. */
export const saysLongerPartOf = ({ causes, waits }: CombinedCause, way: Way, part: { label: string } | { name: string }): boolean =>
  // Round LM-C193: nor that the requests of Berlin wait 6 days for their hardware, right after that those for a laptop there take 11 days, most of it that wait.
  causes.length === 2 && waits !== undefined && [waits, ...(waits.mostly ? [waits.mostly] : [])].some(({ from, to }) => from === way.from && to === way.to) && causes.some((cause) => "label" in part ? saysValue(cause, part.label)
    : cause.kind === "who" && cause.name.trim().toLowerCase() === part.name.trim().toLowerCase());

/** Round LM-C169: the waits around a step, without those that are only another next step: after the instrument whose samples are measured again the next step comes sooner, as it is the order to repeat it. */
export const withoutSentOn = <T extends { label: string; direction: "before" | "after"; neighbour: number | null }>(waits: readonly T[], combined: readonly CombinedCause[], names: readonly string[]): T[] => waits.filter(({ label, direction, neighbour }) => direction !== "after" || neighbour !== null || !combined.some(({ causes: [cause, other], comes }) =>
  comes && !other && cause.kind === "on" && label === `${cause.key} ${cause.words} on “${names[cause.step]}”`));

/** What is said above a list of them. */
export function combinedHead(items: readonly CombinedCause[]): string {
  const alone = (which: (item: CombinedCause, cause: Cause) => boolean) => items.some((item) => item.causes.length === 1 && which(item, item.causes[0]));
  const parts = [alone((_, cause) => cause.kind === "gap" && !cause.given) ? "a value is missing" : "", alone(({ comes }, cause) => cause.kind === "gap" && cause.given === true || cause.kind === "value" && !comes?.again) ? "only some cases have a value" : "", items.some(({ causes }) => causes.length === 1 && causes[0].kind === "on") ? "a step is done with one thing" : "", alone((_, cause) => cause.kind === "undone") ? "a step is left out" : "", items.some(({ causes }) => causes.length === 2) ? "two things come together" : "", items.some(({ causes, comes }) => causes.length === 1 && causes[0].kind !== "on" && comes?.again) ? "a step is done again" : "", alone(({ comes }, cause) => comes?.instead !== undefined && cause.kind !== "on") ? "a step ends otherwise" : ""].filter(Boolean);
  return `Where ${parts.length > 1 ? `${parts.slice(0, -1).join(", ")}, or ${parts[parts.length - 1]}` : parts[0]}`;
}

/**
 * Round LM-C182: what the cases of two things together have, each as a filter on its column, for them to be kept by it; null
 * where one of the two is no value of a column (who did a step, a weekday, a value missing).
 */
export function causeParts({ causes, comes }: CombinedCause, traces: readonly Trace[]): NonNullable<BreakdownFilterRequest["parts"]> | null {
  // Round LM-C185: nor where they are only those that come to a step.
  if (comes?.after !== undefined) return null;
  const parts: NonNullable<BreakdownFilterRequest["parts"]>[number][] = [];
  for (const cause of causes) {
    if (cause.kind !== "value" || !cause.sought) return null;
    const { key, sought } = cause, label = "value" in sought ? sought.value : "from" in sought ? fromWords(sought.from, sought.years) : belowWords(sought.below, sought.years);
    const row: AttributeValueRow = { label, value: label, cases: 0, events: 0, median: null, mean: null };
    if ("value" in sought && sought.or) row.values = [label, ...sought.or];
    if ("value" in sought && sought.item) row.item = sought.item;
    if (!("value" in sought)) {
      let min = Infinity, max = -Infinity;
      const see = (text: string | null | undefined) => { const number = text?.trim() ? Number(text) : NaN; if ("from" in sought ? number >= sought.from : number < sought.below && !(sought.unset && number === 0)) { min = Math.min(min, number); max = Math.max(max, number); } };
      for (const trace of traces) if (sought.level === "case") see(trace.attributes?.[key]); else for (const event of trace.events) see(cellAt(event, key));
      if (min > max) return null;
      row.band = { min, max, ...("from" in sought ? { from: sought.from } : { below: sought.below }), ...(sought.years ? { years: true as const } : {}), ...("unset" in sought ? { unset: true as const } : {}) };
    }
    parts.push({ key, level: sought.level, row });
  }
  return parts;
}

/** From which share on (nearly) all of the cases with the two go through the step. */
const LAID_OUT = 0.98;
/** Round LM-C193: how the process is laid out, after what is news: that all orders of 5,000 or more with a changed price are approved twice stood before whose invoices come first. What they end with is what comes of them. */
export const pairsWithNewsFirst = (combined: readonly CombinedCause[]): CombinedCause[] => {
  const laidOut = ({ causes, comes }: CombinedCause) => causes.length > 1 && comes !== undefined && !comes.last && comes.held >= LAID_OUT * comes.cases;
  return [...combined.filter((item) => !laidOut(item)), ...combined.filter(laidOut)];
};

/** Round LM-C198: by how much more than the wait of the pair cases may take longer for it to be that wait. */
const BY_THE_WAIT = 1.5;
/**
 * The values whose cases take longer, without those of whom it is said together with another thing. Round LM-C198: nor those of a pair that
 * waits longer somewhere, where it is above all with one thing that they take longer: "Cost centre “CC-410”: typically 9 days, the others 8;
 * above all with Trip abroad “yes”" is that these two wait 6 days for their approval, said two lines before.
 */
export const withoutLongerParts = <T extends { label: string; median?: number; othersMedian?: number; within?: unknown }>(longer: readonly T[], combined: readonly CombinedCause[]): T[] => longer.filter(({ label, median = 0, othersMedian = 0, within }) => !combined.some((item) => saysLongerPartOf(item, { from: null, to: null }, { label })
  || within !== undefined && median > othersMedian && item.causes.length === 2 && item.waits !== undefined && item.waits.to !== null && median - othersMedian <= BY_THE_WAIT * (item.waits.median - item.waits.othersMedian) && item.causes.some((cause) => saysValue(cause, label))));

/** Round LM-C198: the values whose cases wait longer between two steps, without those of a pair that is told of there. */
export const withoutWaitParts = <T extends { label: string; step: number; direction: "before" | "after"; neighbour: number | null; median: number; othersMedian: number; further?: unknown }>(waits: readonly T[], combined: readonly CombinedCause[]): T[] => waits.filter(({ label, step, direction, neighbour, median, othersMedian, further }) =>
  neighbour === null || further !== undefined || median < othersMedian || !combined.some((item) => saysLongerPartOf(item, direction === "before" ? { from: neighbour, to: step } : { from: step, to: neighbour }, { label })));

export function causeTable(items: readonly CombinedCause[], names: readonly string[], working: boolean): SheetTable {
  const unit = working ? "working hours" : "hours";
  return {
    name: "Gaps, pairs and repeats",
    columns: [{ header: "Cases" }, { header: "Step" }, { header: "Cases counted", kind: "count" }, { header: "Of them through the step", kind: "count" }, { header: "Share", kind: "percent" }, { header: `Typical time (${unit})`, kind: "hours" },
      { header: "Other cases", kind: "count" }, { header: "Of them through the step", kind: "count" }, { header: "Share", kind: "percent" }, { header: `Typical time (${unit})`, kind: "hours" }],
    rows: items.flatMap((item) => {
      const { comes, waits } = item, step = comes ? `${names[comes.step]}${comes.again ? " more than once" : comes.instead ? ` instead of ${names[comes.instead.of]}` : ""}` : waits!.to === null ? "the whole case" : waits!.from === null ? `${names[waits!.to]} itself` : `${names[waits!.from]} to ${names[waits!.to]}`;
      const row = (words: string, one: Share | Wait, others?: Share | Wait) => [words, step, ...[one, others].flatMap((side) => !side ? [null, null, null, null] : "held" in side ? [side.cases, side.held, side.held / side.cases, null] : [side.cases, null, null, hoursCell(side.median)])];
      const all: Share | Wait = comes ?? waits!, rest: Share | Wait = comes ? { cases: comes.others, held: comes.othersHeld } : { cases: waits!.others, median: waits!.othersMedian }, alone = (comes ?? waits!).alone;
      return [row(causeCasesWords(item, names), all, rest), ...(alone ?? []).map((one, at) => row(`others ${plain(comes?.instead ? eitherRuns([item.causes[at]!], names) : causeRuns(item.causes[at]!, names, false))}`, one))];
    }),
  };
}
