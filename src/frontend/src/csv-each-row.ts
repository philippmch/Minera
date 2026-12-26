// Round LM-C217: lists whose rows are the cases, with nothing to call them by.
//
// A workshop's list of repairs has the machine, the fault and the days it was reported, begun and done; a list of
// calls or of a hotel's bookings has a dozen columns and one date. No column names the row, so the nearest one that
// comes back was the case: all repairs of "Motor heiß" in one, all calls that took 215 seconds, all guests of week 42.
// Each row is a case of its own here, called by its place in the table.
import { csvHeaderLine, csvHeaderNames, csvRecords } from "./app-logic";
import { caseNamed, looksLikeDate, subjectNamed, surelyStep } from "./csv-column-guess";
import { fileRewrittenInPieces } from "./csv-date-time";
import { changeTime } from "./csv-activity-join";

/** As the case column: none, each row of the table is a case. */
export const EACH_ROW = "\u0000row";

const cellsOf = (rows: readonly (readonly string[])[], at: number) => rows.map((row) => (row[at] ?? "").trim()).filter(Boolean);
const words = (name: string) => name.replace(/([a-z\d])([A-Z])/g, "$1 $2").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();

/** How long, how much or which week: a number under such a name comes back by chance. */
const MEASURE = /(^|[^a-z])(?:amount|price|cost|total|sum|quantity|qty|weight|score|rating|duration|age|percent|rate|nights|hours?|minutes?|seconds?|hrs?|mins?|secs?|betrag|preis|kosten|summe|menge|gewicht|dauer|alter|stunden|minuten|sekunden|eur|usd|gbp|chf)([^a-z]|$)|(^|[^a-z])(?:year|month|week|day|jahr|monat|woche|tag)(?:[ _-]*(?:number|no|nr|num|of[ _-].*))?$/;

/** Whether a column guessed as the case only measures something, so that its values come back by chance. */
export function measuresOnly(names: readonly string[], rows: readonly (readonly string[])[], column: string | undefined): boolean {
  const at = column === undefined ? -1 : names.indexOf(column);
  if (at < 0 || subjectNamed(names[at]) || !MEASURE.test(words(names[at]).trim())) return false;
  const values = cellsOf(rows, at);
  return values.length > 0 && values.filter((value) => /^-?\d+(?:[.,]\d+)?$/.test(value)).length >= values.length * 0.9;
}

/** Dates a row has at least where no column names its case, and how much of the table two of them stand on. */
const DATES = 3, MOSTLY = 0.75;
/**
 * Whether each row goes its own way through three dates or more, in the order of the columns, where no column says a step and
 * none is a case's, by its name or by codes that come again ("PO-1001").
 */
export function rowsWithDates(names: readonly string[], rows: readonly (readonly string[])[], steps: readonly string[], dayFirst: boolean): boolean {
  const at = steps.map((name) => names.indexOf(name)).filter((index) => cellsOf(rows, index).length >= rows.length * 0.2);
  if (rows.length < 5 || at.length < DATES || at.filter((index) => cellsOf(rows, index).length >= rows.length * MOSTLY).length < 2) return false;
  const others = names.map((_, index) => index).filter((index) => !steps.includes(names[index]));
  if (others.some((index) => {
    const values = cellsOf(rows, index), different = new Set(values).size;
    if (values.length < rows.length * 0.5) return false;
    return different > 1 && surelyStep(names[index]) || caseNamed(names[index]) && !looksLikeDate(values[0]) ||
      different >= rows.length * 0.2 && different < values.length && values.filter((value) => /^(?=.*[a-z])(?=.*\d)[\w./-]+$/i.test(value)).length >= values.length * 0.9;
  })) return false;
  let next = 0, forth = 0;
  for (const row of rows) {
    const times = at.map((index) => changeTime((row[index] ?? "").trim(), dayFirst)).filter((time) => !Number.isNaN(time));
    for (let place = 1; place < times.length; place++) { next++; if (times[place] >= times[place - 1]) forth++; }
  }
  return next >= rows.length && forth >= next * 0.9;
}

/** The column a table gets for the number of each row. */
export function rowColumnName(names: readonly string[]): string {
  const taken = new Set(names.map((name) => name.trim().toLowerCase()));
  for (const name of ["Row", "Row number", "Table row"]) if (!taken.has(name.toLowerCase())) return name;
  let next = 2;
  while (taken.has(`row ${next}`)) next++;
  return `Row ${next}`;
}

/** The table with a column more: "Row 1", "Row 2" and so on from the first row below the header. */
export async function fileWithRowNumbers(file: File, delimiter: string): Promise<{ file: File; column: string }> {
  const names = csvHeaderNames(csvHeaderLine(await file.slice(0, 1 << 16).text()) ?? "", delimiter), column = rowColumnName(names);
  let row = 0;
  const written = await fileRewrittenInPieces(file, (text) => csvRecords(text, false, Number.POSITIVE_INFINITY).map((record, at) => {
    const cells = csvHeaderNames(record, delimiter);
    if (at && cells.every((cell) => cell.trim() === "")) return record;
    // A row cut short keeps the new column in its place.
    return `${record}${delimiter.repeat(Math.max(1, at ? names.length - cells.length + 1 : 1))}${at ? `Row ${++row}` : column}`;
  }).join("\n") + "\n");
  return { file: written, column };
}
