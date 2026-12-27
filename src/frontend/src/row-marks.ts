// Round OO: what tells the rows of exports opened together from each other, found by the helpers of table-work.ts.
//
// Twelve months of claims (1.7 million rows in twelve files) kept the page busy for 8 s: each row was read and hashed twice,
// once to find the cases that a later export has further on, and once to leave out the rows two files share.
import { csvRecords } from "./app-logic";
import { CellRows } from "./csv-cells";
import { rowHash } from "./row-hash";
import { tableJob } from "./table-jobs";

/** What tells a row of an event table from others: its case, when, when and what, and all of it. */
export const markOf = (id: string, step: string, time: string, whole: string) => [rowHash(id), rowHash(time), rowHash(`${time}\u0001${step}`), rowHash(whole)] as const;
/** The marks of every row of a piece, one after the other; `columns` are the places of the case, the step and the time. */
export const marksJob = tableJob("row marks", ({ delimiter, columns }: { delimiter: string; columns: readonly number[] }) => (piece) => {
  const order = [...columns].sort((a, b) => a - b), [id, step, time] = columns.map((column) => order.indexOf(column)), records = new CellRows(piece, delimiter, order), marks: number[] = [];
  const cell = (at: number) => (records.cell(at) ?? "").trim();
  records.next();
  while (records.next()) marks.push(...markOf(cell(id), cell(step), cell(time), records.record));
  return Float64Array.from(marks);
});

/** The rows of a piece without the header, one a line, and the hash of each. */
export const rowsJob = tableJob("rows as they are", () => (piece) => {
  const records = csvRecords(piece, false, Number.POSITIVE_INFINITY).slice(1);
  return { text: records.length ? `${records.join("\n")}\n` : "", hashes: Float64Array.from(records, rowHash) };
});
