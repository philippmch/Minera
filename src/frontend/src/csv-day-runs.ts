// Round LM-C378: what runs again every day, its steps written with the time of day only.
//
//   Flight  Flight Date  Milestone       Target Time  Actual Time
//   KL923   01MAR26      On block        0514         0516
//   KL923   01MAR26      Cleaning done   0538         0550
//   KL923   02MAR26      On block        0514         0509
//
// Airports, railways, bus and delivery companies list a flight, a train or a route so: the day it is of stands once, and the
// clocks beside it say when each step was planned and when it was done. Neither clock went by a name that the day shares, so
// every step lay at midnight, and forty days of a flight were one case. Each clock is written with its day here, what comes
// after midnight with the next one. The day stays as it is, as the case is the flight of a day (csv-case-join.ts).
import { csvDataRows, csvHeaderLine, csvHeaderNames, delimiterForHeader } from "./app-logic";
import { DAY_OF, plainColumnName, RUNS_DAILY } from "./csv-case-join";
import { CellRows } from "./csv-cells";
import { clockSeconds, datesOfNoRow, dayFirstDates, fileRewrittenInPieces, forEachPieceOf, joinedDayClock, looksLikeDateOnly, looksLikeTimeOfDay, nextDayText, PAIR_PLAN, writtenTimeText } from "./csv-date-time";
import { spanName } from "./csv-durations";

/** The day, counted from the one of `to`, on which a clock is nearest to it: what was planned for 23:50 and done at 00:10 was done a day on. */
const nearest = (clock: number, to: number): number => Math.round((to - clock) / 86_400) || 0;
const HALF_DAY = 43_200, DAY = 86_400;
/** Of the ids looked at, this share comes on several days; the steps of two of its days that are the same, and the steps of a day at least. */
const COMES_AGAIN = 0.5, SAME_STEPS = 0.6, STEPS = 3;
/** What is read of the steps before it is decided, and how many kinds of steps there may be. */
const LOOKED_AT = 200_000, MOST_KINDS = 80;

export interface DayRuns { id: number; day: number; steps: number[]; /** The clocks, the one that says what happened first. */ clocks: number[] }

/** The columns of such a table by its names and first rows, or null. Whether its ids come again is seen in the whole file. */
export function dayRuns(names: readonly string[], rows: readonly (readonly string[])[]): DayRuns | null {
  if (rows.length < 12) return null;
  const cells = names.map((_, at) => rows.map((row) => (row[at] ?? "").trim()).filter(Boolean)), none = datesOfNoRow(names, rows);
  const days = names.flatMap((_, at) => cells[at].length >= rows.length * 0.98 && cells[at].every(looksLikeDateOnly) ? [at] : []);
  const dated = names.filter((_, at) => !none.has(at) && cells[at].length > 0 && cells[at].filter((value) => /\d[-./]\d.*\d:\d\d/.test(value)).length >= cells[at].length * 0.8);
  // One day for the whole row, and no time that has a day of its own.
  if (days.length !== 1 || none.has(days[0]) || dated.length) return null;
  const clocks = names.flatMap((name, at) => at !== days[0] && cells[at].length >= rows.length * 0.2 && !spanName(name) && cells[at].every(looksLikeTimeOfDay) ? [at] : []);
  const day = days[0], id = names.findIndex((name, at) => at !== day && !clocks.includes(at) && cells[at].length >= rows.length * 0.98 && RUNS_DAILY.test(plainColumnName(name)));
  const other = id >= 0 || !DAY_OF.test(plainColumnName(names[day])) ? id : names.findIndex((name, at) => at !== day && !clocks.includes(at) && cells[at].length >= rows.length * 0.98 && /(^|[^a-z])(?:order|ticket|token|queue|job|wave|round|pair|rotation|shift|service|block|duty|auftrag|bon|room|zimmer|suite|table|tisch|vehicle|bus|truck|van|lorry|vessel|crew|team|line|bay|court|theatre|theater|machine)[ _-]?(?:no|nr|num|number|nummer|id|code)?$/.test(plainColumnName(name)));
  if (!clocks.length || other < 0) return null;
  const steps = names.flatMap((_, at) => { const kinds = new Set(cells[at]).size; return at !== day && at !== other && !clocks.includes(at) && kinds >= STEPS && kinds <= Math.min(MOST_KINDS, rows.length / 2) && cells[at].filter((value) => /\p{L}/u.test(value)).length >= rows.length * 0.9 ? [at] : []; });
  const planned = (at: number) => PAIR_PLAN.test(plainColumnName(names[at])) ? 1 : 0;
  return steps.length ? { id: other, day, steps, clocks: [...clocks].sort((a, b) => planned(a) - planned(b) || cells[b].length - cells[a].length || a - b) } : null;
}

