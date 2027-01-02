import { Fragment, useMemo, useState } from "react";
import { CardRows } from "./CardRows";
import type { MineraExport } from "../types";
import { loadedTraces, useTraces } from "../mine-traces";
import { type DurationBucket, dayDuration, longDuration, caseDurationSlices, calendarSeconds, durationBuckets, slowestCases, summarizeDurations, traceWaitSlices, waitingSteps, workingBuckets, workingDuration, type CaseDuration, type Measure, type WaitingStep } from "../timing-overview";
import { dataClock, sentenceTime } from "../log-clock";
import { attributeBreakdownSlices, logDateOnly } from "../attribute-breakdown";
import { withoutConditionChanges } from "../condition-names";
import { anyChange, changeTables, logChangeSlices } from "../log-changes";
import { WhatChanged } from "./WhatChanged";
import { GrowingWaits, HeldUpCases, ItsDaySteps, NewSteps, OnPlanTimes, OverdueCases, QueueWaits, SetDaySteps, Standstills } from "./QueueWaits";
import { LateOutcomes } from "./LateOutcomes";
import { WeekTimes } from "./WeekTimes";
import { lateOutcomeTable } from "../late-outcomes";
import { growingTable, growingWaitSlices } from "../growing-waits";
import { smallBeside, wholeFlatCases } from "../flat-cases";
import { newStepsBesides, newStepSlices, newStepTable } from "../new-steps";
import { casePeriodSlices } from "../log-parts";
import { clockPlanSlices } from "../clock-plans";
import { onlyLate, onPlanSlices, onPlanTable } from "../on-plan";
import { spoken } from "../spoken";
import { noProcess } from "../booked-hours";
import { heldUpBeside, heldUpSlices, withoutHeldUp } from "../held-up";
import { calledOffSlices, overdueSlices, ownDateSlices } from "../overdue";
import { itsDaySlices } from "../before-date";
import { setDaySlices, withoutSetDays } from "../set-days";
import { standstillsKeptSlices, standstillSlices, standstillTable, withoutStandstillSpells } from "../standstills";
import { queueTable, queueWaitSlices } from "../queue-waits";
import { weekCountTableSlices, weekTable, weekUnits } from "../week-times";
import { longWaitSlices, weekToldSlices } from "../log-findings";
import { aloneChangeSlices, outsideAmong, systemsAmong, systemWorkSlices, useSystemMarks } from "../system-work";
import { caseEndingSlices, casesLast, caseEndWordSlices, leaversNote, mostStop, reachedEnd } from "../open-cases";
import { known, SLICED_EVENTS, wholly, type Slices } from "../slices";
import type { SheetTable } from "../sheet-export";
import { useAskAhead } from "./useAskAhead";
import { useWhoElse } from "./useWhoElse";
import { useSliced } from "./useSliced";
import { stepSpansSlices, stepSpansTable } from "../step-spans";
import { leftLyingSentence, leftLyingSlices, leftLyingTable, LYING_PART, lyingIntro, whoseLyingSentence } from "../left-lying";
import { CaseEndNotes } from "./OpenCasesNote";
import { useManyRounds } from "./PauseNotice";
import { useWorkingHours, workingSchedule } from "../working-hours";
import { SlowestCases, SlowWhere } from "./SlowestCases";
import { slowCaseSlices, slowCaseTable, slowSharedSlices } from "../slow-where";
import { caseSpanSlices } from "../case-groups";
import { caseTargets, targetCasesWords, targetColumns, useCaseTargets, withSpanTarget, type CaseTarget, type TimeLimit } from "../case-target";
import { logCasesSlices, periodOverviewSlices, targetsOfLogSlices, type LogCases } from "../over-time";
import { shownLogName } from "../opened-log-file";
import { lateBands, lateCasesAt, lateWhySlices, type LateBand, type LateWhy } from "../target-late";
import { TargetControl } from "./TargetControl";
import { TargetResults } from "./TargetResults";
import { WorkingHoursControl } from "./WorkingHoursControl";
import { TraceLoadNote } from "./TraceLoadNote";
import type { MapFilterRequest } from "./ProcessMap";
import { caseDurationWithStartSlices, findStartSource, stepTimingSlices, type StartSource, type StepTiming } from "../step-durations";
import { answersLast, answersNote, ownWaits } from "../asked-after";
import { TableExport } from "./TableExport";
import { StepSpanTiming } from "./StepSpanTiming";
import { CasesBehind } from "./MapCaseList";
import { NewerLink } from "./NewerEvents";
import { PathWhy, StepWhy } from "./PathWhy";
import { LookalikeStepsNote, StepRenameAction } from "./StepRenameFields";
import type { LookalikeSteps } from "../step-names";
import { paceWords, sameWords } from "../step-pace";
import { pathWaitReasonSlices, startWaitReasonSlices, stepDurationReasonSlices, type PathWaitReason } from "../path-reasons";

/** Round LM-C30: above this many events the workbook explains the first 3 steps and waits, else 10. */
const WHY_LARGE_LOG = 300_000;
import { withCaseColumnSlices } from "../case-table";
import { caseDurationTableSlices, stepDurationTable, waitTable } from "../stat-tables";
import { stepStaySlices, stepStayTable } from "../step-stays";
import { amountText, openAmount } from "../case-amounts";
import { roughly } from "../amount-text";
import { ageSheets, duePlanSheets, reportAgeSlices } from "../open-ages";
import { ALL_STAND, casesInWholeSlices, keptStateSlices, standingKeptSlices, standingSlices, standingTable, standingTotal, tiedUpSlices, type StepStanding } from "../case-worth";
import { comesNextSlices, listedInWorkbook, nextInSheet, onlyThese, turnsOf, turnsTable, workListSlices, type ComesNext } from "../work-list";
import { useChosenAmount } from "./AmountSelect";
import { StandingCases } from "./StandingCases";
import { OpenAges } from "./OpenAges";
import { PhasesButton, PhaseTimes } from "./Phases";
import { PHASE_FIGURE, phaseSheets, phaseStaySlices, usePhases, type Phase } from "../phases";
import { putPhases } from "../phase-conditions";
import type { CaseCondition } from "../case-conditions";
import { eventsOf } from "../lean-cases";
import { stepShareHeader } from "../waiting-steps";

const count = (n: number) => n.toLocaleString("en-US");
const NO_DURATIONS: readonly CaseDuration[] = [], NO_WAITS: readonly WaitingStep[] = [];

/** Case durations and the steps where cases wait longest, shown on open. */
const percentOf = (part: number, whole: number) => part / whole < 0.01 ? "<1%" : `${Math.round(part / whole * 100)}%`;

