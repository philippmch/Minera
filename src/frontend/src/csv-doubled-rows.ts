// Round LM-C79: rows an export holds twice.
//
// A download appended to the last one, a report run for two overlapping
// periods or joined with a table that has two rows per order writes the same
// events again. Such a log opens with every step twice and a loop from each
// step to itself. Files opened together already keep a row two of them hold
// once; within one file a repeated row may be real (two scans in one minute),
// so how many there are is said, and leaving them out is one click.
import { csvRecords } from "./app-logic";
import { leanLog } from "./lean-cases";
import { rowHash } from "./row-hash";
import { inChunks, wholly, type Slices } from "./slices";
import { fileRewrittenInPieces, forEachPieceOf } from "./csv-date-time";
import { keepStepsTogether } from "./csv-step-marks";

/** The part of the events that must repeat before the file's rows are compared, and be said. */
const ENOUGH = 0.02;
/** Round LM-C195: or so many of them, and this part: 67 of 13,284 rows held twice gave a log 21 paths instead of 14, and nothing was said. Not of a big log, whose file would be read once more (75 MB take some three seconds) for a few rows. */
const SOME_ROWS = 10, SOME_PART = 0.002, NOT_BIG = 500_000;
const enough = (again: number, all: number) => again > 0 && (again >= all * ENOUGH || all <= NOT_BIG && again >= SOME_ROWS && again >= all * SOME_PART);

/** Whether enough events happen again at the same moment in the same case (what a repeated row looks like once opened). */
export const repeatsEvents = (traces: TimedCases): boolean => wholly(repeatsEventSlices(traces));
type TimedCases = readonly { events: readonly { activity: number; timestamp?: string | null }[] }[];

/** Round NT: the events of a case that repeat an earlier one's step and time, by their numbers. */
function againIn(times: Float64Array, steps: Int32Array, from: number, to: number): number {
  let again = 0, run = from;
  for (let at = from + 1; at < to; at++) {
    // The case's times go back: each is held against all before it.
    if (times[at] < times[at - 1]) { const seen = new Set<string>(); for (let own = from; own < to; own++) seen.add(`${steps[own]} ${times[own]}`); return to - from - seen.size; }
    if (times[at] !== times[at - 1]) run = at;
    for (let other = run; other < at; other++) if (steps[other] === steps[at]) { again++; break; }
  }
  return again;
}

/** Round MV: in slices, as every log opened is asked. */
export function* repeatsEventSlices(traces: TimedCases): Slices<boolean> {
  let events = 0, again = 0;
  const lean = leanLog(traces), alike = lean?.alike;
  yield* inChunks(traces.length, (from, to) => {
    for (let index = from; index < to; index++) {
      if (alike) { const { starts, steps } = lean!.reader; events += starts[index + 1] - starts[index]; again += againIn(alike, steps, starts[index], starts[index + 1]); continue; }
      const seen = new Map<string, Set<number>>();
      for (const { activity, timestamp } of traces[index].events) {
        events++;
        if (!timestamp) continue;
        let at = seen.get(timestamp);
        if (!at) seen.set(timestamp, at = new Set());
        if (at.has(activity)) again++; else at.add(activity);
      }
    }
  });
  return enough(again, events);
}

const rowsOf = (text: string) => csvRecords(text, false, Number.POSITIVE_INFINITY).slice(1);

/** How many of the table's rows an earlier row says word for word, and how many rows it has. */
export async function doubledRows(file: File): Promise<{ again: number; rows: number }> {
  const seen = new Set<number>();
  let rows = 0;
  await forEachPieceOf(file, (text) => { for (const row of rowsOf(text)) { rows++; seen.add(rowHash(row)); } });
  return { again: rows - seen.size, rows };
}

export const worthSaying = ({ again, rows }: { again: number; rows: number }) => enough(again, rows);

/** The table with each row once, the first of those alike; `apart` is the file as picked, to go back to. */
export async function fileWithRowsOnce(file: File, apart: File): Promise<File> {
  const seen = new Set<number>();
  let left = 0;
  const written = await fileRewrittenInPieces(file, (text) => {
    const [header] = csvRecords(text, false, 1), lines = [header];
    for (const row of rowsOf(text)) { const hash = rowHash(row); if (seen.has(hash)) { left++; continue; } seen.add(hash); lines.push(row); }
    return lines.join("\n") + "\n";
  });
  keepStepsTogether(written, { apart, text: `${left.toLocaleString("en-US")} ${left === 1 ? "row that says" : "rows that say"} the same as an earlier one ${left === 1 ? "is" : "are"} left out.` });
  return written;
}
