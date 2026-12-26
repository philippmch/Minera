// Round LM-C218: values that mark one time a step was done, not the case.
//
// A chip maker's lot history has a "HoldCode" on the one etch in thirty a lot was held before, for two days and a half. As each
// lot had one code at most it was read as something of the lot, and held against its first etch, mostly another one: nothing
// was told. And where a column knows a single value ("Blocked": yes, or nothing) the cases that have it were held against the
// others that have it, of which there are none.
import type { AttributeBreakdown } from "./attribute-breakdown";
import { cellAt } from "./lean-cases";
import { codedEvents } from "./event-codes";
import { inChunks, type Slices } from "./slices";
import type { Trace } from "./types";

export interface Marks {
  /** The cases with a value mostly do that step at other times without one: which time it was says more than which case. */
  oneTime: boolean;
  /** The steps it stands on are done by most cases without it: having none is no matter of never coming there. */
  usualSteps: boolean;
}

/** Columns looked at: those most cases have no value in; the part of a column's cases that do the step without it as well; and of a step's events without it. */
const FEW = 0.5, AGAIN = 0.5, WITHOUT = 0.6;
const known = new WeakMap<readonly Trace[], Map<string, Marks>>();

const asked = (entry: AttributeBreakdown, size: number): boolean => entry.level === "event" && entry.perCase && !entry.dates && !entry.list && !entry.restates && entry.cases > 0 && entry.cases < FEW * size;

/** What each column that few cases have a value in marks. */
export function* marksSlices(traces: readonly Trace[], columns: readonly AttributeBreakdown[]): Slices<ReadonlyMap<string, Marks>> {
  let marks = known.get(traces);
  if (!marks) known.set(traces, marks = new Map());
  const keys = columns.filter((entry) => asked(entry, traces.length) && !marks.has(entry.key)).map(({ key }) => key);
  if (!keys.length) return marks;
  const coded = codedEvents(traces, keys), ofStep: number[] = [];
  const tallies = keys.map((key) => ({ key, codes: coded?.columns.get(key)?.codes, on: [] as number[], cases: 0, again: 0 }));
  yield* inChunks(traces.length, (from, to) => { for (let index = from; index < to; index++) {
    const events = coded ? null : traces[index].events, first = coded ? coded.starts[index] : 0, count = coded ? coded.starts[index + 1] - first : events!.length;
    const stepAt = (at: number) => coded ? coded.steps[first + at] : events![at].activity;
    for (let at = 0; at < count; at++) ofStep[stepAt(at)] = (ofStep[stepAt(at)] ?? 0) + 1;
    for (const tally of tallies) {
      const holds = (at: number) => tally.codes ? tally.codes[first + at] !== 0 : !!cellAt((events ?? traces[index].events)[at], tally.key);
      const steps = new Set<number>();
      for (let at = 0; at < count; at++) if (holds(at)) { const step = stepAt(at); steps.add(step); tally.on[step] = (tally.on[step] ?? 0) + 1; }
      if (!steps.size) continue;
      tally.cases++;
      for (let at = 0; at < count; at++) if (steps.has(stepAt(at)) && !holds(at)) { tally.again++; break; }
    }
  } });
  for (const { key, on, cases, again } of tallies) {
    let events = 0, held = 0;
    on.forEach((count, step) => { events += ofStep[step]; held += count; });
    marks.set(key, { oneTime: cases > 0 && again >= AGAIN * cases, usualSteps: events > 0 && events - held >= WITHOUT * events });
  }
  return marks;
}
