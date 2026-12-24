// Round LM-C153: the same case in two exports of one process, as each found it.
//
// An export of "all requests touched in the month" holds an open request again in the next one, its status, team and
// amount as they are by then. Opened together, only rows two files spell alike to the last character were read once:
// "In progress" on August's rows and "Closed" on September's made every step of such a request two events (3,823 for
// 3,448), and a loan with one more date filled in was a second row of its case. Where one file holds a case as another
// has it and goes on from there, the case is read as the later one has it.
import { CellRows } from "./csv-cells";
import { guessCsvRoles } from "./csv-column-guess";
import { forEachPieceOf } from "./csv-date-time";
import { milestoneColumns } from "./csv-milestones";
import { rowHash } from "./row-hash";
import { dayFirstColumn, parseStartTime } from "./step-durations";

/** The parts of an export under one header, and what their first rows hold. */
export interface ExportPart { file: File; names: readonly string[]; delimiter: string; rows: readonly string[][] }
export interface CaseVersions {
  /** For each part, the rows (counted from 0 below the header) that a later part has as they are by then. */
  drop: Array<Set<number>>;
  /** The cases read as the later part has them. */
  cases: number;
}

/** How much of what a case did in one part another must have to be a later version of it: when something was done, and what (a step may have been renamed since). */
const SAME_TIMES = 0.8, SAME_STEPS = 0.5;
/** Of the cases two parts share, those that must agree on which part is the later one, and those that may say otherwise. */
const AGREE = 0.8, AGAINST = 0.1;

/** What a part says of a case beside another one: the other is further, behind, has the same rows, as many with other values, or something else. */
type Verdict = "further" | "behind" | "same" | "level" | "other";
type Tally = Record<Verdict, number>;

/** Which of two parts is the later one, by the cases both hold: 1 the second, -1 the first, 0 where they are no two exports of the same cases. */
function laterOf({ further, behind, same, level, other }: Tally): number {
  const all = further + behind + same + level + other;
  if (further + same + level >= all * AGREE && behind <= further * AGAINST && (further > 0 || same > level)) return 1;
  return behind + same + level >= all * AGREE && further <= behind * AGAINST && behind > 0 ? -1 : 0;
}

/** Of each case in several parts, the parts whose version of it a later one replaces, and by which; the pairs of parts that are no such exports go to `apart`. */
function replaced(shared: ReadonlyMap<number, readonly number[]>, verdict: (id: number, first: number, second: number) => Verdict, apart?: Array<[number, number]>): Map<number, Array<[number, number]>> {
  const tallies = new Map<string, Tally>(), said = new Map<string, Verdict>();
  const eachPair = (visit: (id: number, first: number, second: number, pair: string) => void) => {
    for (const [id, parts] of shared) for (let a = 0; a < parts.length; a++) for (let b = a + 1; b < parts.length; b++) visit(id, parts[a], parts[b], `${parts[a]} ${parts[b]}`);
  };
  eachPair((id, first, second, pair) => {
    let tally = tallies.get(pair);
    if (!tally) tallies.set(pair, tally = { further: 0, behind: 0, same: 0, level: 0, other: 0 });
    const found = verdict(id, first, second);
    tally[found]++;
    said.set(`${id} ${pair}`, found);
  });
  const later = new Map([...tallies].map(([pair, tally]) => [pair, laterOf(tally)])), found = new Map<number, Array<[number, number]>>();
  for (const [pair, order] of later) if (!order) apart?.push(pair.split(" ").map(Number) as [number, number]);
  eachPair((id, first, second, pair) => {
    const order = later.get(pair)!, own = said.get(`${id} ${pair}`)!;
    if (!order || own === "other" || own === (order > 0 ? "behind" : "further")) return;
    const [old, by] = order > 0 ? [first, second] : [second, first], list = found.get(id);
    if (list) list.push([old, by]); else found.set(id, [[old, by]]);
  });
  return found;
}

