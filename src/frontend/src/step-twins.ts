// Round LM-C118: the step that decided it. A refused return is "Return refused" and then "Customer informed", in the same
// cases: which cases go through the latter more often was told, and nobody could tell from it that they were refused.
import { onlyOpen } from "./still-open";
import type { FlatCases } from "./flat-cases";

/** Of the cases with one of two such steps, the share that has both. */
const ALIKE = 0.95;
/** Round LM-C127: of the cases without the one, the share that may still have the other: a step nearly all go through ("Arrival" for "Seen by doctor") decided nothing. */
const APART = 0.5;

/** The first step that the same cases go through as `step`, before it; undefined where `step` is the first of them itself. */
export function firstTwin({ names, offsets, steps }: Pick<FlatCases, "names" | "offsets" | "steps">, step: number): number | undefined {
  const width = names.length, has = new Int32Array(width), before = new Int32Array(width), seen = new Int32Array(width);
  let own = 0;
  for (let index = 0; index + 1 < offsets.length; index++) {
    let come = false;
    const holds = steps.subarray(offsets[index], offsets[index + 1]).includes(step);
    if (holds) own++;
    for (let at = offsets[index]; at < offsets[index + 1]; at++) {
      const other = steps[at];
      if (other === step) come = true;
      if (seen[other] === index + 1) continue;
      seen[other] = index + 1; has[other]++;
      if (holds && !come) before[other]++;
    }
  }
  let first: number | undefined;
  for (let other = 0; other < width; other++) {
    if (other === step || before[other] < ALIKE * Math.max(own, has[other]) || has[other] - before[other] > APART * (offsets.length - 1 - own)) continue;
    if (first === undefined || earlier(other, first)) first = other;
  }
  return first;

  /** Whether `a` comes before `b` in the first case that has both. */
  function earlier(a: number, b: number): boolean {
    for (let index = 0; index + 1 < offsets.length; index++) {
      const own = steps.subarray(offsets[index], offsets[index + 1]), at = own.indexOf(a), other = own.indexOf(b);
      if (at >= 0 && other >= 0) return at < other;
    }
    return a < b;
  }
}

/** Round LM-C182: whether every case that comes to a step ends with it, and not all cases do: `last` on what is told of it. */
export function lastThere({ offsets, steps }: Pick<FlatCases, "offsets" | "steps">, step: number): { last?: true } {
  let others = 0;
  for (let index = 0; index + 1 < offsets.length; index++) {
    const end = offsets[index + 1] - 1, first = steps.subarray(offsets[index], end + 1).indexOf(step);
    if (first < 0) others++; else if (offsets[index] + first !== end) return {};
  }
  return others ? { last: true } : {};
}

/** "“Return refused” and “Customer informed”". */
export const twinWords = (names: readonly string[], step: number, twin: number | undefined): string => twin === undefined ? `“${names[step]}”` : `“${names[twin]}” and “${names[step]}”`;

/** Round LM-C182: "end with “Rejected”", as nobody goes through it, "go through “Audit”". Round LM-C359: of cases that are all open it is where they stand. */
export const comesTo = (names: readonly string[], { step, twin, last }: { step: number; twin?: number; last?: true }): string => last && twin === undefined ? `${onlyOpen() ? "stand at" : "end with"} “${names[step]}”` : `go through ${twinWords(names, step, twin)}`;
