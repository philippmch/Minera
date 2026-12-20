// Round LM-C7: a log too large for the backend's mining memory budget (or its
// --max-mine-events) was a dead end. The refusal said to "filter or split the
// log before uploading it", which the app cannot do for a log it has not
// opened, so BPI Challenge 2018 (2.5 M events) or a two-million-row export
// could not be looked at on an ordinary laptop at all. The refusal now offers
// to open a sample of the cases instead: whole cases, chosen by their case id
// (the same cases from the CSV and the XES of one log, and the same cases on
// every try), as many as the budget leaves room for.

import {csvHeaderNames, csvRecords} from "./app-logic";
import {fileRewrittenInPieces} from "./csv-date-time";

/** What the backend said when it refused a log for its size (413 MINE_LIMIT). */
export interface MineLimitEstimate {
  /** Events the backend counted in the upload. */
  events?: number;
  /** Memory it planned for mining them. */
  bytes?: number;
  /** The memory budget the plan passed. */
  budgetBytes?: number;
  /** The event cap the log passed (--max-mine-events), when that was the limit. */
  maxEvents?: number;
  /** "mine_memory_budget" or "max_mine_events". */
  limit?: string;
}

/** A sample of a log's cases, opened in place of the whole log. */
export interface LogSample {
  /** The whole log the sample was drawn from (as it was posted: decompressed, its times made readable). */
  whole: File;
  /** The share of the cases kept, from 0 to 1 (a whole percent). */
  share: number;
  /** Cases and events (rows) of the whole log and of the sample. */
  cases: number;
  keptCases: number;
  events: number;
  keptEvents: number;
  /** Why the sample was taken: the backend's refusal of the whole log. */
  estimate: MineLimitEstimate;
}

const samples = new WeakMap<File, LogSample>();

/** The sample `file` is, when it was drawn by `sampledLogFile`. */
export const logSampleOf = (file: File | null | undefined): LogSample | undefined => file ? samples.get(file) : undefined;

/**
 * The share of a refused log's cases that fits (a whole percent, at least
 * 1%), or null when the refusal does not say how far over the limit the log
 * is. A memory refusal plans for 85% of the budget, an event cap for 95% of
 * the cap: the cases differ in length, so a sample is near its share, not on it.
 */
export function sampleShare(estimate: MineLimitEstimate): number | null {
  const {events, bytes, budgetBytes, maxEvents, limit} = estimate;
  let share: number | null = null;
  if (limit === "max_mine_events" && maxEvents && events) share = maxEvents * 0.95 / events;
  else if (budgetBytes && bytes) share = budgetBytes * 0.85 / bytes;
  if (share === null || !Number.isFinite(share) || share <= 0) return null;
  return Math.max(0.01, Math.min(0.99, Math.floor(share * 100) / 100));
}

