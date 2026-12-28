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
import {parseInstant} from "./log-clock";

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
  /**
   * Round LM-C8: the most recent cases rather than a spread of them: the
   * cases that started at or after this time text (the first event of the
   * earliest kept case, as the log writes it).
   */
  recentFrom?: string;
  /** Round LM-C10: the cases that started in a time frame the user picked (days as "YYYY-MM-DD", both included). */
  frame?: {from: string; to: string};
}

/** Which cases a sample keeps: a spread of them, the latest to start, or those started in a picked time frame. */
export type SampleKind = "spread" | "recent" | "frame";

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

/**
 * "orders.csv" becomes "orders (40% of cases).csv", "log.xes.gz" becomes "log (40% of cases).xes";
 * the most recent cases name their first day: "orders (cases from 2017-06-03).csv".
 */
export function sampleName(name: string, share: number, recentFrom?: string, frame?: {from: string; to: string}): string {
  const label = frame ? ` (cases from ${frame.from} to ${frame.to})`
    : recentFrom !== undefined ? ` (cases from ${startText(recentFrom).split(/[T ]/)[0].replace(/[\\/:*?"<>|]/g, "-")})` : ` (${Math.round(share * 100)}% of cases)`;
  const plain = name.replace(/\.gz$/i, "").replace(/ \((?:\d+% of cases|cases from [^)]*)\)(?=\.[^.]+$)/, "");
  const dot = plain.lastIndexOf(".");
  return dot > 0 ? `${plain.slice(0, dot)}${label}${plain.slice(dot)}` : `${plain}${label}`;
}

/**
 * The rows of whole cases of a CSV text (its header first) whose case id is in
 * the sample, with counts of the rows and cases read and kept.
 */
