import { useMemo } from "react";
import { amountKey, chosenAmount } from "../case-amounts";
import { attributeBreakdownSlices, logDateOnly, tellingColumns } from "../attribute-breakdown";
import { dayWords, everyGroup, FILTER_NAMES, filterSides, groupingSlices, groupNames, groupSides, EVERY, logGroups, LOGS, manyGroups, pickGroups, startingChoice, type CaseGroup, type CompareChoice, type Grouping } from "../case-groups";
import { ruleReady, ruleResultSlices, inTables, useCaseRules, type RuleResult } from "../case-rules";
import { caseTargets, laterCaseSlices, runningCaseSlices, targetResultSlices, useCaseTargets, type TargetResult, type TargetSetting } from "../case-target";
import { compareSlices, type Comparison, type GroupName, type Pair } from "../compare";
import { casesOfLogSlices, flatSpan, joinLogSlices, otherLogs, togetherSlices, wholeFlatCases, type FlatCases, type JoinedLogs } from "../flat-cases";
import { endBoardSlices, withBoard } from "../how-they-end";
import { groupOverviewSlices, type GroupOverview } from "../group-overview";
import { clockDay, dataClock, type LogClock } from "../log-clock";
import { casePeriodSlices } from "../log-parts";
import { missingInTable, missingValueSlices, type MissingValues } from "../missing-values";
import { begunCaseSlices, caseEndingSlices } from "../open-cases";
import { stepChangeSlices, type ShareChange } from "../share-changes";
import { shownLogName } from "../opened-log-file";
import { renamedMidwaySlices } from "../renamed-midway";
import { sinceExportSlices, sinceHead, sinceRows, type SinceRow } from "../since-export";
import { known, sharedSlices, SLICED_EVENTS, type Slices } from "../slices";
import { handsGrouping, outsideAmong, systemsAmong, systemWorkSlices, useSystemMarks, type SystemWork } from "../system-work";
import { calendarSeconds, dayDuration, longDuration, workingDuration, type Measure } from "../timing-overview";
import type { MineraExport, Trace } from "../types";
import { useWorkingHours, workingSchedule, type WorkingSchedule } from "../working-hours";
import { useAmountPicks } from "./AmountSelect";
import { useSliced } from "./useSliced";

export interface ComparisonState {
  clock: LogClock;
  schedule: WorkingSchedule | null;
  duration: (seconds: number) => string;
  /** Round LM-C68: the targets cases are held to, as typed, and their setter. */
  targetSettings: readonly TargetSetting[];
  setTargets: (next: readonly TargetSetting[]) => void;
  /** Round LM-C110: a rule of the log cannot be told of the cases compared: their table does not hold what it goes by. */
  rulesLeft: boolean;
  /** What the cases can be told apart by; null while it is worked out (or not asked for). */
  groupings: readonly Grouping[] | null;
  /** The filtered cases can be compared with those left out. */
  canFilter: boolean;
  /** The filtered cases are what is compared. */
  byFilter: boolean;
  picked: { grouping: Grouping; a: CaseGroup; b: CaseGroup | null; every: boolean } | null;
  /** Round LM-C67: every group of the picked grouping side by side (then `result` is null). */
  overview: { value: GroupOverview; label: string } | null;
  /** Round LM-C103: of the periods cases started in: the steps they go through more or less often since one of them. */
  stepChanges: readonly ShareChange[] | null;
  /** Round LM-C67: this log and those opened before it, when there are any. */
  logs: Grouping | null;
  /** Two logs are what is compared: what is to be known about reading them as one. */
  joined: (Pick<JoinedLogs, "shared" | "startsLeftOut" | "only"> & { spans: Pair<string | null> }) | null;
  /** Round LM-C71: more than two logs side by side: the days each covers and the steps only it has. */
  together: readonly { name: string; span: string | null; only: readonly string[]; lacks: readonly string[] }[] | null;
  /** Round LM-C152: what became of the cases since the earlier of two exports, where the later one holds its cases again; of more than two, the latest two. */
  since: SinceState | null;
  /** Round LM-C152: steps of the logs compared that seem to be one under an old and a new name. */
  renamed: readonly (readonly [from: string, to: string])[];
  /** The cases shown as arrays, once read. */
  flat: FlatCases | null;
  /** The two groups compared, null while they are read (or when one is empty). */
  result: { compared: Comparison; names: Pair<GroupName>; ids: () => string[]; both: number; given: number | null; byDuration: boolean; byEnd: boolean } | null;
  /** Still working it out. */
  pending: boolean;
}

