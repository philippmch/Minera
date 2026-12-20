// Round LM-C9: several exports of one log opened together. Real systems export
// a month (or a plant, or a region) at a time; the files are read in name
// order and opened as one log: tables (CSV, TSV, Excel, Parquet, gzip CSV) row
// under row behind one header, XES logs trace by trace. A row that two files
// both hold (exports whose periods overlap) is kept once, and an XES case that
// runs across files becomes one case.
import { csvHeaderLine, csvHeaderNames, csvRecords, delimiterForHeader, csvDataRows } from "./app-logic";
import { completeRecordsEnd } from "./csv-date-time";
import { withoutPreamble } from "./csv-preamble";
import { sampledXesFile } from "./log-sample";
import { openableLogFile } from "./opened-log-file";
import { archiveLogFiles, isZipName } from "./zip-archive";

export interface CombinedLog {
  /** The files as given, in the order they were read (by name). */
  files: Array<{name: string; rows: number}>;
  /** Rows (CSV) or events (XES) held by an earlier file as well, kept once. */
  duplicates: number;
  /** XES: cases found in more than one file, joined into one. */
  joinedCases: number;
  kind: "table" | "xes";
}

const combined = new WeakMap<File, CombinedLog>();
/** What a combined log was made of, for the Event log's note. */
export const combinedLogOf = (file: File | null | undefined): CombinedLog | undefined => file ? combined.get(file) : undefined;

const pending = new WeakMap<File, File[]>();
/**
 * A stand-in for several files to open as one (named like the log they make):
 * the open combines them before anything else, so a canceled or replaced open
 * never reads them all.
 */
export function combinedStandIn(files: readonly File[]): File {
  const ordered = orderedFiles(files);
  const stand = new File([], combinedName(ordered), {type: ordered[0].type});
  pending.set(stand, ordered);
  return stand;
}
/** The files a stand-in holds, or undefined for an ordinary file. */
export const standInFiles = (file: File): File[] | undefined => pending.get(file);

/** Files in name order, numbers by their value ("log 2" before "log 10"). */
export function orderedFiles(files: readonly File[]): File[] {
  return [...files].sort((a, b) => a.name.localeCompare(b.name, undefined, {numeric: true, sensitivity: "base"}));
}

/** "orders_2024-01.csv" and two more make "orders_2024-01 and 2 more.csv" (".xes" for XES logs). */
export function combinedName(files: readonly File[]): string {
  const first = files[0].name;
  const xes = files.every(file => /\.xes(?:\.gz)?$/i.test(file.name));
  const base = first.replace(/\.(?:csv|tsv|txt)\.gz$|\.xes\.gz$|\.[^.]+$/i, "");
  return `${base} and ${files.length - 1} more${xes ? ".xes" : /\.tsv(?:\.gz)?$/i.test(first) ? ".tsv" : ".csv"}`;
}

const isTable = (name: string) => /\.(?:csv|tsv|txt)$/i.test(name);
const isXes = (name: string) => /\.xes(?:\.gz)?$/i.test(name);

/** A 53-bit hash of a row (two FNV-1a passes), so millions of rows are remembered as numbers. */
function rowHash(text: string): number {
  let a = 0x811c9dc5, b = 0x9747b28c;
  for (let i = 0; i < text.length; i += 1) {
    const c = text.charCodeAt(i);
    a = Math.imul(a ^ c, 0x01000193);
    b = Math.imul(b ^ c, 0x5bd1e995);
  }
  return (a >>> 0) * 0x200000 + ((b >>> 0) & 0x1fffff);
}

/** The names of a header line, read with its own delimiter. */
function headerNames(name: string, header: string, sample: string): string[] {
  return csvHeaderNames(header, delimiterForHeader(name, header, csvDataRows(sample, true)) ?? ",").map(field => field.trim());
}

function columnsDiffer(first: {name: string; names: string[]}, other: {name: string; names: string[]}): string {
  const missing = first.names.filter(name => !other.names.includes(name));
  const extra = other.names.filter(name => !first.names.includes(name));
  const parts = [missing.length ? `no ${missing.map(name => `"${name}"`).join(", ")}` : "", extra.length ? `also ${extra.map(name => `"${name}"`).join(", ")}` : ""].filter(Boolean);
  const what = parts.length ? `has ${parts.join(" and ")}` : "has the same columns in another order or with another separator";
  return `${other.name} ${what} where ${first.name} does not match. Files open together when they share one header (the same columns in the same order); open them one at a time otherwise.`;
}

