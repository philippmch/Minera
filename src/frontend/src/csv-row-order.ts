// Round LM-C82: a table without any times.
//
// A list of steps written down by hand, a survey or a course's exercise has cases and steps, sometimes their
// position ("1, 2, 3"), and no date at all. The picker asked for a timestamp there was none for, and the log could
// not open. It opens in the order of its rows (or of the position) here, every step at one made-up date, so that
// the map, the variants and the models read right and no duration is invented.
import { csvHeaderNames, csvRecords } from "./app-logic";
import type { OrderColumns } from "./csv-newest-first";
import { forEachPieceOf } from "./csv-date-time";
import { dayFirstColumn, parseStartTime } from "./step-durations";
import { inChunks, inSlices, type Slices } from "./slices";
import { utf8TableFile } from "./opened-log-file";

/** The picker's timestamp of a table that has none. */
export const ROW_ORDER = "\u0000row order";
/** The date every step stands at. */
export const NO_DATE = "2000-01-01";
const COLUMN = "Timestamp (none in the file)";

const POSITION = /^(?:position|pos|sequence|seq|order|index|rank|step|event|activity|schritt|reihenfolge|rang|paso|orden|etape|ordre|volgorde)?[\s_.\-]*(?:no|nr|num|number|nummer|index|id|position|order|seq|sequence|#)?\.?$/i;
/** A column that counts the steps of each case ("Position", "Step no"), or null: whole numbers, none twice in a case. */
export function positionColumn(names: readonly string[], rows: readonly string[][], caseColumn: string | undefined, skip: readonly string[] = []): string | null {
  const caseAt = names.indexOf(caseColumn ?? "");
  if (caseAt < 0) return null;
  return names.find((name, at) => {
    if (at === caseAt || !name.trim() || skip.includes(name) || !POSITION.test(name.trim())) return false;
    const seen = new Set<string>();
    return rows.length > 0 && rows.every((row) => { const value = (row[at] ?? "").trim(), key = `${row[caseAt]}\u0000${value}`; if (!/^\d{1,9}$/.test(value) || seen.has(key)) return false; seen.add(key); return true; });
  }) ?? null;
}

const cell = (value: string, delimiter: string) => value.includes(delimiter) || /["\r\n]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value;
/** The new column's name; one of a table that has it already is numbered. */
export const orderColumnName = (names: readonly string[]): string => { let name = COLUMN; for (let n = 2; names.includes(name); n++) name = `${COLUMN} ${n}`; return name; };

/** The records with each case's put in order of a number column among the places they stand at; the cases keep theirs. */
function* casesInOrder(records: readonly string[], delimiter: string, caseAt: number, at: number): Slices<string[]> {
  const cases = new Map<string, Array<{ place: number; position: number }>>();
  yield* inChunks(records.length, (from, to) => {
    for (let place = from; place < to; place++) {
      const values = csvHeaderNames(records[place], delimiter), own = values[caseAt] ?? "", list = cases.get(own), position = Number((values[at] ?? "").trim() || Number.NaN), item = { place, position: Number.isNaN(position) ? Infinity : position };
      if (list) list.push(item); else cases.set(own, [item]);
    }
  });
  const rows = [...records], all = [...cases.values()];
  yield* inChunks(all.length, (from, to) => {
    for (const items of all.slice(from, to)) {
      const ordered = [...items].sort((a, b) => a.position === b.position ? a.place - b.place : a.position - b.position);
      items.forEach((item, index) => { rows[item.place] = records[ordered[index].place]; });
    }
  });
  return rows;
}

/** The table with a column that holds the one date, its rows in the order of `position` within each case where that is given. */
export async function fileInRowOrder(file: File, delimiter: string, caseColumn: string, position: string | null): Promise<{ file: File; column: string }> {
  const [header, ...records] = csvRecords(await (await utf8TableFile(file)).text(), false, Number.POSITIVE_INFINITY);
  const names = csvHeaderNames(header ?? "", delimiter), column = orderColumnName(names), at = position === null ? -1 : names.indexOf(position), caseAt = names.indexOf(caseColumn);
  const rows = at >= 0 && caseAt >= 0 ? await inSlices(casesInOrder(records, delimiter, caseAt, at)) : records;
  const parts: string[] = [`${header}${delimiter}${cell(column, delimiter)}\n`];
  for (let start = 0; start < rows.length; start += 20_000) parts.push(rows.slice(start, start + 20_000).map((row) => `${row}${delimiter}${NO_DATE}\n`).join(""));
  const made = new File(parts, file.name, { type: file.type || "text/csv", lastModified: file.lastModified });
  ordered.set(made, position ?? "");
  return { file: made, column };
}

const ordered = new WeakMap<File, string>();
/** Whether an opened table has no times of its own. A log opened again by a reload is known by its timestamp column. */
export const hasNoTimes = (file: File | null | undefined, timestampColumn?: string): boolean => !!file && (ordered.has(file) || !!timestampColumn?.startsWith(COLUMN));
export function keepRowOrder(from: File, to: File): void { const position = ordered.get(from); if (position !== undefined) ordered.set(to, position); }
/** What is said of such a log. */
export const rowOrderText = (file: File): string => `This log has no times. ${ordered.has(file) ? `The steps of each case are in the order of ${ordered.get(file) ? `“${ordered.get(file)}”` : "the rows"}` : "The steps of each case are in the order they were given"}, all on one made-up date (${NO_DATE}), so the map, the variants and the models hold, and durations, waits and dates say nothing.`;

// Round LM-C88: steps of a case at one time, told apart by a column that counts them.
//
// Process mining tools and ERP extracts keep days, or minutes, and say in a column of their own which step of a day
// comes first (Celonis' "_SORTING", bupaR's ".order", "Step no"). Without it an extract whose rows are in no order
// opened with 121 variants where there are 4. The rows are put in that order, which steps at one time then keep.

/** A column that is there to sort by; its numbers may come again in a case (Celonis gives each kind of step its own). */
const SORTING = /^[\W_]*(?:event|activity|step|row|case)?[\s_.\-]*(?:sort(?:ing|ierung|ierfolge)?|sort[\s_.\-]*(?:order|key|no|nr|index|id))[\W_]*$/i;
/** One that counts the steps of a case, as a position or a number of its own. */
const COUNTING = /^[\W_]*(?:(?:event|activity|step|task|line|item|history|change|version|lfd|laufende|seq|sequence|status)[\s_.\-]*(?:no|nr|num|number|nummer|index|idx|order|seq|sequence|position|pos)|version|lfd|order|seq|sequence|sequenz|position|pos|rank|reihenfolge)[\W_]*$/i;
const SAMPLE_BYTES = 4 << 20, SAMPLE_ROWS = 20_000;
/** How often the numbers must go up where the times do: a sorting column's may restart with rework, a count's not. */
const RISING = { sorting: 0.6, counting: 0.95 };

/** The column that tells the order of a case's steps at one time, where the rows do not stand in it; null for any other table. */
export function tieOrderColumn(names: readonly string[], rows: readonly string[][], columns: OrderColumns, skip: ReadonlySet<string> = new Set()): string | null {
  const [id, step, time] = [columns.id, columns.step, columns.time].map((name) => names.indexOf(name));
  if (id < 0 || step < 0 || time < 0) return null;
  const candidates = names.flatMap((name, at) => at === id || at === step || at === time || skip.has(name) || !SORTING.test(name) && !COUNTING.test(name) ? [] : [{ name, at, sorting: SORTING.test(name) }]);
  if (!candidates.length) return null;
  const dayFirst = dayFirstColumn(rows.slice(0, 1000).map((row) => row[time] ?? "")), cases = new Map<string, Array<{ row: readonly string[]; when: number }>>();
  for (const row of rows) {
    const own = (row[id] ?? "").trim(), when = parseStartTime(row[time] ?? "", dayFirst);
    if (!own || !Number.isFinite(when)) continue;
    const list = cases.get(own);
    if (list) list.push({ row, when }); else cases.set(own, [{ row, when }]);
  }
  for (const { name, at, sorting } of candidates.sort((a, b) => Number(b.sorting) - Number(a.sorting))) {
    if (!rows.every((row) => /^\d{0,12}(?:\.0+)?$/.test((row[at] ?? "").trim()))) continue;
    let up = 0, down = 0, wrong = 0, again = false;
    for (const events of cases.values()) {
      // By time, those at one time as the file has them.
      const inTime = events.map(({ row, when }) => ({ when, step: row[step] ?? "", number: Number((row[at] ?? "").trim() || Number.NaN) })).sort((a, b) => a.when - b.when);
      again ||= new Set(inTime.map((event) => event.number)).size < inTime.length;
      for (let i = 1; i < inTime.length; i++) {
        const [before, after] = [inTime[i - 1], inTime[i]];
        if (Number.isNaN(before.number) || Number.isNaN(after.number)) continue;
        if (before.when === after.when) { if (after.number < before.number && before.step !== after.step) wrong++; }
        else if (after.number > before.number) up++; else if (after.number < before.number) down++;
      }
    }
    if (wrong && (sorting || !again) && up + down > 0 && up >= (sorting ? RISING.sorting : RISING.counting) * (up + down)) return name;
  }
  return null;
}

const tied = new WeakMap<File, string>();
export function keepTieOrder(from: File, to: File): void { const column = tied.get(from); if (column !== undefined) tied.set(to, column); }
/** What the line that names the columns says of a table put in the order of such a column; "" for any other. */
export const tieOrderText = (file: File): string => { const column = tied.get(file); return column === undefined ? "" : `Of steps at the same time, “${column}” says which comes first.`; };

/** The table with each case's rows in the order of the column that tells it, where one does and the rows are not; null for any other. */
export async function fileInTieOrder(file: File, delimiter: string, columns: OrderColumns, skip?: ReadonlySet<string>): Promise<File | null> {
  const start = await file.slice(0, SAMPLE_BYTES).text(), [header] = csvRecords(start, false, 1), names = csvHeaderNames(header ?? "", delimiter);
  if (!names.some((name) => SORTING.test(name) || COUNTING.test(name))) return null;
  const sample = csvRecords(start, file.size > SAMPLE_BYTES, SAMPLE_ROWS).slice(1), column = tieOrderColumn(names, sample.map((row) => csvHeaderNames(row, delimiter)), columns, skip);
  if (!column) return null;
  const records: string[] = [];
  await forEachPieceOf(file, (text) => { for (const record of csvRecords(text, false, Number.POSITIVE_INFINITY).slice(1)) records.push(record); });
  const rows = await inSlices(casesInOrder(records, delimiter, names.indexOf(columns.id), names.indexOf(column))), parts: string[] = [`${header}\n`];
  for (let start = 0; start < rows.length; start += 20_000) parts.push(`${rows.slice(start, start + 20_000).join("\n")}\n`);
  const written = new File(parts, file.name, { type: file.type || "text/csv", lastModified: file.lastModified });
  tied.set(written, column);
  return written;
}
