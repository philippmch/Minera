// Round LM-C314: what was left of an agreed time when something was done.
//
//   Issue key  Request Type    Created            Resolved           Time to resolution
//   IT-2001    Access request  03/Mar/25 5:44 PM  06/Mar/25 5:37 AM  -19:52
//   IT-2002    Hardware        03/Mar/25 6:18 PM  05/Mar/25 6:07 AM  4:11
//
// Jira Service Management gives its limits out so: hours and minutes left, below zero once the limit was passed. Read as a text that is
// another on every row it said nothing, and that 45% of the access requests were resolved too late was nowhere. Whether each limit was
// kept stands in a column of its own.
import { csvDataRows, csvHeaderLine, csvHeaderNames, delimiterForHeader } from "./app-logic";
import { CellRows } from "./csv-cells";
import { tableJob } from "./table-jobs";
import { fileRewrittenBy } from "./table-work";

const LIMIT = /^time to \p{L}|(?:^|[^\p{L}])sla(?:[^\p{L}]|$)|(?:time|hours) (?:left|remaining)/iu;
const LEFT = /^[-−]?(?:\d+:[0-5]\d(?::[0-5]\d)?|(?:\d+\s?[wdhms]\s*)+)$/;
const OVER = /^[-−]/;
/** Times written so at least, and how many must be on either side: without one passed there is nothing to tell. */
const ROWS = 10, EITHER = 2;
export const keptColumn = (name: string): string => `SLA met (${name.trim()})`;

/** The columns that say what was left of a limit. */
export function limitColumns(names: readonly string[], rows: readonly (readonly string[])[]): number[] {
  return names.flatMap((name, at) => {
    if (!LIMIT.test(name.trim()) || names.includes(keptColumn(name))) return [];
    const values = rows.map((row) => (row[at] ?? "").trim()).filter(Boolean), over = values.filter((value) => OVER.test(value)).length;
    return values.length >= ROWS && values.every((value) => LEFT.test(value)) && over >= EITHER && values.length - over >= EITHER ? [at] : [];
  });
}

const read = new WeakMap<File, string>();
export function keepLimits(from: File, to: File): void { const found = read.get(from); if (found) read.set(to, found); }
/** What is said of a table read so, or null. */
export const limitsText = (file: File | null | undefined): string | null => (file && read.get(file)) ?? null;

const limitJob = tableJob("limits kept", ({ delimiter, at, width, names }: { delimiter: string; at: readonly number[]; width: number; names: readonly string[] }) => (text) => {
  const order = [...new Set([...at, width - 1])].sort((a, b) => a - b), places = at.map((column) => order.indexOf(column)), rows = new CellRows(text, delimiter, order);
  while (rows.next()) {
    if (rows.index === 0) rows.insert(names.map(keptColumn));
    else if (rows.single) rows.keep();
    else rows.insert(places.map((place) => { const left = (rows.cell(place) ?? "").trim(); return LEFT.test(left) ? OVER.test(left) ? "no" : "yes" : ""; }));
  }
  return rows.written();
});

/** The table with whether each limit was kept; null for a table without any. */
export async function fileWithLimitsKept(file: File, sample: string, truncated: boolean): Promise<File | null> {
  const header = csvHeaderLine(sample);
  if (!header) return null;
  const lines = csvDataRows(sample, truncated, 400), delimiter = delimiterForHeader(file.name, header, lines) ?? ",", names = csvHeaderNames(header, delimiter), at = limitColumns(names, lines.map((line) => csvHeaderNames(line, delimiter)));
  if (!at.length) return null;
  const written = await fileRewrittenBy(file, limitJob, { delimiter, at, width: names.length, names: at.map((column) => names[column]) }), shown = at.map((column) => `“${names[column].trim()}”`).join(" and ");
  read.set(written, `${shown} ${at.length === 1 ? "says" : "say"} how much of a limit was left, below zero where it was passed. Whether it was kept stands in ${at.length === 1 ? "a column of its own" : "columns of their own"}: ${at.map((column) => `“${keptColumn(names[column])}”`).join(" and ")}.`);
  return written;
}
