// Round LM-C236: what is set by a column of the reader's own follows its new name. The filters did (withColumnChanged);
// the tables kept for the report, the comparison and the amount that is added up looked for a column the log no longer
// had: a table by "Late" was gone from the report once the column was called "Too late".
import type { AddedColumn } from "./added-columns";
import type { AmountPick } from "./case-amounts";
import type { CompareChoice } from "./case-groups";
import type { FigureSpec, TableSpec } from "./cross-table";

/** The names given in the form: a column renamed and changed at once is still the same column, also on the way back (undo). */
const given = new Set<string>();
const pair = (from: string, to: string) => JSON.stringify([from, to]);
export function columnRenamed(from: string, to: string): void {
  if (from !== to) { given.add(pair(from, to)); given.add(pair(to, from)); }
}

/** The columns of `before` that have another name in `after`: worked out alike, or renamed in the form. */
export function renamedColumns(before: readonly AddedColumn[] | undefined, after: readonly AddedColumn[] | undefined): ReadonlyMap<string, string> {
  const out = new Map<string, string>();
  if (!before?.length || before.length !== after?.length) return out;
  const was = new Set(before.map(({ name }) => name)), now = new Set(after.map(({ name }) => name)), way = (column: AddedColumn) => JSON.stringify({ ...column, name: "" });
  before.forEach((column, at) => {
    const next = after[at];
    if (column.name !== next.name && !now.has(column.name) && !was.has(next.name) && (given.has(pair(column.name, next.name)) || way(column) === way(next))) out.set(column.name, next.name);
  });
  return out;
}

/** An id that names a column ("case:Late", "less:case:Margin|case:Plan") by the names of now. */
export function followedColumnId(id: string, renamed: ReadonlyMap<string, string>): string {
  if (id.startsWith("less:")) { const parts = id.slice(5).split("|"); return parts.length === 2 ? `less:${parts.map((part) => followedColumnId(part, renamed)).join("|")}` : id; }
  const name = id.startsWith("case:") ? renamed.get(id.slice(5)) : undefined;
  return name === undefined ? id : `case:${name}`;
}

export function tablesWithColumns(tables: readonly TableSpec[], renamed: ReadonlyMap<string, string>): readonly TableSpec[] {
  const of = (id: string) => followedColumnId(id, renamed);
  // A figure names a column alone, or how its numbers are read before it ("last case:Late by").
  const figure = <T extends FigureSpec>(own: T): T => { if (own.of === undefined) return own; const parts = /^((?:last|added|in|out) )?(.*)$/su.exec(own.of)!, id = `${parts[1] ?? ""}${of(parts[2])}`; return id === own.of ? own : { ...own, of: id }; };
  return tables.some((table) => of(table.rows) !== table.rows || (table.columns && of(table.columns) !== table.columns) || (table.within && of(table.within) !== table.within) || figure<FigureSpec>(table) !== table || table.more?.some((own) => figure(own) !== own))
    ? tables.map((table) => ({ ...figure(table), rows: of(table.rows), columns: table.columns && of(table.columns), ...(table.within ? { within: of(table.within) } : {}), ...(table.more ? { more: table.more.map(figure) } : {}) })) : tables;
}

export function choiceWithColumns(choice: CompareChoice, renamed: ReadonlyMap<string, string>): CompareChoice {
  const of = <T extends string>(id: T): T => followedColumnId(id, renamed) as T;
  return (choice.by && of(choice.by) !== choice.by) || (choice.back && of(choice.back) !== choice.back) ? { ...choice, by: choice.by && of(choice.by), ...(choice.back ? { back: of(choice.back) } : {}) } : choice;
}

export const amountPicksWithColumns = (picks: readonly AmountPick[], renamed: ReadonlyMap<string, string>): readonly AmountPick[] =>
  picks.map((pick) => pick.ids.some((id) => followedColumnId(id, renamed) !== id) ? { ...pick, ids: pick.ids.map((id) => followedColumnId(id, renamed)) } : pick);
