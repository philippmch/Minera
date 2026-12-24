// Round NO: a workbook read from its bytes to the table that opens, without anything of the page: a helper thread
// (workbook-worker.ts) does it for a large one, the page itself for the others.
import { markupKind, markupSheets, openDocumentSheets } from "./markup-sheets";
import { inSlices, textParts } from "./slices";
import { isCompoundHead, xlsSheets } from "./xls-sheets";
import { partText, sheetsTableSlices, workbookAbout, workbookParts, workbookSheets, type WorkbookSheet, type WorkbookTable } from "./xlsx-table";

export const isZipHead = (head: Uint8Array) => head[0] === 0x50 && head[1] === 0x4b && head[2] === 3 && head[3] === 4;

/** The sheets of a workbook, whether they are a page's tables, and what a workbook Minera wrote says of its log. */
interface ReadSheets { sheets: WorkbookSheet[]; page: boolean; about?: string; }
/** The table of a workbook as it opens (its CSV as `csv`), with what `ReadSheets` says of it. */
export interface ReadWorkbook { table: Omit<WorkbookTable, "parts">; csv: BlobPart[]; page: boolean; about?: string; }

/** The sheets of a workbook in whatever format it is under its name (".xls" is often a web page's table), or null for plain text. */
async function sheetsOf(file: Blob, signal?: AbortSignal): Promise<ReadSheets | null> {
  if (isZipHead(new Uint8Array(await file.slice(0, 4).arrayBuffer()))) {
    const parts = await workbookParts(file), content = parts.get("content.xml"), about = await workbookAbout(file, parts);
    return { sheets: content && !parts.has("xl/workbook.xml") && !parts.has("xl/workbook.bin") ? openDocumentSheets(await partText(file, content, signal)) : await workbookSheets(file, signal, parts), page: false, about };
  }
  const bytes = new Uint8Array(await file.arrayBuffer());
  if (isCompoundHead(bytes)) return { sheets: xlsSheets(bytes), page: false };
  const kind = markupKind(new TextDecoder("latin1").decode(bytes.subarray(0, 1 << 14)));
  if (!kind) return null;
  const sheets = markupSheets(bytes, kind);
  if (!sheets.length) throw new Error("this web page holds no table. Open the file the log was exported to (Excel, CSV or XES).");
  return { sheets, page: kind !== "spreadsheetml" };
}

/** The table made of sheets already read: the sheet `picked`, or the one that looks like the log. */
export async function sheetsWorkbook({ sheets, page, about }: ReadSheets, picked?: string, signal?: AbortSignal): Promise<ReadWorkbook> {
  const { parts, ...table } = await inSlices(sheetsTableSlices(sheets, picked, page ? "table" : "sheet"), signal);
  return { table, csv: await textParts(parts, signal), page, ...(about === undefined ? {} : { about }) };
}

/** The table a workbook opens as, or null where the file is plain text under a workbook's name. */
export async function readWorkbook(file: Blob, picked?: string, signal?: AbortSignal): Promise<ReadWorkbook | null> {
  const sheets = await sheetsOf(file, signal);
  signal?.throwIfAborted();
  return sheets && sheetsWorkbook(sheets, picked, signal);
}

/** What a helper is asked, and its answer: the table, why there is none, or that the page must read it itself. */
export interface WorkbookAsked { file: Blob; picked?: string; }
export type WorkbookAnswer = { read: ReadWorkbook | null } | { error: string } | { failed: string };

/** What a helper does with the one workbook it is sent. */
export async function workbookAnswer({ file, picked }: WorkbookAsked, say: (answer: WorkbookAnswer) => void): Promise<void> {
  let answer: WorkbookAnswer;
  // What is wrong with the file is said in words; anything else that goes wrong may not go wrong on the page.
  try { answer = { read: await readWorkbook(file, picked) }; } catch (cause) { answer = cause instanceof Error && cause.constructor === Error ? { error: cause.message } : { failed: String(cause) }; }
  try { say(answer); } catch (cause) { say({ failed: String(cause) }); }
}
