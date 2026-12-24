// Round LM-C119: a date with who signed it in one cell.
//
//   Invoice  Received       Checked        Approved
//   INV-001  AB 03-02-2025  JK 05-02-2025  05-02-2025 MS
//
// On paper forms and the sheets that followed them, whoever did a step puts
// their initials beside the day. None of the columns was a date, so the
// table opened with nothing in it but one of them. The day stays in its
// column now, and who signed it stands in one of its own ("Checked by"),
// which is read as who did the step.

import { csvDataRows, csvHeaderLine, csvHeaderNames, delimiterForHeader } from "./app-logic";
import { fileRewrittenInPieces } from "./csv-date-time";

const DAY = String.raw`(?:\d{1,2}\.\d{1,2}\.(?!\d)|\d{1,2}[-./]\d{1,2}[-./]\d{2,4}|\d{4}-\d{1,2}-\d{1,2})(?:[ T]\d{1,2}:\d{2}(?::\d{2})?)?`;
/** "AB", "A.B.", "J. Smith", "Anna Bakker". */
const WHO = String.raw`\p{Lu}[\p{L}'’-]*\.?(?:\s?\p{Lu}[\p{L}'’-]*\.?){0,2}`;
const BEFORE = new RegExp(`^\\(?(${WHO})\\)?[\\s,;:/-]+(${DAY})$`, "u"), AFTER = new RegExp(`^(${DAY})[\\s,;:/-]+\\(?(${WHO})\\)?$`, "u");
/** Words beside a date that say something of the time: a day, a month, a zone, half of the day, a quarter. */
const OF_TIME = /^(mon|tue|wed|thu|fri|sat|sun|mo|di|mi|do|fr|sa|so|ma|wo|vr|za|zo|lun|mar|mer|jeu|ven|sam|dim|jan|feb|apr|may|jun|jul|aug|sep|oct|nov|dec|am|pm|utc|gmt|cet|cest|mez|mesz|est|edt|pst|pdt|cst|cdt|mst|mdt|bst|ist|jst|z|uhr|kw|week|[a-z]*day|[a-z]*tag|[a-z]*dag)$/i;
/** Or of the date itself: "Due 03.02.2025", "Open", "OK 03.02.2025". */
const OF_DATE = /^(due|by|on|since|until|till|from|to|bis|von|am|seit|ab|tot|van|op|est\.?|ca\.?|approx\.?|ok|yes|no|done|open|new|n\/a|tbd|planned|plan|actual|started?|ended?|ja|nein|nee|erledigt|offen|geplant|gereed)$/i;

/** Two capitals are somebody's initials, though "ab" and "mo" are words: but for "AM", "PM", "KW" and "OK". */
const INITIALS = /^(?!AM|PM|KW|OK|NO|TO|BY)\p{Lu}{2}$/u;

/** "AB 03-02-2025" as its day and who signed it, or null. */
export function signedDate(value: string): { date: string; who: string } | null {
  const before = BEFORE.exec(value), after = before ? null : AFTER.exec(value);
  const who = before?.[1] ?? after?.[2];
  if (!who || who.length > 40 || who.split(/\s+/).some((word) => (OF_TIME.test(word) || OF_DATE.test(word)) && !INITIALS.test(word))) return null;
  return { date: before?.[2] ?? after![1], who };
}

/** "Checked" -> "Checked by", "Approval Date" -> "Approval by", "Datum besluit" -> "Datum besluit by": a name the table has not. */
function signerName(name: string, taken: Set<string>): string {
  const stem = name.trim().replace(/[\s_-]+(date|datum|on|at|am|signature|sign-?off)$/i, "").trim() || name.trim();
  for (let index = 1; ; index++) {
    const made = `${/^(date|datum|day|when|timestamp|signed|signature)$/i.test(stem) ? "Signed" : stem} by${index > 1 ? ` ${index}` : ""}`;
    if (!taken.has(made.toLowerCase())) { taken.add(made.toLowerCase()); return made; }
  }
}

/** The columns that hold signed dates: most of their values, and none of them more than a few who signed nothing else. */
export function signedDateColumns(rows: readonly string[][], width: number): number[] {
  return Array.from({ length: width }, (_, at) => at).filter((at) => {
    const values = rows.map((row) => (row[at] ?? "").trim()).filter(Boolean), signed = values.flatMap((value) => signedDate(value) ?? []);
    if (values.length < 3 || signed.length < values.length * 0.6) return false;
    // Whoever signs does so again and again; a name on each row ("Smith 03.02.1970") is what the row is of.
    return signed.length < 8 || new Set(signed.map((item) => item.who)).size <= signed.length * 0.5;
  });
}

/** Round LM-C149: "Anna Kern 2025-03-03" under "case" is a day of hers, as cases are named that were made of pauses: read as a signed date, everybody's day was one case. */
const CASE = /^case(?:[ _-]?(?:id|name|\d+))?$/i;

const signedNames = new WeakMap<File, string[]>();
export function keepSignedDates(from: File, to: File): void { const names = signedNames.get(from); if (names) signedNames.set(to, names); }

/** The file with who signed each date in a column of its own, or null where no dates are signed. */
export async function fileWithSignedDates(file: File, sample: string, truncated: boolean): Promise<File | null> {
  const header = csvHeaderLine(sample);
  if (!header) return null;
  const records = csvDataRows(sample, truncated, 400), delimiter = delimiterForHeader(file.name, header, records.slice(0, 200)) ?? ",";
  const names = csvHeaderNames(header, delimiter), columns = signedDateColumns(records.map((row) => csvHeaderNames(row, delimiter)), names.length).filter((at) => !CASE.test(names[at].trim()));
  if (!columns.length) return null;
  const taken = new Set(names.map((name) => name.trim().toLowerCase())), made = columns.map((at) => signerName(names[at], taken));
  const cell = (value: string) => value.includes(delimiter) || /["\r\n]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value;
  const written = await fileRewrittenInPieces(file, (text) => {
    const rows = csvDataRows(text, false, Infinity).map((record) => {
      const row = Array.from(csvHeaderNames(record, delimiter)), signers = columns.map((at) => {
        const signed = signedDate((row[at] ?? "").trim());
        if (signed) row[at] = signed.date;
        return signed?.who ?? "";
      });
      while (row.length < names.length) row.push("");
      return [...row, ...signers].map(cell).join(delimiter);
    });
    return [[...names, ...made].map(cell).join(delimiter), ...rows, ""].join("\n");
  });
  signedNames.set(written, columns.map((at) => names[at].trim()));
  return written;
}

/** "“Checked” and “Approved” hold a date and who signed it: …" */
export function signedDatesText(file: File | null | undefined): string {
  const names = file && signedNames.get(file);
  if (!names) return "";
  const quoted = names.slice(0, 4).map((name) => `“${name}”`), rest = names.length - quoted.length;
  if (rest) quoted.push(`${rest} more`);
  const list = quoted.length < 2 ? quoted.join("") : `${quoted.slice(0, -1).join(", ")} and ${quoted[quoted.length - 1]}`;
  return `${list} ${names.length === 1 ? "holds" : "hold"} a date together with who signed it. The date is read as the time of the step, the name or initials as who did it.`;
}
