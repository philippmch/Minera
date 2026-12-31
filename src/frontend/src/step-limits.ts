// Round LM-C126: the amount from which on a step is taken.
//
// A director approves whatever costs 1,000 or more. The ranges of the amount ended at a fifth of the cases each, so the
// Event log said "Amount of 500 or more: 23% of the 681 cases go through “Director approval”", a limit nobody has. Where
// nearly every case from a number on goes through a step and hardly any below it (or the other way round), the ranges end
// at that number, everywhere they are used, and the finding is told by it (outcomes.ts).
//
// Round LM-C140: and the number from which on it is taken more often. A shop cancels 30% of the orders over 80 and 3% of the
// others: the ranges ended at 50, and the finding was "50 or more: 86% are delivered, 91% of the others". Where the share
// jumps at a number, a range begins there; the finding itself is told as any other range's is.
//
// Round LM-C141: and the number from which on a step is waited for longer. A bank decides on loans of 250,000 or more in a
// committee that meets every other week, which no step of the log says: the ranges ended at 200,000 and at 300,000.
import { comesAfterSlices } from "./comes-after";
import { pastRound, roundest } from "./number-bands";
import type { AttributeBreakdown } from "./attribute-breakdown";
import { caseStarts, readColumns } from "./event-codes";
import { eventInstants } from "./log-clock";
import { cellAt } from "./lean-cases";
import { beyondLuck, logFactorial } from "./chance";
import { inChunks, sharedSlices, type Slices } from "./slices";
import { numberList, numbersOf } from "./number-list";
import { orderOf, placed, ranks } from "./sorted";
import type { Trace } from "./types";

/** A step taken by the cases with `from` or more of a column (`above`), or by those with less. */
export interface StepLimit { step: number; from: number; above: boolean; /** Round LM-C127: of a limit that moved: the one before, and when the first case began that this one held for. Round LM-C128: without one before, the step came with its limit. */ was?: number; since?: number; /** Round LM-C128: it had moved to that one before: from which number, and when. */ first?: { was: number; since: number }; }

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

/** Round LM-C196: cases on each side of a limit that parts them without exception, different numbers there, and how rarely luck may do so (as a logarithm). */
const PARTED_CASES = 8, PARTED_VALUES = 2, PARTED_LUCK = Math.log(1e-6);
/**
 * Round LM-C196: whether a step is for the cases on one side of a limit only, though they are few. A foundation's board votes on
 * grants of 50,000 or more: that was 25 of 58, and the log said "“50000”: 100% go through “Board vote”, 28% of the others" of one
 * of the three amounts. Nobody on the other side may have the step, and those with it must hardly ever all fall on one side by luck.
 */
export const partsFew = (held: number, cases: number, othersHeld: number, others: number): boolean =>
  cases >= PARTED_CASES && others >= PARTED_CASES && othersHeld === 0 && cases - held <= WITHOUT * cases
  && logFactorial(cases) - logFactorial(cases - held) - logFactorial(cases + others) + logFactorial(cases + others - held) <= PARTED_LUCK;

/** Digits a number needs: 1,000 is rounder than 1,004. */
const digits = (value: number) => String(Math.abs(value)).replace(".", "").replace(/^0+|0+$/g, "").length;

/** The number a limit is said by, above `low` (the largest number below it) and up to `high`. "Over 1,000" is from 1,000.01 on. */
export function limitBetween(low: number, high: number, whole: boolean): number {
  const round = roundest(low, high, high) ?? high, next = Number((low + (whole ? 1 : 0.01)).toPrecision(12));
  return digits(low) < digits(round) && next > low && next <= high ? next : round;
}

/** A limit as it is told: "1,000". */
export const limitText = (value: number): string => (pastRound(value) ?? value).toLocaleString("en-US", { maximumFractionDigits: 2 });

/** The month a limit moved at the turn of, as they mostly do. */
export const movedMonth = (since: number): number | undefined => [0, 1].map((later) => { const date = new Date(since); return Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + later, 1); }).find((month) => Math.abs(month - since) <= 7 * 86_400_000);

/** "June 2025" where a limit moved about the turn of a month, else the day. */
export function movedWords(since: number): string {
  const near = movedMonth(since);
  return new Date(near ?? since).toLocaleDateString("en-GB", { ...(near === undefined ? { day: "numeric" } : {}), month: "long", year: "numeric", timeZone: "UTC" });
}

/** The best limit of a step over some of the cases, on one side. */
interface Found extends StepLimit { parts: number; }

/** Which steps each case goes through, in the order it first came to them, and when; and when each case begins and ends. */
interface Went { from: Int32Array; did: Int32Array; at: Float64Array; starts: Float64Array; ends: Float64Array; most: number; }
/**
 * What is read of a column: its cases from the lowest number up, each with its number, the steps it goes through and when it begins.
 * Round NR: they lie in this order, not looked up in the log's for every step: the processor fetches what comes next ahead of time, which halves what counting them takes on 3.1 million events.
 */
interface Read { values: Float64Array; from: Int32Array; did: Uint16Array | Int32Array; starts: Float64Array; whole: boolean; went: Went; /** Each one's place in the log. */ cases: Int32Array; /** Above the last step any of the cases with a number takes. */ most: number; /** Round LM-C182: each number must go with its side (`onTheirSides`). */ few: boolean; }

