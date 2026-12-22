// Round LM-C67: every group of cases side by side. "Which region is slow, and
// at what" took a comparison per region (compare.ts sets one group against the
// others). Here each value of a column, each month the cases started in, each
// person has a row: how long its cases take, and how that time is made up of
// the times between steps, so the row that waits at one step stands out.

import type { SpanMeasure } from "./attribute-breakdown";
import type { CaseGroup } from "./case-groups";
import { gapWords, meansDiffer, timeWords, walkCaseTimes, type ComparisonText, type GroupName } from "./compare";
import type { FlatCases } from "./flat-cases";
import { hours, type SheetTable } from "./sheet-export";
import { inChunks, wholly, type Slices } from "./slices";

export interface OverviewTime {
  /** The time between two steps, or (null) the time step `to` itself takes. */
  from: number | null;
  to: number;
  /** Seconds an average case of the whole log spends on it. */
  perCase: number;
}

export interface OverviewRow {
  name: GroupName;
  /** The group's id in its grouping. */
  id: string;
  cases: number;
  /** Cases with a duration, and theirs (seconds). */
  timed: number;
  median: number;
  mean: number;
  p90: number;
  /** The average duration less that of all the other cases (seconds; NaN without other cases). */
  gap: number;
  /** That difference is beyond chance. */
  apart: boolean;
  /** Seconds an average case spends at each of `times`, and that less what the other cases spend. */
  perCase: Float64Array;
  gaps: Float64Array;
  /** Which of those differences are beyond chance. */
  notable: readonly boolean[];
}

export interface GroupOverview {
  names: readonly string[];
  /** In the order given (periods), else the groups with the longest average first. */
  rows: OverviewRow[];
  /** All the log's cases. */
  all: { cases: number; median: number; mean: number; p90: number };
  /** Where time goes, those the groups differ most at first. */
  times: OverviewTime[];
  /** Groups left out for having fewer cases than those shown. */
  more: number;
  /** Some case is in several of the groups. */
  overlap: boolean;
  /** The ids of the groups that stand out, the one that matters most first: each beside the cases of none of those before it. */
  standOut: readonly string[];
  started: boolean;
}

/** Groups shown at most: those with the most cases. */
export const OVERVIEW_GROUPS = 40;
/** Groups told in a sentence at most. */
const STAND_OUTS = 4;

