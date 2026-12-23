// Round LM-C124: which steps on the way go with how the cases end.
//
// A bank's changes are cancelled where they were put off first: 35% of those that went through "Rescheduled", 5% of those
// that did not. The board of ends told of columns only, and that is not in one. A step every case takes on the way to an
// end ("Implement" before "Closed") says nothing, so a step is held against the cases that came as far, to the step it
// mostly follows, and went on without it; one done again, against the cases that did it once.
import type { FlatCases } from "./flat-cases";
import { inChunks, type Slices } from "./slices";

/** A step, or doing it more than once, and the cases with (1) and without it (0) that can be held against each other; -1 for all others. */
export interface EndStep {
  step: number;
  again: boolean;
  /** The cases that are over, by how they end, with the step and without it, and those that still run. */
  cases: readonly [without: readonly number[], withIt: readonly number[]];
  open: readonly [without: number, withIt: number];
  side: (index: number) => number;
}

/** Steps looked at: those most cases take. */
const LOOKED = 60;

/** `of`: how each case ends, a place below `width`, or -1 for one that still runs. */
export function* endStepSlices({ names, offsets, steps, ids }: FlatCases, of: ArrayLike<number>, width: number, fewest: number): Slices<EndStep[]> {
  const size = ids.length, count = names.length;
  const through = new Int32Array(count), again = new Int32Array(count), last = new Int32Array(count), seen = new Int32Array(count).fill(-1), times = new Int32Array(count);
  const before = new Map<number, number>();
  yield* inChunks(size, (from, to) => { for (let index = from; index < to; index++) {
    for (let at = offsets[index]; at < offsets[index + 1]; at++) {
      const step = steps[at];
      if (seen[step] === index) { if (++times[step] === 2) again[step]++; continue; }
      seen[step] = index; times[step] = 1; through[step]++;
      if (at > offsets[index]) { const key = steps[at - 1] * count + step; before.set(key, (before.get(key) ?? 0) + 1); }
    }
    if (of[index] >= 0 && offsets[index + 1] > offsets[index]) last[steps[offsets[index + 1] - 1]]++;
  } });
  const follows = new Int32Array(count).fill(-1), most = new Int32Array(count);
  for (const [key, cases] of before) { const step = key % count; if (cases > most[step]) { most[step] = cases; follows[step] = Math.floor(key / count); } }
  // Where most of its cases end with it, it is the end and not on the way to one.
  const looked = names.map((_, step) => step).filter((step) => through[step] >= fewest && last[step] < 0.5 * through[step]).sort((a, b) => through[b] - through[a]).slice(0, LOOKED);
  const items = looked.flatMap((step) => [...follows[step] >= 0 ? [{ step, again: false }] : [], ...again[step] >= fewest ? [{ step, again: true }] : []]);
  const counts = items.map(() => ({ cases: [new Array<number>(width).fill(0), new Array<number>(width).fill(0)] as const, open: [0, 0] as [number, number] }));
  seen.fill(-1);
  yield* inChunks(size, (from, to) => { for (let index = from; index < to; index++) {
    for (let at = offsets[index]; at < offsets[index + 1]; at++) { const step = steps[at]; if (seen[step] === index) times[step]++; else { seen[step] = index; times[step] = 1; } }
    for (let place = 0; place < items.length; place++) {
      const { step, again: twice } = items[place], took = seen[step] === index;
      if (twice ? !took : !took && seen[follows[step]] !== index) continue;
      const one = twice ? Number(times[step] > 1) : Number(took);
      if (of[index] >= 0) counts[place].cases[one][of[index]]++; else counts[place].open[one]++;
    }
  } });
  return items.map(({ step, again: twice }, place) => ({ step, again: twice, ...counts[place], side: (index) => {
    let found = 0, came = false;
    for (let at = offsets[index]; at < offsets[index + 1]; at++) { if (steps[at] === step) found++; else if (steps[at] === follows[step]) came = true; }
    return twice ? found ? Number(found > 1) : -1 : found ? 1 : came ? 0 : -1;
  } }));
}
