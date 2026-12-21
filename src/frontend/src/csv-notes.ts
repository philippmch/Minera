// Round LM-C61: dated entries kept in a table's cell.
//
// Jira's CSV export writes each comment of an issue into a column of its own
// ("Comment, Comment, Comment"), as "05/Mar/25 3:15 PM;ana.silva;Can you
// attach logs?", and each attachment as "05/Mar/25 3:15 PM;ana.silva;
// log.txt;https://…": what happened, when and by whom. Columns of one name
// holding such entries are read as one, an entry a line, and the column can
// be read as steps: each entry at its own time, by its own author.

import { looksLikeDate } from "./csv-column-guess";

export interface DatedNote { date: string; who: string; text: string }

/** An entry's start: a date and an author, each ended by a semicolon, at the start of a line. */
const NOTE_START = /(?:^|\n)[ \t]*([^;\r\n]{6,40});([^;\r\n]{0,80});/g;

/** Written between the entries of one row (an entry's own text may hold commas and semicolons). */
export const NOTE_JOIN = "\n";

/** The dated entries of a cell ("date;author;text", one after another by line); empty when it does not start with one. */
export function datedNotes(cell: string): DatedNote[] {
  if (!cell.includes(";")) return [];
  const value = cell.trim();
  const starts = [...value.matchAll(NOTE_START)].filter((match) => looksLikeDate(match[1]));
  if (!starts.length || starts[0].index !== 0) return [];
  return starts.map((match, at) => ({ date: match[1].trim(), who: match[2].trim(), text: value.slice(match.index + match[0].length, starts[at + 1]?.index).trim() }));
}

/** Whether a column's (non-empty) values are dated entries. */
export function areDatedNotes(values: readonly string[]): boolean {
  return values.length > 0 && values.filter((value) => datedNotes(value).length > 0).length >= values.length * 0.8;
}