function* renamedIn(table: FlatCases): Slices<[string, string][]> { return (yield* renamedMidwaySlices(table)).map(({ from, to }): [string, string] => [table.names[from], table.names[to]]); }

/** What happened since the export `names[0]`, which ends on `day`; `names[1]` is the later one, and `shown` when it is the log open. */
export interface SinceState { rows: readonly SinceRow[]; head: string; names: Pair<string>; day: string; shown: boolean; table: FlatCases; }

/** The mark of each case in the log as opened: a filtered part of it starts later and has cases of its own under way then. */
function begunOf(ids: readonly string[], { ids: every, begun }: FlatCases): Uint8Array {
  const under = new Set(every.filter((_, index) => begun![index]));
  return Uint8Array.from(ids, (id) => Number(under.has(id)));
}

/**
 * Round NA: what was found of a log's cases, for the next visit and for the report beside Compare: every group of a
 * grouping side by side, and two groups compared. How a time is put in words and the groups by who did the work are the
 * same objects each time for that.
 */
/** The columns some cases have no value in, whichever groups are picked. */
const missingIn = sharedSlices<MissingValues[]>();
const overviewsOf = sharedSlices<{ value: { value: GroupOverview; label: string } | null }>(), comparisonsOf = sharedSlices<Comparison | null>();
const inHours = new WeakMap<WorkingSchedule, (seconds: number) => string>(), handsOf = new WeakMap<SystemWork, Grouping | null>();
const inDays = (seconds: number) => seconds === 0 ? "0 days" : dayDuration(seconds);
function durationWords(schedule: WorkingSchedule | null, dateOnly: boolean): (seconds: number) => string {
  if (!schedule) return dateOnly ? inDays : longDuration;
  let words = inHours.get(schedule);
  if (!words) inHours.set(schedule, words = (seconds) => workingDuration(seconds, schedule.dayHours));
  return words;
}
function groupsByHands(work: SystemWork | null, activities: readonly string[]): Grouping | null {
  if (!work) return null;
  let groups = handsOf.get(work);
  if (groups === undefined) handsOf.set(work, groups = handsGrouping(work, activities));
  return groups;
}

/** Logs that overlap by less than this share of the earlier one's time follow each other: its last cases finish as the next begin. */
const OVERLAP = 0.25;

/** "1 Jan 2024 to 31 Dec 2024": the days a log covers, on its own clock. */
function spanOf({ table, clock }: { table: FlatCases; clock: LogClock }): string | null {
  const span = flatSpan(table);
  return span && `${dayWords(clockDay(clock, span[0]))} to ${dayWords(clockDay(clock, span[1]))}`;
}

/**
 * The comparison `choice` stands for: the filtered cases against the rest when nothing was picked and the log is
 * filtered. `lazy` (the report) works out nothing but how the cases end (round LM-C125) unless one of the two applies.
 */
