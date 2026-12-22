// Round MN: "Open these cases" downloaded a group's cases from the backend
// (183 MB for the largest group of the Road Traffic log), compressed them in
// the browser and sent them back. The backend now keeps the file it wrote
// under a name, and the open sends that name in place of the file. The file
// itself stays here: when the backend no longer has it (it was restarted, or
// another log was opened since), it is sent as any other file.

const kept = new WeakMap<Blob, string>();

/** Remembers the name the backend keeps this file under; null when it keeps none. */
export function rememberKeptUpload(file: Blob, id: string | null | undefined): void {if (id) kept.set(file, id);}

/** The name the backend keeps this file under, if any. */
export function keptUpload(file: Blob): string | undefined {return kept.get(file);}

export function forgetKeptUpload(file: Blob): void {kept.delete(file);}

/** The backend no longer has the kept file. */
export class KeptUploadGoneError extends Error {}
