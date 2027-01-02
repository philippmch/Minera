// Round LM-C73: an analysis as one file. What was set up on a log (its columns, filters, renames, targets, working
// hours, what is compared, the report's title and notes, the view shown) lived in the browser that set it up: a
// colleague got the log and a list of things to click. "Save analysis" writes the log and all of it into one .zip,
// and opening that file anywhere shows the log as it was left. The log inside is the file as it was opened, so any
// zip tool gets it out again.
import { noteEntries, readCaseNotes, readNoteMarks, type CaseNotes, type NoteMarks } from "./case-notes";
import { readReview, reviewEntries, type CaseReviews } from "./case-review";
import { readPartOf, type PartOf } from "./part-analysis";
import type { CsvOptions, FilterOptions, MineOptions, MinerOptions } from "./api";
import { LOGS, type CompareChoice } from "./case-groups";
import { readRules, type CaseRule } from "./case-rules";
import { readPhases, type Phase } from "./phases";
import { readTargets, type TargetSetting } from "./case-target";
import type { TableSpec } from "./cross-table";
import { readTables } from "./own-tables";
import { readRemedies, type Remedy } from "./remedies";
import { readChosen, type ChosenColumns } from "./log-setups";
import { restorableRoute, storableOptions, type LastLog } from "./last-log";
import { readKeptZones } from "./csv-row-zones";
import { fileWithPick, type FilePick } from "./opened-log-file";
import type { ReportWords } from "./report-words";
import { bytesOfFile } from "./pack";
import { zipBlob } from "./sheet-export";
import { readEndMarks } from "./end-marks";
import { readSavedFiles, type SavedFile } from "./handover";
import { readHeld, type HeldBeside } from "./held-beside";
import { readSystemMarks, type SystemMarks } from "./system-work";
import { readCalendar, type KeptCalendar, type WorkingSetting } from "./working-hours";
import { ANALYSIS_ENTRY, archiveEntries, extractEntry } from "./zip-archive";

/** The file in the archive that says how the log was set up. */
export { ANALYSIS_ENTRY };
/** Where the archive keeps the file as it was before it was read together. */
const BEFORE = "before/", TABLE = "table/";
const VERSION = 1;
/** Far more than a setup takes; a list of case ids is the longest thing in one. */
const LARGEST_SETUP = 32 << 20;

export interface AnalysisSetup {
  xesActivityAttribute?: string;
  xesOptions?: CsvOptions;
  miningOptions?: MineOptions;
  filters: (FilterOptions & MinerOptions) | null;
  route: string | null;
  /** The log's name in the app, which targets and the report's words are kept by. */
  dataset: string;
  targets: readonly TargetSetting[];
  /** Round LM-C109: the rules cases should keep. */
  rules?: readonly CaseRule[];
  /** Round LM-C230: the tables of one's own in the report. */
  tables?: readonly TableSpec[];
  /** Round LM-C376: what the reader would change about the process. */
  remedies?: readonly Remedy[];
  /** Round LM-C236: the phases its steps were put into. */
  phases?: readonly Phase[];
  /** Round LM-C112: which resources were marked as systems, or as none. */
  systems?: SystemMarks;
  /** Round LM-C118: the steps marked as an end of the process. */
  ends?: readonly string[];
  /** Round LM-C371: the notes on its cases, [case, note] each. */
  notes?: CaseNotes;
  /** Round LM-C372: when each was written, and by whom. */
  noteMarks?: NoteMarks;
  /** Round LM-C373: whom its cases were given to and which are settled; and the log it holds only some cases of. */
  review?: CaseReviews;
  partOf?: PartOf;
  /** Round LM-C372: who saved it, what they say to whoever opens it, when, and the files it goes back to (itself the last). */
  by?: string;
  message?: string;
  savedAt?: number;
  lineage?: readonly SavedFile[];
  /** Round LM-C372: the log's steps, by which its next export is told before the log itself was open here. */
  steps?: readonly string[];
  workingHours: WorkingSetting | null;
  /** Round LM-C128: the hours the log is worked in and its days off, which a filtered log cannot tell. */
  calendar?: KeptCalendar;
  compare: CompareChoice | null;
  report: ReportWords | null;
  /** Round QY: which of its cases are unusual beside the export before it, where that was asked. */
  unusual?: HeldBeside | null;
  /** Round LM-C75: the sheet, table or list of the file that was open. */
  pick?: FilePick;
  /** Round LM-C75: how the log was put together, in words ("This log was put together from 4 tables…"). */
  made?: string[];
  /** Round LM-C81: the file as it was before its steps, rows or ids were read together, to go back to. */
  apart?: LastLog["apart"];
  /** Round LM-C93: the table the log was made of when its columns were chosen, to choose them again. */
  table?: LastLog["table"];
  /** Round LM-C161: how the times beside a column of time zones were read. */
  zones?: LastLog["zones"];
  /** Round LM-C76: the names of the log's columns as picked, and those chosen by hand: the next export opens like it. */
  columns?: readonly string[];
  chosen?: ChosenColumns;
}

export interface Analysis extends AnalysisSetup { file: File; }

