// Round LM-C310: cases seen in a state up to the end of the file, and timetables, whose cases are all complete.
//
// A sheet with a row an account and a column a month shows an account "Active" up to its last column. It had been so for longer than
// the others that went on from there, so the log said "68% end with “Active”" and "half of all cases finish within 31 days" of accounts
// that were never closed: only "Cancelled" is where one is over. The file says until when it saw each of them (`seen until`), so they
// are known, not guessed. The trips of a timetable, on the other hand, are none of them unfinished, wherever they end, nor are a forum's threads.
import { csvHeaderLine, csvHeaderNames, csvRecords, type CsvRoleColumns } from "./app-logic";
import { forEachPieceOf } from "./csv-date-time";
import { MADE_UP_DAY } from "./made-up-day";
import { TIMETABLE_COLUMNS } from "./program-readers";
import { COMMENT, MESSAGE_COLUMN } from "./reply-threads";
import { dayFirstColumn, parseStartTime, SEEN_UNTIL } from "./step-durations";
import type { StillOpen } from "./still-open";

/** A step hardly any case goes on from is where cases are over; so many of them must end there. */
const GO_ON = 0.05, FEWEST_ENDS = 3;
const MOST_BYTES = 64 << 20;

interface Row { step: string; time: string; until: string }

/** The cases of a file whose last step is seen up to its end, where others go on from it; or that none of its cases is unfinished. Null where that is not known, or the file is gone. */
export const watchedIn = (file: File, delimiter: string, roles: CsvRoleColumns, end: number): Promise<StillOpen | null> => readWatched(file, delimiter, roles, end).catch(() => null);
async function readWatched(file: File, delimiter: string, { caseColumn, activityColumn, timestampColumn }: CsvRoleColumns, end: number): Promise<StillOpen | null> {
  const head = await file.slice(0, 1 << 16).text(), names = csvHeaderNames(csvHeaderLine(head) ?? "", delimiter);
  if (["Case ID", ...TIMETABLE_COLUMNS].every((name) => names.includes(name))) return { ids: [], until: [], end, complete: true };
  // Nor is a thread cut short at a comment nobody answered.
  if (activityColumn === MESSAGE_COLUMN && csvRecords(head, true, 200).some((record) => csvHeaderNames(record, delimiter)[names.indexOf(MESSAGE_COLUMN)] === COMMENT)) return { ids: [], until: [], end, complete: true };
  const at = [caseColumn, activityColumn, timestampColumn, SEEN_UNTIL].map((name) => names.indexOf(name ?? ""));
  if (at.includes(-1) || file.size > MOST_BYTES) return null;
  const cases = new Map<string, Row[]>();
  await forEachPieceOf(file, (text) => {
    for (const record of csvRecords(text, false, Number.POSITIVE_INFINITY).slice(1)) {
      const cells = csvHeaderNames(record, delimiter), [id, step, time, until] = at.map((place) => cells[place]?.trim() ?? "");
      if (!id || !step || !time) continue;
      const own = cases.get(id), row = { step, time, until };
      if (own) own.push(row); else cases.set(id, [row]);
    }
  });
  return stillWatched(cases, end);
}

/** The same of each case's rows, in any order. */
export function stillWatched(cases: ReadonlyMap<string, readonly Row[]>, end: number): StillOpen | null {
  const dayFirst = dayFirstColumn([...cases.values()].slice(0, 1000).map(([{ time }]) => time)), on = (text: string) => parseStartTime(text, dayFirst);
  const lasts: { id: string; step: string; seen: number }[] = [], times = new Map<string, number>(), ends = new Map<string, number>(), made = [...cases.values()].every((rows) => rows.some(({ time }) => time.startsWith(MADE_UP_DAY)));
  for (const [id, rows] of cases) {
    // In the file's order where two are at one time.
    let last = rows[0], at = on(last.time);
    for (const row of rows) { const own = on(row.time); if (own >= at || Number.isNaN(at)) { last = row; at = own; } times.set(row.step, (times.get(row.step) ?? 0) + 1); }
    ends.set(last.step, (ends.get(last.step) ?? 0) + 1);
    lasts.push({ id, step: last.step, seen: last.until ? on(last.until) : at });
  }
  const wentOn = (step: string) => 1 - (ends.get(step) ?? 0) / times.get(step)!;
  // Without a state where cases are over none of them is told to be unfinished: people go from work to school and back.
  if (![...ends].some(([step, cases]) => cases >= FEWEST_ENDS && wentOn(step) <= GO_ON)) return null;
  // Patients are watched for a time each has for itself; the columns of a sheet end for all rows at once.
  const until = made ? -Infinity : lasts.reduce((most, { seen }) => seen > most ? seen : most, -Infinity);
  const ids = lasts.filter(({ step, seen }) => seen >= until && wentOn(step) > GO_ON).map(({ id }) => id);
  return ids.length ? { ids, until: ids.map(() => null), end, seen: true } : null;
}
