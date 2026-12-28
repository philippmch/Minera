// Round LM-C252: whose cases do the step most often done again more than once.
//
// "19% of the cases do a step more than once, most often “Reassigned” (1,287 cases)" of a service desk's tickets left it to
// the reader to find out that all of those are network tickets. Told where (nearly) all of them have one value of a column
// that far fewer of the other cases have. Not where most of the others have no value there at all: the reason written down when
// something is refused is only on the cases that were, and is sent again.
import { kindColumns, NO_VALUE } from "./case-columns";
import type { FlatCases } from "./flat-cases";
import { inChunks, type Slices } from "./slices";

/** `label`: "category “Network”"; `cases` of those that repeat the step have it. */
export interface RepeatsOf { label: string; cases: number }

/** Cases that repeat it at least; the part of them with the value, and how many times as often its cases repeat it as the others. */
const FEWEST = 20, MOST_OF_THEM = 0.75, TIMES_AS_OFTEN = 3;

export function* repeatsBySlices({ names, offsets, steps, columns, people }: FlatCases, step: string): Slices<RepeatsOf | null> {
  const asked = names.indexOf(step), size = offsets.length - 1, again = new Uint8Array(size);
  if (asked < 0) return null;
  let repeating = 0;
  yield* inChunks(size, (from, to) => { for (let index = from; index < to; index++) {
    let times = 0;
    for (let at = offsets[index]; at < offsets[index + 1] && times < 2; at++) if (steps[at] === asked) times++;
    if (times > 1) { again[index] = 1; repeating++; }
  } });
  if (repeating < FEWEST) return null;
  const without = size - repeating;
  let found: RepeatsOf | null = null;
  for (const { label, values, of } of kindColumns(columns, people?.names ?? [])) {
    const all = new Float64Array(values.length), own = new Float64Array(values.length);
    yield* inChunks(size, (from, to) => { for (let index = from; index < to; index++) if (of[index] !== NO_VALUE && of[index] < values.length) { all[of[index]]++; own[of[index]] += again[index]; } });
    const valued = all.reduce((sum, cases, value) => sum + cases - own[value], 0);
    if (2 * valued < without) continue;
    for (const [value, cases] of own.entries()) {
      const others = size - all[value];
      if (cases >= MOST_OF_THEM * repeating && cases > (found?.cases ?? 0) && others > 0 && cases * others >= TIMES_AS_OFTEN * (repeating - cases) * all[value]) found = { label: `${label} “${values[value]}”`, cases };
    }
  }
  return found;
}
