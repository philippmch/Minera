// Round LM-C230: what a log's cases can be told apart by and what is known of each (its time, targets, rules, whether it
// still runs), as Compare works it out (useComparison.ts), for the tables of one's own too (useTables.ts).

import { useMemo } from "react";
import { attributeBreakdownSlices, logDateOnly } from "../attribute-breakdown";
import { groupingSlices, type Grouping } from "../case-groups";
import { ruleReady, ruleResultSlices, useCaseRules, type RuleResult } from "../case-rules";
import { caseTargets, laterCaseSlices, runningCaseSlices, targetResultSlices, useCaseTargets } from "../case-target";
import { casesOfLogSlices, flatSpan, wholeFlatCases, type FlatCases } from "../flat-cases";
import { eventsOf } from "../lean-cases";
import { dataClock } from "../log-clock";
import { comparedModel, comparedRuleSlices, useModelChanges } from "../model-rules";
import { begunCaseSlices } from "../open-cases";
import { shownLogName } from "../opened-log-file";
import type { DeadlineClock } from "../model-deadlines";
import { known, SLICED_EVENTS, type Slices } from "../slices";
import { handsGrouping, outsideAmong, systemsAmong, systemWorkSlices, useSystemMarks, type SystemWork } from "../system-work";
import { calendarSeconds, dayDuration, longDuration, workingWords, type Measure } from "../timing-overview";
import type { MineraExport, Trace } from "../types";
import { useWorkingHours, workingSchedule, type WorkingSchedule } from "../working-hours";
import { useAmountPicks } from "./AmountSelect";
import { useSliced } from "./useSliced";

/** The mark of each case in the log as opened: a filtered part of it starts later and has cases of its own under way then. */
function begunOf(ids: readonly string[], { ids: every, begun }: FlatCases): Uint8Array {
  const under = new Set(every.filter((_, index) => begun![index]));
  return Uint8Array.from(ids, (id) => Number(under.has(id)));
}

/** How a time is put in words, and the groups by who did the work: the same objects each time, for what is kept of a log (sharedSlices). */
const inHours = new WeakMap<WorkingSchedule, (seconds: number) => string>(), handsOf = new WeakMap<SystemWork, Grouping | null>();
const inDays = (seconds: number) => seconds === 0 ? "0 days" : dayDuration(seconds);
function durationWords(schedule: WorkingSchedule | null, dateOnly: boolean): (seconds: number) => string {
  if (!schedule) return dateOnly ? inDays : longDuration;
  let words = inHours.get(schedule);
  if (!words) inHours.set(schedule, words = workingWords(schedule.dayHours));
  return words;
}
function groupsByHands(work: SystemWork | null, activities: readonly string[]): Grouping | null {
  if (!work) return null;
  let groups = handsOf.get(work);
  if (groups === undefined) handsOf.set(work, groups = handsGrouping(work, activities));
  return groups;
}

/** `needed`: work it out at all; `listed`: also the values of the log's columns, and with them the groupings. */
export function useGroupings({ data, traces, ready, filtered, wholeId, needed, listed = true, since }: {
  data: MineraExport; traces: readonly Trace[]; ready: boolean; filtered: boolean; wholeId?: string; needed: boolean; listed?: boolean; since: string | null;
}) {
  const [working] = useWorkingHours();
  const clock = useMemo(() => dataClock(data, traces), [data, traces]);
  const dateOnly = useMemo(() => ready && logDateOnly(traces, clock), [ready, traces, clock]);
  const schedule = useMemo(() => workingSchedule(working, clock), [working, clock]);
  const measure: Measure = schedule?.measure ?? calendarSeconds;
  const duration = durationWords(schedule, dateOnly);
  const small = useMemo(() => eventsOf(traces) < SLICED_EVENTS, [traces]);
  const activities = useMemo(() => data.activities.map((activity) => activity.name), [data.activities]);
  const flat = useSliced(() => needed ? casesOfLogSlices(traces, activities) : known(null), [needed, traces, activities], small);
  const breakdowns = useSliced(() => needed && listed ? attributeBreakdownSlices(traces, { measure }) : known(null), [needed, listed, traces, measure], small);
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
  const [allRules] = useCaseRules(name), rules = useMemo(() => allRules.filter(ruleReady), [allRules]), ruled = rules.length > 0;
  // Round RP: nor of a rule the model says.
  const modelChanges = useModelChanges(), told = useMemo(() => { const model = flat ? comparedModel(flat.names) : null; return !!model && !model.out && !!model.own.rules?.length; }, [flat, modelChanges]);
  const begun = useSliced(function* () { return flat && (ruled || told) ? filtered && all?.begun ? begunOf(flat.ids, all) : yield* begunCaseSlices(traces, activities) : null; }, [flat, ruled, told, filtered, all, traces, activities], small);
  // Round RL: and what a drawing of one's own says, where the log was checked against one.
  const counted = useMemo<DeadlineClock>(() => ({ clock, hours: working.text, ...(working.daysOff ? { daysOff: working.daysOff } : {}) }), [clock, working.text, working.daysOff]);
  const ruleResults = useSliced(function* (): Slices<RuleResult[] | null> {
    const own = !flat || !running || told && !begun ? null : !ruled ? [] : begun && (yield* ruleResultSlices(traces, flat, running, rules, begun));
    return own && [...own, ...yield* comparedRuleSlices({ table: flat!, running: running!, end: end ?? flatSpan(flat!)?.[1] ?? NaN }, counted, begun ?? undefined)];
  }, [flat, running, ruled, begun, rules, traces, end, counted, modelChanges], small);
  // Round LM-C112: the cases that went through without a person.
  const [marks] = useSystemMarks(name), resources = useMemo(() => (data.resources?.resources ?? []).map((resource) => resource.name), [data.resources]), systems = useMemo(() => systemsAmong(resources, marks), [resources, marks]), outsiders = useMemo(() => outsideAmong(resources, marks), [resources, marks]);
  const hands = useSliced(function* () { const work = flat && running && later && (systems.length || outsiders.length || marks[""]) ? yield* systemWorkSlices({ table: flat, running, later }, systems, marks[""] === true, clock, measure, outsiders) : null; return flat && running && later ? { grouping: groupsByHands(work, activities) } : null; }, [flat, running, later, systems, outsiders, marks, clock, measure, activities], small);
  const groupings = useSliced(() => flat && breakdowns && results && ruleResults && hands && running ? groupingSlices(traces, flat, breakdowns, { measure, clock, duration, since, targets: results, rules: ruleResults, hands: hands.grouping, running }) : known(null),
    [traces, flat, breakdowns, results, ruleResults, hands, running, measure, clock, duration, since], small);
  return { clock, end, schedule, measure, duration, small, activities, flat, breakdowns, amountPicks, name, targetSettings, setTargets, targets, all, running, later, results, rules, ruled, ruleResults, counted, modelChanges, groupings, resources, systems, outsiders };
}
