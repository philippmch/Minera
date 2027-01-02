// Round NA: what stands out among a log's cases, worked out once for the views that tell it. The Event log and the report
// say the same five things (which cases take longer, through which steps, where they wait, which steps take longer, what
// comes of them), and each took half a minute's work on 860,000 events: a report opened from the Event log began it all
// again.

import { kindStepsSlices } from "./steps-of-a-kind";
import { areUsualColumns, caseSpan, durationStandOutSlices, logStartSource, monthsOfStart, rowReachSlices, stepStandOutSlices, waitStandOutSlices, type AttributeBreakdown, type AttributeValueRow, type DurationStandOut, type RowReach, type StepStandOut, type WaitStandOut } from "./attribute-breakdown";
import { itsDaySlices } from "./before-date";
import { clockColumnSlices } from "./clock-columns";
import { calendarSeconds } from "./calendar-seconds";
import { combinedCauseSlices, type CombinedCause } from "./combined-causes";
import { setDaySlices } from "./set-days";
import { shownEndMarks } from "./end-marks";
import { endedOtherwiseSlices } from "./ended-otherwise";
import { noProcess } from "./booked-hours";
import type { LongTail } from "./long-tails";
import { besideFewSlices, fewOfManySlices, type FewOfMany } from "./few-of-many";
import { casesOfLogSlices } from "./flat-cases";
import { helped, type FindingJob } from "./finding-help";
import { lateOutcomeSlices, type LateOutcome } from "./late-outcomes";
import { causesWithoutWaits, mayBeWaits, weekWithoutWaits } from "./late-reasons";
import { casePeriodSlices } from "./log-parts";
import { caseEndingSlices, casesLast, leftOffIds, runningIds, unfinishedIds } from "./open-cases";
import { laidOutByName } from "./named-by-value";
import { caseSecondsSlices, combinedBeyondOwners, foundBeyondOwners, longerBeyondKind, longerBeyondOwners, outcomesBeyondKind, outcomesBeyondOwners, waitsBeyondKind, waitsBeyondOwners } from "./owners-luck";
import { NO_VALUE } from "./case-columns";
import { kindWaySlices } from "./kind-ways";
import { stepValues } from "./step-values";
import { longerBesideTheirs, onlyTheirsSlices, type OnlyTheirs } from "./only-theirs";
import { outcomeStandOutSlices, type OutcomeStandOut } from "./outcomes";
import { saidOutcomeSlices, type SaidOutcome } from "./said-outcomes";
import { countedCasesSlices, logCasesSlices, type LogCases } from "./over-time";
import { stepDurationStandOutSlices, type StepDurationStandOut } from "./path-reasons";
import { isOwnLonger, ownStandOutSlices, type OwnStandOut } from "./own-standouts";
import { turnedOrderSlices, withoutDoneBefore, withWhatFollows } from "./turned-orders";
import { stepTimesSlices } from "./rounds";
import { numberStandOutSlices, type NumberStandOut } from "./numbers-by-value";
import { logClock, type LogClock } from "./log-clock";
import { sharedSlices, type Slices } from "./slices";
import type { Measure } from "./timing-overview";
import type { Trace } from "./types";
import { weekTimeSlices, type WeekFinding } from "./week-times";

/** The cases read: their columns by value (attributeBreakdownSlices), the names of their steps, the first and last time of the log as opened, and how time is counted. */
export interface FindingsAsked {
  traces: readonly Trace[];
  breakdowns: readonly AttributeBreakdown[];
  activities: readonly string[];
  logSpan?: readonly [number, number] | null;
  measure?: Measure;
}

/** Findings of each kind. */
const TOLD = 5;

// The columns are the same objects as long as nothing about them changed (attributeBreakdownSlices), in a list of the view's own.
const keyOf = ({ breakdowns, activities, logSpan, measure }: FindingsAsked, marks: readonly string[] | null = shownEndMarks()) => [activities.join("\u0000"), logSpan?.[0], logSpan?.[1], measure ?? calendarSeconds, marks, ...breakdowns];
const endingsOf = ({ traces, activities, logSpan, measure }: FindingsAsked) => caseEndingSlices(traces, activities, logSpan ?? null, measure);

