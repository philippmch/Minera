// Round LM-C153: the same case in two exports of one process, as each found it.
//
// An export of "all requests touched in the month" holds an open request again in the next one, its status, team and
// amount as they are by then. Opened together, only rows two files spell alike to the last character were read once:
// "In progress" on August's rows and "Closed" on September's made every step of such a request two events (3,823 for
// 3,448), and a loan with one more date filled in was a second row of its case. Where one file holds a case as another
// has it and goes on from there, the case is read as the later one has it.
// Round LM-C154: the same for the sheets of a workbook (a sheet a month) and for JSON (a list a month, or cases that
// hold their history). What only the older export says of such a case, in a column the later one no longer has, stays.
// Round LM-C155: and for JSON Lines too large to be held, which are gone through record by record.
import { CellRows } from "./csv-cells";
import { guessCsvRoles } from "./csv-column-guess";
import { forEachPieceOf } from "./csv-date-time";
import { milestoneColumns } from "./csv-milestones";
import { rowHash, RowHashes } from "./row-hash";
import { markOf, marksJob } from "./row-marks";
import type { Slices } from "./slices";
import { dayFirstColumn, parseStartTime } from "./step-durations";
import { eachPieceBy, helped } from "./table-work";

/** The parts of an export under one header, and what their first rows hold. */
interface Part { names: readonly string[]; rows: readonly (readonly string[])[]; /** The places of columns this part has not. */ lacks?: ReadonlySet<number> }
export interface ExportPart extends Part { file: File; delimiter: string }
/** A part whose rows are at hand (a sheet, a JSON list): how many, the cells of each, and the whole of one as a text. */
export interface HeldPart extends Part { size: number; cells(row: number): readonly string[]; whole?(row: number): string }
/** A part whose records are read one after the other (JSON Lines too large to be held); `visit` ends that by answering false. */
export interface ReadPart extends Part { each(visit: (item: Json, text: () => string, row: number) => unknown): Promise<void>; /** What a record has in a column. */ cell(item: Json, column: number): string }
export interface CaseVersions {
  /** For each part, the rows (counted from 0 below the header) that a later part has as they are by then. */
  drop: Array<Set<number>>;
  /** The cases read as the later part has them. */
  cases: number;
  /** Whether some of them have more rows there: a sheet for each step has one row a case on each. */
  grown?: boolean;
  /** For each part, the cells of a row that only an earlier part had a column for: the place, and the text. */
  fill: Array<Map<number, Array<[number, string]>>>;
}

/** Rows to go through: a file is read piece by piece, a sheet's are at hand. */
interface Asked<P extends Part> {
  part: P; columns: readonly number[]; visit: (cell: (at: number) => string, whole: () => string, row: number) => void;
  /** Round OO: takes what `markOf` says of each row (four numbers a row) in place of `visit`, where helpers read the file. */
  marks?: (marks: Float64Array) => void;
}
type Asking<P extends Part, T> = Generator<Asked<P>, T, void>;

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
  const first = new Map<number, number>(), shared = new Map<number, number[]>(), none = rowHash("");
  ids.forEach((own, part) => {
    for (const id of own) {
      if (id === none) continue;
      const before = first.get(id);
      if (before === undefined) { first.set(id, part); continue; }
      const parts = shared.get(id);
      if (parts) { if (parts[parts.length - 1] !== part) parts.push(part); } else if (before !== part) shared.set(id, [before, part]);
    }
  });
  return shared;
}

/** Each row of a file with the cells asked for. `all`: the size of all the files. */
async function eachRow({ part: { file, delimiter }, columns, visit, marks }: Asked<ExportPart>, all: number, signal?: AbortSignal): Promise<void> {
  if (marks && helped(file, all)) {
    await eachPieceBy(file, marksJob, { delimiter, columns }, (found) => { signal?.throwIfAborted(); marks(found); }, all);
    return;
  }
  const order = [...columns].sort((a, b) => a - b), place = columns.map((column) => order.indexOf(column));
  let row = 0;
  await forEachPieceOf(file, (text) => {
    signal?.throwIfAborted();
    const records = new CellRows(text, delimiter, order), cells = (at: number) => (records.cell(place[at]) ?? "").trim(), whole = () => records.record;
    records.next();
    while (records.next()) visit(cells, whole, row++);
  });
}

