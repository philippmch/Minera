// Round RD: a page holds only a reference to a file somebody picked. Once that file is saved again, renamed or moved,
// the browser refuses to read it: a request that sends it fails as if the server were gone ("Failed to fetch"), and
// reading it here says "permission problems". Both now say what happened and what helps.

/** Told instead of a failed request or reading when the picked file is no longer the one that was picked. */
export class ChangedFileError extends Error {
  constructor(readonly fileName: string) {
    super(`“${fileName}” was saved again, renamed or moved since you chose it. Choose it again.`);
    this.name = "ChangedFileError";
  }
}

/** The first of these files the browser no longer gives out, by reading one byte of each. */
export async function changedFile(files: Iterable<Blob>): Promise<ChangedFileError | undefined> {
  for (const file of files) {
    try { await file.slice(0, 1).arrayBuffer(); }
    catch { return new ChangedFileError((file as Partial<File>).name || "The file"); }
  }
  return undefined;
}

/** The files a request sends. */
export function sentFiles(body: unknown): Blob[] {
  if (typeof Blob !== "undefined" && body instanceof Blob) return [body];
  if (typeof FormData === "undefined" || !(body instanceof FormData)) return [];
  return Array.from(body.values()).filter((value): value is File => typeof value !== "string");
}

// As Chromium, Firefox and WebKit word a file they no longer give out, also where a helper thread passes only the words on.
const UNREADABLE = /could not be read|could not be found|object can not be found|I\/O read operation failed|NotReadableError|NotFoundError/i;

/** What to tell where opening `file` failed with `cause`: that the file changed, or `cause` itself. */
export async function openingFailure(cause: Error, file: Blob): Promise<Error> {
  if (cause instanceof ChangedFileError || !UNREADABLE.test(`${cause.name} ${cause.message}`)) return cause;
  return await changedFile([file]) ?? cause;
}
