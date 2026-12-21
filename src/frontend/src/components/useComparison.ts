import { useMemo } from "react";
import { attributeBreakdownSlices, logDateOnly } from "../attribute-breakdown";
import { FILTER_NAMES, filterSides, groupingSlices, groupNames, groupSides, pickGroups, type CaseGroup, type CompareChoice, type Grouping } from "../case-groups";
import { compareSlices, type Comparison, type GroupName, type Pair } from "../compare";
import { farDateSlices } from "../far-dates";
import { flatCaseSlices, wholeFlatCases } from "../flat-cases";
import { dataClock, type LogClock } from "../log-clock";
import { known, SLICED_EVENTS } from "../slices";
import { calendarSeconds, dayDuration, longDuration, workingDuration, type Measure } from "../timing-overview";
import type { MineraExport, Trace } from "../types";
import { useWorkingHours, workingSchedule, type WorkingSchedule } from "../working-hours";
import { useSliced } from "./useSliced";

export interface ComparisonState {
  clock: LogClock;
  schedule: WorkingSchedule | null;
  duration: (seconds: number) => string;
  /** What the cases can be told apart by; null while it is worked out (or not asked for). */
  groupings: readonly Grouping[] | null;
  /** The filtered cases can be compared with those left out. */
  canFilter: boolean;
  /** The filtered cases are what is compared. */
  byFilter: boolean;
  picked: { grouping: Grouping; a: CaseGroup; b: CaseGroup | null } | null;
  /** The two groups compared, null while they are read (or when one is empty). */
  result: { compared: Comparison; names: Pair<GroupName>; ids: () => string[]; both: number; given: number | null; byDuration: boolean } | null;
  /** Still working it out. */
  pending: boolean;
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
  const needed = ready && (lazy ? !byFilter && choice.by !== null && choice.by !== "filter" : true);
  const activities = useMemo(() => data.activities.map((activity) => activity.name), [data.activities]);
  const flat = useSliced(function* () {
    if (!needed) return null;
    const far = yield* farDateSlices(traces);
    return yield* flatCaseSlices(traces, activities, far?.within);
  }, [needed, traces, activities], small);
  const breakdowns = useSliced(() => needed ? attributeBreakdownSlices(traces, { measure }) : known(null), [needed, traces, measure], small);
  const groupings = useSliced(() => flat && breakdowns ? groupingSlices(traces, flat, breakdowns, { measure, clock, duration, since: choice.since }) : known(null),
    [traces, flat, breakdowns, measure, clock, duration, choice.since], small);
  const picked = useMemo(() => !byFilter && groupings ? pickGroups(groupings, choice) : null, [byFilter, groupings, choice]);
  const table = byFilter ? whole : flat;
  const sides = useMemo(() => byFilter ? { sides: rest!, both: 0 } : picked && flat ? groupSides(flat.ids.length, picked.a, picked.b) : null, [byFilter, rest, picked, flat]);
  const compared = useSliced(function* () { return table && sides ? { value: yield* compareSlices(table, sides.sides, measure) } : null; }, [table, sides, measure], small);
  const result = useMemo(() => compared?.value && table && sides ? {
    compared: compared.value, names: byFilter ? FILTER_NAMES : groupNames(picked!.a, picked!.b), both: sides.both,
    ids: () => table.ids.filter((_, index) => sides.sides[index] === 1),
    given: byFilter ? null : picked!.a.given ?? null, byDuration: picked?.grouping.id === "duration",
  } : null, [compared, table, sides, byFilter, picked]);
  return {
    clock, schedule, duration, groupings, canFilter: rest !== null, byFilter, picked, result,
    pending: byFilter ? compared === null : needed && (groupings === null || (picked !== null && compared === null)),
  };
}
