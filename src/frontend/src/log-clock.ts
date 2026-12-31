// The log's own clock (round LM-C3). A log whose timestamps carry offsets
// ("2010-11-16T10:06:20+01:00", as CSV and Parquet exports of European logs
// do) was listed in those offsets, but the Timeline, the batches, the waiting
// curve and the Process cube read the same instants in UTC, so an event
// listed at 10:06 sat at 09:06 on the Timeline and every hour of day was one
// or two hours early. The clock below is learned from the events' own offsets
// (each instant keeps the offset its events were written in, so summer and
// winter time both read as written) and every derived time is shown in it.
// Logs written in UTC or without offsets keep UTC. XES logs opened in the app
// keep their offsets too since round LM-C4 (xes_keep_offsets; the reference
// reads their wall clock and labels it UTC).
import { leanLog, openCase } from "./lean-cases";
import { inChunks, wholly, type Slices } from "./slices";
import type { MineraExport, Trace } from "./types";

export interface LogClock {
  /** From starts[i] (epoch ms) on, the offset offsets[i] (minutes east of UTC). Empty for UTC. */
  readonly starts: readonly number[];
  readonly offsets: readonly number[];
  /** "UTC", "+01:00", or "+01:00/+02:00" (several offsets, least first). */
  readonly label: string;
  readonly utc: boolean;
  /** Round LM-C163: the file names no time zone: its times are shown as it has them, and nothing is said of UTC. */
  readonly unnamed?: true;
}

export const UTC_CLOCK: LogClock = { starts: [], offsets: [], label: "UTC", utc: true };
export const UNNAMED_CLOCK: LogClock = { starts: [], offsets: [], label: "", utc: true, unnamed: true };

/** The opened logs whose times name no zone (no-zone.ts), by their source: an analysis tells the times as UTC either way. */
const unnamedSources = new Set<string>();
export const rememberUnnamedZone = (sourceId: string, unnamed: boolean): void => { if (unnamed) unnamedSources.add(sourceId); else unnamedSources.delete(sourceId); };
export const zoneUnnamed = (sourceId: string): boolean => unnamedSources.has(sourceId);

const STAMP = /^(\d{4}-\d\d-\d\d)(?:[T ](\d\d:\d\d(?::\d\d(?:\.\d+)?)?))?\s*(Z|[+-]\d\d:?\d\d)?$/i;

const OFFSET_END = /(?:Z|[+-]\d\d:\d\d)$/i;

/** The day written last and its midnight (ms): most times are of the same day as the one before, or of one read already. */
const midnights = new Map<number, number>();
let lastDay = -1, lastMidnight = NaN;
/** Days kept: a log of ten years has 3,653. */
const MOST_DAYS = 20_000;
const twoDigits = (text: string, at: number): number => {
  const tens = text.charCodeAt(at) - 48, ones = text.charCodeAt(at + 1) - 48;
  return tens >= 0 && tens <= 9 && ones >= 0 && ones <= 9 ? tens * 10 + ones : NaN;
};

/**
 * Round NI: the times nearly every log writes ("2022-01-03 12:35:00", "2023-06-25T16:28:58.120Z", "...+02:00") read digit
 * by digit, as Date.parse reads them; NaN for any other text, which is read as before. Two million times of a large log
 * took the page and each helper thread a second in patterns and Date.parse.
 */
