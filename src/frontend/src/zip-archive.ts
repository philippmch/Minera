// Round LM-C26: logs arrive zipped. Event logs are passed around as .zip
// files (a system's export, a mail attachment, the BPI Challenge downloads),
// and opening one answered "this is not an event log". The archive is read in
// the browser: its central directory says where each file sits, and only the
// log is taken out (stored files as a slice of the archive, deflated ones
// through the browser's DecompressionStream), so a large archive is never
// read whole. One log inside opens; parts of one log (a file a month) open as
// one log; otherwise the largest opens and the others are one click away.

import { isHl7Name } from "./hl7-log";
import { isCalendarName, isMailName } from "./message-lines";
import { isJsonPartName, keepPath } from "./json-parts";
import { isProgramLogName } from "./program-log";
import { LOOKUP_STREAM_LIMIT, lookupOpen } from "./lookup-join";

export interface ArchiveEntry {
  /** The path inside the archive. */
  path: string;
  /** The file name, without folders. */
  name: string;
  method: number;
  flags: number;
  compressed: number;
  size: number;
  offset: number;
}

/** Round LM-C73: the file in a saved analysis that says how its log was set up (analysis-file.ts). */
export const ANALYSIS_ENTRY = "minera-analysis.json";
const ZIP_NAME = /\.(zip|tar|tgz|tar\.gz)$/i;
/** A name the app opens as an archive of logs: a zip, or (round LM-C79) a tar, as servers and Linux tools pack files. */
export const isZipName = (name: string): boolean => ZIP_NAME.test(name);

const u16 = (bytes: Uint8Array, at: number) => bytes[at] | (bytes[at + 1] << 8);
const u32 = (bytes: Uint8Array, at: number) => (bytes[at] | (bytes[at + 1] << 8) | (bytes[at + 2] << 16) | (bytes[at + 3] << 24)) >>> 0;
const u64 = (bytes: Uint8Array, at: number) => u32(bytes, at) + u32(bytes, at + 4) * 0x1_0000_0000;

const NOT_ZIP = "the file is not a valid zip archive. Extract the log from it and open that file.";

async function bytesOf(file: Blob, start: number, end: number): Promise<Uint8Array> {
  return new Uint8Array(await file.slice(start, end).arrayBuffer());
}

/** How a tar's files are marked: they lie in it as they are. */
const IN_TAR = -1;
const NOT_TAR = "the file is not a valid tar archive. Extract the log from it and open that file.";
/** A tar's text field, up to its first zero. */
const tarText = (header: Uint8Array, from: number, length: number) => { const field = header.subarray(from, from + length), end = field.indexOf(0); return new TextDecoder().decode(end < 0 ? field : field.subarray(0, end)).trim(); };

