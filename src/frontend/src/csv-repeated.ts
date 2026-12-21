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
import { fileRewrittenInPieces } from "./csv-date-time";
import { areDatedNotes, NOTE_JOIN } from "./csv-notes";

/** A name the header gives several columns, read as one, and how many. */
export interface RepeatedColumn { name: string; count: number }

interface RepeatedGroup { name: string; indices: number[]; notes?: boolean }

const NUMBER = /^[-+]?(\d+([.,]\d+)*|\d*[.,]\d+)([eE][-+]?\d+)?%?$/;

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
    groups.push({ name, indices, ...(areDatedNotes(values) ? { notes: true } : {}) });
  }
  return groups;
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
  const groups = repeatedColumnGroups(names, rowsText.map((row) => csvHeaderNames(row, delimiter)));
  if (!groups.length) return null;
  const rewritten = await fileRewrittenInPieces(file, (text) => withRepeatedColumnsJoined(text, delimiter, groups));
  return { file: rewritten, joined: groups.map((group) => ({ name: group.name, count: group.indices.length })) };
}

/** What the column picker says of the columns read as one. */
export function repeatedColumnsText(joined: readonly RepeatedColumn[]): string {
  const listed = joined.map((item) => `“${item.name}” (${item.count} columns)`);
  const words = listed.length < 2 ? listed.join("") : `${listed.slice(0, -1).join(", ")} and ${listed[listed.length - 1]}`;
  return `Columns of the same name are read as one, each row's values joined (“backend, urgent”): ${words}.`;
}