export function plainInstant(text: string): number {
  const size = text.length;
  if (size < 19 || text.charCodeAt(4) !== 45 || text.charCodeAt(7) !== 45 || text.charCodeAt(13) !== 58 || text.charCodeAt(16) !== 58) return NaN;
  const between = text.charCodeAt(10);
  if (between !== 32 && between !== 84) return NaN;
  const day = (twoDigits(text, 0) * 100 + twoDigits(text, 2)) * 10_000 + twoDigits(text, 5) * 100 + twoDigits(text, 8), hour = twoDigits(text, 11), minute = twoDigits(text, 14), second = twoDigits(text, 17);
  if (!(day >= 10_000_000 && hour <= 23 && minute <= 59 && second <= 59)) return NaN;
  if (day !== lastDay) {
    let midnight = midnights.get(day);
    if (midnight === undefined) {
      const from = new Date(Date.UTC(2000, 0, 1));
      from.setUTCFullYear(Math.floor(day / 10_000), Math.floor(day / 100) % 100 - 1, day % 100);
      // Not the 30th of February, nor a thirteenth month: those are left to Date.parse.
      midnight = from.getUTCDate() === day % 100 && from.getUTCMonth() + 1 === Math.floor(day / 100) % 100 ? from.getTime() : NaN;
      if (midnights.size >= MOST_DAYS) midnights.clear();
      midnights.set(day, midnight);
    }
    lastDay = day; lastMidnight = midnight;
  }
  let at = 19, part = 0;
  if (text.charCodeAt(at) === 46) {
    let digit = 0, worth = 100;
    for (at++; (digit = text.charCodeAt(at) - 48) >= 0 && digit <= 9; at++) { part += digit * worth; worth = worth === 100 ? 10 : worth === 10 ? 1 : 0; }
    if (at === 20) return NaN;
  }
  const time = lastMidnight + ((hour * 60 + minute) * 60 + second) * 1000 + part;
  if (at === size) return time;
  const sign = text.charCodeAt(at);
  if (sign === 90) return at + 1 === size ? time : NaN;
  if (sign !== 43 && sign !== 45 || at + 6 !== size || text.charCodeAt(at + 3) !== 58) return NaN;
  const hours = twoDigits(text, at + 1), minutes = twoDigits(text, at + 4);
  return hours <= 23 && minutes <= 59 ? time - (sign === 43 ? 1 : -1) * (hours * 60 + minutes) * 60_000 : NaN;
}

/**
 * Epoch ms of a timestamp text. A text without an offset is read as UTC, as
 * the backend reads it (Date.parse would read it in the browser's own zone,
 * so a naive log moved by the reader's offset).
 */
export function parseInstant(timestamp: string): number | null {
  if (!timestamp) return null;
  const plain = plainInstant(timestamp);
  if (!Number.isNaN(plain)) return plain;
  // Round LM-C19: a text ending in its offset ("…+02:00", "…Z") is read by Date.parse at once, as
  // below, without first matching it (600,000 events 105 -> 60 ms).
  if (OFFSET_END.test(timestamp)) {
    const time = Date.parse(timestamp);
    if (!Number.isNaN(time)) return time;
  }
  const match = STAMP.exec(timestamp.trim());
  if (match && !match[3]) {
    const time = Date.parse(`${match[1]}T${match[2] ?? "00:00"}Z`);
    return Number.isNaN(time) ? null : time;
  }
  const time = Date.parse(timestamp);
  if (!Number.isNaN(time)) return time;
  // Firefox and Safari refuse a space separator, more than three fraction
  // digits or "+0200"; the ISO form they all read.
  const iso = Date.parse(timestamp.trim().replace(" ", "T").replace(/(\.\d{3})\d+/, "$1").replace(/([+-]\d\d)(\d\d)$/, "$1:$2"));
  return Number.isNaN(iso) ? null : iso;
}

/** Times in a block, and the most a case may have to share one. */
const BLOCK = 8_192, SHARES = 512;
let block = new Float64Array(0), taken = 0;
/**
 * Round NJ: room for the times of one case, beside those of others: a list of its own takes 300 bytes besides its
 * numbers, and a log of 120,000 cases has two or three for each, in the page and in every helper thread.
 */
export function roomForTimes(length: number): Float64Array {
  if (length > SHARES) return new Float64Array(length);
  if (taken + length > block.length) { block = new Float64Array(BLOCK); taken = 0; }
  taken += length;
  return block.subarray(taken - length, taken);
}

const instantsOf = new WeakMap<readonly unknown[], Float64Array>();

/**
 * parseInstant of each event's timestamp (NaN where it has none), read once
 * for an events list (round MG: the dotted chart, Work over time and the
 * log's clock each read BPIC 2017's 1.2 million timestamps again, 0.7 s of
 * the dotted view). A list that has grown since is read again.
 */
