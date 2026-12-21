// Round LM-C63: lists drawn with bars and dashes open as tables.
//
// SAP saves a list "unconverted" as text: a title, a line of dashes, the
// names between bars, a line of dashes, and each row between bars, padded
// to its column's width ("|4500000001|   10|03.03.2025|MUELLER   |"), the
// title and names again on every page. The clients of MySQL and PostgreSQL
// print query results much the same way, and Markdown writes its tables so.
// Read as text between bars, such a file had a column without a name at
// both ends, its rows of dashes as events, and names and values full of
// spaces. The rows are read here into a plain CSV.

/** A line that only draws: dashes, with bars or crosses between columns ("-----", "+----+", "|---|:--:|"). */
const RULE = /^[\s|+:=-]*[-=]{3,}[\s|+:=-]*$/;

export interface RuledList {
  /** The columns' names. */
  names: string[];
  /** Which of the cells between the bars are columns: a cell without a name and a value (SAP's selection box) is none. */
  kept: number[];
  /** Where the header's bars stand, to cut a row whose own text holds a bar. */
  bars: number[];
  header: string;
  /** Rows stand between bars at both ends (SAP, MySQL, Markdown), or only have bars between columns (PostgreSQL). */
  outer: boolean;
  /** Round LM-C66: a record over several lines, each with its own columns: the lines after the first. */
  below?: readonly Omit<RuledList, "outer" | "below">[];
}

const barsOf = (line: string) => { const bars: number[] = []; for (let at = line.indexOf("|"); at >= 0; at = line.indexOf("|", at + 1)) bars.push(at); return bars; };
const boxed = (line: string) => /^\s*\|.*\|\s*$/.test(line);

/** The cells of a row, or null for a line that is no row of the list (a page's title). */
function cellsOf(line: string, bars: readonly number[], outer: boolean): string[] | null {
  if (outer && !boxed(line)) return null;
  const own = barsOf(line);
  if (own.length !== bars.length && (own.length < bars.length || !bars.every((bar) => line[bar] === "|"))) return null;
  const at = own.length === bars.length ? own : bars;
  if (!at.length) return null;
  const cells: string[] = [];
  if (!outer) cells.push(line.slice(0, at[0]));
  for (let i = 0; i + 1 < at.length; i++) cells.push(line.slice(at[i] + 1, at[i + 1]));
  if (!outer) cells.push(line.slice(at[at.length - 1] + 1));
  return cells.map((cell) => cell.trim());
}

/** Whether a line has its bars where a header line has them (its text may hold more). */
const fits = (line: string, bars: readonly number[]) => bars.every((bar) => line[bar] === "|");

/**
 * Round LM-C66: a list whose records take two lines or more, as wide SAP lists print (the document on the first line, the
 * item's details on the second): the names stand on as many lines between two rules, with bars in other places on each,
 * and the rows follow in turn. Names broken over two lines keep their bars in place and are no such list.
 */
function severalLines(filled: readonly string[]): RuledList | null {
  const from = filled.findIndex(boxed);
  if (from < 0) return null;
  let to = from;
  while (to < filled.length && boxed(filled[to]) && !RULE.test(filled[to])) to++;
  const headers = filled.slice(from, to);
  if (headers.length < 2 || headers.length > 4 || to >= filled.length || !RULE.test(filled[to])) return null;
  const bars = headers.map(barsOf);
  if (bars.some((own, index) => own.length < 2 || bars.some((other, at) => at !== index && String(other) === String(own)))) return null;
  const data = filled.slice(to).filter((line) => boxed(line) && !RULE.test(line) && !headers.includes(line));
  if (data.length < headers.length) return null;
  const inTurn = data.filter((line, index) => String(barsOf(line)) === String(bars[index % headers.length])).length;
  if (inTurn < data.length * 0.9) return null;
  const parts = headers.map((header, part) => {
    const names = cellsOf(header, bars[part], true)!;
    const rows = data.filter((line) => fits(line, bars[part])).map((line) => cellsOf(line, bars[part], true)!);
    return { header, bars: bars[part], names, kept: names.flatMap((name, index) => name !== "" || rows.some((cells) => cells[index] !== "") ? [index] : []) };
  });
  return { ...parts[0], outer: true, below: parts.slice(1) };
}

