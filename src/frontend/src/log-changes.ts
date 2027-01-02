// Round LM-C103: everything that changed since some day in a log, for Timing and the report: the cases as a whole take
// longer (over-time.ts), a part of them does (part-changes.ts), they do a step or keep a target more or less often
// (share-changes.ts), and round LM-C104: they wait longer somewhere, or are worth more (value-changes.ts).
import { clockStepsSlices } from "./clock-steps";
import { doerCasesWords } from "./change-doers";
import { givenWith } from "./given-late";
import { areUsualColumns, type AttributeBreakdown, type SpanMeasure } from "./attribute-breakdown";
import { bunchSlices } from "./bunches";
import { withDoersSlices } from "./change-doers";
import { handsText, withHandsSlices, type NewHands } from "./change-hands";
import { withHoursSlices } from "./change-hours";
import { clockColumnSlices } from "./clock-columns";
import { closesCases } from "./closing-step";
import { allButSparedSlices, changeBesidesSlices, sparedWords, type ChangeBesides } from "./change-besides";
import { tellsHowFarSlices } from "./as-soon";
import { saysOutcome } from "./case-columns";
import { busySpellCases, busySpellSlices, busySpellTold, type BusySpell } from "./busy-spells";
import { calendarSeconds } from "./calendar-seconds";
import type { CaseGroup } from "./case-groups";
import { helped, type HelpWanted } from "./finding-help";
import { leaverSlices, type Leavers } from "./how-far";
import { originsOf, targetOriginsSlices, withOriginsSlices, type Cause, type ToldCause } from "./change-origins";
import { amountCell, amountKey, chosenAmount, furtherAmounts, type ChosenAmount } from "./case-amounts";
import { caseSpanSlices, partGroupingSlices, type Grouping } from "./case-groups";
import { RUNNING, type TargetResult } from "./case-target";
import { inBrief, inFull, texts, timeWords, type ComparisonText, type Told } from "./compare";
import { changeTold, sinceName, timeOf, type GroupOverview } from "./group-overview";
import { joinedParts, joinedShares } from "./joined-parts";
import { sparedOfWholeSlices, sparedTimeText, withOnlyThoseSlices, withSparedTimesSlices } from "./times-spared";
import { limitChangeSlices, ofLimit, withSpared } from "./limit-changes";
import { lastDoneSlices } from "./last-done";
import type { LogClock } from "./log-clock";
import { casePeriodSlices, logPartSlices, plainText, type CasePeriods, type LogPart } from "./log-parts";
import { bandWords } from "./number-bands";
import { numbersOf } from "./number-list";
import { newSinceSlices } from "./new-steps";
import { countedOfSlices, type LogCases } from "./over-time";
import { onwardChangeSlices } from "./onward-changes";
import { onePart, partChangeSentence, partChangeSlices, partChangeTold, partReasonSlices, type PartChange } from "./part-changes";
import { withSameWorkSlices } from "./same-work";
import { notCutAtEndSlices } from "./cut-at-end";
import { onlyAsTheyLastSlices } from "./passing-values";
import { cameBack } from "./came-back";
import { AS_GOOD_AS_NONE, bitByBit, deedSlices, endChangeSlices, kindChangeSlices, orderChangeSlices, goneWithout, mainlyFrom, originTimes, replacedSteps, shareChangeCases, shareChangeSentence, kindWithEffectTold, shareChangeTold, shareTakesSlices, stepChangeSlices, targetChangeSlices, withStops, type CaseDeed, type ChangeOrigin, type ShareChange } from "./share-changes";
import { withSetDelaysSlices } from "./set-delays";
import { hours, type SheetTable } from "./sheet-export";
import { inChunks, sharedSlices, type Slices } from "./slices";
import { successionCases, successionTold, valueSuccessionSlices, type ValueSuccession } from "./value-succession";
import { amongCases } from "./share-words";
import { renamedMidwaySlices } from "./renamed-midway";
import { same as sameDeed, shareSpellCases, shareSpellSlices, shareSpellTold, type ShareSpell } from "./share-spells";
import { beyondOwnersSlices, onlyWhoCameSlices, ownersSlices } from "./same-owners";
import { waitSpellSlices } from "./wait-spells";
import { slowSpellCases, slowSpellSlices, slowSpellTold, withDaysOffSlices, type SlowSpell } from "./slow-spells";
import { givenAsTheyEnd } from "./values-of-an-end";
import type { Trace } from "./types";
import { spentBetweenSlices, amountChangeSlices, timeChangeSlices, valueChangeSentence, valueChangeTold, type CaseTime, type ValueChange } from "./value-changes";
import { mayBeDated, sinceTheyDidSlices, startedAt, startPlace } from "./since-they-did";
import { ascending } from "./sorted";
import { middleOf } from "./timing-overview";
import { sinceTheyBeganSlices } from "./waits-began";
import { workCalendarSlices, type WorkCalendar } from "./work-calendar";

export interface LogChanges { parts: readonly PartChange[]; steps: readonly ShareChange[]; targets: readonly ShareChange[]; times: readonly ValueChange[]; amounts: readonly ValueChange[];
  /** Round LM-C105: which cases there are more or fewer of, and what the longer or shorter cases of the whole log come from. */
  kinds: readonly ShareChange[]; whole: readonly ChangeOrigin[];
  /** Round LM-C114: who took over the step that most of the whole log's difference goes by before. */
  wholeHands?: NewHands;
  /** Round LM-C129: months in which cases took longer than before and after (slow-spells.ts). */
  spells?: readonly SlowSpell[];
  /** Round LM-C130: months in which far more or fewer cases started, and in which they did something more or less often, than before and after. */
  busy?: readonly BusySpell[];
  passed?: readonly ShareSpell[];
  /** Round LM-C129: the part of the log that all of it lies in: the other cases take as long as before. */
  only?: PartChange;
  /** Round LM-C249: a part without which nothing beyond chance is left of the whole change, or the values it spares. */
  besides?: ChangeBesides;
  /** Round SB: the column that names whose cases they are, where that all cases take longer or shorter since then is no more than whose cases came then. */
  whoCame?: string;
  /** Round LM-C115: since when more or fewer cases go through without staff (system-work.ts). */
  alone?: ShareChange;
  /** Round LM-C115: two steps that changed places. */
  order?: readonly ShareChange[];
  /** Round LM-C123: the steps more or fewer cases go no further than. */
  ends?: readonly ShareChange[];
  /** Round LM-C138: where more or fewer of the cases that come to a step go on from it. */
  onward?: readonly ShareChange[];
  /** Round SB: values that stand in place of others since then, read as one part of the log (value-succession.ts). */
  successions?: readonly ValueSuccession[];
  /** Round OB: what a change may come from, told or not: a target set later asks for no more. */
  causes?: readonly ToldCause[]; }

const NONE: LogChanges = { parts: [], steps: [], targets: [], times: [], amounts: [], kinds: [], whole: [] };

export function* logChangeSlices(traces: readonly Trace[], cases: LogCases, breakdowns: readonly AttributeBreakdown[], clock: LogClock, measure: SpanMeasure, results: readonly TargetResult[] = [], cutAtStart: readonly string[] = [], amount: ChosenAmount | null = null, periods: GroupOverview | null = null, alone: ShareChange | null = null, /** Who else may find it (finding-help.ts). */ wanted?: HelpWanted): Slices<LogChanges> {
  // Round NA: worked out once for Timing and the report.
  const by = [traces, cases.running, cases.later, clock, measure, cutAtStart.length ? cutAtStart : 0, periods, alone, ...amountKey(amount), breakdowns.length, ...breakdowns];
  const found = yield* changesOf(cases.table, by, () => {
    const own = function* () { return yield* sinceTheyCame(yield* ofManyOwners(yield* findLogChanges(traces, cases, breakdowns, clock, measure, cutAtStart, amount, periods, alone), traces, cases, breakdowns, clock, measure, periods), cases, clock, measure); };
    // Round NS: by a helper thread, which knows of no marks of who is a system, and goes by the usual columns and the amount picked.
    const usual = wanted && !alone && areUsualColumns(traces, breakdowns, measure) && sameAmount(amount, chosenAmount(cases.table.amounts));
    return usual ? changesByHelper(wanted, own, clock) : own();
  });
  // Round OB: nothing else goes by the targets: with one set, 3 million events were gone through again for all of it.
  return results.length ? yield* withTargetsOf(cases.table, [...by, ...results], () => withTargets(found, traces, cases, breakdowns, clock, measure, results, amount)) : found;
}
/** Round SF: with the changed shares of steps long after the start dated by when the cases came there (since-they-did.ts). Last, as everything before goes by when the cases started. */
function* sinceTheyCame(found: LogChanges, given: LogCases, clock: LogClock, measure: SpanMeasure): Slices<LogChanges> {
  if (!found.steps.some(mayBeDated)) return found;
  const cases = yield* underNewNames(yield* countedOfSlices(given)), when = yield* casePeriodSlices(cases.table, clock, measure, cases.later);
  return when ? yield* sinceTheyDidSlices(found, cases, when, clock) : found;
}
/** Round RZ: without what lies in whose cases they are, where a patient has a hundred of them (same-owners.ts). */
function* ofManyOwners(found: LogChanges, traces: readonly Trace[], cases: LogCases, breakdowns: readonly AttributeBreakdown[], clock: LogClock, measure: SpanMeasure, periods: GroupOverview | null): Slices<LogChanges> {
  const own = yield* ownersSlices(traces, breakdowns), owners = own ?? (yield* bunchSlices(cases.table)), when = owners && (yield* casePeriodSlices(cases.table, clock, measure, cases.later));
  if (!when) return found;
  const { only, ...held }: LogChanges = yield* beyondOwnersSlices(found, owners!, cases, when, when.seconds, measure, breakdowns.reduce((sum, { values }) => sum + values.length, 0) * cases.table.names.length);
  // Round SB: and that all cases take longer since then: of customers who order in bursts, each quick or slow to pay, five logs in twelve without any difference said so.
  if (only && held.parts.includes(only)) return { ...held, only };
  return own && periods?.change && (yield* onlyWhoCameSlices(owners!, when, periods)) ? { ...held, whoCame: owners!.label } : held;
}
const changesOf = sharedSlices<LogChanges>(), withTargetsOf = sharedSlices<LogChanges>();
const sameAmount = (one: ChosenAmount | null, other: ChosenAmount | null) => { const key = amountKey(other); return amountKey(one).every((part, at) => part === key[at]); };

/** What a helper thread found, or `own`. */
function* changesByHelper(wanted: HelpWanted, own: () => Slices<LogChanges>, clock: LogClock): Slices<LogChanges> {
  const found = yield* helped("changes", wanted, own, clock);
  eachObject(found, (item) => { const { holds } = item; if (holds instanceof Uint8Array) item.holds = (index: number) => (holds[index >> 3] >> (index & 7) & 1) === 1; });
  return found;
}
/**
 * Round NS: the changes as a thread can send them: whether a group holds a case is a bit for each of the `cases` there.
 * Round TB: what else a group can be asked (`inEvent`) is for finding the changes alone and stays here. No function can be sent: since groups have that
 * one, whatever changed for some person or some value of a step was found once more by the page, 7 s of its time on a million events.
 */
