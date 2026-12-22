// Round LM-C82: ids Excel shortened.
//
// Excel shows a number of twelve digits or more as "4.90001E+11", and a CSV
// saved from it holds just that: the last digits are gone and different
// orders have one id. The log opened with all of them as one case, without a word.
import { csvDataRows, csvHeaderLine, csvHeaderNames, delimiterForHeader } from "./app-logic";

const SHORTENED = /^\d(?:[.,]\d+)?E\+?\d{2}$/i;
const AMOUNT = /amount|price|total|sum|value|cost|betrag|preis|wert|kosten|summe|importe|montant/i;

export interface ShortenedIds { column: string; example: string }

/** The columns whose values are mostly numbers Excel shortened; amounts are left out. */
export function shortenedIds(names: readonly string[], rows: readonly string[][]): ShortenedIds[] {
  return names.flatMap((column, at) => {
    if (AMOUNT.test(column)) return [];
    const values = rows.map((row) => (row[at] ?? "").trim()).filter(Boolean), short = values.filter((value) => SHORTENED.test(value));
    return short.length >= 2 && short.length >= values.length * 0.5 ? [{ column, example: short[0] }] : [];
  });
}

/** Those of an opened table, by its first rows. */
export async function fileShortenedIds(file: File): Promise<ShortenedIds[]> {
  const sample = await file.slice(0, 1 << 16).text(), header = csvHeaderLine(sample);
  if (!/E\+?\d\d\b/i.test(sample) || !header) return [];
  const rows = csvDataRows(sample, file.size > 1 << 16, 200), delimiter = delimiterForHeader(file.name, header, rows) ?? ",";
  return shortenedIds(csvHeaderNames(header, delimiter), rows.map((row) => csvHeaderNames(row, delimiter)));
}

export function shortenedIdsText(found: readonly ShortenedIds[]): string {
  const [first] = found, more = found.slice(1).map(({ column }) => `“${column}”`);
  return `“${first.column}” holds numbers that Excel shortened when the file was saved (“${first.example}”)${more.length ? `, and so ${more.length === 1 ? "does" : "do"} ${more.join(", ")}` : ""}. Their last digits are gone, so different ids look the same and their events are put into one case. Export the table again without opening it in Excel, or give the column the format “Number” without decimals there before saving it as CSV.`;
}