/** Round NH: by a helper thread, where the log has one and it goes by the same columns (`own` where that does not matter). */
const byHelper = <T>(job: FindingJob, asked: FindingsAsked, own: () => Slices<T>, anyColumns = false): Slices<T> => anyColumns || areUsualColumns(asked.traces, asked.breakdowns, asked.measure) ? helped(job, asked, own) : own();

/** Round SA: what a few of many customers or products make most of; and what is told of other things without what only comes with those (few-of-many.ts). Worked out by the page, once for all of them. */
export const fewSlices = (asked: FindingsAsked): Slices<FewOfMany[]> => few(asked.traces, keyOf(asked), function* () { return noProcess(asked.traces) ? [] : yield* fewOfManySlices(asked.traces, yield* countedCasesSlices(asked.traces, asked.activities, asked.logSpan?.[1] ?? null), asked.breakdowns, asked.measure ?? calendarSeconds); });
const few = sharedSlices<FewOfMany[]>();
function* besideFew<T>(asked: FindingsAsked, found: T[], which: (beside: BesideFew) => (found: T[]) => Slices<T[]>): Slices<T[]> {
  if (!found.length || !(yield* fewSlices(asked)).length) return found;
  return yield* which(yield* besideFewSlices(asked.traces, yield* countedCasesSlices(asked.traces, asked.activities, asked.logSpan?.[1] ?? null), asked.breakdowns, asked.measure ?? calendarSeconds))(found);
}
type BesideFew = ReturnType<typeof besideFewSlices> extends Slices<infer T> ? T : never;

const longer = sharedSlices<DurationStandOut[]>(), through = sharedSlices<StepStandOut[]>(), comes = sharedSlices<OutcomeStandOut[]>(), said = sharedSlices<SaidOutcome[]>(), waiting = sharedSlices<WaitStandOut[]>(), steps = sharedSlices<StepDurationStandOut[]>(), combined = sharedSlices<CombinedCause[]>(), numbers = sharedSlices<NumberStandOut[]>(), late = sharedSlices<LateOutcome[]>(), atOwn = sharedSlices<OwnStandOut[]>();

/** Round SD: the steps that only the cases with some values go through (only-theirs.ts). */
export const onlyTheirsOf = (asked: FindingsAsked): Slices<OnlyTheirs | null> => theirs(asked.traces, keyOf({ ...asked, breakdowns: [] }), function* () {
  if (noProcess(asked.traces)) return null;
  const cases = yield* countedCasesSlices(asked.traces, asked.activities, asked.logSpan?.[1] ?? null);
  const only = yield* onlyTheirsSlices(cases, yield* caseSecondsSlices(asked.traces, asked.measure ?? calendarSeconds));
  // Nothing of a column whose values each have steps of their own, nor of the patients in no arm of a study, whose value is how they end.
  if (!only || (yield* kindWaySlices(cases))?.label === only.label) return null;
  const { of, values } = cases.table.columns!.get(`${only.level}:${only.key}`)!, counted = values.map((value) => ({ value, cases: 0 }));
  for (const value of of) if (value !== NO_VALUE) counted[value].cases++;
  return (yield* stepValues(asked.traces, counted, asked.activities, (index) => of[index] === NO_VALUE ? null : values[of[index]])).size ? null : only;
});
const theirs = sharedSlices<OnlyTheirs | null>();

/** The values whose cases take longer or shorter. */
export const longerCaseSlices = (asked: FindingsAsked): Slices<DurationStandOut[]> => longer(asked.traces, keyOf(asked),
  function* () { return yield* besideFew(asked, yield* byHelper("longer", asked, function* () {
    // Round LM-C278: of cases that last until something ends them, longer ones only began earlier.
    if (casesLast(yield* endingsOf(asked))) return [];
    const source = logStartSource(asked.traces), measure = asked.measure ?? calendarSeconds, found = yield* foundBeyondOwners(asked.breakdowns, function* (breakdowns) { return yield* withoutItsDate({ ...asked, breakdowns }, yield* durationStandOutSlices(asked.traces, breakdowns, asked.activities, TOLD, asked.measure, function* () { return runningIds(yield* endingsOf(asked)); }, function* () { return leftOffIds(yield* endingsOf(asked)); })); },
      function* (told) { return yield* longerBesideTheirs(yield* longerBeyondKind(yield* longerBeyondOwners(told, asked, measure), asked, measure), yield* onlyTheirsOf(asked), (yield* casesOfLogSlices(asked.traces, asked.activities)), asked.traces, yield* caseSecondsSlices(asked.traces, measure)); });
    return yield* endedOtherwiseSlices(found, asked.breakdowns, () => logCasesSlices(asked.traces, asked.activities, asked.logSpan?.[1] ?? null), asked.traces, (index) => { const span = caseSpan(asked.traces[index], source); return span ? measure(span.first, span.last) : NaN; });
  }), (beside) => beside.longer); });

