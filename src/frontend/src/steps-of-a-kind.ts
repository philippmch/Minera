// Round SZ: the steps that belong to one kind of case.
//
// A port's vet looks at meat: all of it, and nothing else. "58% of the cases with Type “Reefer” and Port of loading “Santos” go through “Veterinary check”, none of the others" and "100% of the cases with Type “Reefer” and Port of
// loading “Izmir” go through “Plant health check”" named the cold boxes meat and fruit come in, and where from, and were two of the three lines told of two things together. What decides is in a column of its own, and
// it is the process that it does.
import { NO_VALUE, saysOutcome } from "./case-columns";
import type { LogCases } from "./over-time";
import { inChunks, sharedSlices, type Slices } from "./slices";

/** The part of a value's cases that take its step at least, and of all others that do at most; and how many cases there must be on each side. */
const ITS_CASES = 0.97, OTHER_CASES = 0.01, FEWEST = 30;
/** The part of the other cases that must have another value there: a reason that is given as an order is cancelled stands in no other, and is not why it was. */
const FILLED_IN = 0.5;

const known = sharedSlices<ReadonlyMap<number, ReadonlySet<string>>>();
/** The steps (nearly) all cases with one value of a column take and next to no other, with the names of such columns. */
export const kindStepsSlices = ({ table, running }: Pick<LogCases, "table" | "running">): Slices<ReadonlyMap<number, ReadonlySet<string>>> => known(table.ids, [table.steps, table.columns, running], function* () {
  const { names, ids, offsets, steps, columns } = table, width = names.length, out = new Map<number, Set<string>>();
  // What a column says only once a step is done ("Reason"), or of how a case ended, is no reason for the step.
  const kinds = [...columns?.values() ?? []].filter(({ values, came, late, label }) => values.length > 1 && came === undefined && !late && !saysOutcome(label));
  if (!kinds.length) return out;
  const total = new Int32Array(width), seen = new Int32Array(width).fill(-1), cases = kinds.map(({ values }) => new Int32Array(values.length)), held = kinds.map(({ values }) => new Int32Array(values.length * width));
  let all = 0;
  yield* inChunks(ids.length, (from, to) => { for (let index = from; index < to; index++) {
    if (running[index]) continue;
    all++;
    for (let kind = 0; kind < kinds.length; kind++) if (kinds[kind].of[index] !== NO_VALUE) cases[kind][kinds[kind].of[index]]++;
    for (let at = offsets[index]; at < offsets[index + 1]; at++) {
      const step = steps[at];
      if (seen[step] === index) continue;
      seen[step] = index; total[step]++;
      for (let kind = 0; kind < kinds.length; kind++) if (kinds[kind].of[index] !== NO_VALUE) held[kind][kinds[kind].of[index] * width + step]++;
    }
  } });
  kinds.forEach(({ label }, kind) => { const filled = cases[kind].reduce((sum, one) => sum + one, 0); cases[kind].forEach((own, value) => {
    if (own < FEWEST || all - own < FEWEST || filled - own < FILLED_IN * (all - own)) return;
    for (let step = 0; step < width; step++) {
      const does = held[kind][value * width + step];
      if (does >= ITS_CASES * own && total[step] - does <= OTHER_CASES * (all - own)) out.set(step, (out.get(step) ?? new Set()).add(label));
    }
  }); });
  return out;
});

/** The part of all cases that may have a step of some kind of theirs, for what only these come to on that way to say nothing new. */
const MOST_KINDS = 0.5;
/**
 * The steps that (nearly) only follow such a step: samples are taken of meat and of fruit as a vet looks at them, and "11% of the cases with Type “Reefer” and Port of loading “Santos” or “Izmir” go through “Sample taken”,
 * none of the others" was told of where these come from.
 */
export function* followsKindSlices({ offsets, steps, names }: Pick<LogCases["table"], "offsets" | "steps" | "names">, kinds: ReadonlyMap<number, unknown>): Slices<ReadonlySet<number>> {
  const out = new Set<number>(), size = offsets.length - 1, width = names.length;
  if (!kinds.size) return out;
  const all = new Int32Array(width), after = new Int32Array(width), seen = new Int32Array(width).fill(-1);
  let some = 0;
  yield* inChunks(size, (from, to) => { for (let index = from; index < to; index++) {
    let looked = false;
    for (let at = offsets[index]; at < offsets[index + 1]; at++) {
      const step = steps[at];
      if (seen[step] === index) continue;
      seen[step] = index;
      if (kinds.has(step)) looked = true; else { all[step]++; if (looked) after[step]++; }
    }
    if (looked) some++;
  } });
  if (some <= MOST_KINDS * size) all.forEach((cases, step) => { if (cases >= FEWEST && after[step] >= ITS_CASES * cases) out.add(step); });
  return out;
}