export function useComparison({ data, traces, ready, filtered, wholeId, choice, lazy = false }: {
  data: MineraExport; traces: readonly Trace[]; ready: boolean; filtered: boolean; wholeId?: string; choice: CompareChoice; lazy?: boolean;
}): ComparisonState {
  const [working] = useWorkingHours();
  const clock = useMemo(() => dataClock(data, traces), [data, traces]);
  const dateOnly = useMemo(() => ready && logDateOnly(traces, clock), [ready, traces, clock]);
  const schedule = useMemo(() => workingSchedule(working, clock), [working, clock]);
  const measure: Measure = schedule?.measure ?? calendarSeconds;
  const duration = durationWords(schedule, dateOnly);
  const small = useMemo(() => traces.reduce((sum, trace) => sum + trace.events.length, 0) < SLICED_EVENTS, [traces]);
  const whole = filtered && ready ? wholeFlatCases(wholeId) : null;
  const rest = useMemo(() => whole ? filterSides(whole, traces) : null, [whole, traces]);
  const byFilter = rest !== null && (choice.by === "filter" || choice.by === null);
  const found = otherLogs(wholeId), others = useMemo(() => found, [found.map((log) => `${log.id}\u0000${log.filtered}`).join("\n")]); // eslint-disable-line react-hooks/exhaustive-deps
  const byLog = choice.by === LOGS && others.length > 0;
  const needed = ready && (lazy ? !byFilter && choice.by !== "filter" && (choice.by !== LOGS || byLog) : true);
  const activities = useMemo(() => data.activities.map((activity) => activity.name), [data.activities]);
  const flat = useSliced(() => needed ? casesOfLogSlices(traces, activities) : known(null), [needed, traces, activities], small);
  const breakdowns = useSliced(() => needed && !(lazy && byLog) ? attributeBreakdownSlices(traces, { measure }) : known(null), [needed, lazy && byLog, traces, measure], small);
  // Round LM-C94: the amount added up for each group (its values are those of the table the groups are read from).
  const amountPicks = useAmountPicks();
  const name = shownLogName(data.dataset);
  const [targetSettings, setTargets] = useCaseTargets(name);
  const targets = useMemo(() => caseTargets(targetSettings, schedule), [targetSettings, schedule]);
  // Round LM-C68: the cases still running when the log (as opened) ends: short so far, and no target missed yet.
  const all = wholeFlatCases(wholeId), end = useMemo(() => filtered && all ? flatSpan(all)?.[1] ?? null : null, [filtered, all]);
  const running = useSliced(() => flat ? runningCaseSlices(flat, end) : known(null), [flat, end], small);
  const later = useSliced(() => flat ? laterCaseSlices(flat, end) : known(null), [flat, end], small);
  const results = useSliced(() => flat && running ? targetResultSlices(flat, targets, measure, running, [{ until: flat.ids.length, end: end ?? flatSpan(flat)?.[1] ?? NaN }]) : known(null), [flat, running, targets, measure, end], small);
  // Round LM-C110: the rules set on Rules, for the cases shown; a step missing from a case under way before the log starts is no breach.
  const [allRules] = useCaseRules(name), rules = useMemo(() => allRules.filter(ruleReady), [allRules]), ruled = rules.length > 0, aside = byFilter || byLog;
  const begun = useSliced(function* () { return flat && ruled ? filtered && all?.begun ? begunOf(flat.ids, all) : yield* begunCaseSlices(traces, activities) : null; }, [flat, ruled, filtered, all, traces, activities], small);
  const ruleResults = useSliced(function* (): Slices<RuleResult[] | null> { return !flat || !running ? null : !ruled ? [] : begun && (yield* ruleResultSlices(traces, flat, running, rules, begun)); }, [flat, running, ruled, begun, rules, traces], small);
  // Round LM-C112: the cases that went through without a person.
  const [marks] = useSystemMarks(name), resources = useMemo(() => (data.resources?.resources ?? []).map((resource) => resource.name), [data.resources]), systems = useMemo(() => systemsAmong(resources, marks), [resources, marks]), outsiders = useMemo(() => outsideAmong(resources, marks), [resources, marks]);
  const hands = useSliced(function* () { const work = flat && running && later && (systems.length || outsiders.length || marks[""]) ? yield* systemWorkSlices({ table: flat, running, later }, systems, marks[""] === true, clock, measure, outsiders) : null; return flat && running && later ? { grouping: groupsByHands(work, activities) } : null; }, [flat, running, later, systems, outsiders, marks, clock, measure, activities], small);
  const groupings = useSliced(() => flat && breakdowns && results && ruleResults && hands && running ? groupingSlices(traces, flat, breakdowns, { measure, clock, duration, since: choice.since, targets: results, rules: ruleResults, hands: hands.grouping, running }) : known(null),
    [traces, flat, breakdowns, results, ruleResults, hands, running, measure, clock, duration, choice.since], small);
  const logs = useMemo(() => flat && others.length ? logGroups({ name, table: flat, filtered, clock }, others) : null, [flat, others, name, filtered, clock]);
  const picked = useMemo(() => {
    if (byFilter) return null;
    // Round LM-C125: the report tells how the cases end where nothing was picked, all ends side by side, and nothing where they all end one way.
    if (lazy && choice.by === null) { const start = groupings && startingChoice(groupings, choice, true), ends = start?.by === "end" ? groupings!.find(({ id }) => id === "end") : undefined; return ends ? { grouping: ends, a: ends.groups[0], b: null, every: true } : null; }
    if (!byLog) return groupings ? pickGroups(groupings, choice) : null;
    if (!logs) return null;
    const a = logs.groups.find((group) => group.id === choice.a) ?? logs.groups[0];
    return { grouping: logs, a, b: logs.groups.find((group) => group.id === choice.b && group !== a) ?? logs.groups.find((group) => group !== a)!, every: choice.a === EVERY && manyGroups(logs) };
  }, [byFilter, byLog, logs, groupings, choice, lazy]);
  const logOf = (group: CaseGroup) => group.id === "this" ? { table: flat!, clock } : others[Number(group.id.slice(6))];
  const joined = useSliced(function* () { return byLog && picked && !picked.every ? yield* joinLogSlices(logOf(picked.a), logOf(picked.b!), choice.same) : null; }, [byLog, picked, choice.same], small && others.every((log) => log.table.steps.length < SLICED_EVENTS));
  // Round LM-C71: all of them, the earliest first.
  const together = useSliced(function* () {
    if (!byLog || !picked?.every) return null;
    const logsShown = picked.grouping.groups.map((group) => ({ group, log: logOf(group) })).map((item) => ({ ...item, span: flatSpan(item.log.table) })).sort((a, b) => (a.span?.[0] ?? Infinity) - (b.span?.[0] ?? Infinity));
    const all = yield* togetherSlices(logsShown.map(({ log }) => log), choice.same), size = all.table.ids.length, still = new Uint8Array(size), coming = new Float32Array(size);
    for (let place = 0; place < logsShown.length; place++) { const from = place ? all.until[place - 1] : 0, { table: own } = logsShown[place].log; still.set(yield* runningCaseSlices(own), from); coming.set(yield* laterCaseSlices(own), from); }
    const held = targets.length ? yield* targetResultSlices(all.table, targets, measure, still, all.until.map((until, place) => ({ until, end: all.ends[place] }))) : [];
    const kept = ruled ? yield* ruleResultSlices(null, all.table, still, rules) : [];
    const groups = logsShown.map(({ group }, place): CaseGroup => ({ ...group, holds: (index) => index < all.until[place] && index >= (place ? all.until[place - 1] : 0) }));
    // Logs that follow each other are told as periods are: a later one whose cases still run reads short.
    const inOrder = logsShown.every(({ span }, place) => place === 0 || Boolean(span && logsShown[place - 1].span && span[0] >= logsShown[place - 1].span![1] - OVERLAP * (logsShown[place - 1].span![1] - logsShown[place - 1].span![0])));
    return { value: yield* groupOverviewSlices(all.table, groups, measure, inOrder, { running: still, later: coming, targets: held, rules: kept, amount: chosenAmount(all.table.amounts, amountPicks) }), renamed: yield* renamedIn(all.table), logs: logsShown.map(({ group, log }, place) => ({ name: group.name.short, span: spanOf(log), only: all.only[place], lacks: all.lacks[place] })) };
  }, [byLog, picked, choice.same, targets, rules, measure, amountPicks], small && others.every((log) => log.table.steps.length < SLICED_EVENTS));
  // Of both logs, or of the whole one beside its filtered cases, each against its own end.
  const resultsBeside = useSliced(function* (): Slices<{ targets: TargetResult[]; rules: RuleResult[]; running: Uint8Array | null } | null> {
    if (byFilter && whole) {
      const still = yield* runningCaseSlices(whole);
      return { running: still, targets: targets.length ? yield* targetResultSlices(whole, targets, measure, still) : [], rules: ruled ? yield* ruleResultSlices(null, whole, still, rules) : [] };
    }
    if (!byLog || !picked || !joined) return null;
    // In the joined table, which knows the second log's steps by the first one's names and its times on the first one's clock.
    const first = logOf(picked.a).table, one = yield* runningCaseSlices(first), two = yield* runningCaseSlices(logOf(picked.b!).table), size = joined.table.ids.length;
    const both = new Uint8Array(size);
    both.set(one); both.set(two, one.length);
    if (!targets.length && !ruled) return { targets: [], rules: [], running: both };
    let last = NaN;
    for (let at = joined.table.offsets[one.length]; at < joined.table.ends.length; at++) if (!(joined.table.ends[at] <= last)) last = Number.isNaN(joined.table.ends[at]) ? last : joined.table.ends[at];
    return { running: both, targets: targets.length ? yield* targetResultSlices(joined.table, targets, measure, both, [{ until: one.length, end: flatSpan(first)?.[1] ?? NaN }, { until: size, end: last }]) : [], rules: ruled ? yield* ruleResultSlices(null, joined.table, both, rules) : [] };
  }, [targets, rules, measure, byFilter, whole, byLog, picked, joined], small && others.every((log) => log.table.steps.length < SLICED_EVENTS));
  // Round LM-C152: exports that follow each other hold the open cases of the one before again.
  const since = useSliced(function* (): Slices<{ value: SinceState | null } | null> {
    if (!byLog || !picked || !logs || !picked.every && !joined) return null;
    const lastTime = (group: CaseGroup) => flatSpan(logOf(group).table)?.[1] ?? -Infinity;
    const [a, b] = picked.every ? [...logs.groups].sort((one, two) => lastTime(one) - lastTime(two)).slice(-2) : [picked.a, picked.b!];
    const both = picked.every ? yield* joinLogSlices(logOf(a), logOf(b), choice.same) : joined!, still = new Uint8Array(both.table.ids.length), first = logOf(a).table;
    if (!both.shared) return { value: null };
    still.set(yield* runningCaseSlices(first)); still.set(yield* runningCaseSlices(logOf(b).table), first.ids.length);
    const found = yield* sinceExportSlices(both, still, measure);
    if (!found) return { value: null };
    const inOrder = found.earlier === 0 ? [a, b] : [b, a], day = dayWords(clockDay(logOf(a).clock, found.at)), partOf = (group: CaseGroup) => group.id === "this" ? filtered : others[Number(group.id.slice(6))].filtered;
    return { value: { rows: sinceRows(found, both.table.names, { day, duration, filtered: [partOf(a), partOf(b)] }), head: sinceHead(found), names: [inOrder[0].name.short, inOrder[1].name.short], day, shown: inOrder[1].id === "this", table: both.table } };
  }, [byLog, picked, logs, joined, choice.same, measure, duration, filtered], small && others.every((log) => log.table.steps.length < SLICED_EVENTS));
  const renamedBetween = useSliced(() => joined ? renamedIn(joined.table) : known(null), [joined], small && others.every((log) => log.table.steps.length < SLICED_EVENTS));
  const table = byFilter ? whole : byLog ? joined?.table ?? null : flat;
  const sides = useMemo(() => byFilter ? { sides: rest!, both: 0 } : byLog ? joined && { sides: joined.sides, both: 0 } : picked && !picked.every && flat ? groupSides(flat.ids.length, picked.a, picked.b) : null, [byFilter, rest, byLog, joined, picked, flat]);
  const overview = useSliced(function* () {
    if (byLog && picked?.every) return together && { value: together.value && { value: together.value, label: "Log" } };
    if (!picked?.every || !flat || !results || !ruleResults || !later) return null;
    const { grouping } = picked, amount = chosenAmount(flat.amounts, amountPicks);
    return yield* overviewsOf(flat, [grouping, groupings, clock, measure, schedule, running, later, ...amountKey(amount), results.length, ...results, ...ruleResults], function* () {
    const value = yield* groupOverviewSlices(flat, everyGroup(grouping), measure, grouping.id === "start", { running, later, targets: results, rules: ruleResults, amount, byEnd: grouping.id === "end" });
    // Round LM-C123: of ends it is asked how many there are, since when, and of which cases, not where the time of those goes that never came to a step.
    const board = value && running && grouping.id === "end" ? yield* endBoardSlices(flat, running, grouping, groupings!, clock, measure, later, schedule?.dayHours ?? null) : null;
    return { value: value && { value: board ? withBoard(value, board) : value, label: grouping.label } };
    });
  }, [byLog, together, picked, groupings, clock, flat, measure, running, later, results, ruleResults, amountPicks], small);
  const byStart = !byLog && picked?.every === true && picked.grouping.id === "start";
  const stepChanges = useSliced(function* () {
    if (!byStart || !flat || !running || !later || lazy) return null;
    const when = yield* casePeriodSlices(flat, clock, measure, later);
    return when && (yield* stepChangeSlices({ table: flat, running }, [], when, new Set((yield* caseEndingSlices(traces, activities, null)).open?.start?.ids)));
  }, [byStart, flat, running, later, lazy, clock, measure, traces, activities], small);
  const compared = useSliced(function* () { 
    const held = aside ? resultsBeside : results && ruleResults && { targets: results, rules: ruleResults, running };
    if (!table || !sides || !held) return null;
    const amount = chosenAmount(table.amounts, amountPicks), compare = function* () { return yield* compareSlices(table, sides.sides, measure, held.targets, amount, aside ? null : picked!.grouping.id, held.rules, held.running, aside ? yield* missingInTable(table) : !breakdowns ? [] : yield* missingIn(traces, [breakdowns], () => missingValueSlices(traces, tellingColumns(breakdowns).filter((entry) => entry.level === "case" || entry.perCase)))); };
    return { value: aside ? yield* compare() : yield* comparisonsOf(table, [picked!.grouping, picked!.a.id, picked!.b?.id, measure, held.running, ...amountKey(amount), held.targets.length, ...held.targets, ...held.rules], compare) };
  }, [table, sides, measure, aside, resultsBeside, results, ruleResults, amountPicks, picked?.grouping.id, traces, breakdowns], small);
  const result = useMemo(() => compared?.value && table && sides ? {
    compared: compared.value, names: byFilter ? FILTER_NAMES : groupNames(picked!.a, picked!.b), both: sides.both,
    ids: () => table.ids.filter((_, index) => sides.sides[index] === 1),
    given: byFilter ? null : picked!.a.given ?? null, byDuration: picked?.grouping.id === "duration", byEnd: picked?.grouping.id === "end" && picked.a.given !== undefined,
  } : null, [compared, table, sides, byFilter, picked]);
  return {
    clock, schedule, duration, targetSettings, setTargets, groupings, rulesLeft: aside && rules.some((rule) => !inTables(rule)), canFilter: rest !== null, byFilter, picked, result, logs, flat,
    overview: overview?.value ?? null, stepChanges,
    together: byLog && picked?.every ? together?.logs ?? null : null,
    joined: byLog && joined && picked ? { ...joined, spans: [spanOf(logOf(picked.a)), spanOf(logOf(picked.b!))] } : null,
    renamed: byLog ? (picked?.every ? together?.renamed : renamedBetween) ?? [] : [],
    since: byLog ? since?.value ?? null : null,
    pending: byFilter ? compared === null : needed && (picked ? picked.every ? overview === null : compared === null : byLog ? logs === null : groupings === null),
  };
}
