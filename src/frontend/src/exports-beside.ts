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
import { inOrder } from "./sorted";
import { inChunks, type Slices } from "./slices";
import { underWaySlices } from "./under-way";

/** Cases that must be left of either export, and the share of them. */
const LEFT = 30, KEPT = 0.15;
/** Where they are held to the same time, the share of an export's cases that must have had it. */
const HAVING = 0.25;
/** Where the shares to be left out are no further apart than this, both exports are off by as much, and all their cases count. */
const ALIKE = 0.02;

/** Of a log by itself: its cases that had begun before its time does, by their places. */
function* begunEarlierSlices(table: FlatCases): Slices<Int32Array | null> {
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
  const far = tooSoon || left || apart ? yield* asFarSlices(table, held, running, last, (tooSoon?.closed ?? left?.closed) === true) : null, soon = tooSoon ? { soon: { within: tooSoon.within, ...(far ? { asFar: true as const } : {}) } } : {};
  if (!apart && !left && !far) return { sides, note: null, ...soon };
  const begunOf = apart ? gone : [0, 0], lateOf = left?.each ?? [0, 0], parts: string[] = [];
  const of = (cases: readonly number[]) => cases.flatMap((many, side) => many ? [`${count(many)} of ${names[side]}`] : []).join(" and ");
  if (begunOf[0] + begunOf[1]) parts.push(`${of(begunOf)} had begun before the export does, which has only the slow ones of those`);
  if (left) parts.push(`${of(lateOf)} started less than ${duration(left.need)} before the export ends, ${left.closed ? "which has only the quick ones of those" : "and only the quick ones of those are over yet"}`);
  const note = [...parts.length ? [`Only cases that had the same chance are held side by side: ${parts.join("; ")}.`] : [], ...far ? [`Each case of ${names[far.of]} is read only as far as one of ${names[1 - far.of]} could be by now.`] : []].join(" ");
  return { sides: far?.sides ?? held, note, ...soon, ...(far ? { asFar: far.asFar } : {}) };
}

/** Each case of the longer export gets the time that one of the shorter has had, spread evenly over all of them (the golden ratio's multiples, as in as-soon.ts). */
const SPREAD = (Math.sqrt(5) - 1) / 2;

/**
 * The cases of the export that had more time, read as they would be had it been made as soon after they began as the other one was: what they came
 * to later is left out. Of a list of closed cases (`closed`) those not over by then are none. Null where too few had as much time.
 */
function* asFarSlices(table: FlatCases, sides: CaseSides, running: Uint8Array | null, last: readonly number[], closed: boolean): Slices<{ of: 0 | 1; sides: CaseSides; asFar: AsFar } | null> {
  const { offsets, ends, starts, steps, people, turned } = table, size = sides.length, first = new Float64Array(size).fill(NaN);
  yield* inChunks(size, (from, to) => { for (let index = from; index < to; index++) {
    let begin = Infinity;
    if (sides[index]) for (let at = offsets[index]; at < offsets[index + 1]; at++) { const time = starts && starts[at] <= ends[at] ? starts[at] : ends[at]; if (time < begin) begin = time; }
    if (begin < Infinity) first[index] = begin;
  } });
  const had = ([0, 1] as const).map((side) => inOrder(Float64Array.from(first, (begin, index) => sides[index] === side + 1 ? last[side] - begin : NaN).filter((time) => !Number.isNaN(time)))), middle = had.map((own) => own.length ? own[own.length >> 1] : 0);
  const of = middle[0] > middle[1] ? 0 : 1, times = had[1 - of], own = sides.slice(), kept = [0, 0];
  if (!times.length) return null;
  const out = { offsets: new Int32Array(size + 1), steps: new Int32Array(steps.length), ends: new Float64Array(steps.length), starts: starts && new Float64Array(steps.length), of: people && new Int32Array(steps.length) }, still = running ? running.slice() : new Uint8Array(size), over = turned?.slice();
  let place = 0, turn = 0;
  yield* inChunks(size, (from, to) => { for (let index = from; index < to; index++) {
    let until = Infinity, cut = false;
    if (sides[index] === of + 1 && !Number.isNaN(first[index])) {
      const time = times[Math.floor(turn++ * SPREAD % 1 * times.length)];
      if (last[of] - first[index] < time) own[index] = 0; else until = first[index] + time;
    }
    for (let at = offsets[index]; at < offsets[index + 1]; at++) {
      if (ends[at] > until) { cut = true; continue; }
      out.steps[place] = steps[at]; out.ends[place] = ends[at];
      if (out.starts) out.starts[place] = starts![at];
      if (out.of) out.of[place] = people!.of[at];
      place++;
    }
    out.offsets[index + 1] = place;
    if (cut) { still[index] = RUNNING; if (over) over[index] = 0; if (closed) own[index] = 0; }
    if (own[index]) kept[own[index] - 1]++;
  } });
  if (Math.min(...kept) < LEFT) return null;
  return { of, sides: own, asFar: { running: still, table: { ...table, offsets: out.offsets, steps: out.steps.subarray(0, place), ends: out.ends.subarray(0, place), starts: out.starts && out.starts.subarray(0, place), ...(out.of ? { people: { ...people!, of: out.of.subarray(0, place) } } : {}), ...(over ? { turned: over } : {}) } } };
}
