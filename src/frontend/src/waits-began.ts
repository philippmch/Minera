// Round OV: since when a wait is longer, by when it began, not by when the case did.
//
// An insurer's claims take six weeks since July 2024, three before. The claims are of policies that began a year or two
// earlier, and "Since May 2023 cases typically spend 42 days between “Claim reported” and “Claim settled”, 25 days before"
// named the policies that came too late to have had a quick claim: nothing happened in May 2023. So a changed time is
// looked at again by when the cases came to where it begins, and told so where that parts the short ones from the long ones
// more clearly; and where cases come to a wait months after they began it is asked by itself, as by their start the change
// may not show at all. Where cases take days, both say the same and it stays as it was.
import { startGroupingSlices, everyGroup, type CaseGroup } from "./case-groups";
import { newHandsSlices } from "./change-hands";
import { RUNNING } from "./case-target";
import { errorsAmong } from "./chance";
import { changePoint } from "./group-overview";
import type { LogClock } from "./log-clock";
import { enoughFor, errorsOfFew, FEWEST, UNFINISHED, type CasePeriods } from "./log-parts";
import type { LogCases } from "./over-time";
import { inChunks, type Slices } from "./slices";
import { plainName } from "./system-work";
import { ascending, shareRanks } from "./sorted";
import { caseTimesWalk } from "./step-spans";
import type { SpanMeasure } from "./attribute-breakdown";
import { middleOf } from "./timing-overview";
import { AN_HOUR, leastTime, tells, wide, type CaseTime, type ValueChange } from "./value-changes";

/** Standard errors a change must have at least, as by when the cases started. */
const ERRORS = 4.5;
/** How much more of what sets the times apart the new day must tell. */
const CLEARER = 1.25;
/** Waits looked at that nothing is told of yet, those most time goes to; numbers held for them at most; and those told. */
const LOOKED_AT = 12, HELD = 6_000_000, TOLD = 2;
/** The part of the cases whose times are of steps side by side at most. */
const APART = 0.05;
/** The part of a period's waits that may go on for those that are over to speak for a longer wait. */
const HALF_OPEN = 0.6;
/** Milliseconds: no period begins within a quarter of an hour, in any time zone; those of a log of days may be minutes. */
const MINUTE = 60_000, DAY = 1440 * MINUTE;

/** One time of the process, each time a case has it: which case, how long it is, when it began, and whether the case still waits there (1). */
interface Waits { value: CaseTime; holders: number[]; spent: number[]; began: number[]; stands: number[]; /** Cases whose times are not from one step to the very next. */ apart: number; }

/** The changed times of a log, each told since when the waits themselves are longer or shorter; and those that only show so. `moved`: a step of it has changed places. */
export function* sinceTheyBeganSlices(times: readonly ValueChange[], cases: Pick<LogCases, "table" | "running">, when: CasePeriods, clock: LogClock, measure: SpanMeasure, moved: (value: CaseTime) => boolean = () => false): Slices<readonly ValueChange[]> {
  const { offsets, ends, ids } = cases.table, size = ids.length, count = when.periods.length;
  let first = Infinity, last = -Infinity, ended = -Infinity, long = 0;
  yield* inChunks(size, (from, to) => { for (let index = from; index < to; index++) { const time = ends[offsets[index]]; if (when.of[index] >= 0 && time < first) first = time; if (when.of[index] >= 0 && time > last) last = time; for (let at = offsets[index]; at < offsets[index + 1]; at++) if (ends[at] > ended) ended = ends[at]; } });
  const period = (last - first) / count;
  yield* inChunks(size, (from, to) => { for (let index = from; index < to; index++) if (when.of[index] >= 0 && ends[offsets[index + 1] - 1] - ends[offsets[index]] > period) long++; });
  // Cases that are over within a month or two of such a log come to every step in the month they started in, or the next.
  if (long < 2 * FEWEST) return times;
  const known = times.flatMap(({ value }) => value.kind === "time" ? [value] : []), near = (a: CaseTime, b: CaseTime) => a.to === b.to || a.from === b.from;
  const late = (yield* lateWaits(cases, when, measure, period)).filter((value) => !moved(value)), others = late.filter((value) => !known.some((told) => near(told, value)));
  const forks = late.filter((value) => known.some((told) => told.from === value.from && told.to !== value.to) && !known.some((told) => told.to === value.to));
  const waits = yield* waitsOf([...known, ...others, ...forks], cases, when, measure), ways = waits.splice(known.length + others.length);
  const out: ValueChange[] = [];
  let place = 0;
  for (const change of times) {
    const own = change.value.kind === "time" ? waits[place++] : null, anew = own && (yield* sinceItBegan(own, change, cases, when, clock, ERRORS, ended))?.change;
    out.push(anew ? yield* byTheUsualWay(anew, own, ways, cases, when, clock, ended) : change);
  }
  // Round LM-C267: 43 minutes to weigh a lorry, 36 before, was told of containers that stand for a month. An hour is enough: claims settled
  // three weeks later are news, though a policy runs for years.
  const least = Math.min(leastTime(when), AN_HOUR), found: { change: ValueChange; clear: number }[] = [], errors = Math.max(ERRORS, errorsAmong(3 * others.length));
  for (; place < waits.length; place++) { const one = yield* sinceItBegan(waits[place], null, cases, when, clock, errors, ended); if (one && Math.abs(one.change.median[1] - one.change.median[0]) >= least) found.push(one); }
  found.sort((a, b) => b.clear - a.clear);
  // The time to a step and the time from it to the next may both have changed: one finding.
  const kept: ValueChange[] = [];
  for (const { change } of found) if (kept.length < TOLD && !kept.some((other) => { const [a, b] = [other.value as CaseTime, change.value as CaseTime]; return near(a, b) || a.to === b.from || b.to === a.from; })) kept.push(change);
  return [...out, ...kept];
}

