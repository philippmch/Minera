// Round LM-C231: the cases of a cell of a table of one's own (cross-table.ts), to be compared with the others on Compare as
// the cases of a value are, without filtering the log to them. Kept while the log is open; it is of these cases alone, so
// it is not taken to another log nor into a saved analysis.

import { useMemo, useSyncExternalStore } from "react";
import { HANDS, type Grouping } from "./case-groups";
import type { MissingValues } from "./missing-values";
import type { FlatCases } from "./flat-cases";

/** The grouping's id, and that of its one group. */
export const CELL = "cell";
interface Picked { log: string; ids: ReadonlySet<string>; words: string; /** What the cell's row and column stand for, by their ids, and the step one of them is: no findings of the comparison. */ by: readonly string[]; step?: string; /** Round QJ: the view they were picked on, where that is not Tables. */ from?: string; }
export type PickedCell = Pick<Picked, "words" | "by" | "step" | "from"> & { ids: readonly string[] };

let current: Picked | null = null;
const listeners = new Set<() => void>();
const subscribe = (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; };
const snapshot = () => current;

export function pickCell(log: string, { ids, ...cell }: PickedCell): void {
  current = { log, ...cell, ids: new Set(ids) };
  for (const listener of listeners) listener();
}

/** The cell's cases as something to tell cases apart by; null where none, or all, of the cases shown are among them. */
export function cellGrouping({ ids, words, step, from = "Tables" }: Pick<Picked, "ids" | "words" | "step" | "from">, { ids: shown, names }: Pick<FlatCases, "ids" | "names">): Grouping | null {
  const inside = Uint8Array.from(shown, (id) => Number(ids.has(id))), cases = inside.reduce((sum, own) => sum + own, 0);
  if (!cases || cases === shown.length) return null;
  // A button names them in quotes of its own.
  const plain = words.replace(/[“”]/g, ""), given = step === undefined ? -1 : names.indexOf(step);
  return { id: CELL, label: `Those picked on ${from}`, column: false, groups: [{ id: CELL, cases, holds: (index) => inside[index] === 1, ...(given >= 0 ? { given } : {}), name: { short: plain.charAt(0).toUpperCase() + plain.slice(1), words } }] };
}

/** What cases can be told apart by, with the cell picked last of this log. */
export function useCell(log: string, shown: FlatCases | null, groupings: readonly Grouping[] | null): readonly Grouping[] | null {
  const picked = useSyncExternalStore(subscribe, snapshot, snapshot);
  return useMemo(() => { const own = picked?.log === log && shown && groupings ? cellGrouping(picked, shown) : null; return own ? [...groupings!, own] : groupings; }, [picked, log, shown, groupings]);
}

/** What a comparison of the cell last picked goes by: "Region “South”" has all of its cases in the South, which is what was picked, and who did a step that was picked by who did it. */
export function besideCell(table: FlatCases, missing: readonly MissingValues[]): { table: FlatCases; missing: readonly MissingValues[]; by: string } {
  const picked = current?.by ?? [], label = (id: string) => id.replace(/^(?:case|event|step):/, ""), labels = new Set(picked.filter((id) => /^(?:case|event|step):/.test(id)).map(label));
  const by = picked.some((id) => id === "resource" || id === "step:who") ? "resource" : picked.includes("end") ? "end" : picked.includes(HANDS) ? HANDS : CELL;
  if (!labels.size) return { table, missing, by };
  const { columns, amounts, ...rest } = table;
  return {
    by, missing: missing.filter(({ id }) => !labels.has(label(id))),
    table: { ...rest, ...(columns ? { columns: new Map([...columns].filter(([id]) => !labels.has(label(id)))) } : {}), ...(amounts ? { amounts: { ...amounts, columns: amounts.columns.filter(({ id }) => !labels.has(label(id))) } } : {}) },
  };
}
