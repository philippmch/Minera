// Round LM-C30: choosing the columns that the tables beside an event table add
// to its events (see lookup-join.ts). Each added column costs the server about
// 640 bytes an event, more for long text (src/backend/tools/mine_limits.hpp:
// kMineBytesPerExtraColumn, and 6 bytes for each character beyond the 48 a
// cell is planned for), so a wide order table on a million events is refused
// where the same events with a few of its columns open whole.
import { type LookupInfo } from "./lookup-join";
import { type MineLimitEstimate } from "./log-sample";

/** One table that adds columns: the event column it joins by, the columns it adds now, and all it can add. */
export interface AddedTable {
  name: string;
  column: string;
  columns: string[];
  choices: Array<{ name: string; chars: number; single?: string }>;
}

/** The tables of a joined log whose columns can be chosen. */
export function addedTablesOf(info: LookupInfo | undefined): AddedTable[] {
  return (info?.added ?? []).filter(table => table.choices?.length).map(table => ({ name: table.name, column: table.column, columns: table.columns, choices: table.choices! }));
}

const BYTES_PER_COLUMN = 640, BYTES_PER_LONG_CHAR = 6, CHARS_COVERED = 48;

/** About what one added column costs the server for `events` events, by a cell's mean length. */
export const addedColumnBytes = (chars: number, events: number): number => events * (BYTES_PER_COLUMN + BYTES_PER_LONG_CHAR * Math.max(0, chars - CHARS_COVERED));

/** Room left under the budget when the columns are first chosen (the estimate is rough). */
const HEADROOM = 0.95;

/**
 * What the server's refusal says about the columns: its events and budget,
 * the memory without any added column, what the refused columns needed, and
 * the columns that fit (taken in the tables' order, skipping any that would
 * not and any with one value on every event). Null without a memory refusal (an event cap is not helped by fewer
 * columns).
 */
export function addedColumnsFit(tables: readonly AddedTable[], estimate: MineLimitEstimate | undefined): {
  events: number; budget: number; base: number; refusedBytes: number; refused: number; initial: Set<string>;
} | null {
  if (!estimate?.events || !estimate.bytes || !estimate.budgetBytes || estimate.limit === "max_mine_events") return null;
  const events = estimate.events, budget = estimate.budgetBytes;
  const shown = new Set(tables.flatMap(table => table.columns));
  const choices = tables.flatMap(table => table.choices);
  const shownBytes = choices.filter(choice => shown.has(choice.name)).reduce((sum, choice) => sum + addedColumnBytes(choice.chars, events), 0);
  const base = Math.max(0, estimate.bytes - shownBytes);
  const initial = new Set<string>();
  let used = base;
  // A column with one value on every sampled event ("EUR") tells the cases nothing apart: not taken at first.
  for (const choice of choices) {
    if (choice.single !== undefined) continue;
    const bytes = addedColumnBytes(choice.chars, events);
    if (used + bytes > budget * HEADROOM) continue;
    initial.add(choice.name);
    used += bytes;
  }
  return { events, budget, base, refusedBytes: estimate.bytes, refused: shown.size, initial };
}
