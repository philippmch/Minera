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
import type { ComparisonText } from "./compare";
import { taskStepsText, type OverdueTasks } from "./overdue-tasks";
import { ascending } from "./sorted";
import { startNamed } from "./step-durations";
import { longDuration } from "./timing-overview";

export interface OverdueRows extends Pick<OverdueTasks, "label" | "tasks" | "steps" | "typical"> { cases: string[]; /** Each of the rows: its case and step, and since how many seconds its day is over. */ rows: { id: string; step: string; since: number }[] }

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
  let best: Pick<OverdueRows, "label" | "rows"> | null = null;
  for (const at of planned) {
    const days = undone.map((cells) => cells[at]?.trim() || null), filled = days.filter((day) => day !== null);
    if (filled.filter((day) => readsAsDate(day!)).length < 0.9 * filled.length) continue;
    const dayFirst = dayFirstDates([...days, ...texts[at]]), rows = undone.flatMap((cells, row) => {
      const time = days[row] === null ? NaN : dateInstant(days[row]!, dayFirst, clock);
      return time < end ? [{ id: cells[roles[0]].trim(), step: cells[roles[1]].trim(), since: (end - time) / 1000 }] : [];
    });
    if (rows.length >= FEWEST && rows.length > (best?.rows.length ?? 0)) best = { label: names[at], rows };
  }
  return best && overdueOf(best);
}

/** The same of the cases shown alone (`among`), those overdue longest first; null where none of them has one. */
export function overdueOf({ label, rows: all }: Pick<OverdueRows, "label" | "rows">, among?: { has: (id: string) => boolean }): OverdueRows | null {
  const rows = among ? all.filter(({ id }) => among.has(id)) : all;
  if (!rows.length) return null;
  const steps = new Map<string, number>(), waited = ascending(rows.map(({ since }) => since));
  for (const { step } of rows) steps.set(step, (steps.get(step) ?? 0) + 1);
  return { label, rows, tasks: rows.length, typical: waited[Math.ceil(0.5 * waited.length) - 1], steps: [...steps].map(([name, tasks]) => ({ name, tasks })).sort((a, b) => b.tasks - a.tasks),
    cases: [...new Set([...rows].sort((a, b) => b.since - a.since).map(({ id }) => id))] };
}

/** Round LM-C298: for a report, whose reader does not see the notes above the open log: these steps are in none of its figures. */
export const leftOutOverdueText = (found: OverdueRows): ComparisonText[] => {
  const one = found.tasks === 1;
  return [{ b: `${found.tasks.toLocaleString("en-US")} step${one ? "" : "s"}` }, ` of ${found.cases.length.toLocaleString("en-US")} case${found.cases.length === 1 ? "" : "s"} ${one ? "is" : "are"} `, { b: "overdue" }, ` as the log ends: ${one ? "its" : "their"} “${found.label}” has passed, typically ${longDuration(found.typical)} ago, and nobody has done ${one ? "it" : "them"} yet.${taskStepsText(found)} ${one ? "It has" : "They have"} no time in the file, so ${one ? "it is" : "they are"} in no other figure here.`];
};