/** Round LM-C79: every file of a tar archive: 512 bytes that name a file and its size, then the file, one after another. */
export async function tarEntries(tar: Blob): Promise<ArchiveEntry[]> {
  const entries: ArchiveEntry[] = [];
  let at = 0, longName = "";
  while (at + 512 <= tar.size) {
    const header = await bytesOf(tar, at, at + 512);
    if (header.every((byte) => byte === 0)) break;
    // The header's bytes add up to the number it states (its own eight counted as blanks).
    const sum = header.reduce((total, byte, index) => total + (index >= 148 && index < 156 ? 32 : byte), 0);
    if (parseInt(tarText(header, 148, 8), 8) !== sum) throw new Error(NOT_TAR);
    // A size over 8 GB is written as a number, not as digits.
    const size = header[124] & 0x80 ? header.subarray(125, 136).reduce((total, byte) => total * 256 + byte, 0) : parseInt(tarText(header, 124, 12) || "0", 8);
    const type = String.fromCharCode(header[156]), prefix = /^ustar/.test(tarText(header, 257, 6)) ? tarText(header, 345, 155) : "";
    const data = at + 512;
    if (!Number.isFinite(size) || data + size > tar.size) throw new Error(NOT_TAR);
    // Names over 100 letters come in an entry of their own before the file's (GNU's "L", the "path" of a POSIX "x").
    if (type === "L") longName = tarText(await bytesOf(tar, data, data + size), 0, size);
    else if (type === "x") longName = /(?:^|\n)\d+ path=([^\n]*)\n/.exec(new TextDecoder().decode(await bytesOf(tar, data, data + size)))?.[1] ?? longName;
    else {
      const path = (longName || (prefix ? `${prefix}/` : "") + tarText(header, 0, 100)).replace(/^\.\//, "");
      longName = "";
      if (type === "0" || type === "\0" || type === "7") entries.push({ path, name: path.slice(path.lastIndexOf("/") + 1), method: IN_TAR, flags: 0, compressed: size, size, offset: data });
    }
    at = data + Math.ceil(size / 512) * 512;
  }
  return entries;
}

/** The archive to read files from: a gzipped tar unpacked, anything else as it is. */
async function readableArchive(archive: File, signal?: AbortSignal): Promise<File> {
  if (!/\.(tgz|tar\.gz)$/i.test(archive.name)) return archive;
  const { gunzipFile } = await import("./opened-log-file");
  return gunzipFile(archive, archive.name.replace(/\.tgz$/i, ".tar").replace(/\.gz$/i, ""), "application/x-tar", signal);
}

/** Every file of a zip archive (folders left out), read from its central directory only; those of a tar from their headers. */
export async function archiveEntries(archive: Blob): Promise<ArchiveEntry[]> {
  if (typeof (archive as File).name === "string" && /\.tar$/i.test((archive as File).name)) return tarEntries(archive);
  const tailStart = Math.max(0, archive.size - 22 - 65535 - 20);
  const tail = await bytesOf(archive, tailStart, archive.size);
  let end = -1;
  for (let at = tail.length - 22; at >= 0; at--) if (u32(tail, at) === 0x06054b50) { end = at; break; }
  if (end < 0) throw new Error(NOT_ZIP);
  let count = u16(tail, end + 10), centralSize = u32(tail, end + 12), centralOffset = u32(tail, end + 16);
  if (count === 0xffff || centralSize === 0xffffffff || centralOffset === 0xffffffff) {
    // Zip64 (archives over 4 GB or with more than 65,535 files): a locator right before the end record points to the real one.
    const locator = end - 20;
    if (locator < 0 || u32(tail, locator) !== 0x07064b50) throw new Error(NOT_ZIP);
    const at = u64(tail, locator + 8);
    const record = await bytesOf(archive, at, at + 56);
    if (u32(record, 0) !== 0x06064b50) throw new Error(NOT_ZIP);
    count = u64(record, 32); centralSize = u64(record, 40); centralOffset = u64(record, 48);
  }
  if (centralOffset + centralSize > archive.size) throw new Error(NOT_ZIP);
  const central = await bytesOf(archive, centralOffset, centralOffset + centralSize);
  const entries: ArchiveEntry[] = [];
  const utf8 = new TextDecoder();
  let at = 0;
  for (let i = 0; i < count && at + 46 <= central.length && u32(central, at) === 0x02014b50; i++) {
    const nameLength = u16(central, at + 28), extraLength = u16(central, at + 30), commentLength = u16(central, at + 32);
    const path = utf8.decode(central.subarray(at + 46, at + 46 + nameLength)).replace(/\\/g, "/");
    let compressed = u32(central, at + 20), size = u32(central, at + 24), offset = u32(central, at + 42);
    // The zip64 extra field holds, in this order, whichever of the three did not fit.
    for (let extra = at + 46 + nameLength, stop = extra + extraLength; extra + 4 <= stop;) {
      const id = u16(central, extra), length = u16(central, extra + 2);
      if (id === 0x0001) {
        let field = extra + 4;
        if (size === 0xffffffff) { size = u64(central, field); field += 8; }
        if (compressed === 0xffffffff) { compressed = u64(central, field); field += 8; }
        if (offset === 0xffffffff) offset = u64(central, field);
      }
      extra += 4 + length;
    }
    if (!path.endsWith("/"))
      entries.push({ path, name: path.slice(path.lastIndexOf("/") + 1), method: u16(central, at + 10), flags: u16(central, at + 8), compressed, size, offset });
    at += 46 + nameLength + extraLength + commentLength;
  }
  return entries;
}

/** Files a zip tool or an operating system adds beside the content (macOS resource forks, Finder and Explorer files). */
interface Named { path: string; name: string; size: number; }
/** Round LM-C128: an export that stopped before it wrote anything: no bytes, or nothing but blanks and line ends. */
export const isBlankFile = async (file: Blob): Promise<boolean> => file.size < 1 << 12 && !(await file.text()).replace(/[\s\uFEFF\0]+/g, "");

/** Round LM-C127: "~$orders.xlsx", which Excel and Word keep beside a file for as long as it is open: who has it, and none of its content. */
export const isOpenMarker = (name: string): boolean => /^~\$/.test(name);
const isClutter = (entry: Named) =>
  /(^|\/)__MACOSX\//.test(entry.path) || entry.name.startsWith(".") || isOpenMarker(entry.name) || /^(thumbs\.db|desktop\.ini)$/i.test(entry.name);

const LOG = /\.(csv|tsv|csv\.gz|tsv\.gz|xlsx|xlsm|xlsb|xls|ods|parquet|accdb|accde|mdb|mde|rds|rda|rdata|sav|zsav|dta|dbf|feather|arrow|xes|xes\.gz|mxml|mxml\.gz|jsonocel|xmlocel|sqlite|sqlite3|jsonl|ndjson|jsonl\.gz|ndjson\.gz|hl7)$/i;
/** Names that may hold a log, but just as often a read-me, metadata or a model: taken only when nothing else is a log. */
const MAYBE_LOG = /\.(txt|json|xml|db|db3|sql|gz|html?|mht|mhtml)$/i;
/** Round LM-C369: a list printed to a PDF or kept in a Word document; beside any of the others it is the manual. */
const DOCUMENT = /\.(pdf|docx)$/i;
const MODEL = /\.(pnml|bpmn|ptml)$/i;

/** The archive's logs, largest first; files that are only maybe logs when it holds no plain log. */
export function logEntries<T extends Named>(entries: readonly T[]): T[] {
  const content = entries.filter((entry) => !isClutter(entry) && entry.size > 0);
  const sure = content.filter((entry) => LOG.test(entry.name));
  // Round LM-C79: a program's log ("shop.log", "shop.log.1") among files that hold no plain log; beside one it is a tool's own.
  const maybe = sure.length ? sure : content.filter((entry) => (MAYBE_LOG.test(entry.name) || isProgramLogName(entry.name)) && !/^(readme|license|licence|notice|changelog)\b/i.test(entry.name));
  const pool = maybe.length ? maybe : content.filter((entry) => DOCUMENT.test(entry.name));
  return [...pool].sort((a, b) => b.size - a.size || a.path.localeCompare(b.path, undefined, { numeric: true }));
}

const typeOf = (name: string) => /\.tsv$/i.test(name) ? "text/tab-separated-values" : /\.csv$/i.test(name) ? "text/csv" : /\.xes$/i.test(name) ? "application/xml" : "";

/** The file `entry` of the archive, taken out (a slice for a stored file, inflated in the browser otherwise). */
export async function extractEntry(archive: Blob, entry: ArchiveEntry, signal?: AbortSignal): Promise<File> {
  signal?.throwIfAborted();
  if (entry.method === IN_TAR) return new File([archive.slice(entry.offset, entry.offset + entry.size)], entry.name, { type: typeOf(entry.name) });
  if (entry.flags & 1) throw new Error(`“${entry.path}” in the archive is protected by a password. Extract it with your zip tool and open the extracted file.`);
  const local = await bytesOf(archive, entry.offset, entry.offset + 30);
  if (u32(local, 0) !== 0x04034b50) throw new Error(NOT_ZIP);
  const start = entry.offset + 30 + u16(local, 26) + u16(local, 28);
  const data = archive.slice(start, start + entry.compressed);
  const type = typeOf(entry.name);
  if (entry.method === 0) return new File([data], entry.name, { type });
  if (entry.method !== 8)
    throw new Error(`“${entry.path}” in the archive is compressed in a way the browser cannot read (method ${entry.method}). Extract it with your zip tool and open the extracted file.`);
  if (typeof DecompressionStream === "undefined") throw new Error("this browser cannot read zip archives. Extract the log and open that file.");
  const reader = data.stream().pipeThrough(new DecompressionStream("deflate-raw")).getReader();
  const cancel = () => { reader.cancel().catch(() => undefined); };
  signal?.addEventListener("abort", cancel, { once: true });
  // Chunks folded into Blobs every 16 MB, as gzip files are, so a big log is not one long list of small arrays.
  let folded = new Blob([]), pending: Uint8Array<ArrayBuffer>[] = [], pendingBytes = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      signal?.throwIfAborted();
      if (done) break;
      pending.push(value as Uint8Array<ArrayBuffer>);
      pendingBytes += value.byteLength;
      if (pendingBytes >= 16 << 20) { folded = new Blob([folded, ...pending]); pending = []; pendingBytes = 0; }
    }
    return new File([folded, ...pending], entry.name, { type });
  } catch (cause) {
    if (signal?.aborted) throw signal.reason;
    if (cause instanceof RangeError || (cause instanceof DOMException && /memory|quota/i.test(cause.message)))
      throw new Error("the browser ran out of memory while extracting the log; extract it with your zip tool and open the extracted file");
    throw new Error(`“${entry.path}” in the archive is damaged. Extract it with your zip tool and open the extracted file.`);
  } finally {
    signal?.removeEventListener("abort", cancel);
  }
}

