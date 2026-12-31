// Round LM-C5: report exports (ticket systems, ERP reports, Excel sheets
// saved as CSV) often start with a title, a "generated on" line or a blank
// row of delimiters before the header. The first of those lines was taken
// for the header, so the column picker offered "Ticket export" and three
// unnamed columns and the log could not open. The lines above the header are
// found here and left out before the log is opened.
import {csvHeaderNames, csvRecords} from "./app-logic";
import {namesPeriods} from "./csv-across";
import {looksLikeDate} from "./csv-column-guess";

const DELIMITERS = [",", ";", "\t", "|"] as const;
const NUMBER_LIKE = /^[+-]?[\d.,\s]+%?$/;
const filled = (row: readonly string[]) => row.filter(cell => cell.trim() !== "").length;

/**
 * Round LM-C88: whether a first row of a few cells ("Report", "Fallbewegungen", or "As of", "01.10.2025") stands over
 * a row that names every column, rather than being a header that leaves most of its columns without a name.
 */
function titleCells(records: readonly string[], first: readonly string[], delimiter: string): boolean {
  // Cells side by side at the left; group titles (LM-C6) stand apart, each over its own columns.
  if (filled(first) * 2 > first.length || first.slice(0, filled(first)).some(cell => cell.trim() === "")) return false;
  for (const record of records.slice(1, 21)) {
    const row = csvHeaderNames(record, delimiter);
    if (filled(row) * 2 <= first.length) continue;
    return row.length === first.length && filled(row) >= row.length * 0.8 && row.every(cell => !NUMBER_LIKE.test(cell) && !looksLikeDate(cell)) && new Set(row).size === row.length;
  }
  return false;
}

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
    if (filled(first) < 2 || titleCells(records, first, delimiter)) continue;
    const below = records.slice(1, 21).map(record => csvHeaderNames(record, delimiter).length);
    if (below.filter(length => length === first.length).length >= below.length * 0.8) return {count: 0, delimiter};
  }
  // Round LM-C90: under each delimiter, the one that shows the most columns: the commas of "4.902,96 €" made two of every
  // row of a semicolon table, its header line none.
  let best = {count: 0, delimiter: ",", width: 0};
  for (const delimiter of DELIMITERS) {
    const cells = records.slice(0, 41).map(record => csvHeaderNames(record, delimiter));
    for (let i = 1; i <= Math.min(20, cells.length - 2); i += 1) {
      const header = cells[i], width = filled(header);
      if (width < 2 || width < header.length * 0.8) continue;
      if (cells.slice(0, i).some(row => filled(row) * 2 > width)) break;
      const data = cells.slice(i + 1, i + 21), board = namesPeriods(header);
      const shaped = data.filter(row => row.length === header.length && (filled(row) * 2 >= width || board && filled(row) > 1)).length;
      if (shaped >= Math.max(1, data.length * 0.8)) { if (width > best.width) best = {count: i, delimiter, width}; break; }
      // Two cells of a title ("Stand:", "30.06.2025") are no header; the names may stand below them.
      if (width > 2) break;
    }
  }
  return {count: best.count, delimiter: best.delimiter};
}

// Round LM-C6: sheets saved as CSV often carry two header rows, group titles
// written once over merged cells ("Case", "", "Event", "", "") above the
// field names ("ID", "Costs", "Activity", "Date", "Resource"). The group row
// was read as the header, so the picker offered "Case", "Event" and unnamed
// columns, and the names row became the first event.
export interface CsvGroupHeader {
  delimiter: string;
  /** The group titles, in order. */
  groups: string[];
  /** The column names, a repeated one led by its group ("Planned Start", "Actual Start"). */
  names: string[];
  /** The names that now carry their group. */
  renamed: string[];
}

/** Round LM-C308: "Start" and "End" say nothing without the group they stand under ("Repair"), though no other has them. */
const BARE_EDGE = /^(?:start|begin|end|finish|from|to|until|beginn|ende|von|bis|debut|fin|du|au|inicio|fim|termino|de|ate|desde|hasta|inizio|fine|dal|al|van|tot|einde|od|do|poczatek|koniec)$/i;

