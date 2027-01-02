// Round LM-C230: the tables of one's own that the report shows (cross-table.ts), kept for each log as its rules are
// (case-rules.ts): there again after a reload, in a saved analysis and for the next export of the process.

import { useSyncExternalStore } from "react";
import { MOST_FIGURES, type FigureSpec, type TableSpec } from "./cross-table";
import { readOfTab, readStored, writeOfTab, writeStored } from "./storage";

export const MOST_TABLES = 12;
const KEY = "minera.ownTables", OTHER_LOGS = 20;
interface Stored { log: string; tables: readonly TableSpec[]; }

export const sameTable = (x: TableSpec, y: TableSpec): boolean => tableKey(x) === tableKey(y);
const columnKey = ({ of, value }: FigureSpec) => of === undefined && value === undefined ? [] : [[of ?? "", value ?? ""]];
export const tableKey = ({ rows, columns, show, step, to, of, value, more = [], count, within, change, only }: TableSpec): string => JSON.stringify([rows, columns, show, step ?? "", to ?? "", count ?? "", within ?? "", change ?? "", only ?? "", ...columnKey({ show, of, value }), ...(columns === null ? more.map((item) => [item.show, item.step ?? "", item.to ?? "", ...columnKey(item)]) : [])]);

/** A stored figure, or none for what cannot be read as one. */
function readFigure(value: unknown): FigureSpec[] {
  const { show, step, to, of, value: held } = (typeof value === "object" && value !== null ? value : {}) as Partial<FigureSpec>;
  return typeof show === "string" ? [{ show, ...(typeof step === "string" ? { step } : {}), ...(typeof to === "string" ? { to } : {}), ...(typeof of === "string" ? { of } : {}), ...(typeof held === "string" ? { value: held } : {}) }] : [];
}

/** A list of stored tables, without what cannot be read. */
export function readTables(value: unknown): TableSpec[] {
  return (Array.isArray(value) ? value as Partial<TableSpec>[] : []).flatMap((table): TableSpec[] => {
    const [figure] = readFigure(table);
    if (!figure || typeof table.rows !== "string") return [];
    const { rows, columns, more, count, within, change, only } = table, further = (Array.isArray(more) ? more : []).flatMap(readFigure).slice(0, MOST_FIGURES - 1);
    return [{ rows, columns: typeof columns === "string" ? columns : null, ...figure, ...(further.length ? { more: further } : {}), ...(count === "steps" ? { count } : {}),
      ...(typeof within === "string" ? { within } : {}), ...(change === "before" || change === "year" ? { change } : {}), ...(count === "steps" && typeof only === "string" ? { only } : {}) }];
  }).slice(0, MOST_TABLES);
}

let current: readonly Stored[] | undefined;
const listeners = new Set<() => void>(), NONE: readonly TableSpec[] = [];
function snapshot(): readonly Stored[] {
  if (current) return current;
  try {
    const value = JSON.parse(readStored(KEY) ?? "[]") as unknown;
    current = (Array.isArray(value) ? value as Partial<Stored>[] : []).flatMap((item) => { const tables = typeof item?.log === "string" ? readTables(item.tables) : []; return tables.length ? [{ log: item.log!, tables }] : []; });
  } catch { current = []; }
  return current;
}
const subscribe = (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; };

export function setOwnTables(log: string, tables: readonly TableSpec[]): void {
  current = [...(tables.length ? [{ log, tables }] : []), ...snapshot().filter((other) => other.log !== log)].slice(0, OTHER_LOGS);
  writeStored(KEY, JSON.stringify(current));
  for (const listener of listeners) listener();
}
/** Forgets the tables read so far (tests start each case from storage). */
export function resetOwnTables(): void { current = undefined; shown.clear(); writeOfTab(TAB, null); }
export const ownTablesOf = (log: string): readonly TableSpec[] => snapshot().find((other) => other.log === log)?.tables ?? NONE;
/** The tables kept of `log` and their setter, the same in every view. */
export function useOwnTables(log: string): [readonly TableSpec[], (next: readonly TableSpec[]) => void] {
  const all = useSyncExternalStore(subscribe, snapshot, snapshot);
  return [all.find((other) => other.log === log)?.tables ?? NONE, (next) => setOwnTables(log, next)];
}

/** The tables with their steps by the names they have now (see followRules). */
export function followTables(tables: readonly TableSpec[], follow: (name: string) => readonly string[]): readonly TableSpec[] {
  const one = (name: string | undefined) => { const found = name ? follow(name) : []; return found.length === 1 ? found[0] : name; };
  const moved = ({ step, to }: FigureSpec) => one(step) !== step || one(to) !== to, followed = <T extends FigureSpec>(figure: T): T => moved(figure) ? { ...figure, ...(figure.step ? { step: one(figure.step)! } : {}), ...(figure.to ? { to: one(figure.to)! } : {}) } : figure;
  return tables.some((table) => moved(table) || table.more?.some(moved) || one(table.only) !== table.only) ? tables.map((table) => ({ ...followed(table), ...(table.more ? { more: table.more.map(followed) } : {}), ...(table.only ? { only: one(table.only)! } : {}) })) : tables;
}

/** The table last looked at of each log while the page is open: there again on coming back to the view. Round LM-C374: the latest after a reload too. */
const shown = new Map<string, TableSpec>(), TAB = "minera.lastTable";
export function lastTable(log: string): TableSpec | undefined {
  const own = shown.get(log);
  if (own) return own;
  try { const held = JSON.parse(readOfTab(TAB) ?? "null") as Partial<{ log: string; table: unknown }> | null; return held?.log === log ? readTables([held.table])[0] : undefined; } catch { return undefined; }
}
export function keepLastTable(log: string, table: TableSpec): void { shown.set(log, table); writeOfTab(TAB, JSON.stringify({ log, table })); }
