// Round LM-C119: sheets laid out for people.
//
// A table kept by hand rarely starts in the first cell. It stands a few
// columns in, with remarks at its side and an empty column somewhere to
// give it air; or it is no single table at all but a block for each
// machine, order or patient, its name over a header of its own:
//
//   Machine M-001
//   Step      Date        Technician
//   Reported  03.03.2025  Ann
//   Repaired  05.03.2025  Bob
//
//   Machine M-002
//   Step      Date        Technician
//   ...
//
// The first offered nothing but columns without a name, the second opened
// with the technician as the case. Both are read as the one table they
// hold, and what was left out or put into a column is told.

import { csvHeaderNames, csvRecords } from "./app-logic";
import { looksLikeDate } from "./csv-column-guess";

type Rows = readonly string[][];

export interface SheetLayoutNote {
  /** The remarks beside the table that were left out, in the order they stand. */
  beside: string[];
  /** The columns made of the titles over the blocks, and how many blocks there are. */
  blocks?: { columns: string[]; count: number };
}

const NUMBER = /^[+-]?[\d.,\s]+%?$/;
const text = (row: readonly string[], at: number) => (row[at] ?? "").trim();
const filledAt = (row: readonly string[]) => row.flatMap((cell, at) => cell.trim() ? [at] : []);
const isName = (cell: string) => cell !== "" && !NUMBER.test(cell) && !looksLikeDate(cell);

/** What the remarks beside a table are headed with. */
const LEGEND = /^(legend|key|colou?rs?|abbreviations|instructions|how to|hints?|legende|legenda|farben|abkurzungen|abkürzungen|hinweise?|anleitung|toelichting|uitleg|kleuren|légende|leyenda)\b/i;

/** The first rows looked at to see whether a sheet is laid out so at all. */
const FIRST = 2000;

/**
 * The columns of the table itself, and the remarks standing apart from it: columns past an empty one that have no name in
 * the header's row and a value on few of the rows. Null where the table fills its sheet from the first column on.
 */
function tableColumns(rows: Rows): { columns: number[]; beside: string[] } | null {
  const width = rows.reduce((most, row) => Math.max(most, row.length), 0);
  const counts = Array.from({ length: width }, () => 0);
  // A title above the table, one or two cells wide, says nothing of its columns.
  const body = rows.filter((row) => { const at = filledAt(row); if (at.length < 3) return false; for (const column of at) counts[column]++; return true; });
  if (body.length < 5) return null;
  const groups: number[][] = [];
  counts.forEach((count, column) => { if (!count) return; if (column && counts[column - 1]) groups[groups.length - 1].push(column); else groups.push([column]); });
  const weight = (group: readonly number[]) => group.reduce((sum, column) => sum + counts[column], 0);
  const main = groups.reduce((best, group) => weight(group) > weight(best) ? group : best, groups[0] ?? []);
  const header = body.find((row) => main.filter((column) => text(row, column)).length >= Math.max(2, main.length * 0.6));
  if (!header) return null;
  const apart = groups.filter((group) => group !== main && group.every((column) => (!isName(text(header, column)) || LEGEND.test(text(header, column))) && counts[column] <= body.length * 0.2));
  // Remarks beside rows of the table count; those beside nothing else ("Legend" further down) are found by their column.
  const columns = groups.filter((group) => !apart.includes(group)).flat();
  const last = columns[columns.length - 1], away = new Set(columns);
  const beside = rows.flatMap((row) => filledAt(row).filter((column) => !away.has(column)).map((column) => text(row, column)));
  // A column of the table may be empty but named; one without a name and a value is only space.
  if (columns.length === last + 1 && !beside.length) return null;
  const named = Array.from({ length: last + 1 }, (_, column) => column).filter((column) => away.has(column) || text(header, column));
  return named.length < 3 || named.length === width ? null : { columns: named, beside };
}

/** What stands over a block: "Machine M-001", "Machine: M-001" or "Machine:", "M-001" beside each other. */
type Title = { label: string; value: string };
function titlesOf(row: readonly string[]): Title[] | null {
  const cells = filledAt(row).map((at) => text(row, at));
  if (cells.length === 1) {
    const pair = /^([^:]{2,40}):\s*(\S.*)$/.exec(cells[0]);
    return pair && !/^\d+$/.test(pair[1]) ? [{ label: pair[1].trim(), value: pair[2] }] : [{ label: "", value: cells[0] }];
  }
  if (cells.length % 2 || cells.some((cell, at) => at % 2 === 0 && !/[^:]:$/.test(cell))) return null;
  return cells.flatMap((cell, at) => at % 2 ? [] : [{ label: cell.slice(0, -1).trim(), value: cells[at + 1] }]);
}

