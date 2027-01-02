// Round LM-C14: the filters of the log open before, offered on the next one.
// A monthly export opened next to last month's (or a log opened again with
// other columns) started over without its filters: the reader had to set the
// same time frame, dropped activities and durations once more, field by field.
// The new log now offers "Apply the same filters", says what they are, and
// names what would match nothing in it (an activity it does not have, a time
// frame outside its dates).
import { renamedSteps } from "./step-names";
import { conditionSteps, type CaseCondition } from "./case-conditions";
import type { FilterOptions, MinerOptions } from "./api";
import { setupPhrases, type CarriedSetup } from "./log-setups";
import { describeFilters, timeFrameWords } from "./filter-summary";
import { clockDay, parseInstant, UTC_CLOCK, wallInputText, wallInputWithOffset, type LogClock } from "./log-clock";
import { hasActiveFilters, hasActiveMinerOptions } from "./app-logic";
import { sameDownload } from "./filtered-files";
import { isFilteredDownload } from "./log-csv";
import { bareColumn, columnSources, columnSteps, withoutOwnedColumns } from "./added-columns";

export interface CarriedFilters {
  /** The log the filters were applied to. */
  from: string;
  filters: FilterOptions & MinerOptions;
  /** Round LM-C76: the targets and the comparison set up on it (log-setups.ts). */
  setup?: CarriedSetup;
}

/** Round LM-C104: what is left to offer on the log `name`: nothing of the filters whose result it is. */
export function withoutOwnFilters(name: string, carried: CarriedFilters | null): CarriedFilters | null {
  // Round LM-C343: "orders - filtered.csv has the same columns: open both as one log" was said of the same cases saved as a workbook.
  if (carried && sameDownload(name, carried.from)) return null;
  if (!carried || !isFilteredDownload(name, carried.from)) return carried;
  return withoutFilters(carried);
}

/** Round OD: what is offered on a log cut out of the one it comes from: what that one was held to, not its filters nor that the two are alike. */
export function withoutFilters(carried: CarriedFilters | null): CarriedFilters | null {
  const setup = carried?.setup;
  return carried && setup && (setup.targets.length > 0 || (setup.rules?.length ?? 0) > 0 || (setup.notes ?? 0) > 0 || setup.compare !== null) ? { ...carried, filters: {} } : null;
}

export interface CarriedFiltersOffer {
  /** What would be applied: without the added columns this log holds itself. */
  filters: FilterOptions & MinerOptions;
  /** The filters in words, as under the Filters bar. */
  phrases: string[];
  /** What in them this log lacks, in words ("has no activity “Cancel”"). */
  missing: string[];
  /** True when a "keep only" filter names nothing this log has (so applying them keeps no case). */
  keepsNothing: boolean;
  /**
   * When only the time frame misses this log (next month's export of the same
   * process), the other filters on their own, or null.
   */
  withoutTimeFrame: (FilterOptions & MinerOptions) | null;
  /** Round LM-C76: the filters with a time frame of whole months moved on to the next ones this log has ("in December 2025"), or null. */
  moved: { filters: FilterOptions & MinerOptions; words: string } | null;
}

/**
 * Round LM-C76: a time frame of one month, or as many as divide a year (a quarter, a half), or whole years, moved on by
 * its own length to the first such period after it that the log reaches into. A report on November becomes December's.
 */
