// Round LM-C60: columns of the same name read as one.
//
// Jira's CSV export writes a field with several values as several columns
// of the same name: "Labels, Labels, Labels", "Sprint, Sprint", "Watchers,
// Watchers", "Component/s, Component/s", one column for each value of the
// issue with the most. Read as they came, they were "Labels", "Labels.1" and
// "Labels.2", a label landing in whichever column its place in the issue's
// list put it: "urgent" in Labels for one issue, in Labels.2 for the next,
// so Cases by attribute, the search and Keep never saw all the issues with
// a label. Columns of the same name holding text are now one column, an
// issue's values joined in order ("backend, urgent"), so the search and
// "keeps a part of a value" find every issue with "urgent". Columns of the
// same name holding dates or numbers are left as they are. Round LM-C61: dated
// entries (Jira's "Comment, Comment") are joined an entry a line (csv-notes.ts).

import { csvDataRows, csvHeaderLine, csvHeaderNames, csvRecords, delimiterForHeader, CSV_ROLE_NAMES, suggestCsvColumns } from "./app-logic";
import { looksLikeDate } from "./csv-column-guess";
import { fileRewrittenInPieces, looksLikeDateOnly, looksLikeTimeOfDay } from "./csv-date-time";
import { fileWithHeader } from "./csv-headerless";
import { areDatedNotes, NOTE_JOIN } from "./csv-notes";

/** A name the header gives several columns, read as one, and how many. */
export interface RepeatedColumn { name: string; count: number }

interface RepeatedGroup { name: string; indices: number[]; notes?: boolean }

const NUMBER = /^[-+]?(\d+([.,]\d+)*|\d*[.,]\d+)([eE][-+]?\d+)?%?$/;

/** Rows from which on it can be told whether columns of one name are a list. */
const LISTED = 20;

/** The header's names given to two columns or more whose sampled values are text (not dates or numbers). */
export function repeatedColumnGroups(names: readonly string[], rows: readonly string[][]): RepeatedGroup[] {
  const byName = new Map<string, number[]>();
  names.forEach((name, index) => {
    const key = name.trim();
    if (!key) return;
    const list = byName.get(key);
    if (list) list.push(index); else byName.set(key, [index]);
  });
  // A name read as the case, activity, time or resource stays the first column of that name, as before.
  const roles = new Set<string>([...Object.values(suggestCsvColumns([...byName.keys()])).filter((name): name is string => typeof name === "string"),
    ...CSV_ROLE_NAMES.flatMap((role) => role.native)]);
  const groups: RepeatedGroup[] = [];
  for (const [name, indices] of byName) {
    if (indices.length < 2 || roles.has(name)) continue;
    const values = rows.flatMap((row) => indices.map((index) => (row[index] ?? "").trim())).filter(Boolean);
    // Two columns of one name holding dates or amounts (an export's mistake, or a start and an end) stay apart.
    if (values.length && values.filter((value) => looksLikeDate(value) || NUMBER.test(value)).length >= values.length * 0.8) continue;
    // Round LM-C148: nor do two columns that nearly every row fills with something else belong to one list: "status" of an order and "status" of its history,
    // side by side in the answer of a query. A list's later columns are filled by the few rows with more to say.
    if (rows.length >= LISTED && indices.every((index) => rows.filter((row) => (row[index] ?? "").trim()).length >= rows.length * 0.95) && rows.some((row) => indices.some((index) => (row[index] ?? "").trim() !== (row[indices[0]] ?? "").trim()))) continue;
    groups.push({ name, indices, ...(areDatedNotes(values) ? { notes: true } : {}) });
  }
  return groups;
}

/**
 * Round LM-C134: SAP's lists head every time of day "Um", each beside its own date ("Angelegt am; Um; Quittiert am; Um"),
 * and were read as one column of "08:47:04, 09:12:04", which left the steps without a time of day. The header with each
 * named after the date before it ("Angelegt Um", "Quittiert Um"); null where a time stands beside no date.
 */
export function clocksNamedByDates(names: readonly string[], rows: readonly string[][]): string[] | null {
  const held = (index: number) => rows.map((row) => (row[index] ?? "").trim()).filter(Boolean);
  const each = (index: number, test: (value: string) => boolean) => { const cells = held(index); return cells.length > 0 && cells.filter(test).length >= 0.8 * cells.length; };
  const next = [...names], taken = new Set(names.map((name) => name.trim()));
  for (const name of new Set(names.map((entry) => entry.trim()))) {
    const places = names.flatMap((entry, index) => entry.trim() === name ? [index] : []);
    if (!name || places.length < 2 || !places.every((index) => index > 0 && each(index - 1, looksLikeDateOnly) && (each(index, looksLikeTimeOfDay) || !held(index).length))) continue;
    for (const index of places) {
      const date = names[index - 1].trim(), own = `${date.replace(/[ _-]*(?:am|on|date|datum|dat\.?)$/i, "") || date} ${name}`;
      if (taken.has(own)) return null;
      taken.add(own); next[index] = own;
    }
  }
  return next.some((name, index) => name !== names[index]) ? next : null;
}

