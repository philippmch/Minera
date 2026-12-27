// Round LM-C236: who did a step, with the first and the last name in columns of their own (Harvest's and many staff systems').
//
// "First Name" says little by itself and two people share one, so nobody was found who did the steps. Both are read as one
// column beside them, where the steps of a case are done by several people; a customer's name stays as it is.
import { csvDataRows, csvHeaderLine, csvHeaderNames, csvRecords, delimiterForHeader, suggestCsvColumns } from "./app-logic";
import { caseLevelDate, guessCsvRoles } from "./csv-column-guess";
import { fileRewrittenInPieces } from "./csv-date-time";

const FIRST = /^(?:(?:user|employee|agent|staff|person)[ _-]?)?(?:first|given|fore)[ _-]?name$|^vorname$|^prénom$|^prenom$|^nombre$|^voornaam$|^fornavn$|^förnamn$/i;
const LAST = /^(?:(?:user|employee|agent|staff|person)[ _-]?)?(?:last|family|sur)[ _-]?name$|^nachname$|^nom$|^apellidos?$|^achternaam$|^etternavn$|^efternavn$|^efternamn$/i;

/**
 * Round LM-C240: the other half of a name where the cases are people by one of the two ("Nom" beside "Prénom", "Student Last Name" beside
 * "Student First Name") and one half stands for several of them; two Wolfs were one patient.
 */
export function otherHalfOfName(names: readonly string[], rows: readonly (readonly string[])[], column: string): string | null {
  const half = (name: string): [string, RegExp] | null => {
    const [, whose = "", own] = /^(?:(patient|student|client|customer|member|candidate|applicant|participant|guest|contact)(?:'?s)?[ _-]+)?(.+)$/i.exec(name.trim()) ?? [];
    return own === undefined ? null : LAST.test(own) ? [whose.toLowerCase(), FIRST] : FIRST.test(own) ? [whose.toLowerCase(), LAST] : null;
  };
  const mine = half(column), at = names.indexOf(column);
  if (!mine || at < 0) return null;
  const other = names.findIndex((name, index) => { const its = index === at ? null : half(name); return its !== null && its[0] === mine[0] && its[1] !== mine[1]; });
  if (other < 0) return null;
  const halves = new Map<string, Set<string>>();
  for (const row of rows) {
    const one = (row[at] ?? "").trim(), two = (row[other] ?? "").trim();
    if (one && two) halves.set(one, (halves.get(one) ?? new Set()).add(two));
  }
  return [...halves.values()].some((others) => others.size > 1) ? names[other] : null;
}

const read = new WeakMap<File, string>();
export function keepSplitNames(from: File, to: File): void { const found = read.get(from); if (found) read.set(to, found); }
/** What is said of a table read so, or null. */
export const splitNamesText = (file: File | null | undefined): string | null => (file && read.get(file)) ?? null;

const cell = (value: string, delimiter: string) => value.includes(delimiter) || /["\r\n]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value;

/** The table with the whole names in a column of their own; null for one that names who did its steps otherwise, or nobody. */
export async function fileWithWholeNames(file: File, sample: string, truncated: boolean): Promise<File | null> {
  const header = csvHeaderLine(sample);
  if (!header) return null;
  const lines = csvDataRows(sample, truncated, 400), delimiter = delimiterForHeader(file.name, header, lines) ?? ",", names = csvHeaderNames(header, delimiter);
  const first = names.findIndex((name) => FIRST.test(name.trim())), last = names.findIndex((name) => LAST.test(name.trim()));
  if (first < 0 || last < 0 || lines.length < 10) return null;
  const rows = lines.map((line) => csvHeaderNames(line, delimiter)), roles = { ...guessCsvRoles(names, rows), ...suggestCsvColumns(names) }, caseIndex = names.indexOf(roles.caseColumn ?? "");
  if (caseIndex < 0 || caseIndex === first || caseIndex === last || roles.resourceColumn && roles.resourceColumn !== names[first] && roles.resourceColumn !== names[last]) return null;
  if (rows.filter((row) => row[first]?.trim() && row[last]?.trim()).length < rows.length * 0.8 || caseLevelDate(rows, caseIndex, last) || new Set(rows.map((row) => row[last])).size < 2) return null;
  const column = ["Employee", "Person", "Full name", "Who"].find((name) => !names.some((other) => other.trim().toLowerCase().replace(/\?$/, "") === name.toLowerCase()));
  if (!column) return null;
  const written = await fileRewrittenInPieces(file, (text) => csvRecords(text, false, Number.POSITIVE_INFINITY).map((record, row) => {
    const values = csvHeaderNames(record, delimiter);
    if (row > 0 && values.length === 1) return record;
    while (values.length < names.length) values.push("");
    values.push(row === 0 ? column : [values[first], values[last]].map((part) => part.trim()).filter(Boolean).join(" "));
    return values.map((value) => cell(value, delimiter)).join(delimiter);
  }).join("\n") + "\n");
  read.set(written, `“${names[first].trim()}” and “${names[last].trim()}” are read as one, under “${column}”, for who did each step.`);
  return written;
}