/** Whether most ids come on several days and take the same steps on each. */
export function comesDaily(runs: Iterable<ReadonlyMap<string, readonly string[]>>): boolean {
  let ids = 0, again = 0, same = 0, pairs = 0, steps = 0, kinds = 0, groups = 0;
  for (const days of runs) {
    ids++;
    const sets = [...days.values()].map((day) => new Set(day));
    for (const day of days.values()) { groups++; steps += day.length; kinds += new Set(day).size; }
    if (sets.length < 2) continue;
    again++;
    for (let at = 1; at < sets.length; at++) { const both = [...sets[at]].filter((step) => sets[0].has(step)).length; pairs++; same += both / (sets[at].size + sets[0].size - both); }
  }
  return ids > 0 && again >= ids * COMES_AGAIN && same >= pairs * SAME_STEPS && steps >= groups * STEPS && kinds >= steps * 0.8;
}

/**
 * How many days after the day of its run each of these clocks is, in the order the run took them; NaN for one not given. `planned`, where the
 * table has them: the run is of the day it was planned for, so a flight due at 23:50 that lands at 00:10 lands on the next one.
 */
export function daysOn(clocks: readonly number[], planned: readonly number[] = []): number[] {
  const given = clocks.filter((clock) => !Number.isNaN(clock));
  let falls = 0, rises = 0, down = 0;
  for (let at = 1; at < given.length; at++) { const by = given[at] - given[at - 1]; if (by < -HALF_DAY) falls++; else if (by > HALF_DAY) rises++; else if (by < 0) down++; }
  // Newest first: the run is gone through from its end.
  if (down > (given.length - 1) / 2 && given.length > 2) return daysOn([...clocks].reverse(), [...planned].reverse()).reverse();
  const first = clocks.findIndex((clock, at) => !Number.isNaN(clock) && !Number.isNaN(planned[at] ?? Number.NaN)), from = first < 0 ? 0 : nearest(clocks[first], planned[first]);
  if (!falls && !rises || falls + rises > 2) return clocks.map(() => from);
  let on = from, before = Number.NaN;
  return clocks.map((clock) => {
    if (Number.isNaN(clock)) return on;
    if (!Number.isNaN(before)) { if (clock - before < -HALF_DAY) on++; else if (clock - before > HALF_DAY && on > from) on--; }
    before = clock;
    return on;
  });
}

/** The columns of such a table: whose run it is and of which day, what was done and when. */
export interface DayRunRoles { caseColumn: string; day: string; steps: readonly string[]; timestampColumn: string }
const read = new WeakMap<File, DayRunRoles & { clocks: string[]; after: number }>();
/** How the picker reads such a table; null for any other. */
export const dayRunRoles = (file: File | null | undefined): DayRunRoles | null => (file && read.get(file)) ?? null;
export function keepDayRuns(from: File, to: File): void { const found = read.get(from); if (found) read.set(to, found); }

