// Round LM-C311: several tables put under one another, each kind of row with a time column of its own.
//
//   resourceType  patientId  effectiveDateTime     onsetDateTime         occurrenceDateTime    period.start
//   Observation   cbc86e51   1988-08-09T14:55:16
//   Condition     cbc86e51                         1976-01-19T22:58:16
//   Immunization  79a66c97                                               2014-08-19T01:16:46
//
// Hospitals' records written out of FHIR look so, and so do exports joined in pandas or Power Query. Only one of the columns
// was taken for the time, and the rows of all other kinds were left out as they had none there: 37 of 42. Each row's own time
// is written into one column here.
import { csvDataRows, csvHeaderLine, csvHeaderNames, delimiterForHeader } from "./app-logic";
import { looksLikeDate, plannedColumnName } from "./csv-column-guess";
import { CellRows } from "./csv-cells";
import { BIRTH_NAME, EXPIRY_NAME } from "./csv-date-time";
import { tableJob } from "./table-jobs";
import { fileRewrittenBy } from "./table-work";

/** The column the time of each row is written to, the last of the table. */
export const KIND_TIME = "Event time";
const ROWS = 20, KINDS = 40;
/** Kinds with a time column of their own there must be, the rows of a kind that must have it, and the part of all rows that then have a time. */
const OWN_TIME = 3, WHOLE = 0.9, TIMED = 0.6;
/** One column that has the time of so many rows is the time. */
const ENOUGH = 0.6;
const plain = (name: string) => name.replace(/([a-z\d])([A-Z])/g, "$1 $2").toLowerCase().replace(/[^\p{L}\d]+/gu, " ").trim();
const KIND = /(?:^| )(?:type|kind|event|category|table|domain|entity|record|source|object|art|typ|ereignis|tipo)$/;
/** When it was written down rather than when it was, and when it was over: only where a row has no other time. */
const WRITTEN = /(?:^| )(?:record(?:ed)?|issued|authored|created|entered|inserted|asserted|received)(?: |$)/, OVER = /(?:^| )(?:end|ended|stop|until|abatement|finish(?:ed)?|discharge)(?: |$)/;
/** What is no time of the row: when somebody was born or died, when a device was made, when a row was last changed. */
const NEVER = /(?:^| )(?:deceased|death|manufactured?|updated|modified|changed|expiration|expiry|due|planned|scheduled)(?: |$)/;

export interface KindTimes { kind: string; /** The columns with a time, the one to take first in front. */ columns: readonly string[] }

/** The kinds of rows and their time columns; null for a table that has one time for its rows. */
export function kindTimes(names: readonly string[], rows: readonly (readonly string[])[]): KindTimes | null {
  if (rows.length < ROWS || names.length < 6 || names.includes(KIND_TIME)) return null;
  const cells = names.map((_, at) => rows.map((row) => (row[at] ?? "").trim())), filled = cells.map((own) => own.filter(Boolean));
  const dates = names.flatMap((name, at) => filled[at].length > 0 && filled[at].every(looksLikeDate) && !BIRTH_NAME.test(plain(name)) && !EXPIRY_NAME.test(plain(name)) && !NEVER.test(plain(name)) && !plannedColumnName(name) ? [at] : []);
  if (dates.length < OWN_TIME || dates.some((at) => filled[at].length >= rows.length * ENOUGH)) return null;
  const late = (at: number) => OVER.test(plain(names[at])) ? 2 : WRITTEN.test(plain(names[at])) ? 1 : 0, first = [...dates].sort((a, b) => late(a) - late(b) || a - b);
  if (rows.filter((_, row) => first.some((at) => cells[at][row])).length < rows.length * TIMED) return null;
  const kinds = names.flatMap((name, at) => !dates.includes(at) && KIND.test(plain(name)) && filled[at].length === rows.length && new Set(filled[at]).size >= OWN_TIME && new Set(filled[at]).size <= Math.min(KINDS, rows.length / 3) ? [at] : []);
  for (const kind of kinds) {
    const of = new Map<string, number[]>();
    cells[kind].forEach((value, row) => { const own = of.get(value); if (own) own.push(row); else of.set(value, [row]); });
    // A kind of row has the whole of its column or none of it; one that is there for some rows only says what happened to these.
    const own = [...of.values()].map((all) => first.find((at) => all.filter((row) => cells[at][row]).length >= all.length * WHOLE)), used = new Set(own.filter((at) => at !== undefined));
    if (used.size >= OWN_TIME && own.filter((at) => at !== undefined).length >= own.length * 0.5) return { kind: names[kind], columns: first.map((at) => names[at]) };
  }
  return null;
}

/** What the rows are read by once their times stand in one column: without the columns these came from. */
export function withoutKindTimes(names: readonly string[], rows: readonly (readonly string[])[]): { kind: string; names: string[]; rows: string[][] } | null {
  if (names.at(-1) !== KIND_TIME) return null;
  const found = kindTimes(names.slice(0, -1), rows.map((row) => row.slice(0, names.length - 1)));
  if (!found) return null;
  const kept = names.flatMap((name, at) => found.columns.includes(name) ? [] : [at]);
  return { kind: found.kind, names: kept.map((at) => names[at]), rows: rows.map((row) => kept.map((at) => row[at] ?? "")) };
}

const read = new WeakMap<File, string>();
export function keepKindTimes(from: File, to: File): void { const found = read.get(from); if (found) read.set(to, found); }
/** What is said of a table read so, or null. */
export const kindTimesText = (file: File | null | undefined): string | null => (file && read.get(file)) ?? null;

const kindTimeJob = tableJob("each kind's time", ({ delimiter, at, width }: { delimiter: string; at: readonly number[]; width: number }) => (text) => {
  const order = [...new Set([...at, width - 1])].sort((a, b) => a - b), places = at.map((column) => order.indexOf(column)), rows = new CellRows(text, delimiter, order);
  while (rows.next()) {
    if (rows.index === 0) rows.insert([KIND_TIME]);
    else if (rows.single || rows.cell(order.length - 1) === undefined) rows.keep();
    else rows.insert([places.map((place) => rows.cell(place)!.trim()).find(Boolean) ?? ""]);
  }
  return rows.written();
});

/** The table with the time of each row in one column; null for a table that has it so already. */
export async function fileWithKindTimes(file: File, sample: string, truncated: boolean): Promise<File | null> {
  const header = csvHeaderLine(sample);
  if (!header) return null;
  const lines = csvDataRows(sample, truncated, 400), delimiter = delimiterForHeader(file.name, header, lines) ?? ",", names = csvHeaderNames(header, delimiter), found = kindTimes(names, lines.map((line) => csvHeaderNames(line, delimiter)));
  if (!found) return null;
  const written = await fileRewrittenBy(file, kindTimeJob, { delimiter, at: found.columns.map((name) => names.indexOf(name)), width: names.length }), shown = found.columns.slice(0, 4).map((name) => `“${name}”`).join(", ");
  read.set(written, `Each “${found.kind}” of this file has its time in a column of its own (${shown}${found.columns.length > 4 ? ` and ${found.columns.length - 4} more` : ""}). They are read as one, “${KIND_TIME}”: the first of them that a row has.`);
  return written;
}
