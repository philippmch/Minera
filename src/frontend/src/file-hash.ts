// Round NU: a file's SHA-256. The browser copies what it is to hash on the thread that asks: with a log of 400 MB the
// page stood still for half a second, and the log was sent only after that. A large file is hashed in a helper thread.

/** The part of a Worker used here. */
export interface HashThread {
  postMessage(file: File): void;
  terminate(): void;
  onmessage: ((event: MessageEvent) => void) | null;
  onerror: ((event: ErrorEvent) => void) | null;
}

/** Less is hashed here before a helper has started. */
const FEWEST_BYTES = 16 << 20;

let start: (() => HashThread) | null = null, fewest = FEWEST_BYTES;
/** Set once by the page (main.tsx): how a helper is started. */
export function useHashHelper(starter: (() => HashThread) | null, fewestBytes = FEWEST_BYTES): void { start = starter; fewest = fewestBytes; }

/** The SHA-256 of a file's bytes, worked out on this thread. */
export async function hashHere(file: Blob): Promise<string> {
  return Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", await file.arrayBuffer())), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

/** The SHA-256 of a file's bytes. */
export async function fileHash(file: File): Promise<string> {
  if (!start || file.size < fewest) return hashHere(file);
  let thread: HashThread;
  try { thread = start(); } catch { return hashHere(file); }
  const hash = await new Promise<unknown>((resolve) => {
    thread.onmessage = ({ data }) => resolve(data);
    thread.onerror = () => resolve(null);
    try { thread.postMessage(file); } catch { resolve(null); }
  });
  thread.terminate();
  // A helper that did not start or could not read the file: what is wrong is said here.
  return typeof hash === "string" ? hash : hashHere(file);
}
