// Fills the Filters form from filters applied before the form existed (a log
// reopened after a reload re-applies the filters it had). The fields the form
// can show are seeded; the rest are carried and sent along with the form's
// own options, so applying the form never silently drops them.
import type { AttributeCondition, FilterOptions, MinerOptions, StepSpan } from "./api";
import type { DurationUnit } from "./duration-units";
import type { CaseCondition } from "./case-conditions";
import { hasActiveMinerOptions } from "./app-logic";
import { withCondition } from "./attribute-breakdown";

type Options = FilterOptions & MinerOptions;

export interface FilterFormSeed {
  topVariants?: string;
  minFrequency?: string;
  variantCoverage?: string;
  variantMinCoverage?: string;
  variantMaxCoverage?: string;
  variantPercentage?: string;
  startActivities?: string;
  startActivitiesPositive?: boolean;
  endActivities?: string;
  endActivitiesPositive?: boolean;
  succession?: { action: "keep" | "remove"; relation: "directly" | "eventually"; from: string; to: string };
  tracePattern?: string;
  tracePatternPositive?: boolean;
  variantLists?: string[][];
  variantListsKeep?: boolean;
  activityMode?: "drop" | "keep_cases" | "remove_cases";
  activities?: string[];
  removedResources?: string[];
  removedLifecycles?: string[];
  activityWithLifecycle?: boolean;
  /** Round LM-C43: steps given another name. */
  renameActivities?: [string, string][];
  /** Round LM-C44: resources given another name. */
  renameResources?: [string, string][];
  /** Round LM-C45: other columns' values given another name. */
  renameValues?: [string, string, string][];
  /** Round LM-C46: handovers of work whose cases are kept or left out (from the Resources view). */
  keepHandovers?: [string, string][];
  removeHandovers?: [string, string][];
  /** Round LM-C55: more columns' values on whole cases (from a search or a second Keep). */
  attributeConditions?: AttributeCondition[];
  /** Round LM-C56: the time from one step to another (from Timing or a search). */
  stepSpan?: StepSpan;
  /** Round LM-C233: conditions combined. */
  caseConditions?: CaseCondition[][];
  stepConditions?: CaseCondition[][];
  /** Round ON: only this many of the most common steps. */
  maxActivities?: string;
  timeFrom?: string;
  timeTo?: string;
  timeMode?: NonNullable<FilterOptions["timeMode"]>;
  caseDurationMin?: string;
  caseDurationMax?: string;
  caseDurationUnit?: DurationUnit;
  /** The working-hours schedule a working-time duration filter counted (round LM-C10). */
  caseDurationWorkingText?: string;
  /** Round LM-C11: the adjacent path filter, its wait bounds in a unit (working time when the schedule is given). */
  path?: { from: string; to: string; positive: boolean; min: string; max: string; unit: DurationUnit; workingText?: string };
  maxCases?: string;
  minLength?: string;
  maxLength?: string;
  reworkActivity?: string;
  reworkMin?: string;
  betweenStart?: string;
  betweenEnd?: string;
  noiseThreshold?: string;
  /** Batch discovery with the form's own settings (round LM-C2: the Timeline's "Find batches"). */
  batches?: boolean;
  batchMergeDistanceSeconds?: string;
  batchMinSize?: string;
  batchTimeOrder?: boolean;
}

const UNIT_SECONDS: Record<Exclude<DurationUnit, "working hours" | "working days">, number> = {
  seconds: 1, minutes: 60, hours: 3600, days: 86400, weeks: 604800,
};

/** A number as the form shows it: no float noise (0.30000000000000004 -> 0.3). */
function formNumber(value: number): string {
  return String(Number(value.toPrecision(12)));
}

/**
 * The unit bounds in seconds read back in, and each bound as the form shows
 * it: working days (when whole-ish) or working hours for a working-time
 * filter of `dayHours` a day, else the largest unit that fits.
 */
export function boundsInUnit(seconds: Array<number | undefined>, dayHours?: number): { unit: DurationUnit; shown: (value: number | undefined) => string } {
  const given = seconds.filter((value): value is number => value !== undefined && Number.isFinite(value));
  let unit: DurationUnit, size: number;
  if (dayHours !== undefined) {
    const day = dayHours * 3600;
    unit = given.every((value) => Math.abs(value / day * 100 - Math.round(value / day * 100)) < 1e-6) ? "working days" : "working hours";
    size = unit === "working days" ? day : 3600;
  } else {
    unit = durationFormUnit(given);
    size = UNIT_SECONDS[unit];
  }
  return { unit, shown: (value) => value === undefined ? "" : formNumber(value / size) };
}