/**
 * Round LM-C300: nor that those with an “Expiry date” in October and November do: blood keeps for 42 days, so they were given from late August on, and that
 * cases take longer since July is told of the months they started in.
 * Round LM-C282: "Cases with Performance date in November take longer" is that they were booked longer ahead: until that day all of them wait.
 */
function* withoutItsDate(asked: FindingsAsked, found: DurationStandOut[]): Slices<DurationStandOut[]> {
  const dates = new Set(asked.breakdowns.filter((entry) => entry.dates).map(({ key }) => key)), named = found.filter(({ key }) => dates.has(key));
  if (!named.length) return found;
  const starts = new Set(asked.breakdowns.filter((entry) => entry.dates && named.some(({ key, level }) => key === entry.key && level === entry.level) && monthsOfStart(asked.traces, entry)).map(({ key }) => key));
  const { table } = yield* logCasesSlices(asked.traces, asked.activities, asked.logSpan?.[1] ?? null), days = yield* itsDaySlices(table, logClock(asked.traces), asked.measure ?? calendarSeconds);
  return found.filter(({ key }) => !(dates.has(key) && (starts.has(key) || days.some(({ label }) => label === key))));
}

/** Round LM-C166: how many of the cases with each value of a column get to the end, in a log cases leave off in all along the way (`rowReachSlices`); null elsewhere. */
export function* reachByValueSlices(asked: FindingsAsked, entry: AttributeBreakdown): Slices<{ end: string; rows: ReadonlyMap<AttributeValueRow, RowReach> } | null> {
  const endings = yield* endingsOf(asked), along = endings.stopped?.along;
  return along && entry.values.length ? { end: along[along.length - 1].name, rows: yield* rowReachSlices(asked.traces, entry, new Set(endings.stopped!.ids), runningIds(endings), asked.measure) } : null;
}

/** The steps that go with longer or shorter cases. */
export const longerThroughSlices = (asked: FindingsAsked): Slices<StepStandOut[]> => through(asked.traces, keyOf({ ...asked, breakdowns: [] }),
  () => byHelper("through", asked, function* () { return casesLast(yield* endingsOf(asked)) ? [] : yield* stepStandOutSlices(asked.traces, asked.activities, TOLD, asked.measure, function* () { return unfinishedIds(yield* endingsOf(asked)); }); }, true));

/** What comes of the cases with a value. */
export const outcomeSlices = (asked: FindingsAsked): Slices<OutcomeStandOut[]> => comes(asked.traces, keyOf({ ...asked, measure: undefined }),
  function* () { return yield* besideFew(asked, yield* byHelper("outcomes", asked, function* () {
    const cases = yield* countedCasesSlices(asked.traces, asked.activities, asked.logSpan?.[1] ?? null), orders = yield* turnedOrderSlices(asked.traces, cases, asked.breakdowns), valuesOf = new Map(asked.breakdowns.map((entry) => [entry.key, entry.values.map(({ value }) => value)])),
      ofOneKind = yield* kindStepsSlices(cases),
      // Round LM-C316: that bills from the House are received in the Senate, and none of the others.
      all = (yield* withoutDoneBefore(asked.traces, cases, asked.breakdowns, yield* foundBeyondOwners(asked.breakdowns, (breakdowns) => outcomeStandOutSlices(asked.traces, cases, breakdowns), function* (told) { return yield* outcomesBeyondKind(yield* outcomesBeyondOwners(told, asked, cases), asked, cases); }))).filter((item) => item.limit || !laidOutByName(asked.activities[item.step], valuesOf.get(item.key) ?? [], item.held / item.cases, item.othersHeld / item.others)).filter((item) => !ofOneKind.has(item.step) || ofOneKind.get(item.step)!.has(item.key)),
      { turned, found } = orders.length ? yield* withWhatFollows(asked.traces, cases, orders, all) : { turned: orders, found: all };
    // The limits first, then whose cases take steps the other way round, then what else they come to.
    return turned.length ? [...found.filter(({ limit }) => limit), ...turned, ...found.filter(({ limit }) => !limit)] : found;
  }), (beside) => beside.outcomes); });

