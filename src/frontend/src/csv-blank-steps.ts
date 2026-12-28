// Round OW: the first entry of a case that names no step.
//
// The government's list of contracts has a row for each action on a contract, and in "action_type" what it was: "EXERCISE
// AN OPTION", "FUNDING ONLY ACTION", "CLOSE OUT". The award itself, which each contract begins with, has none. Rows without
// a step are left out, so 150,000 contracts opened without their first day, and those nothing came of not at all. Where
// nearly every case begins so, these rows are read as a step of their own.
import { csvDataRows, csvHeaderLine, csvHeaderNames, delimiterForHeader } from "./app-logic";
import { CellRows } from "./csv-cells";
import { guessCsvRoles } from "./csv-column-guess";
import { tableJob } from "./table-jobs";
import { fileRewrittenBy } from "./table-work";

/** The step such rows are read as: "(no action type)". */
export const blankStepName = (column: string): string => `(no ${column.trim().replace(/[_-]+/g, " ").toLowerCase()})`;

/** Cases to tell by, and which part of them begins so, and of the rows without a step begins a case. */
const CASES = 5, BEGIN = 0.8, FIRST = 0.9;

/** The step column and the case column of a table whose cases begin without a step, or null. */
export function blankFirstSteps(names: readonly string[], rows: readonly (readonly string[])[]): { step: string; case: string } | null {
  const cell = (row: readonly string[], at: number) => (row[at] ?? "").trim();
  // Some cells empty, the others a few words that come again: only then is it asked what the step is.
  if (rows.length < 20 || !names.some((_, at) => {
    const filled = rows.map((row) => cell(row, at)).filter(Boolean);
    return filled.length < rows.length * 0.95 && filled.length >= rows.length * 0.3 && new Set(filled).size > 1 && new Set(filled).size <= filled.length * 0.3 && filled.some((value) => /\p{L}{2}/u.test(value));
  })) return null;
  const { caseColumn, activityColumn, timestampColumn } = guessCsvRoles(names, rows.map((row) => [...row]));
  if (caseColumn === undefined || activityColumn === undefined || timestampColumn === undefined) return null;
  const [of, step, time] = [caseColumn, activityColumn, timestampColumn].map((name) => names.indexOf(name));
  if (of < 0 || step < 0 || time < 0) return null;
  const seen = new Set<string>();
  let begins = 0, blank = 0;
  for (const row of rows) {
    const id = cell(row, of), first = !seen.has(id);
    if (!id) continue;
    seen.add(id);
    if (cell(row, step) || !cell(row, time)) continue;
    blank++;
    if (first) begins++;
  }
  return seen.size >= CASES && begins >= seen.size * BEGIN && begins >= blank * FIRST ? { step: activityColumn, case: caseColumn } : null;
}

const read = new WeakMap<File, string>();
export function keepBlankSteps(from: File, to: File): void { const found = read.get(from); if (found) read.set(to, found); }
/** What is said of a table read so, or null. */
export const blankStepsText = (file: File | null | undefined): string | null => (file && read.get(file)) ?? null;

const blankJob = tableJob("blank steps", ({ delimiter, at, step, of, name }: { delimiter: string; at: readonly number[]; step: number; of: number; name: string }) => (text) => {
  const rows = new CellRows(text, delimiter, at), named = at.map((_, index) => index === step ? name : null);
  while (rows.next()) {
    if (rows.index > 0 && rows.cell(step)?.trim() === "" && rows.cell(of)?.trim()) rows.replace(named);
    else rows.keep();
  }
  return rows.written();
});

/** The table with a name for the steps that have none; null where its cases do not begin so. */
export async function fileWithBlankStepsNamed(file: File, sample: string, truncated: boolean): Promise<File | null> {
  const header = csvHeaderLine(sample);
  if (!header) return null;
  const lines = csvDataRows(sample, truncated, 400), delimiter = delimiterForHeader(file.name, header, lines) ?? ",", names = csvHeaderNames(header, delimiter);
  const found = blankFirstSteps(names, lines.map((line) => csvHeaderNames(line, delimiter)));
  if (!found) return null;
  const at = [names.indexOf(found.step), names.indexOf(found.case)].sort((a, b) => a - b), name = blankStepName(found.step);
  const written = await fileRewrittenBy(file, blankJob, { delimiter, at, step: at.indexOf(names.indexOf(found.step)), of: at.indexOf(names.indexOf(found.case)), name });
  read.set(written, `Cases begin with a row that says nothing in “${found.step}”; those rows are read as the step “${name}”.`);
  return written;
}
