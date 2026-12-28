// Round LM-C128: a limit that moved, as one of the changes of a log.
//
// Since May the second approval is for loans of 15,000 or more, not of 10,000. "What changed" said it as "none of the
// cases with an amount of 10,000 to 14,999 go through it, all before; of the other cases 27% do, 49% before" and as "34%
// of the cases go through it since September, 74% before": both true, and neither what somebody decided.
import type { AttributeBreakdown } from "./attribute-breakdown";
import type { CaseGroup } from "./case-groups";
import { RUNNING } from "./case-target";
import { FEWEST, UNFINISHED, type CasePeriods } from "./log-parts";
import type { LogCases } from "./over-time";
import type { PartChange } from "./part-changes";
import type { ShareChange } from "./share-changes";
import { inChunks, type Slices } from "./slices";
import { bandWords, belowWords, fromWords } from "./number-bands";
import { movedMonth, movedWords } from "./step-limits";
import type { Trace } from "./types";
import type { ValueChange } from "./value-changes";

/** Limits told of at most. */
const TOLD = 2;
/** Of the cases with one of two steps, the share that has both, in one order. */
const ALIKE = 0.95;

/**
 * The limits that moved during the log, each with how many of the cases go through its step before and since.
 * Round LM-C138: and those that came: since November whatever is worth 50,000 or more goes to a committee nobody went to
 * before. That was told as "91% of the cases with Procedure “Open” go through it", of the column that says nearly the same.
 */
export function* limitChangeSlices(traces: readonly Trace[], { table, running }: Pick<LogCases, "table" | "running">, breakdowns: readonly AttributeBreakdown[], { periods, of, recent }: CasePeriods): Slices<ShareChange[]> {
  // The period a day lies in, by the first days of all of them.
  const periodOf = (day: number) => periods.reduce((last, { from }, place) => from && Date.parse(from) <= day + 7 * 86_400_000 ? place : last, 0);
  const { offsets, steps } = table, found: ShareChange[] = [], told: { key: string; from: number; was?: number; since: number }[] = [], moved = breakdowns.flatMap(({ key, limits = [], values }) => limits.flatMap((limit) => limit.since === undefined ? [] : [{ ...limit, key, since: limit.since, years: Boolean(values[0]?.band?.years) }]));
  for (const { key, step, from, above, was, since, first, years } of moved) {
    if (found.some(({ deed, limit }) => deed.kind === "through" && (deed.step === step || limit!.twin === step))) continue;
    // Round LM-C254: "“Assessor ordered” is for cases with amount of 3,000 or more" and then the same of “Damage assessed”, which the same cases go on to, took two of the first places.
    const place = found.findIndex(({ deed, limit }, index) => limit!.twin === undefined && told[index].key === key && told[index].from === from && told[index].was === was && told[index].since === since && deed.kind === "through" && twins(table, deed.step, step) !== null);
    if (place >= 0) {
      const { deed, limit } = found[place], other = (deed as { step: number }).step, before = twins(table, other, step)!;
      found[place] = { ...found[place], deed: { kind: "through", step: before ? other : step }, limit: { ...limit!, twin: before ? step : other } };
      continue;
    }
    if (found.length === TOLD) continue;
    const all = periods.map(() => 0), open = periods.map(() => 0), held = periods.map(() => 0), day = movedMonth(since) ?? since;
    let at = periods.length;
    yield* inChunks(of.length, (start, to) => { for (let index = start; index < to; index++) {
      const period = of[index];
      if (period < 0) continue;
      all[period]++;
      let does = false;
      for (let place = offsets[index]; place < offsets[index + 1] && !does; place++) does = steps[place] === step;
      if (does) held[period]++; else if (running[index] === RUNNING) open[period]++;
      if (period < at && Date.parse(traces[index].events[0]?.timestamp ?? "") >= day) at = period;
    } });
    const usable = periods.map((_, period) => all[period] > 0 && open[period] < UNFINISHED * all[period] && !recent?.[period]);
    // Whoever still runs without the step may yet come to it.
    const sides = (value: (period: number) => number) => [0, 1].map((side) => periods.reduce((sum, _, period) => sum + (usable[period] && Number(period >= at) === side ? value(period) : 0), 0)) as unknown as readonly [number, number], cases = sides((period) => all[period] - open[period]);
    if (at === periods.length || Math.min(...cases) < FEWEST) continue;
    const range = (value: number) => bandWords(above ? fromWords(value, years) : belowWords(value, years));
    told.push({ key, from, was, since });
    found.push({
      deed: { kind: "through", step }, group: null, since: periods[at].name, from: periods[at].from ?? "", cases, held: sides((period) => held[period]), others: null, instead: null, at, behind: new Int32Array(0),
      periods: periods.map((period, place) => ({ name: period.name.short, cases: all[place] - open[place], held: held[place], usable: usable[place] })),
      limit: { key, range: range(from), since: movedWords(since), before: was === undefined ? null : `${range(was)}${first ? ` from ${movedWords(first.since)} on, and ${range(first.was)} until then` : ""}`,
        moves: [was === undefined ? { low: above ? from : -Infinity, high: above ? Infinity : from, at, since: null } : { low: Math.min(from, was), high: Math.max(from, was), at, since: null }, ...(first && was !== undefined ? [{ low: Math.min(was, first.was), high: Math.max(was, first.was), at: periodOf(first.since), since: movedWords(first.since) }] : [])] },
    });
  }
  return found;
}

