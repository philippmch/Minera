// Round LM-C92: runs that are numbered within their job.
//
// Airflow names a run by its hour ("scheduled__2025-03-01T02:00:00"), the same for every DAG; Jenkins counts a job's
// builds from 1 and GitHub a workflow's runs. By that column alone, the runs of all jobs at one hour were one case,
// with the steps of each in between. The job and the run together are a column of their own here, which the guess takes
// for the case.
//
// Round LM-C113: a scheduler's history (SQL Server Agent) numbers nothing but each row, and all runs of a job, a night
// apart, were one case or each step its own. There a run begins where the job's first step comes again, and is called by
// when it did. Control-M names a run by its day ("Order Date") within a folder.
//
// Round LM-C243: the other way round, a contact centre (Cisco UCCX) numbers each leg of a call in the call's own id:
// "1-45000-0" and "1-45000-1" under "Session ID - Sequence No.". Each leg was a case of one step; the call is one.
import { csvDataRows, csvHeaderLine, csvHeaderNames, csvRecords, delimiterForHeader } from "./app-logic";
import { guessCsvRoles, looksLikeDate, sessionOfLegs } from "./csv-column-guess";
import { fileRewrittenInPieces, forEachPieceOf, looksLikeTimeOfDay } from "./csv-date-time";