export function changesToSend(changes: LogChanges, cases: number): LogChanges {
  const bitsOf = (holds: (index: number) => boolean) => { const bits = new Uint8Array(cases + 7 >> 3); for (let index = 0; index < cases; index++) if (holds(index)) bits[index >> 3] |= 1 << (index & 7); return bits; };
  return eachObject(changes, (item) => { if (typeof item.holds === "function") item.holds = bitsOf(item.holds as (index: number) => boolean); for (const key of Object.keys(item)) if (typeof item[key] === "function") delete item[key]; }, new Map());
}
/** Every plain object within a value, each once; with `copies` those of a copy of it, in which what was one object still is one. */
function eachObject<T>(value: T, visit: (item: Record<string, unknown>) => void, copies?: Map<object, object>): T {
  const met = copies ?? new Map<object, object>();
  const go = (value: unknown): unknown => {
    if (typeof value !== "object" || value === null || ArrayBuffer.isView(value) || value instanceof Map || value instanceof Set) return value;
    const known = met.get(value);
    if (known) return known;
    const item = (copies ? Array.isArray(value) ? [...value as unknown[]] : { ...value } : value) as Record<string, unknown>;
    met.set(value, item);
    for (const key of Object.keys(item)) { const own = go(item[key]); if (copies) item[key] = own; }
    if (!Array.isArray(item)) visit(item);
    return item;
  };
  return go(value) as T;
}

/** Round LM-C154: a step that got another name midway is no step that went and another that came: read under its new name, as the page offers to. */
function* underNewNames(cases: LogCases): Slices<LogCases> {
  const renamed = yield* renamedMidwaySlices(cases.table);
  if (!renamed.length) return cases;
  const to = new Map(renamed.map((pair) => [pair.from, pair.to]));
  return { ...cases, table: { ...cases.table, steps: cases.table.steps.map((step) => to.get(step) ?? step) } };
}

/** Round OX: the columns whose values say how far a case has come (as-soon.ts). */
function* statusColumnsSlices(columns: readonly LogPart[], table: LogCases["table"]): Slices<ReadonlySet<string>> {
  const found = new Set<string>();
  for (const by of new Set(columns.map((part) => part.by))) if (saysOutcome(by.replace(/^(?:case|event):/, "")) && (yield* tellsHowFarSlices(columns.filter((part) => part.by === by).map(({ cases }) => cases), (index) => table.steps.subarray(table.offsets[index], table.offsets[index + 1])))) found.add(by);
  return found;
}

/** How much of the cases with a value and of those with a step must be the same ones. */
const SAME_CASES = 0.97;
/**
 * Round LM-C307: "Since Sep cases with New Status “Pending Information” take 3.4 days longer" stood above what it was, a region whose branches
 * answer late: that status is what "Information requested" leaves an alert in. A value that changes on the way, or is given to some cases only, and that (nearly) the same cases
 * have as do one step says nothing of its own.
 */
function withoutStepsAgain(parts: readonly LogPart[], breakdowns: readonly AttributeBreakdown[], size: number): LogPart[] {
  const onTheWay = new Set(breakdowns.filter(({ level, perCase, cases }) => level === "event" && (!perCase || cases < SAME_CASES * size)).map(({ key }) => `event:${key}`)), steps = parts.filter(({ by }) => by === "step");
  const same = ({ cases: one }: LogPart, { cases: other }: LogPart) => {
    if (Math.min(one.length, other.length) < SAME_CASES * Math.max(one.length, other.length)) return false;
    let both = 0;
    for (let a = 0, b = 0; a < one.length && b < other.length;) if (one[a] === other[b]) { both++; a++; b++; } else if (one[a] < other[b]) a++; else b++;
    return both >= SAME_CASES * Math.max(one.length, other.length);
  };
  return parts.filter((part) => !part.column || !onTheWay.has(part.by) || !steps.some((step) => same(part, step)));
}

/** The parts of the log a change may be in; those of its columns; and which of them are ranges of an amount. */
function* changeParts(traces: readonly Trace[], { table, running }: LogCases, breakdowns: readonly AttributeBreakdown[], when: CasePeriods, amount: ChosenAmount | null, measure: SpanMeasure, clock: LogClock) {
  // Round SB: two offices put together are one part of the log, before that day and since.
  // Round SR: and that fewer steps are done by the night shift is what comes of a change, and says when they are done.
  const byClock = yield* clockColumnSlices(traces, table, breakdowns, clock);
  const { found: successions, groupings } = yield* valueSuccessionSlices(yield* partGroupingSlices(traces, table, byClock.size ? breakdowns.filter(({ key, level }) => level !== "event" || !byClock.has(key)) : breakdowns), when, (yield* caseSpanSlices(table, when.measure ?? measure)).first);
  const { of, periods } = when, parts = yield* withSameWorkSlices(withoutStepsAgain(yield* logPartSlices(groupings, traces.length), breakdowns, traces.length), table, of, periods.length, running);
  // Round LM-C106: every column that is an amount by its name, the one picked first; `ofAmount`: the parts that are ranges of one.
  const amounts = amount ? [...(amount.difference ? [] : [amount]), ...furtherAmounts(table.amounts, amount)] : [], ofAmount = ({ by }: { by: string }) => amounts.some(({ id }) => id.includes(by)) || Boolean(amount?.id.includes(by));
  // Of what a case does its columns are asked: a step or a person stands for what is done there itself.
  return { parts, columns: parts.filter((part) => part.column), amounts, ofAmount, groupings, successions };
}

/** Round OB: what was found, and since when more or fewer cases keep the targets, with what that comes from. */
function* withTargets(found: LogChanges, traces: readonly Trace[], given: LogCases, breakdowns: readonly AttributeBreakdown[], clock: LogClock, measure: SpanMeasure, results: readonly TargetResult[], amount: ChosenAmount | null): Slices<LogChanges> {
  const cases = yield* underNewNames(yield* countedOfSlices(given)), when = yield* casePeriodSlices(cases.table, clock, measure, cases.later);
  if (!when) return found;
  const { columns, ofAmount } = yield* changeParts(traces, cases, breakdowns, when, amount, measure, clock), targets = yield* targetChangeSlices(results, columns, when);
  return targets.length ? { ...found, targets: yield* targetOriginsSlices(targets, found.causes ?? [], cases, when, results, new Set(columns.filter(ofAmount).map(({ group }) => group))) } : found;
}

/** Round LM-C299: "Since Jul cases take 2.5 days less", and below it that those with state “Closed” do: 92% of all, and that a case is closed is why nothing changes. */
const saysOnlyOver = ({ column, group }: LogPart): boolean => column && closesCases(group.name.short);

