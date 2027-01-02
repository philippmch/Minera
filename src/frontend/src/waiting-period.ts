// Round SY: a set time that must go by before the next step.
//
// The neighbours of a building site have two weeks to object, an order may be withdrawn for fourteen days, a reminder is sent a month after the invoice. No step says that such a time is over:
// "“Assessment written” waits for “Fire safety approved” and “Structure checked” …, if the first were there as soon, cases would go on 3.3 days sooner" was said of permits most of which waited for
// the neighbours' two weeks, and a quicker fire department would have got them nothing. It shows in the times alone: in no case, or hardly any, does the one step come sooner than so many
// days after the other, and from that very day on it does in many. Told is how often nothing else was waited for by then, and for how long.
//
// Round TD: a ticket closes by itself seven days after it was solved, whatever day that was. All of them came a whole number of weeks later, which was taken for two steps of one weekday,
// and "“Closed” comes 7 days after “Reopened” at the earliest" was said in its place. So it is asked whether the first step is done on one or two weekdays at all.
//
// The days are those of the calendar: what is sent on a Monday at four may be decided on the Monday two weeks later at nine.
import type { SpanMeasure } from "./attribute-breakdown";
import type { ComparisonText } from "./compare";
import type { FlatCases } from "./flat-cases";
import { clockOffset, type LogClock } from "./log-clock";
import { numberList, placeList } from "./number-list";
import { stepPairSlices } from "./step-spans";
import { shareText } from "./share-words";
import type { SheetTable } from "./sheet-export";
import { hours } from "./sheet-export";
import { inChunks, sharedSlices, spreadCases, type Slices } from "./slices";
import { ascending } from "./sorted";
import { middleOf } from "./timing-overview";

export interface WaitingPeriod {
  from: number;
  to: number;
  /** So many days at least from the one to the other. */
  days: number;
  /** The cases that come from the one to the other, and how many of them do so sooner all the same. */
  cases: number;
  sooner: number;
  /** In so many of them all else was done before the days were over, typically so many seconds before; what that comes to for each of all the cases, and how long these take on average. */
  idle: number;
  waited: number;
  each: number;
  took: number;
  /** The places of those cases. */
  ids: Int32Array;
}

const DAY = 86_400_000;
/** The days asked for: below it is the next morning or the one after the weekend. Longer ones than the last are no wait for a day. */
const SHORTEST = 3, LONGEST = 400;
/** What somebody was asked for takes a few days as well, and no set time: below so many days neither an answer is looked at nor what comes right after one step so often. */
const AN_ANSWER = 7, RIGHT_AFTER = 0.5;
/** The cases with both steps, the part of the log they are; the part of those with the second step that come to the first one before it; and the part of those with the first step that go on to the second one: who calls after nine days calls because it takes so long. */
const FEWEST = 60, PART = 0.03, ALWAYS = 0.95, GO_ON = 0.5;
/** The part that may come sooner; the part that come within so many days (or this part of the whole) from the first possible one on; and how many of the fullest day's on that day. */
const SOONER = 0.01, AT_ONCE = 0.2, WITHIN = 2, WITHIN_PART = 0.1, OF_FULLEST = 1 / 4;
/** Of steps that are both done on one weekday nearly all are a whole number of weeks apart. */
const A_WEEK = 7, OFF_WEEKS = 0.1;
/** Round TD: the part of the times a step is done that may lie on its two fullest weekdays for it to be done on any. */
const ANY_DAY = 0.6;
/** The part of how long cases take that they must wait for nothing but these days for it to be told. */
const WORTH = 0.03;
/** Of a pair looked at on a part of the cases first: how many of these, and the part of them that may come sooner there. */
const LOOKED_AT = { cases: 6_000, events: 120_000 }, AT_FIRST = 0.03, MOST_STEPS = 100, MOST = 3;

const periodsOf = sharedSlices<WaitingPeriod[]>();
/** The set times between two steps that cases wait for, the one that costs them most first. */
export const waitingPeriodSlices = (table: FlatCases, clock: LogClock, measure: SpanMeasure): Slices<WaitingPeriod[]> => periodsOf(table, [clock, measure], () => readPeriods(table, clock, measure));

