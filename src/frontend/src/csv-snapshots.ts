// Round LM-C90: a table that photographs every open case, day after day.
//
// Reporting databases keep the state of each open ticket, order or claim once
// a day ("snapshot_date, ticket_id, status"). Opened as events, a ticket five
// days in progress had five steps "In Progress" one after the other: loops
// from each status to itself, as many variants as cases, steps counted by the
// days they lasted. Only a row whose status differs from the case's one
// before is an event; those are kept, and Timing then knows how long each
// status lasted.
import { csvHeaderNames, csvRecords } from "./app-logic";
import type { OrderColumns } from "./csv-newest-first";
import { forEachPieceOf } from "./csv-date-time";
import { keepStepsTogether } from "./csv-step-marks";
import { codedEvents } from "./event-codes";
import { leanLog } from "./lean-cases";
import { holdsState } from "./record-versions";
import { SEEN_UNTIL } from "./step-durations";
import { inChunks, inSlices, type Slices } from "./slices";
import { dayFirstColumn, parseStartTime } from "./step-durations";
import type { Trace } from "./types";

/** The pairs of rows of a case that must follow each other at the table's next time, those that must repeat the step, and the pairs there must be. */
const NEXT_TIME = 0.85, REPEATED = 0.4, ENOUGH = 20;

export interface Snapshots { /** Events that repeat the one before, of how many. */ repeated: number; of: number; /** The usual time between two photographs, in hours. */ hours: number }
type Traces = readonly { events: readonly { activity: number; timestamp?: string | null }[] }[];

/** Whether a log holds each case's state at regular times: a case has one row at a time, its next one at the log's next time, mostly saying the same. */
export function* snapshotSlices(traces: Traces): Slices<Snapshots | null> {
  // Round NT: nearly every log is neither, as its steps seldom repeat: that is counted before the times are looked at.
  const counted = yield* repeatsOf(traces);
  return (yield* photographed(traces, counted)) ?? (yield* readings(traces, counted));
}

/** The events, those that follow another one in their case, and those of them that are the same step again. */
interface Repeats { events: number; next: number; repeated: number }
function* repeatsOf(traces: Traces): Slices<Repeats> {
  const known = codedEvents(traces as readonly Trace[], []);
  let events = 0, next = 0, repeated = 0;
  yield* inChunks(traces.length, (from, to) => {
    if (known) for (let index = from, { starts, steps } = known; index < to; index++) {
      const end = starts[index + 1];
      events += end - starts[index];
      for (let at = starts[index] + 1; at < end; at++) { next++; if (steps[at] === steps[at - 1]) repeated++; }
    } else for (let index = from; index < to; index++) {
      const { events: own } = traces[index];
      events += own.length;
      for (let at = 1; at < own.length; at++) { next++; if (own[at].activity === own[at - 1].activity) repeated++; }
    }
  });
  return { events, next, repeated };
}

/** The share of a case's rows that must follow the one before after the usual time, how far that may be off, and how many readings each has. */
const REGULAR = 0.9, OFF = 0.1, MANY = 20;
/**
 * Round LM-C101: or the state of a few machines or rooms read off every minute, each at times of its own: 3,000 rows were
 * as many steps, though each oven changed its state 75 times.
 */
function* readings(traces: Traces, { events, next, repeated }: Repeats): Slices<Snapshots | null> {
  if (next < Math.max(2 * ENOUGH, traces.length * MANY) || repeated < next * 0.6) return null;
  const gaps: number[] = [];
  let untimed = false;
  yield* inChunks(traces.length, (from, to) => {
    for (const { events: own } of traces.slice(from, to)) {
      let last = NaN;
      own.forEach(({ timestamp }, at) => {
        const time = timestamp ? Date.parse(timestamp) : NaN;
        if (Number.isNaN(time)) untimed = true;
        if (at) gaps.push(time - last);
        last = time;
      });
    }
  });
  if (untimed) return null;
  const usual = Float64Array.from(gaps).sort()[gaps.length >> 1];
  if (usual <= 0 || gaps.filter((gap) => Math.abs(gap - usual) <= usual * OFF).length < gaps.length * REGULAR) return null;
  return { repeated, of: events, hours: usual / 3_600_000 };
}

