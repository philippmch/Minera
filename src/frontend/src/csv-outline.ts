// Round LM-C234: a plan's tasks one below the other, each at its level ("Outline Level", "Gliederungsebene"), as Microsoft
// Project and its relatives write them.
//
// A summary ("House 7") stands above the tasks that make it up ("Survey", "Design", "Permit"), and only the level and the
// order of the rows say so. Each task became a case of its own, and a summary a step as long as all of its tasks. The
// tasks get the summary they belong to as a column here, and the summaries' own rows are left out: what they say is in
// their tasks.
import { csvDataRows, csvHeaderLine, csvHeaderNames, csvRecords, delimiterForHeader } from "./app-logic";

const LEVEL = /^(?:outline[ _-]?level|gliederungsebene|niveau (?:hiérarchique|de plan)|nivel de esquema|task[ _-]?level|wbs[ _-]?level)$/i;
const NAME = /^(?:task[ _-]?)?name$|^(?:vorgangsname|vorgang|nom(?: de la tâche)?|nombre(?: de tarea)?|task|title|aufgabe)$/i;
/** A plan is a table people wrote. */
const MOST = 8 << 20;

export interface Outline { /** The places of the level and of the task's name. */ level: number; name: number; /** The level whose tasks are the cases. */ of: number; rows: Array<{ row: string[]; of: string }> }

/** The tasks of a plan with the summary each belongs to, or null for a table that is none. */
export function outlineOf(names: readonly string[], rows: readonly (readonly string[])[]): Outline | null {
  const level = names.findIndex((name) => LEVEL.test(name.trim())), name = names.findIndex((text) => NAME.test(text.trim()));
  if (level < 0 || name < 0 || rows.length < 5) return null;
  const levels = rows.map((row) => /^\d{1,2}$/.test((row[level] ?? "").trim()) ? Number(row[level]) : NaN);
  // Each task is at most one level below the one above it.
  if (levels.some((of, at) => Number.isNaN(of) || of > (at ? levels[at - 1] : levels[0]) + 1)) return null;
  const summary = (at: number) => levels[at + 1] > levels[at];
  // The first level at which several summaries stand beside each other: a plan often has one row over all of it.
  const several = [...new Set(levels)].sort((a, b) => a - b).find((of) => levels.filter((other, at) => other === of && summary(at)).length > 1);
  if (several === undefined) return null;
  const under: string[] = [];
  const tasks = rows.flatMap((row, at) => {
    under.length = Math.min(under.length, levels[at]);
    under[levels[at]] = (row[name] ?? "").trim();
    // A milestone beside the summaries ("Kick-off") belongs to none of them.
    return summary(at) || levels[at] <= several ? [] : [{ row: [...row], of: under[several] ?? "" }];
  });
  // Two summaries of one name are two cases.
  return tasks.length >= 0.5 * rows.length && new Set(tasks.map(({ of }) => of)).size > 1 ? { level, name, of: several, rows: tasks } : null;
}

const read = new WeakMap<File, string>();
export function keepOutline(from: File, to: File): void { const found = read.get(from); if (found) read.set(to, found); }
/** What is said of a table read so, or null. */
export const outlineText = (file: File | null | undefined): string | null => (file && read.get(file)) ?? null;

/** The plan with a column that names the summary of each task, without the summaries' own rows; null for any other table. */
export async function fileWithOutline(file: File, sample: string): Promise<File | null> {
  const header = csvHeaderLine(sample);
  if (!header || file.size > MOST || !/level|ebene|niveau|nivel/i.test(header)) return null;
  const delimiter = delimiterForHeader(file.name, header, csvDataRows(sample, false, 20)) ?? ",", names = csvHeaderNames(header, delimiter);
  if (!names.some((name) => LEVEL.test(name.trim()))) return null;
  const rows = csvRecords(await file.text(), false, Number.POSITIVE_INFINITY).slice(1).map((record) => csvHeaderNames(record, delimiter)), found = outlineOf(names, rows);
  if (!found) return null;
  let title = "Case";
  while (names.some((name) => name.trim().toLowerCase() === title.toLowerCase())) title = `Plan ${title.toLowerCase()}`;
  const cell = (value: string) => value.includes(delimiter) || /["\r\n]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value;
  const line = (first: string, row: readonly string[]) => [first, ...row.filter((_, at) => at !== found.level).map((value, at) => at === found.name - (found.level < found.name ? 1 : 0) ? value.trim() : value)].map(cell).join(delimiter);
  const written = new File([[line(title, names), ...found.rows.filter(({ of }) => of).map(({ row, of }) => line(of, row))].join("\n") + "\n"], file.name, { type: file.type || "text/csv", lastModified: file.lastModified });
  const count = new Set(found.rows.map(({ of }) => of).filter(Boolean)).size, left = rows.length - found.rows.filter(({ of }) => of).length;
  read.set(written, `“${names[found.level]}” tells which tasks belong together: “${title}” is the summary each task stands under (${count} of them), and the ${left} rows of the summaries themselves${found.rows.some(({ of }) => !of) ? ", and of tasks under none," : ""} are left out.`);
  return written;
}
