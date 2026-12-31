import { numberFormat } from "./types";
/**
 * Round LM-C43: steps given another name ("Reminder 1" and "Reminder 2" both
 * "Reminder", a misspelt "Pruefung" named "Prüfung"). The server renames each
 * event once, before every other filter (`rename_activities_json`), so the
 * map, Timing, the Event log and the downloads all show the new names.
 */
export type StepRenames = readonly (readonly [string, string])[];

/** Old name -> new name, the pairs with an empty name or no change left out. */
export function renameMap(renames: StepRenames | undefined): Map<string, string> {
  const map = new Map<string, string>();
  for (const [from, to] of renames ?? []) if (from && to.trim() && from !== to.trim() && !map.has(from)) map.set(from, to.trim());
  return map;
}

/** The pairs to send: one per old name, the unchanged and empty ones dropped, in the order given. */
export function cleanRenames(renames: StepRenames | undefined): [string, string][] {
  return [...renameMap(renames)].map(([from, to]) => [from, to]);
}

/** The step names as they read after the renames (each once, in the order of their first old name). */
export function renamedSteps(names: readonly string[], renames: StepRenames | undefined): string[] {
  const map = renameMap(renames);
  return [...new Set(names.map(name => map.get(name) ?? name))];
}

/** The old names behind a step's name now (itself too when it was a step of its own before). */
export function stepsBehind(name: string, base: readonly string[], renames: StepRenames | undefined): string[] {
  const map = renameMap(renames);
  return base.filter(old => (map.get(old) ?? old) === name);
}

/**
 * The renames after a step shown as `shown` is named `to` (Process map's "Rename"): every old name behind it takes
 * the new name, so a merged step renames as one. Naming it what it was before (an old name back) drops those pairs.
 */
export function renameShownStep(renames: StepRenames | undefined, base: readonly string[], shown: string, to: string): [string, string][] {
  const name = to.trim();
  const map = renameMap(renames);
  if (!name || name === shown) return cleanRenames(renames);
  const behind = stepsBehind(shown, base, renames);
  // A name not among the base names (the log under status names, say) renames as it is.
  if (!behind.length) behind.push(...[...map].filter(([, target]) => target === shown).map(([from]) => from), ...(map.has(shown) ? [] : [shown]));
  for (const old of new Set(behind)) {
    if (old === name) map.delete(old);
    else map.set(old, name);
  }
  return [...map].map(([from, target]) => [from, target]);
}

/** Round RV: the renames without those that made `name` of several steps: each has its own name again. */
export const takenApart = (renames: StepRenames | undefined, name: string): [string, string][] => cleanRenames(renames).filter(([, to]) => to !== name);

/** Steps named one by one where they were merged, and the names they may be told to be merged as. */
const MOST_NAMED = 4, MERGED_NAMED = 6;

/**
 * How the summary says the renames: "“Reminder 1”, “Reminder 2” as “Reminder”", or a count past three. Round LM-C44:
 * resources the same way ("“huber” named “Huber”", "4 resources renamed").
 */
export function renamesPhrase(renames: StepRenames | undefined, noun: "steps" | "resources" | "values" = "steps"): string | null {
  const map = renameMap(renames);
  if (!map.size) return null;
  const groups = new Map<string, string[]>();
  for (const [from, to] of map) groups.set(to, [...(groups.get(to) ?? []), from]);
  // Round RV: thirty steps read as one were all named, a paragraph above every view.
  if (groups.size <= MERGED_NAMED && [...groups.values()].some((group) => group.length > MOST_NAMED)) {
    const merged = [...groups].filter(([, group]) => group.length > 1), single = groups.size - merged.length;
    return `${merged.reduce((sum, [, group]) => sum + group.length, 0)} ${noun} read as ${merged.map(([to]) => `“${to}”`).join(", ").replace(/, (?=[^,]*$)/, " and ")}${single ? `; ${single} renamed` : ""}`;
  }
  if (groups.size > 3) {
    const merged = [...groups.values()].filter(group => group.length > 1).length;
    // Round RV: "1,800 steps read as 15".
    if (merged === groups.size && map.size >= MOST_NAMED * merged) return `${numberFormat.format(map.size)} ${noun} read as ${numberFormat.format(merged)}`;
    return `${numberFormat.format(map.size)} ${noun} renamed${merged ? ` (${merged} merged)` : ""}`;
  }
  return [...groups].map(([to, from]) => `${from.map(name => `“${name}”`).join(", ")} ${from.length > 1 ? "merged as" : "named"} “${to}”`).join("; ");
}

