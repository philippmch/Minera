// Round LM-C104: what a typical case is worth, and how long it waits at one place, when that is not as it was.
//
// "Since October the orders of the north are a third larger", "since then its goods come in two days later": a case may
// take as long as before and go through the same steps, and still not be the same business. Each number a case has (its
// amount, the time it spends between two steps or on one) is looked at here by the periods the cases started in, in all
// cases and in every part of them, as share-changes.ts looks at what cases do.
//
// Amounts and waits have a few very large ones, which move an average by themselves. So the cases are compared by their
// rank among all, and what is told is the middle one before and since.
import { BEFORE, SINCE, timeHoldsSlices } from "./as-soon";
import { doerText, type ChangeDoer } from "./change-doers";
import { handsText, type NewHands } from "./change-hands";
import { hoursOfChange, type ChangeHours } from "./change-hours";
import type { SpanMeasure } from "./attribute-breakdown";
import type { ChosenAmount } from "./case-amounts";
import type { CaseGroup } from "./case-groups";
import { RUNNING } from "./case-target";
import { clockStepsSlices } from "./clock-steps";
import { errorsAmong } from "./chance";
import type { LogClock } from "./log-clock";
import { amountText } from "./amount-text";
import { inFull, texts, timeWords, type ComparisonText, type GroupName, type Told } from "./compare";
import { changePoint } from "./group-overview";
import { joinedPart, withRuns } from "./joined-parts";
import { BY_ITSELF, A_FEW, enoughFor, errorsOfFew, FEWEST, mostlyOthers, sinceWords, SMALLEST, TO_COME, UNFINISHED, type CasePeriods, type LogPart } from "./log-parts";
import { besideOddPeriod, oddPeriods, oddText, type PeriodRow } from "./odd-period";
import type { LogCases } from "./over-time";
import { inChunks, sharedSlices, type Slices } from "./slices";
import { ascending, shareRanks } from "./sorted";
import { onlyPartedSlices } from "./step-between";
import { stepsInTurn } from "./side-by-side";
import { caseTimesWalk } from "./step-spans";
import { originShares, type CaseDeed, type ChangeOrigin } from "./share-changes";
import { middleOf } from "./timing-overview";
import { sparedTimeText, type OnlyThose, type SparedTime } from "./times-spared";
import { windowWords } from "./week-times";

/** A number a case has: what it is worth, or the time it spends between two steps (`from` null: on step `to` itself). */
export type CaseValue = { kind: "amount"; label: string } | { kind: "time"; from: number | null; to: number };
export type CaseTime = Extract<CaseValue, { kind: "time" }>;

export interface ValueChange {
  value: CaseValue;
  /** The part of the cases it is told of; null: all of them. */
  group: CaseGroup | null;
  since: GroupName;
  /** The first day of the period it is since. */
  from: string;
  /** The cases with such a number before and from then on, the middle one of each, and of all other cases. */
  cases: readonly [number, number];
  median: readonly [number, number];
  others: readonly [number, number] | null;
  /** Other times of the same cases that changed the same way at the same time, next to this one. */
  also: readonly CaseTime[];
  /** Round LM-C114: who does the step now that the wait ends with. */
  hands?: NewHands;
  /** Round LM-C248: the hours or days most of the change lies in (change-hours.ts). */
  hours?: ChangeHours;
  /** Round LM-C255: the one person it changed by (change-doers.ts). */
  doer?: ChangeDoer;
  /** Round LM-C284: the one kind of cases that waits no longer than before (times-spared.ts). */
  spared?: SparedTime;
  /** Round TH: of a group's wait, the value of another column whose cases among them it is (times-spared.ts). */
  only?: OnlyThose;
  /** Round LM-C106: other amounts of the cases that go with this one, and changed as it did. */
  beside?: readonly string[];
  /** Round LM-C106: which other changes of the log it comes from. */
  origins?: readonly ChangeOrigin[];
  periods: readonly { name: string; cases: number; median: number; usable: boolean; /** Round SU: an odd period of all cases, which the figures leave out. */ odd?: true }[];
  at: number;
  /** Round OV: told by when the wait began (waits-began.ts); `at` and `periods` are of that then, and this is the period the cases started in that it was found by. */
  started?: { at: number; name: string };
}

/** Standard errors a change of all cases and one of a part must have at least, as for shares; findings about times and about the amount at most. */
const ERRORS = 4.5, PART_ERRORS = 4.5, TIMES = 3, AMOUNTS = 1;
/**
 * Round LM-C197: a part known to wait longer (or shorter) than the others at a place is asked since when, as share-changes.ts
 * does since round LM-C194. That claims from Naples wait 5 days for the expert, the others 3, was told, and not that they
 * waited 3 days too until July. It is one question of a few: `SPLITS` places to part the periods for each such part.
 */
const SPLITS = 10, ERRORS_SINCE = 3;
/** Round ST: how far off their usual rank (0 to 1) the others must be in a period for it to be an odd one (odd-period.ts). */
const A_SPELL = 0.1;
/** Round LM-C214: and the part of what sets them apart from the others that must have come or gone since then: agencies that waited 5 days, then 4.5, the others 2.2, have always waited longer. */
const SET_APART = 1 / 3;
/** The part of what a typical case takes a time must have changed by to be told. */
const LEAST_PART = 0.02;
/**
 * Round LM-C267: or how many times as long (or short) it takes since then, and by how many seconds at least: lorries that wait three hours to be
 * weighed, 25 minutes before, are news to whoever sends them out, though what becomes of a container takes a month.
 * Round SO: twice as long is enough where it is two hours: that emergency patients wait five hours for a bed since June, two
 * before, was not told, as the bill goes out two weeks later.
 */
