// Round NO: a large workbook read by a helper thread.
//
// A full Excel sheet (940,000 rows of 14 columns) is 13 million texts: reading them kept the page's own thread busy for
// most of the time the file took to open, and the browser tidied up after them for seconds more. A Web Worker
// (workbook-worker.ts) reads the workbook now and hands over the finished CSV; its memory goes with it. A small
// workbook, or a browser without helpers, is read on the page as before.
import { readWorkbook, type ReadWorkbook, type WorkbookAnswer, type WorkbookAsked } from "./workbook-read";
import type { HelperThread } from "./table-work";

/** A smaller workbook is read before a helper has started: 2 MB hold some 30,000 rows. */
const FEWEST_BYTES = 2 << 20;

let start: (() => HelperThread) | null = null, fewest = FEWEST_BYTES;
/** Set once by the page (main.tsx): how a helper is started. */
export function useWorkbookHelper(starter: (() => HelperThread) | null, fewestBytes = FEWEST_BYTES): void { start = starter; fewest = fewestBytes; }

/** The answer of a helper that reads this one workbook; it ends with it, or with `signal`. */
function readThere(thread: HelperThread, asked: WorkbookAsked, signal?: AbortSignal): Promise<WorkbookAnswer> {
  return new Promise<WorkbookAnswer>((resolve, reject) => {
    signal?.addEventListener("abort", () => reject(signal.reason as Error), { once: true });
    thread.onmessage = ({ data }: MessageEvent) => resolve(data as WorkbookAnswer);
    thread.onerror = thread.onmessageerror = (event: Event) => { event.preventDefault(); resolve({ failed: (event as ErrorEvent).message ?? event.type }); };
    thread.postMessage(asked);
  }).finally(() => thread.terminate());
}

/** `readWorkbook`, beside the page where the workbook is large and a helper can be had. */
export async function workbookTable(file: Blob, picked?: string, signal?: AbortSignal): Promise<ReadWorkbook | null> {
  signal?.throwIfAborted();
  if (start && file.size >= fewest) {
    let answer: WorkbookAnswer;
    try { answer = await readThere(start(), { file, picked }, signal); } catch (cause) {
      if (signal?.aborted) throw cause;
      answer = { failed: String(cause) };
    }
    if ("read" in answer) return answer.read;
    if ("error" in answer) throw new Error(answer.error);
    console.warn("The workbook is read without a helper thread:", answer.failed);
  }
  return readWorkbook(file, picked, signal);
}
