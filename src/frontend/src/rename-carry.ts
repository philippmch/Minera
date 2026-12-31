// Round LM-C73: the filters set beside a rename. A filter names a step as it read when it was set, and the renames run
// before every other filter: after "Escalated" was named "Escalation", "only cases with “Escalated”" kept nothing, and
// taking a merge off left the filters set on the merged step looking for a name the log no longer had. The other
// filters now follow the names: a step by its new name, a merged one by the steps it was made of.
import type { AttributeCondition, FilterOptions } from "./api";
import type { CaseCondition, CaseMoment } from "./case-conditions";
import { countedEachTime, onceOf } from "./once-steps";
import { columnRenames, renameMap, type StepRenames } from "./step-names";

type Renames = Pick<FilterOptions, "renameActivities" | "renameResources" | "renameValues">;
export type RenameFamily = keyof Renames;

/** The names `name` (as it read under `before`) has under `after`; `base`: the log's own names, where known. */
export function followedName(name: string, before: StepRenames | undefined, after: StepRenames | undefined, base: readonly string[] = []): string[] {
  const was = renameMap(before), now = renameMap(after);
  const behind = [...was].filter(([, to]) => to === name).map(([from]) => from);
  // Its own name before too, unless that only came with the renames.
  if (!was.has(name) && (!behind.length || base.includes(name))) behind.unshift(name);
  return [...new Set(behind.map((old) => now.get(old) ?? old))];
}

/** Whether a name no longer reads so under `after`: renamed since, or only ever the name of a rename taken back. */
const outdated = (name: string, before: StepRenames | undefined, after: StepRenames | undefined, base: readonly string[] = []): boolean => {
  const now = renameMap(after);
  return now.has(name) || (!base.includes(name) && ![...now.values()].includes(name) && [...renameMap(before).values()].includes(name));
};

