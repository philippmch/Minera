// Tables out of the app (round LM-C13). The statistics Minera shows (the
// activities, variants, resources, handovers, waits and case durations) could
// only be read off the screen: a report or a follow-up in Excel meant typing
// them over. Each table now copies to the clipboard (tab-separated, numbers in
// the reader's own decimal style, so a paste into Excel or Google Sheets lands
// in cells and columns of numbers) and downloads as an Excel workbook (.xlsx),
// where counts are numbers, durations are hours, shares are percentages and
// times are dates, whatever the reader's locale (a CSV opened in a German
// Excel splits on semicolons, so a comma CSV lands in one column).
//
// The workbook is written here, without a library: an .xlsx is a zip of a few
// XML parts, each deflated where the browser offers CompressionStream (stored
// otherwise).

import { bytesOf, pack, type Pieces } from "./pack";
import { turnTaker, wholly, type Slices } from "./slices";

/** How a column's values are written and shown. */
export type SheetColumnKind = "text" | "count" | "number" | "hours" | "percent" | "date";

export interface SheetColumn {
  header: string;
  kind?: SheetColumnKind;
  /** Round LM-C293: hours that were worked: they stay hours where the cases' own durations are in days (sheet-days.ts). */
  worked?: true;
}

/**
 * A cell: text, a number (a share for "percent", 0.25 = 25 %; hours for
 * "hours"), a wall-clock date as epoch ms (for "date"; `{ date }` in any
 * column), or nothing.
 */
export type SheetCell = string | number | { date: number } | null | undefined;

export interface SheetTable {
  /** The sheet's name (shortened to Excel's 31 characters, without : \ / ? * [ ]). */
  name: string;
  columns: readonly SheetColumn[];
  rows: Iterable<readonly SheetCell[]>;
  /** Round LM-C14: how many rows `rows` gives, when known, for the progress of a big workbook. */
  size?: number;
  /** Round LM-C292: what the sheet holds, in a line, for the workbook's first page. */
  about?: string;
  /** Round LM-C293: what each row's numbers are, where that differs by row and not by column: "Cases" above "Typical duration" read 986.00. */
  lines?: readonly (SheetColumnKind | undefined)[];
}

/**
 * Round LM-C292: a first page for a workbook that is sent on: whoever got only the file saw a sheet "Activities" and forty
 * more, and nowhere which log they are of, which of its cases were left out, or what a sheet holds. The rows are a word and
 * the lines beside it; the list of the sheets, each a link, comes below them.
 */
export interface WorkbookCover {
  title: string;
  rows: readonly { head: string; lines: readonly string[] }[];
  /** Round LM-C293: behind the tables: a file with one table opens on it. */
  last?: boolean;
}

/** Round LM-C14: how far a workbook is written: rows written, of `total` (null when a table does not say). */
export interface XlsxProgress { rows: number; total: number | null; }

export interface XlsxOptions {
  /** Round LM-C105: what the workbook says of itself to Minera, kept where Excel keeps a document's own properties. */
  about?: string;
  cover?: WorkbookCover;
  onProgress?: (progress: XlsxProgress) => void;
  signal?: AbortSignal;
}

/** Rows an Excel sheet holds below its header. */
export const EXCEL_MAX_ROWS = 1_048_575;
/** Characters an Excel cell holds. */
export const EXCEL_MAX_CELL = 32_767;

const STYLE: Record<SheetColumnKind, number> = { text: 0, count: 2, number: 3, hours: 3, percent: 4, date: 5 };
const HEADER_STYLE = 1;
/** The first page's title, words in front, texts and links. */
const TITLE_STYLE = 6, FRONT_STYLE = 7, TEXT_STYLE = 8, LINK_STYLE = 9;
/** Round LM-C293: a date in a column that has no times of day: a log of dates alone read "2025-09-01 00:00:00" in every row. */
const DAY_STYLE = 10, DAY = 86_400_000;
const timeOf = (value: SheetCell, kind: SheetColumnKind): number | null => typeof value === "object" && value ? value.date : kind === "date" && typeof value === "number" ? value : null;
/** Whether the dates of column `i` name no time of day, as far as its first rows show; a later one with a time is written with it all the same. */
const daysAlone = (rows: readonly (readonly SheetCell[])[], i: number, kind: SheetColumnKind): boolean => {
  const times = rows.flatMap((row) => { const time = timeOf(row[i], kind); return time !== null && Number.isFinite(time) ? [time] : []; });
  return times.length > 0 && times.every((time) => time % DAY === 0);
};