/** The parts each case is in, of the cases that are in several. */
function sharedCases(ids: readonly (readonly number[])[]): Map<number, number[]> {
  const first = new Map<number, number>(), shared = new Map<number, number[]>();
  ids.forEach((own, part) => {
    for (const id of own) {
      const before = first.get(id);
      if (before === undefined) { first.set(id, part); continue; }
      const parts = shared.get(id);
      if (parts) { if (parts[parts.length - 1] !== part) parts.push(part); } else if (before !== part) shared.set(id, [before, part]);
    }
  });
  return shared;
}

/** Each row of a part with the cells asked for. */
async function eachRow({ file, delimiter }: ExportPart, columns: readonly number[], visit: (cells: (at: number) => string, record: CellRows, row: number) => void, signal?: AbortSignal): Promise<void> {
  const order = [...columns].sort((a, b) => a - b), place = columns.map((column) => order.indexOf(column));
  let row = 0;
  await forEachPieceOf(file, (text) => {
    signal?.throwIfAborted();
    const records = new CellRows(text, delimiter, order), cells = (at: number) => (records.cell(place[at]) ?? "").trim();
    records.next();
    while (records.next()) visit(cells, records, row++);
  });
}

const counts = <T,>(values: readonly T[]) => { const found = new Map<T, number>(); for (const value of values) found.set(value, (found.get(value) ?? 0) + 1); return found; };
/** How many of a part's rows the other has as well, each as often. */
const held = <T,>(own: ReadonlyMap<T, number>, other: ReadonlyMap<T, number>) => { let sum = 0; for (const [value, count] of own) if (other.get(value) === count) sum += count; return sum; };

/** Whether one part's rows of a case are nearly all in the other's, which has more of them. */
export function goesOn(fewer: readonly { step: string; time: string }[], more: readonly { step: string; time: string }[]): boolean {
  const alike = (what: "step" | "time") => held(counts(fewer.map((row) => row[what])), counts(more.map((row) => row[what])));
  return alike("time") >= fewer.length * SAME_TIMES && alike("step") >= fewer.length * SAME_STEPS;
}

/** Event tables: a case's rows beside those the other part has of it. */
async function eventVersions(parts: readonly ExportPart[], roles: readonly number[], signal?: AbortSignal): Promise<CaseVersions | null> {
  const marks = parts.map(() => ({ id: [] as number[], step: [] as number[], time: [] as number[], all: [] as number[] }));
  for (const [index, part] of parts.entries()) await eachRow(part, roles, (cell, record) => {
    const own = marks[index], time = cell(2);
    own.id.push(rowHash(cell(0)));
    own.time.push(rowHash(time));
    own.step.push(rowHash(`${time}\u0001${cell(1)}`));
    own.all.push(rowHash(record.record));
  }, signal);
  const shared = sharedCases(marks.map(({ id }) => id));
  if (!shared.size) return null;
  const rowsOf = marks.map(({ id }) => {
    const rows = new Map<number, number[]>();
    id.forEach((own, row) => { if (!shared.has(own)) return; const list = rows.get(own); if (list) list.push(row); else rows.set(own, [row]); });
    return rows;
  });
  const said = (id: number, part: number, what: "step" | "time" | "all") => counts(rowsOf[part].get(id)!.map((row) => marks[part][what][row]));
  const within = (id: number, old: number, by: number, size: number) => held(said(id, old, "time"), said(id, by, "time")) >= size * SAME_TIMES && held(said(id, old, "step"), said(id, by, "step")) >= size * SAME_STEPS;
  const apart: Array<[number, number]> = [], found = replaced(shared, (id, first, second) => {
    const a = rowsOf[first].get(id)!.length, b = rowsOf[second].get(id)!.length;
    if (a !== b) return a < b ? within(id, first, second, a) ? "further" : "other" : within(id, second, first, b) ? "behind" : "other";
    return held(said(id, first, "all"), said(id, second, "all")) === a ? "same" : within(id, first, second, a) ? "level" : "other";
  }, apart);
  const drop = parts.map(() => new Set<number>()), again = new Set<number>();
  if (apart.length) await windowVersions(parts, roles, marks, apart, (part, row) => { drop[part].add(row); again.add(marks[part].id[row]); }, signal);
  let cases = again.size;
  for (const [id, pairs] of found) {
    let any = false;
    for (const old of new Set(pairs.map(([part]) => part))) {
      // The last of the parts that go on from it. A row it spells alike is the same row, read once as ever.
      const by = pairs.filter(([part]) => part === old).map(([, part]) => part), last = by.find((part) => !pairs.some(([other, next]) => other === part && by.includes(next))) ?? by[by.length - 1];
      const kept = new Set(rowsOf[last].get(id)!.map((row) => marks[last].all[row]));
      for (const row of rowsOf[old].get(id)!) if (!kept.has(marks[old].all[row])) { drop[old].add(row); any = true; }
    }
    if (any && !again.has(id)) cases++;
  }
  return cases ? { drop, cases } : null;
}