const cell = (value: string, delimiter: string) => value.includes(delimiter) || /["\r\n]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value;

/** The CSV text with each group of columns of one name written as one column (at the first's place), the row's values joined by ", ". */
export function withRepeatedColumnsJoined(text: string, delimiter: string, groups: readonly RepeatedGroup[]): string {
  const records = csvRecords(text, false, Number.POSITIVE_INFINITY);
  if (!records.length || !groups.length) return text;
  const later = new Set(groups.flatMap((group) => group.indices.slice(1)));
  const firstOf = new Map(groups.map((group) => [group.indices[0], group]));
  const lines: string[] = [];
  records.forEach((record, at) => {
    const values = csvHeaderNames(record, delimiter);
    if (at > 0 && values.length === 1 && values[0].trim() === "") return;
    const out: string[] = [];
    values.forEach((value, index) => {
      if (later.has(index)) return;
      const group = firstOf.get(index);
      if (!group || at === 0) { out.push(cell(value, delimiter)); return; }
      const seen = new Set<string>();
      for (const column of group.indices) {
        const one = (values[column] ?? "").trim();
        if (one) seen.add(one);
      }
      out.push(cell([...seen].join(group.notes ? NOTE_JOIN : ", "), delimiter));
    });
    lines.push(out.join(delimiter));
  });
  return lines.join("\n") + "\n";
}

/**
 * Round LM-C60: the file with its columns of one name joined (see withRepeatedColumnsJoined), and the names joined;
 * null for a file whose header names each column once, or repeats only columns of dates or numbers.
 */
export async function fileWithRepeatedColumnsJoined(file: File, sample: string, truncated: boolean): Promise<{ file: File; joined: RepeatedColumn[] } | null> {
  const header = csvHeaderLine(sample);
  if (!header) return null;
  const rowsText = csvDataRows(sample, truncated, 200);
  const delimiter = delimiterForHeader(file.name, header, rowsText) ?? ",";
  const names = csvHeaderNames(header, delimiter);
  if (new Set(names.map((name) => name.trim())).size === names.length) return null;
  const rows = rowsText.map((row) => csvHeaderNames(row, delimiter)), clocks = clocksNamedByDates(names, rows);
  const groups = repeatedColumnGroups(clocks ?? names, rows);
  if (!groups.length && !clocks) return null;
  const rewritten = await fileRewrittenInPieces(file, (text) => {
    const [first] = clocks ? csvRecords(text, false, 1) : [];
    return withRepeatedColumnsJoined(first === undefined ? text : clocks!.map((name) => cell(name, delimiter)).join(delimiter) + text.slice(text.indexOf(first) + first.length), delimiter, groups);
  });
  return { file: rewritten, joined: groups.map((group) => ({ name: group.name, count: group.indices.length })) };
}

/**
 * Round LM-C148: the header with a name of its own for each column: "Date" and "Date (2)", "Column 4" for one without a name that
 * holds something; null where every column has one. Of two dates called "Date" (a query over two tables, a sheet with "Date" below
 * "Order" and below "Step") only the first could be picked for anything, and the log opened with the days the cases were ordered on.
 */
export function namesApart(names: readonly string[], rows: readonly string[][]): string[] | null {
  const taken = new Set(names.map((name) => name.trim())), seen = new Set<string>();
  const free = (name: string, from: number) => { let at = from; while (taken.has(`${name} (${at})`)) at += 1; taken.add(`${name} (${at})`); return `${name} (${at})`; };
  const next = names.map((entry, index) => {
    const name = entry.trim();
    if (!name) {
      if (!rows.some((row) => (row[index] ?? "").trim())) return entry;
      const own = `Column ${index + 1}`;
      if (taken.has(own)) return free(own, 2);
      taken.add(own);
      return own;
    }
    if (seen.has(name)) return free(name, 2);
    seen.add(name);
    return entry;
  });
  return next.some((name, index) => name !== names[index]) ? next : null;
}

/** The file with such a header, or null where its own is as good. */
export async function fileWithNamesApart(file: File, sample: string, truncated: boolean): Promise<File | null> {
  const header = csvHeaderLine(sample);
  if (!header) return null;
  const lines = csvDataRows(sample, truncated, 200), delimiter = delimiterForHeader(file.name, header, lines) ?? ",";
  const next = namesApart(csvHeaderNames(header, delimiter), lines.map((row) => csvHeaderNames(row, delimiter)));
  return next && fileWithHeader(file, delimiter, next);
}

/** What the column picker says of the columns read as one. */
export function repeatedColumnsText(joined: readonly RepeatedColumn[]): string {
  const listed = joined.map((item) => `“${item.name}” (${item.count} columns)`);
  const words = listed.length < 2 ? listed.join("") : `${listed.slice(0, -1).join(", ")} and ${listed[listed.length - 1]}`;
  return `Columns of the same name are read as one, each row's values joined (“backend, urgent”): ${words}.`;
}
