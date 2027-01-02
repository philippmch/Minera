// Round SZ: steps a clock takes, and that nobody waits for.
//
// A box that is not fetched within five days is charged for. "“Van at the door” waits for “Van called” and “Storage billed”, which go on side by side. “Storage billed” is the last of them in 72% of the cases … if it were there
// as soon as they are, cases would go on 1.1 days sooner" turned it round: the bill comes because the van does not. And "They spend 1.8 days less between “Put on shelf” and “Storage billed”" was how long the clock
// was set to. Such a step comes a set number of days after another one (now and then the number is changed), and only as long as something else has not come: whoever has none was over with that before the day.
import type { FlatCases } from "./flat-cases";
import { inChunks, sharedSlices, type Slices } from "./slices";

const DAY = 86_400_000;
/** Steps looked at (the most common), days counted, and cases read of each to begin with. */
const MOST_STEPS = 60, LONGEST = 120, SAMPLE = 400;
/** The cases on each side at least; the part of them that must have been through the other step; how many numbers of days there may be, of two days at least, the part each must have, and all of them together. */
const FEWEST = 30, ALWAYS = 0.95, NUMBERS = 3, SHORTEST = 2, EACH = 0.05, TOGETHER = 0.95;
/** The part of the cases with the step that come to what ends it after that, and of those without that came to it before the day. */
const ENDED = 0.95;
/** The last part of those days, and the part of these that came to it only then: where all without papers to be brought are decided on after four days, and papers are there after six, the two are different kinds of cases. */
const LAST_PART = 0.75, JUST_BEFORE = 0.01;

type Order = Pick<FlatCases, "offsets" | "steps" | "ends"> & { names: { readonly length: number } };
const known = sharedSlices<ReadonlySet<number>>();
/** The steps that come so many days after another one, unless something else came first. */
export const clockStepsSlices = (table: Order): Slices<ReadonlySet<number>> => known(table.steps, [], () => findSteps(table));

function* findSteps({ offsets, steps, ends, names }: Order): Slices<ReadonlySet<number>> {
  const size = offsets.length - 1, width = names.length, found = new Set<number>(), held = new Int32Array(width), seen = new Int32Array(width).fill(-1), first = new Float64Array(width);
  if (size < 2 * FEWEST || width < 3) return found;
  /** When the case first came to each of its steps, in order. */
  const met: number[] = [], read = (index: number) => { met.length = 0; for (let at = offsets[index]; at < offsets[index + 1]; at++) if (seen[steps[at]] !== index) { seen[steps[at]] = index; first[steps[at]] = ends[at]; met.push(steps[at]); } };
  yield* inChunks(size, (low, high) => { for (let index = low; index < high; index++) { read(index); for (const step of met) held[step]++; } });
  const asked = [...held.keys()].filter((step) => held[step] >= FEWEST).sort((a, b) => held[b] - held[a]).slice(0, MOST_STEPS), some = asked.filter((step) => held[step] <= size - FEWEST), place = new Int32Array(width).fill(-1), every = new Int32Array(width), count = asked.length;
  if (!some.length) return found;
  asked.forEach((step, at) => { place[step] = at; });
  for (const step of some) every[step] = Math.max(1, Math.floor(held[step] / SAMPLE));
  /** The numbers of days (nearly) all of them come after the other step, else none. */
  const numbersOf = (counts: Int32Array, all: number): number[] => {
    const days = [...counts.keys()].filter((day) => day >= SHORTEST && day < LONGEST && counts[day] >= EACH * all).sort((a, b) => counts[b] - counts[a]).slice(0, NUMBERS);
    return days.reduce((sum, day) => sum + counts[day], 0) >= TOGETHER * all ? days : [];
  };
  // A few hundred cases of each step say of nearly all that they come on any day.
  const days = new Map<number, Int32Array>(some.map((to) => [to, new Int32Array(count * (LONGEST + 1))])), cases = new Int32Array(width), taken = new Int32Array(width);
  const daysAfter = (from: number, to: number) => Math.min(LONGEST, Math.max(0, Math.floor(first[to] / DAY) - Math.floor(first[from] / DAY)));
  seen.fill(-1);
  yield* inChunks(size, (low, high) => { for (let index = low; index < high; index++) {
    read(index);
    for (let at = 0; at < met.length; at++) { const to = met[at]; if (every[to] && cases[to]++ % every[to] === 0) { const counts = days.get(to)!; taken[to]++; for (let before = 0; before < at; before++) if (place[met[before]] >= 0 && first[to] - first[met[before]] >= 0) counts[place[met[before]] * (LONGEST + 1) + daysAfter(met[before], to)]++; } }
  } });
  const pairs = some.flatMap((to) => asked.flatMap((from, at) => {
    const counts = days.get(to)!.subarray(at * (LONGEST + 1), (at + 1) * (LONGEST + 1)), all = counts.reduce((sum, one) => sum + one, 0), numbers = from === to || all < ALWAYS * taken[to] ? [] : numbersOf(counts, all);
    return numbers.length ? [{ from, to, day: Math.max(...numbers), on: numbers.reduce((sum, day) => sum + counts[day], 0) / all }] : [];
  }));
  // Of each step the one it keeps to most closely.
  const best = [...new Map(pairs.sort((a, b) => a.on - b.on).map((pair) => [pair.to, pair])).values()];
  if (!best.length) return found;
  // What ends it: with the step it comes after that, without it before the day.
  const tallies = best.map(() => ({ after: new Int32Array(width), all: new Int32Array(width), before: new Int32Array(width), late: new Int32Array(width), without: new Int32Array(width), took: new Float64Array(width) }));
  // Those without it count from when there was such a step to when there was none any more: before a talk was new, nobody had one.
  const since = best.map(() => Infinity), until = best.map(() => -Infinity);
  seen.fill(-1);
  yield* inChunks(size, (low, high) => { for (let index = low; index < high; index++) {
    read(index);
    best.forEach(({ from, to }, at) => { if (seen[from] === index && seen[to] === index) { since[at] = Math.min(since[at], first[from]); until[at] = Math.max(until[at], first[from]); } });
  } });
  seen.fill(-1);
  yield* inChunks(size, (low, high) => { for (let index = low; index < high; index++) {
    read(index);
    best.forEach(({ from, to, day }, at) => {
      if (seen[from] !== index) return;
      const has = seen[to] === index, tally = tallies[at];
      if (!has && !(first[from] >= since[at] && first[from] <= until[at])) return;
      for (const step of met) if (step !== from && step !== to && first[step] >= first[from]) {
        if (has) { tally.all[step]++; if (first[step] >= first[to]) tally.after[step]++; } else { tally.without[step]++; tally.took[step] += first[step] - first[from]; if (Math.floor(first[step] / DAY) - Math.floor(first[from] / DAY) <= day) { tally.before[step]++; if (first[step] - first[from] > LAST_PART * day * DAY) tally.late[step]++; } }
      }
    });
  } });
  best.forEach(({ to }, at) => {
    const { after, all, before, late, without, took } = tallies[at];
    // Of what comes after it the first: what is paid two days later still is no sign that the decision had waited.
    const [ends] = asked.filter((step) => all[step] >= Math.max(FEWEST, held[to] / 2) && without[step] >= FEWEST && after[step] >= ENDED * all[step]).sort((a, b) => took[a] / without[a] - took[b] / without[b]);
    if (ends !== undefined && before[ends] >= ENDED * without[ends] && late[ends] >= JUST_BEFORE * without[ends]) found.add(to);
  });
  return found;
}
