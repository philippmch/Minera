// Round LM-C376: what the reader would change about the process, kept for each log as its rules and tables are.
//
// Minera said where the time goes, whom it is lost with and since when, and a report ended there. What somebody is asked
// next is what it would bring to do something about it: "if nobody waited longer than three days for the second review,
// how many more accounts would be open in time?" What is worked out of these is in remedy-effects.ts.

import { useSyncExternalStore } from "react";
import { limitOf, TARGET_UNITS, targetAmount, type TargetUnit } from "./case-target";
import { readStored, writeStored } from "./storage";
import type { WorkingSchedule } from "./working-hours";

/** No longer wait than so from `step` to `to`; `step` no longer repeated; not done at all; or done within so much time. */
export type RemedyKind = "wait" | "once" | "without" | "work";
const KINDS: readonly RemedyKind[] = ["wait", "once", "without", "work"];
export interface Remedy { kind: RemedyKind; step: string; to?: string; amount?: string; unit?: TargetUnit; }
export const MOST_REMEDIES = 12;

/** Two with one key are the same change with another limit. */
export const remedyKey = ({ kind, step, to }: Remedy): string => JSON.stringify([kind, step, kind === "wait" ? to ?? "" : ""]);
export const hasLimit = ({ kind }: Pick<Remedy, "kind">): boolean => kind === "wait" || kind === "work";

type DayHours = Pick<WorkingSchedule, "dayHours"> | null;
/** The limit in seconds and in words; null where it is none. */
export const remedyLimit = ({ amount = "", unit = "days" }: Remedy, schedule: DayHours): { seconds: number; words: string } | null =>
  amount.trim() === "0" ? { seconds: 0, words: "no time" } : limitOf({ amount, unit }, schedule);
/** Whether there is all it takes to work it out. */
export const remedyReady = (remedy: Remedy): boolean => remedy.step !== "" && (remedy.kind !== "wait" || Boolean(remedy.to) && remedy.to !== remedy.step) && (!hasLimit(remedy) || remedy.amount?.trim() === "0" || targetAmount(remedy.amount ?? "") !== null);

/** In words, as something that has come about: for the report and its tables. */
export function remedyWords(remedy: Remedy, schedule: DayHours): string {
  const { kind, step, to } = remedy, limit = hasLimit(remedy) ? remedyLimit(remedy, schedule)?.words ?? "…" : "";
  if (kind === "wait") return limit === "no time" ? `No wait from “${step}” to “${to}”` : `At most ${limit} from “${step}” to “${to}”`;
  if (kind === "work") return `“${step}” takes at most ${limit}`;
  return kind === "once" ? `“${step}” is done once, not again` : `“${step}” is no longer done`;
}

export function readRemedies(value: unknown): Remedy[] {
  const seen = new Set<string>();
  return (Array.isArray(value) ? value as Partial<Remedy>[] : []).flatMap((item): Remedy[] => {
    if (!item || typeof item !== "object" || !KINDS.includes(item.kind!) || typeof item.step !== "string") return [];
    const { kind, step, to, amount, unit } = item, remedy: Remedy = { kind: kind!, step, ...(kind === "wait" ? { to: typeof to === "string" ? to : "" } : {}), ...(hasLimit({ kind: kind! }) ? { amount: typeof amount === "string" ? amount : "", unit: TARGET_UNITS.includes(unit!) ? unit! : "days" } : {}) };
    const key = remedyKey(remedy);
    if (!remedyReady(remedy) || seen.has(key)) return [];
    seen.add(key);
    return [remedy];
  }).slice(0, MOST_REMEDIES);
}

const KEY = "minera.remedies", OTHER_LOGS = 20;
interface Stored { log: string; remedies: readonly Remedy[]; }
let current: readonly Stored[] | undefined;
const listeners = new Set<() => void>(), NONE: readonly Remedy[] = [];
function snapshot(): readonly Stored[] {
  if (current) return current;
  try {
    const value = JSON.parse(readStored(KEY) ?? "[]") as unknown;
    current = (Array.isArray(value) ? value as Partial<Stored>[] : []).flatMap((item) => { const remedies = typeof item?.log === "string" ? readRemedies(item.remedies) : []; return remedies.length ? [{ log: item.log!, remedies }] : []; });
  } catch { current = []; }
  return current;
}
const subscribe = (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; };
export function setRemedies(log: string, remedies: readonly Remedy[]): void {
  current = [...(remedies.length ? [{ log, remedies }] : []), ...snapshot().filter((other) => other.log !== log)].slice(0, OTHER_LOGS);
  writeStored(KEY, JSON.stringify(current));
  for (const listener of listeners) listener();
}
/** Forgets what was read so far (tests start each case from storage). */
export function resetRemedies(): void { current = undefined; asked = null; }
export const remediesOf = (log: string): readonly Remedy[] => snapshot().find((other) => other.log === log)?.remedies ?? NONE;
export function useRemedies(log: string): [readonly Remedy[], (next: readonly Remedy[]) => void] {
  const all = useSyncExternalStore(subscribe, snapshot, snapshot);
  return [all.find((other) => other.log === log)?.remedies ?? NONE, (next) => setRemedies(log, next)];
}

/** With the names their steps have now (see followRules). Two steps merged into one no longer wait for each other. */
export function followRemedies(remedies: readonly Remedy[], follow: (name: string) => readonly string[]): readonly Remedy[] {
  const one = (name: string) => { const found = follow(name); return found.length === 1 ? found[0] : name; };
  if (!remedies.some(({ step, to }) => one(step) !== step || to !== undefined && one(to) !== to)) return remedies;
  return readRemedies(remedies.map((remedy) => ({ ...remedy, step: one(remedy.step), ...(remedy.to !== undefined ? { to: one(remedy.to) } : {}) })));
}

/** A wait somebody asked about on Timing, for the page to begin with. */
let asked: { log: string; from: string; to: string } | null = null;
export function askRemedy(log: string, from: string, to: string): void { asked = { log, from, to }; }
export function takeAsked(log: string): { from: string; to: string } | null { const own = asked; if (own?.log !== log) return null; asked = null; return { from: own.from, to: own.to }; }
