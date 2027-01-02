import { CardRows } from "./CardRows";
import { AddColumnButton, AsColumnButton } from "./AddedColumns";
import { weekSentence, windowWords } from "../week-times";
import { bandWords } from "../number-bands";
import { dottedColorColumnSlices } from "../dotted-chart";
import { Fragment, useEffect, useMemo, useState } from "react";
import type { FilterOptions } from "../api";
import {
  attributeBreakdownSlices, attributeBreakdowns, breakdownTable, caseValues, columnSteps, dateColumnKind, dueDateRows, dueDateStep, dueDateTable, findingColumns, startDateRows, durationStandOutTable, PERIOD_KEEP_VALUES, onSteps, sameInEveryCase, standOutSlices, wholeCases, wholeLogCounts,
  wholeLogCountSlices, inWorkingHours, otherCases, stepStandOutTable, waitStandOutTable, withoutOnesOfValues, furtherWaitWords, waitWords, type AttributeBreakdown, type DurationStandOut, type StepStandOut, type AttributeValueRow, type BreakdownFilterRequest,
  renamedCounts, type WholeLogCounts, type WholeShares, stepStartKey, OWNER_KEY,
  logStartSource, reachedWords,
} from "../attribute-breakdown";
import { NO_VALUE_GROUP } from "../case-groups";
import { causeCasesWords, causeParts, causeSentence, causeTable, combinedHead, pairsWithNewsFirst, withoutLongerParts, withoutPairs, withoutSaidAfter, withoutSentOn, withoutWaitParts, type CombinedCause } from "../combined-causes";
import { tooManySteps, type WhoElse } from "../finding-help";
import { combinedSlices, longerCaseSlices, longerStepSlices, longerThroughSlices, longerWaitSlices, numberSlices, outcomeSlices, ownValueSlices, saidSlices, reachByValueSlices } from "../log-findings";
import { amountPerQuantity, numberLine, numberStandOutTable } from "../numbers-by-value";
import { sameWords } from "../step-pace";
import { paceSentence, stepDurationStandOutTable, stepsTooWords, type StepDurationStandOut } from "../path-reasons";
import type { SheetTable } from "../sheet-export";
import { inSlices, known, SLICED_EVENTS, SlicesStopped, type Slices } from "../slices";
import { otherNumbersWords } from "../numbers-in-order";
import { endedOtherwiseWords } from "../ended-otherwise";
import { calendarSeconds } from "../calendar-seconds";
import { extraTimeBeside, extraTimeSlices } from "../extra-time";
import { halfwayLeftOutSlices, uncountedWords } from "../seen-whole";
import { logCasesSlices } from "../over-time";
import { inHours, whereLongerWords } from "../where-longer";
import { caseEndingSlices, casesLast } from "../open-cases";
import { pairsWithoutCancelled, saidOutcomeSentence, withoutCancelled, withoutNextOfCases } from "../said-outcomes";
import { furtherStep, comesWords, furtherValues, movedLimit, newsFirst, outcomeAmong, outcomeCounts, outcomeSays, outcomeStandOutTable, whereWords } from "../outcomes";
import { useAskAhead } from "./useAskAhead";
import { useSliced } from "./useSliced";
import { type Trace } from "../types";
import { AmountSelect, useChosenAmount } from "./AmountSelect";
import { CaseLink } from "./CaseLink";
import { againstPlan, againstWords, caseAgainstPlan, amountFigures, amountReading, amountShare, amountsOfLogSlices, amountText, amountTextOf, amountValues, otherSide, pickAmount } from "../case-amounts";
import { wholeFlatCases } from "../flat-cases";
import { dayDuration, longDuration, workingDuration, durationCell } from "../timing-overview";
import { type WorkingSchedule } from "../working-hours";
import { TableExport } from "./TableExport";
import { LookalikeStepsNote, StepRenameAction } from "./StepRenameFields";
import type { LookalikeSteps } from "../step-names";
import { cutName } from "../display-label";
import { eventsOf } from "../lean-cases";
import { readNumberSlices } from "../log-findings";
import { besideColumn } from "../beside-column";
import { comingAgainSlices, earlierUnseen } from "../cases-again";
import { namesOne, saysWhose } from "../whose-cases";
import { ComingAgainLines } from "./ComingAgain";
import { datesTold, readingCases, readingSentence, readingsHeading, saidBeside, withoutBesideCauses } from "../readings";
import { nextLimitTold, readingWaitCases, readingWaitSentence, withoutNumberCauses, withoutReadNumbers } from "../reading-waits";
import { bandLimits } from "../number-bands";
import type { StepsWith } from "../steps-only";
import { type OnFilterSteps, StepsOnlyButton, StepsOnlyChoice } from "./StepsOnly";
import { ownStandOutSentence, withoutOwnLonger } from "../own-standouts";
import { namedWithUnit, sheetWithUnits, withUnits } from "../unit-words";

const count = (value: number) => value.toLocaleString("en-US");
const share = (part: number, whole: number) => {
  if (whole <= 0) return "—";
  const value = (part / whole) * 100;
  return `${value >= 10 || value === 0 ? Math.round(value) : Math.round(value * 10) / 10}%`;
};

/** The column and step picked last (kept while the panel is shown again for the filtered log). */
/** Round LM-C30: a date column read as each case's start (kept beside the steps a date is the deadline of). */
const START_READING = "\u0000start";
const remembered: { picked: string | null; step: number | null; dueSteps: Map<string, string | null> } = { picked: null, step: null, dueSteps: new Map() };

/**
 * Round LM-C18: the whole log's counts, kept from the log as opened (unfiltered) for the filtered views of
 * the same log (`id` names the file and how it was read).
 */
const wholeLog: { id: string | null; counts: WholeLogCounts | null; source: readonly Trace[] | null; activities: readonly string[]; lists: WholeLogCounts["lists"] | undefined } = { id: null, counts: null, source: null, activities: [], lists: undefined };
/** Round NM: the counts under way after a Keep that came before them. The filter goes ahead, and its view says the shares once they are there. */
let countingWhole: { id: string; done: Promise<void> } | null = null;

/** Values shown before "Show all". */
const SHOWN = 8;

/** Round LM-C134: columns named in "The same in every case" before "N more". */
const SAME_SHOWN = 8;

/** Round LM-C147: columns offered at first where a log has many. */
const COLUMNS_SHOWN = 12;

/** Round LM-C147: 56 columns took ten lines above the table. The first ones, with the one picked and those the lines above tell of; a few more than that are all shown. */
export function columnsAtFirst<T extends { level: string; key: string }>(columns: readonly T[], picked: T | undefined, told: readonly { level: string; key: string }[]): readonly T[] {
  if (columns.length <= COLUMNS_SHOWN + 4) return columns;
  const named = new Set(told.map((item) => `${item.level}:${item.key}`));
  return columns.filter((item, index) => index < COLUMNS_SHOWN || item === picked || named.has(`${item.level}:${item.key}`));
}

const shortValue = (text: string) => text.length > 40 ? `${text.slice(0, 38)}…` : text;

const NO_BREAKDOWNS: readonly AttributeBreakdown[] = [];

/** Round LM-C61: a list of the column's two first items, as the column writes its lists. */
const listExample = (entry: AttributeBreakdown) => entry.values.slice(0, 2).map((row) => row.label).join(entry.list?.separator ?? ", ");

const scopeText = (entry: AttributeBreakdown) => entry.level === "case" ? "case attribute" : entry.perCase ? "one value per case" : "changes within cases";

const NO_ACTIVITIES: readonly string[] = [];

/**
 * Round LM-C15: the Event log's other columns by value (cases, share, events,
 * typical duration), each value keeping or leaving out its cases in a click.
 */