export function TimingOverview({ data, onFilter, onFilterCases, logSpan, filtered = false, filters, wholeId, stoppedFiltered, busy, fileBase, onMergeSteps, onShowMonths, onCompareSince, onCompareLate, onDropSteps, onTable, onAgeTable, onPhases, onCondition, onShorter }: {
  data: MineraExport; onFilter?: (request: MapFilterRequest) => void;
  /** Round LM-C44: merge steps written in more than one way, whose times the tables below split. */
  onMergeSteps?: (groups: LookalikeSteps[]) => void;
  /** Round LM-C24: keep or leave out cases by id (the cases cut short or stopping early). */
  onFilterCases?: (ids: string[], keep: boolean, text: string) => void;
  /** The first and last time (ms) of the log as opened. */
  logSpan?: readonly [number, number] | null;
  /** The cases are a filtered part of the log. */
  filtered?: boolean;
  /** The filters in words. */
  filters?: readonly string[];
  /** Names the log as opened, whose cases are kept beside the filtered ones. */
  wholeId?: string;
  /** The filters already keep or leave out the cases that stop early. */
  stoppedFiltered?: boolean;
  busy?: boolean; fileBase?: string;
  /** Round LM-C69: shows the months the cases started in beside each other. */
  onShowMonths?: () => void;
  /** Round LM-C103: shows the cases started from a day on beside those before it. */
  onCompareSince?: (day: string) => void;
  /** Round LM-C71: shows the cases late for a target (by its id) beside those in time. */
  onCompareLate?: (target: string) => void;
  /** Round LM-C211: leave steps out of every case. */
  onDropSteps?: (names: readonly string[]) => void;
  /** Round LM-C236: shows a figure by month on Tables. */
  onTable?: (figure: string) => void;
  /** Round LM-C359: shows the open cases on Tables, by these rows and columns. */
  onAgeTable?: (rows: string, columns: string, show?: "cases" | "total") => void;
  /** Round LM-C376: shows what it would bring if a wait were shorter. */
  onShorter?: (from: string, to: string) => void;
  /** Round LM-C237: the phases were set or changed; they are kept here without it. And keeps the cases a condition is true of. */
  onPhases?: (phases: readonly Phase[], renamed: ReadonlyMap<string, string>) => void;
  onCondition?: (condition: CaseCondition) => void;
}) {
  const load = useTraces(data);
  const traces = loadedTraces(load);
  // Round LM-C8: durations in working hours; LM-C9: the setting is shared with the Process map.
  const [working, setWorking] = useWorkingHours();
  const clock = useMemo(() => dataClock(data, traces), [data, traces]);
  // Round LM-C37: a log of dates says its case-end times as dates ("2013-12-25", not "2013-12-25 00:00 UTC"), its
  // durations in days and its shortest band "same day".
  const dateOnly = useMemo(() => load.status === "ready" && logDateOnly(traces, clock), [load.status, traces, clock]);
  // The schedule in effect (null: calendar time), read on the log's own clock.
  const schedule = useMemo(() => workingSchedule(working, clock), [working, clock]);
  const measure: Measure = schedule?.measure ?? calendarSeconds;
  const shown = (seconds: number) => schedule ? workingDuration(seconds, schedule.dayHours) : dateOnly ? dayDuration(seconds) : longDuration(seconds);
  const startSource = useMemo(() => findStartSource(traces), [traces]);
  // Round LM-C34: worked out after the page shows on a big log (0.24 s on a million events), as on the Event log.
  // Round LM-C70: so is everything read from every case here: Timing held the page still for 1.1 s on 150,000 of them.
  const small = useMemo(() => eventsOf(traces) < SLICED_EVENTS, [traces]);
  const counted = useSliced(() => startSource?.kind === "column" ? caseDurationWithStartSlices(traces, startSource, measure) : caseDurationSlices(traces, measure), [traces, startSource, measure], small);
  const durations = counted ?? NO_DURATIONS;
  const steps = useSliced(() => startSource ? stepTimingSlices(data, traces, startSource, Infinity, measure) : known(null), [data, traces, startSource, measure], small);
  const summary = useMemo(() => summarizeDurations(durations), [durations]);
  // Round LM-C24: the cases the log's time frame cuts short or that stop early make "half the cases finish within" read short; say so here too.
  const activityNames = useMemo(() => data.activities.map((activity) => activity.name), [data.activities]);
  const endings = useSliced(() => load.status === "ready" ? caseEndingSlices(traces, activityNames, logSpan, schedule?.measure) : known(null), [load.status, traces, activityNames, logSpan, schedule], small);
  // Round LM-C212: the steps that only ask the customer once a case is done: the tables below are about the waits before that.
  const asked = endings?.asked?.asked;
  // Round LM-C58: a log whose steps are moments (status changes) has no step durations: how long cases stay at each
  // step until their next one stands in for them (the time in status).
  const stays = useSliced(() => !startSource && endings ? stepStaySlices(activityNames, traces, measure, Infinity, asked) : known(null), [startSource, endings, activityNames, asked, traces, measure], small);
  const [allStays, setAllStays] = useState(false);
  const manyRounds = useManyRounds(traces, activityNames, shownLogName(data.dataset), small);
  // Round LM-C68: the times cases should keep, shared with Compare and the report. Round LM-C69: several of them, and
  // since when cases take longer or shorter, both read as Compare reads them.
  const [targetSettings, setTargets] = useCaseTargets(shownLogName(data.dataset));
  const targets = useMemo(() => caseTargets(targetSettings, schedule), [targetSettings, schedule]);
  const cases = useSliced(() => load.status === "ready" ? logCasesSlices(traces, activityNames, logSpan?.[1] ?? null) : known(null), [load.status, traces, activityNames, logSpan?.[1]], small);
  const whole = filtered ? wholeFlatCases(wholeId) : null;
  const inWhole = useSliced(() => cases ? casesInWholeSlices(whole, cases) : known(null), [cases, whole], small && smallBeside(whole));
  const results = useSliced(() => inWhole ? targetsOfLogSlices(inWhole, targets, measure) : known(null), [inWhole, targets, measure], small);
  // Round LM-C71: what the late cases have in common, and by how much they miss their date.
  const late = useSliced(function* () {
    if (!cases || !results) return null;
    const found: { why: LateWhy | null; bands: LateBand[] }[] = [];
    for (const result of results) found.push({ why: yield* lateWhySlices(cases.table, result, measure), bands: lateBands(result, cases.table) });
    return found;
  }, [cases, results, measure], small);
  // Round LM-C95: where the unfinished cases are and what they are worth, and how much waits where on an average day.
  const amount = useChosenAmount(cases?.table.amounts);
  // Round LM-C361: what is left to pay of the open invoices, where the list says it beside the whole sum.
  const owed = useMemo(() => openAmount(cases?.table.amounts, amount), [cases, amount]);
  const standing = useSliced(() => !cases ? known(null) : whole ? standingKeptSlices(whole, cases, measure, owed) : standingSlices(cases.table, cases.running, cases.end, measure, owed), [cases, whole, measure, owed?.values], small && smallBeside(whole));
  const open = useMemo(() => standing?.length ? standing.flatMap((row) => row.cases).sort((a, b) => a - b) : null, [standing]);
  // Round LM-C254: what comes next for them, and whose turn it is.
  const comesNext = useSliced<ComesNext | null>(() => cases && standing?.length ? comesNextSlices(standing, cases.table, whole) : known(null), [standing, cases, whole], small && smallBeside(whole));
  // Round LM-C252: "half the cases finish within 7.3 hours" was said of 53 invoices none of which goes on.
  const unfinished = (filtered || endings?.open?.end?.listed === true) && standing !== null && standingTotal(standing).cases >= ALL_STAND * data.trace_count;
  // Round LM-C278: nor of policies that last until they are cancelled.
  const last = casesLast(endings), soFar = unfinished || last;
  const tied = useSliced(() => cases ? tiedUpSlices(cases.table, amount, cases) : known(null), [cases, amount?.values], small);
  const tiedHead = tied && amount && <th title={`On an average day of the log, cases worth this much (${amount.label}) wait here: each case's own for as long as it waits`}>Tied up</th>;
  const tiedColumn = tied && amount ? { label: amount.label, tied } : undefined;
  // Round LM-C236: the phases the steps were put into, and how long cases are in each.
  const logName = shownLogName(data.dataset), phases = usePhases(logName), eventColumns = useMemo(() => (data.event_attributes ?? []).map(({ key }) => key), [data.event_attributes]);
  const phaseStays = useSliced(() => cases && phases.length ? phaseStaySlices(cases.table, cases.running, cases.end, phases, measure) : known(null), [cases, phases, measure], small);
  const phasesButton = <PhasesButton phases={phases} cases={cases} traces={traces} columns={eventColumns} onChange={onPhases ?? ((next, renamed) => putPhases(logName, next, renamed))} />;
  const periods = useSliced(() => cases ? periodOverviewSlices(cases, clock, measure) : known(null), [cases, clock, measure], small);
  // Round LM-C102: and which part of them does so alone, where the log as a whole says nothing or blames everyone.
  // Round LM-C103: and what the cases do, or how many keep their target, that was not so before.
  // Round LM-C115: and since when more of them go through without staff, by the same names and marks as on Resources.
  const [marks] = useSystemMarks(shownLogName(data.dataset)), { systems, outsiders } = useMemo(() => { const all = (data.resources?.resources ?? []).map((resource) => resource.name); return { systems: systemsAmong(all, marks), outsiders: outsideAmong(all, marks) }; }, [data.resources, marks]);
  const alone = function* (cases: LogCases) { return systems.length || marks[""] ? yield* aloneChangeSlices(yield* systemWorkSlices(cases, systems, marks[""] === true, clock, measure, outsiders), cases, clock, measure) : null; };
  const who = useWhoElse(data), wanted = { traces, activities: activityNames, logSpan, measure: schedule?.measure, who };
  useAskAhead(load.status === "ready", wanted);
  const allChanges = useSliced(function* () { return cases && periods && results && endings ? yield* logChangeSlices(traces, cases, yield* attributeBreakdownSlices(traces, { measure: schedule?.measure }), clock, measure, results, endings.open?.start?.ids, amount, periods, yield* alone(cases), wanted) : null; }, [cases, periods, results, endings, traces, clock, schedule, measure, amount?.values, systems, outsiders, marks], small);
  // Round LM-C292: but for what the filters themselves bring about.
  const changes = useMemo(() => allChanges && filters?.length ? withoutConditionChanges(allChanges, filters) : allChanges, [allChanges, filters]);
  const spans = useSliced(() => cases ? stepSpansSlices(cases.table, measure) : known(null), [cases, measure], small);
  // Round LM-C335: and how long tasks lie that are handed out beside others.
  const lying = useSliced(() => cases ? leftLyingSlices(cases.table, measure) : known(null), [cases, measure], small), lies = lying ? [leftLyingSentence(lying, activityNames, shown), whoseLyingSentence(lying, activityNames, shown)].filter((said) => said !== null) : [];
  // Round LM-C118: and what comes of the cases that waited long.
  const lateOutcomes = useSliced(() => cases ? longWaitSlices(wanted, cases, clock, schedule?.dayHours ?? null) : known(null), [cases, clock, measure, schedule], small);
  // Round LM-C157: and where it is the cases in front of them they wait for. Those the filters leave out wait as well, and nobody knows of them here.
  const queues = useSliced(() => cases && !filtered ? queueWaitSlices(cases, clock, measure, schedule?.dayHours ?? null, wanted) : known(null), [cases, filtered, clock, measure, schedule], small);
  // Round LM-C158: and where more come than get done.
  const standstills = useSliced(() => !cases ? known(null) : !filtered ? standstillSlices(cases, clock, measure) : whole ? standstillsKeptSlices(whole, cases.table, clock, measure) : known(null), [cases, filtered, whole, clock, measure], small && smallBeside(whole));
  const onPlan = useSliced(function* () { return cases ? (yield* onPlanSlices(cases.table, yield* casePeriodSlices(cases.table, clock, measure, cases.later), yield* clockPlanSlices(traces, cases.table))).filter((item) => !(filtered && onlyLate(item))) : null; }, [cases, traces, filtered, clock, measure], small);
  // Round LM-C273: and the cases whose day has passed without what was due.
  const overdue = useSliced(function* () { if (!inWhole || !results || !onPlan) return null; const own = yield* ownDateSlices(inWhole, targetSettings, measure), dues = [...own ? [own.result] : [], ...results]; return yield* overdueSlices(inWhole, dues, onPlan.filter(({ label }) => !dues.some(({ target }) => target.due?.label === label)), dues.length || onPlan.length ? yield* calledOffSlices(traces, yield* attributeBreakdownSlices(traces, { measure: schedule?.measure })) : null); }, [inWhole, results, onPlan, measure], small);
  // Round LM-C274: the cases of a kind still at a step the others go on from, and the steps on a few set days; what only follows from either is no change.
  const heldUp = useSliced(() => !inWhole || !endings || endings.stopped?.along || mostStop(endings.stopped) ? known(null) : heldUpSlices(inWhole, measure), [inWhole, endings, measure], small);
  const setDays = useSliced(() => cases && !noProcess(traces) ? setDaySlices(cases.table, clock, measure) : known([]), [cases, traces, clock, measure], small);
  const changed = useMemo(() => { if (!setDays) return { periods: null, changes: null }; const own = withoutSetDays(periods, changes, setDays); const lasting = withoutHeldUp(own.changes, heldUp ?? []);
    // Round RC: until it is known whether nobody did a step then, nothing is said of months in which cases waited for it.
    return { ...own, changes: lasting?.spells?.length && !standstills && !(filtered && !whole) ? { ...lasting, spells: undefined } : withoutStandstillSpells(lasting, standstills ?? undefined) }; }, [periods, changes, setDays, heldUp, standstills, filtered, whole]);
  // Round LM-C282: and the steps that wait for the day a case names.
  const itsDays = useSliced(() => cases && !noProcess(traces) ? itsDaySlices(cases.table, clock, measure) : known([]), [cases, traces, clock, measure], small);
  // Round LM-C262: and the steps that came in while the log went on.
  const begun = useSliced(function* () { return cases && changes && !filtered ? newStepsBesides(yield* newStepSlices(cases), changes) : null; }, [cases, changes, filtered], small);
  const growing = useSliced(() => cases && !filtered ? growingWaitSlices(cases, clock, measure, schedule?.dayHours ?? null, wanted) : known(null), [cases, filtered, clock, measure, schedule], small);
  // Round LM-C127: and at which hours and on which weekdays.
  const weekTimes = useSliced(() => cases ? weekToldSlices(wanted, cases, clock, schedule?.dayHours ?? null) : known(null), [cases, clock, measure, schedule], small);
  const firstStep = data.activities.find((activity) => activity.start_count >= 0.95 * data.trace_count)?.name ?? null;
  const spanTarget = (from: string, to: string, limit?: TimeLimit) => { const next = withSpanTarget(targetSettings, from, to, limit); return next === targetSettings ? undefined : () => setTargets(next); };
  // A bound to edit in the Filters, where it finds the same cases: a time that differs by a column, and a case that waits on past its time, go by id, as do cases that take exactly the target (they keep it).
  const keepLate = (target: CaseTarget, late: readonly number[]) => {
    const result = results!.find((item) => item.target === target)!;
    const bound = target.seconds !== null && !target.by && late.length === result.took.reduce((sum, seconds) => sum + (seconds >= target.seconds! - 1 ? 1 : 0), 0) && !(target.span && late.some((index) => cases!.running[index]));
    if (bound && onFilter) onFilter(target.span ? { kind: "stepSpan", from: target.span[0], to: target.span[1], min: target.seconds!, working: Boolean(schedule) } : { kind: "duration", min: target.seconds!, working: Boolean(schedule) });
    else onFilterCases?.(late.map((index) => cases!.table.ids[index]), true, targetCasesWords(target, false));
  };
  const buckets = useMemo(() => schedule ? workingBuckets(durations, schedule.dayHours) : durationBuckets(durations, dateOnly), [durations, schedule, dateOnly]);
  // Round LM-C166: of a log people drop out of on the way, how long those take that get to its end.
  const reached = useMemo(() => stoppedFiltered ? null : reachedEnd(durations, buckets, endings), [stoppedFiltered, durations, buckets, endings]), told = reached?.summary ?? summary;
  const slowest = useMemo(() => slowestCases(durations), [durations]);
  // Round QQ: and what made the slowest tenth of them slow.
  const slowWhere = useSliced(function* () { return !cases || !endings || noProcess(traces) || casesLast(endings) || endings.stopped?.along ? null : yield* slowCaseSlices(cases, (yield* caseSpanSlices(cases.table, measure)).seconds, measure); }, [cases, endings, traces, measure], small);
  // Round QR: and which kind of cases it was, for each reason.
  const slowShared = useSliced(function* () { return cases && slowWhere ? yield* slowSharedSlices(cases, slowWhere, yield* casePeriodSlices(cases.table, clock, measure, cases.later)) : null; }, [cases, slowWhere, clock, measure], small);
  const caseWaits = useSliced(() => schedule && !startSource ? traceWaitSlices(data, traces, measure, Infinity) : known(null), [data, traces, startSource, schedule, measure], small);
  const serverWaits = useMemo(() => waitingSteps(data, Infinity), [data]);
  const everyWait: readonly WaitingStep[] = startSource ? steps?.waits ?? NO_WAITS : schedule ? caseWaits ?? NO_WAITS : serverWaits;
  const { waits, answers } = useMemo(() => ownWaits(everyWait, asked, 8), [everyWait, asked]);
  const peak = Math.max(1, ...buckets.map(b => b.count));
  // Round LM-C26: what a wait depends on, as a click on the path tells on the Process map. Round LM-C27: also with
  // step starts (the waits then run from one step's end to the next one's start), and for a step's own duration.
  const [why, setWhy] = useState<string | null>(null);
  // Round LM-C44: the step whose row shows "Rename or merge" (a step's name from here, as from its card on the map).
  const [renaming, setRenaming] = useState<string | null>(null);
  const canWhy = load.status === "ready" && traces.length > 0;
  // Round LM-C98: the cases behind a row, the longest first; `why` holds which row shows them.
  const casesButton = (key: string, name: string) => { const own = `cases\u0000${key}`, shows = why === own; return <button type="button" className="btn-ghost timing-why-toggle" aria-expanded={shows} aria-label={`${shows ? "Hide" : "Show"} the cases of ${name}`} onClick={() => setWhy(shows ? null : own)}>{shows ? "Hide" : "Cases"}</button>; };
  const casesRow = (key: string, across: number, from: string | null, to: string) => why === `cases\u0000${key}` && <tr className="timing-why-row"><td colSpan={across}><div className="map-cases"><CasesBehind cases={{ data }} source={from === null ? null : activityNames.indexOf(from)} target={activityNames.indexOf(to)}
    name={from === null ? `“${to}”` : `${from} → ${to}`} place="on Timing" count={null} format={shown} measure={schedule?.measure} starts={steps?.source} /></div></td></tr>;
  const columns = canWhy ? 6 : 5;
  // Round LM-C92: a step's time on hold, where its pauses were read with it.
  const held = steps?.durations.slice(0, 8).some((step) => step.held) ?? false;
  // Round LM-C10: keep a band's cases, measured as these bands measure them.
  // Round LM-C42: with a start column too, as the app has the filter count from each case's first step start since
  // LM-C41 (LM-C39 kept the band's cases by id: 50,000 ids sent for a band of 100,000 orders, and no bounds to edit).
  const bandFilter = onFilter && ((b: DurationBucket) => onFilter({ kind: "duration", min: b.from > 0 ? b.from : undefined, max: Number.isFinite(b.to) ? b.to : undefined, working: Boolean(schedule) }));
  // Round LM-C13: the whole of it to a workbook (every case, every step, every wait), not only the first eight rows.
  const allWaitSlices = () => steps ? stepTimingSlices(data, traces, steps.source, Infinity, measure) : schedule ? traceWaitSlices(data, traces, measure, Infinity) : known(waitingSteps(data, Infinity));
  const allWaits = () => { const found = wholly<StepTiming | WaitingStep[]>(allWaitSlices()); return answersLast<WaitingStep>(Array.isArray(found) ? found : found.waits, asked); };
  // Round LM-C30: the workbook's step and wait sheets say what their first rows depend on, as Why? does here.
  const whyRows = eventsOf(traces) > WHY_LARGE_LOG ? 3 : 10;
  // As Why? says it: the row names the step or path, so a value is said without it.
  const whyText = (reasons: PathWaitReason[]) => reasons.length
    ? reasons.map((reason) => `${reason.kind === "step" ? reason.label.replace(/^after/u, "After") : reason.short}${reason.also?.length ? ` (also ${reason.also.join(", ")})` : ""}: typically ${shown(reason.median)} (${count(reason.times)} times), otherwise ${shown(reason.othersMedian)}${reason.same ? sameWords(reason.same) : ""}${reason.pace ? `, about ${paceWords(reason.pace, shown, true)}` : ""}`).join("; ")
    : "nothing stands out";
  // Round MM: in slices: on 150,000 cases the page answered nothing for 2 s after the click.
  const timingTables = function* (): Slices<SheetTable[]> {
    const calendar = schedule ? yield* startSource?.kind === "column" ? caseDurationWithStartSlices(traces, startSource, calendarSeconds) : caseDurationSlices(traces, calendarSeconds) : null;
    const found: StepTiming | WaitingStep[] = yield* allWaitSlices();
    const allSteps = !Array.isArray(found) && steps?.durations.length ? found.durations : [], waitRows = answersLast<WaitingStep>(Array.isArray(found) ? found : found.waits, asked);
    const index = (name: string) => activityNames.indexOf(name);
    const stepTexts: string[] = [], waitTexts: string[] = [];
    if (canWhy && steps) for (const { activity } of allSteps.slice(0, whyRows)) stepTexts.push(whyText(yield* stepDurationReasonSlices(traces, activityNames, index(activity), steps.source, schedule?.measure)));
    if (canWhy) for (const wait of waitRows.slice(0, whyRows)) {
      const from = index(wait.from), to = index(wait.to);
      waitTexts.push(from < 0 || to < 0 ? "" : whyText(yield* steps ? startWaitReasonSlices(traces, activityNames, from, to, steps.source, schedule?.measure) : pathWaitReasonSlices(traces, activityNames, from, to, schedule?.measure)));
    }
    const stepWhy = canWhy && steps ? { rows: stepTexts.length, text: (at: number) => stepTexts[at] } : undefined;
    const waitWhy = canWhy ? { rows: waitTexts.length, text: (at: number) => waitTexts[at] } : undefined;
    const states = whole && cases ? yield* keptStateSlices(whole, cases) : null;
    const ends = yield* caseEndWordSlices(traces, activityNames, endings ?? (load.status === "ready" ? yield* caseEndingSlices(traces, activityNames, logSpan, schedule?.measure) : null), states && { ids: cases!.table.ids, states });
    return [
      yield* withCaseColumnSlices(yield* caseDurationTableSlices(traces, durations, calendar, ends, startSource, cases && results ? targetColumns(cases.table.ids, results) : undefined), traces, { activities: data.activities.map(({ name }) => name), clock, startSource }),
      ...(allSteps.length ? [stepDurationTable(allSteps, Boolean(schedule), stepWhy)] : []),
      ...(stays?.length ? [stepStayTable(stays, Boolean(schedule), tiedColumn)] : []),
      ...(phaseStays && cases ? phaseSheets(phaseStays, cases.table.ids, phases, Boolean(schedule)) : []),
      waitTable(waitRows, Boolean(schedule), waitWhy, tiedColumn),
      ...(slowWhere && cases ? [slowCaseTable(slowWhere, cases.table, (yield* caseSpanSlices(cases.table, measure)).seconds, Boolean(schedule))] : []),
      ...(spans?.length ? [stepSpansTable(spans, activityNames, Boolean(schedule))] : []),
      ...(lying ? [leftLyingTable(lying, activityNames, Boolean(schedule))] : []),
      ...(lateOutcomes?.length ? [lateOutcomeTable(lateOutcomes, activityNames)] : []),
      ...(standstills?.length ? [standstillTable(standstills, activityNames, Boolean(schedule))] : []),
      ...(onPlan?.length ? [onPlanTable(onPlan, activityNames)] : []),
      ...(begun?.length ? [newStepTable(begun, activityNames)] : []),
      ...(growing?.length ? [growingTable(growing, activityNames, Boolean(schedule))] : []),
      ...(queues?.length ? [queueTable(queues, activityNames, Boolean(schedule))] : []),
      ...(weekTimes?.length ? [weekTable(weekTimes, activityNames, shown, Boolean(schedule))] : []),
      ...(cases && weekUnits(cases.table, clock).length === 2 ? [yield* weekCountTableSlices(cases.table, clock)] : []),
      ...(standing?.length && cases ? [...standingSheets(standing, yield* comesNextSlices(standing, cases.table, whole)), ...(yield* agesSheets()), ...(listedInWorkbook(standing) ? yield* workList(standing) : [])] : []),
      ...(changed.changes ? changeTables(changed.periods, changed.changes, activityNames, shown, Boolean(schedule)) : []),
    ];
  };
  const standingSheets = (rows: readonly StepStanding[], next: ComesNext): SheetTable[] => { const turns = turnsOf(rows, next, owed), label = owed?.label ?? null, working = Boolean(schedule); return [standingTable(rows, label, working, nextInSheet(next)), ...(turns.length ? [turnsTable(turns, next, label, working)] : [])]; };
  const agesSheets = function* (): Slices<SheetTable[]> {
    const adds = owed && !owed.difference ? owed : null, ages = cases && open ? yield* reportAgeSlices(cases, traces, open, adds, undefined, clock) : null;
    return ages ? [...ageSheets(ages, adds?.label ?? null), ...(yield* duePlanSheets(ages, cases!, traces, open!, adds, clock))] : [];
  };
  // Round LM-C253: unfinished cases, a row each, for whoever sees to them.
  const workList = function* (rows: readonly StepStanding[]): Slices<SheetTable[]> {
    return cases ? [yield* workListSlices(rows, traces, cases.table, whole, { activities: activityNames, clock, startSource, working: Boolean(schedule), amount: owed })] : [];
  };
  const workingControl = <WorkingHoursControl working={working} setWorking={setWorking} schedule={schedule} clock={clock} />;
  if (data.performance && data.performance.timed_traces === 0)
    return <section className="panel timing-overview"><div className="panel-head"><h2>How long cases take</h2></div><p className="model-empty">This log has no readable timestamps, so there are no durations to show.</p></section>;
  return <section className="panel timing-overview" aria-label="How long cases take">
    <div className="panel-head"><h2>How long cases take</h2><span className="panel-meta">{startSource?.kind === "column" ? "first start to last end of each case" : "first to last event of each case"}{schedule ? ", in working hours" : ""}</span>{fileBase !== undefined && summary && <TableExport copy={false} file={`${fileBase} - timing`} label={`every case (its duration, last step and how it ends)${steps ? ", every step" : ""} and every wait${changes && anyChange(periods, changes) ? ", what changed" : ""}${schedule ? " (in working hours, beside the calendar)" : ""}`} tables={timingTables} />}</div>
    <div className="view-settings">
      {workingControl}
      {summary && <TargetControl settings={targetSettings} onChange={setTargets} working={schedule !== null} steps={data.activities} columns={cases?.table.columns} table={cases?.table} />}
      {summary && !phases.length && phasesButton}
    </div>
    {!summary && <TraceLoadNote load={load} />}
    {!counted && <p className="empty-note" role="status">Counting the {count(traces.length)} cases…</p>}
    {summary && told && <>
      <div className="timing-figures">
        <div><strong title={`${Math.round(told.median)} s`}>{shown(told.median)}</strong><span className="timing-caption">{reached ? reached.name === null ? "half are over within" : `half get to “${reached.name}” within` : soFar ? "half have taken this or less so far" : "half the cases finish within"}</span></div>
        <div><strong title={`${Math.round(told.p90)} s`}>{shown(told.p90)}</strong><span className="timing-caption">nine in ten {reached ? "of them within" : soFar ? "this or less" : "finish within"}</span></div>
        <div><strong title={`${Math.round(told.mean)} s`}>{shown(told.mean)}</strong><span className="timing-caption">average</span></div>
        <div><strong title={`${Math.round(told.max)} s`}>{shown(told.max)}</strong><span className="timing-caption">longest case</span></div>
      </div>
      {unfinished && <p className="query-intro">These cases are not finished: the times run up to the last step each has come to. Where they are now and for how long stands below.</p>}
      {last && !unfinished && <p className="query-intro">Cases of this log last until something ends them, and most still go on when it stops: the times say how long ago they began, not how long cases take.{endings!.open!.othersMedian !== null && endings!.open!.ids.length < traces.length ? <> Those that are over typically took <strong>{shown(endings!.open!.othersMedian!)}</strong>.</> : null}</p>}
      {reached && <p className="query-intro">{spoken(leaversNote(reached, summary.median, shown))}</p>}
      <div className={reached ? "timing-buckets timing-buckets-left" : "timing-buckets"} role="list" aria-label="Cases by duration">{(reached?.buckets ?? buckets).map(b => <div role="listitem" key={b.label} className="timing-bucket"><span className="timing-bucket-label">{b.label}</span><span className="timing-bucket-bar" title={b.left ? `${count(b.left)} of them ${reached?.name === null ? "have no end yet" : "leave off on the way"}` : undefined}><i style={{ width: `${Math.max(b.count ? 1.5 : 0, (b.count / peak) * 100)}%` }}>{b.left ? <u style={{ width: `${100 * b.left / b.count}%` }} /> : null}</i></span><span className="timing-bucket-count">{count(b.count)}</span>{bandFilter && b.count > 0 && <button type="button" className="btn-ghost timing-bucket-keep" disabled={busy} title={`Filter the log to the cases lasting ${b.label}${schedule ? " (working time)" : ""}, the bounds included`} aria-label={`Keep the cases lasting ${b.label}`} onClick={() => bandFilter(b)}>Keep</button>}</div>)}</div>
      {/* Round LM-C211: what the figures count stands beside them, not below the hours of the week. */}
      {told.instant > 0 && <p className="query-intro">{count(told.instant)} of {count(told.count)} cases {told.instant === 1 ? "has all its" : "have all their"} events {dateOnly ? "on the same day (duration 0: the log records dates, not times of day)" : "at the same moment (duration 0)"}{told.instant === 1 ? "." : ", often cases with a single event."}</p>}
      {endings && manyRounds === false && <CaseEndNotes fileBase={fileBase} endings={endings} toDoTold={reached?.name === null} stoppedFiltered={stoppedFiltered} timeText={(time) => sentenceTime(clock, time, dateOnly)} busy={busy} onFilter={onFilterCases} onDropSteps={onDropSteps}
        duration={(seconds) => seconds === null ? "–" : shown(seconds)} />}
      {results && <TargetResults results={results} columns={cases?.table.columns} duration={shown} busy={busy} onKeepLate={onFilterCases ? keepLate : undefined}
        onKeepThose={onFilterCases && ((result, those) => onFilterCases(lateCasesAt(those, cases!.table, result).map((index) => cases!.table.ids[index]), true, `${targetCasesWords(result.target, false)}, ${those.words}`))}
        late={late} onCompareLate={onCompareLate && ((target) => onCompareLate(target.id))} onKeepBand={onFilterCases && ((target, band) => onFilterCases(band.cases.map((index) => cases!.table.ids[index]), true, `cases ${target.due!.step ? `with “${target.due!.step}” ` : ""}${band.label}${band.label === "on the day" ? " of" : " for"} their ${target.due!.label}`))} />}
      {results && targets.length > 0 && <p className="filters-hint">Is there a later export? <NewerLink>Hold its cases to {targets.length === 1 ? "this target" : "these targets"}</NewerLink>.</p>}
      {cases && phaseStays && <PhaseTimes phases={phases} stays={phaseStays} cases={cases} duration={shown} working={Boolean(schedule)} busy={busy} fileBase={fileBase} onFilterCases={onFilterCases} onCondition={onCondition} onTable={onTable && ((phase) => onTable(PHASE_FIGURE + phase))} button={phasesButton} />}
      {cases && <WhatChanged periods={changed.periods} changes={changed.changes} names={activityNames} ids={cases.table.ids} duration={shown} busy={busy} onFilterCases={onFilterCases} onShowMonths={onShowMonths} onCompareSince={onCompareSince} />}
      {/* Round LM-C381: not of a date the cases are held to just above: 207 are late there and 205 were here. */}
      {cases && onPlan && <OnPlanTimes items={results ? onPlan.filter(({ label }) => !results.some(({ target }) => target.due?.label === label)) : onPlan} cases={cases} names={activityNames} busy={busy} onFilterCases={onFilterCases} />}
      {cases && overdue && <OverdueCases items={overdue} cases={cases} busy={busy} onFilterCases={onFilterCases} fileBase={fileBase} list={standing ? (places) => workList(onlyThese(standing, places)) : undefined} />}
      {cases && heldUp && <HeldUpCases items={heldUpBeside(heldUp, standstills ?? [])} cases={cases} names={activityNames} duration={shown} busy={busy} onFilterCases={onFilterCases} fileBase={fileBase} list={standing ? (places) => workList(onlyThese(standing, places)) : undefined} />}
      {setDays && weekTimes && <SetDaySteps items={setDays.filter(({ step }) => !weekTimes.some((item) => item.kind === "days" && !item.by && !item.where && item.step === step))} names={activityNames} duration={shown} />}
      {itsDays && <ItsDaySteps items={itsDays} names={activityNames} duration={shown} />}
      {cases && standstills && <Standstills items={standstills} cases={cases} names={activityNames} clock={clock} duration={shown} busy={busy} onFilterCases={onFilterCases} fileBase={fileBase} list={standing ? (places) => workList(onlyThese(standing, places)) : undefined} />}
      {cases && begun && <NewSteps items={begun} cases={cases} names={activityNames} clock={clock} busy={busy} onFilterCases={onFilterCases} />}
      {cases && growing && <GrowingWaits items={growing} cases={cases} names={activityNames} clock={clock} duration={shown} busy={busy} onFilterCases={onFilterCases} />}
      {cases && queues && <QueueWaits items={queues} cases={cases} names={activityNames} clock={clock} duration={shown} small={small} busy={busy} onFilterCases={onFilterCases} />}
      {cases && lateOutcomes && <LateOutcomes items={lateOutcomes} names={activityNames} ids={cases.table.ids} first={firstStep} busy={busy} onFilterCases={onFilterCases} onTarget={spanTarget} />}
      {cases && weekTimes && <WeekTimes items={weekTimes} cases={cases} names={activityNames} clock={clock} duration={shown} measure={measure} working={schedule !== null} small={small} busy={busy} onFilterCases={onFilterCases} />}
    </>}
    {summary && load.status === "ready" && <StepSpanTiming traces={traces} activities={activityNames} measure={schedule?.measure} working={Boolean(schedule)} dayHours={schedule?.dayHours} dateOnly={dateOnly}
      shown={shown} onFilter={onFilter} busy={busy} onTarget={spanTarget} spans={spans} fileBase={fileBase} />}
    {lying && <>
      <h3>{LYING_PART}</h3>
      <p className="query-intro">{lyingIntro(lying)}{schedule ? " In working hours." : ""}</p>
      {lies.map((said, line) => <p key={line}>{said.map((run, index) => typeof run === "string" ? run : <strong key={index}>{run.b}</strong>)}</p>)}
      <CardRows><table className="activity-table timing-lying"><thead><tr><th>Step</th><th>Times</th><th>Typical</th><th>Average</th><th>Nine in ten within</th><th>Share of all time lain</th></tr></thead>
        <tbody>{lying.steps.slice(0, 8).map((step) => <tr key={step.step}><td>{activityNames[step.step]}</td><td>{count(step.times)}</td><td title={`${Math.round(step.median)} s`}>{shown(step.median)}</td><td title={`${Math.round(step.mean)} s`}>{shown(step.mean)}</td><td title={`${Math.round(step.p90)} s`}>{shown(step.p90)}</td><td>{Math.round(step.share * 100)}%</td></tr>)}</tbody></table></CardRows>
    </>}
    {standing && cases && <StandingCases last={last} rows={standing} cases={cases} amounts={cases.table.amounts} amount={owed} inProgress={owed === amount ? tied?.all ?? null : null} duration={shown} working={Boolean(schedule)}
      endText={sentenceTime(clock, cases.end, dateOnly)} onFilterCases={onFilterCases} busy={busy} fileBase={fileBase} list={workList} next={comesNext} />}
    {open && cases && <OpenAges open={open} cases={cases} traces={traces} clock={clock} amount={owed} begunBefore={endings?.open?.start?.ids} small={small} busy={busy} fileBase={fileBase} onFilterCases={onFilterCases} onTable={onAgeTable} />}
    {onMergeSteps && <LookalikeStepsNote activities={data.activities} onMerge={onMergeSteps} busy={busy} where="The tables below" />}
    {steps && steps.durations.length > 0 && <>
      <h3>How long each step takes</h3>
      <p className="query-intro">From the start of a step to its end ({startText(steps.source)}), ranked by the time all cases together spend on it. {busyText(steps.busyShare, steps.heldShare)}</p>
      <CardRows><table className="activity-table timing-step-durations"><thead><tr><th>Step</th><th>Times</th><th>Typical</th><th>Average</th><th>{stepShareHeader(steps.durations)}</th>{held && <th title="How much of the time between start and end the step was suspended">On hold</th>}{canWhy && <th><span className="visually-hidden">What it depends on</span></th>}</tr></thead>
        <tbody>{steps.durations.slice(0, 8).map(d => { const key = `step\u0000${d.activity}`; return <Fragment key={key}>
          <tr><td>{d.activity}{onFilter && <button type="button" className="btn-ghost timing-rename-toggle" disabled={busy} aria-expanded={renaming === d.activity} aria-label={`Rename or merge “${d.activity}”`}
            title="Give the step another name, or another step's name to merge the two (every view and download then uses it)" onClick={() => setRenaming(renaming === d.activity ? null : d.activity)}>Rename…</button>}</td><td>{count(d.count)}</td><td title={`${Math.round(d.median)} s`}>{shown(d.median)}</td><td title={`${Math.round(d.mean)} s`}>{shown(d.mean)}</td><td>{Math.round(d.share * 100)}%</td>
            {held && <td title={d.held ? `${shown(d.held / d.count)} on average` : undefined}>{d.held ? percentOf(d.held, d.total) : "–"}</td>}
            {canWhy && <td><button type="button" className="btn-ghost timing-why-toggle" aria-expanded={why === key} aria-label={why === key ? `Hide why “${d.activity}” takes long` : `Why “${d.activity}” takes long`} onClick={() => setWhy(why === key ? null : key)}>{why === key ? "Hide" : "Why?"}</button>{casesButton(key, `“${d.activity}”`)}</td>}</tr>
          {casesRow(key, held ? 7 : 6, null, d.activity)}
          {onFilter && renaming === d.activity && <tr className="timing-rename-row"><td colSpan={columns + (held ? 1 : 0)}><StepRenameAction key={d.activity} name={d.activity} names={activityNames} busy={busy} startOpen
            onCancel={() => setRenaming(null)} onRename={(to) => { setRenaming(null); onFilter({ kind: "rename", name: d.activity, to }); }} /></td></tr>}
          {canWhy && why === key && <tr className="timing-why-row"><td colSpan={held ? 7 : 6}><StepWhy cases={{ data, logSpan }} step={d.activity} format={shown} measure={schedule?.measure} onFilter={onFilter} busy={busy}
            emptyText={`Nothing stands out: “${d.activity}” takes about as long whichever steps came before, whoever does it and whatever values the cases carry.`} /></td></tr>}
        </Fragment>; })}</tbody></table></CardRows>
    </>}
    {stays && stays.length > 0 && <>
      <h3>How long cases stay at each step</h3>
      <p className="query-intro">The log records each step as a moment, so this is the time from reaching a step to the case's next step (the time in status), ranked by the time all cases together stay there{schedule ? ", in working hours" : ""}. A case's last step has no next one and is counted apart.</p>
      <CardRows><table className="activity-table timing-step-stays"><thead><tr><th>Step</th><th>Times</th><th>Typical</th><th>Average</th><th>Longest</th><th>Share of the time</th>{tiedHead}{stays.some((stay) => stay.last > 0) && <th title="Cases whose last step it is (still there, or the case ended there)">Last step of</th>}<th><span className="visually-hidden">Its cases</span></th></tr></thead>
        <tbody>{(allStays ? stays : stays.slice(0, 8)).map((stay) => { const key = `stay\u0000${stay.activity}`; return <Fragment key={stay.activity}><tr><td>{stay.activity}</td><td>{count(stay.count)}</td><td title={`${Math.round(stay.median)} s`}>{shown(stay.median)}</td><td title={`${Math.round(stay.mean)} s`}>{shown(stay.mean)}</td>
          <td title={`${Math.round(stay.max)} s`}>{shown(stay.max)}</td><td>{Math.round(stay.share * 100)}%</td>{tiedHead && <td>{amountText(roughly(tied!.steps.get(stay.activity) ?? 0))}</td>}{stays.some((other) => other.last > 0) && <td>{stay.last ? `${count(stay.last)} ${stay.last === 1 ? "case" : "cases"}${stay.soFar === undefined ? "" : `, there for ${shown(stay.soFar)} when last seen`}` : "–"}</td>}<td>{casesButton(key, `“${stay.activity}”`)}</td></tr>
          {casesRow(key, 8 + (tiedHead ? 1 : 0), null, stay.activity)}</Fragment>; })}</tbody></table></CardRows>
      {stays.length > 8 && <button type="button" className="link-button" onClick={() => setAllStays(!allStays)}>{allStays ? "Show the first 8" : `Show all ${count(stays.length)} steps`}</button>}
    </>}
    {waits.length > 0 && <>
      <div className="timing-table-head"><h3>Where cases wait longest</h3>{fileBase !== undefined && <TableExport excel={false} file={`${fileBase} - waits`} label="every wait between two steps" tables={() => [waitTable(allWaits(), Boolean(schedule), undefined, tiedColumn)]} />}</div>
      <p className="query-intro">{steps ? "Steps that follow each other, ranked by the time all cases together spend from the end of one to the start of the next." : "Steps that follow each other directly, ranked by the time all cases together spend between them."}{answers.length > 0 && ` ${answersNote(answers, shown)}`}</p>
      <CardRows lead={2}><table className="activity-table timing-waits"><thead><tr><th>From</th><th>To</th><th>Times</th><th>Typical wait</th><th>Average wait</th><th>Share of all waiting</th>{tiedHead}{canWhy && <th><span className="visually-hidden">What it depends on</span></th>}</tr></thead>
        <tbody>{waits.map(w => { const key = `${w.from}\u0000${w.to}`; return <Fragment key={key}>
          <tr><td>{w.from}</td><td>{w.to}</td><td>{count(w.count)}</td><td title={`${Math.round(w.median)} s`}>{shown(w.median)}</td><td title={`${Math.round(w.mean)} s`}>{shown(w.mean)}</td><td>{Math.round(w.share * 100)}%</td>{tiedHead && <td>{amountText(roughly(tied!.waits.get(key) ?? 0))}</td>}
            {canWhy && <td><button type="button" className="btn-ghost timing-why-toggle" aria-expanded={why === key} onClick={() => setWhy(why === key ? null : key)}>{why === key ? "Hide" : "Why?"}</button>{casesButton(key, `${w.from} → ${w.to}`)}{onShorter && w.from !== w.to && <button type="button" className="btn-ghost timing-why-toggle" title={`What it would bring if nobody waited so long from “${w.from}” to “${w.to}”`} onClick={() => onShorter(w.from, w.to)}>If shorter?</button>}</td>}</tr>
          {casesRow(key, tiedHead ? 8 : 7, w.from, w.to)}
          {canWhy && why === key && <tr className="timing-why-row"><td colSpan={tiedHead ? 8 : 7}><PathWhy cases={{ data, logSpan }} from={w.from} to={w.to} format={shown} measure={schedule?.measure} onFilter={onFilter} busy={busy} starts={steps?.source}
            emptyText={`Nothing stands out: the wait from “${w.from}” to “${w.to}” is about as long whichever steps came before, whoever did “${w.from}” and whatever values the cases carry.`} /></td></tr>}
        </Fragment>; })}</tbody></table></CardRows>
    </>}
    {slowWhere && cases && <SlowWhere found={slowWhere} shared={slowShared} cases={cases} names={activityNames} words={shown} busy={busy} onFilterCases={onFilterCases} />}
    {slowest.length > 0 && <SlowestCases slowest={slowest} cases={cases} measure={measure} words={shown} />}
  </section>;
}

// Round LM-C193: "start_timestamp" is what an opened log's starts are called where the file names no column of its own (two rows a step, XES).
function startText(source: StartSource): string {
  return source.kind === "lifecycle" ? "its start and complete events" : source.key === "start_timestamp" ? "the times its steps start" : `the ${source.key} column`;
}

function busyText(share: number, held: number): string {
  if (!(share > 0)) return "";
  const percent = Math.round(share * 100);
  if (held > 0) return `Some step is open for ${percent === 0 ? "under 1" : percent}% of the time cases are, but on hold for ${percentOf(held, 1)} of its own time.`;
  if (percent >= 100) return "Some step is being worked on for nearly all of the time cases are open.";
  return `Some step is being worked on for ${percent === 0 ? "under 1" : percent}% of the time cases are open; the rest is waiting.`;
}