const TIMES_OVER = 3, TWICE = 2;
export const AN_HOUR = 3600;
export const farOver = ([before, since]: readonly [number, number]) => {
  const apart = Math.abs(since - before), times = Math.max(before, since) / Math.min(before, since);
  return (apart >= AN_HOUR && times >= TIMES_OVER) || (apart >= 2 * AN_HOUR && times >= TWICE);
};
/**
 * Round SX: since March what comes to one hub at night lies there until the next evening. That is one parcel in four of it: the middle one is sorted after three hours
 * as before, and nothing was told. So it is asked of the time four in five are done by as well, and told where it is a matter of some hours or days.
 */
const FOUR_IN_FIVE = 0.8;
/** Round SZ: or the time nine in ten are done by: since July lorries wait two and a half hours to be loaded, 40 minutes before, but only between two and six, when one in three comes. */
const NINE_IN_TEN = 0.9, HALF_AGAIN = 1.5;
const slower = ([before, since]: readonly [number, number]) => since >= HALF_AGAIN * before && since - before >= AN_HOUR / 2;
/** Places in the process looked at: those the cases spend most time at. */
const PLACES = 60;
/** Round LM-C275: how many times as many cases must have a wait for the same step for it to be told instead of the one that changed most clearly. */
const FAR_MORE = 1.5;
/** Times next to the one told that are named with it. */
const ALSO = 2;
/**
 * The cases of a period that still run are those that wait long: what is over by then reads short. So a time that became
 * longer may be read off a period with up to half its cases running, one that became shorter only where nearly all are over.
 */
const HALF = 0.5, NEARLY_ALL = 0.02;
/** Round SC: those that are through first are the quick ones. Where these take longer than cases did before, the others will: up to three in four may still wait, if no change shows without them. */
const MOST = 0.75;
/** Round LM-C275: where the last of these periods holds the quick ones only, it hides the change: 28 days in October, 50 since July, 21 before. Those with up to a third are asked next. */
const THIRD = 1 / 3;

/** The middle ones are worth telling: a tenth apart, and a minute for times. */
export const tells = (value: CaseValue, [before, since]: readonly [number, number]) => Math.abs(since - before) >= Math.max(value.kind === "time" ? Math.min(60, 0.2 * Math.abs(before)) : 0, 0.1 * Math.abs(before)) && since !== before;
/** Ranks (0 to 1) this far apart on average. */
export const wide = (before: number, since: number) => Math.abs(since - before) >= 0.03;

/** Each case's numbers one after the other: case `c` has `which[at]` with `numbers[at]`, `ranks[at]` among all of them, for `at` from until[c] to until[c + 1]. */
interface Numbers { values: readonly CaseValue[]; until: Int32Array; which: Int32Array; numbers: Float64Array; ranks: Float64Array; /** Whether a case still running may yet change them. */ grow: boolean;
  /**
   * Round LM-C185: of times, those each case that still runs may yet spend: `yet[at]` for `at` from open[c] to open[c + 1]. A joiner is on probation
   * for three months, and that the background check takes nine days since September was not told before all of September's were through it.
   */
  open?: Int32Array; yet?: Int32Array;
  /** Round SC: of a case that is over as far as one can see, how likely it goes on after all, for each such place; NaN for one that still runs. */
  odds?: Float32Array; }

function* rankSlices(values: readonly CaseValue[], until: Int32Array, which: Int32Array, numbers: Float64Array, grow: boolean): Slices<Numbers> {
  const ranks = new Float64Array(numbers.length), counts = new Int32Array(values.length + 1);
  for (const one of which) counts[one + 1]++;
  for (let one = 0; one < values.length; one++) counts[one + 1] += counts[one];
  const next = counts.slice(), places = new Int32Array(numbers.length);
  for (let at = 0; at < which.length; at++) places[next[which[at]]++] = at;
  for (let one = 0; one < values.length; one++) {
    const own = places.subarray(counts[one], counts[one + 1]), mine = new Float64Array(own.length);
    for (let at = 0; at < own.length; at++) mine[at] = numbers[own[at]];
    shareRanks(mine).forEach((rank, at) => { ranks[own[at]] = rank; });
    yield;
  }
  return { values, until, which, numbers, ranks, grow };
}

/** The time spent at one place of the process: by how many cases, and which was the last; and its number among those looked at, or -1. */
interface Place { sum: number; cases: number; last: number; one: number; }
/** Round NW: the places by their numbers below `limit`, in a list where there are not too many: a Map was asked for one twice an event. */
class Spent {
  readonly met: [key: number, place: Place][] = [];
  private readonly list: (Place | undefined)[] | null;
  private readonly map = new Map<number, Place>();
  constructor(limit: number) { this.list = limit <= 1_000_000 ? new Array<Place | undefined>(limit).fill(undefined) : null; }
  at(key: number): Place {
    let place = this.list ? this.list[key] : this.map.get(key);
    if (!place) { this.met.push([key, place = { sum: 0, cases: 0, last: -1, one: -1 }]); if (this.list) this.list[key] = place; else this.map.set(key, place); }
    return place;
  }
}

/** Round OX: the part of a log's cases that must spend time somewhere for it to be asked since when: of 300,000 permits a wait of 150 is not what changed. */
const A_PART = 0.001;
const numbersOfCases = sharedSlices<Numbers>();
/** Round TF: asked for twice among the changes of a log, a third of a second each time on a million events. They live as long as the object `cases`, which is of that one question (findLogChanges). */
export const timeNumbers = (cases: Pick<LogCases, "table" | "running"> & Partial<Pick<LogCases, "later">>, measure: SpanMeasure): Slices<Numbers> => numbersOfCases(cases, [measure], () => readTimeNumbers(cases, measure));
/**
 * The time each case spends at the places most time goes to. Round LM-C219: each time it comes there, on average: once more
 * tickets were reopened twice, "cases typically spend 20 hours between “Resolved” and “Reopened”, 17 before" said that
 * each of those waits had become longer. That steps come again more often is told by itself (share-changes.ts).
 */
