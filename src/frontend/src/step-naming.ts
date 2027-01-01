// Round LM-C328: values that only name a step of the log (from broken-rules.ts, as durations ask for it, too).
//
// A pharmacy's list has a "Rx Status": "Sold" or "Returned to Stock", and its last two dates are "Sold On" and "Returned To Stock On". The first thing told was
// "Cases with Rx Status “Returned to Stock” take longer: typically 14.1 days": what is not picked up goes back after two weeks, and the step says so itself.
import { namedOutcome } from "./case-columns";
import { MET, MISSED } from "./case-target";
import type { FlatCases } from "./flat-cases";
import { cellAt } from "./lean-cases";
import type { Trace } from "./types";

/**
 * Round LM-C323: "6.1% of the cases do not go the usual way: 100% of those with Status “No Show”, none of the others" said of a log with the
 * step "No Show" that whoever does not show up does not. Whether a value only names a step of the log, or what one came to ("Closed: duplicate").
 * Round LM-C365: or what all such steps say: "22% of those with State “Resolved”, none of the others" is that the others are not over.
 */
export function namingStep(names: readonly string[]): (value: string) => boolean {
  const steps = new Set(names.flatMap((name) => { const own = plainWords(name), at = own.indexOf(": "); return at < 0 ? [own] : [own, own.slice(0, at), own.slice(at + 2)]; }));
  return (value) => steps.has(plainWords(value));
}
const plainWords = (text: string) => text.trim().toLowerCase().replace(/[\s_-]+/g, " ");

/** Values such a column has at most. */
const MOST = 12;
/** Whether a column of what came of the cases says it in the names of their steps, each value another one. */
export function repeatsStepNames(key: string, values: readonly { value: string }[], namesStep: (value: string) => boolean): boolean {
  return values.length > 1 && values.length <= MOST && namedOutcome(key) && values.every(({ value }) => namesStep(value));
}

/** The part of two groups of cases that lies in both for them to be the same ones. */
const SAME = 0.95;
/**
 * Round LM-C338: whether the cases with a value are those that take a step, or leave it out, and no others: "19% of the cases do not go the usual way: 100% of
 * those with order-status “Refunded”, 7.5% of the others" was told of orders whose unusual way is the step "Refund", and of visitors that all with "Auto Sign-out"
 * “Yes” have no "Signed Out". Such a value is written down for the step. So is one that stands at such a step alone: "100% of those with Notes “Keyboard”"
 * were laptops in repair, which is what the note is on. Round LM-C341: and one of the cases that do a step again: "100% of those with REPLICATE COUNT “2”"
 * were the samples "Started" twice, which is what the count counts. `met`: how each case does, of which those neither MET nor MISSED do not count.
 */
export function writtenForStep(traces: readonly Trace[], { names, offsets, steps }: Pick<FlatCases, "names" | "offsets" | "steps">, met: ArrayLike<number>): (holds: (index: number) => boolean, column: string | null, value: string) => boolean {
  const width = 2 * names.length, settled = (index: number) => met[index] === MET || met[index] === MISSED;
  const through = new Int32Array(width), off = new Int32Array(width), seen = new Int32Array(names.length).fill(-1), again = new Int32Array(names.length).fill(-1);
  let all = 0;
  // Each step a case takes is told once, and once more, as a further one, where it takes it again.
  const each = (index: number, tell: (step: number) => void, mark: number) => { for (let at = offsets[index]; at < offsets[index + 1]; at++) {
    const step = steps[at];
    if (seen[step] !== mark) { seen[step] = mark; tell(step); } else if (again[step] !== mark) { again[step] = mark; tell(names.length + step); }
  } };
  let mark = 0;
  for (let index = 0; index < met.length; index++) if (settled(index)) { all++; each(index, (step) => { through[step]++; if (met[index] === MISSED) off[step]++; }, mark++); }
  return (holds, column, value) => {
    const both = new Int32Array(width), key = column?.startsWith("event:") ? column.slice("event:".length) : null;
    // The step the value stands at: none yet, or -1 where it is several.
    let own = 0, only: number | null = null;
    for (let index = 0; index < met.length; index++) {
      if (!settled(index) || !holds(index)) continue;
      own++;
      each(index, (step) => { both[step]++; }, mark++);
      if (key === null || only === -1) continue;
      for (const event of traces[index].events) if (cellAt(event, key)?.trim() === value) only = only === null || only === event.activity ? event.activity : -1;
    }
    if (only !== null && only >= 0 && off[only] >= SAME * through[only]) return true;
    return through.some((count, step) => both[step] >= SAME * own && both[step] >= SAME * count || own - both[step] >= SAME * own && all - count > 0 && own - both[step] >= SAME * (all - count));
  };
}
