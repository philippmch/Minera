// Round QD: what sets each of many groups apart among cases as likely to be in it (as-many-steps.ts says why), for the groups side by side.
//
// "M00: 10.1 days on average, 1 day longer than the other cases" stood over a table in which every machine's cases took longer than all cases
// do together. Each case counts by how likely it was to come to the group's value: of those in the group by how likely not, of the others by
// how likely after all, so that the cases on both sides go through as many steps.

import { still } from "./as-many-steps";
import type { CaseGroup } from "./case-groups";
import { stepsIn } from "./lean-cases";
import { inChunks, type Slices } from "./slices";
import type { Trace } from "./types";

/** Something asked of each case: how long it took, or 1 where it ends with a step and 0 where not; NaN where it is not asked. */
export type Asked = (index: number) => number;

/**
 * For each group and each thing asked whether enough of the difference between its cases and the others is there among cases alike
 * (`holds[group * asked.length + place]`): enough of it that is `errors` standard errors by itself, or nearly all; null where the groups are not told apart by values of single steps.
 */
export function* alikeGroupsSlices(traces: readonly Trace[], names: number, groups: readonly CaseGroup[], asked: readonly Asked[], errors: number, only?: (index: number) => boolean): Slices<Uint8Array | null> {
  const width = groups.length, whose = groups.map((group) => group.inEvent);
  if (!width || whose.some((has) => !has)) return null;
  const size = traces.length, all = new Float64Array(names), own = new Float64Array(names * width), again = new Float64Array(width), pairs = new Float64Array(width), wouldBe = new Float64Array(width);
  const looked = (index: number) => !only || only(index);
  yield* inChunks(size, (from, to) => { for (let index = from; index < to; index++) {
    if (!looked(index)) continue;
    const steps = stepsIn(traces[index]);
    for (let at = 0; at < steps.length; at++) all[steps[at]]++;
    for (let group = 0; group < width; group++) if (groups[group].holds(index)) for (let at = 0; at < steps.length; at++) if (whose[group]!(index, at)) own[steps[at] * width + group]++;
  } });
  for (let step = 0; step < names; step++) for (let group = 0; group < width; group++) if (all[step]) own[step * width + group] /= all[step];
  // Who does one step of a case often does the next one as well.
  yield* inChunks(size, (from, to) => { for (let index = from; index < to; index++) {
    if (!looked(index)) continue;
    const steps = stepsIn(traces[index]);
    for (let group = 0; group < width; group++) if (groups[group].holds(index)) for (let at = 1, before = whose[group]!(index, 0); at < steps.length; at++) {
      const share = own[steps[at] * width + group], has = whose[group]!(index, at);
      if (before && share > 0) { pairs[group]++; again[group] += Number(has); wouldBe[group] += share; }
      before = has;
    }
  } });
  const anew = again.map((count, group) => pairs[group] > wouldBe[group] ? 1 - Math.min(1, Math.max(0, (count - wouldBe[group]) / (pairs[group] - wouldBe[group]))) : 1);
  // Of each group, thing asked and side: as they are the cases and their sum, and weighed the weights, their squares, and those with the value.
  const kinds = 7, sums = new Float64Array(width * asked.length * 2 * kinds), without = new Float64Array(width), values = new Float64Array(asked.length);
  yield* inChunks(size, (from, to) => { for (let index = from; index < to; index++) {
    if (!looked(index)) continue;
    let any = false;
    for (let place = 0; place < asked.length; place++) { values[place] = asked[place](index); if (!Number.isNaN(values[place])) any = true; }
    if (!any) continue;
    without.fill(1);
    const steps = stepsIn(traces[index]);
    for (let group = 0; group < width; group++) for (let at = 0, first = true; at < steps.length; at++) {
      const share = own[steps[at] * width + group];
      if (share) { without[group] *= 1 - share * (first ? 1 : anew[group]); first = false; }
    }
    for (let group = 0; group < width; group++) {
      const inside = groups[group].holds(index), weight = inside ? without[group] : 1 - without[group];
      for (let place = 0; place < asked.length; place++) {
        const value = values[place], at = ((group * asked.length + place) * 2 + Number(!inside)) * kinds;
        if (Number.isNaN(value)) continue;
        sums[at]++; sums[at + 1] += value;
        sums[at + 2] += weight; sums[at + 3] += weight * value;
        sums[at + 4] += weight * weight; sums[at + 5] += weight * weight * value; sums[at + 6] += weight * weight * value * value;
      }
    }
  } });
  const holds = new Uint8Array(width * asked.length);
  for (let entry = 0; entry < holds.length; entry++) {
    const [one, two] = [0, 1].map((side) => {
      const [cases, sum, weights, weighed, squares, byValue, byBoth] = sums.subarray((entry * 2 + side) * kinds, (entry * 2 + side + 1) * kinds), mean = weighed / weights;
      return { asIs: sum / cases, mean, error: Math.max(0, byBoth - 2 * mean * byValue + mean * mean * squares) / (weights * weights) };
    });
    const left = one.mean - two.mean, sure = Math.abs(left) / Math.sqrt(one.error + two.error);
    // One of many groups is a little apart by luck, and by its many steps the rest of the way.
    if (sure >= errors - 1 && still(one.asIs - two.asIs, left, sure >= errors)) holds[entry] = 1;
  }
  return holds;
}
