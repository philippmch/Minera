// Round LM-C214: how often a case goes round.
//
// Every one of 1,400 packaging designs had its proof uploaded more than once, so that "100% of the cases do a step more than
// once" and done-again.ts, which asks who does a step again at all, had nothing more to say: that agencies' designs go round
// five times and the others three was told only as "Most of that is the wait from “Comments sent” to “Approved”". Where doing
// a step again is how the process goes, the times it is done are a number of the case, which comes of the work as waste does
// and is held against the columns with those (numbers-by-value.ts).
import { RUNNING } from "./case-target";
import type { LogCases } from "./over-time";
import { inChunks, type Slices } from "./slices";
import { itemStepSlices } from "./step-items";

/** A step and how many times each case does it: NaN for those still running, and those that never come to it. */
export interface StepTimes { step: number; times: Float64Array; /** The steps of the round, this one among them. */ round: readonly number[]; /** Round LM-C220: where a case does it once for each of its parts (step-items.ts), all steps done so: which part is the first to come to one depends on how many there are. */ parts?: readonly number[]; }

/** The part of the finished cases from which on doing a step again is how the process goes (done-again.ts has those below), those that must do it another number of times than most, steps told of, and the part of two steps' cases that do both as often, or one once more, for them to be one round. */
const USUAL = 1 / 3, OTHERWISE = 0.2, MOST_STEPS = 2, ONE_ROUND = 0.9;
/** Finished cases needed. */
const FEWEST = 40;

/** The steps that cases go round in, the one most of them repeat first, one of each round: the one that comes first. */
export function* stepTimesSlices({ table: { names, offsets, steps }, running }: Pick<LogCases, "table" | "running">): Slices<StepTimes[]> {
  const size = offsets.length - 1, width = names.length, seen = new Int32Array(width), own = new Int32Array(width), again = new Int32Array(width), where = new Float64Array(width);
  let finished = 0;
  yield* inChunks(size, (from, to) => { for (let index = from; index < to; index++) {
    if (running[index] === RUNNING || offsets[index] === offsets[index + 1]) continue;
    finished++;
    for (let at = offsets[index]; at < offsets[index + 1]; at++) {
      const step = steps[at];
      if (seen[step] !== index + 1) { seen[step] = index + 1; own[step] = 1; } else if (++own[step] === 2) again[step]++;
    }
  } });
  if (finished < FEWEST) return [];
  const asked = names.map((_, step) => step).filter((step) => again[step] > USUAL * finished).sort((a, b) => again[b] - again[a]).slice(0, 4 * MOST_STEPS);
  if (!asked.length) return [];
  const place = new Map(asked.map((step, at) => [step, at])), found = asked.map((step): StepTimes => ({ step, round: [step], times: new Float64Array(size).fill(NaN) }));
  yield* inChunks(size, (from, to) => { for (let index = from; index < to; index++) {
    if (running[index] === RUNNING) continue;
    for (let at = offsets[index]; at < offsets[index + 1]; at++) {
      const which = place.get(steps[at]);
      if (which === undefined) continue;
      const { step, times } = found[which];
      if (Number.isNaN(times[index])) { times[index] = 1; where[step] += (at - offsets[index]) / (offsets[index + 1] - offsets[index]); } else times[index]++;
    }
  } });
  // An order always packed in two boxes goes round no more often than another.
  const varied = found.filter(({ times }) => {
    const counts = new Map<number, number>();
    let all = 0;
    for (const time of times) if (!Number.isNaN(time)) { all++; counts.set(time, (counts.get(time) ?? 0) + 1); }
    return all - Math.max(...counts.values()) >= OTHERWISE * all;
  });
  const cameIn = ({ times }: StepTimes) => times.reduce((sum, time) => sum + Number(!Number.isNaN(time)), 0), early = (item: StepTimes) => where[item.step] / cameIn(item);
  const oneRound = (a: StepTimes, b: StepTimes) => {
    let both = 0, alike = 0;
    for (let index = 0; index < size; index++) {
      const one = a.times[index], other = b.times[index];
      if (Number.isNaN(one) && Number.isNaN(other)) continue;
      both++;
      if (Math.abs((Number.isNaN(one) ? 0 : one) - (Number.isNaN(other) ? 0 : other)) <= 1) alike++;
    }
    return alike >= ONE_ROUND * both;
  };
  const rounds: StepTimes[][] = [];
  for (const item of varied) { const round = rounds.find(([first]) => oneRound(first, item)); if (round) round.push(item); else rounds.push([item]); }
  if (!rounds.length) return [];
  const items = yield* itemStepSlices({ names, offsets, steps }), parts = names.map((_, step) => step).filter((step) => items[step]);
  return rounds.slice(0, MOST_STEPS).map((round) => ({ ...round.reduce((first, item) => early(item) < early(first) ? item : first), round: round.map(({ step }) => step), ...(round.some(({ step }) => items[step]) ? { parts } : {}) }));
}