/** What an archive opened: shown above the Event log, with the other logs to open instead. */
export interface ArchiveNote {
  archive: File;
  /** The path opened. */
  opened: string;
  /** Chosen with "Open … instead" (not the largest by Minera). */
  picked: boolean;
  others: { path: string; size: number }[];
  /** Every other log is of the same kind (tables or XES), so all of them can open as one log. */
  joinable: boolean;
}

const notes = new WeakMap<File, ArchiveNote>();
const picks = new WeakMap<File, string[]>();
/** The note of a log taken out of an archive. */
export const archiveNote = (file: File | null | undefined): ArchiveNote | undefined => file ? notes.get(file) : undefined;

/** The archive to open again with only these of its files (several: as one log). */
export function archivePickFile(archive: File, paths: readonly string[]): File {
  const copy = new File([archive], archive.name, { type: archive.type, lastModified: archive.lastModified });
  picks.set(copy, [...paths]);
  return copy;
}

/** Round LM-C29: a table log (CSV, TSV, Excel, Parquet), as opposed to XES or object-centric. */
export const isTableLogName = (name: string): boolean => kindOf(name) === "table";
const kindOf = (name: string) => /\.(csv|tsv|txt|csv\.gz|tsv\.gz|xlsx|xlsm|xlsb|xls|ods|parquet|accdb|accde|mdb|mde|rds|rda|rdata|sav|zsav|dta|dbf|feather|arrow|pdf|docx)$/i.test(name) ? "table" : /\.(xes|mxml)(\.gz)?$/i.test(name) ? "xes" : isProgramLogName(name) ? "lines" : isHl7Name(name) ? "messages" : isMailName(name) ? "mails" : isCalendarName(name) ? "calendar" : "other";
/** "orders_2024-01.csv" and "orders_2024-02.csv": parts of one export, told by the same name apart from numbers. */
const partKey = (name: string) => isHl7Name(name) ? "messages" : /\.eml$/i.test(name) ? "mails" : (isProgramLogName(name) ? name.replace(/\.gz$/i, "").replace(/([._-]\d[\d._-]*)+$/, "") : name).toLowerCase().replace(/\d+/g, "#");
/** Logs all of one kind (tables or XES), which open together as one log. */
export function joinableLogs(logs: readonly Named[]): boolean {
  const kinds = new Set(logs.map((entry) => kindOf(entry.name)));
  return logs.length > 1 && kinds.size === 1 && !kinds.has("other");
}
/** Several logs of one kind (tables or XES) named alike apart from numbers: a file a month of one export. */
export function partsOfOneLog(logs: readonly Named[]): boolean {
  if (logs.length < 2) return false;
  const key = partKey(logs[0].name), kind = kindOf(logs[0].name);
  return kind !== "other" && logs.every((entry) => kindOf(entry.name) === kind && partKey(entry.name) === key);
}