/**
 * Round LM-C280: a pupil waits as long for a driving test that is passed as for one that is failed. The longer wait was told of those who fail,
 * the smaller part, as only theirs shows by when the cases began: it is told of the way most take from there, the other named beside it.
 */
function* byTheUsualWay(change: ValueChange, own: Waits, ways: readonly Waits[], cases: Pick<LogCases, "table">, when: CasePeriods, clock: LogClock, ended: number): Slices<ValueChange> {
  const value = change.value as CaseTime, longer = Math.sign(change.median[1] - change.median[0]);
  if (change.group || change.hands) return change;
  for (const way of ways.filter((way) => way.value.from === value.from && way.holders.length - way.stands.reduce((sum, waits) => sum + waits, 0) > own.holders.length - own.stands.reduce((sum, waits) => sum + waits, 0))) {
    const found = (yield* sinceItBegan(way, null, cases, when, clock, ERRORS, ended))?.change;
    if (found && Math.abs(Date.parse(found.from) - Date.parse(change.from)) <= 31 * DAY && Math.sign(found.median[1] - found.median[0]) === longer) return { ...found, started: change.started, also: [value, ...change.also] };
  }
  return change;
}

/** The times most is spent on that typically begin a period or more after the case did. */
function* lateWaits({ table }: Pick<LogCases, "table">, when: CasePeriods, measure: SpanMeasure, period: number): Slices<CaseTime[]> {
  const { offsets, steps, ends, names, ids } = table, width = names.length, walk = yield* caseTimesWalk(table, measure);
  const places = new Map<number, { sum: number; cases: number; last: number; late: number }>(), at = new Float64Array(width), of = new Int32Array(width).fill(-1);
  yield* inChunks(ids.length, (lower, upper) => { for (let index = lower; index < upper; index++) {
    if (when.of[index] < 0) continue;
    const begin = offsets[index], start = ends[begin];
    for (let event = begin; event < offsets[index + 1]; event++) if (of[steps[event]] !== index) { of[steps[event]] = index; at[steps[event]] = ends[event]; }
    walk(index, (from, to, seconds) => {
      if (from === null || from === to) return;
      const key = from * width + to;
      let place = places.get(key);
      if (!place) places.set(key, place = { sum: 0, cases: 0, last: -1, late: 0 });
      place.sum += seconds;
      if (place.last !== index) { place.last = index; place.cases++; if (at[from] - start > period) place.late++; }
    });
  } });
  return [...places].filter(([, { cases, late }]) => cases >= 4 * FEWEST && 2 * late >= cases).sort((a, b) => b[1].sum - a[1].sum || a[0] - b[0]).slice(0, Math.min(LOOKED_AT, Math.max(3, Math.floor(HELD / ids.length))))
    .map(([key]) => ({ kind: "time", from: Math.floor(key / width), to: key % width }));
}