function* readTimeNumbers({ table, running, later }: Pick<LogCases, "table" | "running"> & Partial<Pick<LogCases, "later">>, measure: SpanMeasure): Slices<Numbers> {
  const walk = yield* caseTimesWalk(table, measure), size = table.ids.length, count = table.names.length, spent = new Spent((table.names.length + 1) ** 2);
  const keyOf = (from: number | null, to: number) => (from ?? count) * (count + 1) + to;
  yield* inChunks(size, (lower, upper) => { for (let index = lower; index < upper; index++) walk(index, (from, to, own) => {
    const place = spent.at(keyOf(from, to));
    place.sum += own;
    if (place.last !== index) { place.last = index; place.cases++; }
  }); });
  const enough = [...spent.met].filter(([, place]) => place.cases >= Math.max(SMALLEST, A_PART * size) && place.sum > 0), wayOf = (key: number) => ({ from: Math.floor(key / (count + 1)), to: key % (count + 1) });
  // Round SZ: nobody waits for what is mostly done by then, nor for what a clock does.
  const turns = yield* stepsInTurn(table, enough.map(([key]) => wayOf(key)).filter(({ from }) => from < count));
  const byTheClock = yield* clockStepsSlices(table);
  const kept = enough.filter(([key]) => { const { from, to } = wayOf(key); return !turns.reversed(from, to) && !byTheClock.has(to) && !byTheClock.has(from); }).sort((a, b) => b[1].sum - a[1].sum || a[0] - b[0]).slice(0, PLACES);
  kept.forEach(([, place], at) => { place.one = at; });
  const values = kept.map(([key]): CaseTime => { const from = Math.floor(key / (count + 1)); return { kind: "time", from: from === count ? null : from, to: key % (count + 1) }; });
  const total = kept.reduce((sum, [, place]) => sum + place.cases, 0), until = new Int32Array(size + 1), which = new Int32Array(total), numbers = new Float64Array(total), comings = new Uint32Array(total);
  let end = 0;
  yield* inChunks(size, (lower, upper) => { for (let index = lower; index < upper; index++) {
    const begin = end;
    walk(index, (from, to, own) => {
      const { one } = spent.at(keyOf(from, to));
      if (one < 0) return;
      for (let at = begin; at < end; at++) if (which[at] === one) { numbers[at] += own; comings[at]++; return; }
      which[end] = one; comings[end] = 1; numbers[end++] = own;
    });
    for (let at = begin; at < end; at++) if (comings[at] > 1) numbers[at] /= comings[at];
    until[index + 1] = end;
  } });
  return { ...yield* rankSlices(values, until, which, numbers, true), ...yield* timesToCome(table, running, later, values, until, which) };
}

/** Which of the times each case that still runs has not spent and may: it stands where one begins, or has not come there yet. One that went on another way will not. */
function* timesToCome({ offsets, steps, ids, names }: LogCases["table"], running: Uint8Array, later: ArrayLike<number> | undefined, values: readonly CaseValue[], until: Int32Array, which: Int32Array): Slices<Pick<Numbers, "open" | "yet" | "odds">> {
  const open = new Int32Array(ids.length + 1), yet: number[] = [], odds: number[] = [], been = new Int32Array(names.length).fill(-1), has = new Int32Array(values.length).fill(-1);
  yield* inChunks(ids.length, (from, to) => { for (let index = from; index < to; index++) {
    const runs = running[index] === RUNNING, chance = runs ? NaN : later?.[index] ?? 0;
    if (runs || chance > 0) {
      for (let at = offsets[index]; at < offsets[index + 1]; at++) been[steps[at]] = index;
      for (let at = until[index]; at < until[index + 1]; at++) has[which[at]] = index;
      const last = offsets[index] < offsets[index + 1] ? steps[offsets[index + 1] - 1] : -1;
      for (let one = 0; one < values.length; one++) { const { from: begin, to: end } = values[one] as CaseTime, start = begin ?? end; if (has[one] !== index && (start === last || been[start] !== index)) { yet.push(one); odds.push(chance); } }
    }
    open[index + 1] = yet.length;
  } });
  return { open, yet: Int32Array.from(yet), ...(later ? { odds: Float32Array.from(odds) } : {}) };
}

function* amountNumbers({ label, values }: ChosenAmount, grow: boolean): Slices<Numbers> {
  const until = new Int32Array(values.length + 1), numbers: number[] = [];
  for (let index = 0; index < values.length; index++) { if (!Number.isNaN(values[index])) numbers.push(values[index]); until[index + 1] = numbers.length; }
  return yield* rankSlices([{ kind: "amount", label }], until, new Int32Array(numbers.length), Float64Array.from(numbers), grow);
}

/** Cases by period, and for each number (`one * periods + period`) those still running that may yet have it, how many cases have it, with their ranks' sums and squares. */
interface Tally { all: Float64Array; open: Float64Array; /** Round SC: and how many of those that seem to be over may yet, by how likely each goes on. */ late: Float64Array; cases: Float64Array; sums: Float64Array; squares: Float64Array; }
const sum = (values: ArrayLike<number>, places: readonly number[]) => { let total = 0; for (const at of places) total += values[at]; return total; };
const less = (whole: Tally, own: Tally): Tally => { const without = (key: keyof Tally) => whole[key].map((value, at) => value - own[key][at]); return { all: without("all"), open: without("open"), late: without("late"), cases: without("cases"), sums: without("sums"), squares: without("squares") }; };

