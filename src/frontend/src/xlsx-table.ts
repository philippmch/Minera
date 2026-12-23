// Excel workbooks (.xlsx, .xlsm) open as logs: the sheet with the log is
// read in the browser and handed on as a CSV, so a sheet exported from an ERP
// or ticket system needs no "Save as CSV" step first (round KX). An .xlsx is a
// zip of XML parts; the cells, shared strings and date formats are all this
// reads. Date cells (numbers with a date format) become "YYYY-MM-DD HH:MM:SS".

import { unionPlan, type UnionNote } from "./csv-union";
import { looksLikeTimeOfDay } from "./csv-date-time";
import { rowsUnderHeader } from "./csv-preamble";
import { ABOUT, CUSTOM_PROPERTIES } from "./sheet-export";
import { inSlices, wholly, type Slices } from "./slices";
import { eachFileACase, fileColumnName } from "./csv-file-cases";
import { isEventTable, stepTablesCsvSlices, type StepTablesInfo } from "./step-tables";
import { joinedRows, lookupInfo, lookupNames, planLookups, type LookupInfo, type ParsedTable } from "./lookup-join";

interface ZipEntry { name: string; method: number; compressed: number; offset: number; }

const u16 = (bytes: Uint8Array, at: number) => bytes[at] | (bytes[at + 1] << 8);
const u32 = (bytes: Uint8Array, at: number) => (bytes[at] | (bytes[at + 1] << 8) | (bytes[at + 2] << 16) | (bytes[at + 3] << 24)) >>> 0;

export function zipEntries(bytes: Uint8Array): Map<string, ZipEntry> {
  let end = -1;
  for (let at = bytes.length - 22; at >= Math.max(0, bytes.length - 22 - 65535); at--)
    if (u32(bytes, at) === 0x06054b50) { end = at; break; }
  if (end < 0) throw new Error("the file is not a valid Excel workbook (.xlsx). Save the sheet as CSV (UTF-8) and open that file.");
  const count = u16(bytes, end + 10);
  let at = u32(bytes, end + 16);
  if (at === 0xffffffff || count === 0xffff) throw new Error("this workbook is too large to read in the browser. Save the sheet as CSV (UTF-8) and open that file.");
  const entries = new Map<string, ZipEntry>();
  const names = new TextDecoder();
  for (let i = 0; i < count && u32(bytes, at) === 0x02014b50; i++) {
    const nameLength = u16(bytes, at + 28), extra = u16(bytes, at + 30), comment = u16(bytes, at + 32);
    const name = names.decode(bytes.subarray(at + 46, at + 46 + nameLength));
    entries.set(name, { name, method: u16(bytes, at + 10), compressed: u32(bytes, at + 20), offset: u32(bytes, at + 42) });
    at += 46 + nameLength + extra + comment;
  }
  return entries;
}

export async function entryText(bytes: Uint8Array, entry: ZipEntry): Promise<string> {
  const local = entry.offset;
  if (u32(bytes, local) !== 0x04034b50) throw new Error("the workbook is damaged. Save the sheet as CSV (UTF-8) and open that file.");
  const start = local + 30 + u16(bytes, local + 26) + u16(bytes, local + 28);
  const data = bytes.subarray(start, start + entry.compressed);
  if (entry.method === 0) return new TextDecoder().decode(data);
  if (entry.method !== 8) throw new Error("the workbook uses a compression the browser cannot read. Save the sheet as CSV (UTF-8) and open that file.");
  if (typeof DecompressionStream === "undefined") throw new Error("this browser cannot read Excel files. Save the sheet as CSV (UTF-8) and open that file.");
  const stream = new Blob([data as Uint8Array<ArrayBuffer>]).stream().pipeThrough(new DecompressionStream("deflate-raw"));
  return await new Response(stream).text();
}

const ENTITY: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };
export function xmlText(text: string): string {
  return text.replace(/&(#x[0-9a-f]+|#\d+|amp|lt|gt|quot|apos);/gi, (whole, name: string) => {
    if (name[0] !== "#") return ENTITY[name.toLowerCase()] ?? whole;
    const code = name[1] === "x" || name[1] === "X" ? parseInt(name.slice(2), 16) : parseInt(name.slice(1), 10);
    return Number.isFinite(code) ? String.fromCodePoint(code) : whole;
  });
}

const attribute = (tag: string, name: string) => {
  const match = new RegExp(`\\s${name}="([^"]*)"`).exec(tag);
  return match ? xmlText(match[1]) : undefined;
};