/** Rows gone through between two pauses. */
const HELD_ROWS = 1024;
/** Each row of a part at hand with the cells asked for. */
function* eachHeldRow({ part, columns, visit }: Asked<HeldPart>): Slices<void> {
  let row = 0, cells: readonly string[] = [];
  const cell = (at: number) => (cells[columns[at]] ?? "").trim(), whole = () => part.whole?.(row) ?? cells.join("\u0001");
  for (; row < part.size; row++) {
    if (row % HELD_ROWS === HELD_ROWS - 1) yield;
    cells = part.cells(row);
    visit(cell, whole, row);
  }
}

/** Rows of a case that others replace: what they say in columns those have not is kept. */
interface Replacing { old: number; oldRows: readonly number[]; by: number; byRows: readonly number[] }
/** The cells the later parts get from the ones they replace: what stood beside the same step, or on every row of the case. */
function* keptCells<P extends Part>(parts: readonly P[], replacing: readonly Replacing[], keyOf: (part: number, row: number) => number): Asking<P, CaseVersions["fill"]> {
  const fill: CaseVersions["fill"] = parts.map(() => new Map());
  for (const [old, part] of parts.entries()) {
    const own = replacing.filter((one) => one.old === old), columns = part.names.map((_, at) => at).filter((at) => !part.lacks?.has(at) && own.some(({ by }) => parts[by].lacks?.has(at)));
    if (!columns.length) continue;
    const rows = new Map<number, string[]>(own.flatMap(({ oldRows }) => oldRows.map((row) => [row, []] as const)));
    yield { part, columns, visit: (cell, _, row) => { const cells = rows.get(row); if (cells) columns.forEach((_, at) => cells.push(cell(at))); } };
    for (const { oldRows, by, byRows } of own) columns.forEach((column, at) => {
      if (!parts[by].lacks?.has(column)) return;
      const texts = oldRows.map((row) => rows.get(row)![at]), one = texts.every((text) => text === texts[0]) ? texts[0] : "", beside = one ? null : new Map(oldRows.map((row, index) => [keyOf(old, row), texts[index]]));
      for (const row of byRows) {
        const text = one || beside?.get(keyOf(by, row));
        if (!text) continue;
        const cells = fill[by].get(row), before = cells?.find(([place]) => place === column);
        if (before) before[1] = text; else if (cells) cells.push([column, text]); else fill[by].set(row, [[column, text]]);
      }
    });
  }
  return fill;
}

const counts = <T,>(values: readonly T[]) => { const found = new Map<T, number>(); for (const value of values) found.set(value, (found.get(value) ?? 0) + 1); return found; };
/** How many of a part's rows the other has as well, each as often. */
const held = <T,>(own: ReadonlyMap<T, number>, other: ReadonlyMap<T, number>) => { let sum = 0; for (const [value, count] of own) if (other.get(value) === count) sum += count; return sum; };

/** Whether one part's rows of a case are nearly all in the other's, which has more of them. */
export function goesOn(fewer: readonly { step: string | number; time: string | number }[], more: readonly { step: string | number; time: string | number }[]): boolean {
  const alike = (what: "step" | "time") => held(counts(fewer.map((row) => row[what])), counts(more.map((row) => row[what])));
  return alike("time") >= fewer.length * SAME_TIMES && alike("step") >= fewer.length * SAME_STEPS;
}

