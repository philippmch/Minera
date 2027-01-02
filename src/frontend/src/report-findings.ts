// Round LM-C65: everything a report says, worked out as the views do it, in
// slices (slices.ts) so a big log's report does not hold the page.

import { caseSpanSlices } from "./case-groups";
import { slowCaseSlices, slowCaseTable, slowSharedSlices } from "./slow-where";
import { daysGroupSlices } from "./days-group";
import { handsGroupsSlices } from "./hands-group";
import { sheetWithUnits } from "./unit-words";
import { shownEndMarks } from "./end-marks";
import { shownStillOpen } from "./still-open";
import { type AttributeBreakdown, attributeBreakdownSlices, durationStandOutTable, eventTimes, inWorkingHours, logDateOnly, logDaySteps, logStartSource, stepStandOutTable, waitStandOutTable, withoutOnesOfValues } from "./attribute-breakdown";
import { comesNextSlices, listedInWorkbook, nextInSheet, turnsOf, turnsTable, workListSlices } from "./work-list";
import { casesInWholeSlices, keptStateSlices, standingKeptSlices, standingSlices, standingTable, tiedUpSlices, worthOverTime } from "./case-worth";
import { againstPlan, caseAgainstPlan, amountFigures, amountReading, amountShort, amountPicks, amountValues, chosenAmount, otherSide, type CaseAmounts, type ChosenAmount } from "./case-amounts";
import { breaches, brokenMostOften, brokenOverTimeSlices, ruleTables } from "./broken-rules";
import { ruleResultSlices, type CaseRule } from "./case-rules";
import { phaseSheets, phaseStaySlices, type Phase } from "./phases";
import { casesOfLogSlices, type FlatCases } from "./flat-cases";
import { caseTargets, countTarget, MISSED, missedPlaces, targetByValue, targetColumns, targetLateness, type TargetSetting } from "./case-target";
import { answersLast, askedAfterOf, asksCustomer, ownWaits } from "./asked-after";
import { askAhead, foundMeanwhile, helped, nextFinding, type FindingJob } from "./finding-help";
import { clockPlanSlices } from "./clock-plans";
import { onlyLate, onPlanSlices, onPlanTable } from "./on-plan";
import { heldUpSlices, withoutHeldUp } from "./held-up";
import { kindWaySlices } from "./kind-ways";
import { valueOriginSlices } from "./value-origins";
import { waitsBehindSlices } from "./waits-behind";
import { calledOffSlices, overdueSlices, ownDateSlices } from "./overdue";
import { farAheadSlices } from "./far-ahead";
import { beforeTheirDay, itsDaySlices, onRhythm, shortBeforeSlices } from "./before-date";
import { oneWaySlices } from "./one-way";
import { setDaySlices, withoutSetDays, withoutWaitsFor } from "./set-days";
import { comparisonTables } from "./compare";
import { sinceTables } from "./since-export";
import { overviewTables } from "./group-overview";
import { farDateSlices, mainSpanSlices } from "./far-dates";
import { ACROSS_GAP, computeLayout, edgeKey, type Fold, type GraphLayout, SLIDE_FOLD } from "./layout";
import { dataClock, logSpan, sentenceTime, type LogClock } from "./log-clock";
import { workOverTimeTable } from "./work-over-time-table";
import { combinedSlices, fewSlices, lateBesideFew, longerCaseSlices, longerStepSlices, longerThroughSlices, longerWaitSlices, onlyTheirsOf, longWaitSlices, numberSlices, outcomeSlices, ownValueSlices, saidSlices, tailsBesideFew, weekBesideFew, weekToldSlices, type FindingsAsked } from "./log-findings";
import { caseEndingSlices, caseEndWordSlices, casesLast, howFarTable, mostStop, reachedEnd, type CaseEndings } from "./open-cases";
import { fewTable, type FewOfMany } from "./few-of-many";
import { cameCasesSlices } from "./finding-cases";
import { lateOutcomeTable } from "./late-outcomes";
import { extraStepTable, skippedStepSlices, skippedStepTable } from "./skipped-steps";
import { longTailSlices } from "./long-tails";
import { tailsBeyondKind } from "./own-kind";
import { readingSlices } from "./readings";
import { earlySlices, ownApprovalSlices } from "./rule-suggestions";
import { weekTable, withoutLeftOut, withoutSaidOfDay } from "./week-times";
import { casePeriodSlices } from "./log-parts";
import { causeTable, withoutPairedSkips, withoutSaidAfter, withoutSentOn, withoutToldSkips } from "./combined-causes";
import { growingTable, growingWaitSlices } from "./growing-waits";
import { newStepsBesides, newStepSlices, newStepTable } from "./new-steps";
import { standstillsKeptSlices, standstillSlices, standstillTable } from "./standstills";
import { queueTable, queueWaitSlices } from "./queue-waits";
import { outcomeStandOutTable } from "./outcomes";
import { cameOut, pairsWithoutCancelled, saidOutcomeTable, withoutCancelled, withSaidSteps } from "./said-outcomes";
import { amountPerQuantity, numberStandOutTable } from "./numbers-by-value";
import { stepDurationStandOutTable } from "./path-reasons";
import type { ReportFindings, ReportSectionId, ReportText } from "./report";
import { resultsBySlices } from "./results-by";
import { stepResultSlices, stepResultsTable } from "./step-results";
import { repeatsBySlices } from "./repeats-by-kind";
import { repeatedSteps, reportMapNote } from "./report";
import { activitiesAtDetail, defaultPathDetail, pathsAtDetail, withCommonVariants, withPaths } from "./process-map-detail";
import { bucketsPicture, workPicture, type ReportPicture } from "./report-pictures";
import { oneOwnerLog, ownerEndSlices } from "./owner-cases";
import { bookedSheets, bookedSlices, hoursColumn, noProcess } from "./booked-hours";
import { resourceWorkSlices } from "./resource-work";
import { ownStandOutTable } from "./own-standouts";
import { changesInWhole, handsInWhole, setDaysInWhole } from "./held-in-whole";
import { resourceWaitSlices, type SlowHands } from "./resource-waits";
import type { HandsNext } from "./hands-next";
import type { SheetTable } from "./sheet-export";
import { lateBands, lateWhySlices, type LateWhy } from "./target-late";
import { handsNextCases, slowHandsCases, type HandsCases } from "./hands-cases";
import { countedCasesSlices, logCasesSlices, periodOverviewSlices, targetsOfLogSlices, type LogCases } from "./over-time";
import { withoutConditionChanges, withoutPickedTimes } from "./condition-names";
import { changeTables, logChangeSlices, type LogChanges } from "./log-changes";
import { sharedSlices, wholly, type Slices } from "./slices";
import { startPathWaitSlices, startVariantDurationSlices } from "./start-durations";
import { withCaseColumnSlices } from "./case-table";
import { activityTable, caseDurationTableSlices, pathTable, resourceTable, stepDurationTable, variantTable, waitTable } from "./stat-tables";
import { caseDurationWithStartSlices, caseSteps, stepTimingSlices } from "./step-durations";
import { lastingPeriodSlices, waitingPeriodTable } from "./waiting-period";
import { lastOfSeveralSlices, lastOfSeveralTable } from "./last-of-several";
import { stepSpansSlices, stepSpansTable } from "./step-spans";
import { stepStaySlices, stepStayTable } from "./step-stays";
import { aloneChangeSlices, outsideAmong, plainName, systemsAmong, systemWorkSlices, whoElse, systemWorkTable, type SystemMarks } from "./system-work";
import { calendarSeconds, caseDurationSlices, dayDuration, dayStepDuration, durationBuckets, longDuration, summarizeDurations, traceWaitSlices, waitingSteps, workingBuckets, workingWords, type Measure } from "./timing-overview";
import { END, START, type MineraExport, type Trace } from "./types";
import { pathWaitSlices, workingSchedule, type WorkingNow, type WorkingSchedule } from "./working-hours";
import { goingOnText, withStillOpen, workLabel, workOverTimeSlices, type WorkOverTime } from "./work-over-time";