const TOTAL = /^(sub|grand )?(total|totals|sum|summe|gesamt|gesamtsumme|zwischensumme|totaal|subtotaal|somme|suma|totale)\b/i;

interface Block { titles: Title[]; rows: string[][] }

/** The rows as one block for each title: each with the header again, or all under the one at the top. Null for any other sheet. */
function blocksOf(rows: Rows): { above: string[][]; header: string[]; blocks: Block[] } | null {
  const kept = rows.filter((row) => row.some((cell) => cell.trim()));
  const key = (row: readonly string[]) => row.map((cell) => cell.trim()).join("\0").replace(/\0+$/, "");
  const names = (row: readonly string[]) => { const at = filledAt(row); return at.length >= 2 && at.every((column) => isName(text(row, column))); };
  const again = new Map<string, number>();
  for (const row of kept) if (names(row) && titlesOf(row) === null) again.set(key(row), (again.get(key(row)) ?? 0) + 1);
  const [most, times] = [...again].reduce((best, item) => item[1] > best[1] ? item : best, ["", 0]);
  const blocks: Block[] = [];
  if (times >= 3) {
    const heads = kept.flatMap((row, at) => key(row) === most ? [at] : []), firsts: number[] = [];
    for (const head of heads) {
      let first = head;
      while (first > 0 && head - first < 6 && key(kept[first - 1]) !== most && titlesOf(kept[first - 1])) first--;
      firsts.push(first);
    }
    // Printed on each page without a title, the header repeats for another reason.
    if (firsts.filter((first, index) => first < heads[index]).length < heads.length * 0.9) return null;
    heads.forEach((head, index) => blocks.push({ titles: kept.slice(firsts[index], head).flatMap((row) => titlesOf(row)!), rows: kept.slice(head + 1, firsts[index + 1] ?? kept.length) }));
    return { above: [], header: kept[heads[0]], blocks };
  }
  const head = kept.findIndex((row, at) => at < 20 && names(row) && filledAt(row).length >= 3);
  if (head < 0) return null;
  const width = filledAt(kept[head]).length;
  for (const row of kept.slice(head + 1)) {
    const titles = filledAt(row)[0] === filledAt(kept[head])[0] && filledAt(row).length * 2 <= Math.max(2, width) ? titlesOf(row) : null;
    if (titles && !(titles[0].label === "" && TOTAL.test(titles[0].value))) {
      const last = blocks[blocks.length - 1];
      if (last && !last.rows.length) last.titles.push(...titles); else blocks.push({ titles, rows: [] });
    } else if (!blocks.length) return null; else blocks[blocks.length - 1].rows.push(row);
  }
  // Where the rows below leave the first column empty, the title is that column's value, written once (csv-filled-down).
  const first = filledAt(kept[head])[0], under = blocks.flatMap((block) => block.rows);
  return under.filter((row) => text(row, first)).length < under.length * 0.8 ? null : { above: kept.slice(0, head), header: kept[head], blocks };
}