const STYLES_XML = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><numFmts count="3"><numFmt numFmtId="164" formatCode="0.0%"/><numFmt numFmtId="165" formatCode="yyyy-mm-dd hh:mm:ss"/><numFmt numFmtId="166" formatCode="yyyy-mm-dd"/></numFmts><fonts count="4"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="16"/><name val="Calibri"/></font><font><u/><sz val="11"/><color rgb="FF1F5FA8"/><name val="Calibri"/></font></fonts><fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills><borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="11"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1"/><xf numFmtId="3" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/><xf numFmtId="4" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/><xf numFmtId="164" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/><xf numFmtId="165" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/><xf numFmtId="0" fontId="2" fillId="0" borderId="0" xfId="0" applyFont="1"/><xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1" applyAlignment="1"><alignment vertical="top"/></xf><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0" applyAlignment="1"><alignment vertical="top" wrapText="1"/></xf><xf numFmtId="0" fontId="3" fillId="0" borderId="0" xfId="0" applyFont="1" applyAlignment="1"><alignment vertical="top"/></xf><xf numFmtId="166" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/></cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>`;

/** Text as XML character data: markup escaped, characters XML cannot hold dropped, cut to what a cell holds. */
export function xmlEscape(text: string): string {
  const cut = text.length > EXCEL_MAX_CELL ? text.slice(0, EXCEL_MAX_CELL) : text;
  // Most cells hold nothing to escape (round LM-C14: one test instead of five replacements per cell).
  // eslint-disable-next-line no-control-regex
  if (!/[&<>"\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/.test(cut)) return cut;
  // eslint-disable-next-line no-control-regex
  return cut.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/g, "")
    .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

/** "A", "B", ..., "Z", "AA", ... for a column index from 0. */
export function columnLetters(index: number): string {
  let letters = "";
  for (let n = index + 1; n > 0; n = Math.floor((n - 1) / 26)) letters = String.fromCharCode(65 + ((n - 1) % 26)) + letters;
  return letters;
}

/** A sheet name Excel accepts, unique among `taken`. */
export function sheetName(name: string, taken: ReadonlySet<string> = new Set()): string {
  const base = (name.replace(/[:\\/?*[\]]/g, " ").replace(/^'+|'+$/g, "").trim() || "Sheet").slice(0, 31);
  let candidate = base;
  for (let n = 2; [...taken].some((other) => other.toLowerCase() === candidate.toLowerCase()); n++) candidate = `${base.slice(0, 31 - String(n).length - 1)} ${n}`;
  return candidate;
}

/** Excel's serial day of a wall-clock time given as epoch ms (its UTC fields are the wall clock). */
export function excelSerial(wallMs: number): number {
  return (wallMs - Date.UTC(1899, 11, 30)) / 86_400_000;
}

/** Epoch ms whose UTC fields are a timestamp text's own wall clock ("2024-03-01T09:30:00+01:00" -> 09:30), or null. */
export function wallClockMs(timestamp: string | null | undefined): number | null {
  if (!timestamp) return null;
  const match = /^(\d{4})-(\d\d)-(\d\d)(?:[T ](\d\d):(\d\d)(?::(\d\d)(?:\.(\d+))?)?)?/.exec(timestamp.trim());
  if (!match) return null;
  const ms = match[7] ? Math.round(Number(`0.${match[7]}`) * 1000) : 0;
  const time = Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]), Number(match[4] ?? 0), Number(match[5] ?? 0), Number(match[6] ?? 0), ms);
  return Number.isFinite(time) ? time : null;
}

/**
 * Round NM: the workbook's texts, each kept once and named by its number in the cells: a million events have a few
 * hundred steps, people and teams, and writing each out in every row made the file four times as long before it was
 * compressed. A column with more different texts than this (times, remarks) has the further ones in its cells.
 */
