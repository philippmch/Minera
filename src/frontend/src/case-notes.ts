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
/** Round LM-C372: when a note was written, and by whom where it came with somebody else's saved analysis ("" where they gave no name). */
export interface NoteMark { at?: number; by?: string; }
export type NoteMarks = ReadonlyMap<string, NoteMark>;
export interface MarkedNotes { notes: CaseNotes; marks: NoteMarks; }
const UNMARKED: NoteMarks = new Map();
export const LONGEST_NAME = 60;
interface Stored extends MarkedNotes { log: string; }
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

/** Round LM-C372: what stands beside them ([case, note, time, who]). */
export function readNoteMarks(value: unknown): NoteMarks {
  const marks = new Map<string, NoteMark>();
  if (Array.isArray(value)) for (const entry of value) if (Array.isArray(entry) && typeof entry[0] === "string") {
    const at = typeof entry[2] === "number" && entry[2] > 0 ? entry[2] : undefined, by = typeof entry[3] === "string" ? entry[3].slice(0, LONGEST_NAME) : undefined;
    if (at !== undefined || by !== undefined) marks.set(entry[0], { ...(at !== undefined ? { at } : {}), ...(by !== undefined ? { by } : {}) });
  }
  return marks.size ? marks : UNMARKED;
}
/** Notes as they are stored, in the browser and in a saved analysis. */
export const noteEntries = ({ notes, marks }: MarkedNotes): unknown[][] => [...notes].map(([id, note]) => { const { at, by } = marks.get(id) ?? {}; return by !== undefined ? [id, note, at ?? 0, by] : at !== undefined ? [id, note, at] : [id, note]; });

function snapshot(): readonly Stored[] {
  if (current) return current;
  try {
    const value = JSON.parse(readStored(KEY) ?? "[]") as unknown;
    current = (Array.isArray(value) ? value as { log?: unknown; notes?: unknown }[] : []).flatMap((item) => { const notes = readCaseNotes(item?.notes); return typeof item?.log === "string" && notes.size ? [{ log: item.log, notes, marks: readNoteMarks(item.notes) }] : []; });
  } catch { current = []; }
  return current;
}

/** Before a change what other tabs wrote is read, so that none of it is written over. */
const latest = () => { if (!unkept) current = undefined; };

export const caseNotesOf = (log: string): CaseNotes => snapshot().find((other) => other.log === log)?.notes ?? NONE;
export const noteMarksOf = (log: string): NoteMarks => snapshot().find((other) => other.log === log)?.marks ?? UNMARKED;
/** False where the browser does not keep them: they are there until the page is closed. Without `marks`, a note as it was keeps its own. */
export function setCaseNotes(log: string, notes: CaseNotes, marks?: NoteMarks): boolean {
  latest();
  const was = caseNotesOf(log), known = marks ?? new Map([...noteMarksOf(log)].filter(([id]) => notes.get(id) === was.get(id)));
  current = [...(notes.size ? [{ log, notes, marks: known }] : []), ...snapshot().filter((other) => other.log !== log)].slice(0, OTHER_LOGS);
  const kept = writeStored(KEY, JSON.stringify(current.map((own) => ({ log: own.log, notes: noteEntries(own) }))));
  unkept = !kept;
  for (const listener of listeners) listener();
  return kept;
}
export function noteCase(log: string, id: string, text: string): boolean {
  latest();
  const before = caseNotesOf(log), note = text.trim().slice(0, LONGEST_NOTE);
  if ((before.get(id) ?? "") === note) return true;
  const next = new Map(before), marks = new Map(noteMarksOf(log));
  // Whoever changes a note signs it.
  if (note) { next.set(id, note); marks.set(id, { at: Date.now() }); } else { next.delete(id); marks.delete(id); }
  return setCaseNotes(log, next, marks);
}
/** The notes of an earlier export; a note there already stays. Those on cases `to` does not hold wait for an export that does. */
export function carryCaseNotes(from: string, to: string): void {
  const own = caseNotesOf(to), carried = [...caseNotesOf(from)].filter(([id]) => !own.has(id));
  if (from !== to && carried.length) setCaseNotes(to, new Map([...own, ...carried]), new Map([...[...noteMarksOf(from)].filter(([id]) => !own.has(id)), ...noteMarksOf(to)]));
}
/** Forgets what was read so far (tests start each case from storage). */
export function resetCaseNotes(): void { current = undefined; unkept = false; }

export function useCaseNotes(log: string): CaseNotes {
  const all = useSyncExternalStore(subscribe, snapshot, snapshot);
  return useMemo(() => all.find((other) => other.log === log)?.notes ?? NONE, [all, log]);
}
export function useNoteMarks(log: string): NoteMarks {
  const all = useSyncExternalStore(subscribe, snapshot, snapshot);
  return useMemo(() => all.find((other) => other.log === log)?.marks ?? UNMARKED, [all, log]);
}
/** Whose notes they are, by case, where some came from somebody else (`me` for the reader's own); null where all are the reader's. */
export function noteAuthors({ notes, marks }: MarkedNotes, me: string): ReadonlyMap<string, string> | null {
  return [...notes.keys()].some((id) => marks.get(id)?.by !== undefined) ? new Map([...notes.keys()].map((id) => [id, marks.get(id)?.by ?? me])) : null;
}
/** What a note is called where it is read: "Your note", "Ana Lopez", or "Note" of somebody who gave no name. */
export const noteHead = (mark: NoteMark | undefined): string => mark?.by === undefined ? "Your note" : mark.by || "Note";