/** Event tables: a case's rows beside those the other part has of it. */
function* eventVersions<P extends Part>(parts: readonly P[], roles: readonly number[]): Asking<P, CaseVersions | null> {
  const marks = parts.map(() => ({ id: [] as number[], step: [] as number[], time: [] as number[], all: [] as number[] }));
  for (const [index, part] of parts.entries()) {
    const own = marks[index], add = (id: number, time: number, step: number, all: number) => { own.id.push(id); own.time.push(time); own.step.push(step); own.all.push(all); };
    yield { part, columns: roles, visit: (cell, whole) => add(...markOf(cell(0), cell(1), cell(2), whole())),
      marks: (found) => { for (let at = 0; at < found.length; at += 4) add(found[at], found[at + 1], found[at + 2], found[at + 3]); } };
  }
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
  const drop = parts.map(() => new Set<number>()), again = new Set<number>(), replacing = new Map<string, Replacing>();
  const replace = (id: number, old: number, by: number) => replacing.set(`${id} ${old} ${by}`, { old, oldRows: rowsOf[old].get(id)!, by, byRows: rowsOf[by].get(id)! });
  if (apart.length && sameSteps(marks, shared)) yield* windowVersions(parts, roles, marks, apart, (part, row, by) => { const id = marks[part].id[row]; drop[part].add(row); again.add(id); replace(id, part, by); });
  let cases = again.size;
  for (const [id, pairs] of found) {
    let any = false;
    for (const old of new Set(pairs.map(([part]) => part))) {
      // The last of the parts that go on from it. A row it spells alike is the same row, read once as ever.
      const by = pairs.filter(([part]) => part === old).map(([, part]) => part), last = by.find((part) => !pairs.some(([other, next]) => other === part && by.includes(next))) ?? by[by.length - 1];
      replace(id, old, last);
      const kept = new Set(rowsOf[last].get(id)!.map((row) => marks[last].all[row]));
      for (const row of rowsOf[old].get(id)!) if (!kept.has(marks[old].all[row])) { drop[old].add(row); any = true; }
    }
    if (any && !again.has(id)) cases++;
  }
  const grown = [...replacing.values()].some(({ oldRows, byRows }) => byRows.length > oldRows.length);
  return cases ? { drop, cases, grown, fill: yield* keptCells(parts, [...replacing.values()], (part, row) => marks[part].step[row]) } : null;
}

/**
 * Round OO: whether two parts hold the same step of a case, which exports of one time do. The claims of twelve months, each
 * month in a file of its own, were compared file by file, 66 times over, to find that they do not.
 */
function sameSteps(marks: readonly { id: number[]; step: number[] }[], shared: ReadonlyMap<number, unknown>): boolean {
  const before = new RowHashes(), none = rowHash("");
  return marks.some(({ id, step }, part) => {
    // A row's case and step in one number: two that meet by chance only have the rows looked at after all.
    const own = id.flatMap((one, row) => one === none || shared.has(one) ? [one + step[row]] : []);
    if (part && own.some((key) => before.has(key))) return true;
    for (const key of own) before.add(key);
    return false;
  });
}

/** Of the rows from the time both parts cover, those each must have of the other's; and the rows, and their share, each must have outside it. */
const BOTH_HAVE = 0.9, OUTSIDE = 0.01, OUTSIDE_ROWS = 5;
/**
 * Exports of a stretch of time each ("the last 30 days", every week): not a case's whole way, but every row of the days both
 * cover is in the two of them, with the status of each export's day.
 */
function* windowVersions<P extends Part>(parts: readonly P[], roles: readonly number[], marks: readonly { id: number[]; step: number[]; all: number[] }[], pairs: readonly [number, number][], drop: (part: number, row: number, by: number) => void): Asking<P, void> {
  // The time is read only where the two do have rows that differ in nothing but their other columns.
  const keysOf = marks.map(({ id, step }) => id.map((own, row) => rowHash(`${own} ${step[row]}`))), countsOf = keysOf.map((keys) => counts(keys)), linesOf = marks.map(({ all }) => new Set(all));
  const asked = pairs.filter(([a, b]) => keysOf[a].some((key, row) => countsOf[b].has(key) && !linesOf[b].has(marks[a].all[row])));
  if (!asked.length) return;
  const dayFirst = dayFirstColumn(parts.flatMap(({ rows }) => rows.map((row) => row[roles[2]] ?? ""))), times = new Map<number, Float64Array>();
  for (const part of new Set(asked.flat())) {
    const own = new Float64Array(marks[part].id.length);
    yield { part: parts[part], columns: [roles[2]], visit: (cell, _, row) => { own[row] = parseStartTime(cell(0), dayFirst); } };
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
    keysOf[old].forEach((key, row) => { if (countsOf[by].get(key) === countsOf[old].get(key) && !linesOf[by].has(marks[old].all[row])) drop(old, row, by); });
  }
}