/** "orders - analysis.zip". */
export const analysisFileName = (base: string): string => `${base} - analysis.zip`;

export async function analysisBlob(analysis: Analysis, now = new Date()): Promise<Blob> {
  const { file, xesOptions, miningOptions, filters, compare, apart, table, notes, noteMarks, review, savedAt: _before, ...rest } = analysis;
  // The file before it was read together lies in a folder of its own: the two often have one name.
  const before = apart && { ...apart, file: `${BEFORE}${apart.file.name}` };
  const from = table && { ...table, file: `${TABLE}${table.file.name}` };
  const setup = {
    minera: "analysis", version: VERSION, saved: now.toISOString(), log: file.name, ...rest,
    xesOptions: storableOptions(xesOptions), miningOptions: storableOptions(miningOptions), filters: storableOptions(filters ?? undefined) ?? null,
    // Another log beside this one is not in the file.
    compare: compare?.by === LOGS ? null : compare,
    ...(before ? { apart: before } : {}), ...(from ? { table: from } : {}), ...(notes?.size ? { notes: noteEntries({ notes, marks: noteMarks ?? new Map() }) } : {}), ...(review?.size ? { review: reviewEntries(review) } : {}),
  };
  // A log beside a setup of the same name would be one entry over the other.
  const name = file.name === ANALYSIS_ENTRY ? `log-${file.name}` : file.name;
  return zipBlob([{ name: ANALYSIS_ENTRY, data: [JSON.stringify({ ...setup, log: name }, null, 1)] }, { name, data: bytesOfFile(file) },
    ...(before ? [{ name: before.file, data: bytesOfFile(apart.file) }] : []),
    ...(from ? [{ name: from.file, data: bytesOfFile(table.file) }] : [])]);
}

type Plain = Record<string, unknown>;
const isPlain = (value: unknown): value is Plain => typeof value === "object" && value !== null && !Array.isArray(value);
const text = (value: unknown): string | undefined => typeof value === "string" ? value : undefined;

function readCompare(value: unknown): CompareChoice | null {
  if (!isPlain(value) || typeof value.by !== "string" || value.by === LOGS || typeof value.b !== "string") return null;
  return { by: value.by as CompareChoice["by"], a: text(value.a) ?? null, b: value.b, since: text(value.since) ?? null };
}

/** The setup a file's text holds; an error in words when it is none, or a newer version's. */
export function readAnalysisSetup(json: string): (Omit<AnalysisSetup, "apart" | "table"> & { log: string; before?: { path: string; text: string; back?: string; pause?: number; pick?: FilePick }; from?: { path: string; chosen: ChosenColumns } }) | { error: string } {
  let value: unknown;
  try { value = JSON.parse(json); } catch { value = null; }
  if (!isPlain(value) || value.minera !== "analysis" || typeof value.log !== "string") return { error: "its setup cannot be read. Extract the log from it and open that file." };
  if (typeof value.version !== "number" || value.version > VERSION) return { error: "it was saved by a newer version of Minera. Update Minera, or extract the log from it and open that file." };
  const options = <T>(entry: unknown) => isPlain(entry) && Object.keys(entry).length ? entry as T : undefined;
  const hours = isPlain(value.workingHours) && typeof value.workingHours.text === "string" ? { on: value.workingHours.on === true, text: value.workingHours.text, ...(value.workingHours.everyDay === true ? { everyDay: true } : {}) } : null, calendar = readCalendar(value.calendar);
  const words = isPlain(value.report) ? { title: text(value.report.title) ?? null, notes: text(value.report.notes) ?? "", ...(text(value.report.caseName) !== undefined ? { caseName: text(value.report.caseName)! } : {}) } : null;
  const readPick = (entry: unknown): FilePick | undefined => {
    if (!isPlain(entry)) return undefined;
    const sheet = text(entry.sheet), list = text(entry.list), encoding = text(entry.encoding);
    const pick: FilePick = { ...(sheet !== undefined ? { sheet } : list !== undefined ? { list } : {}), ...(encoding !== undefined ? { encoding } : {}) };
    return Object.keys(pick).length ? pick : undefined;
  };
  const pick = readPick(value.pick), apart = isPlain(value.apart) ? value.apart : {}, path = text(apart.file), said = text(apart.text), back = text(apart.back), partPick = readPick(apart.pick);
  const made = Array.isArray(value.made) ? value.made.filter((note): note is string => typeof note === "string") : [];
  const columns = Array.isArray(value.columns) ? value.columns.filter((name): name is string => typeof name === "string") : [], chosen = readChosen(value.chosen);
  const zones = readKeptZones(value.zones), savedAt = Date.parse(text(value.saved) ?? ""), by = text(value.by)?.trim(), message = text(value.message)?.trim(), lineage = readSavedFiles(value.lineage), steps = Array.isArray(value.steps) ? value.steps.filter((name): name is string => typeof name === "string") : [];
  const review = readReview(value.review), partOf = readPartOf(value.partOf), table = isPlain(value.table) ? value.table : {}, tablePath = text(table.file), tableChosen = readChosen(table.chosen);
  return {
    ...(tablePath?.startsWith(TABLE) && tableChosen ? { from: { path: tablePath, chosen: tableChosen } } : {}),
    ...(columns.length ? { columns, ...(chosen ? { chosen } : {}) } : {}),
    ...(review.size ? { review } : {}), ...(partOf ? { partOf } : {}), ...(calendar ? { calendar } : {}), ...(by ? { by } : {}), ...(message ? { message } : {}), ...(Number.isNaN(savedAt) ? {} : { savedAt }), ...(lineage.length ? { lineage } : {}), ...(steps.length ? { steps } : {}),
    ...(pick ? { pick } : {}), ...(made.length ? { made } : {}), ...(zones ? { zones } : {}),
    ...(path?.startsWith(BEFORE) && said !== undefined ? { before: { path, text: said, ...(back !== undefined ? { back } : {}), ...(typeof apart.pause === "number" && apart.pause >= 0 ? { pause: apart.pause } : {}), ...(partPick ? { pick: partPick } : {}) } } : {}),
    log: value.log, dataset: text(value.dataset) ?? value.log, xesActivityAttribute: text(value.xesActivityAttribute),
    xesOptions: options<CsvOptions>(value.xesOptions), miningOptions: options<MineOptions>(value.miningOptions), filters: options<FilterOptions & MinerOptions>(value.filters) ?? null,
    route: restorableRoute(text(value.route)), targets: readTargets(value.targets), rules: readRules(value.rules), tables: readTables(value.tables), remedies: readRemedies(value.remedies), phases: readPhases(value.phases), systems: readSystemMarks(value.systems), ends: readEndMarks(value.ends), notes: readCaseNotes(value.notes), noteMarks: readNoteMarks(value.notes), workingHours: hours, compare: readCompare(value.compare), report: words, unusual: readHeld(value.unusual),
  };
}

