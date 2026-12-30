// Round LM-C132: documents named with their version.
//
// The audit trail of a document system (Veeva Vault, MasterControl, SharePoint, a drawing office) writes "SOP-70421 (v0.1)",
// "DRW-100 Rev B" or "Contract Acme_v2.docx" on each row. Every version was a case of its own, so no case had more than a
// step or two, or the document was not taken for the case at all. The name without its version stands in the column, and
// the version in one of its own.
import { csvDataRows, csvHeaderLine, csvHeaderNames, csvRecords, delimiterForHeader } from "./app-logic";
import { caseNamed, subjectNamed } from "./csv-column-guess";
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

const REVISED = /^(.*\d.*?)[ ._/-]([rv]\d{1,2})$/i;
/** Round LM-C312: "JCP-2024-0002.R1" as "JCP-2024-0002" and "R1"; null for a number that ends otherwise. */
export function withoutRevision(text: string): { name: string; version: string } | null {
  const found = REVISED.exec(text.trim());
  return found ? { name: found[1], version: found[2] } : withoutVersion(text);
}
/** Rows with a revision and numbers that have some, at least, and the part of these that stand without one as well. */
const REVISIONS = 5, REVISED_NUMBERS = 3, FIRST_TOO = 0.8;
/**
 * Round LM-C312: columns whose numbers get an ending only when something comes back: a journal's manuscripts ("JCP-2024-0002", then
 * "JCP-2024-0002.R1"), quotes and drawings. Each round was a case of its own, so nothing said how long a paper takes or how often it is sent back.
 */
export function revisedColumns(names: readonly string[], rows: readonly (readonly string[])[]): number[] {
  return names.flatMap((name, at) => {
    if (!caseNamed(name) && !subjectNamed(name)) return [];
    const values = rows.map((row) => (row[at] ?? "").trim()).filter(Boolean), all = new Set(values), found = values.flatMap((value) => withoutRevision(value) ?? []), numbers = new Set(found.map((one) => one.name));
    return found.length >= REVISIONS && found.length <= values.length * 0.8 && numbers.size >= REVISED_NUMBERS && [...numbers].filter((number) => all.has(number)).length >= numbers.size * FIRST_TOO ? [at] : [];
  });
}

const ENDING = /^(.*[\p{L}\d])([;|/:_.-])([A-Z]{0,2}\d{1,3})$/u, LABEL = /bar ?code|\bscan(?:ned)?\b|label|sample|specimen|container|\bqr\b|probe|\blot\b|\bpiece\b/i;
/** Parts at least, how many of the things they are of must be there by themselves too, how many of those have parts, and how many rows a part has on average. */
const PARTS = 20, WHOLES = 5, WHOLE_TOO = 0.9, PARTED = 0.25, PART_ROWS = 1.5;
export interface PartsColumn { at: number; mark: string; /** How many of the marks the longer numbers have. */ marks: number }
const marksIn = (value: string, mark: string) => value.split(mark).length - 1;
/**
 * Round LM-C314: labels that get a further number when something is made of them: a laboratory scans the block "S25-01000;A1" until it is cut, and
 * from then on its slides "S25-01000;A1;1". They were cases of their own, so half of them ended before the cut and the others began with it.
 */
export function partsColumn(names: readonly string[], rows: readonly (readonly string[])[]): PartsColumn | null {
  for (const [at, name] of names.entries()) {
    if (!caseNamed(name) && !subjectNamed(name) && !LABEL.test(name)) continue;
    const values = rows.map((row) => (row[at] ?? "").trim()).filter(Boolean), all = new Set(values), parts = values.flatMap((value) => { const own = ENDING.exec(value); return own && all.has(own[1]) ? [own] : []; }), mark = parts[0]?.[2];
    if (parts.length < PARTS || parts.some((own) => own[2] !== mark)) continue;
    const marks = marksIn(parts[0][0], mark), wholes = new Set(parts.map((own) => own[1])), longer = [...all].filter((value) => marksIn(value, mark) === marks), shorter = [...all].filter((value) => marksIn(value, mark) === marks - 1);
    // All numbers are written in one of the two ways, and those with the further number belong to one without it.
    if (longer.length + shorter.length < all.size || longer.filter((value) => all.has(ENDING.exec(value)?.[1] ?? "")).length < longer.length * WHOLE_TOO) continue;
    if (wholes.size >= WHOLES && wholes.size >= shorter.length * PARTED && parts.length >= longer.length * PART_ROWS) return { at, mark, marks };
  }
  return null;
}
/** "S25-01000;A1;1" as "S25-01000;A1" and "1"; null for one that is whole. */
export function withoutPart(text: string, { mark, marks }: PartsColumn): { name: string; version: string } | null {
  const value = text.trim(), at = marksIn(value, mark) === marks ? value.lastIndexOf(mark) : -1;
  return at < 0 ? null : { name: value.slice(0, at), version: value.slice(at + 1) };
}