interface Candidate { one: number; part: LogPart | null; before: number[]; since: number[]; gap: number; weight: number; usable: number[]; /** Round SU: left out of `usable` (odd-period.ts). */ odd: readonly number[]; settled: ReadonlySet<number>; rest: Tally | null; /** The cases it is found in. */ times: number; /** Round SX: the middle one is about what it was: only some of them take longer, and it is told where these are all of some hours or days. */ some?: true; /** Only looked at as its part is known to differ: the standard errors of its change. */ asked?: number; }

/** `among`: how many such lists of numbers are looked at in all; `follows`: whether a time that changed in a period, of a part of the cases or all, only follows from a step that moved; `least`: what a middle one must differ by. */
function* valueChangesOf(own: Numbers, running: Uint8Array, parts: readonly LogPart[], { periods, of, recent }: CasePeriods, most: number, among = 1, follows?: (value: CaseTime, at: number, part: boolean) => boolean, least = 0, /** Round OX: whether a change is the cases' and not the end of the file's. */ holds?: (item: Pick<Candidate, "one" | "part" | "before" | "since">, gap: number) => Slices<boolean>, /** Round SX: whether a change is one of some hours or days (change-hours.ts). */ atHours?: (change: ValueChange) => Slices<boolean>): Slices<ValueChange[]> {
  const { values, until, which, numbers, ranks, open: openFrom, yet, odds } = own, count = periods.length, size = of.length, found: ValueChange[] = [];
  if (!values.length) return found;
  const errorsOfAll = Math.max(ERRORS, errorsAmong(3 * among * values.length)), errorsOfPart = Math.max(PART_ERRORS, errorsAmong(3 * among * values.length * parts.length));
  /** `told`: the cases already spoken of for each number. */
  const tally = function* (members: Int32Array | null, told: ReadonlyMap<number, Uint8Array> | null): Slices<Tally> {
    const out: Tally = { all: new Float64Array(count), open: new Float64Array(count * values.length), late: new Float64Array(count * values.length), cases: new Float64Array(count * values.length), sums: new Float64Array(count * values.length), squares: new Float64Array(count * values.length) }, room = new Float64Array(3 * out.cases.length);
    yield* inChunks(members?.length ?? size, (from, to) => { for (let place = from; place < to; place++) {
      const index = members ? members[place] : place, at = of[index];
      if (at < 0) continue;
      out.all[at]++;
      if (openFrom && yet) for (let next = openFrom[index]; next < openFrom[index + 1]; next++) { const cell = yet[next] * count + at, chance = odds ? odds[next] : NaN; if (Number.isNaN(chance)) out.open[cell]++; else out.late[cell] += chance; }
      else if (own.grow && running[index] === RUNNING) for (let one = 0; one < values.length; one++) out.open[one * count + at]++;
      // Round NW: what a case adds to stands side by side, by its period first: every part of the cases goes through all of them.
      const row = 3 * at * values.length;
      for (let next = until[index]; next < until[index + 1]; next++) {
        if (told !== null && told.get(which[next])?.[index]) continue;
        const cell = row + 3 * which[next], rank = ranks[next];
        room[cell]++; room[cell + 1] += rank; room[cell + 2] += rank * rank;
      }
    } });
    for (let one = 0; one < values.length; one++) for (let at = 0; at < count; at++) { const cell = one * count + at, from = 3 * (at * values.length + one); out.cases[cell] = room[from]; out.sums[cell] = room[from + 1]; out.squares[cell] = room[from + 2]; }
    return out;
  };
  const meanOf = (from: Tally, one: number, side: readonly number[]) => side.reduce((total, at) => total + from.sums[one * count + at], 0) / casesOf(from, one, side);
  const casesOf = (from: Tally, one: number, side: readonly number[]) => side.reduce((total, at) => total + from.cases[one * count + at], 0);
  const gapOf = (from: Tally, item: Pick<Candidate, "one" | "before" | "since">) => meanOf(from, item.one, item.since) - meanOf(from, item.one, item.before);
  const varianceOf = (from: Tally, one: number, side: readonly number[]) => { const cases = casesOf(from, one, side), mean = meanOf(from, one, side); return Math.max(0, side.reduce((total, at) => total + from.squares[one * count + at], 0) / cases - mean * mean) / cases; };
  const whole = yield* tally(null, null);
  const all: Candidate[] = [];
  let differing = 0;
  /** Whether a part has other numbers than the rest, whenever its cases started. */
  const differs = (mine: Tally, rest: Tally, one: number, side: readonly number[]) => {
    if (Math.min(casesOf(mine, one, side), casesOf(rest, one, side)) < FEWEST) return false;
    const gap = meanOf(mine, one, side) - meanOf(rest, one, side);
    return wide(0, gap) && Math.abs(gap) >= errorsOfPart * Math.sqrt(varianceOf(mine, one, side) + varianceOf(rest, one, side));
  };
  // Round SU: the periods in which all others had far longer (or larger) ones than before and after.
  const oddOf = (others: Tally, one: number, usable: readonly number[]): number[] => {
    const pick = (from: Float64Array) => usable.map((at) => from[one * count + at]), timed = pick(others.cases);
    const odd = timed.some((cases) => cases < A_FEW) ? [] : oddPeriods({ timed, sums: pick(others.sums), squares: pick(others.squares) }, () => A_SPELL);
    return usable.length - odd.length < 4 ? [] : odd.map((at) => usable[at]);
  };
  for (const part of [null, ...parts]) {
    const mine = part ? yield* tally(part.cases, null) : whole, rest = part ? less(whole, mine) : null, errors = part ? errorsOfPart : errorsOfAll;
    for (let one = 0; one < values.length; one++) {
      // Round SC: a period is too recent for a time while enough of its cases may yet have it. A court's claims are served a week after they come in, and that this
      // takes 2 days since October, 12 before, was not told as the cases themselves go on for half a year.
      const settled = (from: Tally, at: number, bar: number) => from.open[one * count + at] < bar * Math.max(1, from.all[at]) && !(own.grow && bar < HALF && (odds ? from.late[one * count + at] >= TO_COME * Math.max(1, from.all[at]) : recent?.[at]));
      const within = (bar: number) => periods.map((_, at) => at).filter((at) => settled(mine, at, bar) && (!rest || settled(rest, at, bar)));
      const usual = within(UNFINISHED), loose = within(HALF), nearly = within(MOST), third = within(THIRD), strict = within(NEARLY_ALL), over = new Set(usual);
      const known = rest !== null && differs(mine, rest, one, usual);
      if (known) differing++;
      const split = (usable: readonly number[], errors: number) => {
        const every = usable.filter((at) => whole.cases[one * count + at] > 0), odd = oddOf(rest ?? whole, one, every), has = odd.length ? every.filter((at) => !odd.includes(at)) : every, pick = (from: Float64Array) => has.map((at) => from[one * count + at]), last = values[one].kind === "time" ? "more" : "either";
        const row = { timed: pick(mine.cases), sums: pick(mine.sums), squares: pick(mine.squares) }, parting = ({ timed, sums, squares }: PeriodRow) => changePoint(timed, sums, squares, errors, wide, last);
        const point = has.length < 4 ? null : parting(row) ?? (rest && has.every((at) => rest.cases[one * count + at] >= A_FEW) ? besideOddPeriod(row, has.map((at) => meanOf(rest, one, [at])), () => A_SPELL, 0.5, parting) : null);
        // A few cases that happen to lie close together make their own spread small: that of both sides together counts too.
        // Round LM-C222: and an average of 22 cases needs more than one of a hundred: "Since Mar cases with Amount under 220,000 wait 5 days, 2.9 before" was luck.
        const own = point && [has.slice(0, point.at), has.slice(point.at)].reduce((sum, side) => sum + varianceOf(mine, one, side), 0);
        return point && Math.min(...point.cases) >= A_FEW && Math.abs(point.mean[1] - point.mean[0]) >= errorsOfFew(errors, Math.min(...point.cases)) * Math.sqrt(own!) && Math.abs(point.mean[1] - point.mean[0]) >= errors * Math.sqrt(varianceOf(mine, one, has) * (2 + point.cases[0] / point.cases[1] + point.cases[1] / point.cases[0])) ? { point, usable: has, odd } : null;
      };
      const partedBy = (errors: number) => {
        const longer = (usable: readonly number[]) => { const found = split(usable, errors); return found && found.point.mean[1] > found.point.mean[0] ? found : null; }, shorter = split(strict, errors);
        return longer(loose) ?? (usual.length < third.length && third.length < loose.length ? longer(third) : null) ?? (usual.length < loose.length ? longer(usual) : null) ?? (loose.length < nearly.length ? longer(nearly) : null) ?? (shorter && shorter.point.mean[1] < shorter.point.mean[0] ? shorter : null);
      };
      const sure = partedBy(errors), parted = sure ?? (known ? partedBy(ERRORS_SINCE) : null);
      if (!parted) continue;
      const { point, usable, odd } = parted, before = usable.slice(0, point.at), since = usable.slice(point.at), gap = point.mean[1] - point.mean[0], variance = varianceOf(mine, one, before) + varianceOf(mine, one, since);
      let weight = Math.abs(gap) / Math.sqrt(variance || 1e-12);
      if (rest) {
        if (Math.min(casesOf(rest, one, before), casesOf(rest, one, since)) < FEWEST) continue;
        const beside = gapOf(rest, { one, before, since });
        weight = Math.abs(gap - beside) / Math.sqrt(variance + varianceOf(rest, one, before) + varianceOf(rest, one, since) || 1e-12);
        // As for durations: the others changed less than half as much, and by less beyond chance.
        if (Math.sign(gap) * beside >= 0.5 * Math.abs(gap) || weight < BY_ITSELF) continue;
        if (!sure && Math.abs(gap) < SET_APART * Math.max(...[before, since].map((side) => Math.abs(meanOf(mine, one, side) - meanOf(rest, one, side))))) continue;
      }
      if (values[one].kind === "time" && mostlyOthers(point.cases, [before, since].map((side) => side.reduce((total, at) => total + mine.all[at] - mine.open[one * count + at], 0)) as [number, number])) continue;
      if (part?.sameWork?.(since[0]) === false) continue;
      if (values[one].kind === "time" && follows?.(values[one] as CaseTime, since[0], Boolean(part))) continue;
      const middle = middles(one, part?.cases ?? null, null, [before, since]), told = tells(values[one], middle) && (Math.abs(middle[1] - middle[0]) >= least || values[one].kind === "time" && farOver(middle));
      const some = !told && atHours !== undefined && gap > 0 && (farOver(middles(one, part?.cases ?? null, null, [before, since], FOUR_IN_FIVE)) || slower(middles(one, part?.cases ?? null, null, [before, since], NINE_IN_TEN)));
      if ((told || some) && enoughFor(point.cases, middle)) all.push({ ...(some ? { some } : {}), one, part, before, since, gap, weight, usable, odd, settled: over, rest, times: point.cases[0] + point.cases[1], ...(sure ? {} : { asked: Math.abs(gap) / Math.sqrt(variance || 1e-12) }) });
    }
    yield;
  }
  const bar = differing ? errorsAmong(SPLITS * differing) : 0;
  let candidates = all.filter(({ asked }) => asked === undefined || asked >= bar);
  // Round SX: those of some hours or days only, once each is known to be.
  for (const item of candidates.filter(({ some }) => some)) if (!(yield* atHours!(describe(item, [])))) candidates = candidates.filter((other) => other !== item);
  const clearest = (among: readonly Candidate[]) => among.reduce<Candidate | null>((best, item) => !best || item.weight > best.weight ? item : best, null);
  const chosen: { item: Candidate; also: CaseTime[] }[] = [];
  while (chosen.length < most && candidates.length) {
    const first = clearest(candidates)!;
    // A part that changed by itself moves the whole log a little: it is the part that is told; and where they all did, all of them.
    const same = candidates.filter((item) => item.one === first.one && Math.sign(item.gap) === Math.sign(first.gap));
    let best = clearest(same.filter((item) => item.rest && Math.sign(item.gap) * gapOf(item.rest, item) < 0.25 * Math.abs(item.gap))) ?? same.find((item) => !item.part) ?? first;
    if (holds) { const middle = middles(best.one, best.part?.cases ?? null, null, [best.before, best.since]); if (!(yield* holds(best, middle[1] - middle[0]))) { candidates = candidates.filter((item) => item !== best); continue; } }
    const next = (a: CaseValue, b: CaseValue) => a.kind === "time" && b.kind === "time" && [b.from, b.to].some((step) => step !== null && (step === a.from || step === a.to));
    // A wait that is parted by a step in between now and then is several times: they are one finding. So is the wait for one step after either of two others, whose day is found less exactly on half the cases each.
    const sameWait = (a: CaseValue, b: CaseValue) => a.kind === "time" && b.kind === "time" && a.to === b.to;
    const besides = (own: Candidate) => candidates.filter((item) => item !== own && item.part === own.part && item.one !== own.one && Math.sign(item.gap) === Math.sign(own.gap) && Math.abs(item.since[0] - own.since[0]) <= (sameWait(values[own.one], values[item.one]) ? 2 : 1) && next(values[own.one], values[item.one])).sort((a, b) => b.weight - a.weight);
    let beside = besides(best);
    // Round LM-C275: a permit's technical opinion takes Lemoine 50 days since July: of the one in five that the monuments office sees first it was
    // told, as the months there part a little more clearly. The wait most of the cases have is the one that is named.
    const usual = beside.filter((item) => sameWait(values[best.one], values[item.one]) && Math.abs(item.gap) >= 0.5 * Math.abs(best.gap)).reduce((most, item) => item.times > most.times ? item : most, best);
    if (usual !== best && usual.times >= FAR_MORE * best.times && (!holds || (yield* holds(usual, ((middle) => middle[1] - middle[0])(middles(usual.one, usual.part?.cases ?? null, null, [usual.before, usual.since])))))) { best = usual; beside = besides(best); }
    chosen.push({ item: best, also: beside.slice(0, ALSO).map((item) => values[item.one] as CaseTime) });
    const told = new Map([best, ...beside].map(({ one }) => { const cases = new Uint8Array(size); if (best.part) for (const index of best.part.cases) cases[index] = 1; else cases.fill(1); return [one, cases]; }));
    const left: Candidate[] = [];
    for (const item of candidates) {
      if (item === best || beside.includes(item)) continue;
      if (told.has(item.one)) {
        if (!best.part) continue;
        const others = yield* tally(item.part?.cases ?? null, told);
        if (Math.min(casesOf(others, item.one, item.before), casesOf(others, item.one, item.since)) < FEWEST || Math.sign(item.gap) * gapOf(others, item) < 0.5 * Math.abs(item.gap)) continue;
        // Round RA: and what is left of it as clearly as a change of its own: one grid operator took 26 days since September, and as many of those who had
        // phoned are its, "cases with Channel “Phone” spend 21 days, 14 before" stood below it. Without that operator's it is 42 cases that took 17 days.
        if (item.part && Math.abs(gapOf(others, item)) < PART_ERRORS * Math.sqrt(varianceOf(others, item.one, item.before) + varianceOf(others, item.one, item.since))) continue;
      }
      left.push(item);
    }
    candidates = left;
  }
  // Round LM-C115: ranges of an amount beside each other whose time changed the same way since the same day are one finding, as in joined-parts.ts.
  for (let at = 1; at < chosen.length; at++) for (let other = 0; other < at; other++) {
    const [a, b] = [chosen[other].item, chosen[at].item], alike = a.part && b.part && a.one === b.one && a.since[0] === b.since[0] && Math.sign(a.gap) === Math.sign(b.gap) && Math.min(Math.abs(a.gap), Math.abs(b.gap)) >= 0.5 * Math.max(Math.abs(a.gap), Math.abs(b.gap));
    const part = alike ? joinedPart(a.part!, b.part!, parts) : null;
    if (!part) continue;
    chosen[other] = { ...chosen[other], item: { ...a, part } };
    chosen.splice(at, 1);
    at = 0;
    break;
  }
  for (const { item, also } of chosen) found.push(describe(item, also));
  return found;

  /** The middle number of the cases started in each of `sides` (lists of periods): of `members`, or all but those `without` marks. */
  function middles(one: number, members: Int32Array | null, without: Uint8Array | null, sides: readonly (readonly number[])[], part = 0.5): [number, number] {
    const side = new Int8Array(count).fill(-1), lists: number[][] = sides.map(() => []);
    sides.forEach((places, at) => { for (const place of places) side[place] = at; });
    for (let place = 0; place < (members?.length ?? size); place++) {
      const index = members ? members[place] : place, at = of[index] < 0 ? -1 : side[of[index]];
      if (at < 0 || without?.[index]) continue;
      for (let next = until[index]; next < until[index + 1]; next++) if (which[next] === one) lists[at].push(numbers[next]);
    }
    return lists.map((list) => !list.length ? NaN : part === 0.5 ? middleOf(ascending(list)) : ascending(list)[Math.floor(part * (list.length - 1))]) as [number, number];
  }
  function describe({ one, part, before, since, usable, odd, settled }: Candidate, also: CaseTime[]): ValueChange {
    const members = part?.cases ?? null, inPart = part && new Uint8Array(size), mine = new Float64Array(count);
    if (inPart) for (const index of part.cases) inPart[index] = 1;
    for (let index = 0; index < size; index++) if (of[index] >= 0 && (!inPart || inPart[index])) for (let next = until[index]; next < until[index + 1]; next++) if (which[next] === one) mine[of[index]]++;
    const each = middles(one, members, null, periods.map((_, at) => [at])) as readonly number[];
    // The others' figure is told as it is: without the periods in which many of them still wait.
    const over = (...sides: number[][]) => sides.map((side) => { const kept = side.filter((at) => settled.has(at)); return kept.length ? kept : side; });
    return {
      value: values[one], group: part?.group ?? null, since: periods[since[0]].name, from: periods[since[0]].from ?? "", cases: [sum(mine, before), sum(mine, since)], median: middles(one, members, null, [before, since]),
      others: inPart && middles(one, null, inPart, over(before, since)), also, at: since[0], periods: periods.map((period, at) => ({ name: period.name.short, cases: mine[at], median: each[at], usable: usable.includes(at), ...(odd.includes(at) ? { odd: true as const } : {}) })),
    };
  }
}