/** Tables of a row per case: the row with more of its dates filled in, the later file's where both have as many. */
function* recordVersions<P extends Part>(parts: readonly P[], caseAt: number, dates: readonly number[]): Asking<P, CaseVersions | null> {
  const marks = parts.map(() => ({ id: [] as number[], all: [] as number[], dates: [] as number[] }));
  for (const [index, part] of parts.entries()) yield { part, columns: [caseAt, ...dates], visit: (cell, whole) => {
    const own = marks[index];
    own.id.push(rowHash(cell(0)));
    own.all.push(rowHash(whole()));
    for (let at = 1; at <= dates.length; at++) { const date = cell(at); own.dates.push(date ? rowHash(date) : NaN); }
  } };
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
  const drop = parts.map(() => new Set<number>()), replacing: Replacing[] = [];
  let cases = 0;
  for (const [id, pairs] of found) {
    let any = false;
    for (const [old, by] of pairs) { replacing.push({ old, oldRows: [rowOf[old].get(id)!], by, byRows: [rowOf[by].get(id)!] }); const row = rowOf[old].get(id)!; if (marks[old].all[row] !== marks[by].all[rowOf[by].get(id)!]) { drop[old].add(row); any = true; } }
    if (any) cases++;
  }
  return cases ? { drop, cases, fill: yield* keptCells(parts, replacing, () => 0) } : null;
}

function* versionsOf<P extends Part>(parts: readonly P[]): Asking<P, CaseVersions | null> {
  const found = rolesOf(parts);
  if (!found) return null;
  return yield* "dates" in found ? recordVersions(parts, found.caseAt, found.dates) : eventVersions(parts, found.roles);
}
/** What the parts are: a row an event, or a row a case with its dates; null where they are neither, or hold the open cases of a day each. */
function rolesOf(parts: readonly Part[]): { caseAt: number; dates: number[] } | { caseAt: number; roles: number[] } | null {
  const [{ names }] = parts, rows = parts.flatMap((part) => part.rows.slice(0, 200)) as string[][];
  const milestones = milestoneColumns(names, parts[0].rows.slice(0, 200) as string[][]);
  if (milestones?.caseColumn) {
    const dates = milestones.dates.filter((date) => !date.notes && date.filled > 0).map((date) => names.indexOf(date.name));
    // A photograph of every open case a day ("snapshot_date"): each file's rows are a time of their own.
    const taken = dates.some((at) => parts.every((part) => part.rows.length > 2 && part.rows.every((row) => row[at] === part.rows[0][at])));
    return milestones.lines || taken || !dates.length ? null : { caseAt: names.indexOf(milestones.caseColumn), dates };
  }
  const { caseColumn, activityColumn, timestampColumn } = guessCsvRoles(names, rows);
  if (!caseColumn || !activityColumn || !timestampColumn || new Set([caseColumn, activityColumn, timestampColumn]).size < 3) return null;
  return { caseAt: names.indexOf(caseColumn), roles: [caseColumn, activityColumn, timestampColumn].map((name) => names.indexOf(name)) };
}

/** The rows of cases that a later one of `parts` has as they are by then, or null where no two of them are such exports. */
export async function caseVersions(parts: readonly ExportPart[], signal?: AbortSignal): Promise<CaseVersions | null> {
  const work = versionsOf(parts), all = parts.reduce((sum, { file }) => sum + file.size, 0);
  for (let step = work.next(); ; step = work.next()) {
    if (step.done) return step.value;
    await eachRow(step.value, all, signal);
  }
}

/** Whether some case is in two of the parts (most exports have none: nothing else is read then), and the rows without one. */
function* casesShared<P extends Part>(parts: readonly P[], caseAt: number): Asking<P, { shared: boolean; unnamed: number }> {
  const first = new Map<number, number>(), none = rowHash("");
  let shared = false, unnamed = 0;
  for (const [index, part] of parts.entries()) yield { part, columns: [caseAt], visit: (cell) => {
    const id = rowHash(cell(0));
    if (id === none) { unnamed++; return; }
    const before = first.get(id);
    if (before === undefined) first.set(id, index); else if (before !== index) shared = true;
  } };
  return { shared, unnamed };
}

/** The same for parts whose rows are at hand. */
export function* heldVersionsSlices(parts: readonly HeldPart[]): Slices<CaseVersions | null> {
  const found = rolesOf(parts);
  return found && (yield* heldRows(casesShared(parts, found.caseAt))).shared ? yield* heldRows(versionsOf(parts)) : null;
}
function* heldRows<T>(work: Asking<HeldPart, T>): Slices<T> {
  for (let step = work.next(); ; step = work.next()) {
    if (step.done) return step.value;
    yield* eachHeldRow(step.value);
  }
}