/** A case id's place in [0, 1): FNV-1a over its text, mixed, so that ids alike ("C1", "C2") fall apart. */
export function caseHash(id: string): number {
  let hash = 0x811c9dc5;
  for (let i = 0; i < id.length; i += 1) {
    hash ^= id.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  hash ^= hash >>> 16; hash = Math.imul(hash, 0x85ebca6b);
  hash ^= hash >>> 13; hash = Math.imul(hash, 0xc2b2ae35);
  hash ^= hash >>> 16;
  return (hash >>> 0) / 0x100000000;
}

/** Whether the case of this id is in a sample of `share` of the cases. */
export const caseInSample = (id: string, share: number): boolean => caseHash(id) < share;

/** "orders.csv" becomes "orders (40% of cases).csv", "log.xes.gz" becomes "log (40% of cases).xes". */
export function sampleName(name: string, share: number): string {
  const label = ` (${Math.round(share * 100)}% of cases)`;
  const plain = name.replace(/\.gz$/i, "").replace(/ \(\d+% of cases\)(?=\.[^.]+$)/, "");
  const dot = plain.lastIndexOf(".");
  return dot > 0 ? `${plain.slice(0, dot)}${label}${plain.slice(dot)}` : `${plain}${label}`;
}

/**
 * The rows of whole cases of a CSV text (its header first) whose case id is in
 * the sample, with counts of the rows and cases read and kept.
 */
export function sampledCsvText(text: string, delimiter: string, caseColumn: string, share: number,
                               seen: Set<string>, kept: Set<string>, counts: {rows: number; keptRows: number}): string {
  const records = csvRecords(text, false, Number.POSITIVE_INFINITY);
  if (!records.length) return text;
  const index = csvHeaderNames(records[0], delimiter).indexOf(caseColumn);
  if (index < 0) throw new Error(`The file has no "${caseColumn}" column.`);
  const lines = [records[0]];
  for (let row = 1; row < records.length; row += 1) {
    const id = csvHeaderNames(records[row], delimiter)[index] ?? "";
    counts.rows += 1;
    seen.add(id);
    if (!caseInSample(id, share)) continue;
    kept.add(id);
    counts.keptRows += 1;
    lines.push(records[row]);
  }
  return lines.join("\n") + "\n";
}

const TRACE_START = /<trace[\s>/]/g;
const TRACE_NAME = /<string\s[^>]*?key\s*=\s*["']concept:name["'][^>]*?>|<string\s[^>]*?value\s*=\s*["'][^"']*["'][^>]*?key\s*=\s*["']concept:name["'][^>]*?>/;
const VALUE = /value\s*=\s*(["'])([\s\S]*?)\1/;

/** The case id of an XES trace: its own concept:name (before its first event), else its place in the log. */
function traceId(block: string, index: number): string {
  const events = block.search(/<event[\s>/]/);
  const own = TRACE_NAME.exec(events < 0 ? block : block.slice(0, events));
  const value = own ? VALUE.exec(own[0])?.[2] : undefined;
  return value === undefined ? `#${index}` : value.replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");
}

/** Text pieces of a file (gzip-compressed or not), decoded as UTF-8. */
async function textPieces(file: File): Promise<ReadableStreamDefaultReader<string>> {
  const head = new Uint8Array(await file.slice(0, 2).arrayBuffer());
  const bytes = head[0] === 0x1f && head[1] === 0x8b ? file.stream().pipeThrough(new DecompressionStream("gzip")) : file.stream();
  return bytes.pipeThrough(new TextDecoderStream()).getReader();
}

/**
 * The XES log with only the traces in the sample: everything before the first
 * trace (extensions, globals, classifiers, the log's attributes) and after the
 * last is written as it was, a trace at a time, so a log of gigabytes is never
 * one string.
 */
async function sampledXesFile(file: File, share: number, name: string): Promise<{file: File; cases: number; keptCases: number; events: number; keptEvents: number}> {
  const reader = await textPieces(file);
  const parts: string[] = [];
  let carry = "", inTraces = false, cases = 0, keptCases = 0, events = 0, keptEvents = 0;
  const eventCount = (block: string) => (block.match(/<event[\s>/]/g) ?? []).length;
  // Takes the whole traces at the start of `carry`; returns where the unread rest starts.
  const takeTraces = (): number => {
    let at = 0;
    for (;;) {
      TRACE_START.lastIndex = at;
      const start = TRACE_START.exec(carry);
      if (!start) return at;
      const open = carry.indexOf(">", start.index);
      if (open < 0) return start.index;
      const end = carry[open - 1] === "/" ? open + 1 : (() => { const close = carry.indexOf("</trace>", open); return close < 0 ? -1 : close + 8; })();
      if (end < 0) return start.index;
      const block = carry.slice(start.index, end), size = eventCount(block);
      cases += 1; events += size;
      if (caseInSample(traceId(block, cases - 1), share)) { keptCases += 1; keptEvents += size; parts.push(block, "\n"); }
      at = end;
    }
  };
  for (;;) {
    const {done, value} = await reader.read();
    if (!done) carry += value;
    if (!inTraces) {
      TRACE_START.lastIndex = 0;
      const first = TRACE_START.exec(carry);
      if (first) { parts.push(carry.slice(0, first.index)); carry = carry.slice(first.index); inTraces = true; }
      else if (done) { parts.push(carry); carry = ""; }
    }
    if (inTraces) carry = carry.slice(takeTraces());
    if (done) break;
  }
  // After the last trace: the log's closing tag.
  parts.push(carry.replace(/^\s+/, ""));
  return {file: new File(parts, name, {type: "application/xml", lastModified: file.lastModified}), cases, keptCases, events, keptEvents};
}

/**
 * A sample of `share` of the log's cases, as a file of the same kind (CSV
 * rows under the header, or XES traces in the log) named for the sample;
 * `logSampleOf` tells it apart later. A sample of a sample is drawn from the
 * whole log again, at the product of the two shares.
 */
export async function sampledLogFile(file: File, options: {delimiter?: string; caseColumn?: string}, share: number,
                                     estimate: MineLimitEstimate): Promise<File> {
  const earlier = samples.get(file);
  const whole = earlier?.whole ?? file;
  const total = earlier ? Math.max(0.01, Math.floor(earlier.share * share * 100) / 100) : share;
  const name = sampleName(whole.name, total);
  let sample: LogSample, result: File;
  if (/\.xes(?:\.gz)?$/i.test(whole.name)) {
    const xes = await sampledXesFile(whole, total, name);
    result = xes.file;
    sample = {whole, share: total, cases: xes.cases, keptCases: xes.keptCases, events: xes.events, keptEvents: xes.keptEvents, estimate: earlier?.estimate ?? estimate};
  } else {
    const delimiter = options.delimiter ?? ",", caseColumn = options.caseColumn ?? "case_id";
    const seen = new Set<string>(), kept = new Set<string>(), counts = {rows: 0, keptRows: 0};
    result = await fileRewrittenInPieces(whole, text => sampledCsvText(text, delimiter, caseColumn, total, seen, kept, counts), name);
    sample = {whole, share: total, cases: seen.size, keptCases: kept.size, events: counts.rows, keptEvents: counts.keptRows, estimate: earlier?.estimate ?? estimate};
  }
  samples.set(result, sample);
  return result;
}

/** Whether a log of this name can be sampled here (a CSV-like table or an XES log). */
export const samplesLog = (name: string): boolean => /\.(?:csv|tsv|txt|xes|xes\.gz)$/i.test(name);

const count = (value: number) => value.toLocaleString("en-US");
const gigabytes = (bytes: number) => `${(bytes / 2 ** 30).toFixed(1)} GB`;

/** "Open 40% of the cases (about 840,000 of the 2,100,000 events)", the offer's button. */
export function sampleOfferLabel(estimate: MineLimitEstimate, share: number): string {
  const percent = Math.round(share * 100);
  return estimate.events ? `Open ${percent}% of the cases (about ${count(Math.round(estimate.events * share))} of the ${count(estimate.events)} events)` : `Open ${percent}% of the cases`;
}

/** The Event log's note on a sample: what it holds and why. */
export function sampleNotice(sample: LogSample): string {
  const {estimate} = sample;
  const why = estimate.limit === "max_mine_events" && estimate.maxEvents
    ? `the whole log has more events than this server mines (${count(estimate.maxEvents)})`
    : estimate.bytes && estimate.budgetBytes
      ? `mining the whole log would need about ${gigabytes(estimate.bytes)} and this server mines up to ${gigabytes(estimate.budgetBytes)}`
      : "the whole log is too large for this server";
  return `This is a sample: ${count(sample.keptCases)} of the ${count(sample.cases)} cases (${count(sample.keptEvents)} of ${count(sample.events)} events), each case with all its events, because ${why}. Counts, frequencies and times describe the sample; shares and averages are close to the whole log's.`;
}
