// Round LM-C316: rows of steps that were not done.
//
//   run_id  name               status     conclusion  started_at            completed_at
//   1410…   integration-tests  completed  failure     2025-03-03T07:20:11Z  2025-03-03T07:41:02Z
//   1410…   deploy             completed  skipped     2025-03-03T07:41:02Z  2025-03-03T07:41:02Z
//
// A build server lists every job of a run, also those it never started as the one before them failed, and a test bench each check it
// passed over. Read as steps like the others, every run went "lint → … → deploy" and "every case takes the same path" was said of a
// log where one run in ten stops at a test. A row whose own result says that nothing was done is left out.
import { csvDataRows, csvHeaderLine, csvHeaderNames, delimiterForHeader } from "./app-logic";
import { resultKind } from "./step-results";
import { CellRows } from "./csv-cells";
import { tableJob } from "./table-jobs";
import { fileRewrittenBy } from "./table-work";

const SKIPPED = /^(?:skipped|not[ _-](?:run|executed|performed|started)|not[ _-]built|upstream[ _-]failed|übersprungen|nicht (?:ausgeführt|durchgeführt|gestartet)|omitid[oa]|overgeslagen)$/iu;
const words = (name: string) => name.replace(/([a-z\d])([A-Z])/g, "$1 $2").replace(/[^\p{L}\d]+/gu, " ").trim().toLowerCase();
/** What came of a row, and which step it was. */
const RESULT = /(?:^| )(?:conclusion|outcome|result|status|state|verdict|ergebnis|resultat|résultat|resultado|uitkomst|esito)$/, STEP = /(?:^| )(?:name|job|task|step|stage|test|check|activity|operation|command|schritt|prüfschritt|aufgabe|étape|paso|stap|fase)(?: (?:name|id))?$/;
/** Rows looked at, those that must have been passed over, the part of the others that must be results, and different steps. */
const ROWS = 20, EITHER = 1, ARE_RESULTS = 0.6, STEPS = 2;

/** The place of the column that says of some rows that they were not done, beside others that came to a result; -1 where there is none. */
export function notDoneColumn(names: readonly string[], rows: readonly (readonly string[])[]): number {
  if (rows.length < ROWS) return -1;
  return names.findIndex((name, at) => {
    if (!RESULT.test(words(name))) return false;
    const values = rows.map((row) => (row[at] ?? "").trim()), skipped = values.filter((value) => SKIPPED.test(value)).length, came = values.filter((value) => resultKind(value)).length;
    if (skipped < EITHER || skipped > rows.length / 2 || came < ARE_RESULTS * (rows.length - skipped)) return false;
    // Which step it was stands in another column: a log of nothing but results is read as it is.
    return names.some((other, place) => { if (place === at || !STEP.test(words(other)) || RESULT.test(words(other))) return false; const steps = rows.map((row) => (row[place] ?? "").trim()), all = new Set(steps); return !all.has("") && all.size >= STEPS && all.size <= rows.length / 4; });
  });
}

const read = new WeakMap<File, string>();
export function keepNotDone(from: File, to: File): void { const found = read.get(from); if (found) read.set(to, found); }
/** What is said of a table read so, or null. */
export const notDoneText = (file: File | null | undefined): string | null => (file && read.get(file)) ?? null;

const notDoneJob = tableJob("steps not done", ({ delimiter, at }: { delimiter: string; at: number }) => (text) => {
  const rows = new CellRows(text, delimiter, [at]);
  while (rows.next()) if (rows.index === 0 || rows.single || !SKIPPED.test((rows.cell(0) ?? "").trim())) rows.keep();
  return rows.written();
});

/** The table without the rows of steps that were not done; null for a table that has none. */
export async function fileWithoutStepsNotDone(file: File, sample: string, truncated: boolean): Promise<File | null> {
  const header = csvHeaderLine(sample);
  if (!header) return null;
  const lines = csvDataRows(sample, truncated, 400), delimiter = delimiterForHeader(file.name, header, lines) ?? ",", names = csvHeaderNames(header, delimiter), rows = lines.map((line) => csvHeaderNames(line, delimiter)), at = notDoneColumn(names, rows);
  if (at < 0) return null;
  const said = [...new Set(rows.map((row) => (row[at] ?? "").trim()).filter((value) => SKIPPED.test(value)))].slice(0, 2), written = await fileRewrittenBy(file, notDoneJob, { delimiter, at });
  read.set(written, `Rows whose “${names[at].trim()}” is ${said.map((value) => `“${value}”`).join(" or ")} are left out: those steps were not done.`);
  return written;
}