export interface ReportRequest {
  data: MineraExport;
  traces: readonly Trace[];
  working: WorkingNow;
  /** The first and last time (ms) of the log as opened, when the cases are a filtered part of it. */
  logSpan?: readonly [number, number] | null;
  /** The filters in words, and the cases of the log as opened. */
  filters?: readonly string[];
  allCases?: number | null;
  /** The filters already keep or leave out the cases that stop early. */
  stoppedFiltered?: boolean;
  /** Round TG: the filters pick cases by how long they take or wait, or one by one (filter-parts.ts). */
  byTime?: boolean;
  map: ReportPicture | null;
  mapNote: string | null;
  /** Round LM-C68: the times cases should keep, as typed on Timing or Compare. */
  targets?: readonly TargetSetting[];
  /** Round LM-C109: the rules cases should keep. */
  rules?: readonly CaseRule[];
  /** Round LM-C112: which resources were marked as systems by hand, or as none. */
  systemMarks?: SystemMarks;
  /** Round LM-C94: the amounts of the log as opened, when the cases are a filtered part of it. */
  allAmounts?: CaseAmounts | null;
  /** Round LM-C252: the cases of the log as opened, when these are a filtered part of it. */
  whole?: FlatCases | null;
}

/** Rows a table of the report shows. */
const ROWS = 10;
/** The latest cases that break a rule. */
const LATEST = 5;

/** How long the cases take, in the unit and clock the whole report uses. */
function* reportDurationSlices(request: ReportRequest) {
  const { data, traces } = request;
  const clock = dataClock(data, traces), dateOnly = logDateOnly(traces, clock);
  yield;
  const schedule = workingSchedule(request.working, clock), measure: Measure = schedule?.measure ?? calendarSeconds;
  const duration = schedule ? workingWords(schedule.dayHours) : dateOnly ? dayDuration : logDaySteps(traces, clock) ? dayStepDuration : longDuration;
  const source = logStartSource(traces), fromStarts = source?.kind === "column";
  const durations = yield* fromStarts ? caseDurationWithStartSlices(traces, source, measure) : caseDurationSlices(traces, measure);
  const summary = summarizeDurations(durations);
  const buckets = schedule ? workingBuckets(durations, schedule.dayHours) : durationBuckets(durations, dateOnly);
  return { clock, dateOnly, schedule, measure, duration, source, fromStarts, durations, summary, buckets, bucketsPicture: summary && summary.max > 0 ? bucketsPicture(buckets) : null };
}

/** Round LM-C293: what the lines under a report's title need, for the workbooks of single tables: found without the findings. */
export function* logSaidSlices({ data, traces, filters, allCases }: Pick<ReportRequest, "data" | "traces"> & { filters: readonly string[]; allCases: number | null }): Slices<LogSaid> {
  const clock = dataClock(data, traces), dateOnly = logDateOnly(traces, clock);
  yield;
  const far = yield* farDateSlices(traces);
  return { data, clock, dateOnly, span: far?.within ?? caseSpanOf(traces) ?? logSpan(data), filters: [...filters], allCases };
}
export type LogSaid = Pick<ReportFindings, "data" | "clock" | "dateOnly" | "span" | "filters" | "allCases">;

/** The working hours durations count, in words. */
export const workingHoursWords = ({ text, daysOff }: WorkingNow): string => `${text.trim()}${daysOff?.length ? `, without the ${daysOff.length === 1 ? "day" : `${daysOff.length} days`} nobody worked` : ""}`;

/**
 * Round ND: what a report can say within a second or two. On 860,000 events the rest takes 12 s, during which the page
 * said no more than "Writing the report…". For firstSections (report.ts) only: all that takes longer is left empty.
 */
export function* firstFindingSlices(request: ReportRequest): Slices<ReportFindings> {
  const { clock, dateOnly, schedule, duration, fromStarts, summary, buckets, bucketsPicture } = yield* reportDurationSlices(request);
  return {
    data: request.data, clock, dateOnly, duration, fromStarts, summary, buckets, bucketsPicture, map: request.map, mapNote: request.mapNote,
    workingHours: schedule ? workingHoursWords(request.working) : null, filters: request.filters ?? [], allCases: request.allCases ?? null,
    span: null, repeats: null, stepDurations: [], stays: null, waits: [], endings: null, longer: [], byStep: [], waitingLonger: [], work: null, workPictures: [], workNote: null, resourceWork: null,
  };
}

/** The longest waits, and what takes the most work where the log knows when each step started. */
function* longestSlices({ data, traces }: ReportRequest, source: ReturnType<typeof logStartSource>, working: boolean, measure: Measure, asked: readonly string[] | undefined, rhythm: readonly string[] = []): Slices<Pick<ReportFindings, "waits" | "stepDurations" | "answers">> {
  const timing = source ? yield* stepTimingSlices(data, traces, source, Infinity, measure) : null;
  // Round LM-C212: without the time until the customer says how it went.
  const { waits, answers } = ownWaits(timing ? timing.waits : working ? yield* traceWaitSlices(data, traces, measure, Infinity) : waitingSteps(data, Infinity), [...asked ?? [], ...rhythm], ROWS);
  return { waits, answers: answers.filter(({ to }) => asked?.includes(to)), stepDurations: timing?.durations.slice(0, ROWS) ?? [] };
}

const SO_OFTEN = 3;
/**
 * Round NI: what "In short" can say of a big log at once (inShortSoon, report.ts): the usual path and the longest wait. On
 * 940,000 events it said for 14 s that it was looking for what stands out. The findings go on from what this works out.
 */
export function* soonFindingSlices(request: ReportRequest): Slices<ReportFindings> {
  const first = yield* firstFindingSlices(request), schedule = workingSchedule(request.working, first.clock);
  const longest = yield* longestSlices(request, logStartSource(request.traces), schedule !== null, schedule?.measure ?? calendarSeconds, request.data.activities.map(({ name }) => name).filter(asksCustomer));
  // Round RX: whether a step that comes this often keeps a rhythm is known in a moment: until then no wait for it is told.
  const often = new Set(request.data.activities.filter(({ count }) => count >= SO_OFTEN * request.data.trace_count).map(({ name }) => name));
  return { ...first, ...longest, waits: longest.waits.length && often.has(longest.waits[0].to) ? [] : longest.waits };
}

const found = sharedSlices<ReportFindings>();
/** Round NF: what the work of `found` has come to so far, for whoever waits for it. */
const soFar = new WeakMap<readonly Trace[], { by: readonly unknown[]; findings: ReportFindings; each: ReportFindings | null }>();
/** Round OC: the logs all was found of once: most of it is used again whatever is asked of them next. */
const complete = new WeakSet<readonly Trace[]>();
export const foundBefore = (traces: readonly Trace[]): boolean => complete.has(traces);
/**
 * Everything a report says of the cases. Round NE: worked out once for the Event log's "In short" and the report,
 * whoever asks first (12 s on 860,000 events): what one of them began the other goes on with, and coming back to the
 * report, or taking the other map, asks for nothing anew. The map and the filters' words are only passed on.
 * Round NF: `tell` gets what is found so far each time further sections are complete (`complete` names them).
 * Round PC: and `tellEach` after each single finding, for the lines of "In short" (inShortSoFar, report.ts).
 */
