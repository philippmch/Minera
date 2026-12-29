// Round LM-C293: the durations of a log whose cases take weeks, in days. Building permits that take 107 days stood in the
// workbooks as "2,568.00" hours, a wait of two weeks as "336.00": nobody reads that, and whoever only had the file worked it
// out line by line. A log of dates alone has nothing but whole days to begin with. Hours that people worked stay hours.

import { logDateOnly } from "./attribute-breakdown";
import { logClockSlices } from "./log-clock";
import type { SheetCell, SheetColumn, SheetTable } from "./sheet-export";
import type { Slices } from "./slices";
import { caseDurationSlices, summarizeDurations } from "./timing-overview";
import type { Trace } from "./types";

/** From how long a case typically takes on (seconds) its durations are read in days. */
const IN_DAYS = 14 * 86_400;

/** Whether the workbooks of this log count in days. */
export function* countsInDays(traces: readonly Trace[]): Slices<boolean> {
  if (!traces.length) return false;
  if (logDateOnly(traces, yield* logClockSlices(traces))) return true;
  return (summarizeDurations(yield* caseDurationSlices(traces))?.median ?? 0) >= IN_DAYS;
}

/** "Median wait (hours)", "Hours from Applied to Issued", "Typically after the plan (hours, less than 0: before)". */
const HEADED = /\(hours(?=[,)])|^Hours(?= (?:from|to|“|after) )/;
const said = (words: string) => words.replace(HEADED, (own) => own.replace("hours", "days").replace("Hours", "Days"));
const inDays = (cell: SheetCell): SheetCell => typeof cell === "number" ? cell / 24 : cell;

/** The table with its durations in days, wherever it names their unit: in a heading, a row or the name of the sheet; those in working hours, and the hours somebody worked, are as they were. */
export function sheetInDays(table: SheetTable): SheetTable {
  const of = ({ kind, header, worked }: SheetColumn) => kind === "hours" && !worked && (HEADED.test(header) || HEADED.test(table.name));
  const own = table.columns.map(of), lines = table.lines?.map((kind) => kind === "hours");
  if (!own.includes(true) && !lines?.includes(true)) return table;
  const { rows } = table;
  function* read(): Generator<readonly SheetCell[]> {
    let at = 0;
    for (const row of rows) {
      const line = lines?.[at++] && typeof row[0] === "string" && HEADED.test(row[0]);
      yield line ? row.map((cell, i) => i ? inDays(cell) : said(cell as string)) : row.map((cell, i) => own[i] ? inDays(cell) : cell);
    }
  }
  return { ...table, name: said(table.name), columns: table.columns.map((column, i) => own[i] ? { ...column, header: said(column.header) } : column), rows: { [Symbol.iterator]: read } };
}