function* findLogChanges(traces: readonly Trace[], given: LogCases, breakdowns: readonly AttributeBreakdown[], clock: LogClock, measure: SpanMeasure, cutAtStart: readonly string[], amount: ChosenAmount | null, periods: GroupOverview | null, alone: ShareChange | null): Slices<LogChanges> {
  // Round TF: of its own, as what is worked out more than once below is kept by it (timeNumbers).
  const cases = { ...yield* underNewNames(yield* countedOfSlices(given)) }, when = yield* casePeriodSlices(cases.table, clock, measure, cases.later);
  if (!when) return NONE;
  // Round LM-C166: `ended` holds the durations of the cases that did not leave off on the way, where cases do so all along it, and `timed` those cases only.
  const leavers = yield* leaverSlices(cases.table, cases.running), some = <T extends Int16Array | Float64Array>(values: T, none: number): T => leavers ? values.map((value: number, index: number) => leavers.left[index] ? none : value) as T : values;
  const ended: CasePeriods = leavers ? { ...when, seconds: some(when.seconds, NaN) } : when, timed: CasePeriods = leavers ? { ...ended, of: some(when.of, -1), ended: true } : when, marked = leavers ? { ended: true as const } : {};
  const all = yield* changeParts(traces, cases, breakdowns, when, amount, measure, clock), { amounts, ofAmount } = all;
  // Round OX: the cases with "Open" are other ones on the next day: which there are more of is asked, what those with it do is not.
  const status = yield* statusColumnsSlices(all.columns, cases.table), ofSteps = all.columns.filter(({ by }) => by.startsWith("event:")), atTheEnd = yield* givenAsTheyEnd(ofSteps.map(({ by, cases }) => ({ key: by.slice(6), cases })), traces, cases.table), ofAnEnd = new Set(ofSteps.filter((_, at) => atTheEnd[at])), lasting = (part: LogPart) => !status.has(part.by) && !ofAnEnd.has(part), columns = all.columns.filter(lasting), parts = yield* allButSparedSlices(periods, all.parts.filter((part) => lasting(part) && !saysOnlyOver(part)), columns.filter((part) => !ofAmount(part) && !saysOutcome(part.by.replace(/^(?:case|event):/, ""))), ended);
  // Round LM-C115: where a step moved, whatever is timed from or to it, or to the one it passed, is timed otherwise since then: only its own new wait is news, once, of all of them.
  // Round LM-C279: but where that only follows from a longer wait, the wait is told.
  const order: ShareChange[] = [], turned: ShareChange[] = [];
  // Round SZ: a bill sent after three days instead of five comes before other steps more often: that it comes sooner is said of it.
  const byTheClock = yield* clockStepsSlices(cases.table);
  for (const change of (yield* orderChangeSlices(cases, when, columns)).filter(({ deed }) => deed.kind !== "order" || !byTheClock.has(deed.step) && !byTheClock.has(deed.then))) ((yield* laterAnyway(change, cases.table, when)) ? turned : order).push(change);
  // Round SC: nor that "New price" comes 52 days after the start, 172 before, where the step is new since July: who came in January could only wait for there to be one.
  const newSince = yield* newSinceSlices(cases.table);
  const follows = ({ from, to }: CaseTime, since: number, part: boolean) => !Number.isNaN(newSince[to]) || order.some(({ deed, at, moved }) => { const has = (step: number) => from === step || to === step; return deed.kind === "order" && Math.abs(at - since) <= 1 && (has(deed.step) || has(deed.then)) && (part || !has(moved!)); });
  const slower: PartChange[] = [], steps: ShareChange[] = [];
  const told = joinedParts((yield* partChangeSlices(cases, parts, timed)).map((change) => ({ change, part: parts.find((part) => part.group === change.group)! })), parts);
  for (const { change, part } of told) {
    const own = yield* partReasonSlices(cases, part, change, timed, measure), reasons = own.reasons?.filter((time, at) => !at || !order.some(({ deed }) => deed.kind === "order" && [time.from, time.to].some((step) => step === deed.step || step === deed.then)));
    slower.push({ ...own, ...(reasons ? { reasons } : {}), ...marked });
  }
  // Round LM-C128: a limit that moved is told as one, not as what follows for the cases it spares.
  const limits = yield* limitChangeSlices(traces, cases, breakdowns, when);
  steps.push(...limits);
  for (const change of replacedSteps(joinedShares(yield* stepChangeSlices(cases, columns, when, new Set(cutAtStart)), columns))) if (!ofLimit(change, limits)) steps.push(yield* shareTakesSlices(yield* lastDoneSlices(change, cases.table, clock), cases, ended));
  // Round LM-C166: of more that leave off at a step it is told how many get to the end, not that fewer come to the next step as well.
  const less = joinedShares(yield* endChangeSlices(cases, columns, when, steps), columns).filter((end) => !turned.some((change) => endsWithOrder(end, change))), stopped = leavers ? null : withStops(steps, less), ends = stopped ? stopped.ends : yield* withReachSlices(less, leavers!.steps, cases, when);
  if (stopped) steps.splice(0, steps.length, ...stopped.steps);
  if (leavers) steps.splice(0, steps.length, ...steps.filter((step) => !ends.some((end) => followsLeaving(step, end, leavers.steps))));
  const kinds: ShareChange[] = [];
  // Larger orders are told as what an order is worth; a column that says which step a case took ("approved by: system") is told as that step. Round LM-C137: of a part's cases as well.
  for (const change of yield* kindChangeSlices(cases, all.columns.filter((part) => !ofAmount(part)), when, status)) if (!steps.some((step) => sameCases(step.behind, change.behind) || saysWhoseStep(change, step, (at) => { const by = all.columns.find(({ group }) => change.deed.kind === "of" && group === change.deed.group)?.by ?? ""; return by.startsWith("event:") && givenWith(traces, by.slice(6), at); }))) kinds.push(yield* shareTakesSlices(change, cases, ended));
  // Round SD: nor that more cases come by the night shift, where they only last longer.
  for (const change of [...kinds]) {
    const by = change.deed.kind === "of" ? change.deed.group : null, id = by && all.columns.find(({ group }) => group === by)?.by;
    if (id?.startsWith("event:") && (yield* onlyAsTheyLastSlices(traces, change, id.slice(6), when))) kinds.splice(kinds.indexOf(change), 1);
  }
  // Round LM-C291: that more requests for Movilidad are refused is why more of them go no further than the decision.
  // Round LM-C308: what only the end of a list of finished cases makes of them (cut-at-end.ts).
  const stops = yield* notCutAtEndSlices(ends.filter((end) => !kinds.some((change) => saysTheSame(change, end))), cases, when);
  for (const list of [steps, kinds]) if (list.length) list.splice(0, list.length, ...(yield* notCutAtEndSlices(list, cases, when)));
  const found: LogChanges = yield* withHandsSlices(yield* withOriginsSlices({
    parts: slower, steps, kinds, ...(stops.length ? { ends: stops } : {}), ...(order.length ? { order } : {}), ...(alone ? { alone: yield* shareTakesSlices(alone, cases, ended) } : {}), targets: [],
    // Where a person or team is slower is told of them; a step's own cases are what the step's change says.
    times: yield* timeChangeSlices(cases, parts.filter((part) => part.by !== "step"), when, measure, follows, clock),
    // Larger orders are no news of the cases with a large order, nor of those with much freight.
    amounts: yield* amountChangeSlices(cases, amounts, columns.filter((part) => !ofAmount(part)), when),
  }, cases, ended, periods, { amounts, measure, ranges: new Set([...columns, ...told.map(({ part }) => part)].filter(ofAmount).map(({ group }) => group)) }), traces, cases, when, periods);
  // Round LM-C283: the cases of whoever does the step there is more of are other ones than before.
  const own = new Map(parts.flatMap((part) => part.by === "resource" ? [[part.group, part.group.id.trim().toLowerCase()] as const] : []));
  if (found.parts.some(({ group }) => own.has(group))) found.parts = yield* notByOwnStepSlices(found.parts, own, cases.table);
  // Round LM-C138: asked last, of the steps nothing is told of yet.
  const onward = joinedShares(yield* onwardChangeSlices(cases, columns, when, [...steps, ...order, ...ends], clock), columns);
  if (onward.length) found.onward = onward;
  if (found.times.length) found.times = yield* apartFromCounts(found.times, cases.table, when);
  found.times = yield* sinceTheyBeganSlices(found.times, cases, when, clock, measure, ({ from, to }) => order.some(({ deed, moved }) => [deed.kind === "order" ? deed.step : -1, deed.kind === "order" ? deed.then : -1, moved].some((step) => step === from || step === to)));
  if (found.times.length) found.times = yield* withDoersSlices(yield* withHoursSlices(found.times, cases.table, when, clock, measure), cases.table, when, clock, measure);
  if (found.times.length) found.times = yield* withSparedTimesSlices(found.times, columns.filter((part) => !ofAmount(part) && !saysOutcome(part.by.replace(/^(?:case|event):/, ""))), cases, when, clock, measure);
  // Round SY: since the town's portal checks the plans, those who apply online are seldom asked for more, and the post takes days: "Since Jun 2026 cases “Applicant” worked on typically spend 5.7 days between
  // “Application received” and “Fee paid”, 55 minutes before" was of more letters among them, each as quick as ever.
  for (const change of [...found.times]) {
    const { value, group, at, periods, origins } = change;
    if (value.kind !== "time" || !group || origins?.length) continue;
    const counted = periods.flatMap(({ usable }, period) => usable ? [period] : []);
    if (yield* onlyOtherCases({ group, within: counted.filter((period) => period >= at), around: counted.filter((period) => period < at) }, columns.filter((part) => !ofAmount(part)), { of: when.of, seconds: yield* spentBetweenSlices(value, cases.table, measure) })) found.times = found.times.filter((other) => other !== change);
  }
  if (found.times.length > 1) found.times = found.times.filter((change) => !madeUpFor(change, found.times));
  // Round LM-C265: what other changes come from is known by now.
  found.kinds = found.kinds.filter((change) => !bitByBit(change, columns));
  const loose = new Set<ShareChange>();
  for (const change of found.order ?? []) if (yield* besideEachOther(change, cases.table, when)) loose.add(change);
  if (found.order?.some((change) => onlyLater(change, found.times, loose.has(change)))) { const order = found.order.filter((change) => !onlyLater(change, found.times, loose.has(change))); if (order.length) found.order = order; else delete found.order; }
  const { parts: held, only } = onlyPart(found, periods, when.periods.map(({ from }) => from), new Set(parts.filter((part) => part.by === "step").map((part) => part.group)));
  found.parts = held;
  // Round LM-C281: a longer wait of all is no news where one part of the log takes longer for it and the others do not (those that go through a step of their own: `notOfPartsSlices`).
  found.times = found.times.filter(({ value, group, median, hours }) => group || hours || value.kind !== "time" || !held.some(({ group: part, mean, others, reasons }) => !part.id.startsWith("through:") && reasons?.some(({ from, to, gap }) => from === value.from && to === value.to && gap * (median[1] - median[0]) > 0) && Math.abs(others[1] - others[0]) <= STILL * Math.abs(mean[1] - mean[0])));
  if (found.times.length && held.length) found.times = yield* notOfPartsSlices(found.times, held, cases.table);
  if (found.times.length && held.length) found.times = yield* notOfSameCasesSlices(found.times, held, cases.table.ids.length);
  const twice = held.filter((part) => onlyThatWait(part, found.times));
  if (twice.length > 1) found.parts = held.filter((part) => !twice.includes(part));
  if (found.parts.length) found.parts = yield* withOnlyThoseSlices(found.parts, columns.filter((part) => !ofAmount(part) && !saysOutcome(part.by.replace(/^(?:case|event):/, ""))), cases, when, clock, measure);
  // A step comes to be taken by a case, a person to work on it: what it is of is a column's to say.
  // Round LM-C131: a log of four years is shown by its quarters; what a bad March was is only seen by month.
  const months = /^cases started in (?:Q\d )?\d{4}$/.test(when.periods[0].name.words) ? yield* casePeriodSlices(cases.table, clock, measure, cases.later, true) : null;
  yield* findSpells(found, cases, columns, columns.filter((part) => !ofAmount(part)), months ?? when, clock, measure, cutAtStart, periods, leavers, all.groupings);
  // Round SB: told by itself where nothing is told of those cases, as that names what they had before.
  const successions = all.successions.filter(({ group }) => !group || ![...found.parts, ...found.times, ...found.amounts, ...shareChanges(found), ...found.spells ?? [], ...found.passed ?? []].some((own) => own.group?.name.words === group.name.words));
  if (successions.length) found.successions = successions;
  if (only) found.only = only;
  else if (periods?.change && !found.whole[0]?.gone) {
    const besides = yield* changeBesidesSlices(periods, held, columns.filter((part) => !ofAmount(part) && !saysOutcome(part.by.replace(/^(?:case|event):/, ""))), ended);
    // Round LM-C285: or the values whose one wait, that most of it is, is as short as before.
    const waitsAsBefore = besides.beyond || besides.spared ? null : yield* sparedOfWholeSlices(periods, columns.filter((part) => !ofAmount(part) && !saysOutcome(part.by.replace(/^(?:case|event):/, ""))), cases, when, clock, measure);
    if (waitsAsBefore) besides.waitsAsBefore = waitsAsBefore;
    if (besides.beyond || besides.spared || waitsAsBefore) found.besides = besides;
  }
  // Round SZ: and that a step comes after fewer days now says why more cases come to it.
  if (found.steps.length) found.steps = yield* withSetDelaysSlices(found.steps, cases.table, when, clock);
  // Which system does the step now is said of all cases already.
  return withSpared(found.alone?.systems && found.alone.systems.step === found.wholeHands?.step ? { ...found, alone: { ...found.alone, systems: undefined } } : found);
}

/** Round SG: one team does all orders of Saxony: that the cases with the team take 8.7 days longer, 5.6 of them for the technician, and that those of Saxony wait as much longer for them were a log's first two lines. From the same step to another one ("the technician comes", "nobody is in") it is the same wait. */
function* notOfSameCasesSlices(times: readonly ValueChange[], parts: readonly PartChange[], size: number): Slices<readonly ValueChange[]> {
  const kept: ValueChange[] = [];
  for (const change of times) {
    const { group, value, also, at, started, median } = change, waits = value.kind === "time" ? [value, ...also] : [];
    const near = !group ? [] : parts.filter((part) => columnOf(part.group) !== columnOf(group) && Math.abs(part.at - (started?.at ?? at)) <= 1 && part.reasons?.some(({ from, to, gap }) => gap * (median[1] - median[0]) > 0 && waits.some((wait) => wait.from === from || wait.to === to)));
    let said = false;
    for (const part of near) {
      let both = 0, either = 0;
      yield* inChunks(size, (from, to) => { for (let index = from; index < to; index++) { const [own, theirs] = [group!.holds(index), part.group.holds(index)]; if (own && theirs) both++; if (own || theirs) either++; } });
      if (onePart(both, either)) { said = true; part.alike ??= { words: group!.name.words, all: both === either }; break; }
    }
    if (!said) kept.push(change);
  }
  return kept;
}

/** The share of the cases with both steps from which on each of the two orders was there before. */
const BOTH_WAYS = 0.1;
/**
 * Round LM-C265: a refund waits five days longer since October, and what is thrown away in the meantime is so before the refund: "since October
 * “Disposed of” comes before “Refunded” in 80% of the cases with both steps, in 26% before" stood below it as a second thing. Where two steps
 * went on side by side all along, and the wait for the one of them that moved changed that way for all cases, or the one from the first of them
 * to the other grew, that is what happened.
 */