/**
 * The spelling a name is compared by: case, accents and umlauts as written out ("ü" = "ue"), spaces, dashes,
 * dots, commas and underscores do not count ("Prüfung", "Pruefung", "prüfung ", "PRUEFUNG" are one step).
 */
export function stepSpelling(name: string): string {
  return name.toLowerCase()
    .replace(/ä/g, "ae").replace(/ö/g, "oe").replace(/ü/g, "ue").replace(/ß/g, "ss")
    .normalize("NFD").replace(/[\u0300-\u036f]/g, "")
    // Round OW: between two numbers they do count ("Check 1.10" and "Check 11.0" are two steps).
    .replace(/(?<=\d)[\s\-_.,·/]+(?=\d)/g, "|")
    .replace(/[\s\-_.,·/]+/g, "");
}

/**
 * Round LM-C44: a resource's spelling, as a step's but its words in any order ("Huber, Anna" and "Anna Huber" are
 * one person, as are "huber" and "Huber "). Round OW: numbers stay apart: "crc_110_2" and "crc_102_1" are two people.
 */
export function resourceSpelling(name: string): string {
  return name.split(/[\s,;\-_.·/]+/u).map(stepSpelling).filter(Boolean).sort().join(" ").replace(/(?<!\d) | (?!\d)/g, "");
}

export interface LookalikeSteps {
  /** The names written differently, most events first. */
  names: string[];
  /** The name they would all take: the one with the most events. */
  target: string;
  /** Events under the other names. */
  others: number;
}

/**
 * Steps that look like one step written differently ("Prüfung" 1,200 times, "Pruefung" 40, "prüfung" 3), most
 * events under the other names first. Names that differ by a number or a word are left alone: "Reminder 1" and
 * "Reminder 2" may be meant apart.
 */
export function lookalikeSteps(counts: ReadonlyMap<string, number> | readonly { name: string; count: number }[], spelling: (name: string) => string = stepSpelling): LookalikeSteps[] {
  const entries = counts instanceof Map ? [...counts] : (counts as readonly { name: string; count: number }[]).map(entry => [entry.name, entry.count] as [string, number]);
  const groups = new Map<string, [string, number][]>();
  for (const [name, count] of entries) {
    const key = spelling(name);
    if (!key) continue;
    groups.set(key, [...(groups.get(key) ?? []), [name, count]]);
  }
  const found: LookalikeSteps[] = [];
  for (const group of groups.values()) {
    if (group.length < 2) continue;
    group.sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
    found.push({ names: group.map(([name]) => name), target: group[0][0], others: group.slice(1).reduce((sum, [, count]) => sum + count, 0) });
  }
  return found.sort((a, b) => b.others - a.others || a.target.localeCompare(b.target));
}

/** The renames that merge the lookalikes (names as shown now) into their target, added to `renames`. */
export function mergeLookalikes(renames: StepRenames | undefined, base: readonly string[], groups: readonly LookalikeSteps[]): [string, string][] {
  const map = renameMap(renames), behind = new Map<string, string[]>();
  // Round RV: as renameShownStep does for one name, without going through all of them for each: 5,000 steps took 4 s.
  const put = (shown: string, olds: readonly string[]) => { const own = behind.get(shown); if (own) for (const old of olds) own.push(old); else behind.set(shown, [...olds]); };
  for (const old of new Set(base)) put(map.get(old) ?? old, [old]);
  for (const { names, target } of groups) for (const name of names) {
    const to = target.trim();
    if (!to || name === to) continue;
    const olds = behind.get(name) ?? [...[...map].filter(([, own]) => own === name).map(([from]) => from), ...(map.has(name) ? [] : [name])];
    for (const old of olds) if (old === to) map.delete(old); else map.set(old, to);
    behind.delete(name);
    put(to, olds);
  }
  return cleanRenames([...map]);
}

