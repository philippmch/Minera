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

/**
 * How the summary says the renames: "“Reminder 1”, “Reminder 2” as “Reminder”", or a count past three. Round LM-C44:
 * resources the same way ("“huber” named “Huber”", "4 resources renamed").
 */
export function renamesPhrase(renames: StepRenames | undefined, noun: "steps" | "resources" = "steps"): string | null {
  const map = renameMap(renames);
  if (!map.size) return null;
  const groups = new Map<string, string[]>();
  for (const [from, to] of map) groups.set(to, [...(groups.get(to) ?? []), from]);
  if (groups.size > 3) {
    const merged = [...groups.values()].filter(group => group.length > 1).length;
    return `${map.size} ${noun} renamed${merged ? ` (${merged} merged)` : ""}`;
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
    .replace(/[\s\-_.,·/]+/g, "");
}

/**
 * Round LM-C44: a resource's spelling, as a step's but its words in any order ("Huber, Anna" and "Anna Huber" are
 * one person, as are "huber" and "Huber ").
 */
export function resourceSpelling(name: string): string {
  return name.split(/[\s,;\-_.·/]+/u).map(stepSpelling).filter(Boolean).sort().join("");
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
  let current = cleanRenames(renames);
  for (const group of groups) for (const name of group.names) if (name !== group.target) current = renameShownStep(current, base, name, group.target);
  return current;
}