function* waitsOf(values: readonly CaseTime[], { table, running }: Pick<LogCases, "table" | "running">, when: CasePeriods, measure: SpanMeasure): Slices<Waits[]> {
  const { offsets, steps, ends, starts, ids } = table, walk = yield* caseTimesWalk(table, measure), out = values.map((value): Waits => ({ value, holders: [], spent: [], began: [], stands: [], apart: 0 }));
  const own = values.map((): number[] => []), direct = values.map((): number[] => []);
  yield* inChunks(ids.length, (lower, upper) => { for (let index = lower; index < upper; index++) {
    if (when.of[index] < 0) continue;
    for (let one = 0; one < values.length; one++) own[one].length = direct[one].length = 0;
    walk(index, (from, to, seconds) => { for (let one = 0; one < values.length; one++) if (values[one].to === to && values[one].from === from) own[one].push(seconds); });
    const begin = offsets[index], end = offsets[index + 1];
    for (let at = begin; at < end; at++) for (let one = 0; one < values.length; one++) {
      const { from, to } = values[one];
      if (steps[at] === to && (from === null || at > begin && steps[at - 1] === from)) direct[one].push(from === null ? starts?.[at] ?? NaN : ends[at - 1]);
    }
    for (let one = 0; one < values.length; one++) {
      const { holders, spent, began, stands } = out[one], times = own[one], stay = times.length === direct[one].length, add = (seconds: number, time: number, waits: number) => { if (!Number.isNaN(time)) { holders.push(index); spent.push(seconds); began.push(time); stands.push(waits); } };
      if (stay) times.forEach((seconds, at) => add(seconds, direct[one][at], 0));
      // Of steps that go on side by side the time is from the one a step waits for: which of several, and so when it began, is not known here.
      else out[one].apart++;
      if (running[index] === RUNNING && steps[end - 1] === values[one].from) add(NaN, ends[end - 1], 1);
    }
  } });
  return out;
}