/** Filters with `next`'s renames in place of their own, the names in the others following. `lost`: options that could not follow (a path of a merged step taken apart) and were left out. `form`: some names were picked after the renames changed; only those that read otherwise now follow. */
export function filtersWithRenames<T extends FilterOptions>(filters: T, next: Renames, names: { activities?: readonly string[]; resources?: readonly string[]; form?: boolean } = {}): { filters: T; lost: (keyof FilterOptions)[] } {
  const out: FilterOptions = { ...filters }, lost: (keyof FilterOptions)[] = [];
  const put = <K extends keyof FilterOptions>(key: K, value: FilterOptions[K] | undefined) => { if (value === undefined) delete out[key]; else out[key] = value; };
  for (const family of ["renameActivities", "renameResources", "renameValues"] as const) if (family in next) (put as (key: RenameFamily, value: unknown) => void)(family, next[family]?.length ? next[family] : undefined);
  const follow = (family: "renameActivities" | "renameResources", base?: readonly string[]) => {
    const before = filters[family], after = out[family];
    return (name: string) => names.form && !outdated(name, before, after, base) ? [name] : followedName(name, before, after, base);
  };
  const step = follow("renameActivities", names.activities), person = follow("renameResources", names.resources);
  const valueOf = (key: string) => {
    const before = columnRenames(filters.renameValues, key), after = columnRenames(out.renameValues, key);
    // A column's own values are not known here: a merged value is taken for one of them too.
    return (value: string) => names.form && !outdated(value, before, after) ? [value] : followedName(value, before, after, [value]);
  };
  const inColumn = (key: string | undefined) => key === "concept:name" ? step : key === "org:resource" ? person : valueOf(key ?? "");
  const list = (values: readonly string[], follower: (name: string) => string[]) => [...new Set(values.flatMap(follower))];
  const lists = (keys: readonly (keyof FilterOptions)[], follower: (name: string) => string[]) => { for (const key of keys) { const values = out[key] as string[] | undefined; if (values?.length) (put as (key: keyof FilterOptions, value: unknown) => void)(key, list(values, follower)); } };
  lists(["keepActivities", "removeActivities", "startActivities", "endActivities", "activitySplit", "segmentBetweenStarts", "segmentBetweenEnds"], step);
  lists(["keepResources", "removeResources"], person);
  if (filters.attributeKey) lists(["keepAttributeValues", "removeAttributeValues"], inColumn(filters.attributeKey));
  if (filters.caseAttributeKey) lists(["keepCaseAttributeValues", "removeCaseAttributeValues"], valueOf(filters.caseAttributeKey));
  // Pairs match any of the list, so a merged step's pairs are those of each of its steps.
  for (const key of ["keepDirectlyFollows", "removeDirectlyFollows", "keepEventuallyFollows", "removeEventuallyFollows"] as const) if (filters[key]?.length)
    put(key, [...new Set(filters[key]!.flatMap((pair) => { const ends = pair.split(" -> "); return ends.length === 2 ? step(ends[0]).flatMap((from) => step(ends[1]).map((to) => `${from} -> ${to}`)) : [pair]; }))]);
  for (const key of ["keepHandovers", "removeHandovers"] as const) if (filters[key]?.length)
    put(key, filters[key]!.flatMap(([from, to]) => person(from).flatMap((a) => person(to).map((b): [string, string] => [a, b]))));
  // The rest names one step in one place: it follows to one name, or cannot.
  const one = (name: string) => { const found = step(name); return found.length === 1 ? found[0] : null; };
  const single = (keys: readonly (keyof FilterOptions)[]) => {
    const found = keys.map((key) => filters[key] === undefined || filters[key] === "" ? filters[key] : one(filters[key] as string));
    if (found.includes(null)) { lost.push(...keys); return false; }
    keys.forEach((key, at) => (put as (key: keyof FilterOptions, value: unknown) => void)(key, found[at])); return true;
  };
  if (!single(["attributeActivity"])) for (const key of ["attributeKey", "attributeMode", "keepAttributeValues", "removeAttributeValues", "attributeValuesText"] as const) put(key, undefined);
  if (!single(["reworkActivity"])) put("reworkMin", undefined);
  // A path read on another column's values keeps them.
  if (!filters.pathActivityAttribute || filters.pathActivityAttribute === "concept:name") { if (!single(["pathPredecessor", "pathSuccessor"])) for (const key of Object.keys(out)) if (key.startsWith("path")) put(key as keyof FilterOptions, undefined); }
  single(["betweenStart", "betweenEnd"]); single(["prefixActivity"]); single(["suffixActivity"]); single(["segmentPrefixActivity"]); single(["segmentSuffixActivity"]);
  if (filters.stepSpan) {
    const from = one(filters.stepSpan.from), to = one(filters.stepSpan.to);
    if (from === null || to === null) lost.push("stepSpan"); else put("stepSpan", { ...filters.stepSpan, from, to });
  }
  if (filters.attributeConditions?.length) {
    const kept = filters.attributeConditions.flatMap((condition): AttributeCondition[] => {
      const activity = condition.activity ? one(condition.activity) : undefined, follower = inColumn(condition.key);
      if (activity === null) { if (!lost.includes("attributeConditions")) lost.push("attributeConditions"); return []; }
      return [{ ...condition, ...(activity ? { activity } : {}), ...(condition.keep ? { keep: list(condition.keep, follower) } : {}), ...(condition.remove ? { remove: list(condition.remove, follower) } : {}) }];
    });
    put("attributeConditions", kept.length ? kept : undefined);
  }
  // Round LM-C234: the steps whose times are held against each other or a date.
  const momentFollows = (of: CaseMoment | undefined): CaseMoment | null | undefined => { const name = of?.kind === "step" && of.name ? one(of.name) : undefined; return name === null ? null : name === undefined ? of : { ...of!, name }; };
  const conditionFollows = (condition: CaseCondition): CaseCondition | null => {
    const first = condition.step ? one(condition.step) : undefined, second = condition.other ? one(condition.other) : undefined;
    if (first === null || second === null) return null;
    const moment = momentFollows(condition.moment), against = momentFollows(condition.against);
    if (moment === null || against === null) return null;
    const follower = condition.kind === "first" || condition.kind === "last" || condition.kind === "phase" || condition.kind === "beside" ? step : condition.kind === "value" ? inColumn(condition.key) : null;
    return { ...condition, ...(first ? { step: first } : {}), ...(second ? { other: second } : {}), ...(moment ? { moment } : {}), ...(against ? { against } : {}), ...(follower && condition.values ? { values: list(condition.values, follower) } : {}), ...(condition.elsewhere ? { elsewhere: list(condition.elsewhere, step) } : {}) };
  };
  if (filters.addedColumns?.length) {
    // Round LM-C235: a column that names a merged step taken apart again keeps the old name: it says so by holding nothing, and is mended in its form.
    out.addedColumns = filters.addedColumns.map((column) => {
      const own = column.step ? one(column.step) : undefined;
      return {
        ...column, ...(own ? { step: own } : {}),
        ...(column.rules ? { rules: column.rules.map((rule) => ({ ...rule, when: rule.when.map((line) => line.map((condition) => conditionFollows(condition) ?? condition)) })) } : {}),
        ...(column.terms ? { terms: column.terms.map((term) => {
          const at = term.step ? one(term.step) : undefined;
          return { ...term, ...(at ? { step: at } : {}), ...(term.from ? { from: momentFollows(term.from) ?? term.from } : {}), ...(term.to ? { to: momentFollows(term.to) ?? term.to } : {}) };
        }) } : {}),
      };
    });
  }
  for (const family of ["caseConditions", "stepConditions"] as const) if (filters[family]?.length) {
    // Round LM-C233: a line that cannot follow goes as a whole: without one of its conditions it would keep other cases.
    const kept = filters[family]!.flatMap((line): CaseCondition[][] => {
      // Round RW: a step taken apart into those it was made of is not counted once any more; the others still are.
      const once = family === "stepConditions" ? onceOf(line) : null, apart = once?.steps.filter((name) => step(name).length > 1) ?? [];
      if (apart.length) line = countedEachTime([line], apart)?.[0] ?? [];
      if (!line.length) return [];
      const followed = line.map(conditionFollows);
      if (followed.includes(null)) { if (!lost.includes(family)) lost.push(family); return []; }
      return [followed as CaseCondition[]];
    });
    put(family, kept.length ? kept : undefined);
  }
  if (filters.admittedVariantLists?.length) {
    const kept = filters.admittedVariantLists.map((variant) => variant.map(one));
    if (kept.some((variant) => variant.includes(null))) { lost.push("admittedVariantLists"); put("admittedVariantsPositive", undefined); } else put("admittedVariantLists", kept as string[][]);
  }
  // Typed patterns and variants ("Open,...,Close"): the names between the commas.
  for (const key of ["tracePatterns", "admittedVariants"] as const) if (filters[key]?.length) {
    const kept = filters[key]!.map((text) => text.split(",").map((name) => one(name.trim())));
    if (kept.some((parts) => parts.includes(null))) lost.push(key); else put(key, kept.map((parts, at) => parts.every((name, place) => name === filters[key]![at].split(",")[place].trim()) ? filters[key]![at] : parts.join(",")));
  }
  for (const key of lost) if (key !== "attributeConditions" && key !== "caseConditions" && key !== "stepConditions") put(key, undefined);
  return { filters: out as T, lost };
}

/**
 * What the Filters form asks for, with the names picked before its renames were changed following them. A filter that
 * cannot follow stays as the form shows it.
 */
export function formFiltersFollowing<T extends FilterOptions>(form: T, applied: FilterOptions, names: { activities?: readonly string[]; resources?: readonly string[] } = {}): T {
  const families = ["renameActivities", "renameResources", "renameValues"] as const;
  if (families.every((family) => JSON.stringify(form[family] ?? []) === JSON.stringify(applied[family] ?? []))) return form;
  const before = { ...form, ...Object.fromEntries(families.map((family) => [family, applied[family]])) } as T;
  const { filters, lost } = filtersWithRenames(before, Object.fromEntries(families.map((family) => [family, form[family]])), { ...names, form: true });
  return lost.length ? { ...filters, ...Object.fromEntries(Object.entries(form).filter(([key]) => !(key in filters))) } : filters;
}
