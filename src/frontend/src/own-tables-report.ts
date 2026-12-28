// Round LM-C230: the tables of one's own (own-tables.ts) as a section of the report.

import type { TableAnswer } from "./components/useTables";
import { crossChart, mainText } from "./cross-chart";
import { crossBars } from "./cross-bars";
import { changeText } from "./cross-change";
import { drawnBars, drawnFigures } from "./cross-nest";
import { cellText, countsCases, fewIn, figureAt, isAll, rowsHead, showsAll, tableNotes, tableTitle, type CrossTable } from "./cross-table";
import { REPORT_SECTIONS, type ReportBlock, type ReportSection } from "./report";
import { barsPicture, crossPicture } from "./report-pictures";

/** Periods listed on a page, and on a slide, at most: the latest; the chart shows all of them. */
const PERIODS = 36;
export const SLIDE_PERIODS = 12;

/** Rows on a page at most where they stand within others, for each of the periods; columns beside them. */
const WITHIN = 1.5, ACROSS = 6;

/** Figures drawn over time on a page, a picture each. */
const DRAWN = 3;

function pictures(cross: CrossTable, title: string, duration: (seconds: number) => string): ReportBlock[] {
  const charts = drawnFigures(cross).slice(0, DRAWN).flatMap(({ figure, cross: drawn }) => { const chart = crossChart(drawn); return chart ? [{ kind: "picture" as const, ...crossPicture(chart, figure, cross.figures ? figure.label : title, duration, Boolean(cross.figures)) }] : []; });
  const bars = charts.length ? null : crossBars(drawnBars(cross).cross, duration);
  return bars ? [{ kind: "picture", ...barsPicture(bars, title, duration) }] : charts;
}

/** Before the name of a row within another. */
const INDENT = "\u2003";
function tableBlocks(cross: CrossTable, duration: (seconds: number) => string, periods: number): ReportBlock[] {
  const { figure, figures = [figure], rows, cells, inOrder, names, steps, nest, change } = cross, title = tableTitle(cross), beside = [...cross.columns.keys()].filter((column) => showsAll(cross, 1) || !isAll(cross.columns[column]));
  // Of many periods across the latest: more do not fit beside rows within rows.
  const wide = nest && inOrder[1] && beside.filter((column) => !isAll(cross.columns[column])).length > ACROSS, columns = wide ? beside.filter((column) => isAll(cross.columns[column]) || column >= cross.columns.length - 1 - ACROSS) : beside;
  const places = [...rows.keys()].filter((row) => showsAll(cross, 0) || !isAll(rows[row])), own = places.filter((row) => !isAll(rows[row]) && rows[row].inside === undefined), under = (row: number) => places.filter((other) => rows[other].inside === row);
  // The latest periods, each with the rows within it.
  let first = 0;
  if (inOrder[0] || nest) { let room = nest ? Math.round(periods * WITHIN) : periods; const order = inOrder[0] ? [...own].reverse() : own; first = order.length; for (const [at, row] of order.entries()) { room -= 1 + (nest ? under(row).length : 0); if (room < 0 && at) { first = at; break; } } }
  const cut = first > 0 && first < own.length, kept = !cut ? own : inOrder[0] ? own.slice(-first) : own.slice(0, first), shown = [...kept.flatMap((row) => nest ? [row, ...under(row)] : [row]), ...places.filter((row) => isAll(rows[row]))];
  const single = names[1] === null, counts = single && !figures.some(countsCases), few = shown.some((row) => columns.some((column) => fewIn(figureAt(cross, column), cells[row][column])));
  const main = drawnFigures(cross).slice(0, 1).map(({ cross: drawn }) => crossChart(drawn)?.main)[0];
  const notes = [...(main ? [mainText(main, Boolean(steps))] : []), ...tableNotes(cross).map((note) => note.replace(/^The small figures are/, "After the comma is")), ...(few ? [`In brackets: of fewer than five ${steps ? "steps" : "cases"}.`] : []), ...(cut ? [`The ${inOrder[0] ? "latest" : "first"} ${kept.length} of ${own.length} rows${nest ? " and what is within them" : ""}; “Figures for Excel” holds all of them.`] : []), ...(wide ? [`The latest ${ACROSS} of ${cross.columns.length - 1} columns; “Figures for Excel” holds all of them.`] : [])];
  return [
    { kind: "subheading", text: title }, ...pictures(cross, title, duration),
    { kind: "table", columns: [{ header: rowsHead(cross) }, ...columns.map((column) => ({ header: single ? figureAt(cross, column).label : cross.columns[column].name, right: true })), ...(counts ? [{ header: steps ? "Steps" : "Cases", right: true }] : [])],
      rows: shown.map((row) => [`${rows[row].inside === undefined ? "" : INDENT}${rows[row].name}`, ...columns.map((column) => { const cell = cells[row][column], of = figureAt(cross, column), text = cellText(of, cell, duration), since = change ? changeText(of, change.cells[row][column]) : ""; return fewIn(of, cell) ? `(${text})` : since ? `${text}, ${since}` : text; }), ...(counts ? [cells[row][0].cases.toLocaleString("en-US")] : [])]) },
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
