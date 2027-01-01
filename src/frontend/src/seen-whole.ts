// Round LM-C356: the cases a log shows from their first step on, where what cases come to is set side by side.
//
// "All events since May" has of the cases under way on 1 May their later steps only (under-way.ts). What such a case did
// before is not in the file, yet it was counted as not done: "78% of the cases that start between 7:00 and 17:00 go through
// “Seen by doctor”, none of the others" (the others were first seen the evening after the visit), "26% of the cases with payment
// “Invoice” never come to “requested”", "cases with listed buildings “No” take longer". Of 131 logs cut to a quarter of their
// events one in five said something of the kind. Those cases are asked nothing of what they come to, as the ones still
// running are not; where too few others would be left all are asked, as before.

import { onlyOpen } from "./still-open";
import { RUNNING } from "./case-target";
import type { FlatCases } from "./flat-cases";
import { inChunks, type Slices } from "./slices";
import { underWaySlices } from "./under-way";

/** Cases seen whole that must be left, and the part of all that are over. */
const LEFT = 100, PART = 0.2;

interface Cases { table: FlatCases; running: Uint8Array }

/** The cases under way when the log begins, by their places, where enough others are over to do without them (`always`: wherever there are any); null elsewhere. */
export function* halfwayLeftOutSlices({ table, running }: Cases, always = false): Slices<Int32Array | null> {
  const halfway = (yield* underWaySlices(table))?.halfway;
  if (!halfway || always) return halfway ?? null;
  const { offsets } = table, size = table.ids.length;
  let over = 0, gone = 0;
  for (let index = 0; index < size; index++) if (running[index] !== RUNNING && offsets[index] < offsets[index + 1]) over++;
  for (const index of halfway) if (running[index] !== RUNNING) gone++;
  return over - gone >= Math.max(LEFT, PART * over) ? halfway : null;
}

/** What is not counted where the steps cases come to are told, as the heads of those lists say it. Without a number: the note above the log counts only those it is fairly sure of. */
export const uncountedWords = (halfway: boolean): string => onlyOpen() ? "all are still open; those that may yet get there are not counted" : halfway ? "neither those still running are counted nor those under way when the log begins, which lacks their first steps" : "those still running are not counted";

const wholeOf = [new WeakMap<Cases, Cases>(), new WeakMap<Cases, Cases>()];
/** The same cases, those under way when the log begins without any step: a case that did nothing is asked about nowhere. `always`: where something is counted from a case's first step, which nobody knows of them, however few are left. */
export function* seenWholeSlices<Of extends Cases>(cases: Of, always = false): Slices<Of> {
  const kept = wholeOf[Number(always)], known = kept.get(cases);
  if (known) return known as Of;
  const halfway = yield* halfwayLeftOutSlices(cases, always), whole = halfway ? { ...cases, table: yield* withoutStepsSlices(cases.table, halfway) } : cases;
  kept.set(cases, whole);
  return whole;
}

function* withoutStepsSlices(table: FlatCases, without: Int32Array): Slices<FlatCases> {
  const { offsets, steps, ends, starts, people } = table, size = table.ids.length, out = Uint8Array.from({ length: size }, () => 0);
  for (const index of without) out[index] = 1;
  const own = { offsets: new Int32Array(size + 1), steps: new Int32Array(steps.length), ends: new Float64Array(ends.length), starts: starts && new Float64Array(starts.length), of: people && new Int32Array(people.of.length) };
  let place = 0;
  yield* inChunks(size, (from, to) => { for (let index = from; index < to; index++) {
    const begin = offsets[index], end = offsets[index + 1];
    if (!out[index]) {
      own.steps.set(steps.subarray(begin, end), place); own.ends.set(ends.subarray(begin, end), place);
      own.starts?.set(starts!.subarray(begin, end), place); own.of?.set(people!.of.subarray(begin, end), place);
      place += end - begin;
    }
    own.offsets[index + 1] = place;
  } });
  return { ...table, offsets: own.offsets, steps: own.steps.subarray(0, place), ends: own.ends.subarray(0, place), starts: own.starts && own.starts.subarray(0, place), ...(people ? { people: { ...people, of: own.of!.subarray(0, place) } } : {}) };
}
