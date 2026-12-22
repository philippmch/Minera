import { useMemo } from "react";
import { attributeBreakdownSlices, logDateOnly } from "../attribute-breakdown";
import { dayWords, everyGroup, FILTER_NAMES, filterSides, groupingSlices, groupNames, groupSides, logGroups, LOGS, pickGroups, type CaseGroup, type CompareChoice, type Grouping } from "../case-groups";
import { caseTarget, runningCaseSlices, useCaseTarget, type CaseTarget, type TargetSetting } from "../case-target";
import { compareSlices, type Comparison, type GroupName, type Pair } from "../compare";
import { farDateSlices } from "../far-dates";
import { flatCaseSlices, flatSpan, joinLogSlices, otherLogs, wholeFlatCases, type FlatCases, type JoinedLogs } from "../flat-cases";
import { groupOverviewSlices, type GroupOverview } from "../group-overview";
import { clockDay, dataClock, type LogClock } from "../log-clock";
import { shownLogName } from "../opened-log-file";
import { known, SLICED_EVENTS } from "../slices";
import { calendarSeconds, dayDuration, longDuration, workingDuration, type Measure } from "../timing-overview";
import type { MineraExport, Trace } from "../types";
import { useWorkingHours, workingSchedule, type WorkingSchedule } from "../working-hours";
import { useSliced } from "./useSliced";