/** Round OX: and what a column says came of them. */
export const saidSlices = (asked: FindingsAsked): Slices<SaidOutcome[]> => said(asked.traces, keyOf({ ...asked, measure: undefined }),
  () => byHelper("said", asked, function* () { return yield* saidOutcomeSlices(asked.traces, yield* countedCasesSlices(asked.traces, asked.activities, asked.logSpan?.[1] ?? null), asked.breakdowns); }));

/** Round LM-C161: what goes with a missing value, and with two things only together. */
export const combinedSlices = (asked: FindingsAsked): Slices<CombinedCause[]> => combined(asked.traces, keyOf(asked), function* () {
  const casesOf = () => countedCasesSlices(asked.traces, asked.activities, asked.logSpan?.[1] ?? null), clock = logClock(asked.traces), measure = asked.measure ?? calendarSeconds;
  const found = yield* besideFew(asked, yield* byHelper("combined", asked, function* () { const counted = yield* casesOf(); return yield* combinedBeyondOwners(yield* combinedCauseSlices(asked.traces, counted, asked.breakdowns, clock, measure), asked, counted, measure); }), (beside) => beside.combined);
  // Round LM-C256: in working hours the round times go by the length of a day, which is not known here.
  if (measure !== calendarSeconds || !mayBeWaits(found)) return found;
  const cases = yield* casesOf();
  return yield* causesWithoutWaits(found, yield* longWaitSlices(asked, cases, clock, null), { ...cases, measure });
});

/** Round LM-C118: what comes of the cases that waited long; `dayHours`: in working hours, of a day this long. */
export const longWaitSlices = (asked: Omit<FindingsAsked, "breakdowns">, cases: LogCases, clock: LogClock, dayHours: number | null): Slices<LateOutcome[]> => late(asked.traces, [...keyOf({ ...asked, breakdowns: [] }), dayHours], function* () {
  const measure = asked.measure ?? calendarSeconds;
  return yield* helped("late", asked, function* () { return yield* lateOutcomeSlices(cases, yield* casePeriodSlices(cases.table, clock, measure, cases.later), measure, dayHours, clock); }, clock);
});

/** At which hours, on which days it goes otherwise. Round LM-C256: without what is only that more of them wait long then (late-reasons.ts). */
export function* weekToldSlices(asked: Omit<FindingsAsked, "breakdowns">, cases: LogCases, clock: LogClock, dayHours: number | null): Slices<WeekFinding[]> {
  const found = yield* weekTimeSlices(cases, clock, asked.measure ?? calendarSeconds, dayHours !== null, asked);
  return found.some(({ kind }) => kind === "step") ? yield* weekWithoutWaits(found, yield* longWaitSlices(asked, cases, clock, dayHours), { ...cases, measure: asked.measure ?? calendarSeconds }) : found;
}

/** Round LM-C200: the values whose cases, or whose steps, carry higher or lower numbers. */
export const numberSlices = (asked: FindingsAsked): Slices<NumberStandOut[]> => numbers(asked.traces, keyOf({ ...asked, measure: undefined }),
  () => byHelper("numbers", asked, () => numberStandOutSlices(asked.traces, asked.breakdowns, asked.activities, function* () { return (yield* countedCasesSlices(asked.traces, asked.activities, asked.logSpan?.[1] ?? null)).running; },
    function* () { return yield* stepTimesSlices(yield* countedCasesSlices(asked.traces, asked.activities, asked.logSpan?.[1] ?? null)); })));

