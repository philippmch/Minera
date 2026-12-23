// Round LM-C126: the amount from which on a step is taken.
//
// A director approves whatever costs 1,000 or more. The ranges of the amount ended at a fifth of the cases each, so the
// Event log said "Amount of 500 or more: 23% of the 681 cases go through “Director approval”", a limit nobody has. Where
// nearly every case from a number on goes through a step and hardly any below it (or the other way round), the ranges end
// at that number, everywhere they are used, and the finding is told by it (outcomes.ts).
import { roundest } from "./number-bands";
import type { AttributeBreakdown } from "./attribute-breakdown";
import { inChunks, type Slices } from "./slices";
import type { Trace } from "./types";

/** A step taken by the cases with `from` or more of a column (`above`), or by those with less. */
export interface StepLimit { step: number; from: number; above: boolean; /** Round LM-C127: of a limit that moved: the one before, and when the first case began that this one held for. */ was?: number; since?: number; }

/** Cases on each side of a limit, and different numbers on each: a column that is nothing but 0 or 1 says what the step says. */
export const LIMIT_CASES = 30;
const FEWEST_VALUES = 5;
/** Of the cases a step is for this many go without it (withdrawn before they came to it), and of the others so many through it. */
const WITHOUT = 0.15, ELSEWHERE = 0.01;
/** Steps looked at for each column, and the limits a column can have. */
const MOST_STEPS = 60, MOST_LIMITS = 2;

/** Whether a step is for the cases on one side of a limit only. */
export const forOneSide = (held: number, cases: number, othersHeld: number, others: number, elsewhere = ELSEWHERE): boolean =>
  cases >= LIMIT_CASES && others >= LIMIT_CASES && cases - held <= WITHOUT * cases && othersHeld <= elsewhere * others;

/** Digits a number needs: 1,000 is rounder than 1,004. */
const digits = (value: number) => String(Math.abs(value)).replace(".", "").replace(/^0+|0+$/g, "").length;

/** The number a limit is said by, above `low` (the largest number below it) and up to `high`. "Over 1,000" is from 1,000.01 on. */
function limitBetween(low: number, high: number, whole: boolean): number {
  const round = roundest(low, high, high) ?? high, next = Number((low + (whole ? 1 : 0.01)).toPrecision(12));
  return digits(low) < digits(round) && next > low && next <= high ? next : round;
}

/** "June 2025" where a limit moved about the turn of a month, as they mostly do, else the day. */
export function movedWords(since: number): string {
  const near = [0, 1].map((later) => { const date = new Date(since); return Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + later, 1); }).find((month) => Math.abs(month - since) <= 7 * 86_400_000);
  return new Date(near ?? since).toLocaleDateString("en-GB", { ...(near === undefined ? { day: "numeric" } : {}), month: "long", year: "numeric", timeZone: "UTC" });
}

/** The best limit of a step over some of the cases, on one side. */
interface Found extends StepLimit { parts: number; }

/** What is read of a column: each case's number, the cases with one, and which steps each goes through. */
interface Read { values: Float64Array; from: Int32Array; did: readonly number[]; whole: boolean; }

/** Cases without the step a limit may leave on its side to be a rounder number, and the part of the side's cases they can be. */
const FORGIVEN = 5, FORGIVEN_SHARE = 0.01, ALWAYS_FORGIVEN = 2;

/**
 * Round LM-C127: one order of 2,007 was withdrawn before it came to the board, and the limit was "2,015". A case without
 * the step beside the limit says nothing of it: where a number with fewer digits lies just past a few of them, it is that.
 */
function limitAt({ values, whole, from, did }: Read, order: Int32Array, cut: number, above: boolean, step: number): number {
  const limit = limitBetween(values[order[cut - 1]], values[order[cut]], whole), most = Math.max(ALWAYS_FORGIVEN, Math.min(FORGIVEN, FORGIVEN_SHARE * (above ? order.length - cut : cut)));
  const without = (index: number) => { for (let one = from[index]; one < from[index + 1]; one++) if (did[one] === step) return false; return true; };
  let low = cut - 1, high = cut;
  for (let left = most; left >= 1 && (above ? low > 0 && without(order[low]) : high < order.length - 1 && without(order[high])); left--) if (above) low--; else high++;
  const wider = limitBetween(values[order[low]], values[order[high]], whole);
  return digits(wider) < digits(limit) ? wider : limit;
}

