// Round LM-C86: tables written without care for what their texts hold.
//
// Small programs and database tools write a table by putting separators between its values. A text typed by people
// ("Müller, GmbH", a note of two lines) then breaks its row: the server refused the whole file with a parser's error
// ("Expected 6 fields in line 18, saw 7"), and where the first row had a value too many, or each line ended in one more
// separator than the names, every row was read one column off. Such a table is put together again before it opens:
//   - a separator inside a text is part of it: of the places where it can have stood, the one that leaves dates under
//     the dates, numbers under the numbers and known values where they belong;
//   - a line that breaks off and the next one that completes it are one row;
//   - separators at the lines' ends beyond the names go;
//   - quotes written as \" inside a text, or ' around every value, are written as CSV has them;
//   - ^ and ~ between the values are read as the separators they are.
import { csvHeaderNames, csvRecords, CSV_HEADER_DELIMITERS, delimiterForHeader } from "./app-logic";
import { looksLikeDate } from "./csv-column-guess";
import { nextTurn } from "./slices";

/** Rows looked at to tell what each column holds. */
const PROFILED = 2000;
const NUMBER = /^[+-]?[\d.,' ]*\d%?$/;

export interface MendedNote { /** Rows with separators read as part of a text. */ rows: number; columns: string[]; delimiter: string; /** Rows put together from several lines. */ lines: number; }
const notes = new WeakMap<File, MendedNote>();
export const mendedNote = (file: File | null | undefined): MendedNote | undefined => file ? notes.get(file) : undefined;
export function keepMended(from: File, to: File): void { const note = notes.get(from); if (note) notes.set(to, note); }

/** Round LM-C87: what was mended in each of the files a log was put together from. */
export function noteMended(parts: readonly (MendedNote | undefined)[], to: File): void {
  const found = parts.filter((part): part is MendedNote => !!part);
  if (found.length) notes.set(to, { rows: found.reduce((sum, part) => sum + part.rows, 0), lines: found.reduce((sum, part) => sum + part.lines, 0), delimiter: found[0].delimiter, columns: [...new Set(found.flatMap((part) => part.columns))] });
}

const SEPARATOR_WORD: Readonly<Record<string, string>> = { ",": "comma", ";": "semicolon", "|": "vertical bar", "\t": "tab" };
const counted = (rows: number, one: string, more: string) => rows === 1 ? `One row ${one}` : `${rows.toLocaleString("en-US")} rows ${more}`;
export function mendedText({ rows, columns, delimiter, lines }: MendedNote): string {
  const where = columns.slice(0, 3).map((name) => `“${name}”`).join(", ");
  return [
    rows && `${counted(rows, "has", "have")} more values than the table has columns, from a ${SEPARATOR_WORD[delimiter] ?? "separator"} without quotes around its text: it was read as part of ${where}${columns.length > 3 ? " and other columns" : ""}.`,
    lines && `${counted(lines, "was", "were")} broken over several lines by a text without quotes, and ${lines === 1 ? "was" : "were"} put together again.`,
  ].filter(Boolean).join(" ");
}

/** A record's cells as they stand, a quoted one with its quotes. */
function rawCells(record: string, delimiter: string): string[] {
  if (!record.includes('"')) return record.split(delimiter);
  const cells: string[] = [];
  let start = 0, quoted = false;
  for (let i = 0; i < record.length; i++) {
    // Round LM-C148: a quote written twice is part of the text ("He said ""ok"", then left"); its comma was taken for one that parts two cells.
    if (quoted && record[i] === '"' && record[i + 1] === '"') i += 1;
    else if (record[i] === '"' && (quoted || i === start)) quoted = !quoted;
    else if (record[i] === delimiter && !quoted) { cells.push(record.slice(start, i)); start = i + 1; }
  }
  cells.push(record.slice(start));
  return cells;
}

interface Column { kind: "date" | "number" | "few" | "text"; values: Set<string>; length: number; }

function columnsOf(rows: readonly string[][], width: number): Column[] {
  return Array.from({ length: width }, (_, at) => {
    const values = rows.map((row) => (row[at] ?? "").trim()).filter(Boolean), distinct = new Set(values), sample = values.slice(0, 200);
    const most = (test: (value: string) => boolean) => sample.length > 0 && sample.filter(test).length >= sample.length * 0.9;
    return {
      kind: most(looksLikeDate) ? "date" : most((value) => NUMBER.test(value)) ? "number" : values.length >= 10 && distinct.size <= Math.min(200, values.length * 0.3) ? "few" : "text",
      values: distinct, length: values.reduce((sum, value) => sum + value.length, 0) / Math.max(1, values.length),
    };
  });
}

/** How well a value fits a column; `joined`: one put together from several cells. */
function fit(value: string, column: Column, joined: boolean): number {
  if (!value) return 0;
  if (column.kind === "date") return looksLikeDate(value) ? 1 : -3;
  if (column.kind === "number") return NUMBER.test(value) ? 1 : -3;
  if (column.values.has(value)) return column.kind === "few" ? 2 : 1;
  if (column.kind === "few") return -1;
  // Dates and numbers are not among the texts of a column of words.
  return !joined && (NUMBER.test(value) || looksLikeDate(value)) ? -1 : 0;
}

/** Where in a row with `extra` cells too many they belong together: the first of the cells to join. */
function joinAt(cells: readonly string[], extra: number, columns: readonly Column[], delimiter: string): number {
  // Round ON: a cell stands under its own column before the joined ones and `extra` further on after them, wherever they
  // are, so each is looked at twice and not once for every place (14 columns: 4 s for 167,000 rows).
  const width = columns.length, trimmed = cells.map((cell) => cell.trim());
  let after = 0, before = 0, best = 0, most = -Infinity;
  const behind = columns.map((column, at) => at === 0 ? 0 : fit(trimmed[at + extra], column, false));
  for (const score of behind) after += score;
  for (let at = 0; at < width; at++) {
    after -= behind[at];
    let score = before + after + fit(cells.slice(at, at + extra + 1).join(delimiter).trim(), columns[at], true);
    // "Smith, Anna": a blank after the separator is a sentence's; "call,1,open" has none.
    for (let next = at + 1; next <= at + extra; next++) if (/^\s/.test(cells[next])) score += 1.5;
    score += columns[at].length / 1000;
    if (score > most) { most = score; best = at; }
    if (at < width - 1) before += fit(trimmed[at], columns[at], false);
  }
  return best;
}

/** A text as a CSV cell: in quotes, those it came in left out. */
const quotedCell = (text: string) => {
  const own = /^\s*"([^]*)"\s*$/.exec(text)?.[1];
  return `"${(own ?? text).replace(/""/g, own === undefined ? '""' : '"').replace(/"/g, '""')}"`;
};

/** ^ or ~ between the values of a table that has none of the usual separators in its first lines. */
function oddSeparator(lines: readonly string[]): string | null {
  if (lines.length < 3 || CSV_HEADER_DELIMITERS.some((usual) => lines[0].includes(usual))) return null;
  return ["^", "~", "\u0001", "\u001f"].find((mark) => { const count = lines[0].split(mark).length; return count >= 3 && lines.slice(0, 20).every((line) => line.split(mark).length === count); }) ?? null;
}

/** Whether every value of the first lines stands in single quotes. */
const singleQuoted = (lines: readonly string[]) => lines.length >= 3 && lines.slice(0, 20).every((line) => /^\s*'.*'\s*$/.test(line) && /'\s*[,;\t|]\s*'/.test(line));
const SINGLE = /'((?:[^'\n]|''|'(?![,;\t|\r\n]|$))*)'(?=[,;\t|\r\n]|$)/gm;

