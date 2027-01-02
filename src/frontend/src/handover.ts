// Round LM-C372: a saved analysis that goes back and forth between people. Ana goes through half of the cases and sends the
// analysis to Bo, who goes through the others and sends it back. Opening Bo's file wrote over what Ana had changed since:
// her note on a case gave way to an older one, her target to Bo's, without a word, and nothing said whose file it was. Each
// saved file now has an id, its time and the files it came from, so that a file coming back is told apart from one that
// never saw the notes here: what only one side changed is taken from it, and where both did, both stay.
import { useSyncExternalStore } from "react";
import { ruleWords } from "./case-rules";
import { caseTarget, targetInLine, type TargetSetting } from "./case-target";
import { LONGEST_NAME, LONGEST_NOTE, type MarkedNotes, type NoteMark } from "./case-notes";
import type { AnalysisSetup } from "./analysis-file";
import { readPartOf, type PartOf } from "./part-analysis";
import { withoutWas } from "./remedies";
import type { ReportWords } from "./report-words";
import { readStored, removeStored, writeStored } from "./storage";

const NAME_KEY = "minera.myName", FILES_KEY = "minera.analysisFiles", HANDED_KEY = "minera.handedOver";
/** Logs remembered, and files of one. */
const MOST_LOGS = 50, MOST_FILES = 20;
export const LONGEST_MESSAGE = 1_000;

/** Round LM-C373: the logs here that hold only some cases of another one: their files say so too when they are saved again. */
const PARTS_KEY = "minera.partsOf", MOST_PARTS = 50;
const partsKept = (): { part: string; of: PartOf }[] => { try { const value = JSON.parse(readStored(PARTS_KEY) ?? "[]") as unknown; return (Array.isArray(value) ? value : []).flatMap((item: { part?: unknown; of?: unknown } | null) => { const of = readPartOf(item?.of); return typeof item?.part === "string" && of ? [{ part: item.part, of }] : []; }); } catch { return []; } };
export const partOf = (log: string): PartOf | undefined => partsKept().find(({ part }) => part === log)?.of;
export const keepPartOf = (log: string, of: PartOf): void => { writeStored(PARTS_KEY, JSON.stringify([{ part: log, of }, ...partsKept().filter(({ part }) => part !== log)].slice(0, MOST_PARTS))); };

/** What the reader calls themselves in the files they save, "" for no name given. */
export const myName = (): string => (readStored(NAME_KEY) ?? "").slice(0, LONGEST_NAME);
export function keepMyName(name: string): void { const own = name.trim().slice(0, LONGEST_NAME); if (own) writeStored(NAME_KEY, own); else removeStored(NAME_KEY); }

/** A saved analysis: when it was written, and whether in this browser. */
export interface SavedFile { id: string; at: number; }
interface KnownFile extends SavedFile { own?: true; }
const isFile = (value: unknown): value is KnownFile => typeof value === "object" && value !== null && typeof (value as SavedFile).id === "string" && typeof (value as SavedFile).at === "number";
export const readSavedFiles = (value: unknown): SavedFile[] => (Array.isArray(value) ? value : []).filter(isFile).slice(-MOST_FILES).map(({ id, at }) => ({ id, at }));

function knownFiles(): { log: string; files: readonly KnownFile[] }[] {
  try {
    const value = JSON.parse(readStored(FILES_KEY) ?? "[]") as unknown;
    return (Array.isArray(value) ? value : []).filter((item): item is { log: string; files: unknown[] } => typeof item?.log === "string" && Array.isArray(item.files)).map(({ log, files }) => ({ log, files: files.filter(isFile) }));
  } catch { return []; }
}
const filesOf = (log: string): readonly KnownFile[] => knownFiles().find((known) => known.log === log)?.files ?? [];
function keepFiles(log: string, files: readonly KnownFile[]): void {
  const all = new Map(filesOf(log).map((file) => [file.id, file]));
  for (const file of files) all.set(file.id, { ...file, ...(all.get(file.id)?.own ? { own: true as const } : {}) });
  const next = [...all.values()].sort((a, b) => a.at - b.at).slice(-MOST_FILES);
  writeStored(FILES_KEY, JSON.stringify([{ log, files: next }, ...knownFiles().filter((known) => known.log !== log)].slice(0, MOST_LOGS)));
}
/** The files an analysis of `log` saved now comes from, itself the last. */
export function savedNow(log: string, at = Date.now(), id: string = crypto.randomUUID()): SavedFile[] {
  keepFiles(log, [{ id, at, own: true }]);
  return filesOf(log).map(({ id: own, at: when }) => ({ id: own, at: when }));
}
/** With the log itself, where that is not to be kept any longer. */
export const forgetFiles = (log: string): void => { writeStored(FILES_KEY, JSON.stringify(knownFiles().filter((known) => known.log !== log))); if (snapshot()?.log === log) tellHanded(null); };
/** Keeps that the log here has all a file says from now on. */
export const keepOpenedFile = (log: string, lineage: readonly SavedFile[]): void => { if (lineage.length) keepFiles(log, lineage); };
/** Whether a file was saved in this browser, and the time of the latest one saved here that it goes back to (null: it never saw what is here). */
export function seenHere(log: string, lineage: readonly SavedFile[]): { own: boolean; until: number | null } {
  const own = new Set(filesOf(log).filter((file) => file.own).map(({ id }) => id)), seen = lineage.filter(({ id }) => own.has(id));
  return { own: lineage.length > 0 && own.has(lineage[lineage.length - 1].id), until: seen.length ? Math.max(...seen.map(({ at }) => at)) : null };
}