/** The text of a string item: every <t> run, without phonetic hints. */
const runsText = (xml: string) => {
  let text = "";
  for (const match of xml.replace(/<rPh\b[\s\S]*?<\/rPh>/g, "").matchAll(/<t(?:\s[^>]*)?>([\s\S]*?)<\/t>|<t(?:\s[^>]*)?\/>/g)) text += xmlText(match[1] ?? "");
  return text;
};

export const BUILTIN_DATE_FORMATS = new Set([14, 15, 16, 17, 18, 19, 20, 21, 22, 27, 30, 36, 45, 46, 47, 50, 57]);
/** Whether a number format shows a date or time (quoted text and [colour] sections aside). */
export function isDateFormat(code: string): boolean {
  const bare = code.replace(/"[^"]*"/g, "").replace(/\\./g, "").replace(/\[[^\]]*\]/g, "");
  return /[dmyhs]/i.test(bare) && !/^general$/i.test(bare.trim());
}

const BUILTIN_CLOCK_FORMATS = new Set([18, 19, 20, 21, 45, 47]), BUILTIN_ELAPSED_FORMATS = new Set([46]);
/** What a cell's number stands for by its format: a day (with a time or not), a time of day, an amount of time ("[h]:mm"), or false for a number. */
export type NumberShown = "date" | "clock" | "elapsed" | false;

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
/** An Excel date serial as "YYYY-MM-DD HH:MM:SS" (".mmm" when it has milliseconds). */
export function excelDate(serial: number, date1904 = false): string {
  const epoch = date1904 ? Date.UTC(1904, 0, 1) : Date.UTC(1899, 11, 30);
  const date = new Date(epoch + Math.round(serial * 86400000));
  const day = `${date.getUTCFullYear()}-${two(date.getUTCMonth() + 1)}-${two(date.getUTCDate())}`;
  const ms = date.getUTCMilliseconds();
  return `${day} ${two(date.getUTCHours())}:${two(date.getUTCMinutes())}:${two(date.getUTCSeconds())}${ms ? "." + String(ms).padStart(3, "0") : ""}`;
}

/** A cell's number as it is shown: a day and time, "08:04:00" for a time of day, "36:15:00" for an amount of time. */
export function shownNumber(serial: number, shown: Exclude<NumberShown, false>, date1904 = false): string {
  // A whole date shown by its time alone keeps its day.
  if (shown === "date" || serial < 0 || (shown === "clock" && serial >= 2)) return excelDate(serial, date1904);
  const seconds = Math.round(serial * 86400) - (shown === "clock" && serial >= 1 ? 86400 : 0);
  return `${two(Math.floor(seconds / 3600))}:${two(Math.floor(seconds / 60) % 60)}:${two(seconds % 60)}`;
}

const columnIndex = (reference: string) => {
  let index = 0;
  for (const char of reference.toUpperCase()) {
    const code = char.charCodeAt(0);
    if (code < 65 || code > 90) break;
    index = index * 26 + (code - 64);
  }
  return index - 1;
};

/** A sheet's rows of cell texts, in sheet order (gaps as empty cells). */
export function sheetRows(sheet: string, shared: readonly string[], dates: readonly NumberShown[], date1904 = false): string[][] {
  const rows: string[][] = [];
  for (const row of sheet.matchAll(/<row\b[^>]*?(?:\/>|>([\s\S]*?)<\/row>)/g)) {
    const cells: string[] = [];
    let next = 0;
    for (const cell of (row[1] ?? "").matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
      const tag = " " + cell[1], body = cell[2] ?? "";
      const reference = attribute(tag, "r");
      const index = reference ? columnIndex(reference) : next;
      next = index + 1;
      const type = attribute(tag, "t") ?? "n";
      const value = /<v>([\s\S]*?)<\/v>/.exec(body)?.[1];
      let text = "";
      if (type === "s") text = value === undefined ? "" : shared[Number(value)] ?? "";
      else if (type === "inlineStr") text = runsText(/<is>([\s\S]*?)<\/is>/.exec(body)?.[1] ?? "");
      else if (type === "b") text = value === "1" ? "TRUE" : value === "0" ? "FALSE" : "";
      else if (value !== undefined) {
        text = xmlText(value);
        const number = Number(text), shown = dates[Number(attribute(tag, "s") ?? 0)];
        if (type === "n" && text !== "" && Number.isFinite(number) && shown) text = shownNumber(number, shown, date1904);
      }
      while (cells.length < index) cells.push("");
      cells[index] = text;
    }
    rows.push(cells);
  }
  while (rows.length && rows[rows.length - 1].every((text) => text === "")) rows.pop();
  return rows;
}

