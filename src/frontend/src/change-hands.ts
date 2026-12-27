// Round LM-C114: who took over a step since the day its wait changed.
//
// "Since September small reports take 3.8 days less, 3.7 of them before “Approved by manager”": what happened is that a
// robot approves them from then on. A new system, a new team, a colleague who left: whoever does the step a wait ends with
// is often the reason that the wait is another, so it is told of it where most of the step changed hands at that time.
import type { CaseGroup } from "./case-groups";
import type { FlatCases } from "./flat-cases";
import { timeOf, type GroupOverview } from "./group-overview";
import type { LogChanges } from "./log-changes";
import { FEWEST, type CasePeriods } from "./log-parts";
import type { LogCases } from "./over-time";
import { shareText } from "./share-words";
import { inChunks, type Slices } from "./slices";
import { plainName, systemNamed } from "./system-work";
import type { Trace } from "./types";

export interface NewHands {
  step: number; name: string;
  /** Of how often the step was done before and since, by them. */
  done: readonly [number, number]; all: readonly [number, number];
}

/** By how much their share of the step must have grown, and what it must be since then. */
const GROWN = 0.3, SINCE = 0.4;
/** Round LM-C115: a system that takes over the small ones makes the wait another though people still do most of them. */
const SYSTEM_GROWN = 0.15;

/** Who does `step` since then that did not before; of the cases `side` puts before (0) or since (1). */
export function* newHandsSlices({ people, offsets, steps, ids }: FlatCases, step: number, side: (index: number) => number): Slices<Omit<NewHands, "step"> | null> {
  if (!people) return null;
  const { of, names } = people, done = [new Float64Array(names.length), new Float64Array(names.length)], all: [number, number] = [0, 0];
  yield* inChunks(ids.length, (from, to) => { for (let index = from; index < to; index++) {
    const at = side(index);
    if (at < 0) continue;
    for (let event = offsets[index]; event < offsets[index + 1]; event++) if (steps[event] === step) { all[at]++; if (of[event] >= 0) done[at][of[event]]++; }
  } });
  if (Math.min(...all) < FEWEST) return null;
  let best = -1, most = 0;
  names.forEach((_, who) => { const share = done[1][who] / all[1], grown = share - done[0][who] / all[0]; if ((systemNamed(names[who]) ? grown >= SYSTEM_GROWN : share >= SINCE && grown >= GROWN) && grown > most) { best = who; most = grown; } });
  return best < 0 ? null : { name: names[best], done: [done[0][best], done[1][best]], all };
}

/** The changed durations and waits of a log with who took over the step that most of the change goes by before. */
export function* withHandsSlices(changes: LogChanges, traces: readonly Trace[], { table }: Pick<LogCases, "table">, { of, periods: when }: CasePeriods, periods: GroupOverview | null): Slices<LogChanges> {
  const spelled = (name: string) => { for (const { events } of traces) for (const { resource } of events) if (resource && plainName(resource) === name) return resource.trim(); return name; };
  const find = function* (step: number, usable: (period: number) => boolean, at: number, group: CaseGroup | null): Slices<{ hands?: NewHands }> {
    const found = yield* newHandsSlices(table, step, (index) => of[index] < 0 || !usable(of[index]) || group && !group.holds(index) ? -1 : of[index] < at ? 0 : 1);
    return found ? { hands: { ...found, step, name: spelled(found.name) } } : {};
  };
  const parts = [], times = [];
  for (const change of changes.parts) parts.push(change.reasons?.length ? { ...change, ...yield* find(change.reasons[0].to, (period) => change.periods[period].usable, change.at, change.group) } : change);
  for (const change of changes.times) times.push(change.value.kind === "time" ? { ...change, ...yield* find(change.value.to, (period) => change.periods[period].usable, change.at, change.group) } : change);
  // Round LM-C115: the wait of steps side by side is no time between two that follow each other: reading it as one ended Timing with an error.
  const whole = periods?.change, since = whole ? when.findIndex((period) => period.from === whole.from) : -1, counted = new Set(periods?.rows.filter((row) => !row.unfinished).map((row) => row.from));
  const { hands } = whole?.reasons.length && since > 0 ? yield* find(timeOf(periods!, whole.reasons[0].time).to, (period) => counted.has(when[period].from), since, null) : {};
  return { ...changes, parts, times, ...(hands ? { wholeHands: hands } : {}) };
}

/** " Since then “Concur Audit Bot” does 98% of “Approved by manager” there, none before." `there`: it is told of a part of the cases. */
export function handsText(hands: NewHands | undefined, names: readonly string[], there: boolean): string {
  if (!hands) return "";
  const { name, step, done, all } = hands;
  return ` Since then “${name}” does ${shareText(done[1], all[1])} of “${names[step]}”${there ? " there" : ""}, ${done[0] ? shareText(done[0], all[0]) : "none"} before.`;
}