/** A \" inside a quoted cell, other than a folder's name ending in "\". */
const ESCAPED_QUOTE = /(?:^|[,;\t|])"[^"\n]*\\"(?![,;\t|\r\n]|$)/m;

/** `odd`: the unusual separator; `single`: ' around every value; `escaped`: \" for a quote. All unset where only rows are broken. */
export interface TableFaults { odd: string | null; single: boolean; escaped: boolean; }

/** What the start of a table shows to be mended; null when it is well written. */
export function tableFaults(name: string, sample: string, truncated: boolean): TableFaults | null {
  const lines = sample.replace(/^\uFEFF/, "").split(/\r?\n/).filter((line) => line.trim()).slice(0, 21);
  if (truncated && lines.length > 1 && lines.length < 21) lines.pop();
  const odd = oddSeparator(lines), single = !odd && singleQuoted(lines), escaped = !odd && !single && ESCAPED_QUOTE.test(sample);
  if (odd || single || escaped) return { odd, single, escaped };
  const [header, ...rows] = csvRecords(sample, truncated, 1000);
  if (header === undefined || rows.length < 3) return null;
  const delimiter = delimiterForHeader(name, header, rows.slice(0, 20)) ?? ",", width = csvHeaderNames(header, delimiter).length;
  if (width < 3) return null;
  const cells = rows.map((row) => rawCells(row, delimiter)), over = cells.filter((row) => row.length > width);
  const ends = over.filter((row) => row.slice(width).every((cell) => !cell.trim())).length;
  const whole = cells.filter((row) => row.length === width).length + ends;
  const broken = cells.some((row, at) => {
    if (row.length === width) return at + 2 < cells.length && cells[at + 1].length === 1 && cells[at + 2].length <= width;
    let held = row.length;
    for (let next = at + 1; next < cells.length && held < width && cells[next].length < width; next++) held += cells[next].length - 1;
    return row.length < width && held === width;
  });
  return (over.length > 0 || broken) && whole >= rows.length * 0.3 ? { odd, single, escaped } : null;
}