const csvCell = (text: string) => /[",\r\n]/.test(text) || text !== text.trim() ? `"${text.replace(/"/g, '""')}"` : text;

/** Rows as CSV, from the first row with a value (the header) on, every row as wide as the widest. */
export function rowsCsv(rows: readonly string[][]): string {
  const start = rows.findIndex((row) => row.some((text) => text !== ""));
  if (start < 0) return "";
  const body = rows.slice(start);
  // A loop, not Math.max(...rows): a spread of 262,000 rows overflows the stack.
  let width = 0;
  for (const row of body) width = Math.max(width, row.length);
  return body.map((row) => Array.from({ length: width }, (_, i) => csvCell(row[i] ?? "")).join(",")).join("\n") + "\n";
}

/** One sheet of a workbook: its name, whether Excel hides it, and its rows. */
export interface WorkbookSheet { name: string; hidden: boolean; rows: string[][]; }

/** What `xlsxTable` opened: the CSV, the sheets it holds, its data rows, and the workbook's other sheets with data. */
export interface WorkbookTable {
  csv: string;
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
  /** Round LM-C99: the column with each row's sheet, where each sheet is a case. */
  byFile?: string;
}

const filled = (rows: readonly string[][]) => rows.filter((row) => row.some((text) => text !== ""));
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
export async function workbookAbout(data: ArrayBuffer): Promise<string> {
  const bytes = new Uint8Array(data), entry = zipEntries(bytes).get(CUSTOM_PROPERTIES);
  if (!entry) return "";
  const property = [...(await entryText(bytes, entry)).matchAll(/<property\b([^>]*)>([\s\S]*?)<\/property>/g)].find((match) => attribute(`<property ${match[1]}>`, "name") === ABOUT);
  return property ? xmlText(/<vt:lpwstr>([\s\S]*?)<\/vt:lpwstr>/.exec(property[2])?.[1] ?? "") : "";
}

/** Every worksheet of a workbook, in workbook order. */
export async function workbookSheets(data: ArrayBuffer): Promise<WorkbookSheet[]> {
  const bytes = new Uint8Array(data);
  const entries = zipEntries(bytes);
  const read = async (name: string) => { const entry = entries.get(name); return entry ? entryText(bytes, entry) : ""; };
  const workbook = await read("xl/workbook.xml");
  if (!workbook) throw new Error("the file is not a valid Excel workbook (.xlsx). Save the sheet as CSV (UTF-8) and open that file.");
  const date1904 = /<workbookPr\b[^>]*\sdate1904="(1|true)"/.test(workbook);
  const rels = await read("xl/_rels/workbook.xml.rels");
  const targets = new Map<string, string>();
  for (const match of rels.matchAll(/<Relationship\s[^>]*>/g)) {
    const id = attribute(match[0], "Id"), target = attribute(match[0], "Target");
    if (id && target) targets.set(id, target.startsWith("/") ? target.slice(1) : `xl/${target}`);
  }
  const shared = [...(await read("xl/sharedStrings.xml")).matchAll(/<si>([\s\S]*?)<\/si>|<si\/>/g)].map((match) => runsText(match[1] ?? ""));
  const dates = dateStyles(await read("xl/styles.xml"));
  const sheets: WorkbookSheet[] = [];
  for (const match of workbook.matchAll(/<sheet\s[^>]*>/g)) {
    const path = targets.get(attribute(match[0], "r:id") ?? "") ?? "";
    if (!entries.has(path)) continue;
    const state = attribute(match[0], "state");
    sheets.push({ name: attribute(match[0], "name") ?? path, hidden: state === "hidden" || state === "veryHidden", rows: sheetRows(await read(path), shared, dates, date1904) });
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
export async function xlsxTable(data: ArrayBuffer, sheet?: string): Promise<WorkbookTable> {
  return inSlices(sheetsTableSlices(await workbookSheets(data), sheet));
}

/** Round LM-C63: the same for the sheets of any workbook (.xls, .ods, a web page's tables). */
export const sheetsTable = (all: readonly WorkbookSheet[], sheet?: string, kind?: "sheet" | "table"): WorkbookTable => wholly(sheetsTableSlices(all, sheet, kind));
export function* sheetsTableSlices(all: readonly WorkbookSheet[], sheet?: string, kind: "sheet" | "table" = "sheet"): Slices<WorkbookTable> {
  const full = all.filter((candidate) => filled(candidate.rows).length >= 2);
  // Round LM-C88: "Case movements 2025" over the header of a sheet kept its columns from being told, and from being joined
  // with the patients' sheet by their id. A sheet that opens alone is handed over with its titles, which the app names.
  const withData = full.length > 1 ? full.map((sheet) => { const rows = rowsUnderHeader(filled(sheet.rows)); return rows && rows.length >= 2 ? { ...sheet, rows } : sheet; }) : full;
  if (!withData.length) throw new Error("the workbook has no sheet with a header row and data. Save the sheet with the log as CSV (UTF-8) and open that file.");
  let chosen: WorkbookSheet[], union: UnionNote | undefined;
  const named = sheet === undefined ? undefined : withData.find((candidate) => candidate.name === sheet);
  if (sheet !== undefined && !named) throw new Error(`the workbook has no sheet “${sheet}” with a header row and data.`);
  if (named) chosen = [named];
  else {
    const own = withData.filter((candidate) => !candidate.hidden), aligned = kind === "sheet" && own.length > 1 ? sheetsUnderOneHeader(own) : null, visible = aligned?.sheets ?? own;
    union = aligned?.note;
    const stepped = visible.length > 1 ? yield* stepSheets(visible, kind) : null;
    if (stepped) return stepped;
    const pool = visible.length ? visible : withData;
    let best = pool[0], bestScore = sheetLogScore(best.rows);
    for (const candidate of pool.slice(1)) { const score = sheetLogScore(candidate.rows); if (better(score, bestScore)) { best = candidate; bestScore = score; } }
    const key = headerKey(headerAndBody(best.rows).header);
    chosen = bestScore[0] ? pool.filter((candidate) => headerKey(headerAndBody(candidate.rows).header) === key) : [best];
  }
  let header = headerAndBody(chosen[0].rows).header;
  let body = besideClocks(chosen.flatMap((part) => headerAndBody(part.rows).body));
  // Round LM-C99: a sheet a case (a checklist an order): the sheet's name is the case of its rows.
  const parts = chosen.length > 1 && kind === "sheet" ? chosen.map((part) => ({ name: part.name, rows: headerAndBody(part.rows).body })) : [];
  const byFile = parts.length && eachFileACase(header, parts.map((part) => ({ name: part.name, rows: part.rows.slice(0, 500) }))) ? fileColumnName(header, "Sheet") : undefined;
  if (byFile !== undefined) {
    const of = parts.flatMap((part) => part.rows.map(() => part.name));
    header = [byFile, ...header];
    body = body.map((row, at) => [of[at], ...row]);
  }
  const opened = new Set(chosen.map((part) => part.name)), told = union && opened.size > 1 ? { union } : {};
  let others = withData.filter((candidate) => !candidate.hidden && !opened.has(candidate.name));
  // Round LM-C29: a sheet with a row per case (or customer, product) beside the events adds its columns to them,
  // unless one sheet was asked for.
  if (!named && others.length) {
    const width = Math.max(header.length, ...body.slice(0, 200).map((row) => row.length));
    const names = Array.from({ length: width }, (_, i) => header[i] ?? "");
    const tables: ParsedTable[] = others.map((other) => { const { header: otherHeader, body: rows } = headerAndBody(other.rows); return { name: other.name, names: otherHeader.map((name) => name.trim()), rows }; });
    const plan = planLookups(names, body.slice(0, 5000), tables, chosen.map((part) => `“${part.name}”`).join(", "));
    if (plan.steps.length) {
      const matched = plan.steps.map(() => 0);
      const rows = joinedRows(plan, body, matched);
      const used = new Set(plan.steps.map((step) => step.table.name));
      others = others.filter((other) => !used.has(other.name));
      const info = lookupInfo(plan, chosen.map((part) => part.name).join(", "), body.length, matched);
      info.added = info.added.map((added) => ({ ...added, name: `the ${kind} “${added.name}”`, via: added.via && `the ${kind} “${added.via}”` }));
      info.skipped = [];
      return { csv: rowsCsv([[...names, ...lookupNames(plan)], ...rows]), opened: chosen.map((part) => part.name), rows: body.length, others: others.map(sheetRowsOf), lookups: info, own: names.length, ...told, ...(byFile !== undefined ? { byFile } : {}) };
    }
    // Round LM-C74: the events beside sheets with more of the cases' steps (their payments).
    const stepped = isEventTable(names, body.slice(0, 5000)) ? yield* stepSheets(withData.filter((candidate) => !candidate.hidden), kind, true) : null;
    if (stepped) return stepped;
  }
  const titled = chosen.length === 1 ? full.find((sheet) => sheet.name === chosen[0].name) : undefined, whole = titled && titled.rows !== chosen[0].rows ? headerAndBody(titled.rows) : null;
  return {
    csv: rowsCsv(whole ? [whole.header, ...besideClocks(whole.body)] : [header, ...body]),
    opened: chosen.map((part) => part.name),
    rows: body.length,
    others: others.map(sheetRowsOf),
    ...told,
    ...(byFile !== undefined ? { byFile } : {}),
  };
}
/**
 * Round LM-C87: a sheet a month where some months have a column more, or two in another order: their rows under one
 * header. A sheet that mostly repeats another's rows (the raw export beside its worked-over copy) is no part of it.
 */
function sheetsUnderOneHeader(sheets: readonly WorkbookSheet[]): { sheets: WorkbookSheet[]; note: UnionNote } | null {
  const read = sheets.map((sheet) => { const { header, body } = headerAndBody(sheet.rows), names = JSON.parse(headerKey(header)) as string[]; return { names, rows: body.slice(0, 5000), delimiter: ",", body }; });
  const plan = unionPlan(read, sheets.map((sheet) => `“${sheet.name}”`));
  if (!plan || plan.note.renamed.length) return null;
  const held = new Map<string, number>(), written = [...sheets];
  for (const { index, from } of plan.members) {
    const rows = read[index].body.map((row) => from.map((at) => at < 0 ? "" : row[at] ?? ""));
    const keys = rows.map((row) => JSON.stringify(plan.common.map((at) => row[at])));
    // Sheets of the same columns are taken as they are, as before.
    const again = keys.filter((key) => held.has(key) && held.get(key) !== index).length;
    if (again * 2 > keys.length) return null;
    keys.forEach((key) => held.set(key, index));
    written[index] = { ...sheets[index], rows: [plan.names, ...rows] };
  }
  return { sheets: written, note: plan.note };
}
/** Round LM-C74: a workbook of tables that each hold a step of the cases, none of them an event log (or one, `beside` the others). */
function* stepSheets(sheets: readonly WorkbookSheet[], kind: string, beside = false): Slices<WorkbookTable | null> {
  const parts = new Map<string, WorkbookSheet[]>();
  for (const sheet of sheets) { const key = headerKey(headerAndBody(sheet.rows).header); parts.set(key, [...parts.get(key) ?? [], sheet]); }
  if (parts.size < 2) return null;
  const tables = [...parts.values()].map((same): ParsedTable => ({ name: same.map((sheet) => sheet.name).join(", "), names: headerAndBody(same[0].rows).header.map((name) => name.trim()), rows: same.flatMap((sheet) => headerAndBody(sheet.rows).body) }));
  if (!beside && tables.some((table) => isEventTable(table.names, table.rows.slice(0, 5000)))) return null;
  const made = yield* stepTablesCsvSlices(tables);
  if (!made) return null;
  const sheetName = (name: string) => `the ${kind} “${name}”`, unused = new Set(made.info.skipped.map((table) => table.name));
  const others = [...parts.values()].filter((_, at) => unused.has(tables[at].name)).flat(), left = new Set(others);
  const steps = { ...made.info, skipped: [], tables: made.info.tables.map((table) => ({ ...table, name: sheetName(table.name), ...(table.via ? { via: sheetName(table.via) } : {}) })) };
  const lookups = made.lookups && { ...made.lookups, added: made.lookups.added.map((added) => ({ ...added, name: sheetName(added.name), via: added.via && sheetName(added.via) })) };
  return { csv: made.parts.join(""), opened: sheets.filter((sheet) => !left.has(sheet)).map((sheet) => sheet.name), rows: made.rows, others: others.map(sheetRowsOf), own: made.own, steps, ...(lookups ? { lookups } : {}) };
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
export async function xlsxCsv(data: ArrayBuffer, sheet?: string): Promise<string> {
  return (await xlsxTable(data, sheet)).csv;
}