export function* groupOverviewSlices(table: FlatCases, groups: readonly CaseGroup[], measure: SpanMeasure, inOrder: boolean): Slices<GroupOverview | null> {
  const size = table.ids.length, count = table.names.length;
  const shown = groups.length <= OVERVIEW_GROUPS ? [...groups]
    : [...groups].map((group, index) => ({ group, index })).sort((a, b) => (b.group.cases ?? 0) - (a.group.cases ?? 0) || a.index - b.index).slice(0, OVERVIEW_GROUPS).sort((a, b) => a.index - b.index).map(({ group }) => group);
  // The last place stands for every case, in a group or not.
  const every = shown.length, cases = new Int32Array(every + 1); let overlap = false;
  const durations: number[][] = Array.from({ length: every + 1 }, () => []);
  interface Entry { from: number | null; to: number; sum: Float64Array; squares: Float64Array; inCase: number; lastCase: number; }
  const entries = new Map<number, Entry>(), touched: Entry[] = [], own: number[] = [];
  yield* inChunks(size, (lower, upper) => {
    for (let index = lower; index < upper; index++) {
      own.length = 0;
      for (let group = 0; group < every; group++) if (shown[group].holds(index)) own.push(group);
      if (own.length > 1) overlap = true;
      own.push(every);
      const seconds = walkCaseTimes(table, index, measure, (from, to, _shown, spent) => {
        const key = (from ?? count) * (count + 1) + to;
        let entry = entries.get(key);
        if (!entry) entries.set(key, entry = { from, to, sum: new Float64Array(every + 1), squares: new Float64Array(every + 1), inCase: 0, lastCase: -1 });
        if (entry.lastCase !== index) { entry.lastCase = index; entry.inCase = 0; touched.push(entry); }
        entry.inCase += spent;
      });
      for (const group of own) {
        cases[group]++;
        if (!Number.isNaN(seconds)) durations[group].push(seconds);
        for (const entry of touched) { entry.sum[group] += entry.inCase; entry.squares[group] += entry.inCase * entry.inCase; }
      }
      touched.length = 0;
    }
  });
  const timed = durations.map((values) => values.length);
  if (!timed[every]) return null;
  yield;
  const figures = durations.map((values) => {
    const sorted = Float64Array.from(values).sort(), rank = (share: number) => sorted.length ? sorted[Math.ceil(share * sorted.length) - 1] : NaN;
    let sum = 0, squares = 0;
    for (const value of sorted) { sum += value; squares += value * value; }
    return { median: rank(0.5), p90: rank(0.9), mean: sorted.length ? sum / sorted.length : NaN, sum, squares };
  });
  yield;
  // Many rows hold a difference of three standard errors by chance now and then.
  const errors = every > 12 ? 4 : every > 4 ? 3.5 : 3;
  const against = (group: number, sum: ArrayLike<number>, squares: ArrayLike<number>) => {
    const others = timed[every] - timed[group];
    return {
      gap: timed[group] && others ? sum[group] / timed[group] - (sum[every] - sum[group]) / others : NaN,
      apart: meansDiffer(sum[group], squares[group], timed[group], sum[every] - sum[group], squares[every] - squares[group], others, errors),
    };
  };
  // Where the groups differ most, weighed by their cases.
  const spread = (entry: Entry) => { let total = 0; for (let group = 0; group < every; group++) if (timed[group]) total += Math.abs(entry.sum[group] - entry.sum[every] / timed[every] * timed[group]); return total; };
  const ranked = [...entries.values()].filter((entry) => entry.sum[every] > 0).map((entry) => ({ entry, spread: spread(entry) }))
    .sort((a, b) => b.spread - a.spread || b.entry.sum[every] - a.entry.sum[every]).map(({ entry }) => entry);
  yield;
  const sums = figures.map((item) => item.sum), squares = figures.map((item) => item.squares);
  const rows = shown.map((group, index): OverviewRow => {
    const parts = ranked.map((entry) => against(index, entry.sum, entry.squares));
    return {
      name: group.name, id: group.id, cases: cases[index], timed: timed[index], median: figures[index].median, mean: figures[index].mean, p90: figures[index].p90, ...against(index, sums, squares),
      perCase: Float64Array.from(ranked, (entry) => timed[index] ? entry.sum[index] / timed[index] : NaN), gaps: Float64Array.from(parts, (part) => part.gap), notable: parts.map((part) => part.apart),
    };
  }).filter((row) => row.cases > 0);
  // One slow group makes all the others shorter "than the other cases": the one that explains most is told first, and
  // the next beside what is left without it.
  const standOut: string[] = [];
  let left = { cases: timed[every], sum: sums[every], squares: squares[every] };
  const waiting = new Set(shown.keys());
  while (standOut.length < STAND_OUTS) {
    let best = -1, most = 0;
    for (const group of waiting) {
      const others = left.cases - timed[group];
      if (!meansDiffer(sums[group], squares[group], timed[group], left.sum - sums[group], left.squares - squares[group], others, errors)) continue;
      const gap = sums[group] / timed[group] - (left.sum - sums[group]) / others, weight = Math.abs(gap) < 60 ? 0 : gap * gap * timed[group] * others / left.cases;
      if (weight > most) { best = group; most = weight; }
    }
    if (best < 0) break;
    standOut.push(shown[best].id);
    waiting.delete(best);
    // A case in several groups cannot be taken out of the rest from sums alone.
    if (!overlap) left = { cases: left.cases - timed[best], sum: left.sum - sums[best], squares: left.squares - squares[best] };
  }
  const { median, mean, p90 } = figures[every];
  if (!inOrder) rows.sort((a, b) => (Number.isNaN(b.mean) ? -1 : b.mean) - (Number.isNaN(a.mean) ? -1 : a.mean));
  return {
    names: table.names, rows, all: { cases: size, median, mean, p90 }, more: groups.length - shown.length, overlap, standOut, started: table.starts !== null,
    times: ranked.map((entry) => ({ from: entry.from, to: entry.to, perCase: entry.sum[every] / timed[every] })),
  };
}

