// Round LM-C232: how the figures of a table of one's own (cross-table.ts) changed from one period to the next. "Is it more
// than last month, and than a year ago" is asked of every table over time, and was worked out by hand from the figures.

import { FEW, isAll, isOther, readsShort, type CrossTable, type Dimension, type Figure, type PeriodUnit } from "./cross-table";

export interface TableChange {
  /** "the month before", "the same month a year before". */
  words: string;
  /** For each cell the part it grew by (0.1: a tenth more), for shares the difference; NaN where nothing can be said. */
  cells: number[][];
  notes: string[];
}

/** Periods in a year; days are looked at over a few months only. */
const A_YEAR: Partial<Record<PeriodUnit, number>> = { quarter: 4, month: 12, week: 52 };
/** How many periods back the change is from, or null where these periods have none so far back. */
export const periodsBack = ({ period, groups }: Dimension, change: "before" | "year"): number | null => { const back = period && (change === "before" ? 1 : A_YEAR[period.unit]); return back && back < groups.length ? back : null; };
export const changeWords = (unit: PeriodUnit, change: "before" | "year"): string => change === "before" ? `the ${unit} before` : `the same ${unit} a year before`;

/** The periods of a table: its rows, those within its rows, or its columns. */
export const periodsIn = (rows: Dimension | null | undefined, within: Dimension | null | undefined, columns: Dimension | null | undefined): Dimension | null => [rows, within, columns].find((dimension) => dimension?.period) ?? null;

/** What a number is compared with is at least so much: from 5 to 7 is 40% more, and says nothing. */
const MANY = 10;

/** Figures that are less only because a period was not over, or not all in the log. */
const addsUp = ({ how }: Figure) => how === "cases" || how === "total" || how === "different";

/** The change of each figure against the period `asked` stands for; null where the table is not over time, or not long enough. */
export function tableChange(cross: CrossTable, periods: Dimension, asked: "before" | "year"): TableChange | null {
  const back = periodsBack(periods, asked);
  if (!back) return null;
  const { rows, columns, cells, figure, by } = cross, { unit, whole } = periods.period!, last = periods.groups.length - 1, side = periods.id === by[0] ? "rows" : periods.id === by[1] ? "columns" : "within";
  const placeOf = new Map(periods.groups.map(({ id }, place) => [id, place])), rowOf = new Map(rows.map(({ id }, row) => [id, row]));
  /** The period of a cell, and the cell of the one it is compared with. */
  const before = (row: number, column: number): readonly [place: number, row: number, column: number] | null => {
    const line = rows[row], own = side === "columns" ? columns[column] : side === "within" ? line : line.inside === undefined ? line : rows[line.inside];
    if (isAll(own) || isOther(own) || side === "within" && line.inside === undefined) return null;
    const place = placeOf.get(own.own ?? own.id), then = place === undefined ? undefined : periods.groups[place - back]?.id;
    if (then === undefined) return null;
    if (side === "columns") return [place!, row, columns.findIndex(({ id }) => id === then)];
    const found = rowOf.get(side === "within" ? `${rows[line.inside!].id}\u0001${then}` : line.inside === undefined ? then : `${then}\u0001${line.own}`);
    return found === undefined ? null : [place!, found, column];
  };
  // A period's own share of all of them is less where it is not over, a region's share of the period is not.
  const ofAll = (row: number) => figure.how === (side === "columns" ? "ofRow" : "ofColumn") || figure.how === "ofGroup" && (side === "within" || side === "rows" && rows[row].inside === undefined);
  const inPart = (place: number) => place === 0 && !whole[0] || place === last && !whole[1];
  let cut = false, small = false;
  const found = cells.map((line, row) => line.map((cell, column): number => {
    const other = before(row, column);
    // All of a row is all of it in every period.
    if (!other || figure.how === "ofRow" && isAll(columns[column])) return NaN;
    const then = cells[other[1]][other[2]];
    if ((addsUp(figure) || ofAll(row)) && (inPart(other[0]) || inPart(other[0] - back))) { cut = true; return NaN; }
    if (Number.isNaN(cell.value) || Number.isNaN(then.value)) return NaN;
    if (side === "columns" ? readsShort(cross, 1, column) || readsShort(cross, 1, other[2]) : readsShort(cross, 0, row) || readsShort(cross, 0, other[1])) return NaN;
    if (addsUp(figure) ? (figure.how === "total" ? then.of : then.value) < MANY : then.of < FEW || cell.of < FEW) { small ||= then.cases > 0; return NaN; }
    return figure.kind === "share" ? cell.value - then.value : then.value > 0 ? cell.value / then.value - 1 : NaN;
  }));
  const words = changeWords(unit, asked);
  return { words, cells: found, notes: [
    `The small figures are the change against ${words}${figure.kind === "share" ? ", in percentage points (pts)" : ""}${small ? `; none where ${addsUp(figure) ? "that one was of fewer than ten" : "either is of fewer than five"}` : ""}.`,
    ...(cut ? [`The log does not hold the whole of the ${!whole[0] && !whole[1] ? `first and the last ${unit}` : `${whole[0] ? "last" : "first"} ${unit}`}, so nothing is compared with ${!whole[0] && !whole[1] ? "them" : "it"}.`] : []),
  ] };
}

/** The changes of several figures side by side. */
export function changesBeside(changes: readonly (TableChange | undefined)[]): TableChange | undefined {
  const known = changes.filter((change) => change !== undefined);
  if (known.length !== changes.length || !known.length) return undefined;
  const [first] = known, notes = [...new Set(known.flatMap((change) => change.notes))], [points, plain] = [true, false].map((own) => notes.filter((note) => note.startsWith("The small figures") && note.includes("(pts)") === own)), said = [...points, ...plain];
  return { words: first.words, cells: first.cells.map((_, row) => known.flatMap(({ cells }) => cells[row])), notes: [...(points.length ? [[...points].sort((a, b) => b.length - a.length)[0].replace(", in percentage points (pts)", points.length < known.length ? ", for shares in percentage points (pts)" : "$&")] : [...plain].sort((a, b) => b.length - a.length).slice(0, 1)), ...notes.filter((note) => !said.includes(note))] };
}

/** "+12%", "−3 pts", "±0%"; nothing where there is nothing to say. */
export function changeText({ kind }: Figure, change: number): string {
  if (Number.isNaN(change)) return "";
  const own = Math.abs(change) * 100, text = own < 10 && kind === "share" ? String(Number(own.toFixed(1))) : Math.round(own).toLocaleString("en-US"), unit = kind === "share" ? " pts" : "%";
  return text === "0" ? `±0${unit}` : `${change > 0 ? "+" : "−"}${text}${unit}`;
}
