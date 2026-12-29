// Excel workbooks (.xlsx, .xlsm, .xlsb) open as logs: the sheet with the log is
// read in the browser and handed on as a CSV, so a sheet exported from an ERP
// or ticket system needs no "Save as CSV" step first (round KX). An .xlsx is a
// zip of XML parts; the cells (xlsx-cells.ts), shared strings and date formats are all this
// reads. Date cells (numbers with a date format) become "YYYY-MM-DD HH:MM:SS".

import { saysWhatRowsAre } from "./code-lists";
import { pickedProcess, programLogSlices, programNoteOf, type ProgramNote } from "./program-logs";
import { monthDays, tabColumn, tableOfSheet, tablesOfSheet, weeksAsOne, type SheetLayoutNote } from "./sheet-layout";
import { suggestCsvColumns } from "./app-logic";
import { stepApart, unionPlan, type UnionNote } from "./csv-union";
import { looksLikeTimeOfDay } from "./csv-date-time";
import { guessCsvRoles } from "./csv-column-guess";
import { sheetWithoutClosing } from "./csv-closing";
import { daysPutRight, sheetWithDaysRight, type SwappedDays } from "./swapped-days";
import { rowsUnderHeader } from "./csv-preamble";
import { cellLooks, likeRow, lookColumns, themeColours } from "./row-looks";
import { BinarySheetReader, BinaryStringReader, BinaryStyleReader, BinaryWorkbookReader } from "./xlsb-cells";
import { ABOUT, COVER_LIST, COVER_NAME, CUSTOM_PROPERTIES } from "./sheet-export";
import { inSlices, wholly, type Slices } from "./slices";
import { readThrough, SharedStringReader, SheetReader, xmlText, type NumberShown } from "./xlsx-cells";
import { archiveEntries, type ArchiveEntry } from "./zip-archive";
import { repeatedRowsSlices, type HeldPart } from "./export-versions";
import { eachFileACase, fileColumnName } from "./csv-file-cases";
import { isEventTable, ownStepColumn, stepColumn, stepTablesCsvSlices, type StepTablesInfo } from "./step-tables";
import { joinedRows, lookupInfo, lookupNames, planLookups, type LookupInfo, type ParsedTable } from "./lookup-join";

const NOT_WORKBOOK = "the file is not a valid Excel workbook (.xlsx). Save the sheet as CSV (UTF-8) and open that file.";
const DAMAGED = "the workbook is damaged. Save the sheet as CSV (UTF-8) and open that file.";

