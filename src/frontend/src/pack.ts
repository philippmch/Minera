// Round NM: text and bytes compressed as they come. A workbook's or a saved analysis' parts were first written whole
// (1.5 GB for a million events in Excel) and then compressed on the page's own thread, which took as long again and
// held the page for seconds. Now a piece is handed on as soon as it is written, from a few megabytes on to a helper
// thread (pack-worker.ts), which compresses it while the next one is being written.
import { nextTurn } from "./slices";

/** What is compressed: a list of pieces, or pieces that are only made (or read) when their turn comes. */
export type Pieces = Iterable<Uint8Array | string> | AsyncIterable<Uint8Array | string>;

/** A deflate stream with the CRC-32 and the size of what is in it. */
export interface Packed { packed: Uint8Array; crc: number; size: number; }

/** Bytes compressed at a time. */
export const PACKED_BYTES = 1 << 20;
/** Less is compressed here before a helper has started. */
const FEWEST_BYTES = 4 << 20;
/** How much may lie before the helper: a faster writer waits for it. */
const MOST_WAITING = 16 << 20;

/** The part of a Worker used here. */
export interface PackThread {
  postMessage(message: PackAsked, handedOver?: Transferable[]): void;
  terminate(): void;
  onmessage: ((event: MessageEvent) => void) | null;
  onerror: ((event: ErrorEvent) => void) | null;
}
/** A piece to compress, or null after the last one. */
export type PackAsked = Uint8Array<ArrayBuffer> | null;
/** The size of a piece that is done, or the whole gzip file, or why there is none. */
export type PackAnswer = { took: number } | { gzip: ArrayBuffer } | { failed: string };

let start: (() => PackThread) | null = null, fewest = FEWEST_BYTES;
/** Set once by the page (main.tsx): how a helper is started. */
export function usePackHelper(starter: (() => PackThread) | null, fewestBytes = FEWEST_BYTES): void { start = starter; fewest = fewestBytes; }

/** The pieces as bytes, a megabyte or two at a time. */
export async function* bytesOf(pieces: Pieces): AsyncGenerator<Uint8Array<ArrayBuffer>> {
  const encoder = new TextEncoder();
  let texts: string[] = [], length = 0;
  const written = () => { const bytes = encoder.encode(texts.join("")); texts = []; length = 0; return bytes; };
  const cut = function* (bytes: Uint8Array) { if (bytes.length <= 2 * PACKED_BYTES) yield bytes as Uint8Array<ArrayBuffer>; else for (let at = 0; at < bytes.length; at += PACKED_BYTES) yield bytes.subarray(at, at + PACKED_BYTES) as Uint8Array<ArrayBuffer>; };
  for await (const piece of pieces) {
    if (typeof piece === "string") {
      texts.push(piece);
      if ((length += piece.length) >= PACKED_BYTES) yield* cut(written());
      continue;
    }
    if (texts.length) yield* cut(written());
    yield* cut(piece);
  }
  if (texts.length) yield* cut(written());
}

/** A file's bytes, a few megabytes read at a time. */
export async function* bytesOfFile(file: Blob): AsyncGenerator<Uint8Array> {
  for (let at = 0; at < file.size; at += FEWEST_BYTES) yield new Uint8Array(await file.slice(at, at + FEWEST_BYTES).arrayBuffer());
}

/** A gzip stream being written: `write` waits until there is room for more. */
interface Gzip { write(bytes: Uint8Array<ArrayBuffer>): Promise<void>; end(): Promise<Uint8Array>; stop(): void; }

/** Compressed on this thread, the page having its turn after every piece. */
export function gzipHere(turns = true): Gzip {
  const stream = new CompressionStream("gzip"), writer = stream.writable.getWriter(), read = new Response(stream.readable).arrayBuffer();
  read.catch(() => undefined);
  return {
    write: async (bytes) => { await writer.write(bytes); if (turns) await nextTurn(); },
    end: async () => { await writer.close(); return new Uint8Array(await read); },
    stop: () => { void writer.abort().catch(() => undefined); },
  };
}

/** The bytes in a buffer of their own: with a part of a larger one, all of that would be sent. */
const ownBytes = (bytes: Uint8Array<ArrayBuffer>): Uint8Array<ArrayBuffer> => bytes.length === bytes.buffer.byteLength ? bytes : bytes.slice();

