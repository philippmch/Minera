// Round MN: "Open these cases" downloaded a group's cases from the backend
// (183 MB for the largest group of the Road Traffic log), compressed them in
// the browser and sent them back. The backend now keeps the file it wrote
// under a name, and the open sends that name in place of the file; round MO
// does the same for prepared and relabelled logs too big to come with their
// result. The file
// itself stays here: when the backend no longer has it (it was restarted, or
// another log was opened since), it is sent as any other file.

const kept = new WeakMap<Blob, string>();

/** Remembers the name the backend keeps this file under; null when it keeps none. */
export function rememberKeptUpload(file: Blob, id: string | null | undefined): void {if (id) kept.set(file, id);}

/** The name the backend keeps this file under, if any. */
export function keptUpload(file: Blob): string | undefined {return kept.get(file);}

/** `blob` as a named XES file, under the name the backend keeps it under. */
export function keptXesFile(blob: Blob, name: string): File {
  const file = new File([blob], name, {type: "application/xml"});
  rememberKeptUpload(file, keptUpload(blob));
  return file;
}

export function forgetKeptUpload(file: Blob): void {kept.delete(file);}

// Round MW: a file the app sent, and the backend keeps with the log mined from it: a filter names it instead of sending
// it again (97 MB for half a million events). Kept apart from the names above, whose files the backend wrote itself and
// the app opens without looking through them.
const sent = new WeakMap<Blob, SentUpload>();
export interface SentUpload {id: string; /** The name the backend read the file under. */ name: string}

export function rememberSentUpload(file: Blob, name: string, id: string | null | undefined): void {if (id) sent.set(file, {id, name});}
export function sentUpload(file: Blob): SentUpload | undefined {return sent.get(file);}
export function forgetSentUpload(file: Blob): void {sent.delete(file);}

/** The backend no longer has the kept file. */
export class KeptUploadGoneError extends Error {}
