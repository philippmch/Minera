// Round LM-C339: a column that says once more who did a step ("clinician id" beside "clinician displayName"), from resource-waits.ts and on-plan.ts.
//
// "Nobody else does it for cases with clinician id “haw”, so these may wait longer whoever does it" was said of Dr Shaw, whose id that is, and the line above
// named the id and not the doctor.
import { personNamed } from "./csv-column-guess";

/** Whether a column of people has one value for each of those who did the step and the other way round. `size` cases or times; less than 0 or `none`: nobody, no value. */
export function namesTheDoers(label: string, size: number, valueOf: (at: number) => number, doerOf: (at: number) => number, none = 255): boolean {
  if (!personNamed(label)) return false;
  const doers = new Map<number, number>(), values = new Map<number, number>();
  for (let at = 0; at < size; at++) {
    const value = valueOf(at), doer = doerOf(at);
    if (value < 0 || value === none || doer < 0 || doer === none) continue;
    if ((doers.get(value) ?? doer) !== doer || (values.get(doer) ?? value) !== value) return false;
    doers.set(value, doer); values.set(doer, value);
  }
  return doers.size > 1;
}
