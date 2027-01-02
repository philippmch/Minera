// Round NA: what stands out among a log's cases, worked out once for the views that tell it. The Event log and the report
// say the same five things (which cases take longer, through which steps, where they wait, which steps take longer, what
// comes of them), and each took half a minute's work on 860,000 events: a report opened from the Event log began it all
// again.

import { areUsualColumns, attributeBreakdownSlices, caseSpan, durationStandOutSlices, logStartSource, monthsOfStart, rowReachSlices, stepStandOutSlices, waitStandOutSlices, type AttributeBreakdown, type AttributeValueRow, type DurationStandOut, type RowReach, type StepStandOut, type WaitStandOut } from "./attribute-breakdown";
import { itsDaySlices } from "./before-date";
import { calendarSeconds } from "./calendar-seconds";
import { combinedCauseSlices, type CombinedCause } from "./combined-causes";
import { setDaySlices } from "./set-days";
import { shownEndMarks } from "./end-marks";
import { endedOtherwiseSlices } from "./ended-otherwise";
import { casesOfLogSlices } from "./flat-cases";
import { helped, type FindingJob } from "./finding-help";
import { lateOutcomeSlices, type LateOutcome } from "./late-outcomes";
import { causesWithoutWaits, mayBeWaits, weekWithoutWaits } from "./late-reasons";
import { casePeriodSlices } from "./log-parts";
import { halfwayLeftOutSlices, seenWholeSlices } from "./seen-whole";
import { caseEndingSlices, casesLast, leftOffIds, runningIds, unfinishedIds } from "./open-cases";
import { laidOutByName } from "./named-by-value";
import { outcomeStandOutSlices, type OutcomeStandOut } from "./outcomes";
import { saidOutcomeSlices, type SaidOutcome } from "./said-outcomes";
import { noProcess } from "./booked-hours";
import { countedCasesSlices, logCasesSlices, type LogCases } from "./over-time";
import { stepDurationStandOutSlices, type StepDurationStandOut } from "./path-reasons";
import { isOwnLonger, ownStandOutSlices, type OwnStandOut } from "./own-standouts";
import { turnedOrderSlices, withoutDoneBefore, withWhatFollows } from "./turned-orders";
import { stepTimesSlices } from "./rounds";
import { numberStandOutSlices, type NumberStandOut } from "./numbers-by-value";
import { logClock, type LogClock } from "./log-clock";
import { sharedSlices, type Slices } from "./slices";
import { readingSlices, type Reading } from "./readings";
import { besideSlices } from "./two-numbers";
import { changeSlices } from "./often-changed";
import { againSlices } from "./cases-again";
import { readingWaitSlices, withBesideWaits, type ReadingWait } from "./reading-waits";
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
/** Round LM-C356: the cases by the steps they come to, those the log shows from halfway on without any. */
function* wholeCasesSlices({ traces, activities, logSpan }: Omit<FindingsAsked, "breakdowns">): Slices<LogCases> { return yield* seenWholeSlices(yield* countedCasesSlices(traces, activities, logSpan?.[1] ?? null)); }
/** `ids` and the cases the log shows from halfway on. */
function* andHalfway({ traces, activities, logSpan }: FindingsAsked, ids: ReadonlySet<string>): Slices<ReadonlySet<string>> {
  const cases = yield* logCasesSlices(traces, activities, logSpan?.[1] ?? null), halfway = yield* halfwayLeftOutSlices(cases);
  return halfway ? new Set([...ids, ...Array.from(halfway, (index) => cases.table.ids[index])]) : ids;
}
/** The cases but those the log shows from halfway on: "through “Appointment booked”: 11.2 days, the other cases 3.9" is that the others were booked before the log begins. */
function* seenFromTheirStart({ traces, activities, logSpan }: FindingsAsked): Slices<readonly Trace[]> {
  const halfway = yield* halfwayLeftOutSlices(yield* logCasesSlices(traces, activities, logSpan?.[1] ?? null));
  if (!halfway) return traces;
  const without = new Set(halfway);
  return traces.filter((_, index) => !without.has(index));
}
const endingsOf = ({ traces, activities, logSpan, measure }: FindingsAsked) => caseEndingSlices(traces, activities, logSpan ?? null, measure);

