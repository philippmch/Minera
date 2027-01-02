// Round LM-C26: a folder dropped on the app. Exports often land in a folder
// (a file a month, a download unpacked), and dropping the folder handed the
// app an empty "file" that failed to open. The folder's files are read (with
// its subfolders) and the logs among them open: parts of one export as one
// log, a single log as itself; a folder of different logs says which it holds.
import { combinedStandIn } from "./combined-log";
import { isJsonPartName, keepPath } from "./json-parts";
import { isTableLogName, joinableLogs, logChoice, LogChoiceError, logEntries, partsOfOneLog } from "./zip-archive";

/** The part of the File System API a drop gives (webkitGetAsEntry). */
export interface DroppedEntry {
  isFile: boolean;
  isDirectory: boolean;
  name: string;
  fullPath: string;
  file?: (success: (file: File) => void, failure?: (error: unknown) => void) => void;
  createReader?: () => { readEntries: (success: (entries: DroppedEntry[]) => void, failure?: (error: unknown) => void) => void };
}

/** The dropped items' entries, read while the drop event runs (they are gone afterwards); null when the browser gives none. */
export function droppedEntries(transfer: DataTransfer | null | undefined): DroppedEntry[] | null {
  const items = transfer?.items;
  if (!items || !items.length || typeof (items[0] as DataTransferItem & { webkitGetAsEntry?: unknown }).webkitGetAsEntry !== "function") return null;
  const entries: DroppedEntry[] = [];
  for (const item of Array.from(items)) {
    if (item.kind !== "file") continue;
    const entry = (item as DataTransferItem & { webkitGetAsEntry: () => DroppedEntry | null }).webkitGetAsEntry();
    if (entry) entries.push(entry);
  }
  return entries;
}

const fileOf = (entry: DroppedEntry) => new Promise<File>((resolve, reject) => entry.file!(resolve, reject));
/** Every entry of a folder: readEntries gives them a batch (100 in Chrome) at a time. */
async function children(entry: DroppedEntry): Promise<DroppedEntry[]> {
  const reader = entry.createReader!();
  const all: DroppedEntry[] = [];
  for (;;) {
    const batch = await new Promise<DroppedEntry[]>((resolve, reject) => reader.readEntries(resolve, reject));
    if (!batch.length) return all;
    all.push(...batch);
  }
}

/** The files of the dropped entries, folders read with their subfolders (at most `limit` files). */
export async function entryFiles(entries: readonly DroppedEntry[], limit = 5000): Promise<Array<{ path: string; file: File }>> {
  const found: Array<{ path: string; file: File }> = [];
  const queue = [...entries];
  while (queue.length && found.length < limit) {
    const entry = queue.shift()!;
    if (entry.isDirectory && entry.createReader) queue.push(...await children(entry));
    else if (entry.isFile && entry.file) found.push({ path: entry.fullPath.replace(/^\//, ""), file: await fileOf(entry) });
  }
  return found;
}

/**
 * What to open for a drop: the files as dropped when no folder is among them;
 * otherwise the logs in the folders (and beside them): one log, or parts of one
 * export as one log. Several different logs are named in the error, so one can
 * be dropped on its own.
 */
export async function droppedLogFile(entries: readonly DroppedEntry[], files: readonly File[]): Promise<File | null> {
  if (!entries.some((entry) => entry.isDirectory)) return files.length > 1 ? combinedStandIn(files) : files[0] ?? null;
  return folderLogFile(await entryFiles(entries), entries.find((entry) => entry.isDirectory)!.name, "Drop");
}

/**
 * Round LM-C27: the files of a folder picked with the browser's folder picker
 * (`webkitdirectory`, for browsers or desktops without drag and drop), by the
 * same rules as a dropped folder. Each file carries its path in the folder
 * ("exports/2024/orders_01.csv").
 */
export function pickedFolderLogFile(files: readonly File[]): File {
  const found = files.map((file) => ({ path: (file as File & { webkitRelativePath?: string }).webkitRelativePath || file.name, file }));
  const folder = found[0]?.path.split("/")[0] || "folder";
  return folderLogFile(found.map(({ path, file }) => ({ path: path.includes("/") ? path.slice(path.indexOf("/") + 1) : path, file })), folder, "Pick");
}

/** The log of a folder's files: one log, parts of one export as one log, or the folder's only zip; else an error naming them. */
export function folderLogFile(found: ReadonlyArray<{ path: string; file: File }>, folder: string, verb: "Drop" | "Pick" = "Drop"): File {
  const logs = logEntries(found.map(({ path, file }) => ({ path, name: file.name, size: file.size, file })));
  // A folder holding one zip (a download kept beside its read-me): the zip's log.
  const zips = found.filter(({ file }) => /\.zip$/i.test(file.name));
  if (!logs.length && zips.length === 1) return zips[0].file;
  if (!logs.length) throw new Error(`the folder “${folder}” holds no event log (CSV, Excel, Parquet, XES, OCEL, PDF or zip file).`);
  if (logs.length === 1) return logs[0].file;
  if (partsOfOneLog(logs)) return combinedStandIn(logs.map((log) => log.file));
  const ask = (): never => {
    // Round LM-C27: a few different logs: which to open is asked, one click each.
    if (logs.length <= 6) {
      const byPath = new Map(logs.map((log) => [log.path, log.file]));
      const choice = logChoice(`The folder “${folder}”`, logs, (paths) => paths.length > 1 ? combinedStandIn(paths.map((path) => byPath.get(path)!)) : byPath.get(paths[0])!, joinableLogs(logs));
      throw new LogChoiceError(choice.message.replace(" of similar size", ""), choice.options);
    }
    const named = logs.slice(0, 6).map((log) => `“${log.path}”`).join(", ");
    throw new Error(`the folder “${folder}” holds ${logs.length} different logs: ${named}${logs.length > 6 ? ` and ${logs.length - 6} more` : ""}. ${verb} the one to open, or select several exports of one log together.`);
  };
  // Round LM-C29: an event table with the tables that describe it (cases.csv, customers.csv beside events.csv)
  // opens as one log with their columns; asked as before when none of the tables describes another.
  // Round LM-C81: JSON files are told by what is in them once they are read.
  if (logs.every((log) => isJsonPartName(log.name))) return combinedStandIn(logs.map((log) => keepPath(log.file, log.path)), { fallback: ask });
  const tables = logs.filter((log) => isTableLogName(log.name));
  if (tables.length >= 2) return combinedStandIn(tables.map((log) => log.file), { fallback: ask });
  return ask();
}
