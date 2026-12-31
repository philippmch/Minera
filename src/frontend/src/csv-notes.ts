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

/**
 * Round LM-C120: a history kept by hand in one cell, a line for each day: "16/04/2025: Called", "- 25.04.2025 14:30 AB: sent
 * the offer", "03.03.2025 angerufen; 05.03.2025 Angebot". The day first, then who wrote it (their initials, ended by a colon) or nobody.
 */
const LINE_DAY = String.raw`(?:\d{1,2}[-./]\d{1,2}[-./]\d{2,4}|\d{4}-\d{1,2}-\d{1,2}|\d{1,2}[-. ]?\p{L}{3,9}\.?[- ]\d{2,4}|\p{L}{3,9}\.? \d{1,2}(?:st|nd|rd|th)?,? \d{4})(?:,?[ T]+\d{1,2}:\d{2}(?::\d{2})?(?:\s?[AaPp]\.?[Mm]\.?)?)?`;
const LINE_START = new RegExp(String.raw`(?:^|\r?\n|[;|,→➔»>])[ \t]*(?:[-*•–][ \t]*)?[\[(]?(${LINE_DAY})[\])]?(?=[\s:,–-])[ \t]*[:,–-]?[ \t]*(?:\(?(\p{Lu}{2,3})\)?[ \t]*:[ \t]*)?(?=[^\s\d]*\p{L}{2})`, "gu");
/** "Received (03.03.2025) → Checked (05.03.2025) AB": what was done, then its day, the entries parted by arrows, lines or semicolons. */
const DAY_LAST = new RegExp(String.raw`^(\p{L}.{0,58}?)[\s:,@–-]*[\[(]?\s*(?:(?:on|am|le|op)\s+)?(${LINE_DAY})\s*(?:[,;/]?\s*(\p{Lu}[\p{L}.]{1,20}))?\s*[\])]?(?:\s*[,/(–-]?\s*(\p{Lu}{2,3})\)?)?$`, "u");
/**
 * Round LM-C332: "Approved by IT Security on 10/08/25 09:14 AM", as purchasing systems keep the approvals of a requisition in one cell: what was done and
 * who did it. The steps were "Submitted by Ines Keller" and "Submitted by Cem Petit", one for each employee. Whoever did it begins with a capital;
 * "Sent by post" is how, and what is longer than a few words is a remark.
 */
const DONE_BY = /^(\p{L}[^\s,.;:]*(?: [^\s,.;:]+){0,3}?) (?:by|von|durch|par|por|da|door|av|af|przez) (?!(?:Post|Mail|E-?[Mm]ail|Phone|Fax|Telefon|Courier|SMS|Letter)$)(\p{Lu}[\p{L}\d .,'’&()-]{1,40})$/u;
const withDoer = (note: DatedNote): DatedNote => {
  const [, text, who] = note.who ? [] : DONE_BY.exec(note.text) ?? [];
  return text ? { ...note, text, who: who.trim() } : note;
};
function daysLast(value: string): DatedNote[] {
  // Round LM-C131: "Packed 03.03.2025 08:34, Shipped 04.03.2025 13:30", where nothing else parts them.
  const parts = value.split(/\s*(?:→|➔|»|=>|->|>|\r?\n|[;|])\s*/);
  const entries = (parts.length > 1 ? parts : value.split(/,\s*(?=\p{L})/u)).map((entry) => entry.replace(/^[-*•–]\s*/, "").trim()).filter(Boolean);
  if (!entries.length || !/\d$|\d\s*[\])]|\d\D{0,24}$/.test(value)) return [];
  const read = entries.map((entry) => DAY_LAST.exec(entry));
  return read.every((match) => match !== null && looksLikeDate(match[2])) && !(read.length === 1 && looksLikeDate(value)) ? read.map((match) => withDoer({ date: match![2].trim(), who: match![3] ?? match![4] ?? "", text: match![1].trim() })) : [];
}
function datedLines(value: string): DatedNote[] {
  if (/^\W{0,4}\p{L}/u.test(value)) return daysLast(value);
  if (!/^\W{0,4}\d/.test(value) || !/\p{L}{2}/u.test(value)) return [];
  const starts = [...value.matchAll(LINE_START)].filter((match) => looksLikeDate(match[1]));
  // Round LM-C216: "07/01/2026 01:20:00 PM" is a time, not an entry that says "PM": tables of a row for each case lost their
  // afternoons to the night, half a day early.
  if (!starts.length || starts[0].index !== 0 || starts.length === 1 && looksLikeDate(value)) return [];
  return starts.map((match, at) => withDoer({ date: match[1].trim(), who: match[2] ?? "", text: value.slice(match.index + match[0].length, starts[at + 1]?.index).replace(/[\s=-]+$/, "").trim() }));
}

/**
 * The dated entries of a cell ("date;author;text", work logged as "text;date;author;seconds", or a line for each day, one
 * after another); empty when it does not hold them.
 */
export function datedNotes(cell: string): DatedNote[] {
  const value = cell.trim();
  if (!cell.includes(";")) return datedLines(value);
  const entries = authoredNotes(value);
  return entries.length ? entries : datedLines(value);
}
function authoredNotes(value: string): DatedNote[] {
  const starts = [...value.matchAll(NOTE_START)].filter((match) => looksLikeDate(match[1]));
  if (!starts.length || starts[0].index !== 0) return workNotes(value);
  return starts.map((match, at) => ({ date: match[1].trim(), who: match[2].trim(), text: value.slice(match.index + match[0].length, starts[at + 1]?.index).trim() }));
}

/** Whether a column's (non-empty) values are dated entries. Round LM-C120: lines by day are, where several cells have more than one ("12.03.2025 broken" is a remark). */
export function areDatedNotes(values: readonly string[]): boolean {
  if (!values.length || values.filter((value) => datedNotes(value).length > 0).length < values.length * 0.8) return false;
  return values.some((value) => authoredNotes(value.trim()).length > 0) || values.filter((value) => datedLines(value.trim()).length > 1).length >= Math.max(2, values.length * 0.3);
}

/** Entries with as few texts as this share of them name steps ("Called", "Sent offer"), those of others are remarks. */
const SAID_AGAIN = 0.3;
/** Round LM-C120: whether the lines by day of a column name the steps themselves. */
export function notesNameSteps(values: readonly string[]): boolean {
  if (values.some((value) => authoredNotes(value.trim()).length > 0)) return false;
  const texts = values.flatMap((value) => datedLines(value.trim())).map((note) => note.text);
  return texts.length > 0 && new Set(texts.map((text) => text.toLowerCase())).size <= Math.max(6, texts.length * SAID_AGAIN) && texts.every((text) => text.length <= 80);
}

/** Round LM-C62: whether a column's (non-empty) values are work logged, each entry with the seconds it took. */
export function areWorkNotes(values: readonly string[]): boolean {
  return areDatedNotes(values) && values.some((value) => datedNotes(value).some((note) => note.seconds !== undefined));
}
