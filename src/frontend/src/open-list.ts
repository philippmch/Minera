// Round LM-C357: a file of the cases that are open alone (the open purchase orders of an ERP, a service desk's backlog).
//
//   PO-40014;Create purchase order;16.06.2026 16:36
//   PO-40014;Approve purchase order;18.06.2026 18:12
//
// Nothing in such a file is over, and nothing in it says so. Read as any other, "of the cases that are over, 78% end with “Invoice received”", "34% of
// those of Siemens never come to “Invoice received”" and a median of 13 days were said of 601 orders that all wait for something. It shows by when its
// cases began and when they were last touched: of a process's cases those of long ago are over, and had their last step soon after their first. Of a list
// of open ones few are old, as most of their time are over and gone, and the old ones are still being worked at.
import { csvHeaderLine, csvHeaderNames, type CsvRoleColumns } from "./app-logic";
import { CellRows } from "./csv-cells";
import { forEachPieceOf } from "./csv-date-time";
import { ascending } from "./sorted";
import { dayFirstColumn, parseStartTime } from "./step-durations";
import type { StillOpen } from "./still-open";

/** Cases for it to be told. */
const FEWEST = 30;
/** The time of the log in six parts: even beginnings are 1 of the 6 in each. Few in the first two, many in the last two. */
const PARTS = 6, FEW_EARLY = 1, MANY_LATE = 2.6;
/** Half of the older half of the cases had something done to them in this last part of the time since they began. */
const STILL_AT_IT = 0.5;
/** The part of the cases that stand at a step most go on from: in a list of those closed it is hardly any. */
const ON_THE_WAY = 0.25;

/** Whether these are open cases alone. `first`, `last`: when each began and was last touched (ms); `onTheWay`: how many stand at a step most go on from. */
export function onlyOpenCases(first: Float64Array, last: Float64Array, onTheWay: number): boolean {
  const cases = first.length;
  if (cases < FEWEST || onTheWay < ON_THE_WAY * cases) return false;
  const begin = first.reduce((least, time) => Math.min(least, time), Infinity), end = last.reduce((most, time) => Math.max(most, time), -Infinity), began = new Float64Array(PARTS);
  if (!(end > begin)) return false;
  for (const time of first) began[Math.min(PARTS - 1, Math.floor(PARTS * (time - begin) / (end - begin)))] += PARTS / cases;
  if (began[0] + began[1] > FEW_EARLY || began[PARTS - 2] + began[PARTS - 1] < MANY_LATE) return false;
  const middle = ascending(first)[cases >> 1], quiet: number[] = [];
  first.forEach((time, index) => { if (time < middle) quiet.push((end - last[index]) / (end - time)); });
  return quiet.length > 0 && ascending(quiet)[quiet.length >> 1] <= STILL_AT_IT;
}

/** Files above this are not gone through once more before their log is shown; times that must be readable. */
const MOST_BYTES = 32 << 20, READABLE = 0.98;

/** All cases of a file that holds open ones alone; null of any other. `activities`: of the log as it was opened, to leave a file alone whose cases mostly end where cases end. */
export const openListIn = (file: File, delimiter: string, roles: CsvRoleColumns, end: number, activities: readonly { count: number; end_count: number }[]): Promise<StillOpen | null> => readOpenList(file, delimiter, roles, end, activities).catch(() => null);
async function readOpenList(file: File, delimiter: string, { caseColumn, activityColumn, timestampColumn }: CsvRoleColumns, end: number, activities: readonly { count: number; end_count: number }[]): Promise<StillOpen | null> {
  const all = activities.reduce((sum, { end_count }) => sum + end_count, 0), onTheWay = activities.reduce((sum, { count, end_count }) => sum + (2 * end_count < count ? end_count : 0), 0);
  if (file.size > MOST_BYTES || all < FEWEST || onTheWay < ON_THE_WAY * all) return null;
  const names = csvHeaderNames(csvHeaderLine(await file.slice(0, 1 << 16).text()) ?? "", delimiter), places = [caseColumn, activityColumn, timestampColumn].map((name) => names.indexOf(name ?? ""));
  if (places.includes(-1)) return null;
  const asked = [...new Set(places)].sort((a, b) => a - b), [id, , time] = places.map((place) => asked.indexOf(place)), cases = new Map<string, [number, number]>();
  let rows = 0, unread = 0, dayFirst: boolean | undefined;
  await forEachPieceOf(file, (text) => {
    if (dayFirst === undefined) { const sample = new CellRows(text, delimiter, asked), times: string[] = []; sample.next(); while (times.length < 2000 && sample.next()) times.push((sample.cell(time) ?? "").trim()); dayFirst = dayFirstColumn(times); }
    const cells = new CellRows(text, delimiter, asked);
    cells.next();
    while (cells.next()) {
      const own = (cells.cell(id) ?? "").trim(), at = parseStartTime((cells.cell(time) ?? "").trim(), dayFirst);
      if (!own) continue;
      rows++;
      if (Number.isNaN(at)) { unread++; continue; }
      const span = cases.get(own);
      if (!span) cases.set(own, [at, at]); else { if (at < span[0]) span[0] = at; if (at > span[1]) span[1] = at; }
    }
  });
  if (unread > (1 - READABLE) * rows) return null;
  const spans = [...cases.values()];
  return onlyOpenCases(Float64Array.from(spans, ([first]) => first), Float64Array.from(spans, ([, last]) => last), onTheWay * cases.size / all) ? { ids: [...cases.keys()], until: spans.map(() => null), end, listed: true } : null;
}