/** The values whose cases wait longer or shorter at a step: whichever steps are marked as an end. */
export const longerWaitSlices = (asked: FindingsAsked): Slices<WaitStandOut[]> => waiting(asked.traces, keyOf({ ...asked, logSpan: null }, null),
  function* () { return yield* besideFew(asked, yield* byHelper("waits", asked, function* () {
    // Round QG: the cases alone: which of them still run, which a helper found out here for a second while another one did, is not asked.
    const table = yield* casesOfLogSlices(asked.traces, asked.activities), clock = logClock(asked.traces), measure = asked.measure ?? calendarSeconds;
    // Round LM-C282: whose papers are corrected late waits less for the same day of the jury: "from “Note saisie” to “Validée par le jury”: typically 13 days, the others 24 days".
    const days = new Set([...(yield* setDaySlices(table, clock, measure)).flatMap(({ step, beside }) => [step, ...beside]), ...(yield* itsDaySlices(table, clock, measure)).map(({ step }) => step)]);
    // Round SR: nor is a shift slow that gets what the one before it left over.
    const byClock = yield* clockColumnSlices(asked.traces, table, asked.breakdowns, clock), leaves = days.size > 0 || byClock.size > 0;
    const found = yield* foundBeyondOwners(asked.breakdowns, (breakdowns) => waitStandOutSlices(asked.traces, breakdowns, asked.activities, leaves ? 2 * TOLD : TOLD, asked.measure,
      function* () { const own = yield* ownValueSlices(asked); return (item) => item.onStep && isOwnLonger(item, own); }), function* (told) { return yield* waitsBeyondKind(yield* waitsBeyondOwners(told, asked, table, measure), asked, table, measure); }), forTheDay = ({ key, onStep, step, direction, neighbour }: WaitStandOut) => direction === "before" ? days.has(step) || onStep && byClock.has(key) : neighbour !== null && days.has(neighbour);
    return !leaves ? found : found.filter((item) => !forTheDay(item)).slice(0, TOLD).map(({ further, ...item }) => { const left = further?.filter((other) => !forTheDay(other)); return left?.length ? { ...item, further: left } : item; });
  }), (beside) => beside.waits); });

/** Round QF: the values (a machine, a room) at whose own steps it takes longer or shorter, whichever steps they are. */
export const ownValueSlices = (asked: FindingsAsked): Slices<OwnStandOut[]> => atOwn(asked.traces, keyOf({ ...asked, logSpan: null }, null),
  () => byHelper("own", asked, function* () { return yield* ownStandOutSlices(yield* casesOfLogSlices(asked.traces, asked.activities), asked.traces, asked.breakdowns, asked.measure ?? calendarSeconds); }));

/** Whether all but the times a finding is told of are of the one who is slow at some hours or days: of two robots, the other one is the quicker. */
const othersOf = ({ cases: [inside, outside] }: WeekFinding, { name, others }: StepDurationStandOut["reason"]) => name === "org:resource" && Math.abs(inside + outside - others) <= 0.02 * others;

/**
 * The values with which a step itself takes longer or shorter; none where the log does not say when steps start. Round LM-C143:
 * a robot that is slow at weekends only read "7.3 minutes, its other times 6.2" as if it always were: `when` says it.
 */
export const longerStepSlices = (asked: FindingsAsked): Slices<StepDurationStandOut[]> => steps(asked.traces, keyOf({ ...asked, breakdowns: [] }), () => byHelper("steps", asked, function* () {
  const source = logStartSource(asked.traces), measure = asked.measure ?? calendarSeconds;
  if (!source) return [];
  const found = yield* stepDurationStandOutSlices(asked.traces, asked.activities, source, measure, TOLD);
  if (!found.some(({ reason }) => reason.kind === "value")) return found;
  const cases = yield* logCasesSlices(asked.traces, asked.activities, asked.logSpan?.[1] ?? null), week = yield* weekTimeSlices(cases, logClock(asked.traces), measure, measure !== calendarSeconds, asked);
  return found.map((item) => { const when = week.find((other) => other.kind === "work" && other.step === item.step && other.by && (other.by.name === item.reason.value || othersOf(other, item.reason))); return when?.kind === "work" ? { ...item, when } : item; });
}, true));

/** Round SA: what comes of long waits, and at which times it goes otherwise, that is not only when the few come. */
export const lateBesideFew = (asked: FindingsAsked, found: LateOutcome[]): Slices<LateOutcome[]> => besideFew(asked, found, (beside) => beside.late);
export const tailsBesideFew = (asked: FindingsAsked, found: LongTail[]): Slices<LongTail[]> => besideFew(asked, found, (beside) => beside.tails);
export const weekBesideFew = (asked: FindingsAsked, found: WeekFinding[]): Slices<WeekFinding[]> => besideFew(asked, found, (beside) => beside.week);
