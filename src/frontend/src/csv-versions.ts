// Round LM-C132: documents named with their version.
//
// The audit trail of a document system (Veeva Vault, MasterControl, SharePoint, a drawing office) writes "SOP-70421 (v0.1)",
// "DRW-100 Rev B" or "Contract Acme_v2.docx" on each row. Every version was a case of its own, so no case had more than a
// step or two, or the document was not taken for the case at all. The name without its version stands in the column, and
// the version in one of its own.
import { csvDataRows, csvHeaderLine, csvHeaderNames, csvRecords, delimiterForHeader } from "./app-logic";
import { fileRewrittenInPieces } from "./csv-date-time";

const VERSIONED = /^(.{3,}?)(?:\s*[([]\s*|[\s,;_-]+)((?:v|ver|vers|version|versión|versione|versie)\.?\s?\d+(?:\.\d+)*|(?:rev|revision|révision|revisión|revisione|revisie)\.?\s?(?:\d+(?:\.\d+)*|[A-Z]))\s*[)\]]?(\.[a-z][a-z\d]{1,4})?$/i;
/** "SOP-70421 (v0.1)" as "SOP-70421" and "v0.1"; null for a name without a version. */
export function withoutVersion(text: string): { name: string; version: string } | null {
  const found = VERSIONED.exec(text.trim());
  return found && { name: found[1] + (found[3] ?? ""), version: found[2] };
}

/** Documents at least, and how many versions they must have on average: a program's name with its version is the same on every row. */
const DOCUMENTS = 5, VERSIONS = 1.3;
/** The columns whose texts are names with versions, several of each. */
export function versionedColumns(names: readonly string[], rows: readonly (readonly string[])[]): number[] {
  return names.flatMap((_, at) => {
    const values = rows.map((row) => (row[at] ?? "").trim()).filter(Boolean), found = values.map(withoutVersion);
    if (values.length < 10 || found.filter(Boolean).length < values.length * 0.9) return [];
    const documents = new Set(found.map((one, index) => one?.name ?? values[index])).size;
    return documents >= DOCUMENTS && new Set(values).size >= documents * VERSIONS ? [at] : [];
  });
}

const read = new WeakMap<File, { columns: string[]; example: [string, string] }>();
export function keepVersions(from: File, to: File): void { const found = read.get(from); if (found) read.set(to, found); }

/** The table with the versions of its documents in columns of their own, or null for one that names none. */
export async function fileWithVersionsApart(file: File, sample: string, truncated: boolean): Promise<File | null> {
  const header = csvHeaderLine(sample);
  if (!header) return null;
  const lines = csvDataRows(sample, truncated, 400), delimiter = delimiterForHeader(file.name, header, lines) ?? ",";
  const names = csvHeaderNames(header, delimiter), rows = lines.map((row) => csvHeaderNames(row, delimiter)), found = versionedColumns(names, rows);
  if (!found.length) return null;
  const cell = (value: string) => value.includes(delimiter) || /["\r\n]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value;
  const own = (name: string) => { let column = `${name.trim()} (version)`; for (let n = 2; names.includes(column); n++) column = `${name.trim()} (version ${n})`; return column; };
  const written = await fileRewrittenInPieces(file, (text) => csvRecords(text, false, Number.POSITIVE_INFINITY).map((record, index) => {
    const values = csvHeaderNames(record, delimiter);
    if (index && values.length === 1) return record;
    while (values.length < names.length) values.push("");
    for (const at of found) {
      const apart = index ? withoutVersion(values[at]) : null;
      values.push(index ? apart?.version ?? "" : own(names[at]));
      if (apart) values[at] = apart.name;
    }
    return values.map(cell).join(delimiter);
  }).join("\n") + "\n");
  const example = rows.map((row) => (row[found[0]] ?? "").trim()).find((value) => withoutVersion(value))!;
  read.set(written, { columns: found.map((at) => names[at].trim()), example: [example, withoutVersion(example)!.name] });
  return written;
}

/** What is said of a table read so, or null. */
export function versionsText(file: File | null | undefined): string | null {
  const found = file && read.get(file);
  if (!found) return null;
  const which = found.columns.map((name) => `“${name}”`).join(" and ");
  return `${which} ${found.columns.length === 1 ? "names" : "name"} each document with its version; the version stands in a column of its own, so all versions of a document are one case: “${found.example[0]}” is “${found.example[1]}”.`;
}
