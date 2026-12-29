// Round LM-C155: whether a person or team did the same work before a change as since then.
//
// "Since the week of 14 Sep cases “Kundendienst” worked on take 2.9 days longer" of a shop whose customer service only
// refused returns until then, and looks at the photos of the damaged ones since: the cases it works on are others, nobody
// is slower, and that the step is new is told already. The cases of a person are a kind of case only as long as the steps
// done in them by that person stay the same.
import type { FlatCases } from "./flat-cases";
import type { LogPart } from "./log-parts";
import { inChunks, type Slices } from "./slices";

// Round LM-C275: a case that still runs may yet come to a step: an officer whose permits take 50 days instead of 20 since July had given the opinion
// in half of those begun since, in all before, and that was taken for other work.
/** A step done in this much more or less of the person's cases than before (as a share of them) is other work. */
const OTHER_WORK = 0.3;

/** The parts, those of a person or team with whether its work was the same before period `at` as since then; `of`: the period each case started in, `running`: whether it still runs. */
export function* withSameWorkSlices(parts: readonly LogPart[], { offsets, steps, names, people }: FlatCases, of: ArrayLike<number>, periods: number, running?: ArrayLike<number>): Slices<LogPart[]> {
  const width = names.length, out: LogPart[] = [];
  for (const part of parts) {
    const who = part.by === "resource" && people ? people.names.indexOf(part.group.id.trim().toLowerCase()) : -1;
    if (who < 0) { out.push(part); continue; }
    const cases = new Float64Array(periods), done = new Float64Array(periods * width), yet = new Float64Array(periods * width), seen = new Int32Array(width);
    yield* inChunks(part.cases.length, (from, to) => { for (let place = from; place < to; place++) {
      const index = part.cases[place], period = of[index];
      if (period < 0) continue;
      cases[period]++;
      for (let at = offsets[index]; at < offsets[index + 1]; at++) if (people!.of[at] === who && seen[steps[at]] !== place + 1) { seen[steps[at]] = place + 1; done[period * width + steps[at]]++; }
      if (running?.[index]) for (let step = 0; step < width; step++) if (seen[step] !== place + 1) yet[period * width + step]++;
    } });
    out.push({ ...part, sameWork: (at) => {
      const sum = (since: boolean, value: (period: number) => number) => { let total = 0; for (let period = 0; period < periods; period++) if (period >= at === since) total += value(period); return total; };
      const [before, since] = [false, true].map((side) => sum(side, (period) => cases[period]));
      for (let step = 0; step < width; step++) {
        const shares = [false, true].map((side) => { const own = side ? since : before, times = sum(side, (period) => done[period * width + step]); return [times / own, (times + sum(side, (period) => yet[period * width + step])) / own]; });
        if (Math.max(shares[0][0] - shares[1][1], shares[1][0] - shares[0][1]) >= OTHER_WORK) return false;
      }
      return true;
    } });
  }
  return out;
}
