// Round ND: the text of a table while it is made ready.
//
// A German export of 860,000 rows is read five times before it is sent: its letters are looked at and written as
// UTF-8, its amounts looked at and written plainly, its dates looked at. Each time the bytes were read and decoded
// again, though the text had just been there. The text of the last file read or written is kept for a moment, in the
// pieces it came in.

/** A larger file is read again each time, as its text would take the page too much memory. */
const KEPT_BYTES = 192 * 2 ** 20;
/** How long a text is kept once nobody reads it. */
const KEPT_MS = 2_000;
/** Bytes read at a time. */
export const PIECE_BYTES = 1 << 22;

let kept: { file: Blob; pieces: readonly string[] } | null = null;
let timer: ReturnType<typeof setTimeout> | undefined;

/** Whether the file is small enough for its text to be kept. */
export const keepsText = (file: Blob): boolean => file.size <= KEPT_BYTES;
/** The pieces (cut anywhere) that together are the text of `file`, for whoever reads it next. */
export function keepText(file: Blob, pieces: readonly string[]): void {
  if (!keepsText(file)) return;
  kept = { file, pieces };
  clearTimeout(timer);
  timer = setTimeout(forgetText, KEPT_MS);
}
export function forgetText(): void { kept = null; clearTimeout(timer); }

/** The text of a UTF-8 file piece by piece, cut anywhere; the next piece is read while one is gone through. */
export async function* textPieces(file: Blob): AsyncGenerator<string, void, void> {
  if (kept?.file === file) {
    const { pieces } = kept;
    for (const piece of pieces) yield piece;
    keepText(file, pieces);
    return;
  }
  const decoder = new TextDecoder(), bytes = (at: number) => file.slice(at, at + PIECE_BYTES).arrayBuffer(), pieces: string[] = [];
  let ahead = bytes(0);
  for (let at = 0; at < file.size; at += PIECE_BYTES) {
    const own = await ahead, last = at + PIECE_BYTES >= file.size;
    if (!last) { ahead = bytes(at + PIECE_BYTES); ahead.catch(() => undefined); }
    const text = decoder.decode(own, { stream: !last });
    if (keepsText(file)) pieces.push(text);
    yield text;
  }
  keepText(file, pieces);
}
