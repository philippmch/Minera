// Round LM-C217: how long a step takes where its start and its end are two steps of the log.
//
// "Risk review started" and "Risk review finished" are two events of a bank's onboarding, minutes apart, among waits of
// days. One analyst takes twice as long for each review as the others, and nothing said so before "Read start and end
// together" was clicked: beside the days the cases wait, those minutes were too few to be told. Where the names say which
// start belongs to which end, the time between the two is the work, and is held against the others' work as in a log that
// knows when its steps start. The log itself is shown as it is.
import { namedMark, stepsNamedTwice } from "./csv-step-marks";
import type { FlatCases } from "./flat-cases";

/** For each event that ends such a step when it was started (ms), NaN for every other event; null where the log names no steps that way. */
export function pairedStarts({ names, offsets, steps, ends }: Pick<FlatCases, "names" | "offsets" | "steps" | "ends">): Float64Array | null {
  const cases = { *[Symbol.iterator]() { for (let index = 0; index + 1 < offsets.length; index++) yield { events: Array.from(steps.subarray(offsets[index], offsets[index + 1]), (activity) => ({ activity })) }; } };
  const pairs = stepsNamedTwice(names, cases);
  if (!pairs) return null;
  const endOf = new Int32Array(names.length).fill(-1), isEnd = new Uint8Array(names.length), starts = new Float64Array(steps.length).fill(NaN);
  for (const [start, end] of pairs.values()) { const at = names.indexOf(end); endOf[names.indexOf(start)] = at; isEnd[at] = 1; }
  for (let index = 0; index + 1 < offsets.length; index++) {
    // In each case the first start of a step goes with its first end, as they are when read together (csv-step-marks.ts).
    const open = new Map<number, number[]>();
    for (let at = offsets[index]; at < offsets[index + 1]; at++) {
      const step = steps[at], time = ends[at];
      if (Number.isNaN(time)) continue;
      if (endOf[step] >= 0) { const begun = open.get(endOf[step]); if (begun) begun.push(time); else open.set(endOf[step], [time]); }
      else if (isEnd[step]) { const begun = open.get(step)?.shift(); if (begun !== undefined && begun <= time) starts[at] = begun; }
    }
  }
  return starts;
}

/** What the work of a step is called: "Risk review" for "Risk review finished" beside a "Risk review started", any other step by its name. */
export function workName(names: readonly string[], step: number): string {
  const own = namedMark(names[step] ?? "");
  return own?.mark === "complete" && names.some((name) => { const other = namedMark(name); return other?.mark === "start" && other.step === own.step; }) ? own.step : names[step];
}