export function movedTimeFrame(f: FilterOptions, span: readonly [number, number] | null | undefined, clock: LogClock = UTC_CLOCK): { timeFrom: string; timeTo: string; words: string } | null {
  if (!span || !f.timeFrom || !f.timeTo) return null;
  const from = wallInputText(f.timeFrom), to = wallInputText(f.timeTo);
  if (!/^in /.test(timeFrameWords(f.timeFrom, f.timeTo) ?? "")) return null;
  const month = (day: string) => Number(day.slice(0, 4)) * 12 + Number(day.slice(5, 7)) - 1;
  const first = month(from), length = month(to) - first + 1, last = month(clockDay(clock, span[1])), logFirst = month(clockDay(clock, span[0]));
  if (length < 1 || length % 12 !== 0 && (12 % length !== 0 || first % length !== 0)) return null;
  // The first period after the old one that ends in or after the log's first month.
  const steps = Math.max(1, Math.ceil((logFirst - (first + length - 1)) / length)), start = first + steps * length;
  if (start > last) return null;
  const text = (at: number) => `${Math.floor(at / 12)}-${String(at % 12 + 1).padStart(2, "0")}`, end = start + length - 1;
  const lastDay = new Date(Date.UTC(Math.floor(end / 12), end % 12 + 1, 0)).getUTCDate();
  const timeFrom = wallInputWithOffset(clock, `${text(start)}-01${from.slice(10)}`), timeTo = wallInputWithOffset(clock, `${text(end)}-${lastDay}${to.slice(10)}`);
  return { timeFrom, timeTo, words: timeFrameWords(timeFrom, timeTo) ?? "" };
}

const count = (value: number) => value.toLocaleString("en-US");
/** How many of the cases picked by their id a log has. */
function held(ids: readonly string[], picked: readonly string[] | undefined): { held: number; all: number } {
  const wanted = new Set(picked), all = wanted.size;
  for (let at = 0; at < ids.length && wanted.size; at++) wanted.delete(ids[at]);
  return { held: all - wanted.size, all };
}
const quoted = (values: readonly string[]) => values.map((value) => `“${value}”`).join(", ");

/**
 * What applying `carried` to a log with these activities, resources and time
 * span would mean. Names are matched exactly, as the filters match them.
 */