/** Round NH: by a helper thread, where the log has one and it goes by the same columns (`own` where that does not matter). */
const byHelper = <T>(job: FindingJob, asked: FindingsAsked, own: () => Slices<T>, anyColumns = false): Slices<T> => anyColumns || areUsualColumns(asked.traces, asked.breakdowns, asked.measure) ? helped(job, asked, own) : own();

const longer = sharedSlices<DurationStandOut[]>(), through = sharedSlices<StepStandOut[]>(), comes = sharedSlices<OutcomeStandOut[]>(), said = sharedSlices<SaidOutcome[]>(), waiting = sharedSlices<WaitStandOut[]>(), steps = sharedSlices<StepDurationStandOut[]>(), combined = sharedSlices<CombinedCause[]>(), numbers = sharedSlices<NumberStandOut[]>(), late = sharedSlices<LateOutcome[]>(), atOwn = sharedSlices<OwnStandOut[]>();

/**
 * Round LM-C368: of a list of things to do, by the cases that are over alone. Who takes twice as long has most of the open tickets too, which are new and counted as done within
 * no time: among all of them nothing was found of whose closed ones took 17 days, the others' 9.
 */
function* longerOfDoneSlices({ traces, breakdowns, activities, measure }: FindingsAsked, open: ReadonlySet<string>): Slices<DurationStandOut[]> {
  const over = traces.filter(({ case_id }) => !open.has(case_id)), read = new Set(breakdowns.map(({ key, level }) => `${level}:${key}`));
  return yield* durationStandOutSlices(over, (yield* attributeBreakdownSlices(over, { measure })).filter(({ key, level }) => read.has(`${level}:${key}`)), activities, TOLD, measure);
}

/** The values whose cases take longer or shorter. */
export const longerCaseSlices = (asked: FindingsAsked): Slices<DurationStandOut[]> => longer(asked.traces, keyOf(asked),
  () => byHelper("longer", asked, function* () {
    // Round LM-C278: of cases that last until something ends them, longer ones only began earlier.
    if (casesLast(yield* endingsOf(asked))) return [];
    const { toDo } = yield* endingsOf(asked), source = logStartSource(asked.traces), measure = asked.measure ?? calendarSeconds;
    const found = yield* withoutItsDate(asked, toDo ? yield* longerOfDoneSlices(asked, new Set(toDo)) : yield* durationStandOutSlices(asked.traces, asked.breakdowns, asked.activities, TOLD, asked.measure, function* () { return yield* andHalfway(asked, runningIds(yield* endingsOf(asked))); }, function* () { return leftOffIds(yield* endingsOf(asked)); }));
    const told = yield* endedOtherwiseSlices(found, asked.breakdowns, () => logCasesSlices(asked.traces, asked.activities, asked.logSpan?.[1] ?? null), asked.traces, (index) => { const span = caseSpan(asked.traces[index], source); return span ? measure(span.first, span.last) : NaN; });
    // Round LM-C367: of a list of things to do they are not those that get to the end but those that are over.
    if (toDo) for (const item of told) if (item.step === null) item.reached = "over";
    return told;
  }));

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
export function* reachByValueSlices(asked: FindingsAsked, entry: AttributeBreakdown): Slices<{ /** Null for those of a list of things to do that are over. */ end: string | null; rows: ReadonlyMap<AttributeValueRow, RowReach> } | null> {
  const endings = yield* endingsOf(asked), along = endings.stopped?.along;
  if (endings.toDo && entry.values.length) return { end: null, rows: yield* rowReachSlices(asked.traces, entry, new Set(endings.toDo), new Set(), asked.measure) };
  return along && entry.values.length ? { end: along[along.length - 1].name, rows: yield* rowReachSlices(asked.traces, entry, new Set(endings.stopped!.ids), runningIds(endings), asked.measure) } : null;
}

