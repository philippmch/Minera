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
export interface BlankTable { names: string[] | null; /** The line of the names, where no dashes follow it. */ header?: string; /** Its rows are told by themselves, wherever they begin. */ anywhere?: true; row: (line: string) => string[] | null }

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

/** Round LM-C308: the words over such values ("customer_id date number_of_cds dollar_value") name them: a word for each, none of them a number or a day, over a first line that holds both. */
function namesAbove(first: readonly string[], rows: readonly (readonly string[])[]): string[] | null {
  const width = rows[0].length;
  return first.length === width && new Set(first).size === width && first.every((word) => /^\p{L}[\p{L}\d_.#%()/-]*$/u.test(word) && !looksLikeDate(word)) && rows.slice(0, 10).every((row) => row.filter((value) => /^\d/.test(value)).length * 2 > width) ? [...first] : null;
}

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
  const all = filled.map(split), names = namesAbove(all[0], all.slice(1)), rows = names ? all.slice(1) : all, counts = new Map<number, number>();
  for (const row of rows) counts.set(row.length, (counts.get(row.length) ?? 0) + 1);
  const [width, often] = [...counts].sort((a, b) => b[1] - a[1])[0], widest = Math.max(...counts.keys());
  // Some lines may say more at their end (the activity a sensor's record begins).
  if (width < 3 || often < rows.length * 0.75 || Math.min(...counts.keys()) < width || widest > width + 3) return null;
  let dated = false;
  const digits = new Set<number>();
  for (let at = 0; at < width; at++) {
    const values = rows.map((row) => row[at]), distinct = new Set(values).size, most = (is: (value: string) => boolean) => values.filter(is).length >= values.length * 0.98;
    if (most((value) => looksLikeDate(value) || DAY.test(value))) { dated = true; if (most((value) => DAY.test(value))) digits.add(at); continue; }
    if (most((value) => NUMBER.test(value))) continue;
    // Few words that come back often: ids of what each line is about are better read as a program's log is.
    if (values.some((value) => LEVEL.test(value)) || distinct > Math.max(3, values.length / 12)) return null;
  }
  // Under no name "19970101" would not be known for a day.
  const written = (value: string, at: number) => digits.has(at) && DAY.test(value) ? `${value.slice(0, 4)}-${value.slice(4, 6)}-${value.slice(6)}` : value;
  return dated ? { names: names && [...names, ...Array.from({ length: widest - width }, (_, index) => `Column ${width + index + 1}`)], ...(names ? { header: filled[0] } : {}), row: (line) => line.trim() && !line.startsWith("#") ? [...split(line).map(written), ...Array<string>(widest).fill("")].slice(0, widest) : null } : null;
}

const LINE = /^[\s_=*.-]+$/, NAMES = 60, A_BLANK = /\s/;
/** A line as every page has it: "Page # of #". */
const shapeOf = (line: string) => line.trim().replace(/\d+/g, "#").replace(/\s+/g, " ");

/**
 * Round LM-C121: a printed list ("report.txt", "history.prn"), its names over columns that blanks alone keep apart, and a title,
 * the date and "Page 3 of 6" over the names again on every page. It was read as a table of one column.
 *
 *   ACME Logistics Ltd                      Page 1 of 6
 *   Order     Step          Date                 Qty
 *   O-041     Received      06/01/2025 12:51      12
 */
function underNames(lines: readonly string[]): BlankTable | null {
  for (const [at, header] of lines.slice(0, NAMES).entries()) {
    const words = [...header.matchAll(/\S+(?: \S+)*/g)], names = words.map(([name]) => name);
    if (names.length < 3 || header.includes("\t") || names.some((name) => !/^\p{L}/u.test(name) || name.length > 40 || /[:=;|]$|\d{2}/.test(name)) || new Set(names).size < names.length) continue;
    // What stands over the names on page after page is no row.
    const again = lines.flatMap((line, index) => line.trimEnd() === header.trimEnd() ? [index] : []), titles = new Map<string, number>();
    for (const index of again) for (const shape of new Set(lines.slice(Math.max(0, index - 6), index).map(shapeOf))) titles.set(shape, (titles.get(shape) ?? 0) + 1);
    // A row looks like others further down.
    const often = new Map<string, number>();
    if (again.length > 1) for (const line of lines) { const shape = shapeOf(line); if (titles.has(shape)) often.set(shape, (often.get(shape) ?? 0) + 1); }
    const title = (line: string) => { const shape = shapeOf(line), above = titles.get(shape) ?? 0; return above >= Math.max(2, again.length - 1) && often.get(shape)! <= above + 1; };
    const drawn = (line: string) => !line.trim() || LINE.test(line) || line.trimEnd() === header.trimEnd() || title(line);
    const below = lines.slice(at + 1).filter((line) => !drawn(line));
    if (below.length < 5) return null;
    // Where one column ends and the next begins: a blank on (nearly) every row, the last of them, as most values start under their name.
    const cuts: number[] = [];
    for (let column = 0; column + 1 < words.length; column++) {
      let best = -1, most = 0;
      for (let place = words[column].index + names[column].length; place < words[column + 1].index; place++) {
        const blank = below.filter((line) => place >= line.length || A_BLANK.test(line[place])).length;
        if (blank >= most) { most = blank; best = place; }
      }
      if (most < below.length * 0.85) break;
      cuts.push(best);
    }
    if (cuts.length < words.length - 1) continue;
    const cells = (line: string) => [0, ...cuts].map((start, index) => line.slice(start, cuts[index]).trim());
    const row = (line: string) => {
      if (drawn(line) || cuts.some((place) => place < line.length && !A_BLANK.test(line[place]))) return null;
      const values = cells(line);
      return values.filter(Boolean).length > 1 ? values : null;
    };
    const rows = below.map(row).filter((values) => values !== null);
    const dated = names.some((_, column) => { const values = rows.map((values) => values[column]).filter(Boolean); return values.length >= rows.length * 0.5 && values.filter((value) => looksLikeDate(value)).length >= values.length * 0.9; });
    if (dated && rows.length >= below.length * 0.8) return { names, header, row };
  }
  return null;
}

/** A line copied out of a PDF, its blanks run together ("O-041 Checked in 06/01/2025 12:51 Ann"): the case, what stands before the first day and what follows it. */
function aroundDate(line: string): { id: string; before: string; date: string; after: string } | null {
  const words = line.trim().split(/\s+/), at = words.findIndex((word, index) => index > 0 && looksLikeDateOnly(word));
  if (at < 1 || !/\d/.test(words[0]) || !/^[\p{L}\d][\p{L}\d./_#-]*$/u.test(words[0]) || looksLikeDateOnly(words[0])) return null;
  const timed = at + 1 < words.length && looksLikeTimeOfDay(words[at + 1]);
  return { id: words[0], before: words.slice(1, at).join(" "), date: words.slice(at, at + (timed ? 2 : 1)).join(" "), after: words.slice(at + (timed ? 2 : 1)).join(" ") };
}
/** Round LM-C121: the lines of a list copied out of a PDF, with the id and a day on nearly each of them and the step between or behind the two. */
function copiedList(lines: readonly string[]): BlankTable | null {
  const filled = lines.filter((line) => line.trim() && !LINE.test(line)), read = filled.map(aroundDate).filter((entry) => entry !== null);
  if (read.length < 10 || read.length < filled.length * 0.8 || filled.some((line) => /[\t;|{}]/.test(line)) || new Set(read.map(({ id }) => id)).size > read.length * 0.7) return null;
  const share = (part: "before" | "after") => read.filter((entry) => entry[part] !== "").length / read.length, before = share("before") >= 0.9, after = share("after") >= 0.5;
  // The steps come back; a remark on each line is none.
  const steps = new Set(read.map((entry) => before ? entry.before : entry.after)).size;
  if (!before && !after || share("before") > 0.1 && !before || steps < 2 || steps > Math.max(3, read.length / 4)) return null;
  const own = before ? ["Case ID", "Step", "Date", ...(after ? ["Further"] : [])] : ["Case ID", "Date", "Step"], first = lines.indexOf(filled[filled.findIndex((line) => aroundDate(line) !== null) - 1]);
  // The words over the first line are its columns' names where there are as many.
  const words = first < 0 ? [] : lines[first].trim().split(/\s+/), names = words.length === own.length && new Set(words).size === own.length && words.every((word) => /^\p{L}+$/u.test(word)) ? words : own;
  return { names, anywhere: true, row: (line) => { const entry = aroundDate(line); return entry && [entry.id, ...(before ? [entry.before, entry.date, ...(after ? [entry.after] : [])] : [entry.date, entry.after])]; } };
}

/** The table a text's first lines show, or null for any other text. */
export function blankTable(sample: string, truncated = false): BlankTable | null {
  const lines = sample.replace(/^\uFEFF/, "").split(/\r\n|\n|\r/);
  if (truncated) lines.pop();
  return underDashes(lines.filter((line) => line.trim())) ?? underNames(lines.slice(0, 1000)) ?? withoutNames(lines.slice(0, 1000)) ?? copiedList(lines.slice(0, 1000));
}

/** The file as a CSV when it is such a table (read as UTF-8), its columns numbered where it names none; else null. */
export async function blankTableFile(file: File, signal?: AbortSignal): Promise<File | null> {
  const table = blankTable(await file.slice(0, 1 << 16).text(), file.size > 1 << 16);
  if (!table) return null;
  const parts: string[] = [];
  // Lines above the names (sqlplus' greeting) are none of the rows.
  let begun = table.names === null || table.anywhere === true, width = table.names?.length ?? 0;
  const take = (text: string) => {
    let written = "";
    for (const line of text.split(/\r\n|\n|\r/)) {
      if (!begun) { begun = table.header === undefined ? RULE.test(line) : line.trimEnd() === table.header.trimEnd(); continue; }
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