/**
 * Round LM-C27: an archive or folder holding several logs none of which is
 * clearly the log (sizes alike, or a folder of different logs): which to open
 * is asked before anything opens, instead of opening one by size.
 */
export class LogChoiceError extends Error {
  constructor(message: string, readonly options: ReadonlyArray<{ label: string; file: () => File }>) {
    super(message);
    this.name = "LogChoiceError";
  }
}

/** The largest log is clearly the log when it is at least this many times the next one. */
const CLEARLY_LARGEST = 3;
/** Logs offered one by one at most; more are opened by size, with the note listing the others. */
const CHOICES = 6;

/** The logs to choose from, by name with their size, and "Open all N as one log" when they are of one kind. */
export function logChoice(where: string, logs: ReadonlyArray<Named>, open: (paths: string[]) => File, joinable: boolean): LogChoiceError {
  const ordered = [...logs].sort((a, b) => a.path.localeCompare(b.path, undefined, { numeric: true, sensitivity: "base" }));
  const options = ordered.map((log) => ({ label: `Open “${log.path}” (${sizeText(log.size)})`, file: () => open([log.path]) }));
  if (joinable) options.push({ label: `Open all ${logs.length} as one log`, file: () => open(ordered.map((log) => log.path)) });
  return new LogChoiceError(`${where} holds ${logs.length} different logs of similar size. Which one should open?`, options);
}

