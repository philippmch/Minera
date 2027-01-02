// Round LM-C99: a file a case.
//
// Machines write a file a batch, a lab a file a sample, a workflow engine a file an execution, and people keep a
// checklist an order. No row says which case it belongs to, as the file does. Put together, such files had their events
// grouped by whatever came back from file to file: all first steps by their row number, or by who did them. The file's
// name is a column of its own here, "File", and the picker takes it for the case.
import { csvHeaderLine, csvHeaderNames, csvRecords, delimiterForHeader, csvDataRows } from "./app-logic";
import { headedTable } from "./lookup-join";
import { caseNamed, guessCsvRoles, looksLikeDate, machineNamed, numberedValues, personNamed, servedIds, subjectNamed } from "./csv-column-guess";

export interface FileRows { name: string; rows: readonly (readonly string[])[]; }

/** Fewer files than this say little of what they have in common. */
const FEWEST = 3;
/** What a step was done with or at comes back within a case, too. */
const NOT_CASES = /(^|[^a-z])(step|event|activity|task|station|machine|equipment|line|area|room|location|tool|product|material|item|sku|article|part|resource|error|code|type|status|parent|previous|attempt)([^a-z]|$)/i;

/** "machine_2025-09-01", "export 202503", "2025-W07", "March 2025": a file a day, a week or a month. */
const PERIOD = /(^|\D)(19|20)\d\d[-_. ]?(0[1-9]|1[0-2]|q[1-4]|w\d\d?)([-_. ]?\d\d)?(\D|$)|(^|\D)\d\d[-_. ]\d\d[-_. ](19|20)\d\d(\D|$)|(^|[^a-z])(jan|feb|m(ar|är|rz)|apr|ma[iy]|jun|jul|aug|sep|o[ck]t|nov|de[cz])[a-z]*[-_. ]*(19|20)?\d\d(\D|$)/i;

/** What a file is called without its ending: "batches/B-1042.csv" is "B-1042". */
export const fileCaseName = (name: string): string => name.replace(/^.*[\\/]/, "").replace(/(\.(csv|tsv|txt|json|jsonl|ndjson|xml|xlsx|xlsm|xlsb|xls|ods|docx|pdf|prn|rpt|parquet|accdb|accde|mdb|mde|rds|rda|rdata|sav|zsav|dta|dbf|feather|arrow|html?|gz))+$/i, "");

const mostOf = (count: number, all: number, share: number) => count >= all * share;

/**
 * Whether every file holds the events of one case: no column tells cases within the files or from file to file, the
 * files hold the same steps, and most begin or end with the same one. `names` are the columns they share.
 */
