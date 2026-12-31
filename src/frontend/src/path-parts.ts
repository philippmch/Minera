// Round LM-C326: values that are paths, with the parts of them that belong together as columns of their own.
//
//   displaypath Bottling/Filler 2/Jam      Area Path Shop\Web\Cart      Category Hardware > Printer > Toner      Queue Support::2nd level
//
// Of a bottling plant's 1,400 alarms those of one machine waited 25 minutes to be looked at, those of the others 4. What was said was
// "displaypath “Bottling/Filler 2/Jam”", "… /Door Open", "… /High Temp", "… /Low Level" and "… /Motor Overload", five lines for one
// thing, and had each been a little rarer it would have been none. So where a column holds such paths each level that brings several
// of them together stands beside it ("displaypath level 2": "Filler 2"), and so does what they end with where that comes again under
// other parts ("displaypath last part": "Jam"): both are found, filtered and compared like any other column.
import { csvDataRows, csvHeaderLine, csvHeaderNames, delimiterForHeader } from "./app-logic";
import { CellRows } from "./csv-cells";
import { guessCsvRoles } from "./csv-column-guess";
import { rowsAcross } from "./rows-across";
import { tableJob } from "./table-jobs";
import { fileRewrittenBy } from "./table-work";

/** What stands between the parts, the longest first: a "/" may stand within a part of "Repair/Return > Paid". */
const BETWEEN = ["::", ">", "»", "\\", "/"] as const;
type Between = typeof BETWEEN[number];
/** One column made of a path: up to which part (1 for the first), or the last one alone; `after`: the parts all paths begin with, left out of its words. */
export interface PathLevel { level: number | "last"; after: number }
export interface PathParts { at: number; between: Between; levels: PathLevel[] }

/** Rows with a path a table has at least, different paths, how many groups a level may make and how many paths each has at least on average, and columns looked at. */
const ROWS = 30, PATHS = 8, MOST_GROUPS = 40, EACH = 2, MOST_COLUMNS = 2, MOST_LEVELS = 3, DEEPEST = 8;
/** The part of the cells that must be written as a path, or be the beginning of one, and of those that have more than one part. */
const WRITTEN = 0.95, SEVERAL = 0.6;
/** An address of a page, a day, a time, a number or a share is no path. */
const NO_PATH = /:\/\/|^\d{1,4}[/\\]\d{1,2}(?:[/\\]\d{1,4})?(?:[ T]|$)|^[\d\s.,/%-]+$|^n\/?a$/i;
const NOTHING = /^(?:n\/?a|null|none|nan|unknown|unbekannt|-+|\?)?$/i;

export const levelColumn = (name: string, level: number | "last"): string => `${name.trim()} ${level === "last" ? "last part" : `level ${level}`}`;
const MADE = / (?:level \d|last part)$/;
/** A column made here: its values say nothing of which case or step a row is of. */
export const isPathColumn = (name: string, names: readonly string[]): boolean => MADE.test(name) && names.some((other) => other.trim() === name.replace(MADE, ""));

export const pathParts = (cell: string, between: Between): string[] => cell.trim().split(between).map((part) => part.trim()).filter(Boolean);

/** What a cell has at a level: "Filler 2" of "Bottling/Filler 2/Jam" at the second where all begin with "Bottling". A path that ends before stands there whole. */
export function atLevel(cell: string, between: Between, { level, after }: PathLevel): string {
  if (NOTHING.test(cell.trim())) return "";
  const parts = pathParts(cell, between);
  if (level === "last") return parts.length > 1 ? parts[parts.length - 1] : "";
  return parts.slice(Math.min(after, Math.max(0, parts.length - 1)), level).join(between === ">" || between === "»" ? ` ${between} ` : between);
}

/** Whether two columns tell the rows apart in the same way. */
function sameGroups(one: readonly string[], other: readonly string[]): boolean {
  const there = new Map<string, string>(), back = new Map<string, string>();
  for (const [index, value] of one.entries()) {
    const beside = other[index];
    if ((there.get(value) ?? beside) !== beside || (back.get(beside) ?? value) !== value) return false;
    there.set(value, beside); back.set(beside, value);
  }
  return true;
}

