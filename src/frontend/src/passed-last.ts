// Round LM-C320: cases whose last step went well.
//
//   License #, Inspection Type, Inspection Date, Results
//   2400117,   Complaint,       2025-03-11,      Fail
//   2400117,   Canvass,         2025-04-02,      Pass
//
// An inspector comes again after a "Fail". After a "Pass" it is over until somebody complains or the next year's visit is due:
// "94 cases end with “Complaint”, though most cases go on from there" were the places that had passed.
import { cellIn, columnsOf, eventsIn, stepsIn } from "./lean-cases";
import { inChunks, sharedSlices, type Slices } from "./slices";
import { resultKind } from "./step-results";
import type { Trace } from "./types";

/** Cases whose last event is looked at for the columns with a result, and the longest text that is one. */
const LOOKED_AT = 3000, SHORT = 40;
/** Good and bad results a step needs; the part of the bad ones that a case may end with, and of the good ones that must. */
const FEWEST = 10, BAD_ENDS = 0.1, GOOD_ENDS = 0.25;

const passed = sharedSlices<Uint8Array | null>();
/** 1 for each case that ends with a good result of a step that (nearly) all go on from after a bad one; null without any. Worked out once for a log. */
export const passedLastSlices = (traces: readonly Trace[]): Slices<Uint8Array | null> => passed(traces, [], () => readPassedLast(traces));

function* readPassedLast(traces: readonly Trace[]): Slices<Uint8Array | null> {
  const kinds = new Map<string, ReturnType<typeof resultKind>>(), every = Math.max(1, Math.floor(traces.length / LOOKED_AT)), keys = new Set<string>();
  const kindOf = (value: unknown) => {
    if (typeof value !== "string" || value.length > SHORT) return null;
    let kind = kinds.get(value);
    if (kind === undefined) kinds.set(value, kind = resultKind(value));
    return kind;
  };
  for (let index = 0; index < traces.length; index += every) {
    const { events } = traces[index], event = events[events.length - 1];
    if (event) for (const [key, value] of Object.entries(columnsOf(event) ?? {})) if (kindOf(value) === "good") keys.add(key);
  }
  yield;
  let over: Uint8Array | null = null;
  for (const key of keys) {
    /** For each step: good results, those a case ends with, bad ones, those a case ends with. */
    const counts = new Map<number, [number, number, number, number]>(), last = new Map<number, number[]>();
    yield* inChunks(traces.length, (from, to) => { for (let index = from; index < to; index++) {
      const own = stepsIn(traces[index]), end = eventsIn(traces[index]) - 1;
      for (let at = 0; at <= end; at++) {
        const kind = kindOf(cellIn(traces[index], at, key));
        if (!kind) continue;
        let count = counts.get(own[at]);
        if (!count) { counts.set(own[at], count = [0, 0, 0, 0]); last.set(own[at], []); }
        const place = kind === "good" ? 0 : 2;
        count[place]++;
        if (at === end) { count[place + 1]++; if (!place) last.get(own[at])!.push(index); }
      }
    } });
    for (const [step, [good, goodEnds, bad, badEnds]] of counts) {
      if (goodEnds < FEWEST || bad < FEWEST || badEnds > BAD_ENDS * bad || goodEnds < GOOD_ENDS * good) continue;
      over ??= new Uint8Array(traces.length);
      for (const index of last.get(step)!) over[index] = 1;
    }
  }
  return over;
}
