// Round LM-C72: the applied filters one by one. Keep and Leave out buttons on every view stack filters up; until now
// the bar said them in one line that could only be cleared as a whole, and taking one back meant finding its field in
// the panel (some have none). Each filter is now a part of its own that can be taken off, and a change can be undone.
import type { FilterOptions, MinerOptions } from "./api";
import { hasActiveFilters, hasActiveMinerOptions } from "./app-logic";
import { carriedWithoutFilters } from "./filter-form-seed";
import { describeFilters } from "./filter-summary";
import { filtersWithRenames, type RenameFamily } from "./rename-carry";
import { withColumnChanged } from "./added-columns";

export type AppliedOptions = FilterOptions & MinerOptions;
type Key = keyof FilterOptions;

/** The options that make up one filter each, in the order describeFilters says them. */
const FAMILIES: readonly (readonly Key[])[] = [
  ["topVariants"], ["minVariantFrequency"], ["variantCoverage"], ["timeFrom", "timeTo", "timeMode"],
  ["caseDurationMin", "caseDurationMax", "caseDurationWorkingSlots", "caseDurationWorkingDayHours", "caseDurationWorkingText", "caseDurationStartColumn", "caseDurationStartDayFirst"],
  ["minLength"], ["maxLength"], ["startActivities", "startActivitiesPositive"], ["endActivities", "endActivitiesPositive"],
  ["attributeKey", "attributeMode", "keepAttributeValues", "removeAttributeValues", "attributeActivity", "attributeValuesText"],
  ["attributeConditions"], ["caseConditions"], ["stepConditions"], ["stepSpan"], ["admittedVariantLists", "admittedVariantsPositive"],
  ["maxActivities", "topActivitiesAttributeKey"], ["removeActivities"], ["removeResources"], ["removeLifecycles"], ["activityWithLifecycle"],
  ["renameActivities"], ["renameResources"], ["renameValues"], ["addedColumns"],
  ["caseAttributeKey", "keepCaseAttributeValues", "removeCaseAttributeValues", "caseAttributeValuesText"],
  ["keepCaseIds", "keepCaseIdsText"], ["removeCaseIds", "removeCaseIdsText"],
  ["numericAttributeKey", "numericAttributeMin", "numericAttributeMax", "numericAttributeMode", "numericAttributePositive"],
  ["pathPredecessor", "pathSuccessor", "pathActivityAttribute", "pathTimestampAttribute", "pathMinPerformance", "pathMaxPerformance", "pathPositive", "pathWorkingSlots", "pathWorkingDayHours", "pathWorkingText", "pathStartColumn", "pathStartDayFirst"],
  ["keepDirectlyFollows"], ["removeDirectlyFollows"], ["keepEventuallyFollows"], ["removeEventuallyFollows"],
  ["keepHandovers"], ["removeHandovers"], ["tracePatterns", "tracePatternPositive"], ["reworkActivity", "reworkMin"],
  ["betweenStart", "betweenEnd"], ["maxCases"],
];
/** Lists whose entries are said one by one, each a filter of its own. */
const EACH: ReadonlySet<Key> = new Set<Key>(["attributeConditions", "caseConditions", "stepConditions", "keepDirectlyFollows", "removeDirectlyFollows", "keepEventuallyFollows", "removeEventuallyFollows"]);

export interface FilterPart {
  /** What the filter says ("cases with “Escalated”"). */
  text: string;
  /** The applied options without it. */
  without: AppliedOptions;
  /** Round LM-C73: filters that go with it, as they are set on a merged step that comes apart. */
  also?: string;
  /** Round LM-C235: a column of the reader's own, not a filter. */
  column?: boolean;
}

const without = (options: AppliedOptions, keys: readonly string[]): AppliedOptions =>
  Object.fromEntries(Object.entries(options).filter(([key]) => !keys.includes(key))) as AppliedOptions;

const RENAMES: ReadonlySet<Key> = new Set<Key>(["renameActivities", "renameResources", "renameValues"]);