/**
 * The files opened as one log. Tables are each opened as they would be alone
 * (Excel and Parquet as CSV, any encoding as UTF-8, lines above the header
 * left out) and must share their header; XES logs keep the first file's
 * head (extensions, globals, classifiers) and gather every file's traces.
 */
export async function combinedLogFile(files: readonly File[], signal?: AbortSignal): Promise<File> {
  // Round LM-C26: a zip among them (a zip a month) gives its log.
  const unpacked: File[] = [];
  for (const file of files) { if (isZipName(file.name)) unpacked.push(...await archiveLogFiles(file, signal)); else unpacked.push(file); }
  const ordered = orderedFiles(unpacked);
  const opened: File[] = [];
  for (const file of ordered) { opened.push(await openableLogFile(file, signal)); signal?.throwIfAborted(); }
  const name = combinedName(ordered);
  if (opened.every(file => isTable(file.name))) return combinedTables(ordered, opened, name, signal);
  if (opened.every(file => isXes(file.name))) return combinedXes(ordered, opened, name, signal);
  const kinds = ordered.map((file, index) => `${file.name} (${isTable(opened[index].name) ? "a table" : isXes(opened[index].name) ? "an XES log" : "an object-centric or other log"})`);
  throw new Error(`these files cannot open as one log: ${kinds.join(", ")}. Several files open together when they are all tables (CSV, Excel, Parquet) or all XES logs.`);
}

async function combinedTables(given: readonly File[], opened: readonly File[], name: string, signal?: AbortSignal): Promise<File> {
  const parts: string[] = [], seen = new Set<number>(), info: CombinedLog = {files: [], duplicates: 0, joinedCases: 0, kind: "table"};
  let first: {name: string; header: string; names: string[]} | null = null;
  for (let index = 0; index < opened.length; index += 1) {
    let file = opened[index];
    let sample = await file.slice(0, 1 << 16).text();
    const preamble = withoutPreamble(file, sample, file.size > 1 << 16);
    if (preamble) { file = preamble.file; sample = await file.slice(0, 1 << 16).text(); }
    const header = csvHeaderLine(sample).replace(/\s+$/, "");
    const names = headerNames(given[index].name, header, sample);
    if (!first) { first = {name: given[index].name, header, names}; parts.push(header, "\n"); }
    else if (header !== first.header) throw new Error(columnsDiffer(first, {name: given[index].name, names}));
    // Only rows an earlier file held are left out: a file's own repeated rows are its data.
    let rows = 0, skippedHeader = false, carry = "";
    const own: number[] = [];
    const take = (text: string) => {
      const kept: string[] = [];
      for (const record of csvRecords(text, false, Number.POSITIVE_INFINITY)) {
        if (!skippedHeader) { skippedHeader = true; continue; }
        rows += 1;
        const hash = rowHash(record);
        if (seen.has(hash)) { info.duplicates += 1; continue; }
        own.push(hash);
        kept.push(record);
      }
      if (kept.length) parts.push(kept.join("\n"), "\n");
    };
    const reader = file.stream().pipeThrough(new TextDecoderStream()).getReader();
    for (;;) {
      const {done, value} = await reader.read();
      if (done) break;
      signal?.throwIfAborted();
      carry += value;
      if (carry.length < 1 << 22) continue;
      const end = completeRecordsEnd(carry);
      if (!end) continue;
      take(carry.slice(0, end));
      carry = carry.slice(end);
    }
    take(carry);
    for (const hash of own) seen.add(hash);
    info.files.push({name: given[index].name, rows});
  }
  const result = new File(parts, name, {type: name.endsWith(".tsv") ? "text/tab-separated-values" : "text/csv"});
  combined.set(result, info);
  return result;
}

const EVENT_BLOCK = /<event[\s>][\s\S]*?<\/event>|<event\b[^>]*\/>/g;
const FIRST_EVENT = /<event[\s>/]/;

