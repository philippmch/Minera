// Round LM-C249: whether what is said of some cases is still there beside the others of the same kind (from
// late-outcomes.ts, which asks it of the cases that came late; skipped-steps.ts asks it of those that left a step out).
import { givesOpinion, NO_VALUE, saysOutcome, saysWhether, type CaseColumn } from "./case-columns";
import { chosenAmount } from "./case-amounts";
import type { FlatCases } from "./flat-cases";
import type { CasePeriods } from "./log-parts";
import type { Slices } from "./slices";
import { quantile } from "./timing-overview";

/** How much of the difference must be left among cases of the same kind, and how many of the cases told of must have others beside them there. */
const LEFT = 0.6, BESIDE = 0.5;
/** Standard errors the difference among cases of the same kind must have. */
const SURE = 3;
const MOST_KINDS = 60;

/** One thing that tells cases apart: how many kinds it makes, and which one a case is of. */
export interface CaseKind { /** Round SS: the column it is of. */ label?: string; count: number; of: (index: number) => number; }

/** Round OZ: whether a column holds what customers thought of it, which comes after the last step wherever it stands. */
export const saysWhatTheyThought = ({ label, of }: CaseColumn): boolean => givesOpinion(label, of.reduce((count, value) => count + Number(value !== NO_VALUE), 0), of.length);

/** What tells the cases apart: their columns, the months they started in, and what they are worth. */
export function* caseKindSlices({ columns, amounts }: Pick<FlatCases, "columns" | "amounts">, when: CasePeriods | null): Slices<CaseKind[]> {
  const kinds: CaseKind[] = [];
  if (when) kinds.push({ count: when.periods.length + 1, of: (index) => when.of[index] + 1 });
  for (const column of columns?.values() ?? []) if (column.values.length > 1 && column.values.length <= MOST_KINDS && !saysOutcome(column.label) && !saysWhatTheyThought(column) && !saysWhether(column.label, column.values) && !column.late) kinds.push({ label: column.label, count: column.values.length + 1, of: (index) => column.of[index] === NO_VALUE ? 0 : column.of[index] + 1 });
  const amount = chosenAmount(amounts);
  if (amount) {
    const sorted = Float64Array.from(amount.values).filter((value) => !Number.isNaN(value)).sort(), bounds = sorted.length ? [0.2, 0.4, 0.6, 0.8].map((share) => quantile(sorted, share)) : [];
    yield;
    kinds.push({ count: 6, of: (index) => Number.isNaN(amount.values[index]) ? 0 : 1 + bounds.filter((bound) => amount.values[index] > bound).length });
  }
  return kinds;
}

/**
 * Whether the cases marked in `told` still do what `did` marks more often (`gap` > 0) or less often than the others of the
 * same kind; null: too few of them have others of their kind beside them. All are told by their places from 0 to the end.
 */
export function leftOnKinds(told: Uint8Array, did: Uint8Array, gap: number, { count, of }: CaseKind): boolean | null {
  const all = new Float64Array(2 * count), held = new Float64Array(2 * count);
  let cases = 0;
  for (let at = 0; at < told.length; at++) { const place = 2 * of(at) + told[at]; cases += told[at]; all[place]++; held[place] += did[at]; }
  let compared = 0, more = 0, beyond = 0, spread = 0;
  for (let kind = 0; kind < count; kind++) {
    const others = all[2 * kind], own = all[2 * kind + 1], both = others + own, through = held[2 * kind] + held[2 * kind + 1];
    if (others < 5) continue;
    compared += own; more += held[2 * kind + 1] - own * held[2 * kind] / others;
    // Mantel and Haenszel: how far those told of are, kind by kind, from their part of the cases that do it.
    beyond += held[2 * kind + 1] - own * through / both; spread += own * others * through * (both - through) / (both * both * (both - 1));
  }
  return compared < BESIDE * cases ? null : more / compared * Math.sign(gap) >= LEFT * Math.abs(gap) && beyond * Math.sign(gap) >= SURE * Math.sqrt(spread);
}
