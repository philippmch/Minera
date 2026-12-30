// Round QD: the cases that started so late that only the quick ones of them are over, when the cases started before a day are set beside those since.
//
// Whoever compared the cases since July with those before read "cases started from 24 Jun 2024 on typically take 12.7 days, the other
// cases 21.1 days" of a process in which nothing had changed: of the cases of the last weeks the slow ones are not over yet, or, in a list
// of closed cases, not in it. The file was made at some moment, and each case had the time up to then only. So those that started later than
// nearly all cases need are left out on both sides, and that is said beside the figures. Where too few would be left ("since last week") the
// two are held to the same time instead: how many were over within the days that half of the later ones have had.

import { RUNNING } from "./case-target";
import { begunBeforeSlices } from "./begun-before";
import { dayWords } from "./case-groups";
import type { CaseSides, Comparison, Pair } from "./compare";
import { flatSpan, type FlatCases } from "./flat-cases";
import { clockDay, type LogClock } from "./log-clock";
import { inOrder } from "./sorted";
import { inChunks, type Slices } from "./slices";

/** Nearly all cases: this share of those that had the time. */
const NEARLY_ALL = 0.98;
/** Cases that must have had it for that to be known, and cases that must be left on either side. */
const KNOWN_BY = 30, LEFT = 30;
/** The share of its cases a side must keep: the first weeks after a change say little of the months since. */
const KEPT = 0.4;
/** Below this share of either side they change nothing. */
const FEW = 0.01;

/** A list of closed cases has less than this part of the running ones to be expected of those that started late. */
const STILL_RUN = 0.25;
/** The steps that close a case must do so for this share of those that are over. */
const CLOSED_BY = 0.5;

/** Of the cases of each side that have had this long (seconds), how many had come to the step that closes them within it; `step` null for several such steps. */
export interface WithinTime { seconds: number; over: Pair<number>; of: Pair<number>; step: number | null; }

export interface LateStarts {
  sides: CaseSides;
  /** How many are left out, and since when (ms), null for none. */
  left: { cases: number; from: number; closed: boolean; /** Round QW: of each side, and how long before the end (seconds) a case must have started. */ each: Pair<number>; need: number } | null;
  /** Where too few would be left; `within` null in a list of closed cases, which has none that are not. */
  tooSoon: { within: WithinTime | null; /** Round QW */ closed?: true } | null;
}

export interface StartSides { sides: CaseSides; /** What a reader is to know of the cases left out, null for none. */ note: string | null; /** Where one side had too little time, or lacks what came before: see `tooSoonToTell`. */ soon?: NonNullable<Comparison["soon"]>; /** Round QW: the cases to compare as far as both could be read, in place of the table given. */ asFar?: AsFar; }
export interface AsFar { table: FlatCases; running: Uint8Array; }

/** The cases started before a day and those since, without those that cannot be held against each other: the ones begun before the log does (begun-before.ts), and those that started too late. */
export function* startSidesSlices(table: FlatCases, sides: CaseSides, names: Pair<string>, running: Uint8Array | null, end: number | null, clock: LogClock): Slices<StartSides> {
  const begun = yield* begunBeforeSlices(table, sides, names);
  if (begun.why) return { sides, note: null, soon: { within: null, why: begun.why } };
  const { sides: own, left, tooSoon } = yield* lateStartSlices(table, begun.sides, running, end), notes = begun.note ? [begun.note] : [];
  if (left) {
    const one = left.cases === 1;
    notes.push(`${left.cases.toLocaleString("en-US")} ${one ? "case" : "cases"} started since ${dayWords(clockDay(clock, left.from))} ${one ? "is" : "are"} left out here: ${left.closed ? "of the cases from then the log has only the quick ones, which are over already." : "of the cases from then only the quick ones are over yet."}`);
  }
  return { sides: own, note: notes.length ? notes.join(" ") : null, ...(tooSoon ? { soon: { within: tooSoon.within } } : {}) };
}

/** Round QW: `kept`: the share of its cases each side must keep; `alike`: where the shares that started late are no further apart, they are as they are on both sides, and nothing is left out. */
export interface LateOptions { kept?: number; alike?: number; /** The share of a side that must have had the time both are held to, half of it otherwise. */ having?: number; }

