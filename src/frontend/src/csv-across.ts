// Round LM-C90: tables whose steps run across the page.
//
// Boards and plans kept by hand rarely have a row per event. A row for each
// order and a column for each day or week, the order's status in the cells
// ("2025-03-03, 2025-03-04, …" or "KW 10, KW 11, …"); a plan with the steps
// down the side, a project in each column and the dates between; a session's
// whole way in one cell ("Landing > Search > Cart"). None of them could open:
// a day was taken for the case and another for the step. The first and the
// last get a row for each step here; the plan is turned over, so each project
// is a row with a date for each step, which the picker reads (csv-milestones.ts).
import { csvDataRows, csvHeaderLine, csvHeaderNames, csvRecords, delimiterForHeader } from "./app-logic";
import { looksLikeDate } from "./csv-column-guess";
import { fileRewrittenInPieces } from "./csv-date-time";
import { monthOf } from "./loose-times";
import { dayFirstColumn, SEEN_UNTIL } from "./step-durations";

const SAMPLE_ROWS = 200;
const DAY = 86_400_000;
const two = (value: number) => String(value).padStart(2, "0");
const iso = (time: number) => new Date(time).toISOString().slice(0, 10);
/** A day as "2025-03-03", or null where there is none (31 February). */
const day = (year: number, month: number, date: number): string | null => {
  const text = `${year < 100 ? 2000 + year : year}-${two(month)}-${two(date)}`, time = Date.parse(text);
  return Number.isNaN(time) || iso(time) !== text ? null : text;
};
/** The Monday of a calendar week (ISO 8601). */
const monday = (year: number, week: number): string | null => {
  if (week < 1 || week > 53) return null;
  const fourth = Date.UTC(year, 0, 4), start = fourth - (new Date(fourth).getUTCDay() + 6) % 7 * DAY;
  return iso(start + (week - 1) * 7 * DAY);
};

export type Period = "day" | "week" | "month" | "quarter" | "year";
interface Named { period: Period; /** Null: the name leaves the year out. */ year: number | null; at: (year: number) => string | null; /** Its place in a year, to see where the next one begins. */ order: number }

const WEEK_WORD = "(?:kw|kalenderwoche|week|wk|w|cw|semaine|sem|semana|settimana|uke|vecka|uge|tydzień)";
const WEEK_FIRST = new RegExp(`^${WEEK_WORD}[\\s.\\-_]*(\\d{1,2})(?:[\\s/.\\-_,]+(\\d{4}|\\d{2}))?$`, "i");
const YEAR_WEEK = new RegExp(`^(\\d{4})[\\s/.\\-_]*${WEEK_WORD}[\\s.\\-_]*(\\d{1,2})$`, "i");
const WEEKDAY_BEFORE = /^\p{L}{2,10}\.?,?\s+(?=\d{1,4}[-/.])/u;