const EVENT_TIME = /<date\s[^>]*?key\s*=\s*["']time:timestamp["'][^>]*?>|<date\s[^>]*?value\s*=\s*["'][^"']*["'][^>]*?key\s*=\s*["']time:timestamp["'][^>]*?>/;
const DATE_VALUE = /value\s*=\s*(["'])([\s\S]*?)\1/;
const eventTime = (event: string): number => {
  const tag = EVENT_TIME.exec(event);
  const value = tag ? DATE_VALUE.exec(tag[0])?.[2] : undefined;
  return value === undefined ? Number.NaN : Date.parse(value);
};

/**
 * A trace with more events: in time order when every event has a readable
 * time (XES keeps events in file order, and a later file may hold a case's
 * earlier events), else after the ones it had.
 */
function joinedTrace(trace: string, added: readonly string[]): string {
  const first = trace.search(FIRST_EVENT), close = trace.lastIndexOf("</trace>");
  const held = trace.match(EVENT_BLOCK) ?? [];
  if (first < 0) return `${trace.slice(0, close)}${added.map(event => `${event}\n`).join("")}${trace.slice(close)}`;
  const lastEnd = (() => { const last = held[held.length - 1]; return trace.lastIndexOf(last) + last.length; })();
  const events = [...held, ...added].map((event, index) => ({event, index, time: eventTime(event)}));
  if (events.every(entry => Number.isFinite(entry.time))) events.sort((a, b) => a.time - b.time || a.index - b.index);
  return `${trace.slice(0, first)}${events.map(entry => entry.event).join("\n")}${trace.slice(lastEnd)}`;
}

async function combinedXes(given: readonly File[], opened: readonly File[], name: string, signal?: AbortSignal): Promise<File> {
  const traces: string[] = [], byCase = new Map<string, number>(), info: CombinedLog = {files: [], duplicates: 0, joinedCases: 0, kind: "xes"};
  let head = "", tail = "</log>\n";
  for (let index = 0; index < opened.length; index += 1) {
    let rows = 0;
    const joined = new Set<string>();
    const shell = await sampledXesFile(opened[index], (id, block) => {
      const events = block.match(EVENT_BLOCK) ?? [];
      rows += events.length;
      // A trace without a name of its own (an id from its place in the file) is never joined.
      const named = !/^#\d+$/.test(id);
      const at = named ? byCase.get(id) : undefined;
      const earlier = at === undefined ? null : traces[at];
      const close = earlier ? earlier.lastIndexOf("</trace>") : -1;
      if (earlier && close >= 0 && FIRST_EVENT.test(block)) {
        const held = new Set((earlier.match(EVENT_BLOCK) ?? []).map(event => event.replace(/\s+/g, " ")));
        const added = events.filter(event => !held.has(event.replace(/\s+/g, " ")));
        info.duplicates += events.length - added.length;
        if (!joined.has(id)) { joined.add(id); info.joinedCases += 1; }
        traces[at!] = joinedTrace(earlier, added);
      } else {
        if (named && !byCase.has(id)) byCase.set(id, traces.length);
        traces.push(block);
      }
      return false;
    }, opened[index].name);
    signal?.throwIfAborted();
    if (index === 0) {
      const text = await shell.file.text(), end = text.lastIndexOf("</log>");
      head = end < 0 ? text : text.slice(0, end);
      tail = end < 0 ? "</log>\n" : text.slice(end);
    }
    info.files.push({name: given[index].name, rows});
  }
  const result = new File([head, ...traces.flatMap(trace => [trace, "\n"]), tail], name, {type: "application/xml"});
  combined.set(result, info);
  return result;
}

const count = (n: number) => n.toLocaleString("en-US");

/** The Event log's note on a log opened from several files. */
export function combinedNotice(log: CombinedLog): string {
  const unit = log.kind === "xes" ? "events" : "rows";
  const one = (n: number, what: string) => `${count(n)} ${n === 1 ? what.slice(0, -1) : what}`;
  const listed = (file: {name: string; rows: number}) => `${file.name} (${one(file.rows, unit)})`;
  // Round LM-C26: a zip of 33 monthly exports named every file, a paragraph long; the first and last few say the same.
  const files = log.files.length > 8
    ? `${log.files.slice(0, 3).map(listed).join(", ")}, … ${log.files.length - 5} more …, ${log.files.slice(-2).map(listed).join(", ")}; ${one(log.files.reduce((sum, file) => sum + file.rows, 0), unit)} in all`
    : log.files.map(listed).join(", ");
  const kept = log.duplicates ? ` ${one(log.duplicates, unit)} that an earlier file held as well ${log.duplicates === 1 ? "was" : "were"} kept once.` : "";
  const joined = log.joinedCases ? ` ${count(log.joinedCases)} ${log.joinedCases === 1 ? "case runs" : "cases run"} across files and ${log.joinedCases === 1 ? "is" : "are"} one case here.` : "";
  return `This log was opened from ${log.files.length} files, read in name order: ${files}.${kept}${joined}`;
}
