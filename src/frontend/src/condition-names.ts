// Round LM-C292: what conditions put together by hand ("cases where Trade is “Heating” or Cost is more than 400")
// decide about the cases kept. That 69% of them have Trade “Heating”, and 19% of the others, is those conditions over again.
import type { GroupOverview } from "./group-overview";
import type { LogChanges } from "./log-changes";

const WHERE = "cases where ", SAID = /^(?: on “[^”]*”)? (?:is|has|contains|adds|does not (?:contain|add)) /, A_DAY = /\b\d{4}-\d\d-\d\d\b/;

/** Whether one of the conditions of these words is about this column. */
export function conditionOn(words: string, label: string): boolean {
  if (!label || !words.startsWith(WHERE)) return false;
  for (const before of [WHERE, " or "]) for (let at = words.indexOf(before + label); at >= 0; at = words.indexOf(before + label, at + 1))
    if (SAID.test(words.slice(at + before.length + label.length))) return true;
  return false;
}

/** The column a kind of case is named by: "cases with Trade “Heating”", "cases with Cost of 400 or more", "cases with no Trade". */
const columnOf = (words: string) => /^cases with (?:no (.+)|(.+?) (?:“|(?:of|in|under|over|up to|before) [-−]?\d).*)$/.exec(words)?.slice(1).find(Boolean) ?? "";

/** The changes but for those that such a condition brings about beside a day: kept are the cases of one branch, or started since October, so that branch is "all before". */
export function withoutConditionChanges(changes: LogChanges, filters: readonly string[]): LogChanges {
  const dated = filters.filter((words) => words.startsWith(WHERE) && A_DAY.test(words));
  if (!dated.length) return changes;
  const kinds = changes.kinds.filter(({ deed }) => deed.kind !== "of" || !dated.some((words) => conditionOn(words, columnOf(deed.group.name.words))));
  return kinds.length === changes.kinds.length ? changes : { ...changes, kinds };
}

/**
 * Round TG: what changed in cases that filters picked by how long they took or waited, without how long they take: of those that lay until 7 September the ones begun last lay least, and "Since the week of
 * 3 Aug cases take 11 days less" was said of them.
 */
export function withoutPickedTimes<P extends Pick<GroupOverview, "change"> | null | undefined, C extends LogChanges | null | undefined>(periods: P, changes: C): { periods: P; changes: C } {
  return {
    periods: periods?.change ? { ...periods, change: null } : periods,
    changes: changes && (changes.parts.length || changes.times.length || changes.whole.length || changes.targets.length || changes.spells || changes.only || changes.besides || changes.wholeHands)
      ? { ...changes, parts: [], times: [], whole: [], targets: [], spells: undefined, only: undefined, besides: undefined, wholeHands: undefined } : changes,
  };
}

/** Filters in one sentence after a number of cases: "338 of 4,200 cases, those where … , and where …". */
export const filtersAfterCount = (filters: readonly string[]): string => filters.map((words, at) => {
  if (!words.startsWith(WHERE) || / left out$/.test(words)) return `${at ? "; " : ""}${words}`;
  const rest = words.slice(WHERE.length);
  return !at ? `those where ${rest}` : filters[at - 1].startsWith(WHERE) ? `, and where ${rest}` : `; ${words}`;
}).join("");
