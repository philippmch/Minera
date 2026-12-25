// Round LM-C90: steps that have started and not ended yet.
//
// A table with a start and an end for each step leaves the end empty while the
// step runs (an open ticket, the ward a patient is on), and so do rows that
// are a moment only. With the end as the timestamp such a row had no time at
// all and was left out of the log, though the table says when it happened. It
// stands at its start here, with how long it took unknown rather than zero.
import { csvHeaderNames, csvRecords } from "./app-logic";
import { CellRows } from "./csv-cells";
import { fileRewrittenInPieces, forEachPieceOf } from "./csv-date-time";

const noted = new WeakMap<File, { steps: number; start: string; end: string }>();
const cell = (value: string, delimiter: string) => value.includes(delimiter) || /["\r\n]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value;

/** Whether some of the sampled rows have a start and no end. */
export function hasOpenEnds(names: readonly string[], rows: readonly string[][], start: string | null, end: string | undefined): boolean {
  const from = start === null ? -1 : names.indexOf(start), to = end === undefined ? -1 : names.indexOf(end);
  return from >= 0 && to >= 0 && rows.some((row) => /\d/.test(row[from] ?? "") && !(row[to] ?? "").trim());
}

/**
 * The CSV text with each empty end written as its row's start and that start left out. These rows go into `open`, to
 * follow all the others: where one stay ends at the moment the next begins, the file's order may have them the other way round.
 */
export function withOpenEnds(text: string, delimiter: string, start: string, end: string, open: string[]): string {
  const header = csvHeaderNames(csvRecords(text, false, 1)[0] ?? "", delimiter), from = header.indexOf(start), to = header.indexOf(end);
  if (!header.some(Boolean)) return text;
  if (from < 0 || to < 0) throw new Error(`The file has no "${from < 0 ? start : end}" column.`);
  // Round LM-C186: only the two cells of each row are looked at, as every log with starts is gone through for them.
  const rows = new CellRows(text, delimiter, from < to ? [from, to] : [to, from]), [begunAt, overAt] = from < to ? [0, 1] : [1, 0];
  while (rows.next()) {
    const begun = (rows.cell(begunAt) ?? "").trim();
    if (!rows.index || !/\d/.test(begun) || (rows.cell(overAt) ?? "").trim()) { rows.keep(); continue; }
    const values = csvHeaderNames(rows.record, delimiter);
    while (values.length < header.length) values.push("");
    values[to] = begun;
    values[from] = "";
    open.push(values.map((value) => cell(value, delimiter)).join(delimiter));
  }
  return rows.written();
}

const TAIL = 1 << 16;
/**
 * Round LM-C186: whether any row of the file has a start and no end. The steps that still run are the last ones of a
 * table sorted by time, far below the rows the columns are guessed by: those of a ward's patients who were still there
 * were left out of the log as rows without a time. So its end is looked at first, then all of it.
 */
export async function endsOpen(file: File, delimiter: string, start: string, end: string): Promise<boolean> {
  const names = csvHeaderNames(csvRecords(await file.slice(0, TAIL).text(), false, 1)[0] ?? "", delimiter);
  const tail = file.size > 2 * TAIL ? csvRecords((await file.slice(-TAIL).text()).replace(/^[^\n]*\n/, ""), false, Infinity).map((record) => csvHeaderNames(record, delimiter)).filter((row) => row.length === names.length) : [];
  if (hasOpenEnds(names, tail, start, end)) return true;
  const from = names.indexOf(start), to = names.indexOf(end);
  if (from < 0 || to < 0) return false;
  let found = false;
  await forEachPieceOf(file, (text) => {
    const rows = new CellRows(text, delimiter, from < to ? [from, to] : [to, from]), [begunAt, overAt] = from < to ? [0, 1] : [1, 0];
    while (!found && rows.next()) found = rows.index > 0 && !(rows.cell(overAt) ?? "").trim() && /\d/.test(rows.cell(begunAt) ?? "");
    return !found;
  });
  return found;
}

/** The file with its open steps at their starts, and what is said of them kept with it. */
export async function fileWithOpenEnds(file: File, delimiter: string, start: string, end: string): Promise<File> {
  const open: string[] = [];
  const others = await fileRewrittenInPieces(file, (text) => withOpenEnds(text, delimiter, start, end, open));
  if (!open.length) return others;
  const written = new File([others, `${open.join("\n")}\n`], others.name, { type: others.type, lastModified: others.lastModified });
  noted.set(written, { steps: open.length, start, end });
  return written;
}

export function keepOpenEnds(from: File, to: File): void { const note = noted.get(from); if (note) noted.set(to, note); }

/** What is said of the opened log's open steps. */
export function openEndsText(file: File | null | undefined): string | null {
  const note = file ? noted.get(file) : undefined;
  if (!note) return null;
  return note.steps === 1
    ? `1 step has no “${note.end}”: it is in the log at its “${note.start}”, and how long it took is not known.`
    : `${note.steps.toLocaleString("en-US")} steps have no “${note.end}”: they are in the log at their “${note.start}”, and how long they took is not known.`;
}