export function* reportFindingSlices(request: ReportRequest, tell?: (findings: ReportFindings) => void, tellEach?: (findings: ReportFindings) => void): Slices<ReportFindings> {
  const { data, traces, working, logSpan, allCases, stoppedFiltered, targets, rules, systemMarks, allAmounts, whole, filters = [], map, mapNote } = request;
  // Whatever is worked out differently with another setting belongs here. The models that follow may bring steps of their own.
  const by = [data, data.activities, working.on && working, logSpan?.[0], logSpan?.[1], allCases, stoppedFiltered, request.byTime, targets, rules, systemMarks, allAmounts, whole, amountPicks(), shownEndMarks(), shownStillOpen()];
  const work = found(traces, by, () => findingSlices(request, (findings) => { soFar.set(traces, { by, findings, each: null }); }, (each) => { soFar.set(traces, { by, findings: soFar.get(traces)?.findings ?? each, each }); }));
  // Round LM-C292: nor what the filters themselves bring about.
  const timeless = (findings: ReportFindings): ReportFindings => request.byTime ? { ...findings, ...withoutPickedTimes(findings.periods, findings.changes) } : findings;
  const seen = (findings: ReportFindings): ReportFindings => timeless({ ...findings, filters, map, mapNote, ...(findings.changes ? { changes: withoutConditionChanges(findings.changes, filters) } : {}) });
  let told: ReportFindings | null = null, toldEach: ReportFindings | null = null;
  for (;;) {
    const step = work.next();
    if (step.done) { complete.add(traces); return seen(step.value); }
    const now = tell || tellEach ? soFar.get(traces) : undefined;
    if (now && (now.findings !== told || now.each !== toldEach) && now.by.length === by.length && now.by.every((item, index) => Object.is(item, by[index]))) {
      if (now.findings !== told) { told = now.findings; tell?.(seen(told)); }
      if (now.each !== toldEach) { toldEach = now.each; if (toldEach) tellEach?.(seen(toldEach)); }
    }
    yield step.value;
  }
}

