// Round LM-C124: which steps on the way go with how the cases end.
//
// A bank's changes are cancelled where they were put off first: 35% of those that went through "Rescheduled", 5% of those
// that did not. The board of ends told of columns only, and that is not in one. A step every case takes on the way to an
// end ("Implement" before "Closed") says nothing, so a step is held against the cases that came as far, to the step it
// mostly follows, and went on without it; one done again, against the cases that did it once. Round LM-C125: and against
// those only that were still open for as long: a reminder goes to whoever has not answered yet (decided-cases.ts).
import type { FlatCases } from "./flat-cases";
import { inChunks, type Slices } from "./slices";
import { ascending, orderOf } from "./sorted";
import { Counts } from "./step-counts";

/** A step, or doing it more than once, and the cases with (1) and without it (0) that can be held against each other; -1 for all others. */
export interface EndStep {
  step: number;
  again: boolean;
  /** The cases that are over, by how they end, with the step and without it, and those that still run. */
  cases: readonly [without: readonly number[], withIt: readonly number[]];
  open: readonly [without: number, withIt: number];
  side: (index: number) => number;
  /** Round LM-C125: cases were held against those only that were still open as long after the step before (seconds), as many others were settled by then; null where that leaves (nearly) all. */
  waited: number | null;
  /** How often cases come to each end that went on without the step and stood as long at the step before it, case by case; null where they cannot be held so. */
  matched: readonly number[] | null;
  /** Round LM-C198: all cases without it, also those settled before that. */
  everyone: readonly number[];
}

/** Steps looked at: those most cases take. */
const LOOKED = 60;

/** Round LM-C278: how many steps back the cases that go on without a step are looked for, and how few of them, beside those with it, are none. */
const STEPS_BACK = 3, NOBODY = 0.02;

/** Of the waits for a step, the share that is shorter than what the others must have been open for. */
const SOONEST = 0.1;
/** The others settled before that, for it to be said. */
const SAID = 0.05;

/** The part of a step's cases that must come to an end's step after it for that to be where they are settled. */
const LEADS_THERE = 0.9;

