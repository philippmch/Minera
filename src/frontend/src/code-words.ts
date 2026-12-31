// Round LM-C315: steps written in codes that are known the world over, read in their words from the start.
//
//   EBELN       BWART  BUDAT       |  AWB No        Status  Date/Time  |  UETR      TxSts  StsRsn
//   4500017001  103    20250204    |  020-41681838  RCS     12MAR1435  |  9f767c45  ACSP   G002
//
// The log opened with "103" and "RCS" on the map, and a note offered their words: a click and a second reading for what nobody wants
// otherwise. Where the column is surely SAP's, air cargo's, the banks' or public buyers' (its name says so, or a code nothing else
// has, and nearly every value is known), the words stand in a column of their own that is taken as the step. The codes stay beside it.
import { csvDataRows, csvHeaderLine, csvHeaderNames, delimiterForHeader, suggestCsvColumns } from "./app-logic";
import { codeNameColumn, guessCsvRoles } from "./csv-column-guess";
import { CellRows } from "./csv-cells";
import { differentTexts } from "./csv-step-texts";
import { surelyCoded, wordsKnownAs } from "./sap-codes";
import { sharedBeginnings, withoutBeginning, type Beginnings } from "./shared-beginnings";
import { tableJob } from "./table-jobs";
import { fileRewrittenBy } from "./table-work";

const IN_WORDS = " (in words)", ROWS = 20, CODES_NAMED = 60;
export const wordsColumn = (name: string): string => `${name.trim()}${IN_WORDS}`;

/** Why a bank holds a payment that is "in process", in the column beside it: SWIFT's own reasons. */
const REASON = /^(?:sts|status)?[ _.-]?(?:rsn|reason)(?:[ _.-]?(?:cd|code))?$/i;
const REASONS: Readonly<Record<string, string>> = { G000: "Passed to the next bank", G001: "Passed to a bank that does not report", G002: "Held for a check by the bank", G003: "Waiting for documents", G004: "Waiting for cover" };
const IN_PROCESS = "Settlement in process";

export interface CodeWords { at: number; what: string; /** Each code of the sample with its words, to say so. */ named: [string, string][]; /** The column with the reasons of a payment's status. */ reason?: number; /** Round LM-C317: the column holds names that all begin alike, not codes. */ alike?: Beginnings }

/** Columns of codes that stand beside a better one. */
const BESIDES = /^bwart$|^exec[ _-]?type$|150$/i;

/** The words of a code, with a payment's reason where that says more. */
export function stepInWords(words: (cell: string) => string, code: string, reason = ""): string {
  const said = words(code);
  return said === IN_PROCESS ? REASONS[reason.trim().toUpperCase()] ?? said : said;
}

/** Round LM-C317: the column of steps that all begin alike ("com.acme.sales.order.placed.v1"), where most come back. */
function beginningsColumn(names: readonly string[], rows: readonly string[][], named: string | undefined): CodeWords | null {
  const at = names.indexOf(named ?? guessCsvRoles(names, rows).activityColumn ?? ""), values = at < 0 ? [] : rows.map((row) => (row[at] ?? "").trim()).filter(Boolean), different = new Set(values);
  const alike = values.length >= rows.length * 0.9 && different.size * 3 <= values.length ? sharedBeginnings([...different]) : null;
  return alike && { at, what: "", named: namedBy(alike, [...different]), alike };
}
const namedBy = (alike: Beginnings, values: readonly string[]): [string, string][] => values.slice(0, CODES_NAMED).map((value) => [value, withoutBeginning(value, alike)]);