/** The steps that go with longer or shorter cases. */
export const longerThroughSlices = (asked: FindingsAsked): Slices<StepStandOut[]> => through(asked.traces, keyOf({ ...asked, breakdowns: [] }),
  () => byHelper("through", asked, function* () { return casesLast(yield* endingsOf(asked)) ? [] : yield* stepStandOutSlices(yield* seenFromTheirStart(asked), asked.activities, TOLD, asked.measure, function* () { return unfinishedIds(yield* endingsOf(asked)); }); }, true));

/** What comes of the cases with a value. */
export const outcomeSlices = (asked: FindingsAsked): Slices<OutcomeStandOut[]> => comes(asked.traces, keyOf({ ...asked, measure: undefined }),
  () => byHelper("outcomes", asked, function* () {
    const cases = yield* wholeCasesSlices(asked), orders = yield* turnedOrderSlices(asked.traces, cases, asked.breakdowns), valuesOf = new Map(asked.breakdowns.map((entry) => [entry.key, entry.values.map(({ value }) => value)])),
      // Round LM-C316: that bills from the House are received in the Senate, and none of the others.
      all = (yield* withoutDoneBefore(asked.traces, cases, asked.breakdowns, yield* outcomeStandOutSlices(asked.traces, cases, asked.breakdowns))).filter((item) => item.limit || !laidOutByName(asked.activities[item.step], valuesOf.get(item.key) ?? [], item.held / item.cases, item.othersHeld / item.others)),
      { turned, found } = orders.length ? yield* withWhatFollows(asked.traces, cases, orders, all) : { turned: orders, found: all };
    // The limits first, then whose cases take steps the other way round, then what else they come to.
    return turned.length ? [...found.filter(({ limit }) => limit), ...turned, ...found.filter(({ limit }) => !limit)] : found;
  }));

/** Round OX: and what a column says came of them. */
export const saidSlices = (asked: FindingsAsked): Slices<SaidOutcome[]> => said(asked.traces, keyOf({ ...asked, measure: undefined }),
  () => byHelper("said", asked, function* () { return yield* saidOutcomeSlices(asked.traces, yield* wholeCasesSlices(asked), asked.breakdowns); }));

/** Round LM-C161: what goes with a missing value, and with two things only together. */
export const combinedSlices = (asked: FindingsAsked): Slices<CombinedCause[]> => combined(asked.traces, keyOf(asked), function* () {
  const casesOf = () => wholeCasesSlices(asked), clock = logClock(asked.traces), measure = asked.measure ?? calendarSeconds;
  const found = yield* byHelper("combined", asked, function* () { return yield* combinedCauseSlices(asked.traces, yield* casesOf(), asked.breakdowns, clock, measure); });
  // Round LM-C256: in working hours the round times go by the length of a day, which is not known here.
  if (measure !== calendarSeconds || !mayBeWaits(found)) return found;
  const cases = yield* casesOf();
  return yield* causesWithoutWaits(found, yield* longWaitSlices(asked, cases, clock, null), { ...cases, measure });
});

/** Round LM-C118: what comes of the cases that waited long; `dayHours`: in working hours, of a day this long. */
export const longWaitSlices = (asked: Omit<FindingsAsked, "breakdowns">, cases: LogCases, clock: LogClock, dayHours: number | null): Slices<LateOutcome[]> => late(asked.traces, [...keyOf({ ...asked, breakdowns: [] }), dayHours], function* () {
  const measure = asked.measure ?? calendarSeconds;
  return yield* helped("late", asked, function* () { return yield* lateOutcomeSlices(yield* seenWholeSlices(cases), yield* casePeriodSlices(cases.table, clock, measure, cases.later), measure, dayHours); }, clock);
});

