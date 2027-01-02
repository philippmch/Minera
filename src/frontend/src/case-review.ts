// Round LM-C373: cases gone through by several people. A filter leaves forty orders, three colleagues look into them, and who
// takes which, and what is done already, stood in a sheet beside Minera. Here a case can be given to somebody and marked as
// settled. Both are kept in the browser by the log's name as the notes are (case-notes.ts), stand in the list, the search, the
// tables and the report, and go along in a saved analysis. Each has its time: of two files the later word counts.
import { useMemo, useSyncExternalStore } from "react";
import { LONGEST_NAME } from "./case-notes";
import { inChunks, type Slices } from "./slices";
import { readStored, writeStored } from "./storage";
import type { Trace } from "./types";

const KEY = "minera.caseReview", OTHER_LOGS = 200;
/** As many cases are shared out at once: the browser keeps 5 MB in all. */
export const MOST_GIVEN = 20_000;
/** A case's state; what was taken back stays with its time ("" and false), or a colleague's older file would bring it back. */
export interface CaseReview { who?: string; whoAt?: number; done?: boolean; doneAt?: number; }
export type CaseReviews = ReadonlyMap<string, CaseReview>;
const NONE: CaseReviews = new Map();
interface Stored { log: string; cases: CaseReviews; }
let current: readonly Stored[] | undefined, unkept = false;
const listeners = new Set<() => void>();
const tell = () => { for (const listener of listeners) listener(); };
const elsewhere = (event: StorageEvent) => { if (event.key !== KEY || unkept) return; current = undefined; tell(); };
const subscribe = (listener: () => void) => {
  if (!listeners.size && typeof window !== "undefined") window.addEventListener("storage", elsewhere);
  listeners.add(listener);
  return () => { listeners.delete(listener); if (!listeners.size && typeof window !== "undefined") window.removeEventListener("storage", elsewhere); };
};

/** As they are stored, here and in a saved analysis: [case, who, since, settled, since], what is not known as null. */
export const reviewEntries = (cases: CaseReviews): unknown[][] => [...cases].map(([id, { who, whoAt, done, doneAt }]) => done === undefined ? [id, who ?? null, whoAt ?? 0] : [id, who ?? null, whoAt ?? 0, done, doneAt ?? 0]);
export function readReview(value: unknown): CaseReviews {
  const cases = new Map<string, CaseReview>();
  if (Array.isArray(value)) for (const entry of value) if (Array.isArray(entry) && typeof entry[0] === "string") {
    const [id, who, whoAt, done, doneAt] = entry as unknown[], time = (at: unknown) => typeof at === "number" && at > 0 ? at : 0;
    const own: CaseReview = { ...(typeof who === "string" ? { who: who.slice(0, LONGEST_NAME), whoAt: time(whoAt) } : {}), ...(typeof done === "boolean" ? { done, doneAt: time(doneAt) } : {}) };
    if (Object.keys(own).length) cases.set(id as string, own);
  }
  return cases.size ? cases : NONE;
}

