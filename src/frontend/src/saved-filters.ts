// Round LM-C15: filter sets kept by name. A monthly report filters each new
// export the same way (one region, without the test cases, the cases touching
// the month); LM-C14 offered the filters of the log open just before, but a
// second report, a reload or a week in between lost them. The Filters bar now
// keeps the applied filters under a name ("Saved filters" -> "Save the
// filters applied now as …") in this browser, lists them on any log with what
// that log lacks (as the carried filters do) and applies one in a click.
import type { FilterOptions, MinerOptions } from "./api";
import { hasActiveFilters, hasActiveMinerOptions } from "./app-logic";
import { describeFilters } from "./filter-summary";
import { readStored, writeStored } from "./storage";

export type SavedFilterOptions = FilterOptions & MinerOptions;

export interface SavedFilterSet {
  name: string;
  filters: SavedFilterOptions;
  /** The log the filters were applied to when they were saved. */
  from: string;
  /** When they were saved (ISO). */
  saved: string;
  /** Round LM-C18: what the set is for, in the saver's words ("monthly report for the board"). */
  note?: string;
}

/** Round LM-C18: the longest note kept with a set. */
export const SAVED_FILTER_NOTE_LIMIT = 300;

export const SAVED_FILTERS_KEY = "minera.savedFilters";
/** Kept sets; the oldest give way beyond this. */
export const SAVED_FILTERS_LIMIT = 40;
export const SAVED_FILTER_NAME_LIMIT = 80;

const isSet = (value: unknown): value is SavedFilterSet => {
  if (!value || typeof value !== "object") return false;
  const entry = value as Record<string, unknown>;
  return typeof entry.name === "string" && entry.name.trim() !== "" && Boolean(entry.filters) && typeof entry.filters === "object" && !Array.isArray(entry.filters);
};

/** The kept sets, newest first; anything unreadable is left out. */
export function readSavedFilters(raw: string | null = readStored(SAVED_FILTERS_KEY)): SavedFilterSet[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(isSet).map((entry) => ({
      name: entry.name.trim().slice(0, SAVED_FILTER_NAME_LIMIT),
      filters: entry.filters,
      from: typeof entry.from === "string" ? entry.from : "",
      saved: typeof entry.saved === "string" ? entry.saved : "",
      ...(typeof entry.note === "string" && entry.note.trim() ? { note: entry.note.trim().slice(0, SAVED_FILTER_NOTE_LIMIT) } : {}),
    }));
  } catch {
    return [];
  }
}

const sameName = (a: string, b: string) => a.trim().toLocaleLowerCase() === b.trim().toLocaleLowerCase();

/** The kept set with this name (names match regardless of case). */
export function findSavedFilters(sets: readonly SavedFilterSet[], name: string): SavedFilterSet | undefined {
  return sets.find((entry) => sameName(entry.name, name));
}

/** Whether these filters are worth keeping: at least one filter or setting is on. */
export function savableFilters(filters: SavedFilterOptions | null | undefined): filters is SavedFilterOptions {
  return Boolean(filters && (hasActiveFilters(filters) || hasActiveMinerOptions(filters)));
}

/**
 * The list with `entry` first: a set of the same name is replaced, and the
 * oldest beyond the limit give way.
 */
export function withSavedFilters(sets: readonly SavedFilterSet[], entry: SavedFilterSet): SavedFilterSet[] {
  const named = { ...entry, name: entry.name.trim().slice(0, SAVED_FILTER_NAME_LIMIT) };
  return [named, ...sets.filter((other) => !sameName(other.name, named.name))].slice(0, SAVED_FILTERS_LIMIT);
}

/** Round LM-C18: the sets with one set's note changed (an empty note removes it). */
export function withSavedFilterNote(sets: readonly SavedFilterSet[], name: string, note: string): SavedFilterSet[] {
  const text = note.trim().slice(0, SAVED_FILTER_NOTE_LIMIT);
  return sets.map((entry) => {
    if (!sameName(entry.name, name)) return entry;
    const { note: _old, ...rest } = entry;
    return text ? { ...rest, note: text } : rest;
  });
}

export function withoutSavedFilters(sets: readonly SavedFilterSet[], name: string): SavedFilterSet[] {
  return sets.filter((entry) => !sameName(entry.name, name));
}

/** Keeps the list in this browser; false when the browser refused (storage blocked or full). */
export function storeSavedFilters(sets: readonly SavedFilterSet[]): boolean {
  let text: string;
  try {
    text = JSON.stringify(sets);
  } catch {
    return false;
  }
  return writeStored(SAVED_FILTERS_KEY, text);
}

/**
 * A name to start from: the filters in words, cut at a word ("cases touching
 * 2023-07-01 to 2023-09-30 · without “Invoice”" -> as is, or shortened).
 */
