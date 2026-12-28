// Round LM-C68: how long cases take by the month they started in, drawn over
// time: a bar a period, made up of the times between steps, the typical
// duration as a line over them. The Compare view (PeriodChart.tsx) and the
// report (periodsPicture) draw the same bars.

import { OBJECT_TYPE_COLORS } from "./object-type-colors";
import type { GroupOverview, OverviewRow } from "./group-overview";
import type { EndBoard } from "./how-they-end";

/** Times with a colour of their own; the others are drawn as one. */
export const CHART_TIMES = 6;
export const OTHER_TIMES_COLOR = "#a8a297";
export const timeColor = (time: number) => time < CHART_TIMES ? OBJECT_TYPE_COLORS[time] : OTHER_TIMES_COLOR;

/** Seconds an average case of a row spends at the times without a colour of their own. */
export function otherTimes(row: OverviewRow): number {
  let sum = 0;
  for (let index = CHART_TIMES; index < row.perCase.length; index++) sum += row.perCase[index];
  return sum;
}

export interface PeriodBar {
  x: number;
  width: number;
  /** From the floor up; `time` is the place among the overview's times, CHART_TIMES for the others. */
  parts: { time: number; y: number; height: number }[];
  /** Where the typical duration is drawn (null without one). */
  median: number | null;
  /** The share that keeps each target, 0 to 1 (null while none of its cases has finished). */
  kept: readonly (number | null)[];
}

export interface PeriodChart {
  bars: PeriodBar[];
  /** The duration (seconds) at the top. */
  top: number;
  /** The rows with a label under them. */
  marks: number[];
}

/** The bars of an overview of periods in a box from (left, top) to (right, floor); at most `labels` of them named. */
export function periodChart(overview: GroupOverview, box: { left: number; right: number; top: number; floor: number }, labels: number): PeriodChart {
  const { rows } = overview, step = (box.right - box.left) / Math.max(1, rows.length), gap = Math.min(step * 0.25, 12);
  const top = Math.max(0, ...rows.flatMap((row) => [row.mean, row.median]).filter((value) => !Number.isNaN(value))) || 1;
  const high = (seconds: number) => (seconds / top) * (box.floor - box.top);
  const bars = rows.map((row, index): PeriodBar => {
    const parts: PeriodBar["parts"] = [];
    let y = box.floor;
    const add = (time: number, seconds: number) => { if (seconds > 0) { const height = high(seconds); y -= height; parts.push({ time, y, height }); } };
    for (let time = 0; time < Math.min(CHART_TIMES, row.perCase.length); time++) add(time, row.perCase[time]);
    add(CHART_TIMES, otherTimes(row));
    return { x: box.left + index * step + gap / 2, width: step - gap, parts, median: Number.isNaN(row.median) ? null : box.floor - high(row.median), kept: row.targets.map(({ met, missed }) => met + missed ? met / (met + missed) : null) };
  });
  const every = Math.max(1, Math.ceil(rows.length / labels));
  return { bars, top, marks: rows.map((_, index) => index).filter((index) => index % every === 0) };
}

/** Round LM-C123: an end's colour; those that end elsewhere, and what goes past the colours, share the last one. */
export const endColor = (ends: EndBoard["ends"], place: number) => ends[place].step === null ? OTHER_TIMES_COLOR : timeColor(place);

/** What stands under a bar. Round LM-C149: "Week of 13 Oct", then "27 Oct": thirteen weeks each named in full ran into each other and out of the picture. */
export const axisName = (name: string, index: number): string => index ? name.replace(/^Week of /, "") : name;

/** How the cases started in each period ended, as shares of those that are over: a full bar a period. A period without any has no bar. */
export function endBars({ periods }: EndBoard, box: { left: number; right: number; top: number; floor: number }, labels: number): { bars: { x: number; width: number; parts: { end: number; y: number; height: number }[] }[]; marks: number[] } {
  const step = (box.right - box.left) / Math.max(1, periods.length), gap = Math.min(step * 0.25, 12), every = Math.max(1, Math.ceil(periods.length / labels));
  return {
    bars: periods.map(({ over, cases }, index) => {
      let y = box.floor;
      return { x: box.left + index * step + gap / 2, width: step - gap, parts: cases.flatMap((own, end) => { if (!own) return []; const height = own / over * (box.floor - box.top); y -= height; return [{ end, y, height }]; }) };
    }),
    marks: periods.map((_, index) => index).filter((index) => index % every === 0),
  };
}

/** A line through the points there are, broken where one is missing. */
export function brokenLine(points: readonly (readonly [number, number] | null)[]): string {
  let drawn = false;
  return points.map((point) => {
    if (!point) { drawn = false; return ""; }
    const move = `${drawn ? "L" : "M"}${point[0].toFixed(1)},${point[1].toFixed(1)}`;
    drawn = true;
    return move;
  }).filter(Boolean).join(" ");
}