/** Round LM-C115: four minutes less before an X-ray are no news of visits that take four hours: the seconds a time must differ by. */
export function leastTime({ seconds }: Pick<CasePeriods, "seconds">): number {
  const took = seconds.filter((own) => !Number.isNaN(own)).sort();
  return took.length ? LEAST_PART * middleOf(took) : 0;
}

/** The places in the process where cases typically spend more or less time since some period, the clearest first. */
export function* timeChangeSlices(cases: Pick<LogCases, "table" | "running"> & Partial<Pick<LogCases, "end" | "later">>, parts: readonly LogPart[], when: CasePeriods, measure: SpanMeasure, follows?: (value: CaseTime, at: number, part: boolean) => boolean, clock?: LogClock): Slices<ValueChange[]> {
  const numbers = yield* timeNumbers(cases, measure), size = cases.table.ids.length;
  function* holds({ one, part, before, since }: Pick<Candidate, "one" | "part" | "before" | "since">, gap: number): Slices<boolean> {
    const { from, to } = numbers.values[one] as CaseTime, own = part && new Uint8Array(size), side = new Int8Array(when.periods.length).fill(-1);
    if (own) for (const index of part.cases) own[index] = 1;
    for (const at of before) side[at] = BEFORE;
    for (const at of since) side[at] = SINCE;
    const sideOf = (index: number) => when.of[index] >= 0 && (!own || own[index]) ? side[when.of[index]] : -1;
    if (from !== null && (yield* onlyPartedSlices(cases.table, from, to, sideOf, gap, measure))) return false;
    return gap >= 0 || (yield* timeHoldsSlices(gap, cases.table, sideOf, cases.end, measure, from, to));
  }
  return yield* valueChangesOf(numbers, cases.running, withRuns(parts), when, TIMES, 1, follows, leastTime(when), holds, clock && (function* (change) { const hours = yield* hoursOfChange(change, cases.table, when.of, clock, measure); return hours !== null && farOver(hours.inside); }));
}