/** The columns the blocks' titles make, and each block's values in them. */
function titleColumns(blocks: readonly Block[]): { names: string[]; values: string[][] } | null {
  const labels = new Map<string, number>();
  for (const block of blocks) for (const label of new Set(block.titles.map((title) => title.label))) if (label) labels.set(label, (labels.get(label) ?? 0) + 1);
  const told = [...labels].filter(([, count]) => count >= blocks.length * 0.6).map(([label]) => label);
  // Without labels, the line nearest to the block names it; the words all of them start with say what it is.
  const plain = blocks.map((block) => block.titles.filter((title) => !title.label).pop()?.value ?? "");
  const named = plain.filter(Boolean).length >= blocks.length * 0.9;
  if (!named && !told.length) return null;
  const words = plain.filter(Boolean).map((title) => title.split(/\s+/));
  let common = 0;
  while (named && words.every((title) => title.length > common + 1 && title[common] === words[0][common])) common++;
  const lead = words[0]?.slice(0, common).join(" ").replace(/[\s:#-]+$/, "").replace(/\s(no|nr)\.?$/i, "") ?? "";
  const codes = plain.every((title) => !title || /\d/.test(title) && !/\s/.test(title));
  return {
    names: [...(named ? [lead || (codes ? "Case" : "Section")] : []), ...told],
    values: blocks.map((block, index) => [...(named ? [plain[index].split(/\s+/).slice(common).join(" ")] : []), ...told.map((label) => block.titles.find((title) => title.label === label)?.value ?? "")]),
  };
}

function blockTable(rows: Rows): { rows: string[][]; blocks: NonNullable<SheetLayoutNote["blocks"]> } | null {
  const found = blocksOf(rows);
  if (!found || found.blocks.length < 3) return null;
  const { above, header, blocks } = found, full = blocks.filter((block) => block.rows.length);
  if (full.length < 3 || full.length < blocks.length * 0.6 || full.reduce((sum, block) => sum + block.rows.length, 0) < full.length * 1.5) return null;
  const columns = titleColumns(full);
  if (!columns) return null;
  const key = columns.values.map((values) => values.join("\0"));
  if (new Set(key).size < full.length * 0.8) return null;
  const taken = new Set(header.map((name) => name.trim().toLowerCase())), names = columns.names.map((name) => taken.has(name.toLowerCase()) ? `${name} (title)` : name);
  const made = full.flatMap((block, index) => block.rows.filter((row) => !TOTAL.test(text(row, filledAt(row)[0]))).map((row) => [...columns.values[index], ...row]));
  return { rows: [...above, [...names, ...header], ...made], blocks: { columns: names, count: full.length } };
}

function laidOut(rows: Rows): { rows: string[][]; note: SheetLayoutNote } | null {
  const found = tableColumns(rows);
  const inner = found ? rows.map((row) => found.columns.map((column) => row[column] ?? "")) : rows;
  const made = blockTable(inner);
  if (!found && !made) return null;
  // A title above the table that stood in a column left out is no remark of a row.
  return { rows: made?.rows ?? inner as string[][], note: { beside: found?.beside ?? [], ...(made ? { blocks: made.blocks } : {}) } };
}

/** The one table of a sheet laid out for people, and what was left out of it; null for a sheet that is a table already. */
export function tableOfSheet(rows: Rows): { rows: string[][]; note: SheetLayoutNote } | null {
  if (rows.length > FIRST && !laidOut(rows.slice(0, FIRST))) return null;
  return laidOut(rows);
}

const notes = new WeakMap<File, SheetLayoutNote>();
export const markSheetLayout = (file: File, note: SheetLayoutNote | undefined): void => { if (note) notes.set(file, note); };
export function keepSheetLayout(from: File, to: File): void { const note = notes.get(from); if (note) notes.set(to, note); }

/** A CSV text kept from such a sheet is small; what a system wrote starts with its header. */
const LARGEST = 1 << 23;
const quoted = (value: string) => /[",\r\n]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value;

/** The same for a sheet saved as text, or null. */
export async function fileOfSheetTable(file: File, sample: string, truncated: boolean): Promise<File | null> {
  // Lists printed by a system have rulers of dashes and are read elsewhere (table-faults).
  if (file.size > LARGEST || /^[\s|+,;=-]*[-=]{5,}[\s|+,;=-]*$/m.test(sample)) return null;
  const first = csvRecords(sample, truncated, FIRST), widest = (delimiter: string) => first.filter((record) => csvHeaderNames(record, delimiter).length >= 3).length;
  const delimiter = [",", ";", "\t", "|"].reduce((best, one) => widest(one) > widest(best) ? one : best);
  const split = (records: readonly string[]) => records.map((record) => csvHeaderNames(record, delimiter));
  if (!laidOut(split(first))) return null;
  const made = laidOut(split(csvRecords(await file.text(), false, Infinity)));
  if (!made) return null;
  const width = made.rows.reduce((most, row) => Math.max(most, row.length), 0);
  const written = made.rows.map((row) => Array.from({ length: width }, (_, at) => quoted(row[at] ?? "")).join(",")).join("\n");
  const table = new File([written], file.name.replace(/\.(tsv|txt)$/i, ".csv"), { type: "text/csv", lastModified: file.lastModified });
  markSheetLayout(table, made.note);
  return table;
}

/** "The table was read without 2 remarks beside it (“check with Eva”, …). …" or "" for a sheet that is a table already. */
export function sheetLayoutText(file: File | null | undefined): string {
  const note = file && notes.get(file);
  if (!note) return "";
  const told: string[] = [];
  if (note.blocks) {
    const names = note.blocks.columns.map((name) => `“${name}”`), list = names.length < 2 ? names.join("") : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
    told.push(`This sheet holds ${note.blocks.count.toLocaleString("en-US")} blocks, each with a title of its own. They are read as one table, with the titles in ${names.length > 1 ? "the columns" : "the column"} ${list}.`);
  }
  if (note.beside.length) {
    const shown = note.beside.slice(0, 2).map((remark) => `“${remark.length > 60 ? `${remark.slice(0, 57)}…` : remark}”`).join(", ");
    told.push(`${note.beside.length === 1 ? "One cell" : `${note.beside.length.toLocaleString("en-US")} cells`} beside the table ${note.beside.length === 1 ? "was" : "were"} left out: ${shown}${note.beside.length > 2 ? " and others" : ""}.`);
  }
  return told.join(" ");
}