/** Rows without a case, as sheets have them that name it once above its events: such rows are not told apart. */
const UNNAMED = 0.01;
/**
 * Round LM-C154: what the sheets of one workbook hold twice. A sheet a month of all requests touched in it, or of all
 * there were by then, had every step of a request once for each sheet it is on (5,670 events for 2,841).
 */
export function* repeatedRowsSlices(parts: readonly HeldPart[]): Slices<{ versions: CaseVersions | null; /** Rows an earlier part has as well. */ repeated: Array<Set<number>>; duplicates: number } | null> {
  const found = rolesOf(parts);
  if (!found) return null;
  const { shared: both, unnamed } = yield* heldRows(casesShared(parts, found.caseAt));
  if (!both || unnamed > parts.reduce((sum, part) => sum + part.size, 0) * UNNAMED) return null;
  const versions = yield* heldRows(versionsOf(parts)), sets = parts.map(({ lacks }) => [...lacks ?? []].sort().join()), common = new Set(sets).size > 1 ? parts[0].names.map((_, at) => at).filter((at) => !parts.some(({ lacks }) => lacks?.has(at))) : null;
  const seen = new Set<number>(), shared = new Map<number, string>(), repeated = parts.map(() => new Set<number>());
  let duplicates = 0;
  for (const [index, part] of parts.entries()) {
    const own: number[] = [], ownShared: number[] = [];
    yield* eachHeldRow({ part, columns: [found.caseAt, ...common ?? []], visit: (cell, whole, row) => {
      if (versions?.drop[index].has(row) || !cell(0)) return;
      const all = rowHash(whole()), both = common ? rowHash(common.map((_, at) => cell(at + 1)).join("\u0001")) : 0, before = common ? shared.get(both) : undefined;
      if (seen.has(all) || before !== undefined && before !== sets[index]) { repeated[index].add(row); duplicates++; return; }
      own.push(all);
      if (common) ownShared.push(both);
    } });
    for (const hash of own) seen.add(hash);
    for (const hash of ownShared) shared.set(hash, sets[index]);
  }
  return versions || duplicates ? { versions, repeated, duplicates } : null;
}

type Json = null | boolean | number | string | Json[] | { [key: string]: Json };
const ITEM_ID = /^(_?id|key|uuid|guid|number|\w*[ _-]?(id|key|nr|no|number))$/i, ITEM_DATE = /\b\d{4}-\d\d-\d\d(?:[T ][\d:.]+)?|"\$?\w*"\s*:\s*"?\d{10,13}\b/g;
/** The dated entries of the lists a record holds (its history), and those of the lists within them. */
function historyOf(item: Json, found: Array<{ step: string; time: string }> = []): Array<{ step: string; time: string }> {
  if (Array.isArray(item)) for (const entry of item) {
    if (typeof entry === "object" && entry !== null && !Array.isArray(entry)) {
      const step = JSON.stringify(entry), time = step.match(ITEM_DATE)?.join() ?? "";
      if (time) { found.push({ step, time }); continue; }
    }
    historyOf(entry, found);
  } else if (typeof item === "object" && item !== null) for (const value of Object.values(item)) if (typeof value === "object") historyOf(value, found);
  return found;
}
/** Records to go through, one after the other; `visit` ends that by answering false. */
interface AskedItems { part: number; visit: (item: Json, text: () => string, row: number) => unknown }
type AskingItems<T> = Generator<AskedItems, T, void>;

/** What a record goes by: a value of its own in each file, some of which other files have too. */
function* itemIds(first: Json, parts: number): AskingItems<number[][] | null> {
  if (typeof first !== "object" || first === null || Array.isArray(first)) return null;
  const idOf = (item: Json, key: string): string => { let value = (item as Record<string, Json>)?.[key]; if (typeof value === "object" && value !== null && "$oid" in value) value = value.$oid; return typeof value === "string" || typeof value === "number" ? String(value) : ""; };
  let keys = Object.keys(first).filter((name) => ITEM_ID.test(name)).sort((a, b) => Number(/^_?id$/i.test(b)) - Number(/^_?id$/i.test(a))).map((key) => ({ key, ids: [] as number[][] }));
  const none = rowHash("");
  for (let part = 0; part < parts && keys.length; part++) {
    const seen = keys.map(() => new Set<number>());
    keys.forEach(({ ids }) => ids.push([]));
    yield { part, visit: (item) => {
      let lost = false;
      keys.forEach(({ key, ids }, at) => {
        const id = rowHash(idOf(item, key));
        if (id === none || seen[at].has(id)) { ids.length = 0; lost = true; return; }
        seen[at].add(id);
        ids[part].push(id);
      });
      if (lost) { const kept = keys.map(({ ids }) => ids.length > 0); keys = keys.filter((_, at) => kept[at]); seen.splice(0, seen.length, ...seen.filter((_, at) => kept[at])); }
      return keys.length > 0;
    } };
  }
  return keys[0]?.ids ?? null;
}
/**
 * Round LM-C154: records that hold their case's history (an issue with its changes, an order with its events), from
 * several exports: the later one has the record with more of it. Null where they are no such records.
 */