export interface ComparisonState {
  clock: LogClock;
  schedule: WorkingSchedule | null;
  duration: (seconds: number) => string;
  /** Round LM-C68: the time cases should finish within: as typed, its setter, and in effect. */
  targetSetting: TargetSetting;
  setTarget: (next: TargetSetting) => void;
  target: CaseTarget | null;
  /** What the cases can be told apart by; null while it is worked out (or not asked for). */
  groupings: readonly Grouping[] | null;
  /** The filtered cases can be compared with those left out. */
  canFilter: boolean;
  /** The filtered cases are what is compared. */
  byFilter: boolean;
  picked: { grouping: Grouping; a: CaseGroup; b: CaseGroup | null; every: boolean } | null;
  /** Round LM-C67: every group of the picked grouping side by side (then `result` is null). */
  overview: { value: GroupOverview; label: string } | null;
  /** Round LM-C67: this log and those opened before it, when there are any. */
  logs: Grouping | null;
  /** Two logs are what is compared: what is to be known about reading them as one. */
  joined: (Pick<JoinedLogs, "shared" | "startsLeftOut" | "only"> & { spans: Pair<string | null> }) | null;
  /** The cases shown as arrays, once read. */
  flat: FlatCases | null;
  /** The two groups compared, null while they are read (or when one is empty). */
  result: { compared: Comparison; names: Pair<GroupName>; ids: () => string[]; both: number; given: number | null; byDuration: boolean } | null;
  /** Still working it out. */
  pending: boolean;
}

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
  const flat = useSliced(function* () {
    if (!needed) return null;
    const far = yield* farDateSlices(traces);
    return yield* flatCaseSlices(traces, activities, far?.within);
  }, [needed, traces, activities], small);
  const breakdowns = useSliced(() => needed && !(lazy && byLog) ? attributeBreakdownSlices(traces, { measure }) : known(null), [needed, lazy && byLog, traces, measure], small);
  const name = shownLogName(data.dataset);
  const [targetSetting, setTarget] = useCaseTarget(name);
  const target = useMemo(() => caseTarget(targetSetting, schedule), [targetSetting, schedule]);
  // Round LM-C68: the cases still running when the log (as opened) ends: short so far, and no target missed yet.
  const all = wholeFlatCases(wholeId), end = useMemo(() => filtered && all ? flatSpan(all)?.[1] ?? null : null, [filtered, all]);
  const running = useSliced(() => flat ? runningCaseSlices(flat, end) : known(null), [flat, end], small);
  const groupings = useSliced(() => flat && breakdowns && running ? groupingSlices(traces, flat, breakdowns, { measure, clock, duration, since: choice.since, target, running }) : known(null),
    [traces, flat, breakdowns, running, measure, clock, duration, choice.since, target], small);
  const logs = useMemo(() => flat && others.length ? logGroups({ name, table: flat, filtered, clock }, others) : null, [flat, others, name, filtered, clock]);
  const picked = useMemo(() => {
    if (byFilter) return null;
    if (!byLog) return groupings ? pickGroups(groupings, choice) : null;
    if (!logs) return null;
    const a = logs.groups.find((group) => group.id === choice.a) ?? logs.groups[0];
    return { grouping: logs, a, b: logs.groups.find((group) => group.id === choice.b && group !== a) ?? logs.groups.find((group) => group !== a)!, every: false };
  }, [byFilter, byLog, logs, groupings, choice]);
  const logOf = (group: CaseGroup) => group.id === "this" ? { table: flat!, clock } : others[Number(group.id.slice(6))];
  const joined = useSliced(function* () { return byLog && picked ? yield* joinLogSlices(logOf(picked.a), logOf(picked.b!), choice.same) : null; }, [byLog, picked, choice.same], small && others.every((log) => log.table.steps.length < SLICED_EVENTS));
  // Of both logs, or of the whole one beside its filtered cases, each against its own end.
  const runningBeside = useSliced(function* () {
    if (!target) return null;
    if (byFilter && whole) return yield* runningCaseSlices(whole);
    if (!byLog || !picked) return null;
    const [first, second] = [logOf(picked.a), logOf(picked.b!)], one = yield* runningCaseSlices(first.table), two = yield* runningCaseSlices(second.table);
    const both = new Uint8Array(one.length + two.length);
    both.set(one); both.set(two, one.length);
    return both;
  }, [target, byFilter, whole, byLog, picked], small && others.every((log) => log.table.steps.length < SLICED_EVENTS));
  const table = byFilter ? whole : byLog ? joined?.table ?? null : flat;
  const sides = useMemo(() => byFilter ? { sides: rest!, both: 0 } : byLog ? joined && { sides: joined.sides, both: 0 } : picked && !picked.every && flat ? groupSides(flat.ids.length, picked.a, picked.b) : null, [byFilter, rest, byLog, joined, picked, flat]);
  const overview = useSliced(function* () {
    if (!picked?.every || !flat) return null;
    const value = yield* groupOverviewSlices(flat, everyGroup(picked.grouping), measure, picked.grouping.id === "start", { running, target });
    return { picked, value: value && { value, label: picked.grouping.label } };
  }, [picked, flat, measure, running, target], small);
  const compared = useSliced(function* () { 
    const beside = byFilter || byLog ? runningBeside : running;
    if (!table || !sides || (target && !beside)) return null;
    return { value: yield* compareSlices(table, sides.sides, measure, { running: beside, target }) };
  }, [table, sides, measure, byFilter, byLog, runningBeside, running, target], small);
  const result = useMemo(() => compared?.value && table && sides ? {
    compared: compared.value, names: byFilter ? FILTER_NAMES : groupNames(picked!.a, picked!.b), both: sides.both,
    ids: () => table.ids.filter((_, index) => sides.sides[index] === 1),
    given: byFilter ? null : picked!.a.given ?? null, byDuration: picked?.grouping.id === "duration",
  } : null, [compared, table, sides, byFilter, picked]);
  return {
    clock, schedule, duration, targetSetting, setTarget, target, groupings, canFilter: rest !== null, byFilter, picked, result, logs, flat,
    overview: overview?.value ?? null,
    joined: byLog && joined && picked ? { ...joined, spans: [spanOf(logOf(picked.a)), spanOf(logOf(picked.b!))] } : null,
    pending: byFilter ? compared === null : needed && (picked ? picked.every ? overview === null : compared === null : byLog ? logs === null : groupings === null),
  };
}
