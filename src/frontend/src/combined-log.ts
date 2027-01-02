// Round LM-C9: several exports of one log opened together. Real systems export
// a month (or a plant, or a region) at a time; the files are read in name
// order and opened as one log: tables (CSV, TSV, Excel, Parquet, gzip CSV) row
// under row behind one header, XES logs trace by trace. A row that two files
// both hold (exports whose periods overlap) is kept once, and an XES case that
// runs across files becomes one case.
import { saysWhatRowsAre } from "./code-lists";
import { csvHeaderLine, csvHeaderNames, csvRecords, delimiterForHeader, csvDataRows, suggestCsvColumns } from "./app-logic";
import { withNumberedColumns } from "./csv-headerless";
import { fileOfDatev } from "./csv-datev";
import { withoutPreamble } from "./csv-preamble";
import { closingOf, markClosing, withoutClosing } from "./csv-closing";
import { guessCsvRoles, surelyStep } from "./csv-column-guess";
import { sampledXesFile } from "./log-sample";
import { LOOKUP_LIMIT, headedTable, joinedTableFile, markOwnColumns, namesTheKey, lookupInfo, lookupModeOf, lookupNoticeText, lookupOpen, planLookups, readTable, tableSample, type LookupInfo, type LookupOpen, type LookupPlan, type ParsedTable } from "./lookup-join";
import { fileWithNumberedSteps, keepNumberedSteps } from "./csv-numbered-steps";
import { fileWithStepsDown, keepStepsAcross } from "./csv-across";
import { fileWithFilledDown, filledDownColumns, keepFilledDown } from "./csv-filled-down";
import { keepText } from "./file-text";
import { gunzipFile, markUtf8, openableLogFile } from "./opened-log-file";
import { isHl7Name } from "./hl7-log";
import { isMailName, joinedMails } from "./message-lines";
import { isJsonPartName, joinedJsonParts, pathOf } from "./json-parts";
import { nameJsonSource } from "./json-table";
import { fileCaseName, fileCasesText, fileColumnName, markFileCases, ownParts, tablesByFile } from "./csv-file-cases";
import { keepSheetLayout, markSheetLayout, periodName, sheetLayoutText, stepTab, tabColumn } from "./sheet-layout";
import { rowHash, RowHashes } from "./row-hash";
import { rowsJob } from "./row-marks";
import { eachPieceBy } from "./table-work";
import { withElements } from "./xes-text";
import { xmlEscape, xmlUnescape } from "./xes-starts";
import { isProgramLogName, joinedProgramLogs } from "./program-log";
import { programLogSlices, programNoteOf, programTablesOf, programText, type ProgramNote } from "./program-logs";
import { inSlices } from "./slices";
import { callsOf } from "./table-calls";
import { isEventTable, ownStepColumn, stepTablesCsvSlices, stepTablesText, type StepTablesInfo } from "./step-tables";
import { archiveLogFiles, isBlankFile, isOpenMarker, isZipName } from "./zip-archive";
import { keepMended, mendedNote, mendedTable, noteMended, tableFaults } from "./csv-mended";
import { caseVersions, goesOn, versionsText, type ExportPart } from "./export-versions";
import { cell, partColumns, underOneHeader, unionTells, unionText, type UnionNote } from "./csv-union";

export interface CombinedLog {
  /** The files as given, in the order they were read (by name). */
  files: Array<{name: string; rows: number}>;
  /** Rows (CSV) or events (XES) held by an earlier file as well, kept once. */
  duplicates: number;
  /** XES: cases found in more than one file, joined into one. */
  joinedCases: number;
  /** Round LM-C153: cases that a later file has further on, read as that one has them. */
  versions?: number;
  /** Round LM-C154: some of them keep what only the earlier file had a column for. */
  filled?: boolean;
  kind: "table" | "xes" | "lines" | "messages" | "mails";
  /** Round LM-C29: the tables whose columns were added to the events by an id. */
  lookups?: LookupInfo;
  /** Round LM-C30: the event table's own files (one, or the parts of one export), to open without the added columns. */
  eventFiles?: File[];
  /** Round LM-C74: the tables each held a step or more of the cases (orders, deliveries, invoices), and which. */
  steps?: StepTablesInfo;
  /** Round LM-C87: columns not every file has. */
  union?: UnionNote;
  /** Round LM-C81: JSON files, counted in records. */
  records?: boolean;
  /** Round LM-C99: what is said where each file is a case. */
  fileCases?: string;
  /** Round LM-C81: files beside them that hold something else. */
  left?: string[];
  /** Round LM-C221: XES: the attribute that says which file a case or its events are from, and what the files are called there. */
  from?: {column: string; names: readonly string[]; events?: boolean};
  /** Round LM-C128: files with nothing in them. */
  empty?: string[];
  /** Round LM-C228: the files are the tables of a program known here. */
  program?: ProgramNote;
  /** Round LM-C229: the files given, where another process of the program's tables could be opened from them. */
  given?: readonly File[];
}

const combined = new WeakMap<File, CombinedLog>();
/** What a combined log was made of, for the Event log's note. */
export const combinedLogOf = (file: File | null | undefined): CombinedLog | undefined => file ? combined.get(file) : undefined;

const pending = new WeakMap<File, File[]>();
/**
 * A stand-in for several files to open as one (named like the log they make):
 * the open combines them before anything else, so a canceled or replaced open
 * never reads them all.
 */
export function combinedStandIn(files: readonly File[], mode?: LookupOpen): File {
  const ordered = orderedFiles(mode ? lookupOpen(files, mode) : files);
  const stand = new File([], combinedName(ordered), {type: ordered[0].type});
  pending.set(stand, ordered);
  return stand;
}
/** The files a stand-in holds, or undefined for an ordinary file. */
export const standInFiles = (file: File): File[] | undefined => pending.get(file);

/** Files in name order, numbers by their value ("log 2" before "log 10"). */
export function orderedFiles(files: readonly File[]): File[] {
  return [...files].sort((a, b) => a.name.localeCompare(b.name, undefined, {numeric: true, sensitivity: "base"}));
}

/** "orders_2024-01.csv" and two more make "orders_2024-01 and 2 more.csv" (".xes" for XES logs). */
export function combinedName(files: readonly File[]): string {
  const first = files[0].name;
  const xes = files.every(file => /\.(?:xes|mxml)(?:\.gz)?$/i.test(file.name));
  const base = first.replace(/\.(?:csv|tsv|txt)\.gz$|\.xes\.gz$|\.[^.]+$/i, "");
  // Round LM-C153: "claims_Q1 and 1 more.csv" with the third quarter is "claims_Q1 and 2 more.csv".
  const put = / and (\d+) more$/, others = files.reduce((sum, {name}) => sum + 1 + Number(put.exec(name.replace(/\.[^.]+$/, ""))?.[1] ?? 0), -1);
  return `${base.replace(put, "")} and ${others} more${xes ? ".xes" : /\.tsv(?:\.gz)?$/i.test(first) ? ".tsv" : ".csv"}`;
}

