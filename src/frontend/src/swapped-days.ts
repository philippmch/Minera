// Round LM-C127: dates an Excel set to another country read half.
//
//   03/02/2025 08:14   opened by an American Excel: a date, the 2nd of March
//   14/02/2025 08:59   there is no 14th month: left as text
//
// A sheet that went through such an Excel holds both beside each other. The dates up to the 12th of each month had their
// day and month changed over, the others were text no reader takes for a time in the same column: cases went back and
// forth over a year, and nothing said why. The two kinds tell on each other: every date has a day no later than the 12th,
// every text one after it.
import { looseTimeText } from "./loose-times";

export interface SwappedDays {
  /** The column's name, "" where it has none. */
  column: string;
  /** Its dates whose day and month were changed over, and those that were left as text. */
  swapped: number;
  texts: number;
}

const DATE_CELL = /^(\d{4})-(\d{2})-(\d{2})( \d{2}:\d{2}:\d{2}(?:\.\d+)?)?$/;
const TEXT_DATE = /^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4}|\d{2})(?!\d)/;
/** Rows read to see whether a column holds both, and how many of each it needs. */
const SAMPLE = 2000, FEWEST = 3;

/** What a cell is: a date, a text whose day comes first ("14/02/2025") or second ("2/14/2025"), or no date. */
type Kind = "date" | "day first" | "month first" | "either" | null;
function kindOf(cell: string): Kind {
  const date = DATE_CELL.exec(cell);
  if (date) return Number(date[3]) <= 12 ? "date" : "either";
  const text = TEXT_DATE.exec(cell);
  if (!text) return null;
  const first = Number(text[1]), second = Number(text[2]);
  return first > 12 && second <= 12 ? "day first" : second > 12 && first <= 12 ? "month first" : "either";
}

/** Whether a column's cells are dates to the 12th beside texts from the 13th on, and which way the texts are written. */
function columnSwapped(rows: readonly (readonly string[])[], at: number, count: number): { dayFirst: boolean; swapped: number; texts: number } | null {
  let dates = 0, dayFirst = 0, monthFirst = 0;
  for (let row = 0; row < count; row++) {
    const cell = rows[row][at];
    if (!cell) continue;
    const kind = kindOf(cell.trim());
    // One date after the 12th, or one text before it, and the two came about in another way.
    if (kind === "either") return null;
    if (kind === "date") dates++; else if (kind === "day first") dayFirst++; else if (kind === "month first") monthFirst++;
  }
  return dates < FEWEST || Math.max(dayFirst, monthFirst) < FEWEST || dayFirst && monthFirst ? null : { dayFirst: dayFirst > 0, swapped: dates, texts: dayFirst + monthFirst };
}

/** A sheet with such columns' dates put right, all written alike, and what was done; null where there are none. */
export function sheetWithDaysRight(rows: readonly string[][]): { rows: string[][]; columns: SwappedDays[] } | null {
  const sample = Math.min(rows.length, SAMPLE), width = rows.slice(0, sample).reduce((most, row) => Math.max(most, row.length), 0), found = new Map<number, boolean>(), columns: SwappedDays[] = [];
  for (let at = 0; at < width; at++) {
    if (!columnSwapped(rows, at, sample)) continue;
    const whole = columnSwapped(rows, at, rows.length);
    if (!whole) continue;
    const first = rows.findIndex((row) => kindOf((row[at] ?? "").trim())), name = rows.slice(0, first).map((row) => (row[at] ?? "").trim()).filter(Boolean).pop() ?? "";
    found.set(at, whole.dayFirst);
    columns.push({ column: name, swapped: whole.swapped, texts: whole.texts });
  }
  if (!found.size) return null;
  return {
    columns,
    rows: rows.map((row) => {
      const own = [...row];
      for (const [at, dayFirst] of found) {
        const cell = (own[at] ?? "").trim(), date = DATE_CELL.exec(cell);
        if (date) own[at] = `${date[1]}-${date[3]}-${date[2]}${date[4] ?? ""}`;
        else if (TEXT_DATE.test(cell)) own[at] = looseTimeText(cell, dayFirst)?.replace("T", " ") ?? own[at];
      }
      return own;
    }),
  };
}

/** The same columns of several sheets (one a month) told once. */
export function daysPutRight(columns: readonly SwappedDays[]): SwappedDays[] {
  const byName = new Map<string, SwappedDays>();
  for (const { column, swapped, texts } of columns) { const own = byName.get(column); byName.set(column, { column, swapped: swapped + (own?.swapped ?? 0), texts: texts + (own?.texts ?? 0) }); }
  return [...byName.values()];
}

/** "Excel had read the dates in “Changed” with day and month the wrong way round: …" */
export function swappedDaysText(columns: readonly SwappedDays[]): string {
  const names = columns.map(({ column }) => `“${column}”`), swapped = columns.reduce((sum, column) => sum + column.swapped, 0), texts = columns.reduce((sum, column) => sum + column.texts, 0);
  return `Excel had read the dates${names[0] === "“”" ? "" : ` in ${names.length > 1 ? `${names.slice(0, -1).join(", ")} and ${names.at(-1)}` : names[0]}`} with day and month the wrong way round: ${swapped.toLocaleString("en-US")} were changed over (the 3rd of February became the 2nd of March) and ${texts.toLocaleString("en-US")} were left as text. They are put right here.`;
}