export function suggestedFilterName(filters: SavedFilterOptions, taken: readonly SavedFilterSet[] = []): string {
  const phrases = describeFilters(filters);
  let name = phrases.length ? phrases.join(" · ") : "My filters";
  name = name.charAt(0).toUpperCase() + name.slice(1);
  if (name.length > 60) {
    const cut = name.slice(0, 60);
    name = `${cut.slice(0, Math.max(cut.lastIndexOf(" "), 30)).replace(/[\s·,]+$/u, "")}…`;
  }
  if (!findSavedFilters(taken, name)) return name;
  for (let n = 2; ; n++) if (!findSavedFilters(taken, `${name} (${n})`)) return `${name} (${n})`;
}

/** "saved from orders.csv on 20 Dec 2026" (no time: the day is enough to tell sets apart). */
export function savedFiltersOrigin(entry: SavedFilterSet, locale?: string): string {
  const parts: string[] = [];
  if (entry.from) parts.push(`from ${entry.from}`);
  const when = entry.saved ? new Date(entry.saved) : null;
  if (when && !Number.isNaN(when.getTime()))
    parts.push(`on ${when.toLocaleDateString(locale ?? "en-GB", { day: "numeric", month: "short", year: "numeric" })}`);
  return parts.length ? `saved ${parts.join(" ")}` : "saved";
}

// Round LM-C16: saved sets go to a file and come back from one, so a colleague
// (or another browser, or the same browser after its storage was cleared)
// filters their export of the process the same way.

/** What a filters file says it is, so another JSON file is not read as one. */
export const SAVED_FILTERS_FILE_KIND = "minera-saved-filters";

/** The sets as a file's text: a small JSON document naming what it is. */
export function savedFiltersFile(sets: readonly SavedFilterSet[]): string {
  return `${JSON.stringify({ kind: SAVED_FILTERS_FILE_KIND, version: 1, sets }, null, 2)}\n`;
}

/** A file name for one set or several: "Minera filters - North only.json". */
export function savedFiltersFileName(sets: readonly SavedFilterSet[]): string {
  const base = sets.length === 1 ? sets[0].name : `${sets.length} sets`;
  const safe = base.replace(/[\\/:*?"<>|\u0000-\u001f]+/gu, " ").replace(/\s+/gu, " ").trim().slice(0, 60).replace(/[ .]+$/u, "");
  return `Minera filters - ${safe || "filters"}.json`;
}

/**
 * The sets in a filters file, or what is wrong with it in words. A bare list
 * of sets (as kept in the browser) or one set is read too.
 */
export function readSavedFiltersFile(text: string): { sets: SavedFilterSet[] } | { error: string } {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text.replace(/^\uFEFF/u, ""));
  } catch {
    return { error: "This file is not a Minera filters file (it is not JSON)." };
  }
  let list: unknown;
  if (Array.isArray(parsed)) list = parsed;
  else if (parsed && typeof parsed === "object") {
    const entry = parsed as Record<string, unknown>;
    if (Array.isArray(entry.sets)) list = entry.sets;
    else if (isSet(parsed)) list = [parsed];
  }
  if (!Array.isArray(list)) return { error: "This file holds no saved filters (it is JSON, but not a Minera filters file)." };
  const sets = readSavedFilters(JSON.stringify(list));
  if (sets.length === 0) return { error: "This file holds no saved filters a log could use." };
  return { sets };
}

/**
 * The kept sets with those of a file first: a set of the same name and the
 * same filters is skipped, one of the same name and other filters is
 * replaced (named in `replaced`).
 */
export function mergeSavedFilters(sets: readonly SavedFilterSet[], incoming: readonly SavedFilterSet[]): { sets: SavedFilterSet[]; added: string[]; replaced: string[]; same: string[]; dropped: string[] } {
  let next = [...sets];
  const added: string[] = [], replaced: string[] = [], same: string[] = [];
  const seen = new Set<string>();
  // The file's first set ends up first, as it was listed there.
  for (const entry of [...incoming].reverse()) {
    const key = entry.name.trim().toLocaleLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    const before = findSavedFilters(next, entry.name);
    if (before && sameFilters(before.filters, entry.filters)) {
      // Round LM-C18: the file's note is taken when the set kept here has none.
      if (entry.note && !before.note) next = withSavedFilterNote(next, before.name, entry.note);
      same.unshift(entry.name);
      continue;
    }
    (before ? replaced : added).unshift(entry.name);
    next = withSavedFilters(next, entry);
  }
  // The oldest sets give way beyond the limit.
  const dropped = sets.filter((entry) => !findSavedFilters(next, entry.name)).map((entry) => entry.name);
  return { sets: next, added, replaced, same, dropped };
}

/** Filters compared as kept: keys in order, so the same filters read the same. */
export function canonicalFilters(filters: SavedFilterOptions): string {
  return JSON.stringify(filters, (_key, value: unknown) =>
    value && typeof value === "object" && !Array.isArray(value)
      ? Object.fromEntries(Object.entries(value as Record<string, unknown>).filter(([, inner]) => inner !== undefined).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)))
      : value);
}

const sameFilters = (a: SavedFilterOptions, b: SavedFilterOptions) => canonicalFilters(a) === canonicalFilters(b);