export function eachFileACase(names: readonly string[], files: readonly FileRows[]): boolean {
  const filled = files.filter((file) => file.rows.length > 0);
  if (filled.length < FEWEST || filled.filter((file) => file.rows.length > 1).length < filled.length * 0.6 || new Set(filled.map((file) => fileCaseName(file.name))).size < filled.length) return false;
  const values = (file: FileRows, at: number) => file.rows.map((row) => (row[at] ?? "").trim()).filter(Boolean);
  const larger = filled.filter((file) => file.rows.length > 1);
  for (const [at, name] of names.entries()) {
    const held = larger.map((file) => values(file, at)).filter((cells) => cells.length > 1);
    if (held.length < larger.length * 0.5 || held[0].every(looksLikeDate)) continue;
    // The same on every row of a file and another one in each: the case's own id.
    const idLike = caseNamed(name) || subjectNamed(name) || held.some((cells) => /\p{L}/u.test(cells[0]));
    if (idLike && held.every((cells) => new Set(cells).size === 1) && mostOf(new Set(held.map((cells) => cells[0])).size, held.length, 0.8)) return false;
    // An id that comes back within the files: they hold several cases each.
    if (personNamed(name) || machineNamed(name) || NOT_CASES.test(name.replace(/([a-z\d])([A-Z])/g, "$1 $2"))) continue;
    const back = held.filter((cells) => { const own = new Set(cells).size; return own > 1 && own <= cells.length * 0.8; });
    const all = held.flat().map((cell) => [cell]);
    // Round LM-C120: patients that stand once in each file, and in most of them: a file for each step ("Intake", "Treatment").
    if ((caseNamed(name) || subjectNamed(name)) && idsAcross(held)) return false;
    if (mostOf(back.length, held.length, 0.5) && (caseNamed(name) || subjectNamed(name) || numberedValues(all, 0) || servedIds(all, 0))) return false;
  }
  const rows = filled.flatMap((file) => file.rows.map((row) => [fileCaseName(file.name), ...row]));
  const roles = guessCsvRoles(["case_id", ...names], rows.slice(0, 1000)), step = names.indexOf(roles.activityColumn ?? "");
  if (step < 0 || roles.timestampColumn === undefined) return false;
  const told = filled.map((file) => values(file, step)).filter((cells) => cells.length > 0), count = new Map<string, number>();
  for (const cells of told) for (const cell of new Set(cells)) count.set(cell, (count.get(cell) ?? 0) + 1);
  const shared = told.filter((cells) => mostOf(cells.filter((cell) => count.get(cell)! > 1).length, cells.length, 0.5)).length;
  // Written latest first or not: the first and the last row are each looked at.
  const all = told.flat(), often = (step: string) => all.filter((cell) => cell === step).length / all.length;
  // Beyond what a machine that logs six kinds of message would begin its days with by chance.
  const alike = (which: (cells: string[]) => string, share: number) => {
    const ends = new Map<string, number>();
    for (const cells of told) ends.set(which(cells), (ends.get(which(cells)) ?? 0) + 1);
    return [...ends].some(([step, count]) => { const by = often(step); return count >= Math.max(2, told.length * share) && count >= told.length * by + 2.5 * Math.sqrt(told.length * by * (1 - by)); });
  };
  const first = (cells: string[]) => cells[0], last = (cells: string[]) => cells[cells.length - 1];
  // A file a day or a month is a part of one log, unless every one runs from the same first step to the same last.
  const periods = filled.every((file) => PERIOD.test(fileCaseName(file.name)));
  return mostOf(shared, told.length, 0.8) && (periods ? alike(first, 0.9) && alike(last, 0.9) : alike(first, 0.6) || alike(last, 0.6));
}

/** Round LM-C120: whether each of these lists (a sheet's or a file's cells of one column) holds many ids once, most of which come back in others. */
export function idsAcross(lists: readonly (readonly string[])[]): boolean {
  const count = new Map<string, number>();
  let cells = 0, own = 0;
  for (const list of lists) { const ids = new Set(list); cells += list.length; own += ids.size; for (const id of ids) count.set(id, (count.get(id) ?? 0) + 1); }
  const back = [...count.values()].filter((times) => times > 1).length;
  return lists.length > 1 && own >= cells * 0.95 && count.size >= Math.max(5, lists.length * 2) && back >= count.size * 0.6;
}

/** The column's name: "File", or another where the table has one. */
export const fileColumnName = (names: readonly string[], what = "File"): string => [what, `${what} name`, `Case ${what.toLowerCase()}`].find((name) => !names.some((other) => other.trim().toLowerCase() === name.toLowerCase())) ?? `${what} (case)`;

const read = new WeakMap<File, string>();
/** Remembers that `column` of the table holds the file each row is from, and that a file is a case. */
export function markFileCases(file: File, column: string): File { read.set(file, column); return file; }
export function keepFileCases(from: File, to: File): void { const column = read.get(from); if (column !== undefined) read.set(to, column); }
/** The column with each row's file, where each file is a case. */
export const fileCaseColumn = (file: File | null | undefined): string | undefined => file ? read.get(file) : undefined;