export function sampledCsvText(text: string, delimiter: string, caseColumn: string, share: number | ((id: string) => boolean),
                               seen: Set<string>, kept: Set<string>, counts: {rows: number; keptRows: number}): string {
  const keeps = typeof share === "number" ? (id: string) => caseInSample(id, share) : share;
  const records = csvRecords(text, false, Number.POSITIVE_INFINITY);
  if (!records.length) return text;
  const index = csvHeaderNames(records[0], delimiter).indexOf(caseColumn);
  if (index < 0) throw new Error(`The file has no "${caseColumn}" column.`);
  const lines = [records[0]];
  for (let row = 1; row < records.length; row += 1) {
    const id = csvHeaderNames(records[row], delimiter)[index] ?? "";
    counts.rows += 1;
    seen.add(id);
    if (!keeps(id)) continue;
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
export async function textPieces(file: File): Promise<ReadableStreamDefaultReader<string>> {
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
export async function sampledXesFile(file: File, share: number | ((id: string, block: string) => boolean), name: string,
                                     rewrite?: (block: string) => string): Promise<{file: File; cases: number; keptCases: number; events: number; keptEvents: number}> {
  const keeps = typeof share === "number" ? (id: string) => caseInSample(id, share) : share;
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
      // Round LM-C31: a kept trace may be written otherwise (without some of its attributes).
      if (keeps(traceId(block, cases - 1), block)) { keptCases += 1; keptEvents += size; parts.push(rewrite ? rewrite(block) : block, "\n"); }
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

/** When a case started and how many events it has, as the scan of a log found it. */
export interface CaseStart {
  /** Epoch ms of its earliest readable time; NaN when none of its times reads as a date. */
  start: number;
  /** That time as the log writes it. */
  text: string;
  events: number;
}

const YEAR = /(?:^|\D)(?:1[89]|2\d)\d\d(?:\D|$)/;

/** Notes an event of a case (its time text, possibly unreadable) in `starts`. */
function noteCaseEvent(starts: Map<string, CaseStart>, id: string, time: string | undefined, events = 1): void {
  // A time names its year: browsers read "week 8" or "Q3" as dates of 2001.
  const instant = time && YEAR.test(time) ? parseInstant(time) : null;
  const known = starts.get(id);
  if (!known) { starts.set(id, {start: instant ?? Number.NaN, text: instant === null ? "" : time ?? "", events}); return; }
  known.events += events;
  if (instant !== null && !(instant >= known.start)) { known.start = instant; known.text = time ?? ""; }
}

/**
 * The most recent cases that fit `share` of the log's events: the cases are
 * taken from the latest to start backwards while their events fit, cases
 * starting at the same moment together, so "the cases from this time on" is
 * exactly what is kept. Cases without a readable time are left out. Null when
 * not even the latest cases fit, or fewer than half the cases have a readable time.
 */
export function recentCases(starts: ReadonlyMap<string, CaseStart>, share: number): {ids: Set<string>; from: string} | null {
  let total = 0, timed = 0;
  const order: Array<[string, CaseStart]> = [];
  for (const entry of starts) {
    total += entry[1].events;
    if (Number.isFinite(entry[1].start)) { timed += 1; order.push(entry); }
  }
  if (!order.length || timed * 2 < starts.size) return null;
  order.sort((a, b) => b[1].start - a[1].start);
  const budget = total * share, ids = new Set<string>();
  let used = 0, from = "";
  for (let at = 0; at < order.length;) {
    let end = at, events = 0;
    while (end < order.length && order[end][1].start === order[at][1].start) events += order[end++][1].events;
    if (used + events > budget) break;
    for (let i = at; i < end; i += 1) ids.add(order[i][0]);
    used += events; from = order[at][1].text; at = end;
  }
  return ids.size ? {ids, from} : null;
}

/** The value of a `key` attribute in an XES tag ("<date key=... value=.../>"), in either attribute order. */
const tagValue = (tag: string): string | undefined => VALUE.exec(tag)?.[2];

/** The day a case started, as the log writes it ("2024-03-15"); "" when its start does not read as a date. */
export function startDay(start: CaseStart): string {
  if (!Number.isFinite(start.start)) return "";
  const written = /^(\d{4}-\d\d-\d\d)/.exec(start.text.trim());
  return written ? written[1] : new Date(start.start).toISOString().slice(0, 10);
}

/** What a log's case starts span: the first and last start day, and the cases and events with and without one. */
export interface StartSpan { first: string; last: string; cases: number; timedCases: number; events: number }

export function startSpan(starts: ReadonlyMap<string, CaseStart>): StartSpan | null {
  let first = "", last = "", timedCases = 0, events = 0;
  for (const start of starts.values()) {
    events += start.events;
    const day = startDay(start);
    if (!day) continue;
    timedCases += 1;
    if (!first || day < first) first = day;
    if (!last || day > last) last = day;
  }
  return timedCases ? {first, last, cases: starts.size, timedCases, events} : null;
}

/** The cases that started from day `from` to day `to` (both included; either may be ""), with their events. */
export function framedCases(starts: ReadonlyMap<string, CaseStart>, from: string, to: string): {ids: Set<string>; events: number} {
  const ids = new Set<string>();
  let events = 0;
  for (const [id, start] of starts) {
    const day = startDay(start);
    if (!day || (from && day < from) || (to && day > to)) continue;
    ids.add(id);
    events += start.events;
  }
  return {ids, events};
}

/**
 * The latest time frame of whole days that fits `budget` events, ending on the
 * last start day: the frame the time-frame offer starts from. The last day
 * alone when even that does not fit.
 */
export function recentFrame(starts: ReadonlyMap<string, CaseStart>, budget: number): {from: string; to: string} | null {
  const span = startSpan(starts);
  if (!span) return null;
  const perDay = new Map<string, number>();
  for (const start of starts.values()) { const day = startDay(start); if (day) perDay.set(day, (perDay.get(day) ?? 0) + start.events); }
  const days = [...perDay.keys()].sort().reverse();
  let used = 0, from = span.last;
  for (const day of days) {
    used += perDay.get(day)!;
    if (used > budget) break;
    from = day;
  }
  return {from, to: span.last};
}

const startsRead = new WeakMap<File, {key: string; starts: Promise<Map<string, CaseStart>>}>();

/** When each case of a log started, read once per file and columns (the time-frame offer reads it, the open reuses it). */
export function logCaseStarts(file: File, options: {delimiter?: string; caseColumn?: string; timestampColumn?: string; xesTimestampAttribute?: string}): Promise<Map<string, CaseStart>> {
  const key = JSON.stringify([options.delimiter, options.caseColumn, options.timestampColumn, options.xesTimestampAttribute]);
  const known = startsRead.get(file);
  if (known?.key === key) return known.starts;
  const starts = caseStarts(file, options);
  startsRead.set(file, {key, starts});
  starts.catch(() => { if (startsRead.get(file)?.starts === starts) startsRead.delete(file); });
  return starts;
}

/** The case starts of an XES log (its traces' earliest `timeKey` dates) and of a CSV (its rows' times). */
async function caseStarts(file: File, options: {delimiter?: string; caseColumn?: string; timestampColumn?: string; xesTimestampAttribute?: string}): Promise<Map<string, CaseStart>> {
  const starts = new Map<string, CaseStart>();
  if (/\.xes(?:\.gz)?$/i.test(file.name)) {
    const key = options.xesTimestampAttribute || "time:timestamp";
    const escaped = key.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const dates = new RegExp(`<date\\s[^>]*?key\\s*=\\s*["']${escaped}["'][^>]*>|<date\\s[^>]*?value\\s*=\\s*["'][^"']*["'][^>]*?key\\s*=\\s*["']${escaped}["'][^>]*>`, "g");
    await sampledXesFile(file, (id, block) => {
      const first = block.search(/<event[\s>/]/);
      let earliest: string | undefined, instant = Number.POSITIVE_INFINITY;
      for (const tag of first < 0 ? [] : block.slice(first).match(dates) ?? []) {
        const text = tagValue(tag), time = text ? parseInstant(text) : null;
        if (time !== null && time < instant) { instant = time; earliest = text; }
      }
      noteCaseEvent(starts, id, earliest, (block.match(/<event[\s>/]/g) ?? []).length);
      return false;
    }, file.name);
    return starts;
  }
  const delimiter = options.delimiter ?? ",", caseColumn = options.caseColumn ?? "case_id", timeColumn = options.timestampColumn ?? "timestamp";
  await fileRewrittenInPieces(file, text => {
    const records = csvRecords(text, false, Number.POSITIVE_INFINITY);
    if (!records.length) return text;
    const names = csvHeaderNames(records[0], delimiter);
    const caseAt = names.indexOf(caseColumn), timeAt = names.indexOf(timeColumn);
    if (caseAt < 0) throw new Error(`The file has no "${caseColumn}" column.`);
    if (timeAt < 0) throw new Error(`The file has no "${timeColumn}" column.`);
    for (let row = 1; row < records.length; row += 1) {
      const cells = csvHeaderNames(records[row], delimiter);
      noteCaseEvent(starts, cells[caseAt] ?? "", cells[timeAt]);
    }
    return `${records[0]}\n`;
  });
  return starts;
}

/**
 * A sample of `share` of the log's cases, as a file of the same kind (CSV
 * rows under the header, or XES traces in the log) named for the sample;
 * `logSampleOf` tells it apart later. A sample of a sample is drawn from the
 * whole log again, at the product of the two shares.
 */
export async function sampledLogFile(file: File, options: {delimiter?: string; caseColumn?: string; timestampColumn?: string; xesTimestampAttribute?: string}, share: number,
                                     estimate: MineLimitEstimate, kind: SampleKind = "spread", frame?: {from: string; to: string}): Promise<File> {
  const earlier = samples.get(file);
  const whole = earlier?.whole ?? file;
  const total = earlier ? Math.max(0.01, Math.floor(earlier.share * share * 100) / 100) : share;
  // Round LM-C8: the most recent cases are found by a first read of the log (when each case started).
  let keeps: number | ((id: string) => boolean) = total, recentFrom: string | undefined;
  if (kind === "frame" && frame) {
    // Round LM-C10: the cases started in the picked time frame.
    const {ids} = framedCases(await logCaseStarts(whole, options), frame.from, frame.to);
    if (!ids.size) throw new Error(`No case of ${whole.name} started from ${frame.from} to ${frame.to}.`);
    keeps = (id: string) => ids.has(id);
  } else if (kind === "recent") {
    const recent = recentCases(await logCaseStarts(whole, options), total);
    if (!recent) throw new Error(`The times of ${whole.name} could not be read as dates, so its most recent cases cannot be told apart; open a sample of the cases instead.`);
    keeps = (id: string) => recent.ids.has(id);
    recentFrom = recent.from;
  }
  const framed = kind === "frame" ? frame : undefined;
  const name = sampleName(whole.name, total, recentFrom, framed);
  let sample: LogSample, result: File;
  if (/\.xes(?:\.gz)?$/i.test(whole.name)) {
    const xes = await sampledXesFile(whole, keeps, name);
    result = xes.file;
    sample = {whole, share: total, cases: xes.cases, keptCases: xes.keptCases, events: xes.events, keptEvents: xes.keptEvents, estimate: earlier?.estimate ?? estimate};
  } else {
    const delimiter = options.delimiter ?? ",", caseColumn = options.caseColumn ?? "case_id";
    const seen = new Set<string>(), kept = new Set<string>(), counts = {rows: 0, keptRows: 0};
    result = await fileRewrittenInPieces(whole, text => sampledCsvText(text, delimiter, caseColumn, keeps, seen, kept, counts), name);
    sample = {whole, share: total, cases: seen.size, keptCases: kept.size, events: counts.rows, keptEvents: counts.keptRows, estimate: earlier?.estimate ?? estimate};
  }
  if (recentFrom !== undefined) sample.recentFrom = recentFrom;
  if (framed) sample.frame = {...framed};
  samples.set(result, sample);
  return result;
}

/** Whether a log of this name can be sampled here (a CSV-like table or an XES log). */
export const samplesLog = (name: string): boolean => /\.(?:csv|tsv|txt|xes|xes\.gz)$/i.test(name);

const count = (value: number) => value.toLocaleString("en-US");
const gigabytes = (bytes: number) => `${(bytes / 2 ** 30).toFixed(1)} GB`;

/**
 * Round PF: what the log's page says of the refusal above the offers: "mining this log would need about 12660 MiB (6775234 events), more than the
 * server's mining memory budget of 8044 MiB. Filter or split the log before uploading it …" told whoever dropped a file here to do what the buttons
 * below it do, in a server's words. null where the refusal does not say how large the log is.
 */
export function tooLargeWords(name: string, {events, bytes, budgetBytes, maxEvents, limit}: MineLimitEstimate, columns: boolean): string | null {
  const parts = `Open a part of its cases${columns ? ", or fewer of its columns" : ""}:`;
  if (!events) return null;
  if (limit === "max_mine_events") return maxEvents ? `${name} is too large to open as a whole: it has ${count(events)} events, and minera_server was started with --max-mine-events ${maxEvents}. ${parts}` : null;
  return bytes && budgetBytes ? `${name} is too large to open as a whole: its ${count(events)} events need about ${gigabytes(bytes)} of memory, and Minera takes up to ${gigabytes(budgetBytes)} here (minera_server --mine-memory-budget sets more). ${parts}` : null;
}

/** "Open 40% of the cases (about 840,000 of the 2,100,000 events)", the offer's button. */
export function sampleOfferLabel(estimate: MineLimitEstimate, share: number, kind: SampleKind = "spread"): string {
  const percent = Math.round(share * 100);
  if (kind === "recent") return estimate.events ? `Open the most recent cases (about ${count(Math.round(estimate.events * share))} events)` : "Open the most recent cases";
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
  if (sample.frame)
    return `This is part of the log: the ${count(sample.keptCases)} of its ${count(sample.cases)} cases that started from ${sample.frame.from} to ${sample.frame.to} (${count(sample.keptEvents)} of ${count(sample.events)} events), each case with all its events, because ${why}. Counts, frequencies and times describe these cases; cases that started outside this time frame are not in it.`;
  if (sample.recentFrom !== undefined)
    return `This is the most recent part of the log: the ${count(sample.keptCases)} of its ${count(sample.cases)} cases that started from ${startText(sample.recentFrom)} on (${count(sample.keptEvents)} of ${count(sample.events)} events), each case with all its events, because ${why}. Counts, frequencies and times describe these cases; cases that started earlier are not in it.`;
  return `This is a sample: ${count(sample.keptCases)} of the ${count(sample.cases)} cases (${count(sample.keptEvents)} of ${count(sample.events)} events), each case with all its events, because ${why}. Counts, frequencies and times describe the sample; shares and averages are close to the whole log's.`;
}

/** "2017-06-03 14:20" from "2017-06-03T14:20:11.000+02:00" (as the log writes it, to the minute). */
function startText(text: string): string {
  const match = /^(\d{4}-\d\d-\d\d)[T ](\d\d:\d\d)/.exec(text.trim());
  return match ? `${match[1]} ${match[2]}` : text.trim();
}

/** Whether a note says that the log is a part of its file. */
export const SAMPLED_NOTE = /^This is (part of|the most recent part of|a sample)/;