export function eventInstants(events: readonly { readonly timestamp?: string | null }[]): Float64Array {
  const lean = openCase(events);
  if (lean) return lean.times();
  const known = instantsOf.get(events);
  if (known && known.length === events.length) return known;
  const instants = roomForTimes(events.length);
  for (let index = 0; index < events.length; index++) {
    const text = events[index].timestamp;
    instants[index] = (text ? parseInstant(text) : null) ?? NaN;
  }
  instantsOf.set(events, instants);
  return instants;
}

/** eventInstants' instant of one event: null where its timestamp does not parse. */
export function instantAt(instants: Float64Array, index: number): number | null {
  const time = instants[index];
  return Number.isNaN(time) ? null : time;
}

/** The offset a timestamp text is written in, in minutes ("Z" is 0); null without one. */
export function timestampOffset(timestamp: string): number | null {
  // Round NI: "...12:35:00" ends in its seconds.
  const size = timestamp.length, last = timestamp.charCodeAt(size - 1);
  if (last >= 48 && last <= 57 && timestamp.charCodeAt(size - 3) === 58 && timestamp.charCodeAt(size - 6) === 58) return null;
  if (last === 90 && size === 20 && timestamp.charCodeAt(13) === 58 && timestamp.charCodeAt(16) === 58) return twoDigits(timestamp, 14) >= 0 && twoDigits(timestamp, 11) >= 0 ? 0 : slowOffset(timestamp);
  return slowOffset(timestamp);
}
function slowOffset(timestamp: string): number | null {
  const match = /(Z|[+-]\d\d:?\d\d)$/i.exec(timestamp.trim());
  if (!match || !/\d\d:\d\d/.test(timestamp)) return null;
  if (match[1].toUpperCase() === "Z") return 0;
  const digits = match[1].replace(":", "");
  const minutes = Number(digits.slice(1, 3)) * 60 + Number(digits.slice(3, 5));
  return digits[0] === "-" ? -minutes : minutes;
}

/** "+01:00", "-05:30", "+00:00". */
export function offsetText(minutes: number): string {
  const sign = minutes < 0 ? "-" : "+", whole = Math.abs(minutes);
  return `${sign}${String(Math.floor(whole / 60)).padStart(2, "0")}:${String(whole % 60).padStart(2, "0")}`;
}

/** Collects (instant, offset) pairs and makes a clock of them: each stretch of time keeps the offset of the events in it. */
function clockCollector(): { add: (time: number, offset: number) => void; clock: () => LogClock } {
  const distinct: number[] = [], times: number[] = [], kinds: number[] = [];
  return {
    add(time, offset) {
      if (!Number.isFinite(time)) return;
      let kind = distinct.indexOf(offset);
      if (kind < 0) { if (distinct.length >= 64) return; kind = distinct.push(offset) - 1; }
      times.push(time); kinds.push(kind);
    },
    clock: () => clockOf(distinct, times, kinds),
  };
}

/** A clock from (instant, offset) pairs. */
export function clockFromSamples(samples: Iterable<readonly [number, number]>): LogClock {
  const collected = clockCollector();
  for (const [time, offset] of samples) collected.add(time, offset);
  return collected.clock();
}

/** The clock of events at `times`, each with the offset `distinct[kinds[i]]`. */
function clockOf(distinct: readonly number[], times: readonly number[], kinds: readonly number[]): LogClock {
  if (!distinct.some((offset) => offset !== 0)) return UTC_CLOCK;
  const sorted = [...distinct].sort((a, b) => a - b);
  const label = sorted.length <= 3 ? sorted.map(offsetText).join("/") : `${offsetText(sorted[0])} to ${offsetText(sorted[sorted.length - 1])}`;
  if (distinct.length === 1) return { starts: [-Infinity], offsets: [distinct[0]], label, utc: false };
  // Whole seconds times 64 plus the offset's index: one numeric sort, no objects.
  const keys = new Float64Array(times.length);
  for (let i = 0; i < times.length; i++) keys[i] = Math.floor(times[i] / 1000) * 64 + kinds[i];
  keys.sort();
  const starts: number[] = [], offsets: number[] = [];
  for (const key of keys) {
    const kind = ((key % 64) + 64) % 64, offset = distinct[kind];
    if (offsets.length && offsets[offsets.length - 1] === offset) continue;
    starts.push(starts.length ? ((key - kind) / 64) * 1000 : -Infinity);
    offsets.push(offset);
  }
  return { starts, offsets, label, utc: false };
}