/** The parts of a workbook by their path (told without regard to case: some programs write "xl/SharedStrings.xml"). */
export type WorkbookParts = Map<string, ArchiveEntry>;
/** Round MV: read as the archives of logs are, so that a workbook written as "Zip64" (Apache POI's way for large exports) opens. */
export async function workbookParts(file: Blob): Promise<WorkbookParts> {
  try { return new Map((await archiveEntries(file)).map((entry) => [entry.path.replace(/^\//, "").toLowerCase(), entry])); }
  catch { throw new Error(NOT_WORKBOOK); }
}
const partOf = (parts: WorkbookParts, path: string) => parts.get(path.toLowerCase());

/** A part's bytes as they are unpacked. */
async function partStream(file: Blob, entry: ArchiveEntry): Promise<ReadableStream<Uint8Array>> {
  const local = new Uint8Array(await file.slice(entry.offset, entry.offset + 30).arrayBuffer());
  if (local.length < 30 || local[0] !== 0x50 || local[1] !== 0x4b || local[2] !== 3 || local[3] !== 4) throw new Error(DAMAGED);
  const start = entry.offset + 30 + (local[26] | (local[27] << 8)) + (local[28] | (local[29] << 8));
  const data = file.slice(start, start + entry.compressed).stream() as ReadableStream<Uint8Array<ArrayBuffer>>;
  if (entry.method === 0) return data;
  if (entry.method !== 8) throw new Error("the workbook uses a compression the browser cannot read. Save the sheet as CSV (UTF-8) and open that file.");
  if (typeof DecompressionStream === "undefined") throw new Error("this browser cannot read Excel files. Save the sheet as CSV (UTF-8) and open that file.");
  return data.pipeThrough(new DecompressionStream("deflate-raw"));
}

/** A part taken apart by `reader`; what goes wrong with it in words. */
async function readPart(file: Blob, entry: ArchiveEntry, reader: { push(piece: Uint8Array): void }, signal?: AbortSignal): Promise<void> {
  try { await readThrough(await partStream(file, entry), reader, signal); } catch (cause) {
    if (signal?.aborted) throw cause;
    if (cause instanceof RangeError || cause instanceof DOMException && /memory|quota/i.test(cause.message)) throw new Error("the browser ran out of memory while reading the workbook. Save the sheet as CSV (UTF-8) and open that file.");
    throw cause instanceof TypeError ? new Error(DAMAGED) : cause;
  }
}

/** The text a browser holds at most is a little over 536 million letters; a longer one comes out empty. */
const TEXT_LIMIT = 500_000_000;
/** A whole part as text: for the small ones, and an OpenDocument sheet's. */
export async function partText(file: Blob, entry: ArchiveEntry | undefined, signal?: AbortSignal): Promise<string> {
  if (!entry) return "";
  if (entry.size > TEXT_LIMIT) throw new Error("this spreadsheet is larger than the browser can read. Save it as .xlsx or as CSV (UTF-8) and open that file.");
  const pieces: string[] = [], decoder = new TextDecoder();
  await readPart(file, entry, { push: (piece) => { pieces.push(decoder.decode(piece, { stream: true })); } }, signal);
  return pieces.join("") + decoder.decode();
}

export type { NumberShown };

const attribute = (tag: string, name: string) => {
  const match = new RegExp(`\\s${name}="([^"]*)"`).exec(tag);
  return match ? xmlText(match[1]) : undefined;
};

export const BUILTIN_DATE_FORMATS = new Set([14, 15, 16, 17, 18, 19, 20, 21, 22, 27, 30, 36, 45, 46, 47, 50, 57]);
/** Whether a number format shows a date or time (quoted text and [colour] sections aside). */
export function isDateFormat(code: string): boolean {
  const bare = code.replace(/"[^"]*"/g, "").replace(/\\./g, "").replace(/\[[^\]]*\]/g, "");
  return /[dmyhs]/i.test(bare) && !/^general$/i.test(bare.trim());
}

const BUILTIN_CLOCK_FORMATS = new Set([18, 19, 20, 21, 45, 47]), BUILTIN_ELAPSED_FORMATS = new Set([46]);
/**
 * Round LM-C71: a number format's kind. A "Time" column beside a "Date" column held "1899-12-30 08:04:00" once opened,
 * so the two were not joined and every step stood at midnight of its day.
 */
export function numberShown(id: number, code?: string): NumberShown {
  if (code === undefined) return BUILTIN_ELAPSED_FORMATS.has(id) ? "elapsed" : BUILTIN_CLOCK_FORMATS.has(id) ? "clock" : BUILTIN_DATE_FORMATS.has(id) && "date";
  if (/\[(h+|m+|s+)\]/i.test(code)) return "elapsed";
  if (!isDateFormat(code)) return false;
  const bare = code.replace(/"[^"]*"/g, "").replace(/\\./g, "").replace(/\[[^\]]*\]/g, "").replace(/am\/pm|a\/p/gi, "");
  return /[hs]/i.test(bare) && !/[dy]/i.test(bare) ? "clock" : "date";
}

/** Which cell styles (by index) show dates and times. */
function dateStyles(styles: string): NumberShown[] {
  const custom = new Map<number, string>();
  for (const match of styles.matchAll(/<numFmt\s[^>]*>/g)) {
    const id = Number(attribute(match[0], "numFmtId")), code = attribute(match[0], "formatCode");
    if (Number.isFinite(id) && code !== undefined) custom.set(id, code);
  }
  const xfs = /<cellXfs\b[^>]*>([\s\S]*?)<\/cellXfs>/.exec(styles)?.[1] ?? "";
  return [...xfs.matchAll(/<xf\s[^>]*?\/?>/g)].map((match) => {
    const id = Number(attribute(match[0], "numFmtId") ?? 0);
    return numberShown(id, custom.get(id));
  });
}

const two = (n: number) => String(n).padStart(2, "0");
const DAY_MS = 86400000;
/** The days written last, as a sheet's dates repeat them: a day's text is asked for once per event. */
const writtenDays = new Map<number, string>();
function dayText(day: number): string {
  let text = writtenDays.get(day);
  if (text === undefined) {
    const date = new Date(day * DAY_MS);
    text = `${date.getUTCFullYear()}-${two(date.getUTCMonth() + 1)}-${two(date.getUTCDate())}`;
    if (writtenDays.size > 20_000) writtenDays.clear();
    writtenDays.set(day, text);
  }
  return text;
}
const SIXTY = Array.from({ length: 60 }, (_, n) => two(n));
/** An Excel date serial as "YYYY-MM-DD HH:MM:SS" (".mmm" when it has milliseconds). */
export function excelDate(serial: number, date1904 = false): string {
  const at = (date1904 ? Date.UTC(1904, 0, 1) : Date.UTC(1899, 11, 30)) + Math.round(serial * DAY_MS), day = Math.floor(at / DAY_MS);
  const within = at - day * DAY_MS, seconds = Math.floor(within / 1000), ms = within - seconds * 1000;
  return `${dayText(day)} ${SIXTY[Math.floor(seconds / 3600)]}:${SIXTY[Math.floor(seconds / 60) % 60]}:${SIXTY[seconds % 60]}${ms ? "." + String(ms).padStart(3, "0") : ""}`;
}

/** A cell's number as it is shown: a day and time, "08:04:00" for a time of day, "36:15:00" for an amount of time. */
export function shownNumber(serial: number, shown: Exclude<NumberShown, false>, date1904 = false): string {
  // A whole date shown by its time alone keeps its day.
  if (shown === "date" || serial < 0 || (shown === "clock" && serial >= 2)) return excelDate(serial, date1904);
  const seconds = Math.round(serial * 86400) - (shown === "clock" && serial >= 1 ? 86400 : 0);
  return `${two(Math.floor(seconds / 3600))}:${two(Math.floor(seconds / 60) % 60)}:${two(seconds % 60)}`;
}

/** A sheet's rows of cell texts, in sheet order (gaps as empty cells). */
export function sheetRows(sheet: string, shared: readonly string[], dates: readonly NumberShown[], date1904 = false): string[][] {
  const reader = new SheetReader(shared, dates, (serial, shown) => shownNumber(serial, shown, date1904));
  reader.push(new TextEncoder().encode(sheet));
  return reader.end();
}

const csvCell = (text: string) => /[",\r\n]/.test(text) || text !== text.trim() ? `"${text.replace(/"/g, '""')}"` : text;

/** Letters of a CSV written at a time. */
const CSV_PIECE = 1 << 20;
/** Rows as CSV, from the first row with a value (the header) on, every row as wide as the widest; in pieces, as a big sheet's is longer than one text can be. */
export function* rowsCsvSlices(rows: readonly string[][]): Slices<string[]> {
  const start = rows.findIndex((row) => row.some((text) => text !== ""));
  if (start < 0) return [""];
  let width = 0;
  for (let at = start; at < rows.length; at++) width = Math.max(width, rows[at].length);
  const pieces: string[] = [];
  let piece = "";
  for (let at = start; at < rows.length; at++) {
    const row = rows[at];
    for (let column = 0; column < width; column++) {
      if (column) piece += ",";
      const text = row[column];
      if (text) piece += csvCell(text);
    }
    piece += "\n";
    if (piece.length >= CSV_PIECE) { pieces.push(piece); piece = ""; }
    if (at % 256 === 255) yield;
  }
  pieces.push(piece);
  return pieces;
}
export const rowsCsv = (rows: readonly string[][]): string => wholly(rowsCsvSlices(rows)).join("");

/** One sheet of a workbook: its name, whether Excel hides it, and its rows. */
export interface WorkbookSheet { name: string; hidden: boolean; rows: string[][]; }

/** What `xlsxTable` opened: the CSV, the sheets it holds, its data rows, and the workbook's other sheets with data. */
export interface WorkbookTable {
  /** Its CSV in pieces. */
  parts: string[];
  /** The sheets read, in workbook order (several when they share their columns). */
  opened: string[];
  /** Data rows opened (below the header). */
  rows: number;
  /** The other visible sheets with a header and data, and their data rows. */
  others: { name: string; rows: number }[];
  /** Round LM-C29: sheets whose columns were added to the events by an id (a "Cases" sheet beside "Events"). */
  lookups?: LookupInfo;
  /** The opened sheet's own columns (the added ones follow). */
  own?: number;
  /** Round LM-C74: sheets that each hold a step (Orders, Deliveries, Invoices), put together as one log. */
  steps?: StepTablesInfo;
  /** Round LM-C87: columns not every one of the sheets has. */
  union?: UnionNote;
  /** Round LM-C154: cases on several sheets, read as the latest has them, and rows an earlier sheet holds as well. */
  versions?: number;
  duplicates?: number;
  /** Round LM-C99: the column with each row's sheet, where each sheet is a case. */
  byFile?: string;
  /** Round LM-C119: what was left out beside the table, and the blocks read as one. */
  layout?: SheetLayoutNote;
  /** Round LM-C125: the lines under the tables that were left out ("Total 86396"). */
  closing?: string[];
  /** Round LM-C228: the sheets are the tables of a program known here. */
  program?: ProgramNote;
}

/** A sheet's rows with a value; asked for a dozen times while a table is chosen, and none of them changes the rows. */
const filledRows = new WeakMap<readonly string[][], string[][]>();
const filled = (rows: readonly string[][]) => {
  let kept = filledRows.get(rows);
  if (!kept) filledRows.set(rows, kept = rows.filter((row) => row.some((text) => text !== "")));
  return kept;
};
/** The header (first filled row) and the data rows below it. */
const headerAndBody = (rows: readonly string[][]) => { const kept = filled(rows); return { header: kept[0] ?? [], body: kept.slice(1) }; };
const headerKey = (header: readonly string[]) => { const names = header.map((name) => name.trim()); while (names.length && !names[names.length - 1]) names.pop(); return JSON.stringify(names); };
const DATE_LIKE = /\d{1,4}[-./]\d{1,2}[-./]\d{1,4}|^\d{8}(\d{4,6})?$|^\d{5}(\.\d+)?$/;

/**
 * How much a sheet looks like an event log, for choosing among a workbook's
 * sheets (round LM-C12): a column of dates first, then three columns or more,
 * then its number of rows. A report's title sheet, a pivot of counts and a
 * lookup list lose to the sheet with the events.
 */
export function sheetLogScore(rows: readonly string[][]): [number, number, number] {
  const { body } = headerAndBody(rows);
  // The widest of the first rows: a title line above the header (LM-C5's preamble) does not narrow it.
  const top = filled(rows).slice(0, 20);
  const width = Math.max(0, ...top.map((row) => row.filter((text) => text.trim() !== "").length));
  const sample = body.slice(0, 200);
  const columns = Math.max(0, ...top.map((row) => row.length));
  let dated = 0;
  for (let column = 0; column < columns && !dated; column++) {
    const values = sample.map((row) => (row[column] ?? "").trim()).filter(Boolean);
    if (values.length && values.filter((value) => DATE_LIKE.test(value)).length * 2 > values.length) dated = 1;
  }
  return [dated, width >= 3 ? 1 : 0, body.length];
}
const better = (a: readonly number[], b: readonly number[]) => { for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return a[i] > b[i]; return false; };

/** Round LM-C105: what a workbook written by Minera says of its log (`about` of xlsxBlob), "" for any other. Excel keeps it when the workbook is saved again. */
export async function workbookAbout(data: ArrayBuffer | Blob, known?: WorkbookParts): Promise<string> {
  const file = data instanceof Blob ? data : new Blob([data]), entry = partOf(known ?? await workbookParts(file), CUSTOM_PROPERTIES);
  if (!entry) return "";
  const property = [...(await partText(file, entry)).matchAll(/<property\b([^>]*)>([\s\S]*?)<\/property>/g)].find((match) => attribute(`<property ${match[1]}>`, "name") === ABOUT);
  return property ? xmlText(/<vt:lpwstr>([\s\S]*?)<\/vt:lpwstr>/.exec(property[2])?.[1] ?? "") : "";
}

/** The names of elements without a prefix: libraries for .NET write "x:sheet", "x:row". */
const unprefixed = (xml: string) => /<x:/.test(xml) ? xml.replace(/<(\/?)x:/g, "<$1") : xml;

/** The part each relation of the workbook names. */
function sheetTargets(rels: string): Map<string, string> {
  const targets = new Map<string, string>();
  for (const match of rels.matchAll(/<Relationship\s[^>]*>/g)) {
    const id = attribute(match[0], "Id"), target = attribute(match[0], "Target");
    if (id && target) targets.set(id, target.startsWith("/") ? target.slice(1) : `xl/${target}`);
  }
  return targets;
}

/** Round LM-C122: the worksheets of a binary workbook (.xlsb). */
async function binarySheets(file: Blob, parts: WorkbookParts, signal?: AbortSignal): Promise<WorkbookSheet[]> {
  const through = async <T extends { push(piece: Uint8Array): void }>(path: string, reader: T): Promise<T> => { const entry = partOf(parts, path); if (entry) await readPart(file, entry, reader, signal); return reader; };
  const workbook = await through("xl/workbook.bin", new BinaryWorkbookReader()), targets = sheetTargets(await partText(file, partOf(parts, "xl/_rels/workbook.bin.rels"), signal));
  const { texts } = await through("xl/sharedStrings.bin", new BinaryStringReader()), palette = themeColours(await partText(file, partOf(parts, "xl/theme/theme1.xml"), signal));
  const styles = await through("xl/styles.bin", new BinaryStyleReader(numberShown, palette)), sheets: WorkbookSheet[] = [];
  for (const { name, relation, hidden } of workbook.sheets) {
    const path = targets.get(relation);
    if (!path || !/worksheets\//i.test(path) || !partOf(parts, path)) continue;
    sheets.push({ name, hidden, rows: (await through(path, new BinarySheetReader(texts, styles.dates, (serial, shown) => shownNumber(serial, shown, workbook.date1904), styles.cellLooks))).end() });
  }
  return sheets;
}

/** Every worksheet of a workbook, in workbook order. */
export async function workbookSheets(data: ArrayBuffer | Blob, signal?: AbortSignal, known?: WorkbookParts): Promise<WorkbookSheet[]> {
  const file = data instanceof Blob ? data : new Blob([data]), parts = known ?? await workbookParts(file);
  if (partOf(parts, "xl/workbook.bin")) return binarySheets(file, parts, signal);
  const read = async (path: string) => unprefixed(await partText(file, partOf(parts, path), signal));
  const workbook = await read("xl/workbook.xml");
  if (!workbook) throw new Error(NOT_WORKBOOK);
  const date1904 = /<workbookPr\b[^>]*\sdate1904="(1|true)"/.test(workbook);
  const targets = sheetTargets(await read("xl/_rels/workbook.xml.rels"));
  const strings = new SharedStringReader(), texts = partOf(parts, "xl/sharedStrings.xml");
  if (texts) await readPart(file, texts, strings, signal);
  const shared = strings.end(), styles = await read("xl/styles.xml"), dates = dateStyles(styles), looks = cellLooks(styles, await read("xl/theme/theme1.xml"));
  const sheets: WorkbookSheet[] = [];
  for (const match of workbook.matchAll(/<sheet\s[^>]*>/g)) {
    const entry = partOf(parts, targets.get(attribute(match[0], "r:id") ?? "") ?? "");
    if (!entry) continue;
    const state = attribute(match[0], "state"), reader = new SheetReader(shared, dates, (serial, shown) => shownNumber(serial, shown, date1904), looks);
    await readPart(file, entry, reader, signal);
    sheets.push({ name: attribute(match[0], "name") ?? entry.path, hidden: state === "hidden" || state === "veryHidden", rows: reader.end() });
  }
  return sheets;
}

/**
 * The sheet that holds the log, as CSV text, with what was opened.
 * Round LM-C12: the first sheet with data was opened, so a workbook whose
 * first sheet is a report title, a pivot of counts or a (hidden) lookup list
 * opened that instead of the events; and a log split over sheets with the
 * same columns (one per year or month) opened only its first part without a
 * word. Now the most log-like visible sheet opens, joined with every other
 * visible sheet that has the same header; `sheet` opens that sheet alone.
 */
export async function xlsxTable(data: ArrayBuffer | Blob, sheet?: string): Promise<WholeTable> {
  return whole(await inSlices(sheetsTableSlices(await workbookSheets(data), sheet)));
}
/** A table with its CSV as one text. */
type WholeTable = Omit<WorkbookTable, "parts"> & { csv: string };
const whole = ({ parts, ...table }: WorkbookTable): WholeTable => ({ csv: parts.join(""), ...table });

/** Round LM-C63: the same for the sheets of any workbook (.xls, .ods, a web page's tables). */
export const sheetsTable = (all: readonly WorkbookSheet[], sheet?: string, kind?: "sheet" | "table"): WholeTable => whole(wholly(sheetsTableSlices(all, sheet, kind)));
export function* sheetsTableSlices(all: readonly WorkbookSheet[], sheet?: string, kind: "sheet" | "table" = "sheet"): Slices<WorkbookTable> {
  const process = pickedProcess(sheet), program = (sheet === undefined || process !== undefined) && kind === "sheet" ? yield* programSheets(all, process) : null;
  if (program) return program;
  if (process !== undefined) sheet = undefined;
  // Round LM-C292: a report's own figures, opened again: its cases, and not joined with sheets that say something of many of them ("Kinds of cases", "Resources").
  // Round LM-C293: the page that says what the app's workbook is of holds no log.
  const page = all.find(({ name, rows }) => name === COVER_NAME && rows.some((row) => COVER_LIST.every((head, at) => row[at] === head)));
  if (page && sheet !== page.name && all.length > 1) {
    all = all.filter((own) => own !== page);
    if (sheet === undefined && all.some(({ name }) => name === CASES_SHEET)) sheet = CASES_SHEET;
  }
  // Round LM-C119: a table that starts further in, with remarks beside it, or a block for each case.
  const layouts = new Map<string, SheetLayoutNote>();
  // Round LM-C120: a sheet a week of one plan; and two tables on one sheet, read as two sheets.
  const weeks = sheet === undefined && kind === "sheet" ? weeksAsOne(all) : null, apart = (weeks?.sheets ?? all).flatMap((candidate) => {
    const tables = kind === "sheet" ? tablesOfSheet(candidate.rows) : null;
    if (!tables) return [candidate];
    return tables.map((rows, index) => { const name = index ? `${candidate.name}, table ${index + 1}` : candidate.name; layouts.set(name, { beside: [], tables: tables.length }); return { ...candidate, name, rows }; });
  });
  const closings = new Map<string, string[]>(), turned = new Map<string, readonly SwappedDays[]>();
  const sheets: WorkbookSheet[] = [];
  // Round NN: the page has a turn between the steps, each of which reads all rows of a sheet.
  for (const candidate of apart) {
    let { rows } = candidate;
    const table = layouts.has(candidate.name) ? null : tableOfSheet(rows);
    if (table) { layouts.set(candidate.name, table.note); rows = table.rows; }
    yield;
    if (kind === "sheet") {
      // Round LM-C125: a sheet a month, each with its sum below; and an "Orders" sheet's beside the events.
      const closed = sheetWithoutClosing(rows);
      if (closed) { closings.set(candidate.name, closed.lines); rows = closed.rows; }
      yield;
      // Round LM-C127: dates an Excel set to another country read half.
      const right = sheetWithDaysRight(rows);
      if (right) { turned.set(candidate.name, right.columns); rows = right.rows; }
      yield;
    }
    sheets.push(rows === candidate.rows ? candidate : { ...candidate, rows });
  }
  const read = yield* sheetTableSlices(sheets, sheet, kind);
  const closing = read.opened.flatMap((name) => closings.get(name) ?? []);
  if (closing.length) read.closing = closing;
  const found = [...read.opened.flatMap((name) => layouts.get(name) ?? []), ...(read.layout ? [read.layout] : [])], swapped = daysPutRight(read.opened.flatMap((name) => turned.get(name) ?? []));
  if (weeks && read.opened.includes(weeks.name)) read.opened = weeks.names;
  if (!found.length && !swapped.length) return read;
  const days = found.find((note) => note.monthDays)?.monthDays, tables = found.find((note) => note.tables)?.tables, tabs = found.find((note) => note.tabs)?.tabs, looks = found.find((note) => note.looks)?.looks;
  const blocks = found.flatMap((note) => note.blocks ?? []), form = [...new Set(found.flatMap((note) => note.form ?? []))];
  return { ...read, layout: { beside: found.flatMap((note) => note.beside), ...(tables ? { tables } : {}), ...(days ? { monthDays: days } : {}), ...(tabs ? { tabs } : {}), ...(looks ? { looks } : {}), ...(swapped.length ? { swapped } : {}), ...(form.length ? { form } : {}), ...(blocks.length ? { blocks: { columns: blocks[0].columns, count: blocks.reduce((sum, item) => sum + item.count, 0) } } : {}) } };
}
/** Round LM-C228: a program's tables saved as the sheets of a workbook, read by what they mean; null for any others. */
function* programSheets(all: readonly WorkbookSheet[], process?: string): Slices<WorkbookTable | null> {
  const sheets = all.filter(({ rows }) => filled(rows).length > 0);
  const log = yield* programLogSlices(sheets.map(({ name, rows }) => { const { header, body } = headerAndBody(rows); return { name, columns: header, count: body.length, rows: () => body }; }), process);
  if (!log) return null;
  return { parts: log.parts, opened: log.used, rows: log.rows, others: sheets.filter(({ name, hidden }) => !hidden && !log.used.includes(name)).map(sheetRowsOf), program: programNoteOf(log) };
}
/** The sheet of a report's figures with a row for each case. */
const CASES_SHEET = "Cases";
const monthsOf = (header: string[], sheets: readonly WorkbookSheet[]) => monthDays(header, sheets.map((part) => ({ title: part.name, rows: headerAndBody(part.rows).body })));
function* sheetTableSlices(all: readonly WorkbookSheet[], sheet: string | undefined, kind: "sheet" | "table"): Slices<WorkbookTable> {
  const full = all.filter((candidate) => filled(candidate.rows).length >= 2);
  // Round LM-C88: "Case movements 2025" over the header of a sheet kept its columns from being told, and from being joined
  // with the patients' sheet by their id. A sheet that opens alone is handed over with its titles, which the app names.
  const withData = full.length > 1 ? full.map((sheet) => { const rows = rowsUnderHeader(filled(sheet.rows)); return rows && rows.length >= 2 ? { ...sheet, rows } : sheet; }) : full;
  if (!withData.length) throw new Error("the workbook has no sheet with a header row and data. Save the sheet with the log as CSV (UTF-8) and open that file.");
  let chosen: WorkbookSheet[], union: UnionNote | undefined, lacks: ReadonlyMap<string, ReadonlySet<number>> | undefined;
  const named = sheet === undefined ? undefined : withData.find((candidate) => candidate.name === sheet);
  if (sheet !== undefined && !named) throw new Error(`the workbook has no sheet “${sheet}” with a header row and data.`);
  if (named) chosen = [named];
  else {
    const own = withData.filter((candidate) => !candidate.hidden), aligned = kind === "sheet" && own.length > 1 ? sheetsUnderOneHeader(own) : null, visible = aligned?.sheets ?? own;
    union = aligned?.note;
    lacks = aligned?.lacks;
    // Round LM-C225: or a sheet of orders with several dates beside those of its customers and articles.
    const stepped = visible.length > 1 ? (yield* stepSheets(visible, kind)) ?? (yield* stepSheets(visible, kind, false, true)) : null;
    if (stepped) return stepped;
    const pool = visible.length ? visible : withData;
    let best = pool[0], bestScore = sheetLogScore(best.rows);
    for (const candidate of pool.slice(1)) { const score = sheetLogScore(candidate.rows); if (better(score, bestScore)) { best = candidate; bestScore = score; } }
    const { header: heads } = headerAndBody(best.rows), key = headerKey(heads), alike = pool.filter((candidate) => headerKey(headerAndBody(candidate.rows).header) === key);
    // The numbers of the days alone do not look like a log's times.
    chosen = bestScore[0] || kind === "sheet" && monthsOf(heads, alike) ? alike : [best];
  }
  let header = headerAndBody(chosen[0].rows).header;
  // Round LM-C121: a sheet a month whose rows have only the number of the day.
  const dated = kind === "sheet" ? monthsOf(header, chosen) : null;
  // The header of a sheet with a title over it is further down.
  const written = chosen.flatMap((part) => headerAndBody(part.rows).body), under = chosen.length === 1 && chosen[0].rows.length < 200_000 ? rowsUnderHeader(filled(chosen[0].rows)) : null;
  const above = under ? Math.max(0, written.length + 1 - under.length) : 0, looked = lookColumns(above ? written[above - 1] : header, written.slice(above));
  let body = besideClocks(dated ? dated.rows.flat() : written);
  // Round LM-C99: a sheet a case (a checklist an order): the sheet's name is the case of its rows.
  const parts = chosen.length > 1 && kind === "sheet" ? chosen.map((part) => ({ name: part.name, rows: headerAndBody(part.rows).body })) : [];
  const byFile = parts.length && eachFileACase(header, parts.map((part) => ({ name: part.name, rows: part.rows.slice(0, 500) }))) ? fileColumnName(header, "Sheet") : undefined;
  if (byFile !== undefined) {
    const of = parts.flatMap((part) => part.rows.map(() => part.name));
    header = [byFile, ...header];
    body = body.map((row, at) => [of[at], ...row]);
  }
  // Round LM-C120: a sheet for each step, person or product: its name is on no row.
  // Round LM-C154: nor is it a part of the process where the next sheet has the same cases with more steps.
  const repeats = parts.length && byFile === undefined && !dated ? yield* repeatedRowsSlices(parts.map(({ name, rows }): HeldPart => ({ names: header, rows: rows.slice(0, 5000), size: rows.length, cells: (row) => rows[row], lacks: lacks?.get(name) }))) : null;
  const tab = byFile === undefined && parts.length && !repeats?.versions?.grown ? tabColumn(header, parts) : null, again = tab === null ? repeats : null;
  if (tab !== null) {
    const width = Math.max(header.length, ...parts.map((part) => part.rows.reduce((most, row) => Math.max(most, row.length), 0))), of = parts.flatMap((part) => part.rows.map(() => part.name.trim()));
    header = [...Array.from({ length: width }, (_, at) => header[at] ?? ""), tab];
    body = body.map((row, at) => [...Array.from({ length: width }, (_, index) => row[index] ?? ""), of[at]]);
  }
  // Round LM-C122: rows crossed out, hidden or coloured say so in columns of their own.
  if (looked) {
    const width = body.reduce((most, row) => Math.max(most, row.length), header.length), wide = (row: readonly string[], more: readonly string[]) => [...Array.from({ length: width }, (_, at) => row[at] ?? ""), ...more];
    if (!above) header = wide(header, looked.names);
    body = body.map((row, at) => at < above - 1 ? row : wide(row, at === above - 1 ? looked.names : looked.values.map((values) => values[at - above])));
  }
  // Round LM-C154: a request still open in one month's sheet is on the next month's again.
  let twice: { versions?: number; duplicates?: number } = {};
  if (again) {
    const before = body, { versions, repeated, duplicates } = again;
    let at = 0;
    body = parts.flatMap(({ rows }, part) => rows.flatMap((_, own) => {
      const row = before[at++], cells = versions?.fill[part].get(own);
      if (repeated[part].has(own) || versions?.drop[part].has(own)) return [];
      if (!cells) return [row];
      const made = Array.from(header, (_, column) => row[column] ?? "");
      for (const [column, text] of cells) made[column] = text;
      return [made];
    }));
    if (union && versions?.fill.some((rows) => rows.size > 0)) union.kept = true;
    twice = { ...(versions ? { versions: versions.cases } : {}), ...(duplicates ? { duplicates } : {}) };
  }
  const opened = new Set(chosen.map((part) => part.name)), told = { ...twice, ...(union && opened.size > 1 ? { union } : {}), ...(tab !== null || dated || looked ? { layout: { beside: [], ...(looked ? { looks: looked.names } : {}), ...(tab !== null ? { tabs: { column: tab, names: parts.map((part) => part.name.trim()) } } : {}), ...(dated ? { monthDays: { column: dated.column, sheets: true } } : {}) } } : {}) };
  let others = withData.filter((candidate) => !candidate.hidden && !opened.has(candidate.name));
  // Round LM-C29: a sheet with a row per case (or customer, product) beside the events adds its columns to them,
  // unless one sheet was asked for.
  if (!named && others.length) {
    const width = Math.max(header.length, ...body.slice(0, 200).map((row) => row.length));
    const names = Array.from({ length: width }, (_, i) => header[i] ?? "");
    const tables: ParsedTable[] = others.map((other) => { const { header: otherHeader, body: rows } = headerAndBody(other.rows); return { name: other.name, names: otherHeader.map((name) => name.trim()), rows }; });
    const plan = planLookups(names, body.slice(0, 5000), tables, chosen.map((part) => `“${part.name}”`).join(", "));
    // Round LM-C74: the events beside sheets with more of the cases' steps (their payments). Round LM-C225: also where other
    // sheets describe the events, unless those that do not have no steps either.
    const left = plan.skipped.filter(({ calendar }) => !calendar), stepped = left.length && tellsSteps(names, body.slice(0, 5000)) ? yield* stepSheets(withData.filter((candidate) => !candidate.hidden), kind, true) : null;
    if (stepped && !left.every(({ name }) => stepped.others.some((other) => other.name === name))) return stepped;
    if (plan.steps.length) {
      const matched = plan.steps.map(() => 0);
      const rows = joinedRows(plan, body, matched);
      const used = new Set(plan.steps.map((step) => step.table.name));
      others = others.filter((other) => !used.has(other.name));
      const info = lookupInfo(plan, chosen.map((part) => part.name).join(", "), body.length, matched);
      info.added = info.added.map((added) => ({ ...added, name: `the ${kind} “${added.name}”`, via: added.via && `the ${kind} “${added.via}”`, ...(added.through ? { through: added.through.map((name) => `the ${kind} “${name}”`) } : {}) }));
      info.skipped = [];
      return { parts: yield* rowsCsvSlices([[...names, ...lookupNames(plan)], ...rows]), opened: chosen.map((part) => part.name), rows: body.length, others: others.map(sheetRowsOf), lookups: info, own: names.length, ...told, ...(byFile !== undefined ? { byFile } : {}) };
    }
  }
  const titled = chosen.length === 1 && !dated ? full.find((sheet) => sheet.name === chosen[0].name) : undefined, entire = titled && titled.rows !== chosen[0].rows ? headerAndBody(titled.rows) : null;
  return {
    parts: yield* rowsCsvSlices(entire && looked ? [...filled(titled!.rows).slice(0, filled(titled!.rows).length - written.length - 1), header, ...body] : entire ? [entire.header, ...besideClocks(entire.body)] : [header, ...body]),
    opened: chosen.map((part) => part.name),
    rows: body.length,
    others: others.map(sheetRowsOf),
    ...told,
    ...(byFile !== undefined ? { byFile } : {}),
  };
}
/** Different steps of a process at most, and the part of a sheet's that must be done on another one too for them to be one process. */
const MOST_STEPS = 100, SAME_STEPS = 0.75;
/**
 * Round LM-C87: a sheet a month where some months have a column more, or two in another order: their rows under one
 * header. A sheet that mostly repeats another's rows (the raw export beside its worked-over copy) is no part of it.
 */
function sheetsUnderOneHeader(sheets: readonly WorkbookSheet[]): { sheets: WorkbookSheet[]; note: UnionNote; lacks: Map<string, Set<number>> } | null {
  const read = sheets.map((sheet) => { const { header, body } = headerAndBody(sheet.rows), names = JSON.parse(headerKey(header)) as string[]; return { names, rows: body.slice(0, 5000), delimiter: ",", body }; });
  const plan = unionPlan(read, sheets.map((sheet) => `“${sheet.name}”`));
  if (!plan) return null;
  // Round LM-C121: two people's lists of the same orders, each with its own words for the columns ("Order", "Order no.").
  // Round LM-C220: or a sheet for each building, "Ticket" on one and "Ticket no." on the next: no ticket is on two of them, but the same is done.
  if (plan.note.renamed.length) {
    const { caseColumn, activityColumn } = guessCsvRoles(plan.names, read[plan.members.find(({ from }) => from[0] >= 0)!.index].rows.slice(0, 200));
    const held = (column: string | undefined) => { const at = plan.names.indexOf(column ?? ""); return at < 0 ? null : plan.members.map(({ index, from }) => new Set(read[index].body.map((row) => (row[from[at]] ?? "").trim()).filter(Boolean))); };
    const inOthers = (sets: Set<string>[] | null, share: number) => sets !== null && !sets.some((own, index) => own.size === 0 || [...own].filter((one) => sets.some((other, place) => place !== index && other.has(one))).length < own.size * share);
    const steps = held(activityColumn);
    if (!inOthers(held(caseColumn), 0.5) && !(steps && steps[0].size > 1 && steps[0].size <= MOST_STEPS && inOthers(steps, SAME_STEPS))) return null;
  }
  const held = new Map<string, number>(), written = [...sheets];
  for (const { index, from } of plan.members) {
    const ending = plan.apart?.endings.get(index);
    const rows = read[index].body.map((row) => likeRow(row, from.map((at, to) => { const value = at < 0 ? "" : row[at] ?? ""; return ending && to === plan.apart!.step && value.trim() ? stepApart(value, ending) : value; })));
    const keys = rows.map((row) => JSON.stringify(plan.common.map((at) => row[at])));
    // Sheets of the same columns are taken as they are, as before.
    const again = keys.filter((key) => held.has(key) && held.get(key) !== index).length;
    if (again * 2 > keys.length) return null;
    keys.forEach((key) => held.set(key, index));
    written[index] = { ...sheets[index], rows: [plan.names, ...rows] };
  }
  return { sheets: written, note: plan.note, lacks: new Map(plan.members.map(({ index, from }) => [sheets[index].name, new Set(from.flatMap((place, at) => place < 0 ? [at] : []))])) };
}
/** Whether a sheet is an event log, by its columns' names or by what they say. */
function tellsSteps(names: readonly string[], rows: readonly string[][], name = "", others: readonly ParsedTable[] = []): boolean {
  if (isEventTable(names, rows)) return true;
  const step = suggestCsvColumns(names).activityColumn === undefined ? ownStepColumn(names, rows) : undefined;
  return step !== undefined && !saysWhatRowsAre(name, step, others.map((other) => other.names));
}
/** Tables with a step each that are a log together, whatever another table of the same database tells of something else. */
const MOST_OF_A_LOG = 3;
const plainId = (name: string) => name.toLowerCase().replace(/[^\p{L}\d]/gu, "");
/** Round LM-C74: a workbook of tables that each hold a step of the cases, none of them an event log (or one, `beside` the others). */
function* stepSheets(sheets: readonly WorkbookSheet[], kind: string, beside = false, alone = false): Slices<WorkbookTable | null> {
  const parts = new Map<string, WorkbookSheet[]>();
  for (const sheet of sheets) { const key = headerKey(headerAndBody(sheet.rows).header); parts.set(key, [...parts.get(key) ?? [], sheet]); }
  if (parts.size < 2) return null;
  const tables = [...parts.values()].map((same): ParsedTable => ({ name: same.map((sheet) => sheet.name).join(", "), names: headerAndBody(same[0].rows).header.map((name) => name.trim()), rows: same.flatMap((sheet) => headerAndBody(sheet.rows).body) }));
  const telling = beside ? [] : tables.filter((table) => tellsSteps(table.names, table.rows.slice(0, 5000), table.name, tables.filter((other) => other !== table)));
  if (telling.length && (alone || tables.length < telling.length + MOST_OF_A_LOG)) return null;
  const made = yield* stepTablesCsvSlices(telling.length ? tables.filter((table) => !telling.includes(table)) : tables, alone);
  if (!made || alone && !made.lookups && !made.info.named) return null;
  // Round LM-C228: a company's orders, shipments, invoices and payments are its log, though its stock went "in" and "out"
  // and somebody logged in: those name no order. Such a table was opened by itself, with each order as a detail of it.
  if (telling.length && !(made.info.tables.length >= MOST_OF_A_LOG && telling.every((table) => (stepColumn(table.names) === undefined || suggestCsvColumns(table.names).caseColumn === undefined) && !table.names.some((name) => plainId(name) === plainId(made.info.caseColumn))))) return null;
  const sheetName = (name: string) => `the ${kind} “${name}”`, unused = new Set([...made.info.skipped, ...telling].map((table) => table.name));
  const others = [...parts.values()].filter((_, at) => unused.has(tables[at].name)).flat(), left = new Set(others);
  const steps = { ...made.info, skipped: [], ...(made.info.named ? { named: made.info.named.map((people) => ({ ...people, list: sheetName(people.list) })) } : {}), tables: made.info.tables.map((table) => ({ ...table, name: sheetName(table.name), ...(table.via ? { via: sheetName(table.via) } : {}) })) };
  const lookups = made.lookups && { ...made.lookups, added: made.lookups.added.map((added) => ({ ...added, name: sheetName(added.name), via: added.via && sheetName(added.via), ...(added.through ? { through: added.through.map(sheetName) } : {}) })) };
  return { parts: made.parts, opened: sheets.filter((sheet) => !left.has(sheet)).map((sheet) => sheet.name), rows: made.rows, others: others.map(sheetRowsOf), own: made.own, steps, ...(lookups ? { lookups } : {}) };
}
const sheetRowsOf = (sheet: WorkbookSheet) => ({ name: sheet.name, rows: filled(sheet.rows).length - 1 });

const MIDNIGHT = " 00:00:00";
/**
 * Round LM-C71: a workbook's days are numbers like its times, and read "2025-02-03 00:00:00". Beside a column of times
 * of day, a column of nothing but days is written as days, for the two to be joined as in a CSV file.
 */
function besideClocks(rows: string[][]): string[][] {
  const width = rows.reduce((most, row) => Math.max(most, row.length), 0), columns = Array.from({ length: width }, (_, index) => index);
  const all = (index: number, test: (text: string) => boolean) => { let some = false; for (const row of rows) { const text = row[index] ?? ""; if (text === "") continue; if (!test(text)) return false; some = true; } return some; };
  if (!columns.some((index) => all(index, looksLikeTimeOfDay))) return rows;
  const days = new Set(columns.filter((index) => all(index, (text) => text.length === 19 && text.endsWith(MIDNIGHT))));
  return days.size ? rows.map((row) => row.map((text, index) => days.has(index) ? text.slice(0, -MIDNIGHT.length) : text)) : rows;
}

/** The sheet that holds the log (see `xlsxTable`), as CSV text. */
export async function xlsxCsv(data: ArrayBuffer | Blob, sheet?: string): Promise<string> {
  return (await xlsxTable(data, sheet)).csv;
}
