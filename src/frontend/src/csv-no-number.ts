// Round LM-C362: the bills without a number in a list of bills.
//
// A bill that came without a number, or whose number nobody typed in, is owed all the same. Such rows have no case and were left out of the log: of 160 unpaid
// bills 4 were missing from what there is to pay, 2,640 in all. In a list with a number for each item a row
// without one is an item of its own, named by the day it was written on and its amount, so that next week's list has it under the same name.
import { csvHeaderNames, csvRecords } from "./app-logic";
import { csvCell } from "./csv-cells";
import { looksLikeDate } from "./csv-column-guess";
import { fileRewrittenInPieces } from "./csv-date-time";
import { itemMarks, itemNumberOf } from "./open-items";

/** The part of the rows that may have none: where many are empty the column says something else, or stands for the rows below it too. */
const MOST = 0.2;
/** Whether rows without a value in the case column are items nobody numbered: the column has the numbers of a list of bills, and the other rows have theirs. */
export function namesBlankRows(names: readonly string[], rows: readonly (readonly string[])[], caseColumn: string | undefined): boolean {
  const at = names.indexOf(caseColumn ?? "");
  return at >= 0 && itemNumberOf(names, caseColumn!) && rows.length > 0 && rows.filter((row) => !(row[at] ?? "").trim()).length <= MOST * rows.length;
}
const filledIn = (cells: readonly string[]) => cells.filter((cell) => cell.trim()).length;
/** The table with "No number (05/20/2026, 543.62)" where `column` is empty, "(2)" behind another of the same; `count`: how many there are. Lines with little in them are no items. */
export async function fileWithRowsNamed(file: File, delimiter: string, column: string): Promise<{ file: File; count: number }> {
  const met = new Map<string, number>();
  let count = 0, header: string[] = [], marks: number[] = [];
  const named = await fileRewrittenInPieces(file, (text) => {
    const records = csvRecords(text, false, Number.POSITIVE_INFINITY);
    return records.map((record, place) => {
      const cells = csvHeaderNames(record, delimiter);
      if (!place) {
        if (!header.length) { header = cells; const rows = records.slice(1, 50).map((own) => csvHeaderNames(own, delimiter)); marks = itemMarks(header, (at) => rows.some((row) => looksLikeDate((row[at] ?? "").trim()))); }
        return record;
      }
      const at = header.indexOf(column);
      if (at < 0 || (cells[at] ?? "").trim() || filledIn(cells) < header.length / 2) return record;
      count++;
      const said = marks.map((mark) => (cells[mark] ?? "").trim()).filter(Boolean).join(", "), name = said ? `No number (${said})` : "No number", times = (met.get(name) ?? 0) + 1;
      met.set(name, times);
      cells[at] = times > 1 ? `${name} (${times})` : name;
      return cells.map((cell) => csvCell(cell, delimiter)).join(delimiter);
    }).join("\n") + "\n";
  });
  return { file: count ? named : file, count };
}