/** A clock from the server's change points (the trace summary's "clock"). */
export function clockFromRuns(runs: readonly (readonly [number | null, number])[] | undefined): LogClock {
  if (!Array.isArray(runs) || !runs.length) return UTC_CLOCK;
  const starts: number[] = [], offsets: number[] = [];
  for (const run of runs) {
    if (!Array.isArray(run) || !Number.isFinite(run[1])) return UTC_CLOCK;
    const start = starts.length ? Number(run[0]) * 1000 : -Infinity;
    if (!Number.isFinite(start) && starts.length) return UTC_CLOCK;
    starts.push(start); offsets.push(run[1]);
  }
  if (!offsets.some((offset) => offset !== 0)) return UTC_CLOCK;
  const sorted = [...new Set(offsets)].sort((a, b) => a - b);
  const label = sorted.length <= 3 ? sorted.map(offsetText).join("/") : `${offsetText(sorted[0])} to ${offsetText(sorted[sorted.length - 1])}`;
  return { starts, offsets, label, utc: false };
}

/**
 * Round LM-C159: whether the log is written on the clocks of several places at once ("+02:00" in Leipzig, "-05:00" in Memphis),
 * not on one that goes from winter to summer time: its wall-clock times alone then do not say how long anything took.
 */
export function severalZones(clock: LogClock): boolean {
  const { starts, offsets } = clock;
  if (offsets.length < 2) return false;
  if (Math.max(...new Set(offsets)) - Math.min(...new Set(offsets)) > 60) return true;
  // One place changes its clock twice a year.
  return offsets.length - 1 > 2 * Math.ceil((starts[starts.length - 1] - starts[1]) / 31_557_600_000) + 2;
}

/**
 * Whether two clocks show every time alike. Round NR: one whose file names no zone shows them as UTC does, whatever it says of
 * them: the two were taken for different ones, and the page found out again what helper threads had answered (finding-help.ts).
 */
export const sameClock = (a: LogClock, b: LogClock): boolean =>
  a === b || a.utc === b.utc && a.starts.length === b.starts.length && a.starts.every((start, at) => start === b.starts[at] && a.offsets[at] === b.offsets[at]);

const summaryClocks = new WeakMap<object, LogClock>();

/**
 * The clock of an analysis: the server's change points when it sent them
 * (no need to load the cases), else the cases at hand, else UTC.
 */
export function dataClock(data: Pick<MineraExport, "trace_summary" | "traces" | "source_id"> | null | undefined, traces?: readonly Trace[] | null): LogClock {
  const clock = offsetClock(data, traces);
  return clock.utc && data?.source_id && unnamedSources.has(data.source_id) ? UNNAMED_CLOCK : clock;
}
function offsetClock(data: Pick<MineraExport, "trace_summary" | "traces"> | null | undefined, traces?: readonly Trace[] | null): LogClock {
  const summary = data?.trace_summary;
  if (summary && typeof summary === "object") {
    let clock = summaryClocks.get(summary);
    if (!clock) { clock = clockFromRuns(summary.clock); summaryClocks.set(summary, clock); }
    if (!clock.utc || !traces?.length) return clock;
  }
  return logClock(traces?.length ? traces : data?.traces);
}

const clocks = new WeakMap<readonly Trace[], LogClock>();

/** The clock of a log's cases (cached per traces array). */
export function logClock(traces: readonly Trace[] | null | undefined): LogClock {
  if (!traces || !traces.length) return UTC_CLOCK;
  return clocks.get(traces) ?? wholly(logClockSlices(traces));
}

