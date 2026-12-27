// Round LM-C237: two groups of cases beside each other by the phases of the process (phases.ts). "3 days longer, most of
// it between “Documents requested” and “Documents checked”" is told of forty steps; in the reader's own words it is the
// check that takes 2.6 days longer.
import type { SpanMeasure } from "./attribute-breakdown";
import { errorsAmong } from "./chance";
import { meansDiffer, sharesApart, type CaseSides, type Pair } from "./compare";
import { flatSpan, type FlatCases } from "./flat-cases";
import { phaseStaySlices, type Phase } from "./phases";
import { inChunks, type Slices } from "./slices";
import { ascending } from "./sorted";
import { middleOf } from "./timing-overview";

export interface PhaseBeside {
  name: string;
  /** The cases that come to it, and those that come back to it. */
  cases: Pair<number>;
  again: Pair<number>;
  /** Seconds an average case is in it (0 of one that never comes to it), and typically those whose time there is over (NaN for none). */
  perCase: Pair<number>;
  median: Pair<number>;
  /** The averages differ beyond chance; so do the shares that come back. */
  notable: boolean;
  notableAgain: boolean;
}

/** The phases in their order, null where the cases of one side come to none. `running`: the cases that probably still run. */
export function* phasesBesideSlices(table: FlatCases, sides: CaseSides, running: Uint8Array | null, phases: readonly Phase[], measure: SpanMeasure): Slices<PhaseBeside[] | null> {
  if (!phases.length) return null;
  const size = table.ids.length, still = running ?? new Uint8Array(size);
  const { rows, values, last, open } = yield* phaseStaySlices(table, still, flatSpan(table)?.[1] ?? NaN, phases, measure), errors = errorsAmong(phases.length), of = [0, 0], found: PhaseBeside[] = [];
  for (let index = 0; index < size; index++) if (sides[index]) of[sides[index] - 1]++;
  for (let phase = 0; phase < phases.length; phase++) {
    const sum = [0, 0], squares = [0, 0], came = [0, 0], back = [0, 0], over: [number[], number[]] = [[], []], own = values[phase];
    yield* inChunks(size, (from, until) => {
      for (let index = from; index < until; index++) {
        const side = sides[index] - 1;
        if (side < 0) continue;
        const here = last[index] === phase && !Number.isNaN(open[index]), seconds = here ? open[index] : own[index];
        if (Number.isNaN(seconds)) continue;
        came[side]++; sum[side] += seconds; squares[side] += seconds * seconds;
        if (!here) over[side].push(seconds);
      }
    });
    for (const index of rows[phase].again) if (sides[index]) back[sides[index] - 1]++;
    const typical = (side: 0 | 1) => over[side].length ? middleOf(ascending(over[side])) : NaN;
    found.push({ name: phases[phase].name, cases: [came[0], came[1]], again: [back[0], back[1]], perCase: [sum[0] / of[0], sum[1] / of[1]], median: [typical(0), typical(1)],
      notable: meansDiffer(sum[0], squares[0], of[0], sum[1], squares[1], of[1], errors), notableAgain: sharesApart(back[0], came[0], back[1], came[1], errors) });
  }
  return [0, 1].every((side) => found.some(({ cases }) => cases[side])) ? found : null;
}

/** The phases that hold much of a difference of `gap` seconds between the averages, the largest part first. */
export const phasesOfGap = (phases: readonly PhaseBeside[], gap: number): PhaseBeside[] => phases
  .filter(({ notable, perCase: [a, b] }) => notable && Math.sign(a - b) === Math.sign(gap) && Math.abs(a - b) >= 0.25 * Math.abs(gap))
  .sort((x, y) => Math.abs(y.perCase[0] - y.perCase[1]) - Math.abs(x.perCase[0] - x.perCase[1])).slice(0, 2);
