// Round LM-C83: names and cells with blanks around them.
//
// "patient, action, DateTime", as people and small scripts write a table, and "Case ID " with a blank typed after it
// did not open: the server reads its columns without the blanks, so the column picked was "not found". Cells in quotes
// after a blank (`, "Smith, Anna"`) came apart at the comma inside, and texts a database fills up to their width
// ("SHIPPED   ") stood in filters and reports with their blanks. Such a file is written without them, and without the
// ",," a spreadsheet leaves at the end of each line of a table it took for one column.
import { csvRecords, delimiterForHeader } from "./app-logic";
import { nextTurn } from "./slices";

/** Records looked at. */
const SAMPLE = 200;

/**
 * The text's whole records with the blanks around their cells left out, and where the rest begins (a record that goes on
 * after the text; with `last`, none). A quote opens a cell also after blanks.
 */
export function withoutPadding(text: string, delimiter: string, last = true, commas = false): { text: string; end: number } {
  const blank = (c: number) => c === 32 || c === 160 || c === 9 && delimiter !== "\t";
  const separator = delimiter.charCodeAt(0), out: string[] = [];
  let at = 0, copied = 0, end = 0, whole = 0;
  while (at <= text.length) {
    // One cell from here.
    const from = at;
    while (at < text.length && blank(text.charCodeAt(at))) at++;
    const start = at, quoted = text[at] === '"';
    if (quoted) for (at++; at < text.length; at++) if (text[at] === '"') { if (text[at + 1] === '"') at++; else { at++; break; } }
    let code = text.charCodeAt(at);
    while (at < text.length && code !== separator && code !== 10 && code !== 13) code = text.charCodeAt(++at);
    let stop = at;
    while (stop > start && blank(text.charCodeAt(stop - 1))) stop--;
    if (commas && (at >= text.length || code !== separator)) while (stop > start && text[stop - 1] === ",") stop--;
    // A workbook's cell with a blank at its end is written in quotes.
    let first = start + 1, final = stop - 1;
    if (quoted && final > first && text[final] === '"') { while (first < final && blank(text.charCodeAt(first))) first++; while (final > first && blank(text.charCodeAt(final - 1))) final--; }
    if (quoted && text[stop - 1] === '"' && stop - 1 > start && (first > start + 1 || final < stop - 1)) { out.push(text.slice(copied, from), `"${text.slice(first, final)}"`); copied = at; }
    else if (start > from || stop < at) { out.push(text.slice(copied, from), text.slice(start, stop)); copied = at; }
    if (at >= text.length) { if (last) { end = text.length; whole = out.length; } break; }
    at++;
    if (code !== separator) { if (code === 13 && text.charCodeAt(at) === 10) at++; out.push(text.slice(copied, at)); copied = at; end = at; whole = out.length; }
  }
  if (last) out.push(text.slice(copied)); else out.length = whole;
  return { text: out.join(""), end };
}

const PADDED = /^[ \u00a0]+\S|\S[ \u00a0]+$/;
const padded = (cell: string) => { const text = cell.trim(); return text !== "" && (text !== cell || text.length > 2 && text[0] === '"' && PADDED.test(text.slice(1, -1))); };

/** What of a table to write anew: its first records (the names), all of it, or nothing. */
export function paddedCells(name: string, sample: string, truncated: boolean): { delimiter: string; all: boolean; names: string; commas: boolean } | null {
  const records = csvRecords(sample, truncated, SAMPLE);
  if (!records.length) return null;
  // The ",," at each line's end say nothing about what separates the cells.
  const ends = records.length > 2 && records.every((record) => /,$/.test(record)), [first, ...next] = records.slice(0, 20).map((record) => ends ? record.replace(/,+$/, "") : record);
  const delimiter = delimiterForHeader(name, first, next) ?? ",";
  if (!sample.includes(delimiter)) return null;
  // Split without regard to quotes after a blank: it is these that are looked for.
  const cells = records.map((record) => cellsOf(record, delimiter)), width = Math.max(...cells.map((row) => row.length));
  const commas = delimiter !== "," && ends;
  // Titles can stand above the names.
  const header = Math.max(0, cells.findIndex((row) => row.length > 1 && row.length >= width * 0.5));
  let all = commas;
  // Round ON: what stands beyond the names is the rest of a text with a separator in it ("within tolerance; released").
  for (let column = 0; column < cells[header].length && !all; column++) {
    let filled = 0, blanks = 0, quotes = 0;
    for (const row of cells.slice(1)) { const cell = row[column] ?? ""; if (!cell.trim()) continue; filled++; if (padded(cell)) blanks++; if (/^\s+"/.test(cell)) quotes++; }
    all = blanks > 0 && blanks >= 0.5 * filled || quotes > 0;
  }
  return all || cells[header].some(padded) ? { delimiter, all, names: records[header], commas } : null;
}

/** A record's cells as they stand, a quoted one with its quotes. */
function cellsOf(record: string, delimiter: string): string[] {
  const cells: string[] = [];
  let start = 0, quoted = false;
  for (let i = 0; i < record.length; i++) {
    if (quoted && record[i] === '"' && record[i + 1] === '"') i += 1;
    else if (record[i] === '"' && (quoted || i === start)) quoted = !quoted;
    else if (record[i] === delimiter && !quoted) { cells.push(record.slice(start, i)); start = i + 1; }
  }
  cells.push(record.slice(start));
  return cells;
}

/** The table (UTF-8) without the blanks around its names, and around its cells where they have any; null where it has none. */
export async function fileWithoutPadding(file: File, signal?: AbortSignal): Promise<File | null> {
  const head = await file.slice(0, 1 << 16).text(), found = paddedCells(file.name, head, file.size > 1 << 16);
  if (!found) return null;
  const options = { type: file.type || "text/csv", lastModified: file.lastModified };
  if (!found.all && file.size > 1 << 16) {
    // Only the names have blanks: the rows stay as they are.
    const at = head.indexOf(found.names), marked = new Uint8Array(await file.slice(0, 3).arrayBuffer()), mark = marked[0] === 0xef && marked[1] === 0xbb ? 3 : 0;
    const first = head.slice(0, at + found.names.length), bytes = new TextEncoder().encode(first).length + mark;
    if (at >= 0) return new File([first.slice(0, at), withoutPadding(found.names, found.delimiter).text, file.slice(bytes)], file.name, options);
  }
  const parts: string[] = [], reader = file.stream().pipeThrough(new TextDecoderStream()).getReader();
  let carry = "";
  for (;;) {
    const { done, value } = await reader.read();
    signal?.throwIfAborted();
    if (done) break;
    carry += value;
    if (carry.length < 1 << 22) continue;
    const { text, end } = withoutPadding(carry, found.delimiter, false, found.commas);
    if (!end) continue;
    parts.push(text);
    carry = carry.slice(end);
    await nextTurn();
  }
  parts.push(withoutPadding(carry, found.delimiter, true, found.commas).text);
  return new File(parts, file.name, options);
}
