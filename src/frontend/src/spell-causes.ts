// Round QH: which kind of cases it is that did more of something in some months.
//
// One supplier's lot fails its burn-in ten times as often. It was used up within a few days of April and of July, and "7% of the
// cases with PartNumber “PCB-108” started in Apr 2025 did “Burn-in” more than once, 2% of those before and after" was told, and the
// same of PCB-102 in July: neither the board nor the month has anything to do with it. Where the cases of those months without one
// value of a column did it as rarely as before and after, and those with it do so whenever they come, it is that value's doing.
import type { CaseGroup, Grouping } from "./case-groups";
import { saysOutcome } from "./case-columns";
import { errorsAmong } from "./chance";
import { sharesApart } from "./compare";
import { inChunks, type Slices } from "./slices";

export interface SpellCause {
  group: CaseGroup;
  /** Of the cases of those months: those with the value and the others, and how many of each did it. */
  cases: readonly [number, number];
  held: readonly [number, number];
}

/** What is asked: the spell's cases, 1 within its months and 0 at other times (-1: not counted), whether each did it, and the share that did before and after. */
export interface SpellAsked { side: Int8Array; does: (index: number) => boolean; usual: number; column?: string; }

/** Of the difference, what may be left without the value's cases, and what those of other times must show as well; cases there must be of these; standard errors; a share from which on a value only says that it was done. */
const LEFT = 0.25, AT_ANY_TIME = 0.5, FEWEST = 30, ERRORS = 4, ALWAYS = 0.95;

/** The columns that may name a cause: not those that say what came of the cases, nor what a case only has once it has come so far. */
export const causeColumns = (groupings: readonly Grouping[]): Grouping[] => groupings.filter(({ column, placesOf, toCome, groups, label }) =>
  column && placesOf !== undefined && !toCome && groups.length > 1 && !groups.some(({ band }) => band) && !saysOutcome(label));

/** The value whose cases are all there is to the spell; null where there is none. */
export function* spellCauseSlices({ side, does, usual, column }: SpellAsked, columns: readonly Grouping[]): Slices<SpellCause | null> {
  const inside: number[] = [], did: number[] = [];
  yield* inChunks(side.length, (from, to) => { for (let index = from; index < to; index++) if (side[index] === 1) { inside.push(index); did.push(Number(does(index))); } });
  const all = did.reduce((sum, one) => sum + one, 0), gap = all / inside.length - usual, errors = Math.max(ERRORS, errorsAmong(columns.reduce((sum, { groups }) => sum + groups.length, 0)));
  let best: { cause: SpellCause; left: number } | null = null;
  for (const { id, groups, placesOf } of columns) {
    if (id === column) continue;
    const cases = new Int32Array(groups.length), held = new Int32Array(groups.length);
    // Of a column that changes on the way ("Machine", "Result") the more often a step is done the more values a case has.
    let several = false;
    yield* inChunks(inside.length, (from, to) => { for (let at = from; at < to && !several; at++) { let places = 0; placesOf!(inside[at], (place) => { places++; cases[place]++; held[place] += did[at]; }); several = places > 1; } });
    if (several) continue;
    for (let place = 0; place < groups.length; place++) {
      const own = cases[place], others = inside.length - own, rest = all - held[place];
      if (own < FEWEST || others < FEWEST || held[place] >= ALWAYS * own || !sharesApart(held[place], own, rest, others, errors)) continue;
      const left = Math.max(0, Math.sign(gap) * (rest / others - usual));
      if (left > LEFT * Math.abs(gap) || best && best.left <= left) continue;
      // What only the value's cases of these months do is a matter of the months as well.
      let elsewhere = 0, there = 0;
      yield* inChunks(side.length, (from, to) => { for (let index = from; index < to; index++) if (side[index] === 0 && groups[place].holds(index)) { elsewhere++; if (does(index)) there++; } });
      if (elsewhere >= FEWEST && Math.sign(gap) * (there / elsewhere - usual) < AT_ANY_TIME * Math.abs(held[place] / own - usual)) continue;
      best = { cause: { group: groups[place], cases: [own, others], held: [held[place], rest] }, left };
    }
  }
  return best?.cause ?? null;
}
