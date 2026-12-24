// Round LM-C132: several rows for one step.
//
// A settlement report (Amazon's, a payment provider's) has a row for each amount of a booking, an ERP's export one for each
// item a step was done for: "Order" twice in the same second, once with the price and once with the fee. Each row was an
// event, so every step seemed to loop to itself and the waits between steps were half zeros. How many rows there are is
// said, and one click reads those of a step as one event, its amounts added up and its other values listed (case-lines.ts).
import { csvHeaderNames, csvRecords } from "./app-logic";
import { gatheredLines } from "./case-lines";
import { forEachPieceOf } from "./csv-date-time";
import { keepStepsTogether } from "./csv-step-marks";
import { rowHash } from "./row-hash";

/** The log's columns by their role ("caseColumn": "order-id"), empty where it has none. */
export type StepRoles = Partial<Record<string, string>>;
export interface StepLines { again: number; rows: number; days: boolean }

/** Rows are gathered in memory; a bigger file is left as it is. */
const MOST_BYTES = 64 << 20;
/** The part of the rows that must be of a step told already: a few may be two scans in one second. */
const ENOUGH = 0.1;
const JOIN = "\u0001";

/** Where the columns that make a row one step's are, the case, step and time first, or null where one of these is missing. Two people's rows are two steps. */
function places(names: readonly string[], { caseColumn, activityColumn, timestampColumn, ...others }: StepRoles): number[] | null {
  const at = (name: string | undefined) => name ? names.indexOf(name) : -1, must = [caseColumn, activityColumn, timestampColumn].map(at);
  return must.some((index) => index < 0) ? null : [...new Set([...must, ...Object.values(others).map(at).filter((index) => index >= 0)])];
}
const keyOf = (row: readonly string[], at: readonly number[]) => at.map((index) => (row[index] ?? "").trim()).join(JOIN);

/** How many rows tell of a step an earlier row told of, at the same moment and in other words; null where that cannot be said. */
export async function stepLines(file: File, delimiter: string, roles: StepRoles): Promise<StepLines | null> {
  if (file.size > MOST_BYTES) return null;
  const steps = new Set<number>(), whole = new Set<number>();
  let rows = 0, clock = 0, known = false;
  await forEachPieceOf(file, (text) => {
    const [header, ...records] = csvRecords(text, false, Number.POSITIVE_INFINITY);
    const at = places(csvHeaderNames(header, delimiter), roles);
    known = at !== null;
    if (at) for (const record of records) {
      const row = csvHeaderNames(record, delimiter);
      rows++; steps.add(rowHash(keyOf(row, at))); whole.add(rowHash(record));
      if (/\d:\d/.test(row[at[2]] ?? "")) clock++;
    }
  });
  return known ? { again: whole.size - steps.size, rows, days: clock < rows / 2 } : null;
}

export const areStepLines = ({ again, rows }: StepLines): boolean => again > 0 && again >= rows * ENOUGH;

const COMMA = /^[-+]?(?:\d+|\d{1,3}(?:\.\d{3})+)(?:,\d+)?$/;
/** The amounts of columns written with a decimal comma as plain numbers ("1.234,50": "1234.50"), so they can be added up and listed. */
function withPlainDecimals(rows: string[][], columns: number, kept: ReadonlySet<number>): void {
  for (let at = 0; at < columns; at++) {
    if (kept.has(at) || !rows.some((row) => /,\d{1,2}$/.test((row[at] ?? "").trim())) || !rows.every((row) => !(row[at] ?? "").trim() || COMMA.test(row[at].trim()))) continue;
    for (const row of rows) if (row[at]) row[at] = row[at].trim().replace(/^\+/, "").replace(/\./g, "").replace(",", ".");
  }
}

/** The table with the rows of each step as one; `apart` is the file as picked, to go back to. */
export async function fileWithStepLinesTogether(file: File, delimiter: string, roles: StepRoles, apart: File): Promise<File> {
  const rows: string[][] = [];
  let names: string[] = [];
  await forEachPieceOf(file, (text) => {
    const [header, ...records] = csvRecords(text, false, Number.POSITIVE_INFINITY);
    names = csvHeaderNames(header, delimiter);
    for (const record of records) rows.push(csvHeaderNames(record, delimiter));
  });
  const at = places(names, roles);
  if (!at) return file;
  withPlainDecimals(rows, names.length, new Set(at));
  // A row without a time or a case is no step's: it stays a row of its own.
  const keyed = rows.map((row, index) => { while (row.length < names.length) row.push(""); return [...row.slice(0, names.length), at.slice(0, 3).every((place) => (row[place] ?? "").trim()) ? keyOf(row, at) : `${JOIN}${index}`]; });
  const gathered = gatheredLines({ name: "rows", names: [...names, JOIN], rows: keyed }, names.length, new Set(at));
  const drop = gathered.names.indexOf(JOIN), cell = (value: string) => value.includes(delimiter) || /["\r\n]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value;
  const line = (row: readonly string[]) => row.filter((_, index) => index !== drop).map(cell).join(delimiter);
  const written = new File([`${[gathered.names, ...gathered.rows].map(line).join("\n")}\n`], file.name, { type: file.type, lastModified: file.lastModified });
  const sums = gathered.names.filter((name) => name.endsWith(" (total)")).map((name) => `“${name.slice(0, -8)}”`);
  const added = sums.length > 3 ? `${sums.slice(0, 2).join(", ")} and ${sums.length - 2} more columns are` : sums.length ? `${sums.join(" and ")} ${sums.length > 1 ? "are" : "is"}` : "";
  keepStepsTogether(written, { apart, text: `The rows of one step are read as one event: ${gathered.rows.length.toLocaleString("en-US")} events from ${rows.length.toLocaleString("en-US")} rows.${added ? ` ${added} added up, other values are listed.` : " Values that differ are listed."}` });
  return written;
}
