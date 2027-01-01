// The event log last opened in this browser, kept so a page reload opens it
// again (with its filters and the view that was shown) instead of dropping
// back to the start page, and so the start page can offer it on the next
// visit. The file itself stays in the browser's own storage (IndexedDB) on
// this machine; "Forget" on the start page removes it.
//
// Two records: "file" (the upload and how it was opened, written once per
// open) and "state" (filters and view, rewritten as they change, so the file
// is never copied again). Round LM-C72: the logs opened before it are kept
// beside it, a few of them, and offered below it. Every access swallows storage failures: a browser
// that refuses (private mode, a full quota) simply remembers nothing.
import type { CsvOptions, FilterOptions, MineOptions, MinerOptions } from "./api";
import type { CompareChoice } from "./case-groups";
import type { KeptLog } from "./flat-cases";
import type { ChosenColumns } from "./log-setups";
import type { KeptZones } from "./csv-row-zones";
import type { FilePick } from "./opened-log-file";

export interface LastLogFile {
  id: string;
  file: File;
  xesActivityAttribute?: string;
  xesOptions?: CsvOptions;
  miningOptions?: MineOptions;
  /** Round LM-C75: the sheet, table or list chosen in the file. */
  pick?: FilePick;
  /** Round LM-C75: how the log was made from other files, in words, where the file kept no longer says (several files joined, a sample, fewer columns). */
  made?: string[];
  /** Round LM-C79: the file as it was before each step's start and end were read together, to show every event again. */
  apart?: { file: File; pick?: FilePick; text: string; back?: string; pause?: number; roles?: Readonly<Record<string, string>> };
  /** Round LM-C93: the table the log was made of when its columns were chosen, and how, to choose them again. */
  table?: { file: File; chosen: ChosenColumns };
  /** Round LM-C161: how the times beside a column of time zones were read, to read them the other way. */
  zones?: KeptZones;
  savedAt: number;
}

export interface LastLogState {
  id: string;
  filters: (FilterOptions & MinerOptions) | null;
  /** A view route such as "#/view/timing", or null. */
  route: string | null;
  /** Round LM-C77: what the Compare view and the report compare, null for nothing chosen. */
  compare?: CompareChoice | null;
}

export interface LastLog extends LastLogFile {
  filters: (FilterOptions & MinerOptions) | null;
  route: string | null;
  compare?: CompareChoice | null;
}

/** A small async key-value store; IndexedDB in the browser, a Map in tests. */
export interface LastLogStore {
  get(key: string): Promise<unknown>;
  put(key: string, value: unknown): Promise<void>;
  delete(key: string): Promise<void>;
}

/**
 * Logs above this size are not kept: the largest one that opens (MAX_LOG_BYTES in api.ts). Round NM: it was 128 MB, the
 * limit of uploads until round ND, so a reload of the page dropped a log of 290 MB with its filters, and the start page did not offer it.
 */
export const LAST_LOG_MAX_BYTES = 1024 * 1024 * 1024;
/** Round LM-C73: the id of a log this browser could not keep a copy of (its storage is blocked, or the log too large). */
export const UNKEPT_LOG = "unkept";
const TAB_KEY = "minera.tab-log";

/** Round LM-C72: a log opened before the last one, kept the same way ("file:<id>" and "state:<id>") and listed under "earlier". */
export interface EarlierLog { id: string; name: string; size: number; savedAt: number; }
/** How many logs are kept beside the last one, and how much they may take together. */
export const EARLIER_LOGS = 4, EARLIER_LOGS_BYTES = 1024 * 1024 * 1024;

/** Round LM-C76: what is kept of a log goes with it: its file, its filters and view, and its cases to compare a later export with. */
async function forgetKept(store: LastLogStore, id: string): Promise<void> {
  for (const part of ["file", "state", "cases"]) await store.delete(`${part}:${id}`);
}

/** The logs opened before the last one, latest first. */
export async function readEarlierLogs(store: LastLogStore): Promise<EarlierLog[]> {
  try {
    const list = await store.get("earlier");
    return Array.isArray(list) ? list.filter((item): item is EarlierLog => typeof item === "object" && item !== null && typeof (item as EarlierLog).id === "string" && typeof (item as EarlierLog).name === "string") : [];
  } catch {
    return [];
  }
}

