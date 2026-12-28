// Round LM-C114: who took over a step since the day its wait changed.
//
// "Since September small reports take 3.8 days less, 3.7 of them before “Approved by manager”": what happened is that a
// robot approves them from then on. A new system, a new team, a colleague who left: whoever does the step a wait ends with
// is often the reason that the wait is another, so it is told of it where most of the step changed hands at that time.
//
// Round LM-C261: and after whose work a step comes more often since then. "Since May 14% of the cases do “Rebuild” more than
// once, 6% before" is one test bench that has sent every third part back since a calibration, which stood three lines below by itself, without a date.
import type { CaseGroup } from "./case-groups";
import { errorsAmong } from "./chance";
import { sharesApart } from "./compare";
import type { FlatCases } from "./flat-cases";
import { timeOf, type GroupOverview } from "./group-overview";
import type { LogChanges } from "./log-changes";
import { FEWEST, type CasePeriods } from "./log-parts";
import type { LogCases } from "./over-time";
import { shareText } from "./share-words";
import { inChunks, type Slices } from "./slices";
import type { ShareChange } from "./share-changes";
import { Counts } from "./step-counts";
import { plainName, systemNamed } from "./system-work";
import type { Trace } from "./types";

export interface NewHands {
  step: number; name: string;
  /** Of how often the step was done before and since, by them. */
  done: readonly [number, number]; all: readonly [number, number];
}

/** Of the times `name` did `step`, before and since, how many led to more of a step, and the same of the others who do it. */
export interface MoreAfter { step: number; name: string; of: readonly [number, number]; held: readonly [number, number]; others: { of: readonly [number, number]; held: readonly [number, number] } }

/** Of a change after one person's work, how much of it there may be after the others', and the part of the whole it must account for. */
const ELSEWHERE = 0.25, MOST_OF_IT = 0.7;
/** People and steps asked at most. */
const MOST_ASKED = 40_000;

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

/** After whose work of which step `deed` comes more often since then, where nearly all of the change lies there: a step more cases come to, or do again. */
export function* moreAfterSlices({ people, offsets, steps, ids, names }: FlatCases, { deed, at, periods, behind }: Pick<ShareChange, "deed" | "at" | "periods" | "behind">, periodOf: CasePeriods["of"], running: Uint8Array): Slices<MoreAfter | null> {
  if (!people || deed.kind !== "through" && deed.kind !== "again" || !behind.length || people.names.length * names.length > MOST_ASKED) return null;
  const width = names.length, size = people.names.length * width, of = [new Counts(size), new Counts(size)], held = [new Counts(size), new Counts(size)], next = new Int32Array(width), again = deed.kind === "again";
  yield* inChunks(ids.length, (from, to) => { for (let index = from; index < to; index++) {
    const period = periodOf[index];
    if (period < 0 || !periods[period].usable || running[index]) continue;
    const side = period < at ? 0 : 1, begin = offsets[index];
    // Whether the step comes after each one, before that one is done once more; of a step done again, only once it was done.
    let first = begin, comes = -1;
    while (first < offsets[index + 1] && steps[first] !== deed.step) first++;
    next.fill(-1);
    for (let place = offsets[index + 1] - 1; place >= (again ? first : begin); place--) {
      const step = steps[place], who = people.of[place];
      if (who >= 0) { const doer = who * width + step; of[side].add(doer); if (comes >= 0 && (next[step] < 0 || comes <= next[step])) held[side].add(doer); }
      next[step] = place;
      if (step === deed.step) comes = place;
    }
  } });
  const all = [0, 1].map(() => new Float64Array(width)), came = [0, 1].map(() => new Float64Array(width));
  for (const side of [0, 1]) { for (const [doer, count] of of[side]) all[side][doer % width] += count; for (const [doer, count] of held[side]) came[side][doer % width] += count; }
  const asked = [...of[1]].filter(([doer, count]) => count >= FEWEST && of[0].get(doer) >= FEWEST), errors = errorsAmong(Math.max(1, asked.length));
  let best: MoreAfter | null = null, widest = 0;
  for (const [doer] of asked) {
    const step = doer % width, own = [0, 1].map((side) => of[side].get(doer)), did = [0, 1].map((side) => held[side].get(doer)), rest = [0, 1].map((side) => all[side][step] - own[side]), others = [0, 1].map((side) => came[side][step] - did[side]);
    if (Math.min(...rest) < FEWEST || !sharesApart(did[1], own[1], did[0], own[0], errors) || !sharesApart(did[1], own[1], others[1], rest[1], errors)) continue;
    const rise = did[1] / own[1] - did[0] / own[0], beside = others[1] / rest[1] - others[0] / rest[0];
    if (rise <= 0 || Math.abs(beside) >= ELSEWHERE * rise || rise * own[1] < MOST_OF_IT * (rise * own[1] + Math.max(0, beside) * rest[1]) || rise * own[1] < 0.5 * behind.length || rise <= widest) continue;
    widest = rise;
    best = { step, name: people.spelled?.[Math.floor(doer / width)] ?? people.names[Math.floor(doer / width)], of: [own[0], own[1]], held: [did[0], did[1]], others: { of: [rest[0], rest[1]], held: [others[0], others[1]] } };
  }
  return best;
}

/** " That comes from Bench 2: it follows “Bench test” there in 36% of the times since then, 5% before; after the others in 6%, as before." */
export function moreAfterText({ step, name, of, held, others }: MoreAfter, names: readonly string[]): (string | { b: string })[] {
  const share = (from: { of: readonly [number, number]; held: readonly [number, number] }, side: 0 | 1) => from.held[side] ? shareText(from.held[side], from.of[side]) : "none", now = share(others, 1), then = share(others, 0);
  return [" That comes after ", { b: `“${names[step]}” by ${name}` }, `: ${share({ of, held }, 1)} of the times since then, ${share({ of, held }, 0)} before; after the others ${now}, ${now === then ? "as" : then} before.`];
}

/** The changed durations and waits of a log with who took over the step that most of the change goes by before. */
export function* withHandsSlices(changes: LogChanges, traces: readonly Trace[], { table, running }: Pick<LogCases, "table" | "running">, { of, periods: when }: CasePeriods, periods: GroupOverview | null): Slices<LogChanges> {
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
  const steps = [];
  for (const change of changes.steps) {
    const after = !change.group && !change.within && !change.limit && !change.replaces && !change.origins?.length && change.held[1] * change.cases[0] > change.held[0] * change.cases[1] ? yield* moreAfterSlices(table, change, of, running) : null;
    steps.push(after ? { ...change, after: { ...after, name: spelled(after.name) } } : change);
  }
  return { ...changes, parts, times, steps, ...(hands ? { wholeHands: hands } : {}) };
}

/** " Since then “Concur Audit Bot” does 98% of “Approved by manager” there, none before." `there`: it is told of a part of the cases. */
export function handsText(hands: NewHands | undefined, names: readonly string[], there: boolean): string {
  if (!hands) return "";
  const { name, step, done, all } = hands;
  return ` Since then “${name}” does ${shareText(done[1], all[1])} of “${names[step]}”${there ? " there" : ""}, ${done[0] ? shareText(done[0], all[0]) : "none"} before.`;
}
