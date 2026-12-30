// Round LM-C297: rows left out for an empty time that are tasks nobody has done though their day has passed.
//
// An action tracker names one time a row, "Closed on", and leaves it empty for what is still open. Those rows cannot be events, and all that
// was said of them was to correct their times in the file. There is nothing to correct: 52 corrective actions are weeks past their "Due date",
// and they are what somebody opened such a list for.
import { dayFirstDates, readsAsDate } from "./attribute-breakdown";
import { csvHeaderNames, csvRecords, type CsvRoleColumns } from "./app-logic";
import { dateInstant } from "./case-dates";
import { saysDoneYet, saysOutcome, STILL_OPEN } from "./case-columns";
import { forEachPieceOf } from "./csv-date-time";
import { plannedColumnName } from "./csv-column-guess";
import { saysCalledOff } from "./csv-milestones";
import type { LogClock } from "./log-clock";
import type { ComparisonText } from "./compare";
import { taskStepsText, type OverdueTasks } from "./overdue-tasks";
import { ascending } from "./sorted";
import type { StillOpen } from "./still-open";
import { startNamed } from "./step-durations";
import { longDuration } from "./timing-overview";

export interface OverdueRows extends Pick<OverdueTasks, "label" | "tasks" | "steps" | "typical"> { cases: string[]; /** Each of the rows: its case and step, and since how many seconds its day is over. */ rows: { id: string; step: string; since: number }[] }

/** Rows for it to be told, and rows without a time kept at most. */
const FEWEST = 5, MOST_ROWS = 200_000;
/** Texts of a column that says whether a row is done, at most. */
const TEXTS = 12;

/** Round LM-C299: the rows without a time that are not done, by the column that says so (`byStatus`) or for want of a time alone; `planned` (ms): their day, by the column `label` that most of them have. */
export interface UndoneRows { undone: { id: string; step: string; planned: number }[]; label: string | null; byStatus: boolean;
  /** Round LM-C307: how many of the rows were called off, by the column that says so: a train that does not stop at Unna is not weeks late there, and its row has no time to correct. */
  off?: { label: string; value: string; rows: number } }
const read = new WeakMap<File, { by: string; rows: Promise<UndoneRows | null> }>();
/** Read once for the notes and for what counts as still running. */
export function leftOutRows(file: File, delimiter: string, roles: CsvRoleColumns, clock: LogClock): Promise<UndoneRows | null> {
  const by = JSON.stringify([delimiter, roles.caseColumn, roles.activityColumn, roles.timestampColumn, clock]), known = read.get(file);
  if (known?.by === by) return known.rows;
  const rows = readLeftOut(file, delimiter, roles, clock);
  read.set(file, { by, rows });
  return rows;
}

async function readLeftOut(file: File, delimiter: string, { caseColumn, activityColumn, timestampColumn }: CsvRoleColumns, clock: LogClock): Promise<UndoneRows | null> {
  let names: string[] = [], roles: number[] = [], planned: number[] = [], texts: Set<string>[] = [], full = false;
  const left: string[][] = [];
  await forEachPieceOf(file, (text) => {
    const [header, ...records] = csvRecords(text, false, Number.POSITIVE_INFINITY);
    if (!names.length) {
      names = csvHeaderNames(header ?? "", delimiter);
      roles = [caseColumn, activityColumn, timestampColumn].map((name) => names.indexOf(name ?? ""));
      planned = names.flatMap((name, at) => !roles.includes(at) && plannedColumnName(name) && !startNamed(name) ? [at] : []);
      texts = names.map(() => new Set());
      if (roles.some((at) => at < 0) || !planned.length && !names.some((name, at) => !roles.includes(at) && (saysOutcome(name) || saysCalledOff(name, "1")))) return false;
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
  if (full || !left.length) return null;
  // Where a column says which rows are done, what was cancelled without a day is not overdue.
  const status = names.findIndex((name, at) => !roles.includes(at) && saysDoneYet(name, [...texts[at]])), byStatus = status >= 0;
  const off = calledOffBy(names, left, roles), due = off ? left.filter((cells) => !saysCalledOff(names[off.at], cells[off.at]?.trim() ?? "")) : left;
  const undone = byStatus ? due.filter((cells) => STILL_OPEN.test(cells[status]?.trim() ?? "")) : due;
  let best: { at: number; filled: number; dayFirst: boolean } | null = null;
  for (const at of planned) {
    const days = undone.map((cells) => cells[at]?.trim() || null), filled = days.filter((day) => day !== null);
    if (!filled.length || filled.filter((day) => readsAsDate(day!)).length < 0.9 * filled.length) continue;
    if (filled.length > (best?.filled ?? 0)) best = { at, filled: filled.length, dayFirst: dayFirstDates([...days, ...texts[at]]) };
  }
  return { byStatus, ...(off && { off: { label: names[off.at], value: off.value, rows: left.length - due.length } }), label: best && names[best.at], undone: undone.map((cells) => { const day = best && cells[best.at]?.trim(); return { id: cells[roles[0]].trim(), step: cells[roles[1]].trim(), planned: day ? dateInstant(day, best!.dayFirst, clock) : NaN }; }) };
}

/** The column by which most of the rows were called off, and what it mostly says of them. */
function calledOffBy(names: readonly string[], left: readonly (readonly string[])[], roles: readonly number[]): { at: number; value: string } | undefined {
  let best: { at: number; value: string; rows: number } | undefined;
  for (const [at, name] of names.entries()) {
    if (roles.includes(at)) continue;
    const said = new Map<string, number>();
    for (const cells of left) { const cell = cells[at]?.trim(); if (cell && cell.length < 40 && saysCalledOff(name, cell)) said.set(cell, (said.get(cell) ?? 0) + 1); }
    const rows = [...said.values()].reduce((sum, count) => sum + count, 0);
    if (rows > (best?.rows ?? 0)) best = { at, rows, value: [...said].sort((a, b) => b[1] - a[1])[0][0] };
  }
  return best;
}

/** Of the file's rows without a time, those with a planned day before `end` (ms): of the column most of them have. */
export async function overdueRows(file: File, delimiter: string, roles: CsvRoleColumns, clock: LogClock, end: number): Promise<OverdueRows | null> {
  const left = await leftOutRows(file, delimiter, roles, clock);
  if (!left || left.label === null) return null;
  const rows = left.undone.flatMap(({ id, step, planned }) => planned < end ? [{ id, step, since: (end - planned) / 1000 }] : []);
  return rows.length >= FEWEST ? overdueOf({ label: left.label, rows }) : null;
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

/** Round LM-C299: the open cases (still-open.ts) of rows left out for an empty time, or null where none is known to be. */
export function stillOpenOf({ undone, byStatus }: UndoneRows, end: number): StillOpen | null {
  const until = new Map<string, number | null>();
  for (const { id, planned } of undone) {
    if (byStatus) until.set(id, null);
    else if (Number.isFinite(planned) && !(until.get(id)! >= planned)) until.set(id, planned);
  }
  return until.size ? { ids: [...until.keys()], until: [...until.values()], end, ...(byStatus && { rows: undone.length }) } : null;
}

/** Files above this are not gone through before their log is shown. */
const MOST_BYTES = 64 << 20;
export async function stillOpenIn(file: File, delimiter: string, roles: CsvRoleColumns, clock: LogClock, end: number): Promise<StillOpen | null> {
  const rows = file.size <= MOST_BYTES ? await leftOutRows(file, delimiter, roles, clock).catch(() => null) : null;
  return rows && stillOpenOf(rows, end);
}