/** Keeps the last log among the earlier ones as `file` takes its place; a file opened again (by name and size) is listed once. */
async function keepEarlier(store: LastLogStore, file: File): Promise<void> {
  try {
    const last = await store.get("file") as LastLogFile | undefined, same = (item: { name: string; size: number }) => item.name === file.name && item.size === file.size;
    const known = await readEarlierLogs(store);
    let list = known.filter((item) => !same(item));
    if (last && isFile(last.file) && !same(last.file)) {
      await store.put(`file:${last.id}`, last);
      const state = await store.get("state") as LastLogState | undefined;
      if (state?.id === last.id) await store.put(`state:${last.id}`, state);
      list = [{ id: last.id, name: last.file.name, size: last.file.size, savedAt: last.savedAt }, ...list.filter((item) => item.name !== last.file.name || item.size !== last.file.size)];
    }
    let bytes = 0;
    list = list.slice(0, EARLIER_LOGS).filter((item) => (bytes += item.size) <= EARLIER_LOGS_BYTES);
    await store.put("earlier", list);
    for (const item of known) if (!list.some((kept) => kept.id === item.id)) await forgetKept(store, item.id);
    // The same file opened again takes the last log's place under another id.
    if (last && same(last.file)) await store.delete(`cases:${last.id}`);
  } catch {
    // no room for more than the last log
  }
}

/** An earlier log made the last one again, with its filters and view; null when it is no longer kept. */
export async function takeEarlierLog(store: LastLogStore, id: string, now = Date.now()): Promise<LastLog | null> {
  try {
    const record = await store.get(`file:${id}`) as LastLogFile | undefined;
    if (!record || !isFile(record.file)) { await forgetEarlierLog(store, id); return null; }
    const state = await store.get(`state:${id}`) as LastLogState | undefined;
    await keepEarlier(store, record.file);
    await store.put("state", state?.id === id ? state : { id, filters: null, route: null } satisfies LastLogState);
    await store.put("file", { ...record, savedAt: now });
    return readLastLog(store);
  } catch {
    return null;
  }
}

/** Round LM-C153: an earlier log's file and how it was opened, left where it is. */
export async function readKeptLog(store: LastLogStore, id: string): Promise<LastLogFile | null> {
  try {
    const record = await store.get(`file:${id}`) as LastLogFile | undefined;
    return record && isFile(record.file) ? record : null;
  } catch {
    return null;
  }
}

export async function forgetEarlierLog(store: LastLogStore, id: string): Promise<void> {
  try {
    await store.put("earlier", (await readEarlierLogs(store)).filter((item) => item.id !== id));
    await forgetKept(store, id);
  } catch {
    // nothing remembered either way
  }
}

/** Drops function-valued options (callbacks cannot be stored). */
export function storableOptions<T extends object>(options: T | undefined): T | undefined {
  if (!options) return undefined;
  return Object.fromEntries(Object.entries(options).filter(([, value]) => typeof value !== "function" && value !== undefined)) as T;
}

/** Only a view route is restored: tools keep their own inputs. */
export function restorableRoute(route: string | null | undefined): string | null {
  return typeof route === "string" && /^#\/view\/[a-z-]+$/.test(route) ? route : null;
}

function isFile(value: unknown): value is File {
  return typeof File !== "undefined" ? value instanceof File : typeof value === "object" && value !== null && "name" in value && "size" in value;
}

