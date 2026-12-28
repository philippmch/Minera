// Round LM-C230: a table of one's own (cross-table.ts) over time, where its rows or its columns are periods: what the
// view (CrossChart.tsx) and the report (crossPicture) draw.

import { ALL_LINE, foldedRuns, OTHER_LINE, readsShort, type Cell, type CrossTable, type Figure } from "./cross-table";
import { OBJECT_TYPE_COLORS } from "./object-type-colors";
import { axisName, brokenLine, OTHER_TIMES_COLOR } from "./period-chart";

/** Lines of a chart with a colour of their own. */
export const MOST_SERIES = 6;
export interface ChartSeries { name: string; color: string; /** The place of its row (column) in the table. */ line: number; points: (Cell | null)[]; }
export interface CrossChart {
  /** Figures that add up are drawn on top of each other, others as lines. */
  stacked: boolean;
  periods: { name: string; line: number; /** Drawn paler: see readsShort. */ short: boolean; /** Round LM-C260: so many periods in a row without anything, drawn as one; `line` is the first of them. */ empty?: number }[];
  series: ChartSeries[];
  /** From nothing (or below it) up to the highest. */
  low: number; top: number;
  /** Series not drawn. */
  left: number;
  /** The first and last period of the time nearly everything lies in, where the others are few and take most of the room; `whole`: these are drawn all the same. */
  main?: { from: string; to: string; whole: boolean };
}

/** So much of what is counted lies in the periods that are drawn, which are at most this part of all of them, of so many at least. */
const NEARLY_ALL = 0.95, SHORT_PART = 0.25, FEWEST_COUNTED = 200, FEWEST_PERIODS = 12, FEWEST_DRAWN = 3;
/**
 * Round LM-C260: the periods nearly everything lies in, from one up to another (left out), where these are few of them. Of the 27 months in
 * which a system's tickets were opened the last three hold 97%, the others up to 40 each: a flat line, and the work at the right edge.
 */
export function mainPeriods(counts: readonly number[]): [from: number, to: number] | null {
  const total = counts.reduce((sum, count) => sum + count, 0), all = counts.length, most = Math.floor(SHORT_PART * all);
  if (all < FEWEST_PERIODS || total < FEWEST_COUNTED) return null;
  let best: [number, number] | null = null;
  for (let from = 0, to = 0, held = 0; from < all; held -= counts[from++]) {
    while (to < all && held < NEARLY_ALL * total) held += counts[to++];
    if (held < NEARLY_ALL * total) break;
    if (!best || to - from < best[1] - best[0]) best = [from, to];
  }
  if (!best || best[1] - best[0] > most) return null;
  // Up to the last period, or from the first, where that is not far; and never one bar alone.
  if (all - best[0] <= most) best = [best[0], all]; else if (best[1] <= most) best = [0, best[1]];
  const from = Math.max(0, Math.min(best[0], best[1] - FEWEST_DRAWN));
  return [from, Math.max(best[1], Math.min(all, from + FEWEST_DRAWN))];
}

/** The next round figure for the top of the chart; times are said in days and hours, where none is rounder. */
function roundTop(value: number, { kind }: Figure): number {
  if (kind === "time") return value;
  const power = 10 ** Math.floor(Math.log10(value)), top = [1, 1.5, 2, 3, 4, 5, 6, 8, 10].map((step) => step * power).find((step) => step >= value * (1 - 1e-9)) ?? value;
  return kind === "share" ? Math.min(1, top) : kind === "count" ? Math.max(2, Math.ceil(top)) : top;
}

