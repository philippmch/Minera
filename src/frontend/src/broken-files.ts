// Round LM-C170: files that are not what their name says, or only a part of it. A download that broke off read "Unterminated
// string in JSON at position 300000" or "expected '>' after </event (line 1514, column 220)", which tells whoever opens it
// neither what is wrong nor what to do; a picture named .csv asked for a column "case_id" in "‰PNG"; and an export of column
// names without a row opened as a log of nothing.
import { csvHeaderNames, delimiterForHeader } from "./app-logic";
import { looksLikeDate } from "./csv-column-guess";

export const CUT_OFF = "this file ends in the middle: its export or download broke off before it was done. Export or download it again, and open that file.";

/** Whether a JSON document stops before its end. */
export const jsonCutOff = (end: string): boolean => { const text = end.trimEnd(); return text !== "" && !/[}\]]$/.test(text); };

const tail = (file: Blob, bytes: number) => file.slice(Math.max(0, file.size - bytes));

/** Why a JSON file cannot be read: it ends too soon, or the parser's own words. */
export async function jsonProblem(file: File, cause: unknown): Promise<string> {
  return jsonCutOff(await tail(file, 1 << 10).text()) ? CUT_OFF : `${file.name} is not valid JSON (${cause instanceof Error ? cause.message : String(cause)}).`;
}

/** Whether an XES or XML file stops before the end of its outermost element. */
export async function xmlCutOff(file: File): Promise<boolean> {
  const start = /<([A-Za-z_][\w:.-]*)[\s/>]/.exec((await file.slice(0, 1 << 14).text()).replace(/<!--[\s\S]*?-->|<\?[\s\S]*?\?>|<!DOCTYPE[^>]*>/g, ""))?.[1];
  return start !== undefined && !(await tail(file, 1 << 12).text()).includes(`</${start}`);
}

/** Whether a zip archive (an Excel workbook is one) lacks the list of its parts, which is written last. */
export async function zipCutOff(file: Blob): Promise<boolean> {
  const start = new Uint8Array(await file.slice(0, 4).arrayBuffer()), end = new Uint8Array(await tail(file, (1 << 16) + 22).arrayBuffer());
  if (![0x50, 0x4b, 3, 4].every((byte, at) => start[at] === byte)) return false;
  for (let at = end.length - 22; at >= 0; at--) if (end[at] === 0x50 && end[at + 1] === 0x4b && end[at + 2] === 5 && end[at + 3] === 6) return false;
  return true;
}

/** The ending a picture or a PDF should have, told by its first bytes; null for anything else. */
export async function pictureEnding(file: Blob): Promise<string | null> {
  const start = new TextDecoder("latin1").decode(await file.slice(0, 12).arrayBuffer());
  return /^.PNG\r\n/.test(start) ? ".png" : /^ÿØÿ/.test(start) ? ".jpg" : /^GIF8[79]a/.test(start) ? ".gif" : /^%PDF-\d/.test(start) ? ".pdf" : /^RIFF[\s\S]{4}WEBP/.test(start) ? ".webp" : null;
}

/** The number of columns of a table that holds their names and nothing else; null for any other. */
export async function onlyNames(file: File): Promise<number | null> {
  if (file.size > 1 << 14) return null;
  const lines = (await file.text()).replace(/^\uFEFF/, "").split(/\r\n?|\n/).filter((line) => line.trim() !== "");
  if (lines.length !== 1 || /^\s*[<{[]/.test(lines[0])) return null;
  const names = csvHeaderNames(lines[0], delimiterForHeader(file.name, lines[0], []) ?? ",").map((name) => name.trim());
  return names.length > 1 && names.every((name) => name !== "" && !looksLikeDate(name) && !/^[-+]?\d+(?:[.,]\d+)*$/.test(name)) ? names.length : null;
}
export const onlyNamesMessage = (columns: number): string => `this file holds the names of its ${columns} columns and no row under them: the export found nothing. Export it again, over a time with something in it, and open that file.`;

const SAYS = ["message", "error_description", "errorMessage", "detail", "title", "error", "reason", "description"];
/** What a service answered in place of its data ("Token expired"); null where the document is no such answer. */
export function errorAnswer(value: unknown): string | null {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return null;
  const own = value as Record<string, unknown>, keys = Object.keys(own);
  if (keys.length > 12 || !keys.some((key) => /^(?:errors?|fault|status_?code|error_?(?:code|message|description)|detail)$/i.test(key))) return null;
  const said = (from: unknown, deep: number): string | null => {
    if (typeof from === "string") return /\p{L}{3}/u.test(from) && from.length <= 400 ? from.trim() : null;
    if (typeof from !== "object" || from === null || deep > 3) return null;
    if (Array.isArray(from)) return from.length ? said(from[0], deep + 1) : null;
    for (const key of SAYS) { const found = said((from as Record<string, unknown>)[key], deep + 1); if (found) return found; }
    return null;
  };
  // "error" beside a text is a code of its own: "invalid_token".
  return (typeof own.error === "object" ? said(own.error, 1) : null) ?? said(own.errors, 1) ?? said(own.fault, 1) ?? said(own, 0);
}