export async function saveLastLog(store: LastLogStore, entry: Omit<LastLogFile, "id" | "savedAt">, now = Date.now()): Promise<string | null> {
  if (entry.file.size > LAST_LOG_MAX_BYTES) return null;
  const id = `${now.toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
  try {
    const record: LastLogFile = { id, file: entry.file, savedAt: now };
    if (entry.xesActivityAttribute !== undefined) record.xesActivityAttribute = entry.xesActivityAttribute;
    const xesOptions = storableOptions(entry.xesOptions), miningOptions = storableOptions(entry.miningOptions);
    if (xesOptions) record.xesOptions = xesOptions;
    if (miningOptions) record.miningOptions = miningOptions;
    if (entry.pick) record.pick = entry.pick;
    if (entry.made?.length) record.made = entry.made;
    if (entry.zones) record.zones = entry.zones;
    if (entry.apart && entry.apart.file.size <= LAST_LOG_MAX_BYTES) record.apart = entry.apart;
    if (entry.table && entry.table.file.size <= LAST_LOG_MAX_BYTES) record.table = entry.table;
    await keepEarlier(store, entry.file);
    await store.put("state", { id, filters: null, route: null } satisfies LastLogState);
    // Round NM: where the browser has no room for this log beside the earlier ones, it has the room to itself.
    try { await store.put("file", record); } catch {
      const earlier = await readEarlierLogs(store);
      if (!earlier.length) return null;
      await store.put("earlier", []);
      for (const item of earlier) await forgetKept(store, item.id);
      await store.put("file", record);
    }
    return id;
  } catch {
    return null;
  }
}

export async function saveLastLogState(store: LastLogStore, state: LastLogState): Promise<boolean> {
  try {
    const file = await store.get("file");
    // Round LM-C72: the log of another tab, opened before the last one.
    const last = !!file && typeof file === "object" && (file as LastLogFile).id === state.id;
    if (!last && !(await readEarlierLogs(store)).some((item) => item.id === state.id)) return false;
    await store.put(last ? "state" : `state:${state.id}`, { id: state.id, filters: state.filters ? storableOptions(state.filters) ?? null : null, route: restorableRoute(state.route), ...(state.compare?.by ? { compare: state.compare } : {}) });
    return true;
  } catch {
    return false;
  }
}

/** Events of a log whose cases are kept (some 20 bytes each). */
const MOST_KEPT_EVENTS = 1_500_000;

/** Round LM-C76: keeps the cases of the log `id` names, so that the next export can be compared with it in a later session. */
export async function saveLogCases(store: LastLogStore, id: string, log: KeptLog): Promise<void> {
  if (log.filtered || log.table.steps.length > MOST_KEPT_EVENTS) return;
  try {
    const last = await store.get("file") as LastLogFile | undefined;
    if (last?.id === id || (await readEarlierLogs(store)).some((item) => item.id === id)) await store.put(`cases:${id}`, log);
  } catch {
    // no room: it can still be compared while the app stays open
  }
}

/** The cases kept of the logs `wanted` names (by file name) other than `id`, the latest first. */
export async function readLogCases(store: LastLogStore, id: string, wanted: (name: string) => boolean): Promise<KeptLog[]> {
  const found: KeptLog[] = [];
  try {
    const last = await store.get("file") as LastLogFile | undefined;
    const logs = [...last && isFile(last.file) ? [{ id: last.id, name: last.file.name }] : [], ...await readEarlierLogs(store)];
    for (const item of logs) {
      if (item.id === id || !wanted(item.name)) continue;
      const log = await store.get(`cases:${item.id}`) as KeptLog | undefined;
      if (log && typeof log.name === "string" && log.table?.offsets instanceof Int32Array && log.table.steps instanceof Int32Array) found.push(log);
    }
  } catch {
    // nothing to compare with
  }
  return found;
}

export async function readLastLog(store: LastLogStore): Promise<LastLog | null> {
  try {
    const file = await store.get("file");
    if (!file || typeof file !== "object" || !isFile((file as LastLogFile).file) || typeof (file as LastLogFile).id !== "string") return null;
    const record = file as LastLogFile;
    const state = await store.get("state");
    const matching = state && typeof state === "object" && (state as LastLogState).id === record.id ? state as LastLogState : null;
    return { ...record, filters: matching?.filters ?? null, route: restorableRoute(matching?.route), compare: matching?.compare ?? null };
  } catch {
    return null;
  }
}

export async function forgetLastLog(store: LastLogStore): Promise<void> {
  try {
    const last = await store.get("file") as LastLogFile | undefined;
    if (last) await store.delete(`cases:${last.id}`);
    await store.delete("file");
    await store.delete("state");
  } catch {
    // nothing remembered either way
  }
}

/** The kept log this browser tab had open before the page was reloaded (its id), if any. */
export function tabLogId(storage: Pick<Storage, "getItem"> | null = sessionStore()): string | null {
  try {
    return storage?.getItem(TAB_KEY) ?? null;
  } catch {
    return null;
  }
}

/** Notes the kept log this tab shows (null: none), so a reload opens that one and not another tab's. */
export function markTabLog(id: string | null, storage: Pick<Storage, "setItem" | "removeItem"> | null = sessionStore()): void {
  try {
    if (id) storage?.setItem(TAB_KEY, id);
    else storage?.removeItem(TAB_KEY);
  } catch {
    // a tab that cannot remember just shows the start page after a reload
  }
}

function sessionStore(): Storage | null {
  try {
    return typeof sessionStorage === "undefined" ? null : sessionStorage;
  } catch {
    return null;
  }
}

/** "5 minutes ago", "2 hours ago", "3 days ago" for the start page card. */
export function savedAgo(savedAt: number, now = Date.now()): string {
  const seconds = Math.max(0, Math.round((now - savedAt) / 1000));
  const unit = (count: number, name: string) => `${count} ${name}${count === 1 ? "" : "s"} ago`;
  if (seconds < 60) return "just now";
  if (seconds < 3600) return unit(Math.floor(seconds / 60), "minute");
  if (seconds < 86400) return unit(Math.floor(seconds / 3600), "hour");
  return unit(Math.floor(seconds / 86400), "day");
}

export function fileSizeText(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(bytes < 10 * 1024 * 1024 ? 1 : 0)} MB`;
}