function onlyLater({ deed, moved, cases, held, at }: ShareChange, times: readonly ValueChange[], loose = false): boolean {
  if (deed.kind !== "order" || moved === undefined || !loose && Math.min(held[0], cases[0] - held[0]) < BOTH_WAYS * cases[0]) return false;
  const longer = moved === deed.then ? 1 : -1;
  return times.some(({ value, group, at: since, median, also }) => value.kind === "time" && !group && Math.abs(since - at) <= 1 && ((median[1] - median[0]) * longer > 0 && [value, ...also].some(({ to }) => to === moved)
    || median[1] > median[0] && value.from === deed.step && value.to === deed.then));
}

/** Of the cases with both steps in the order of before, the part at most in which the one came right after the other. */
const SELDOM_NEXT = 0.1;
/**
 * Round SV: since June the income of whoever is employed is looked up at once, where papers were asked for and took five days. So it "comes before “Title search ordered” in 44% of
 * the cases with both steps, in 1% before": nobody ever waited for the one to do the other. Two steps that hardly ever came one right after the other went on beside each other.
 */
function* besideEachOther({ deed, group, at }: ShareChange, { offsets, steps }: LogCases["table"], { of }: CasePeriods): Slices<boolean> {
  if (deed.kind !== "order") return false;
  let both = 0, next = 0;
  yield* inChunks(of.length, (from, to) => { for (let index = from; index < to; index++) {
    if (of[index] < 0 || of[index] >= at || group && !group.holds(index)) continue;
    const own = steps.subarray(offsets[index], offsets[index + 1]), one = own.indexOf(deed.then), other = own.indexOf(deed.step);
    if (one < 0 || other < one) continue;
    both++;
    if (other === one + 1) next++;
  } });
  return both >= WITHOUT && next < SELDOM_NEXT * both;
}

/** Of a change, the part that comes of a step, and the part of that step's times that somebody does it, for the cases with that somebody to be the ones with the step. */
const BY_THE_STEP = 0.5, THEIR_OWN = 0.5;
/**
 * Round LM-C283: "since September more of the cases “Support” worked on go through “Address corrected”, so they take 1.1 hours less". Support works
 * on a case to correct its address, or to refund it: that there are more of the first is what changed, and no case is any quicker for it.
 */
function* notByOwnStepSlices(changes: readonly PartChange[], who: ReadonlyMap<CaseGroup, string>, { steps, people }: LogCases["table"]): Slices<PartChange[]> {
  const kept: PartChange[] = [];
  for (const change of changes) {
    const name = who.get(change.group), doer = name === undefined || !people ? -1 : people.names.indexOf(name), more = doer < 0 ? [] : (change.origins ?? []).flatMap(({ deed, of }) => of >= BY_THE_STEP && (deed.kind === "through" || deed.kind === "again") ? [deed.step] : []);
    const times = [0, 0];
    if (more.length) yield* inChunks(steps.length, (from, to) => { for (let at = from; at < to; at++) if (steps[at] === more[0]) times[Number(people!.of[at] === doer)]++; });
    if (!more.length || times[1] < THEIR_OWN * (times[0] + times[1])) kept.push(change);
  }
  return kept;
}

/** Cases without the other step there must be on both sides, and how much of the change their own wait must account for. */
const WITHOUT = 20, ACCOUNTS = 0.6;
/**
 * Round LM-C279: call-outs are invoiced 16 days later since September, and complaints are settled before the invoice in 86% of the cases, in 3%
 * before: nobody settles them first, the invoice is late. Where the cases that never do the other step wait so much longer (or shorter) for the
 * one as well, and the earlier cases would have changed places with that wait, the new order only follows from it.
 */
function* laterAnyway(change: ShareChange, table: LogCases["table"], when: CasePeriods): Slices<boolean> {
  const { deed } = change;
  return deed.kind === "order" && ((yield* waitTurnsThem(change, deed.then, deed.step, 1, table, when)) || (yield* waitTurnsThem(change, deed.step, deed.then, -1, table, when)));
}
/** Of one of the two steps: `way` is 1 where it now comes after the other, -1 where before it. */
function* waitTurnsThem({ group, at, held, cases }: ShareChange, step: number, other: number, way: 1 | -1, { offsets, steps, ends }: LogCases["table"], { of }: CasePeriods): Slices<boolean> {
  const waits: number[][] = [[], []], apart: number[] = [];
  yield* inChunks(of.length, (from, to) => { for (let index = from; index < to; index++) {
    if (of[index] < 0 || group && !group.holds(index)) continue;
    let own = -1, others = -1;
    for (let place = offsets[index]; place < offsets[index + 1]; place++) if (own < 0 && steps[place] === step) own = place; else if (others < 0 && steps[place] === other) others = place;
    if (own < 0) continue;
    if (others >= 0) { const gap = ends[own] - ends[others]; if (of[index] < at && !Number.isNaN(gap)) apart.push(gap); }
    else if (own > offsets[index]) { const wait = ends[own] - ends[own - 1]; if (!Number.isNaN(wait)) waits[Number(of[index] >= at)].push(wait); }
  } });
  if (Math.min(waits[0].length, waits[1].length) < WITHOUT || !apart.length) return false;
  const more = middleOf(ascending(waits[1])) - middleOf(ascending(waits[0])), share = (by: number) => apart.reduce((total, gap) => total + Number(way * (gap + by) > 0), 0) / apart.length;
  return share(more) - share(0) >= ACCOUNTS * (held[1] / cases[1] - held[0] / cases[0]);
}
const endsWithOrder = ({ deed: end, group, at, held, cases }: ShareChange, { deed, group: of, at: since }: ShareChange): boolean => end.kind === "ends" && deed.kind === "order" && group?.id === of?.id && Math.abs(at - since) <= 1
  && end.step === (held[1] / cases[1] > held[0] / cases[0] ? deed.then : deed.step);

/** How much of what the cases through a step take longer a wait must account for, for them to be told by the wait alone. */
const ITS_WAIT = 0.6;
/**
 * Round LM-C286: a town decides on objections in 43 days since August, 21 before. That stood there three times: "cases going through “Objection
 * refused” take 16.5 days longer, 17.7 days of it the wait for it", the same of “Objection upheld”, and the wait itself. Who goes through a step
 * is no part of the log of its own where the wait for that step is longer for all of them.
 */
const onlyThatWait = ({ group, at, mean, reasons }: PartChange, times: readonly ValueChange[]): boolean => {
  const [most] = reasons ?? [], longer = mean[1] - mean[0];
  return group.id.startsWith("through:") && most !== undefined && most.gap * longer > 0 && Math.abs(most.gap) >= ITS_WAIT * Math.abs(longer) && times.some(({ value, also, group: of, at: since, median }) =>
    !of && value.kind === "time" && Math.abs(since - at) <= 1 && (median[1] - median[0]) * longer > 0 && [value, ...also].some(({ from, to }) => from === most.from && to === most.to));
};

/** So much of the cases that take a time must be the same for a change of it to be the same one. */
const SAME_ONES = 0.9;
/**
 * Round LM-C251: every street light is repaired by one firm, which takes a week longer since August: that its cases do was told, by
 * the wait for the repair, and below it that those of street lights wait longer for the repair, as if there were two things. Who does the step now is said of the wait: then it stays.
 */
function* notOfPartsSlices(times: readonly ValueChange[], parts: readonly PartChange[], { ids, offsets, steps }: LogCases["table"]): Slices<ValueChange[]> {
  const out: ValueChange[] = [];
  for (const change of times) {
    const { value, group, at, median, also, hands } = change, near = value.kind === "time" && group && !also.length && !hands ? parts.filter((part) => Math.abs(part.at - at) <= 1 && part.reasons?.some(({ from, to, gap }) => from === value.from && to === value.to && gap * (median[1] - median[0]) > 0)) : [];
    let same = false;
    if (value.kind === "time" && value.from !== null && value.to !== null) for (const part of near) {
      let both = 0, either = 0;
      yield* inChunks(ids.length, (lower, upper) => { for (let index = lower; index < upper; index++) {
        const own = group!.holds(index), theirs = part.group.holds(index);
        if (!own && !theirs) continue;
        const took = steps.subarray(offsets[index], offsets[index + 1]);
        if (!took.includes(value.from!) || !took.includes(value.to!)) continue;
        either++; both += Number(own && theirs);
      } });
      same ||= both >= SAME_ONES * either;
    }
    if (!same) out.push(change);
  }
  return out;
}

/** Whether fewer (more) cases come to a step since more (fewer) of them leave off at one before it. */
function followsLeaving({ deed, group, at, cases, held }: ShareChange, end: ShareChange, way: readonly number[]): boolean {
  const rise = held[1] / cases[1] - held[0] / cases[0], from = end.deed.kind === "ends" ? way.indexOf(end.deed.step) : -1;
  return deed.kind === "through" && from >= 0 && way.indexOf(deed.step) > from && group?.id === end.group?.id && Math.abs(at - end.at) <= 1 && Math.sign(rise) === -Math.sign(end.held[1] / end.cases[1] - end.held[0] / end.cases[0]);
}

/** The changes in where cases leave off with how many get to the end of the way, before and since. */
function* withReachSlices(ends: readonly ShareChange[], way: readonly number[], { table: { offsets, steps }, running }: LogCases, { of }: CasePeriods): Slices<ShareChange[]> {
  const last = way[way.length - 1], out: ShareChange[] = [];
  for (const change of ends) {
    const cases = [0, 0], held = [0, 0];
    if (change.deed.kind === "ends" && way.includes(change.deed.step) && change.deed.step !== last) yield* inChunks(of.length, (from, to) => { for (let index = from; index < to; index++) {
      if (of[index] < 0 || running[index] === RUNNING || !change.periods[of[index]].usable || change.group && !change.group.holds(index)) continue;
      const side = Number(of[index] >= change.at);
      cases[side]++;
      for (let at = offsets[index + 1] - 1; at >= offsets[index]; at--) if (steps[at] === last) { held[side]++; break; }
    } });
    out.push(cases[0] && cases[1] ? { ...change, reach: { step: last, shares: [held[0] / cases[0], held[1] / cases[1]] } } : change);
  }
  return out;
}

/**
 * Round LM-C138: two reviews are asked for instead of three, and the first of them comes later, as the first of two does:
 * nobody takes longer. A wait for a step that is done so much more or less often since then is not told where it is only that.
 * Round LM-C139: nor are the times from one review to the next, of which there is one less.
 */
function* apartFromCounts(times: readonly ValueChange[], { offsets, steps }: LogCases["table"], { of }: CasePeriods): Slices<ValueChange[]> {
  const kept: ValueChange[] = [];
  for (const change of times) {
    const { value, group, at, median } = change, cases = [0, 0], done = [0, 0];
    if (value.kind === "time") yield* inChunks(of.length, (from, to) => { for (let index = from; index < to; index++) {
      if (of[index] < 0 || group && !group.holds(index)) continue;
      let own = 0;
      for (let event = offsets[index]; event < offsets[index + 1]; event++) if (steps[event] === value.to) own++;
      if (own) { cases[Number(of[index] >= at)]++; done[Number(of[index] >= at)] += own; }
    } });
    const [before, since] = done.map((own, side) => own / Math.max(1, cases[side]));
    if (Math.max(before, since) < MORE_OFTEN * Math.min(before, since) || since > before === median[1] > median[0] && !(value.kind === "time" && value.from === value.to)) kept.push(change);
  }
  return kept;
}
const MORE_OFTEN = 1.25;

