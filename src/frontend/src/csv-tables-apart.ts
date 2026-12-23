// Round LM-C120: two tables in one text file, as a workbook has them on one sheet (sheet-layout.ts).
//
//   Orders                          Many systems write a report so: the orders, an empty line, and their steps under
//   Order;Customer;Amount           a header of their own. The file opened with the customers as the steps, and
//   O-1;Berg;120                    nothing of the second table.
//
//   Steps
//   Order;Step;Date
import { csvHeaderNames } from "./app-logic";
import { markSheetLayout, tablesOfSheet } from "./sheet-layout";
import { inSlices } from "./slices";
import { sheetsTableSlices } from "./xlsx-table";

/** A report kept so is a small one. */
const LARGEST = 4 << 20;

/** The one table made of a text file's tables, or null for a file of one. */
export async function fileOfTablesApart(file: File, sample: string): Promise<File | null> {
  // An empty line, or one with a title alone, before more rows: nothing else is looked at whole.
  if (file.size > LARGEST || !/\n[ \t,;|]*\r?\n[^\n]*\S/.test(sample) && file.size <= sample.length) return null;
  const lines = (await file.text()).replace(/^\uFEFF/, "").split(/\r?\n/);
  // A text over several lines cannot be parted line by line.
  if (lines.some((line) => (line.split('"').length - 1) % 2)) return null;
  const delimiter = [",", ";", "\t", "|"].reduce((best, one) => lines.filter((line) => line.includes(one)).length > lines.filter((line) => line.includes(best)).length ? one : best);
  const rows = lines.map((line) => [...csvHeaderNames(line, delimiter)]), tables = tablesOfSheet(rows);
  if (!tables || tables.reduce((sum, table) => sum + table.length, 0) < rows.length * 0.5) return null;
  const filled = rows.map((row) => row.filter((cell) => cell.trim()).length), key = (row: readonly string[]) => row.join("\0");
  // Below an ordinary row a line of words is one of the table, not the header of another.
  if (tables.slice(1).some((table) => { const at = rows.findIndex((row) => key(row) === key(table[0])); return at < 1 || filled[at - 1] > 1; })) return null;
  const read = await inSlices(sheetsTableSlices([{ name: file.name.replace(/\.\w+$/, ""), hidden: false, rows }]));
  if (!read.layout?.tables || read.opened.length === 0) return null;
  const table = new File(read.parts, file.name.replace(/\.(tsv|txt)$/i, ".csv"), { type: "text/csv", lastModified: file.lastModified });
  markSheetLayout(table, read.layout);
  return table;
}