function* findingSlices(request: ReportRequest, tell: (findings: ReportFindings) => void, tellEach: (findings: ReportFindings) => void): Slices<ReportFindings> {
  const { data, traces } = request;
  const activities = data.activities.map((activity) => activity.name);
  const { clock, dateOnly, schedule, measure, duration, source, fromStarts, summary, durations, buckets, bucketsPicture: durationsPicture } = yield* reportDurationSlices(request);
  yield;
  const asked = { traces, activities, logSpan: request.logSpan, measure: schedule?.measure, who: whoElse((data.resources?.resources ?? []).map(({ name }) => name), request.systemMarks ?? {}) };
  // Round NH: helper threads begin with the differences now, if there are any; the page then does the rest first. Round PD: from the start, as they work out the cases' ends for it too.
  const byHelpers = askAhead(asked);
  // Round NF: what a section needs is worked out together, the quick ones first, and told once it is complete. Round PD: what needs no more than the table before anything that waits for the cases' ends.
  const table = yield* casesOfLogSlices(traces, activities);
  const answerSteps = (yield* askedAfterOf(table))?.asked.map((step) => activities[step]);
  // Round RX: nor the time up to a step that comes every month, whatever was done before it.
  const rounds = noProcess(traces) ? [] : (yield* itsDaySlices(table, clock, measure)).filter(({ every }) => every), rhythm = onRhythm(rounds, activities);
  const { waits, answers, stepDurations } = yield* longestSlices(request, source, schedule !== null, measure, answerSteps, rhythm);
  const stays = source ? null : yield* stepStaySlices(activities, traces, measure, ROWS, answerSteps, rhythm);
  yield;
  const amount = chosenAmount(table.amounts), figures = amount && amountFigures(amount.values);
  const allOf = amount && request.allCases && (request.allAmounts?.currencies.length ?? 0) < 2 ? request.allAmounts?.columns.find((column) => column.id === amount.id) : undefined;
  const all = allOf ? amountFigures(amountValues(allOf, amount!)) : null;
  const tied = yield* tiedUpSlices(table, amount), spans = yield* stepSpansSlices(table, measure), lasts = yield* lastOfSeveralSlices(table, measure, clock), setTimes = noProcess(traces) ? [] : yield* lastingPeriodSlices(table, clock, measure, request.byTime ? request.whole ?? null : null);
  const plan = amount && table.amounts ? againstPlan(table.amounts, amount) : null;
  // Round LM-C259: of a log with a thin beginning the charts show the time nearly all events lie in, as on the Timeline.
  const far = yield* farDateSlices(traces), main = yield* mainSpanSlices(traces), work = yield* workOverTimeSlices(traces, undefined, clock, main ?? far?.within);
  const booked = hoursColumn(traces) ? yield* bookedSlices(table, clock, measure) : null;
  // Round LM-C275: a time sheet's projects are not "in progress" from their first entry to their last, nor is an amount of the week they began.
  const inProgress = !booked?.noProcess;
  // Round LM-C280: told with the cases still open once those are known (below); until then a report has no such section.
  const overTime = (work: WorkOverTime | null): Pick<ReportFindings, "work" | "workNote" | "worth" | "workPictures"> => {
    const worth = work && amount && figures?.cases ? worthOverTime(work, amount.values) : null;
    const workNote: ReportText[] | null = work && work.buckets.length > 1 ? [
      `Busiest ${work.period}: `, { b: workLabel(work, work.buckets[work.busiest].start) }, ` with ${work.buckets[work.busiest].events.toLocaleString("en-US")} events.${inProgress ? ` Most cases in progress in ${work.period === "10 minutes" ? "" : "one "}${work.period}: ` : ""}`,
      ...(inProgress ? [{ b: work.buckets[work.mostOpen].open.toLocaleString("en-US") }, ` (${workLabel(work, work.buckets[work.mostOpen].start)}).${goingOnText(work)}`] : []),
      ...(main ? [" Nearly all events lie in the time shown; the log has a few before or after it."] : []),
    ] : null;
    return {
      work, workNote, worth,
      workPictures: work && work.buckets.length > 1 ? [
        { title: `Events per ${work.period}`, picture: workPicture(work, "events", `Events per ${work.period}`) },
        ...(inProgress ? [{ title: "Cases in progress", picture: workPicture(work, "open", `Cases in progress per ${work.period}`) }] : []),
        ...(worth && inProgress ? [{ title: `${amount!.label} of the cases started per ${work.period}`, picture: workPicture(work, "events", `${amount!.label} of the cases started per ${work.period}`, { values: worth.started, words: amountShort }) },
          { title: `${amount!.label} of the cases in progress`, picture: workPicture(work, "open", `${amount!.label} of the cases in progress per ${work.period}`, { values: worth.open, words: amountShort }) }] : []),
      ] : [],
    };
  };
  const first: ReportFindings = {
    data, clock, dateOnly, duration, fromStarts, summary, buckets, bucketsPicture: durationsPicture, map: null, mapNote: null, filters: [], allCases: request.allCases ?? null,
    workingHours: schedule ? workingHoursWords(request.working) : null, span: far?.within ?? caseSpanOf(traces) ?? logSpan(data), far,
    repeats: null, stepDurations, stays, waits, answers, spans, ...(lasts.length ? { lasts } : {}), ...(setTimes.length ? { setTimes } : {}), tied, endings: null, longer: [], byStep: [], waitingLonger: [], resourceWork: null, started: table.starts !== null, ...overTime(work), booked, itsDays: rounds,
    ...(amount && figures?.cases ? { amount: { label: amount.label, reading: amountReading(table.amounts!, amount), figures, all: all && !amount.difference && all.cases > figures.cases ? all : null, other: otherSide(table.amounts!, amount), plan, share: amountPerQuantity(table.amounts, amount), ...(plan?.far.cases.length ? { furthest: { id: table.ids[plan.far.cases[0]], ...caseAgainstPlan(table.amounts!, plan, plan.far.cases[0]) } } : {}) } } : {}),
  };
  tell({ ...first, complete: ["waits"] });
  yield;
  // Start and complete events are one step, not a step done twice.
  const again = source?.kind === "lifecycle"
    ? repeatedSteps(traces.map((trace) => ({ steps: caseSteps(trace, source).map((step) => step.activity), cases: 1 })), activities)
    : repeatedSteps(data.variants.map((variant) => ({ steps: variant.activities, cases: variant.count })), activities);
  yield;
  const repeats = again && { ...again, ...(source?.kind === "lifecycle" ? { twoRows: true as const } : {}), by: yield* repeatsBySlices(table, again.step, traces) };
  first.results = yield* resultsBySlices(traces, activities);
  const cases = yield* logCasesSlices(traces, activities, request.logSpan?.[1] ?? null);
  if (work && inProgress) Object.assign(first, overTime(withStillOpen(work, cases.running)));
  // Round LM-C281: nor is what waits on an average day over with a case's last step so far.
  first.tied = yield* tiedUpSlices(table, amount, cases);
  tell({ ...first, complete: ["waits", "work"] });
  yield;
  const found = yield* caseEndingSlices(traces, activities, request.logSpan ?? null, schedule?.measure), endings = noProcess(traces) ? { ...found, open: null, stopped: null } : found, reached = request.stoppedFiltered ? null : reachedEnd(durations, buckets, endings);
  const breakdowns = yield* attributeBreakdownSlices(traces, { measure: schedule?.measure });
  const others = () => restSlices(request, { asked: { ...asked, breakdowns }, cases, breakdowns, amount, endings, clock, schedule, measure, dateOnly });
  // Round NK: they see to whom the cases wait for as well, which the page then need not do between the two.
  const byPeople = peopleFindings(request, cases, measure, asked);
  const kindWays = yield* kindWaySlices(cases), onlyTheirs = yield* onlyTheirsOf({ ...asked, breakdowns });
  const known = {
    ...first, kindWays, ...(onlyTheirs ? { onlyTheirs } : {}), stepResults: yield* stepResultSlices(traces, activities.length, breakdowns), cameOut: cameOut(breakdowns, traces.length), oneOwner: oneOwnerLog(data.resources, traces), ...(reached ? { reached, bucketsPicture: bucketsPicture(reached.buckets) } : {}),
    repeats, endings: request.stoppedFiltered ? { ...endings, stopped: null } : endings, endMarks: shownEndMarks().filter((step) => activities.includes(step)),
  };
  // Round PC: "In short" said its first two lines and then, for ten seconds or more, that it was looking for the others, most of which were found by then.
  let rest: (typeof others extends () => Slices<infer T> ? T : never) | null = null;
  const each = (found: Partial<Differences>) => { tellEach({ ...known, ...differencesOf(found, activities), ...rest?.found, ...(found.changes ? { changes: found.changes } : {}), resourceWork: found.people ?? null, resourceWaits: found.hands ?? null }); };
  each({});
  yield;
  if (byHelpers) { rest = yield* others(); each({}); }
  // Round NS: nor what changed.
  const differences = yield* differenceSlices({ ...asked, breakdowns }, cases, clock, schedule, rest ? { ...byPeople, changes: rest.changes } : {}, Boolean(request.allCases), request.whole, each);
  tell({ ...first, ...differences.found, complete: ["waits", "work", "differences"] });
  yield;
  rest ??= yield* others();
  const { people, hands, changes } = differences.further.changes ? differences.further : yield* foundOf({ ...byPeople, changes: rest.changes }, asked);
  // Round RB: and the cases behind what is said of who does the steps.
  const handsCases = new Map<SlowHands | HandsNext, HandsCases>();
  for (const item of hands?.slow ?? []) { const found = yield* slowHandsCases(item, cases.table); if (found) handsCases.set(item, found); }
  for (const item of hands?.next ?? []) { const found = yield* handsNextCases(item, cases.table); if (found) handsCases.set(item, found); }
  return {
    waitsBehind: yield* waitsBehindSlices(cases, differences.found.lateOutcomes ?? [], measure, traces, differences.found.outcomes), handsCases, outcomeCases: yield* cameCasesSlices(differences.found.outcomes ?? [], cases.table, traces), ...known, origins: yield* valueOriginSlices(cases.table, [...differences.found.longer.filter(({ step }) => step === null), ...differences.found.waitingLonger.filter(({ onStep }) => !onStep)]), ...differences.found, ...rest.found, changes, resourceWork: people ?? null, resourceWaits: hands ?? null, handsGroups: hands ? yield* handsGroupsSlices(traces, hands.slow, differences.found.longer, differences.found.waitingLonger) : [], daysGroups: yield* daysGroupSlices(cases.table, differences.found.weekTimes ?? [], differences.found.waitingLonger), ownerEnds: known.oneOwner ? (yield* ownerEndSlices(asked)).ends : null,
  };
}

/** What cases differ by, and what else (`further`) helper threads find meanwhile. */
function* differenceSlices(asked: FindingsAsked, cases: LogCases, clock: LogClock, schedule: WorkingSchedule | null, further: Partial<ReturnType<typeof peopleFindings> & { changes: () => Slices<LogChanges> }>, /** Cases the filters leave out wait as well. */ filtered: boolean, whole: FlatCases | null | undefined, each: (found: Partial<Differences>) => void) {
  const measure = schedule?.measure ?? calendarSeconds;
  // Round NA: what the Event log found already.
  const find = {
    longer: () => longerCaseSlices(asked), through: () => longerThroughSlices(asked), waits: () => longerWaitSlices(asked), steps: () => longerStepSlices(asked), outcomes: () => outcomeSlices(asked), said: () => saidSlices(asked), combined: () => combinedSlices(asked), numbers: () => numberSlices(asked), own: () => ownValueSlices(asked),
    late: function* () { return yield* lateBesideFew(asked, yield* longWaitSlices(asked, cases, clock, schedule?.dayHours ?? null)); },
    skipped: () => helped("skipped", asked, function* () { return yield* skippedStepSlices(yield* countedCasesSlices(asked.traces, asked.activities, asked.logSpan?.[1] ?? null), yield* casePeriodSlices(cases.table, clock, measure, cases.later)); }, clock),
    week: function* () { return yield* weekBesideFew(asked, yield* weekToldSlices(asked, cases, clock, schedule?.dayHours ?? null)); },
    queues: function* () { return filtered ? [] : yield* queueWaitSlices(cases, clock, measure, schedule?.dayHours ?? null, asked); },
    growing: function* () { return filtered ? [] : yield* growingWaitSlices(cases, clock, measure, schedule?.dayHours ?? null, asked); },
    ...further,
  };
  // Round LM-C250: of all cases of the log, as those the filters leave out may have been done meanwhile. Round PC: while helper threads are at the rest: it was begun when they were done, and all of "In short" waited for it.
  const standstills = !filtered ? yield* standstillSlices(cases, clock, measure) : whole ? yield* standstillsKeptSlices(whole, cases.table, clock, measure) : [];
  // Round LM-C262: what a filter keeps may begin later than the log.
  const newSteps = filtered ? [] : yield* newStepSlices(cases);
  // Round SA: first, as what the others say is held against it.
  const few = yield* fewSlices(asked);
  const all = yield* foundOf(find, asked, (found) => each({ standstills, newSteps, few, ...found })), { people, hands, changes } = all;
  return { found: { ...NOTHING_DIFFERS, ...differencesOf({ standstills, newSteps, few, ...all }, asked.activities) }, further: { people, hands, changes } };
}