/** The table with its rows put together again; null where there is nothing to mend, or where most rows would need it. */
export async function mendedTable(file: File, faults?: TableFaults, signal?: AbortSignal): Promise<File | null> {
  let text = await file.text();
  if (faults?.odd) text = text.replaceAll("\t", " ").replaceAll(faults.odd, "\t");
  if (faults?.single) text = text.replace(SINGLE, (_, value: string) => `"${value.replace(/''/g, "'").replace(/"/g, '""')}"`);
  if (faults?.escaped) text = text.replace(/\\"/g, '""');
  const written = !!(faults?.odd || faults?.single || faults?.escaped);
  const records = csvRecords(text, false, Infinity), delimiter = delimiterForHeader(file.name, records[0] ?? "", records.slice(1, 21)) ?? ",";
  const names = csvHeaderNames(records[0] ?? "", delimiter), width = names.length, joined = new Map<number, number>();
  let rows = 0, lines = 0, ends = 0, mended = records;
  if (width >= 3) {
    const whole: string[][] = [];
    for (let at = 1; at < records.length && whole.length < PROFILED; at++) {
      const cells = rawCells(records[at], delimiter);
      if (cells.length === width || cells.length > width && cells.slice(width).every((cell) => !cell.trim())) whole.push(csvHeaderNames(records[at], delimiter).slice(0, width));
    }
    const columns = columnsOf(whole, width), dates = columns.flatMap((column, at) => column.kind === "date" ? [at] : []);
    const dated = (cells: readonly string[]) => dates.some((at) => looksLikeDate((cells[at] ?? "").replace(/^"|"$/g, "")));
    const out: string[] = [records[0]];
    for (let at = 1; at < records.length; at++) {
      if (at % 20_000 === 0) { await nextTurn(); signal?.throwIfAborted(); }
      let cells = rawCells(records[at], delimiter);
      if (cells.length < width && dates.length) {
        // A note of several lines: this one breaks off in it, and the lines up to its end hold the rest of the values.
        let next = at + 1, held = cells;
        while (next < records.length && next < at + 50 && held.length < width) {
          const more = rawCells(records[next], delimiter);
          if (more.length === width || held.length + more.length - 1 > width || dated(more)) break;
          held = [...held.slice(0, -1), `${held[held.length - 1]}\n${more[0]}`, ...more.slice(1)];
          next++;
        }
        if (next > at + 1 && held.length === width && dates.every((column) => !held[column].trim() || looksLikeDate(held[column].replace(/^"|"$/g, "")))) {
          cells = held.map((cell) => cell.includes("\n") && !/^".*"$/s.test(cell) ? quotedCell(cell) : cell);
          lines++;
          at = next - 1;
          out.push(cells.join(delimiter));
          continue;
        }
      }
      if (cells.length === width && columns[width - 1].kind !== "date" && columns[width - 1].kind !== "number" && !/^\s*".*"\s*$/s.test(cells[width - 1])) {
        // Or it breaks off in the last column: lines of one value before the next row (after the last one stand totals).
        let next = at + 1;
        while (next < records.length && next < at + 50 && !records[next].includes(delimiter) && !looksLikeDate(records[next])) next++;
        if (next > at + 1 && next < records.length && rawCells(records[next], delimiter).length >= width) {
          out.push([...cells.slice(0, -1), quotedCell([cells[width - 1], ...records.slice(at + 1, next)].join("\n"))].join(delimiter));
          lines++;
          at = next - 1;
          continue;
        }
      }
      const extra = cells.length - width;
      if (extra > 0 && cells.slice(width).every((cell) => !cell.trim())) { out.push(cells.slice(0, width).join(delimiter)); ends++; continue; }
      if (extra > 0) {
        const place = joinAt(cells, extra, columns, delimiter);
        cells.splice(place, extra + 1, quotedCell(cells.slice(place, place + extra + 1).join(delimiter)));
        joined.set(place, (joined.get(place) ?? 0) + 1);
        rows++;
        out.push(cells.join(delimiter));
        continue;
      }
      out.push(records[at]);
    }
    if (rows + lines > (out.length - 1) * 0.7) return null;
    mended = out;
  }
  if (!written && !rows && !lines && !ends) return null;
  const parts: string[] = [];
  for (let at = 0; at < mended.length; at += 20_000) parts.push(`${mended.slice(at, at + 20_000).join("\n")}\n`);
  const result = new File(parts, file.name, { type: file.type || "text/csv", lastModified: file.lastModified });
  if (rows || lines) notes.set(result, { rows, delimiter, lines, columns: [...joined].sort((a, b) => b[1] - a[1]).map(([at]) => names[at].trim()) });
  return result;
}

/** The table put together again where its start shows that it needs it. */
export async function fileMended(file: File, sample: string, truncated: boolean): Promise<File | null> {
  const faults = tableFaults(file.name, sample, truncated);
  return faults && mendedTable(file, faults);
}

/** The server's refusal of a row with too many values. */
export const TOO_MANY_VALUES = /^CSV line (\d+) has (\d+) fields?, but rows of this file have at most (\d+) fields?/;
/** That refusal in words; any other message as it is. */
export function tooManyValuesMessage(message: string, delimiter: string | undefined): string {
  const found = TOO_MANY_VALUES.exec(message);
  if (!found) return message;
  return `line ${found[1]} has ${found[2]} values, but the table has ${found[3]} columns. Probably a ${SEPARATOR_WORD[delimiter ?? ","] ?? "separator"} stands inside a text that has no quotes around it. Export the table again with its texts in quotes, or as an Excel file.`;
}

/** Thrown once the server refused such a row: the table put together again, to open in its place. */
export class MendedTable extends Error { constructor(readonly file: File) { super("the table was put together again"); } }

/** What the server answers for a table; where it refused one of its rows for a value too many, `MendedTable` is thrown if the table can be mended (while it is still `wanted`). */
export async function orMended<T>(answer: Promise<T>, file: File, wanted: () => boolean, signal?: AbortSignal): Promise<T> {
  try {
    return await answer;
  } catch (cause) {
    const mended = wanted() && cause instanceof Error && TOO_MANY_VALUES.test(cause.message) && !mendedNote(file) ? await mendedTable(file, undefined, signal) : null;
    throw mended && wanted() ? new MendedTable(mended) : cause;
  }
}
