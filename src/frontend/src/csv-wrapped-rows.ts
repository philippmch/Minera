// Round LM-C82: a table whose every line is one quoted field.
//
// A CSV opened in Excel with the wrong separator and saved again has each of its rows in one cell: "a,b,c" in
// quotes, the quotes inside doubled. It has one column, and nothing could be chosen as the case or the step.
import { completeRecordsEnd } from "./csv-date-time";
import { csvHeaderNames, csvRecords, delimiterForHeader } from "./app-logic";
import { nextTurn } from "./slices";

/** The line inside a record that is one quoted field (empty cells after it left out), or null. */
export function unwrappedRow(record: string): string | null {
  const text = record.trim().replace(/[,;\t]+$/, "");
  if (text.length < 2 || text[0] !== '"' || text[text.length - 1] !== '"') return null;
  const inside = text.slice(1, -1);
  return /(?:^|[^"])(?:"")*"(?!")/.test(inside) ? null : inside.replace(/""/g, '"');
}

/** Whether the records are rows wrapped whole in quotes: each one field, of the same two columns or more once unwrapped. */
export function wrappedRows(name: string, records: readonly string[]): boolean {
  if (records.length < 2) return false;
  const rows: string[] = [];
  for (const record of records) { const row = unwrappedRow(record); if (row === null) return false; rows.push(row); }
  const delimiter = delimiterForHeader(name, rows[0], rows.slice(1)) ?? ",", width = csvHeaderNames(rows[0], delimiter).length;
  return width > 1 && rows.filter((row) => csvHeaderNames(row, delimiter).length === width).length >= rows.length * 0.9;
}

/** The table with its rows out of their quotes, or null for any other. */
export async function fileWithoutWrappedRows(file: File, signal?: AbortSignal): Promise<File | null> {
  const head = await file.slice(0, 1 << 16).text();
  if (!/^\uFEFF?\s*"/.test(head) || !wrappedRows(file.name, csvRecords(head, file.size > 1 << 16, 40))) return null;
  const parts: string[] = [], reader = file.stream().pipeThrough(new TextDecoderStream()).getReader();
  let carry = "";
  const take = (text: string) => { parts.push(csvRecords(text, false, Number.POSITIVE_INFINITY).map((record) => `${unwrappedRow(record) ?? record}\n`).join("")); };
  for (;;) {
    const { done, value } = await reader.read();
    signal?.throwIfAborted();
    if (done) break;
    carry += value;
    if (carry.length < 1 << 22) continue;
    const end = completeRecordsEnd(carry);
    if (!end) continue;
    take(carry.slice(0, end));
    carry = carry.slice(end);
    await nextTurn();
  }
  take(carry);
  return new File(parts, file.name, { type: file.type || "text/csv", lastModified: file.lastModified });
}