const read = new WeakMap<File, { columns: string[]; example: [string, string]; revised?: boolean; parts?: boolean }>();
export function keepVersions(from: File, to: File): void { const found = read.get(from); if (found) read.set(to, found); }

/** What the column of the versions of `name` is called. */
export const versionColumn = (name: string) => `${name.trim()} (version)`;

const partColumn = (name: string) => `${name.trim()} (part)`;

/** The table with the versions of its documents in columns of their own, or null for one that names none. */
export async function fileWithVersionsApart(file: File, sample: string, truncated: boolean): Promise<File | null> {
  const header = csvHeaderLine(sample);
  if (!header) return null;
  const lines = csvDataRows(sample, truncated, 400), delimiter = delimiterForHeader(file.name, header, lines) ?? ",";
  const names = csvHeaderNames(header, delimiter), rows = lines.map((row) => csvHeaderNames(row, delimiter)), versioned = versionedColumns(names, rows), revised = versioned.length ? [] : revisedColumns(names, rows);
  const parts = versioned.length || revised.length ? null : partsColumn(names, rows), found = versioned.length ? versioned : parts ? [parts.at] : revised;
  if (!found.length) return null;
  const parted = parts ? (text: string) => withoutPart(text, parts) : revised.length ? withoutRevision : withoutVersion;
  const cell = (value: string) => value.includes(delimiter) || /["\r\n]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value;
  const own = (name: string) => { const called = parts ? "part" : "version"; let column = parts ? partColumn(name) : versionColumn(name); for (let n = 2; names.includes(column); n++) column = `${name.trim()} (${called} ${n})`; return column; };
  const written = await fileRewrittenInPieces(file, (text) => csvRecords(text, false, Number.POSITIVE_INFINITY).map((record, index) => {
    const values = csvHeaderNames(record, delimiter);
    if (index && values.length === 1) return record;
    while (values.length < names.length) values.push("");
    for (const at of found) {
      const apart = index ? parted(values[at]) : null;
      values.push(index ? apart?.version ?? "" : own(names[at]));
      if (apart) values[at] = apart.name;
    }
    return values.map(cell).join(delimiter);
  }).join("\n") + "\n");
  const example = rows.map((row) => (row[found[0]] ?? "").trim()).find((value) => parted(value))!;
  read.set(written, { columns: found.map((at) => names[at].trim()), example: [example, parted(example)!.name], ...(revised.length ? { revised: true } : {}), ...(parts ? { parts: true } : {}) });
  return written;
}

/** What is said of a table read so, or null. */
export function versionsText(file: File | null | undefined): string | null {
  const found = file && read.get(file);
  if (!found) return null;
  const which = found.columns.map((name) => `“${name}”`).join(" and ");
  if (found.parts) return `${which} gets a further number for what is made of a thing on its way; it stands in a column of its own, so the whole way is one case: “${found.example[0]}” belongs to “${found.example[1]}”.`;
  if (found.revised) return `${which} ${found.columns.length === 1 ? "gets" : "get"} an ending each time something comes back; it stands in a column of its own, so all rounds are one case: “${found.example[0]}” belongs to “${found.example[1]}”.`;
  return `${which} ${found.columns.length === 1 ? "names" : "name"} each document with its version; the version stands in a column of its own, so all versions of a document are one case: “${found.example[0]}” is “${found.example[1]}”.`;
}