export const groupOverview = (table: FlatCases, groups: readonly CaseGroup[], measure: SpanMeasure, inOrder = false): GroupOverview | null => wholly(groupOverviewSlices(table, groups, measure, inOrder));

/** The times that make up a row's difference from the other cases: those beyond chance that go its way, a tenth of it or more. */
export function rowReasons(row: OverviewRow, most = 2): number[] {
  if (!row.apart) return [];
  return [...row.gaps.keys()].filter((index) => row.notable[index] && Math.sign(row.gaps[index]) === Math.sign(row.gap) && Math.abs(row.gaps[index]) >= 0.1 * Math.abs(row.gap))
    .sort((a, b) => Math.abs(row.gaps[b]) - Math.abs(row.gaps[a])).slice(0, most);
}

/** "3.7 days more between “Check” and “Ship”". */
export const reasonWords = (overview: GroupOverview, row: OverviewRow, index: number, duration: (seconds: number) => string): string =>
  `${gapWords([row.gaps[index], 0], duration)} ${timeWords(overview.times[index], overview.names)}`;

/** The groups that stand out by how long their cases take, a sentence each. */
export function overviewSentences(overview: GroupOverview, duration: (seconds: number) => string): ComparisonText[][] {
  const apart = overview.standOut.map((id) => overview.rows.find((row) => row.id === id)!);
  if (!apart.length) return [["No group's cases take longer or shorter than the others on average, beyond what chance would have."]];
  return apart.map((row) => {
    const line: ComparisonText[] = [{ b: row.name.short }, `: ${duration(row.mean)} on average, `, { b: `${duration(Math.abs(row.gap))} ${row.gap > 0 ? "longer" : "shorter"}` }, " than the other cases"];
    rowReasons(row).forEach((index, place) => line.push(place ? " and " : ": ", reasonWords(overview, row, index, duration)));
    line.push(".");
    return line;
  });
}

/** Every group and every time, as sheets. */
export function overviewTables(overview: GroupOverview, label: string, working = false): SheetTable[] {
  const unit = working ? "working hours" : "hours", { names, times, rows } = overview;
  const heads = rows.map((row) => row.name.short), used = new Map<string, number>();
  const distinct = heads.map((head) => { const seen = (used.get(head) ?? 0) + 1; used.set(head, seen); return seen > 1 ? `${head} (${seen})` : head; });
  return [
    { name: "Side by side", columns: [{ header: label }, { header: "Cases", kind: "count" }, { header: `Typical duration (${unit})`, kind: "hours" }, { header: `Average duration (${unit})`, kind: "hours" },
      { header: `Nine in ten finish within (${unit})`, kind: "hours" }, { header: `Average against the other cases (${unit})`, kind: "hours" }, { header: "Beyond chance" }],
      rows: [...rows.map((row) => [row.name.short, row.cases, hours(row.median), hours(row.mean), hours(row.p90), hours(row.gap), row.apart ? "yes" : "no"]),
        ["All cases", overview.all.cases, hours(overview.all.median), hours(overview.all.mean), hours(overview.all.p90), null, ""]] },
    { name: "Where the time goes", columns: [{ header: "From" }, { header: "To" }, { header: `All cases (${unit})`, kind: "hours" }, ...distinct.map((head) => ({ header: `${head} (${unit})`, kind: "hours" as const }))],
      rows: times.map((time, index) => [time.from === null ? "(the step itself)" : names[time.from], names[time.to], hours(time.perCase), ...rows.map((row) => hours(row.perCase[index]))]) },
  ];
}