/** Of the rows from the time both parts cover, those each must have of the other's; and the rows, and their share, each must have outside it. */
const BOTH_HAVE = 0.9, OUTSIDE = 0.01, OUTSIDE_ROWS = 5;
/**
 * Exports of a stretch of time each ("the last 30 days", every week): not a case's whole way, but every row of the days both
 * cover is in the two of them, with the status of each export's day.
 */
async function windowVersions(parts: readonly ExportPart[], roles: readonly number[], marks: readonly { id: number[]; step: number[]; all: number[] }[], pairs: readonly [number, number][], drop: (part: number, row: number) => void, signal?: AbortSignal): Promise<void> {
  // The time is read only where the two do have rows that differ in nothing but their other columns.
  const keysOf = marks.map(({ id, step }) => id.map((own, row) => rowHash(`${own} ${step[row]}`))), countsOf = keysOf.map((keys) => counts(keys)), linesOf = marks.map(({ all }) => new Set(all));
  const asked = pairs.filter(([a, b]) => keysOf[a].some((key, row) => countsOf[b].has(key) && !linesOf[b].has(marks[a].all[row])));
  if (!asked.length) return;
  const dayFirst = dayFirstColumn(parts.flatMap(({ rows }) => rows.map((row) => row[roles[2]] ?? ""))), times = new Map<number, Float64Array>();
  for (const part of new Set(asked.flat())) {
    const own = new Float64Array(marks[part].id.length);
    await eachRow(parts[part], [roles[2]], (cell, _, row) => { own[row] = parseStartTime(cell(0), dayFirst); }, signal);
    times.set(part, own);
  }
  const span = (own: Float64Array) => { let first = Infinity, last = -Infinity; for (const time of own) { if (time < first) first = time; if (time > last) last = time; } return [first, last] as const; };
  for (const [a, b] of asked) {
    const [one, two] = [a, b].map((part) => span(times.get(part)!)), [old, by] = one[0] < two[0] && one[1] < two[1] ? [a, b] : [b, a], [from, until] = [Math.max(one[0], two[0]), Math.min(one[1], two[1])];
    if (one[0] === two[0] || one[1] === two[1] || one[0] < two[0] !== one[1] < two[1] || !(from <= until)) continue;
    const covered = (part: number, other: number) => {
      let both = 0, has = 0;
      times.get(part)!.forEach((time, row) => { if (time >= from && time <= until) { both++; const key = keysOf[part][row]; if (countsOf[other].get(key) === countsOf[part].get(key)) has++; } });
      const size = marks[part].id.length;
      return size - both >= Math.max(OUTSIDE_ROWS, OUTSIDE * size) && has >= both * BOTH_HAVE;
    };
    if (!covered(old, by) || !covered(by, old)) continue;
    keysOf[old].forEach((key, row) => { if (countsOf[by].get(key) === countsOf[old].get(key) && !linesOf[by].has(marks[old].all[row])) drop(old, row); });
  }
}