/** From this rank correlation on two amounts of a case are one finding ("Order value" and "Invoiced amount"). */
const TOGETHER = 0.7;

/** Whether cases are typically worth more or less since some period, by each of the amounts, the first one first. Round LM-C106: several of them. */
export function* amountChangeSlices({ table, running }: Pick<LogCases, "table" | "running">, amounts: readonly ChosenAmount[], parts: readonly LogPart[], when: CasePeriods): Slices<ValueChange[]> {
  const found: { change: ValueChange; values: Float64Array }[] = [];
  for (const amount of amounts) {
    // An amount that is put right or added up along the way is not all there while the case runs.
    const grows = Boolean(table.amounts?.columns.find((column) => column.id === amount.id)?.added);
    for (const change of yield* valueChangesOf(yield* amountNumbers(amount, grows), running, parts, when, AMOUNTS, amounts.length)) {
      const values = ranksOf(amount.values), same = found.find((other) => correlation(other.values, values) >= TOGETHER);
      if (!same) found.push({ change, values });
      else if (same.change.group === change.group && Math.abs(same.change.at - change.at) <= 1 && rises(same.change) === rises(change)) same.change = { ...same.change, beside: [...same.change.beside ?? [], amount.label] };
    }
  }
  return found.map(({ change }) => change);
}