function* photographed(traces: Traces, { events, repeated }: Repeats): Slices<Snapshots | null> {
  const pairs = events - traces.length;
  if (pairs < ENOUGH || repeated < pairs * REPEATED) return null;
  const alike = leanLog(traces)?.alike;
  // Many cases share each time, or it is a log of events that happen when they do.
  if (alike) { const times = new Set<number>(); for (let at = 0; at < events && times.size <= events / 3; at++) times.add(alike[at]); if (times.size < 3 || times.size > events / 3) return null; }
  const times = new Set<string>();
  let untimed = false;
  yield* inChunks(traces.length, (from, to) => {
    for (const { events: own } of traces.slice(from, to)) for (const { timestamp } of own) if (!timestamp) untimed = true; else times.add(timestamp);
  });
  if (untimed || times.size < 3 || times.size > events / 3) return null;
  const sorted = [...times].map((text) => ({ text, at: Date.parse(text) })).sort((a, b) => a.at - b.at), place = new Map(sorted.map(({ text }, index) => [text, index] as const));
  let next = 0;
  yield* inChunks(traces.length, (from, to) => {
    for (const { events: own } of traces.slice(from, to)) for (let at = 1; at < own.length; at++) if (place.get(own[at].timestamp!)! - place.get(own[at - 1].timestamp!)! === 1) next++;
  });
  if (next < pairs * NEXT_TIME) return null;
  const gaps = sorted.slice(1).map(({ at }, index) => at - sorted[index].at).sort((a, b) => a - b);
  return { repeated, of: events, hours: gaps[gaps.length >> 1] / 3_600_000 };
}

/** "every day", "every week", "every 4 hours". */
export function everyText(hours: number): string {
  if (hours >= 24 * 26) return "every month";
  if (hours >= 24 * 6) return "every week";
  if (hours >= 23) return "every day";
  return hours >= 1.5 ? `every ${Math.round(hours)} hours` : hours >= 0.75 ? "every hour" : hours >= 0.025 ? `every ${Math.round(hours * 60)} minutes` : hours >= 0.0125 ? "every minute" : hours >= 0.0004 ? `every ${Math.round(hours * 3600)} seconds` : "every second";
}

/**
 * The records in which a case's step differs from its one before, in time. Round LM-C92: `seen`: of each case's last
 * one that the table shows for longer, the time it shows it last.
 */
export function* changesSlices(records: readonly string[], delimiter: string, at: { id: number; step: number; time: number }): Slices<{ kept: string[]; seen: Map<number, string> }> {
  const last = new Map<number, string>();
  const cases = new Map<string, Array<{ place: number; step: string; when: number; time: string }>>(), gone = new Uint8Array(records.length);
  let dayFirst = false;
  yield* inChunks(records.length, (from, to) => {
    const cells = records.slice(from, to).map((record) => csvHeaderNames(record, delimiter));
    if (!from) dayFirst = dayFirstColumn(cells.slice(0, 1000).map((row) => row[at.time] ?? ""));
    cells.forEach((row, i) => {
      const id = (row[at.id] ?? "").trim(), when = parseStartTime(row[at.time] ?? "", dayFirst);
      if (!id || !Number.isFinite(when)) return;
      const item = { place: from + i, step: (row[at.step] ?? "").trim(), when, time: (row[at.time] ?? "").trim() }, list = cases.get(id);
      if (list) list.push(item); else cases.set(id, [item]);
    });
  });
  const all = [...cases.values()];
  yield* inChunks(all.length, (from, to) => {
    for (const rows of all.slice(from, to)) {
      rows.sort((a, b) => a.when - b.when || a.place - b.place);
      let first = 0;
      for (let i = 1; i < rows.length; i++) if (rows[i].step === rows[i - 1].step) gone[rows[i].place] = 1; else first = i;
      if (rows.at(-1)!.when > rows[first].when) last.set(rows[first].place, rows.at(-1)!.time);
    }
  });
  const kept: string[] = [], seen = new Map<number, string>();
  records.forEach((record, place) => { if (gone[place]) return; if (last.has(place)) seen.set(kept.length, last.get(place)!); kept.push(record); });
  return { kept, seen };
}

/** Round LM-C324: "Current Loan Delinquency Status (in words)" holds a state as well; a file at most that is looked through for it before it is opened (bytes), and the part of the first rows that may have a time of their own. */
const IN_WORDS = /\s*\([^()]*\)$/;
const LOOKED_THROUGH = 96 << 20, TIMES_APART = 1 / 3;
/**
 * Round LM-C324: a table that writes the state of each customer, loan or finding down every month, week or day is read by what changes as it opens. It
 * opened with a step for every month: "90% of the cases do a step more than once, most often “active”", 176 different paths for 600 customers, and the way
 * to the changes was an offer on the page. Null for any other table, and where the step is no state: a payment made every month was made each time.
 */
