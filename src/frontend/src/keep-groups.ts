// Round SM: the cases of several groups of Compare kept or left out by the values of their column. By their ids, as before, no
// saved filter set and no next month's log can use the filter, and the panel has no field to change it in.
import type { FilterOptions } from "./api";
import { withCondition } from "./attribute-breakdown";

/** The column a grouping's values stand in, as a filter names it; null where its groups are no values. */
export const filterKey = (groupingId: string): string | null => groupingId === "resource" ? "org:resource" : groupingId.startsWith("case:") ? groupingId : groupingId.startsWith("event:") ? groupingId.slice(6) : null;

/** The filters with the cases that have any of these values kept or left out; null where the column is filtered already by something that would be lost. */
export function withValues(applied: FilterOptions | null, key: string, values: readonly string[], keep: boolean): FilterOptions | null {
  const before = applied ?? {}, held = before.attributeConditions?.find((condition) => condition.key === key && !condition.activity);
  if (before.attributeKey === key || before.caseAttributeKey && `case:${before.caseAttributeKey}` === key) return null;
  if (!held) return withCondition(before, { key }, values, keep);
  if (!keep) return held.keep?.length ? null : withCondition(before, { key }, values, false);
  // Of five vendors kept three are: of those, not beside them.
  if (held.remove?.length || !values.every((value) => held.keep?.includes(value))) return null;
  return { ...before, attributeConditions: before.attributeConditions!.map((condition) => condition === held ? { key, keep: [...values] } : condition) };
}