/**
 * Round SY: a fire officer answers a week later, and the assessment, which waits for the neighbours' two weeks as well, is written as soon as ever: "3.9 days between “Fire safety approved” and “Assessment written”,
 * 8.2 before" is what is left of that wait, not that anybody got quicker. Whether a wait became shorter only as the one right before it, of the same cases and since then, became longer by more.
 */
const madeUpFor = (change: ValueChange, times: readonly ValueChange[]): boolean => {
  const { value, group, at, median } = change, gap = median[1] - median[0];
  return value.kind === "time" && gap < 0 && times.some((other) => other.value.kind === "time" && other.value.to === value.from && other.group?.name.words === group?.name.words && Math.abs(other.at - at) <= 1 && other.median[1] - other.median[0] > -gap);
};

/**
 * Round LM-C142: "Since Nov 2025 cases with Niederlassung “Hamburg” take 5.7 days longer" and, of the same cases, "started in Nov to Dec 2025 took 5.7 days
 * longer than those before and after": the first months of what lasts are no spell that passed.
 */
function beginsChange({ group, from, mean }: SlowSpell, { parts }: LogChanges, whole: GroupOverview | null): boolean {
  const lasting = group ? parts.filter((part) => part.group === group || part.group.id === group.id || part.joined?.includes(group)) : whole?.change ? [whole.change] : [];
  return lasting.some((change) => Math.sign(change.mean[1] - change.mean[0]) === Math.sign(mean[1] - mean[0]) && Math.abs(Date.parse(change.from) - Date.parse(from)) <= A_MONTH);
}
const A_MONTH = 31 * 86_400_000;

/** Round LM-C322: from this part of a spell's gap on it is told by which cases came, where the cases beside it with the same value are so many. */
const BY_KIND = 0.6, BESIDE_IT = 20;
/**
 * Round LM-C322: "Outpatients of the week of 2 February took 2.2 days less than those before and after" was the first thing said of a hospital's scans:
 * that week had a few MRIs less, which wait for 11 days and all others for one. Where cases like those that came took as long before and after, no week was
 * quicker. How long a value's cases take is asked of those beside the spell only: a lot that came within it explains nothing.
 */
function* onlyOtherCases({ group, within, around }: Pick<SlowSpell, "group" | "within" | "around">, columns: readonly LogPart[], { of, seconds }: Pick<CasePeriods, "of" | "seconds">): Slices<boolean> {
  const inside = new Set(within), beside = new Set(around), all = [0, 0], cases = [0, 0], side = new Int8Array(of.length).fill(-1);
  yield* inChunks(of.length, (from, to) => { for (let index = from; index < to; index++) {
    if (of[index] < 0 || Number.isNaN(seconds[index]) || group && !group.holds(index)) continue;
    const at = inside.has(of[index]) ? 1 : beside.has(of[index]) ? 0 : -1;
    if (at >= 0) { side[index] = at; cases[at]++; all[at] += seconds[index]; }
  } });
  if (!cases[0] || !cases[1]) return false;
  const usual = all[0] / cases[0], gap = all[1] / cases[1] - usual, shifted = new Map<string, number>();
  for (const { by, column, cases: own, toCome } of columns) {
    if (!column || toCome || saysOutcome(by.slice(by.indexOf(":") + 1))) continue;
    yield;
    let sum = 0, before = 0, since = 0;
    for (let at = 0; at < own.length; at++) { const index = own[at]; if (side[index] === 0) { before++; sum += seconds[index]; } else if (side[index] === 1) since++; }
    if (before >= BESIDE_IT) shifted.set(by, (shifted.get(by) ?? 0) + (sum / before - usual) * (since / cases[1] - before / cases[0]));
  }
  return [...shifted.values()].some((moved) => moved / gap >= BY_KIND);
}

/** From this part of a slow spell on, what cases did then is all there is to it. */
const ALL_OF_IT = 0.75;
/** Round LM-C130: what was otherwise for some months and passed again: how many cases came, how long they took and what of that is holidays, and what they did. */
function* findSpells(found: LogChanges, cases: LogCases, columns: readonly LogPart[], kinds: readonly LogPart[], when: CasePeriods, clock: LogClock, measure: SpanMeasure, cutAtStart: readonly string[], whole: GroupOverview | null, leavers: Leavers | null, groupings: readonly Grouping[]): Slices<void> {
  const took = leavers ? { ...when, seconds: when.seconds.map((seconds, index) => leavers.left[index] ? NaN : seconds) } : when, timed = leavers ? { ...took, of: when.of.map((at, index) => leavers.left[index] ? -1 : at) } : when;
  // Round SH: what is as before again by the end of the log is told as the months it was otherwise, where these are clear.
  const changed = [...found.steps, ...found.ends ?? [], ...found.kinds], again = changed.flatMap((change) => { const from = change.limit || change.lastDone ? null : cameBack(change); return from === null ? [] : [{ change, turn: { ...change, at: from, periods: change.periods.map((period, at) => at < change.at ? { ...period, usable: false } : period) } }]; });
  // A list of cases that are over has fewer of the long ones at its end, which is no way back either.
  const turned = new Set(yield* notCutAtEndSlices(again.map(({ turn }) => turn), cases, when)), back = again.filter(({ turn }) => turned.has(turn)).map(({ change }) => change);
  const passed = yield* shareSpellSlices(cases, columns, kinds, took, new Set(cutAtStart), changed.filter((change) => !back.includes(change)), groupings, back), slow = (yield* slowSpellSlices(cases, columns, timed, measure)).filter((spell) => !beginsChange(spell, found, whole));
  const over = (change: ShareChange) => back.includes(change) && passed.some((spell) => sameDeed(spell.deed, change.deed) && (!spell.group || spell.group === change.group));
  found.steps = found.steps.filter((change) => !over(change));
  found.kinds = found.kinds.filter((change) => !over(change));
  if (found.ends) { const ends = found.ends.filter((change) => !over(change)); if (ends.length) found.ends = ends; else delete found.ends; }
  let calendar: WorkCalendar | null = null;
  const daysOff = function* (): Slices<readonly string[]> { return (calendar ??= yield* workCalendarSlices(cases.table, clock)).daysOff; };
  const busy = yield* busySpellSlices(when, daysOff, kinds);
  const spells: SlowSpell[] = [];
  for (const spell of slow) {
    if (yield* onlyOtherCases(spell, columns, took)) continue;
    // In working hours the days off are left out already.
    const own = measure === calendarSeconds ? yield* withDaysOffSlices(spell, cases.table, timed, yield* daysOff(), clock) : spell, causes: Cause[] = [];
    for (const { deed, within, group } of passed) if ((!group || group === spell.group) && deed.kind !== "ends" && within.some((at) => spell.within.includes(at))) causes.push({ deed, does: yield* deedSlices(deed, cases.table) });
    const inside = new Set(spell.within), beside = new Set(spell.around), origins = causes.length ? yield* originsOf(took.seconds, numbersOf(Int8Array, took.of, (at, index) => at < 0 || Number.isNaN(took.seconds[index]) || spell.group && !spell.group.holds(index) ? -1 : inside.has(at) ? 1 : beside.has(at) ? 0 : -1), causes, 2) : [];
    // What more cases did then is all there is to it: one finding.
    const same = origins.length === 1 && origins[0].of >= ALL_OF_IT ? passed.find((share) => share.deed === origins[0].deed && share.group === spell.group && spell.within.every((at) => share.within.includes(at))) : undefined;
    if (same?.takes) same.slows = spell.mean[1] - spell.mean[0];
    else spells.push({ ...own, ...(origins.length ? { origins } : {}), ...(leavers ? { ended: true as const } : {}) });
  }
  // Round ST: the months cases waited longer at one place, where neither how long they took nor what changed for good says it already.
  for (const { spell, spent, instead } of yield* waitSpellSlices(cases, kinds.filter((part) => part.by !== "step"), timed, measure, found.times)) {
    const { wait, within, group, mean } = spell, longer = mean[1] > mean[0];
    const said = spells.some((own) => own.within.some((at) => within.includes(at)) && own.reasons.some((reason) => (reason.from === wait!.from || reason.to === wait!.to) && reason.gap > 0 === longer));
    const begins = found.times.some(({ value, at, started, group: part }) => value.kind === "time" && value.to === wait!.to && (!part || part === group) && Math.abs((started?.at ?? at) - within[0]) <= 1);
    // Round SY: what has passed again is told as the months it was so, not as what is so since.
    if (instead) found.times = found.times.filter((change) => change !== instead);
    if (said || begins && !instead || (yield* onlyOtherCases(spell, columns, { of: timed.of, seconds: spent }))) continue;
    const { off } = measure === calendarSeconds ? yield* withDaysOffSlices(spell, cases.table, timed, yield* daysOff(), clock) : spell;
    if (!off) spells.push(spell);
  }
  if (spells.length) found.spells = spells;
  if (busy.length) found.busy = busy;
  // Which cases the additional ones were is said with how many came.
  const left = passed.filter(({ deed, group, within }) => group || deed.kind !== "of" || !busy.some((spell) => spell.kind?.group === deed.group && within.some((at) => spell.within.includes(at))));
  if (left.length) found.passed = left;
}

/** One finding of months that passed: its sentence, its cases as the filters name them, and its periods. */
export interface PassedSpell {
  text: ComparisonText[]; told: Told; cases: string; from: string; behind: Int32Array;
  figure: "cases" | "time" | "share"; /** Round ST: the middle one of each period's cases, not their average. */ typical?: true; of: readonly [number, number]; values: readonly [number, number];
  /** What its bars show. */
  what: string;
  periods: readonly { name: string; cases: number; value: number; held?: number; usable: boolean; within: boolean }[];
  /** Round QH: whose cases it comes from (share-spells.ts), as "cases with SupplierLot “L-0417”"; and that it is of little weight. */
  because?: string;
  slight?: boolean;
}
/** Those that say how many cases came and how long they took are told before what changed for good, the others (what the cases did or were) after it. */
export const passedSpells = (changes: LogChanges, names: readonly string[], duration: (seconds: number) => string): readonly PassedSpell[] => allPassed(changes, names, duration, true);
export const passedShares = (changes: LogChanges, names: readonly string[], duration: (seconds: number) => string): readonly PassedSpell[] => allPassed(changes, names, duration, false);
const allPassed = ({ busy, spells, passed, successions }: LogChanges, names: readonly string[], duration: (seconds: number) => string, first: boolean): PassedSpell[] => [
  ...(first && busy || []).map((spell): PassedSpell => ({ ...said(busySpellTold(spell)), cases: busySpellCases(spell), from: spell.from, behind: spell.behind, figure: "cases", of: spell.cases, values: spell.mean, what: "Cases started", periods: spell.periods.map((row) => ({ ...row, value: row.cases })) })),
  ...(spells ?? []).filter(({ wait }) => first === !wait).map((spell): PassedSpell => ({ ...said(slowSpellTold(spell, names, duration)), cases: slowSpellCases(spell), from: spell.from, behind: spell.behind, figure: "time", ...(spell.wait ? { typical: true as const } : {}), of: spell.cases, values: spell.mean, what: spell.wait ? `Typical time ${timeWords(spell.wait, names)}${spell.group ? ` of the ${spell.group.name.words}` : ""}, by when the cases started` : `Average duration of the ${spell.group?.name.words ?? "cases"}, by when they started`, periods: spell.periods.map((row) => ({ ...row, value: row.mean })) })),
  ...(first ? [] : successions ?? []).map((own): PassedSpell => ({ ...said(successionTold(own, duration)), cases: successionCases(own), from: own.day, behind: own.behind, figure: "share", of: own.cases, values: [own.held[0] / own.cases[0], own.held[1] / own.cases[1]], what: `Share of the cases with ${own.label} ${[...own.from, ...own.to].map((value) => `“${value}”`).join(", ")}, by when they started`,
    periods: own.periods.map((row, at) => ({ ...row, value: row.cases ? row.held / row.cases : 0, within: at >= own.at })) })),
  ...(passed ?? []).filter(({ slows }) => first === (slows !== undefined)).map((spell): PassedSpell => ({ ...said(shareSpellTold(spell, names, duration)), cases: shareSpellCases(spell, names), from: spell.from, behind: spell.behind, figure: "share", of: spell.cases, values: [spell.held[0] / spell.cases[0], spell.held[1] / spell.cases[1]], what: "Share of the cases that did, by when they started", periods: spell.periods.map((row) => ({ ...row, value: row.cases ? row.held / row.cases : 0 })), ...(spell.because ? { because: spell.because.group.name.words } : {}), slight: slightSpell(spell) })),
];
/**
 * Round QH: "75% of the cases started in Feb 2025 were ones with weather “dry”, 68% of those before and after" was the first thing said of 330,000 deliveries, before
 * that one version of the app has four times as many cancelled. A few more of one kind of cases for a while, which hardly moves the average, are told last.
 */