/** Compressed by a helper that has done `first` already; null where none can be had. */
async function gzipThere(first: Uint8Array<ArrayBuffer>): Promise<Gzip | null> {
  if (!start) return null;
  let thread: PackThread;
  try { thread = start(); } catch { start = null; return null; }
  let waiting = first.length, failed: Error | null = null, gzip: ArrayBuffer | null = null, wake = () => {};
  thread.onmessage = ({ data }: MessageEvent) => {
    const answer = data as PackAnswer;
    if ("took" in answer) waiting -= answer.took; else if ("gzip" in answer) gzip = answer.gzip; else failed = new Error(answer.failed);
    wake();
  };
  thread.onerror = (event) => { event.preventDefault?.(); failed = new Error(event.message || "a helper thread stopped"); wake(); };
  const until = async (ready: () => boolean) => { while (!ready() && !failed) await new Promise<void>((resolve) => { wake = resolve; }); };
  // The first piece is not handed over but copied: if the helper does not start, the page goes on by itself.
  try { thread.postMessage(ownBytes(first)); } catch { failed = new Error("not sent"); }
  await until(() => waiting === 0);
  if (failed) { thread.terminate(); start = null; return null; }
  return {
    write: async (bytes) => {
      await until(() => waiting < MOST_WAITING);
      if (failed) throw failed;
      waiting += bytes.length;
      const own = ownBytes(bytes);
      thread.postMessage(own, [own.buffer]);
    },
    end: async () => {
      thread.postMessage(null);
      await until(() => gzip !== null);
      thread.terminate();
      if (failed) throw failed;
      return new Uint8Array(gzip!);
    },
    stop: () => thread.terminate(),
  };
}

/** Where a gzip file's deflate stream begins (RFC 1952: a fixed header, then what its flags name). */
function deflateStart(gzip: Uint8Array): number {
  const flags = gzip[3], pastText = (at: number) => gzip.indexOf(0, at) + 1;
  let at = 10;
  if (flags & 4) at += 2 + gzip[at] + 256 * gzip[at + 1];
  if (flags & 8) at = pastText(at);
  if (flags & 16) at = pastText(at);
  return flags & 2 ? at + 2 : at;
}

/** The pieces as one gzip file, and the size of what is in it. */
export async function gzipped(pieces: Pieces): Promise<{ gzip: Uint8Array; size: number }> {
  let gzip: Gzip | null = null, size = 0, held: Uint8Array<ArrayBuffer>[] = [], heldBytes = 0;
  try {
    for await (const bytes of bytesOf(pieces)) {
      size += bytes.length;
      if (gzip) { await gzip.write(bytes); continue; }
      held.push(bytes);
      if ((heldBytes += bytes.length) < fewest) continue;
      const [first, ...rest] = held, there = await gzipThere(first);
      gzip = there ?? gzipHere();
      for (const more of there ? rest : held) await gzip.write(more);
      held = [];
    }
    if (!gzip) { gzip = gzipHere(); for (const bytes of held) await gzip.write(bytes); }
    return { gzip: await gzip.end(), size };
  } catch (cause) {
    gzip?.stop();
    throw cause;
  }
}

/**
 * The pieces deflated, or null (and nothing read yet) where the browser has no CompressionStream. Round LM-C14: a gzip
 * file is a deflate stream between a header and a trailer that holds the CRC-32 and the size, so that no script goes
 * over the bytes for them.
 */
export async function pack(pieces: Pieces): Promise<Packed | null> {
  if (typeof CompressionStream === "undefined") return null;
  const { gzip, size } = await gzipped(pieces), end = gzip.length - 8;
  return { packed: gzip.subarray(deflateStart(gzip), end), crc: new DataView(gzip.buffer, gzip.byteOffset + end, 8).getUint32(0, true), size };
}

/** What a helper does with what it is sent (pack-worker.ts). */
export function packAnswers(say: (answer: PackAnswer, handedOver?: Transferable[]) => void): (asked: PackAsked) => void {
  const gzip = gzipHere(false);
  let last: Promise<unknown> = Promise.resolve();
  return (asked) => {
    last = last.then(async () => {
      if (asked) { const size = asked.length; await gzip.write(asked); say({ took: size }); return; }
      const packed = await gzip.end(), whole = packed.buffer as ArrayBuffer;
      say({ gzip: whole }, [whole]);
    }).catch((cause: unknown) => say({ failed: cause instanceof Error ? cause.message : String(cause) }));
  };
}