/** Round LM-C70: a big log's clock in slices: its times and offsets read a few cases at a time, then the clock from them. */
export function* logClockSlices(traces: readonly Trace[]): Slices<LogClock> {
  const collected = clockCollector(), lean = leanLog(traces);
  // Round NT: times all written alike have one offset.
  if (lean?.alike) collected.add(0, lean.form!.offset / 60_000);
  else yield* inChunks(traces.length, (from, to) => {
    for (let at = from; at < to; at++) {
      const { events } = traces[at], instants = eventInstants(events);
      for (let index = 0; index < events.length; index++) {
        const time = instantAt(instants, index), offset = time === null ? null : timestampOffset(events[index].timestamp ?? "");
        if (time !== null && offset !== null) collected.add(time, offset);
      }
    }
  });
  const clock = clocks.get(traces) ?? collected.clock();
  clocks.set(traces, clock);
  return clock;
}

/** The offset (minutes) the log was written in at an instant. */
export function clockOffset(clock: LogClock, time: number): number {
  const { starts, offsets } = clock;
  if (!offsets.length) return 0;
  let low = 0, high = starts.length - 1;
  while (low < high) { const mid = (low + high + 1) >> 1; if (starts[mid] <= time) low = mid; else high = mid - 1; }
  return offsets[low];
}

/** The instant's wall-clock fields, as a Date to read with getUTC… methods. */
export function clockWall(clock: LogClock, time: number): Date {
  return new Date(time + clockOffset(clock, time) * 60_000);
}

/** The instant written on the log's clock: "2010-11-16 10:06:20" ("minute": "2010-11-16 10:06"). */
export function clockText(clock: LogClock, time: number, unit: "second" | "minute" = "second"): string {
  const wall = clockWall(clock, time);
  if (!Number.isFinite(wall.getTime())) return String(time);
  const at = wall.getTime(), day = Math.floor(at / 86_400_000), rest = Math.floor((at - day * 86_400_000) / 1000);
  // Round LM-C126: every case's start is written so: its day looked up is quicker than each written anew.
  let text = DAYS.get(day);
  if (text === undefined) {
    if (DAYS.size >= 10_000) DAYS.clear();
    text = wall.toISOString();
    DAYS.set(day, text = text.slice(0, text.indexOf("T")));
  }
  return `${text} ${two(Math.floor(rest / 3600))}:${two(Math.floor(rest / 60) % 60)}${unit === "minute" ? "" : `:${two(rest % 60)}`}`;
}
const DAYS = new Map<number, string>(), two = (value: number) => value < 10 ? `0${value}` : String(value);

/**
 * Round LM-C37: a moment for a sentence, on the log's clock to the minute with its zone ("2013-12-25 14:05 UTC"),
 * or, on a log of dates (`dateOnly`, see logDateOnly), the date alone at midnight ("2013-12-25", not
 * "2013-12-25 00:00 UTC").
 */
export function sentenceTime(clock: LogClock, time: number, dateOnly = false): string {
  if (dateOnly && clockWall(clock, time).getTime() % 86_400_000 === 0) return clockDay(clock, time);
  return clockText(clock, time, "minute") + clockZone(clock, time);
}

/** The zone after a time: " UTC" or " +01:00" (the offset at that instant); none where the log names none. */
export function clockZone(clock: LogClock, time: number): string {
  return clock.unnamed ? "" : clock.utc ? " UTC" : ` ${offsetText(clockOffset(clock, time))}`;
}

/** The calendar day an instant falls on in the log's clock: "2010-11-16". */
export function clockDay(clock: LogClock, time: number): string {
  return clockText(clock, time).slice(0, 10);
}

/** A wall-clock time on the log's clock (epoch ms of those fields read as UTC) back to its instant. */
export function wallToInstant(clock: LogClock, wall: number): number {
  if (clock.utc) return wall;
  // The offset in force at the instant the wall time names (twice: DST edges).
  let time = wall - clockOffset(clock, wall) * 60_000;
  time = wall - clockOffset(clock, time) * 60_000;
  return time;
}

/** "UTC" or "log time, +01:00/+02:00", for panel captions and column headers; "" where the log names no zone. */
export function clockCaption(clock: LogClock): string {
  return clock.unnamed ? "" : clock.utc ? "UTC" : `log time, ${clock.label}`;
}
/** The caption behind what it belongs to: "First day (UTC)", "31 days · UTC"; "First day" alone without one. */
export const withCaption = (text: string, clock: LogClock, dot = false): string => { const caption = clockCaption(clock); return !caption ? text : dot ? `${text} · ${caption}` : `${text} (${caption})`; };

