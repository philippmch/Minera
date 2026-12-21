// Round LM-C61: dated entries kept in a table's cell.
//
// Jira's CSV export writes each comment of an issue into a column of its own
// ("Comment, Comment, Comment"), as "05/Mar/25 3:15 PM;ana.silva;Can you
// attach logs?", and each attachment as "05/Mar/25 3:15 PM;ana.silva;
// log.txt;https://…": what happened, when and by whom. Columns of one name
// holding such entries are read as one, an entry a line, and the column can
// be read as steps: each entry at its own time, by its own author.

import { looksLikeDate } from "./csv-column-guess";

export interface DatedNote {
  date: string; who: string; text: string;
  /** Round LM-C62: of work logged (Jira's "Log Work"), the seconds it took from `date` on. */
  seconds?: number;
}

/** An entry's start: a date and an author, each ended by a semicolon, at the start of a line. */
const NOTE_START = /(?:^|\n)[ \t]*([^;\r\n]{6,40});([^;\r\n]{0,80});/g;

/** Written between the entries of one row (an entry's own text may hold commas and semicolons). */
export const NOTE_JOIN = "\n";

/**
 * Round LM-C62: work logged on an issue, as Jira exports its "Log Work" columns: "Fixed the import;05/Mar/25 3:15
 * PM;ana.silva;7200", what was done (often nothing), when it was started, by whom and the seconds it took, at a line's end.
 */
const WORK_END = /;[ \t]*([^;\r\n]{6,40});([^;\r\n]{0,80});[ \t]*(\d{1,9})[ \t]*(?=\r?\n|$)/g;

function workNotes(value: string): DatedNote[] {
  const ends = [...value.matchAll(WORK_END)].filter((match) => looksLikeDate(match[1]));
  const last = ends[ends.length - 1];
  if (!last || last.index + last[0].length !== value.length) return [];
  return ends.map((match, at) => ({ date: match[1].trim(), who: match[2].trim(), seconds: Number(match[3]),
    text: value.slice(at ? ends[at - 1].index + ends[at - 1][0].length : 0, match.index).trim() }));
}

/** The dated entries of a cell ("date;author;text", or work logged as "text;date;author;seconds", one after another by line); empty when it does not hold them. */
export function datedNotes(cell: string): DatedNote[] {
  if (!cell.includes(";")) return [];
  const value = cell.trim();
  const starts = [...value.matchAll(NOTE_START)].filter((match) => looksLikeDate(match[1]));
  if (!starts.length || starts[0].index !== 0) return workNotes(value);
  return starts.map((match, at) => ({ date: match[1].trim(), who: match[2].trim(), text: value.slice(match.index + match[0].length, starts[at + 1]?.index).trim() }));
}

/** Whether a column's (non-empty) values are dated entries. */
export function areDatedNotes(values: readonly string[]): boolean {
  return values.length > 0 && values.filter((value) => datedNotes(value).length > 0).length >= values.length * 0.8;
}

/** Round LM-C62: whether a column's (non-empty) values are work logged, each entry with the seconds it took. */
export function areWorkNotes(values: readonly string[]): boolean {
  return areDatedNotes(values) && values.some((value) => datedNotes(value).some((note) => note.seconds !== undefined));
}