/** The columns of paths and the levels that bring several of them together, where no column says that already. */
export function pathColumns(names: readonly string[], rows: readonly (readonly string[])[]): PathParts[] {
  const cellsOf = (at: number) => rows.map((row) => (row[at] ?? "").trim());
  const paths = names.flatMap((name, at) => {
    if (names.some((other) => other.startsWith(`${name.trim()} `) && MADE.test(other)) || MADE.test(name)) return [];
    const cells = cellsOf(at), filled = cells.filter((cell) => !NOTHING.test(cell)), different = [...new Set(filled)];
    // Each number of a document may be written so, too ("INV/2026/0412"): what comes back is what cases have in common.
    if (filled.length < ROWS || different.length < PATHS || 2 * different.length > filled.length) return [];
    const between = BETWEEN.find((sign) => filled.filter((cell) => cell.includes(sign)).length >= SEVERAL * filled.length);
    if (!between) return [];
    const begins = new Set(different.map((path) => pathParts(path, between)).filter((parts) => parts.length > 1).map((parts) => parts[0]));
    if (filled.filter((cell) => { const parts = pathParts(cell, between); return !NO_PATH.test(cell) && (parts.length > 1 || begins.has(parts[0])); }).length < WRITTEN * filled.length) return [];
    return [{ at, between, cells, different, length: filled.reduce((sum, cell) => sum + cell.length, 0) / filled.length }];
  });
  if (!paths.length) return [];
  // A step may be named by a path ("order/created") and a case, too; they are read whole.
  const roles = guessCsvRoles(names, rows.map((row) => [...row])), taken = new Set([roles.activityColumn, roles.caseColumn]), kept: string[][] = [];
  const said = (own: readonly string[], at: number) => kept.some((other) => sameGroups(own, other)) || names.some((_, other) => other !== at && !paths.some((path) => path.at === other) && sameGroups(own, cellsOf(other)));
  // Two columns with the same paths ("source", "displaypath"): the one that writes them shorter.
  return paths.filter(({ at }) => !taken.has(names[at])).sort((a, b) => a.length - b.length).flatMap(({ at, between, cells, different }): PathParts[] => {
    const all = different.map((path) => pathParts(path, between)), deepest = Math.min(DEEPEST, Math.max(...all.map((parts) => parts.length)));
    let after = 0;
    while (after < deepest - 1 && all.every((parts) => parts.length > after + 1 && parts[after] === all[0][after])) after++;
    const levels = ([...Array.from({ length: deepest - 1 - after }, (_, index) => after + index + 1), "last"] as const).map((level): PathLevel => ({ level, after })).filter((level) => {
      const groups = new Set(different.map((path) => atLevel(path, between, level)).filter(Boolean)), own = cells.map((cell) => atLevel(cell, between, level));
      if (groups.size < 2 || groups.size > MOST_GROUPS || different.length < EACH * groups.size || ![...groups].some((group) => /\p{L}/u.test(group)) || said(own, at)) return false;
      kept.push(own);
      return true;
    }).slice(0, MOST_LEVELS);
    return levels.length ? [{ at, between, levels }] : [];
  }).slice(0, MOST_COLUMNS).sort((a, b) => a.at - b.at);
}

const read = new WeakMap<File, string>();
export function keepPathParts(from: File, to: File): void { const found = read.get(from); if (found) read.set(to, found); }
/** What is said of a table read so, or null. */
export const pathPartsText = (file: File | null | undefined): string | null => (file && read.get(file)) ?? null;

const pathsJob = tableJob("path parts", ({ delimiter, paths, width }: { delimiter: string; paths: readonly PathParts[]; width: number }) => (text) => {
  const order = [...new Set([...paths.map(({ at }) => at), width - 1])].sort((a, b) => a - b), rows = new CellRows(text, delimiter, order), last = order.indexOf(width - 1);
  const cell = (at: number) => rows.cell(order.indexOf(at)) ?? "";
  while (rows.next()) {
    if (rows.index === 0) { rows.insert(paths.flatMap(({ at, levels }) => levels.map(({ level }) => levelColumn(cell(at), level)))); continue; }
    const own = paths.flatMap(({ at, between, levels }) => { const value = cell(at); return levels.map((level) => atLevel(value, between, level)); });
    // A remark between the rows stays as it is; a row that goes on past the header keeps its cells in their places.
    if (rows.single && width > 1 || rows.cell(last) === undefined && !own.some(Boolean)) rows.keep(); else rows.insert(own);
  }
  return rows.written();
});

/** The table with a column for each such level; null for one that has none. */
export async function fileWithPathParts(file: File, sample: string, truncated: boolean): Promise<File | null> {
  const header = csvHeaderLine(sample);
  if (!header) return null;
  const lines = csvDataRows(sample, truncated, 400), delimiter = delimiterForHeader(file.name, header, lines) ?? ",", names = csvHeaderNames(header, delimiter);
  const first = lines.map((line) => csvHeaderNames(line, delimiter));
  // Only a table whose first rows have something like a path is looked at further.
  if (!names.some((_, at) => first.filter((row) => BETWEEN.some((sign) => (row[at] ?? "").includes(sign)) && !NO_PATH.test((row[at] ?? "").trim())).length >= SEVERAL * first.length / 2)) return null;
  const paths = pathColumns(names, [...first, ...lines.length < 400 && !truncated ? [] : await rowsAcross(file, delimiter, names.length)]);
  if (!paths.length) return null;
  const written = await fileRewrittenBy(file, pathsJob, { delimiter, paths, width: names.length }), columns = paths.flatMap(({ at, levels }) => levels.map(({ level }) => `“${levelColumn(names[at], level)}”`));
  read.set(written, `${columns.join(", ").replace(/, ([^,]*)$/, " and $1")} ${columns.length === 1 ? "is" : "are"} added: the parts of the paths in ${paths.map(({ at }) => `“${names[at].trim()}”`).join(" and ")}, as what stands under one of them belongs together.`);
  return written;
}
