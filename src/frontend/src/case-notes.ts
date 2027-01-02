// Round LM-C371: a note on a case. Whoever goes through the cases a filter or a sample left writes down what came of each
// ("approved by phone, fine"), and did so in a sheet beside Minera, where the numbers had to be copied first. The notes are
// kept in the browser by the log's name and the case's ID, go out with the tables of cases, the report and a saved
// analysis, and are there again in the next export that holds the case.
import { useMemo, useSyncExternalStore } from "react";
import { readStored, writeStored } from "./storage";

const KEY = "minera.caseNotes", OTHER_LOGS = 200, NONE: CaseNotes = new Map();
/** A note is a remark, not a document; and the browser keeps 5 MB in all. */
export const LONGEST_NOTE = 2_000;
export type CaseNotes = ReadonlyMap<string, string>;
interface Stored { log: string; notes: CaseNotes; }
let current: readonly Stored[] | undefined;
/** What was written last is only here: the browser refused it. */
let unkept = false;
const listeners = new Set<() => void>();
/** Another tab wrote a note: read again, unless this one has notes the browser did not take. */
const elsewhere = (event: StorageEvent) => { if (event.key !== KEY || unkept) return; current = undefined; for (const listener of listeners) listener(); };
const subscribe = (listener: () => void) => {
  if (!listeners.size && typeof window !== "undefined") window.addEventListener("storage", elsewhere);
  listeners.add(listener);
  return () => { listeners.delete(listener); if (!listeners.size && typeof window !== "undefined") window.removeEventListener("storage", elsewhere); };
};

/** Stored notes ([case, note] each), without what cannot be read. */
export function readCaseNotes(value: unknown): CaseNotes {
  const notes = new Map<string, string>();
  if (Array.isArray(value)) for (const entry of value) if (Array.isArray(entry) && typeof entry[0] === "string" && typeof entry[1] === "string" && entry[1].trim()) notes.set(entry[0], entry[1].slice(0, LONGEST_NOTE));
  return notes.size ? notes : NONE;
}

function snapshot(): readonly Stored[] {
  if (current) return current;
  try {
    const value = JSON.parse(readStored(KEY) ?? "[]") as unknown;
    current = (Array.isArray(value) ? value as { log?: unknown; notes?: unknown }[] : []).flatMap((item) => { const notes = readCaseNotes(item?.notes); return typeof item?.log === "string" && notes.size ? [{ log: item.log, notes }] : []; });
  } catch { current = []; }
  return current;
}

/** Before a change what other tabs wrote is read, so that none of it is written over. */
const latest = () => { if (!unkept) current = undefined; };

export const caseNotesOf = (log: string): CaseNotes => snapshot().find((other) => other.log === log)?.notes ?? NONE;
/** False where the browser does not keep them: they are there until the page is closed. */
export function setCaseNotes(log: string, notes: CaseNotes): boolean {
  latest();
  current = [...(notes.size ? [{ log, notes }] : []), ...snapshot().filter((other) => other.log !== log)].slice(0, OTHER_LOGS);
  const kept = writeStored(KEY, JSON.stringify(current.map((own) => ({ log: own.log, notes: [...own.notes] }))));
  unkept = !kept;
  for (const listener of listeners) listener();
  return kept;
}
export function noteCase(log: string, id: string, text: string): boolean {
  latest();
  const before = caseNotesOf(log), note = text.trim().slice(0, LONGEST_NOTE);
  if ((before.get(id) ?? "") === note) return true;
  const next = new Map(before);
  if (note) next.set(id, note); else next.delete(id);
  return setCaseNotes(log, next);
}
/** The notes of an earlier export; a note there already stays. Those on cases `to` does not hold wait for an export that does. */
export function carryCaseNotes(from: string, to: string): void {
  const own = caseNotesOf(to), carried = [...caseNotesOf(from)].filter(([id]) => !own.has(id));
  if (from !== to && carried.length) setCaseNotes(to, new Map([...own, ...carried]));
}
/** Forgets what was read so far (tests start each case from storage). */
export function resetCaseNotes(): void { current = undefined; unkept = false; }

export function useCaseNotes(log: string): CaseNotes {
  const all = useSyncExternalStore(subscribe, snapshot, snapshot);
  return useMemo(() => all.find((other) => other.log === log)?.notes ?? NONE, [all, log]);
}