/** At which hours, on which days it goes otherwise. Round LM-C256: without what is only that more of them wait long then (late-reasons.ts). */
export function* weekToldSlices(asked: Omit<FindingsAsked, "breakdowns">, cases: LogCases, clock: LogClock, dayHours: number | null): Slices<WeekFinding[]> {
  const found = yield* weekTimeSlices(cases, clock, asked.measure ?? calendarSeconds, dayHours !== null, asked);
  return found.some(({ kind }) => kind === "step") ? yield* weekWithoutWaits(found, yield* longWaitSlices(asked, cases, clock, dayHours), { ...cases, measure: asked.measure ?? calendarSeconds }) : found;
}

const readAt = sharedSlices<{ readings: Reading[]; waits: ReadingWait[]; also?: readonly string[] }>();
/** Round LM-C344: what comes of the numbers read at the steps, and from which number on it takes longer there. */
export const readNumberSlices = (asked: FindingsAsked): Slices<{ readings: Reading[]; waits: ReadingWait[]; /** Further columns of which that says it all. */ also?: readonly string[] }> => readAt(asked.traces, keyOf(asked), function* () {
  if (noProcess(asked.traces)) return { readings: [], waits: [] };
  const cases = yield* logCasesSlices(asked.traces, asked.activities, asked.logSpan?.[1] ?? null);
  const measure = asked.measure ?? calendarSeconds, beside = yield* besideSlices(asked.traces, cases, asked.breakdowns, measure), changes = yield* changeSlices(asked.traces, cases, asked.breakdowns, measure), again = yield* againSlices(asked.traces, cases, asked.breakdowns, measure);
  return { also: [...beside.also ?? [], ...asked.breakdowns.filter(({ restates }) => restates === "earlier").map(({ key }) => key)], readings: yield* readingSlices(asked.traces, cases, asked.breakdowns, [...beside.readings, ...changes.readings, ...again.readings]), waits: withBesideWaits(yield* readingWaitSlices(asked.traces, cases, asked.breakdowns, measure), [...beside.waits, ...changes.waits.filter((item) => !beside.waits.some((other) => other.beside.key === item.beside.key)), ...again.waits]) };
});

/** Round LM-C200: the values whose cases, or whose steps, carry higher or lower numbers. */
export const numberSlices = (asked: FindingsAsked): Slices<NumberStandOut[]> => numbers(asked.traces, keyOf({ ...asked, measure: undefined }),
  () => byHelper("numbers", asked, () => numberStandOutSlices(asked.traces, asked.breakdowns, asked.activities, function* () { return (yield* wholeCasesSlices(asked)).running; },
    function* () { return yield* stepTimesSlices(yield* wholeCasesSlices(asked)); })));

/** The values whose cases wait longer or shorter at a step: whichever steps are marked as an end. */
export const longerWaitSlices = (asked: FindingsAsked): Slices<WaitStandOut[]> => waiting(asked.traces, keyOf({ ...asked, logSpan: null }, null),
  () => byHelper("waits", asked, function* () {
    // Round QG: the cases alone: which of them still run, which a helper found out here for a second while another one did, is not asked.
    const table = yield* casesOfLogSlices(asked.traces, asked.activities), clock = logClock(asked.traces), measure = asked.measure ?? calendarSeconds;
    // Round LM-C282: whose papers are corrected late waits less for the same day of the jury: "from “Note saisie” to “Validée par le jury”: typically 13 days, the others 24 days".
    const days = new Set([...(yield* setDaySlices(table, clock, measure)).flatMap(({ step, beside }) => [step, ...beside]), ...(yield* itsDaySlices(table, clock, measure)).map(({ step }) => step)]);
    const found = yield* waitStandOutSlices(asked.traces, asked.breakdowns, asked.activities, days.size ? 2 * TOLD : TOLD, asked.measure,
      function* () { const own = yield* ownValueSlices(asked); return (item) => item.onStep && isOwnLonger(item, own); }), forTheDay = ({ step, direction, neighbour }: WaitStandOut) => direction === "before" ? days.has(step) : neighbour !== null && days.has(neighbour);
    return !days.size ? found : found.filter((item) => !forTheDay(item)).slice(0, TOLD).map(({ further, ...item }) => { const left = further?.filter((other) => !forTheDay(other)); return left?.length ? { ...item, further: left } : item; });
  }));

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