/** The change of one time by when it began: `change` told anew, null where that is no clearer; or, without one, whether there is any. */
function* sinceItBegan(waits: Waits, change: ValueChange | null, { table }: Pick<LogCases, "table">, when: CasePeriods, clock: LogClock, errors: number, ended: number): Slices<{ change: ValueChange; clear: number } | null> {
  if (waits.apart > APART * (waits.apart + waits.holders.length)) return null;
  const periods = yield* periodsOf(waits.began, clock);
  if (!periods) return null;
  // A case that waits there several times in one period is one case of it.
  const { groups } = periods, { value } = waits, holders: number[] = [], spent: number[] = [], stands: number[] = [], of: number[] = [], often: number[] = [];
  waits.holders.forEach((index, place) => {
    const at = holders.length - 1;
    if (at >= 0 && holders[at] === index && of[at] === periods.of[place] && !waits.stands[place] && !stands[at]) { often[at]++; spent[at] += (waits.spent[place] - spent[at]) / often[at]; return; }
    holders.push(index); spent.push(waits.spent[place]); stands.push(waits.stands[place]); of.push(periods.of[place]); often.push(1);
  });
  const all = holders.length, inGroup = (place: number) => !change?.group || change.group.holds(holders[place]);
  const mine = Array.from({ length: all }, (_, place) => place).filter(inGroup), timed = mine.filter((place) => !stands[place]), ranks = new Float64Array(all).fill(NaN);
  if (!timed.length) return null;
  shareRanks(timed.map((place) => spent[place])).forEach((rank, at) => { ranks[timed[at]] = rank; });
  yield;
  const held = groups.map(() => 0), open = groups.map(() => 0);
  for (const place of mine) if (of[place] >= 0) { held[of[place]]++; open[of[place]] += stands[place]; }
  const counts = groups.map((_, at) => at).filter((at) => held[at] > open[at] && open[at] < UNFINISHED * held[at]);
  const tally = (periodOf: (place: number) => number, count: number) => {
    const cases = new Array<number>(count).fill(0), sums = new Array<number>(count).fill(0), squares = new Array<number>(count).fill(0);
    for (const place of timed) { const at = periodOf(place); if (at >= 0) { cases[at]++; sums[at] += ranks[place]; squares[at] += ranks[place] ** 2; } }
    return { cases, sums, squares };
  };
  const own = tally((place) => of[place], groups.length), partedBy = (usable: readonly number[]) => {
    const pick = (values: readonly number[]) => usable.map((at) => values[at]), point = usable.length < 4 ? null : changePoint(pick(own.cases), pick(own.sums), pick(own.squares), errors, wide);
    return point && Math.min(...point.cases) > 0 ? { point, usable } : null;
  };
  // Shortly before the log ends only the short waits are over: they tell of no shorter ones until nearly all could be.
  const latest = groups.map(() => -Infinity), usual = ascending(timed.map((place) => spent[place]))[Math.floor(0.95 * (timed.length - 1))] * 1000;
  waits.began.forEach((time, place) => { const at = periods.of[place]; if (at >= 0 && time > latest[at]) latest[at] = time; });
  let parted = partedBy(counts);
  // Round LM-C280: a driving test comes 48 days after it is asked for since September, 16 before; of those asked for in October half still wait in
  // December. What is over there is the quicker half: where even that takes longer than before, the wait is longer, and one month alone had not told it.
  const most = groups.map((_, at) => at).filter((at) => held[at] > open[at] && open[at] <= HALF_OPEN * held[at]);
  if (!parted && most.length > counts.length) { parted = partedBy(most); if (parted && parted.point.mean[1] <= parted.point.mean[0]) parted = null; }
  if (parted && parted.point.mean[1] < parted.point.mean[0]) { parted = partedBy(counts.filter((at) => latest[at] + usual <= ended)); if (parted && parted.point.mean[1] > parted.point.mean[0]) parted = null; }
  if (!parted) return null;
  const { point, usable } = parted;
  const apart = ([first, second]: readonly [number, number], [a, b]: readonly [number, number]) => (b - a) ** 2 * first * second / (first + second) ** 2;
  const since = usable[point.at], clear = apart(point.cases, point.mean);
  if (change) {
    // What the two sides tell of the same cases by when they started, in the periods that were counted there.
    const started = tally((place) => { const at = when.of[holders[place]]; return change.periods[at]?.usable ? Number(at >= change.at) : -1; }, 2);
    const before = Math.min(...started.cases) ? apart([started.cases[0], started.cases[1]], [started.sums[0] / started.cases[0], started.sums[1] / started.cases[1]]) : 0;
    if (clear < CLEARER * before || groups[since].name.short === change.since.short) return null;
  }
  const total = (values: readonly number[]) => values.reduce((sum, value) => sum + value, 0), spread = total(own.squares) / timed.length - (total(own.sums) / timed.length) ** 2;
  if (Math.abs(point.mean[1] - point.mean[0]) < errorsOfFew(errors, Math.min(...point.cases)) * Math.sqrt(spread * (1 / point.cases[0] + 1 / point.cases[1]))) return null;
  const counted = new Set(usable), sideOf = (place: number) => counted.has(of[place]) ? Number(of[place] >= since) : -1;
  // The usual wait is that of the periods that are over, where they have enough of them.
  const settled = new Set(counts), whole = usable.some((at) => !settled.has(at)) && usable.reduce((sum, at) => sum + (at >= since && settled.has(at) ? own.cases[at] : 0), 0) >= FEWEST;
  const middles = (places: readonly number[]): [number, number] => {
    const sides: [number[], number[]] = [[], []];
    for (const place of places) { const side = sideOf(place); if (side >= 0 && !stands[place] && (!whole || settled.has(of[place]))) sides[side].push(spent[place]); }
    return sides.map((list) => list.length ? middleOf(ascending(list)) : NaN) as [number, number];
  };
  const median = middles(timed);
  // Dated anew, a finding still goes the same way and is worth telling.
  if (change && Math.sign(median[1] - median[0]) !== Math.sign(change.median[1] - change.median[0]) || !tells(value, median) || !enoughFor(point.cases, median)) return null;
  const lists: number[][] = groups.map(() => []);
  for (const place of timed) if (of[place] >= 0) lists[of[place]].push(spent[place]);
  const others = change?.others ? middles(Array.from({ length: all }, (_, place) => place).filter((place) => !inGroup(place))) : null;
  // Who took over a step was found by when the cases started: it is counted anew. Which cases came more often is not said of it.
  const known = change?.hands, side = new Int8Array(known ? table.ids.length : 0).fill(-1);
  if (known) for (const place of mine) side[holders[place]] = sideOf(place);
  const now = known && (yield* newHandsSlices(table, known.step, (index) => side[index])), hands = now && plainName(known.name) === now.name ? { ...known, ...now, name: known.name } : undefined;
  return { clear, change: {
    value, group: change?.group ?? null, also: change?.also ?? [], median, others: others?.some(Number.isNaN) ? null : others, cases: [...point.cases], since: groups[since].name, from: groups[since].from ?? "", at: since,
    started: change ? { at: change.at, name: change.since.short } : { at: -1, name: "" }, ...(hands ? { hands } : {}),
    periods: groups.map(({ name }, at) => ({ name: name.short, cases: lists[at].length, median: lists[at].length ? middleOf(ascending(lists[at])) : NaN, usable: counted.has(at) })),
  } };
}

/** The periods these moments lie in; one time of each quarter of an hour is asked for its period. */
function* periodsOf(moments: readonly number[], clock: LogClock): Slices<{ groups: readonly CaseGroup[]; of: Int16Array } | null> {
  if (!moments.length) return null;
  let first = Infinity, last = -Infinity;
  for (const time of moments) { if (time < first) first = time; if (time > last) last = time; }
  const unit = last - first > 3 * DAY ? 15 * MINUTE : MINUTE, places = new Map<number, number>(), some: number[] = [], own = new Int32Array(moments.length);
  moments.forEach((time, place) => { const at = Math.floor(time / unit); let known = places.get(at); if (known === undefined) { places.set(at, known = some.length); some.push(time); } own[place] = known; });
  yield;
  const times = Float64Array.from(some), grouping = yield* startGroupingSlices({ first: times, last: times, seconds: times }, clock, null), groups = grouping ? everyGroup(grouping) : [];
  if (groups.length < 4) return null;
  const periodAt = Int16Array.from(some, (_, at) => groups.findIndex((group) => group.holds(at)));
  return { groups, of: Int16Array.from(own, (at) => periodAt[at]) };
}