export function carriedFiltersOffer(carried: CarriedFilters, log: { activities: readonly string[]; resources: readonly string[]; span?: readonly [number, number] | null; dataset?: string; clock?: LogClock; columns?: readonly string[]; /** Round LM-C254: the ids of its cases, where they are known already. */ caseIds?: readonly string[] | null }): CarriedFiltersOffer {
  const f = carried.filters.addedColumns?.length && log.columns ? withoutOwnedColumns(carried.filters, log.columns) : carried.filters;
  // Round LM-C43: the other filters name the steps as they read after the renames; the renames name the log's own.
  // Round LM-C44: resources the same way.
  const activities = new Set(renamedSteps(log.activities, f.renameActivities)), resources = new Set(renamedSteps(log.resources, f.renameResources));
  const unknownActivities = new Set<string>(), unknownResources = new Set<string>();
  let keepsNothing = false;
  const named = [
    ...(f.removeActivities ?? []), ...(f.keepActivities ?? []), ...(f.startActivities ?? []), ...(f.endActivities ?? []),
    f.reworkActivity, f.attributeActivity, f.betweenStart, f.betweenEnd, f.prefixActivity, f.suffixActivity, f.pathPredecessor, f.pathSuccessor,
    ...(f.keepDirectlyFollows ?? []).flatMap((pair) => pair.split(" -> ")), ...(f.keepEventuallyFollows ?? []).flatMap((pair) => pair.split(" -> ")),
    ...(f.admittedVariantLists ?? []).flat(),
    // Round LM-C55: the steps of a further condition, and the steps it is read on.
    ...(f.attributeConditions ?? []).flatMap((condition) => [...(condition.key === "concept:name" ? [...condition.keep ?? [], ...condition.remove ?? []] : []), condition.activity]),
    // Round LM-C56: the two steps of the time between them.
    f.stepSpan?.from, f.stepSpan?.to,
    // Round LM-C233: the steps the combined conditions name.
    ...[...f.caseConditions ?? [], ...f.stepConditions ?? []].flat().flatMap(conditionSteps),
    // Round LM-C235: and those the reader's own columns are worked out from.
    ...(f.addedColumns ?? []).flatMap(columnSteps),
  ];
  if (!f.activityWithLifecycle && log.activities.length)
    for (const [from] of f.renameActivities ?? []) if (!log.activities.includes(from)) unknownActivities.add(from);
  // Steps named by status ("Approve+complete") are not the log's activity names.
  if (!f.activityWithLifecycle && log.activities.length)
    for (const name of named) if (name && !activities.has(name)) unknownActivities.add(name);
  if (log.resources.length) for (const name of [...(f.removeResources ?? []), ...(f.keepResources ?? [])]) if (!resources.has(name)) unknownResources.add(name);
  if (log.resources.length) for (const [from] of f.renameResources ?? []) if (!log.resources.includes(from)) unknownResources.add(from);
  // Round LM-C46: the resources of a handover kept or left out; a kept handover between resources the log lacks keeps nothing.
  if (log.resources.length) for (const [from, to] of [...(f.keepHandovers ?? []), ...(f.removeHandovers ?? [])]) for (const name of [from, to]) if (!resources.has(name)) unknownResources.add(name);
  if (log.resources.length && f.keepHandovers?.length && f.keepHandovers.every(([from, to]) => !resources.has(from) || !resources.has(to))) keepsNothing = true;
  // Round LM-C55: a further condition keeping only steps or resources this log lacks keeps nothing.
  for (const condition of f.attributeConditions ?? []) {
    if (condition.key === "org:resource" && log.resources.length) for (const name of [...condition.keep ?? [], ...condition.remove ?? []]) if (!resources.has(name)) unknownResources.add(name);
    if (condition.keep?.length && condition.key === "concept:name" && !f.activityWithLifecycle && log.activities.length && condition.keep.every((name) => !activities.has(name))) keepsNothing = true;
    if (condition.keep?.length && condition.key === "org:resource" && log.resources.length && condition.keep.every((name) => !resources.has(name))) keepsNothing = true;
  }
  // Round LM-C233: a line of which every condition asks for a step or a person this log lacks.
  for (const line of [...f.caseConditions ?? [], ...f.stepConditions ?? []]) {
    const people = line.filter(({ kind, key }) => kind === "value" && key === "org:resource");
    if (log.resources.length) for (const { values = [] } of people) for (const name of values) if (!resources.has(name)) unknownResources.add(name);
    const never = ({ kind, not, step, other, key, values = [], min, max, moment, against }: CaseCondition) => {
      const steps = log.activities.length > 0 && !f.activityWithLifecycle;
      if (not) return false;
      if (steps && [moment, against].some((of) => of?.kind === "step" && !activities.has(of.name ?? ""))) return true;
      if (kind === "distinct" && !min) return false;
      if (steps && step && !activities.has(step)) return kind === "step" ? min === undefined ? max === undefined : min > 0 : kind !== "blank";
      if (steps && other && !activities.has(other)) return true;
      if (steps && (kind === "first" || kind === "last" || kind === "phase")) return values.every((name) => !activities.has(name));
      return kind === "value" && key === "org:resource" && log.resources.length > 0 && values.every((name) => !resources.has(name));
    };
    // Round LM-C237: a phase of which this log has no step at all.
    for (const { kind, values = [] } of line) if (kind === "phase" && !f.activityWithLifecycle && log.activities.length && values.every((name) => !activities.has(name))) for (const name of values) unknownActivities.add(name);
    if (line.length && line.every(never)) keepsNothing = true;
  }
  if (!f.activityWithLifecycle && log.activities.length && f.stepSpan && !f.stepSpan.remove && (!activities.has(f.stepSpan.from) || !activities.has(f.stepSpan.to))) keepsNothing = true;
  if (!f.activityWithLifecycle && log.activities.length && f.keepActivities?.length && f.keepActivities.every((name) => !activities.has(name))) keepsNothing = true;
  if (log.resources.length && f.keepResources?.length && f.keepResources.every((name) => !resources.has(name))) keepsNothing = true;
  if (!f.activityWithLifecycle && log.activities.length && f.startActivities?.length && f.startActivitiesPositive !== false && f.startActivities.every((name) => !activities.has(name))) keepsNothing = true;
  if (!f.activityWithLifecycle && log.activities.length && f.endActivities?.length && f.endActivitiesPositive !== false && f.endActivities.every((name) => !activities.has(name))) keepsNothing = true;
  const missing: string[] = [];
  // Round LM-C235: a column worked out from one this log lacks is empty here.
  const owned = new Set([...log.columns ?? [], ...(f.addedColumns ?? []).map(({ name }) => name), "org:resource", "concept:name", "lifecycle:transition", "time:timestamp"].map(bareColumn));
  const lacking = log.columns ? [...new Set((f.addedColumns ?? []).flatMap(columnSources).filter((name) => !owned.has(name)))] : [];
  if (lacking.length) missing.push(`has no ${lacking.length === 1 ? "column" : "columns"} ${quoted(lacking)}`);
  let withoutTimeFrame: (FilterOptions & MinerOptions) | null = null, onlyFrame = false;
  if (unknownActivities.size) missing.push(`has no ${unknownActivities.size === 1 ? "activity" : "activities"} ${quoted([...unknownActivities])}`);
  if (unknownResources.size) missing.push(`has no ${unknownResources.size === 1 ? "resource" : "resources"} ${quoted([...unknownResources])}`);
  // Round LM-C17: cases picked by id belong to the log they were picked in.
  if ((f.keepCaseIds?.length || f.removeCaseIds?.length) && log.dataset !== undefined && carried.from && log.dataset !== carried.from) {
    // Round LM-C254: how many of them it holds. The 53 invoices picked in November because they wait are over in December's export, or not in it.
    const kept = log.caseIds ? held(log.caseIds, f.keepCaseIds) : null, removed = log.caseIds ? held(log.caseIds, f.removeCaseIds) : null, of = kept && removed && { held: kept.held + removed.held, all: kept.all + removed.all };
    if (!of) missing.push(`may not hold the cases picked by their id in ${carried.from}`);
    else if (of.held < of.all) missing.push(`holds ${of.held ? count(of.held) : "none"} of the ${of.all === 1 ? "one case" : `${count(of.all)} cases`} picked by ${of.all === 1 ? "its" : "their"} id in ${carried.from}`);
    if (kept?.all && !kept.held) keepsNothing = true;
  }
  // A time frame wholly before or after this log's events keeps nothing.
  if (log.span && (f.timeFrom || f.timeTo)) {
    const from = f.timeFrom ? parseInstant(f.timeFrom) : null, to = f.timeTo ? parseInstant(f.timeTo) : null;
    // Round LM-C76: on the log's own clock last month's frame ends where this month's log begins.
    const slack = log.clock ? 0 : 86_400_000;
    if ((from !== null && from > log.span[1] + slack) || (to !== null && to < log.span[0] - slack)) {
      const day = (time: number) => new Date(time).toISOString().slice(0, 10);
      missing.push(`has no events in that time frame (its events run from ${day(log.span[0])} to ${day(log.span[1])})`);
      const { timeFrom: _from, timeTo: _to, timeMode: _mode, ...rest } = f;
      if (!keepsNothing && (hasActiveFilters(rest) || hasActiveMinerOptions(rest))) withoutTimeFrame = rest;
      onlyFrame = !keepsNothing;
      keepsNothing = true;
    }
  }
  const frame = (!keepsNothing || withoutTimeFrame || onlyFrame) && movedTimeFrame(f, log.span, log.clock);
  const moved = frame ? { filters: { ...f, timeFrom: frame.timeFrom, timeTo: frame.timeTo }, words: frame.words } : null;
  return { filters: f, phrases: [...describeFilters(f), ...(carried.setup ? setupPhrases(carried.setup) : [])], missing, keepsNothing, withoutTimeFrame, moved };
}