/** What the helpers and the page find of what cases differ by, each finding as its own function gives it. */
interface Differences {
  few: FewOfMany[]; standstills: NonNullable<ReportFindings["standstills"]>; newSteps: NonNullable<ReportFindings["newSteps"]>; longer: Found<typeof longerCaseSlices>; through: Found<typeof longerThroughSlices>; waits: Found<typeof longerWaitSlices>; steps: Found<typeof longerStepSlices>;
  outcomes: Found<typeof outcomeSlices>; said: Found<typeof saidSlices>; combined: Found<typeof combinedSlices>; numbers: Found<typeof numberSlices>; own: Found<typeof ownValueSlices>; late: Found<typeof longWaitSlices>; skipped: Found<typeof skippedStepSlices>;
  week: Found<typeof weekToldSlices>; queues: Found<typeof queueWaitSlices>; growing: Found<typeof growingWaitSlices>; people: ReportFindings["resourceWork"]; hands: ReportFindings["resourceWaits"]; changes: LogChanges;
}
type Found<Find extends (...given: never[]) => Slices<unknown>> = ReturnType<Find> extends Slices<infer T> ? T : never;
const NOTHING_DIFFERS = { longer: [], byStep: [], waitingLonger: [] } satisfies Partial<ReportFindings>;

/** Those found so far as the report has them; what is told only beside another one once that is found too. */
const differencesOf = ({ few, standstills, newSteps, longer, through, waits, steps, outcomes, said, combined, numbers, own, late, skipped, week, queues, growing }: Partial<Differences>, activities: readonly string[]) => ({
  ...(few && { few }), ...(standstills && { standstills }), ...(newSteps && { newSteps }), ...(longer && { longer }), ...(through && longer && { byStep: withoutOnesOfValues(through, longer) }), ...(waits && combined && { waitingLonger: withoutSentOn(waits, combined, activities) }),
  ...(steps && { stepsLonger: steps }), ...(numbers && { numbers }), ...(own && { atOwnSteps: own }), ...(outcomes && { outcomes: withoutCancelled(outcomes, said ?? []) }), ...(said && { said }), ...(combined && outcomes && week && { combined: withoutSaidOfDay(withoutToldSkips(withoutSaidAfter(pairsWithoutCancelled(combined, said ?? []), outcomes), skipped ?? []), week) }),
  ...(late && { lateOutcomes: late }), ...(skipped && { skippedSteps: withoutPairedSkips(skipped, combined ?? []) }), ...(week && { weekTimes: withoutLeftOut(week, combined ?? []) }), ...(queues && { queues }), ...(growing && { growing }),
});

/** Round TF: how long the page is at a finding of its own before it asks what the helpers have found meanwhile (ms). */
const LOOKS_UP = 100;
/** Round NH: all that `find` names; what helper threads have not begun is done here first, then taken from them what they found. */
function* foundOf<Find extends Partial<Record<FindingJob, () => Slices<unknown>>>>(find: Find, asked: Omit<FindingsAsked, "breakdowns">, /** Round PC: told after each what there is so far. */ each?: (found: Partial<Differences>) => void) {
  type Found = { [job in keyof Find]: Find[job] extends () => Slices<infer T> ? T : never };
  const found: Partial<Record<FindingJob, unknown>> = {}, left = Object.keys(find) as FindingJob[];
  while (left.length) {
    const job = nextFinding(left, asked);
    left.splice(left.indexOf(job), 1);
    const work = find[job]!();
    let step = work.next(), asks = Date.now() + LOOKS_UP;
    while (!step.done) {
      // Round TF: what a helper finds while the page is at a long one is told at once.
      if (each && left.length && Date.now() >= asks) { asks = Date.now() + LOOKS_UP; for (let there = foundMeanwhile(left, asked); there; there = foundMeanwhile(left, asked)) { left.splice(left.indexOf(there), 1); found[there] = yield* find[there]!(); each({ ...found } as Partial<Differences>); } }
      yield step.value;
      step = work.next();
    }
    found[job] = step.value;
    each?.({ ...found } as Partial<Differences>);
  }
  return found as Found;
}

/** The resources by the systems and those outside among them. */
function whoIs({ data, systemMarks: marks = {} }: ReportRequest) {
  const everyone = [...(data.resources?.resources ?? [])].sort((a, b) => b.event_count - a.event_count).map((resource) => resource.name);
  return { named: systemsAmong(everyone, marks), outsiders: outsideAmong(everyone, marks), nobodyIs: marks[""] === true };
}

/** Who did it, and whom the cases wait for. */
function peopleFindings(request: ReportRequest, cases: LogCases, measure: Measure, asked: Omit<FindingsAsked, "breakdowns">) {
  const { data, traces } = request, any = Boolean(data.resources?.resources.length), { named, outsiders } = whoIs(request);
  return {
    people: function* () { return any ? yield* resourceWorkSlices(traces, asked.activities, asked) : null; },
    hands: function* () {
      const hands = any ? yield* resourceWaitSlices(cases, measure, [...named, ...outsiders].map(plainName), named.map(plainName), asked) : null;
      return request.byTime ? yield* handsInWhole(hands, cases.table.names, request.whole ?? null, measure) : hands;
    },
  };
}