/** `of`: how each case ends, a place below `width`, or -1 for one that still runs; `given`: the steps they end with. */
export function* endStepSlices({ names, offsets, steps, ends, ids }: FlatCases, of: ArrayLike<number>, width: number, fewest: number, decided: Float64Array | null = null, given: readonly number[] = []): Slices<EndStep[]> {
  const size = ids.length, count = names.length;
  const through = new Int32Array(count), again = new Int32Array(count), last = new Int32Array(count), seen = new Int32Array(count).fill(-1), times = new Int32Array(count);
  const before = new Counts(count * count);
  yield* inChunks(size, (from, to) => { for (let index = from; index < to; index++) {
    for (let at = offsets[index]; at < offsets[index + 1]; at++) {
      const step = steps[at];
      if (seen[step] === index) { if (++times[step] === 2) again[step]++; continue; }
      seen[step] = index; times[step] = 1; through[step]++;
      if (at > offsets[index]) before.add(steps[at - 1] * count + step);
    }
    if (of[index] >= 0 && offsets[index + 1] > offsets[index]) last[steps[offsets[index + 1] - 1]]++;
  } });
  const follows = new Int32Array(count).fill(-1), most = new Int32Array(count);
  for (const [key, cases] of before) { const step = key % count; if (cases > most[step]) { most[step] = cases; follows[step] = Math.floor(key / count); } }
  // Where most of its cases end with it, it is the end and not on the way to one.
  const looked = names.map((_, step) => step).filter((step) => through[step] >= fewest && last[step] < 0.5 * through[step]).sort((a, b) => through[b] - through[a]).slice(0, LOOKED);
  const items = looked.flatMap((step) => [...follows[step] >= 0 ? [{ step, again: false }] : [], ...again[step] >= fewest ? [{ step, again: true }] : []]);
  // Round LM-C278: blood is taken before most operations and before nothing else: nobody goes on from there without one. Held against an operation are the cases that came to the step before that.
  for (let tries = 0; tries < STEPS_BACK; tries++) {
    const asked = looked.filter((step) => follows[step] >= 0 && follows[follows[step]] >= 0 && follows[follows[step]] !== step && most[step] < 0.95 * through[step]), without = new Int32Array(count);
    if (!asked.length) break;
    seen.fill(-1);
    yield* inChunks(size, (from, to) => { for (let index = from; index < to; index++) {
      for (let at = offsets[index]; at < offsets[index + 1]; at++) seen[steps[at]] = index;
      for (const step of asked) if (seen[step] !== index && seen[follows[step]] === index) without[step]++;
    } });
    const back = asked.filter((step) => without[step] < Math.min(fewest, NOBODY * through[step]));
    if (!back.length) break;
    const from = follows.slice();
    for (const step of back) follows[step] = from[from[step]];
  }
  // From the step before to the step, and to where it was settled how a case without it ends: only what was open as long is held against it.
  const first = (index: number, step: number) => { for (let at = offsets[index]; at < offsets[index + 1]; at++) if (steps[at] === step) return ends[at]; return NaN; };
  const least = new Float64Array(items.length).fill(-Infinity), matched: (number[] | null)[] = items.map(() => null), waited: (number | null)[] = items.map(() => null);
  // Round LM-C178: "87% of the cases going through “Digging” end with “Activation”, 64% of those that were open as long without it": every
  // installation comes to the activation, and those with a fault repaired after it seemed to be open for the days until then. Where (nearly)
  // all come there, with the step and without it, how they end is open until then, and each is held against all of the others.
  const alsoThere = items.map(() => new Float64Array(given.length)), around = items.map(() => new Float64Array(given.length + 1));
  if (decided && given.length) yield* inChunks(size, (from, to) => { for (let index = from; index < to; index++) if (of[index] >= 0) for (let place = 0; place < items.length; place++) {
    const took = first(index, items[place].step);
    if (!Number.isNaN(took)) { for (let end = 0; end < given.length; end++) if (first(index, given[end]) >= took) alsoThere[place][end]++; }
    else if (!Number.isNaN(first(index, follows[items[place].step]))) { around[place][given.length]++; for (let end = 0; end < given.length; end++) if (!Number.isNaN(first(index, given[end]))) around[place][end]++; }
  } });
  const openToAll = items.map(({ step }, place) => given.some((end, at) => end !== step && alsoThere[place][at] >= LEADS_THERE * through[step] && around[place][at] >= LEADS_THERE * around[place][given.length]));
  const leadsTo = items.map(({ step }, place) => given.filter((end, at) => end !== step && alsoThere[place][at] >= LEADS_THERE * through[step]));
  const settled = (index: number, place: number) => leadsTo[place].reduce((soonest, end) => { const came = first(index, end); return came < soonest ? came : soonest; }, decided![index]);
  // The steps that come right before each often enough.
  const passes = items.map(({ step }) => new Set(names.map((_, from) => from).filter((from) => from !== step && before.get(from * count + step) >= 0.05 * through[step])));
  if (decided) for (let place = 0; place < items.length; place++) {
    const { step, again: twice } = items[place], from = follows[step], waits: number[] = [], opens: number[] = [];
    if (twice || openToAll[place]) continue;
    // How long each case stood at the step before it went on to this one, and those without it at each of their steps.
    const taken = new Map<number, number[]>(), stood = new Map<number, { waits: number[]; ends: number[] }>();
    yield* inChunks(size, (start, stop) => { for (let index = start; index < stop; index++) {
      if (of[index] < 0) continue;
      const came = first(index, from), took = first(index, step);
      if (!Number.isNaN(came)) { if (Number.isNaN(took)) opens.push(settled(index, place) - came); else if (took >= came) waits.push(took - came); }
      for (let at = offsets[index] + 1; at < offsets[index + 1]; at++) {
        const before = steps[at - 1], wait = ends[at] - ends[at - 1];
        if (steps[at] === step && !Number.isNaN(took)) { const own = taken.get(before); if (Number.isNaN(wait)) break; if (own) own.push(wait); else taken.set(before, [wait]); break; }
        if (Number.isNaN(took) && !Number.isNaN(wait) && passes[place].has(before)) { const own = stood.get(before); if (own) { own.waits.push(wait); own.ends.push(of[index]); } else stood.set(before, { waits: [wait], ends: [of[index]] }); }
      }
    } });
    if (waits.length < fewest || opens.length < fewest) continue;
    const soonest = ascending(waits)[Math.floor(SOONEST * waits.length)], shares = new Array<number>(width).fill(0);
    least[place] = soonest;
    if (opens.filter((until) => until < soonest).length >= SAID * opens.length) waited[place] = soonest / 1000;
    let held = 0;
    for (const [before, own] of taken) {
      // The longest first.
      const open = stood.get(before), order = open ? orderOf(open.waits).reverse() : [], sums = new Array<number>(width).fill(0);
      let at = 0;
      for (const wait of ascending(own).reverse()) {
        while (at < order.length && open!.waits[order[at]] >= wait) sums[open!.ends[order[at++]]]++;
        if (at >= 5) { held++; for (let end = 0; end < width; end++) shares[end] += sums[end] / at; }
      }
    }
    if (held >= 0.5 * waits.length) matched[place] = shares.map((sum) => sum / held);
  }
  const logEnd = decided ? ends.reduce((most, time) => time > most ? time : most, -Infinity) : NaN;
  // Settled before the others came to the step; one that still runs, where it came to the step before too recently.
  const soon = (index: number, place: number) => least[place] > 0 && first(index, follows[items[place].step]) + least[place] > (of[index] >= 0 ? settled(index, place) : logEnd);
  const counts = items.map(() => ({ cases: [new Array<number>(width).fill(0), new Array<number>(width).fill(0)] as const, open: [0, 0] as [number, number], everyone: new Array<number>(width).fill(0) }));
  seen.fill(-1);
  yield* inChunks(size, (from, to) => { for (let index = from; index < to; index++) {
    for (let at = offsets[index]; at < offsets[index + 1]; at++) { const step = steps[at]; if (seen[step] === index) times[step]++; else { seen[step] = index; times[step] = 1; } }
    for (let place = 0; place < items.length; place++) {
      const { step, again: twice } = items[place], took = seen[step] === index;
      if (twice ? !took : !took && seen[follows[step]] !== index) continue;
      const one = twice ? Number(times[step] > 1) : Number(took);
      if (!one && of[index] >= 0) counts[place].everyone[of[index]]++;
      if (!one && soon(index, place)) continue;
      if (of[index] >= 0) counts[place].cases[one][of[index]]++; else counts[place].open[one]++;
    }
  } });
  return items.map(({ step, again: twice }, place) => ({ step, again: twice, ...counts[place], waited: waited[place], matched: matched[place], side: (index) => {
    let found = 0, came = false;
    for (let at = offsets[index]; at < offsets[index + 1]; at++) { if (steps[at] === step) found++; else if (steps[at] === follows[step]) came = true; }
    return twice ? found ? Number(found > 1) : -1 : found ? 1 : came && !soon(index, place) ? 0 : -1;
  } }));
}
