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

import { swappedDaysText, type SwappedDays } from "./swapped-days";
import { csvHeaderNames, csvRecords } from "./app-logic";
import { caseNamed, guessCsvRoles, looksLikeDate, numberedValues, personNamed, subjectNamed, surelyStep } from "./csv-column-guess";
import { acrossPlan, namesPeriods } from "./csv-across";
import { looksLikeDateOnly } from "./csv-date-time";
import { idsAcross } from "./csv-file-cases";
import { looseTimeText, monthOf } from "./loose-times";
import { COLOUR, likeRow } from "./row-looks";

type Rows = readonly string[][];

export interface SheetLayoutNote {
  /** The remarks beside the table that were left out, in the order they stand. */
  beside: string[];
  /** The columns made of the titles over the blocks, and how many blocks there are. */
  blocks?: { columns: string[]; count: number };
  /** Round LM-C121: the column whose numbers are days of the month over them, or of the one their sheet is named for. */
  monthDays?: { column: string; sheets?: boolean };
  /** Round LM-C120: how many tables stood on the one sheet. */
  tables?: number;
  /** Round LM-C120: the columns made of what a form says over its table ("Order no.: O-12"). */
  form?: string[];
  /** Round LM-C122: the columns made of how the rows look in the workbook (row-looks.ts). */
  looks?: string[];
  /** Round LM-C127: columns whose dates had their day and month changed over (swapped-days.ts). */
  swapped?: readonly SwappedDays[];
  /** Round LM-C120: the column made of the sheets' names, and those names. */
  tabs?: { column: string; names: string[]; /** They are files, not sheets. */ files?: boolean };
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

/** Round LM-C120: "Monday 03.03.2025", "3. März 2025" or a workbook's "2025-03-03 00:00:00" over the rows of a day, as that day; null for any other title. */
function dayOf(title: string): string | null {
  const day = title.replace(/[ T]00:00(:00(\.0+)?)?$/, "").trim(), plain = day.replace(/^\p{L}{2,12}\.?,?\s+(?=\d)/u, "");
  return looksLikeDateOnly(plain) ? plain : /\d:\d/.test(day) || !/\d/.test(day) ? null : looseTimeText(day, true)?.slice(0, 10) ?? null;
}

/** Round LM-C121: "January", "March 2025", "Mrz 25": the month and its year, where it has one. */
function monthTitle(title: string): { month: number; year: number | null } | null {
  const match = /^(\p{L}{3,10})\.?(?:[\s'’/_-]+(\d{4}|\d\d))?$/u.exec(title.trim()), month = match ? monthOf(match[1]) : 0;
  return month ? { month, year: match![2] ? Number(match![2]) + (match![2].length === 2 ? 2000 : 0) : null } : null;
}
const DAY_NAME = /^(?:day|tag|dag|jour|d[ií]a|giorno|dzie[nń]|date|datum|data|fecha|day of month)\.?$/i, SHORT = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
/**
 * Round LM-C121: a logbook with only the number of the day on its rows, the month standing over them or on the sheet's tab: the
 * rows of each month with whole dates (without a year where it names none, which csv-hand-times.ts finds). Null for any other.
 */
export function monthDays(header: readonly string[], months: readonly { title: string; rows: Rows }[]): { column: string; rows: string[][][] } | null {
  const named = months.map(({ title }) => monthTitle(title)), at = header.findIndex((name) => DAY_NAME.test(name.trim()));
  if (at < 0 || !named.length || named.some((month) => month === null)) return null;
  const days = months.flatMap(({ rows }) => rows.map((row) => text(row, at)).filter(Boolean));
  if (days.length < 3 || !days.every((day) => /^\d{1,2}\.?$/.test(day) && Number.parseInt(day, 10) >= 1 && Number.parseInt(day, 10) <= 31)) return null;
  const two = (value: number) => String(value).padStart(2, "0");
  return { column: header[at].trim(), rows: months.map(({ rows }, index) => rows.map((row) => row.map((cell, column) => {
    const day = Number.parseInt(cell, 10), { month, year } = named[index]!;
    return column !== at || !cell.trim() ? cell : year ? `${year}-${two(month)}-${two(day)}` : `${day}-${SHORT[month - 1]}`;
  }))) };
}

/** What stands over a block: "Machine M-001", "Machine: M-001" or "Machine:", "M-001" beside each other. */
type Title = { label: string; value: string };
function titlesOf(row: readonly string[]): Title[] | null {
  const cells = filledAt(row).map((at) => text(row, at));
  if (cells.length === 1 && dayOf(cells[0])) return [{ label: "", value: cells[0] }];
  if (cells.length === 1) {
    const pair = /^([^:]{2,40}):\s*(\S.*)$/.exec(cells[0]);
    return pair && !/^\d+$/.test(pair[1]) ? [{ label: pair[1].trim(), value: pair[2] }] : [{ label: "", value: cells[0] }];
  }
  // Round LM-C369: "Claim CLM-4711" and "Region: North" on one line, as printed lists head the rows of a case.
  const pairs = cells.map((cell) => /^([^:]{2,40}):\s+(\S.*)$/.exec(cell));
  if (pairs.slice(1).every(Boolean) && (pairs[0] || /^\p{L}[\p{L} .]*[ #]\S*\d\S*$/u.test(cells[0]))) return pairs.map((pair, at) => pair ? { label: pair[1].trim(), value: pair[2] } : { label: "", value: cells[at] });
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
  // Round LM-C120: the days of a logbook.
  const days = plain.map(dayOf);
  if (named && days.every((day, index) => day !== null || !plain[index])) return { names: ["Date", ...told], values: blocks.map((block, index) => [days[index] ?? "", ...told.map((label) => block.titles.find((title) => title.label === label)?.value ?? "")]) };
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

function blockTable(rows: Rows): { rows: string[][]; blocks?: SheetLayoutNote["blocks"]; monthDays?: SheetLayoutNote["monthDays"] } | null {
  const found = blocksOf(rows);
  const dated = found && found.blocks.length > 1 ? monthDays(found.header, found.blocks.map((block) => ({ title: block.titles.length === 1 && !block.titles[0].label ? block.titles[0].value : "", rows: block.rows.filter((row) => !TOTAL.test(text(row, filledAt(row)[0]))) }))) : null;
  if (dated) return { rows: [...found!.above, found!.header, ...dated.rows.flat()], monthDays: { column: dated.column } };
  if (!found || found.blocks.length < 3) return null;
  const { above, header, blocks } = found, full = blocks.filter((block) => block.rows.length);
  if (full.length < 3 || full.length < blocks.length * 0.6 || full.reduce((sum, block) => sum + block.rows.length, 0) < full.length * 1.5) return null;
  const columns = titleColumns(full);
  if (!columns) return null;
  const key = columns.values.map((values) => values.join("\0"));
  if (new Set(key).size < full.length * 0.8) return null;
  const taken = new Set(header.map((name) => name.trim().toLowerCase())), names = columns.names.map((name) => taken.has(name.toLowerCase()) ? `${name} (title)` : name);
  const made = full.flatMap((block, index) => block.rows.filter((row) => !TOTAL.test(text(row, filledAt(row)[0]))).map((row) => likeRow(row, [...columns.values[index], ...row])));
  return { rows: [...above, [...names, ...header], ...made], blocks: { columns: names, count: full.length } };
}

/**
 * Round LM-C120: a form for each order, its table under what it is about: "Order no.: O-12", "Customer: Berg". No row of the
 * table says which order it is of. Null for a sheet that is none, or that only has a report's lines over its table.
 */
function formTable(rows: Rows): { rows: string[][]; form: string[] } | null {
  const kept = rows.slice(0, 40).flatMap((row, at) => row.some((cell) => cell.trim()) ? [at] : []), said: Title[] = [];
  const about = (label: string) => { const name = label.replace(/\s*:$/, "").trim(); return caseNamed(name) || caseNamed(name.replace(/[\s.]*(?:no|nr|number|nummer|id|#)\.?$/i, "")) || subjectNamed(name); };
  let head = -1;
  for (const at of kept) {
    const row = rows[at], cells = filledAt(row).map((column) => text(row, column)), pairs = titlesOf(row) ?? (cells.length === 2 && about(cells[0]) && /\d/.test(cells[1]) ? [{ label: cells[0], value: cells[1] }] : null);
    if (pairs) { said.push(...pairs.filter((pair) => pair.label)); continue; }
    if (cells.length >= 2 && cells.every((cell) => isName(cell) && !/:$/.test(cell))) { head = at; break; }
    // "Signature:" with nothing beside it yet.
    if (!cells.some((cell) => /:$/.test(cell))) return null;
  }
  if (head < 0 || !said.some((pair) => about(pair.label))) return null;
  const header = rows[head].map((cell) => cell.trim()), body = rows.slice(head + 1).filter((row) => filledAt(row).length > 1 && titlesOf(row) === null);
  if (header.some((name) => name && (caseNamed(name) || subjectNamed(name))) || !body.some((row) => row.some((cell) => looksLikeDate(cell.trim())))) return null;
  const own = [...new Map(said.map((pair) => [pair.label.replace(/\s*:$/, "").trim(), pair.value]))].filter(([name]) => !header.some((other) => other.toLowerCase() === name.toLowerCase()));
  return own.length ? { rows: [[...own.map(([name]) => name), ...header], ...body.map((row) => likeRow(row, [...own.map(([, value]) => value), ...row]))], form: own.map(([name]) => name) } : null;
}

/**
 * Round LM-C122: a report of an accounting program: each customer or order alone in a column of its own before those with a name,
 * its rows below, "Total for O-12" under them. As titles over blocks, in the table's first column. Null for any other sheet.
 */
function titlesApart(rows: Rows): Rows | null {
  const head = rows.slice(0, 20).findIndex((row) => { const at = filledAt(row); return at.length >= 3 && at[0] > 0 && at.every((column) => isName(text(row, column))); });
  if (head < 0) return null;
  const first = filledAt(rows[head])[0], under = rows.slice(head + 1), before = under.filter((row) => { const at = filledAt(row); return at.length > 0 && at[0] < first; });
  if (before.length < 3 || !before.every((row) => { const at = filledAt(row); return at.length === 1 || TOTAL.test(text(row, at[0])) || at[1] >= first && isName(text(row, at[0])); })) return null;
  const alone = before.filter((row) => filledAt(row).length === 1).length;
  if (alone < 3 || under.filter((row) => filledAt(row)[0] >= first).length < alone) return null;
  return rows.map((row) => { const at = filledAt(row)[0]; return likeRow(row, at < first ? [row[at], ...row.slice(first + 1)] : row.slice(first)); });
}

function laidOut(rows: Rows): { rows: string[][]; note: SheetLayoutNote } | null {
  const apart = titlesApart(rows), blocks = apart && blockTable(apart);
  if (blocks) return { rows: blocks.rows, note: { beside: [], ...(blocks.blocks ? { blocks: blocks.blocks } : {}), ...(blocks.monthDays ? { monthDays: blocks.monthDays } : {}) } };
  const found = tableColumns(rows);
  const inner = found ? rows.map((row) => likeRow(row, found.columns.map((column) => row[column] ?? ""))) : rows;
  const made = blockTable(inner);
  const form = made ? null : formTable(inner);
  if (form) return { rows: form.rows, note: { beside: found?.beside ?? [], form: form.form } };
  if (!found && !made) return null;
  // A title above the table that stood in a column left out is no remark of a row.
  return { rows: made?.rows ?? inner as string[][], note: { beside: found?.beside ?? [], ...(made?.blocks ? { blocks: made.blocks } : {}), ...(made?.monthDays ? { monthDays: made.monthDays } : {}) } };
}

/** The one table of a sheet laid out for people, and what was left out of it; null for a sheet that is a table already. */
export function tableOfSheet(rows: Rows): { rows: string[][]; note: SheetLayoutNote } | null {
  if (rows.length > FIRST && !laidOut(rows.slice(0, FIRST))) return null;
  return laidOut(rows);
}

/** A row that names the columns of a table: three words or more side by side, each once. */
const headsTable = (row: readonly string[]) => { const at = filledAt(row), cells = at.map((column) => text(row, column).toLowerCase()); return at.length >= 3 && at[at.length - 1] - at[0] < at.length && !cells.some((cell) => /\d/.test(cell)) && cells.every(isName) && new Set(cells).size === cells.length; };
/** Whether the rows under a header are its data: a column of dates, numbers or codes, which the header has none of. */
function holdsData(header: readonly string[], rows: Rows): boolean {
  return rows.length >= 3 && filledAt(header).some((column) => { const cells = rows.map((row) => text(row, column)).filter(Boolean); return cells.length >= rows.length * 0.5 && cells.filter((cell) => NUMBER.test(cell) || looksLikeDate(cell) || /\d/.test(cell) && !/\s/.test(cell)).length >= cells.length * 0.8; });
}

/**
 * Round LM-C120: the tables of a sheet that holds more than one: the orders, and further down, after an empty line, their
 * steps under a header of their own; or the two side by side. Null for a sheet of one table.
 */
export function tablesOfSheet(rows: Rows): string[][][] | null {
  if (rows.length < 8 || rows.length > 200_000) return null;
  const width = rows.reduce((most, row) => Math.max(most, row.length), 0), full = rows.map((row) => row.some((cell) => cell.trim()));
  // Below each other.
  const starts = rows.flatMap((row, at) => {
    if (!headsTable(row)) return [];
    let end = at + 1;
    while (end < rows.length && full[end]) end++;
    return holdsData(row, rows.slice(at + 1, Math.min(end, at + 201))) ? [at] : [];
  });
  const key = (at: number) => rows[at].map((cell) => cell.trim().toLowerCase()).join("\0").replace(/\0+$/, "");
  if (starts.length > 1 && starts.length <= 6 && new Set(starts.map(key)).size === starts.length && starts.every((start, index) => (starts[index + 1] ?? rows.length) - start > 3)) {
    return starts.map((start, index) => {
      let end = starts[index + 1] ?? rows.length;
      // The line above the next header is that table's title.
      if (starts[index + 1] !== undefined && full[end - 1] && filledAt(rows[end - 1]).length === 1) end--;
      return [...(index ? [] : rows.slice(0, start)), ...rows.slice(start, end)].map((row) => likeRow(row, [...row]));
    });
  }
  // Side by side, an empty column between them and a name both have.
  const used = Array.from({ length: width }, () => false);
  for (const row of rows) for (const at of filledAt(row)) used[at] = true;
  const groups: [number, number][] = [];
  used.forEach((filled, at) => { if (!filled) return; if (at && used[at - 1]) groups[groups.length - 1][1] = at + 1; else groups.push([at, at + 1]); });
  if (groups.length < 2 || groups.length > 4) return null;
  const parts = groups.map(([from, to]) => rows.map((row) => Array.from({ length: to - from }, (_, at) => row[from + at] ?? "")).filter((row) => row.some((cell) => cell.trim())));
  const heads = parts.map((part) => part.slice(0, 5).find((row, at) => headsTable(row) && holdsData(row, part.slice(at + 1, at + 201))));
  if (heads.some((head) => !head)) return null;
  const names = heads.map((head) => new Set(head!.map((cell) => cell.trim().toLowerCase()).filter(Boolean)));
  return names.slice(1).every((own, index) => names.slice(0, index + 1).some((other) => [...own].some((name) => other.has(name)))) ? parts : null;
}

/** A sheet of nothing but a number, as programs call it ("Sheet1", "Tabelle 2"). */
const NO_NAME = /^(sheet|tabelle|tabellenblatt|blatt|blad|feuil|feuille|hoja|foglio|planilha|table|ark|arkusz|list|лист)?[\s_(-]*\d*\)?$/i;
/** A sheet a month, a week, a quarter or a year: its rows say when themselves. */
export const periodName = (name: string) => /(?<!\d)(19|20)\d\d(?!\d)|^(kw|cw|w|wk|week|woche|semaine|q|quarter|quartal)[\s._-]*\d{1,2}\b|^\d{1,2}[-./]\d{1,2}/i.test(name.trim()) || name.trim().split(/[\s._-]+/).some((word) => monthOf(word) > 0);

const STEP_TABS = ["Step", "Stage"];
/** The column of the names of tables that each hold a step of the cases, or null for any others. */
export const stepTab = (header: readonly string[], parts: readonly { name: string; rows: Rows }[]): string | null => { const column = tabColumn(header, parts); return column !== null && STEP_TABS.includes(column) ? column : null; };

/**
 * Round LM-C120: what the names of sheets with the same columns say of their rows, where nothing in the rows does: a sheet
 * for each step ("Intake", "Treatment"), each with the cases that came to it; a sheet for each person or team, over which
 * the cases go; else whatever the cases of one sheet have in common. Null for months and for "Sheet1", "Sheet2".
 */
export function tabColumn(header: readonly string[], parts: readonly { name: string; rows: Rows }[]): string | null {
  const named = parts.map((part) => part.name.trim());
  if (parts.length < 2 || named.some((name) => NO_NAME.test(name)) || named.filter(periodName).length > named.length / 2) return null;
  const cells = (rows: Rows, at: number) => rows.map((row) => (row[at] ?? "").trim()).filter(Boolean);
  // A column says it already ("Status" on the sheet "Closed").
  if (header.some((_, at) => parts.every((part) => { const own = cells(part.rows, at); return own.length > 0 && own.filter((cell) => cell.toLowerCase() === part.name.trim().toLowerCase()).length >= own.length * 0.8; }))) return null;
  const free = (...wanted: string[]) => wanted.find((name) => !header.some((other) => other.trim().toLowerCase() === name.toLowerCase())) ?? `${wanted[0]} (sheet)`;
  const rows = parts.flatMap((part) => part.rows.slice(0, 300)), ids = header.findIndex((name, at) => (caseNamed(name) || subjectNamed(name) || numberedValues(rows, at)) && !looksLikeDate(cells(rows, at)[0] ?? "") && idsAcross(parts.map((part) => cells(part.rows, at))));
  if (ids >= 0 && !header.some((name) => surelyStep(name))) return free(...STEP_TABS);
  const caseColumn = guessCsvRoles(header, rows).caseColumn, at = header.indexOf(caseColumn ?? "");
  if (at >= 0 && !header.some((name) => personNamed(name))) {
    const on = new Map<string, Set<number>>(), times = new Map<string, number>();
    parts.forEach((part, index) => { for (const id of cells(part.rows, at)) { on.set(id, (on.get(id) ?? new Set()).add(index)); times.set(id, (times.get(id) ?? 0) + 1); } });
    const longer = [...on].filter(([id]) => times.get(id)! > 1);
    if (longer.length >= 3 && longer.filter(([, sheets]) => sheets.size > 1).length >= longer.length * 0.4) return free("Person or team", "Done by");
  }
  return free("Sheet", "Sheet name");
}

/**
 * Round LM-C120: a plan with a sheet a week, the days across the top of each, as one table of all the days; null for any
 * other workbook. Only the first week opened.
 */
export function weeksAsOne<Sheet extends { name: string; hidden: boolean; rows: string[][] }>(sheets: readonly Sheet[]): { sheets: Sheet[]; name: string; names: string[] } | null {
  const weeks = sheets.flatMap((sheet) => {
    if (sheet.hidden) return [];
    const rows = sheet.rows.filter((row) => row.some((cell) => cell.trim())), at = rows.slice(0, 6).findIndex((row) => namesPeriods(row.filter((cell) => cell.trim())));
    if (at < 0 || rows.length < at + 2) return [];
    const header = rows[at].map((cell) => cell.trim()), days = header.flatMap((name, column) => namesPeriods([name, name, name, name]) ? [column] : []);
    return [{ sheet, header, days, kept: header.map((_, column) => column).filter((column) => !days.includes(column) && header[column]), rows: rows.slice(at + 1) }];
  });
  if (weeks.length < 2 || new Set(weeks.map((week) => week.kept.map((column) => week.header[column].toLowerCase()).join("\0"))).size > 1) return null;
  const days = weeks.flatMap((week) => week.days.map((column) => week.header[column]));
  if (new Set(days).size < days.length) return null;
  const kept = weeks[0].kept.map((column) => weeks[0].header[column]), made = new Map<string, string[]>(), rows: string[][] = [];
  let from = kept.length;
  for (const week of weeks) {
    const seen = new Set<string>();
    for (const row of week.rows) {
      const own = week.kept.map((column) => (row[column] ?? "").trim()), key = own.join("\0"), once = own.some(Boolean) && !seen.has(key);
      let line = once ? made.get(key) : undefined;
      if (!line) { rows.push(line = [...own, ...days.map(() => "")]); if (once) made.set(key, line); }
      seen.add(key);
      week.days.forEach((column, index) => { line[from + index] = row[column] ?? ""; });
    }
    from += week.days.length;
  }
  const names = weeks.map((week) => week.sheet.name), name = `${names[0]} to ${names[names.length - 1]}`;
  if (!acrossPlan([...kept, ...days], rows)) return null;
  const first = weeks[0].sheet, parts = new Set<Sheet>(weeks.map((week) => week.sheet));
  return { sheets: sheets.flatMap((sheet) => sheet === first ? [{ ...first, name, rows: [[...kept, ...days], ...rows] }] : parts.has(sheet) ? [] : [sheet]), name, names };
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
  if (note.monthDays) told.push(`The numbers in “${note.monthDays.column}” are the days of the month ${note.monthDays.sheets ? "their sheet is named for" : "that stands over them"}.`);
  if (note.swapped) told.push(swappedDaysText(note.swapped));
  if (note.tables) told.push(`There are ${note.tables} tables here, each with columns of its own. They are read as if each stood on a sheet of its own.`);
  if (note.form) told.push(`What is written over the table (${note.form.slice(0, 4).map((name) => `“${name}”`).join(", ")}${note.form.length > 4 ? ", …" : ""}) is in columns of its own, on each of its rows.`);
  if (note.tabs) told.push(`The ${note.tabs.files ? "files" : "sheets"} have the same columns and are read as one table; which ${note.tabs.files ? "file" : "sheet"} each row is from (${note.tabs.names.slice(0, 3).map((name) => `“${name}”`).join(", ")}${note.tabs.names.length > 3 ? ", …" : ""}) is in the column “${note.tabs.column}”.`);
  const colour = note.looks?.find((name) => name.startsWith(COLOUR));
  if (colour) told.push(`The colours of the rows are in a column of their own, “${colour}”.`);
  if (note.beside.length) {
    const shown = note.beside.slice(0, 2).map((remark) => `“${remark.length > 60 ? `${remark.slice(0, 57)}…` : remark}”`).join(", ");
    told.push(`${note.beside.length === 1 ? "One cell" : `${note.beside.length.toLocaleString("en-US")} cells`} beside the table ${note.beside.length === 1 ? "was" : "were"} left out: ${shown}${note.beside.length > 2 ? " and others" : ""}.`);
  }
  return told.join(" ");
}