/** The analysis in an archive, or null when it is an ordinary one. */
export async function readAnalysisFile(archive: File, signal?: AbortSignal): Promise<Analysis | null> {
  const entries = await archiveEntries(archive), setupEntry = entries.find((entry) => entry.path === ANALYSIS_ENTRY);
  if (!setupEntry) return null;
  if (setupEntry.size > LARGEST_SETUP) throw new Error("its setup cannot be read. Extract the log from it and open that file.");
  const setup = readAnalysisSetup(await (await extractEntry(archive, setupEntry, signal)).text());
  if ("error" in setup) throw new Error(setup.error);
  const { log, before, from, ...rest } = setup, source = from && entries.find((item) => item.path === from.path), earlier = before && entries.find((item) => item.path === before.path), entry = entries.find((item) => item.path === log);
  if (!entry) throw new Error(`the log “${log}” is not in it any more.`);
  const apart = before && earlier ? { file: await extractEntry(archive, earlier, signal), text: before.text, ...(before.back !== undefined ? { back: before.back } : {}), ...(before.pause !== undefined ? { pause: before.pause } : {}), ...(before.pick ? { pick: before.pick } : {}) } : undefined;
  return { ...rest, ...(apart ? { apart } : {}), ...(from && source ? { table: { file: await extractEntry(archive, source, signal), chosen: from.chosen } } : {}), file: await extractEntry(archive, entry, signal) };
}

/** Round LM-C372: the saved analyses among files picked together, the latest saved last, and the other files. */
export async function analysesAmong(files: readonly File[], signal?: AbortSignal): Promise<{ analyses: Analysis[]; others: File[] }> {
  const analyses: Analysis[] = [], others: File[] = [];
  for (const file of files) { const analysis = /\.zip$/i.test(file.name) ? await readAnalysisFile(file, signal) : null; if (analysis) analyses.push(analysis); else others.push(file); }
  return { analyses: analyses.sort((a, b) => (a.savedAt ?? 0) - (b.savedAt ?? 0)), others };
}
/** Whether two analyses are of one file. */
export const sameLog = (a: Analysis, b: Analysis): boolean => a.dataset === b.dataset && a.file.size === b.file.size;
/** Round LM-C372: the log of an analysis alone, at the part of it that was open: where it is one of several files, or set beside another log. */
export const analysisLogFile = ({ file, pick }: Analysis): File => fileWithPick(file, pick);

/** The analysis as a log opened before, `id` naming the copy the browser keeps. */
export const analysisLog = (analysis: Analysis, id: string, now = Date.now()): LastLog => ({
  id, file: analysis.file, savedAt: now, filters: analysis.filters, route: analysis.route,
  ...(analysis.xesActivityAttribute !== undefined ? { xesActivityAttribute: analysis.xesActivityAttribute } : {}),
  ...(analysis.pick ? { pick: analysis.pick } : {}), ...(analysis.apart ? { apart: analysis.apart } : {}), ...(analysis.table ? { table: analysis.table } : {}), ...(analysis.made ? { made: analysis.made } : {}), ...(analysis.zones ? { zones: analysis.zones } : {}),
  ...(analysis.xesOptions ? { xesOptions: analysis.xesOptions } : {}), ...(analysis.miningOptions ? { miningOptions: analysis.miningOptions } : {}),
});
