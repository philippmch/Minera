// Round LM-C230: a table of one's own (cross-table.ts) over time, where its rows or its columns are periods: what the
// view (CrossChart.tsx) and the report (crossPicture) draw.

import { ALL_LINE, OTHER_LINE, readsShort, type Cell, type CrossTable, type Figure } from "./cross-table";
import { OBJECT_TYPE_COLORS } from "./object-type-colors";
import { brokenLine, OTHER_TIMES_COLOR } from "./period-chart";

/** Lines of a chart with a colour of their own. */
export const MOST_SERIES = 6;
export interface ChartSeries { name: string; color: string; /** The place of its row (column) in the table. */ line: number; points: (Cell | null)[]; }
export interface CrossChart {
  /** Figures that add up are drawn on top of each other, others as lines. */
  stacked: boolean;
  periods: { name: string; line: number; /** Drawn paler: see readsShort. */ short: boolean }[];
  series: ChartSeries[];
  /** From nothing (or below it) up to the highest. */
  low: number; top: number;
  /** Series not drawn. */
  left: number;
}

/** The next round figure for the top of the chart; times are said in days and hours, where none is rounder. */
function roundTop(value: number, { kind }: Figure): number {
  if (kind === "time") return value;
  const power = 10 ** Math.floor(Math.log10(value)), top = [1, 1.5, 2, 3, 4, 5, 6, 8, 10].map((step) => step * power).find((step) => step >= value * (1 - 1e-9)) ?? value;
  return kind === "share" ? Math.min(1, top) : kind === "count" ? Math.max(2, Math.ceil(top)) : top;
}

/** The table over time, where its rows or its columns are periods; null where neither is. */
export function crossChart(cross: CrossTable): CrossChart | null {
  const { rows, columns, cells, inOrder, overlap, figure } = cross;
  if (!inOrder[0] && !inOrder[1]) return null;
  const down = inOrder[0], along = down ? rows : columns, beside = down ? columns : rows, cell = (period: number, line: number) => down ? cells[period][line] : cells[line][period];
  const periods = along.map(({ name, id }, line) => ({ name, line, id })).filter(({ id }) => id !== OTHER_LINE && id !== ALL_LINE);
  if (periods.length < 2) return null;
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
    if (rest.some(Boolean)) series.push({ name: `The other ${own.length - series.length}`, line: -1, color: OTHER_TIMES_COLOR, points: rest });
  }
  const heights = stacked ? periods.map((_, at) => series.reduce((sum, item) => sum + (item.points[at]?.value ?? 0), 0)) : series.flatMap((item) => item.points.flatMap((point) => point ? [point.value] : []));
  return { stacked, periods: periods.map(({ name, line }) => ({ name, line, short: readsShort(cross, down ? 0 : 1, line) })), series, low: Math.min(0, ...heights), top: roundTop(Math.max(...heights, 0) || 1, figure), left: stacked ? 0 : own.length - drawn.length };
}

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
    bars, middle, zero: y(0), named: periods.map((_, period) => period).filter((period) => period % every === 0),
    lines: stacked ? [] : series.map(({ points }, own) => ({ series: own, path: brokenLine(points.map((cell, period) => cell && [middle(period), y(cell.value)])), dots: points.flatMap((cell, period) => cell ? [{ period, x: middle(period), y: y(cell.value), few: few(cell) }] : []) })),
    ticks: [top, top / 2, 0, ...(low < 0 ? [low] : [])].map((value) => ({ value, y: y(value) })),
  };
}