const rises = ({ median: [before, since] }: ValueChange) => since > before;

/** Each case's rank (0 to 1) by a number, NaN without one. */
function ranksOf(values: Float64Array): Float64Array {
  const order = Array.from(values.keys()).filter((index) => !Number.isNaN(values[index])).sort((a, b) => values[a] - values[b]), ranks = new Float64Array(values.length).fill(NaN);
  for (let from = 0, to = 0; from < order.length; from = to) {
    while (to < order.length && values[order[to]] === values[order[from]]) to++;
    for (let at = from; at < to; at++) ranks[order[at]] = (from + to) / 2 / order.length;
  }
  return ranks;
}

function correlation(a: Float64Array, b: Float64Array): number {
  let cases = 0, ofA = 0, ofB = 0, aa = 0, bb = 0, ab = 0;
  for (let index = 0; index < a.length; index++) { const x = a[index], y = b[index]; if (Number.isNaN(x) || Number.isNaN(y)) continue; cases++; ofA += x; ofB += y; aa += x * x; bb += y * y; ab += x * y; }
  return (ab - ofA * ofB / cases) / Math.sqrt((aa - ofA * ofA / cases) * (bb - ofB * ofB / cases)) || 0;
}

/** What each case spends from one step to another, on average where it comes there more than once; NaN where it does not. */
export function* spentBetweenSlices({ from: one, to: other }: Pick<CaseTime, "from" | "to">, table: LogCases["table"], measure: SpanMeasure): Slices<Float64Array> {
  const spent = new Float64Array(table.ids.length).fill(NaN), comings = new Uint32Array(table.ids.length), walk = yield* caseTimesWalk(table, measure);
  yield* inChunks(spent.length, (lower, upper) => { for (let index = lower; index < upper; index++) walk(index, (from, to, own) => { if (from === one && to === other) { spent[index] = (spent[index] || 0) + own; comings[index]++; } }); });
  for (let index = 0; index < spent.length; index++) if (comings[index] > 1) spent[index] /= comings[index];
  return spent;
}

