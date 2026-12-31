// Round LM-C322: some rows from all over a table, where the first ones say too little of it.
//
// A table sorted by a code, a customer or a kind of case has one of them in its first rows. What a column holds is asked
// of rows from its beginning, its middle and its end here, without reading a big file whole.
import { csvHeaderNames, csvRecords } from "./app-logic";

/** Where in a file further rows are read, how much of it at each place, and how many rows of that. */
const PLACES = [0.2, 0.4, 0.6, 0.8, 1], BYTES = 1 << 16, ROWS = 200;
/** Up to this many bytes a file is read whole. */
const WHOLE = 6 * BYTES;

const evenly = <T>(rows: readonly T[], most: number): T[] => rows.length <= most ? [...rows] : Array.from({ length: most }, (_, at) => rows[Math.floor(at * rows.length / most)]);

/** Rows of all parts of a table, with as many cells as it has columns: `width`. Its first line, the header, is not among them. */
export async function rowsAcross(file: File, delimiter: string, width: number): Promise<string[][]> {
  const read = (text: string, cut: boolean) => csvRecords(text, cut, Number.POSITIVE_INFINITY), cells = (records: readonly string[]) => evenly(records, ROWS).map((record) => csvHeaderNames(record, delimiter)).filter((row) => row.length === width);
  if (file.size <= WHOLE) return evenly(read(await file.text(), false).slice(1), ROWS * PLACES.length).map((record) => csvHeaderNames(record, delimiter)).filter((row) => row.length === width);
  const rows: string[][] = [];
  for (const place of PLACES) {
    const to = Math.floor(file.size * place), text = await file.slice(to - BYTES, to).text(), begun = text.indexOf("\n") + 1;
    if (begun) rows.push(...cells(read(text.slice(begun), place < 1)));
  }
  return rows;
}
