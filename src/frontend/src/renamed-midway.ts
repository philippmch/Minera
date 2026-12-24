// Round LM-C152: a step that got another name while the log goes on. Until March claims go through "Payment ordered", from
// April on through "Payout initiated", at the same place: the map showed two steps, and Timing and Compare told of a
// process that had changed. Names alone cannot tell it (step-names.ts finds "Prüfung" and "Pruefung" only); when each is
// used and what comes before and after it can.

import type { FlatCases } from "./flat-cases";
import { inChunks, sharedSlices, type Slices } from "./slices";

export interface RenamedStep {
  /** The names, as places in the table's. */
  from: number;
  to: number;
  /** The last time of the one and the first of the other (ms). */
  until: number;
  since: number;
  /** How often each was done. */
  times: readonly [number, number];
}

/** Times each name is used, at least. */
const USED = 20;
/** That one name is never used again, or was never used before, is no chance where this many more would have been expected. */
const EXPECTED = 12;
/** How far the steps before both, and those after both, are the same; and how alike the pace they are done at. */
const ALIKE = 0.6, PACE = 2;
/** Of the times of a name so many may come out of their time: the last cases before a change of forms. */
const STRAY = 0.05;
/** And so many are not looked at where the time between the two names is measured. */
const LAST_FEW = 0.02;

/** The steps that seem to be one under an old and a new name, the most used first. */
export const renamedMidwaySlices = (table: FlatCases): Slices<RenamedStep[]> => renamedOf(table, [], () => findRenamed(table));
const renamedOf = sharedSlices<RenamedStep[]>();

function* findRenamed({ names, offsets, steps, ends, ids }: FlatCases): Slices<RenamedStep[]> {
  const count = names.length, used = new Int32Array(count), first = new Float64Array(count).fill(Infinity), last = new Float64Array(count).fill(-Infinity);
  let start = Infinity, end = -Infinity;
  yield* inChunks(steps.length, (from, to) => { for (let at = from; at < to; at++) {
    const time = ends[at], step = steps[at];
    if (Number.isNaN(time)) continue;
    used[step]++;
    if (time < first[step]) first[step] = time;
    if (time > last[step]) last[step] = time;
    if (time < start) start = time;
    if (time > end) end = time;
  } });
  // Most logs end here: hardly a step begins or ends to be used while the log goes on.
  const known = names.map((_, step) => step).filter((step) => used[step] >= USED), pace = (step: number, span: number) => used[step] * span / Math.max(1, last[step] - first[step]);
  const old = known.filter((step) => pace(step, end - last[step]) >= EXPECTED), fresh = known.filter((step) => pace(step, first[step] - start) >= EXPECTED);
  const pairs = old.flatMap((from) => fresh.filter((to) => to !== from && first[to] > first[from] && last[to] > last[from] && first[to] > last[from] - 0.25 * (last[from] - first[from])).map((to) => ({ from, to })));
  if (!pairs.length) return [];
  yield;
  const asked = new Set(pairs.flatMap(({ from, to }) => [from, to])), before = new Map<number, Map<number, number>>(), after = new Map<number, Map<number, number>>(), times = new Map<number, number[]>(), own = new Map<number, Set<number>>();
  for (const step of asked) { before.set(step, new Map()); after.set(step, new Map()); times.set(step, []); own.set(step, new Set()); }
  const add = (counts: Map<number, number>, step: number) => counts.set(step, (counts.get(step) ?? 0) + 1);
  yield* inChunks(ids.length, (from, to) => { for (let index = from; index < to; index++) for (let at = offsets[index]; at < offsets[index + 1]; at++) {
    const step = steps[at];
    if (!asked.has(step)) continue;
    add(before.get(step)!, at > offsets[index] ? steps[at - 1] : -1);
    // A case that stopped there says nothing of what comes after.
    if (at + 1 < offsets[index + 1]) add(after.get(step)!, steps[at + 1]);
    if (!Number.isNaN(ends[at])) times.get(step)!.push(ends[at]);
    own.get(step)!.add(index);
  } });
  const found: RenamedStep[] = [], sum = (counts: Map<number, number>) => [...counts.values()].reduce((all, own) => all + own, 0);
  // The steps around it may have got new names as well: those are the same where they are a pair themselves.
  const other = new Map<number, Set<number>>();
  for (const { from, to } of pairs) other.set(from, (other.get(from) ?? new Set()).add(to));
  const alike = (a: Map<number, number>, b: Map<number, number>) => {
    const all = sum(a), every = sum(b);
    if (!all && !every) return 1;
    if (!all || !every) return 0;
    let shared = 0;
    for (const [step, times] of a) { let same = b.get(step) ?? 0; for (const name of other.get(step) ?? []) same += b.get(name) ?? 0; shared += Math.min(times / all, same / every); }
    return shared;
  };
  for (const { from, to } of pairs) {
    const [one, two] = [own.get(from)!, own.get(to)!], small = one.size < two.size ? one : two, large = small === one ? two : one;
    let both = 0;
    for (const index of small) if (large.has(index)) both++;
    if (both > STRAY * small.size) continue;
    // The one gives way to the other at one moment, but for a few strays.
    const until = quantile(times.get(from)!, 1 - LAST_FEW), since = quantile(times.get(to)!, LAST_FEW);
    if (quantile(times.get(to)!, STRAY) < quantile(times.get(from)!, 1 - STRAY)) continue;
    const paces = [used[from] / Math.max(1, until - first[from]), used[to] / Math.max(1, last[to] - since)];
    // Nor is there a long time between them in which neither is done, beside the few left out on each side (round LM-C154: of 400 uses those alone were more than the time allowed for).
    if (Math.max(...paces) > PACE * Math.min(...paces) || (since - until) * Math.max(...paces) > EXPECTED + LAST_FEW * (used[from] + used[to])) continue;
    if (alike(before.get(from)!, before.get(to)!) < ALIKE || alike(after.get(from)!, after.get(to)!) < ALIKE) continue;
    found.push({ from, to, until: last[from], since: first[to], times: [used[from], used[to]] });
  }
  found.sort((a, b) => b.times[0] + b.times[1] - a.times[0] - a.times[1]);
  // Each name is one step's: where two came for it, it was parted, not renamed.
  return found.filter((pair) => !found.some((another) => another !== pair && (another.from === pair.from || another.to === pair.to)));
}

function quantile(values: number[], share: number): number {
  const sorted = Float64Array.from(values).sort();
  return sorted[Math.min(sorted.length - 1, Math.max(0, Math.round(share * (sorted.length - 1))))];
}