const isTable = (name: string) => /\.(?:csv|tsv|txt)$/i.test(name);
const isXes = (name: string) => /\.xes(?:\.gz)?$/i.test(name);

/** The names of a header line, read with its own delimiter. */
function headerNames(name: string, header: string, sample: string): string[] {
  return csvHeaderNames(header, delimiterForHeader(name, header, csvDataRows(sample, true)) ?? ",").map(field => field.trim());
}

function columnsDiffer(first: {name: string; names: string[]}, other: {name: string; names: string[]}): string {
  const missing = first.names.filter(name => !other.names.includes(name));
  const extra = other.names.filter(name => !first.names.includes(name));
  const parts = [missing.length ? `no ${missing.map(name => `"${name}"`).join(", ")}` : "", extra.length ? `also ${extra.map(name => `"${name}"`).join(", ")}` : ""].filter(Boolean);
  const what = parts.length ? `has ${parts.join(" and ")}` : "has the same columns in another order or with another separator";
  return `${other.name} ${what} where ${first.name} does not match. Files open together when they share one header (the same columns in the same order); open them one at a time otherwise.`;
}

/**
 * Round LM-C63: a table whose cases are written once above their events, with the case on each row. Done file by file:
 * "Sent, 4 March" under an order of one month's report and under another of the next were one row held twice.
 */
async function filledTable(file: File, signal?: AbortSignal): Promise<File> {
  if (!isTable(file.name)) return file;
  const sample = await file.slice(0, 1 << 16).text(), bookings = await fileOfDatev(file, sample);
  // Round LM-C234: each month's bookings of DATEV with the year its own first line says.
  if (bookings) return filledTable(bookings, signal);
  const preamble = withoutPreamble(file, sample, file.size > 1 << 16);
  // Round LM-C72: parts of an extract without column names (their first events differ) share numbered ones.
  // Round LM-C125: each month's report closes with its own sum.
  const table = preamble?.file ?? file, closed = await withoutClosing(table, preamble ? await table.slice(0, 1 << 16).text() : sample), rows = closed?.file ?? file;
  const numbered = preamble ? null : withNumberedColumns(rows, sample, file.size > 1 << 16);
  let headed = numbered ?? closed?.file ?? table, start = headed !== file ? await headed.slice(0, 1 << 16).text() : sample;
  // Round LM-C87: rows broken by a comma in a text, one more separator at each line's end: each file by itself.
  const faults = tableFaults(headed.name, start, headed.size > 1 << 16), mended = faults && await mendedTable(headed, faults, signal);
  if (mended) { headed = mended; start = await headed.slice(0, 1 << 16).text(); }
  // Round LM-C82: numbered steps too: a file whose cases had more of them has more columns than the others.
  const read = await fileWithNumberedSteps(headed, start, headed.size > 1 << 16) ?? await fileWithStepsDown(headed, start, headed.size > 1 << 16) ?? await fileWithFilledDown(headed, start, headed.size > 1 << 16);
  if (read && mended) keepMended(mended, read);
  const made = read ?? mended ?? numbered ?? rows;
  markClosing(made, [...closingOf(file), ...closed?.lines ?? []]);
  return made;
}

/** Round LM-C81: the JSON files among `files` whose records are of one kind, opened as one log; null where they are not. */
export async function jsonPartsLog(files: readonly File[], name: string, all: boolean, signal?: AbortSignal): Promise<File | null> {
  const parts = await joinedJsonParts(files, name, all, signal);
  if (!parts) return null;
  const log = await openableLogFile(parts.file, signal);
  if (!isTable(log.name)) return null;
  nameJsonSource(log, `the ${count(parts.used.length)} files`);
  if (parts.fileColumn !== undefined) markFileCases(log, parts.fileColumn);
  combined.set(log, {...(parts.fileColumn !== undefined ? {fileCases: fileCasesText(log)!} : {}), files: parts.used.map(({file, records}) => ({name: pathOf(file), rows: records})), duplicates: parts.duplicates, ...(parts.versions ? {versions: parts.versions} : {}), joinedCases: 0, kind: "table", records: true, ...(parts.left.length ? {left: parts.left.map(pathOf)} : {})});
  return log;
}

/**
 * The files opened as one log. Tables are each opened as they would be alone
 * (Excel and Parquet as CSV, any encoding as UTF-8, lines above the header
 * left out) and put under one header (csv-union.ts); XES logs keep the first file's
 * head (extensions, globals, classifiers) and gather every file's traces.
 */
export async function combinedLogFile(all: readonly File[], signal?: AbortSignal): Promise<File> {
  // Round LM-C127: a folder's workbooks picked together, one of them open in Excel.
  // Round LM-C128: nor does a month in which nothing was written keep the others from opening.
  const blank = await Promise.all(all.map(isBlankFile)), real = all.filter(({ name }, index) => !isOpenMarker(name) && !blank[index]), files = real.length ? real : all;
  if (files.length === 1 && all.length > 1) return files[0];
  const log = await joinedFiles(files, signal), info = combined.get(log), empty = files === real ? all.filter((_, index) => blank[index]) : [];
  if (info && empty.length) info.empty = empty.map(({ name }) => name);
  return log;
}

