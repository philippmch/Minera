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
import { SEEN_UNTIL } from "./step-durations";
import { inChunks, inSlices, type Slices } from "./slices";
import { dayFirstColumn, parseStartTime } from "./step-durations";

/** The pairs of rows of a case that must follow each other at the table's next time, those that must repeat the step, and the pairs there must be. */
const NEXT_TIME = 0.85, REPEATED = 0.4, ENOUGH = 20;

export interface Snapshots { /** Events that repeat the one before, of how many. */ repeated: number; of: number; /** The usual time between two photographs, in hours. */ hours: number }
type Traces = readonly { events: readonly { activity: number; timestamp?: string | null }[] }[];

/** Whether a log holds each case's state at regular times: a case has one row at a time, its next one at the log's next time, mostly saying the same. */
export function* snapshotSlices(traces: Traces): Slices<Snapshots | null> {
  return (yield* photographed(traces)) ?? (yield* readings(traces));
}

/** The share of a case's rows that must follow the one before after the usual time, how far that may be off, and how many readings each has. */
const REGULAR = 0.9, OFF = 0.1, MANY = 20;
/**
 * Round LM-C101: or the state of a few machines or rooms read off every minute, each at times of its own: 3,000 rows were
 * as many steps, though each oven changed its state 75 times.
 */
function* readings(traces: Traces): Slices<Snapshots | null> {
  const gaps: number[] = [];
  let events = 0, repeated = 0, untimed = false;
  yield* inChunks(traces.length, (from, to) => {
    for (const { events: own } of traces.slice(from, to)) {
      let last = NaN;
      own.forEach(({ activity, timestamp }, at) => {
        const time = timestamp ? Date.parse(timestamp) : NaN;
        events++;
        if (Number.isNaN(time)) untimed = true;
        if (at) { gaps.push(time - last); if (own[at - 1].activity === activity) repeated++; }
        last = time;
      });
    }
  });
  if (untimed || gaps.length < Math.max(2 * ENOUGH, traces.length * MANY) || repeated < gaps.length * 0.6) return null;
  const usual = Float64Array.from(gaps).sort()[gaps.length >> 1];
  if (usual <= 0 || gaps.filter((gap) => Math.abs(gap - usual) <= usual * OFF).length < gaps.length * REGULAR) return null;
  return { repeated, of: events, hours: usual / 3_600_000 };
}

function* photographed(traces: Traces): Slices<Snapshots | null> {
  const times = new Set<string>();
  let events = 0, repeated = 0, untimed = false;
  yield* inChunks(traces.length, (from, to) => {
    for (const { events: own } of traces.slice(from, to)) own.forEach(({ activity, timestamp }, at) => {
      events++;
      if (!timestamp) untimed = true; else times.add(timestamp);
      if (at && own[at - 1].activity === activity) repeated++;
    });
  });
  const pairs = events - traces.length;
  // Many cases share each time, or it is a log of events that happen when they do.
  if (untimed || pairs < ENOUGH || repeated < pairs * REPEATED || times.size < 3 || times.size > events / 3) return null;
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

/** The table with only the rows in which a case's step changes; `apart` is the file as picked, to go back to. */
export async function fileWithChangesOnly(file: File, delimiter: string, columns: OrderColumns, apart: File): Promise<File> {
  const records: string[] = [];
  let header = "";
  await forEachPieceOf(file, (text) => { const [first, ...rows] = csvRecords(text, false, Number.POSITIVE_INFINITY); header ||= first; for (const row of rows) records.push(row); });
  const names = csvHeaderNames(header, delimiter), { kept: rows, seen } = await inSlices(changesSlices(records, delimiter, { id: names.indexOf(columns.id), step: names.indexOf(columns.step), time: names.indexOf(columns.time) }));
  // Round LM-C92: how long a case has been in its last state: Timing counts it apart, as it may not be over.
  const until = seen.size > 0 && !names.includes(SEEN_UNTIL), cell = (value: string) => value.includes(delimiter) ? `"${value}"` : value;
  const parts: string[] = [`${header}${until ? delimiter + SEEN_UNTIL : ""}\n`];
  for (let start = 0; start < rows.length; start += 20_000) parts.push(`${rows.slice(start, start + 20_000).map((row, at) => until ? row + delimiter.repeat(Math.max(1, seen.has(start + at) ? names.length - csvHeaderNames(row, delimiter).length + 1 : 1)) + cell(seen.get(start + at) ?? "") : row).join("\n")}\n`);
  const written = new File(parts, file.name, { type: file.type || "text/csv", lastModified: file.lastModified });
  keepStepsTogether(written, { apart, text: `The table repeats each case's “${columns.step}” time after time; only the rows in which it changes are read (${rows.length.toLocaleString("en-US")} of ${records.length.toLocaleString("en-US")}).`, back: "Read every row" });
  return written;
}
