// Round LM-C230: the tables of one's own (own-tables.ts) as a section of the report.

import type { TableAnswer } from "./components/useTables";
import { crossChart } from "./cross-chart";
import { ALL_LINE, cellText, fewIn, rowsHead, tableNotes, tableTitle, type CrossTable } from "./cross-table";
import { REPORT_SECTIONS, type ReportBlock, type ReportSection } from "./report";
import { crossPicture } from "./report-pictures";

/** Periods listed on a page, and on a slide, at most: the latest; the chart shows all of them. */
const PERIODS = 36;
export const SLIDE_PERIODS = 10;

function tableBlocks(cross: CrossTable, duration: (seconds: number) => string, periods: number): ReportBlock[] {
  const { figure, rows, columns, cells, inOrder, names } = cross, chart = crossChart(cross), title = tableTitle(cross);
  const places = [...rows.keys()], own = places.filter((row) => rows[row].id !== ALL_LINE), cut = inOrder[0] && own.length > periods, shown = cut ? [...own.slice(-periods), rows.length - 1] : places;
  const single = names[1] === null, counts = single && figure.how !== "cases" && figure.how !== "ofRow" && figure.how !== "ofColumn", few = shown.some((row) => cells[row].some((cell) => fewIn(figure, cell)));
  const notes = [...tableNotes(cross), ...(few ? ["In brackets: of fewer than five cases."] : []), ...(cut ? [`The latest ${periods} of ${own.length} rows; “Figures for Excel” holds all of them.`] : [])];
  return [
    { kind: "subheading", text: title },
    ...(chart ? [{ kind: "picture" as const, ...crossPicture(chart, figure, title, duration) }] : []),
    { kind: "table", columns: [{ header: rowsHead(cross) }, ...columns.map((line) => ({ header: single ? figure.label : line.name, right: true })), ...(counts ? [{ header: "Cases", right: true }] : [])],
      rows: shown.map((row) => [rows[row].name, ...cells[row].map((cell) => { const text = cellText(figure, cell, duration); return fewIn(figure, cell) ? `(${text})` : text; }), ...(counts ? [cells[row][0].cases.toLocaleString("en-US")] : [])]) },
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