/**
 * The header of records that start (at `at`) with a row of group titles over
 * a row of names: the title row fills at most half of its fields, the names
 * row fills every field with text that is neither a number nor a date, and
 * the rows below have its shape. Null otherwise.
 */
export function csvGroupHeader(records: readonly string[], at = 0): CsvGroupHeader | null {
  if (records.length < at + 3) return null;
  for (const delimiter of DELIMITERS) {
    const top = csvHeaderNames(records[at], delimiter), row = csvHeaderNames(records[at + 1], delimiter);
    if (row.length < 2 || top.length !== row.length) continue;
    const titled = filled(top);
    // Round LM-C82: a title over both rows ("Order" beside "Received" over "Date" and "By") has nothing below it; the
    // names under the others come again under each, which no row of data does.
    const again = row.filter((name, i) => name.trim() !== "" && row.findIndex(other => other.trim().toLowerCase() === name.trim().toLowerCase()) !== i).length;
    const both = again > 0 && titled < top.length && row.every((name, i) => name.trim() !== "" || top[i].trim() !== "") && top.every(title => !NUMBER_LIKE.test(title) && !looksLikeDate(title));
    if (titled < 1 || titled * 2 > top.length && !both) continue;
    const names = row.map((name, i) => name.trim() || (both ? top[i].trim() : ""));
    if (names.some(name => name === "" || NUMBER_LIKE.test(name) || looksLikeDate(name))) continue;
    if (top.some((title, i) => title.trim() !== "" && title.trim() === row[i].trim())) continue;
    const data = records.slice(at + 2, at + 22).map(record => csvHeaderNames(record, delimiter));
    if (data.filter(cells => cells.length === row.length).length < Math.max(1, data.length * 0.8)) continue;
    // A title spans the columns to its right up to the next one (a merged cell).
    let group = "";
    const spans = top.map(title => (group = title.trim() || group));
    const count = new Map<string, number>();
    for (const name of names) count.set(name.toLowerCase(), (count.get(name.toLowerCase()) ?? 0) + 1);
    const renamed: string[] = [];
    const repeats = names.some((name, i) => (count.get(name.toLowerCase()) ?? 0) > 1 && spans[i]);
    const merged = names.map((name, i) => {
      if (((count.get(name.toLowerCase()) ?? 0) < 2 && !(repeats && BARE_EDGE.test(name.normalize("NFD").replace(/[\u0300-\u036f]/g, "")))) || !spans[i]) return name;
      renamed.push(`${spans[i]} ${name}`);
      return `${spans[i]} ${name}`;
    });
    return {delimiter, groups: top.filter((_, i) => row[i].trim() !== "").map(title => title.trim()).filter(title => title !== ""), names: merged, renamed};
  }
  return null;
}

/**
 * Round LM-C332: a sheet with a title, and under it a header over two rows of which neither names (nearly) every column: "Site", "Country",
 * "Contract" and "Comments" over an empty cell or "Planned" and "Actual". No row looked like the header, so the title named the first
 * column and the others were "Column 2" to "Column 19".
 */
function belowTitle(records: readonly string[]): {count: number; grouped: CsvGroupHeader} | null {
  for (let i = 1; i <= Math.min(10, records.length - 3); i += 1) {
    const grouped = csvGroupHeader(records, i);
    if (!grouped) continue;
    const above = records.slice(0, i).every(record => filled(csvHeaderNames(record, grouped.delimiter)) <= Math.max(2, grouped.names.length / 4));
    return above && grouped.groups.length > 1 && grouped.renamed.length > 1 ? {count: i, grouped} : null;
  }
  return null;
}

/**
 * Round LM-C308: how many records stand above the header, and the header where it is two rows made one. A title over both ("Orders of
 * work 2025") hid the group row: it counted as one more line above the names, and "Quote", "Approval" and "Handover" over a "Date"
 * each left four columns called "Date", "Date (2)" … that nobody could tell apart. Two titles at least, over names that come again.
 */