/**
 * The largest unit that shows both durations as numbers with at most two decimals. Round LM-C295: no weeks, as in the
 * filter's own words: 14 days came back as 2 weeks.
 */
export function durationFormUnit(seconds: Array<number | undefined>): Exclude<DurationUnit, "weeks" | "working hours" | "working days"> {
  const given = seconds.filter((value): value is number => value !== undefined && Number.isFinite(value));
  for (const unit of ["days", "hours", "minutes"] as const) {
    const factor = UNIT_SECONDS[unit];
    if (given.every((value) => Math.abs(value / factor * 100 - Math.round(value / factor * 100)) < 1e-6)) return unit;
  }
  return "seconds";
}

function percent(fraction: number | undefined): string | undefined {
  return fraction === undefined ? undefined : formNumber(fraction * 100);
}

function count(value: number | undefined): string | undefined {
  return value === undefined ? undefined : formNumber(value);
}

/**
 * Splits applied filters into what the Filters form can show and what it
 * cannot (carried: kept as they are when the form is applied).
 */
export function filterFormSeed(applied: Options): { seed: FilterFormSeed; carried: Options } {
  const rest: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(applied)) if (value !== undefined) rest[key] = value;
  const seed: FilterFormSeed = {};
  const take = <K extends keyof Options>(key: K): Options[K] => {
    const value = rest[key as string] as Options[K];
    delete rest[key as string];
    return value;
  };
  const single = (list: string[] | undefined) => list && list.length === 1 ? list[0] : undefined;

  if (applied.topVariants !== undefined) seed.topVariants = count(take("topVariants"));
  if (applied.minVariantFrequency !== undefined) seed.minFrequency = count(take("minVariantFrequency"));
  if (applied.variantCoverage !== undefined) seed.variantCoverage = percent(take("variantCoverage"));
  if (applied.variantMinCoverage !== undefined) seed.variantMinCoverage = percent(take("variantMinCoverage"));
  if (applied.variantMaxCoverage !== undefined) seed.variantMaxCoverage = percent(take("variantMaxCoverage"));
  if (applied.variantPercentage !== undefined) seed.variantPercentage = percent(take("variantPercentage"));

  if (applied.maxActivities !== undefined && applied.topActivitiesAttributeKey === undefined) seed.maxActivities = count(take("maxActivities"));

  const start = single(applied.startActivities);
  if (start !== undefined) {
    take("startActivities");
    seed.startActivities = start;
    seed.startActivitiesPositive = take("startActivitiesPositive") ?? true;
  }
  const end = single(applied.endActivities);
  if (end !== undefined) {
    take("endActivities");
    seed.endActivities = end;
    seed.endActivitiesPositive = take("endActivitiesPositive") ?? true;
  }

  // The form holds one succession pair ("A -> B").
  const successions = ([
    ["keep", "directly", "keepDirectlyFollows"],
    ["remove", "directly", "removeDirectlyFollows"],
    ["keep", "eventually", "keepEventuallyFollows"],
    ["remove", "eventually", "removeEventuallyFollows"],
  ] as const).filter(([, , key]) => applied[key]?.length);
  if (successions.length === 1) {
    const [action, relation, key] = successions[0];
    const pair = single(applied[key]);
    const parts = pair?.split(" -> ");
    if (parts && parts.length === 2 && parts[0] && parts[1]) {
      take(key);
      seed.succession = { action, relation, from: parts[0], to: parts[1] };
    }
  }

  const pattern = single(applied.tracePatterns);
  if (pattern !== undefined) {
    take("tracePatterns");
    seed.tracePattern = pattern;
    seed.tracePatternPositive = take("tracePatternPositive") !== false;
  }
  if (applied.admittedVariantLists?.length) {
    seed.variantLists = take("admittedVariantLists");
    seed.variantListsKeep = take("admittedVariantsPositive") !== false;
  }

  // Activity chips: dropped events, or whole cases kept/removed by activity.
  const caseValues = applied.keepAttributeValues ?? applied.removeAttributeValues;
  if (applied.removeActivities?.length) {
    seed.activityMode = "drop";
    seed.activities = take("removeActivities");
  } else if (applied.attributeKey === "concept:name" && applied.attributeMode === "traces" && caseValues?.length
    && !(applied.keepAttributeValues?.length && applied.removeAttributeValues?.length)) {
    seed.activityMode = applied.keepAttributeValues?.length ? "keep_cases" : "remove_cases";
    seed.activities = caseValues;
    take("attributeKey"); take("attributeMode"); take("keepAttributeValues"); take("removeAttributeValues");
  }
  if (applied.removeResources?.length) seed.removedResources = take("removeResources");
  if (applied.removeLifecycles?.length) seed.removedLifecycles = take("removeLifecycles");
  if (applied.activityWithLifecycle !== undefined) seed.activityWithLifecycle = take("activityWithLifecycle");
  if (applied.renameActivities !== undefined) seed.renameActivities = take("renameActivities")?.map(([from, to]) => [from, to] as [string, string]);
  if (applied.renameResources !== undefined) seed.renameResources = take("renameResources")?.map(([from, to]) => [from, to] as [string, string]);
  if (applied.renameValues !== undefined) seed.renameValues = take("renameValues")?.map(([key, from, to]) => [key, from, to] as [string, string, string]);
  if (applied.keepHandovers !== undefined) seed.keepHandovers = take("keepHandovers")?.map(([from, to]) => [from, to] as [string, string]);
  if (applied.removeHandovers !== undefined) seed.removeHandovers = take("removeHandovers")?.map(([from, to]) => [from, to] as [string, string]);
  if (applied.attributeConditions !== undefined) seed.attributeConditions = take("attributeConditions")?.map((condition) => ({ ...condition }));
  // Round LM-C85: a column's values kept or left out from the Event log stand in the panel's own column picker, whole cases as there.
  const picked = (key: string, keep?: string[], remove?: string[]) => {
    for (const [values, side] of [[keep, true], [remove, false]] as const) if (values?.length) seed.attributeConditions = withCondition({ attributeConditions: seed.attributeConditions }, { key }, values, side).attributeConditions;
  };
  if (rest.attributeKey && applied.attributeKey && applied.attributeMode === "traces" && !applied.attributeActivity && !applied.attributeValuesText && (applied.keepAttributeValues?.length || applied.removeAttributeValues?.length)) {
    take("attributeMode"); picked(take("attributeKey")!, take("keepAttributeValues"), take("removeAttributeValues"));
  }
  if (applied.caseAttributeKey && !applied.caseAttributeValuesText && (applied.keepCaseAttributeValues?.length || applied.removeCaseAttributeValues?.length))
    picked(`case:${take("caseAttributeKey")!}`, take("keepCaseAttributeValues"), take("removeCaseAttributeValues"));
  for (const key of ["caseConditions", "stepConditions"] as const) if (applied[key] !== undefined) seed[key] = take(key)?.map((line) => line.map((condition) => ({ ...condition })));
  if (applied.stepSpan !== undefined) { const span = take("stepSpan"); if (span) seed.stepSpan = { ...span }; }

  if (applied.timeFrom !== undefined || applied.timeTo !== undefined) {
    seed.timeFrom = take("timeFrom") ?? "";
    seed.timeTo = take("timeTo") ?? "";
    seed.timeMode = take("timeMode") ?? "events";
  }
  // Round LM-C41: the app sets the step-start column again on every apply (it belongs to the log, not the form).
  take("caseDurationStartColumn"); take("caseDurationStartDayFirst");
  take("pathStartColumn"); take("pathStartDayFirst");
  if ((applied.caseDurationMin !== undefined || applied.caseDurationMax !== undefined) && applied.caseDurationWorkingSlots) {
    // Working time reads back in working days when whole-ish, else working hours.
    const day = (applied.caseDurationWorkingDayHours ?? 8) * 3600;
    const given = [applied.caseDurationMin, applied.caseDurationMax].filter((value): value is number => value !== undefined);
    const unit: DurationUnit = given.every((value) => Math.abs(value / day * 100 - Math.round(value / day * 100)) < 1e-6) ? "working days" : "working hours";
    const size = unit === "working days" ? day : 3600;
    const shown = (value: number | undefined) => value === undefined ? "" : formNumber(value / size);
    seed.caseDurationMin = shown(take("caseDurationMin"));
    seed.caseDurationMax = shown(take("caseDurationMax"));
    seed.caseDurationUnit = unit;
    take("caseDurationWorkingSlots"); take("caseDurationWorkingDayHours");
    seed.caseDurationWorkingText = take("caseDurationWorkingText");
  } else if (applied.caseDurationMin !== undefined || applied.caseDurationMax !== undefined) {
    const unit = durationFormUnit([applied.caseDurationMin, applied.caseDurationMax]);
    const shown = (value: number | undefined) => value === undefined ? "" : formNumber(value / UNIT_SECONDS[unit]);
    seed.caseDurationMin = shown(take("caseDurationMin"));
    seed.caseDurationMax = shown(take("caseDurationMax"));
    seed.caseDurationUnit = unit;
  }
  // The adjacent path filter on the log's own columns (the Process map's
  // "Keep cases where this wait took longer", or typed in the form).
  if (applied.pathPredecessor && applied.pathSuccessor && !applied.pathActivityAttribute && !applied.pathTimestampAttribute) {
    const min = take("pathMinPerformance"), max = take("pathMaxPerformance");
    const working = take("pathWorkingSlots"), dayHours = take("pathWorkingDayHours"), workingText = take("pathWorkingText");
    const bounds = boundsInUnit([min, max], working && (min !== undefined || max !== undefined) ? dayHours ?? 8 : undefined);
    seed.path = {
      from: take("pathPredecessor")!, to: take("pathSuccessor")!, positive: take("pathPositive") !== false,
      min: bounds.shown(min), max: bounds.shown(max), unit: bounds.unit,
      ...(working && workingText !== undefined ? { workingText } : {}),
    };
  }
  if (applied.maxCases !== undefined) seed.maxCases = count(take("maxCases"));
  if (applied.minLength !== undefined) seed.minLength = count(take("minLength"));
  if (applied.maxLength !== undefined) seed.maxLength = count(take("maxLength"));
  if (applied.reworkActivity) {
    seed.reworkActivity = take("reworkActivity");
    seed.reworkMin = count(take("reworkMin")) ?? "";
  }
  if (applied.betweenStart && applied.betweenEnd) {
    seed.betweenStart = take("betweenStart");
    seed.betweenEnd = take("betweenEnd");
  }
  if (applied.noiseThreshold !== undefined) seed.noiseThreshold = formNumber(take("noiseThreshold") as number);
  // Plain batch discovery (the log variant on the selected columns) fits the
  // form; a table variant or other columns stay carried.
  if (applied.batches && (applied.batchVariant ?? "log") === "log" && !applied.batchActivityAttribute && !applied.batchResourceAttribute &&
      !applied.batchTimestampAttribute && !applied.batchCaseIdAttribute && !applied.batchStartTimestampAttribute && !applied.batchEventIdAttribute) {
    take("batches"); take("batchVariant");
    seed.batches = true;
    seed.batchMergeDistanceSeconds = count(take("batchMergeDistanceSeconds"));
    seed.batchMinSize = count(take("batchMinSize"));
    seed.batchTimeOrder = take("batchTimeOrder") === true;
  }
  return { seed, carried: rest as Options };
}

