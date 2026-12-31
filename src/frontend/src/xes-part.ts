// Round LM-C344: an XES download of a filtered log says so itself.
//
// What a download was filtered by was kept in the browser that saved it, and only a workbook carried it along: the XES file a colleague was sent
// was read as a log of its own. A comment behind the XML declaration says it now, and in a compressed file the comment its first bytes have room
// for (RFC 1952). Whatever else reads the file passes over both.
import type { FilteredFile } from "./filtered-files";

const MARK = "minera:part ", HEAD_BYTES = 1 << 14;
/** Bits of the fourth byte of a compressed file: what stands between its first ten bytes and its data. */
const CHECKED = 2, EXTRA = 4, NAMED = 8, COMMENTED = 16;

/** Plain letters that can neither end a comment nor look like the start of a tag. */
const written = (part: FilteredFile): string => JSON.stringify(part).replace(/[^\x20-\x7e]|[-<>&]/g, (letter) => Array.from({ length: letter.length }, (_, at) => `\\u${letter.charCodeAt(at).toString(16).padStart(4, "0")}`).join(""));
const isZipped = (bytes: Uint8Array): boolean => bytes[0] === 0x1f && bytes[1] === 0x8b && bytes[2] === 8;
/** Where the text ending in a zero from `at` on ends, that zero included; NaN beyond the bytes. */
const textEnd = (bytes: Uint8Array, at: number): number => { const end = bytes.indexOf(0, at); return end < 0 ? NaN : end + 1; };
/** Where a compressed file's extra field and its name end. */
function namedUntil(bytes: Uint8Array): number {
  let at = 10;
  if (bytes[3] & EXTRA) at += 2 + bytes[at] + 256 * bytes[at + 1];
  return bytes[3] & NAMED ? textEnd(bytes, at) : at;
}

/** An XES file, compressed or not, that says which part of which log it holds. */
export async function withXesPart(file: Blob, part: FilteredFile | null): Promise<Blob> {
  if (!part) return file;
  const bytes = new Uint8Array(await file.slice(0, HEAD_BYTES).arrayBuffer()), text = MARK + written(part);
  if (isZipped(bytes)) {
    const at = namedUntil(bytes);
    if (Number.isNaN(at) || bytes[3] & (COMMENTED | CHECKED)) return file;
    const head = bytes.slice(0, at);
    head[3] |= COMMENTED;
    return new Blob([head, `${text}\0`, file.slice(at)], { type: file.type });
  }
  const declared = /^(?:\xef\xbb\xbf)?<\?xml[^>]*\?>/.exec(new TextDecoder("latin1").decode(bytes))?.[0].length;
  return declared === undefined ? file : new Blob([file.slice(0, declared), `\n<!-- ${text} -->`, file.slice(declared)], { type: file.type });
}

/** What an XES file says it is a part of; null where it says nothing. */
export async function xesPart(file: Blob): Promise<unknown> {
  const bytes = new Uint8Array(await file.slice(0, HEAD_BYTES).arrayBuffer());
  let text: string | undefined;
  if (isZipped(bytes)) {
    const at = namedUntil(bytes), end = bytes[3] & COMMENTED ? textEnd(bytes, at) : NaN;
    if (!Number.isNaN(end)) text = new TextDecoder("latin1").decode(bytes.subarray(at, end - 1));
  } else text = /^[^<]*<\?xml[^>]*\?>\s*<!-- (minera:part [^<]*?) -->/.exec(new TextDecoder("latin1").decode(bytes))?.[1];
  if (!text?.startsWith(MARK)) return null;
  try { return JSON.parse(text.slice(MARK.length)) as unknown; } catch { return null; }
}
