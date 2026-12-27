// Round LM-C230: the tables of one's own (own-tables.ts) as a section of the report.

import type { TableAnswer } from "./components/useTables";
import { crossChart } from "./cross-chart";
import { crossBars } from "./cross-bars";
import { cellText, fewIn, figureAt, isAll, oneFigure, rowsHead, showsAll, tableNotes, tableTitle, type CrossTable } from "./cross-table";
import { REPORT_SECTIONS, type ReportBlock, type ReportSection } from "./report";
import { barsPicture, crossPicture } from "./report-pictures";

/** Periods listed on a page, and on a slide, at most: the latest; the chart shows all of them. */
const PERIODS = 36;
export const SLIDE_PERIODS = 12;

/** Figures drawn over time on a page, a picture each. */
const DRAWN = 3;

function pictures(cross: CrossTable, title: string, duration: (seconds: number) => string): ReportBlock[] {
  const charts = (cross.figures ?? [cross.figure]).slice(0, DRAWN).flatMap((figure, column) => { const chart = crossChart(oneFigure(cross, column)); return chart ? [{ kind: "picture" as const, ...crossPicture(chart, figure, cross.figures ? figure.label : title, duration, Boolean(cross.figures)) }] : []; });
  const bars = charts.length ? null : crossBars(cross, duration);
  return bars ? [{ kind: "picture", ...barsPicture(bars, title, duration) }] : charts;
}

function tableBlocks(cross: CrossTable, duration: (seconds: number) => string, periods: number): ReportBlock[] {
  const { figure, figures = [figure], rows, cells, inOrder, names, steps } = cross, title = tableTitle(cross), columns = showsAll(cross, 1) ? cross.columns : cross.columns.slice(0, -1);
  const places = [...rows.keys()].filter((row) => showsAll(cross, 0) || !isAll(rows[row])), own = places.filter((row) => !isAll(rows[row])), cut = inOrder[0] && own.length > periods, shown = cut ? [...own.slice(-periods), ...places.filter((row) => isAll(rows[row]))] : places;
  const single = names[1] === null, counts = single && !figures.some(({ how }) => how === "cases" || how === "ofRow" || how === "ofColumn"), few = shown.some((row) => columns.some((_, column) => fewIn(figureAt(cross, column), cells[row][column])));
  const notes = [...tableNotes(cross), ...(few ? [`In brackets: of fewer than five ${steps ? "steps" : "cases"}.`] : []), ...(cut ? [`The latest ${periods} of ${own.length} rows; “Figures for Excel” holds all of them.`] : [])];
  return [
    { kind: "subheading", text: title }, ...pictures(cross, title, duration),
    { kind: "table", columns: [{ header: rowsHead(cross) }, ...columns.map((line, column) => ({ header: single ? figureAt(cross, column).label : line.name, right: true })), ...(counts ? [{ header: steps ? "Steps" : "Cases", right: true }] : [])],
      rows: shown.map((row) => [rows[row].name, ...columns.map((_, column) => { const cell = cells[row][column], of = figureAt(cross, column), text = cellText(of, cell, duration); return fewIn(of, cell) ? `(${text})` : text; }), ...(counts ? [cells[row][0].cases.toLocaleString("en-US")] : [])]) },
    ...(notes.length ? [{ kind: "text" as const, small: true, text: [notes.join(" ")] }] : []),
  ];
}

/** The section of the report with the tables kept, or none where these cases have nothing for any of them. */
export function ownTablesSection(answers: readonly TableAnswer[], duration: (seconds: number) => string, periods = PERIODS): ReportSection | null {
  const blocks = answers.flatMap((answer) => answer.cross ? tableBlocks(answer.cross, duration, periods) : []);
  return blocks.length ? { id: "tables", title: REPORT_SECTIONS.find(({ id }) => id === "tables")!.title, blocks } : null;
}

/** The report's sections with that of the tables where it belongs. */
export function withOwnTables(sections: readonly ReportSection[], own: ReportSection | null): ReportSection[] {
  if (!own) return [...sections];
  const place = (id: string) => REPORT_SECTIONS.findIndex((section) => section.id === id), before = sections.findIndex(({ id }) => place(id) > place("tables"));
  return before < 0 ? [...sections, own] : [...sections.slice(0, before), own, ...sections.slice(before)];
}