/** Whether carried options hold anything the form's Apply would send. */
export function hasCarriedOptions(carried: Options): boolean {
  return Object.keys(carried).length > 0;
}

/** Carried options without their filters (Clear filters keeps miner settings). */
export function carriedWithoutFilters(carried: Options): Options {
  const kept: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(carried)) {
    // Round LM-C235: nor are the reader's own columns filters.
    if (key === "addedColumns" || hasActiveMinerOptions({ [key]: value } as MinerOptions)) kept[key] = value;
  }
  return kept as Options;
}

/** The form's options with the carried ones filled in where the form sets nothing. */
export function withCarriedOptions<T extends Options>(options: T, carried: Options): T {
  const merged = { ...options } as Record<string, unknown>;
  // Round LM-C17: an attribute filter set in the form replaces a carried one on another column
  // (its values, mode, step and words belong to that column).
  const own = (key: keyof Options, family: readonly string[]) => options[key] !== undefined && carried[key] !== undefined && options[key] !== carried[key] ? family : [];
  const replaced = new Set([
    ...own("attributeKey", ["attributeMode", "keepAttributeValues", "removeAttributeValues", "attributeActivity", "attributeValuesText"]),
    ...own("caseAttributeKey", ["keepCaseAttributeValues", "removeCaseAttributeValues", "caseAttributeValuesText"]),
  ]);
  for (const [key, value] of Object.entries(carried)) if (merged[key] === undefined && !replaced.has(key)) merged[key] = value;
  return merged as T;
}
