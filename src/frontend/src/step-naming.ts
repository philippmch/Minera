// Round LM-C328: values that only name a step of the log (from broken-rules.ts, as durations ask for it, too).
//
// A pharmacy's list has a "Rx Status": "Sold" or "Returned to Stock", and its last two dates are "Sold On" and "Returned To Stock On". The first thing told was
// "Cases with Rx Status “Returned to Stock” take longer: typically 14.1 days": what is not picked up goes back after two weeks, and the step says so itself.
import { namedOutcome } from "./case-columns";

/**
 * Round LM-C323: "6.1% of the cases do not go the usual way: 100% of those with Status “No Show”, none of the others" said of a log with the
 * step "No Show" that whoever does not show up does not. Whether a value only names a step of the log, or what one came to ("Closed: duplicate").
 */
export function namingStep(names: readonly string[]): (value: string) => boolean {
  const steps = new Set(names.flatMap((name) => { const own = plainWords(name), at = own.indexOf(": "); return at < 0 ? [own] : [own, own.slice(at + 2)]; }));
  return (value) => steps.has(plainWords(value));
}
const plainWords = (text: string) => text.trim().toLowerCase().replace(/[\s_-]+/g, " ");

/** Values such a column has at most. */
const MOST = 12;
/** Whether a column of what came of the cases says it in the names of their steps, each value another one. */
export function repeatsStepNames(key: string, values: readonly { value: string }[], namesStep: (value: string) => boolean): boolean {
  return values.length > 1 && values.length <= MOST && namedOutcome(key) && values.every(({ value }) => namesStep(value));
}