/** The list a text's first lines show, or null for any other text (a file with bars between its fields among them). */
export function ruledList(sample: string, truncated = false): RuledList | null {
  const lines = sample.replace(/^\uFEFF/, "").split(/\r\n|\n|\r/);
  if (truncated) lines.pop();
  const filled = lines.filter((line) => line.trim() !== "").slice(0, 400);
  if (!filled.some((line) => RULE.test(line))) return null;
  const drawn = filled.filter((line) => !RULE.test(line));
  const several = severalLines(filled);
  if (several) return several;
  const outer = drawn.filter(boxed).length * 2 > drawn.length;
  // PostgreSQL's: the names, a rule crossed where the bars are, the rows.
  if (!outer && !(/^\s*-+(\+-+)+\s*$/.test(filled[1] ?? "") && filled[0].includes("|"))) return null;
  const rows = drawn.filter((line) => outer ? boxed(line) : line.includes("|"));
  if (rows.length < 2) return null;
  const counts = new Map<number, number>();
  for (const row of rows) { const count = barsOf(row).length; counts.set(count, (counts.get(count) ?? 0) + 1); }
  const [common, times] = [...counts].sort((a, b) => b[1] - a[1])[0];
  // Two columns at least, on most rows.
  if (common < (outer ? 3 : 1) || times * 2 < rows.length) return null;
  const header = rows.find((row) => barsOf(row).length === common)!, bars = barsOf(header);
  const names = cellsOf(header, bars, outer)!;
  const data = rows.filter((row) => row !== header).flatMap((row) => { const cells = cellsOf(row, bars, outer); return cells ? [cells] : []; });
  if (!data.length) return null;
  const kept = names.flatMap((name, index) => name !== "" || data.some((cells) => (cells[index] ?? "") !== "") ? [index] : []);
  return kept.length < 2 ? null : { names, kept, bars, header, outer };
}

const cell = (value: string) => /[",\r\n]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value;

/** A line of the list as a line of CSV; null for a rule, a page's title or the names again. */
export function ruledRow(line: string, list: RuledList): string | null {
  if (line.trim() === "" || line === list.header || RULE.test(line)) return null;
  const cells = cellsOf(line, list.bars, list.outer);
  return cells ? list.kept.map((index) => cell(cells[index] ?? "")).join(",") : null;
}

/** Reads the list's lines in order into lines of CSV: null for a line that adds none (yet). `end` gives a record cut short. */
export function ruledRows(list: RuledList): { header: string; take: (line: string) => string | null; end: () => string | null } {
  const parts = [list, ...(list.below ?? [])];
  const header = parts.flatMap((part) => part.kept.map((index) => cell(part.names[index]))).join(",");
  if (parts.length === 1) return { header, take: (line) => ruledRow(line, list), end: () => null };
  const headers = new Set(parts.map((part) => part.header));
  let record: string[][] = [];
  const end = () => {
    if (!record.length) return null;
    const row = parts.flatMap((part, at) => part.kept.map((index) => cell(record[at]?.[index] ?? ""))).join(",");
    record = [];
    return row;
  };
  const read = (line: string, at: number) => fits(line, parts[at].bars) ? cellsOf(line, parts[at].bars, true) : null;
  return {
    header, end,
    take: (line) => {
      if (!boxed(line) || RULE.test(line) || headers.has(line)) return null;
      const next = read(line, record.length);
      if (next) { record.push(next); return record.length === parts.length ? end() : null; }
      // A record without its other lines: the line begins the next one.
      const first = read(line, 0);
      if (!first) return null;
      const cut = end();
      record = [first];
      return cut;
    },
  };
}

/** The file as a CSV when it is such a list (read as UTF-8), else null; a few megabytes at a time. */
export async function ruledListFile(file: File, signal?: AbortSignal): Promise<File | null> {
  const list = ruledList(await file.slice(0, 1 << 16).text(), file.size > 1 << 16);
  if (!list) return null;
  const rows = ruledRows(list), parts = [rows.header + "\n"];
  const take = (text: string) => {
    let written = "";
    for (const line of text.split(/\r\n|\n|\r/)) { const row = rows.take(line); if (row !== null) written += row + "\n"; }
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
  const last = rows.end();
  if (last !== null) parts.push(last + "\n");
  return new File(parts, /\.csv$/i.test(file.name) ? file.name : `${file.name}.csv`, { type: "text/csv", lastModified: file.lastModified });
}