/**
 * Round LM-C45: values of another column given another name ("nord" and "Nord " in "Region" as "Nord"), as
 * [column, old value, new value] triples; the server renames them right after the resources (`rename_values_json`).
 */
export type ValueRenames = readonly (readonly [string, string, string])[];

/** One column's renames as [old value, new value] pairs. */
export function columnRenames(renames: ValueRenames | undefined, key: string): [string, string][] {
  return (renames ?? []).filter(([column]) => column === key).map(([, from, to]) => [from, to]);
}

/** The renames with one column's pairs replaced (the other columns' kept, in their order). */
export function withColumnRenames(renames: ValueRenames | undefined, key: string, pairs: StepRenames): [string, string, string][] {
  const others = (renames ?? []).filter(([column]) => column !== key).map(([column, from, to]) => [column, from, to] as [string, string, string]);
  return [...others, ...cleanRenames(pairs).map(([from, to]) => [key, from, to] as [string, string, string])];
}

/**
 * The renames after a column's value shown as `shown` is named `to` (Cases by attribute's "Rename…"): the old values
 * behind it take the new name too, so a merged value renames as one, and naming it back drops the pairs.
 */
export function renameShownValue(renames: ValueRenames | undefined, key: string, shown: string, to: string): [string, string, string][] {
  return withColumnRenames(renames, key, renameShownStep(columnRenames(renames, key), [], shown, to));
}

/** The renames that merge a column's lookalike values (as shown now) into the value used most. */
export function mergeLookalikeValues(renames: ValueRenames | undefined, key: string, groups: readonly LookalikeSteps[]): [string, string, string][] {
  return withColumnRenames(renames, key, mergeLookalikes(columnRenames(renames, key), [], groups));
}

/**
 * Round LM-C46: a column's most frequent values as they read after its renames (the Filters form's value chips):
 * values merged into one show once, with their counts added, in the order the first of them came.
 */
export function valuesAfterRenames<T extends { value: string; count: number }>(values: readonly T[], renames: ValueRenames | undefined, key: string): { value: string; count: number }[] {
  const map = renameMap(columnRenames(renames, key));
  if (!map.size) return values.map(({ value, count }) => ({ value, count }));
  const merged = new Map<string, number>();
  for (const { value, count } of values) {
    const shown = map.get(value) ?? value;
    merged.set(shown, (merged.get(shown) ?? 0) + count);
  }
  return [...merged].map(([value, count]) => ({ value, count }));
}

// The columns the server's value renames leave alone (their own renames, or none).
const FIRST_CLASS_KEYS = new Set(["concept:name", "org:resource", "time:timestamp", "lifecycle:transition", "case:concept:name", "start_timestamp", "time:start"]);

/**
 * Round LM-C46: the values of a column that may be one value written differently, as the lookalike note compares
 * them: none for the case id, step, resource, time and status columns (the value renames do not touch those), and
 * numbers and dates left out ("1.0" and "10" would compare alike).
 */
export function lookalikeValueChoices(key: string, values: readonly { value: string; count: number }[]): { name: string; count: number }[] {
  if (FIRST_CLASS_KEYS.has(key)) return [];
  return values.filter(({ value }) => !/^[\s\d.,:;+\-/T]*$/u.test(value)).map(({ value, count }) => ({ name: value, count }));
}

/** How the summary says them: "“nord”, “Nord ” merged as “Nord” in Region", or a count past three. */
export function valueRenamesPhrase(renames: ValueRenames | undefined): string | null {
  const keys = [...new Set((renames ?? []).map(([key]) => key))];
  const phrases: string[] = [];
  let count = 0;
  for (const key of keys) {
    const pairs = columnRenames(renames, key);
    count += renameMap(pairs).size;
    const phrase = renamesPhrase(pairs, "values");
    if (phrase) phrases.push(`${phrase} in ${key}`);
  }
  if (!phrases.length) return null;
  return phrases.length > 2 ? `${count} values renamed in ${keys.length} columns` : phrases.join("; ");
}