const slightSpell = ({ deed, cases, held, takes, slows }: ShareSpell): boolean => {
  const gap = Math.abs(held[1] / cases[1] - held[0] / cases[0]);
  return deed.kind === "of" && slows === undefined && gap < FEW_MORE && (!takes || gap * Math.abs(takes[0] - takes[1]) < HARDLY * Math.min(...takes));
};
const FEW_MORE = 0.1, HARDLY = 0.05;

const said = (told: Told) => ({ told, text: inFull(told) });

/** How much of the whole change lies in the part told of it alone, how little the other cases may have changed, and how many of all cases a step's are for a change of them to be the log's. */
const ALONE = 0.65, STILL = 0.25, NEARLY_ALL = 0.6, MAINLY = 0.55;
/**
 * Round LM-C129: "Since Aug 2025 cases take 1 day longer" over "Since Aug 2025 cases with Category “Travel” take 2.6 days longer, the others 5.7 days as before": the first
 * is the second. And of the nine in ten cases that come to an offer it was said once more what was said of all.
 */
function onlyPart({ parts, whole }: LogChanges, periods: GroupOverview | null, days: readonly (string | undefined)[], steps: ReadonlySet<PartChange["group"]>): Pick<LogChanges, "parts" | "only"> {
  const change = periods?.change;
  if (!change) return { parts };
  const start = days.indexOf(change.from), gap = change.mean[1] - change.mean[0], near = ({ at }: PartChange) => Math.abs(at - start) <= 1;
  const kept = parts.filter((part) => !(steps.has(part.group) && near(part) && Math.sign(part.mean[1] - part.mean[0]) === Math.sign(gap) && part.cases[1] >= NEARLY_ALL * change.cases[1] && (whole.length ? part.origins?.[0]?.deed === whole[0].deed : !part.origins?.length)));
  const only = kept.find((part) => near(part) && part.cases[1] < NEARLY_ALL * change.cases[1] && (part.mean[1] - part.mean[0]) * part.cases[1] / change.cases[1] / gap >= ALONE && Math.sign(gap) * (part.others[1] - part.others[0]) <= STILL * Math.abs(gap));
  return only ? { parts: [only, ...kept.filter((part) => part !== only)], only } : { parts: kept };
}

/**
 * Round LM-C137: the part of the log that most of the whole change lies in, though the others changed as well: "cases take
 * 8.5 days longer" and "cases with Claim type “Total loss” take 13.2 days longer" are told as one in short. Not where the
 * whole change is said to come from something else already.
 */
function mainPart(periods: GroupOverview | null | undefined, { parts, only, whole }: LogChanges): PartChange | undefined {
  const change = periods?.change;
  if (!change || only || whole.length) return undefined;
  const start = periods.rows[change.row].name.short, gap = change.mean[1] - change.mean[0];
  return parts.find((part) => Math.abs(part.periods.findIndex(({ name }) => name === start) - part.at) <= 1
    && (part.mean[1] - part.mean[0]) * part.cases[1] / change.cases[1] / gap >= MAINLY);
}

/**
 * Round LM-C210: "Since Jul cases take 2.6 days longer, 2 days more between “Visit” and “Assessed”" and "since Aug cases with Age of 85 or more
 * typically spend 14 days between “Visit” and “Assessed”, 8 days before" are one change: the wait of a part of the cases that most of the whole lies in.
 */
function mainWait(periods: GroupOverview | null | undefined, changes: LogChanges): ValueChange | undefined {
  const change = periods?.change;
  if (!change || changes.only || changes.whole.length || mainPart(periods, changes)) return undefined;
  const start = periods.rows[change.row].name.short, gap = change.mean[1] - change.mean[0], waits = change.reasons.map(({ time }) => timeOf(periods, time));
  return furtherTimes(periods, changes).find(({ value, group, at, median: [before, since], others, cases, periods: own, started }) => {
    const more = since - before;
    return group && others && value.kind === "time" && waits.some(({ from, to }) => from === value.from && to === value.to) && Math.abs(started ? periods.rows.findIndex(({ name }) => name.short === started.name) - change.row : own.findIndex(({ name }) => name === start) - at) <= 1
      && more * cases[1] / change.cases[1] / gap >= MAINLY && Math.sign(more) * (others[1] - others[0]) <= STILL * Math.abs(more);
  });
}

/**
 * Round LM-C281: "Since Aug 2025 cases take 5.6 days longer, 2.9 days more between “Calibrated” and “Certificate”" of a certificate that has waited nine
 * days since September: those started in August were the first to run into it, and nothing had happened in August. The wait that most of the
 * change goes by, of all cases, where it began in another period than the cases did.
 */
function datedWait(periods: GroupOverview | null | undefined, changes: LogChanges): ValueChange | undefined {
  const change = periods?.change;
  if (!change || changes.only || changes.whole.length || mainPart(periods, changes)) return undefined;
  const start = periods.rows[change.row].name.short, gap = change.mean[1] - change.mean[0], reasons = change.reasons.map(({ time, gap: part }) => ({ ...timeOf(periods, time), part })), [most] = reasons;
  // Longer from whichever step the cases come: the reasons that lead to the same one.
  if (!most || reasons.reduce((sum, { to, part }) => sum + (to === most.to ? part : 0), 0) < MAINLY * gap === gap > 0) return undefined;
  return changes.times.find(({ value, group, since, median, from }) => !group && value.kind === "time" && value.from === most.from && value.to === most.to && since.short !== start && Date.parse(from) > Date.parse(change.from) && (median[1] - median[0]) * gap > 0);
}

/**
 * Round LM-C189: "Since Sep 2026 68% of the cases with Reason “Too late” have Network “Ahlen”" is that more of Ahlen's cases are refused, which
 * is where a reason is given: the step of these very cases has changed, and is told of them. Nor does a reason that comes with the refusal
 * (`comesWith`) say more: "20% go through “Refused”, 6% before. Most of that comes from more cases with Reason “Too late”".
 */
function saysWhoseStep({ deed, group, at, behind }: ShareChange, step: ShareChange, comesWith: (step: number) => boolean): boolean {
  if (deed.kind !== "of" || Math.abs(at - step.at) > 1) return false;
  if (!(group && step.group?.name.words === deed.group.name.words) && !(step.deed.kind === "through" && comesWith(step.deed.step))) return false;
  let both = 0;
  for (let one = 0, other = 0; one < behind.length && other < step.behind.length;) if (behind[one] === step.behind[other]) { both++; one++; other++; } else if (behind[one] < step.behind[other]) one++; else other++;
  return both >= MOSTLY_IN * behind.length;
}
const MOSTLY_IN = 0.6;

/** Round LM-C291: whether a change of what comes of the cases of a part and one of where they stop have the same shares since the same day. */
const SAME_SHARE = 0.02;
function saysTheSame({ group, within, held, cases, at }: ShareChange, end: ShareChange): boolean {
  const of = within?.group ?? group, shares = within?.shares ?? [held[0] / cases[0], held[1] / cases[1]];
  return end.group !== null && of?.id === end.group.id && Math.abs(at - end.at) <= 1 && [0, 1].every((side) => Math.abs(shares[side] - end.held[side] / end.cases[side]) <= SAME_SHARE);
}
/** Whether two lists of cases, in order, are nearly the same. */
function sameCases(a: Int32Array, b: Int32Array): boolean {
  let both = 0;
  for (let at = 0, other = 0; at < a.length && other < b.length;) if (a[at] === b[other]) { both++; at++; other++; } else if (a[at] < b[other]) at++; else other++;
  return both > 0 && both >= 0.8 * (a.length + b.length - both);
}

/** Round LM-C105: since when all cases take longer or shorter, with what that comes from; null without a change. */
export const wholeChangeSentence = (periods: GroupOverview | null | undefined, changes: LogChanges | null | undefined, names: readonly string[], duration: (seconds: number) => string): ComparisonText[] | null => { const told = wholeChangeTold(periods, changes, names, duration); return told && inFull(told); };

export function wholeChangeTold(periods: GroupOverview | null | undefined, changes: LogChanges | null | undefined, names: readonly string[], duration: (seconds: number) => string, shares?: (deed: CaseDeed) => string): Told | null {
  // Where its time goes and what it comes from is said of the part it lies in.
  const only = changes?.only, alone = only && periods?.change?.reasons.every(({ time }) => { const of = timeOf(periods, time); return only.reasons?.some(({ from, to }) => from === of.from && to === of.to); });
  const line = periods ? changeTold(alone || changes?.whole?.[0]?.gone ? { ...periods, change: { ...periods.change!, reasons: [] } } : periods, duration) : null;
  if (line && only) { const from = [" That comes from ", { b: `${only.group.name.words} alone` }, "."]; return { ...line, rest: [...line.rest, ...from], why: from }; }
  const from = line && originTimes(changes?.whole, periods!.change!.mean[1] - periods!.change!.mean[0], names, duration, shares), hands = handsText(changes?.wholeHands, names, false);
  const change = periods?.change, without = line && change && goneWithout(changes?.whole, change.mean, names, duration, "cases", shares);
  if (without) return { head: [`Since ${sinceName(periods!.rows[change.row])} `, { b: `${without[0]} cases` }, ` ${without[1]}`], rest: texts(hands), why: texts(hands) };
  const wait = line && !from && changes ? mainWait(periods, changes) : undefined;
  if (wait) return { ...line!, rest: [...line!.rest, " Most of that comes from ", { b: wait.group!.name.words }, ".", ...texts(hands)] };
  const spared = line && changes?.besides?.spared ? sparedWords(changes.besides.spared, duration) : texts(sparedTimeText({ spared: changes?.besides?.waitsAsBefore }, duration));
  const dated = line && !from && changes ? datedWait(periods, changes) : undefined, step = dated?.value.kind === "time" ? dated.value.from : null;
  if (dated) return { ...line!, rest: [...line!.rest, ` ${step === null ? "It" : `From “${names[step]}” it`} typically takes ${duration(dated.median[1])} `, { b: `since ${dated.since.since ?? dated.since.short}` }, `, ${duration(dated.median[0])} before.`, ...texts(hands), ...spared] };
  if (line && changes?.whoCame) return { ...line, rest: [...line.rest, ` That may only be whose cases came then: counted by ${changes.whoCame}, it is within chance.`] };
  const beyond = line && changes && !from && !mainPart(periods, changes) ? changes.besides?.beyond : undefined;
  if (beyond) return { ...line!, rest: [...line!.rest, " Without the ", { b: beyond.group.name.words }, ", what is left of that is no more than chance.", ...texts(hands)] };
  const why = line && mainlyFrom(from || "", plainText(line.why), changes?.whole, change?.reasons, change ? change.mean[1] - change.mean[0] : 0, change ? (at) => timeOf(periods!, change.reasons[at].time) : undefined);
  return line && { ...line, rest: [...line.rest, ...texts(from, hands), ...spared], why: [...why ? [why] : texts(hands), ...spared] };
}

