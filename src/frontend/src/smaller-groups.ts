// Round SN: the groups beyond those shown side by side, as one. Of 400 vendors 40 had a row and 360 were "left out": how the many
// small ones do together, which is what somebody thinking of fewer suppliers asks, could not be seen, and the rows did not add up.
import type { CaseGroup, Grouping } from "./case-groups";
import { filterKey } from "./keep-groups";

/** Groups shown side by side at most: those with the most cases. */
export const OVERVIEW_GROUPS = 40;
/** The id of all the others together. */
export const SMALLER = "\u0000smaller";
/** Where more of its cases than this are in one of the groups shown too (people who work on the same cases), the rest together is no group of its own. */
const SHARED = 0.1;

/** The groups with the most cases, in the order given. */
export const largestGroups = <T extends Pick<CaseGroup, "cases">>(groups: readonly T[], most = OVERVIEW_GROUPS): T[] => groups.length <= most ? [...groups]
  : groups.map((group, index) => ({ group, index })).sort((a, b) => (b.group.cases ?? 0) - (a.group.cases ?? 0) || a.index - b.index).slice(0, most).sort((a, b) => a.index - b.index).map(({ group }) => group);

const known = new WeakMap<Grouping, { size: number; found: CaseGroup | null }>();
/** All the groups of a column (or the people) beyond the largest ones, together; null where there are none, or only one. */
export function smallerGroup(grouping: Grouping, size: number): CaseGroup | null {
  const before = known.get(grouping);
  if (before?.size === size) return before.found;
  const found = findSmaller(grouping, size);
  known.set(grouping, { size, found });
  return found;
}

function findSmaller(grouping: Grouping, size: number): CaseGroup | null {
  const { groups, rest, placesOf } = grouping;
  if (filterKey(grouping.id) === null || groups.length + (rest?.size ?? 0) < OVERVIEW_GROUPS + 2) return null;
  const top = new Set(largestGroups(groups)), parts = [...groups.filter((group) => !top.has(group)), ...rest?.groups() ?? []], listed = parts.filter((group) => groups.includes(group));
  const those = rest ? rest.holding(new Set(parts.filter((group) => !listed.includes(group)).map(({ id }) => id))) : new Uint8Array(size), larger = [...top], small = new Set(listed);
  let cases = 0, shared = 0;
  for (let index = 0; index < size; index++) {
    let also = false;
    if (placesOf) placesOf(index, (place) => { if (small.has(groups[place])) those[index] = 1; else also = true; });
    else { if (!those[index] && listed.some((group) => group.holds(index))) those[index] = 1; also = those[index] === 1 && larger.some((group) => group.holds(index)); }
    if (those[index]) { cases++; if (also) shared++; }
  }
  if (!cases || shared > SHARED * cases) return null;
  const many = parts.length.toLocaleString("en-US");
  return { id: SMALLER, cases, parts, smaller: parts.length, holds: (index) => those[index] === 1,
    name: { short: `The other ${many} together`, words: grouping.column ? `cases with one of the ${many} less common values of ${grouping.label}` : `cases one of the ${many} with fewer cases worked on` } };
}
