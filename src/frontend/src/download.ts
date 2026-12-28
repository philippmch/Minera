import { turnTaker } from "./slices";

// Saves a Blob as a file. The anchor is attached to the document while it is
// clicked (some browsers ignore clicks on detached anchors) and the object URL
// stays alive for a while afterwards, because revoking it synchronously can
// cancel the download before the browser has read it.

/** How long an object URL outlives the click that starts its download. */
export const DOWNLOAD_URL_LIFETIME_MS = 60_000;

export function downloadBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  anchor.rel = "noopener";
  document.body?.appendChild(anchor);
  try {
    anchor.click();
  } finally {
    anchor.remove?.();
    setTimeout(() => URL.revokeObjectURL(url), DOWNLOAD_URL_LIFETIME_MS);
  }
}

/** Saves text with an explicit media type. */
export function downloadText(text: string, filename: string, type: string): void {
  downloadBlob(new Blob([text], { type }), filename);
}

/**
 * A table as CSV for people to open. Round LM-C84: with a byte order mark where it holds letters beyond ASCII. Excel
 * reads a CSV without one in the code page of its country, and "Größe" and "Проверка" came out garbled.
 */
export function csvBlob(parts: readonly string[]): Blob {
  const foreign = parts.some(beyondAscii) && !parts[0].startsWith("\uFEFF");
  return new Blob(foreign ? ["\uFEFF", ...parts] : [...parts], { type: "text/csv;charset=utf-8" });
}
const beyondAscii = (part: string) => /[^\0-\x7f]/.test(part);

/** Round NM: the same for a big log's rows, a part at a time: 290 MB made bytes at once held the page for a second. */
export async function csvBlobInTurns(parts: readonly string[], signal?: AbortSignal): Promise<Blob> {
  const turn = turnTaker(signal), blobs: Blob[] = [];
  let foreign = false;
  for (const part of parts) { foreign ||= beyondAscii(part); blobs.push(new Blob([part])); await turn(); }
  return new Blob(foreign && !parts[0].startsWith("\uFEFF") ? ["\uFEFF", ...blobs] : blobs, { type: "text/csv;charset=utf-8" });
}

/** Round LM-C53: a file name part from a search or a step ("VPN" stays, "a/b" -> "a-b"). */
export function fileSafe(text: string): string {
  // Round LM-C54: "Category: VPN" names the file "Category VPN".
  return text.replace(/\s*:\s*/g, " ").replace(/[<>:"/\\|?*\u0000-\u001f]/g, "-").slice(0, 40).trim();
}