/** Round LM-C254: whether two steps are done in the same cases, one of them always first: true where `a` is; null where they are two things. */
function twins({ offsets, steps }: LogCases["table"], a: number, b: number): boolean | null {
  let either = 0, both = 0, first = 0;
  for (let index = 0; index + 1 < offsets.length; index++) {
    const own = steps.subarray(offsets[index], offsets[index + 1]), one = own.indexOf(a), other = own.indexOf(b);
    if (one >= 0 || other >= 0) either++;
    if (one >= 0 && other >= 0) { both++; if (one < other) first++; }
  }
  return both < ALIKE * either ? null : first >= ALIKE * both ? true : first <= (1 - ALIKE) * both ? false : null;
}

/** Whether a change says no more than that a limit moved: fewer cases go through its step, or those between the two limits do not. Of a step that came with its limit whoever goes through it does for that. */
export const ofLimit = (change: ShareChange, limits: readonly ShareChange[]): boolean => {
  const { deed, group, at } = change;
  return (deed.kind === "through" || deed.kind === "again") && limits.some((other) => other.deed.kind === "through" && (other.deed.step === deed.step || other.limit!.twin === deed.step) && (!group || group.name.words.startsWith(`cases with ${other.limit!.key} `) || other.limit!.before === null && Math.abs(other.at - at) <= 1));
};

/**
 * Round LM-C129: what a limit that moved comes to. "Since May cases with Amount in 10,000 – 14,999 take 2.4 days less" stood
 * below the limit as a finding of its own; it is what became of the cases the step is no longer for, and is said with it.
 */
export function withSpared<Changes extends { steps: readonly ShareChange[]; parts: readonly PartChange[]; times: readonly ValueChange[] }>(changes: Changes): Changes {
  const { steps, parts, times } = changes, moved = steps.flatMap(({ limit }) => limit ? [limit] : []);
  if (!moved.length) return changes;
  const moveOf = (limit: ShareLimit, { group, at }: { group: CaseGroup | null; at: number }) => {
    const { band, name } = group ?? {};
    // A range may end just beyond the limit: none of its cases need lie there.
    return band && name!.words.startsWith(`cases with ${limit.key} `) ? limit.moves.find((move) => band.min >= move.low && band.max < move.high && Math.abs(move.at - at) <= 1) : undefined;
  };
  const isTold = (change: { group: CaseGroup | null; at: number }) => moved.some((limit) => moveOf(limit, change));
  return { ...changes, parts: parts.filter((part) => !isTold(part)), times: times.filter((time) => !isTold(time)), steps: steps.map((step) => {
    const { limit } = step, spared = limit ? parts.flatMap((part) => { const move = moveOf(limit, part); return move ? [{ words: part.group.name.words, since: move.since, mean: part.mean }] : []; }) : [];
    return spared.length ? { ...step, limit: { ...limit!, spared } } : step;
  }) };
}
type ShareLimit = NonNullable<ShareChange["limit"]>;