function* readPeriods(table: FlatCases, clock: LogClock, measure: SpanMeasure): Slices<WaitingPeriod[]> {
  const { offsets, steps, ends, names } = table, size = offsets.length - 1, width = names.length;
  if (size < FEWEST || width < 3 || width > MOST_STEPS) return [];
  const dayOf = (time: number) => Math.floor((time + 60_000 * clockOffset(clock, time)) / DAY);
  // A part of the cases says which pairs are so far apart at all: in most logs none is.
  const last = new Float64Array(width), seen = new Int32Array(width).fill(-1), first = new Int32Array(width).fill(-1), both = new Int32Array(width * width), sooner = new Int32Array(width * width), held = new Int32Array(width), times = new Int32Array(width), again = new Int32Array(width);
  let looked = 0;
  /** Calls `visit` with each step a case comes to for the first time, and its place. `last` and `seen` are of the steps before it then. */
  const walk = (index: number, visit: (to: number, at: number) => void) => {
    for (let at = offsets[index]; at < offsets[index + 1]; at++) {
      const step = steps[at];
      if (Number.isNaN(ends[at])) continue;
      if (first[step] !== index) { first[step] = index; visit(step, at); }
      seen[step] = index; last[step] = ends[at];
    }
  };
  yield* spreadCases(size, steps.length / size, LOOKED_AT, (index) => {
    looked++;
    for (let at = offsets[index]; at < offsets[index + 1]; at++) if (++times[steps[at]] === 2) again[steps[at]]++;
    for (let at = offsets[index]; at < offsets[index + 1]; at++) times[steps[at]] = 0;
    walk(index, (to, at) => {
      held[to]++;
      const day = dayOf(ends[at]);
      for (let from = 0; from < width; from++) if (seen[from] === index && from !== to) { both[from * width + to]++; if (day - dayOf(last[from]) < SHORTEST) sooner[from * width + to]++; }
    });
  });
  const pairs: { from: number; to: number }[] = [];
  // Round TD: what most cases do again and again comes round, as a bill does every thirty days: nobody waits for the first of them.
  for (let to = 0; to < width; to++) if (2 * again[to] <= held[to]) for (let from = 0; from < width; from++) {
    const cell = from * width + to;
    if (both[cell] >= Math.max(FEWEST / 3, PART * looked) && sooner[cell] <= AT_FIRST * both[cell] && both[cell] >= GO_ON * held[from] && both[cell] > both[to * width + from]) pairs.push({ from, to });
  }
  if (!pairs.length) return [];
  yield;
  const from = pairs.map((pair) => pair.from), into = names.map((_, to) => pairs.map((_, at) => at).filter((at) => pairs[at].to === to)), counts = pairs.map(() => new Int32Array(LONGEST + 1)), turned = new Int32Array(pairs.length), weekdays = pairs.map(() => new Int32Array(A_WEEK)), back = names.map((_, step) => pairs.map((_, at) => at).filter((at) => pairs[at].from === step));
  first.fill(-1); seen.fill(-1);
  yield* inChunks(size, (low, high) => { for (let index = low; index < high; index++) walk(index, (to, at) => {
    for (const pair of into[to]) if (seen[from[pair]] === index) { const began = dayOf(last[from[pair]]); counts[pair][Math.min(LONGEST, Math.max(0, dayOf(ends[at]) - began))]++; weekdays[pair][((began % A_WEEK) + A_WEEK) % A_WEEK]++; }
    for (const pair of back[to]) if (seen[pairs[pair].to] === index) turned[pair]++;
  }); });
  /** Whether a step mostly comes right after the same one. */
  const rightAfter = (to: number) => { const prior = new Int32Array(width); let all = 0; for (let at = 1; at < steps.length; at++) if (steps[at] === to) { prior[steps[at - 1]]++; all++; } return Math.max(...prior) >= RIGHT_AFTER * all; };
  const answers = new Set((yield* stepPairSlices(table)).map(({ to }) => to)), found = pairs.flatMap((pair, at) => { const cases = counts[at].reduce((sum, count) => sum + count, 0), days = turned[at] <= (1 - ALWAYS) * cases && cases >= Math.max(FEWEST, PART * size) ? firstDay(counts[at], cases, onAnyDay(weekdays[at], cases)) : 0; return days && (days >= AN_ANSWER || !answers.has(pair.to) && !rightAfter(pair.to)) ? [{ ...pair, days, cases, sooner: counts[at].subarray(0, days).reduce((sum, count) => sum + count, 0) }] : []; });
  if (!found.length) return [];
  // Of a row of steps before it the last is the one it is counted from, and of a row after it the first one is the one that waits.
  const order = (one: number, other: number) => both[one * width + other] > both[other * width + one];
  /** How many days lie between two steps at the least, but for one case in a hundred. */
  const atLeast = (one: number, other: number) => {
    const between = new Int32Array(LONGEST + 1);
    let cases = 0, day = 0, past = 0;
    for (let index = 0; index < size; index++) { let began = NaN, done = NaN; for (let at = offsets[index]; at < offsets[index + 1]; at++) if (steps[at] === one) began = ends[at]; else if (steps[at] === other && Number.isNaN(done)) done = ends[at]; if (done >= began) { between[Math.min(LONGEST, dayOf(done) - dayOf(began))]++; cases++; } }
    while (day < LONGEST && past + between[day] <= SOONER * cases) past += between[day++];
    return day;
  };
  /** Round TD: whether the one step is mostly done before the other one the last times they come before `to`: what was opened again was solved before that, and once more after it. */
  const before = (one: number, other: number, to: number) => {
    let cases = 0, sooner = 0;
    for (let index = 0; index < size; index++) { let [first, second] = [-1, -1]; for (let at = offsets[index]; at < offsets[index + 1] && steps[at] !== to; at++) if (steps[at] === one) first = at; else if (steps[at] === other) second = at; if (first >= 0 && second >= 0) { cases++; if (first < second) sooner++; } }
    return 2 * sooner > cases;
  };
  // So many days after the step before it are they only as those days and the way from there on come to as much.
  const nearest: typeof found = [];
  for (const item of found) { yield; if (!found.some((other) => other !== item && (other.to === item.to && before(item.from, other.from, item.to) && other.days + atLeast(item.from, other.from) >= item.days || other.from === item.from && order(other.to, item.to) && other.days + atLeast(other.to, item.to) >= item.days))) nearest.push(item); }
  const told = nearest.map((item) => ({ ...item, waits: numberList(), ids: placeList(), sum: 0, took: 0 }));
  seen.fill(-1);
  yield* inChunks(size, (low, high) => { for (let index = low; index < high; index++) for (const item of told) {
    let began = NaN, done = NaN, other = -Infinity;
    for (let at = offsets[index]; at < offsets[index + 1]; at++) {
      if (Number.isNaN(ends[at])) continue;
      if (steps[at] === item.to) { done = ends[at]; break; }
      if (steps[at] === item.from) began = ends[at]; else other = Math.max(other, ends[at]);
    }
    if (Number.isNaN(began) || Number.isNaN(done)) continue;
    const start = ends[offsets[index]], end = ends[offsets[index + 1] - 1], over = began + item.days * DAY, since = Math.max(other, began), until = Math.min(over, done);
    if (end > start) item.took += measure(start, end);
    // Done on the day before, it waited for the night.
    if (dayOf(over) - dayOf(since) < 2 || until <= since) continue;
    const wait = measure(since, until);
    item.waits.push(wait); item.ids.push(index); item.sum += wait;
  } });
  return told.filter(({ sum, took, ids }) => ids.length >= FEWEST && sum >= WORTH * took).map(({ waits, ids, sum, took, ...item }) => ({ ...item, idle: ids.length, waited: middleOf(ascending(waits.all())), each: sum / item.cases, took: took / item.cases, ids: ids.all() })).sort((a, b) => b.each * b.cases - a.each * a.cases).slice(0, MOST);
}