/** Round LM-C120: names without what all of them begin and end with: "2025 received export", "2025 packed export" are "received" and "packed". */
export function ownParts(names: readonly string[]): string[] {
  const words = names.map((name) => fileCaseName(name).split(/[\s_.-]+/).filter(Boolean)), fewest = Math.min(...words.map((own) => own.length));
  let from = 0, to = 0;
  while (from < fewest - 1 && words.every((own) => own[from] === words[0][from])) from++;
  while (to < fewest - 1 - from && words.every((own) => own[own.length - 1 - to] === words[0][words[0].length - 1 - to])) to++;
  return words.map((own) => { const said = own.slice(from, own.length - to).join(" "); return said.charAt(0).toUpperCase() + said.slice(1); });
}

const quoted = (value: string, delimiter: string) => value.includes(delimiter) || /["\r\n]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value;

/** The largest tables read for this: a file a case is a small one. */
const LARGEST = 16 << 20;
/** The rows of each file that tell, and the text they are looked for in first. */
const TOLD_BY = 499, HEAD_BYTES = 1 << 18;

/**
 * The tables, all with the same header, each with its file's name before every row, where each file is a case; null
 * where it is not. `named` are the names to give them. `columnFor` names the column otherwise (null: none).
 */
export async function tablesByFile(tables: readonly File[], named: readonly string[],
  columnFor: (names: readonly string[], files: { name: string; rows: string[][] }[]) => string | null = (names, files) => files.length >= FEWEST && eachFileACase(names, files) ? fileColumnName(names) : null): Promise<{ files: File[]; column: string } | null> {
  if (tables.length < 2 || tables.some((table) => table.size > LARGEST)) return null;
  // Round OO: told by the first rows of each, before all of them are read: the months of a large log are no such files.
  const heads: Array<{ names: string[]; rows: string[][] }> = [];
  for (const table of tables) {
    const headed = await headedTable(table), text = await headed.slice(0, HEAD_BYTES).text(), records = csvRecords(text, headed.size > HEAD_BYTES, TOLD_BY + 1);
    // Long rows: all of it is read, as below.
    if (records.length <= TOLD_BY && headed.size > HEAD_BYTES) { heads.length = 0; break; }
    if (!records.length) return null;
    const delimiter = delimiterForHeader(table.name, csvHeaderLine(text), records.slice(1, 21)) ?? ",";
    heads.push({ names: csvHeaderNames(records[0], delimiter), rows: records.slice(1).map((record) => [...csvHeaderNames(record, delimiter)]) });
  }
  if (heads.length && (heads.some(({ names }) => names.join("\u0001") !== heads[0].names.join("\u0001")) || columnFor(heads[0].names, heads.map(({ rows }, at) => ({ name: named[at], rows }))) === null)) return null;
  const read: Array<{ records: string[]; delimiter: string; names: string[] }> = [];
  for (const table of tables) {
    const text = await (await headedTable(table)).text(), header = csvHeaderLine(text), delimiter = header ? delimiterForHeader(table.name, header, csvDataRows(text, false, 20)) ?? "," : ",";
    const records = csvRecords(text, false, Number.POSITIVE_INFINITY);
    if (!records.length) return null;
    read.push({ records, delimiter, names: csvHeaderNames(records[0], delimiter) });
  }
  const names = read[0].names;
  if (read.some((table) => table.names.join("\u0001") !== names.join("\u0001"))) return null;
  const column = columnFor(names, read.map((table, at) => ({ name: named[at], rows: table.records.slice(1, TOLD_BY + 1).map((record) => [...csvHeaderNames(record, table.delimiter)]) })));
  if (column === null) return null;
  return { column, files: read.map(({ records, delimiter }, at) => new File([records.map((record, row) => `${quoted(row ? fileCaseName(named[at]) : column, delimiter)}${delimiter}${record}`).join("\n"), "\n"], tables[at].name, { type: tables[at].type })) };
}

/** What is said of a table read so, or null. */
export function fileCasesText(file: File | null | undefined): string | null {
  const column = fileCaseColumn(file), what = column && /sheet/i.test(column) ? "sheet" : "file";
  return column === undefined ? null : `No column says which case a row belongs to, and the ${what}s hold the same steps, so each ${what} is read as one case, named in the column “${column}”.`;
}
