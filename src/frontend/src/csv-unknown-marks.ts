// Round LM-C100: cells that say their value is not known.
//
// Data sets of universities write "?" where nothing is known (UCI's log of incidents, one of the most used in process
// mining, has it in ten columns), and databases' exports "\N" or "(null)". Read as they stand, "?" was the busiest
// person of the log and a value to compare cases by. Such cells are emptied; "NULL", "NaN" and "N/A" the server knows.
//
// Round LM-C132: so do dates that programs fill in where there is none. A job that still runs "ended" on 0001-01-01 in what
// Go and .NET write, MySQL has 0000-00-00 and SAP and warehouses 9999-12-31: the log then began two thousand years ago.
import { csvDataRows, csvHeaderLine, csvHeaderNames, csvRecords, delimiterForHeader } from "./app-logic";
import { fileRewrittenInPieces } from "./csv-date-time";

const MARKS = ["?", "\\n", "(null)", "[null]", "<null>"];
/** Round LM-C148: people and reports write a dash where there is nothing to say; "-" was who most of the steps were done by, and a value of every column. */
const DASHES = ["-", "--", "---", "–", "—"];
const isMark = (value: string) => MARKS.includes(value.trim().toLowerCase()) || DASHES.includes(value.trim());
/** Whether a dash is a sign in one of the columns ("+" and "-" of a test, a credit and a debit). */
const signs = (rows: readonly (readonly string[])[], mark: string) => Array.from({ length: Math.max(0, ...rows.map((row) => row.length)) }, (_, at) => new Set(rows.map((row) => (row[at] ?? "").trim())))
  .some((values) => values.has(mark) && [...values].some((value) => value && value !== mark) && [...values].every((value) => /^[^\p{L}\p{N}]?$/u.test(value) || value === mark));

/** The mark a table writes for a value not known, where at least a row in twenty has one; null for none. */
export function unknownMark(rows: readonly (readonly string[])[]): string | null {
  const counts = new Map<string, number>();
  for (const row of rows) for (const mark of new Set(row.map((value) => value.trim()).filter(isMark))) counts.set(mark, (counts.get(mark) ?? 0) + 1);
  const [mark, count] = [...counts].sort((a, b) => b[1] - a[1])[0] ?? [null, 0];
  return count >= Math.max(2, rows.length * 0.05) && !(mark !== null && DASHES.includes(mark) && signs(rows, mark)) ? mark : null;
}

const CLOCK = "(?:[T ](?:00:00|12:00(?::00)? ?AM|23:59)(?::(?:00|59)(?:[.,]\\d+)?)?(?: ?(?:Z|UTC|GMT|[+-]\\d\\d:?\\d\\d))?)";
// "01.01.0001" without a time of day may as well be a position of a bill of quantities.
const DATE = "(?:000[01]-0[01]-0[01]|9999-12-31|31[./]12[./]9999|12/31/9999)", FIRST_DAY = "0?1[./]0?1[./]000[01]";
const NO_DATE = new RegExp(`^(?:${DATE}${CLOCK}?|${FIRST_DAY}${CLOCK})$`), HAS_NO_DATE = new RegExp(`${DATE}|${FIRST_DAY}`);
/** "0001-01-01T00:00:00Z", "0000-00-00", "9999-12-31 23:59:59": a date that says there is none. */
export const saysNoDate = (value: string): boolean => NO_DATE.test(value.trim());

interface Unknown { mark: string | null; date: string | null }
const read = new WeakMap<File, Unknown>();
export function keepUnknownMarks(from: File, to: File): void { const found = read.get(from); if (found) read.set(to, found); }

/** The table with those cells empty, or null for one without them. */
export async function fileWithoutUnknownMarks(file: File, sample: string, truncated: boolean): Promise<File | null> {
  const header = csvHeaderLine(sample);
  const lower = sample.toLowerCase(), dashed = /(?:^|[,;\t|"])[ \t]*[-–—]{1,3}[ \t]*(?:$|[,;\t|"])/m.test(sample), dated = HAS_NO_DATE.test(sample);
  if (!header || !dated && !dashed && !MARKS.some((mark) => lower.includes(mark))) return null;
  const rows = csvDataRows(sample, truncated, 400), delimiter = delimiterForHeader(file.name, header, rows) ?? ",";
  const mark = unknownMark(rows.map((row) => csvHeaderNames(row, delimiter)));
  // A date is looked for in the whole sample, as one job in hundreds may still run.
  const date = dated ? csvDataRows(sample, truncated, Number.POSITIVE_INFINITY).filter((row) => HAS_NO_DATE.test(row)).flatMap((row) => csvHeaderNames(row, delimiter)).find(saysNoDate)?.trim() ?? null : null;
  if (!mark && !date) return null;
  const isNone = (value: string) => mark !== null && value.trim() === mark || date !== null && saysNoDate(value);
  const cell = (value: string) => value.includes(delimiter) || /["\r\n]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value;
  const written = await fileRewrittenInPieces(file, (text) => csvRecords(text, false, Number.POSITIVE_INFINITY).map((record, index) => {
    if (!index || !(mark && record.includes(mark)) && !(date && HAS_NO_DATE.test(record))) return record;
    const values = csvHeaderNames(record, delimiter);
    return values.some(isNone) ? values.map((value) => isNone(value) ? "" : cell(value)).join(delimiter) : record;
  }).join("\n") + "\n");
  read.set(written, { mark, date });
  return written;
}

/** What is said of a table read so, or null. */
export function unknownMarksText(file: File | null | undefined): string | null {
  const found = file && read.get(file);
  if (!found) return null;
  const said = [found.mark, found.date].filter(Boolean).map((value) => `“${value}”`);
  return found.date && !found.mark ? `${said[0]} stands for a date there is not yet in this file, so those cells are read as empty.`
    : `${said.join(" and ")} ${said.length > 1 ? "stand" : "stands"} for a value that is not known in this file, so those cells are read as empty.`;
}
