// Round LM-C171: at which hours, on which weekdays and in which days of the month a step was done, and what came of it later.
//
// Of changes to databases 45% were rolled back where they were put in at a weekend, 7% on other days; of releases 38% led to an
// incident where they went out on a Friday afternoon. What cases come to was held against when they started (week-times.ts), and
// against their columns and who did a step (combined-causes.ts), but a case that starts on a Tuesday is put in at any time.
//
// Read here is the first time each case comes to a step: a case that comes to it again has been there at more of them.
import { inChunks, type Slices } from "./slices";
import type { FlatCases } from "./flat-cases";

/** Steps by when they are first done, and steps that come after (or the same one again) in the cases that are over. */
export interface MomentTally {
  /** The steps whose time is looked at. */
  moments: readonly number[];
  /** Where each case first comes to each of them, by case and then by step; -1 where it does not. */
  first: Int32Array;
  /** By step and place (the hour, the day): how many cases, and by step, place and what comes later how many come to that. */
  cases: Float64Array;
  held: Float64Array;
  /** By step and what comes later: the cases that come to both, and those of them where the later one came first already. */
  both: Float64Array;
  turned: Float64Array;
}

/** A step (nearly) always done first says when the case starts. */
const STARTS = 0.95;
/** Of the cases that come to both, the share that comes to the later one first from which on they run beside each other: which comes later then hangs on the time alone. */
export const EITHER_WAY = 0.1;

/** The steps enough of these cases come to and go on from, those most come to first, without the one they start with (`start`: with it). */
export function momentSteps({ names, offsets, steps }: Pick<FlatCases, "names" | "offsets" | "steps">, over: ArrayLike<number>, fewest: number, most: number, start = false): number[] {
  const width = names.length, through = new Float64Array(width), begins = new Float64Array(width), ends = new Float64Array(width), seen = new Int32Array(width);
  for (let place = 0; place < over.length; place++) {
    const index = over[place], from = offsets[index], to = offsets[index + 1];
    if (from === to) continue;
    begins[steps[from]]++; ends[steps[to - 1]]++;
    for (let at = from; at < to; at++) if (seen[steps[at]] !== index + 1) { seen[steps[at]] = index + 1; through[steps[at]]++; }
  }
  return names.map((_, step) => step).filter((step) => through[step] >= fewest && (start || begins[step] < STARTS * through[step]) && ends[step] < STARTS * through[step]).sort((a, b) => through[b] - through[a]).slice(0, most);
}

/** The steps some of the cases do more than once, at least `fewest` of them and at most the share `usual`: more often it is how the process goes. */
export function stepsDoneAgain({ names, offsets, steps }: Pick<FlatCases, "names" | "offsets" | "steps">, over: ArrayLike<number>, fewest: number, usual: number): Set<number> {
  const width = names.length, again = new Float64Array(width), seen = new Int32Array(width), twice = new Int32Array(width);
  for (let place = 0; place < over.length; place++) for (let index = over[place], at = offsets[index]; at < offsets[index + 1]; at++) {
    const step = steps[at];
    if (seen[step] !== index + 1) seen[step] = index + 1; else if (twice[step] !== index + 1) { twice[step] = index + 1; again[step]++; }
  }
  return new Set(names.map((_, step) => step).filter((step) => again[step] >= fewest && again[step] <= usual * over.length));
}

/** What the times of the steps are looked at by: `placeOf`: the hour, the day or the day of the month of an event; `places`: how many there are. */
export interface MomentUnit { placeOf: (at: number) => number; places: number; }
/** A tally for each of the units. Round NW: the cases are gone through once for all of them. */
export function* momentTallySlices({ names, offsets, steps }: Pick<FlatCases, "names" | "offsets" | "steps">, over: Int32Array, moments: readonly number[], later: readonly number[], units: readonly MomentUnit[]): Slices<MomentTally[]> {
  const width = names.length, many = moments.length, wide = later.length, own = new Int32Array(width).fill(-1), then = new Int32Array(width).fill(-1), last = new Int32Array(width), begun = new Int32Array(width), seen = new Int32Array(width);
  moments.forEach((step, at) => { own[step] = at; });
  later.forEach((step, at) => { then[step] = at; });
  const first = new Int32Array(over.length * many).fill(-1), tallies = units.map(({ places }) => ({ cases: new Float64Array(many * places), held: new Float64Array(many * places * wide) })), both = new Float64Array(many * wide), turned = new Float64Array(many * wide);
  yield* inChunks(over.length, (from, to) => { const did: number[] = [], after: number[] = []; for (let place = from; place < to; place++) {
    const index = over[place];
    did.length = 0;
    for (let at = offsets[index]; at < offsets[index + 1]; at++) { const step = steps[at]; if (seen[step] !== index + 1) { seen[step] = index + 1; begun[step] = at; did.push(step); } last[step] = at; }
    for (const step of did) {
      const row = own[step];
      if (row < 0) continue;
      const at = first[place * many + row] = begun[step];
      after.length = 0;
      for (const other of did) {
        const to = then[other];
        if (to < 0) continue;
        both[row * wide + to]++;
        if (begun[other] < at) turned[row * wide + to]++;
        if (last[other] > at) after.push(to);
      }
      for (let unit = 0; unit < units.length; unit++) {
        const { cases, held } = tallies[unit], cell = row * units[unit].places + units[unit].placeOf(at), from = cell * wide;
        cases[cell]++;
        for (let to = 0; to < after.length; to++) held[from + after[to]]++;
      }
    }
  } });
  return tallies.map((tally) => ({ moments, first, ...tally, both, turned }));
}

/** Whether two steps run beside each other, so that the later one comes first nearly as often. */
export const besideEachOther = ({ both, turned }: MomentTally, wide: number, row: number, to: number): boolean => turned[row * wide + to] > EITHER_WAY * both[row * wide + to];