/**
 * The filters applied, one by one, each with the options that are left without it; miner settings are no part. `names`:
 * the log's own steps and resources, which the others name again once a rename is taken off.
 */
export function filterParts(applied: AppliedOptions, names: { activities?: readonly string[]; resources?: readonly string[] } = {}): FilterPart[] {
  const parts: FilterPart[] = [], known = new Set<string>();
  for (const keys of FAMILIES) {
    for (const key of keys) known.add(key);
    const [first] = keys, list = applied[first];
    // Round LM-C235: a column of the reader's own takes the filters set on it along.
    if (first === "addedColumns") {
      for (const column of applied.addedColumns ?? []) {
        const { filters, also } = withColumnChanged(applied, column.name, null);
        parts.push({ text: `column “${column.name}” added`, column: true, without: filters, ...(also ? { also: also === 1 ? "a filter or column that asks about it" : `${also} filters or columns that ask about it` } : {}) });
      }
      continue;
    }
    if (EACH.has(first) && Array.isArray(list)) {
      list.forEach((entry, index) => {
        const text = describeFilters({ [first]: [entry] } as FilterOptions).join("; ");
        const rest = (list as unknown[]).filter((_, at) => at !== index);
        if (text) parts.push({ text, without: rest.length ? { ...applied, [first]: rest } as AppliedOptions : without(applied, keys) });
      });
      continue;
    }
    const own = Object.fromEntries(keys.flatMap((key) => applied[key] === undefined ? [] : [[key, applied[key]]])) as FilterOptions;
    const text = describeFilters(own).join("; ");
    if (text && RENAMES.has(first)) {
      const { filters, lost } = filtersWithRenames(applied, { [first as RenameFamily]: undefined }, names);
      const gone = describeFilters(Object.fromEntries(FAMILIES.filter((family) => family.some((key) => lost.includes(key))).flat().map((key) => [key, applied[key]])) as FilterOptions);
      parts.push({ text, without: filters, ...(lost.length ? { also: gone.join("; ") || "a filter set on it" } : {}) });
    } else if (text) parts.push({ text, without: without(applied, keys) });
  }
  // The panel's rarer filters, said by their number only, go together.
  const settings = new Set(Object.keys(carriedWithoutFilters(applied)));
  const rest = Object.keys(applied).filter((key) => !known.has(key) && !settings.has(key));
  const text = describeFilters(Object.fromEntries(rest.map((key) => [key, applied[key as Key]])) as FilterOptions).join("; ");
  if (text) parts.push({ text: parts.length ? text.replace(/^(\d+) filter/, "$1 more filter") : text, without: without(applied, rest) });
  return parts;
}

/** The filters applied to a log before and after the ones shown, latest last. */
export interface FilterHistory { log: string; past: AppliedOptions[]; future: AppliedOptions[]; }
export const NO_HISTORY: FilterHistory = { log: "", past: [], future: [] };
const STEPS_KEPT = 50;
const written = (options: AppliedOptions) => JSON.stringify(Object.entries(options).filter(([, value]) => value !== undefined).sort(([a], [b]) => a < b ? -1 : 1));

/** The history after `next` took the place of `before` on a log; `step`: it was undone or redone, not newly applied. */
export function filtersApplied(history: FilterHistory, log: string, before: AppliedOptions, next: AppliedOptions, step?: "undo" | "redo"): FilterHistory {
  const { past, future } = history.log === log ? history : NO_HISTORY;
  if (step === "undo") return { log, past: past.slice(0, -1), future: [...future, before] };
  if (step === "redo") return { log, past: [...past, before], future: future.slice(0, -1) };
  return written(before) === written(next) ? { log, past, future } : { log, past: [...past, before].slice(-STEPS_KEPT), future: [] };
}

/** What undoing or redoing goes back to, for a button's title. */
export function filtersTold(options: AppliedOptions): string {
  const phrases = filterParts(options).map((part) => part.text);
  return phrases.length ? phrases.join(" · ") : hasActiveMinerOptions(options) || hasActiveFilters(options) ? "miner settings only" : "the whole log";
}