/** The limits of the asked steps among some cases, given from the lowest number up. */
function* limitsAmong(read: Read, order: Int32Array, asked: readonly number[], elsewhere = ELSEWHERE): Slices<Found[]> {
  const { values, from, did } = read, cases = order.length, place = new Map(asked.map((step, at) => [step, at])), through = new Float64Array(asked.length);
  yield* inChunks(cases, (start, to) => { for (let at = start; at < to; at++) for (let one = from[order[at]]; one < from[order[at] + 1]; one++) { const step = place.get(did[one]); if (step !== undefined) through[step]++; } });
  // Going up the numbers: how many of the cases below went through each step, and where the fewest are on the wrong side.
  const below = new Float64Array(asked.length), best = asked.map((_, at) => [true, false].map((above) => ({ at, above, wrong: Infinity, place: 0, held: 0, distinct: 0 }))).flat();
  let distinct = 0;
  yield* inChunks(cases, (start, to) => { for (let at = start; at < to; at++) {
    if (at === 0 || values[order[at]] > values[order[at - 1]]) {
      if (at > 0) for (const side of best) {
        const all = through[side.at], held = below[side.at], over = cases - at, wrong = side.above ? held + over - (all - held) : at - held + all - held;
        // Of two as good the one that leaves more cases on the step's side.
        if (wrong < side.wrong || !side.above && wrong === side.wrong) { side.wrong = wrong; side.place = at; side.held = held; side.distinct = distinct; }
      }
      distinct++;
    }
    for (let one = from[order[at]]; one < from[order[at] + 1]; one++) { const step = place.get(did[one]); if (step !== undefined) below[step]++; }
  } });
  return best.flatMap(({ at, above, place: cut, held, distinct: under }): Found[] => {
    const all = through[at], sides = [[all - held, cases - cut], [held, cut]] as const, [own, others] = above ? sides : [sides[1], sides[0]];
    return under < FEWEST_VALUES || distinct - under < FEWEST_VALUES || !forOneSide(own[0], own[1], others[0], others[1], elsewhere) ? []
      : [{ step: asked[at], above, from: limitAt(read, order, cut, above, asked[at]), parts: Math.min(own[1], others[1]) }];
  });
}

/** Ranges of the numbers and of the time a limit that moved is first looked for in. */
const PARTS = 200, TIMES = 60;
/** Of the cases the step is not for this many may have it where the limit moved: those that began before it did. */
export const MOVING = 0.03;
/** Cases between the old and the new limit, on each side of the day it moved. */
const BETWEEN = 10;

/**
 * Round LM-C127: limits that moved during the log. The board approves from 1,000 on, since June from 2,500: over the whole
 * year a third of the orders between the two go to the board, so no number parted the cases and nothing was told but
 * that fewer go there. The day it moved is the one that leaves the fewest cases on the wrong side of one limit before it
 * and of another after it.
 */
