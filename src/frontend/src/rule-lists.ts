// Long rule lists, a part at a time (round MP).
//
// A log of 300 different steps holds 135,000 Declare rules and as many log
// skeleton relations. Written out at once they held the page for many seconds,
// and nobody reads them from the top: the lists show the first fifty with more
// on request, and a step's name narrows them to the rules about it.

/** Rules a list shows at first, and adds per click. */
export const RULES_STEP = 50;

/**
 * The rules shown: all when only a few more are left. A list that is cut
 * starts with its heaviest rules (`weight`), equal ones in their own order.
 */
export function shownRules<T>(rules: readonly T[], limit: number, weight?: (rule: T) => number): readonly T[] {
  if (rules.length <= limit + 10) return rules;
  if (!weight) return rules.slice(0, limit);
  return rules.map((rule, at) => ({ rule, at, weight: weight(rule) }))
    .sort((x, y) => y.weight - x.weight || x.at - y.at)
    .slice(0, limit).map((item) => item.rule);
}

/** The activities whose name holds `text`, or null when nothing is asked for. */
export function activitiesNamed(activities: readonly { name: string }[], text: string): Set<number> | null {
  const wanted = text.trim().toLocaleLowerCase();
  if (!wanted) return null;
  const ids = new Set<number>();
  activities.forEach((activity, id) => { if (activity.name.toLocaleLowerCase().includes(wanted)) ids.add(id); });
  return ids;
}

/** The rules about one of `ids` (every rule for null). */
export function rulesAbout<T extends { activity: number } | { source: number; target: number }>(rules: readonly T[], ids: Set<number> | null): readonly T[] {
  return ids === null ? rules : rules.filter((rule) => "source" in rule ? ids.has(rule.source) || ids.has(rule.target) : ids.has(rule.activity));
}
