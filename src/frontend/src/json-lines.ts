// Round OT: JSON Lines written as a table by several threads.
//
// Log shippers, BigQuery and learning record stores write one record a line, and such files are the largest of all: 785,000
// statements of a learning platform are 590 MB. The page read each line itself, for 10 s until the columns were shown. Each
// helper takes a part of the file, cut between two lines, reads it and writes its rows; the page only puts the columns of the
// parts in one order. A part that has them in another order, or misses some that come later in the file, is laid out again.
import { nextTurn } from "./slices";
import { csvCell, flattenRecord, GrowingCsvWriter, nests, padded, recordOf, type Json } from "./json-records";
import { tableJob } from "./table-jobs";
import { eachPartBy, helped } from "./table-work";

/** What a helper reads at a time, and the page where there is none. */
const PART = 1 << 22, OWN_PART = 1 << 20;
/** The columns of the first lines are known to every helper, so that most parts have them in one order. */
const HEAD = 1 << 18;

interface PartRead { bytes: Uint8Array<ArrayBuffer>; /** The columns after the ones known before. */ more: string[]; /** Those of all nothing was in. */ hollow: string[]; rows: number; lines: number; bad: number; firstBad: number }

const readLines = (text: string, writer: GrowingCsvWriter): { lines: number; bad: number; firstBad: number } => {
  let lines = 0, bad = 0, firstBad = 0;
  for (let start = 0; start < text.length;) {
    const next = text.indexOf("\n", start), end = next < 0 ? text.length : next, line = text.slice(start, end).replace(/^\uFEFF/, "").trim();
    start = end + 1;
    lines += 1;
    if (!line) continue;
    let record = null;
    try { record = recordOf(JSON.parse(line) as Json); } catch { /* told below */ }
    if (record) writer.record(flattenRecord(record)); else { bad += 1; firstBad ||= lines; }
  }
  return { lines, bad, firstBad };
};

const linesJob = tableJob("json lines", (known: readonly string[]) => (text): PartRead => {
  const writer = new GrowingCsvWriter(known), read = readLines(text, writer), { text: rows, hollow } = writer.piece();
  return { bytes: new TextEncoder().encode(rows), more: writer.names.slice(known.length), hollow, rows: writer.rows, ...read };
});

/** Rows whose cells go to other places (-1: left out), `width` in all. */
export function laidOut(text: string, to: readonly number[], width: number): string {
  if (to.every((place, at) => place === at)) return padded(text, width, new Set());
  const lines: string[] = [];
  let cells = new Array<string>(width).fill(""), start = 0, at = 0, quoted = false;
  for (let i = 0; i < text.length; i += 1) {
    const c = text.charCodeAt(i);
    if (c === 34 /* " */) quoted = !quoted;
    if (quoted || c !== 44 /* , */ && c !== 10 /* \n */) continue;
    if (to[at] >= 0) cells[to[at]] = text.slice(start, i);
    start = i + 1; at += 1;
    if (c === 10) { lines.push(cells.join(",") + "\n"); cells = new Array<string>(width).fill(""); at = 0; }
  }
  return lines.join("");
}

/** The first line of such a part says where its cells go. */
const layoutJob = tableJob("json lines laid out", (width: number) => (text): Uint8Array<ArrayBuffer> => {
  const head = text.indexOf("\n");
  return new TextEncoder().encode(laidOut(text.slice(head + 1), JSON.parse(text.slice(0, head)) as number[], width));
});

/** The file in parts of about `size` bytes, each ending with a line. */
async function* partsOf(file: File, size: number): AsyncGenerator<Blob> {
  for (let from = 0; from < file.size;) {
    let end = Math.min(file.size, from + size);
    while (end < file.size) {
      const next = new Uint8Array(await file.slice(end, end + (1 << 16)).arrayBuffer()), line = next.indexOf(10);
      end += line < 0 ? next.length : line + 1;
      if (line >= 0) break;
    }
    yield file.slice(from, end);
    from = end;
    await nextTurn();
  }
}

/** The records of a JSON Lines file as a CSV, its columns in the order they first appear, or null where there are none; `bad`: lines that are no record. */
export async function jsonLinesCsv(file: File, name: string, signal?: AbortSignal): Promise<{ file: File; records: number; bad: number; firstBad: number } | null> {
  const start = await file.slice(0, HEAD).text(), first = new GrowingCsvWriter();
  readLines(file.size > HEAD ? start.slice(0, start.lastIndexOf("\n") + 1) : start, first);
  const known = [...first.names], names = [...known], index = new Map(names.map((column, at) => [column, at])), nested = new Set<string>(), filled = new Set<string>();
  for (const column of names) nests(column, nested);
  const parts: { bytes: Uint8Array<ArrayBuffer>; to: number[] }[] = [];
  let records = 0, lines = 0, bad = 0, firstBad = 0;
  await eachPartBy(file, partsOf(file, helped(file) ? PART : OWN_PART), linesJob, known, (part) => {
    signal?.throwIfAborted();
    const hollow = new Set(part.hollow), own = [...known, ...part.more];
    for (const column of own) if (!hollow.has(column)) filled.add(column);
    for (const column of part.more) if (!index.has(column) && !(hollow.has(column) && nested.has(column))) { index.set(column, names.length); names.push(column); nests(column, nested); }
    parts.push({ bytes: part.bytes, to: own.map((column) => index.get(column) ?? -1) });
    if (part.bad) { bad += part.bad; firstBad ||= lines + part.firstBad; }
    records += part.rows; lines += part.lines;
  });
  if (!records) return null;
  // A column nothing was in that turned out to hold records ("voided": null, then "voided.reason") is none.
  const places: number[] = [], columns: string[] = [];
  for (const column of names) places.push(filled.has(column) || !nested.has(column) ? columns.push(column) - 1 : -1);
  const done = new Array<BlobPart>(parts.length), again: { at: number; part: Blob }[] = [];
  parts.forEach(({ bytes, to }, at) => {
    const own = to.map((place) => place < 0 ? -1 : places[place]);
    if (own.length === columns.length && own.every((place, column) => place === column)) done[at] = bytes;
    else again.push({ at, part: new Blob([`${JSON.stringify(own)}\n`, bytes]) });
  });
  let next = 0;
  if (again.length) await eachPartBy(file, again.map(({ part }) => part), layoutJob, columns.length, (bytes) => { signal?.throwIfAborted(); done[again[next++].at] = bytes; });
  return { file: new File([`${columns.map(csvCell).join(",")}\n`, ...done], name, { type: "text/csv" }), records, bad, firstBad };
}
