import { useMemo } from "react";
import { chosenAmount } from "../case-amounts";
import { attributeBreakdownSlices, logDateOnly } from "../attribute-breakdown";
import { dayWords, everyGroup, FILTER_NAMES, filterSides, groupingSlices, groupNames, groupSides, EVERY, logGroups, LOGS, manyGroups, pickGroups, type CaseGroup, type CompareChoice, type Grouping } from "../case-groups";
import { caseTargets, runningCaseSlices, targetResultSlices, useCaseTargets, type TargetSetting } from "../case-target";
import { compareSlices, type Comparison, type GroupName, type Pair } from "../compare";
import { casesOfLogSlices, flatSpan, joinLogSlices, otherLogs, togetherSlices, wholeFlatCases, type FlatCases, type JoinedLogs } from "../flat-cases";
import { groupOverviewSlices, type GroupOverview } from "../group-overview";
import { clockDay, dataClock, type LogClock } from "../log-clock";
import { casePeriodSlices } from "../log-parts";
import { caseEndingSlices } from "../open-cases";
import { stepChangeSlices, type ShareChange } from "../share-changes";
import { shownLogName } from "../opened-log-file";
import { known, SLICED_EVENTS } from "../slices";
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
  /** The cases shown as arrays, once read. */
  flat: FlatCases | null;
  /** The two groups compared, null while they are read (or when one is empty). */
  result: { compared: Comparison; names: Pair<GroupName>; ids: () => string[]; both: number; given: number | null; byDuration: boolean } | null;
  /** Still working it out. */
  pending: boolean;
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
 * filtered. `lazy` (the report) works out nothing unless one of the two applies.
 */