export interface HandedNotes extends MarkedNotes { /** The cases with a note that is new here, or says something else now. */ taken: readonly string[]; /** Those where both had written: both stay. */ both: readonly string[]; }

/** The notes here with those of a file `by` saved. */
export function withHandedNotes(here: MarkedNotes, file: MarkedNotes, { own, until, by, me, now = Date.now() }: { own: boolean; until: number | null; by: string; me: string; now?: number }): HandedNotes {
  const notes = new Map(here.notes), marks = new Map(here.marks), taken: string[] = [], both: string[] = [];
  const author = (mark: NoteMark | undefined): string | undefined => mark?.by !== undefined ? mark.by && mark.by === me ? undefined : mark.by : own || by && by === me ? undefined : by;
  for (const [id, theirs] of file.notes) {
    const mine = here.notes.get(id), at = file.marks.get(id)?.at, who = author(file.marks.get(id)), mark = here.marks.get(id);
    const take = (text: string) => { notes.set(id, text); marks.set(id, { ...(at !== undefined ? { at } : {}), ...(who !== undefined ? { by: who } : {}) }); if (who !== undefined) taken.push(id); };
    const old = until !== null && at !== undefined && at <= until;
    if (mine === undefined) {
      // A note of the reader's own, taken away since the file went out, does not come back with it; opening one's own file brings them back.
      if (own || !old || who !== undefined || !here.notes.size) take(theirs);
    } else if (mine === theirs) continue;
    else if (until !== null && mark?.at !== undefined && mark.at <= until) take(theirs);
    // A later word of whoever wrote the one here.
    else if (mark?.by !== undefined && mark.by === who && who && at !== undefined && at >= (mark.at ?? 0)) take(theirs);
    else if (old || mine.includes(theirs)) continue;
    else if (theirs.includes(mine)) take(theirs);
    else {
      notes.set(id, `${mine}\n${who || (who === undefined ? "Earlier" : "The other note")}: ${theirs}`.slice(0, LONGEST_NOTE));
      marks.set(id, { at: now });
      both.push(id);
    }
  }
  return { notes, marks, taken, both };
}

/** What was set up here on the log and gave way to a file's, to go back to. */
export type GaveWay = Partial<Pick<AnalysisSetup, "targets" | "rules" | "tables" | "remedies" | "phases" | "ends" | "systems">> & { report?: ReportWords };
const setting = (value: unknown): boolean => Array.isArray(value) ? value.length > 0 : typeof value === "object" && value !== null && Object.keys(value).length > 0;
const PARTS = ["targets", "rules", "tables", "remedies", "phases", "ends", "systems"] as const;
/** Only what the file has something else for: what it says nothing of stays as it is here. */
export function gaveWay(here: GaveWay, file: Pick<AnalysisSetup, "targets" | "rules" | "tables" | "remedies" | "phases" | "ends" | "systems" | "report">): GaveWay | null {
  const lost: GaveWay = {};
  // Round LM-C377: how things stood when a change was proposed is no other change.
  const written = (from: Pick<GaveWay, typeof PARTS[number]>, part: typeof PARTS[number]) => JSON.stringify(part === "remedies" ? withoutWas(from.remedies ?? []) : from[part]);
  for (const part of PARTS) if (setting(here[part]) && setting(file[part]) && written(here, part) !== written(file, part)) Object.assign(lost, { [part]: here[part] });
  const own = here.report;
  if (own && file.report && (own.title?.trim() && own.title !== file.report.title || own.notes.trim() && own.notes !== file.report.notes)) lost.report = own;
  return Object.keys(lost).length ? lost : null;
}
const targetsInLine = (targets: readonly TargetSetting[]) => targets.map((target) => caseTarget(target, null)).filter((target) => target !== null).map(targetInLine);
/** In words, after "your": "target “within 5 days”, 3 rules and the words of the report". */
export function gaveWayWords({ targets, rules, tables, remedies, phases, ends, systems, report }: GaveWay): string {
  const held = targets ? targetsInLine(targets) : [], words: string[] = [];
  if (targets) words.push(held.length ? `${held.length === 1 ? "target" : "targets"} (${held.join(", ")})` : "targets");
  if (rules) words.push(rules.length === 1 ? `rule (${ruleWords(rules[0])})` : `${rules.length} rules`);
  if (tables) words.push(tables.length === 1 ? "table in the report" : `${tables.length} tables in the report`);
  if (remedies) words.push(remedies.length === 1 ? "change under “What would help”" : `${remedies.length} changes under “What would help”`);
  if (phases) words.push("phases");
  if (ends) words.push("marks of which steps end a case");
  if (systems) words.push("marks of who is a system");
  if (report) words.push("title and notes of the report");
  return words.length < 2 ? words.join("") : `${words.slice(0, -1).join(", ")} and ${words[words.length - 1]}`;
}

