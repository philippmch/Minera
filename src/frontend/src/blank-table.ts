// Round LM-C102: tables whose columns only blanks keep apart.
//
// Oracle's sqlplus, SQL Server's sqlcmd and "results to text", Slurm's sacct and other command lines print a query's rows
// under its names and a line of dashes for each column. Sensor records and older research data ("00004 19970101 2 29.33")
// put a blank or two between the values and name no column. Both were read as a table of one column, or line by line as
// the log of a program, whose cases were then the sensors.
import { looksLikeDate } from "./csv-column-guess";
import { looksLikeDateOnly, looksLikeTimeOfDay } from "./csv-date-time";

const RULE = /^\s*-{2,}(?:[ \t]+-{2,})+\s*$/;
const cell = (value: string) => /[",\r\n]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value;

/** How the lines of such a table are cut: a line's values, or null for a line that is no row ("(240 rows affected)", the names again on the next page). */
export interface BlankTable { names: string[] | null; row: (line: string) => string[] | null }

/** A table under a line of dashes, one run for each column. */
function underDashes(lines: readonly string[]): BlankTable | null {
  const at = lines.slice(0, 60).findIndex((line) => RULE.test(line));
  if (at < 1) return null;
  const header = lines[at - 1], rule = lines[at];
  if (/\|/.test(header) || !header.trim()) return null;
  let names: string[], cut: (line: string) => string[] | null;
  if (rule.includes("\t")) {
    // Tabs, more of them where a value is short.
    const split = (line: string) => line.replace(/[\t ]+$/, "").split(/ *\t[\t ]*/).map((value) => value.trim());
    names = split(header.trim());
    cut = (line) => { const values = split(line); return values.length > 1 ? values : null; };
  } else {
    const runs = [...rule.matchAll(/-+/g)].map((run) => run.index), ends = [...runs.slice(1), Infinity];
    const cells = (line: string) => runs.map((start, index) => line.slice(index ? start : 0, ends[index]).trim());
    names = cells(header);
    // Between two columns there is a blank in every row; a line without it is a remark.
    cut = (line) => line.length > runs[1] && runs.slice(1).every((start) => start > line.length || /\s/.test(line[start - 1])) ? cells(line) : null;
  }
  if (names.length < 2 || names.some((name) => !name) || new Set(names).size < names.length) return null;
  const row = (line: string) => !line.trim() || RULE.test(line) || line.trimEnd() === header.trimEnd() ? null : cut(line);
  const below = lines.slice(at + 1).filter((line) => line.trim() && !RULE.test(line) && line.trimEnd() !== header.trimEnd());
  return below.length >= 2 && below.filter((line) => (row(line)?.length ?? 0) === names.length).length >= Math.min(below.length * 0.8, below.length - 1) ? { names, row } : null;
}

const DAY = /^(?:19|20)\d\d(?:0[1-9]|1[0-2])(?:0[1-9]|[12]\d|3[01])$/, NUMBER = /^[-+]?\d+(?:\.\d+)?$/;
const LEVEL = /^\[?(?:trace|debug|info|notice|warn(?:ing)?|error|fatal|severe|critical)\]?:?$/i;

/** Values with blanks between them, as many on nearly every line, one of them a date; not the words of a program's log. */
function withoutNames(lines: readonly string[]): BlankTable | null {
  const filled = lines.filter((line) => line.trim() && !line.startsWith("#"));
  if (filled.length < 10 || filled.filter((line) => /[,;|=[\]{}"'<>]/.test(line)).length > filled.length * 0.02) return null;
  const split = (line: string) => {
    const values: string[] = [];
    // A date and the time after it are one value.
    for (const value of line.trim().split(/\s+/)) if (values.length && looksLikeTimeOfDay(value) && looksLikeDateOnly(values[values.length - 1])) values[values.length - 1] += ` ${value}`; else values.push(value);
    return values;
  };
  const rows = filled.map(split), counts = new Map<number, number>();
  for (const row of rows) counts.set(row.length, (counts.get(row.length) ?? 0) + 1);
  const [width, often] = [...counts].sort((a, b) => b[1] - a[1])[0], widest = Math.max(...counts.keys());
  // Some lines may say more at their end (the activity a sensor's record begins).
  if (width < 3 || often < rows.length * 0.75 || Math.min(...counts.keys()) < width || widest > width + 3) return null;
  let dated = false;
  const digits = new Set<number>();
  for (let at = 0; at < width; at++) {
    const values = rows.map((row) => row[at]), distinct = new Set(values).size, all = (is: (value: string) => boolean) => values.filter(is).length >= values.length * 0.98;
    if (all((value) => looksLikeDate(value) || DAY.test(value))) { dated = true; if (all((value) => DAY.test(value))) digits.add(at); continue; }
    if (all((value) => NUMBER.test(value))) continue;
    // Few words that come back often: ids of what each line is about are better read as a program's log is.
    if (values.some((value) => LEVEL.test(value)) || distinct > Math.max(3, values.length / 12)) return null;
  }
  // Under no name "19970101" would not be known for a day.
  const written = (value: string, at: number) => digits.has(at) && DAY.test(value) ? `${value.slice(0, 4)}-${value.slice(4, 6)}-${value.slice(6)}` : value;
  return dated ? { names: null, row: (line) => line.trim() && !line.startsWith("#") ? [...split(line).map(written), ...Array<string>(widest).fill("")].slice(0, widest) : null } : null;
}

/** The table a text's first lines show, or null for any other text. */
export function blankTable(sample: string, truncated = false): BlankTable | null {
  const lines = sample.replace(/^\uFEFF/, "").split(/\r\n|\n|\r/);
  if (truncated) lines.pop();
  return underDashes(lines.filter((line) => line.trim())) ?? withoutNames(lines.slice(0, 1000));
}

/** The file as a CSV when it is such a table (read as UTF-8), its columns numbered where it names none; else null. */
export async function blankTableFile(file: File, signal?: AbortSignal): Promise<File | null> {
  const table = blankTable(await file.slice(0, 1 << 16).text(), file.size > 1 << 16);
  if (!table) return null;
  const parts: string[] = [];
  // Lines above the names (sqlplus' greeting) are none of the rows.
  let begun = table.names === null, width = table.names?.length ?? 0;
  const take = (text: string) => {
    let written = "";
    for (const line of text.split(/\r\n|\n|\r/)) {
      if (!begun) { begun = RULE.test(line); continue; }
      const values = table.row(line);
      if (!values) continue;
      width = Math.max(width, values.length);
      written += values.map(cell).join(",") + "\n";
    }
    if (written) parts.push(written);
  };
  const reader = file.stream().pipeThrough(new TextDecoderStream()).getReader();
  let carry = "";
  for (;;) {
    const { done, value } = await reader.read();
    signal?.throwIfAborted();
    if (done) break;
    carry += value;
    if (carry.length < 1 << 22) continue;
    const end = carry.lastIndexOf("\n") + 1;
    if (end) { take(carry.slice(0, end)); carry = carry.slice(end); }
  }
  take(carry);
  const names = table.names ?? Array.from({ length: width }, (_, index) => `Column ${index + 1}`);
  return new File([names.map(cell).join(",") + "\n", ...parts], `${file.name}.csv`, { type: "text/csv", lastModified: file.lastModified });
}
