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
import { statedOpenIn } from "./stated-open";
import type { StillOpen } from "./still-open";

/** A step hardly any case goes on from is where cases are over; so many of them must end there. */
const GO_ON = 0.05, FEWEST_ENDS = 3;
const MOST_BYTES = 64 << 20;

/** Round LM-C311: when somebody was last heard of ("last.dt", "date_last_contact", "Last follow-up", "censoring date"), in a study's table of a row for each patient. */
const LAST_SEEN = /^(?:date )?(?:of )?last (?:known )?(?:follow ?up|fu|seen|contact|alive|visit|dt|date)(?: (?:date|dt))?$|^(?:date )?(?:of )?(?:end )?(?:of )?(?:follow ?up|censor(?:ing|ed)?)(?: end)?(?: (?:date|dt))?$|^lstalvdtc?$/;
export const lastSeenColumn = (names: readonly string[]): string | undefined => names.find((name) => LAST_SEEN.test(name.replace(/([a-z\d])([A-Z])/g, "$1 $2").toLowerCase().replace(/[._\s-]+/g, " ").trim()));

/** The names the adverse events and the medical history of a study's tables go by (CDISC). */
const BEFELL = /^(?:AE|MH)(?:DECOD|TERM|BODSYS|LLT|HLT|HLGT|SOC|PT)$/;

interface Row { step: string; time: string; until: string }

/** The cases of a file whose last step is seen up to its end, where others go on from it; or that none of its cases is unfinished. Null where that is not known, or the file is gone. */
export const watchedIn = (file: File, delimiter: string, roles: CsvRoleColumns, end: number): Promise<StillOpen | null> => readWatched(file, delimiter, roles, end).catch(() => null);
async function readWatched(file: File, delimiter: string, { caseColumn, activityColumn, timestampColumn }: CsvRoleColumns, end: number): Promise<StillOpen | null> {
  const head = await file.slice(0, 1 << 16).text(), names = csvHeaderNames(csvHeaderLine(head) ?? "", delimiter);
  if (["Case ID", ...TIMETABLE_COLUMNS].every((name) => names.includes(name))) return { ids: [], until: [], end, complete: true };
  // Round LM-C312: what befell a study's patients ("AEDECOD": pruritus, a headache) has no last step that is missing where it is over.
  if (activityColumn !== undefined && BEFELL.test(activityColumn)) return { ids: [], until: [], end, complete: true };
  // Nor is a thread cut short at a comment nobody answered.
  if (activityColumn === MESSAGE_COLUMN && csvRecords(head, true, 200).some((record) => csvHeaderNames(record, delimiter)[names.indexOf(MESSAGE_COLUMN)] === COMMENT)) return { ids: [], until: [], end, complete: true };
  const heard = names.includes(SEEN_UNTIL) ? undefined : lastSeenColumn(names);
  const at = [caseColumn, activityColumn, timestampColumn, heard ?? SEEN_UNTIL].map((name) => names.indexOf(name ?? ""));
  // Round LM-C339: nor is one over that the file's own status calls open.
  if (at.includes(-1)) return await statedOpenIn(file, delimiter, { caseColumn, activityColumn, timestampColumn }, end);
  if (file.size > MOST_BYTES) return null;
  const cases = new Map<string, Row[]>();
  await forEachPieceOf(file, (text) => {
    for (const record of csvRecords(text, false, Number.POSITIVE_INFINITY).slice(1)) {
      const cells = csvHeaderNames(record, delimiter), [id, step, time, until] = at.map((place) => cells[place]?.trim() ?? "");
      if (!id || !step || !time) continue;
      const own = cases.get(id), row = { step, time, until };
      if (own) own.push(row); else cases.set(id, [row]);
    }
  });
  if (heard !== undefined && !heardAfter(cases)) return null;
  return stillWatched(cases, end, heard !== undefined);
}

/** Whether a case has one such day through its rows, and nothing happened to nearly any of them after it. */
export function heardAfter(cases: ReadonlyMap<string, readonly Row[]>): boolean {
  const all = [...cases.values()], sample = all.slice(0, 1000), dayFirst = dayFirstColumn(sample.map(([{ time }]) => time)), untilDayFirst = dayFirstColumn(sample.map(([{ until }]) => until));
  const known = all.filter(([{ until }]) => until), kept = known.filter((rows) => { const last = Math.floor(parseStartTime(rows[0].until, untilDayFirst) / DAY); return rows.every(({ time, until }) => until === rows[0].until && !(Math.floor(parseStartTime(time, dayFirst) / DAY) > last)); });
  return known.length >= all.length * HEARD && kept.length >= known.length * HEARD;
}
const DAY = 86_400_000, HEARD = 0.9;

/** The same of each case's rows, in any order. `each`: every case was watched for a time of its own. */
export function stillWatched(cases: ReadonlyMap<string, readonly Row[]>, end: number, each = false): StillOpen | null {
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
  const until = made || each ? -Infinity : lasts.reduce((most, { seen }) => seen > most ? seen : most, -Infinity);
  const ids = lasts.filter(({ step, seen }) => seen >= until && wentOn(step) > GO_ON).map(({ id }) => id);
  return ids.length ? { ids, until: ids.map(() => null), end, seen: true } : null;
}