/** What `neededTimeSlices` reads of each case (seconds are in ms here, as all times are), and of all of them. */
export interface NeededTime {
  /** How long each has had, and took if it is over (NaN otherwise). */ had: Float64Array; took: Float64Array;
  /** Nearly all cases that had this long were over within it; Infinity where that is not known. */ need: number;
  /** Round QX: and half of them: what half of the cases that are over took is less while most still run. */ half: number;
  /** Of those that had less hardly any is there that still runs: a list of closed cases. */ closed: boolean;
  /** Those of `took` in order; the last step of each case, how many ended with each step, and how many wait there. */ allTook: ArrayLike<number>; closing: Int32Array; ended: Int32Array; waiting: Int32Array;
}
/** Round QX: how long nearly all cases need. `untilOf`: when the log of each was made; `counts`: the cases asked, all by default. Null for too few. */
export function* neededTimeSlices({ ids, names, offsets, steps, ends, starts }: FlatCases, running: Uint8Array | null, untilOf: (index: number) => number, counts?: (index: number) => boolean): Slices<NeededTime | null> {
  const size = ids.length, had = new Float64Array(size).fill(NaN), took = new Float64Array(size).fill(NaN);
  // The last step of each case, how many ended with it, and how many are waiting there: whoever stops at one of those is only known to be over later on.
  const closing = new Int32Array(size).fill(-1), ended = new Int32Array(names.length), waiting = new Int32Array(names.length);
  let timed = 0;
  yield* inChunks(size, (from, to) => { for (let index = from; index < to; index++) {
    if (counts && !counts(index)) continue;
    let first = Infinity, last = -Infinity;
    for (let at = offsets[index]; at < offsets[index + 1]; at++) {
      const began = starts && starts[at] <= ends[at] ? starts[at] : ends[at];
      if (began < first) first = began;
      if (ends[at] > last) last = ends[at];
    }
    if (!(first <= last)) continue;
    timed++; had[index] = Math.max(0, untilOf(index) - first); closing[index] = steps[offsets[index + 1] - 1];
    if (running?.[index] === RUNNING) waiting[closing[index]]++; else { took[index] = last - first; ended[closing[index]]++; }
  } });
  if (timed < KNOWN_BY) return null;
  yield;
  // The shortest time that nearly all cases that had it were over within: as it grows, cases come in by how long they took and go by how long they had.
  const allHad = inOrder(had.filter((value) => !Number.isNaN(value))), overHad = inOrder(had.filter((_, index) => !Number.isNaN(took[index]))), allTook = inOrder(took.filter((value) => !Number.isNaN(value)));
  yield;
  let need = Infinity, half = Infinity;
  for (let place = 0, gone = 0, overGone = 0; place < allTook.length; place++) {
    const time = allTook[place];
    if (place + 1 < allTook.length && allTook[place + 1] === time) continue;
    while (gone < allHad.length && allHad[gone] < time) gone++;
    while (overGone < overHad.length && overHad[overGone] < time) overGone++;
    const those = allHad.length - gone;
    if (those < KNOWN_BY) break;
    if (half === Infinity && 2 * (place + 1 - overGone) >= those) half = time;
    if (place + 1 - overGone >= NEARLY_ALL * those) { need = time; break; }
  }
  let due = 0, still = 0;
  yield* inChunks(size, (low, high) => { for (let index = low; index < high; index++) if (had[index] < need) { due += 1 - placeIn(allTook, had[index]) / allTook.length; if (running?.[index] === RUNNING) still++; } });
  return { had, took, need, half, closed: still < STILL_RUN * due, allTook, closing, ended, waiting };
}

/** `running`: the cases that probably still run; `end`: when the log was made (ms), or when that of each case was where they are of several. */
export function* lateStartSlices(table: FlatCases, sides: CaseSides, running: Uint8Array | null, end: number | null | ((index: number) => number) = null, { kept = KEPT, alike = 0, having }: LateOptions = {}): Slices<LateStarts> {
  const { names } = table, size = table.ids.length, one = typeof end === "function" ? NaN : end ?? flatSpan(table)?.[1] ?? NaN, untilOf = typeof end === "function" ? end : () => one, nothing: LateStarts = { sides, left: null, tooSoon: null };
  if (typeof end !== "function" && Number.isNaN(one)) return nothing;
  const needed = yield* neededTimeSlices(table, running, untilOf);
  if (!needed) return nothing;
  const { had, took, need, closed, allTook, closing, ended, waiting } = needed, all = [0, 0], late = [0, 0];
  yield* inChunks(size, (low, high) => { for (let index = low; index < high; index++) {
    if (!sides[index] || Number.isNaN(had[index])) continue;
    all[sides[index] - 1]++;
    if (had[index] < need) late[sides[index] - 1]++;
  } });
  if (late.every((cases, side) => cases < FEW * all[side])) return nothing;
  if (alike && Math.abs(late[0] / all[0] - late[1] / all[1]) < alike) return nothing;
  if (late.every((cases, side) => all[side] - cases >= Math.max(LEFT, kept * all[side]))) {
    const own = sides.slice();
    let from = Infinity;
    for (let index = 0; index < size; index++) if (own[index] && had[index] < need) { own[index] = 0; const began = untilOf(index) - had[index]; if (began < from) from = began; }
    return { sides: own, left: { cases: late[0] + late[1], from, closed, each: [late[0], late[1]], need: need / 1000 }, tooSoon: null };
  }
  yield;
  const closes = names.map((_, step) => ended[step] > 0 && !waiting[step]), by = closes.flatMap((own, step) => own ? [step] : []);
  if (closed || by.reduce((sum, step) => sum + ended[step], 0) < CLOSED_BY * allTook.length) return { sides, left: null, tooSoon: { within: null, ...(closed ? { closed: true as const } : {}) } };
  // The time that half of all cases take, as there a difference shows most; or that half of the cases have had on the side that had less of it.
  const middle = ([1, 2] as const).map((side) => { const own = inOrder(had.filter((value, index) => sides[index] === side && !Number.isNaN(value))); return own.length ? own[having === undefined ? own.length >> 1 : Math.max(0, own.length - Math.max(LEFT, Math.ceil(having * own.length)))] : 0; }), time = Math.min(...middle, allTook[allTook.length >> 1]);
  const over = [0, 0], of = [0, 0];
  for (let index = 0; index < size; index++) if (sides[index] && had[index] >= time) { of[sides[index] - 1]++; if (closes[closing[index]] && took[index] <= time) over[sides[index] - 1]++; }
  const most = by.reduce((best, step) => ended[step] > ended[best] ? step : best, by[0]), closings = by.reduce((sum, step) => sum + ended[step], 0);
  return { sides, left: null, tooSoon: { within: { seconds: time / 1000, over: [over[0], over[1]], of: [of[0], of[1]], step: ended[most] >= NEARLY_ALL * closings ? most : null } } };
}

/** How many of the numbers in order are `value` or less. */
function placeIn(sorted: ArrayLike<number>, value: number): number {
  let low = 0, high = sorted.length;
  while (low < high) { const middle = low + high >> 1; if (sorted[middle] <= value) low = middle + 1; else high = middle; }
  return low;
}
