// Round LM-C130: numbers and times in the digits of other scripts ("٠٣/٠٣/٢٠٢٥ ٠٨:٣٣", "２０２５年３月３日", "२५०"). No reader of
// times or numbers knows them, so such a table had no times and nothing to add up. Columns of nothing else are written with
// 0 to 9; names and remarks stay as they are.
import { csvDataRows, csvHeaderLine, csvHeaderNames, csvRecords, delimiterForHeader } from "./app-logic";
import { fileRewrittenInPieces } from "./csv-date-time";

/** The zero of each script; its nine other digits follow it. Arabic, Persian and Urdu, Devanagari, Bengali, Thai, full width. */
const ZEROS = [0x660, 0x6f0, 0x966, 0x9e6, 0xe50, 0xff10];
const OTHER_DIGIT = /[\u0660-\u0669\u06f0-\u06f9\u0966-\u096f\u09e6-\u09ef\u0e50-\u0e59\uff10-\uff19]/;
const OTHER_DIGITS = new RegExp(OTHER_DIGIT.source, "g");
const ONLY_NUMBERS = /^[\d\s.,:;/+\-()%\u066a-\u066c\u200e\u200f\uff0e\uff0f\uff1a\uff0d\u5e74\u6708\u65e5]*$/;

/** The text with 0 to 9 for the digits of other scripts, and the points and colons that go with them. */
export const plainDigits = (text: string): string => text.replace(OTHER_DIGITS, (digit) => { const code = digit.charCodeAt(0); return String(code - ZEROS.find((zero) => code >= zero && code < zero + 10)!); })
  .replace(/\u066b/g, ".").replace(/\u066c/g, ",").replace(/\u066a/g, "%").replace(/[\uff0d-\uff0f\uff1a]/g, (mark) => String.fromCharCode(mark.charCodeAt(0) - 0xfee0));

/** The columns that hold nothing but such numbers and times. */
export function otherDigitColumns(names: readonly string[], rows: readonly (readonly string[])[]): number[] {
  return names.flatMap((_, at) => {
    const values = rows.map((row) => (row[at] ?? "").trim()).filter(Boolean);
    return values.some((value) => OTHER_DIGIT.test(value)) && values.filter((value) => ONLY_NUMBERS.test(plainDigits(value))).length >= values.length * 0.9 ? [at] : [];
  });
}

const read = new WeakMap<File, { columns: string[]; example: [string, string] }>();
export function keepPlainDigits(from: File, to: File): void { const found = read.get(from); if (found) read.set(to, found); }

/** The table with those columns in plain digits, or null for one that has none. */
export async function fileWithPlainDigits(file: File, sample: string, truncated: boolean): Promise<File | null> {
  const header = OTHER_DIGIT.test(sample) ? csvHeaderLine(sample) : null;
  if (!header) return null;
  const lines = csvDataRows(sample, truncated, 400), delimiter = delimiterForHeader(file.name, header, lines) ?? ",";
  const names = csvHeaderNames(header, delimiter), rows = lines.map((row) => csvHeaderNames(row, delimiter)), found = otherDigitColumns(names, rows);
  if (!found.length) return null;
  const cell = (value: string) => value.includes(delimiter) || /["\r\n]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value;
  const written = await fileRewrittenInPieces(file, (text) => csvRecords(text, false, Number.POSITIVE_INFINITY).map((record, index) => {
    if (!index || !OTHER_DIGIT.test(record)) return record;
    const values = csvHeaderNames(record, delimiter);
    for (const at of found) if (values[at]) values[at] = plainDigits(values[at]);
    return values.map(cell).join(delimiter);
  }).join("\n") + "\n");
  const example = rows.map((row) => (row[found[0]] ?? "").trim()).find((value) => OTHER_DIGIT.test(value))!;
  read.set(written, { columns: found.map((at) => names[at]), example: [example, plainDigits(example)] });
  return written;
}

/** What is said of a table read so, or null. */
export function plainDigitsText(file: File | null | undefined): string | null {
  const found = file && read.get(file);
  if (!found) return null;
  const shown = found.columns.slice(0, 4).map((name) => `“${name}”`), more = found.columns.length - shown.length;
  return `The digits in ${more ? `${shown.join(", ")} and ${more} more` : shown.join(", ").replace(/, ([^,]*)$/, " and $1")} are read as 0 to 9: “${found.example[0]}” is ${found.example[1]}.`;
}
