// Round LM-C5: report exports (ticket systems, ERP reports, Excel sheets
// saved as CSV) often start with a title, a "generated on" line or a blank
// row of delimiters before the header. The first of those lines was taken
// for the header, so the column picker offered "Ticket export" and three
// unnamed columns and the log could not open. The lines above the header are
// found here and left out before the log is opened.
import {csvHeaderNames, csvRecords} from "./app-logic";

const DELIMITERS = [",", ";", "\t", "|"] as const;
const filled = (row: readonly string[]) => row.filter(cell => cell.trim() !== "").length;

/**
 * How many records above the header a CSV sample starts with, and the
 * delimiter that shows it: the header is the first record whose fields are
 * (nearly) all named, at least two of them, when every record above it fills
 * at most half as many fields and the records below have its shape. 0 when
 * the first record is the header (or no delimiter shows such a layout).
 */
export function csvPreambleRecords(records: readonly string[]): {count: number; delimiter: string} {
  if (records.length < 3) return {count: 0, delimiter: ","};
  // A first record that reads as a header under some delimiter (two or more named fields, the records below of its
  // shape) is the header: a quoted ";" inside a comma file must not make its first line look like a title.
  for (const delimiter of DELIMITERS) {
    const first = csvHeaderNames(records[0], delimiter);
    if (filled(first) < 2) continue;
    const below = records.slice(1, 21).map(record => csvHeaderNames(record, delimiter).length);
    if (below.filter(length => length === first.length).length >= below.length * 0.8) return {count: 0, delimiter};
  }
  for (const delimiter of DELIMITERS) {
    const cells = records.slice(0, 41).map(record => csvHeaderNames(record, delimiter));
    for (let i = 1; i <= Math.min(20, cells.length - 2); i += 1) {
      const header = cells[i], width = filled(header);
      if (width < 2 || width < header.length * 0.8) continue;
      if (cells.slice(0, i).some(row => filled(row) * 2 > width)) break;
      const data = cells.slice(i + 1, i + 21);
      const shaped = data.filter(row => row.length === header.length && filled(row) * 2 >= width).length;
      if (shaped >= Math.max(1, data.length * 0.8)) return {count: i, delimiter};
      break;
    }
  }
  return {count: 0, delimiter: ","};
}

/**
 * The lines above a CSV file's header, and the file without them (a slice of
 * the same bytes; the file is UTF-8 as opened), or null when its first line is
 * the header.
 */
export function withoutPreamble(file: File, sample: string, truncated: boolean): {file: File; skipped: string[]} | null {
  const records = csvRecords(sample, truncated, 42);
  const {count} = csvPreambleRecords(records);
  if (!count) return null;
  // Where the header record starts in the sample: past each skipped record (blank lines between them included).
  let at = 0;
  for (let i = 0; i < count; i += 1) at = sample.indexOf(records[i], at) + records[i].length;
  const start = sample.indexOf(records[count], at);
  if (start < 0) return null;
  const bytes = new TextEncoder().encode(sample.slice(0, start)).length;
  const skipped = records.slice(0, count).map(record => record.replace(/^\uFEFF/, "")).filter(record => /[^\s,;|]/.test(record));
  return {file: new File([file.slice(bytes)], file.name, {type: file.type || "text/csv", lastModified: file.lastModified}), skipped};
}