function snapshot(): readonly Stored[] {
  if (current) return current;
  try {
    const value = JSON.parse(readStored(KEY) ?? "[]") as unknown;
    current = (Array.isArray(value) ? value as { log?: unknown; cases?: unknown }[] : []).flatMap((item) => { const cases = readReview(item?.cases); return typeof item?.log === "string" && cases.size ? [{ log: item.log, cases }] : []; });
  } catch { current = []; }
  return current;
}
export const reviewOf = (log: string): CaseReviews => snapshot().find((other) => other.log === log)?.cases ?? NONE;
/** False where the browser does not keep it: it is there until the page is closed. */
export function setReview(log: string, cases: CaseReviews): boolean {
  if (!unkept) current = undefined;
  current = [...(cases.size ? [{ log, cases }] : []), ...snapshot().filter((other) => other.log !== log)].slice(0, OTHER_LOGS);
  const kept = writeStored(KEY, JSON.stringify(current.map((own) => ({ log: own.log, cases: reviewEntries(own.cases) }))));
  unkept = !kept;
  tell();
  return kept;
}
function change(log: string, next: (cases: Map<string, CaseReview>) => void): boolean {
  // What another tab wrote since is not written over.
  if (!unkept) current = undefined;
  const cases = new Map(reviewOf(log));
  next(cases);
  return setReview(log, cases);
}
export const settleCase = (log: string, id: string, done: boolean, now = Date.now()): boolean => change(log, (cases) => { cases.set(id, { ...cases.get(id), done, doneAt: now }); });
/** Gives each case to somebody, "" for nobody. */
export const giveCases = (log: string, given: ReadonlyMap<string, string>, now = Date.now()): boolean => change(log, (cases) => {
  for (const [id, name] of given) { const who = name.trim().slice(0, LONGEST_NAME), own = cases.get(id); if ((own?.who ?? "") !== who) cases.set(id, { ...own, who, whoAt: now }); }
});
/** What an earlier export says of cases this one says nothing of. */
export function carryReview(from: string, to: string): void {
  const own = reviewOf(to), carried = [...reviewOf(from)].filter(([id]) => !own.has(id));
  if (from !== to && carried.length) setReview(to, new Map([...own, ...carried]));
}
/** Forgets what was read so far (tests start each case from storage). */
export function resetReview(): void { current = undefined; unkept = false; }
export function useReview(log: string): CaseReviews {
  const all = useSyncExternalStore(subscribe, snapshot, snapshot);
  return useMemo(() => all.find((other) => other.log === log)?.cases ?? NONE, [all, log]);
}

export interface MergedReview { cases: CaseReviews; /** Cases settled in the file and not here. */ settled: readonly string[]; /** Cases given to somebody else in it. */ given: readonly string[]; }
/** What is here with what a file says: the later word on each case counts. */
export function mergedReview(here: CaseReviews, file: CaseReviews): MergedReview {
  const cases = new Map(here), settled: string[] = [], given: string[] = [];
  for (const [id, theirs] of file) {
    const own = here.get(id) ?? {}, next: CaseReview = { ...own };
    if (theirs.who !== undefined && (own.who === undefined || (theirs.whoAt ?? 0) > (own.whoAt ?? 0))) { next.who = theirs.who; next.whoAt = theirs.whoAt; if ((own.who ?? "") !== theirs.who) given.push(id); }
    if (theirs.done !== undefined && (own.done === undefined || (theirs.doneAt ?? 0) > (own.doneAt ?? 0))) { next.done = theirs.done; next.doneAt = theirs.doneAt; if (theirs.done && !own.done) settled.push(id); }
    cases.set(id, next);
  }
  return { cases, settled, given };
}