export function useComparison({ data, traces, ready, filtered, wholeId, choice, lazy = false }: {
  data: MineraExport; traces: readonly Trace[]; ready: boolean; filtered: boolean; wholeId?: string; choice: CompareChoice; lazy?: boolean;
}): ComparisonState {
  const [working] = useWorkingHours();
  const clock = useMemo(() => dataClock(data, traces), [data, traces]);
  const dateOnly = useMemo(() => ready && logDateOnly(traces, clock), [ready, traces, clock]);
  const schedule = useMemo(() => workingSchedule(working, clock), [working, clock]);
  const measure: Measure = schedule?.measure ?? calendarSeconds;
  const duration = useMemo(() => (seconds: number) => schedule ? workingDuration(seconds, schedule.dayHours) : dateOnly ? seconds === 0 ? "0 days" : dayDuration(seconds) : longDuration(seconds), [schedule, dateOnly]);
  const small = useMemo(() => traces.reduce((sum, trace) => sum + trace.events.length, 0) < SLICED_EVENTS, [traces]);
  const whole = filtered && ready ? wholeFlatCases(wholeId) : null;
  const rest = useMemo(() => whole ? filterSides(whole, traces) : null, [whole, traces]);
  const byFilter = rest !== null && (choice.by === "filter" || choice.by === null);
  const found = otherLogs(wholeId), others = useMemo(() => found, [found.map((log) => `${log.id}\u0000${log.filtered}`).join("\n")]); // eslint-disable-line react-hooks/exhaustive-deps
  const byLog = choice.by === LOGS && others.length > 0;
  const needed = ready && (lazy ? !byFilter && choice.by !== null && choice.by !== "filter" && (choice.by !== LOGS || byLog) : true);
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
  const results = useSliced(() => flat && running ? targetResultSlices(flat, targets, measure, running, [{ until: flat.ids.length, end: end ?? flatSpan(flat)?.[1] ?? NaN }]) : known(null), [flat, running, targets, measure, end], small);
  const groupings = useSliced(() => flat && breakdowns && results ? groupingSlices(traces, flat, breakdowns, { measure, clock, duration, since: choice.since, targets: results }) : known(null),
    [traces, flat, breakdowns, results, measure, clock, duration, choice.since], small);
  const logs = useMemo(() => flat && others.length ? logGroups({ name, table: flat, filtered, clock }, others) : null, [flat, others, name, filtered, clock]);
  const picked = useMemo(() => {
    if (byFilter) return null;
    if (!byLog) return groupings ? pickGroups(groupings, choice) : null;
    if (!logs) return null;
    const a = logs.groups.find((group) => group.id === choice.a) ?? logs.groups[0];
    return { grouping: logs, a, b: logs.groups.find((group) => group.id === choice.b && group !== a) ?? logs.groups.find((group) => group !== a)!, every: choice.a === EVERY && manyGroups(logs) };
  }, [byFilter, byLog, logs, groupings, choice]);
  const logOf = (group: CaseGroup) => group.id === "this" ? { table: flat!, clock } : others[Number(group.id.slice(6))];
  const joined = useSliced(function* () { return byLog && picked && !picked.every ? yield* joinLogSlices(logOf(picked.a), logOf(picked.b!), choice.same) : null; }, [byLog, picked, choice.same], small && others.every((log) => log.table.steps.length < SLICED_EVENTS));
  // Round LM-C71: all of them, the earliest first.
  const together = useSliced(function* () {
    if (!byLog || !picked?.every) return null;
    const logsShown = picked.grouping.groups.map((group) => ({ group, log: logOf(group) })).map((item) => ({ ...item, span: flatSpan(item.log.table) })).sort((a, b) => (a.span?.[0] ?? Infinity) - (b.span?.[0] ?? Infinity));
    const all = yield* togetherSlices(logsShown.map(({ log }) => log), choice.same), size = all.table.ids.length, still = new Uint8Array(size);
    for (let place = 0; place < logsShown.length; place++) still.set(yield* runningCaseSlices(logsShown[place].log.table), place ? all.until[place - 1] : 0);
    const held = targets.length ? yield* targetResultSlices(all.table, targets, measure, still, all.until.map((until, place) => ({ until, end: all.ends[place] }))) : [];
    const groups = logsShown.map(({ group }, place): CaseGroup => ({ ...group, holds: (index) => index < all.until[place] && index >= (place ? all.until[place - 1] : 0) }));
    // Logs that follow each other are told as periods are: a later one whose cases still run reads short.
    const inOrder = logsShown.every(({ span }, place) => place === 0 || Boolean(span && logsShown[place - 1].span && span[0] >= logsShown[place - 1].span![1] - OVERLAP * (logsShown[place - 1].span![1] - logsShown[place - 1].span![0])));
    return { value: yield* groupOverviewSlices(all.table, groups, measure, inOrder, { running: still, targets: held, amount: chosenAmount(all.table.amounts, amountPicks) }), logs: logsShown.map(({ group, log }, place) => ({ name: group.name.short, span: spanOf(log), only: all.only[place], lacks: all.lacks[place] })) };
  }, [byLog, picked, choice.same, targets, measure, amountPicks], small && others.every((log) => log.table.steps.length < SLICED_EVENTS));
  // Of both logs, or of the whole one beside its filtered cases, each against its own end.
  const resultsBeside = useSliced(function* () {
    if (byFilter && whole) return targets.length ? yield* targetResultSlices(whole, targets, measure, yield* runningCaseSlices(whole)) : [];
    if (!byLog || !picked || !joined) return null;
    if (!targets.length) return [];
    // In the joined table, which knows the second log's steps by the first one's names and its times on the first one's clock.
    const first = logOf(picked.a).table, one = yield* runningCaseSlices(first), two = yield* runningCaseSlices(logOf(picked.b!).table), size = joined.table.ids.length;
    const both = new Uint8Array(size);
    both.set(one); both.set(two, one.length);
    let last = NaN;
    for (let at = joined.table.offsets[one.length]; at < joined.table.ends.length; at++) if (!(joined.table.ends[at] <= last)) last = Number.isNaN(joined.table.ends[at]) ? last : joined.table.ends[at];
    return yield* targetResultSlices(joined.table, targets, measure, both, [{ until: one.length, end: flatSpan(first)?.[1] ?? NaN }, { until: size, end: last }]);
  }, [targets, measure, byFilter, whole, byLog, picked, joined], small && others.every((log) => log.table.steps.length < SLICED_EVENTS));
  const table = byFilter ? whole : byLog ? joined?.table ?? null : flat;
  const sides = useMemo(() => byFilter ? { sides: rest!, both: 0 } : byLog ? joined && { sides: joined.sides, both: 0 } : picked && !picked.every && flat ? groupSides(flat.ids.length, picked.a, picked.b) : null, [byFilter, rest, byLog, joined, picked, flat]);
  const overview = useSliced(function* () {
    if (byLog && picked?.every) return together && { value: together.value && { value: together.value, label: "Log" } };
    if (!picked?.every || !flat || !results) return null;
    const value = yield* groupOverviewSlices(flat, everyGroup(picked.grouping), measure, picked.grouping.id === "start", { running, targets: results, amount: chosenAmount(flat.amounts, amountPicks) });
    return { value: value && { value, label: picked.grouping.label } };
  }, [byLog, together, picked, flat, measure, running, results, amountPicks], small);
  const byStart = !byLog && picked?.every === true && picked.grouping.id === "start";
  const stepChanges = useSliced(function* () {
    if (!byStart || !flat || !running || lazy) return null;
    const when = yield* casePeriodSlices(flat, clock, measure);
    return when && (yield* stepChangeSlices({ table: flat, running }, [], when, new Set((yield* caseEndingSlices(traces, activities, null)).open?.start?.ids)));
  }, [byStart, flat, running, lazy, clock, measure, traces, activities], small);
  const compared = useSliced(function* () { 
    const held = byFilter || byLog ? resultsBeside : results;
    if (!table || !sides || !held) return null;
    return { value: yield* compareSlices(table, sides.sides, measure, held, chosenAmount(table.amounts, amountPicks), byFilter || byLog ? null : picked!.grouping.id) };
  }, [table, sides, measure, byFilter, byLog, resultsBeside, results, amountPicks, picked?.grouping.id], small);
  const result = useMemo(() => compared?.value && table && sides ? {
    compared: compared.value, names: byFilter ? FILTER_NAMES : groupNames(picked!.a, picked!.b), both: sides.both,
    ids: () => table.ids.filter((_, index) => sides.sides[index] === 1),
    given: byFilter ? null : picked!.a.given ?? null, byDuration: picked?.grouping.id === "duration",
  } : null, [compared, table, sides, byFilter, picked]);
  return {
    clock, schedule, duration, targetSettings, setTargets, groupings, canFilter: rest !== null, byFilter, picked, result, logs, flat,
    overview: overview?.value ?? null, stepChanges,
    together: byLog && picked?.every ? together?.logs ?? null : null,
    joined: byLog && joined && picked ? { ...joined, spans: [spanOf(logOf(picked.a)), spanOf(logOf(picked.b!))] } : null,
    pending: byFilter ? compared === null : needed && (picked ? picked.every ? overview === null : compared === null : byLog ? logs === null : groupings === null),
  };
}