const MOST_SHARED = 10_000;
class SharedTexts {
  readonly #cells = new Map<string, string>();
  /** The rest of a cell that holds the text; null where the column has too many already. */
  cell(text: string, column: { shared: number }): string | null {
    let cell = this.#cells.get(text);
    if (cell === undefined) {
      if (column.shared >= MOST_SHARED) return null;
      column.shared++;
      this.#cells.set(text, cell = `" t="s"><v>${this.#cells.size}</v></c>`);
    }
    return cell;
  }
  *xml(): Generator<string> {
    yield `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" uniqueCount="${this.#cells.size}">`;
    for (const text of this.#cells.keys()) yield `<si><t xml:space="preserve">${xmlEscape(text)}</t></si>`;
    yield "</sst>";
  }
}

/** A column as its cells are written: how many texts of its own it shares, and its last cell, which often comes again (a case's values on each of its events). */
interface ColumnCells { kind: SheetColumnKind; days: boolean; shared: number; value: SheetCell; cell: string; }

/** A cell from its reference on (`<c r="B7` and this), or "" for an empty one. */
function cellRest(value: SheetCell, column: ColumnCells, texts: SharedTexts): string {
  if (value === null || value === undefined || value === "") return "";
  if (value === column.value) return column.cell;
  let cell = "";
  const time = timeOf(value, column.kind);
  if (time !== null) { if (Number.isFinite(time)) cell = `" s="${column.days && time % DAY === 0 ? DAY_STYLE : STYLE.date}"><v>${excelSerial(time)}</v></c>`; }
  else if (typeof value === "number") { if (Number.isFinite(value)) cell = `" s="${STYLE[column.kind]}"><v>${value}</v></c>`; }
  else cell = texts.cell(value as string, column) ?? `" t="inlineStr"><is><t xml:space="preserve">${xmlEscape(value as string)}</t></is></c>`;
  column.value = value;
  return column.cell = cell;
}

/** The first rows, by which a column's width and its dates are set. */
const SAMPLED = 200;
const WIDTH: Record<SheetColumnKind, number> = { text: 12, count: 10, number: 12, hours: 12, percent: 10, date: 20 };

/** Round LM-C292: printed, a table is as wide as the page, with its headings and the sheet's name on each; it ran over as many pages side by side as it had columns to spare. */
const FIT_TO_WIDTH = `<sheetPr><pageSetUpPr fitToPage="1"/></sheetPr>`;
const PAGE = `<pageMargins left="0.5" right="0.5" top="0.6" bottom="0.6" header="0.3" footer="0.3"/><pageSetup paperSize="9" orientation="landscape" fitToWidth="1" fitToHeight="0"/><headerFooter><oddFooter>&amp;L&amp;A&amp;RPage &amp;P of &amp;N</oddFooter></headerFooter>`;

/** A sheet's name in a reference: 'Waits for “A”'!A1. */
const referred = (name: string) => `'${name.replace(/'/g, "''")}'`;

/** The first page. Written after the sheets, as only then their rows are counted. */
function coverXml({ title, rows }: WorkbookCover, sheets: readonly { name: string; about?: string; rows: number }[]): string {
  let r = 0;
  const cell = (column: string, text: string, style: number) => text ? `<c r="${column}${r}" t="inlineStr" s="${style}"><is><t xml:space="preserve">${xmlEscape(text)}</t></is></c>` : "", row = (cells: () => string) => { r++; return `<row r="${r}">${cells()}</row>`; };
  const links: string[] = [], body = [row(() => cell("A", title, TITLE_STYLE)), row(() => "")];
  for (const { head, lines } of rows) {
    if (!lines.length) continue;
    body.push(...lines.map((line, at) => row(() => cell("A", at ? "" : head, FRONT_STYLE) + cell("B", line, TEXT_STYLE))), row(() => ""));
  }
  body.push(row(() => COVER_LIST.map((text, at) => cell("ABC"[at], text, HEADER_STYLE)).join("")));
  for (const { name, about = "", rows: held } of sheets) body.push(row(() => {
    links.push(`<hyperlink ref="A${r}" location="${xmlEscape(`${referred(name)}!A1`)}" display="${xmlEscape(name)}"/>`);
    return cell("A", name, LINK_STYLE) + cell("B", about, TEXT_STYLE) + `<c r="C${r}" s="${STYLE.count}"><v>${held}</v></c>`;
  }));
  const wide = Math.max(12, ...rows.map(({ head }) => head.length + 2), ...sheets.map(({ name }) => name.length + 2));
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">${FIT_TO_WIDTH}<sheetViews><sheetView showGridLines="0" workbookViewId="0"/></sheetViews><sheetFormatPr defaultRowHeight="15"/>`
    + `<cols><col min="1" max="1" width="${wide}" customWidth="1"/><col min="2" max="2" width="100" customWidth="1"/><col min="3" max="3" width="10" customWidth="1"/></cols><sheetData>${body.join("")}</sheetData>${links.length ? `<hyperlinks>${links.join("")}</hyperlinks>` : ""}${PAGE}</worksheet>`;
}

/** The sheet's XML, in parts (a big log is millions of cells). */
function* sheetXml(table: SheetTable, written: { rows: number }, texts: SharedTexts): Generator<string> {
  const kinds = table.columns.map((column) => column.kind ?? "text");
  let widths = table.columns.map((column, i) => Math.max(WIDTH[kinds[i]], Math.min(60, column.header.length + 2)));
  // Column widths from the first rows: text columns as wide as their longer values (up to 60).
  const sample: (readonly SheetCell[])[] = [];
  const iterator = table.rows[Symbol.iterator]();
  for (let next = iterator.next(); !next.done; next = iterator.next()) {
    sample.push(next.value);
    if (sample.length >= SAMPLED) break;
  }
  widths = widths.map((width, i) => kinds[i] !== "text" ? width
    : Math.max(width, Math.min(60, ...sample.map((row) => typeof row[i] === "string" ? (row[i] as string).length + 2 : 0))));
  const last = columnLetters(Math.max(0, table.columns.length - 1));
  yield `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">`
    + `${FIT_TO_WIDTH}<sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>`
    + `<sheetFormatPr defaultRowHeight="15"/><cols>${widths.map((width, i) => `<col min="${i + 1}" max="${i + 1}" width="${width}" customWidth="1"/>`).join("")}</cols><sheetData>`;
  const letters = table.columns.map((_, i) => columnLetters(i));
  yield `<row r="1">${table.columns.map((column, i) => `<c r="${letters[i]}1" t="inlineStr" s="${HEADER_STYLE}"><is><t xml:space="preserve">${xmlEscape(column.header)}</t></is></c>`).join("")}</row>`;
  const columns = kinds.map((kind, i): ColumnCells => ({ kind, days: daysAlone(sample, i, kind), shared: 0, value: null, cell: "" })), opens = letters.map((letter) => `<c r="${letter}`);
  let r = 1, chunk = "";
  const write = (row: readonly SheetCell[]) => {
    r++;
    if (r - 1 > EXCEL_MAX_ROWS) throw new Error(`“${table.name}” has more than ${EXCEL_MAX_ROWS.toLocaleString("en-US")} rows, more than an Excel sheet holds. Download it as CSV instead.`);
    chunk += `<row r="${r}">`;
    const kind = table.lines?.[r - 2];
    for (let i = 0; i < columns.length; i++) { const rest = cellRest(row[i], kind && i ? { ...columns[i], kind, value: null } : columns[i], texts); if (rest) chunk += opens[i] + r + rest; }
    chunk += "</row>";
    written.rows++;
  };
  for (const row of sample) write(row);
  for (let next = iterator.next(); !next.done; next = iterator.next()) {
    write(next.value);
    if (chunk.length > 1 << 19) { yield chunk; chunk = ""; }
  }
  yield chunk + `</sheetData>${r > 1 ? `<autoFilter ref="A1:${last}${r}"/>` : ""}${PAGE}</worksheet>`;
}

// --- zip ---------------------------------------------------------------------------------------

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

export function crc32(parts: readonly Uint8Array[]): number {
  let crc = 0xffffffff;
  for (const bytes of parts) for (let i = 0; i < bytes.length; i++) crc = CRC_TABLE[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

/** A file of the archive: its bytes, or text written as UTF-8 (see pack.ts). */
export interface ZipPart { name: string; data: Pieces; }

/** A zip archive of the parts (deflated where the browser can, stored otherwise). */
export async function zipBlob(parts: readonly ZipPart[], type = "application/zip"): Promise<Blob> {
  const encoder = new TextEncoder();
  const out: Uint8Array[] = [], central: Uint8Array[] = [];
  let offset = 0;
  for (const part of parts) {
    const name = encoder.encode(part.name);
    const deflated = await pack(part.data), plain: Uint8Array[] = [];
    if (!deflated) for await (const bytes of bytesOf(part.data)) plain.push(bytes);
    const size = deflated ? deflated.size : plain.reduce((sum, bytes) => sum + bytes.length, 0);
    const crc = deflated ? deflated.crc : crc32(plain);
    const method = deflated ? 8 : 0;
    const body = deflated ? [deflated.packed] : plain;
    const stored = deflated ? deflated.packed.length : size;
    if (size > 0xfffffffe || offset > 0xfffffffe) throw new Error("the workbook is too large for Excel. Download the log as CSV instead.");
    const local = new DataView(new ArrayBuffer(30));
    local.setUint32(0, 0x04034b50, true); local.setUint16(4, 20, true); local.setUint16(6, 0x0800, true); local.setUint16(8, method, true);
    local.setUint16(10, 0, true); local.setUint16(12, 0x21, true); local.setUint32(14, crc, true); local.setUint32(18, stored, true);
    local.setUint32(22, size, true); local.setUint16(26, name.length, true); local.setUint16(28, 0, true);
    const entry = new DataView(new ArrayBuffer(46));
    entry.setUint32(0, 0x02014b50, true); entry.setUint16(4, 20, true); entry.setUint16(6, 20, true); entry.setUint16(8, 0x0800, true);
    entry.setUint16(10, method, true); entry.setUint16(12, 0, true); entry.setUint16(14, 0x21, true); entry.setUint32(16, crc, true);
    entry.setUint32(20, stored, true); entry.setUint32(24, size, true); entry.setUint16(28, name.length, true);
    entry.setUint32(42, offset, true);
    out.push(new Uint8Array(local.buffer), name, ...body);
    central.push(new Uint8Array(entry.buffer), name);
    offset += 30 + name.length + stored;
  }
  const centralSize = central.reduce((sum, bytes) => sum + bytes.length, 0);
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true); end.setUint16(8, parts.length, true); end.setUint16(10, parts.length, true);
  end.setUint32(12, centralSize, true); end.setUint32(16, offset, true);
  return new Blob([...out, ...central, new Uint8Array(end.buffer)] as Uint8Array<ArrayBuffer>[], { type });
}

export const XLSX_TYPE = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";

/** Round LM-C105: where a workbook of a log says which of its columns are which, and the property's name. */
export const CUSTOM_PROPERTIES = "docProps/custom.xml", ABOUT = "Minera log";

/** The first page's own name among the sheets. */
export const COVER_NAME = "About";
/** The headings of its list of sheets, by which such a workbook is known when it is opened again. */
export const COVER_LIST = ["Sheet", "What it holds", "Rows"] as const;

/** The tables as an Excel workbook, one sheet each, in order. */
export async function xlsxBlob(tables: readonly SheetTable[], options: XlsxOptions = {}): Promise<Blob> {
  if (!tables.length) throw new Error("there is no table to write.");
  const { onProgress, signal, cover } = options;
  const taken = new Set<string>(cover ? [COVER_NAME] : []);
  const own = tables.map((table) => { const name = sheetName(table.name, taken); taken.add(name); return name; }), names = !cover ? own : cover.last ? [...own, COVER_NAME] : [COVER_NAME, ...own];
  const text = (xml: string) => [xml];
  // Round LM-C14: the sheets are written a piece at a time, letting the page
  // breathe (and say how far it got) between pieces: 900,000 events froze the
  // tab for 13 seconds under a "Writing…" that could not change.
  const total = tables.every((table) => table.size !== undefined) ? tables.reduce((sum, table) => sum + (table.size ?? 0), 0) : null;
  const written = { rows: 0 };
  // Round NM: and each piece is compressed while the next one is written (see pack.ts), never all of them held.
  const shared = new SharedTexts(), turn = turnTaker(signal);
  let told = Date.now();
  const held: number[] = [];
  async function* sheet(table: SheetTable) {
    const before = written.rows;
    for (const xml of sheetXml(table, written, shared)) {
      yield xml;
      if (Date.now() - told > 60) { onProgress?.({ rows: written.rows, total }); told = Date.now(); }
      await turn();
    }
    held.push(written.rows - before);
    if (table === tables[tables.length - 1]) onProgress?.({ rows: written.rows, total });
    signal?.throwIfAborted();
  }
  const first = cover && !cover.last ? 2 : 1, sheets = tables.map((table, i): ZipPart => ({ name: `xl/worksheets/sheet${i + first}.xml`, data: sheet(table) }));
  function* coverPage() { yield coverXml(cover!, tables.map(({ about }, i) => ({ name: own[i], about, rows: held[i] }))); }
  if (cover) sheets.push({ name: `xl/worksheets/sheet${cover.last ? names.length : 1}.xml`, data: coverPage() });
  const printed = `<definedNames>${own.map((name, i) => `<definedName name="_xlnm.Print_Titles" localSheetId="${i + first - 1}">${xmlEscape(referred(name))}!$1:$1</definedName>`).join("")}</definedNames>`;
  const contentTypes = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/><Override PartName="/xl/sharedStrings.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sharedStrings+xml"/>${names.map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join("")}<Override PartName="/docProps/app.xml" ContentType="application/vnd.openxmlformats-officedocument.extended-properties+xml"/></Types>`;
  const rootRels = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/extended-properties" Target="docProps/app.xml"/></Relationships>`;
  const app = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/extended-properties"><Application>Minera</Application></Properties>`;
  const workbook = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><bookViews><workbookView/></bookViews><sheets>${names.map((name, i) => `<sheet name="${xmlEscape(name)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join("")}</sheets>${printed}</workbook>`;
  const workbookRels = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${names.map((_, i) => `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join("")}<Relationship Id="rId${names.length + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/><Relationship Id="rId${names.length + 2}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/sharedStrings" Target="sharedStrings.xml"/></Relationships>`;
  const about = options.about === undefined ? null : `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/custom-properties" xmlns:vt="http://schemas.openxmlformats.org/officeDocument/2006/docPropsVTypes"><property fmtid="{D5CDD505-2E9C-101B-9397-08002B2CF9AE}" pid="2" name="${ABOUT}"><vt:lpwstr>${xmlEscape(options.about)}</vt:lpwstr></property></Properties>`;
  return zipBlob([
    { name: "[Content_Types].xml", data: text(about ? contentTypes.replace("</Types>", `<Override PartName="/${CUSTOM_PROPERTIES}" ContentType="application/vnd.openxmlformats-officedocument.custom-properties+xml"/></Types>`) : contentTypes) },
    { name: "_rels/.rels", data: text(about ? rootRels.replace("</Relationships>", `<Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/custom-properties" Target="${CUSTOM_PROPERTIES}"/></Relationships>`) : rootRels) },
    ...(about ? [{ name: CUSTOM_PROPERTIES, data: text(about) }] : []),
    { name: "docProps/app.xml", data: text(app) },
    { name: "xl/workbook.xml", data: text(workbook) },
    { name: "xl/_rels/workbook.xml.rels", data: text(workbookRels) },
    { name: "xl/styles.xml", data: text(STYLES_XML) },
    ...sheets,
    // After the sheets, whose texts these are.
    { name: "xl/sharedStrings.xml", data: shared.xml() },
  ], XLSX_TYPE);
}

// --- clipboard ---------------------------------------------------------------------------------

/** The reader's decimal mark ("," in German, French, ... locales), which a spreadsheet reads a pasted number with. */
export function decimalMark(locale?: string): string {
  try {
    return new Intl.NumberFormat(locale).formatToParts(1.5).find((part) => part.type === "decimal")?.value ?? ".";
  } catch {
    return ".";
  }
}

const two = (n: number) => String(n).padStart(2, "0");
/** A wall-clock date (epoch ms) as "2024-03-01 09:30:00", the form every spreadsheet locale reads. */
export function wallText(wallMs: number): string {
  const date = new Date(wallMs);
  return `${date.getUTCFullYear()}-${two(date.getUTCMonth() + 1)}-${two(date.getUTCDate())} ${two(date.getUTCHours())}:${two(date.getUTCMinutes())}:${two(date.getUTCSeconds())}`;
}

function pasteCell(value: SheetCell, kind: SheetColumnKind, mark: string, days = false): string {
  if (value === null || value === undefined) return "";
  const time = timeOf(value, kind);
  if (time !== null) return Number.isFinite(time) ? days && time % DAY === 0 ? wallText(time).slice(0, 10) : wallText(time) : "";
  if (typeof value === "number") {
    if (!Number.isFinite(value)) return "";
    const shown = kind === "percent" ? `${roundTo(value * 100, 2)}%` : kind === "count" ? String(Math.round(value)) : String(roundTo(value, 4));
    return mark === "." ? shown : shown.replace(".", mark);
  }
  // A cell with a tab, line break or quote is quoted, as Excel itself copies it.
  const text = value as string;
  return /[\t\r\n"]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

const roundTo = (value: number, digits: number) => Math.round(value * 10 ** digits) / 10 ** digits;

/** The table as tab-separated text for the clipboard, numbers written with the reader's decimal mark. */
export function tableTsv(table: Pick<SheetTable, "columns" | "rows" | "lines">, locale?: string): string {
  return wholly(tableTsvSlices(table, locale)).text;
}
/** Rows written before the page has its turn. */
const TSV_ROWS = 256;
/** Round NY: the same in slices, with the number of rows: a row for each of 400,000 cases held the page for eight seconds. */
export function* tableTsvSlices(table: Pick<SheetTable, "columns" | "rows" | "lines">, locale?: string): Slices<{ text: string; rows: number }> {
  const mark = decimalMark(locale);
  const kinds = table.columns.map((column) => column.kind ?? "text");
  const lines = [table.columns.map((column) => pasteCell(column.header, "text", mark)).join("\t")];
  const sample: (readonly SheetCell[])[] = [];
  let days: boolean[] | null = null;
  const write = (row: readonly SheetCell[]) => { const own = table.lines?.[lines.length - 1]; lines.push(kinds.map((kind, i) => pasteCell(row[i], own && i ? own : kind, mark, days![i])).join("\t")); };
  const begin = () => { days = kinds.map((kind, i) => daysAlone(sample, i, kind)); sample.forEach(write); };
  for (const row of table.rows) {
    if (days) write(row);
    else if (sample.push(row) >= SAMPLED) begin();
    if (lines.length % TSV_ROWS === 0) yield;
  }
  if (!days) begin();
  return { text: lines.join("\r\n") + "\r\n", rows: lines.length - 1 };
}

/** Round NY: whether the browser can be handed a text that is still being written: it only lets a page copy right after a click. */
export const copiesLater = (): boolean => typeof ClipboardItem !== "undefined" && typeof navigator !== "undefined" && !!navigator.clipboard?.write;
/** Copies a text once it is written (see `copiesLater`). */
export async function copyTextLater(text: Promise<string>): Promise<void> {
  const blob = text.then((written) => new Blob([written], { type: "text/plain" }));
  // A browser that takes no promise never looks at it: what went wrong is told below.
  blob.catch(() => undefined);
  try { await navigator.clipboard.write([new ClipboardItem({ "text/plain": blob })]); }
  // Not that way (an older browser takes no promise), or the text itself failed, which is what is told then.
  catch { await copyText(await text); }
}

/** Copies a text that mail and word processors take with its lists and bold words, and everything else plain. */
export async function copyRich({ text, html }: { text: string; html: string }): Promise<void> {
  if (copiesLater()) {
    try { await navigator.clipboard.write([new ClipboardItem({ "text/plain": new Blob([text], { type: "text/plain" }), "text/html": new Blob([html], { type: "text/html" }) })]); return; } catch { /* plain, then */ }
  }
  await copyText(text);
}

/** Copies text, with a fallback for pages the Clipboard API is closed to (plain http on another host). */
export async function copyText(text: string): Promise<void> {
  if (typeof navigator !== "undefined" && navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      return;
    } catch {
      // fall through to the selection copy
    }
  }
  if (typeof document === "undefined") throw new Error("the clipboard is not available here.");
  const area = document.createElement("textarea");
  // Round ML: the selection is one character and the copy event is handed the
  // text. Laying out a table of 16,000 rows as the selection held the page for
  // eight seconds.
  area.value = " ";
  area.setAttribute("readonly", "");
  area.style.position = "fixed";
  area.style.opacity = "0";
  document.body.appendChild(area);
  area.select();
  let given = false;
  const onCopy = (event: ClipboardEvent) => {
    if (!event.clipboardData) return;
    event.clipboardData.setData("text/plain", text);
    event.preventDefault();
    given = true;
  };
  document.addEventListener("copy", onCopy, true);
  try {
    if (!document.execCommand("copy") || !given) throw new Error("the browser refused to copy.");
  } finally {
    document.removeEventListener("copy", onCopy, true);
    area.remove();
  }
}

/** Seconds as hours, the unit the workbooks give durations in. */
export const hours = (seconds: number | null | undefined): number | null =>
  seconds === null || seconds === undefined || !Number.isFinite(seconds) ? null : seconds / 3600;