/** How much more or less often cases do something from which on that is news beside two steps that changed places. */
const FAR_APART = 0.2;
/** A line of what changed in short, and whether it is told before what cases do otherwise (as `passedSpells` and `passedShares` are). */
export interface BriefChange { first: boolean; text: ComparisonText[]; /** Round LM-C253: the cases it is told of, by their places in the log or as a part of it, and in words. */ cases?: { places: ArrayLike<number>; words: string } | { group: CaseGroup }; /** Round QH: of a passed spell (PassedSpell). */ because?: string; slight?: boolean }

/**
 * Round LM-C136: what changed, in short: each change with what it comes from, once. "Cases take longer: that comes from
 * more cases going through “Price mismatch found”" and "45% of the cases go through “Price mismatch found”, 10% before"
 * are one change: the share stands in the first. So are "cases take longer: it is those with Category “Travel” alone" and "cases with Category “Travel” take longer".
 */
export function changesInBrief(periods: GroupOverview | null | undefined, changes: LogChanges, names: readonly string[], duration: (seconds: number) => string): BriefChange[] {
  const out: BriefChange[] = [], within = new Set<ShareChange>(), named = new Set<CaseDeed>(), all = [...shareChanges(changes), ...limitMoves(changes)];
  const tell = (first: boolean, told: Told | null, cases?: BriefChange["cases"], passed?: Partial<Pick<PassedSpell, "because" | "slight">>) => { if (told) out.push({ first, text: inBrief(told), ...(cases ? { cases } : {}), ...(passed?.because ? { because: passed.because } : {}), ...(passed?.slight ? { slight: true } : {}) }); };
  // Round LM-C253: those "What changed" keeps with its buttons.
  const partOf = (group: CaseGroup | null) => group ? { group } : undefined, sharedBy = (share: ShareChange) => share.behind.length ? { places: share.behind, words: shareChangeCases(share, names) } : partOf(share.group);
  // How many cases do what a change of these cases comes from, where that began with it.
  const sharesOf = (group: CaseGroup | null, at: (share: ShareChange) => number) => (deed: CaseDeed): string => {
    const share = all.find((change) => change.deed === deed && change.group === group && !change.limit && Math.abs(startedAt(change) - at(change)) <= 1);
    if (!share) return "";
    within.add(share); named.add(deed);
    return ` (${amongCases(share.held[1], share.cases[1])}, ${amongCases(share.held[0], share.cases[0])} before)`;
  };
  const start = periods?.change ? periods.rows[periods.change.row].name.short : "";
  const main = mainPart(periods, changes), partTold = (part: PartChange) => partChangeTold(part, duration, names, sharesOf(part.group, () => part.at));
  // Round LM-C139: more of the leads are lost, but only those from a webinar: that is told of these, not of all and of these.
  const [origin] = changes.whole, inPart = origin && !changes.only && origin.of >= MAINLY ? all.find((change) => change.group && change.deed === origin.deed && !change.limit && Math.abs(startPlace(change, start) - startedAt(change)) <= 1) : undefined;
  const wait = inPart ? undefined : mainWait(periods, changes) ?? datedWait(periods, changes);
  // Round LM-C256: of a colleague it all comes from, theirs.
  const timedOf = ({ doer, group, since }: ValueChange) => doer ? { places: doer.ids, words: doerCasesWords(doer, since, names) } : partOf(group);
  if (inPart) {
    for (const change of all) if (change === inPart || change.deed === inPart.deed && !change.group && !change.limit) within.add(change);
    named.add(inPart.deed); tell(true, shareChangeTold(inPart, names, duration), sharedBy(inPart));
  } else if (wait && periods?.change) {
    const [before, since] = periods.change.mean;
    tell(true, { ...valueChangeTold(wait, names, duration), why: [` That makes cases take ${duration(Math.abs(since - before))} ${since > before ? "longer" : "less"}: ${duration(since)} on average, ${duration(before)} before.`, ...texts(sparedTimeText(wait, duration))] }, timedOf(wait));
  } else if (!changes.only) {
    const whole = wholeChangeTold(periods, changes, names, duration, sharesOf(null, (share) => startPlace(share, start)));
    const more = main && main.mean[1] > main.mean[0];
    // Round LM-C249: that a few cases move the average of all is said of these cases.
    if (!changes.whoCame && (main || changes.whole.length || !changes.besides?.beyond)) tell(true, whole && main ? { ...whole, why: [" Most of that comes from ", { b: main.group.name.words }, `, which take ${duration(Math.abs(main.mean[1] - main.mean[0]))} ${more ? "longer" : "less"}.`, ...partTold(main).why] } : whole, main && partOf(main.group));
  }
  for (const share of limitMoves(changes)) tell(true, shareChangeTold(share, names, duration), sharedBy(share));
  // Round LM-C140: a review now stands before every denial, and those with one take longer: that denied cases do is the same change.
  const stepNamed = ({ ofStep, origins }: PartChange) => Boolean(ofStep && origins?.length && origins.every(({ deed }) => all.some((share) => !share.group && share.deed === deed && share.takes)));
  // Round TG: those taxed in Cyprus and those taxed in Malta take four days longer since September, for one and the same new check: that was two of the first page's lines.
  const further = changes.parts.filter((part) => part !== main && !stepNamed(part)), said = new Set<PartChange>();
  for (const part of further) if (!said.has(part)) {
    const twins = further.filter((other) => other !== part && !said.has(other) && sameChange(part, other)), told = partTold(part);
    if (!twins.length) { tell(true, told, partOf(part.group)); continue; }
    for (const twin of twins) { said.add(twin); partTold(twin); }
    tell(true, { ...told, why: [...told.why, ` Those with ${twins.map(({ group, mean }) => `“${valueOf(group)![1]}” take ${duration(Math.abs(mean[1] - mean[0]))} ${mean[1] > mean[0] ? "longer" : "less"}`).join(", those with ")}.`] }, { group: bothOf([part, ...twins].map(({ group }) => group)) });
  }
  for (const spell of passedSpells(changes, names, duration)) tell(true, spell.told, { places: spell.behind, words: spell.cases }, spell);
  // The first two in short; "What changed" has them all.
  // Round ST: that it takes 5.6 minutes until the report is sent, 29 before, and that 78% of the normal results are released by themselves since then, are one change: told with the time where it
  // is of the same cases, else of those that do it. They took two of the five lines on what changed, and a machine whose analyses are repeated four times as often had none. Two steps that
  // changed places are news of their own (it may be goods shipped before they were looked at).
  const began = ({ at, started }: ValueChange) => started?.at ?? at, cause = (change: ValueChange) => change.origins?.length === 1 ? all.filter((share) => share.deed === change.origins![0].deed && share.deed.kind !== "order" && !share.limit && !within.has(share) && Math.abs(startedAt(share) - began(change)) <= 1) : [];
  for (const change of furtherTimes(periods, changes).filter((other) => other !== wait && !(other.group === null && cause(other).some(({ group }) => group !== null))).slice(0, 2)) tell(true, valueChangeTold(change, names, duration, (deed) => deed.kind === "order" ? "" : sharesOf(change.group, () => began(change))(deed)), timedOf(change));
  // Round LM-C250: refunded before the parcel is opened, hardly any case is sent an exchange: "What changed" has both.
  const besideOrder = ({ deed, group, at, began, cases, held }: ShareChange) => deed.kind !== "order" && deed.kind !== "of" && group !== null && Math.abs(held[1] / cases[1] - held[0] / cases[0]) < FAR_APART && Boolean(changes.order?.some((order) => order.group?.id === group.id && Math.abs(order.at - startedAt({ began, at })) <= 1));
  // More brokers make the cases longer, and more of them hand in papers: what follows from a cause named already is no news of its own.
  // Round LM-C296: since July more of the cats are put down, and fewer adopted: one change, told by what they do now, and "What changed" has the other side.
  const ups = shareChanges(changes).filter(({ deed }) => deed.kind !== "of" && deed.kind !== "order");
  const otherSide = (share: ShareChange) => share.group !== null && ups.includes(share) && ups.slice(0, ups.indexOf(share)).some((other) => other.group?.id === share.group!.id && Math.abs(startedAt(other) - startedAt(share)) <= 1 && rises(other) !== rises(share));
  // Round SG: what more cases do only because of a kind that came, or came more, is said with it; what else that kind does is seen in "What changed".
  const effectOf = (kind: ShareChange) => kind.takes || kind.group || kind.deed.kind !== "of" || named.has(kind.deed) ? undefined : shareChanges(changes).filter((share) => !within.has(share) && share.group === null && share.origins?.length === 1 && share.origins[0].more && share.origins[0].shares && rises(kind) && rises(share) && share.origins[0].deed === kind.deed && Math.abs(startedAt(share) - startedAt(kind)) <= 1)
    .sort((a, b) => b.held[1] / b.cases[1] - b.held[0] / b.cases[0] - a.held[1] / a.cases[1] + a.held[0] / a.cases[0])[0];
  const withEffect = new Map(changes.kinds.flatMap((kind) => { const effect = within.has(kind) ? undefined : effectOf(kind), told = effect && kindWithEffectTold(kind, effect, names, duration); return told ? [[kind, told] as const] : []; }));
  for (const { deed } of withEffect.keys()) named.add(deed);
  for (const share of shareChanges(changes)) if (!within.has(share) && !besideOrder(share) && !otherSide(share) && !(share.group === null && share.origins?.length && share.origins.every(({ deed }) => named.has(deed)))) tell(false, withEffect.get(share) ?? shareChangeTold(share, names, duration), sharedBy(share), onceMore(share, all) ? { slight: true } : undefined);
  for (const change of changes.amounts) tell(false, valueChangeTold(change, names, duration), partOf(change.group));
  for (const spell of passedShares(changes, names, duration)) tell(false, spell.told, { places: spell.behind, words: spell.cases }, spell);
  return out;
}

