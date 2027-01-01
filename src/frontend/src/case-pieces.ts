// Round LM-C327: the numbers of a case's own parts.
//
// A pathology laboratory cuts a sample into blocks A1, A2 and A3 and each of them into slides, and its log has a row for each block at each
// step. "Cases with BLOCK_ID “A1” on “PROCESSOR_IN” typically wait 9.1 hours, the others 25 minutes" was that the blocks go in one after the
// other: the first waits for the last. So it is with the lines of an order and the boxes of a consignment. Every case begins with the same
// number and each number stands on one row of a step, so which one it is says nothing of the case: the column is shown, and named as no cause.
import { cellAt } from "./lean-cases";
import type { Trace } from "./types";

/** Cases looked at, those with several parts there must be, the part of the steps with several rows on which each has a number of its own (a block is cut again for one more slide), and of the cases that have the first number. */
const LOOKED = 2000, CASES = 10, APART = 0.8, BEGIN = 0.9;
/** The part of these cases in which a number stands at another step, too. */
const GOES_ON = 0.5;

export function numbersPieces(traces: readonly Trace[], key: string): boolean {
  const every = Math.max(1, Math.ceil(traces.length / LOOKED)), first = new Map<string, number>();
  // Round SK: so many cases must have several; five of 170,000 rows were gone through for it, each row's number with those before it copied.
  if (traces.length < CASES) return false;
  let having = 0, several = 0, onward = 0, rounds = 0, apart = 0;
  for (let index = 0; index < traces.length; index += every) {
    const steps = new Map<number, string[]>(), stands = new Map<string, Set<number>>();
    for (const event of traces[index].events) {
      const value = cellAt(event, key)?.trim();
      if (!value) continue;
      // "A1", "A1-2", "3": a number, with a letter or two of the part it is of.
      if (!/^[A-Z]{0,2}\d{1,5}(?:[-./][A-Z]?\d{1,3})*$/i.test(value)) return false;
      const own = steps.get(event.activity);
      if (own) own.push(value); else steps.set(event.activity, [value]);
      stands.set(value, (stands.get(value) ?? new Set()).add(event.activity));
    }
    if (!stands.size) continue;
    having++;
    for (const value of stands.keys()) first.set(value, (first.get(value) ?? 0) + 1);
    if (stands.size < 2) continue;
    several++;
    if ([...stands.values()].some((at) => at.size > 1)) onward++;
    for (const values of steps.values()) if (values.length > 1) { rounds++; if (new Set(values).size === values.length) apart++; }
  }
  return several >= CASES && rounds > 0 && apart >= APART * rounds && onward >= GOES_ON * several && Math.max(...first.values()) >= BEGIN * having;
}