export function AttributeBreakdownPanel({ traces, activities = NO_ACTIVITIES, onFilter, busy = false, fileBase, filtered = false, part = filtered, filterWords, wholeId, working, dateOnly = false, onMergeValues, onRenameValue, onShowOverTime, onCompare, logSpan, renames, onFilterSteps, who }: {
  /** Round PD: who of the log's resources is no member of the staff, for its helper threads. */
  who?: WhoElse | null;
  /** Round LM-C241: only the steps with a value left out or kept, not whole cases. */
  onFilterSteps?: OnFilterSteps;
  /** Round LM-C168: the values and resources named anew, for the shares of the whole log beside a filtered one. */
  renames?: FilterOptions | null;
  traces: readonly Trace[];
  /** Round LM-C50: Work over time split by the column, one value shown alone when given. */
  onShowOverTime?: (level: "case" | "event", key: string, value?: string) => void;
  /** Round LM-C66: a value's cases against the others, on the Compare view. */
  onCompare?: (level: "case" | "event", key: string, value: string) => void;
  /** Round LM-C85: the whole log's first and last time, by which cases still running are told. */
  logSpan?: readonly [number, number] | null;
  /** Round LM-C18: the cases shown are a filtered part of the log. */
  filtered?: boolean;
  /** Round OC: false where the filters leave nothing out and only give other names. */
  part?: boolean;
  /** Round LM-C171: those filters in words. */
  filterWords?: readonly string[];
  /** Round LM-C18: names the log as opened (file and reading); its unfiltered counts are kept under it. */
  wholeId?: string;
  /** The log's activity names (events refer to them by index). */
  activities?: readonly string[];
  onFilter?: (request: BreakdownFilterRequest) => void;
  busy?: boolean;
  fileBase?: string;
  /**
   * Round LM-C21: durations and waits in working hours, as the Timing view,
   * the Process map and the case list below count them when asked to.
   */
  working?: { schedule: WorkingSchedule; words: string };
  /** Round LM-C38: every time of the log is at midnight: durations in days ("8 days", "same day"), not "8.0d" and "0s". */
  dateOnly?: boolean;
  /** Round LM-C45: merge a column's values written in more than one way ("Nord", "nord") under the one used most. */
  onMergeValues?: (key: string, groups: LookalikeSteps[]) => void;
  /** Round LM-C45: give a column's value another name, or another value's name to merge the two ("N" into "Nord"). */
  onRenameValue?: (key: string, value: string, to: string) => void;
}) {
  const measure = working?.schedule.measure;
  // Round LM-C50: the columns Work over time splits by (2 to 60 values, not dates), as "level\u0000key".
  const events = useMemo(() => eventsOf(traces), [traces]);
  const small = events < SLICED_EVENTS;
  const colorColumns = useSliced(() => onShowOverTime ? dottedColorColumnSlices(traces) : known(null), [traces, onShowOverTime !== undefined], small, true);
  const overTimeColumns = useMemo(() => colorColumns && new Set(colorColumns.flatMap((column) => column.by.kind === "case" || column.by.kind === "event" ? [`${column.by.kind}\u0000${column.by.key}`] : column.by.kind === "resource" ? [`event\u0000${OWNER_KEY}`] : [])), [colorColumns]);
  // Round LM-C61: a filtered view reads as lists the columns the whole log does (kept to "urgent", no other label may stand alone).
  const lists = filtered && wholeId !== undefined && wholeLog.id === wholeId ? wholeLog.lists : undefined;
  // Round LM-C94: what the cases are worth, added up for each value.
  const amounts = useSliced(() => amountsOfLogSlices(traces, activities), [traces, activities], small, "next"), amount = useChosenAmount(amounts), worths = amount?.values ?? null;
  // Round NH: a big log's helper threads begin with what is found out below while its amounts are read.
  useAskAhead(true, { traces, activities, logSpan, measure, who });
  const counted = useSliced(function* () { return amounts && (yield* attributeBreakdownSlices(traces, { measure, lists, amounts: worths })); }, [traces, measure, lists, amounts, worths], small, "next");
  const worth = useMemo(() => worths && amountFigures(worths), [worths]);
  const wholeAmounts = filtered ? wholeFlatCases(wholeId)?.amounts : undefined;
  const wholeWorth = useMemo(() => { // A log of several currencies has no total to be a share of.
    const column = amount && (wholeAmounts?.currencies.length ?? 0) < 2 && wholeAmounts?.columns.find((item) => item.id === amount.id); return column ? amountFigures(amountValues(column, amount)) : null; }, [wholeAmounts, amount?.id, amount?.how, amount?.step]);
  // Round LM-C202: the scrap of the whole log, as those who make the parts speak of it.
  const perQuantity = useMemo(() => amounts && amount ? amountPerQuantity(amounts, amount) : null, [amounts, amount?.id, amount?.how, amount?.step]);
  const besides = useMemo(() => amounts && amount ? otherSide(amounts, amount) : null, [amounts, amount?.id, amount?.how, amount?.step]);
  // Round LM-C97: what was planned beside what it came to.
  const plan = useMemo(() => amounts && amount ? againstPlan(amounts, amount) : null, [amounts, amount?.id, amount?.how, amount?.step]);
  const furthest = plan?.far.cases.length ? caseAgainstPlan(amounts!, plan, plan.far.cases[0]) : null;
  const breakdowns = counted ?? NO_BREAKDOWNS;
  const calendarDuration = (seconds: number | null | undefined) => dateOnly && seconds !== null && seconds !== undefined ? dayDuration(seconds) : durationCell(seconds);
  const duration = (seconds: number | null | undefined) => working ? workingDuration(seconds ?? NaN, working.schedule.dayHours) : calendarDuration(seconds);
  // Round LM-C135: written out in a sentence ("typically 2.4 days"), as every other view does; a table keeps them short.
  const inWords = (seconds: number) => working ? workingDuration(seconds, working.schedule.dayHours) : dateOnly ? dayDuration(seconds) : longDuration(seconds);
  // Round LM-C18: the log as opened is counted once, so its filtered views say how common each value is in all cases.
  // Counted when the browser is idle after the panel shows (half a second on 100,000 cases), or at once when a Keep comes first.
  const countsWhole = !filtered && wholeId !== undefined && traces.length > 0;
  const keptWhole = () => wholeLog.source === traces && wholeLog.id === wholeId;
  const setWhole = (counts: WholeLogCounts) => { wholeLog.counts = counts; wholeLog.id = wholeId!; wholeLog.source = traces; wholeLog.activities = activities; wholeLog.lists = counts.lists; };
  const keepWhole = () => {
    if (!countsWhole || keptWhole()) return;
    // A Keep before the columns were counted (or the whole log's counts kept) counts them now.
    if (small) { setWhole(wholeLogCounts(traces, counted ?? attributeBreakdowns(traces, { measure }))); return; }
    // Round NM: beside the filter: on 913,000 events of 24 columns the page stood still for 2.6 s before the filter was even sent.
    wholeLog.counts = null; wholeLog.id = wholeId!; wholeLog.source = traces; wholeLog.activities = activities;
    wholeLog.lists = counted ? new Map(counted.flatMap((entry) => entry.list ? [[`${entry.level}:${entry.key}`, entry.list.separator] as const] : [])) : undefined;
    const mine = { id: wholeId!, done: inSlices(function* () { return yield* wholeLogCountSlices(traces, counted ?? (yield* attributeBreakdownSlices(traces, { measure }))); }())
      .then((counts) => { if (countingWhole === mine) setWhole(counts); }, () => { if (countingWhole === mine) wholeLog.source = null; }).finally(() => { if (countingWhole === mine) countingWhole = null; }) };
    countingWhole = mine;
  };
  const [, setWholeThere] = useState(0);
  useEffect(() => {
    if (!filtered || countingWhole?.id !== wholeId) return;
    let live = true;
    void countingWhole!.done.then(() => { if (live) setWholeThere((times) => times + 1); });
    return () => { live = false; };
  }, [filtered, wholeId, traces]);
  // Round LM-C33: counted in slices once the columns show (the idle task it was took 0.6-2 s on a big log).
  useEffect(() => {
    if (!countsWhole || counted === null || keptWhole()) return;
    const stop = new AbortController();
    const handle = window.setTimeout(() => inSlices(wholeLogCountSlices(traces, counted), stop.signal, undefined, "last").then((counts) => { if (!keptWhole()) setWhole(counts); },
      (error: unknown) => { if (!(error instanceof SlicesStopped)) throw error; }), 200);
    return () => { stop.abort(); window.clearTimeout(handle); };
  }, [countsWhole, wholeId, traces, counted]); // eslint-disable-line react-hooks/exhaustive-deps
  const wholeCounts = filtered && wholeId !== undefined && wholeLog.id === wholeId && wholeLog.counts && wholeLog.counts.cases > traces.length ? wholeLog.counts : null;
  const all = useMemo(() => wholeCounts && renamedCounts(onSteps(wholeCounts, wholeLog.activities, activities), renames ?? {}), [wholeCounts, activities, renames]);
  const outstanding = useSliced(() => all && counted ? standOutSlices(traces, counted, all, activities, undefined, filterWords) : known([]), [all, traces, counted, activities, filterWords], small) ?? [];
  // Round LM-C19: the values whose cases take notably longer or shorter than the other cases shown, worked out
  // once the table shows (0.2 s on 100,000 cases).
  // Round LM-C22: and the steps that go with longer or shorter cases (through a step, a step more than once).
  // Round LM-C33: each in slices, one after another (the longer and shorter cases first).
  // Round NA: as the report tells them too (log-findings.ts), whichever amount is added up here.
  const asked = useMemo(() => counted && !tooManySteps({ activities }) && { traces, breakdowns: findingColumns(traces, counted, measure), activities, logSpan, measure }, [traces, counted, activities, logSpan, measure]);
  const slower = useSliced(function* () {
    if (!asked) return null;
    const items = yield* longerCaseSlices(asked);
    // Round QF: and the machine or room at whose own steps it takes longer, whichever steps they are.
    return { items, own: yield* ownValueSlices(asked), started: logStartSource(traces) !== null, steps: yield* longerThroughSlices(asked),
      // Round LM-C117: and what comes of them.
      outcomes: yield* outcomeSlices(asked),
      // Round OX: and what a column says came of them.
      said: yield* saidSlices(asked),
      // Round LM-C344: and what of the numbers read at a step; twelve lines stood here for each “Pain Score” by itself.
      read: yield* readNumberSlices(asked),
      // Round LM-C161: and where a value is missing, or two things come together.
      combined: yield* combinedSlices(asked) };
  }, [asked], false);
  const readKeys = useMemo(() => new Set(slower?.read.waits.filter(({ beside }) => !beside).map(({ key }) => key)), [slower]), nextTold = useMemo(() => nextLimitTold(slower?.said ?? [], activities), [slower, activities]), besideTold = useMemo(() => saidBeside(slower?.read.readings ?? []), [slower]), ownValues = useMemo(() => slower && withoutReadNumbers(slower.own, readKeys), [slower, readKeys]);
  // Round LM-C346: of a date held against another one, or how old it makes somebody, no month is told.
  const dateKeys = useMemo(() => datesTold([...slower?.read.readings ?? [], ...slower?.read.waits ?? []], slower?.read.also), [slower]);
  const longer = useMemo(() => slower && ownValues && withoutReadNumbers(withoutOwnLonger(withoutLongerParts(slower.items, slower.combined ?? []), ownValues), readKeys).filter(({ key }) => !dateKeys.has(key)), [slower, ownValues, readKeys, dateKeys]);
  const byStep = useMemo(() => slower && withoutOnesOfValues(slower.steps ?? [], slower.items), [slower]);
  const outcomes = useMemo(() => slower && withoutCancelled(slower.outcomes, slower.said).filter(({ key, row, step: next }) => (row.band || !nextTold(key, next)) && !besideTold(key, next)), [slower, nextTold, besideTold]), combined = slower?.combined ? pairsWithNewsFirst(withoutSaidAfter(withoutBesideCauses(withoutNumberCauses(pairsWithoutCancelled(slower.combined, slower.said), nextTold), besideTold), outcomes ?? [])) : null, outcomesTold = outcomes && newsFirst(withoutPairs(outcomes, combined ?? []));
  // Round LM-C20: the values whose cases wait notably longer or shorter at a step, worked out after
  // the longer and shorter cases (0.4 s on 100,000 cases), so the page shows those first.
  // Round LM-C278: cases that last until something ends them are counted with what they came to so far.
  const halfway = useSliced(function* () { return asked && slower ? (yield* halfwayLeftOutSlices(yield* logCasesSlices(traces, activities, logSpan?.[1] ?? null))) !== null : false; }, [asked, slower !== null, traces, activities, logSpan], small) === true;
  const last = useSliced(function* () { return asked && slower ? casesLast(yield* caseEndingSlices(traces, activities, logSpan)) : false; }, [asked, slower !== null, traces, activities, logSpan], small) === true;
  const allWaits = useSliced(() => asked && slower ? longerWaitSlices(asked) : known(null), [asked, slower !== null], false);
  const waits = useMemo(() => allWaits && withoutWaitParts(withoutSentOn(allWaits, slower?.combined ?? [], activities), slower?.combined ?? []).filter(({ key }) => !dateKeys.has(key)), [allWaits, slower, activities, dateKeys]);
  // Round LM-C29: on a log with step starts, the values with which a step itself takes notably longer or shorter
  // (who did it, what it or an earlier step carried, the case's columns), worked out after the waits.
  const ownTimes = useSliced(() => asked && waits !== null ? longerStepSlices(asked) : known(null), [asked, waits !== null], false);
  // Round LM-C200: and those with which what the cases carry (waste, a rating, costs) is higher or lower.
  const numbers = useSliced(() => asked && waits !== null ? numberSlices(asked) : known(null), [asked, waits !== null], false);
  // Round LM-C343: "Cases take notably longer with “Secteur: Centre ancien”" ended there, and that they go to the monuments office was told by "In short" alone.
  const extraTimes = useSliced(function* () { return asked && longer?.length ? yield* extraTimeSlices(traces, yield* logCasesSlices(traces, activities, logSpan?.[1] ?? null), measure ?? calendarSeconds, longer.filter(({ step, within }) => step === null && !within), longer.length) : null; }, [asked, longer], false);
  const mostOf = (item: DurationStandOut, duration: (seconds: number) => string) => extraTimes && waits && ownTimes ? extraTimeBeside(item, { times: extraTimes, waits, steps: ownTimes }, activities, duration) : "";
  // Round LM-C17: the column (and step) read stay picked when a Keep re-filters the log.
  const [picked, setPickedState] = useState<string | null>(() => remembered.picked);
  const setPicked = (id: string | null) => { remembered.picked = id; setPickedState(id); };
  const [showAll, setAll] = useState(false);
  // Round LM-C45: the value whose "Rename…" is open (its column's key and the value).
  const [renaming, setRenaming] = useState<string | null>(null), [stepsFor, setStepsFor] = useState<string | null>(null);
  // Round LM-C16: a column that changes within cases (a team, a channel per step) read for one step.
  const [step, setStepState] = useState<number | null>(() => remembered.step);
  const setStep = (value: number | null) => { remembered.step = value; setStepState(value); };
  // Round LM-C36: until one is picked, the first column that splits the cases (Road Traffic Fines opened on
  // "dismissal", one value in every case).
  // Round LM-C145: the one the first line above the table is about, once that is known. Of a big log it takes seconds, and
  // the table would change under whoever reads it.
  const first = events < 3 * SLICED_EVENTS ? outcomesTold?.[0] ?? longer?.[0] : undefined;
  const whole = breakdowns.find((item) => `${item.level}:${item.key}` === picked) ?? breakdowns.find((item) => item.key === first?.key && item.level === first.level) ?? breakdowns.find((item) => item.distinct > 1 && item.values.length > 1 && item.key !== OWNER_KEY) ?? breakdowns.find((item) => !sameInEveryCase(item, traces.length)) ?? breakdowns[0];
  // Round LM-C134: columns that say the same of every case ("Billable: Yes", "Currency: EUR") led the list of
  // columns in exports where the others hold ids and texts: told in one line, the one picked still among the columns.
  const [sameAll, setSameAll] = useState(false);
  const sameEverywhere = breakdowns.filter((item) => item !== whole && sameInEveryCase(item, traces.length));
  const [columnsAll, setColumnsAll] = useState(false);
  const others = breakdowns.filter(({ key }) => key !== OWNER_KEY).length;
  const columnsOffered = breakdowns.filter((item) => !sameEverywhere.includes(item));
  const columnsFirst = columnsAtFirst(columnsOffered, whole, [...(outcomes ?? []), ...(longer ?? []), ...(waits ?? [])]);
  const columnsShown = columnsAll ? columnsOffered : columnsFirst;
  // Round LM-C20: a column with one value per case too, to read the waits around one step by its values.
  // Round LM-C21: a case attribute (an XES trace attribute) too.
  const steps = useMemo(() => whole && (whole.level === "event" && !whole.perCase || (whole.values.length > 0 && !whole.dates)) ? columnSteps(traces, whole.key, whole.level) : [], [traces, whole]);
  const stepShown = step !== null && steps.some((item) => item.activity === step) ? step : null;
  const stepped = useMemo(() => whole && stepShown !== null ? attributeBreakdowns(traces, { key: whole.key, activity: stepShown, measure, amounts: worths, lists: new Map(whole.list ? [[`${whole.level}:${whole.key}`, whole.list.separator]] : []) })[0] ?? null : null, [traces, whole, stepShown, measure, worths]);
  // Round LM-C166: where cases leave off all along the way, how many with each value get to the end, and how long those take.
  const reachOf = useSliced(() => asked && whole && stepShown === null ? reachByValueSlices(asked, whole) : known(null), [asked, whole, stepShown], small);
  // Round LM-C348: of a column of customers, patients or machines, how often they come back.
  const coming = useSliced(function* () { return whole && (saysWhose(whole) || !whole.values.length && namesOne(whole)) ? yield* comingAgainSlices(traces, (yield* logCasesSlices(traces, activities, logSpan?.[1] ?? null)).table, whole) : null; }, [traces, activities, logSpan, whole], small);
  const ownKey = (key: string) => breakdowns.some((entry) => entry.key === key && entry.level === "case") ? `case:${key}` : key;
  // Round LM-C17: a date per case read as a deadline (met or missed by the case's last event).
  // Round LM-C23: or against one step (a delivery date is met when the order ships), the step its name points to suggested.
  const dueId = whole ? `${whole.level}:${whole.key}` : "";
  const [dueSteps, setDueSteps] = useState(() => new Map(remembered.dueSteps));
  // By the step's name: a filtered log numbers its steps anew.
  const setDueReading = (value: string | null) => { const next = new Map(dueSteps).set(dueId, value); remembered.dueSteps = next; setDueSteps(next); };
  const setDueStep = (value: number | null) => setDueReading(value === null ? null : activities[value] ?? null);
  const closestDueStep = useMemo(() => whole && whole.dates ? dueDateStep(traces, whole, activities) : null, [traces, whole, activities]);
  const dueStepChosen = dueSteps.get(dueId);
  // Round LM-C30: or each case's start (an order's date, a ticket's creation), by the column's name or its dates.
  const dateKind = useMemo(() => whole && whole.dates ? dateColumnKind(traces, whole) : null, [traces, whole]);
  const startReading = dueStepChosen === START_READING || (dueStepChosen === undefined && dateKind === "start");
  const dueStep = !startReading && dueStepChosen !== undefined && dueStepChosen !== null && activities.includes(dueStepChosen) ? activities.indexOf(dueStepChosen) : null;
  const started = useMemo(() => whole && whole.dates && startReading ? startDateRows(traces, whole, measure) : null, [traces, whole, measure, startReading]);
  const deadline = useMemo(() => whole && whole.dates && !startReading ? dueDateRows(traces, whole, measure, dueStep, dueStep === null ? undefined : activities[dueStep]) : null, [traces, whole, measure, dueStep, activities, startReading]);
  const due = started ? started.rows : deadline;
  const stepOfName = (step: number) => activities[step] ?? `step ${step + 1}`;
  // Round LM-C22: a Keep / Leave out of a step's stand-out: the cases through the step (by the
  // activity filter), or those taking it more than once (by id).
  const stepKeep = (item: StepStandOut) => {
    if (!onFilter) return null;
    const words = item.kind === "through" ? `going through “${stepOfName(item.step)}”` : item.kind === "ends" ? `ending with “${stepOfName(item.step)}”` : `taking “${stepOfName(item.step)}” more than once`;
    const send = (keep: boolean) => {
      keepWhole();
      const label = stepOfName(item.step);
      const row: AttributeValueRow = { label, value: label, cases: item.cases, events: 0, median: null, mean: null,
        ...(item.kind === "through" ? {} : { picked: { ids: item.ids, text: item.kind === "ends" ? `cases ending with “${label}”` : `cases with “${label}” more than once` } }) };
      onFilter({ key: "concept:name", level: "event", keep, row, shown: traces, ...(item.kind === "through" ? { valueStep: item.step } : item.kind === "ends" ? { endsThere: true } : {}) });
    };
    return (
      <>{" "}<span className="keep-pair"><button type="button" className="btn-ghost attribute-breakdown-standout-keep" disabled={busy} title={`Keep only the cases ${words}`} aria-label={`Keep the cases ${words}`} onClick={() => send(true)}>Keep</button>
        <button type="button" className="btn-ghost attribute-breakdown-standout-keep" disabled={busy} title={`Leave out the cases ${words}`} aria-label={`Leave out the cases ${words}`} onClick={() => send(false)}>Leave out</button></span></>
    );
  };
  // Round LM-C98: the cases furthest from their plan, by id.
  const keepFar = () => {
    const { names, far } = plan!, text = `cases with ${names.actual} 10% or more ${far.past ? "above" : "below"} ${names.planned}`;
    keepWhole();
    onFilter!({ key: names.difference, level: "case", keep: true, row: { label: text, value: text, cases: far.cases.length, events: 0, median: null, mean: null, picked: { ids: far.cases.map((index) => traces[index].case_id), text } }, shown: traces });
  };
  // Round LM-C29: a step-time stand-out's Keep / Leave out: the cases where the step had the value, by id.
  const timeKeep = ({ step, reason: found, too, when }: StepDurationStandOut) => {
    if (!onFilter) return null;
    // Round LM-C143: of whoever is slow at the weekend only, the cases of a weekend.
    const slow = when && `Resource “${when.by?.name}” ${windowWords(when.window)}`, lead = when ? { ...found, value: when.by?.name ?? found.value, label: slow!, short: slow!, ids: Array.from(when.ids, (index) => traces[index].case_id) } : found;
    // Round LM-C77: a value several steps take longer with: the cases where any of them had it.
    const reason = too && !when ? { ...lead, label: lead.short, ids: [...new Set([lead, ...too.map((other) => other.reason)].flatMap(({ ids }) => ids))] } : lead;
    const words = `with ${reason.label}`;
    const send = (keep: boolean) => {
      keepWhole();
      const row: AttributeValueRow = { label: reason.short, value: reason.value, cases: reason.ids.length, events: 0, median: null, mean: null, picked: { ids: reason.ids, text: `cases ${words}` } };
      onFilter({ key: reason.name, level: reason.level ?? "event", keep, row, shown: traces });
    };
    const blocked = reason.ids.length >= traces.length ? "Every case has it" : null;
    return (
      <>{" "}<span className="keep-pair"><button type="button" className="btn-ghost attribute-breakdown-standout-keep" disabled={busy || blocked !== null} title={blocked ?? `Keep only the cases ${words}`} aria-label={`Keep the cases ${words} (“${stepOfName(step)}”)`} onClick={() => send(true)}>Keep</button>
        <button type="button" className="btn-ghost attribute-breakdown-standout-keep" disabled={busy || blocked !== null} title={blocked ?? `Leave out the cases ${words}`} aria-label={`Leave out the cases ${words} (“${stepOfName(step)}”)`} onClick={() => send(false)}>Leave out</button></span></>
    );
  };
  // Round LM-C161: the cases without a value, or of two things together, by id.
  const keepCases = (words: string, cases: number, ids: () => string[], parts?: () => BreakdownFilterRequest["parts"] | null) => {
    if (!onFilter) return null;
    const send = (keep: boolean) => {
      keepWhole();
      onFilter({ key: words, level: "case", keep, row: { label: words, value: words, cases, events: 0, median: null, mean: null, picked: { ids: ids(), text: words } }, shown: traces, ...(parts && keep ? { parts: parts() ?? undefined } : {}) });
    };
    return (
      <>{" "}<span className="keep-pair"><button type="button" className="btn-ghost attribute-breakdown-standout-keep" disabled={busy} title={`Keep only the ${count(cases)} ${words}`} aria-label={`Keep the ${words}`} onClick={() => send(true)}>Keep</button>
        <button type="button" className="btn-ghost attribute-breakdown-standout-keep" disabled={busy} title={`Leave out the ${count(cases)} ${words}`} aria-label={`Leave out the ${words}`} onClick={() => send(false)}>Leave out</button></span></>
    );
  };
  const causeKeep = (item: CombinedCause) => keepCases(causeCasesWords(item, activities), item.ids.length, () => Array.from(item.ids, (index) => traces[index].case_id), () => item.causes.length === 2 ? causeParts(item, traces) : null);
  const numbersToo = (numbers?: Parameters<typeof otherNumbersWords>[0]) => numbers && <span className="attribute-breakdown-also">{`; ${otherNumbersWords(numbers, inWords)}`}</span>;
  const stepTimesBlock = ownTimes && ownTimes.length > 0 && (
    <div className="attribute-breakdown-standout attribute-breakdown-step-times">
      <p className="filters-hint">Steps take notably longer or shorter{part ? " (among these cases)" : ""} with:</p>
      <ul>
        {ownTimes.map((item) => { const { step, reason, too, when, numbers } = item; return when ? (
          <li key={`${step}:${reason.label}`}>{weekSentence(when, activities, inWords).map((part, at) => typeof part === "string" ? withUnits(part) : <strong key={at}>{withUnits(part.b)}</strong>)}{timeKeep(item)}</li>
        ) : reason.pace ? (
          <li key={`${step}:${reason.label}`}>{paceSentence(item, activities, inWords).map((part, at) => typeof part === "string" ? withUnits(part) : <strong key={at}>{withUnits(part.b)}</strong>)}</li>
        ) : (
          <li key={`${step}:${reason.label}`}>
            <span className="attribute-breakdown-step-label">{withUnits(reason.short)}</span>
            {reason.also && <span className="attribute-breakdown-also">{` (also ${reason.also.map(withUnits).join(", ")})`}</span>}
            {`: “${stepOfName(step)}” typically takes `}<strong>{inWords(reason.median)}</strong> ({count(reason.times)} time{reason.times === 1 ? "" : "s"}), its other times {inWords(reason.othersMedian)} ({count(reason.others)}){reason.same && withUnits(sameWords(reason.same))}
            <span className={reason.median > reason.othersMedian ? "attribute-breakdown-more-common" : "attribute-breakdown-less-common"}>{reason.median > reason.othersMedian ? " longer" : " shorter"}</span>
            {numbersToo(numbers)}
            {too && <span className="attribute-breakdown-also">{`, and so ${too.length === 1 ? "does" : "do"} ${stepsTooWords(too.map((other) => other.step), activities)}`}</span>}
            {timeKeep(item)}
          </li>
        ); })}
      </ul>
    </div>
  );
  // Round LM-C22: a log without other columns still says which steps go with longer or shorter cases.
  const stepsBlock = byStep && byStep.length > 0 && (
    <div className="attribute-breakdown-standout attribute-breakdown-steps">
      <p className="filters-hint">Cases take notably longer or shorter by the steps they take{part ? " (among these cases)" : ""}:</p>
      <ul>
        {byStep.map((item) => (
          <li key={`${item.kind}:${item.step}`}>
            <span className="attribute-breakdown-step-label">{withUnits(item.label.charAt(0).toUpperCase() + item.label.slice(1))}</span>
            {item.also && <span className="attribute-breakdown-also">{` (also ${item.also.map(withUnits).join(", ")})`}</span>}
            {": typically "}<strong>{inWords(item.median)}</strong> ({count(item.cases)} case{item.cases === 1 ? "" : "s"}), the other {part ? "cases shown" : "cases"}{item.among ? ` ${item.among}` : ""} {inWords(item.othersMedian)} ({count(item.others)})
            <span className={item.median > item.othersMedian ? "attribute-breakdown-more-common" : "attribute-breakdown-less-common"}>{item.median > item.othersMedian ? " longer" : " shorter"}</span>
            {stepKeep(item)}
          </li>
        ))}
      </ul>
    </div>
  );
  // Round LM-C33: a big log's columns are being counted (in slices, the page meanwhile answers clicks).
  if (counted === null) return (
    <section className="panel attribute-breakdown reveal" aria-label="Cases by attribute" aria-busy="true">
      <div className="panel-head">
        <h2>Cases by attribute</h2>
        <span className="panel-meta">counting…</span>
      </div>
      <p className="filters-hint attribute-breakdown-counting">Counting the {count(traces.length)} cases by each of the log's other columns…</p>
    </section>
  );
  if (breakdowns.length === 0 || !whole) return stepsBlock || stepTimesBlock ? (
    <section className="panel attribute-breakdown reveal" aria-label="Longer and shorter cases">
      <div className="panel-head">
        <h2>Longer and shorter cases</h2>
        <span className="panel-meta">by the steps they take</span>
        <TableExport label="the longer and shorter cases by step" file={`${fileBase ?? "log"} - by step`} tables={() => [stepStandOutTable(byStep!)].map((table) => working ? inWorkingHours(table) : table)} />
      </div>
      {stepsBlock}
      {stepTimesBlock}
      {working && <p className="filters-hint">Durations count working hours only ({working.words}; “wh” working hours, “wd” working days of {Math.round(working.schedule.dayHours * 10) / 10} h), as Timing does.</p>}
    </section>
  ) : null;
  const entry = stepped ?? whole;
  const stepName = stepShown !== null ? activities[stepShown] ?? `step ${stepShown + 1}` : null;
  const total = traces.length;
  // A case attribute read on a step: the log as opened is not counted per step for it.
  const caseOnStep = entry.level === "case" && stepShown !== null;
  const allOf = (row: AttributeValueRow) => all && !caseOnStep ? wholeCases(all, entry, row, stepShown) : null;
  const wholeShares = (target: AttributeBreakdown, step: number | null): WholeShares | undefined => all ? { cases: all.cases, count: (row) => wholeCases(all, target, row, step) } : undefined;
  // Round LM-C17: on one step's view Keep and Leave out decide by that step's events only.
  const filterable = onFilter;
  const send = (row: AttributeValueRow, keep: boolean) => { keepWhole(); onFilter?.({ key: entry.key, level: entry.level, keep, row, shown: traces, ...(stepName !== null && stepShown !== null && !caseOnStep ? { activity: stepName, activityIndex: stepShown } : {}) }); };
  // Round LM-C50: the column over time (Timeline's Work over time split by it), on the whole log's view of it.
  const overTime = onShowOverTime && stepName === null && (overTimeColumns?.has(`${entry.level}\u0000${entry.key}`) || overTimeColumns?.has(`case\u0000${entry.key}`)) ? onShowOverTime : null;
  const keepBlocked = (row: AttributeValueRow) => row.cases === total ? "Every case has it"
    : row.band && stepName !== null && !caseOnStep ? `Ranges keep cases by a value on any step: pick “every step” to keep or leave out ${row.label}`
    : row.period && row.period.members.length > PERIOD_KEEP_VALUES ? `${count(row.period.members.length)} different dates in ${row.label}: too many to filter by (at most ${count(PERIOD_KEEP_VALUES)})`
    : row.item && row.item.members.length > PERIOD_KEEP_VALUES ? `${count(row.item.members.length)} different lists hold “${row.label}”: too many to filter by (at most ${count(PERIOD_KEEP_VALUES)})` : null;
  // Round LM-C20: a stand-out's Keep, right in its line (the value, on its step when read on one).
  const stepOf = (step: number | null) => step !== null ? activities[step] ?? `step ${step + 1}` : null;
  // Round LM-C21: and its Leave out (a value that makes cases late, left out to see the rest).
  const keepStandOut = (item: { key: string; level: "case" | "event"; row: AttributeValueRow }, step: number | null, keep = true) => {
    keepWhole();
    const name = stepOf(step);
    onFilter?.({ key: item.key, level: item.level, keep, row: item.row, shown: traces, ...(name !== null && step !== null ? { activity: name, activityIndex: step } : {}) });
  };
  const readNumbers = slower ? [...slower.read.readings.filter(({ key, step: next, beside }) => beside || !nextTold(key, next)).map((item) => ({ line: readingSentence(item, activities), words: readingCases(item, activities), ids: item.ids, beside: item.beside })),
    ...slower.read.waits.map((item) => ({ line: readingWaitSentence(item, activities, inWords), words: readingWaitCases(item, activities), ids: item.ids, beside: item.beside }))] : [];
  const waitsTold = waits && withoutReadNumbers(waits, readKeys);
  const standOutKeep = (item: { key: string; level: "case" | "event"; row: AttributeValueRow; label: string }, step: number | null) => {
    if (!onFilter) return null;
    const blocked = item.row.cases === total ? "Every case has it"
      : item.row.period && item.row.period.members.length > PERIOD_KEEP_VALUES ? `${count(item.row.period.members.length)} different dates in ${item.row.label}: too many to filter by`
      : item.row.item && item.row.item.members.length > PERIOD_KEEP_VALUES ? `${count(item.row.item.members.length)} different lists hold “${item.row.label}”: too many to filter by` : null;
    const words = `${item.label.replace(/ on “[^”]*”$/u, "")}${step !== null ? ` on “${stepOf(step)}”` : ""}`;
    return (
      <>{" "}<span className="keep-pair"><button type="button" className="btn-ghost attribute-breakdown-standout-keep" disabled={busy || blocked !== null}
        title={blocked ?? `Keep only the cases with ${words}`} aria-label={`Keep the cases with ${words}`} onClick={() => keepStandOut(item, step)}>Keep</button>
        <button type="button" className="btn-ghost attribute-breakdown-standout-keep" disabled={busy || blocked !== null}
          title={blocked ?? `Leave out the cases with ${words}`} aria-label={`Leave out the cases with ${words}`} onClick={() => keepStandOut(item, step, false)}>Leave out</button></span></>
    );
  };
  const casesWith = (row: AttributeValueRow) => stepName !== null && !caseOnStep ? `cases where “${stepName}” had ${entry.key} ${valueText(row)}` : `cases with ${entry.key} ${valueText(row)}`;
  // A year of months reads whole.
  const shownRows = entry.datePeriod ? 12 : SHOWN;
  const valueText = (row: AttributeValueRow) => row.band ? bandWords(row.label) : row.period ? `in ${row.label}` : row.item ? `holding “${row.label}”` : `“${row.label}”`;
  // Round LM-C45: a text value (not a range, a period or numbers) can be named anew or merged into another.
  const renamable = (row: AttributeValueRow) => onRenameValue !== undefined && !row.band && !row.period && !row.item && !row.picked && !entry.numeric && !entry.dates;
  const renameId = (row: AttributeValueRow) => `${entry.level}:${entry.key}\u0000${row.value}`;
  // Round LM-C241: of a column that changes within the cases, the steps with a value by themselves.
  const stepsWith = (row: AttributeValueRow): StepsWith | null => {
    if (!onFilterSteps || whole.level !== "event" || whole.perCase || entry.values.length < 2 || row.period || row.picked || row.item && row.item.members.length > PERIOD_KEEP_VALUES) return null;
    const where = { key: entry.key, ...(stepName !== null ? { step: stepName } : {}) };
    if (!row.band) return { kind: "value", ...where, values: [...row.item ? row.item.members : row.values ?? [row.value]] };
    const limits = bandLimits(row.band, row.label);
    return limits.min === undefined && limits.max === undefined ? null : { kind: "number", ...where, ...limits };
  };
  const stepsText = (row: AttributeValueRow) => `${stepName !== null ? `of “${stepName}” ` : ""}with ${entry.key} ${valueText(row)}`;
  const sheetAmount = amount && worth && worth.cases > 0 ? { label: amount.label, total: worth.total } : null;
  const showWorth = worth !== null && worth.cases > 0, worthNamed = namedWithUnit(amount?.label ?? "");
  // Round LM-C179: a log that says when a case started and nothing else (a list of cases opened again) had "0 seconds" beside every value.
  const timed = entry.values.length === 0 || entry.values.some((row) => (row.mean ?? 0) > 0);
  // The answer of the column shown before stands until the new one is there.
  const reach = stepName === null && reachOf?.rows.has(entry.values[0]) ? reachOf : null, timesOfThose = reach ? reach.end === null ? "Of the cases that are over: how long those still open will take nobody knows yet" : `Of the cases that get to “${reach.end}”` : undefined;
  const sheetsOf = function* (others: readonly AttributeBreakdown[]): Slices<SheetTable[]> {
    const out: SheetTable[] = [];
    for (const other of others) out.push(breakdownTable(other, total, null, wholeShares(other, null), sheetAmount, reach && asked ? yield* reachByValueSlices(asked, other) : null));
    return out;
  };
  const columns = (filterable ? 5 : 4) + (timed ? 2 : 0) + (reach ? 1 : 0) + (all ? 1 : 0) + (showWorth ? 1 : 0) + (stepName !== null ? 2 : 0);
  return (
    <section className="panel attribute-breakdown reveal" aria-label="Cases by attribute">
      <div className="panel-head">
        <h2>Cases by attribute</h2>
        <span className="panel-meta">{count(others)} column{others === 1 ? "" : "s"} besides case, activity, time{stepStartKey(traces) !== null ? ", step start" : ""} and resource</span>
        <AddColumnButton />
        {entry.values.length > 0 && (
          <TableExport label={`the cases by ${entry.key}`} file={`${fileBase ?? "log"} - by ${entry.key}`}
            tables={function* (only) {
              const shown = breakdownTable(entry, total, stepName, wholeShares(entry, stepShown), sheetAmount, reach);
              if (only) return [working ? inWorkingHours(shown) : shown];
              return [shown, ...(due && stepName === null ? [dueDateTable(entry.key, due, total, wholeShares(entry, null))] : []), ...(yield* sheetsOf(breakdowns.filter((other) => other !== whole && other.values.length > 0))), ...[...(outcomes && outcomes.length ? [outcomeStandOutTable(outcomes, activities)] : []), ...(combined && combined.length ? [causeTable(combined, activities, working !== null)] : []), ...(longer && longer.length ? [durationStandOutTable(longer, (item) => mostOf(item, inHours))] : []), ...(byStep && byStep.length ? [stepStandOutTable(byStep)] : []), ...(waits && waits.length ? [waitStandOutTable(waits, activities)] : []), ...(ownTimes && ownTimes.length ? [stepDurationStandOutTable(ownTimes, activities)] : []), ...(numbers && numbers.length ? [numberStandOutTable(numbers)] : [])].map(sheetWithUnits)].map((table) => working ? inWorkingHours(table) : table);
            }} />
        )}
      </div>
      {amounts && amounts.columns.length > 0 && (
        <div className="attribute-breakdown-worth">
          {showWorth && <p>{worthNamed.name}{amountReading(amounts, amount!) && ` (${amountReading(amounts, amount!)})`}: <strong>{worthNamed.say(amountTextOf(amount!.label)(worth.total))}</strong> in all for the {count(worth.cases)} case{worth.cases === 1 ? "" : "s"}{worth.cases < total && <> of {count(total)} that carry one</>}
            {worth.cases > 1 && <>, typically {worthNamed.say(amountTextOf(amount!.label)(worth.median))} a case{worth.mean >= 1.5 * worth.median && worth.median > 0 ? `, on average ${worthNamed.say(amountTextOf(amount!.label)(worth.mean))}` : ""}</>}
            {wholeWorth && wholeWorth.total > 0 && !amount!.difference && wholeWorth.cases > worth.cases && <>. That is {share(worth.total, wholeWorth.total)} of the {worthNamed.say(amountText(wholeWorth.total))} of all the log's cases</>}.{perQuantity && <> That is <strong>{perQuantity}</strong>.</>}{besides && <> {besides.label}: <strong>{amountText(besides.total)}</strong>; {besides.net.label}: <strong>{amountText(besides.net.total)}</strong>.</>}</p>}
          {showWorth && plan && <p>{plan.cases < total ? `For the ${count(plan.cases)} case${plan.cases === 1 ? "" : "s"} with both, ` : ""}{plan.names.actual} comes to <strong>{amountText(plan.actual)}</strong> against {amountText(plan.planned)} of {plan.names.planned}: <strong>{againstWords(plan)}</strong>. It is more in {count(plan.more)} case{plan.more === 1 ? "" : "s"} and less in {count(plan.less)}.
            {furthest && <>{" "}{plan.far.cases.length === plan.cases ? "Each of them is" : `${count(plan.far.cases.length)} of them ${plan.far.cases.length === 1 ? "is" : "are"}`} {plan.far.past ? "over" : "under"} by 10% or more{plan.far.cases.length > 1 ? ", most of all " : ": "}<CaseLink id={traces[plan.far.cases[0]].case_id} from={`the cases furthest ${plan.far.past ? "over" : "under"} their ${plan.names.planned}`} /> ({againstWords(furthest)}: {amountText(furthest.actual)} against {amountText(furthest.planned)}).
              {onFilter && plan.far.cases.length < total && <>{" "}<button type="button" className="btn-ghost attribute-breakdown-standout-keep" disabled={busy} title={`Keep only the ${count(plan.far.cases.length)} cases whose ${plan.names.actual} is 10% or more ${plan.far.past ? "above" : "below"} their ${plan.names.planned}`} onClick={keepFar}>Keep {plan.far.cases.length === 1 ? "it" : "them"}</button></>}</>}
            {amount!.id !== plan.id && <>{" "}<button type="button" className="link-button" onClick={() => pickAmount({ ids: [plan.id], how: "last" })}>Add up the difference</button></>}</p>}
          <AmountSelect amounts={amounts} amount={amount} />
        </div>
      )}
      {all && (
        <div className="attribute-breakdown-standout">
          <p className="filters-hint">
            {outstanding.length > 0
              ? <>Compared with all {count(all.cases)} cases of the log, {total === 1 ? "this one differs" : <>these {count(total)} differ</>} most in:</>
              : <>Compared with all {count(all.cases)} cases of the log, no value is notably more or less common in {total === 1 ? "this one" : <>these {count(total)}</>} (by 5 points or more, beyond chance).</>}
          </p>
          {outstanding.length > 0 && (
            <ul>
              {outstanding.map((item) => (
                <li key={`${item.level}:${item.key}:${item.step ?? ""}:${item.label}`}>
                  <button type="button" className="link-button" title={`Show ${item.key}${item.step !== null ? ` on “${activities[item.step] ?? `step ${item.step + 1}`}”` : ""}`}
                    onClick={() => { setPicked(`${item.level}:${item.key}`); setAll(false); setStep(item.step); }}>{withUnits(item.label)}</button>
                  {": "}<strong>{share(item.cases, total)}</strong> of these cases ({count(item.cases)}), {restText(item.cases, item.wholeCases, total, all.cases)}
                  <span className={item.share > item.wholeShare ? "attribute-breakdown-more-common" : "attribute-breakdown-less-common"}>{item.share > item.wholeShare ? " more common" : " less common"}</span>
                  {standOutKeep(item, item.step)}
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
      {combined && combined.length > 0 && (
        <div className="attribute-breakdown-standout attribute-breakdown-combined">
          <p className="filters-hint">{combinedHead(combined)}{part ? " (among these cases)" : ""}:</p>
          <ul>{combined.map((item) => <li key={causeCasesWords(item, activities)}>{causeSentence(item, activities, inWords).map((run, at) => typeof run === "string" ? withUnits(run) : <strong key={at}>{withUnits(run.b)}</strong>)}{causeKeep(item)}</li>)}</ul>
        </div>
      )}
      {outcomesTold && outcomesTold.length > 0 && (
        <div className="attribute-breakdown-standout attribute-breakdown-outcomesTold">
          <p className="filters-hint">Cases go notably more or less often through some steps{outcomesTold.some(({ before }) => before !== undefined) ? ", or take them in another order," : ""} with{part ? last ? " (among these cases)" : ` (among these cases; ${uncountedWords(halfway)})` : last ? " (those that still go on are counted as well)" : ` (${uncountedWords(halfway)})`}:</p>
          <ul>
            {outcomesTold.map((item) => {
              const { share, deed, others, more } = outcomeSays(item, activities);
              return (
                <li key={`${item.level}:${item.key}:${item.step}:${item.before ?? ""}:${item.label}`}>
                  <button type="button" className="link-button" title={`Show ${item.key}`}
                    onClick={() => { setPicked(`${item.level}:${item.key}`); setAll(false); setStep(null); }}>{withUnits(item.label)}</button>
                  {item.also && <span className="attribute-breakdown-also">{` (also ${item.also.map(withUnits).join(", ")})`}</span>}
                  {": "}{movedLimit(item)[0]}<strong>{share}</strong> of the {count(outcomeCounts(item).cases)} cases{outcomeAmong(item, activities)} {deed}, {others} of the {count(outcomeCounts(item).others)} others{movedLimit(item)[1]}{" "}
                  {!item.limit && !item.moved && <span className={more ? "attribute-breakdown-more-common" : "attribute-breakdown-less-common"}>{more ? "more often" : "less often"}</span>}{furtherValues(item)}{furtherStep(item, activities)}{comesWords(item, activities, duration)}
                  {item.within && <span className="attribute-breakdown-also">{`. ${whereWords(item)}`}</span>}
                  {standOutKeep(item, null)}
                </li>
              );
            })}
          </ul>
        </div>
      )}
      {slower && [false, true].map((single) => { const told = withoutNextOfCases(slower.said, slower.combined ?? [], activities, outcomes ?? []).filter(({ on, next, key, value }) => (on !== undefined) === single && !(next && besideTold(key, activities.indexOf(value)))); return told.length > 0 && (
        <div key={String(single)} className="attribute-breakdown-standout attribute-breakdown-said">
          <p className="filters-hint">{single ? `What came of single steps${part ? " (among these cases)" : ""}` : `What came of the cases${part ? last ? " (among these cases)" : ` (among these cases; ${uncountedWords(halfway)})` : last ? " (those that still go on are counted as well)" : ` (${uncountedWords(halfway)})`}`}:</p>
          <ul>{told.map((item) => <li key={`${item.on ?? ""}:${item.column}:${item.value}:${item.label}`}>{saidOutcomeSentence(item).map((run, at) => typeof run === "string" ? withUnits(run) : <strong key={at}>{withUnits(run.b)}</strong>)}{item.keep && (item.on === undefined || activities.includes(item.on)) && standOutKeep({ key: item.key, label: item.label, ...item.keep }, item.on !== undefined && item.keep.level === "event" ? activities.indexOf(item.on) : null)}</li>)}</ul>
        </div>
      ); })}
      {readNumbers.length > 0 && (
        <div className="attribute-breakdown-standout attribute-breakdown-read">
          <p className="filters-hint">What goes with {readingsHeading([...slower!.read.readings, ...slower!.read.waits])}{part ? " (among these cases)" : ""}:</p>
          <ul>{readNumbers.map(({ line, words, ids, beside }, place) => <li key={place}>{line.map((run, at) => typeof run === "string" ? withUnits(run) : <strong key={at}>{withUnits(run.b)}</strong>)}
            {ids.length < total && keepCases(words, ids.length, () => Array.from(ids, (index) => traces[index].case_id))}{beside && <AsColumnButton column={besideColumn(beside, activities, ownKey)} />}</li>)}</ul>
        </div>
      )}
      {slower && ownValues && ownValues.length > 0 && (
        <div className="attribute-breakdown-standout attribute-breakdown-own-steps">
          <p className="filters-hint">At all steps with a value together it takes notably longer or shorter{part ? " (among these cases)" : ""}:</p>
          <ul>{ownValues.map((item) => { const line = ownStandOutSentence(item, slower.started, activities, inWords); return line && <li key={item.label}>{line.map((run, at) => typeof run === "string" ? withUnits(run) : <strong key={at}>{withUnits(run.b)}</strong>)}{standOutKeep(item, null)}</li>; })}</ul>
        </div>
      )}
      {longer && longer.length > 0 && (
        <div className="attribute-breakdown-standout attribute-breakdown-durations">
          <p className="filters-hint">Cases take notably longer or shorter with{part ? " (among these cases)" : ""}:</p>
          <ul>
            {longer.map((item) => (
              <li key={`${item.level}:${item.key}:${item.step ?? ""}:${item.label}`}>
                <button type="button" className="link-button" title={`Show ${item.key}${item.step !== null ? ` on “${activities[item.step] ?? `step ${item.step + 1}`}”` : ""}`}
                  onClick={() => { setPicked(`${item.level}:${item.key}`); setAll(false); setStep(item.step); }}>{withUnits(item.label)}</button>
                {item.also && <span className="attribute-breakdown-also">{` (also ${item.also.map(withUnits).join(", ")})`}</span>}
                {item.reached ? `, of those ${reachedWords(item.reached)}: typically ` : ": typically "}<strong>{inWords(item.median)}</strong> ({count(item.cases)} case{item.cases === 1 ? "" : "s"}), the other {part ? "cases shown" : "cases"}{item.among ? ` ${item.among}` : ""} {inWords(item.othersMedian)} ({count(item.others)})
                <span className={item.median > item.othersMedian ? "attribute-breakdown-more-common" : "attribute-breakdown-less-common"}>{item.median > item.othersMedian ? " longer" : " shorter"}</span>
                {numbersToo(item.numbers)}
                {item.ends && <span className="attribute-breakdown-also">{`, ${endedOtherwiseWords(item.ends)}`}</span>}
                {item.within && <span className="attribute-breakdown-also">{`. ${whereLongerWords(item.within, duration)}`}</span>}
                {mostOf(item, inWords) && <span className="attribute-breakdown-also">{`. ${mostOf(item, inWords)}`}</span>}
                {standOutKeep(item, item.step)}
              </li>
            ))}
          </ul>
        </div>
      )}
      {stepsBlock}
      {waitsTold && waitsTold.length > 0 && (
        <div className="attribute-breakdown-standout attribute-breakdown-waits">
          <p className="filters-hint">Cases wait notably longer or shorter between steps with{part ? " (among these cases)" : ""}:</p>
          <ul>
            {waitsTold.map((item) => (
              <li key={`${item.level}:${item.key}:${item.step}:${item.direction}:${item.label}`}>
                <button type="button" className="link-button" title={`Show ${item.key} on “${stepOf(item.step)}”`}
                  onClick={() => { setPicked(`${item.level}:${item.key}`); setAll(false); setStep(item.step); }}>{withUnits(item.label)}</button>
                {item.also && <span className="attribute-breakdown-also">{` (also ${item.also.map(withUnits).join(", ")})`}</span>}
                {": typically "}<strong>{inWords(item.median)}</strong> {waitWords(item, activities)} ({count(item.cases)} case{item.cases === 1 ? "" : "s"}), the other {part ? "cases shown" : "cases"}{item.among ? ` ${item.among}` : ""} {inWords(item.othersMedian)} ({count(item.others)})
                <span className={item.median > item.othersMedian ? "attribute-breakdown-more-common" : "attribute-breakdown-less-common"}>{item.median > item.othersMedian ? " longer" : " shorter"}</span>
                {numbersToo(item.numbers)}
                {item.further && <>, also {furtherWaitWords(item, activities, duration)}</>}
                {item.within && <span className="attribute-breakdown-also">{`. ${whereLongerWords(item.within, duration)}`}</span>}
                {standOutKeep(item, item.onStep ? item.step : null)}
              </li>
            ))}
          </ul>
        </div>
      )}
      {stepTimesBlock}
      {numbers && numbers.length > 0 && (
        <div className="attribute-breakdown-standout attribute-breakdown-numbers">
          <p className="filters-hint">Some numbers are notably higher or lower with{part ? " (among these cases)" : ""}:</p>
          <ul>{numbers.map((item) => <li key={`${item.id}:${item.steps}:${item.label}`}>{numberLine(item).map((run, at) => typeof run === "string" ? withUnits(run) : <strong key={at}>{withUnits(run.b)}</strong>)}
            {item.ids.length < total && keepCases(`cases ${item.kind === "value" ? "with " : ""}${item.label}`, item.ids.length, () => Array.from(item.ids, (index) => traces[index].case_id))}</li>)}</ul>
        </div>
      )}
      <div className="filter-chips attribute-breakdown-keys" role="tablist" aria-label="Column">
        {columnsShown.map((item) => {
          const id = `${item.level}:${item.key}`;
          const current = item === whole;
          return (
            <button key={id} type="button" role="tab" aria-selected={current} className={current ? "filter-chip active" : "filter-chip"} onClick={() => { setPicked(id); setAll(false); setStep(null); }}
              title={`${item.key}: ${item.list ? `${count(item.list.items)} different item${item.list.items === 1 ? "" : "s"} listed` : `${count(item.distinct)} different value${item.distinct === 1 ? "" : "s"}`} in ${count(item.cases)} cases (${scopeText(item)})`}>
              <bdi>{item.key}</bdi><span className="attribute-breakdown-distinct">{count(item.list?.items ?? item.distinct)}</span>
            </button>
          );
        })}
        {columnsFirst.length < columnsOffered.length && <button type="button" className="link-button attribute-breakdown-more" aria-expanded={columnsAll} onClick={() => setColumnsAll(!columnsAll)}>{columnsAll ? "Fewer columns" : `${count(columnsOffered.length - columnsFirst.length)} more columns`}</button>}
      </div>
      {sameEverywhere.length > 0 && (
        <p className="filters-hint attribute-breakdown-same">
          The same in every case{part ? " shown" : ""}: {sameEverywhere.slice(0, sameAll ? undefined : SAME_SHOWN).map((item, index) => (
            <span key={`${item.level}:${item.key}`}>{index > 0 ? ", " : ""}
              <button type="button" className="link-button" title={`Show ${item.key}`} onClick={() => { setPicked(`${item.level}:${item.key}`); setAll(false); setStep(null); }}>{item.key}</button>
              {` (${shortValue(item.values[0].label)})`}</span>
          ))}
          {!sameAll && sameEverywhere.length > SAME_SHOWN && <>{" and "}<button type="button" className="link-button" onClick={() => setSameAll(true)}>{count(sameEverywhere.length - SAME_SHOWN)} more</button></>}.
        </p>
      )}
      {steps.length > 1 && (
        <label className="attribute-breakdown-step">
          <span>On</span>
          <select value={stepShown ?? ""} onChange={(event) => { setStep(event.target.value === "" ? null : Number(event.target.value)); setAll(false); }}
            aria-label={`Step to read ${whole.key} on`}>
            <option value="">every step</option>
            {steps.map((item) => <option key={item.activity} value={item.activity}>{activities[item.activity] ?? `step ${item.activity + 1}`} ({count(item.events)} events)</option>)}
          </select>
        </label>
      )}
      <p className="filters-hint">
        {stepName !== null
          ? <><bdi>{entry.key}</bdi> on “<bdi>{stepName}</bdi>”: {count(entry.distinct)} different value{entry.distinct === 1 ? "" : "s"} in the {count(entry.cases)} cases with that step. Each row counts the cases {caseOnStep ? "with the step and the value" : `where “${stepName}” had the value`}; durations are of the whole case; “Before it” and “To the next step” are the typical waits around “{stepName}” (its first time in each case).</>
          : <><bdi>{entry.key}</bdi>: {count(entry.distinct)} different value{entry.distinct === 1 ? "" : "s"} in {count(entry.cases)} of {count(total)} cases ({scopeText(entry)})
            {entry.values.length > 0 && entry.values[0].band ? ", grouped into ranges of about as many cases each."
              : entry.datePeriod ? `, dates counted per ${entry.datePeriod} they fall in (as written, on their own clock).`
              : entry.list ? <>{`. The values are lists, read item by item (${count(entry.list.items)} item${entry.list.items === 1 ? "" : "s"}): a case counts under each item it holds${entry.values.length > 1 ? `, “${listExample(entry)}” under both` : ""}.`}</> : "."}
            {entry.values.length === 0 && !coming?.again.length && (entry.dates ? " These are dates, different in most cases, so the cases are not broken down by them." : " Too many different values to break the cases down by it (an id or free text).")}
            {earlierUnseen() && saysWhose(entry) && " Cases are left out here, and the earlier ones of each may be among them: how often they come back is told of the whole log."}
            {entry.restates === "duration" && " It goes up and down with how long the cases take, so it is taken for that and left out of what goes with longer cases."}
            {entry.restates === "work" && " It goes up and down with how long each step took, so it is taken for that and left out of what goes with longer steps and cases."}
            {entry.restates === "code" && ` It says the same as “${entry.sameAs}”, whose words are told instead of its numbers.`}
            {entry.restates === "piece" && " It numbers the parts of each case, so nothing is told of one number."}
            {entry.restates === "earlier" && ` What it says of the cases is told of those that come again with the same ${entry.sameAs}.`}
            {entry.restates === "path" && " It says which way a case went, so nothing is told of it by itself."}
            {steps.length > 1 && (entry.perCase ? " Pick a step to see how long each value waits around it." : " Pick a step to see which values it had, and how long each waits around it.")}
            {overTime && <>{" "}<button type="button" className="link-button attribute-breakdown-over-time" onClick={() => overTime(entry.level, entry.key)}
              title={`Work over time on the Timeline, each period's events split by ${entry.key}`}>See {entry.key} over time</button></>}</>}
        {stepName !== null && onFilter && (caseOnStep ? ` Keep and Leave out pick the cases by their ${entry.key}, with or without “${stepName}”.` : ` Keep and Leave out pick the cases by what “${stepName}” had.`)}
        {working && ` Durations and waits count working hours only (${working.words}; “wh” working hours, “wd” working days of ${Math.round(working.schedule.dayHours * 10) / 10} h), as Timing does.`}
      </p>
      {/* Round LM-C162: the table lists the values, and nothing said that a sixth of the cases had none. */}
      {stepName === null && entry.cases < total && <p className="filters-hint attribute-breakdown-lacking">
        <strong>{count(total - entry.cases)} case{total - entry.cases === 1 ? " has" : "s have"} no <bdi>{entry.key}</bdi></strong> ({share(total - entry.cases, total)}).
        {keepCases(`cases with no ${entry.key}`, total - entry.cases, () => { const valueOf = caseValues(traces, entry); return traces.filter((_, index) => !valueOf(index)).map(({ case_id }) => case_id); })}
        {onCompare && (entry.values.length > 0 || entry.level === "case" || entry.perCase) && <button type="button" className="btn-ghost attribute-breakdown-standout-keep" aria-label={`Compare the cases with no ${entry.key} with the others`}
          title={`The cases with no ${entry.key} beside the others: how long they take, where the difference comes from, what each does`} onClick={() => onCompare(entry.level, entry.key, NO_VALUE_GROUP)}>Compare</button>}
      </p>}
      {/* Round LM-C348: a column of customers ended with "too many different values". */}
      {stepName === null && coming && coming.again.length > 0 && <ComingAgainLines entry={entry} coming={coming} keyOf={ownKey} duration={inWords}
        keepCases={(words, cases) => cases.length < total && keepCases(words, cases.length, () => Array.from(cases, (index) => traces[index].case_id))}
        keepValue={filterable && ((value, cases) => <>{" "}<button type="button" className="btn-ghost attribute-breakdown-standout-keep" disabled={busy} title={`Keep only the ${count(cases)} cases with ${entry.key} “${value}”`} aria-label={`Keep the cases with ${entry.key} “${value}”`}
          onClick={() => send({ label: value, value, cases, events: 0, median: null, mean: null }, true)}>Keep</button></>)} />}
      {whole.lookalikes && <LookalikeStepsNote kind="value" column={whole.key} activities={whole.lookalikes} busy={busy}
        onMerge={onMergeValues ? (groups) => onMergeValues(whole.key, groups) : undefined} />}
      {entry.values.length > 0 && (
        <CardRows className="activity-table-scroll">
          <table className="activity-table attribute-breakdown-table">
            <thead>
              <tr><th>{entry.key}</th><th className="num">Cases</th><th className="num">Share</th>{all && <th className="num" title={`Share of all ${count(all.cases)} cases of the log`}>Of all cases</th>}<th className="num">Events</th>{reach && <th className="num" title={reach.end === null ? "Those of each row's cases that are over; the others have no end yet" : `Of each row's cases that are over, those that get to “${reach.end}”; the others leave off on the way`}>{reach.end === null ? "Finished" : <>Get to “{cutName(reach.end)}”</>}</th>}
                {timed && <><th className="num" title={timesOfThose}>Median duration</th><th className="num" title={timesOfThose}>Mean duration</th></>}
                {showWorth && <th className="num" title={`The ${amount!.label} of each row's cases added up`}>{amount!.label}, total</th>}
                {stepName !== null && <><th className="num" title={`Typical time from the case's step before to “${stepName}”`}>Before it</th><th className="num" title={`Typical time from “${stepName}” to the case's next step`}>To the next step</th></>}
                {filterable && <th aria-label="Filter" />}</tr>
            </thead>
            <tbody>
              {(showAll ? entry.values : entry.values.slice(0, shownRows)).map((row) => (
                <Fragment key={row.value}><tr className={row.period ? "attribute-breakdown-period" : undefined}>
                  <td className="attribute-breakdown-value">{row.label}<span className="attribute-breakdown-tools">{renamable(row) && <button type="button" className="btn-ghost timing-rename-toggle" disabled={busy}
                    aria-expanded={renaming === renameId(row)} aria-label={`Rename or merge “${row.label}”`}
                    title={`Give the value another name, or another value's name to merge the two (every view, filter and download then uses it)`}
                    onClick={() => setRenaming(renaming === renameId(row) ? null : renameId(row))}>Rename…</button>}
                    {overTime && !row.band && !row.period && !row.item && !row.picked && <button type="button" className="btn-ghost timing-rename-toggle" aria-label={`“${row.label}” over time`}
                      title={`Work over time on the Timeline, split by ${entry.key} with “${row.label}” alone`} onClick={() => overTime(entry.level, entry.key, row.value)}>Over time</button>}
                    {onCompare && stepName === null && row.cases < total && <button type="button" className="btn-ghost timing-rename-toggle" aria-label={`Compare the ${casesWith(row)} with the others`}
                      title={`The ${casesWith(row)} beside the others: how long they take, where the difference comes from, what each does`} onClick={() => onCompare(entry.level, entry.key, row.value)}>Compare</button>}</span></td>
                  <td className="num">{count(row.cases)}</td>
                  <ShareCell cases={row.cases} total={total} all={all ? allOf(row) : null} whole={all?.cases ?? 0} />
                  {all && <WholeShareCell cases={allOf(row)} whole={all.cases} />}
                  <td className="num">{count(row.events)}</td>
                  {reach && <td className="num" title={`${count(reach.rows.get(row)?.got ?? 0)} of ${count(reach.rows.get(row)?.cases ?? 0)} cases`}>{share(reach.rows.get(row)?.got ?? 0, reach.rows.get(row)?.cases ?? 0)}</td>}
                  {timed && <><td className="num">{duration((reach?.rows.get(row) ?? row).median)}</td>
                  <td className="num">{duration((reach?.rows.get(row) ?? row).mean)}</td></>}
                  {showWorth && <td className="num" title={row.amount?.cases ? `${amountShare(row.amount.total, worth.total) === null ? "" : `${share(row.amount.total, worth.total)} of the ${amount!.label} of all these cases; `}an average of ${amountText(row.amount.total / row.amount.cases)} a case` : "None of these cases has one"}>{row.amount?.cases ? amountText(row.amount.total) : "–"}</td>}
                  {stepName !== null && <><td className="num">{duration(row.before ?? null)}</td><td className="num">{duration(row.after ?? null)}</td></>}
                  {filterable && (
                    <td className="attribute-breakdown-actions">
                      <button type="button" className="btn-ghost" disabled={busy || keepBlocked(row) !== null}
                        title={keepBlocked(row) ?? `Keep only the ${caseOnStep ? "" : `${count(row.cases)} `}${casesWith(row)}`}
                        onClick={() => send(row, true)}>Keep</button>
                      <button type="button" className="btn-ghost" disabled={busy || keepBlocked(row) !== null}
                        title={keepBlocked(row) ?? `Leave out the ${caseOnStep ? "" : `${count(row.cases)} `}${casesWith(row)}`}
                        onClick={() => send(row, false)}>Leave out</button>
                      {stepsWith(row) && <StepsOnlyButton of={stepsText(row)} open={stepsFor === renameId(row)} busy={busy} onToggle={() => setStepsFor(stepsFor === renameId(row) ? null : renameId(row))} />}
                    </td>
                  )}
                </tr>
                {renamable(row) && renaming === renameId(row) && <tr className="timing-rename-row"><td colSpan={columns}><StepRenameAction name={row.value}
                  names={entry.values.map((other) => other.value)} busy={busy} startOpen onCancel={() => setRenaming(null)}
                  onRename={(to) => { setRenaming(null); onRenameValue!(entry.key, row.value, to); }} /></td></tr>}
                {stepsFor === renameId(row) && stepsWith(row) && <tr className="timing-rename-row"><td colSpan={columns}><StepsOnlyChoice of={stepsText(row)} steps={stepsWith(row)!} traces={traces} activities={activities} busy={busy}
                  onFilterSteps={(steps, keep) => { keepWhole(); onFilterSteps!(steps, keep); }} onCancel={() => setStepsFor(null)} /></td></tr>}
                </Fragment>
              ))}
              {!showAll && entry.values.length > shownRows && (
                <tr className="attribute-breakdown-more"><td colSpan={columns}>
                  <button type="button" className="btn-ghost" onClick={() => setAll(true)}>Show all {count(entry.values.length)} values</button>
                </td></tr>
              )}
              {(showAll || entry.values.length <= shownRows) && entry.more && (
                <tr className="attribute-breakdown-more"><td colSpan={columns}>{entry.datePeriod
                  ? <>{count(entry.more.values)} value{entry.more.values === 1 ? "" : "s"} that {entry.more.values === 1 ? "is" : "are"} not a date ({count(entry.more.cases)} cases)</>
                  : <>{count(entry.more.values)} more {entry.list ? "item" : "value"}{entry.more.values === 1 ? "" : "s"} with fewer cases ({count(entry.more.cases)} cases in all)</>}</td></tr>
              )}
            </tbody>
          </table>
        </CardRows>
      )}
      {due && stepName === null && (
        <div className="attribute-breakdown-due">
          <label className="attribute-breakdown-due-step">
            {entry.key} is{" "}
            <select value={startReading ? "start" : dueStep ?? ""} onChange={(event) => event.target.value === "start" ? setDueReading(START_READING) : setDueStep(event.target.value === "" ? null : Number(event.target.value))}>
              <option value="start">when each case started (against its first event)</option>
              <option value="">the deadline of each case's end (its last event)</option>
              {activities.map((name, index) => <option key={index} value={index}>{`the deadline of “${name}”${index === closestDueStep && dateKind !== "start" ? " (by the column's name)" : ""}`}</option>)}
            </select>
          </label>
          {!startReading && dueStep === null && closestDueStep !== null && (
            <button type="button" className="btn-ghost attribute-breakdown-due-suggest" onClick={() => setDueStep(closestDueStep)}
              title={`${entry.key} sounds like the date of “${activities[closestDueStep]}”: a delivery or payment date is met by its step, not by the case's close`}>
              Read against “{activities[closestDueStep]}”
            </button>
          )}
          <p className="filters-hint">
            {started ? <>
              {entry.key} as when each case started: {count(due[0].cases)} case{due[0].cases === 1 ? "" : "s"} had {due[0].cases === 1 ? "its" : "their"} first event that day, {count(due[1].cases)} later
              {due[1].cases > 0 && due[1].lateBy !== null && due[1].lateBy !== undefined ? ` (typically ${calendarDuration(due[1].lateBy)} after it)` : ""}
              {due[2] ? `, ${count(due[2].cases)} had events before it` : ""}.
              {started.toEnd !== null ? ` From ${entry.key} to their last event the cases typically took ${calendarDuration(started.toEnd)}.` : ""}
              {" "}Each case's first event, on the log's clock, against the date as written.
            </> : dueStep === null ? <>
              {entry.key} as each case's deadline: {count(due[0].cases)} case{due[0].cases === 1 ? "" : "s"} ended by it, {count(due[1].cases)} after it
              {due[1].cases > 0 && due[1].lateBy !== null && due[1].lateBy !== undefined ? ` (typically ${calendarDuration(due[1].lateBy)} late)` : ""}.
              {" "}Each case's last event, on the log's clock, against the date as written (a date alone counts until the end of its day).
            </> : <>
              {entry.key} as the deadline of “{activities[dueStep]}”: {count(due[0].cases)} case{due[0].cases === 1 ? "" : "s"} reached it by the date, {count(due[1].cases)} after it
              {due[1].cases > 0 && due[1].lateBy !== null && due[1].lateBy !== undefined ? ` (typically ${calendarDuration(due[1].lateBy)} late)` : ""}
              {due[2] ? `, ${count(due[2].cases)} without it` : ""}.
              {" "}The last time each case reached “{activities[dueStep]}”, on the log's clock, against the date as written (a date alone counts until the end of its day).
            </>}
          </p>
          <CardRows className="activity-table-scroll">
            <table className="activity-table attribute-breakdown-table">
              <thead>
                <tr><th>Against {entry.key}</th><th className="num">Cases</th><th className="num">Share</th>{all && <th className="num" title={`Share of all ${count(all.cases)} cases of the log`}>Of all cases</th>}<th className="num">Median duration</th><th className="num">Mean duration</th><th className="num">{started ? `First event typically` : "Typically late by"}</th>{filterable && <th aria-label="Filter" />}</tr>
              </thead>
              <tbody>
                {due.map((row) => (
                  <tr key={row.value}>
                    <td className="attribute-breakdown-value">{row.label}</td>
                    <td className="num">{count(row.cases)}</td>
                    <ShareCell cases={row.cases} total={total} all={all ? wholeCases(all, entry, row) : null} whole={all?.cases ?? 0} />
                    {all && <WholeShareCell cases={wholeCases(all, entry, row)} whole={all.cases} />}
                    <td className="num">{duration(row.median)}</td>
                    <td className="num">{duration(row.mean)}</td>
                    <td className="num">{row.value === "after" || row.value === "step-after" ? calendarDuration(row.lateBy ?? null)
                      : row.value === "start-after" && row.lateBy != null ? `${calendarDuration(row.lateBy)} after` : row.value === "start-before" && row.lateBy != null ? `${calendarDuration(row.lateBy)} before` : "—"}</td>
                    {filterable && (
                      <td className="attribute-breakdown-actions">
                        <button type="button" className="btn-ghost" disabled={busy || row.cases === 0 || row.cases === total}
                          title={row.cases === total ? "Every case is in it" : `Keep only the ${count(row.cases)} ${row.picked!.text}`}
                          onClick={() => { keepWhole(); onFilter?.({ key: entry.key, level: entry.level, keep: true, row }); }}>Keep</button>
                        <button type="button" className="btn-ghost" disabled={busy || row.cases === 0 || row.cases === total}
                          title={row.cases === total ? "Every case is in it" : `Leave out the ${count(row.cases)} ${row.picked!.text}`}
                          onClick={() => { keepWhole(); onFilter?.({ key: entry.key, level: entry.level, keep: false, row }); }}>Leave out</button>
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </CardRows>
        </div>
      )}
    </section>
  );
}

/** Round LM-C19: a stand-out's share of the log's other cases (those the filters left out), then of all cases. */
function restText(cases: number, wholeCases: number, total: number, wholeTotal: number): string {
  const others = otherCases(cases, wholeCases, total, wholeTotal);
  if (!others) return `${share(wholeCases, wholeTotal)} of all (${count(wholeCases)})`;
  return `${others.cases > 0 ? share(others.cases, others.of) : "none"} of the other ${count(others.of)}${others.cases > 0 ? ` (${count(others.cases)})` : ""}, ${share(wholeCases, wholeTotal)} of all`;
}

/** A value's share of the cases shown; round LM-C18: marked when it is 5 points or more above or below its share of all cases. */
function ShareCell({ cases, total, all, whole }: { cases: number; total: number; all: number | null; whole: number }) {
  const gap = all !== null && whole > 0 && total > 0 ? cases / total - all / whole : 0;
  const marked = gap >= 0.05 ? "more" : gap <= -0.05 ? "less" : null;
  return (
    <td className={`num${marked ? ` attribute-breakdown-${marked}-common` : ""}`}
      title={marked ? `${marked === "more" ? "More" : "Less"} common in these cases than in the whole log (${share(all!, whole)})` : undefined}>
      {marked === "more" ? "▲ " : marked === "less" ? "▼ " : ""}{share(cases, total)}
    </td>
  );
}

/** Round LM-C18: a value's share of all cases of the log, beside its share of the cases shown. */
function WholeShareCell({ cases, whole }: { cases: number | null; whole: number }) {
  if (cases === null) return <td className="num attribute-breakdown-whole" title="Not known for a range or a period of a column that changes within cases">—</td>;
  return <td className="num attribute-breakdown-whole" title={`${count(cases)} of all ${count(whole)} cases of the log`}>{share(cases, whole)}</td>;
}