const RUN_NAME = /^(?:dag[_ ]?)?(?:run|build|pipeline[_ ]?run|workflow[_ ]?run)(?:[_ ]?(?:id|no|nr|num|number|name|#))?$|^logical[_ ]date$|^execution[_ ]date$/, RUN_DAY = /^(?:order|odate|business|scheduling)[_ ]?date$|^odate$/;
const JOB_NAME = /^(?:dag|job|workflow|pipeline|flow|project|repo|repository)(?:[_ ]?(?:id|name|title|path))?$/;
const plain = (name: string) => name.trim().replace(/([a-z\d])([A-Z])/g, "$1 $2").toLowerCase();
const cell = (value: string, delimiter: string) => value.includes(delimiter) || /["\r\n]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value;

export interface RunNumbers { job: string; run: string; column: string; /** The runs are told by their steps starting over. */ counted?: boolean; /** The run is a day: the pair is the run even where one job is all there is. */ day?: boolean; /** `run` holds the id of the whole and the number of its part. */ parts?: boolean }

/** An id no other job's run has ("9000001234", a UUID): what differs beside it are the run's own parts, GitHub's jobs of a run. */
const OWN_ID = /^(?:\d{7,}|\{?[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}\}?)$/i;

/** The columns of a job and of its runs' numbers, where the job is not itself the step; null for any other table. */
export function runNumbers(names: readonly string[], rows: readonly string[][]): RunNumbers | null {
  // "Folder", "Job Name" and "Order Date": the folder's jobs are the steps of its day.
  const folder = names.findIndex((name) => /^(?:folder|(?:sched(?:ule)?|smart)[_ ]?table)(?:[_ ]name)?$/.test(plain(name))), odate = folder < 0 || !names.some((name) => /^job[_ ]?name$/.test(plain(name))) ? -1 : names.findIndex((name) => RUN_DAY.test(plain(name)));
  const run = odate >= 0 ? odate : names.findIndex((name) => RUN_NAME.test(plain(name))), job = odate >= 0 ? folder : names.findIndex((name) => JOB_NAME.test(plain(name)));
  if (run < 0 || job < 0 || !rows.length) return null;
  const numbers = rows.map((row) => (row[run] ?? "").trim());
  if (rows.filter((row, at) => numbers[at] && (row[job] ?? "").trim()).length < rows.length * 0.9 || numbers.filter((number) => OWN_ID.test(number)).length > rows.length / 2) return null;
  if (odate < 0 && guessCsvRoles(names, rows).activityColumn === names[job]) return null;
  const column = `${names[job].trim()} + ${names[run].trim()}`;
  return names.includes(column) ? null : { job: names[job], run: names[run], column, ...(odate >= 0 ? { day: true } : {}) };
}

/** Round LM-C113: a job and the number each of its steps has, where no column says which run a row belongs to. */
export function countedRuns(names: readonly string[], rows: readonly string[][]): { job: number; step: number; time: number[]; column: string } | null {
  const at = (pattern: RegExp) => names.findIndex((name) => pattern.test(plain(name))), job = at(JOB_NAME), step = at(/^step[_ ]?(?:id|no|nr|num|number)$/);
  if (job < 0 || step < 0 || rows.length < 10 || names.some((name) => RUN_NAME.test(plain(name)))) return null;
  if (!rows.every((row) => /^\d{1,3}$/.test((row[step] ?? "").trim()) && (row[job] ?? "").trim())) return null;
  // Any id that some rows share, and not all of a job, tells the runs already.
  const { caseColumn } = guessCsvRoles(names, rows), known = caseColumn === undefined ? -1 : names.indexOf(caseColumn);
  if (known >= 0 && known !== job && known !== step && new Set(rows.map((row) => row[known])).size < rows.length) return null;
  const clocks = names.flatMap((name, index) => /date|time|start/.test(plain(name)) && !/durat|end|finish/.test(plain(name)) ? [index] : []).filter((index) => rows.every((row) => looksLikeDate(row[index] ?? "") || looksLikeTimeOfDay(row[index] ?? "") || /^(?:19|20)\d{6}$/.test((row[index] ?? "").trim())));
  const column = `${names[job].trim()} + run`;
  if (!clocks.length || names.includes(column)) return null;
  const runs = countRuns(rows.map((row) => row[job].trim()), rows.map((row) => Number(row[step])));
  // Several runs of several steps each.
  return new Set(runs).size >= 2 && rows.length >= 2 * new Set(runs).size ? { job, step, time: clocks.slice(0, 2), column } : null;
}

/** For each row the place of its run's first row. A step 0 is the job's own outcome, written after its steps; a step tried again stays in its run. */
export function countRuns(jobs: readonly string[], steps: readonly number[]): Int32Array {
  const begun = new Int32Array(jobs.length), forward = (): number => { const last = new Map<string, number>(); let up = 0; jobs.forEach((job, row) => { const before = last.get(job); if (before && steps[row]) up += Math.sign(steps[row] - before) * Number(Math.abs(steps[row] - before) === 1); last.set(job, steps[row]); }); return up; };
  // A history may list its latest row first.
  const back = forward() < 0, open = new Map<string, { step: number; begun: number; over: boolean }>();
  for (let place = 0; place < jobs.length; place++) {
    const row = back ? jobs.length - 1 - place : place, step = steps[row];
    let run = open.get(jobs[row]);
    if (!run || run.over || step > 0 && step < run.step) open.set(jobs[row], run = { step: 0, begun: row, over: false });
    if (step) run.step = step; else run.over = true;
    begun[row] = run.begun;
  }
  return begun;
}

const isDay = (text: string) => /^(\d{4})(\d\d)(\d\d)$/.exec(text);
/** The table with each row's run by its job and when it began, or null for one without such runs. */
async function fileWithCountedRuns(file: File, names: readonly string[], rows: readonly string[][], delimiter: string): Promise<File | null> {
  const found = countedRuns(names, rows);
  if (!found) return null;
  const jobs: string[] = [], steps: number[] = [], when: string[] = [];
  await forEachPieceOf(file, (text) => { for (const record of csvRecords(text, false, Number.POSITIVE_INFINITY).slice(1)) {
    const values = csvHeaderNames(record, delimiter), step = Number((values[found.step] ?? "").trim() || NaN);
    jobs.push((values[found.job] ?? "").trim()); steps.push(Number.isNaN(step) ? 0 : step);
    when.push(found.time.map((at) => { const value = (values[at] ?? "").trim(), day = isDay(value); return day ? day.slice(1).join("-") : value; }).join(" "));
  } });
  const begun = countRuns(jobs, steps);
  let row = 0;
  const written = await fileRewrittenInPieces(file, (text) => csvRecords(text, false, Number.POSITIVE_INFINITY).map((record, at) => {
    const values = csvHeaderNames(record, delimiter), missing = delimiter.repeat(Math.max(1, names.length - values.length + 1));
    if (at === 0) return record + missing + cell(found.column, delimiter);
    const place = row++;
    return record + missing + cell(jobs[place] && `${jobs[place]} ${when[begun[place]]}`, delimiter);
  }).join("\n") + "\n");
  read.set(written, { job: names[found.job], run: names[found.step], column: found.column, counted: true });
  return written;
}

const read = new WeakMap<File, RunNumbers>();
export function keepRunNumbers(from: File, to: File): void { const found = read.get(from); if (found) read.set(to, found); }
/** The column put together from a table's jobs and their runs. */
export const runColumn = (file: File | null | undefined): string | undefined => file ? read.get(file)?.column : undefined;

/** The table with the calls its legs belong to as a column, or null for one without such ids. */
async function fileWithSessions(file: File, names: readonly string[], rows: readonly string[][], delimiter: string): Promise<File | null> {
  const found = sessionOfLegs(names), at = names.indexOf(found?.legs ?? "");
  if (!found || names.some((name) => name.trim().toLowerCase() === found.session.toLowerCase())) return null;
  const ids = rows.map((row) => (row[at] ?? "").trim()).filter(Boolean), whole = (id: string) => /^(.*\S)\s*[-/.]\s*\d{1,3}$/.exec(id.trim())?.[1] ?? id.trim(), wholes = new Set(ids.map(whole));
  // Numbered within their call, so that a few numbers come again and again; otherwise the last digits are the id's own.
  if (ids.length < 2 || ids.some((id) => whole(id) === id) || wholes.size === ids.length || new Set(ids.map((id) => id.slice(whole(id).length))).size > Math.max(3, wholes.size)) return null;
  const written = await fileRewrittenInPieces(file, (text) => csvRecords(text, false, Number.POSITIVE_INFINITY).map((record, place) => {
    const values = csvHeaderNames(record, delimiter);
    return record + delimiter.repeat(Math.max(1, names.length - values.length + 1)) + cell(place ? whole(values[at] ?? "") : found.session, delimiter);
  }).join("\n") + "\n");
  read.set(written, { job: found.session, run: found.legs, column: found.session, parts: true });
  return written;
}

/** The table with each row's job and run as one column, or null for one that needs none. */
export async function fileWithRunNumbers(file: File, sample: string, truncated: boolean): Promise<File | null> {
  const header = csvHeaderLine(sample);
  if (!header) return null;
  const lines = csvDataRows(sample, truncated, 400), delimiter = delimiterForHeader(file.name, header, lines) ?? ",";
  const names = csvHeaderNames(header, delimiter), rows = lines.map((row) => csvHeaderNames(row, delimiter)), found = runNumbers(names, rows);
  if (!found) return await fileWithSessions(file, names, rows, delimiter) ?? fileWithCountedRuns(file, names, rows, delimiter);
  const run = names.indexOf(found.run), job = names.indexOf(found.job), jobs = new Map<string, string>();
  // Looked for in the whole table: sorted by job, its start holds the runs of one.
  let shared = found.day === true;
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
  if (found?.parts) return `“${found.run}” numbers each part of a case, so what is in front of that number is a column of its own, “${found.column}”.`;
  if (found?.counted) return `Nothing in the table says which run a row belongs to, so each run of a “${found.job}” begins where its steps start over and is called by when it did: “${found.column}”.`;
  return found ? `Several of “${found.job}” have the same “${found.run}”, so the two together are a column of their own, “${found.column}”.` : null;
}
