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
}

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