const onAnyDay = (weekdays: Int32Array, cases: number): boolean => { const [first, second] = [...weekdays].sort((a, b) => b - a); return first + second <= ANY_DAY * cases; };

/** The day from which on the second step comes, and hardly ever before; 0 where there is none: it comes little by little, or a whole number of weeks later as both are done on one weekday (not where the first is done on `anyDay`). */
export function firstDay(counts: ArrayLike<number>, cases: number, anyDay = false): number {
  let before = 0, day = 0;
  while (day < LONGEST && before + counts[day] <= SOONER * cases) before += counts[day++];
  if (day < SHORTEST || day >= LONGEST) return 0;
  const part = (from: number, to: number) => { let sum = 0; for (let at = from; at <= Math.min(to, LONGEST); at++) sum += counts[at] ?? 0; return sum; };
  let fullest = 0, offWeeks = 0;
  for (let at = 0; at <= LONGEST; at++) { fullest = Math.max(fullest, counts[at] ?? 0); if ((at - day) % A_WEEK) offWeeks += counts[at] ?? 0; }
  return part(day, day + Math.max(WITHIN, Math.round(WITHIN_PART * day))) >= AT_ONCE * cases && counts[day] >= OF_FULLEST * fullest && (anyDay || offWeeks >= OFF_WEEKS * cases) ? day : 0;
}

export const PERIOD_PART = "Set times between steps";
/** "cases that waited only for the 14 days after “Neighbours notified”", as a filter names them. */
export const waitingPeriodCases = ({ from, days }: WaitingPeriod, names: readonly string[]): string => `cases that waited only for the ${days} days after “${names[from]}” to be over`;
/** "“Assessment written” comes 14 days after “Neighbours notified” at the earliest. In 58% of the cases all else was done by then, typically 5.2 days before: they waited for nothing but these days." */
export const waitingPeriodSentence = ({ from, to, days, cases, sooner, idle, waited }: WaitingPeriod, names: readonly string[], duration: (seconds: number) => string): ComparisonText[] => [
  { b: `“${names[to]}” comes ${days} days after “${names[from]}” at the earliest` }, `${sooner ? `, in all but ${sooner === 1 ? "one case" : `${sooner.toLocaleString("en-US")} cases`}` : ""}. In ${shareText(idle, cases)} of the cases all else was done by then, typically ${duration(waited)} before: they waited for nothing but these days.`];
export const waitingPeriodTable = (found: readonly WaitingPeriod[], names: readonly string[]): SheetTable => ({
  name: "Set times between steps", columns: [{ header: "Step" }, { header: "Comes after" }, { header: "Days later at the earliest", kind: "count" }, { header: "Cases", kind: "count" }, { header: "Sooner all the same", kind: "count" }, { header: "Cases that waited for nothing else", kind: "count" }, { header: "These typically waited (hours)", kind: "hours" }],
  rows: found.map(({ from, to, days, cases, sooner, idle, waited }) => [names[to], names[from], days, cases, sooner, idle, hours(waited)]),
});