function* movedLimits(traces: readonly Trace[], read: Read, order: Int32Array, asked: readonly number[]): Slices<Found[]> {
  const cases = order.length, starts = new Float64Array(traces.length).fill(NaN);
  let first = Infinity, last = -Infinity;
  yield* inChunks(cases, (from, to) => { for (let at = from; at < to; at++) {
    const start = Date.parse(traces[order[at]].events[0]?.timestamp ?? "");
    starts[order[at]] = start;
    if (start < first) first = start;
    if (start > last) last = start;
  } });
  if (!(last > first)) return [];
  // Cases by when they began and by number, all and those through each step.
  const timeOf = (index: number) => Math.min(TIMES - 1, Math.floor((starts[index] - first) / (last - first) * TIMES)), partOf = new Int32Array(cases), cells = TIMES * PARTS, all = new Float64Array(cells), held = asked.map(() => new Float64Array(cells)), place = new Map(asked.map((step, at) => [step, at]));
  // Cases of one number are in one range.
  for (let at = 0; at < cases; at++) partOf[at] = at > 0 && read.values[order[at]] === read.values[order[at - 1]] ? partOf[at - 1] : Math.floor(at / cases * PARTS);
  yield* inChunks(cases, (from, to) => { for (let at = from; at < to; at++) {
    const index = order[at];
    if (Number.isNaN(starts[index])) continue;
    const cell = timeOf(index) * PARTS + partOf[at];
    all[cell]++;
    for (let one = read.from[index]; one < read.from[index + 1]; one++) { const step = place.get(read.did[one]); if (step !== undefined) held[step][cell]++; }
  } });
  /** The fewest cases on the wrong side of a limit among those that began before each time (`forward`), or from it on. */
  const fewest = (own: Float64Array, above: boolean, forward: boolean) => {
    const does = new Float64Array(PARTS), not = new Float64Array(PARTS), out = new Float64Array(TIMES + 1).fill(Infinity);
    for (let step = 0; step < TIMES; step++) {
      const time = forward ? step : TIMES - 1 - step;
      for (let part = 0; part < PARTS; part++) { const cell = time * PARTS + part; does[part] += own[cell]; not[part] += all[cell] - own[cell]; }
      // All are over the limit at first, then one range after another is below it.
      let wrong = (above ? not : does).reduce((sum, count) => sum + count, 0), least = wrong;
      for (let part = 0; part < PARTS; part++) { wrong += above ? does[part] - not[part] : not[part] - does[part]; if (wrong < least) least = wrong; }
      out[forward ? time + 1 : time] = least;
    }
    return out;
  };
  const found: Found[] = [];
  for (const [at, step] of asked.entries()) for (const above of [true, false]) {
    yield;
    const before = fewest(held[at], above, true), after = fewest(held[at], above, false), once = before[TIMES];
    let cut = 0;
    for (let time = 1; time < TIMES; time++) if (cut === 0 || before[time] + after[time] < before[cut] + after[cut]) cut = time;
    // Two limits explain what one does not: half of what is on the wrong side of it.
    if (before[cut] + after[cut] > 0.5 * once || once - before[cut] - after[cut] < BETWEEN) continue;
    const early = order.filter((index) => timeOf(index) < cut), late = order.filter((index) => timeOf(index) >= cut);
    const [was] = (yield* limitsAmong(read, early, [step], MOVING)).filter((limit) => limit.above === above), [now] = (yield* limitsAmong(read, late, [step], MOVING)).filter((limit) => limit.above === above);
    if (!was || !now || was.from === now.from) continue;
    // Those between the two limits did it before and do not since, or the other way round: they say when.
    const low = Math.min(was.from, now.from), high = Math.max(was.from, now.from), between = order.filter((index) => read.values[index] >= low && read.values[index] < high && !Number.isNaN(starts[index])).sort((a, b) => starts[a] - starts[b]);
    const does = (index: number) => { for (let one = read.from[index]; one < read.from[index + 1]; one++) if (read.did[one] === step) return true; return false; }, then = above === was.from < now.from;
    let wrong = between.reduce((sum, index) => sum + Number(does(index) === then), 0), least = wrong, moved = 0;
    between.forEach((index, place) => { wrong += does(index) === then ? -1 : 1; if (wrong < least) { least = wrong; moved = place + 1; } });
    if (moved < BETWEEN || between.length - moved < BETWEEN || least > WITHOUT * between.length) continue;
    found.push({ ...now, parts: Math.min(was.parts, now.parts), was: was.from, since: starts[between[moved]] });
  }
  return found;
}

/** The limits of a column with one number a case, the ones that part most cases first. */
export function* stepLimitSlices(traces: readonly Trace[], { key, level }: Pick<AttributeBreakdown, "key" | "level">): Slices<StepLimit[]> {
  const size = traces.length, values = new Float64Array(size).fill(NaN), known: number[] = [], from = new Int32Array(size + 1), did: number[] = [], through: number[] = [], seen: number[] = [];
  yield* inChunks(size, (start, to) => { for (let index = start; index < to; index++) {
    const trace = traces[index];
    let text = level === "case" ? trace.attributes?.[key] : undefined;
    if (level === "event") for (const event of trace.events) { text = event.attributes?.[key]; if (text) break; }
    const value = text ? Number(text) : NaN;
    if (Number.isFinite(value)) {
      values[index] = value; known.push(index);
      for (const { activity } of trace.events) if (seen[activity] !== index) { seen[activity] = index; did.push(activity); through[activity] = (through[activity] ?? 0) + 1; }
    }
    from[index + 1] = did.length;
  } });
  const cases = known.length, asked = through.flatMap((count, step) => count >= LIMIT_CASES * (1 - WITHOUT) && cases - count >= LIMIT_CASES * (1 - ELSEWHERE) ? [step] : []).sort((a, b) => through[b] - through[a]).slice(0, MOST_STEPS);
  if (cases < 2 * LIMIT_CASES || !asked.length) return [];
  const order = Int32Array.from(known).sort((a, b) => values[a] - values[b]), read: Read = { values, from, did, whole: known.every((index) => Number.isInteger(values[index])) };
  yield;
  const found = yield* limitsAmong(read, order, asked), left = asked.filter((step) => !found.some((limit) => limit.step === step));
  if (left.length) found.push(...yield* movedLimits(traces, read, order, left));
  found.sort((a, b) => b.parts - a.parts || through[b.step] - through[a.step]);
  const told = new Set<number>();
  return found.filter(({ from }) => told.has(from) || told.size < MOST_LIMITS && told.add(from)).map(({ parts: _, ...limit }) => limit);
}
