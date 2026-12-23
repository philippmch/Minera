// Round LM-C128: a limit that moved, as one of the changes of a log.
//
// Since May the second approval is for loans of 15,000 or more, not of 10,000. "What changed" said it as "none of the
// cases with an amount of 10,000 to 14,999 go through it, all before; of the other cases 27% do, 49% before" and as "34%
// of the cases go through it since September, 74% before": both true, and neither what somebody decided.
import type { AttributeBreakdown } from "./attribute-breakdown";
import { RUNNING } from "./case-target";
import { FEWEST, UNFINISHED, type CasePeriods } from "./log-parts";
import type { LogCases } from "./over-time";
import type { ShareChange } from "./share-changes";
import { inChunks, type Slices } from "./slices";
import { limitText, movedMonth, movedWords } from "./step-limits";
import type { Trace } from "./types";

/** Limits told of at most. */
const TOLD = 2;

/** The limits that moved during the log, each with how many of the cases go through its step before and since. */
export function* limitChangeSlices(traces: readonly Trace[], { table, running }: Pick<LogCases, "table" | "running">, breakdowns: readonly AttributeBreakdown[], { periods, of, recent }: CasePeriods): Slices<ShareChange[]> {
  const { offsets, steps } = table, found: ShareChange[] = [], moved = breakdowns.flatMap(({ key, limits = [] }) => limits.flatMap((limit) => limit.since === undefined || limit.was === undefined ? [] : [{ ...limit, key, was: limit.was, since: limit.since }]));
  for (const { key, step, from, above, was, since, first } of moved) {
    if (found.length === TOLD || found.some(({ deed }) => deed.kind === "through" && deed.step === step)) continue;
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
    const range = (value: number) => above ? `of ${limitText(value)} or more` : `under ${limitText(value)}`;
    found.push({
      deed: { kind: "through", step }, group: null, since: periods[at].name, from: periods[at].from ?? "", cases, held: sides((period) => held[period]), others: null, instead: null, at, behind: new Int32Array(0),
      periods: periods.map((period, place) => ({ name: period.name.short, cases: all[place] - open[place], held: held[place], usable: usable[place] })),
      limit: { key, range: range(from), since: movedWords(since), before: `${range(was)}${first ? ` from ${movedWords(first.since)} on, and ${range(first.was)} until then` : ""}` },
    });
  }
  return found;
}

/** Whether a change says no more than that a limit moved: fewer cases go through its step, or those between the two limits do not. */
export const ofLimit = (change: ShareChange, limits: readonly ShareChange[]): boolean => {
  const { deed, group } = change;
  return (deed.kind === "through" || deed.kind === "again") && limits.some((other) => other.deed.kind === "through" && other.deed.step === deed.step && (!group || group.name.words.startsWith(`cases with ${other.limit!.key} `)));
};