/** The table over time, where its rows or its columns are periods; null where neither is. `whole`: with the periods that hold next to nothing (mainPeriods). */
export function crossChart(cross: CrossTable, whole = false): CrossChart | null {
  const { rows, columns, cells, inOrder, overlap, figure } = cross;
  if (!inOrder[0] && !inOrder[1]) return null;
  const down = inOrder[0], along = down ? rows : columns, beside = down ? columns : rows, cell = (period: number, line: number) => down ? cells[period][line] : cells[line][period];
  const named = along.map(({ name, id }, line) => ({ name, line, id })).filter(({ id }) => id !== OTHER_LINE && id !== ALL_LINE);
  if (named.length < 2) return null;
  const held = ({ line }: { line: number }) => (down ? cells[line][columns.length - 1] : cells[rows.length - 1][line]).cases, main = cross.open ? null : mainPeriods(named.map(held));
  const periods = foldedRuns(main && !whole ? named.slice(...main) : named, (line) => held(line) === 0).map((own): { name: string; line: number; empty?: number } => own.length > 1 ? { name: `${own[0].name} to ${own[own.length - 1].name}`, line: own[0].line, empty: own.length } : own[0]);
  const own = beside.map((line, at) => ({ line, at })).filter(({ line }) => line.id !== ALL_LINE), total = beside.length - 1;
  const cases = ({ at }: { at: number }) => down ? cells[cells.length - 1][at].cases : cells[at][columns.length - 1].cases;
  const most = own.length > MOST_SERIES ? new Set([...own].filter(({ line }) => line.id !== OTHER_LINE).sort((a, b) => cases(b) - cases(a) || a.at - b.at).slice(0, MOST_SERIES).map(({ at }) => at)) : null;
  const drawn = most ? own.filter(({ at }) => most.has(at)) : own;
  const adds = (figure.how === "cases" || figure.how === "total" || figure.how === (down ? "ofRow" : "ofColumn")) && !overlap[down ? 1 : 0];
  const points = (at: number) => periods.map(({ line }) => { const found = cell(line, at); return Number.isNaN(found.value) ? null : found; });
  const series: ChartSeries[] = drawn.map(({ line, at }, place) => ({ name: line.name, line: at, color: line.id === OTHER_LINE ? OTHER_TIMES_COLOR : OBJECT_TYPE_COLORS[place], points: points(at) }));
  if (!series.length) series.push({ name: along === rows ? beside[total].name : "All", line: total, color: OBJECT_TYPE_COLORS[0], points: points(total) });
  const stacked = adds && !series.some((item) => item.points.some((point) => point && point.value < 0));
  // What is not drawn still belongs on top of a pile of all the cases.
  if (stacked && most) {
    const rest = periods.map(({ line }, at): Cell | null => { const all = cell(line, total), value = all.value - series.reduce((sum, item) => sum + (item.points[at]?.value ?? 0), 0); return value > 1e-9 ? { ...all, value, cases: all.cases - series.reduce((sum, item) => sum + (item.points[at]?.cases ?? 0), 0) } : null; });
    if (rest.some(Boolean)) series.push({ name: own.length - series.length === 1 ? own.find(({ at }) => !most.has(at))!.line.name : `The other ${own.length - series.length}`, line: -1, color: OTHER_TIMES_COLOR, points: rest });
  }
  const heights = stacked ? periods.map((_, at) => series.reduce((sum, item) => sum + (item.points[at]?.value ?? 0), 0)) : series.flatMap((item) => item.points.flatMap((point) => point ? [point.value] : []));
  return { stacked, periods: periods.map(({ name, line, empty }) => empty ? { name, line, short: false, empty } : { name, line, short: readsShort(cross, down ? 0 : 1, line) }), series, low: Math.min(0, ...heights), top: roundTop(Math.max(...heights, 0) || 1, figure), left: stacked ? 0 : own.length - drawn.length, ...(main ? { main: { from: named[main[0]].name, to: named[main[1] - 1].name, whole } } : {}) };
}

/** What stands under a period: its name, or a sign that some are left out there. */
export const periodMark = ({ name, empty }: CrossChart["periods"][number], index: number): string => empty ? "…" : axisName(name, index);

export interface ChartBox { left: number; right: number; top: number; floor: number; }
export interface ChartMarks {
  /** Of figures that add up: the pieces of each period's pile. */
  bars: { period: number; series: number; x: number; y: number; width: number; height: number }[];
  /** Of the others: a line and its dots a series. */
  lines: { series: number; path: string; dots: { period: number; x: number; y: number; few: boolean }[] }[];
  /** Figures beside the chart, at their height. */
  ticks: { value: number; y: number }[];
  zero: number;
  middle: (period: number) => number;
  /** The periods named under the chart. */
  named: number[];
  /** Round LM-C260: where periods without anything are drawn as one. */
  gaps: { period: number; x: number; width: number }[];
}

/** The chart in a box, with at most `labels` periods named (`few`: a figure of a few cases). */
export function chartMarks({ stacked, periods, series, low, top }: CrossChart, box: ChartBox, labels: number, few: (cell: Cell) => boolean): ChartMarks {
  const step = (box.right - box.left) / periods.length, gap = Math.min(step * 0.25, 12), y = (value: number) => box.floor - (value - low) / (top - low) * (box.floor - box.top), middle = (period: number) => box.left + (period + 0.5) * step;
  // "Week of 27 Sep 2010" takes the room of two others.
  const every = Math.max(1, Math.ceil(periods.length / (periods[0].name.startsWith("Week of ") ? Math.floor(labels * 0.65) : labels))), heights = new Array<number>(periods.length).fill(box.floor), bars: ChartMarks["bars"] = [];
  if (stacked) series.forEach(({ points }, own) => points.forEach((cell, period) => {
    if (!cell || !(cell.value > 0)) return;
    const height = box.floor - y(cell.value);
    heights[period] -= height;
    bars.push({ period, series: own, x: box.left + period * step + gap / 2, width: step - gap, y: heights[period], height });
  }));
  return {
    bars, middle, zero: y(0), gaps: periods.flatMap(({ empty }, period) => empty ? [{ period, x: box.left + period * step, width: step }] : []), named: periods.map((_, period) => period).filter((period) => period % every === 0),
    lines: stacked ? [] : series.map(({ points }, own) => ({ series: own, path: brokenLine(points.map((cell, period) => cell && [middle(period), y(cell.value)])), dots: points.flatMap((cell, period) => cell ? [{ period, x: middle(period), y: y(cell.value), few: few(cell) }] : []) })),
    ticks: [top, top / 2, 0, ...(low < 0 ? [low] : [])].map((value) => ({ value, y: y(value) })),
  };
}

/** In words, what a chart leaves out. */
export const mainText = ({ from, to, whole }: NonNullable<CrossChart["main"]>, steps: boolean): string => `Nearly all ${steps ? "steps" : "cases"} fall between ${from} and ${to}${whole ? "" : "; only that time is drawn"}.`;