/** Tables of a row per case: the row with more of its dates filled in, the later file's where both have as many. */
async function recordVersions(parts: readonly ExportPart[], caseAt: number, dates: readonly number[], signal?: AbortSignal): Promise<CaseVersions | null> {
  const marks = parts.map(() => ({ id: [] as number[], all: [] as number[], dates: [] as number[] }));
  for (const [index, part] of parts.entries()) await eachRow(part, [caseAt, ...dates], (cell, record) => {
    const own = marks[index];
    own.id.push(rowHash(cell(0)));
    own.all.push(rowHash(record.record));
    for (let at = 1; at <= dates.length; at++) { const date = cell(at); own.dates.push(date ? rowHash(date) : NaN); }
  }, signal);
  // The case has one row in each of them, or they are no such tables.
  if (marks.some(({ id }) => new Set(id).size < id.length)) return null;
  const shared = sharedCases(marks.map(({ id }) => id));
  if (!shared.size) return null;
  const rowOf = marks.map(({ id }) => new Map(id.map((own, row) => [own, row])));
  const found = replaced(shared, (id, first, second) => {
    const a = rowOf[first].get(id)!, b = rowOf[second].get(id)!, one = marks[first], two = marks[second];
    if (one.all[a] === two.all[b]) return "same";
    let own = 0, others = 0, alike = 0;
    for (let at = 0; at < dates.length; at++) {
      const x = one.dates[a * dates.length + at], y = two.dates[b * dates.length + at];
      if (!Number.isNaN(x)) own++;
      if (!Number.isNaN(y)) others++;
      if (x === y) alike++;
    }
    return !alike ? "other" : own < others ? "further" : own > others ? "behind" : "level";
  });
  const drop = parts.map(() => new Set<number>());
  let cases = 0;
  for (const [id, pairs] of found) {
    let any = false;
    for (const [old, by] of pairs) { const row = rowOf[old].get(id)!; if (marks[old].all[row] !== marks[by].all[rowOf[by].get(id)!]) { drop[old].add(row); any = true; } }
    if (any) cases++;
  }
  return cases ? { drop, cases } : null;
}

/** The rows of cases that a later one of `parts` has as they are by then, or null where no two of them are such exports. */
export async function caseVersions(parts: readonly ExportPart[], signal?: AbortSignal): Promise<CaseVersions | null> {
  const [{ names }] = parts, rows = parts.flatMap((part) => part.rows.slice(0, 200));
  const milestones = milestoneColumns(names, parts[0].rows.slice(0, 200));
  if (milestones?.caseColumn) {
    const dates = milestones.dates.filter((date) => !date.notes && date.filled > 0).map((date) => names.indexOf(date.name));
    // A photograph of every open case a day ("snapshot_date"): each file's rows are a time of their own.
    const taken = dates.some((at) => parts.every((part) => part.rows.length > 2 && part.rows.every((row) => row[at] === part.rows[0][at])));
    return milestones.lines || taken || !dates.length ? null : recordVersions(parts, names.indexOf(milestones.caseColumn), dates, signal);
  }
  const { caseColumn, activityColumn, timestampColumn } = guessCsvRoles(names, rows);
  if (!caseColumn || !activityColumn || !timestampColumn || new Set([caseColumn, activityColumn, timestampColumn]).size < 3) return null;
  return eventVersions(parts, [caseColumn, activityColumn, timestampColumn].map((name) => names.indexOf(name)), signal);
}

/** The Event log's words on them. */
export const versionsText = (cases: number): string =>
  `${cases === 1 ? "1 case is" : `${cases.toLocaleString("en-US")} cases are`} in more than one file, with more steps or other values in the later one: ${cases === 1 ? "it is" : "each is"} read once, as the latest file has it.`;
