// Round QW: two exports side by side by the cases that had the same chance in both.
//
// An export of the last six weeks has of its cases those that were still open when it begins, which are the slow ones, and of those
// begun in its last weeks only what they have done so far. Beside eight months of the same process it read "on average they take 8.3
// days shorter: 7.6 days less between “Moulds removed” and “Strength tested”" and "typically 15 days, 18.4 before", where nothing had
// changed, with "cases still running read shorter than they will be" below it. As for the cases started since a day (late-starts.ts),
// both are left out on either side and that is said; where an export is too short for that, the two are held to the same time instead.
import { caseSpanSlices } from "./case-groups";
import { calendarSeconds } from "./calendar-seconds";
import { carriedOverSlices } from "./carried-over";
import { RUNNING } from "./case-target";
import type { CaseSides, Pair } from "./compare";
import type { FlatCases } from "./flat-cases";
import { lateStartSlices, type AsFar, type StartSides } from "./late-starts";
import { orderOf } from "./sorted";
import { inChunks, type Slices } from "./slices";
import { underWaySlices } from "./under-way";

/** Cases that must be left of either export, and the share of them. */
export const LEFT = 30, KEPT = 0.15;
/** Where they are held to the same time, the share of an export's cases that must have had it. */
export const HAVING = 0.25;
/** Where the shares to be left out are no further apart than this, both exports are off by as much, and all their cases count. */
export const ALIKE = 0.02;

/** Of a log by itself: its cases that had begun before its time does, by their places. */
export function* begunEarlierSlices(table: FlatCases): Slices<Int32Array | null> {
  const underWay = yield* underWaySlices(table);
  return underWay ? underWay.halfway : (yield* carriedOverSlices(yield* caseSpanSlices(table, calendarSeconds), table))?.cases ?? null;
}

const count = (value: number) => value.toLocaleString("en-US");

export interface ExportsBeside {
  /** The cases of both, one log after the other, and the logs as they were read (their cases in the same order). */ table: FlatCases; sides: CaseSides; logs: Pair<FlatCases>;
  /** Those of either that began in the other and were read on from there (begun-beside.ts). */ on: ReadonlySet<number>;
  running: Uint8Array | null; names: Pair<string>; duration: (seconds: number) => string;
}
export function* exportSidesSlices({ table, sides, logs, on, running, names, duration }: ExportsBeside): Slices<StartSides> {
  const size = sides.length, firstSize = logs[0].ids.length, all = [firstSize, size - firstSize], last = [-Infinity, -Infinity];
  const begun = new Set(on), own = sides.slice(), gone = [0, 0];
  for (const side of [0, 1]) for (const index of (yield* begunEarlierSlices(logs[side])) ?? []) begun.add(index + side * firstSize);
  for (const index of begun) gone[sides[index] - 1]++;
  yield* inChunks(size, (from, to) => { for (let index = from; index < to; index++) for (let at = table.offsets[index]; at < table.offsets[index + 1]; at++) if (table.ends[at] > last[sides[index] - 1]) last[sides[index] - 1] = table.ends[at]; });
  if (!last.every(Number.isFinite)) return { sides, note: null };
  const apart = Math.abs(gone[0] / all[0] - gone[1] / all[1]) >= ALIKE;
  if (apart) {
    const few = gone[0] / all[0] > gone[1] / all[1] ? 0 : 1;
    if (all[few] - gone[few] < LEFT) return { sides, note: null, soon: { within: null, why: `${gone[few] === all[few] ? "all" : "nearly all"} cases of ${names[few]} had begun before it does` } };
    for (const index of begun) own[index] = 0;
  }
  const { sides: held, left, tooSoon } = yield* lateStartSlices(table, own, running, (index) => last[sides[index] - 1], { kept: KEPT, alike: ALIKE, having: HAVING });
  // Also where the later export is long enough: the few that take far longer than nearly all others are over in the older one only, and count there with all of their time.
  const far = tooSoon || left || apart ? yield* asFarSlices(table, held, running, (index) => last[sides[index] - 1], (tooSoon?.closed ?? left?.closed) === true) : null, soon = tooSoon ? { soon: { within: tooSoon.within, ...(far ? { asFar: true as const } : {}) } } : {};
  if (!apart && !left && !far) return { sides, note: null, ...soon };
  const begunOf = apart ? gone : [0, 0], lateOf = left?.each ?? [0, 0], parts: string[] = [];
  const of = (cases: readonly number[]) => cases.flatMap((many, side) => many ? [`${count(many)} of ${names[side]}`] : []).join(" and ");
  if (begunOf[0] + begunOf[1]) parts.push(`${of(begunOf)} had begun before the export does, which has only the slow ones of those`);
  if (left) parts.push(`${of(lateOf)} started less than ${duration(left.need)} before the export ends, ${left.closed ? "which has only the quick ones of those" : "and only the quick ones of those are over yet"}`);
  const note = [...parts.length ? [`Only cases that had the same chance are held side by side: ${parts.join("; ")}.`] : [], ...far ? [`Each case of ${names[1 - far.than]} is read only as far as one of ${names[far.than]} could be by now.`] : []].join(" ");
  return { sides: far?.sides ?? held, note, ...soon, ...(far ? { asFar: far.asFar } : {}) };
}