export async function fileWithStatesOnce(file: File, delimiter: string, columns: OrderColumns, apart: File, rows: readonly (readonly string[])[], names: readonly string[]): Promise<File | null> {
  const [id, step, time] = [columns.id, columns.step, columns.time].map((name) => names.indexOf(name));
  if (Math.min(id, step, time) < 0 || !holdsState(columns.step.replace(IN_WORDS, "")) || file.size > LOOKED_THROUGH || rows.length < ENOUGH || new Set(rows.map((row) => row[time])).size > TIMES_APART * rows.length) return null;
  const records: string[] = [];
  await forEachPieceOf(file, (text) => { for (const row of csvRecords(text, false, Number.POSITIVE_INFINITY)) records.push(row); });
  const found = await inSlices(statesWritten(records.slice(1), delimiter, { id, step, time }));
  if (!found) return null;
  const said = (kept: number, all: number) => `The table writes each case's “${columns.step}” down ${everyText(found.hours)}; only the rows in which it changes are steps (${kept.toLocaleString("en-US")} of ${all.toLocaleString("en-US")}).`;
  return fileWithChangesOnly(file, delimiter, columns, apart, said);
}
function* statesWritten(records: readonly string[], delimiter: string, at: { id: number; step: number; time: number }): Slices<Snapshots | null> {
  const cases = new Map<string, { activity: number; when: number; timestamp: string }[]>(), steps = new Map<string, number>(), times = new Map<string, { when: number; timestamp: string } | null>();
  let dayFirst = false;
  yield* inChunks(records.length, (from, to) => {
    const cells = records.slice(from, to).map((record) => csvHeaderNames(record, delimiter));
    if (!from) dayFirst = dayFirstColumn(cells.slice(0, 1000).map((row) => row[at.time] ?? ""));
    for (const row of cells) {
      const id = (row[at.id] ?? "").trim(), step = (row[at.step] ?? "").trim(), text = (row[at.time] ?? "").trim();
      let time = times.get(text);
      if (time === undefined) { const when = parseStartTime(text, dayFirst); times.set(text, time = Number.isFinite(when) ? { when, timestamp: new Date(when).toISOString() } : null); }
      if (!id || !time) continue;
      let activity = steps.get(step);
      if (activity === undefined) steps.set(step, activity = steps.size);
      const list = cases.get(id);
      if (list) list.push({ activity, ...time }); else cases.set(id, [{ activity, ...time }]);
    }
  });
  const traces = [...cases.values()].map((events) => ({ events: events.sort((a, b) => a.when - b.when) }));
  let events = 0, repeated = 0;
  for (const { events: own } of traces) { events += own.length; for (let next = 1; next < own.length; next++) if (own[next].activity === own[next - 1].activity) repeated++; }
  yield;
  return yield* photographed(traces, { events, next: events - traces.length, repeated });
}

/** The table with only the rows in which a case's step changes; `apart` is the file as picked, to go back to. */
export async function fileWithChangesOnly(file: File, delimiter: string, columns: OrderColumns, apart: File): Promise<File>;
/** Round LM-C229: with what is said of the rows left out; null where every row changes its case's step. */
export async function fileWithChangesOnly(file: File, delimiter: string, columns: OrderColumns, apart: File, text: (kept: number, all: number) => string): Promise<File | null>;
export async function fileWithChangesOnly(file: File, delimiter: string, columns: OrderColumns, apart: File, text?: (kept: number, all: number) => string): Promise<File | null> {
  const records: string[] = [];
  let header = "";
  await forEachPieceOf(file, (text) => { const [first, ...rows] = csvRecords(text, false, Number.POSITIVE_INFINITY); header ||= first; for (const row of rows) records.push(row); });
  const names = csvHeaderNames(header, delimiter), { kept: rows, seen } = await inSlices(changesSlices(records, delimiter, { id: names.indexOf(columns.id), step: names.indexOf(columns.step), time: names.indexOf(columns.time) }));
  if (text && rows.length === records.length) return null;
  // Round LM-C92: how long a case has been in its last state: Timing counts it apart, as it may not be over.
  const until = seen.size > 0 && !names.includes(SEEN_UNTIL), cell = (value: string) => value.includes(delimiter) ? `"${value}"` : value;
  const parts: string[] = [`${header}${until ? delimiter + SEEN_UNTIL : ""}\n`];
  for (let start = 0; start < rows.length; start += 20_000) parts.push(`${rows.slice(start, start + 20_000).map((row, at) => until ? row + delimiter.repeat(Math.max(1, seen.has(start + at) ? names.length - csvHeaderNames(row, delimiter).length + 1 : 1)) + cell(seen.get(start + at) ?? "") : row).join("\n")}\n`);
  const written = new File(parts, file.name, { type: file.type || "text/csv", lastModified: file.lastModified });
  keepStepsTogether(written, { apart, text: text?.(rows.length, records.length) ?? `The table repeats each case's “${columns.step}” time after time; only the rows in which it changes are read (${rows.length.toLocaleString("en-US")} of ${records.length.toLocaleString("en-US")}).`, back: "Read every row" });
  return written;
}