export function* itemVersionsSlices(parts: readonly (readonly Json[])[]): Slices<ItemVersions | null> {
  const work = itemVersions(parts[0][0], parts.length);
  for (let step = work.next(); ; step = work.next()) {
    if (step.done) return step.value;
    const { part, visit } = step.value, items = parts[part];
    for (let row = 0; row < items.length; row++) {
      if (row % 256 === 255) yield;
      if (visit(items[row], () => JSON.stringify(items[row]), row) === false) break;
    }
  }
}
export interface ItemVersions { drop: Array<Set<number>>; cases: number }
function* itemVersions(first: Json, count: number): AskingItems<ItemVersions | null> {
  const ids = yield* itemIds(first, count);
  if (!ids) return null;
  const shared = sharedCases(ids), held = ids.map(() => new Map<number, { row: number; text: number; history: Array<{ step: number; time: number }> }>());
  if (!shared.size) return null;
  let told = 0, all = 0;
  for (const [part, own] of ids.entries()) yield { part, visit: (item, text, row) => {
    const id = own[row];
    if (!shared.has(id)) return;
    const history = historyOf(item).map(({ step, time }) => ({ step: rowHash(step), time: rowHash(time) }));
    held[part].set(id, { row, text: rowHash(text()), history });
    all++;
    if (history.length) told++;
  } };
  // Records without a history are events or states of their own.
  if (told * 2 < all) return null;
  const found = replaced(shared, (id, first, second) => {
    const a = held[first].get(id)!, b = held[second].get(id)!;
    if (a.text === b.text) return "same";
    if (a.history.length === b.history.length) return goesOn(a.history, b.history) ? "level" : "other";
    return a.history.length < b.history.length ? goesOn(a.history, b.history) ? "further" : "other" : goesOn(b.history, a.history) ? "behind" : "other";
  });
  const drop = ids.map(() => new Set<number>());
  let cases = 0;
  for (const [id, pairs] of found) {
    let any = false;
    for (const [old, by] of pairs) { const own = held[old].get(id)!; if (own.text !== held[by].get(id)!.text) { drop[old].add(own.row); any = true; } }
    if (any) cases++;
  }
  return cases ? { drop, cases } : null;
}

/** Round LM-C155: the same for records that are read, not held: those with their history first, then a record a step or a case. */
export async function readVersions(parts: readonly ReadPart[], first: Json, signal?: AbortSignal): Promise<ItemVersions | null> {
  const items = itemVersions(first, parts.length);
  let step = items.next();
  for (; !step.done; step = items.next()) { const { part, visit } = step.value; await parts[part].each(visit); signal?.throwIfAborted(); }
  if (step.value) return step.value;
  const rows = async <T,>(work: Asking<ReadPart, T>): Promise<T> => {
    for (let asked = work.next(); ; asked = work.next()) {
      if (asked.done) return asked.value;
      const { part, columns, visit } = asked.value;
      let record: Json = null;
      const cell = (at: number) => part.cell(record, columns[at]).trim();
      await part.each((item, text, row) => { record = item; visit(cell, text, row); });
      signal?.throwIfAborted();
    }
  };
  const found = rolesOf(parts);
  return found && (await rows(casesShared(parts, found.caseAt))).shared ? rows(versionsOf(parts)) : null;
}

/** The Event log's words on them. */
export const versionsText = (cases: number, unit = "file"): string =>
  `${cases === 1 ? "1 case is" : `${cases.toLocaleString("en-US")} cases are`} in more than one ${unit}, with more steps or other values in the later one: ${cases === 1 ? "it is" : "each is"} read once, as the latest ${unit} has it.`;