/** What is told of the saved analysis that is open, until it is closed. */
export interface Handed { log: string; own: boolean; at: number | null; by: string; message: string; taken: readonly string[]; both: readonly string[]; lost: GaveWay | null; /** Round LM-C373: the cases settled in it that were open here, and how many it gives to somebody. */ settled?: readonly string[]; given?: number; /** The log it holds only some cases of, and whether its notes were taken into that one, as this browser has it (then `log` is the whole). */ part?: { log: string; cases: number; of: number; back?: true }; /** Whether there were notes here before. */ had: boolean; /** The files of the same log opened with it. */ with?: readonly HandedFile[]; }
interface HandedFile { by: string; at: number | null; message: string; }
const readWith = (value: unknown): HandedFile[] => (Array.isArray(value) ? value as Partial<HandedFile>[] : []).filter((file) => typeof file?.by === "string").map(({ by, at, message }) => ({ by: by!, at: typeof at === "number" ? at : null, message: typeof message === "string" ? message : "" }));
const readPart = (value: unknown): Handed["part"] => { const { log, cases, of, back } = (typeof value === "object" && value !== null ? value : {}) as Partial<NonNullable<Handed["part"]>>; return typeof log === "string" && typeof cases === "number" && typeof of === "number" ? { log, cases, of, ...(back ? { back: true as const } : {}) } : undefined; };
/** Nothing to tell of one's own file that changed nothing. */
export const worthTelling = ({ own, by, at, message, taken, both, lost, settled, given, part, with: others }: Handed): boolean => (others?.length ?? 0) > 0 || (settled?.length ?? 0) > 0 || (given ?? 0) > 0 || part !== undefined || taken.length > 0 || both.length > 0 || lost !== null || !own && (by !== "" || at !== null || message !== "");

const texts = (value: unknown): string[] => Array.isArray(value) ? value.filter((item): item is string => typeof item === "string") : [];
let current: Handed | null | undefined;
const listeners = new Set<() => void>();
const subscribe = (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; };
function snapshot(): Handed | null {
  if (current !== undefined) return current;
  try {
    const value = JSON.parse(readStored(HANDED_KEY) ?? "null") as Partial<Handed> | null;
    current = value && typeof value.log === "string" ? { log: value.log, own: value.own === true, at: typeof value.at === "number" ? value.at : null, by: typeof value.by === "string" ? value.by : "", message: typeof value.message === "string" ? value.message : "", taken: texts(value.taken), both: texts(value.both), lost: typeof value.lost === "object" ? value.lost ?? null : null, had: value.had === true, ...(texts(value.settled).length ? { settled: texts(value.settled) } : {}), ...(typeof value.given === "number" ? { given: value.given } : {}), ...(readPart(value.part) ? { part: readPart(value.part) } : {}), ...(readWith(value.with).length ? { with: readWith(value.with) } : {}) } : null;
  } catch { current = null; }
  return current;
}
/** Kept over a reload: the message of whoever sent the file is nowhere else. */
export function tellHanded(handed: Handed | null): void {
  current = handed && worthTelling(handed) ? handed : null;
  if (current) writeStored(HANDED_KEY, JSON.stringify(current)); else removeStored(HANDED_KEY);
  for (const listener of listeners) listener();
}
export function useHanded(log: string | null): Handed | null {
  const handed = useSyncExternalStore(subscribe, snapshot, snapshot);
  return handed && handed.log === log ? handed : null;
}
/** Forgets what was read so far (tests start each case from storage). */
export function resetHanded(): void { current = undefined; }
