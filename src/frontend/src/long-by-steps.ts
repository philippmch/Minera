// Round RU: cases that take longer because more is done in them, whatever it is.
//
// Of 9,000 hospital stays the slowest were told to be those that "do “Lab: Albumin” more than once, 94%, 42% of all", and longer stays to be
// those with "“Recovery” more than once", "“Lab: Bilirubin” more than once" and three others. No test holds anybody up: a stay of 65 steps has
// had all of them several times and takes eleven days, one of 22 steps two. The same is said of every page of a web site whose visitors look
// around for longer. So it is asked whether how long a case takes goes by how many steps it has, and whether each step still goes with longer
// cases when these are held against others of as many steps. Where hardly any does, the number of steps is told, and none of the steps.
import { inChunks, type Slices } from "./slices";
import { inOrder, orderOf } from "./sorted";

export interface LongBySteps {
  /** The fifth of the cases with the most steps has so many or more, that with the fewest so many or fewer; how many cases each is. */
  from: number; many: number; upTo: number; few: number;
  /** What they typically take (seconds). */ median: number; fewMedian: number;
  /** For each step whether going through it, and (from the number of steps on) doing it again, says no more than that the case has many steps. */
  nothingMore: Uint8Array;
}

/** So many cases it takes, and so many on either side of a step for it to be asked about. */
const CASES = 100, SIDE = 20;
/** How far the order of the cases by their steps and by their time must agree (Spearman's rank correlation), and how many times the steps of a short case a long one has. */
const AGREE = 0.8, TIMES = 2;
/** A step goes with longer or shorter cases where the two sides are so far apart, of all the cases one after the other. */
const APART = 0.1;
/** It says nothing more where less than this of it is left among cases of as many steps. */
const LEFT = 0.4;
/** So many steps and repeats must go with longer cases, so many of them repeats (of applicants who get further than others each stage is reached once), and this part of them say nothing more. */
const DEEDS = 8, REPEATS = 3, NEARLY_ALL = 0.9;
/** The cases are held against others of as many steps in so many groups at most. */
const GROUPS = 48;
/** Of a log of more names than that (free texts) none stands for a step. */
const MOST_NAMES = 2000;

/** `stepsOf`: the steps of a case; `asked`: the places of the cases with a time in `seconds`; `names`: how many steps the log has. Null where that is not so. */
export function* longByStepsSlices(asked: readonly number[], stepsOf: (index: number) => ArrayLike<number>, seconds: ArrayLike<number | null>, names: number): Slices<LongBySteps | null> {
  const size = asked.length;
  if (size < CASES || !names || names > MOST_NAMES) return null;
  const lengths = new Float64Array(size), took = new Float64Array(size);
  yield* inChunks(size, (start, stop) => { for (let at = start; at < stop; at++) { lengths[at] = stepsOf(asked[at]).length; took[at] = seconds[asked[at]]!; } });
  const sorted = inOrder(lengths.slice()), upTo = sorted[Math.floor(0.2 * size)], from = sorted[Math.floor(0.8 * size)];
  if (from < TIMES * upTo || from <= upTo) return null;
  yield;
  // Both ranks run from 0 to 1.
  const byLength = ranksOf(lengths);
  yield;
  const byTime = ranksOf(took);
  yield;
  if (!(agreement(byLength, byTime) >= AGREE)) return null;
  // Cases of as many steps, long ones with others of about as many; how much later in the order by time each is than these.
  const group = new Uint8Array(size), there = new Float64Array(GROUPS), mean = new Float64Array(GROUPS);
  for (let at = 0; at < size; at++) { const own = group[at] = Math.min(GROUPS - 1, Math.floor(byLength[at] * GROUPS)); there[own]++; mean[own] += byTime[at]; }
  for (let own = 0; own < GROUPS; own++) if (there[own]) mean[own] /= there[own];
  yield;
  const deeds = 2 * names, cases = new Float64Array(deeds), ranks = new Float64Array(deeds), beyond = new Float64Array(deeds), inGroup = new Float64Array(deeds * GROUPS);
  const seen = new Int32Array(names).fill(-1), again = new Int32Array(names).fill(-1);
  yield* inChunks(size, (start, stop) => { for (let at = start; at < stop; at++) {
    const steps = stepsOf(asked[at]), own = group[at], rank = byTime[at], more = rank - mean[own];
    for (let event = 0; event < steps.length; event++) {
      const step = steps[event];
      let deed = step;
      if (seen[step] !== at) seen[step] = at; else if (again[step] !== at) { again[step] = at; deed = names + step; } else continue;
      cases[deed]++; ranks[deed] += rank; beyond[deed] += more; inGroup[deed * GROUPS + own]++;
    }
  } });
  const all = byTime.reduce((sum, rank) => sum + rank, 0), nothingMore = new Uint8Array(deeds);
  let apart = 0, nothing = 0, repeats = 0;
  for (let deed = 0; deed < deeds; deed++) {
    // Doing a step again is held against doing it once.
    const of = deed < names ? size : cases[deed - names], sum = deed < names ? all : ranks[deed - names], own = cases[deed];
    if (own < SIDE || of - own < SIDE) continue;
    const gap = ranks[deed] / own - (sum - ranks[deed]) / (of - own);
    if (Math.abs(gap) < APART) continue;
    apart++;
    let spread = own;
    for (let place = 0; place < GROUPS; place++) if (there[place]) spread -= inGroup[deed * GROUPS + place] ** 2 / there[place];
    if (spread > 0 && Math.abs(beyond[deed] / spread) >= LEFT * Math.abs(gap)) continue;
    nothing++;
    nothingMore[deed] = 1;
    if (deed >= names) repeats++;
  }
  if (apart < DEEDS || repeats < REPEATS || nothing < NEARLY_ALL * apart) return null;
  const typically = (has: (length: number) => boolean) => { const own = inOrder(took.filter((_, at) => has(lengths[at]))); return { cases: own.length, median: own[own.length >> 1] }; };
  const long = typically((length) => length >= from), short = typically((length) => length <= upTo);
  return { from, many: long.cases, upTo, few: short.cases, median: long.median, fewMedian: short.median, nothingMore };
}

/** Where each value stands among all, 0 to 1; equal ones stand at the middle of their places. */
function ranksOf(values: Float64Array): Float64Array {
  const order = orderOf(values), size = values.length, out = new Float64Array(size);
  for (let start = 0; start < size;) {
    let stop = start + 1;
    while (stop < size && values[order[stop]] === values[order[start]]) stop++;
    for (let at = start; at < stop; at++) out[order[at]] = (start + stop - 1) / 2 / size;
    start = stop;
  }
  return out;
}
function agreement(a: Float64Array, b: Float64Array): number {
  const size = a.length, middle = (size - 1) / 2 / size;
  let both = 0, ofA = 0, ofB = 0;
  for (let at = 0; at < size; at++) { const x = a[at] - middle, y = b[at] - middle; both += x * y; ofA += x * x; ofB += y * y; }
  return ofA && ofB ? both / Math.sqrt(ofA * ofB) : 0;
}

/** "64 steps or more". */
export const manyStepsWords = (from: number): string => `${from.toLocaleString("en-US")} steps or more`;
/** "typically 10.8 days, those with 22 or fewer 2 days"; `bold` for the first time. */
export const manyStepsTimes = (median: number, few: { upTo: number; median: number }, duration: (seconds: number) => string): [string, string] => [duration(median), `, those with ${few.upTo.toLocaleString("en-US")} or fewer ${duration(few.median)}`];
/** What it means for the single steps. */
export const ANY_STEP = "Which steps they are hardly matters.";
