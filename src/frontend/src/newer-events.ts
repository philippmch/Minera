// Round QO: events that came after the open log, held against what its cases do. The page behind "Events as they come in" replayed
// the open log against itself, which never leaves its own order, and counted "unusual steps" of a newer file without naming them;
// a case that had begun before the newer file did was unusual for that alone.
import { guessCsvRoles } from "./csv-column-guess";
import type { ParsedTable } from "./lookup-join";
import { dayFirstColumn, parseStartTime } from "./step-durations";
import type { MineraExport, Trace } from "./types";

export interface EventColumns { caseColumn?: string; activityColumn?: string; timestampColumn?: string; }
export interface NewerCase { id: string; steps: string[]; }

/** Which columns hold the case, the step and its time: those of the open log where the file has them, else what the values say. */
export function newerColumns({ names, rows }: ParsedTable, own?: EventColumns | null): EventColumns {
  const same = own?.caseColumn && own.activityColumn && [own.caseColumn, own.activityColumn, own.timestampColumn].every((name) => !name || names.includes(name));
  if (same) return own!;
  const { caseColumn, activityColumn, timestampColumn } = guessCsvRoles(names, rows.slice(0, 200));
  return { caseColumn, activityColumn, timestampColumn };
}

/** The cases of a table of events, each with its steps in the order of their times (of the rows where a time cannot be read). */
export function newerCases({ names, rows }: ParsedTable, { caseColumn, activityColumn, timestampColumn }: EventColumns): NewerCase[] {
  const id = names.indexOf(caseColumn ?? ""), step = names.indexOf(activityColumn ?? ""), time = names.indexOf(timestampColumn ?? "");
  if (id < 0 || step < 0) return [];
  const dayFirst = time >= 0 && dayFirstColumn(rows.slice(0, 5_000).map((row) => row[time] ?? "")), cases = new Map<string, { step: string; at: number }[]>();
  let up = 0, down = 0, last = NaN;
  for (const row of rows) {
    const key = row[id]?.trim(), done = row[step]?.trim();
    if (!key || !done) continue;
    let events = cases.get(key);
    if (!events) cases.set(key, events = []);
    const at = time < 0 ? NaN : parseStartTime(row[time] ?? "", dayFirst);
    if (at > last) up++; else if (at < last) down++;
    last = at;
    events.push({ step: done, at });
  }
  // A file with its newest rows on top has steps of one minute the wrong way round too.
  if (down > up) for (const events of cases.values()) events.reverse();
  return [...cases].map(([key, events]) => ({ id: key, steps: (events.some(({ at }) => Number.isNaN(at)) ? events : events.sort((a, b) => a.at - b.at)).map((event) => event.step) }));
}

/** A case of both: what the open log has of it, then what is new; steps both files have at the seam are counted once. */
export function continued(before: readonly string[], after: readonly string[]): { steps: string[]; from: number } {
  for (let both = Math.min(before.length, after.length); both > 0; both--) {
    let at = 0;
    while (at < both && before[before.length - both + at] === after[at]) at++;
    if (at === both) return { steps: [...before, ...after.slice(both)], from: before.length };
  }
  // The newer file may have the case from its start, further on or told otherwise.
  if (after.length > 1 && before[0] === after[0] && before[1] === after[1]) return { steps: [...after], from: 0 };
  return { steps: [...before, ...after], from: before.length };
}

export type Oddity = { kind: "step"; step: string } | { kind: "start"; step: string } | { kind: "next"; from: string; step: string };
export interface NewerFound {
  cases: number; events: number;
  /** So many of them had begun in the open log. */ known: number;
  odd: { id: string; oddities: Oddity[]; last: string }[];
  /** Each thing the open log never does, the most cases first. */ kinds: { oddity: Oddity; cases: number }[];
}
const keyOf = (oddity: Oddity) => JSON.stringify(oddity);

/** What the newer cases do that no case of the open log does. */
export function newerOddities(newer: readonly NewerCase[], data: Pick<MineraExport, "activities" | "edges">, traces: readonly Trace[]): NewerFound {
  const names = data.activities.map(({ name }) => name), numbers = new Map(names.map((name, index) => [name, index])), follows = new Set(data.edges.map(({ source, target }) => `${source}>${target}`)), wanted = new Map(newer.map((each) => [each.id, each]));
  const before = new Map<string, string[]>();
  for (const trace of traces) if (wanted.has(trace.case_id)) before.set(trace.case_id, trace.events.map(({ activity }) => names[activity]));
  const odd: NewerFound["odd"] = [], kinds = new Map<string, { oddity: Oddity; cases: number }>();
  let events = 0;
  for (const { id, steps: fresh } of newer) {
    events += fresh.length;
    const old = before.get(id), { steps, from } = old ? continued(old, fresh) : { steps: fresh, from: 0 }, found = new Map<string, Oddity>();
    for (let at = from; at < steps.length; at++) {
      const own = numbers.get(steps[at]), last = at ? numbers.get(steps[at - 1]) : undefined;
      let oddity: Oddity | null = null;
      if (own === undefined) oddity = { kind: "step", step: steps[at] };
      else if (!at) { if (!data.activities[own].start_count) oddity = { kind: "start", step: steps[at] }; }
      else if (last !== undefined && !follows.has(`${last}>${own}`)) oddity = { kind: "next", from: steps[at - 1], step: steps[at] };
      if (oddity) found.set(keyOf(oddity), oddity);
    }
    if (!found.size) continue;
    odd.push({ id, oddities: [...found.values()], last: steps[steps.length - 1] });
    for (const [key, oddity] of found) { const kind = kinds.get(key); if (kind) kind.cases++; else kinds.set(key, { oddity, cases: 1 }); }
  }
  return { cases: newer.length, events, known: before.size, odd, kinds: [...kinds.values()].sort((a, b) => b.cases - a.cases) };
}

/** "“Paid” straight after “Received”". */
export const oddityWords = (oddity: Oddity): string => oddity.kind === "step" ? `“${oddity.step}”, a step this log does not have` : oddity.kind === "start" ? `begins with “${oddity.step}”` : `“${oddity.step}” straight after “${oddity.from}”`;
