// Round LM-C319: the run that only encloses the others.
//
//   id,    trace_id, parent_run_id, name,          start_time,               end_time
//   5425…, 5425…,    ,              AgentExecutor, 2026-02-02T06:11:00.000Z, 2026-02-02T06:11:10.796Z
//   7d71…, 5425…,    5425…,         planner,       2026-02-02T06:11:00.437Z, 2026-02-02T06:11:02.276Z
//   7f54…, 5425…,    5425…,         sql_query,     2026-02-02T06:11:02.326Z, 2026-02-02T06:11:03.245Z
//
// Traces of programs and AI agents (LangSmith, Langfuse, OpenTelemetry) have a row for the whole run beside those for its parts.
// Read as a step like the others, it began each case, ended after it and took all of its time: "AgentExecutor" was the slowest step
// of every such log. It is left out, with a way back; what only its row says of the run is kept on the others.
import { csvHeaderLine, csvHeaderNames, csvRecords } from "./app-logic";
import { CellRows, csvCell, eachOnce } from "./csv-cells";
import { fileRewrittenInPieces, forEachPieceOf } from "./csv-date-time";
import type { OrderColumns } from "./csv-newest-first";
import { keepStepsTogether } from "./csv-step-marks";
import { dayFirstColumn, parseStartTime } from "./step-durations";

const words = (name: string) => name.replace(/([a-z\d])([A-Z])/g, "$1 $2").replace(/[^\p{L}\d]+/gu, " ").trim().toLowerCase();
/** The run a row is a part of. */
const PARENT = /(?:^| )parent(?: (?:run|span|observation|step|task|call|event|activity|operation|trace|job|node))?(?: ?id)?$/;
const BLANK = /^(?:null|none|nan|nil|-+|0+)?$/i;
/** Cases with such a row, their part of all cases of several rows, and the rows a case must have beside it. */
const CASES = 10, MOST = 0.8, PARTS = 2;
/** A larger table is opened as it is: all of it is read before its first row is written. */
const LARGEST = 1 << 27;

interface Whole { rows: number; roots: number; row: number; name: string; from: number; to: number; first: number; last: number; cells: string }

/** The table without the rows that enclose all others of their case, `apart` the file as picked; null where it has none. */
export async function fileWithoutEnclosing(file: File, delimiter: string, columns: OrderColumns & { start: string; end: string }, sample: readonly (readonly string[])[], apart: File): Promise<File | null> {
  if (file.size > LARGEST) return null;
  const names = csvHeaderNames(csvRecords(await file.slice(0, 1 << 16).text(), false, 1)[0] ?? "", delimiter), parent = names.findIndex((name) => PARENT.test(words(name)));
  const [id, step, start, end] = [columns.id, columns.step, columns.start, columns.end].map((name) => names.indexOf(name));
  if (parent < 0 || [id, step, start, end].some((at) => at < 0 || at === parent) || !sample.some((row) => BLANK.test((row[parent] ?? "").trim()))) return null;
  const dayFirst = dayFirstColumn(sample.map((row) => row[start] ?? "")), timeOf = eachOnce((text) => parseStartTime(text, dayFirst));
  const asked = [...new Set([id, step, start, end, parent])].sort((a, b) => a - b), places = [id, step, start, end, parent].map((at) => asked.indexOf(at)), cases = new Map<string, Whole>();
  let place = 0;
  await forEachPieceOf(file, (text) => {
    const rows = new CellRows(text, delimiter, asked);
    rows.next();
    while (rows.next()) {
      const [own, name, begun, over, of] = places.map((cell) => (rows.cell(cell) ?? "").trim()), row = place++, from = timeOf(begun), to = timeOf(over);
      if (!own) continue;
      let whole = cases.get(own);
      if (!whole) cases.set(own, whole = { rows: 0, roots: 0, row: -1, name: "", from: NaN, to: NaN, first: Infinity, last: -Infinity, cells: "" });
      whole.rows++;
      if (BLANK.test(of)) { whole.roots++; whole.row = row; whole.name = name; whole.from = from; whole.to = to; continue; }
      if (from < whole.first) whole.first = from;
      if (to > whole.last) whole.last = to;
    }
    return true;
  });
  const several = [...cases.values()].filter(({ rows }) => rows > PARTS), one = several.filter(({ roots }) => roots === 1), around = one.filter(({ from, to, first, last }) => from <= first && to >= last);
  if (around.length < CASES || around.length < MOST * several.length) return null;

  // What nothing but these rows say (who asked, with which plan) is the case's.
  const out = new Map([...cases].filter(([, { rows, roots }]) => rows > 1 && roots === 1).map(([own, whole]) => [whole.row, own])), said = new Map<string, string[]>(), partly = names.map(() => false);
  let row = 0;
  await forEachPieceOf(file, (text) => {
    for (const record of csvRecords(text, false, Infinity).slice(1)) {
      const cells = csvHeaderNames(record, delimiter), own = out.get(row++);
      if (own !== undefined) said.set(own, cells);
      else for (let column = 0; column < names.length; column++) if (!partly[column] && (cells[column] ?? "").trim()) partly[column] = true;
    }
    return true;
  });
  const carried = names.flatMap((_, column) => partly[column] || column === parent ? [] : [column]);
  row = 0;
  const written = await fileRewrittenInPieces(file, (text) => {
    const [header, ...records] = csvRecords(text, false, Infinity), kept = [header ?? csvHeaderLine(text)];
    for (const record of records) {
      if (out.has(row++)) continue;
      if (!carried.length) { kept.push(record); continue; }
      const cells = csvHeaderNames(record, delimiter), whole = said.get((cells[id] ?? "").trim());
      kept.push(whole ? names.map((_, column) => csvCell((carried.includes(column) ? whole[column] : cells[column]) ?? "", delimiter)).join(delimiter) : record);
    }
    return `${kept.join("\n")}\n`;
  });
  const counts = new Map<string, number>();
  for (const { name } of one) counts.set(name, (counts.get(name) ?? 0) + 1);
  const often = [...counts].sort((a, b) => b[1] - a[1]).map(([name]) => `“${name}”`), shown = often.length > 3 ? `${often.slice(0, 2).join(", ")} and ${(often.length - 2).toLocaleString("en-US")} others` : often.length > 1 ? `${often.slice(0, -1).join(", ")} and ${often.at(-1)}` : often[0];
  keepStepsTogether(written, { apart, text: `${shown} ${often.length > 1 ? "enclose" : "encloses"} all other steps of a case, from its start to its end, and ${often.length > 1 ? "are" : "is"} left out as a step of ${out.size.toLocaleString("en-US")} cases.`, back: "Read every row as a step" });
  return written;
}