export interface ReviewShare { /** "" for the cases nobody has. */ who: string; cases: number; settled: number; }
/** How far the cases are gone through; null where none is settled or given to anybody. */
export interface ReviewProgress { cases: number; settled: number; shares: readonly ReviewShare[]; }
export function reviewProgress(ids: Iterable<string>, reviews: CaseReviews): ReviewProgress | null {
  const shares = new Map<string, { cases: number; settled: number }>();
  let cases = 0, settled = 0;
  for (const id of ids) {
    const { who = "", done = false } = reviews.get(id) ?? {}, share = shares.get(who) ?? { cases: 0, settled: 0 };
    cases++; share.cases++;
    if (done) { settled++; share.settled++; }
    shares.set(who, share);
  }
  const people = [...shares].filter(([who]) => who).sort(([a, x], [b, y]) => y.cases - x.cases || a.localeCompare(b));
  if (!settled && !people.length) return null;
  const nobody = shares.get("");
  return { cases, settled, shares: people.length ? [...people, ...(nobody ? [["", nobody] as const] : [])].map(([who, share]) => ({ who, ...share })) : [] };
}
const count = (value: number) => value.toLocaleString("en-US");
/** "12 of the 40 cases are settled: Ana Lopez 8 of 20, Bo Chen 4 of 18, 2 nobody has." */
export function progressSentence({ cases, settled, shares }: ReviewProgress): string {
  const of = cases === 1 ? "the one case" : `the ${count(cases)} cases`, all = settled === cases, people = shares.filter(({ who }) => who), nobody = shares.find(({ who }) => !who);
  const head = all ? cases === 1 ? "The one case is settled" : `All ${count(cases)} cases are settled` : settled ? `${count(settled)} of ${of} ${settled === 1 ? "is" : "are"} settled` : cases === 1 ? "The one case is not settled yet" : `None of ${of} is settled yet`;
  const parts = [...people.map(({ who, cases: own, settled: done }) => `${who} ${count(done)} of ${count(own)}`), ...(nobody ? [`${count(nobody.cases)} nobody has${nobody.settled ? ` (${count(nobody.settled)} settled)` : ""}`] : [])];
  return `${head}${parts.length ? `: ${parts.join(", ")}` : ""}.`;
}

/** Everybody who has a case of the log, those with the most first. */
export function peopleOf(reviews: CaseReviews): string[] {
  const cases = new Map<string, number>();
  for (const { who } of reviews.values()) if (who) cases.set(who, (cases.get(who) ?? 0) + 1);
  return [...cases].sort(([a, x], [b, y]) => y - x || a.localeCompare(b)).map(([who]) => who);
}
/** Names as typed, one below the other or between commas, each once. */
export function namesIn(text: string): string[] {
  const names = new Map<string, string>();
  for (const part of text.split(/[\r\n,;]+/)) { const name = part.trim().replace(/\s+/g, " ").slice(0, LONGEST_NAME); if (name && !names.has(name.toLowerCase())) names.set(name.toLowerCase(), name); }
  return [...names.values()];
}

/**
 * Who gets which of the cases: each goes to whoever has the fewest that are still open. With `together` the cases of one value
 * (a supplier's) go to one person together, the largest first, and to whoever has some of them already. What is settled
 * stays as it is, and so what somebody has, unless it is shared out `anew`.
 */
export function sharedOut(ids: readonly string[], names: readonly string[], reviews: CaseReviews, { anew = false, together }: { anew?: boolean; together?: (place: number) => string } = {}): Map<string, string> {
  const given = new Map<string, string>(), load = new Map(names.map((name) => [name, 0])), groups = new Map<string, { ids: string[]; has: string | null }>();
  if (!names.length) return given;
  ids.forEach((id, place) => {
    const { who = "", done = false } = reviews.get(id) ?? {}, key = together ? together(place) : String(place);
    if (done) return;
    const group = groups.get(key) ?? { ids: [], has: null };
    if (who && !anew) { if (load.has(who)) { load.set(who, load.get(who)! + 1); group.has ??= who; } } else group.ids.push(id);
    groups.set(key, group);
  });
  const order = [...groups.values()].filter((group) => group.ids.length);
  if (together) order.sort((a, b) => Number(b.has !== null) - Number(a.has !== null) || b.ids.length - a.ids.length);
  for (const { ids: own, has } of order) {
    const who = has ?? names.reduce((least, name) => load.get(name)! < load.get(least)! ? name : least);
    for (const id of own) given.set(id, who);
    load.set(who, load.get(who)! + own.length);
  }
  return given;
}

/** What the cases have of a column that holds one value a case. */
export function* valuesByCase(traces: readonly Trace[], cell: (trace: Trace) => string | null | undefined): Slices<string[]> {
  const values: string[] = new Array<string>(traces.length);
  yield* inChunks(traces.length, (from, to) => { for (let index = from; index < to; index++) values[index] = cell(traces[index]) ?? ""; });
  return values;
}
