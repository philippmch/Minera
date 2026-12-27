// Round LM-C230: the tables of one's own that the report shows (cross-table.ts), kept for each log as its rules are
// (case-rules.ts): there again after a reload, in a saved analysis and for the next export of the process.

import { useSyncExternalStore } from "react";
import type { TableSpec } from "./cross-table";
import { readStored, writeStored } from "./storage";

export const MOST_TABLES = 12;
const KEY = "minera.ownTables", OTHER_LOGS = 20;
interface Stored { log: string; tables: readonly TableSpec[]; }

export const sameTable = (x: TableSpec, y: TableSpec): boolean => tableKey(x) === tableKey(y);
export const tableKey = ({ rows, columns, show, step, to }: TableSpec): string => JSON.stringify([rows, columns, show, step ?? "", to ?? ""]);

/** A list of stored tables, without what cannot be read. */
export function readTables(value: unknown): TableSpec[] {
  return (Array.isArray(value) ? value as Partial<TableSpec>[] : []).flatMap((table): TableSpec[] => {
    if (typeof table !== "object" || table === null || typeof table.rows !== "string" || typeof table.show !== "string") return [];
    const { rows, columns, show, step, to } = table;
    return [{ rows, columns: typeof columns === "string" ? columns : null, show, ...(typeof step === "string" ? { step } : {}), ...(typeof to === "string" ? { to } : {}) }];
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
export function resetOwnTables(): void { current = undefined; shown.clear(); }
export const ownTablesOf = (log: string): readonly TableSpec[] => snapshot().find((other) => other.log === log)?.tables ?? NONE;
/** The tables kept of `log` and their setter, the same in every view. */
export function useOwnTables(log: string): [readonly TableSpec[], (next: readonly TableSpec[]) => void] {
  const all = useSyncExternalStore(subscribe, snapshot, snapshot);
  return [all.find((other) => other.log === log)?.tables ?? NONE, (next) => setOwnTables(log, next)];
}

/** The tables with their steps by the names they have now (see followRules). */
export function followTables(tables: readonly TableSpec[], follow: (name: string) => readonly string[]): readonly TableSpec[] {
  const one = (name: string | undefined) => { const found = name ? follow(name) : []; return found.length === 1 ? found[0] : name; };
  return tables.some(({ step, to }) => one(step) !== step || one(to) !== to) ? tables.map((table) => ({ ...table, ...(table.step ? { step: one(table.step)! } : {}), ...(table.to ? { to: one(table.to)! } : {}) })) : tables;
}

/** The table last looked at of each log while the page is open: there again on coming back to the view. */
const shown = new Map<string, TableSpec>();
export const lastTable = (log: string): TableSpec | undefined => shown.get(log);
export const keepLastTable = (log: string, table: TableSpec): void => { shown.set(log, table); };
