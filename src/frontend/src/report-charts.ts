// Round LM-C245: what a picture of the report shows, as figures. The bars and lines of a presentation or a document were
// pictures: a colour, a font or one wrong name in them could not be changed there. Each picture that is a chart says its
// names, figures and colours here beside its drawing (report-pictures.ts), and PowerPoint and Word draw it themselves
// (office-chart.ts), with the figures behind it in a sheet of its own.

import { oneLine } from "./display-label";

/** What the figures of a chart are; "hours": time added up, in seconds as "time" is. */
export type ChartKind = "count" | "share" | "time" | "amount" | "number" | "hours";

export interface ChartSeries {
  name: string;
  /** As the axis reads them (a share from 0 to 1, a time in the chart's unit); null where there is none. */
  values: readonly (number | null)[];
  color: string;
  as: "bar" | "line" | "area";
  /** Round LM-C246: no figures, but a dashed line down from its one point: since when something changed. */
  upright?: boolean;
  /** Points in a colour of their own, by place. */
  colors?: readonly (string | null)[];
  /** Points drawn paler: of a few cases, or of a time that is not over. */
  pale?: readonly boolean[];
  /** Round LM-C353: what is written at each bar instead of its figure on the axis: "20 minutes" on an axis of days, "under 1%". */
  said?: readonly string[];
}

export interface ReportChart {
  /** Said above it, where a picture holds several. */
  title?: string;
  /** What the names are of ("Duration", "Period"): the head of their column. */
  head: string;
  names: readonly string[];
  series: readonly ChartSeries[];
  /** Bars lie, a name a line, instead of standing. */
  lying?: boolean;
  /** Bars on top of each other: as they are, or as shares of the whole. */
  piled?: "sum" | "share";
  kind: ChartKind;
  /** How Excel writes the figures beside the axis, and at the bars. */
  axis: string;
  label: string;
  /** Each bar has its figure at its end, and no axis is needed. */
  labels?: boolean;
  /** Round LM-C353: its words so many times as large as those of other charts: one alone on a slide that is shown. */
  letters?: number;
  /** Where the axis ends, if not where the program finds it round. */
  most?: number;
  /** Its part of the picture: from the left and the top, as shares of it. Whole pictures have none. */
  place?: { x: number; y: number; width: number; height: number };
  /** Of charts beside each other: the share of its width the names take, 0 where the first one has them. */
  forNames?: number;
}

/** Words for a duration, which know how long a working day is where only working hours count. */
export type DurationWords = ((seconds: number) => string) & { dayHours?: number };

const DAY = 86_400, UNITS: readonly (readonly [size: number, one: string])[] = [[365.25 * DAY, "year"], [DAY, "day"], [3600, "hour"], [60, "minute"], [1, "second"], [0.001, "ms"]];

/** How figures up to `most` are written, and by what they are divided for it. */
export function chartScale(kind: ChartKind, most: number, dayHours?: number): { by: number; axis: string; label: string } {
  switch (kind) {
    case "count": return { by: 1, axis: "#,##0", label: "#,##0" };
    case "share": return { by: 1, axis: "0%", label: "0%" };
    case "amount": return { by: 1, axis: "#,##0.##", label: most >= 100 ? "#,##0" : "#,##0.00" };
    case "number": return { by: 1, axis: "#,##0.##", label: "#,##0.0" };
    case "hours": return { by: 3600, axis: `#,##0.##" h"`, label: most >= 360_000 ? `#,##0" h"` : `#,##0.0" h"` };
    case "time": {
      const day = dayHours ? dayHours * 3600 : DAY, units = dayHours ? UNITS.slice(1).map(([size, one]) => [size === DAY ? day : size, one] as const) : UNITS, word = dayHours ? "working " : "";
      const [size, one] = units.find(([own]) => most >= own * 1.95) ?? units[units.length - 1], unit = `${size >= 3600 ? word : ""}${one}`, high = most / size;
      const said = (digits: string) => one === "ms" ? `${digits}" ms"` : `[=1]0" ${unit}";${digits}" ${unit}s"`;
      return { by: size, axis: said(high >= 1000 ? "#,##0" : "General"), label: said(high >= 20 ? "#,##0" : "0.0") };
    }
  }
}

/** Figures to four places, as many as anyone reads. */
const round = (value: number) => Number(value.toPrecision(6));

const WEEK_OF = /^week of /i;

/** A chart of figures as they are kept (times in seconds): in the unit that fits its highest. */
export function reportChart(chart: Omit<ReportChart, "axis" | "label" | "series" | "names"> & { names: readonly string[]; series: readonly ChartSeries[] }, dayHours?: number): ReportChart {
  const each = chart.series.flatMap(({ values }) => values.map((value) => Math.abs(value ?? 0))), piles = chart.piled === "sum" ? chart.names.map((_, at) => chart.series.reduce((sum, own) => sum + (own.as === "bar" ? own.values[at] ?? 0 : 0), 0)) : [];
  const { by, axis, label } = chartScale(chart.kind, [...each, ...piles].reduce((most, value) => Math.max(most, value), 0), dayHours);
  // Weeks go by their first day, which leaves room to name more of them: "week of 6 Jan 2025" is said once, over the figures.
  const weeks = chart.names.length > 1 && chart.names.every((name) => WEEK_OF.test(name));
  return {
    ...chart, ...(weeks ? { head: "Week of" } : {}), axis: chart.piled === "share" ? "0%" : axis, label, names: chart.names.map((name) => oneLine(weeks ? name.replace(WEEK_OF, "") : name)), ...(chart.most === undefined ? {} : { most: chart.most / by }),
    series: chart.series.map((own) => ({ ...own, name: oneLine(own.name), values: own.values.map((value) => value === null || !Number.isFinite(value) ? null : round(value / by)) })),
  };
}
