// Round LM-C111: where cases go on from a step, one group beside the other.
//
// Of the applicants an agency brings, 45% turn the offer down, 15% of the others. Compare said "8.7% of them go through
// “Contract signed”, 14.5% of the other cases", which is as true of fewer offers made: how the cases that reached the
// step went on was told nowhere. Each step a case may leave in several ways is looked at here, among the cases that
// reach it.
import { isGiven, type Given } from "./given-steps";
import { sharesApart, type CaseSides, type Pair } from "./compare";
import { RUNNING } from "./case-target";
import { errorsAmong } from "./chance";
import type { FlatCases } from "./flat-cases";
import { inChunks, type Slices } from "./slices";

export interface NextShare {
  from: number;
  to: number;
  /** Cases of each group that go on from `from` right to `to` at least once, of those that come to it. */
  cases: Pair<number>;
  of: Pair<number>;
  /** Round LM-C208: others come to `to` later on, by way of other steps: these go there at once. */
  straight?: true;
  notable: boolean;
}

const MOST_STEPS = 100;
/** Cases of each group that must come to a step, and the share of all of them that must go one of its ways for that to be one. */
const FEWEST = 20, A_WAY = 0.02;
/** Of the cases with two steps, the share that have them in the other order from which on they go on side by side; which of the two comes next is then no decision. */
const EITHER_WAY = 0.1;
/** The ways of a step that are more often one beside it than this are no ways on from it. */
const BESIDE = 0.1;

/** Round LM-C208: whether so many more come to a step at all (`share`) than right after another one that "go on to" would mislead. */
export const goesLater = (atOnce: number, share: number): boolean => share - atOnce > Math.max(0.03, 0.15 * atOnce);

export const nextGap = ({ cases, of }: Pick<NextShare, "cases" | "of">): number => cases[0] / of[0] - cases[1] / of[1];

/** For every step with several ways on, the share of the cases that take each, the widest difference first. Round LM-C114: a case that still waits at a step (`running`) has not gone any way yet, and does not count there. */
export function* nextStepSlices({ names, offsets, steps, ids }: FlatCases, sides: CaseSides, running: Uint8Array | null = null): Slices<NextShare[]> {
  const count = names.length, size = count * count;
  if (count < 2 || count > MOST_STEPS) return [];
  const reach = [new Int32Array(count), new Int32Array(count)], next = [new Int32Array(size), new Int32Array(size)], before = new Int32Array(size), later = [new Int32Array(size), new Int32Array(size)];
  // The last case a step, or one right after the other, was counted for.
  const seen = new Int32Array(count).fill(-1), taken = new Int32Array(size).fill(-1), own: number[] = [];
  yield* inChunks(ids.length, (lower, upper) => { for (let index = lower; index < upper; index++) {
    const side = sides[index] - 1;
    if (side < 0) continue;
    own.length = 0;
    for (let at = offsets[index]; at < offsets[index + 1]; at++) {
      const step = steps[at];
      if (seen[step] !== index) { seen[step] = index; reach[side][step]++; for (const earlier of own) { before[earlier * count + step]++; later[side][earlier * count + step]++; } own.push(step); }
      if (at + 1 === offsets[index + 1] || steps[at + 1] === step) continue;
      const way = step * count + steps[at + 1];
      if (taken[way] !== index) { taken[way] = index; next[side][way]++; }
    }
    if (running?.[index] === RUNNING && own.length) {
      const last = steps[offsets[index + 1] - 1];
      if (!own.some((to) => taken[last * count + to] === index)) reach[side][last]--;
    }
  } });
  const found: NextShare[] = [], beside = (a: number, b: number) => { const [first, last] = [before[a * count + b], before[b * count + a]]; return Math.min(first, last) >= EITHER_WAY * (first + last) && first + last > 0; };
  for (let from = 0; from < count; from++) {
    const of = [reach[0][from], reach[1][from]] as const, all = of[0] + of[1];
    if (of[0] < FEWEST || of[1] < FEWEST) continue;
    const taking = (to: number) => next[0][from * count + to] + next[1][from * count + to];
    const ways = names.map((_, to) => to).filter((to) => taking(to) >= Math.max(1, A_WAY * all));
    if (ways.length < 2 || ways.some((to) => taking(to) >= BESIDE * all && beside(from, to))) continue;
    for (const to of ways) if (!beside(from, to)) found.push({ from, to, cases: [next[0][from * count + to], next[1][from * count + to]], of, ...(of.some((come, side) => goesLater(next[side][from * count + to] / come, later[side][from * count + to] / come)) ? { straight: true as const } : {}), notable: false });
  }
  const errors = errorsAmong(found.length);
  for (const way of found) way.notable = sharesApart(way.cases[0], way.of[0], way.cases[1], way.of[1], errors);
  return found.sort((a, b) => Math.abs(nextGap(b)) - Math.abs(nextGap(a)) || b.of[0] + b.of[1] - a.of[0] - a.of[1]);
}

/**
 * The ways worth a sentence, `most` of them: one for each step they start from, the one the first group takes more often;
 * not the step the group was picked by, nor what all of one and none of the other do.
 */
export function toldNext(ways: readonly NextShare[], given: Given, most: number): NextShare[] {
  const told: NextShare[] = [];
  for (const way of ways) {
    if (told.length === most) break;
    const gap = nextGap(way);
    if (!way.notable || isGiven(given, way.from) || isGiven(given, way.to) || Math.abs(gap) === 1 || told.some(({ from }) => from === way.from)) continue;
    // Two ways that share what is left: the one more of the first group take says it.
    const other = gap < 0 ? ways.find((item) => item.from === way.from && !isGiven(given, item.to) && item.notable && nextGap(item) >= -0.8 * gap) : undefined;
    told.push(other ?? way);
  }
  return told;
}
