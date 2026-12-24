// Round LM-C155: whether a person or team did the same work before a change as since then.
//
// "Since the week of 14 Sep cases “Kundendienst” worked on take 2.9 days longer" of a shop whose customer service only
// refused returns until then, and looks at the photos of the damaged ones since: the cases it works on are others, nobody
// is slower, and that the step is new is told already. The cases of a person are a kind of case only as long as the steps
// done in them by that person stay the same.
import type { FlatCases } from "./flat-cases";
import type { LogPart } from "./log-parts";
import { inChunks, type Slices } from "./slices";

/** A step done in this much more or less of the person's cases than before (as a share of them) is other work. */
const OTHER_WORK = 0.3;

/** The parts, those of a person or team with whether its work was the same before period `at` as since then; `of`: the period each case started in. */
export function* withSameWorkSlices(parts: readonly LogPart[], { offsets, steps, names, people }: FlatCases, of: ArrayLike<number>, periods: number): Slices<LogPart[]> {
  const width = names.length, out: LogPart[] = [];
  for (const part of parts) {
    const who = part.by === "resource" && people ? people.names.indexOf(part.group.id.trim().toLowerCase()) : -1;
    if (who < 0) { out.push(part); continue; }
    const cases = new Float64Array(periods), done = new Float64Array(periods * width), seen = new Int32Array(width);
    yield* inChunks(part.cases.length, (from, to) => { for (let place = from; place < to; place++) {
      const index = part.cases[place], period = of[index];
      if (period < 0) continue;
      cases[period]++;
      for (let at = offsets[index]; at < offsets[index + 1]; at++) if (people!.of[at] === who && seen[steps[at]] !== place + 1) { seen[steps[at]] = place + 1; done[period * width + steps[at]]++; }
    } });
    out.push({ ...part, sameWork: (at) => {
      const sum = (since: boolean, value: (period: number) => number) => { let total = 0; for (let period = 0; period < periods; period++) if (period >= at === since) total += value(period); return total; };
      const [before, since] = [false, true].map((side) => sum(side, (period) => cases[period]));
      for (let step = 0; step < width; step++) if (Math.abs(sum(true, (period) => done[period * width + step]) / since - sum(false, (period) => done[period * width + step]) / before) >= OTHER_WORK) return false;
      return true;
    } });
  }
  return out;
}
