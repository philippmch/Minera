// Round LM-C231: a table of one's own (cross-table.ts) whose rows are no periods, as bars: a row a line, with the parts of
// each on top of each other where the figures add up, dots beside each other where they do not, and a field for each of
// several figures. The view (CrossBars.tsx) and the report (barsPicture) draw it. Over time it is cross-chart.ts.

import { MOST_SERIES } from "./cross-chart";
import { cellText, fewIn, figureAt, isAll, OTHER_LINE, type Cell, type CrossTable, type Figure } from "./cross-table";
import { OBJECT_TYPE_COLORS } from "./object-type-colors";
import { OTHER_TIMES_COLOR } from "./period-chart";

/** Rows drawn at most (all the hours of a day): of more, the fifteen with the most. */
const ALL_BARS = 24;
export const MOST_BARS = 15;
export interface BarMark { /** Its place among the rows drawn. */ row: number; /** The column of the table, -1 for what is left of a row. */ column: number; color: string; from: number; to: number; cell: Cell; few: boolean; }
export interface BarField {
  figure: Figure;
  /** Bars from nothing, or dots at a value. */
  dots: boolean;
  low: number; top: number;
  marks: BarMark[];
  /** The figure of each row, in words, beside its bar. */
  words: (string | null)[];
}
export interface CrossBars { rows: { name: string; line: number }[]; fields: BarField[]; series: { name: string; color: string }[]; /** Rows not drawn. */ left: number; }

/** The table as bars; null where its rows are periods, or there is nothing to set beside each other. */
export function crossBars(cross: CrossTable, duration: (seconds: number) => string): CrossBars | null {
  const { rows, columns, cells, inOrder, overlap, figures, left } = cross;
  if (inOrder[0] || inOrder[1]) return null;
  const listed = rows.map(({ name, id }, line) => ({ name, line, id })).filter((line) => !isAll(line)), named = listed.filter(({ id }) => id !== OTHER_LINE);
  if (named.length < 2) return null;
  const drawn = listed.length <= ALL_BARS ? listed : [...named].sort((a, b) => cells[b.line][columns.length - 1].cases - cells[a.line][columns.length - 1].cases || a.line - b.line).slice(0, MOST_BARS).sort((a, b) => a.line - b.line);
  const own = figures ? [] : columns.map((line, column) => ({ line, column })).filter(({ line }) => !isAll(line)), last = columns.length - 1, bottom = rows.length - 1;
  const most = own.length > MOST_SERIES ? new Set([...own].filter(({ line }) => line.id !== OTHER_LINE).sort((a, b) => cells[bottom][b.column].cases - cells[bottom][a.column].cases || a.column - b.column).slice(0, MOST_SERIES).map(({ column }) => column)) : null;
  const shown = most ? own.filter(({ column }) => most.has(column)) : own, colorOf = (id: string, place: number) => id === OTHER_LINE ? OTHER_TIMES_COLOR : OBJECT_TYPE_COLORS[place];
  const field = (column: number): BarField => {
    const figure = figureAt(cross, column), values = drawn.map(({ line }) => cells[line][column]);
    const mark = (cell: Cell, row: number, from: number, to: number, at: number, color: string): BarMark => ({ row, column: at, color, from, to, cell, few: fewIn(figure, cell) });
    const adds = (figure.how === "cases" || figure.how === "total" || figure.how === "ofRow") && !overlap[1] && drawn.every(({ line }) => own.every(({ column: at }) => !(cells[line][at].value < 0)));
    const dots = shown.length > 0 && !adds;
    const marks = drawn.flatMap(({ line }, row): BarMark[] => {
      if (!shown.length) return Number.isNaN(values[row].value) ? [] : [mark(values[row], row, 0, values[row].value, column, OBJECT_TYPE_COLORS[0])];
      let sum = 0;
      const parts = shown.flatMap(({ line: { id }, column: at }, place): BarMark[] => { const cell = cells[line][at]; if (Number.isNaN(cell.value) || adds && !cell.value) return []; const from = adds ? sum : cell.value; if (adds) sum += cell.value; return [mark(cell, row, from, adds ? sum : cell.value, at, colorOf(id, place))]; });
      const all = values[row].value;
      return adds && all - sum > 1e-9 * Math.abs(all) ? [...parts, mark({ ...values[row], value: all - sum }, row, sum, all, -1, OTHER_TIMES_COLOR)] : parts;
    });
    const ends = marks.flatMap(({ from, to }) => [from, to]);
    return { figure, dots, low: Math.min(0, ...ends), top: Math.max(0, ...ends) || 1, marks, words: values.map((cell) => dots || figure.how === "ofRow" ? null : cellText(figure, cell, duration)) };
  };
  const fields = figures ? figures.map((_, column) => field(column)) : [field(last)], rest = fields.some(({ marks }) => marks.some(({ column }) => column < 0));
  return {
    rows: drawn.map(({ name, line }) => ({ name, line })), fields, left: listed.length - drawn.length + left[0],
    series: [...shown.map(({ line }, place) => ({ name: line.name, color: colorOf(line.id, place) })), ...(rest ? [{ name: own.length - shown.length === 1 ? own.find((item) => !shown.includes(item))!.line.name : `The other ${own.length - shown.length}`, color: OTHER_TIMES_COLOR }] : [])],
  };
}

/** Where a field's marks go between `left` and `right`, with room for the words beside its bars. */
export function barPlaces({ low, top, words, dots }: BarField, left: number, right: number, letter: number): (value: number) => number {
  const room = Math.min((right - left) * 0.72, Math.max(dots ? 34 : 0, ...words.map((text) => text ? text.length * letter + 8 : 0))), end = right - room;
  return (value) => left + (value - low) / (top - low) * (end - left);
}
/** Figures under a field: where each bar has its own beside it they would say it twice. */
export const barTicks = ({ words, top }: BarField): number[] => words.some(Boolean) ? [] : [top / 2, top];
