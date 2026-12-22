// Round LM-C100: cells that say their value is not known.
//
// Data sets of universities write "?" where nothing is known (UCI's log of incidents, one of the most used in process
// mining, has it in ten columns), and databases' exports "\N" or "(null)". Read as they stand, "?" was the busiest
// person of the log and a value to compare cases by. Such cells are emptied; "NULL", "NaN" and "N/A" the server knows.
import { csvDataRows, csvHeaderLine, csvHeaderNames, csvRecords, delimiterForHeader } from "./app-logic";
import { fileRewrittenInPieces } from "./csv-date-time";

const MARKS = ["?", "\\n", "(null)", "[null]", "<null>"];
const isMark = (value: string) => MARKS.includes(value.trim().toLowerCase());

/** The mark a table writes for a value not known, where at least a row in twenty has one; null for none. */
export function unknownMark(rows: readonly (readonly string[])[]): string | null {
  const counts = new Map<string, number>();
  for (const row of rows) for (const mark of new Set(row.map((value) => value.trim()).filter(isMark))) counts.set(mark, (counts.get(mark) ?? 0) + 1);
  const [mark, count] = [...counts].sort((a, b) => b[1] - a[1])[0] ?? [null, 0];
  return count >= Math.max(2, rows.length * 0.05) ? mark : null;
}

const read = new WeakMap<File, string>();
export function keepUnknownMarks(from: File, to: File): void { const found = read.get(from); if (found) read.set(to, found); }

/** The table with those cells empty, or null for one without them. */
export async function fileWithoutUnknownMarks(file: File, sample: string, truncated: boolean): Promise<File | null> {
  const header = csvHeaderLine(sample);
  if (!header || !MARKS.some((mark) => sample.toLowerCase().includes(mark))) return null;
  const rows = csvDataRows(sample, truncated, 400), delimiter = delimiterForHeader(file.name, header, rows) ?? ",";
  const mark = unknownMark(rows.map((row) => csvHeaderNames(row, delimiter)));
  if (!mark) return null;
  const cell = (value: string) => value.includes(delimiter) || /["\r\n]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value;
  const written = await fileRewrittenInPieces(file, (text) => csvRecords(text, false, Number.POSITIVE_INFINITY).map((record, index) => {
    if (!index || !record.includes(mark)) return record;
    const values = csvHeaderNames(record, delimiter);
    return values.some((value) => value.trim() === mark) ? values.map((value) => value.trim() === mark ? "" : cell(value)).join(delimiter) : record;
  }).join("\n") + "\n");
  read.set(written, mark);
  return written;
}

/** What is said of a table read so, or null. */
export function unknownMarksText(file: File | null | undefined): string | null {
  const mark = file && read.get(file);
  return mark ? `“${mark}” stands for a value that is not known in this file, so those cells are read as empty.` : null;
}