/** Round NR: a log's events in rows of numbers: case `c` has those from starts[c] to starts[c + 1], event `e` is of step steps[e] (below `width`) at times[e] (ms, NaN without). */
export interface EventNumbers { starts: Int32Array; steps: Int32Array; width: number; times: Float64Array; }
const numbersOfLog = sharedSlices<EventNumbers>();
export const eventNumberSlices = (traces: readonly Trace[]): Slices<EventNumbers> => numbersOfLog(traces, [], function* () {
  const starts = caseStarts(traces), known = readColumns(traces), steps = known?.steps ?? new Int32Array(starts[traces.length]), times = new Float64Array(steps.length);
  let width = known?.width ?? 0;
  yield* inChunks(traces.length, (from, to) => { for (let index = from; index < to; index++) {
    const { events } = traces[index], own = eventInstants(events), at = starts[index];
    // A loop: `set` takes longer for the few events of a case.
    for (let one = 0; one < own.length; one++) times[at + one] = own[one];
    if (!known) for (let one = 0; one < events.length; one++) { const { activity } = events[one]; steps[at + one] = activity; if (activity >= width) width = activity + 1; }
  } });
  return { starts, steps, width, times };
});

const wentOf = sharedSlices<Went>();
/** Round NI: read once for all the columns of a log, not for each. */
const wentSlices = (log: EventNumbers): Slices<Went> => wentOf(log.steps, [], function* () {
  const { times, steps, width: most } = log, size = log.starts.length - 1, from = new Int32Array(size + 1), starts = new Float64Array(size), ends = new Float64Array(size), seen = new Int32Array(most), did = new Int32Array(steps.length), at = new Float64Array(steps.length);
  let next = 0;
  yield* inChunks(size, (start, to) => { for (let index = start; index < to; index++) {
    const first = log.starts[index], end = log.starts[index + 1];
    starts[index] = first < end ? times[first] : NaN; ends[index] = first < end ? times[end - 1] : NaN;
    for (let one = first; one < end; one++) {
      const step = steps[one];
      if (seen[step] === index + 1) continue;
      seen[step] = index + 1;
      did[next] = step; at[next++] = times[one];
    }
    from[index + 1] = next;
  } });
  return { from, did: did.slice(0, next), at: at.slice(0, next), starts, ends, most };
});
/** Of each step below `most` its place among the asked ones, -1 for the others. */
function placesOf(asked: readonly number[], most: number): Int32Array {
  const places = new Int32Array(most).fill(-1);
  asked.forEach((step, at) => { places[step] = at; });
  return places;
}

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
  // Round LM-C144: those with the step among them are for the wider limit (it began to hold while they were under way: "403,000").
  for (let left = most; above ? low > 0 : high < order.length - 1;) {
    if (without(order[above ? low : high]) && --left < 0) break;
    if (above) low--; else high++;
  }
  const wider = limitBetween(values[order[low]], values[order[high]], whole);
  return digits(wider) < digits(limit) ? wider : limit;
}

