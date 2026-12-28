// Round PI: whether a large file's text is UTF-8, looked at by several threads.
//
// An XES log says in its first line that it is UTF-8, and some are not: the page read all of it to be sure, 700 MB in
// two seconds on its own thread, before it sent the first byte. The helpers of table-work.ts take the pieces now and
// read them themselves; the page is told only which piece is the first with letters beyond ASCII, and which the first
// that is no UTF-8.
import { tableJob } from "./table-jobs";

/** What a piece holds: nothing but ASCII, other letters too, or bytes that are no UTF-8. */
export type Utf8Look = "plain" | "foreign" | "broken";

/** A character of several bytes goes on for three bytes at most. */
export const MOST_LEFT = 3;
const goesOn = (byte: number) => (byte & 0xc0) === 0x80;

/** What the first `size` of these bytes hold, with those of a character cut there; one cut at their start (`inside`) is the piece's before. */
export function utf8Look(bytes: Uint8Array, size: number, inside: boolean): Utf8Look {
  let from = 0, end = Math.min(size, bytes.length);
  while (inside && from < MOST_LEFT && from < end && goesOn(bytes[from])) from++;
  while (end >= size && end < bytes.length && goesOn(bytes[end])) end++;
  const whole = bytes.subarray(from, end);
  try { return new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(whole).length === whole.length ? "plain" : "foreign"; } catch { return "broken"; }
}

/** Each piece by its place alone: a helper reads it from the file. On the page, which cannot wait for a file, no answer. */
export const utf8LookJob = tableJob<{ file: Blob; size: number }, Utf8Look | null>("utf8-look", ({ file, size }) => {
  const Reader = (globalThis as unknown as { FileReaderSync?: new () => { readAsArrayBuffer(part: Blob): ArrayBuffer } }).FileReaderSync;
  const reader = Reader && new Reader();
  return (_, at) => reader ? utf8Look(new Uint8Array(reader.readAsArrayBuffer(file.slice(at * size, (at + 1) * size + MOST_LEFT))), size, at > 0) : null;
});
