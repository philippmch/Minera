// Round SM: several groups of a grouping as one side of Compare: three vendors against three others, the cases that end
// declined or cancelled against those approved. Only one value could be held against one other, or against all the rest.
import type { CaseGroup, Grouping } from "./case-groups";
import type { GroupName } from "./compare";
import { filterKey } from "./keep-groups";
import { nameOfValues } from "./named-groups";

/** Between the ids of groups put together: no column holds it. */
const BETWEEN = "\u0001";
export const togetherId = (ids: readonly string[]): string => ids.join(BETWEEN);
/** The groups a side of a choice stands for; of one picked by itself that one. */
export const idsTogether = (id: string): string[] => id.split(BETWEEN);

/** Groups named one by one; of more the first two are. */
const NAMED = 3;
const count = (value: number) => value.toLocaleString("en-US");
const listed = (names: readonly string[], left: number, last: string) => left ? `${names.join(", ")} ${last} ${count(left)} more` : names.length > 1 ? `${names.slice(0, -1).join(", ")} ${last} ${names.at(-1)}` : names[0];

/** What is said of each, with what they all begin and end with said once: "cases with Vendor “A”, “B” or “C”", "cases started in Jan or Feb 2025". */
export function wordsTogether(every: readonly string[], left = 0, to = false): string {
  // A value is one word, whatever it is made of.
  const words = every.map((text) => text.match(/“.*”|\S+/g) ?? []), [first] = words, least = Math.min(...words.map(({ length }) => length));
  let begin = 0, end = 0;
  while (begin < least - 1 && words.every((own) => own[begin] === first[begin])) begin++;
  while (end < least - begin - 1 && words.every((own) => own.at(-1 - end) === first.at(-1 - end)) && !(left && /\d/.test(first.at(-1 - end)!))) end++;
  const own = words.map((text) => text.slice(begin, text.length - end).join(" "));
  return [...first.slice(0, begin), to ? `${own[0]} to ${own.at(-1)}` : listed(own, left, "or"), ...first.slice(first.length - end)].join(" ");
}

function nameTogether(grouping: Grouping, parts: readonly CaseGroup[], inOrder: readonly CaseGroup[]): GroupName {
  // Round SN: by the name they were given.
  const key = filterKey(grouping.id), values = key === null ? null : valuesOf(parts), given = values && nameOfValues(key, values);
  if (given) return { short: given.name, words: grouping.column ? `cases with ${given.column} “${given.name}”` : `cases “${given.name}” worked on` };
  const at = inOrder.indexOf(parts[0]);
  // Months that follow each other are a span of time.
  if (parts.length >= NAMED && parts[0].from !== undefined && parts.every((part, place) => inOrder[at + place] === part))
    return { short: `${parts[0].name.short} to ${parts.at(-1)!.name.short}`, words: wordsTogether([parts[0], parts.at(-1)!].map(({ name }) => name.words), 0, true) };
  const named = parts.length > NAMED ? parts.slice(0, NAMED - 1) : parts, left = parts.length - named.length;
  return { short: listed(named.map(({ name }) => name.short), left, "and"), words: wordsTogether(named.map(({ name }) => name.words), left) };
}

/** The cases of any of `parts` (groups of `grouping`, listed or not) as one group, of a log of `size` cases; `inOrder`: the groups as they are listed. */
export function groupsTogether(grouping: Grouping, parts: readonly CaseGroup[], inOrder: readonly CaseGroup[], size: number): CaseGroup {
  const placeOf = new Map(inOrder.map((group, place) => [group, place])), own = [...new Set(parts)].sort((a, b) => (placeOf.get(a) ?? Infinity) - (placeOf.get(b) ?? Infinity) || 0);
  if (own.length === 1) return own[0];
  const among = new Set(own), smaller = own.find((part) => part.smaller), unlisted = own.filter((part) => part !== smaller && !grouping.groups.includes(part)), { placesOf } = grouping;
  const those = unlisted.length ? grouping.rest!.holding(new Set(unlisted.map(({ id }) => id))) : new Uint8Array(size);
  let cases = 0;
  for (let index = 0; index < size; index++) {
    if (smaller?.holds(index)) those[index] = 1;
    if (!those[index]) if (placesOf) placesOf(index, (place) => { if (among.has(grouping.groups[place])) those[index] = 1; }); else if (own.some((part) => part.holds(index))) those[index] = 1;
    cases += those[index];
  }
  const givens = [...new Set(own.flatMap(({ given, alike }) => [...given === undefined ? [] : [given], ...alike ?? []]))];
  return { id: togetherId(own.map(({ id }) => id)), name: nameTogether(grouping, own, inOrder), cases, holds: (index) => those[index] === 1, parts: own, ...(givens.length ? { givens } : {}),
    ...(own.every(({ inEvent }) => inEvent) ? { inEvent: (index: number, event: number) => own.some((part) => part.inEvent!(index, event)) } : {}) };
}

/** What a filter on the column keeps the group's cases by: its values, or null where it is told apart by anything else (a range, a month, cases without one). */
export const valuesTogether = (group: CaseGroup): string[] | null => valuesOf(group.parts ?? [group]);
function valuesOf(parts: readonly CaseGroup[]): string[] | null {
  const own = parts.flatMap((part) => part.parts ?? [part]).map(({ values }) => values);
  return own.every((values) => values !== undefined) ? [...new Set(own.flatMap((values) => values!))] : null;
}