/** The day, week or month a column is named for, or null. `dayFirst`: "03/04/2025" is 3 April. */
function named(column: string, dayFirst: boolean): Named | null {
  let match = WEEK_FIRST.exec(column.trim());
  const week = (number: number, year: number | null): Named => ({ period: "week", year, at: (own) => monday(own, number), order: number });
  if (match) return week(Number(match[1]), match[2] ? Number(match[2]) + (match[2].length === 2 ? 2000 : 0) : null);
  if (match = YEAR_WEEK.exec(column.trim())) return week(Number(match[2]), Number(match[1]));
  // Excel writes a date's midnight along ("2025-03-03 00:00:00"), a board its weekday ("Mo 03.03.").
  const text = column.trim().replace(/[ T]00:00(:00(\.0+)?)?Z?$/, "").replace(WEEKDAY_BEFORE, "");
  const on = (year: number | null, month: number, date: number): Named | null => month < 1 || month > 12 || date < 1 || date > 31 ? null
    : { period: "day", year, at: (own) => day(own, month, date), order: month * 100 + date };
  const inMonth = (year: number, month: number): Named | null => month < 1 || month > 12 ? null : { period: "month", year, at: (own) => day(own, month, 1), order: month };
  if (match = /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})$/.exec(text)) return on(Number(match[1]), Number(match[2]), Number(match[3]));
  if (match = /^(\d{1,2})([-/.])(\d{1,2})\2(\d{4}|\d{2})$/.exec(text)) {
    const [first, second] = [Number(match[1]), Number(match[3])], year = Number(match[4]) + (match[4].length === 2 ? 2000 : 0);
    return dayFirst || match[2] === "." || first > 12 ? on(year, second, first) : on(year, first, second);
  }
  if (match = /^(\d{1,2})\.(\d{1,2})\.?$/.exec(text)) return on(null, Number(match[2]), Number(match[1]));
  if (match = /^(\d{4})[-/.](\d{1,2})$/.exec(text)) return inMonth(Number(match[1]), Number(match[2]));
  if (match = /^(\d{1,2})\.?[-/ ]?(\p{L}{3,12})\.?(?:[-/ ,]+(\d{4}|\d{2}))?$/u.exec(text)) {
    const month = monthOf(match[2]), year = match[3] ? Number(match[3]) + (match[3].length === 2 ? 2000 : 0) : null;
    return month ? on(year, month, Number(match[1])) : null;
  }
  const inQuarter = (number: number, year: number): Named => ({ period: "quarter", year, at: (own) => day(own, number * 3 - 2, 1), order: number });
  if (match = /^q([1-4])[\s\-/'.]*(\d{4}|\d{2})$/i.exec(text)) return inQuarter(Number(match[1]), Number(match[2]) + (match[2].length === 2 ? 2000 : 0));
  if (match = /^(\d{4})[\s\-/.]*q([1-4])$/i.exec(text)) return inQuarter(Number(match[2]), Number(match[1]));
  if (match = /^(?:19|20)\d\d$/.exec(text)) return { period: "year", year: Number(text), at: (own) => day(own, 1, 1), order: 0 };
  if (match = /^(\p{L}{3,12})\.? ?[-/']? ?(\d{4})$/u.exec(text)) { const month = monthOf(match[1]); return month ? inMonth(Number(match[2]), month) : null; }
  if (match = /^(\p{L}{3,12})\.? (\d{1,2})(?:,? (\d{4}))?$/u.exec(text)) { const month = monthOf(match[1]); return month ? on(match[3] ? Number(match[3]) : null, month, Number(match[2])) : null; }
  return null;
}

/** Round LM-C310: "Jan-24" as Excel writes a month by itself, "Jul.93", "Jan 24", "24-Jan": the month and the number beside it. */
const MONTH_NUMBER = /^(\p{L}{3,12})[.\s\-/'’]*(\d{2})$/u, NUMBER_MONTH = /^(\d{2})[.\s\-/'’]+(\p{L}{3,12})\.?$/u;
/** Whether the numbers beside the months are years: the columns go from month to month, and over the new year to the next number. */
function yearsOfMonths(names: readonly string[], thisYear: number): (Named | null)[] | null {
  const found = names.map((name) => { const text = name.trim(), first = MONTH_NUMBER.exec(text), last = first ? null : NUMBER_MONTH.exec(text), month = monthOf(first?.[1] ?? last?.[2] ?? ""); return month ? { month, number: Number(first?.[2] ?? last![1]), first: !!first, blank: /\s/.test(text) } : null; });
  const read = found.flatMap((one) => one ?? []);
  if (read.length < 4) return null;
  const year = (number: number) => number > thisYear % 100 + 10 ? 1900 + number : 2000 + number, at = read.map((one) => year(one.number) * 12 + one.month);
  if (at.slice(1).filter((own, before) => own - at[before] === 1).length < (at.length - 1) * 0.8) return null;
  // The 15th of each month reads the same way: "15 Jan, 15 Feb", or "Jan 15" as Americans write it.
  if (new Set(read.map(({ number }) => number)).size === 1 && (!read[0].first || read[0].blank && Math.abs(year(read[0].number) - thisYear) > 3)) return null;
  return found.map((one) => one && { period: "month", year: year(one.number), at: (own) => day(own, one.month, 1), order: one.month });
}

/** Round LM-C310: names that all say the same before or after the time: "Status 2024-01", "status_2024_02", "Mar 2024 Stage". */
function sharedWords(names: readonly string[]): string[] | null {
  const spoken = names.map((name) => name.trim().replace(/_/g, " ")), times = new Map<string, number>();
  const parts = spoken.map((name) => ({ before: /^(\p{L}[\p{L} ]*?)[\s:.-]+(?=\S*\d)/u.exec(name), after: /[\s:.-]+(\p{L}[\p{L} ]*)$/u.exec(name) }));
  for (const { before, after } of parts) for (const own of [before && `<${before[1]}`, after && `>${after[1]}`]) if (own) times.set(own, (times.get(own) ?? 0) + 1);
  // Two sets of columns, a state and an owner a month, are left as they are.
  const often = [...times].filter(([word, count]) => count >= 4 && !monthOf(word.slice(1)) && !new RegExp(`^${WEEK_WORD}$`, "i").test(word.slice(1)));
  if (often.length !== 1) return null;
  const [[word]] = often, own = word.slice(1);
  return spoken.map((name, at) => {
    const { before, after } = parts[at];
    return word[0] === "<" ? before?.[1] === own ? name.slice(before[0].length).replace(/(?<=\d) (?=\d)/g, "-") : "" : after?.[1] === own ? name.slice(0, -after[0].length).replace(/(?<=\d) (?=\d)/g, "-") : "";
  });
}
/** Cells that say there is nothing. */
const NOTHING = /^(?:n\.?\/?a\.?|null|nan|nil|[-–—.?]+)$/i;

/** A row for each order, a column for each day: what each of them held, and from when. */
export interface DayColumns { kind: "days"; kept: number[]; days: Array<{ at: number; date: string }>; period: Period; /** The year taken for names without one. */ year: number | null; step: string; time: string }
/** The steps of a case in one cell, one after the other. */
export interface PathCell { kind: "path"; at: number; name: string; separator: string; step: string; position: string }
/** The steps down the side, a case in each column. */
export interface TurnedTable { kind: "turned"; caseName: string; steps: number }
/** Round LM-C120: a plan with the orders in the cells: a row for each machine (or none), a column for each day, "O-012" or "O-012 Packing" where they meet. */
export interface PlannedCells { kind: "cells"; kept: number[]; days: Array<{ at: number; date: string }>; year: number | null; caseName: string; /** Null: the cells hold the orders alone, and the first column says where each was. */ step: string | null; time: string }
/** Round LM-C121: a list for each step, side by side: what came to it, below each other, with the day ("O-012 (03.03.2025)"). */
export interface StageLists { kind: "lists"; caseName: string; steps: number }
export type AcrossPlan = DayColumns | PathCell | TurnedTable | PlannedCells | StageLists;

/** "O-012 (03.03.2025)", "O-012 – 3 Mar 2025 08:15", "O-012, 03/03/2025": the case and the day it came there. */
const DATED_CARD = /^((?=\S*\d)[\p{L}\d][\p{L}\d./_#-]*)(?:\s*[:,;–-]\s*|\s+|\s*\n\s*)\(?([^()]{6,30})\)?$/u;
const datedCard = (value: string): { id: string; date: string } | null => { const match = DATED_CARD.exec(value.trim()); return match && !looksLikeDate(match[1]) && looksLikeDate(match[2].trim()) ? { id: match[1], date: match[2].trim() } : null; };
function stageLists(names: readonly string[], rows: readonly string[][]): StageLists | null {
  if (names.length < 2 || names.some((name) => !LETTER.test(name) || looksLikeDate(name)) || new Set(names).size < names.length) return null;
  const columns = names.map((_, at) => filledCells(rows, at)), cards = columns.map((cells) => cells.map(datedCard));
  if (columns.some((cells, at) => cells.length < 1 || cards[at].filter(Boolean).length < cells.length * 0.9) || columns.flat().length < 6) return null;
  // What stands in one list comes to the others: the rows themselves mean nothing.
  const lists = cards.map((list) => new Set(list.flatMap((card) => card?.id ?? []))), all = new Set(lists.flatMap((list) => [...list]));
  return [...all].filter((id) => lists.filter((list) => list.has(id)).length > 1).length >= all.size * 0.3 ? { kind: "lists", caseName: freeName(names, "Case ID", "Case number"), steps: names.length } : null;
}

/** "O-012 Packing", "4711: Sägen", "O-012": which case and what was done, or null. */
const PLANNED = /^((?=\S*\d)[\p{L}\d][\p{L}\d./_#-]*?)(?:\s*[:,–-]\s+|\s+|\s*\n\s*|$)(\p{L}[^\n]*)?$/u;
/** Round LM-C121: the hours that went into it, as a timesheet has them ("O-012 Picking 3h"). */
const HOURS_AFTER = /(?<=\S)[\s,;(–-]+\d+(?:[.,]\d+)?\s?(?:h|hrs?|hours?|std\.?|stunden|min\.?|uur)\)?$/i;
const plannedCell = (value: string): { id: string; step: string } | null => { const match = PLANNED.exec(value.trim()); return match && !looksLikeDate(match[1]) ? { id: match[1], step: (match[2] ?? "").replace(HOURS_AFTER, "").trim() } : null; };
/** A cell with several orders, one a line or parted by a comma or semicolon. */
const plannedCells = (value: string) => value.split(/\n|;|,(?=\s*[\p{L}\d./_#-]*\d)/u).map((part) => part.trim()).filter(Boolean).map(plannedCell);

/** Whether a row names days, weeks or months over most of its columns: the header of a board, whose rows fill few of them. */
export const namesPeriods = (row: readonly string[]): boolean => { const found = row.map((name) => named(name, false)).filter(Boolean).length; return found >= 4 && found >= row.length * 0.5; };

const freeName = (names: readonly string[], ...wanted: string[]): string => {
  const taken = new Set(names.map((name) => name.trim().toLowerCase()));
  return wanted.find((name) => !taken.has(name.toLowerCase())) ?? `${wanted[0]} (step)`;
};
const LETTER = /\p{L}/u;
const filledCells = (rows: readonly string[][], at: number) => rows.map((row) => (row[at] ?? "").trim()).filter(Boolean);

/** The dates of the columns named for them, in order; `year`: the one taken where some name none. Null where two are the same. */
function datesOf(found: readonly (Named | null)[], places: readonly number[], thisYear: number): { days: Array<{ at: number; date: string }>; year: number | null } | null {
  // Names without a year run on into the next one ("KW 51, KW 52, KW 1").
  const start = found.find((each) => each?.year)?.year ?? thisYear;
  let year = start, before = 0, bare = false;
  const days = places.flatMap((at) => {
    const { year: own, order, at: when } = found[at]!;
    if (own !== null) year = own; else { bare = true; if (order < before) year++; }
    before = order;
    const date = when(year);
    return date ? [{ at, date }] : [];
  }).sort((a, b) => a.date.localeCompare(b.date));
  if (days.length < 4 || new Set(days.map(({ date }) => date)).size < days.length) return null;
  return { days, year: bare ? start : null };
}

/** The orders in a plan's cells: codes that come again on other days or beside another step. */
function plannedDays(names: readonly string[], rows: readonly string[][], found: readonly (Named | null)[], places: readonly number[], kept: readonly number[], thisYear: number): PlannedCells | null {
  const all = places.flatMap((at) => filledCells(rows, at)).flatMap(plannedCells), read = all.flatMap((cell) => cell ?? []);
  if (read.length < 8 || read.length < all.length * 0.9 || read.every(({ id }) => /^\d{1,3}([.:]\d+)?$/.test(id))) return null;
  const ids = new Map<string, number>(), steps = new Set(read.map((cell) => cell.step.toLowerCase())), worded = read.filter((cell) => cell.step).length >= read.length * 0.9;
  for (const { id } of read) ids.set(id, (ids.get(id) ?? 0) + 1);
  if (ids.size < 3 || [...ids.values()].filter((count) => count > 1).length < ids.size * 0.5) return null;
  // Without words the first column says what was done, or where ("Saw 1"): it needs one.
  if (worded ? steps.size > Math.max(8, read.length * 0.3) : !kept.length || steps.size > 1) return null;
  const dated = datesOf(found, places, thisYear);
  return dated && { kind: "cells", kept: [...kept], ...dated, caseName: freeName(names, "Case ID", "Case number"), step: worded ? freeName(names, "Step", "Activity") : null, time: freeName(names, "Date", "Day") };
}

function dayColumns(names: readonly string[], rows: readonly string[][], thisYear: number): DayColumns | PlannedCells | null {
  const dayFirst = dayFirstColumn(names), read = (own: readonly string[]) => yearsOfMonths(own, thisYear) ?? own.map((name) => named(name, dayFirst));
  const periodOf = (own: readonly (Named | null)[]) => (["day", "week", "month", "quarter", "year"] as const).find((kind) => own.filter((each) => each?.period === kind).length >= 4);
  let found = read(names), period = periodOf(found);
  if (!period) { const bare = sharedWords(names); if (bare) period = periodOf(found = read(bare)); }
  if (!period) return null;
  const places = found.flatMap((each, at) => each?.period === period ? [at] : []), kept = names.map((_, at) => at).filter((at) => !places.includes(at));
  const cells = period === "day" ? plannedDays(names, rows, found, places, kept, thisYear) : null;
  if (cells) return cells;
  if (!kept.length) return null;
  // What the cells hold are states: words, few of them, coming again. Hours, amounts and ticks are none.
  const values = places.flatMap((at) => filledCells(rows, at)).filter((value) => !NOTHING.test(value)), kinds = new Set(values);
  if (values.length < 4 || kinds.size < 2 || kinds.size > Math.max(3, Math.min(60, values.length * 0.5)) || values.filter((value) => LETTER.test(value) && !looksLikeDate(value)).length < values.length * 0.9 || Math.max(...values.map((value) => value.length)) > 80) return null;
  const dated = datesOf(found, places, thisYear);
  if (!dated) return null;
  const { days, year } = dated;
  return { kind: "days", kept, days, period, year, step: freeName(names, "Status", "State"), time: freeName(names, "Date", "Since") };
}

const PATH_NAME = /(^|[^\p{L}])(path|trace|steps|journey|route|sequence|flow|history|variant|activities|events|stages|verlauf|pfad|weg|ablauf|schritte|parcours|recorrido|ruta|secuencia|percorso|historie)([^\p{L}]|$)/iu;
/** Paths of folders, areas and categories say where something is, not what was done. */
const PLACE_NAME = /file|folder|area|category|url|uri|directory|dir\b|breadcrumb|iteration|source|class|kategorie|ordner|bereich/i;
/** A list of variants: each row stands for many cases. */
const COUNT_NAME = /^\W*(count|cases|frequency|occurrences|number of cases|anzahl|anzahl fälle|häufigkeit|#|n)\W*$/i;
const SEPARATORS = [" --> ", " -> ", "-->", "->", " → ", "→", " => ", "=>", " » ", " > ", ">", " | ", ";", ","];

function pathCell(names: readonly string[], rows: readonly string[][]): PathCell | null {
  if (rows.length < 2 || names.some((name) => COUNT_NAME.test(name))) return null;
  for (const [at, name] of names.entries()) {
    const spoken = name.replace(/([\p{Ll}])(\p{Lu})/gu, "$1 $2").replace(/_/g, " ");
    if (!PATH_NAME.test(spoken) || PLACE_NAME.test(spoken)) continue;
    const values = filledCells(rows, at);
    // Round OT: records written as JSON ("contextActivities" of xAPI's statements, "[{"id": …, "objectType": …}]") are no way through a process.
    if (values.length < rows.length * 0.5 || values.some((value) => /^\[?\s*\{/.test(value))) continue;
    const separator = SEPARATORS.find((mark) => values.filter((value) => value.includes(mark)).length >= values.length * 0.6);
    if (!separator) continue;
    const parts = values.flatMap((value) => partsOf(value, separator)), kinds = new Set(parts);
    if (parts.length < values.length * 2 || kinds.size > Math.max(5, parts.length * 0.3) || kinds.size < 2 || parts.filter((part) => LETTER.test(part)).length < parts.length * 0.9 || Math.max(...parts.map((part) => part.length)) > 80) continue;
    // One row a case: a column whose values never come again.
    const own = names.some((_, other) => other !== at && filledCells(rows, other).length === rows.length && new Set(rows.map((row) => (row[other] ?? "").trim())).size === rows.length && !filledCells(rows, other).every(looksLikeDate));
    if (own) return { kind: "path", at, name, separator, step: freeName(names.filter((_, other) => other !== at), "Step", "Activity"), position: freeName(names, "Step no", "Position in path") };
  }
  return null;
}
/** A path's steps; a list's brackets and quotes around them go ("['a', 'b']"). */
const partsOf = (value: string, separator: string): string[] => value.replace(/^[[(<]\s*(?=.*[\])>]$)|(?<=^[[(<].*)[\])>]$/g, "").split(separator).map((part) => part.trim().replace(/^(['"])(.*)\1$/, "$2").trim()).filter(Boolean);

function turnedTable(names: readonly string[], rows: readonly string[][], whole: boolean): TurnedTable | null {
  if (!whole || names.length < 4 || rows.length < 3 || rows.length > 100) return null;
  const steps = rows.map((row) => (row[0] ?? "").trim()), cases = names.slice(1);
  // Steps are words, each once; the cases are numbered ("P-101", "Order 4711") or at least no dates' names.
  if (steps.some((step) => !LETTER.test(step)) || new Set(steps).size < steps.length || steps.filter((step) => /\d{2}/.test(step)).length > steps.length * 0.3) return null;
  if (new Set(cases).size < cases.length || cases.filter((name) => /\d/.test(name)).length < cases.length * 0.8 || cases.some((name) => looksLikeDate(name) || /date|datum|fecha|time|zeit/i.test(name))) return null;
  const dated = rows.filter((row) => { const cells = row.slice(1).map((value) => value.trim()).filter(Boolean); return cells.length > 0 && cells.filter(looksLikeDate).length >= cells.length * 0.8; });
  if (dated.length < 3 || dated.length < rows.length * 0.5) return null;
  // "P-101" to "P-124" under one word: what the cases are called is not in the file.
  return { kind: "turned", caseName: freeName(steps, "Case ID", "Case number"), steps: dated.length };
}

/** How the steps of a table run across the page, or null for one with a row an event (or a date column a step). */
export function acrossPlan(names: readonly string[], rows: readonly string[][], whole = true, thisYear = new Date().getUTCFullYear()): AcrossPlan | null {
  return dayColumns(names, rows, thisYear) ?? stageLists(names, rows) ?? pathCell(names, rows) ?? turnedTable(names, rows, whole);
}

const cell = (value: string, delimiter: string) => value.includes(delimiter) || /["\r\n]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value;

/** The CSV text with a row for each step. */
export function withStepsDown(text: string, delimiter: string, plan: AcrossPlan): string {
  const table = csvRecords(text, false, Number.POSITIVE_INFINITY).map((record) => csvHeaderNames(record, delimiter)), [names, ...rows] = table;
  const lines: string[] = [], add = (values: readonly string[]) => lines.push(values.map((value) => cell(value, delimiter)).join(delimiter));
  if (plan.kind === "turned") {
    add([plan.caseName, ...rows.map((row) => row[0].trim())]);
    names.slice(1).forEach((name, at) => add([name, ...rows.map((row) => row[at + 1] ?? "")]));
  } else if (plan.kind === "lists") {
    add([plan.caseName, "Step", "Date"]);
    names.forEach((name, at) => { for (const row of rows) { const card = datedCard(row[at] ?? ""); if (card) add([card.id, name.trim(), card.date]); } });
  } else if (plan.kind === "path") {
    const rest = (values: readonly string[]) => names.map((_, at) => values[at] ?? "").filter((_, at) => at !== plan.at);
    add([...rest(names), plan.step, plan.position]);
    for (const row of rows) { const own = rest(row); partsOf(row[plan.at] ?? "", plan.separator).forEach((step, at) => add([...own, step, String(at + 1)])); }
  } else if (plan.kind === "cells") {
    add([...plan.kept.map((at) => names[at]), plan.caseName, ...(plan.step === null ? [] : [plan.step]), plan.time]);
    // An order on for several days running was put there once.
    let before = new Set<string>();
    plan.days.forEach(({ at, date }) => {
      const now = new Set<string>();
      for (const row of rows) for (const cell of plannedCells(row[at] ?? "")) {
        const own = [...plan.kept.map((column) => (row[column] ?? "").trim()), cell?.id ?? "", ...(plan.step === null ? [] : [cell?.step ?? ""])], key = own.join("\0");
        if (!cell || now.has(key)) continue;
        now.add(key);
        if (!before.has(key)) add([...own, date]);
      }
      if (now.size) before = now;
    });
  } else {
    const until = !names.includes(SEEN_UNTIL);
    add([...plan.kept.map((at) => names[at]), plan.step, plan.time, ...(until ? [SEEN_UNTIL] : [])]);
    for (const row of rows) {
      const own = plan.kept.map((at) => row[at] ?? ""), states: Array<{ state: string; from: string; to: string }> = [];
      // A state is one step from the day it is first seen until another one is.
      for (const { at, date } of plan.days) { const state = (row[at] ?? "").trim(), last = states.at(-1); if (!state || NOTHING.test(state)) continue; if (last?.state === state) last.to = date; else states.push({ state, from: date, to: date }); }
      // Round LM-C310: and the last one as long as the table shows it.
      states.forEach(({ state, from, to }, index) => add([...own, state, from, ...(until ? [index === states.length - 1 && to !== from ? to : ""] : [])]));
    }
  }
  return `${lines.join("\n")}\n`;
}

const read = new WeakMap<File, AcrossPlan>();
export function keepStepsAcross(from: File, to: File): void { const plan = read.get(from); if (plan) read.set(to, plan); }

/** A plan may lie ahead of the day it was saved on by this many days. */
const AHEAD = 200;
/** And a board of the next weeks, filled in beforehand, ends within these. */
const SOON = 60;
/**
 * Round LM-C378: last year's board saved again in January: "CW02" to "CW23" were read as the weeks to come, though what a case was in by then has
 * been seen. Where all of it would lie ahead of the day the file was saved on, the year before is meant.
 */
export function seenBefore(plan: AcrossPlan | null, lastYear: () => AcrossPlan | null, saved: number): AcrossPlan | null {
  if (!plan || plan.kind !== "days" && plan.kind !== "cells" || plan.year === null || Date.parse(plan.days[0].date) <= saved + (plan.kind === "days" ? 0 : AHEAD) * DAY || Date.parse(plan.days[plan.days.length - 1].date) <= saved + SOON * DAY) return plan;
  return lastYear() ?? plan;
}

/** The table with a row for each step, or null for one whose steps do not run across. */
export async function fileWithStepsDown(file: File, sample: string, truncated: boolean): Promise<File | null> {
  const header = csvHeaderLine(sample);
  if (!header) return null;
  const rows = csvDataRows(sample, truncated, SAMPLE_ROWS), delimiter = delimiterForHeader(file.name, header, rows) ?? ",";
  // The year a board without one was last saved in.
  const saved = file.lastModified || Date.now(), year = new Date(saved).getUTCFullYear(), names = csvHeaderNames(header, delimiter), cells = rows.map((row) => csvHeaderNames(row, delimiter));
  const plan = seenBefore(acrossPlan(names, cells, !truncated, year), () => acrossPlan(names, cells, !truncated, year - 1), saved);
  if (!plan) return null;
  const written = await fileRewrittenInPieces(file, (text) => withStepsDown(text, delimiter, plan));
  read.set(written, plan);
  return written;
}

/** What is said of a table read so, or null. */
export function stepsAcrossText(file: File | null | undefined): string | null {
  const plan = file && read.get(file);
  if (!plan) return null;
  if (plan.kind === "turned") return `This table has its steps down the side and a case in each column. It is read the other way round: a row for each case, with the dates of its steps.`;
  if (plan.kind === "lists") return `This table has a list for each of its ${plan.steps} steps, side by side. Each entry is read as an event: the case, the step it stands under and its date.`;
  if (plan.kind === "path") return `“${plan.name}” holds all steps of a case in one cell. Each of them is read as an event of its own, in that order; the file says nothing about when each one happened.`;
  const { days, year } = plan;
  if (plan.kind === "cells") return `This plan has a column for each day (${days.length} from ${days[0].date} to ${days[days.length - 1].date}) and the cases in its cells. Each is read as an event of the case “${plan.caseName}” on that day${plan.step === null ? "" : `, with what the cell says after it as the step`}; the same one on the days after it is not counted again.${year === null ? "" : ` The columns name no year: ${year} is taken, by when the file was last saved.`}`;
  const { period } = plan;
  return `This table has a column for each ${period} (${days.length} from ${days[0].date} to ${days[days.length - 1].date}). A case enters a “${plan.step}” ${period === "day" ? "on the first day" : `in the first ${period}`} it is seen in it${period === "day" ? "" : `, dated the ${period === "week" ? "Monday" : "first day"} of that ${period}`}; the same one in the columns after it is not counted again.${year === null ? "" : ` The columns name no year: ${year} is taken, by when the file was last saved.`}`;
}
