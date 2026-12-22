// Round LM-C92: runs that are numbered within their job.
//
// Airflow names a run by its hour ("scheduled__2025-03-01T02:00:00"), the same for every DAG; Jenkins counts a job's
// builds from 1 and GitHub a workflow's runs. By that column alone, the runs of all jobs at one hour were one case,
// with the steps of each in between. The job and the run together are a column of their own here, which the guess takes
// for the case.
import { csvDataRows, csvHeaderLine, csvHeaderNames, csvRecords, delimiterForHeader } from "./app-logic";
import { guessCsvRoles } from "./csv-column-guess";
import { fileRewrittenInPieces, forEachPieceOf } from "./csv-date-time";

const RUN_NAME = /^(?:dag[_ ]?)?(?:run|build|pipeline[_ ]?run|workflow[_ ]?run)(?:[_ ]?(?:id|no|nr|num|number|name|#))?$|^logical[_ ]date$|^execution[_ ]date$/;
const JOB_NAME = /^(?:dag|job|workflow|pipeline|flow|project|repo|repository)(?:[_ ]?(?:id|name|title|path))?$/;
const plain = (name: string) => name.trim().replace(/([a-z\d])([A-Z])/g, "$1 $2").toLowerCase();
const cell = (value: string, delimiter: string) => value.includes(delimiter) || /["\r\n]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value;

export interface RunNumbers { job: string; run: string; column: string }

/** An id no other job's run has ("9000001234", a UUID): what differs beside it are the run's own parts, GitHub's jobs of a run. */
const OWN_ID = /^(?:\d{7,}|\{?[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}\}?)$/i;

/** The columns of a job and of its runs' numbers, where the job is not itself the step; null for any other table. */
export function runNumbers(names: readonly string[], rows: readonly string[][]): RunNumbers | null {
  const run = names.findIndex((name) => RUN_NAME.test(plain(name))), job = names.findIndex((name) => JOB_NAME.test(plain(name)));
  if (run < 0 || job < 0 || !rows.length) return null;
  const numbers = rows.map((row) => (row[run] ?? "").trim());
  if (rows.filter((row, at) => numbers[at] && (row[job] ?? "").trim()).length < rows.length * 0.9 || numbers.filter((number) => OWN_ID.test(number)).length > rows.length / 2) return null;
  if (guessCsvRoles(names, rows).activityColumn === names[job]) return null;
  const column = `${names[job].trim()} + ${names[run].trim()}`;
  return names.includes(column) ? null : { job: names[job], run: names[run], column };
}

const read = new WeakMap<File, RunNumbers>();
export function keepRunNumbers(from: File, to: File): void { const found = read.get(from); if (found) read.set(to, found); }
/** The column put together from a table's jobs and their runs. */
export const runColumn = (file: File | null | undefined): string | undefined => file ? read.get(file)?.column : undefined;

/** The table with each row's job and run as one column, or null for one that needs none. */
export async function fileWithRunNumbers(file: File, sample: string, truncated: boolean): Promise<File | null> {
  const header = csvHeaderLine(sample);
  if (!header) return null;
  const lines = csvDataRows(sample, truncated, 400), delimiter = delimiterForHeader(file.name, header, lines) ?? ",";
  const names = csvHeaderNames(header, delimiter), found = runNumbers(names, lines.map((row) => csvHeaderNames(row, delimiter)));
  if (!found) return null;
  const run = names.indexOf(found.run), job = names.indexOf(found.job), jobs = new Map<string, string>();
  // Looked for in the whole table: sorted by job, its start holds the runs of one.
  let shared = false;
  await forEachPieceOf(file, (text) => {
    if (shared) return;
    for (const record of csvRecords(text, false, Number.POSITIVE_INFINITY).slice(1)) {
      const values = csvHeaderNames(record, delimiter), number = (values[run] ?? "").trim(), of = (values[job] ?? "").trim(), known = jobs.get(number);
      if (!number || !of) continue;
      if (known === undefined) jobs.set(number, of); else if (known !== of) { shared = true; return; }
    }
  });
  if (!shared) return null;
  const written = await fileRewrittenInPieces(file, (text) => csvRecords(text, false, Number.POSITIVE_INFINITY).map((record, at) => {
    const values = csvHeaderNames(record, delimiter), number = (values[run] ?? "").trim();
    // A row cut short keeps the new column in its place.
    return record + delimiter.repeat(Math.max(1, names.length - values.length + 1)) + cell(at === 0 ? found.column : number && `${(values[job] ?? "").trim()} ${number}`, delimiter);
  }).join("\n") + "\n");
  read.set(written, found);
  return written;
}

/** What is said of a table read so, or null. */
export function runNumbersText(file: File | null | undefined): string | null {
  const found = file && read.get(file);
  return found ? `Several of “${found.job}” have the same “${found.run}”, so the two together are a column of their own, “${found.column}”.` : null;
}