/**
 * The cases of every export read as they would be had each been made as soon after they began as the others were: what they came to later is left out. Of a list of
 * closed cases (`closed`) those not over by then are none. The cases of each log are lined up by how much time they had, and those at the same part of the line get the
 * least that any log has there; drawing the time by lot kept, of two logs of the same length, the cases of the one that were given little. Null where too few are left.
 * `than`: the log with the least time, by its place; `sides`: 1 for the first export's, up to `many`, 0 for none; `untilOf`: how long the log of each case goes on (ms).
 */
export function* asFarSlices(table: FlatCases, sides: CaseSides, running: Uint8Array | null, untilOf: (index: number) => number, closed: boolean, many = 2): Slices<{ than: number; sides: CaseSides; asFar: AsFar } | null> {
  const { offsets, ends, starts, steps, people, turned } = table, size = sides.length, until = new Float64Array(size).fill(Infinity), first = new Float64Array(size).fill(NaN);
  yield* inChunks(size, (from, to) => { for (let index = from; index < to; index++) {
    let begin = Infinity;
    if (sides[index]) for (let at = offsets[index]; at < offsets[index + 1]; at++) { const time = starts && starts[at] <= ends[at] ? starts[at] : ends[at]; if (time < begin) begin = time; }
    if (begin < Infinity) first[index] = begin;
  } });
  const lines: { cases: Int32Array; had: Float64Array }[] = [];
  for (let side = 0; side < many; side++) {
    let own = 0;
    for (let index = 0; index < size; index++) if (sides[index] === side + 1 && !Number.isNaN(first[index])) own++;
    const cases = new Int32Array(own), had = new Float64Array(own);
    for (let index = 0, place = 0; index < size; index++) if (sides[index] === side + 1 && !Number.isNaN(first[index])) { cases[place] = index; had[place++] = Math.max(0, untilOf(index) - first[index]); }
    yield;
    const order = orderOf(had);
    lines.push({ cases: Int32Array.from(order, (place) => cases[place]), had: Float64Array.from(order, (place) => had[place]) });
    yield;
  }
  const taken = lines.flatMap(({ cases }, side) => cases.length ? [side] : []);
  if (taken.length < 2) return null;
  const middle = (side: number) => lines[side].had[lines[side].had.length >> 1], than = taken.reduce((least, side) => middle(side) < middle(least) ? side : least), own = sides.slice(), kept = lines.map(() => 0);
  for (const side of taken) {
    const { cases, had } = lines[side];
    yield* inChunks(cases.length, (from, to) => { for (let place = from; place < to; place++) {
      const part = (place + 0.5) / cases.length;
      let time = had[place];
      for (const other of taken) { const theirs = lines[other].had[Math.floor(part * lines[other].had.length)]; if (theirs < time) time = theirs; }
      if (time < had[place]) until[cases[place]] = first[cases[place]] + time;
    } });
  }
  const out = { offsets: new Int32Array(size + 1), steps: new Int32Array(steps.length), ends: new Float64Array(steps.length), starts: starts && new Float64Array(steps.length), of: people && new Int32Array(steps.length) }, still = running ? running.slice() : new Uint8Array(size), over = turned?.slice();
  let place = 0;
  yield* inChunks(size, (from, to) => { for (let index = from; index < to; index++) {
    let cut = false;
    for (let at = offsets[index]; at < offsets[index + 1]; at++) {
      if (ends[at] > until[index]) { cut = true; continue; }
      out.steps[place] = steps[at]; out.ends[place] = ends[at];
      if (out.starts) out.starts[place] = starts![at];
      if (out.of) out.of[place] = people!.of[at];
      place++;
    }
    out.offsets[index + 1] = place;
    if (cut) { still[index] = RUNNING; if (over) over[index] = 0; if (closed) own[index] = 0; }
    if (own[index]) kept[own[index] - 1]++;
  } });
  if (taken.some((side) => kept[side] < LEFT)) return null;
  return { than, sides: own, asFar: { running: still, table: { ...table, offsets: out.offsets, steps: out.steps.subarray(0, place), ends: out.ends.subarray(0, place), starts: out.starts && out.starts.subarray(0, place), ...(out.of ? { people: { ...people!, of: out.of.subarray(0, place) } } : {}), ...(over ? { turned: over } : {}) } } };
}