/** What is due, what changed since when, and the rules. */
function* restSlices(request: ReportRequest, { asked, cases, breakdowns, amount, endings, clock, schedule, measure, dateOnly }: {
  asked: FindingsAsked;  cases: LogCases; breakdowns: readonly AttributeBreakdown[]; amount: ChosenAmount | null; endings: CaseEndings; clock: LogClock; schedule: WorkingSchedule | null; measure: Measure; dateOnly: boolean;
}) {
  const { traces } = request;
  const inWhole = yield* casesInWholeSlices(request.whole, cases), results = yield* targetsOfLogSlices(inWhole, caseTargets(request.targets ?? [], schedule), measure);
  const ownDate = yield* ownDateSlices(inWhole, request.targets ?? [], measure);
  // Round LM-C268: but not what the line above says by the same date already.
  // Round LM-C272: nor what a target says that was set by it, now that a "Decide by" is a plan as well.
  const told = new Set([ownDate?.target.due?.label, ...results.map(({ target }) => target.due?.label)]), onPlan = (yield* onPlanSlices(cases.table, yield* casePeriodSlices(cases.table, clock, measure, cases.later), yield* clockPlanSlices(traces, cases.table))).filter((item) => !told.has(item.label) && !(request.allCases && onlyLate(item)));
  const overdue = yield* overdueSlices(inWhole, [...ownDate ? [ownDate.result] : [], ...results], onPlan, ownDate || results.length || onPlan.length ? yield* calledOffSlices(traces, breakdowns) : null);
  const periods = yield* periodOverviewSlices(cases, clock, measure, results);
  // Round LM-C274: where cases just leave off on the way nothing holds them up.
  const heldUp = endings.stopped?.along || mostStop(endings.stopped) ? [] : yield* heldUpSlices(inWhole, measure);
  const ownDays = noProcess(traces) ? [] : yield* setDaySlices(cases.table, clock, measure);
  // Round TH: nor what comes only of the filters' pick of cases that took or waited long.
  const names = cases.table.names, whole = request.whole ?? null, setDays = request.byTime ? yield* setDaysInWhole(ownDays, names, whole, clock) : ownDays;
  const oneWay = noProcess(traces) ? null : yield* oneWaySlices(cases, measure), farAhead = yield* farAheadSlices(inWhole, onPlan);
  const itsDays = noProcess(traces) ? [] : yield* itsDaySlices(cases.table, clock, measure), saidSteps = inWhole.table.dates?.size ? yield* withSaidSteps(traces, inWhole.table, inWhole.running, breakdowns) : null, shortBefore = yield* shortBeforeSlices(saidSteps ? { ...inWhole, table: { ...inWhole.table, ...saidSteps.table } } : inWhole, clock, farAhead, saidSteps?.said);
  const { named, outsiders, nobodyIs } = whoIs(request);
  const systemWork = named.length || outsiders.length || nobodyIs ? yield* systemWorkSlices(cases, named, nobodyIs, clock, measure, outsiders) : null;
  const alone = yield* aloneChangeSlices(systemWork, cases, clock, measure);
  const standing = yield* request.whole ? standingKeptSlices(request.whole, cases, measure, amount) : standingSlices(cases.table, cases.running, cases.end, measure, amount);
  const comesNext = standing.length ? yield* comesNextSlices(standing, cases.table, request.whole ?? null) : null;
  const late: { why: LateWhy | null; bands: ReportPicture | null }[] = [];
  for (const result of results) {
    const bands = lateBands(result, cases.table);
    late.push({ why: yield* lateWhySlices(cases.table, result, measure), bands: bands.length > 1 ? bucketsPicture(bands.map((band) => ({ label: band.label, count: band.cases.length, late: band.late })), `Cases by how early or late they are for their ${result.target.due!.label}`) : null });
  }
  const rules: NonNullable<ReportFindings["rules"]>[number][] = [];
  for (const result of yield* ruleResultSlices(traces, cases.table, cases.running, request.rules ?? [], endings.open?.start?.ids)) {
    const latest = result.broken.length ? breaches(result, traces, cases.table, dateOnly ? dayDuration : longDuration).slice(0, LATEST) : [];
    rules.push({ result, often: brokenMostOften(result, traces, cases.table), over: yield* brokenOverTimeSlices(result, cases.table, clock), latest: latest.map(({ index, what, at }) => ({ id: traces[index].case_id, what, when: Number.isNaN(at) ? "" : sentenceTime(clock, at, dateOnly) })) });
  }
  // Round LM-C156: who approved their own work, unless that is a rule already.
  const own = yield* ownApprovalSlices(traces, cases.table, cases.running, endings.open?.start?.ids);
  const ownApprovals = own && !(request.rules ?? []).some(({ kind, a, b }) => kind === "people" && [a, b].sort().join("\u0000") === [own.rule.a, own.rule.b].sort().join("\u0000")) ? { result: own, often: brokenMostOften(own, traces, cases.table) } : null;
  // Round LM-C300: what was paid or begun before it was approved, unless that is a rule already.
  const ahead = yield* earlySlices(traces, cases.table, cases.running, endings.open?.start?.ids);
  const early = ahead && !(request.rules ?? []).some(({ kind, a, b }) => kind === "before" && b === ahead.result.rule.b && a === ahead.result.rule.a) ? { ...ahead, often: brokenMostOften(ahead.result, traces, cases.table) } : null;
  // Round QQ: what made the slowest cases slow; not of a log most cases leave on the way, whose slow ones are those that stay.
  const slowCases = noProcess(traces) || casesLast(endings) || endings.stopped?.along ? null : yield* slowCaseSlices(cases, (yield* caseSpanSlices(cases.table, measure)).seconds, measure);
  const slowShared = slowCases ? yield* slowSharedSlices(cases, slowCases, yield* casePeriodSlices(cases.table, clock, measure, cases.later)) : [];
  const longTails = noProcess(traces) ? [] : yield* tailsBesideFew(asked, yield* tailsBeyondKind(yield* longTailSlices(traces, cases, breakdowns, measure, schedule?.dayHours ?? null, clock), asked, cases, measure));
  const readings = noProcess(traces) ? [] : yield* readingSlices(traces, cases, breakdowns);
  const found = {
    rules, ownApprovals, early, longTails, readings, slowCases, slowShared, ownDate: ownDate && { ...ownDate, late: missedPlaces(ownDate.result) }, onPlan, overdue, systems: systemWork && { work: systemWork, named, outsiders }, targets: results.map((result, place) => ({ ...late[place], target: result.target, kept: countTarget(result), late: missedPlaces(result), values: targetByValue(result, cases.table.columns), ...(result.target.due ? { lateness: targetLateness(result) } : {}),
      ...(amount ? { lateAmount: amountFigures(amount.values, (index) => result.met[index] === MISSED) } : {}) })), targetColumns: targetColumns(cases.table.ids, results), periods: withoutSetDays(periods, null, setDays).periods, heldUp, setDays, oneWay, farAhead, itsDays, shortBefore, standing, comesNext,
  };
  return { found, changes: function* () {
    const changes = withoutHeldUp(withoutWaitsFor(withoutSetDays(periods, yield* logChangeSlices(traces, cases, breakdowns, clock, measure, results, endings.open?.start?.ids, amount, periods, alone, { traces, activities: names, logSpan: request.logSpan, measure: schedule?.measure }), ownDays).changes, beforeTheirDay(itsDays)), heldUp);
    return request.byTime ? yield* changesInWhole(changes, names, cases.table.ids, whole, clock) : changes;
  } };
}

/** Round LM-C236: how long the cases are in each phase set on Timing, apart from the rest, which is not worked out anew when the phases change. */
export function* phaseFindingSlices({ data, traces, logSpan, working }: ReportRequest, phases: readonly Phase[]): Slices<ReportFindings["phases"]> {
  const schedule = workingSchedule(working, dataClock(data, traces)), cases = yield* logCasesSlices(traces, data.activities.map((activity) => activity.name), logSpan?.[1] ?? null);
  return { stays: yield* phaseStaySlices(cases.table, cases.running, cases.end, phases, schedule?.measure ?? calendarSeconds), phases, ids: cases.table.ids };
}

/** The first and last time of the cases. */
function caseSpanOf(traces: readonly Trace[]): readonly [number, number] | null {
  let first = Infinity, last = -Infinity;
  for (const trace of traces) for (const time of eventTimes(trace)) {
    if (Number.isNaN(time)) continue;
    if (time < first) first = time;
    if (time > last) last = time;
  }
  return first <= last ? [first, last] : null;
}

/**
 * The figures behind the report's sections as the sheets of one workbook: every row, not only the first ten, as each
 * view's own Excel button writes them.
 */
