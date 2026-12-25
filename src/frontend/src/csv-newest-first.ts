// Round LM-C80: tables that list the newest row first.
//
// Ticket systems, web shops and most APIs write the latest change on top. The
// log is put in the order of its times when it opens, but steps of a case with
// the same time stay in the order of the file: with times in minutes or days,
// "Paid" then came before "Ordered" and the map showed ways nobody went. Such
// a table is turned over before it opens.
import { csvHeaderNames, csvRecords } from "./app-logic";
import { forEachPieceOf } from "./csv-date-time";
import { dayFirstColumn, parseStartTime } from "./step-durations";

export interface OrderColumns { id: string; step: string; time: string; }

/** Rows looked at to tell in what order a table is. */
const SAMPLE_BYTES = 4 << 20;
/** The part of the times that must go down from row to row, and how many of them there must be. */
const DOWN = 0.97, ENOUGH = 10;

/**
 * Whether the rows run from the latest to the earliest (within the cases, or all through the table where cases are too
 * mixed to tell) and hold steps of a case at one time that are to be turned around with them. A spreadsheet sorted by
 * date keeps rows of one time as they were: where the same steps at different times say so, they stay.
 */
export function listsNewestFirst(names: readonly string[], rows: readonly string[][], columns: OrderColumns): boolean {
  const [id, step, time] = [columns.id, columns.step, columns.time].map((name) => names.indexOf(name));
  if (id < 0 || step < 0 || time < 0) return false;
  const dayFirst = dayFirstColumn(rows.slice(0, 1000).map((row) => row[time] ?? "")), last = new Map<string, { at: number; step: string }>();
  let down = 0, up = 0, allDown = 0, allUp = 0, before = Number.NaN;
  // How often one step came before another of its case, and the pairs at one time as the file has them.
  const order = new Map<string, number>(), ties: [string, string][] = [];
  const key = (a: string, b: string) => `${a}\u0000${b}`;
  for (const row of rows) {
    const at = parseStartTime(row[time] ?? "", dayFirst), own = (row[id] ?? "").trim(), name = (row[step] ?? "").trim();
    if (!Number.isFinite(at)) continue;
    if (at < before) allDown++; else if (at > before) allUp++;
    before = at;
    if (!own) continue;
    const above = last.get(own);
    last.set(own, { at, step: name });
    if (!above) continue;
    if (at === above.at) { if (name !== above.step) ties.push([above.step, name]); continue; }
    const [first, second] = at < above.at ? [name, above.step] : [above.step, name];
    if (at < above.at) down++; else up++;
    order.set(key(first, second), (order.get(key(first, second)) ?? 0) + 1);
  }
  if (!ties.length) return false;
  const [falling, rising] = down + up >= ENOUGH ? [down, up] : [allDown, allUp];
  if (falling + rising < ENOUGH || falling < DOWN * (falling + rising)) return false;
  let asWritten = 0, turned = 0;
  for (const [above, below] of ties) { const kept = order.get(key(above, below)) ?? 0, other = order.get(key(below, above)) ?? 0; if (kept > other) asWritten++; else if (other > kept) turned++; }
  return asWritten <= turned;
}

const turned = new WeakSet<File>();
export function keepNewestFirst(from: File, to: File): void { if (turned.has(from)) turned.add(to); }
/** What the line that names the columns says of a table turned over; "" for any other. */
export const newestFirstText = (file: File): string => turned.has(file) ? "The table lists the latest rows first, so of steps at the same time the lower one is read as the earlier." : "";

/** The table with its oldest row first where it lists the newest first and that matters; null for any other. */
export async function fileOldestFirst(file: File, delimiter: string, columns: OrderColumns): Promise<File | null> {
  const [header, ...sample] = csvRecords(await file.slice(0, SAMPLE_BYTES).text(), file.size > SAMPLE_BYTES, 20_000);
  if (!header || !listsNewestFirst(csvHeaderNames(header, delimiter), sample.map((row) => csvHeaderNames(row, delimiter)), columns)) return null;
  const parts: string[] = [];
  await forEachPieceOf(file, (text) => { parts.push(`${csvRecords(text, false, Number.POSITIVE_INFINITY).slice(1).reverse().join("\n")}\n`); });
  const written = new File([`${header}\n`, ...parts.reverse()], file.name, { type: file.type || "text/csv", lastModified: file.lastModified });
  turned.add(written);
  return written;
}