/** The table with each clock on its day, or null for one that needs none. */
export async function fileWithDayRuns(file: File, sample: string, truncated: boolean): Promise<File | null> {
  const header = csvHeaderLine(sample);
  if (!header) return null;
  const lines = csvDataRows(sample, truncated, 400), delimiter = delimiterForHeader(file.name, header, lines) ?? ",", names = csvHeaderNames(header, delimiter);
  const found = dayRuns(names, lines.map((row) => csvHeaderNames(row, delimiter)));
  if (!found) return null;
  const asked = [...new Set([found.id, found.day, ...found.clocks, ...found.steps])].sort((a, b) => a - b), place = (at: number) => asked.indexOf(at);
  const main = found.clocks.map(place), idAt = place(found.id), dayAt = place(found.day), stepAt = found.steps.map(place);
  const planAt = found.clocks.findIndex((at) => PAIR_PLAN.test(plainColumnName(names[at])));
  // The rows of each run, by their number, and the clock each goes by.
  const runs = new Map<string, { rows: number[]; clocks: number[]; planned: number[] }>(), seen = found.steps.map(() => new Map<string, Map<string, string[]>>()), days = new Set<string>();
  const dailyKinds = () => seen.flatMap((ids, kind) => comesDaily(ids.values()) ? [found.steps[kind]] : []);
  let count = 0;
  await forEachPieceOf(file, (text) => {
    const rows = new CellRows(text, delimiter, asked);
    while (rows.next()) {
      if (rows.index === 0) continue;
      const id = (rows.cell(idAt) ?? "").trim(), day = (rows.cell(dayAt) ?? "").trim(), key = `${id}\0${day}`, read = main.map((at) => clockSeconds((rows.cell(at) ?? "").trim())), which = read.findIndex((value) => !Number.isNaN(value)), clock = which < 0 ? Number.NaN : read[which], plan = planAt > which ? read[planAt] : Number.NaN;
      if (count < LOOKED_AT) {
        days.add(day);
        stepAt.forEach((at, kind) => { const own = seen[kind].get(id) ?? new Map<string, string[]>(), of = own.get(day) ?? []; of.push((rows.cell(at) ?? "").trim()); own.set(day, of); seen[kind].set(id, own); });
      }
      const run = runs.get(key);
      if (run) { run.rows.push(count); run.clocks.push(clock); run.planned.push(plan); } else runs.set(key, { rows: [count], clocks: [clock], planned: [plan] });
      count++;
      if (count === LOOKED_AT && !dailyKinds().length) return false;
    }
    return undefined;
  });
  const daily = dailyKinds();
  if (!daily.length) return null;
  const on = new Int8Array(count);
  let after = 0;
  for (const { rows, clocks, planned } of runs.values()) daysOn(clocks, planned).forEach((by, at) => { on[rows[at]] = by; if (by) after++; });
  const dayFirst = dayFirstDates([...days]), moved = new Map<string, string>();
  /** The day `by` days from one, as it is written there; airlines' "03MAR25" as any other table has it. */
  const dayFrom = (day: string, by: number): string => {
    const plain = writtenTimeText(day)?.slice(0, 10) ?? day;
    if (by <= 0) return by === 0 ? plain : dayBefore(plain, dayFirst) ?? plain;
    const key = `${day}\0${by}`, known = moved.get(key) ?? nextDayText(dayFrom(day, by - 1), dayFirst) ?? plain;
    moved.set(key, known);
    return known;
  };
  // Of an arrival and a departure the one that comes last is when the step was over.
  const done = main.filter((_, at) => !PAIR_PLAN.test(plainColumnName(names[found.clocks[at]]))), later = done.map(() => 0);
  let row = 0;
  const written = await fileRewrittenInPieces(file, (text) => {
    const rows = new CellRows(text, delimiter, asked);
    while (rows.next()) {
      if (rows.index === 0) { rows.keep(); continue; }
      const day = (rows.cell(dayAt) ?? "").trim(), by = on[row++], next: (string | null)[] = asked.map(() => null);
      let placed = Number.NaN;
      for (const at of main) {
        const clock = (rows.cell(at) ?? "").trim(), seconds = clockSeconds(clock);
        if (!day || Number.isNaN(seconds)) continue;
        const own = Number.isNaN(placed) ? by : nearest(seconds, placed);
        const which = done.indexOf(at);
        if (which >= 0 && !Number.isNaN(placed)) later[which] += Math.sign(seconds + own * DAY - placed) || 0;
        if (Number.isNaN(placed)) placed = seconds + by * DAY;
        next[at] = joinedDayClock(dayFrom(day, own), clock);
      }
      rows.replace(next);
    }
    return rows.written();
  });
  const last = done.length ? done[later.indexOf(Math.max(...later))] : main[0];
  read.set(written, { caseColumn: names[found.id], day: names[found.day], steps: daily.map((at) => names[at]), timestampColumn: names[asked[last]], clocks: [...found.clocks].sort((a, b) => a - b).map((at) => names[at]), after });
  return written;
}

/** The day before a date, as it is written. */
function dayBefore(date: string, dayFirst: boolean): string | null {
  const parts = /^(\d+)([-/.])(\d+)\2(\d+)$/.exec(date);
  if (!parts) return null;
  const width = (value: number, like: string) => String(value).padStart(like.length, "0");
  const iso = parts[1].length === 4, first = iso ? 4 : Number(parts[1]) > 12 || dayFirst ? 1 : 3;
  const cells = [parts[1], parts[3], parts[4]], dayPlace = first === 4 ? 2 : first === 1 ? 0 : 1, monthPlace = iso ? 1 : dayPlace === 0 ? 1 : 0, yearPlace = iso ? 0 : 2;
  const year = Number(cells[yearPlace]), was = new Date(Date.UTC(year < 100 ? 2000 + year : year, Number(cells[monthPlace]) - 1, Number(cells[dayPlace]) - 1));
  if (!Number.isFinite(was.getTime())) return null;
  cells[dayPlace] = width(was.getUTCDate(), cells[dayPlace]); cells[monthPlace] = width(was.getUTCMonth() + 1, cells[monthPlace]);
  cells[yearPlace] = cells[yearPlace].length === 2 ? width(was.getUTCFullYear() % 100, "00") : String(was.getUTCFullYear());
  return cells.join(parts[2]);
}

/** What is said of a table read so, "" for any other. */
export function dayRunsText(file: File | null | undefined): string {
  const found = file && read.get(file);
  if (!found) return "";
  const names = found.clocks.map((name) => `“${name}”`), list = names.length === 1 ? names[0] : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
  return `${list} ${names.length === 1 ? "holds" : "hold"} times of day. They are read on the day in “${found.day}”${found.after ? ", those after midnight on the next one" : ""}.`;
}