export const reportTables = (request: ReportRequest, findings: ReportFindings, sections: ReadonlySet<ReportSectionId>): SheetTable[] => wholly(reportTableSlices(request, findings, sections));
/** Round NY: the same in slices: the page stood still for 3 s before a big log's workbook began. */
export function* reportTableSlices(request: ReportRequest, findings: ReportFindings, sections: ReadonlySet<ReportSectionId>): Slices<SheetTable[]> {
  const { data, traces } = request, tables: SheetTable[] = [];
  const activities = data.activities.map((activity) => activity.name);
  const schedule = workingSchedule(request.working, findings.clock), measure: Measure = schedule?.measure ?? calendarSeconds, working = schedule !== null;
  const source = logStartSource(traces), column = source?.kind === "column" ? source : null;
  const inUnit = (table: SheetTable) => working ? inWorkingHours(table) : table;
  const tied = findings.tied && findings.amount ? { label: findings.amount.label, tied: findings.tied } : undefined;
  if (sections.has("steps")) { tables.push(activityTable(data)); if (findings.stepResults) tables.push(stepResultsTable(findings.stepResults, activities)); }
  if (sections.has("map")) tables.push(working || column
    ? pathTable(data, column ? yield* startPathWaitSlices(traces, column, measure) : yield* pathWaitSlices(traces, measure), column ? `${working ? "working hours" : "hours"}, to the next step's start` : undefined)
    : pathTable(data));
  if (sections.has("variants")) tables.push(variantTable(data, column ? yield* startVariantDurationSlices(traces, column, data.variants) : null));
  if (sections.has("durations")) {
    const cases = request.whole ? yield* logCasesSlices(traces, activities, request.logSpan?.[1] ?? null) : null, states = cases && (yield* keptStateSlices(request.whole!, cases));
    const durations = (by: Measure) => column ? caseDurationWithStartSlices(traces, column, by) : caseDurationSlices(traces, by);
    tables.push(yield* withCaseColumnSlices(yield* caseDurationTableSlices(traces, yield* durations(measure), working ? yield* durations(calendarSeconds) : null, yield* caseEndWordSlices(traces, activities, findings.endings, states && { ids: cases!.table.ids, states }), source, findings.targetColumns), traces, { activities, clock: findings.clock, startSource: source }));
    if (findings.standing?.length) {
      const own = cases ?? (yield* logCasesSlices(traces, activities, request.logSpan?.[1] ?? null)), amount = findings.amount ? chosenAmount(own.table.amounts) : null;
      const next = findings.comesNext ?? (yield* comesNextSlices(findings.standing, own.table, request.whole ?? null)), turns = turnsOf(findings.standing, next, amount);
      tables.push(standingTable(findings.standing, findings.amount?.label ?? null, working, nextInSheet(next)), ...(turns.length ? [turnsTable(turns, next, findings.amount?.label ?? null, working)] : []));
      if (listedInWorkbook(findings.standing)) {
        tables.push(yield* workListSlices(findings.standing, traces, own.table, request.whole ?? null, { activities, clock: findings.clock, startSource: source, working, amount }));
      }
    }
    if (findings.slowCases) { const { table } = cases ?? (yield* logCasesSlices(traces, activities, request.logSpan?.[1] ?? null)); tables.push(slowCaseTable(findings.slowCases, table, (yield* caseSpanSlices(table, measure)).seconds, working)); }
    if (findings.phases) tables.push(...phaseSheets(findings.phases.stays, findings.phases.ids, findings.phases.phases, working));
    if (findings.changes) tables.push(...changeTables(findings.periods, findings.changes, activities, findings.duration, working).map(sheetWithUnits));
  }
  if (sections.has("waits")) {
    const rhythm = onRhythm(findings.itsDays, activities);
    const timing = source ? yield* stepTimingSlices(data, traces, source, Infinity, measure) : null;
    if (timing?.durations.length) tables.push(stepDurationTable(timing.durations, working));
    if (findings.stays?.length) tables.push(stepStayTable(yield* stepStaySlices(activities, traces, measure, Infinity, findings.endings?.asked?.asked, rhythm), working, tied));
    const waits = answersLast(timing ? timing.waits : working ? yield* traceWaitSlices(data, traces, measure, Infinity) : waitingSteps(data, Infinity), [...findings.endings?.asked?.asked ?? [], ...rhythm]);
    if (waits.length) tables.push(waitTable(waits, working, undefined, tied));
    if (findings.setTimes?.length) tables.push(waitingPeriodTable(findings.setTimes, activities));
    if (findings.lasts?.length) tables.push(lastOfSeveralTable(findings.lasts, activities, Boolean(working)));
    if (findings.spans?.length) tables.push(stepSpansTable(findings.spans, activities, Boolean(working)));
  }
  yield;
  if (sections.has("rules") && findings.rules?.length) {
    const table = yield* casesOfLogSlices(traces, activities);
    tables.push(...ruleTables(findings.rules.map(({ result }) => result), traces, table, findings.clock, findings.dateOnly ? dayDuration : longDuration, findings.amount ? chosenAmount(table.amounts) : null));
  }
  yield;
  if (sections.has("differences")) {
    const from = tables.length;
    if (findings.few?.length) tables.push(fewTable(findings.few, activities, findings.duration));
    if (findings.outcomes?.length) tables.push(outcomeStandOutTable(findings.outcomes, activities));
    if (findings.said?.length) tables.push(saidOutcomeTable(findings.said));
    if (findings.combined?.length) tables.push(causeTable(findings.combined, activities, working));
    const [extra, skipped] = [true, false].map((own) => findings.skippedSteps?.filter((item) => Boolean(item.extra) === own) ?? []);
    if (skipped.length) tables.push(skippedStepTable(skipped, activities));
    if (extra.length) tables.push(extraStepTable(extra, activities));
    if (findings.lateOutcomes?.length) tables.push(lateOutcomeTable(findings.lateOutcomes, activities));
    if (findings.standstills?.length) tables.push(standstillTable(findings.standstills, activities, working));
    const begun = newStepsBesides(findings.newSteps ?? [], findings.changes);
    if (begun.length) tables.push(newStepTable(begun, activities));
    if (findings.growing?.length) tables.push(growingTable(findings.growing, activities, working));
    if (findings.onPlan?.length) tables.push(onPlanTable(findings.onPlan, activities));
    if (findings.queues?.length) tables.push(queueTable(findings.queues, activities, working));
    if (findings.weekTimes?.length) tables.push(weekTable(findings.weekTimes, activities, findings.duration, working));
    if (findings.longer.length) tables.push(inUnit(durationStandOutTable(findings.longer)));
    if (findings.byStep.length) tables.push(inUnit(stepStandOutTable(findings.byStep)));
    if (findings.waitingLonger.length) tables.push(inUnit(waitStandOutTable(findings.waitingLonger, activities)));
    if (findings.stepsLonger?.length) tables.push(inUnit(stepDurationStandOutTable(findings.stepsLonger, activities)));
    if (findings.atOwnSteps?.length) tables.push(inUnit(ownStandOutTable(findings.atOwnSteps, activities)));
    if (findings.numbers?.length) tables.push(numberStandOutTable(findings.numbers));
    tables.push(...tables.splice(from).map(sheetWithUnits));
  }
  if (sections.has("ends") && findings.endings?.stopped?.along) tables.push(howFarTable(findings.endings.stopped));
  if (sections.has("comparison") && findings.comparison) tables.push(...comparisonTables(findings.comparison.compared, findings.comparison.names, working));
  else if (findings.overview && sections.has(findings.overview.value.board ? "ends" : "comparison")) tables.push(...overviewTables(findings.overview.value, findings.overview.label, working).map((table) => table.name === "Where the time goes" ? { ...table, name: "Time by group" } : table));
  if (findings.since && (findings.comparison || findings.overview) && sections.has("comparison")) tables.push(...sinceTables(findings.since.rows, findings.since.table));
  if (sections.has("work") && findings.work) tables.push(workOverTimeTable(findings.work, findings.clock, null, findings.worth && findings.amount ? { worth: findings.worth, label: findings.amount.label } : null));
  if (sections.has("resources")) { if (findings.booked) tables.push(...bookedSheets(findings.booked)); tables.push(resourceTable(data, findings.resourceWork, findings.resourceWaits, findings.ownerEnds)); if (findings.systems) tables.push(systemWorkTable(findings.systems.work, activities)); }
  return tables;
}