/** Round LM-C106: each case's rank by the number a change is told of, NaN for those without it: what the change is measured by. */
export function* changeRankSlices({ value }: Pick<ValueChange, "value">, { table }: Pick<LogCases, "table">, amounts: readonly ChosenAmount[], measure: SpanMeasure): Slices<Float64Array> {
  if (value.kind === "amount") return ranksOf(amounts.find(({ label }) => label === value.label)?.values ?? new Float64Array(table.ids.length).fill(NaN));
  return ranksOf(yield* spentBetweenSlices(value, table, measure));
}

/** The number as a text: a time or an amount. */
export const valueText = ({ value }: Pick<ValueChange, "value">, number: number, duration: (seconds: number) => string): string => value.kind === "time" ? duration(number) : amountText(number);

/** "Since Oct 2025 cases with Plant “Lyon” typically spend 3 days between “Send order” and “Goods receipt”, 1.6 days before. The other cases spend 1.5 days, as before." */
export const valueChangeSentence = (change: ValueChange, names: readonly string[], duration: (seconds: number) => string): ComparisonText[] => inFull(valueChangeTold(change, names, duration));

export function valueChangeTold(change: ValueChange, names: readonly string[], duration: (seconds: number) => string, shares?: (deed: CaseDeed) => string): Told {
  const { value, group, since, median: [before, now], others, also, beside: along, origins } = change, said = (number: number) => valueText(change, number, duration), rest = others?.map(said), gap = now - before;
  const beside = rest && (rest[0] === rest[1] ? `${rest[1]}, as before` : `${rest[1]}, ${rest[0]} before`);
  const from = origins?.length ? originShares(origins, names, shares) : "";
  if (value.kind === "time") {
    const hands = change.hands ? handsText(change.hands, names, group !== null) : change.doer ? doerText(change.doer, names, duration) : "";
    // Round LM-C248: "52 minutes, 45 before" is true of no hour where the nights take two hours and the days what they did.
    const { window, inside, outside } = change.hours ?? {}, [was, is] = inside?.map(said) ?? [said(before), said(now)], [then, still] = outside?.map(said) ?? [], elsewhere = outside ? ` At other times it is ${then === still ? `${still}, as before` : `${still}, ${then} before`}.` : "";
    return { head: [`${sinceWords(since)} ${group ? group.name.words : "cases"} typically spend `, { b: `${is} ${timeWords(value, names)}${window ? ` ${windowWords(window)}` : ""}` }, `, ${was} before.`], why: texts(elsewhere, change.doer ? hands : from || hands, sparedTimeText(change, duration)),
      rest: texts(elsewhere, also.length > 0 && ` The time ${also.map((time) => timeWords(time, names)).join(" and ")} is ${gap > 0 ? "longer" : "shorter"} too.`, from, hands, sparedTimeText(change, duration), beside && ` The other cases spend ${beside}.`, oddText(change.periods)) };
  }
  // "Twice as much" of nothing, or of a loss, says nothing.
  const more = before > 0 && now > 0 ? now >= 3 * before ? `${amountText(Number((now / before).toPrecision(2)))} times what it was` : `${Math.round(100 * Math.abs(gap) / before)}% ${gap > 0 ? "higher" : "lower"}` : gap > 0 ? "higher" : "lower";
  // No comma between two amounts: "3,236, 1,453 before" reads as three.
  return { head: [`${sinceWords(since)} the ${value.label} of ${group ? group.name.words : "a case"} is typically `, { b: more }, `: ${said(now)}, ${gap > 0 ? "up" : "down"} from ${said(before)}.`], why: texts(from), rest: texts(along?.length && ` The ${along.join(" and the ")} ${along.length > 1 ? "are" : "is"} ${gap > 0 ? "higher" : "lower"} too.`, from, rest && ` Of the other cases it is ${rest[1]}${rest[0] === rest[1] ? ", as before" : `, ${others![1] > others![0] ? "up" : "down"} from ${rest[0]}`}.`, oddText(change.periods)) };
}
