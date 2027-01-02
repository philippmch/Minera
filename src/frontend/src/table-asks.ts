// Round LM-C374: what was asked of the tables in words (table-words.ts), for each log while the page is open. The search of
// commands hands a question over here as well: the page with the tables picks it up, whether it is open already or opens now.

import { useSyncExternalStore } from "react";
import { readOfTab, writeOfTab } from "./storage";

export interface TableAsk { text: string; /** Counted up by each question, so the same one can be asked again; 0 for one from before a reload, whose table is there already. */ turn: number }

const asks = new Map<string, TableAsk>(), listeners = new Set<() => void>();
const TAB = "minera.tableAsk";
let turn = 0, restored = false;
export function askOf(log: string): TableAsk | undefined {
  if (!restored) {
    restored = true;
    try { const held = JSON.parse(readOfTab(TAB) ?? "null") as Partial<{ log: string; text: string }> | null; if (typeof held?.log === "string" && typeof held.text === "string" && !asks.has(held.log)) asks.set(held.log, { text: held.text, turn: 0 }); } catch { /* nothing was asked */ }
  }
  return asks.get(log);
}
export function askTables(log: string, text: string): void {
  asks.set(log, { text, turn: ++turn }); writeOfTab(TAB, JSON.stringify({ log, text }));
  for (const listener of listeners) listener();
}
const subscribe = (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; };
export const useTableAsk = (log: string): TableAsk | undefined => useSyncExternalStore(subscribe, () => askOf(log), () => askOf(log));

// Round LM-C375: and the cases asked for there, which the search of the Event log picks up once.
const caseAsks = new Map<string, string>();
export function askCases(log: string, text: string): void { caseAsks.set(log, text); for (const listener of listeners) listener(); }
export function takeCaseAsk(log: string): void { if (caseAsks.delete(log)) for (const listener of listeners) listener(); }
export const useCaseAsk = (log: string): string | undefined => useSyncExternalStore(subscribe, () => caseAsks.get(log), () => caseAsks.get(log));