/** The column of a part and its value: "cases with Tax residence “Malta”". */
const valueOf = ({ name: { words } }: CaseGroup): [string, string] | null => { const found = /^(cases with [^“]+ )“([^”]+)”$/u.exec(words); return found && [found[1], found[2]]; };
/** Round TG: whether two values of one column changed by one and the same thing, at the same time and the same way. */
function sameChange(one: PartChange, other: PartChange): boolean {
  const [a, b] = [valueOf(one.group), valueOf(other.group)], [[own, ...more], [theirs, ...others]] = [one.origins ?? [], other.origins ?? []];
  return a !== null && b !== null && a[0] === b[0] && Math.abs(one.at - other.at) <= 1 && one.mean[1] > one.mean[0] === other.mean[1] > other.mean[0] && Boolean(one.ended) === Boolean(other.ended)
    && own !== undefined && theirs !== undefined && !more.length && !others.length && own.deed === theirs.deed && own.more === theirs.more;
}
/** The cases of several values of a column. */
const bothOf = (groups: readonly CaseGroup[]): CaseGroup => {
  const values = groups.map((group) => valueOf(group)!), listed = values.map(([, value]) => `“${value}”`), words = `${values[0][0]}${listed.slice(0, -1).join(", ")} or ${listed.at(-1)}`;
  return { id: groups.map(({ id }) => id).join(" "), name: { short: words.replace(/^cases with /u, ""), words }, cases: groups.reduce((sum, { cases = 0 }) => sum + cases, 0), holds: (index) => groups.some(({ holds }) => holds(index)) };
};

/** Round LM-C128: the limits that moved, told first: somebody decided them, and the cases they spare are quicker for it. */
export const limitMoves = ({ steps }: LogChanges): readonly ShareChange[] => steps.filter(({ limit }) => limit);

/** The other findings told as a share of the cases, in the order they are told: which cases come, what they keep and what they do. */
export const shareChanges = ({ kinds, targets, steps, alone, order, ends, onward }: LogChanges): readonly ShareChange[] => [...steps.filter(neverBefore), ...kinds, ...targets, ...(alone ? [alone] : []), ...order ?? [], ...ends ?? [], ...onward ?? [], ...steps.filter((share) => !share.limit && !neverBefore(share))];
/** Round SU: what nobody did twice before and some do since comes first: refunds paid twice stood below that more shoes are too small. */
const neverBefore = ({ deed, limit, held, cases }: ShareChange): boolean => !limit && deed.kind === "again" && held[0] <= AS_GOOD_AS_NONE * cases[0] && held[1] > held[0];

const rises = ({ held, cases }: ShareChange) => held[1] / cases[1] > held[0] / cases[0];
/** Round RB: since September 23% of the permits go through “Documents requested”, 34% before; that 7% do so more than once, 14% before, is the same fall, and took a second line. */
const onceMore = (share: ShareChange, all: readonly ShareChange[]): boolean => share.deed.kind === "again" && all.some((other) => other.deed.kind === "through" && other.deed.step === (share.deed as { step: number }).step && other.group?.id === share.group?.id && Math.abs(startedAt(other) - startedAt(share)) <= 1 && rises(other) === rises(share));
/** Round RC: nor is it told a second time by Timing and the report; the Excel file has every one. */
export const toldShares = (changes: LogChanges): readonly ShareChange[] => { const all = shareChanges(changes); return all.filter((share) => !onceMore(share, [...all, ...limitMoves(changes)])); };

/** Round LM-C104: the changed times that the cases' own longer or shorter durations do not name already. */
export function furtherTimes(periods: GroupOverview | null | undefined, { parts, times }: LogChanges): readonly ValueChange[] {
  return times.flatMap((change) => {
    const { value, group, also } = change, named = group ? parts.find((part) => part.group === group || part.group.id === group.id || part.joined?.includes(group))?.reasons : periods?.change?.reasons.map(({ time }) => timeOf(periods, time));
    // Round LM-C210: "CreditScore of 1,000 or more take 2.5 days longer" for a wait, and "of 930 or more" at the same wait: one change, cut at two numbers.
    const near = group?.band && value.kind === "time" ? parts.filter((part) => part.group.band && columnOf(part.group) === columnOf(group) && part.group.band.min <= group.band!.max && group.band!.min <= part.group.band.max
      && Math.abs(part.at - (change.started?.at ?? change.at)) <= 1 && Math.sign(part.mean[1] - part.mean[0]) === Math.sign(change.median[1] - change.median[0])).flatMap(({ reasons }) => reasons ?? []) : [];
    const known = (time: CaseTime) => [...named ?? [], ...near].some(({ from, to }) => from === time.from && to === time.to);
    // Round LM-C201: "cases going through “Part ordered” take 3.2 days longer, 3.3 days more between that and “Part arrived”" says of all who wait there what "cases typically spend 5 days between the two" said again.
    if (value.kind === "time" && !group && parts.some(({ group: { id, given }, reasons }) => given !== undefined && id.startsWith("through:") && given === value.from && reasons?.some(({ from, to }) => from === value.from && to === value.to))) return [];
    return value.kind === "time" && known(value) ? [] : also.some(known) ? [{ ...change, also: also.filter((time) => !known(time)) }] : [change];
  });
}

/** "cases with CreditScore": what the ranges of one column have in common. */
const columnOf = ({ name }: CaseGroup): string => name.words.replace(bandWords(name.short), "");

export const anyChange = (periods: GroupOverview | null | undefined, changes: LogChanges | null | undefined): boolean =>
  Boolean(periods?.change || changes && changes.parts.length + (changes.spells?.length ?? 0) + (changes.busy?.length ?? 0) + (changes.passed?.length ?? 0) + (changes.alone ? 1 : 0) + (changes.order?.length ?? 0) + (changes.ends?.length ?? 0) + (changes.onward?.length ?? 0) + (changes.successions?.length ?? 0) + changes.steps.length + changes.targets.length + changes.times.length + changes.amounts.length + changes.kinds.length);

/** One finding in the workbook: its figures before and since, and by period. */
interface FindingRow { text: string; from: string | null; cases: readonly [number, number]; figure: "average" | "typical" | "share" | "amount" | "count"; values: readonly [number, number]; periods: readonly { name: string; cases: number; value: number; counted: boolean; /** Round SU: an odd period of all cases, which the figures leave out. */ odd?: true }[]; }

/** What changed and since when, a row a finding, and the periods behind each. */
export function changeTables(periods: GroupOverview | null | undefined, changes: LogChanges, names: readonly string[], duration: (seconds: number) => string, working = false): SheetTable[] {
  if (!anyChange(periods, changes)) return [];
  const unit = working ? "working hours" : "hours", found: FindingRow[] = [], whole = wholeChangeSentence(periods, changes, names, duration);
  if (periods?.change && whole) {
    const { change, rows } = periods;
    found.push({ text: plainText(whole), from: rows[change.row].from ?? null, cases: change.cases, figure: "average", values: change.mean, periods: rows.map((row, at) => ({ name: row.name.short, cases: row.timed, value: row.mean, counted: !row.unfinished, odd: change.odd?.includes(at) || undefined })) });
  }
  found.push(...limitMoves(changes).map(shareRow));
  for (const part of changes.parts) found.push({ text: plainText(partChangeSentence(part, duration, names)), from: part.from, cases: part.cases, figure: "average", values: part.mean, periods: part.periods.map((row) => ({ name: row.name, cases: row.cases, value: row.mean, counted: row.usable, ...("odd" in row && row.odd ? { odd: true as const } : {}) })) });
  for (const spell of [...passedSpells(changes, names, duration), ...passedShares(changes, names, duration)]) found.push({ text: plainText(spell.text), from: spell.from, cases: spell.of, figure: spell.typical ? "typical" : spell.figure === "time" ? "average" : spell.figure === "share" ? "share" : "count", values: spell.values, periods: spell.periods.map((row) => ({ name: row.name, cases: row.cases, value: row.cases ? row.value : NaN, counted: row.usable, ...("odd" in row && row.odd ? { odd: true as const } : {}) })) });
  for (const item of furtherTimes(periods, changes)) found.push(valueRow(item, "typical"));
  found.push(...shareChanges(changes).map(shareRow));
  for (const item of changes.amounts) found.push(valueRow(item, "amount"));
  // Columns nothing is told in are left out, but for those every log's workbook has.
  const label = changes.amounts.length === 1 && changes.amounts[0].value.kind === "amount" ? changes.amounts[0].value.label : "Amount";
  const figures = [
    { figure: "average", before: `Average before (${unit})`, since: `Average since (${unit})`, period: `Average duration (${unit})`, kind: "hours" }, { figure: "typical", before: `Typical before (${unit})`, since: `Typical since (${unit})`, period: `Typical time (${unit})`, kind: "hours" },
    { figure: "share", before: "Share before", since: "Share since", period: "Share", kind: "percent" }, { figure: "amount", before: `${label} before`, since: `${label} since`, period: `${label}, typical case`, kind: "number" },
    { figure: "count", before: "Cases a period before and after", since: "Cases a period within", period: "Cases started", kind: "number" },
  ] as const, shown = figures.filter(({ figure }) => figure === "average" || figure === "share" || found.some((row) => row.figure === figure));
  const cell = (row: FindingRow, figure: FindingRow["figure"], value: number) => row.figure !== figure || Number.isNaN(value) ? null : figure === "share" ? value : figure === "amount" || figure === "count" ? amountCell(value) : hours(value);
  return [
    { name: "What changed", columns: [{ header: "No.", kind: "count" }, { header: "Finding" }, { header: "Since" }, { header: "Cases before", kind: "count" }, { header: "Cases since", kind: "count" }, ...shown.flatMap(({ before, since, kind }) => [{ header: before, kind }, { header: since, kind }])],
      rows: found.map((row, at) => [at + 1, row.text, row.from, ...row.cases, ...shown.flatMap(({ figure }) => row.values.map((value) => cell(row, figure, value)))]) },
    { name: "Changes by period", columns: [{ header: "No.", kind: "count" }, { header: "Cases started in" }, { header: "Cases", kind: "count" }, ...shown.map(({ period, kind }) => ({ header: period, kind })), { header: "Counted" }],
      rows: found.flatMap((row, at) => row.periods.map((period) => [at + 1, period.name, period.cases, ...shown.map(({ figure }) => cell(row, figure, period.value)), period.odd ? "no, unusual for all cases" : period.counted ? "yes" : row.figure === "count" ? "no, the log has only part of it" : "no, too recent"])) },
  ];

  function shareRow(item: ShareChange): FindingRow {
    return { text: plainText(shareChangeSentence(item, names, duration)), from: item.from, cases: item.cases, figure: "share", values: [item.held[0] / item.cases[0], item.held[1] / item.cases[1]], periods: item.periods.map((row) => ({ name: row.name, cases: row.cases, value: row.cases ? row.held / row.cases : NaN, counted: row.usable, ...("odd" in row && row.odd ? { odd: true as const } : {}) })) };
  }

  function valueRow(item: ValueChange, figure: "typical" | "amount"): FindingRow {
    return { text: plainText(valueChangeSentence(item, names, duration)), from: item.from, cases: item.cases, figure, values: item.median, periods: item.periods.map((row) => ({ name: row.name, cases: row.cases, value: row.median, counted: row.usable, ...("odd" in row && row.odd ? { odd: true as const } : {}) })) };
  }
}