/** The limits of the asked steps among some cases, given from the lowest number up. */
function* limitsAmong(read: Read, order: Int32Array, asked: readonly number[], elsewhere = ELSEWHERE, few = false): Slices<Found[]> {
  if (!asked.length) return [];
  const { values, from, did } = read, cases = order.length, place = placesOf(asked, read.went.most), through = new Float64Array(asked.length);
  yield* inChunks(cases, (start, to) => { for (let at = start; at < to; at++) for (let one = from[order[at]]; one < from[order[at] + 1]; one++) { const step = place[did[one]]; if (step >= 0) through[step]++; } });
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
    for (let one = from[order[at]]; one < from[order[at] + 1]; one++) { const step = place[did[one]]; if (step >= 0) below[step]++; }
  } });
  return best.flatMap(({ at, above, place: cut, held, distinct: under }): Found[] => {
    const all = through[at], sides = [[all - held, cases - cut], [held, cut]] as const, [own, others] = above ? sides : [sides[1], sides[0]];
    const distinctThere = Math.min(under, distinct - under);
    return !(distinctThere >= FEWEST_VALUES && forOneSide(own[0], own[1], others[0], others[1], elsewhere)) && !(few && distinctThere >= PARTED_VALUES && distinct >= FEWEST_VALUES && partsFew(own[0], own[1], others[0], others[1])) ? []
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
function* movedLimits(read: Read, order: Int32Array, asked: readonly number[]): Slices<Found[]> {
  const cases = order.length, { starts, went: { most } } = read;
  let first = Infinity, last = -Infinity;
  for (let at = 0; at < cases; at++) { const start = starts[order[at]]; if (start < first) first = start; if (start > last) last = start; }
  if (!(last > first)) return [];
  const knownTo = yield* knownUntil(read, order, asked);
  // Cases by when they began and by number, all and those through each step.
  const timeOf = (index: number) => Math.min(TIMES - 1, Math.floor((starts[index] - first) / (last - first) * TIMES)), partOf = new Int32Array(cases), cells = TIMES * PARTS, all = asked.map(() => new Float64Array(cells)), known = new Float64Array(cells), held = asked.map(() => new Float64Array(cells)), place = placesOf(asked, most);
  // Cases of one number are in one range.
  for (let at = 0; at < cases; at++) partOf[at] = at > 0 && read.values[order[at]] === read.values[order[at - 1]] ? partOf[at - 1] : Math.floor(at / cases * PARTS);
  // Round NL: most cases are known of for every step, and are counted once for all of them.
  const knownToAll = Math.min(...knownTo);
  yield* inChunks(cases, (from, to) => { for (let at = from; at < to; at++) {
    const index = order[at];
    if (Number.isNaN(starts[index])) continue;
    const cell = timeOf(index) * PARTS + partOf[at], ofAll = starts[index] <= knownToAll;
    if (ofAll) known[cell]++;
    else for (let step = 0; step < asked.length; step++) if (starts[index] <= knownTo[step]) all[step][cell]++;
    for (let one = read.from[index]; one < read.from[index + 1]; one++) { const step = place[read.did[one]]; if (step >= 0) { held[step][cell]++; if (!ofAll && starts[index] > knownTo[step]) all[step][cell]++; } }
  } });
  for (const own of all) for (let cell = 0; cell < cells; cell++) own[cell] += known[cell];
  /** The fewest cases on the wrong side of a limit among those that began in a part of the time up to each time (`forward`), or from it on. */
  const fewest = (own: Float64Array, all: Float64Array, above: boolean, [first, until]: Span, forward: boolean) => {
    const does = new Float64Array(PARTS), not = new Float64Array(PARTS), out = new Float64Array(TIMES + 1).fill(Infinity);
    for (let step = 0; step < until - first; step++) {
      const time = forward ? first + step : until - 1 - step;
      for (let part = 0; part < PARTS; part++) { const cell = time * PARTS + part; does[part] += own[cell]; not[part] += all[cell] - own[cell]; }
      // All are over the limit at first, then one range after another is below it.
      let wrong = (above ? not : does).reduce((sum, count) => sum + count, 0), least = wrong;
      for (let part = 0; part < PARTS; part++) { wrong += above ? does[part] - not[part] : not[part] - does[part]; if (wrong < least) least = wrong; }
      out[forward ? time + 1 : time] = least;
    }
    return out;
  };
  /** Where the time parts best into one limit and another. */
  const parted = (own: Float64Array, all: Float64Array, above: boolean, span: Span) => {
    const before = fewest(own, all, above, span, true), after = fewest(own, all, above, span, false);
    let cut = span[0] + 1;
    for (let time = cut; time < span[1]; time++) if (before[time] + after[time] < before[cut] + after[cut]) cut = time;
    return { once: before[span[1]], cut, wrong: before[cut] + after[cut] };
  };
  const found: Found[] = [];
  for (const [at, step] of asked.entries()) for (const above of [true, false]) {
    yield;
    const whole = parted(held[at], all[at], above, [0, TIMES]);
    if (whole.once - whole.wrong < BETWEEN) continue;
    const does = (index: number) => { for (let one = read.from[index]; one < read.from[index + 1]; one++) if (read.did[one] === step) return true; return false; }, known = order.filter((index) => starts[index] <= knownTo[at] || does(index));
    const limitOf = function* ([from, until]: Span) { return (yield* limitsAmong(read, known.filter((index) => { const time = timeOf(index); return time >= from && time < until; }), [step], MOVING)).find((limit) => limit.above === above); };
    /** A step nobody takes yet: its limit is beyond every number. Those that began before it came and got to it later are few. */
    const unknown = ([from, until]: Span): Found | undefined => { let cases = 0, own = 0; for (let cell = from * PARTS; cell < until * PARTS; cell++) { cases += all[at][cell]; own += held[at][cell]; } return cases >= LIMIT_CASES && own <= MOVING * cases ? { step, above, from: above ? Infinity : -Infinity, parts: cases } : undefined; };
    // Round LM-C128: from 5,000 on, then 10,000, then 15,000: the half that has no limit of its own has two.
    const spans: Span[] = [[0, whole.cut], [whole.cut, TIMES]], limits = [(yield* limitOf(spans[0])) ?? unknown(spans[0]), yield* limitOf(spans[1])];
    let { wrong } = whole;
    if (!limits[0] !== !limits[1]) {
      const place = limits[0] ? 1 : 0, half = spans[place];
      if (half[1] - half[0] < 2) continue;
      const again = parted(held[at], all[at], above, half), halves: Span[] = [[half[0], again.cut], [again.cut, half[1]]];
      wrong -= again.once - again.wrong;
      spans.splice(place, 1, ...halves); limits.splice(place, 1, (yield* limitOf(halves[0])) ?? (place ? undefined : unknown(halves[0])), yield* limitOf(halves[1]));
    }
    // Two limits explain what one does not: half of what is on the wrong side of it.
    if (wrong > 0.5 * whole.once || !limits.every((limit): limit is Found => limit !== undefined)) continue;
    // Those between two limits did it before and do not since, or the other way round: they say when.
    const moved = limits.slice(1).map((now, place) => {
      const was = limits[place], low = Math.min(was.from, now.from), high = Math.max(was.from, now.from), then = above === was.from < now.from, between = known.filter((index) => { const time = timeOf(index); return read.values[index] >= low && read.values[index] < high && time >= spans[place][0] && time < spans[place + 1][1]; }).sort((a, b) => starts[a] - starts[b]);
      let off = between.reduce((sum, index) => sum + Number(does(index) === then), 0), least = off, cut = 0;
      between.forEach((index, at) => { off += does(index) === then ? -1 : 1; if (off < least) { least = off; cut = at + 1; } });
      return cut < BETWEEN || between.length - cut < BETWEEN || least > WITHOUT * between.length ? NaN : starts[between[cut]];
    });
    if (moved.some(Number.isNaN)) continue;
    const [last, before, first] = [...limits].reverse(), [since, sinceBefore] = [...moved].reverse();
    found.push({ ...last, parts: Math.min(...limits.map(({ parts }) => parts)), ...(Number.isFinite(before.from) ? { was: before.from } : {}), since, ...(first && Number.isFinite(first.from) ? { first: { was: first.from, since: sinceBefore } } : {}) });
  }
  return found;
}
/** Of the cases that go through a step, how many are there after the time it is waited for. */
const THERE = 0.95;
/**
 * Round LM-C138: until when a case must have begun for the lack of a step to say something. Of the tenders of the last six
 * weeks hardly one had got as far as the committee: they stood on the wrong side of its limit, and it was not found.
 */
function* knownUntil({ from, did, starts, cases, went: { from: wentFrom, at: came, ends, most } }: Read, order: Int32Array, asked: readonly number[]): Slices<number[]> {
  const place = placesOf(asked, most), waited = asked.map(numberList);
  let last = -Infinity;
  yield* inChunks(order.length, (start, to) => { for (let at = start; at < to; at++) {
    const index = order[at], end = ends[cases[index]], shift = wentFrom[cases[index]] - from[index];
    if (end > last) last = end;
    for (let one = from[index]; one < from[index + 1]; one++) {
      const step = place[did[one]];
      if (step < 0) continue;
      const after = came[one + shift] - starts[index];
      if (after >= 0) waited[step].push(after);
    }
  } });
  return waited.map((times) => times.length ? last - placed(times.all(), Math.floor(THERE * (times.length - 1))) : Infinity);
}
/** From one of the times to before another. */
type Span = readonly [from: number, until: number];

/** Numbers at which a jump is looked for, how sure it must be (in standard errors: every number and step is tried), and how wide. */
const CUTS = 400, SURE = 6, JUMP = 0.1;
/**
 * Round LM-C342: how far from chance a jump must be where it is worked out exactly. A lender denies 17 of the 45 loans with a credit score
 * under 640 and 38 of the other 565, which luck does once in ten million times; the errors, too rough a measure of so few cases, came to 5.2,
 * and nothing said so. A share drawn by luck gets this far at one of all the numbers of a column once in some 50,000 times.
 */
const SURE_EXACTLY = 5, WORTH_COUNTING = 4;
/** The part of the smaller side's cases that is next to the number, and how much of the jump there must be among those: a share that climbs all the way has none. */
const NEXT_TO = 0.4, THERE_TOO = 0.7;
/** How much less sure (squared) a rounder number near the best may be. */
const AS_GOOD = 4;
/** Round LM-C182: and how much less a far rounder one right beside it (by this part of it) may be. */
const HARDLY_LESS = 16, BESIDE = 0.02;

/** Round LM-C286: how much a surer slope may climb, of what a jump does, for the jump to count beside it. Round LM-C287: as much: from 40 kg on 40% are sedated, 7% of the lighter ones, and as cats weigh little "20 or more" was told, 15% and 7%. */
const HIDES = 1;

/** A number at which something jumps, and how surely. */
interface Jump { at: number; sure: number; /** Of a share, that of the step. */ step?: number; /** Round LM-C285: of a wait, the step it is for. */ waited?: number; }
/** The places in order at which a jump is looked for, each where the next number begins, so that cases of one number stay together. */
function cutsOf({ values }: Read, order: Int32Array): number[] {
  const cases = order.length, cuts: number[] = [];
  for (let one = 1, last = 0; one < CUTS; one++) {
    let cut = Math.max(last + 1, Math.floor(one / CUTS * cases));
    while (cut < cases && values[order[cut]] === values[order[cut - 1]]) cut++;
    if (cut >= cases) break;
    cuts.push(last = cut);
  }
  return cuts;
}
/** Two of the cuts, by their places among them. */
type Around = readonly [low: number, high: number];
/** Cases looked at one by one around the surest cut, at most. */
const CLOSELY = 4000;
/**
 * Round LM-C179: the cuts on both sides of the surest one that are nearly as sure. Of 500 quotes every one is a cut, so the
 * ones right beside it were those of 200.74 and 201.25, and customers who refuse from 200 on were told to do so "of 201 or more".
 */
function aboutAsSure(cuts: readonly number[], at: number, sureness: (at: number) => number): Around {
  const least = sureness(at) ** 2 - AS_GOOD, near = (other: number) => Math.abs(cuts[other] - cuts[at]) <= CLOSELY / 2 && sureness(other) ** 2 >= least;
  let low = at, high = at;
  while (low > 0 && near(low - 1)) low--;
  while (high < cuts.length - 1 && near(high + 1)) high++;
  return [low, high];
}
/**
 * Round LM-C178: every place between the cuts beside the surest one. Only a few hundred numbers are tried, so of 1,300
 * applications every third one was, and a board that decides from 5,000 on was told to do so "of 4,980 or more".
 */
function closeCuts({ values }: Read, order: Int32Array, cuts: readonly number[], [low, high]: Around): number[] {
  const close: number[] = [];
  for (let cut = Math.max(1, cuts[low - 1] ?? 1), end = Math.min(order.length - 1, cuts[high + 1] ?? order.length); cut <= end; cut++) if (values[order[cut]] !== values[order[cut - 1]]) close.push(cut);
  return close;
}
/** The surest of some cuts, as its place among them. */
const surestOf = (cuts: readonly number[], sureness: (at: number) => number): number => { let best = 0, most = -Infinity; for (let at = 0; at < cuts.length; at++) { const sure = sureness(at); if (sure > most) { most = sure; best = at; } } return best; };
/** The surest of the cuts as the number it is told by, a rounder one near it if that is nearly as sure. */
function jumpAt({ values, whole, few }: Read, order: Int32Array, cuts: readonly number[], at: number, sureness: (at: number) => number): Jump {
  const sure = sureness(at), cases = order.length;
  if (few) return { at: values[order[cuts[at]]], sure };
  const around = (less: number): [low: number, high: number] => {
    let low = at, high = at;
    while (low > 0 && sureness(low - 1) ** 2 >= sure ** 2 - less) low--;
    while (high < cuts.length - 1 && sureness(high + 1) ** 2 >= sure ** 2 - less) high++;
    // Of a large log the numbers between two that were tried are as good.
    return [values[order[Math.max(low > 0 ? cuts[low - 1] : 0, cuts[low] - Math.ceil(cases / CUTS))]], values[order[cuts[high]]]];
  };
  const [low, high] = around(AS_GOOD), limit = limitBetween(low, high, whole), [wideLow, wideHigh] = around(HARDLY_LESS), beside = [limit * (1 - BESIDE), limit * (1 + BESIDE)].sort((a, b) => a - b);
  // Round LM-C182: goods worth 10,000 or more are inspected, but five of the six just above it were not: "10,090 or more".
  const round = digits(limit) < 3 ? null : roundest(Math.max(wideLow, beside[0]), Math.min(wideHigh, beside[1]), limit);
  return { at: round !== null && digits(round) <= digits(limit) - 2 ? round : limit, sure };
}
/** The cuts about as many cases below and above one as its jump must be there in already. */
function besideCut(cuts: readonly number[], at: number, cases: number): [down: number, up: number] {
  const cut = cuts[at], near = Math.max(LIMIT_CASES, NEXT_TO * Math.min(cut, cases - cut)), up = cuts.findIndex((other) => other >= cut + near);
  return [cuts.filter((other) => other <= cut - near).length - 1, up < 0 ? cuts.length : up];
}

/**
 * Round LM-C182: whether each of a few numbers goes with its side, two or more on either: "systems affected" of 1 to 12 parts
 * the changes from 8 on, all of 8 to 12 being rolled back more often than any of 1 to 7. Of numbers that only name something
 * the odd ones lie anywhere. `mean` and `error` of the cases between two of the cuts, by their places.
 */
function onTheirSides(cuts: number, at: number, mean: (low: number, high: number) => number, error: (low: number, high: number) => number): boolean {
  if (at < 1 || cuts - at < 2) return false;
  const under = mean(-1, at), over = mean(at, cuts), middle = (under + over) / 2, up = Math.sign(over - under);
  for (let one = 0; one <= cuts; one++) if ((middle - mean(one - 1, one)) * up * (one <= at ? -1 : 1) > error(one - 1, one)) return false;
  return true;
}

/**
 * The number at which the share of the cases that go through a step jumps most surely, or null.
 *
 * Round LM-C283: with numbers that are `known` already, that of another step elsewhere. Loads over 5,000 kg are moved to another scale, 38%
 * of them and 3% of the others, but it is private customers who bring little, and they pay at once: the column's number was theirs, its ranges
 * ended at 4,000 and the finding was "4,000 or more: 21%". A step that jumps at a known number itself is no other one.
 */
function* jumpAmong(read: Read, order: Int32Array, asked: readonly number[], known: readonly number[] = []): Slices<Jump | null> {
  const { from, did } = read, cases = order.length, width = asked.length, place = placesOf(asked, read.went.most), cuts = cutsOf(read, order);
  // Of each step, its cases below each of those numbers.
  const below = new Float64Array((cuts.length + 1) * width), running = new Float64Array(width);
  let next = 0;
  yield* inChunks(cases, (start, to) => { for (let at = start; at < to; at++) {
    if (at === cuts[next]) below.set(running, next++ * width);
    for (let one = from[order[at]]; one < from[order[at] + 1]; one++) { const step = place[did[one]]; if (step >= 0) running[step]++; }
  } });
  below.set(running, cuts.length * width);
  const angle = (held: number, of: number) => 2 * Math.asin(Math.sqrt(held / of)), all = [...cuts, cases];
  const sureness = (step: number, at: number) => { const cut = cuts[at], held = below[at * width + step], over = cases - cut; return cut < LIMIT_CASES || over < LIMIT_CASES ? 0 : Math.abs(angle(running[step] - held, over) - angle(held, cut)) * Math.sqrt(cut * over / cases); };
  const surest: { step: number; at: number; sure: number }[] = [];
  for (let step = 0; step < width; step++) {
    let own: { step: number; at: number; sure: number } | null = null;
    for (let at = 0; at < cuts.length; at++) { const sure = sureness(step, at); if (sure > (own?.sure ?? WORTH_COUNTING)) own = { step, at, sure }; }
    if (own && (own.sure > SURE || beyondLuck(below[own.at * width + step], cuts[own.at], running[step] - below[own.at * width + step], cases - cuts[own.at], SURE_EXACTLY))) surest.push(own);
  }
  surest.sort((a, b) => b.sure - a.sure);
  const share = (step: number, low: number, high: number) => ((high < 0 ? 0 : below[high * width + step]) - (low < 0 ? 0 : below[low * width + step])) / ((high < 0 ? 0 : all[high]) - (low < 0 ? 0 : all[low]));
  const jumps = ({ step, at }: { step: number; at: number }) => {
    const jump = share(step, at, cuts.length) - share(step, -1, at), [down, up] = besideCut(cuts, at, cases), usual = running[step] / cases;
    return Math.abs(jump) >= JUMP && (share(step, at, up) - share(step, down, at)) / jump >= THERE_TOO
      && (!read.few || onTheirSides(cuts.length, at, (low, high) => share(step, low, high), (low, high) => Math.sqrt(usual * (1 - usual) / ((high < 0 ? 0 : all[high]) - (low < 0 ? 0 : all[low])))));
  };
  // Round LM-C286: of the removals booked long ahead many are still to come, so ever fewer of them were "Loading started" the later they are due. As that is
  // surer than that those booked under 7 days ahead are put off, 30% and 6%, no number was found. A slope that climbs less than the jump hides none.
  const gap = ({ step, at }: { step: number; at: number }) => Math.abs(share(step, at, cuts.length) - share(step, -1, at)), hidden = (own: number) => surest.slice(0, own).some((surer) => gap(surer) > HIDES * gap(surest[own]));
  const best = known.length ? surest.find((own) => known.every(elsewhere(read.values, order, read.values[order[cuts[own.at]]])) && jumps(own)) : surest.find((own, place) => jumps(own) && !hidden(place));
  if (!best) return null;
  const { step, at } = best;
  const around = aboutAsSure(cuts, at, (other) => sureness(step, other)), [low] = around, close = closeCuts(read, order, cuts, around), heldBelow = new Float64Array(close.length), asks = asked[step];
  yield;
  const goes = (index: number) => { for (let one = from[index]; one < from[index + 1]; one++) if (did[one] === asks) return 1; return 0; };
  let held = 0, nearby = 0;
  // From the last cut before them on.
  const begin = low > 0 ? cuts[low - 1] : 0;
  if (low > 0) held = below[(low - 1) * width + step];
  for (let place = begin; nearby < close.length; place++) { if (place === close[nearby]) heldBelow[nearby++] = held; held += goes(order[place]); }
  const closely = (one: number) => { const cut = close[one], over = cases - cut; return cut < LIMIT_CASES || over < LIMIT_CASES ? 0 : Math.abs(angle(running[step] - heldBelow[one], over) - angle(heldBelow[one], cut)) * Math.sqrt(cut * over / cases); };
  return { ...jumpAt(read, order, close, surestOf(close, closely), closely), step: asks };
}

/** What is left of the difference between those within two numbers and those on their one side must be no more than this on their other side. */
const AS_ELSEWHERE = 1 / 3;
/**
 * Round LM-C284: 46% of the books put aside for readers of 13 to 17 are never picked up, 11% of all others'. The number at which that jumps most surely
 * is 18, and "Patron age under 18: 24%" laid it at the door of the children as well. Where the cases on one side of the number part
 * again, and those beyond that do as the ones on its other side, this is the other end of the range.
 *
 * Round LM-C285: the same of how long a step is waited for. Parents who live 8 to 15 km from the school are called three days after the others: the ranges
 * went from 8 to 12 and from 12 on, and "8 – 12: 3.9 days, the others 1 day" was followed by "12 or more: 2.1 days", which few of them wait.
 */
function* otherEnd(log: EventNumbers, read: Read, order: Int32Array, { at, step, waited }: Jump): Slices<number | null> {
  if (read.few || step === undefined && waited === undefined) return null;
  const { values, from, did } = read, waits = waited === undefined ? null : yield* waitedSlices(log);
  /** Whether a case does the step, or its place among the waits for it (NaN without one). */
  const does = (index: number) => {
    if (waits) { const own = read.cases[index]; for (let one = waits.from[own]; one < waits.from[own + 1]; one++) if (waits.steps[one] === waited) return waits.places[one]; return NaN; }
    for (let one = from[index]; one < from[index + 1]; one++) if (did[one] === step) return 1;
    return 0;
  };
  const shareOf = (places: Int32Array) => { let held = 0, counted = 0; for (const index of places) { const own = does(index); if (!Number.isNaN(own)) { held += own; counted++; } } return held / counted; };
  const cut = order.findIndex((index) => values[index] >= at);
  let best: Jump | null = null;
  for (const above of [false, true]) {
    const own = above ? order.subarray(cut) : order.subarray(0, cut), others = above ? order.subarray(0, cut) : order.subarray(cut);
    yield;
    const jump = own.length < 2 * LIMIT_CASES ? null : waited === undefined ? yield* jumpAmong(read, own, [step!]) : yield* waitJump(log, read, own, waited);
    if (!jump || jump.sure <= (best?.sure ?? 0)) continue;
    const inside = own.filter((index) => values[index] >= jump.at !== above), beyond = own.filter((index) => values[index] >= jump.at === above);
    if (Math.min(inside.length, beyond.length) < LIMIT_CASES) continue;
    const beside = shareOf(others), gap = shareOf(inside) - beside;
    if (Math.abs(shareOf(beyond) - beside) <= AS_ELSEWHERE * Math.abs(gap)) best = jump;
  }
  return best?.at ?? null;
}

/** So many of the cases lie between two numbers a column is told by at least, as a part of all. */
const ANOTHER = 0.05;
/** Round LM-C145: the same among the cases that come to the step before one that comes only after it: the wagons with a crack are scrapped from 26 years on. */
function* jumpAfter(read: Read, order: Int32Array | readonly number[], asked: readonly number[], known: readonly number[] = []): Slices<Jump | null> {
  const { from, did } = read, gates = yield* comesAfterSlices(from, did, order, read.most);
  let best: Jump | null = null;
  for (const step of asked) {
    const [gate = -1] = gates[step];
    if (gate < 0) continue;
    const there = Int32Array.from(Array.from(order).filter((index) => { for (let at = from[index]; at < from[index + 1]; at++) if (did[at] === gate) return true; return false; })), jump = there.length < 2 * LIMIT_CASES ? null : yield* jumpAmong(read, there, [step]);
    if (jump && jump.sure > (best?.sure ?? 0) && known.every(elsewhere(read.values, order, jump.at))) best = jump;
  }
  return best;
}

/** Whether enough cases lie between a number and another. */
const elsewhere = (values: Float64Array, order: ArrayLike<number>, at: number) => (other: number): boolean => {
  let between = 0;
  for (let place = 0; place < order.length; place++) { const value = values[order[place]]; if (value >= at !== value >= other) between++; }
  return between >= Math.max(LIMIT_CASES, ANOTHER * order.length);
};

/** How far apart the waits on both sides of a number are at least, in standard deviations of their places in order. */
const WAITS_APART = 0.5;
/** Each case's first wait for each step, as its place among all the waits for that step (mean 0, standard deviation 1). */
interface Waited { from: Int32Array; steps: Int32Array; places: Float64Array; most: number; }
const waitsOf = sharedSlices<Waited>();
const waitedSlices = ({ starts, steps: stepOf, times, width }: EventNumbers): Slices<Waited> => waitsOf(stepOf, [], function* () {
  const size = starts.length - 1, from = new Int32Array(size + 1), seen = new Int32Array(width), counts = new Int32Array(width + 1);
  let steps = new Int32Array(stepOf.length), waits = new Float64Array(stepOf.length), count = 0;
  yield* inChunks(size, (start, to) => { for (let index = start; index < to; index++) {
    for (let at = starts[index] + 1; at < starts[index + 1]; at++) {
      const step = stepOf[at], wait = times[at] - times[at - 1];
      if (seen[step] === index + 1 || !(wait >= 0)) continue;
      seen[step] = index + 1;
      steps[count] = step; waits[count++] = wait; counts[step + 1]++;
    }
    from[index + 1] = count;
  } });
  steps = steps.slice(0, count); waits = waits.subarray(0, count);
  // The waits for one step after those for another, and where each came from.
  let most = 0;
  for (let step = 0; step < width; step++) { if (counts[step + 1]) most = step + 1; counts[step + 1] += counts[step]; }
  const next = counts.slice(), of = new Int32Array(count), places = new Float64Array(count);
  for (let one = 0; one < count; one++) of[next[steps[one]]++] = one;
  for (let step = 0; step < width; step++) {
    yield;
    const own = of.subarray(counts[step], counts[step + 1]);
    if (!own.length) continue;
    const place = ranks(numbersOf(Float64Array, own, (one) => waits[one])), middle = (own.length - 1) / 2;
    let squares = 0;
    for (let at = 0; at < place.length; at++) squares += (place[at] - middle) ** 2;
    const spread = Math.sqrt(squares / own.length);
    for (let at = 0; at < own.length; at++) places[own[at]] = spread > 0 ? (place[at] - middle) / spread : 0;
  }
  return { from, steps, places, most };
});

/** The number at which the time a step (`only` this one) is waited for jumps most surely, or null. */
function* waitJump(log: EventNumbers, read: Read, order: Int32Array, only?: number): Slices<Jump | null> {
  const { from, steps, places, most: width } = yield* waitedSlices(log), cuts = cutsOf(read, order), rows = cuts.length + 1;
  // Of each step, how many waits there are below each of the numbers, and the sum of their places.
  const count = new Float64Array(rows * width), sum = new Float64Array(rows * width), counted = new Float64Array(width), summed = new Float64Array(width);
  let next = 0;
  yield* inChunks(order.length, (start, to) => { for (let at = start; at < to; at++) {
    if (at === cuts[next]) { count.set(counted, next * width); sum.set(summed, next++ * width); }
    const index = read.cases[order[at]];
    for (let one = from[index]; one < from[index + 1]; one++) { counted[steps[one]]++; summed[steps[one]] += places[one]; }
  } });
  count.set(counted, cuts.length * width); sum.set(summed, cuts.length * width);
  const between = (of: Float64Array, step: number, low: number, high: number) => (high < 0 ? 0 : of[high * width + step]) - (low < 0 ? 0 : of[low * width + step]);
  const mean = (step: number, low: number, high: number) => between(sum, step, low, high) / between(count, step, low, high), gap = (step: number, at: number) => mean(step, at, cuts.length) - mean(step, -1, at);
  const sureness = (step: number, at: number) => { const under = between(count, step, -1, at), over = counted[step] - under; return under < LIMIT_CASES || over < LIMIT_CASES ? 0 : Math.abs(gap(step, at)) * Math.sqrt(under * over / counted[step]); };
  let best: { step: number; at: number; sure: number } | null = null;
  for (let step = only ?? 0, end = only === undefined ? width : only + 1; step < end; step++) for (let at = 0; at < cuts.length; at++) { const sure = sureness(step, at); if (sure > (best?.sure ?? SURE)) best = { step, at, sure }; }
  if (!best) return null;
  const { step, at } = best, [down, up] = besideCut(cuts, at, order.length), jump = gap(step, at);
  if (Math.abs(jump) < WAITS_APART || !((mean(step, at, up) - mean(step, down, at)) / jump >= THERE_TOO)) return null;
  // The places of a step's waits have a standard deviation of 1.
  if (read.few && !onTheirSides(cuts.length, at, (low, high) => between(count, step, low, high) ? mean(step, low, high) : NaN, (low, high) => 1 / Math.sqrt(between(count, step, low, high)))) return null;
  const around = aboutAsSure(cuts, at, (other) => sureness(step, other)), [low] = around, close = closeCuts(read, order, cuts, around), counts = new Float64Array(close.length), sums = new Float64Array(close.length);
  let own = low > 0 ? count[(low - 1) * width + step] : 0, total = low > 0 ? sum[(low - 1) * width + step] : 0;
  for (let place = low > 0 ? cuts[low - 1] : 0, nearby = 0; nearby < close.length; place++) {
    if (place === close[nearby]) { counts[nearby] = own; sums[nearby++] = total; }
    const index = read.cases[order[place]];
    for (let one = from[index]; one < from[index + 1]; one++) if (steps[one] === step) { own++; total += places[one]; }
  }
  const closely = (one: number) => { const under = counts[one], over = counted[step] - under; return under < LIMIT_CASES || over < LIMIT_CASES ? 0 : Math.abs((summed[step] - sums[one]) / over - sums[one] / under) * Math.sqrt(under * over / counted[step]); };
  return { ...jumpAt(read, order, close, surestOf(close, closely), closely), waited: step };
}

/** What the cases of the asked places in the log, from the lowest number up, went through. */
function* readInOrder(went: Went, cases: Int32Array, values: Float64Array, through: readonly number[], few: boolean): Slices<Read> {
  const size = cases.length, from = new Int32Array(size + 1), starts = new Float64Array(size), most = through.reduce((most, count, step) => count ? step + 1 : most, 0);
  for (let at = 0; at < size; at++) { const index = cases[at]; starts[at] = went.starts[index]; from[at + 1] = from[at] + went.from[index + 1] - went.from[index]; }
  const did = most <= 65_536 ? new Uint16Array(from[size]) : new Int32Array(from[size]);
  yield* inChunks(size, (start, to) => { for (let at = start; at < to; at++) for (let one = went.from[cases[at]], next = from[at]; next < from[at + 1]; one++, next++) did[next] = went.did[one]; });
  return { values, from, did, starts, whole: values.every((value) => Number.isInteger(value)), went, cases, most, few };
}

/** The limits of a column with one number a case, the ones that part most cases first; and the number at which the share of another step, or the wait for one, jumps, with another one (`after`) at which that of a step jumps only among the cases that come to the one before it. */
export function* stepLimitSlices(traces: readonly Trace[], { key, level }: Pick<AttributeBreakdown, "key" | "level">, few = false): Slices<NumberLimits> {
  return yield* numberLimitSlices(yield* eventNumberSlices(traces), (index) => {
    if (level === "case") return traces[index].attributes?.[key];
    for (const event of traces[index].events) { const text = cellAt(event, key); if (text) return text; }
    return null;
  }, few);
}
/**
 * Round LM-C287: the number from which on cases are otherwise in anything asked of each of them (`does`: 1, 0, NaN where it is not asked), found
 * as that of a step is, and the other end of the range if it has one. Null where nothing jumps.
 */
export function* jumpOfSlices(values: ArrayLike<number>, does: (index: number) => number): Slices<{ at: number; until?: number } | null> {
  const size = values.length, starts = new Int32Array(size + 1), steps: number[] = [], asked = (index: number) => !Number.isNaN(values[index]) && !Number.isNaN(does(index));
  for (let index = 0; index < size; index++) { if (asked(index)) { steps.push(0); if (does(index)) steps.push(1); } starts[index + 1] = steps.length; }
  const { limits, jump, until } = yield* numberLimitSlices({ starts, steps: Int32Array.from(steps), width: 2, times: new Float64Array(steps.length) }, (index) => asked(index) ? String(values[index]) : null);
  return limits.length ? { at: limits[0].from } : jump === null ? null : { at: jump, ...(until === undefined ? {} : { until }) };
}
/** What stepLimitSlices finds of a column. */
export interface NumberLimits { limits: StepLimit[]; jump: number | null; after: number | null; /** Round LM-C284: the other end of a range within which it is otherwise, beside `jump`. */ until?: number; }
/** Round NR: the same from the log's events as numbers and each case's text. */
export function* numberLimitSlices(log: EventNumbers, textOf: (index: number) => string | null | undefined, few = false): Slices<NumberLimits> {
  const went = yield* wentSlices(log), { from, did } = went, size = log.starts.length - 1, numbers = new Float64Array(size), known = new Int32Array(size), through: number[] = new Array<number>(went.most).fill(0);
  let cases = 0;
  yield* inChunks(size, (start, to) => { for (let index = start; index < to; index++) {
    const text = textOf(index), value = text ? Number(text) : NaN;
    if (Number.isFinite(value)) {
      numbers[cases] = value; known[cases++] = index;
      for (let one = from[index]; one < from[index + 1]; one++) through[did[one]]++;
    }
  } });
  const stepsOf = (some: number) => through.flatMap((count, step) => count >= some * (1 - WITHOUT) && cases - count >= some * (1 - ELSEWHERE) ? [step] : []).sort((a, b) => through[b] - through[a]).slice(0, MOST_STEPS), asked = stepsOf(LIMIT_CASES);
  if (cases < 2 * PARTED_CASES) return { limits: [], jump: null, after: null };
  const inLog = orderOf(numbers.subarray(0, cases)), values = Float64Array.from(inLog, (at) => numbers[at]);
  yield;
  // Round OT: where every case goes through every step (a bike trip begins and ends) only the waits can jump, for which their steps are not read.
  const parted = stepsOf(PARTED_CASES), inOrder = inLog.map((at) => known[at]);
  const read = parted.length || asked.length ? yield* readInOrder(went, inOrder, values, through, few) : { values, from: new Int32Array(0), did: new Int32Array(0), starts: new Float64Array(0), whole: values.every((value) => Number.isInteger(value)), went, cases: inOrder, most: 0, few }, order = Int32Array.from(values, (_, at) => at);
  const found = yield* limitsAmong(read, order, parted, ELSEWHERE, true), left = asked.filter((step) => !found.some((limit) => limit.step === step));
  if (left.length) found.push(...yield* movedLimits(read, order, left));
  found.sort((a, b) => b.parts - a.parts || through[b.step] - through[a.step]);
  const told = new Set<number>();
  const limits = found.filter(({ from }) => told.has(from) || told.size < MOST_LIMITS && told.add(from)).map(({ parts: _, ...limit }) => limit);
  // What is taken from a limit on differs at every number near it: a jump is looked for in a column without one.
  if (limits.length) return { limits, jump: null, after: yield* another(limits.flatMap(({ from, was = from, first }) => [from, was, first?.was ?? from])) };
  const share = asked.length ? yield* jumpAmong(read, order, asked) : null, wait = yield* waitJump(log, read, order);
  const jump = wait && wait.sure > (share?.sure ?? 0) ? wait : share;
  if (jump) { const until = yield* otherEnd(log, read, order, jump), after = yield* another(until === null ? [jump.at] : [jump.at, until]); return { limits, jump: jump.at, after, ...(until === null ? {} : { until }) }; }
  return { limits, jump: (asked.length ? yield* jumpAfter(read, order, asked) : null)?.at ?? null, after: null };

  /**
   * Round LM-C260: that bikes of 3,000 km and more are repaired for money, the newer ones under warranty, hid that of the quotes sent for those
   * of 6,000 km and more 36% are declined, 8% of the others: a column had one number.
   */
  function* another(known: readonly number[]): Slices<number | null> {
    if (few || !asked.length) return null;
    const own = yield* jumpAmong(read, order, asked, known), after = yield* jumpAfter(read, order, asked, known);
    // Told more closely by the cases that may do the step at all: of the quotes sent 36% are declined from 6,000 km on, of all bikes it jumps at 5,900.
    return (own && (!after || own.sure > after.sure && elsewhere(read.values, order, own.at)(after.at)) ? own : after)?.at ?? null;
  }
}
