// Round LM-C381: one case of a table as its chosen columns read it. The picker shows the table's first rows, and an export sorted
// by time begins with "Invoice received" five times over, of five invoices: whoever had never opened a log had nothing to tell by
// whether the columns were the right ones. One invoice from its first step to its last does, and so does a case of one step only.
import { csvHeaderNames, csvRecords } from "./app-logic";
import { dateInstant } from "./case-dates";
import { dayFirstDates } from "./csv-date-time";
import { UTC_CLOCK } from "./log-clock";

/** What of the file is looked at, in bytes: the steps of a case lie weeks apart in a table sorted by time. */
const READ = 1 << 21;
/** Steps shown, the first and the last of a long case. */
export const SHOWN_STEPS = 8;

export interface ExampleColumns { caseColumn: string; activityColumn: string; /** One column, or a date and a time. */ timeColumns: readonly string[]; }
export interface CaseExample {
  id: string;
  steps: readonly string[];
  /** From its first step to its last (ms); null where a time is not read here. */
  took: number | null;
  /** No case of the whole table has more than one step. */
  alone: boolean;
}

/** The table's rows that are looked at, and whether that is all of them. */
export async function exampleRows(file: File, delimiter: string): Promise<{ names: string[]; rows: string[][]; whole: boolean }> {
  const [header = "", ...records] = csvRecords(await file.slice(0, READ).text(), file.size > READ, Number.POSITIVE_INFINITY);
  return { names: csvHeaderNames(header, delimiter), rows: records.map((record) => csvHeaderNames(record, delimiter)), whole: file.size <= READ };
}

/**
 * A case that goes the way most do, among those that begin in the first half of the rows (the others may go on after what was
 * looked at). Null where there is nothing to show.
 */
export function caseExample({ names, rows, whole }: { names: readonly string[]; rows: readonly (readonly string[])[]; whole: boolean }, columns: ExampleColumns): CaseExample | null {
  const of = names.indexOf(columns.caseColumn), step = names.indexOf(columns.activityColumn), times = columns.timeColumns.map((name) => names.indexOf(name));
  if (of < 0 || step < 0 || !times.length || times.includes(-1)) return null;
  const cell = (row: readonly string[], at: number) => (row[at] ?? "").trim(), cases = new Map<string, number[]>();
  rows.forEach((row, index) => {
    const id = cell(row, of);
    if (!id || !cell(row, step)) return;
    const own = cases.get(id);
    if (own) own.push(index); else cases.set(id, [index]);
  });
  if (!cases.size) return null;
  const all = [...cases], counts = all.map(([, own]) => own.length);
  if (!counts.some((count) => count > 1)) return whole ? { id: all[0][0], steps: [cell(rows[all[0][1][0]], step)], took: null, alone: true } : null;
  const dayFirst = dayFirstDates(rows.slice(0, 2000).map((row) => cell(row, times[0])));
  const moment = (index: number) => dateInstant(times.map((at) => cell(rows[index], at)).join(" "), dayFirst, UTC_CLOCK);
  // In a file written latest first the cases with the last rows are the whole ones.
  const first = moment(all[0][1][0]), last = moment(all[all.length - 1][1][0]), backwards = first > last;
  const several = all.filter(([, own]) => own.length > 1), early = several.filter(([, own]) => (backwards ? rows.length - 1 - own[own.length - 1] : own[0]) * 2 <= rows.length);
  // The way most of them take: one of the few whose order was sent before it was approved says less of the columns.
  const ways = new Map<string, { example: readonly [string, number[]]; count: number }>();
  for (const example of early.length ? early : several) {
    const way = example[1].map((index) => cell(rows[index], step)).join("\n"), known = ways.get(way);
    if (known) known.count++; else ways.set(way, { example, count: 1 });
  }
  const found = [...ways.values()], most = found.reduce((top, { count }) => Math.max(top, count), 0);
  // Where each goes its own way, one of middling length.
  const [id, own] = most > 1 ? found.find(({ count }) => count === most)!.example : [...found].sort((a, b) => a.example[1].length - b.example[1].length)[found.length >> 1].example;
  const at = new Map(own.map((index) => [index, moment(index)])), timed = [...at.values()].every((time) => !Number.isNaN(time));
  const order = backwards ? [...own].reverse() : [...own];
  if (timed) order.sort((a, b) => at.get(a)! - at.get(b)!);
  return { id, steps: order.map((index) => cell(rows[index], step)), took: timed ? at.get(order[order.length - 1])! - at.get(order[0])! : null, alone: false };
}

/** The steps to show: all of a short case, the first ones and the last of a long one, with how many were left out between them. */
export function shownSteps(steps: readonly string[]): { before: readonly string[]; left: number; after: readonly string[] } {
  return steps.length <= SHOWN_STEPS ? { before: steps, left: 0, after: [] } : { before: steps.slice(0, SHOWN_STEPS - 2), left: steps.length - SHOWN_STEPS + 1, after: steps.slice(-1) };
}