/**
 * The files of an archive to open: the one log in it; every part when its logs
 * are parts of one export (same kind, same name apart from numbers: a file a
 * month); otherwise the largest log. The files picked with `archivePickFile`
 * when there are such. The first file carries the archive's note.
 */
export async function archiveLogFiles(archive: File, signal?: AbortSignal): Promise<File[]> {
  const packed = await readableArchive(archive, signal), entries = await archiveEntries(packed);
  // Round LM-C372: of a saved analysis its log alone; its setup is a JSON file beside it, and the table it was made of may be another.
  if (entries.some((entry) => entry.path === ANALYSIS_ENTRY)) { const { analysisLogFile, readAnalysisFile } = await import("./analysis-file"), analysis = await readAnalysisFile(packed, signal); if (analysis) return [analysisLogFile(analysis)]; }
  const logs = logEntries(entries);
  if (!logs.length) {
    const models = entries.filter((entry) => !isClutter(entry) && MODEL.test(entry.name));
    throw new Error(models.length
      ? `${archive.name} holds process models (${models.slice(0, 3).map((entry) => `“${entry.name}”`).join(", ")}), not an event log. Open an event log first; Conformance can then check it against a model.`
      : entries.some((entry) => isZipName(entry.name))
        ? `${archive.name} holds further zip archives. Extract the one with the log and open it.`
        : `${archive.name} holds no event log (CSV, Excel, Parquet, XES, OCEL or PDF file).`);
  }
  const picked = picks.get(archive);
  const open = async (chosen: ArchiveEntry[]): Promise<File[]> => {
    // In archive order, as the files of an export are named.
    chosen = [...chosen].sort((a, b) => a.path.localeCompare(b.path, undefined, { numeric: true, sensitivity: "base" }));
    const files: File[] = [];
    for (const entry of chosen) files.push(await extractEntry(packed, entry, signal));
    const openedPaths = new Set(chosen.map((entry) => entry.path));
    const others = logs.filter((entry) => !openedPaths.has(entry.path));
    // Several files opened as one log are listed by the note on combined logs.
    if (chosen.length === 1 && (others.length || entries.length > 1 || picked))
      notes.set(files[0], {
        archive,
        opened: chosen[0].path,
        picked: !!picked,
        others: others.map((entry) => ({ path: entry.path, size: entry.size })),
        joinable: joinableLogs(logs),
      });
    return files;
  };
  if (picked) {
    const chosen = picked.map((path) => logs.find((entry) => entry.path === path)).filter((entry): entry is ArchiveEntry => !!entry);
    if (!chosen.length) throw new Error(`${archive.name} no longer holds “${picked[0]}”.`);
    return open(chosen);
  }
  if (partsOfOneLog(logs)) return open(logs);
  // Round LM-C81: JSON files are told by what is in them (their names often end in random letters).
  if (logs.length > 1 && logs.every((entry) => isJsonPartName(entry.name))) {
    const files: File[] = [];
    for (const entry of [...logs].sort((a, b) => a.path.localeCompare(b.path, undefined, { numeric: true, sensitivity: "base" }))) files.push(keepPath(await extractEntry(packed, entry, signal), entry.path));
    const joined = await (await import("./combined-log")).jsonPartsLog(files, archive.name.replace(ZIP_NAME, ""), false, signal);
    if (joined) return [joined];
  }
  const single = (): Promise<File[]> => {
    // Round LM-C27: no log clearly the largest (a log beside its variants, two exports of a week): asked first.
    if (logs.length > 1 && logs.length <= CHOICES && logs[0].size < CLEARLY_LARGEST * logs[1].size)
      throw logChoice(archive.name, logs, (paths) => archivePickFile(archive, paths), joinableLogs(logs));
    return open([logs[0]]);
  };
  // Round LM-C29: an export of an event table with the tables that describe it (cases.csv, customers.csv beside
  // events.csv): the events (or their parts) open with the columns of each table that holds their ids.
  const tables = logs.filter((entry) => kindOf(entry.name) === "table");
  if (tables.length < 2) return single();
  const byPart = new Map<string, ArchiveEntry[]>();
  for (const entry of tables) byPart.set(partKey(entry.name), [...byPart.get(partKey(entry.name)) ?? [], entry]);
  const size = (group: readonly ArchiveEntry[]) => group.reduce((sum, entry) => sum + entry.size, 0);
  const events = [...byPart.values()].sort((a, b) => size(b) - size(a))[0];
  const described = tables.filter((entry) => !events.includes(entry) && entry.size <= LOOKUP_STREAM_LIMIT);
  if (!described.length) return single();
  const chosen = [...events, ...described].sort((a, b) => a.path.localeCompare(b.path, undefined, { numeric: true, sensitivity: "base" }));
  const files: File[] = [];
  const entryOf = new Map<File, ArchiveEntry>();
  for (const entry of chosen) { const file = await extractEntry(packed, entry, signal); files.push(file); entryOf.set(file, entry); }
  return lookupOpen(files, {
    fallback: single,
    annotate: (result, unused) => {
      const usedPaths = new Set(chosen.filter((entry) => !unused.some((file) => entryOf.get(file) === entry)).map((entry) => entry.path));
      const others = logs.filter((entry) => !usedPaths.has(entry.path));
      if (others.length)
        notes.set(result, { archive, opened: events.length > 1 ? `${events[0].path} and ${events.length - 1} more` : events[0].path, picked: false, others: others.map((entry) => ({ path: entry.path, size: entry.size })), joinable: false });
    },
  });
}

const sizeText = (bytes: number) => bytes >= 1 << 20 ? `${(bytes / (1 << 20)).toLocaleString("en-US", { maximumFractionDigits: 1 })} MB` : `${Math.max(1, Math.round(bytes / 1024)).toLocaleString("en-US")} KB`;
const quoted = (path: string) => `“${path}”`;

/** "Opened “2020/DomesticDeclarations.xes.gz” from BPI_2020.zip, its largest log. It also holds: “PermitLog.xes.gz” (4.2 MB), …" */
export function archiveNoteText(note: ArchiveNote): string {
  const opened = `Opened ${quoted(note.opened)} from ${note.archive.name}${note.others.length && !note.picked ? ", its largest log" : ""}.`;
  if (!note.others.length) return opened;
  const listed = note.others.slice(0, 8).map((other) => `${quoted(other.path)} (${sizeText(other.size)})`).join(", ");
  const more = note.others.length > 8 ? ` and ${note.others.length - 8} more` : "";
  return note.others.length === 1 ? `${opened} It also holds ${listed}.` : `${opened} It also holds ${note.others.length} other logs: ${listed}${more}.`;
}
