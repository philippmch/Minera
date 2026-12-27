// Round LM-C232: a table of one's own with rows within rows (cross-table.ts) as it is drawn: the rows down, those within
// them across, so that a month by region is a pile a month, or the rows alone where there are columns or several figures.

import { ALL_LINE, countsCases, isAll, oneFigure, type Cell, type CrossTable, type Figure } from "./cross-table";

export interface DrawnTable {
  cross: CrossTable;
  /** The cell of the table that one of the drawing is. */
  at: (row: number, column: number) => readonly [row: number, column: number];
}

/** The rows that are in no other. */
function outermost(cross: CrossTable): DrawnTable {
  const { nest: _, change: __, ...rest } = cross, own = cross.rows.map((_, row) => row).filter((row) => cross.rows[row].inside === undefined);
  return { cross: { ...rest, rows: own.map((row) => cross.rows[row]), cells: own.map((row) => cross.cells[row]) }, at: (row, column) => [own[row], column] };
}

const nothing = ({ kind, how }: Pick<Figure, "kind" | "how">): Cell => ({ cases: 0, of: 0, value: kind === "count" || how === "total" || countsCases({ how }) ? 0 : NaN });

/** One figure without columns, with the rows within the others as columns. */
function across(cross: CrossTable): DrawnTable {
  const { nest, change: _, figure: own, ...rest } = cross, { lines, name, inOrder, overlap, left, id } = nest!, top = cross.rows.map((_, row) => row).filter((row) => cross.rows[row].inside === undefined);
  const rowOf = new Map(cross.rows.map((line, row) => [line.id, row])), found = top.map((row) => lines.map((line) => rowOf.get(`${cross.rows[row].id}\u0001${line.id}`) ?? -1));
  // What a row holds of the one it is under is a share of the drawing's row.
  const ofGroup = own.how === "ofGroup", figure: Figure = ofGroup ? { ...own, how: "ofRow" } : own;
  const cells = top.map((row, at): Cell[] => {
    if (isAll(cross.rows[row])) return [...lines.map((_, column) => ({ ...nothing(figure), value: NaN, cases: found.reduce((sum, own) => sum + (own[column] < 0 ? 0 : cross.cells[own[column]][0].cases), 0) })), cross.cells[row][0]];
    const all = cross.cells[row][0];
    return [...found[at].map((inside) => inside < 0 ? nothing(figure) : cross.cells[inside][0]), ofGroup ? { ...all, value: all.cases ? 1 : NaN } : all];
  });
  return {
    cross: { ...rest, figure, rows: top.map((row) => cross.rows[row]), columns: [...lines, { id: ALL_LINE, name: "All", words: "all cases", holds: () => true, running: 0 }], cells, inOrder: [cross.inOrder[0], inOrder], overlap: [cross.overlap[0], overlap], names: [cross.names[0], name], by: [cross.by[0], id], left: [cross.left[0], left] },
    at: (row, column) => { const inside = column < lines.length ? found[row]?.[column] ?? -1 : -1; return [inside < 0 ? top[row] : inside, 0]; },
  };
}

/** What is drawn of each figure over time. */
export function drawnFigures(cross: CrossTable): (DrawnTable & { figure: Figure; column: number })[] {
  return (cross.figures ?? [cross.figure]).map((_, column) => {
    const one = oneFigure(cross, column), { cross: drawn, at } = !cross.nest ? { cross: one, at: (row: number, own: number) => [row, own] as const } : one.names[1] === null ? across(one) : outermost(one);
    return { figure: drawn.figure, column, cross: drawn, at: (row, own) => { const cell = at(row, own); return cross.figures ? [cell[0], column] : cell; } };
  });
}
/** What is drawn as bars, all figures in one. */
export const drawnBars = (cross: CrossTable): DrawnTable => !cross.nest ? { cross, at: (row, column) => [row, column] } : cross.figures || cross.names[1] !== null ? outermost(cross) : across(cross);
