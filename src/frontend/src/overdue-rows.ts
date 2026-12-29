// Round LM-C297: rows left out for an empty time that are tasks nobody has done though their day has passed.
//
// An action tracker names one time a row, "Closed on", and leaves it empty for what is still open. Those rows cannot be events, and all that
// was said of them was to correct their times in the file. There is nothing to correct: 52 corrective actions are weeks past their "Due date",
// and they are what somebody opened such a list for.
import { dayFirstDates, readsAsDate } from "./attribute-breakdown";
import { csvHeaderNames, csvRecords, type CsvRoleColumns } from "./app-logic";
import { dateInstant } from "./case-dates";
import { saysDoneYet, STILL_OPEN } from "./case-columns";
import { forEachPieceOf } from "./csv-date-time";
import { plannedColumnName } from "./csv-column-guess";
import type { LogClock } from "./log-clock";
import type { OverdueTasks } from "./overdue-tasks";
import { ascending } from "./sorted";
import { startNamed } from "./step-durations";

export interface OverdueRows extends Pick<OverdueTasks, "label" | "tasks" | "steps" | "typical"> { cases: string[] }

/** Rows for it to be told, and rows without a time kept at most. */
const FEWEST = 5, MOST_ROWS = 200_000;
/** Texts of a column that says whether a row is done, at most. */
const TEXTS = 12;

/** Of the file's rows without a time, those with a planned day before `end` (ms): of the column most of them have. */
export async function overdueRows(file: File, delimiter: string, { caseColumn, activityColumn, timestampColumn }: CsvRoleColumns, clock: LogClock, end: number): Promise<OverdueRows | null> {
  let names: string[] = [], roles: number[] = [], planned: number[] = [], texts: Set<string>[] = [], full = false;
  const left: string[][] = [];
  await forEachPieceOf(file, (text) => {
    const [header, ...records] = csvRecords(text, false, Number.POSITIVE_INFINITY);
    if (!names.length) {
      names = csvHeaderNames(header ?? "", delimiter);
      roles = [caseColumn, activityColumn, timestampColumn].map((name) => names.indexOf(name ?? ""));
      planned = names.flatMap((name, at) => !roles.includes(at) && plannedColumnName(name) && !startNamed(name) ? [at] : []);
      texts = names.map(() => new Set());
      if (roles.some((at) => at < 0) || !planned.length) return false;
    }
    for (const record of records) {
      const cells = csvHeaderNames(record, delimiter);
      texts.forEach((seen, at) => { const cell = cells[at]?.trim(); if (cell && seen.size <= TEXTS) seen.add(cell); });
      if (cells[roles[2]]?.trim() || !cells[roles[0]]?.trim() || !cells[roles[1]]?.trim()) continue;
      if (left.length === MOST_ROWS) { full = true; return false; }
      left.push(cells);
    }
    return true;
  });
  if (full || left.length < FEWEST) return null;
  // Where a column says which rows are done, what was cancelled without a day is not overdue.
  const status = names.findIndex((name, at) => !roles.includes(at) && saysDoneYet(name, [...texts[at]]));
  const undone = status < 0 ? left : left.filter((cells) => STILL_OPEN.test(cells[status]?.trim() ?? ""));
  let best: OverdueRows | null = null;
  for (const at of planned) {
    const days = undone.map((cells) => cells[at]?.trim() || null), filled = days.filter((day) => day !== null);
    if (filled.filter((day) => readsAsDate(day!)).length < 0.9 * filled.length) continue;
    const dayFirst = dayFirstDates([...days, ...texts[at]]), late = undone.flatMap((cells, row) => { const time = days[row] === null ? NaN : dateInstant(days[row]!, dayFirst, clock); return time < end ? [{ cells, time }] : []; });
    if (late.length < FEWEST || best && late.length <= best.tasks) continue;
    const steps = new Map<string, number>(), waited = ascending(late.map(({ time }) => (end - time) / 1000));
    for (const { cells } of late) { const step = cells[roles[1]].trim(); steps.set(step, (steps.get(step) ?? 0) + 1); }
    best = { label: names[at], tasks: late.length, typical: waited[Math.ceil(0.5 * waited.length) - 1],
      steps: [...steps].map(([name, tasks]) => ({ name, tasks })).sort((a, b) => b.tasks - a.tasks),
      cases: [...new Set(late.sort((a, b) => a.time - b.time).map(({ cells }) => cells[roles[0]].trim()))] };
  }
  return best;
}
