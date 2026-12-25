// Round LM-C6: the backend takes uploads of up to 128 MiB, so a CSV log of a
// few hundred megabytes (or one that grew past the limit when its date and
// time columns were joined) could not be opened at all, and the message told
// the user to compress an XES log. A CSV, TSV or text log (or a plain XES)
// over the limit is now gzip-compressed in the browser before the upload; the
// backend inflates "<name>.csv.gz" (and reads ".xes.gz" as it always has), up
// to its --max-xes-decompressed-bytes ceiling, and its mining memory budget
// still decides whether the log fits. Round ND: the backend takes a log of up
// to 1 GiB as it is, as packing 150 MB took 3 s; only a larger one is
// compressed (an XES log too since round NZ: 483 MB took 3.6 s to pack).

/** File names whose content the backend reads again from a gzip upload. */
const COMPRESSIBLE_NAME = /\.(?:csv|tsv|txt|xes)$/i;

/** Whether a log of this name and size is compressed for the upload. */
export function compressesForUpload(name: string, size: number, limit: number): boolean {
  return size > limit && COMPRESSIBLE_NAME.test(name) && typeof CompressionStream !== "undefined";
}

// One compression per opened file: the filters and settings re-mine the same File.
const compressed = new WeakMap<Blob, File>();

/**
 * The compressed file `file` was uploaded as, if it was (round LV). The
 * backend inflates a ".csv.gz" upload and names it as the original, but reads
 * a ".xes.gz" as it is, so its source names the compressed upload.
 */
export function uploadedAs(file: Blob): File | undefined {return compressed.get(file);}

/**
 * The file gzip-compressed under its name with ".gz" ("orders.csv" becomes
 * "orders.csv.gz") when it is over `limit` and the backend reads it
 * compressed, else the file itself.
 */
export async function uploadableFile(file: File, limit: number, signal?: AbortSignal): Promise<File> {
  return compressesForUpload(file.name, file.size, limit) ? packed(file, signal) : file;
}

/** An object-centric JSON log over `limit`, gzip-compressed the same way (round MT): the OCEL routes inflate it. */
export async function uploadableOcel(file: File, limit: number, signal?: AbortSignal): Promise<File> {
  return file.size > limit && !/\.gz$/i.test(file.name) && typeof CompressionStream !== "undefined" ? packed(file, signal) : file;
}

async function packed(file: File, signal?: AbortSignal): Promise<File> {
  const known = compressed.get(file);
  if (known) return known;
  signal?.throwIfAborted();
  const blob = await new Response(file.stream().pipeThrough(new CompressionStream("gzip"))).blob();
  signal?.throwIfAborted();
  const result = new File([blob], `${file.name}.gz`, {type: "application/gzip", lastModified: file.lastModified});
  compressed.set(file, result);
  return result;
}