/** The column of codes that says what each row was; null where another says it in words. */
export function codeWords(names: readonly string[], rows: readonly string[][]): CodeWords | null {
  if (rows.length < ROWS || names.some((name) => name.endsWith(IN_WORDS) || name === "concept:name")) return null;
  const named = suggestCsvColumns(names).activityColumn, value = (row: readonly string[], at: number) => (row[at] ?? "").trim();
  const found = names.flatMap((name, at) => {
    if (named !== undefined && named !== name) return [];
    const values = rows.map((row) => value(row, at)).filter(Boolean), coded = values.length >= rows.length * 0.9 ? surelyCoded(name, values, names) : null;
    return coded && codeNameColumn(names, rows, name) === undefined ? [{ at, coded, values }] : [];
  });
  // A purchase order's history has the movement types too, of its goods alone: what fills every row comes before. Round LM-C326: and what an order has come to before what a message about it was.
  const best = found.sort((a, b) => b.values.length - a.values.length || Number(BESIDES.test(names[a.at])) - Number(BESIDES.test(names[b.at])))[0];
  if (!best) return beginningsColumn(names, rows, named);
  const { at, coded } = best, reason = names.findIndex((name, index) => index !== at && REASON.test(name.trim()) && rows.some((row) => value(row, index).toUpperCase() in REASONS));
  const codes = [...new Set(best.values)].slice(0, CODES_NAMED);
  return { at, what: coded.what, named: codes.map((code) => [code.replace(/^\[(.*)\]$/, "$1"), coded.words(code)] as [string, string]).filter(([code, word]) => word !== code), ...(reason < 0 ? {} : { reason }) };
}

/** The table as its other columns are guessed by: without the codes and their words, nor what is another on every row; null for a table without. */
export function withoutCodeWords(names: readonly string[], rows: readonly string[][]): { names: string[]; rows: string[][]; words: string; code: string } | null {
  const words = names.at(-1);
  if (!words?.endsWith(IN_WORDS)) return null;
  const code = names.find((name) => wordsColumn(name) === words);
  return code === undefined ? null : { names: names.slice(0, -1), rows: rows.map((row) => row.slice(0, names.length - 1)), words, code };
}

const read = new WeakMap<File, string>();
export function keepCodeWords(from: File, to: File): void { const found = read.get(from); if (found) read.set(to, found); }
/** What is said of a table read so, or null. */
export const codeWordsText = (file: File | null | undefined): string | null => (file && read.get(file)) ?? null;

const codeWordsJob = tableJob("codes in words", ({ delimiter, found: { at, reason, what, alike }, name, width }: { delimiter: string; found: CodeWords; name: string; width: number }) => {
  const words = alike ? (value: string) => withoutBeginning(value, alike) : wordsKnownAs(what), order = [...new Set([at, ...(reason === undefined ? [] : [reason]), width - 1])].sort((a, b) => a - b), place = order.indexOf(at), why = reason === undefined ? -1 : order.indexOf(reason);
  return (text) => {
    const rows = new CellRows(text, delimiter, order);
    while (rows.next()) {
      if (rows.index === 0) rows.insert([wordsColumn(name)]);
      else if (rows.single) rows.keep();
      else rows.insert([stepInWords(words, (rows.cell(place) ?? "").trim(), why < 0 ? "" : rows.cell(why) ?? "")]);
    }
    return rows.written();
  };
});

/** The table with its codes in words, in a column of their own; null for a table without such codes. */
export async function fileWithCodeWords(file: File, sample: string, truncated: boolean): Promise<File | null> {
  const header = csvHeaderLine(sample);
  if (!header) return null;
  const lines = csvDataRows(sample, truncated, 400), delimiter = delimiterForHeader(file.name, header, lines) ?? ",", names = csvHeaderNames(header, delimiter), found = codeWords(names, lines.map((line) => csvHeaderNames(line, delimiter)));
  if (!found) return null;
  if (found.alike) {
    // Further down there may be names that begin otherwise, or that two of would be called the same.
    const all = await differentTexts(file, delimiter, found.at), alike = sharedBeginnings(all);
    if (!alike) return null;
    Object.assign(found, { alike, named: namedBy(alike, all) });
  }
  const name = names[found.at], written = await fileRewrittenBy(file, codeWordsJob, { delimiter, found, name, width: names.length }), shown = found.named.slice(0, 2).map(([code, word]) => `“${code}” is “${word}”`).join(", ");
  if (found.alike) read.set(written, `The steps in “${name.trim()}” are written as programs name them (“${found.named[0][0]}”). They are called by what tells them apart, as “${wordsColumn(name)}” (${found.named.slice(0, 3).map(([, word]) => `“${word}”`).join(", ")}${found.named.length > 3 ? " …" : ""}). To see the whole names instead, choose “${name.trim()}” as the activity.`);
  else read.set(written, `“${name.trim()}” holds ${found.what}. They are read in words, as “${wordsColumn(name)}” (${shown}${found.named.length > 2 ? " …" : ""}). To see the codes instead, choose “${name.trim()}” as the activity.`);
  return written;
}