async function joinedFiles(files: readonly File[], signal?: AbortSignal): Promise<File> {
  const mode = lookupModeOf(files);
  // Round LM-C26: a zip among them (a zip a month) gives its log.
  const unpacked: File[] = [];
  for (const file of files) { if (isZipName(file.name)) unpacked.push(...await archiveLogFiles(file, signal)); else unpacked.push(file); }
  const ordered = orderedFiles(unpacked);
  // Round LM-C79: the parts of a program's log ("shop.log", "shop.log.1"): one text, whose cases run from part to part.
  if (ordered.every(file => isProgramLogName(file.name))) {
    const plain: File[] = [];
    for (const file of ordered) plain.push(/\.gz$/i.test(file.name) ? await gunzipFile(file, file.name.replace(/\.gz$/i, ""), "text/plain", signal) : file);
    const name = `${ordered[0].name.replace(/\.gz$/i, "")} and ${ordered.length - 1} more.log`, joined = await openableLogFile(await joinedProgramLogs(plain, name), signal);
    combined.set(joined, {files: ordered.map(file => ({name: file.name, rows: 0})), duplicates: 0, joinedCases: 0, kind: "lines"});
    return joined;
  }
  // Round LM-C80: HL7 messages, often a file each.
  if (ordered.every(file => isHl7Name(file.name))) {
    const joined = await openableLogFile(new File(ordered.flatMap(file => [file, "\r"]), `${ordered[0].name.replace(/\.hl7$/i, "")} and ${ordered.length - 1} more.hl7`, {type: "text/plain"}), signal);
    combined.set(joined, {files: ordered.map(file => ({name: file.name, rows: 0})), duplicates: 0, joinedCases: 0, kind: "messages"});
    return joined;
  }
  // Round LM-C122: mails saved one by one.
  if (ordered.every(file => isMailName(file.name))) {
    const joined = await openableLogFile(joinedMails(ordered, `${ordered[0].name.replace(/\.\w+$/, "")} and ${ordered.length - 1} more.mbox`), signal);
    combined.set(joined, {files: ordered.map(file => ({name: file.name, rows: 0})), duplicates: 0, joinedCases: 0, kind: "mails"});
    return joined;
  }
  // Round LM-C81: JSON in many files (an event, an hour, a page of an API each) is read record by record: their fields differ.
  if (ordered.every(file => isJsonPartName(file.name))) {
    const joined = await jsonPartsLog(ordered, combinedName(ordered).replace(/\.csv$/, ""), !mode, signal);
    if (joined) return joined;
  }
  const program = await programFiles(ordered, signal);
  if (program) return program;
  let opened: File[] = [];
  for (const file of ordered) {
    try { opened.push(await filledTable(await openableLogFile(file, signal), signal)); } catch (cause) {
      // Round LM-C369: "this PDF is a scan", of twelve of them: which one is said with it.
      if (!signal?.aborted && cause instanceof Error && /^this /.test(cause.message)) cause.message = `“${file.name}” cannot be read: ${cause.message}`;
      throw cause;
    }
    signal?.throwIfAborted();
  }
  const name = combinedName(ordered);
  if (mode && !opened.every(file => isTable(file.name))) return fallbackLog(mode, signal);
  if (opened.every(file => isTable(file.name))) {
    // Round LM-C29: tables with different columns: an event table and the tables that describe its cases.
    let heads = await headsOf(opened);
    // Round LM-C87: parts of one export whose columns, dates or amounts are not quite written the same are written alike first.
    const aligned = await underOneHeader(ordered, opened, signal);
    if (aligned) { opened = aligned.files; heads = await headsOf(opened); }
    const noted = (log: File) => {
      const info = combined.get(log);
      if (aligned && info && unionTells(aligned.note)) info.union = info.filled ? {...aligned.note, kept: true} : aligned.note;
      noteMended(opened.map(mendedNote), log);
      return log;
    };
    if (new Set(heads.map(head => head.header)).size > 1) return noted(await lookupTables(ordered, opened, heads, mode, signal));
    // Round LM-C99: a file a case, whatever the files are called.
    const cases = await tablesByFile(opened, ordered.map(file => file.name));
    signal?.throwIfAborted();
    // Gathered from a folder or archive under different names: what opens is as before (asked, or the largest).
    if (mode && !cases) return fallbackLog(mode, signal);
    // Round LM-C120: a file for each step ("received.csv", "packed.csv"), as a workbook has a sheet for each.
    const steps = cases ? null : ownParts(ordered.map(file => file.name)), byStep = steps && await tablesByFile(opened, steps, (names, files) => stepTab(names, files));
    signal?.throwIfAborted();
    const log = await combinedTables(ordered, (cases ?? byStep)?.files ?? opened, name, signal, !cases && !byStep), filled = opened.find(file => filledDownColumns(file).length > 0);
    if (filled) keepFilledDown(filled, log);
    for (const file of opened) { keepNumberedSteps(file, log); keepStepsAcross(file, log); }
    if (byStep) markSheetLayout(log, {beside: [], tabs: {column: byStep.column, names: steps!, files: true}});
    if (cases) { markFileCases(log, cases.column); combined.get(log)!.fileCases = fileCasesText(log)!; }
    return noted(log);
  }
  if (opened.every(file => isXes(file.name))) return combinedXes(ordered, opened, name, signal);
  const kinds = ordered.map((file, index) => `${file.name} (${isTable(opened[index].name) ? "a table" : isXes(opened[index].name) ? "an XES log" : "an object-centric or other log"})`);
  throw new Error(`these files cannot open as one log: ${kinds.join(", ")}. Several files open together when they are all tables (CSV, Excel, Parquet) or all XES logs.`);
}

/**
 * Round LM-C228: the tables of Redmine, Jira, osTicket and the like, each saved as a file: read by what they mean
 * (program-logs.ts). Null for any others.
 */
async function programFiles(given: readonly File[], signal?: AbortSignal): Promise<File | null> {
  const tables = given.filter(file => isTable(file.name));
  if (tables.length < 2) return null;
  const heads: Array<{name: string; columns: string[]; file: File}> = [];
  for (const file of tables) {
    const sample = await file.slice(0, 1 << 16).text(), header = csvHeaderLine(sample).replace(/\s+$/, "").replace(/^\uFEFF/, "");
    heads.push({name: file.name, columns: headerNames(file.name, header, sample), file});
  }
  const small = (names: string[] | null) => names && heads.reduce((sum, {name, file}) => sum + (names.includes(name) ? file.size : 0), 0) <= PROGRAM_BYTES ? names : null;
  // Round LM-C229: with the tables of the program's other processes, where all of them can be read.
  const names = small(programTablesOf(heads)) ?? small(programTablesOf(heads, true));
  if (!names) return null;
  const read = new Map<string, {records: string[]; delimiter: string}>();
  for (const {name, file} of heads) {
    if (!names.includes(name)) continue;
    const records = csvRecords(await file.text(), false, Number.POSITIVE_INFINITY);
    signal?.throwIfAborted();
    read.set(name, {records: records.slice(1), delimiter: delimiterForHeader(name, records[0], records.slice(1, 21)) ?? ","});
  }
  const rows = function* (name: string) { const table = read.get(name); for (const record of table?.records ?? []) yield csvHeaderNames(record, table!.delimiter); };
  const log = await inSlices(programLogSlices(heads.map(({name, columns}) => ({name, columns, count: read.get(name)?.records.length ?? 0, rows: () => rows(name)})), given.map(file => processPicks.get(file)).find(kind => kind !== undefined)), signal);
  if (!log) return null;
  const file = new File(log.parts, combinedName([...log.main, ...log.used.filter(name => !log.main.includes(name))].map(name => given.find(file => file.name === name)!)), {type: "text/csv"});
  combined.set(file, {files: log.used.map(name => ({name, rows: read.get(name)?.records.length ?? 0})), duplicates: 0, joinedCases: 0, kind: "table", program: programNoteOf(log), ...(log.also ? {given} : {}), ...(log.used.length < given.length ? {left: given.filter(({name}) => !log.used.includes(name)).map(({name}) => name)} : {})});
  return file;
}
const processPicks = new WeakMap<File, string>();
/** Round LM-C229: the same files to open with another process of the program they are from. */
export function processFiles(log: CombinedLog, kind: string): File {
  const [first, ...rest] = log.given!, copy = new File([first], first.name, {type: first.type, lastModified: first.lastModified});
  processPicks.set(copy, kind);
  return combinedStandIn([copy, ...rest]);
}
/** Files of one program's tables that are read whole in the browser. */
const PROGRAM_BYTES = 256 << 20;