const DB_NAME = "minera", STORE = "last-log";

/** Round LM-C354: a file as its bytes, for browsers that keep no files (a private window of Safari). */
interface FileBytes { minera: "file-bytes"; name: string; type: string; lastModified: number; bytes: ArrayBuffer; }
/** Files together above this are not turned into bytes: they would lie in the page's memory at once. */
export const BYTES_KEPT = 256 * 1024 * 1024;
const isPlain = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && Object.getPrototypeOf(value) === Object.prototype;

/** `value` with the files in it as bytes; null where it holds none, or too much. */
export async function filesAsBytes(value: unknown, most = BYTES_KEPT): Promise<unknown> {
  let held = 0;
  const turned = async (part: unknown): Promise<unknown> => {
    if (part instanceof File) {
      if ((held += part.size) > most) throw new RangeError("too much to keep as bytes");
      return { minera: "file-bytes", name: part.name, type: part.type, lastModified: part.lastModified, bytes: await part.arrayBuffer() } satisfies FileBytes;
    }
    if (Array.isArray(part)) { const items: unknown[] = []; for (const item of part) items.push(await turned(item)); return items; }
    if (!isPlain(part)) return part;
    const own: Record<string, unknown> = {};
    for (const [key, item] of Object.entries(part)) own[key] = await turned(item);
    return own;
  };
  try { const record = await turned(value); return held ? { minera: "as-bytes", record } : null; } catch { return null; }
}

/** What was kept so with its files as files again; anything else as it is. */
export function bytesAsFiles(value: unknown): unknown {
  const turned = (part: unknown): unknown => {
    if (Array.isArray(part)) return part.map(turned);
    if (!isPlain(part)) return part;
    if (part.minera === "file-bytes") { const { bytes, name, type, lastModified } = part as unknown as FileBytes; return new File([bytes], name, { type, lastModified }); }
    return Object.fromEntries(Object.entries(part).map(([key, item]) => [key, turned(item)]));
  };
  return isPlain(value) && value.minera === "as-bytes" ? turned(value.record) : value;
}

/** The browser's IndexedDB as a LastLogStore, or null where there is none. */
export function indexedDbStore(): LastLogStore | null {
  let factory: IDBFactory | undefined;
  try {
    factory = typeof indexedDB === "undefined" ? undefined : indexedDB;
  } catch {
    factory = undefined;
  }
  if (!factory) return null;
  const idb = factory;
  let opened: Promise<IDBDatabase> | null = null;
  const database = () => opened ??= new Promise<IDBDatabase>((resolve, reject) => {
    const request = idb.open(DB_NAME, 1);
    request.onupgradeneeded = () => { if (!request.result.objectStoreNames.contains(STORE)) request.result.createObjectStore(STORE); };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => { opened = null; reject(request.error); };
  });
  const run = <T>(mode: IDBTransactionMode, work: (store: IDBObjectStore) => IDBRequest<T>) => database().then((db) => new Promise<T>((resolve, reject) => {
    const transaction = db.transaction(STORE, mode);
    const request = work(transaction.objectStore(STORE));
    transaction.oncomplete = () => resolve(request.result);
    transaction.onerror = () => reject(transaction.error);
    transaction.onabort = () => reject(transaction.error);
  }));
  const write = (key: string, value: unknown) => run("readwrite", (store) => store.put(value, key)).then(() => undefined);
  return {
    get: (key) => run("readonly", (store) => store.get(key)).then(bytesAsFiles),
    put: (key, value) => write(key, value).catch(async (refused: unknown) => {
      // A full store stays full; whatever else is wrong with a record that holds files may be the files.
      const bytes = (refused as DOMException | null)?.name === "QuotaExceededError" ? null : await filesAsBytes(value);
      if (!bytes) throw refused;
      await write(key, bytes);
    }),
    delete: (key) => run("readwrite", (store) => store.delete(key)).then(() => undefined),
  };
}