/** A map wider or taller than this (px) is too small to read once it fits a page. */
const PAGE_MAP = { width: 900, height: 1250 };
/** Fewer steps than this say too little of the process. */
const FEWEST_STEPS = 5;
/** Round LM-C108: rows this close (px) where the usual distance leaves steps off the page. */
const PAGE_GAP = 36;
/** Starts and ends of fewer cases than this share are left off a map that leaves something off, but for a step's only way in or out. */
const TRICKLE = 0.01;

/** The paths of a page's map (`all`: every one its detail shows): a case or two that stop at each step draw a line from every one of them to the end. */
function pagePaths(data: MineraExport, all: boolean): { shown: Set<string>; total: number } {
  const paths = pathsAtDetail(data, defaultPathDetail(data, true)), least = all ? 0 : TRICKLE * data.trace_count;
  const shown = data.edges.filter(({ source, target }) => source !== target && paths.shown.has(edgeKey(source, target)));
  const into = new Set(shown.map(({ target }) => target)), out = new Set(shown.map(({ source }) => source));
  data.activities.forEach((activity, id) => {
    if (activity.start_count < least && into.has(id)) paths.shown.delete(edgeKey(START, id));
    if (activity.end_count < least && out.has(id)) paths.shown.delete(edgeKey(id, END));
  });
  return paths;
}

interface PageMap { layout: GraphLayout; note: string | null }
/** Lays a map out; `worth` as `computeLayout` takes it. */
type PageBuild = (data: MineraExport, hidden?: ReadonlySet<number>, gapY?: number, worth?: number) => GraphLayout;
/** So many times the steps on a page are worth an order with a few more arrows going back up: by this share of all. */
const MORE_STEPS = 1.3, MORE_BACK = 0.1;
/** The share of the ways between two steps that a map draws against its direction, or along a row of it. */
function drawnBack({ nodes, edges, across }: GraphLayout): number {
  const at = new Map(nodes.map((node) => [node.id, across ? node.x : node.y])), between = edges.filter(({ source, target }) => source !== target && at.has(source) && at.has(target));
  const sum = (own: typeof edges) => own.reduce((all, { count }) => all + count, 0);
  return sum(between.filter(({ source, target }) => at.get(target)! < at.get(source)! + 5)) / Math.max(1, sum(between));
}
const downwards: PageBuild = (data, hidden, gapY, worth) => computeLayout(data, hidden, gapY, false, worth);

/**
 * The process map with as many of the steps most cases have as can be read on a page, at the path detail the Process map
 * opens with, and in words what it leaves off. `build` lays a map out (tests pass a stand-in). Round LM-C108: in closer
 * rows where that keeps more of them (a permit's map ended at its reviews, without the decision). Round LM-C258: in the order most
 * cases take (map-order.ts), whose maps are longer; where a page then holds far fewer steps, by their mean place in the cases, in fewer rows, if hardly more
 * of the work goes back up in it.
 */
export function pageMap(data: MineraExport, build: PageBuild = downwards, page: { width: number; height: number } = PAGE_MAP): PageMap {
  const own = fittedMap(data, build, page), steps = own.layout.nodes.length;
  // A map in several lines goes back at the end of each.
  if (steps === data.activities.length || own.layout.folded) return own;
  const short = fittedMap(data, (log, hidden, gapY) => build(log, hidden, gapY, Infinity), page);
  return short.layout.nodes.length >= MORE_STEPS * steps && drawnBack(short.layout) <= drawnBack(own.layout) + MORE_BACK ? short : own;
}

function fittedMap(data: MineraExport, build: PageBuild, page: { width: number; height: number }): PageMap {
  const total = data.activities.length, common = total > 40 ? withCommonVariants(data, 40) : data;
  for (let steps = Math.min(total, 40); ; steps--) {
    const activities = activitiesAtDetail(common, (100 * steps) / total, "cases"), fits = ({ fit }: GraphLayout) => fit.w <= page.width && fit.h <= page.height;
    for (const all of steps === total ? [true, false] : [false]) {
      const paths = pagePaths(activities.data, all), drawn = withPaths(activities.data, paths.shown), wide = build(drawn, activities.hidden);
      const layout = fits(wide) || wide.fit.w > page.width ? wide : build(drawn, activities.hidden, PAGE_GAP);
      if (fits(layout) || steps <= FEWEST_STEPS && !(all && total > FEWEST_STEPS)) return { layout, note: reportMapNote(paths, activities, data.activities) };
    }
  }
}

/** Round LM-C230: on a slide a map is wide and low; smaller than this (px) its names can be read from a chair. */
const SLIDE_MAP = { width: 1380, height: 725 }, SLIDE_ACROSS = { width: 1560, height: 660 };
/** Round LM-C247: a map in several lines is worth following from one to the next where it is larger by this than the best in one, or shows more steps. */
const FOLDED = { width: 1400, height: 640 }, LARGER = 1.2;
/** The empty edge around a map, and how much of it a slide does without. */
const MARGIN = 28, ACROSS_MARGIN = 50;
/** A map is never drawn larger than this many times. */
const LARGE = 1.3;
/**
 * The map as a slide shows it: of fewer steps than a page holds, and without most of the empty edge around it. Round LM-C246: from
 * left to right where that shows more of the steps, or as many of them larger: ten steps in a row below each other left six, too small to read. Round LM-C247: and
 * in two or three lines below each other, where a long process would be drawn small across the middle of an empty slide.
 */
export function slideMap(data: MineraExport): { layout: GraphLayout; note: string | null } {
  const trimmed = ({ layout, note }: { layout: GraphLayout; note: string | null }) => {
    const { x, y, w, h } = layout.fit, aside = layout.across ? ACROSS_MARGIN : MARGIN;
    return { note, layout: { ...layout, fit: { x: x + aside, y: y + MARGIN, w: w - 2 * aside, h: h - 2 * MARGIN } } };
  };
  const turned = (way: true | Fold): PageBuild => (own, hidden, _, worth) => computeLayout(own, hidden, ACROSS_GAP, way, worth);
  const down = trimmed(pageMap(data, downwards, SLIDE_MAP)), across = trimmed(pageMap(data, turned(true), SLIDE_ACROSS)), folded = trimmed(pageMap(data, turned(SLIDE_FOLD), FOLDED));
  const size = ({ layout: { fit } }: typeof down) => Math.min(SLIDE_MAP.width / fit.w, SLIDE_MAP.height / fit.h, LARGE);
  const better = (own: typeof down, than: typeof down, larger = 1) => { const steps = own.layout.nodes.length - than.layout.nodes.length; return steps > 0 || steps === 0 && size(own) >= size(than) * larger; };
  const straight = better(across, down) ? across : down;
  return folded.layout.folded && better(folded, straight, LARGER) ? folded : straight;
}
