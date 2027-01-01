// Round QB: cases an export holds the later steps of only. "All events of the last seven months" has of the cases that were
// under way when its time began what they did since then: they start with whatever step came next, and seem over in a few
// days. Read as what the first weeks were like, "since Jul 2024 cases take 6.5 days longer" was told of a process in which
// nothing had changed; 16 of 26 made-up logs of that kind had a false line in "In short", most of them of this sort.

import type { FlatCases } from "./flat-cases";
import { withoutLateBeginnings } from "./late-beginnings";
import { numberList } from "./number-list";
import { inChunks, sharedSlices, type Slices } from "./slices";
import { usualWait } from "./usual-waits";

/** So many of them at least, and so many times as many as start with such a step in as long a time later on. */
const UNDER_WAY = 8, MORE = 3;

export interface UnderWay {
  /** By their places in the log: as in open-cases.ts they start with a step most cases come to from another one, no later than that usually takes. */
  cases: Int32Array;
  /** All that start with such a step, whenever: one may have waited longer than usual, and with those of the first weeks alone left out, fewer and fewer cases would seem to do the first step. */
  halfway: Int32Array;
  /** Round LM-C356: of these the ones that came to their step no later than the longest any case waited for it: nobody can say of them that they did not do what comes before. */
  perhaps: Int32Array;
}

/** The cases under way when the log begins, or null where they are no more than start halfway at any time. */
export const underWaySlices = (table: FlatCases): Slices<UnderWay | null> => foundOf(table, [], () => findUnderWay(table));
/** The cases of which nobody can say that they left out a step: `cut`, those the log's start cuts short (open-cases.ts), and the few that had waited longer still. */
export function* firstStepsUnknownSlices(table: FlatCases, cut: readonly string[] = []): Slices<readonly string[]> {
  const perhaps = (yield* underWaySlices(table))?.perhaps;
  return perhaps ? [...new Set([...cut, ...Array.from(perhaps, (index) => table.ids[index])])] : cut;
}
const foundOf = sharedSlices<UnderWay | null>();

function* findUnderWay({ offsets, steps, ends, names, ids }: FlatCases): Slices<UnderWay | null> {
  const size = ids.length, first = new Int32Array(size).fill(-1), start = new Float64Array(size).fill(NaN), having = new Uint32Array(names.length), starting = new Uint32Array(names.length), seen = new Int32Array(names.length).fill(-1);
  let begin = Infinity, end = -Infinity;
  yield* inChunks(size, (from, to) => { for (let index = from; index < to; index++) {
    for (let at = offsets[index]; at < offsets[index + 1]; at++) {
      const time = ends[at], step = steps[at];
      if (seen[step] !== index) { seen[step] = index; having[step]++; }
      if (!Number.isNaN(time) && !(time >= start[index])) { start[index] = time; first[index] = step; }
      if (time > end) end = time;
    }
    if (first[index] < 0) continue;
    starting[first[index]]++;
    if (start[index] < begin) begin = start[index];
  } });
  // Round LM-C355: nor does a case begin with a step that only seems a beginning in a log shorter than its cases.
  const begins = yield* withoutLateBeginnings(Uint8Array.from(names, (_, step) => Number(starting[step] > 0 && 2 * starting[step] >= having[step])), having, starting, { cases: size, step: (index) => first[index], time: (index) => start[index], span: [begin, end],
    eachOf: (index, tell) => { for (let at = offsets[index]; at < offsets[index + 1]; at++) if (!Number.isNaN(ends[at])) tell(steps[at], ends[at]); } });
  const waits = names.map((_, step) => starting[step] > 0 && !begins[step] ? numberList() : null);
  let halfway = 0;
  waits.forEach((list, step) => { if (list) halfway += starting[step]; });
  if (halfway < UNDER_WAY) return null;
  yield;
  // How long cases take to come to these steps from the one before.
  yield* inChunks(size, (from, to) => { for (let index = from; index < to; index++) {
    let before = NaN;
    for (let at = offsets[index]; at < offsets[index + 1]; at++) {
      const time = ends[at];
      if (Number.isNaN(time)) continue;
      if (time >= before) waits[steps[at]]?.push(time - before);
      before = time;
    }
  } });
  const within = waits.map((list) => list?.length ? usualWait(list.all()) : NaN), longest = waits.map((list) => list?.length ? list.all().reduce((most, wait) => Math.max(most, wait), 0) : Infinity), perhaps: number[] = [], counted = new Uint32Array(names.length), found: number[] = [], all: number[] = [];
  yield;
  for (let index = 0; index < size; index++) {
    const step = first[index];
    if (step < 0 || !waits[step]) continue;
    all.push(index);
    if (start[index] - begin <= longest[step]) perhaps.push(index);
    if (start[index] - begin <= within[step]) { counted[step]++; found.push(index); }
  }
  // By the rate of the time after, over as long.
  let usual = 0;
  within.forEach((wait, step) => { if (counted[step] && end - begin > wait) usual += (starting[step] - counted[step]) * wait / (end - begin - wait); });
  return found.length >= UNDER_WAY && found.length >= MORE * usual ? { cases: Int32Array.from(found), halfway: Int32Array.from(all), perhaps: Int32Array.from(perhaps) } : null;
}