/**
 * A datetime-local value ("2011-03-15T10:04") typed on the log's clock, for a
 * backend that reads naive times as UTC: the value with the log's offset at
 * that time ("2011-03-15T10:04:00+01:00"). UTC logs keep the value as typed.
 */
export function wallInputWithOffset(clock: LogClock, value: string): string {
  if (clock.utc || !value) return value;
  const match = /^(\d{4}-\d\d-\d\dT\d\d:\d\d)(:\d\d(?:\.\d+)?)?$/.exec(value);
  if (!match) return value;
  const wall = Date.parse(`${match[1]}${match[2] ?? ":00"}Z`);
  if (Number.isNaN(wall)) return value;
  const offset = clockOffset(clock, wallToInstant(clock, wall));
  return `${match[1]}${match[2] ?? ":00"}${offsetText(offset)}`;
}

/** A time the filters sent with an offset ("2011-03-15T10:04:00+01:00") back to its datetime-local value. */
export function wallInputText(value: string): string {
  return value.replace(/(Z|[+-]\d\d:?\d\d)$/i, "").replace(/^(\d{4}-\d\d-\d\dT\d\d:\d\d):00$/, "$1");
}

const spans = new WeakMap<readonly Trace[], readonly [number, number] | null>();

/**
 * Round LM-C4: the first and last instant of a log (epoch ms), from the
 * server's summary when it sent one, else from the cases at hand; null
 * without times. By instant, not text: "+01:00" and "+02:00" times (or a
 * naive and a "Z" one) sort apart from their instants as text.
 */
export function logSpan(data: Pick<MineraExport, "trace_summary" | "traces"> | null | undefined, traces?: readonly Trace[] | null): readonly [number, number] | null {
  const summarized = data?.trace_summary?.span_ms;
  if (Array.isArray(summarized) && summarized.length === 2 && summarized.every(Number.isFinite) && summarized[0] <= summarized[1])
    return [summarized[0], summarized[1]];
  const cases = traces?.length ? traces : data?.traces;
  if (!cases || !cases.length) return null;
  const known = spans.get(cases);
  if (known !== undefined) return known;
  let first = Infinity, last = -Infinity;
  for (const trace of cases) for (const time of eventInstants(trace.events)) {
    if (Number.isNaN(time)) continue;
    if (time < first) first = time;
    if (time > last) last = time;
  }
  const span = first <= last ? [first, last] as const : null;
  spans.set(cases, span);
  return span;
}

/** The instant as a datetime-local value on the log's clock ("2010-11-16T10:06"); rounded down or up to the minute. */
export function clockInputValue(clock: LogClock, time: number, round: "down" | "up" = "down"): string {
  const minute = round === "up" ? Math.ceil(time / 60_000) * 60_000 : Math.floor(time / 60_000) * 60_000;
  return clockText(clock, minute, "minute").replace(" ", "T");
}

/**
 * Round LM-C39: an instant (a step's start read from a start column) written
 * as the log's timestamps are (`sample`, one of them): on the log's clock,
 * with "Z" or the offset when they carry one ("2024-03-23T13:55:00").
 */
export function timeLike(time: number, sample: string, clock: LogClock): string {
  // With the sample's separator: "2024-03-23 13:55:00" beside "2024-03-23 17:27:00", as a CSV log's times come.
  const text = sample.charAt(10) === " " ? clockText(clock, time) : clockText(clock, time).replace(" ", "T");
  if (timestampOffset(sample) === null) return text;
  return /z$/i.test(sample.trim()) ? `${text}Z` : `${text}${offsetText(clockOffset(clock, time))}`;
}

/**
 * Round LM-C334: "1900-01-01 00:00:00", what a program writes where nobody has taken a task up: no start. A few of them made a step last 126
 * years, and where half the rows had it (the steps a system does by itself) the column was no start at all.
 */
const NO_START_BEFORE = Date.UTC(1902, 0, 1);
export function isNoStart(time: number): boolean {
  if (!(time < NO_START_BEFORE)) return false;
  const day = new Date(time).toISOString().slice(-19, -14);
  return day === "01-01" || day === "12-30" || day === "12-31";
}