async function headsOf(tables: readonly File[]): Promise<Array<{header: string; names: string[]}>> {
  const heads: Array<{header: string; names: string[]}> = [];
  for (const file of tables) {
    const sample = await (await headedTable(file)).slice(0, 1 << 16).text();
    const header = csvHeaderLine(sample).replace(/\s+$/, "");
    heads.push({header, names: headerNames(file.name, header, sample)});
  }
  return heads;
}

/** What files of one export are told apart by where their names say nothing of their rows: a part, a copy, a version. */
const PART_WORDS = /(?:^|[^\p{L}])(?:part|parts|teil|chunk|split|page|seite|file|datei|export|copy|kopie|download|batch|version|final|new|old|neu|alt|v|and|more)(?=$|[^\p{L}])/giu;

/** Round LM-C221: a number behind one of these is the place's own ("plant 1", "store_12"), not that of a part. */
const PLACE = /(?:^|[^\p{L}])(plant|site|store|shop|branch|office|clinic|hospital|ward|depot|warehouse|factory|location|region|area|district|zone|station|line|terminal|team|unit|department|dept|werk|standort|filiale|niederlassung|lager|klinik|abteilung|linie|usine|magasin|agence|entrep[ôo]t|equipe|équipe|planta|tienda|sucursal|almac[ée]n|sede|stabilimento|negozio|magazzino|filial|vestiging|winkel|butik|zak[łl]ad|sklep|oddzia[łl])[\s_.#-]*(\d{1,4})(?=$|[^\p{L}\d])/iu;

/** What each file is called among the others, and whether the names tell places apart: "Lyon", "North", "Plant 2". */
function placesOf(given: readonly File[]): string[] | null {
  const numbered = given.map(({ name }) => PLACE.exec(fileCaseName(name))), kinds = new Set(numbered.map((found) => found?.[1].toLowerCase()));
  if (numbered.every(Boolean) && kinds.size === 1 && new Set(numbered.map((found) => found![2])).size === given.length && !given.some(({ name }) => periodName(fileCaseName(name))))
    return numbered.map((found) => `${found![1].charAt(0).toUpperCase()}${found![1].slice(1)} ${found![2]}`);
  const names = ownParts(given.map(({ name }) => name)), words = names.map((name) => name.replace(PART_WORDS, " ").replace(/[^\p{L}]+/gu, " ").trim().toLowerCase());
  // "events" and "events extra": the second is more of the first.
  return names.some(periodName) || words.some((word, at) => word.length < 2 || words.some((other, index) => index !== at && `${other} `.startsWith(`${word} `))) ? null : names;
}

/**
 * Round LM-C220: a file for each site, shop or team ("repairs_north.csv", "repairs_south.csv") says on none of its rows
 * where they are from. The column to say it in, as for the sheets of a workbook, and what each file is called there; null
 * for the parts of one export, a file a month, and files that hold rows of each other.
 */
function filesColumn(given: readonly File[], read: readonly ExportPart[]): { column: string; names: string[] } | null {
  if (given.length < 2) return null;
  const names = placesOf(given);
  if (!names) return null;
  const seen = new Set<number>();
  let again = 0, all = 0;
  for (const { rows } of read) { const own = rows.map((row) => rowHash(row.join("\u0001"))); for (const hash of own) { all++; if (seen.has(hash)) again++; } for (const hash of own) seen.add(hash); }
  if (again > all * 0.02) return null;
  const column = tabColumn(read[0].names, read.map(({ rows }, index) => ({ name: names[index], rows: rows.map((row) => [...row]) })));
  return column === null ? null : { column: column.startsWith("Sheet") ? fileColumnName(read[0].names) : column, names };
}

/** `whole`: each file holds cases of the process, not a case, or a step, of its own; `named`: its name may say more of them. */
async function combinedTables(given: readonly File[], opened: readonly File[], name: string, signal?: AbortSignal, whole = true, named = whole): Promise<File> {
  const parts: BlobPart[] = [], texts: string[] = [], seen = new RowHashes(), info: CombinedLog = {files: [], duplicates: 0, joinedCases: 0, kind: "table"};
  // Round LM-C87: a row of a file with more or fewer columns is the same row where the columns both have say so.
  const shared = new Map<number, number>();
  let first: {name: string; header: string; names: string[]} | null = null;
  const read: ExportPart[] = [];
  for (let index = 0; index < opened.length; index += 1) {
    let file = opened[index];
    let sample = await file.slice(0, 1 << 16).text();
    const preamble = withoutPreamble(file, sample, file.size > 1 << 16);
    if (preamble) { file = preamble.file; sample = await file.slice(0, 1 << 16).text(); }
    const header = csvHeaderLine(sample).replace(/\s+$/, "");
    const names = headerNames(given[index].name, header, sample);
    if (!first) first = {name: given[index].name, header, names};
    else if (header !== first.header) throw new Error(columnsDiffer(first, {name: given[index].name, names}));
    const rows = csvDataRows(sample, file.size > 1 << 16), delimiter = delimiterForHeader(given[index].name, header, rows) ?? ",";
    read.push({file, names, delimiter, rows: rows.map(row => csvHeaderNames(row, delimiter)), lacks: partColumns(opened[index])?.lacks});
  }
  // Round LM-C153: a case still open in one export comes again in the next, with its status and amounts of that day.
  const versions = whole ? await caseVersions(read, signal) : null;
  signal?.throwIfAborted();
  if (versions) info.versions = versions.cases;
  if (versions?.fill.some(rows => rows.size)) info.filled = true;
  const from = named && !versions ? filesColumn(given, read) : null, width = read[0].names.length;
  const put = (text: string) => { if (text) { parts.push(new Blob([text])); texts.push(text); } };
  put(`${from ? `${read[0].names.map(name => cell(name, read[0].delimiter)).join(read[0].delimiter)}${read[0].delimiter}${cell(from.column, read[0].delimiter)}` : first!.header}\n`);
  const all = read.reduce((sum, {file}) => sum + file.size, 0);
  for (let index = 0; index < opened.length; index += 1) {
    const {file, delimiter} = read[index], drop = versions?.drop[index], fill = versions?.fill[index];
    // Only rows an earlier file held are left out: a file's own repeated rows are its data.
    let rows = 0;
    const own: number[] = [], columns = partColumns(opened[index]), ownShared: number[] = [];
    // A row that ends early, or has separators to spare, still has its file under the file's name.
    const wide = (record: string) => {
      if (!record.includes('"')) { const cells = record.split(delimiter).length; if (cells === width) return record.replace(/\r$/, ""); }
      const values = csvHeaderNames(record, delimiter);
      return Array.from({length: Math.max(width, 1)}, (_, at) => cell(values[at] ?? "", delimiter)).join(delimiter);
    };
    await eachPieceBy(file, rowsJob, null, ({text, hashes}) => {
      signal?.throwIfAborted();
      // Nothing of the piece is left out or written anew: it goes on as it is.
      if (!columns && !from && !drop?.size && !fill?.size && !hashes.some(hash => seen.has(hash))) {
        rows += hashes.length;
        for (const hash of hashes) own.push(hash);
        put(text);
        return;
      }
      const kept: string[] = [];
      for (const [at, record] of csvRecords(text, false, Number.POSITIVE_INFINITY).entries()) {
        const row = rows++, hash = hashes[at];
        if (drop?.has(row)) continue;
        if (seen.has(hash)) { info.duplicates += 1; continue; }
        if (columns) {
          const values = csvHeaderNames(record, columns.delimiter), common = rowHash(columns.common.map(at => values[at] ?? "").join("\u0001")), set = shared.get(common);
          if (set !== undefined && set !== columns.set) { info.duplicates += 1; continue; }
          ownShared.push(common);
        }
        own.push(hash);
        const cells = fill?.get(row);
        if (from) { kept.push(`${wide(record)}${delimiter}${cell(from.names[index], delimiter)}`); continue; }
        if (!cells) { kept.push(record); continue; }
        // Round LM-C154: what only an earlier export says of the case, in a column this one no longer has.
        const values = csvHeaderNames(record, delimiter);
        for (const [at, text] of cells) { while (values.length <= at) values.push(""); values[at] = text; }
        kept.push(values.map(value => cell(value, delimiter)).join(delimiter));
      }
      if (kept.length) put(`${kept.join("\n")}\n`);
    }, all);
    // No file comes after the last one.
    if (index < opened.length - 1) for (const hash of own) seen.add(hash);
    for (const hash of ownShared) shared.set(hash, columns!.set);
    info.files.push({name: given[index].name, rows});
  }
  const result = markUtf8(new File(parts, name, {type: name.endsWith(".tsv") ? "text/tab-separated-values" : "text/csv"}));
  keepText(result, texts);
  combined.set(result, info);
  if (from) markSheetLayout(result, {beside: [], tabs: {column: from.column, names: from.names, files: true}});
  markClosing(result, opened.flatMap(closingOf));
  return result;
}

async function fallbackLog(mode: LookupOpen, signal?: AbortSignal): Promise<File> {
  const files = await mode.fallback();
  return files.length > 1 ? combinedLogFile(files, signal) : files[0];
}

const total = (files: readonly File[], group: readonly number[]) => group.reduce((sum, index) => sum + files[index].size, 0);

/**
 * Round LM-C29: tables of different columns opened together. The largest
 * table (with the files sharing its header: parts of one export) holds the
 * events; every other table adds its columns to the events whose id it holds
 * (`planLookups`). Picked together, a table that adds nothing is an error
 * that says why; gathered from a folder or archive (`mode`), it is left out,
 * and when none adds anything the fallback opens.
 */
async function lookupTables(given: readonly File[], opened: readonly File[], heads: ReadonlyArray<{header: string; names: string[]}>, mode: LookupOpen | undefined, signal?: AbortSignal): Promise<File> {
  const groups = new Map<string, number[]>();
  heads.forEach((head, index) => groups.set(head.header, [...groups.get(head.header) ?? [], index]));
  // The events: a table whose case column repeats (several rows a case) before one with a row per case, then the largest.
  const samples = new Map<number[], Awaited<ReturnType<typeof tableSample>>>();
  for (const group of groups.values()) samples.set(group, await tableSample(opened[group[0]].name, await headedTable(opened[group[0]])));
  const caseColumns = new Map([...groups.values()].map(group => {
    const {names, rows} = samples.get(group)!;
    return [group, guessCsvRoles(names, rows.slice(0, 200)).caseColumn] as const;
  }));
  const repeats = (group: number[]) => {
    const {names, rows} = samples.get(group)!, column = caseColumns.get(group), index = column ? names.indexOf(column) : -1;
    if (index < 0) return 0;
    const values = rows.map(row => row[index] ?? "").filter(Boolean);
    return new Set(values).size < values.length ? 1 : 0;
  };
  // Round LM-C30: then a table whose case column is named for another table's column (events.csv's "order_id" in
  // orders.csv) before one whose is not (a large orders.csv whose "customer_id" was guessed as its case column).
  const calls = callsOf(heads.map(({names}, index) => ({name: given[index].name, names})));
  const refers = (group: number[]) => {
    const column = caseColumns.get(group);
    return column && heads.some((head, index) => !group.includes(index) && head.names.some(name => namesTheKey(column, name, {name: given[index].name, called: calls[index]}))) ? 1 : 0;
  };
  // Round LM-C31: and a table no other table's case column names (the events) before one that is named so (orders.csv,
  // whose "order_id" events.csv's case column names, although its own "customer_id" repeats and names customers.csv).
  // Picked as events.csv, a larger orders.csv and customers.csv, the orders were tried as the events first and the
  // open failed ("events.csv could not be added to orders.csv").
  const named = (group: number[]) => [...groups.values()].some(other => other !== group && caseColumns.get(other) &&
    heads[group[0]].names.some(name => namesTheKey(caseColumns.get(other)!, name, {name: given[group[0]].name, called: calls[group[0]]}))) ? 1 : 0;
  // Round LM-C91: a table with neither times nor steps (the customers beside an order list, whose postal codes repeat like
  // a case) holds no events, whatever else is said of it.
  const eventful = (group: number[]) => {
    const {names, rows} = samples.get(group)!;
    return suggestCsvColumns(names).activityColumn || guessCsvRoles(names, rows.slice(0, 200)).timestampColumn ? 1 : 0;
  };
  // Round LM-C225: a table with a column of steps that change within its cases, whatever these are called.
  const told = new Map([...groups.values()].map(group => { const {names, rows} = samples.get(group)!; const step = suggestCsvColumns(names).activityColumn === undefined ? ownStepColumn(names, rows) : undefined;
    return [group, isEventTable(names, rows) || step !== undefined && !saysWhatRowsAre(given[group[0]].name, step, heads.filter((_, index) => !group.includes(index)).map(head => head.names))] as const; }));
  const historic = [...told.values()].some(Boolean);
  const rank = new Map([...groups.values()].map(group => [group, [eventful(group), historic && repeats(group) && told.get(group) ? 1 : 0, repeats(group), refers(group), -named(group)]]));
  const ranked = [...groups.values()].sort((a, b) => rank.get(b)!.map((value, at) => value - rank.get(a)![at]).find(Boolean) || total(opened, b) - total(opened, a));
  const read = new Map<number, ParsedTable | string>();
  // Round LM-C74: without an event log among them, tables that each hold a step (orders, deliveries, invoices).
  const stepped = async (alone = false): Promise<File | null> => {
    if (opened.some((file, index) => file.size > LOOKUP_LIMIT || typeof read.get(index) === "string")) return null;
    const tables: ParsedTable[] = [];
    for (const members of groups.values()) {
      const parts: ParsedTable[] = [];
      for (const index of members) {
        if (!read.has(index)) read.set(index, await readTable(given[index].name, opened[index], signal));
        signal?.throwIfAborted();
        const table = read.get(index)!;
        if (typeof table === "string") return null;
        parts.push(table);
      }
      tables.push(parts.length > 1 ? {name: eventsName(members), names: parts[0].names, rows: parts.flatMap(part => part.rows)} : parts[0]);
    }
    const made = await inSlices(stepTablesCsvSlices(tables, alone), signal);
    signal?.throwIfAborted();
    if (!made) return null;
    const file = markOwnColumns(new File(made.parts, combinedName([...given].sort((a, b) => Number(b.name === made.info.caseTable) - Number(a.name === made.info.caseTable))), {type: "text/csv"}), made.own);
    combined.set(file, {files: given.map((other, index) => ({name: other.name, rows: (read.get(index) as ParsedTable).rows.length})), duplicates: 0, joinedCases: 0, kind: "table", steps: made.info, ...(made.lookups ? {lookups: made.lookups} : {})});
    return file;
  };
  const eventsName = (group: readonly number[]) => group.length > 1 ? combinedName(group.map(index => given[index])) : given[group[0]].name;
  if (!historic) {
    const file = await stepped();
    if (file) return file;
    // Round LM-C225: orders with the days they were placed, paid and delivered on beside their articles and customers: the
    // dates are the steps, though an order has several articles. The orders opened as cases of one step, called by their status.
    const own = await stepped(true);
    if (own && (!mode || combined.get(own)!.lookups || combined.get(own)!.steps!.named)) return own;
  }
  let best: {group: number[]; plan: LookupPlan; delimiter: string; tables: ParsedTable[]} | null = null;
  // The largest table first; the next when the largest is the one that describes the other (a wide case table).
  for (const [attempt, group] of ranked.slice(0, 2).entries()) {
    // Round LM-C226: never a list without steps or times: a ticket's 2,200 changes were added to the six states of statuses.csv.
    if (attempt && !eventful(group) && eventful(ranked[0]) && total(opened, group) < total(opened, ranked[0])) break;
    const sample = samples.get(group)!;
    const tables: ParsedTable[] = [], unread: Array<{name: string; reason: string}> = [];
    for (let index = 0; index < opened.length; index += 1) {
      if (group.includes(index)) continue;
      // Round LM-C30: a table over 64 MB is read record by record (an ERP's order table beside a month of its events).
      // The second table is tried as the events with such a table only when the first added nothing (a large
      // order table whose customer column repeats like a case column): else it is the events, not added to them.
      const large = !attempt || !best?.plan.steps.length;
      if (typeof (read.get(index) ?? "") === "string") read.set(index, await readTable(given[index].name, opened[index], signal, large ? undefined : Math.max(LOOKUP_LIMIT, total(opened, group))));
      signal?.throwIfAborted();
      const table = read.get(index)!;
      if (typeof table === "string") unread.push({name: given[index].name, reason: table}); else tables.push(table);
    }
    const plan = planLookups(sample.names, sample.rows, tables, eventsName(group));
    plan.skipped.push(...unread);
    if (!best || plan.steps.length > best.plan.steps.length) best = {group, plan, delimiter: sample.delimiter, tables};
    if (plan.skipped.every(({calendar}) => calendar)) break;
  }
  const {group, delimiter, tables: beside} = best!;
  let {plan} = best!;
  // Round LM-C224: a table that has nothing to do with the events (public holidays, exchange rates) does not keep them from
  // opening: it is left out and said so. Not a second event log: which of the two is meant only its reader knows.
  const holdsLog = (members: number[]) => {
    const {names, rows} = samples.get(members)!, roles = guessCsvRoles(names, rows.slice(0, 200));
    return told.get(members)! || repeats(members) === 1 && !!roles.timestampColumn && !!roles.activityColumn && surelyStep(roles.activityColumn);
  };
  const kept = plan.skipped.filter(({calendar}) => !calendar);
  if (historic && kept.length) {
    const file = await stepped(), unused = file ? combined.get(file)!.steps!.skipped.map(({name}) => name) : [];
    // Round LM-C225: where the tables that keep the events from being put together give no steps either, those are the log.
    if (file && !(holdsLog(group) && kept.every(({name}) => unused.includes(name)))) return file;
  }
  const besides = kept.every(({name, part}) => !part && ![...groups.values()].some(other => other !== group && other.some(index => given[index].name === name) && holdsLog(other)));
  if (!mode && kept.length && !(besides && holdsLog(group))) {
    const skipped = kept[0], at = given.findIndex(file => file.name === skipped.name);
    if (skipped.part || at < 0) {
      // Parts of one export whose headers differ: named against the first file, as before.
      const other = heads.findIndex(head => head.header !== heads[0].header);
      throw new Error(columnsDiffer({name: given[0].name, names: heads[0].names}, {name: given[other].name, names: heads[other].names}));
    }
    throw new Error(`${skipped.name} could not be added to ${eventsName(group)}: it ${skipped.reason}. Files with different columns open together when one holds the events and each other one has a row per case, customer or other id the events carry (cases.csv beside events.csv); parts of one export need the same header.`);
  }
  if (mode && !plan.steps.length) return fallbackLog(mode, signal);
  const name = group.length > 1 ? eventsName(group) : opened[group[0]].name;
  const events = group.length > 1 ? await combinedTables(group.map(index => given[index]), group.map(index => opened[index]), name, signal) : await headedTable(opened[group[0]]);
  // Round LM-C224: the repairs of two sites, opened with the list of their customers, say where each is from as they do without it.
  const sites = sheetLayoutText(events) !== "";
  if (sites) { const {names, rows} = await tableSample(name, events), {skipped} = plan; plan = {...planLookups(names, rows, beside, eventsName(group)), skipped}; }
  const joined = await joinedTableFile(events, delimiter, plan, name, signal);
  keepSheetLayout(events, joined.file);
  const info: CombinedLog = combined.get(events) ?? {files: [{name: given[group[0]].name, rows: joined.rows}], duplicates: 0, joinedCases: 0, kind: "table"};
  info.lookups = lookupInfo(plan, eventsName(group), joined.rows, joined.matched);
  info.eventFiles = group.map(index => given[index]);
  const used = new Set(plan.steps.map(step => step.table.name));
  if (mode?.annotate) {
    info.lookups.skipped = [];
    mode.annotate(joined.file, given.filter((file, index) => !group.includes(index) && !used.has(file.name)));
  }
  combined.set(joined.file, info);
  return joined.file;
}

const EVENT_BLOCK = /<event[\s>][\s\S]*?<\/event>|<event\b[^>]*\/>/g;
const FIRST_EVENT = /<event[\s>/]/;

const EVENT_TIME = /<date\s[^>]*?key\s*=\s*["']time:timestamp["'][^>]*?>|<date\s[^>]*?value\s*=\s*["'][^"']*["'][^>]*?key\s*=\s*["']time:timestamp["'][^>]*?>/;
const DATE_VALUE = /value\s*=\s*(["'])([\s\S]*?)\1/;
const eventTime = (event: string): number => {
  const tag = EVENT_TIME.exec(event);
  const value = tag ? DATE_VALUE.exec(tag[0])?.[2] : undefined;
  return value === undefined ? Number.NaN : Date.parse(value);
};

/**
 * A trace with more events: in time order when every event has a readable
 * time (XES keeps events in file order, and a later file may hold a case's
 * earlier events), else after the ones it had.
 */
function joinedTrace(trace: string, added: readonly string[]): string {
  const first = trace.search(FIRST_EVENT), close = trace.lastIndexOf("</trace>");
  const held = trace.match(EVENT_BLOCK) ?? [];
  if (first < 0) return `${trace.slice(0, close)}${added.map(event => `${event}\n`).join("")}${trace.slice(close)}`;
  const lastEnd = (() => { const last = held[held.length - 1]; return trace.lastIndexOf(last) + last.length; })();
  const events = [...held, ...added].map((event, index) => ({event, index, time: eventTime(event)}));
  if (events.every(entry => Number.isFinite(entry.time))) events.sort((a, b) => a.time - b.time || a.index - b.index);
  return `${trace.slice(0, first)}${events.map(entry => entry.event).join("\n")}${trace.slice(lastEnd)}`;
}

const EVENT_NAME = /<string\s[^>]*?key\s*=\s*["']concept:name["'][^>]*?>/;
const nameOf = (tag: string | undefined) => tag ? DATE_VALUE.exec(tag)?.[2] ?? "" : "";
const spelled = (event: string) => event.replace(/\s+/g, " ");
const ATTRIBUTE = /<\w+\s[^>]*?key\s*=\s*(["'])([\s\S]*?)\1[^>]*?\/>/g;

/**
 * Round LM-C153: a trace's attributes as the file with its latest event has them ("status: Closed", not the "In progress"
 * of the month before), with those only the other one has.
 */
function latestHead(trace: string, latest: string, other: string): string {
  const headOf = (text: string) => { const first = text.search(FIRST_EVENT); return text.slice(0, first < 0 ? text.lastIndexOf("</trace>") : first); };
  const head = headOf(latest), before = headOf(other), nested = /<\/(?!trace)\w+>/;
  const has = new Set([...head.matchAll(ATTRIBUTE)].map(found => found[2]));
  const only = nested.test(before) ? [] : [...before.matchAll(ATTRIBUTE)].filter(found => !has.has(found[2])).map(found => found[0]);
  return `${head}${only.map(attribute => `${attribute}\n`).join("")}${trace.slice(headOf(trace).length)}`;
}

/** Round LM-C153: two files' traces of one case: the one that goes on from the other as it is, else the events of both. */
function oneTrace(earlier: string, block: string): {trace: string; alike: number; replaced: boolean} {
  const read = (trace: string) => (trace.match(EVENT_BLOCK) ?? []).map(event => ({text: spelled(event), event, name: nameOf(EVENT_NAME.exec(event)?.[0]), time: eventTime(event)}));
  const one = read(earlier), two = read(block), held = new Set(one.map(event => event.text));
  const added = two.filter(event => !held.has(event.text)), alike = two.length - added.length;
  const last = (events: typeof one) => events.reduce((latest, {time}) => time > latest ? time : latest, -Infinity);
  const [latest, other] = last(one) > last(two) ? [earlier, block] : [block, earlier];
  const marks = (events: typeof one) => events.map(({name, time}) => ({step: `${time}\u0001${name}`, time: String(time)}));
  const [fewer, more] = one.length < two.length ? [one, two] : [two, one];
  if (alike < fewer.length && one.length !== two.length && fewer.every(({time}) => Number.isFinite(time)) && goesOn(marks(fewer), marks(more)))
    return {trace: latestHead(more === one ? earlier : block, latest, other), alike, replaced: true};
  return {trace: latestHead(joinedTrace(earlier, added.map(({event}) => event)), latest, other), alike, replaced: false};
}

/** Round LM-C221: the attributes of a trace, and those of its events, that Minera would name a file in. */
const keysOf = (trace: string) => new Set([...trace.matchAll(ATTRIBUTE)].map(found => found[2].toLowerCase()));

/**
 * `tagged`: what each file is called and the attribute to say it in, on each event. Sites that each number their cases
 * from 1 share the numbers: only the events can say where they are from, so that the cases can be kept apart (case-parts.ts).
 */
async function combinedXes(given: readonly File[], opened: readonly File[], name: string, signal?: AbortSignal, tagged?: {column: string; names: readonly string[]}): Promise<File> {
  const traces: string[] = [], origin: number[] = [], places = tagged ? null : placesOf(given), byCase = new Map<string, number>(), info: CombinedLog = {files: [], duplicates: 0, joinedCases: 0, kind: "xes"};
  const versions = new Set<string>();
  let head = "", tail = "</log>\n";
  for (let index = 0; index < opened.length; index += 1) {
    let rows = 0;
    const joined = new Set<string>();
    const shell = await sampledXesFile(opened[index], (id, whole) => {
      const block = tagged ? whole.replace(EVENT_BLOCK, event => event.endsWith("</event>") ? withElements(event, [["string", tagged.column, tagged.names[index]]]) : event) : whole;
      const events = block.match(EVENT_BLOCK) ?? [];
      rows += events.length;
      // A trace without a name of its own (an id from its place in the file) is never joined.
      const named = !/^#\d+$/.test(id);
      const at = named ? byCase.get(id) : undefined;
      const earlier = at === undefined ? null : traces[at];
      const close = earlier ? earlier.lastIndexOf("</trace>") : -1;
      if (earlier && close >= 0 && FIRST_EVENT.test(block)) {
        const both = oneTrace(earlier, block);
        info.duplicates += both.alike;
        if (both.replaced) versions.add(id);
        if (!joined.has(id)) { joined.add(id); info.joinedCases += 1; }
        traces[at!] = both.trace;
      } else {
        if (named && !byCase.has(id)) byCase.set(id, traces.length);
        traces.push(block);
        origin.push(index);
      }
      return false;
    }, opened[index].name);
    signal?.throwIfAborted();
    if (index === 0) {
      const text = await shell.file.text(), end = text.lastIndexOf("</log>");
      head = end < 0 ? text : text.slice(0, end);
      tail = end < 0 ? "</log>\n" : text.slice(end);
    }
    info.files.push({name: given[index].name, rows});
  }
  if (versions.size) info.versions = versions.size;
  if (tagged) info.from = {...tagged, events: true};
  // Round LM-C221: "Lyon.xes" and "Turin.xes": each case says its site, as the rows of tables do since round LM-C220.
  // Files that hold events of each other, or go on with each other's cases, are parts of one export.
  if (places && !versions.size && info.duplicates <= 0.02 * info.files.reduce((sum, {rows}) => sum + rows, 0)) {
    const keys = keysOf(traces.slice(0, 50).join("")), says = ["File", "File name", "Case file"].find(key => !keys.has(key.toLowerCase()));
    // Another attribute may say it already ("Site: Lyon" on each case of Lyon.xes).
    const said = opened.every((_, index) => { const own = traces.filter((_, at) => origin[at] === index).slice(0, 50); return own.length > 0 && own.every(trace => [...trace.matchAll(ATTRIBUTE)].some(([element, , key]) => key !== "concept:name" && xmlUnescape(DATE_VALUE.exec(element)?.[2] ?? "").trim().toLowerCase() === places[index].toLowerCase())); });
    if (says && !said) {
      if (info.joinedCases) return combinedXes(given, opened, name, signal, {column: says, names: places});
      traces.forEach((trace, at) => { traces[at] = trace.replace(/<trace\b[^>]*>/, tag => `${tag}<string key="${says}" value="${xmlEscape(places[origin[at]])}"/>`); });
      info.from = {column: says, names: places};
    }
  }
  const result = new File([head, ...traces.flatMap(trace => [trace, "\n"]), tail], name, {type: "application/xml"});
  combined.set(result, info);
  return result;
}

const count = (n: number) => n.toLocaleString("en-US");

/**
 * Round LM-C30: the event table of a joined log on its own, to open without
 * the columns the other tables added (as an Excel workbook's events sheet
 * could already be opened alone): its file, or its parts as one log.
 */
export function eventsOnlyFile(log: CombinedLog): File | undefined {
  const files = log.eventFiles;
  if (!log.lookups?.added.length || !files?.length) return undefined;
  return files.length > 1 ? combinedStandIn(files) : files[0];
}

/** The Event log's note on a log opened from several files. */
export function combinedNotice(log: CombinedLog, left: readonly string[] = []): string {
  const empty = log.empty?.length ? ` ${log.empty.slice(0, 5).join(", ")}${log.empty.length > 5 ? ` and ${log.empty.length - 5} more` : ""} ${log.empty.length === 1 ? "is" : "are"} empty.` : "";
  return combinedText(log, left) + empty;
}
function combinedText(log: CombinedLog, left: readonly string[]): string {
  const unit = log.kind === "xes" ? "events" : log.records ? "records" : "rows";
  const one = (n: number, what: string) => `${count(n)} ${n === 1 ? what.slice(0, -1) : what}`;
  const listed = (file: {name: string; rows: number}) => `${file.name} (${one(file.rows, unit)})`;
  // Round LM-C26: a zip of 33 monthly exports named every file, a paragraph long; the first and last few say the same.
  const files = log.files.length > 8
    ? `${log.files.slice(0, 3).map(listed).join(", ")}, … ${log.files.length - 5} more …, ${log.files.slice(-2).map(listed).join(", ")}; ${one(log.files.reduce((sum, file) => sum + file.rows, 0), unit)} in all`
    : log.files.map(listed).join(", ");
  const kept = log.duplicates ? ` ${one(log.duplicates, unit)} that an earlier file held as well ${log.duplicates === 1 ? "was" : "were"} kept once.` : "";
  const versions = log.versions ? ` ${versionsText(log.versions)}` : "";
  const joined = log.joinedCases ? ` ${count(log.joinedCases)} ${log.joinedCases === 1 ? "case runs" : "cases run"} across files and ${log.joinedCases === 1 ? "is" : "are"} one case here.` : "";
  // Round LM-C32: columns left out when the log's columns were chosen are not named as added.
  const out = new Set(left);
  const lookups = log.lookups && out.size ? {...log.lookups, added: log.lookups.added.map(table => ({...table, columns: table.columns.filter(name => !out.has(name))}))} : log.lookups;
  const added = lookups ? ` ${lookupNoticeText(lookups)}` : "";
  if (log.kind === "lines" || log.kind === "messages" || log.kind === "mails") return `This log was opened from ${log.files.length.toLocaleString("en-US")} files of ${log.kind === "lines" ? "one program" : log.kind}: ${log.files.slice(0, 8).map(file => file.name).join(", ")}${log.files.length > 8 ? ` and ${log.files.length - 8} more` : ""}.`;
  // The files are at hand until a reload; without them nothing else can be opened from them.
  if (log.program) return `These are the tables of ${log.program.program}. ${programText(log.given ? log.program : {...log.program, also: undefined}, log.files.map(file => file.name), "file")}${log.left?.length ? ` ${log.left.length > 8 ? `The other ${log.left.length} files` : log.left.join(", ")} ${log.left.length === 1 ? "is" : "are"} not needed for that.` : ""}`;
  if (log.steps) return `${stepTablesText(log.steps)}${added}`;
  if (log.lookups && log.files.length === 1) return `This log's events come from ${listed(log.files[0])}.${added}`;
  return `This log was opened from ${log.files.length} files, read in name order: ${files}.${log.union ? ` ${unionText(log.union)}` : ""}${log.fileCases ? ` ${log.fileCases}` : ""}${log.from ? ` Which file ${log.from.events ? "an event" : "a case"} is from (${log.from.names.slice(0, 3).map(name => `“${name}”`).join(", ")}${log.from.names.length > 3 ? ` and ${count(log.from.names.length - 3)} more` : ""}) is in “${log.from.column}”.` : ""}${versions}${kept}${joined}${added}${log.left ? ` Left out, as ${log.left.length === 1 ? "it holds" : "they hold"} something else: ${log.left.slice(0, 5).join(", ")}${log.left.length > 5 ? ` and ${log.left.length - 5} more` : ""}.` : ""}`;
}