function headerOf(records: readonly string[]): {count: number; grouped: CsvGroupHeader | null} {
  const {count} = csvPreambleRecords(records), grouped = csvGroupHeader(records, count);
  if (grouped) return {count, grouped};
  if (!count) return belowTitle(records) ?? {count, grouped};
  const above = csvGroupHeader(records, count - 1);
  return above && above.groups.length > 1 && above.renamed.length > 1 && !above.groups.some(title => NUMBER_LIKE.test(title) || looksLikeDate(title)) ? {count: count - 1, grouped: above} : {count, grouped: null};
}

const csvField = (value: string, delimiter: string) =>
  value.includes(delimiter) || /["\r\n]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value;

/**
 * Round LM-C88: a sheet's rows from its header on, the titles above it left out and two header rows made one, or null
 * where its first row is the header. Sheets that are put together ("Movements" beside "Patients") each need theirs.
 */
export function rowsUnderHeader(rows: readonly string[][]): string[][] | null {
  const width = rows.slice(0, 44).reduce((most, row) => Math.max(most, row.length), 0);
  const records = rows.slice(0, 44).map(row => Array.from({length: width}, (_, i) => csvField(row[i] ?? "", ",")).join(","));
  const {count, grouped} = headerOf(records);
  if (grouped) return [grouped.names, ...rows.slice(count + 2)];
  // "From", "2023" of a cover sheet names no columns.
  return count && (namesPeriods(rows[count]) || !rows[count].some(cell => NUMBER_LIKE.test(cell) || looksLikeDate(cell))) ? rows.slice(count) : null;
}

/**
 * Round LM-C108: the bytes of a byte order mark the file starts with. Text read from a file comes without it, so all that
 * was cut off a file was cut three bytes too early: a report with a title over its header, saved with the mark as Excel and
 * many web applications do, did not open. The sample is the file's first bytes read as text; a letter cut off at its end
 * reads as a mark of three bytes, never less than it had.
 */
const SAMPLE_BYTES = 1 << 16;
const markBytes = (file: File, sample: string): number => Math.min(file.size, SAMPLE_BYTES) > new TextEncoder().encode(sample).length ? 3 : 0;

/**
 * The lines above a CSV file's header, and the file without them (a slice of
 * the same bytes; the file is UTF-8 as opened), or null when its first line is
 * the header. Round LM-C6: a row of group titles over the names is left out as
 * well (`groups`), and a name it repeats is led by its group.
 */
export function withoutPreamble(file: File, sample: string, truncated: boolean): {file: File; skipped: string[]; groups?: string[]; renamed?: string[]} | null {
  const records = csvRecords(sample, truncated, 44);
  const {count, grouped} = headerOf(records);
  if (!count && !grouped) return null;
  // Where a record ends in the sample: past each earlier record (blank lines between them included).
  const ends: number[] = [];
  let at = 0;
  for (let i = 0; i <= count + 1 && i < records.length; i += 1) {
    const start = sample.indexOf(records[i], at);
    if (start < 0) return null;
    at = start + records[i].length;
    ends.push(at);
  }
  const skipped = records.slice(0, count).map(record => record.replace(/^\uFEFF/, "")).filter(record => /[^\s,;|]/.test(record));
  const options = {type: file.type || "text/csv", lastModified: file.lastModified};
  if (grouped) {
    // The group row and the names row give way to one header line; the rows follow from the next line break on.
    const bytes = new TextEncoder().encode(sample.slice(0, ends[count + 1])).length + markBytes(file, sample);
    const header = grouped.names.map(name => csvField(name, grouped.delimiter)).join(grouped.delimiter);
    return {file: new File([header, file.slice(bytes)], file.name, options), skipped, groups: grouped.groups, renamed: grouped.renamed};
  }
  const start = sample.indexOf(records[count], ends[count - 1]);
  if (start < 0) return null;
  const bytes = new TextEncoder().encode(sample.slice(0, start)).length + markBytes(file, sample);
  return {file: new File([file.slice(bytes)], file.name, options), skipped};
}
