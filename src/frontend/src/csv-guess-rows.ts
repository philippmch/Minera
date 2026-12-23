// Round LM-C112: the rows the columns are guessed by.
//
// A log sorted by time starts with the first steps of many cases: no case number of the first 200 rows of a shop's returns
// came back, so the kind of step was taken for the case and the kind of goods for the step. Where such a number stands
// alone at the start of a file, more of the file is read, and the rows of the cases that do come back are looked at.
import { csvRecords, csvHeaderNames } from "./app-logic";
import { caseNamed, personNamed, subjectNamed } from "./csv-column-guess";

/** Rows looked at at first, and how much of the file is read where they are not enough. */
export const FIRST_ROWS = 200;
const MORE = 1 << 21, ROWS = 400;
/** Above this share of different values a number seldom comes back; below the other, it does. */
const ALONE = 0.7, AGAIN = 0.6;

const values = (rows: readonly (readonly string[])[], at: number) => rows.map((row) => (row[at] ?? "").trim());

/** Columns named like a case, or what a case is about, whose values hardly come back in these rows. */
export function lonelyCases(names: readonly string[], rows: readonly (readonly string[])[]): number[] {
  if (rows.length < FIRST_ROWS) return [];
  return names.flatMap((name, at) => {
    if (!caseNamed(name) && !subjectNamed(name) || personNamed(name)) return [];
    const filled = values(rows, at).filter(Boolean);
    return filled.length >= rows.length * 0.9 && new Set(filled).size > filled.length * ALONE ? [at] : [];
  });
}

/** The rows of the cases that come back, in the file's order: as many cases as fill ROWS rows; null where none of the columns does. */
export function rowsOfCases(rows: readonly string[][], columns: readonly number[]): string[][] | null {
  let best: { at: number; distinct: number } | null = null;
  for (const at of columns) {
    const filled = values(rows, at).filter(Boolean), distinct = new Set(filled).size;
    if (distinct > 1 && distinct <= filled.length * AGAIN && (!best || distinct > best.distinct)) best = { at, distinct };
  }
  if (!best) return null;
  const { at } = best, counts = new Map<string, number>();
  for (const value of values(rows, at)) if (value) counts.set(value, (counts.get(value) ?? 0) + 1);
  const taken = new Set<string>();
  let sum = 0;
  for (const [value, count] of counts) if (count > 1 && sum < ROWS) { taken.add(value); sum += count; }
  return rows.filter((row) => taken.has((row[at] ?? "").trim())).slice(0, 2 * ROWS);
}

/** The rows a table's columns are guessed by: its first ones, or those of cases that come back later in the file. */
export async function rowsToGuessBy(file: File, names: readonly string[], rows: string[][], delimiter: string): Promise<string[][]> {
  const lonely = lonelyCases(names, rows);
  if (!lonely.length) return rows;
  const more = csvRecords(await file.slice(0, MORE).text(), file.size > MORE, Number.POSITIVE_INFINITY).slice(1).map((record) => csvHeaderNames(record, delimiter));
  return rowsOfCases(more, lonely) ?? rows;
}
