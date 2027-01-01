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
import { RUNNING, STOPPED } from "./case-target";
import { errorsAmong } from "./chance";
import { changePoint } from "./group-overview";
import type { LogClock } from "./log-clock";
import { enoughFor, errorsOfFew, FEWEST, UNFINISHED, type CasePeriods } from "./log-parts";
import type { LogCases } from "./over-time";
import { inChunks, type Slices } from "./slices";
import { plainName } from "./system-work";
import { ascending, orderOf, shareRanks } from "./sorted";
import { caseTimesWalk } from "./step-spans";
import type { SpanMeasure } from "./attribute-breakdown";
import { middleOf } from "./timing-overview";
import { AN_HOUR, leastTime, tells, wide, type CaseTime, type ValueChange } from "./value-changes";

/** Standard errors a change must have at least, as by when the cases started. */
const ERRORS = 4.5;
/**
 * How much of what sets the times apart the new day must tell of what the old one does. Round LM-C281: as much is enough (1.25 times before): "Since Jun
 * 2025 cases typically spend 24 days between “Contract signed” and “First payment”" is read as of the contracts signed in June, and those were
 * paid within a week; it was August, told by the cases started in June of which few had come as far before.
 */
const CLEARER = 1;
/** Waits looked at that nothing is told of yet, those most time goes to; numbers held for them at most; and those told. */
const LOOKED_AT = 12, HELD = 6_000_000, TOLD = 2;
/** Cases that wait at a step when the log ends for the wait to be asked by itself. */
const MANY_STAND = 3 * FEWEST;
/** The part of the cases whose times are of steps side by side at most. */
const APART = 0.05;
/** The part of a period's waits that may go on for those that are over to speak for a longer wait. */
const HALF_OPEN = 0.6;
/** Round QB: groups of like age the waits are compared in, the part of a change that must be there still, and its standard errors. */
const AGES = 20, STILL_THERE = 0.5, AGE_ERRORS = 3;
/** Milliseconds: no period begins within a quarter of an hour, in any time zone; those of a log of days may be minutes. */
const MINUTE = 60_000, DAY = 1440 * MINUTE;

/** One time of the process, each time a case has it: which case, how long it is, when it began, and whether the case still waits there (1). */
interface Waits { value: CaseTime; holders: number[]; spent: number[]; began: number[]; stands: number[]; /** Cases whose times are not from one step to the very next. */ apart: number;
  /** Round LM-C281: every time a case went on from the step it begins at: how long that took, and whether to this one (1); Infinity where the case was given up there. */
  onward: { took: number[]; there: number[] }; }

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
  const forks = late.filter((value) => known.some((told) => (told.from === value.from) !== (told.to === value.to)) && !known.some((told) => told.from === value.from && told.to === value.to));
  const waits = yield* waitsOf([...known, ...others, ...forks], cases, when, measure), ways = waits.splice(known.length + others.length);
  const out: ValueChange[] = [];
  let place = 0;
  for (const change of times) {
    const own = change.value.kind === "time" ? waits[place++] : null, anew = own && (yield* sinceItBegan(own, change, cases, when, clock, ERRORS, ended, measure))?.change;
    out.push(anew ? yield* byTheUsualWay(anew, own, ways, cases, when, clock, ended, measure) : change);
  }
  // Round LM-C267: 43 minutes to weigh a lorry, 36 before, was told of containers that stand for a month. An hour is enough: claims settled
  // three weeks later are news, though a policy runs for years.
  const least = Math.min(leastTime(when), AN_HOUR), found: { change: ValueChange; clear: number }[] = [], errors = Math.max(ERRORS, errorsAmong(3 * others.length));
  for (; place < waits.length; place++) { const one = yield* sinceItBegan(waits[place], null, cases, when, clock, errors, ended, measure); if (one && Math.abs(one.change.median[1] - one.change.median[0]) >= least) found.push(one); }
  found.sort((a, b) => b.clear - a.clear);
  // The time to a step and the time from it to the next may both have changed: one finding.
  const kept: ValueChange[] = [];
  for (const { change } of found) if (kept.length < TOLD && !kept.some((other) => { const [a, b] = [other.value as CaseTime, change.value as CaseTime]; return near(a, b) || a.to === b.from || b.to === a.from; })) kept.push(change);
  return [...out.filter((change) => !out.some((other) => ofAllToo(change, other))), ...kept];
}

/** How many times as large as that of all cases a group's own change must be to be told beside it. */
const OWN_CHANGE = 1.5;
/** Round LM-C281: whether a group's changed time is only that of all cases: found by when the cases started, routine referrals seemed to wait longer than the others since another month. */
function ofAllToo({ value, group, from, median, hands }: ValueChange, all: ValueChange): boolean {
  if (!group || all.group || hands || value.kind !== "time" || all.value.kind !== "time" || value.from !== all.value.from || value.to !== all.value.to || from !== all.from) return false;
  const own = median[1] - median[0], whole = all.median[1] - all.median[0];
  return own * whole > 0 && Math.abs(own) < OWN_CHANGE * Math.abs(whole);
}

/**
 * Round LM-C280: a pupil waits as long for a driving test that is passed as for one that is failed. The longer wait was told of those who fail,
 * the smaller part, as only theirs shows by when the cases began: it is told of the way most take from there, the other named beside it.
 * Round LM-C285: and the other way round. Bills are written five weeks after a reading is checked since October, 9 days before; told was that of the
 * one in ten where the tenant is asked something in between, "between “Rückfrage” and “Abgerechnet”": the way most take to the same step.
 */
function* byTheUsualWay(change: ValueChange, own: Waits, ways: readonly Waits[], cases: Pick<LogCases, "table">, when: CasePeriods, clock: LogClock, ended: number, measure: SpanMeasure): Slices<ValueChange> {
  const value = change.value as CaseTime, longer = Math.sign(change.median[1] - change.median[0]);
  if (change.group || change.hands) return change;
  for (const way of ways.filter((way) => (way.value.from === value.from) !== (way.value.to === value.to) && way.holders.length - way.stands.reduce((sum, waits) => sum + waits, 0) > own.holders.length - own.stands.reduce((sum, waits) => sum + waits, 0))) {
    const found = (yield* sinceItBegan(way, null, cases, when, clock, ERRORS, ended, measure))?.change;
    if (found && Math.abs(Date.parse(found.from) - Date.parse(change.from)) <= 31 * DAY && Math.sign(found.median[1] - found.median[0]) === longer) return { ...found, started: change.started, also: [value, ...change.also] };
  }
  return change;
}

/**
 * The times most is spent on that typically begin a period or more after the case did. Round LM-C285: and those that many cases still wait in when the
 * log ends. A wait that got far longer two months ago is over for few of the cases that began since then, so by their start nothing shows.
 */
function* lateWaits({ table, running }: Pick<LogCases, "table" | "running">, when: CasePeriods, measure: SpanMeasure, period: number): Slices<CaseTime[]> {
  const { offsets, steps, ends, names, ids } = table, width = names.length, walk = yield* caseTimesWalk(table, measure);
  const places = new Map<number, { sum: number; cases: number; last: number; late: number }>(), at = new Float64Array(width), of = new Int32Array(width).fill(-1), stand = new Int32Array(width);
  yield* inChunks(ids.length, (lower, upper) => { for (let index = lower; index < upper; index++) {
    if (when.of[index] < 0) continue;
    const begin = offsets[index], start = ends[begin];
    if (running[index] === RUNNING && offsets[index + 1] > begin) stand[steps[offsets[index + 1] - 1]]++;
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
  return [...places].filter(([key, { cases, late }]) => cases >= 4 * FEWEST && (2 * late >= cases || stand[Math.floor(key / width)] >= MANY_STAND)).sort((a, b) => b[1].sum - a[1].sum || a[0] - b[0]).slice(0, Math.min(LOOKED_AT, Math.max(3, Math.floor(HELD / ids.length))))
    .map(([key]) => ({ kind: "time", from: Math.floor(key / width), to: key % width }));
}

function* waitsOf(values: readonly CaseTime[], { table, running }: Pick<LogCases, "table" | "running">, when: CasePeriods, measure: SpanMeasure): Slices<Waits[]> {
  const { offsets, steps, ends, starts, ids } = table, walk = yield* caseTimesWalk(table, measure), out = values.map((value): Waits => ({ value, holders: [], spent: [], began: [], stands: [], apart: 0, onward: { took: [], there: [] } }));
  const own = values.map((): number[] => []), direct = values.map((): number[] => []);
  // Round QH: of each step the times that end and those that begin there: every event was held against each of a dozen of them, three times.
  const coming = table.names.map((_, step) => values.flatMap(({ to }, one) => to === step ? [one] : [])), going = table.names.map((_, step) => values.flatMap(({ from }, one) => from === step ? [one] : []));
  yield* inChunks(ids.length, (lower, upper) => { for (let index = lower; index < upper; index++) {
    if (when.of[index] < 0) continue;
    for (let one = 0; one < values.length; one++) own[one].length = direct[one].length = 0;
    walk(index, (from, to, seconds) => { for (const one of coming[to]) if (values[one].from === from) own[one].push(seconds); });
    const begin = offsets[index], end = offsets[index + 1];
    for (let at = begin; at < end; at++) {
      if (at > begin && ends[at] >= ends[at - 1]) for (const one of going[steps[at - 1]]) { out[one].onward.took.push(measure(ends[at - 1], ends[at])); out[one].onward.there.push(Number(steps[at] === values[one].to)); }
      for (const one of coming[steps[at]]) { const { from } = values[one]; if (from === null || at > begin && steps[at - 1] === from) direct[one].push(from === null ? starts?.[at] ?? NaN : ends[at - 1]); }
    }
    for (let one = 0; one < values.length; one++) {
      const { holders, spent, began, stands } = out[one], times = own[one], stay = times.length === direct[one].length, add = (seconds: number, time: number, waits: number) => { if (!Number.isNaN(time)) { holders.push(index); spent.push(seconds); began.push(time); stands.push(waits); } };
      if (stay) times.forEach((seconds, at) => add(seconds, direct[one][at], 0));
      // Of steps that go on side by side the time is from the one a step waits for: which of several, and so when it began, is not known here.
      else out[one].apart++;
      if (running[index] === RUNNING && steps[end - 1] === values[one].from) add(NaN, ends[end - 1], 1);
      else if (running[index] === STOPPED && steps[end - 1] === values[one].from) { out[one].onward.took.push(Infinity); out[one].onward.there.push(0); }
    }
  } });
  return out;
}

/** The change of one time by when it began: `change` told anew, null where that is no clearer; or, without one, whether there is any. */
function* sinceItBegan(waits: Waits, change: ValueChange | null, { table }: Pick<LogCases, "table">, when: CasePeriods, clock: LogClock, errors: number, ended: number, measure: SpanMeasure): Slices<{ change: ValueChange; clear: number } | null> {
  if (waits.apart > APART * (waits.apart + waits.holders.length)) return null;
  const periods = yield* periodsOf(waits.began, clock);
  if (!periods) return null;
  // A case that waits there several times in one period is one case of it.
  const { groups } = periods, { value } = waits, holders: number[] = [], spent: number[] = [], stands: number[] = [], of: number[] = [], often: number[] = [], begins: number[] = [];
  waits.holders.forEach((index, place) => {
    const at = holders.length - 1;
    if (at >= 0 && holders[at] === index && of[at] === periods.of[place] && !waits.stands[place] && !stands[at]) { often[at]++; spent[at] += (waits.spent[place] - spent[at]) / often[at]; return; }
    holders.push(index); spent.push(waits.spent[place]); stands.push(waits.stands[place]); of.push(periods.of[place]); often.push(1); begins.push(waits.began[place]);
  });
  const all = holders.length, inGroup = (place: number) => !change?.group || change.group.holds(holders[place]);
  const mine = Array.from({ length: all }, (_, place) => place).filter(inGroup), timed = mine.filter((place) => !stands[place]), ranks = new Float64Array(all).fill(NaN);
  if (!timed.length) return null;
  shareRanks(timed.map((place) => spent[place])).forEach((rank, at) => { ranks[timed[at]] = rank; });
  yield;
  const held = groups.map(() => 0), open = groups.map(() => 0);
  for (const place of mine) if (of[place] >= 0) { held[of[place]]++; open[of[place]] += stands[place]; }
  const counts = groups.map((_, at) => at).filter((at) => held[at] > open[at] && open[at] < UNFINISHED * held[at]);
  const tally = (periodOf: (place: number) => number, count: number, places: readonly number[] = timed, weights?: Float64Array) => {
    const cases = new Array<number>(count).fill(0), sums = new Array<number>(count).fill(0), squares = new Array<number>(count).fill(0);
    for (const place of places) { const at = periodOf(place), weight = weights?.[place] ?? 1; if (at >= 0) { cases[at] += weight; sums[at] += weight * ranks[place]; squares[at] += weight * ranks[place] ** 2; } }
    return { cases, sums, squares };
  };
  let own = tally((place) => of[place], groups.length), weights: Float64Array | null = null;
  const partedBy = (usable: readonly number[]) => {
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
  if (!parted) {
    // Round LM-C281: a scan takes 45 days since October, 20 before, and the log ends in the middle of December: of November hardly any is over.
    // Those that still wait say it: each counts as the waits longer than its own so far do on average, so far as such a case comes to this step.
    weights = yield* openWaitSlices();
    own = tally((place) => of[place], groups.length, mine, weights);
    // What began less than the usual wait before the end says nothing yet, whichever way.
    const typical = middleOf(ascending(timed.map((place) => spent[place]))), times = groups.map((): number[] => []);
    for (const place of mine) if (of[place] >= 0) times[of[place]].push(begins[place]);
    const filled = groups.map((_, at) => at).filter((at) => own.cases[at] > 0 && measure(middleOf(ascending(times[at])), ended) >= typical);
    parted = partedBy(filled);
    if (!parted || parted.point.mean[1] <= parted.point.mean[0]) return null;
  }
  const { point, usable } = parted;
  if (!ofLikeAge(weights ? mine : timed, new Set(usable), usable[point.at], point.mean[1] - point.mean[0])) return null;
  const apart = ([first, second]: readonly [number, number], [a, b]: readonly [number, number]) => (b - a) ** 2 * first * second / (first + second) ** 2;
  const since = usable[point.at], clear = apart(point.cases, point.mean);
  if (change) {
    // What the two sides tell of the same cases by when they started, in the periods that were counted there.
    const started = tally((place) => { const at = when.of[holders[place]]; return change.periods[at]?.usable ? Number(at >= change.at) : -1; }, 2);
    const before = Math.min(...started.cases) ? apart([started.cases[0], started.cases[1]], [started.sums[0] / started.cases[0], started.sums[1] / started.cases[1]]) : 0;
    if (clear < CLEARER * before || groups[since].name.short === change.since.short) return null;
  }
  const total = (values: readonly number[]) => values.reduce((sum, value) => sum + value, 0), spread = total(own.squares) / total(own.cases) - (total(own.sums) / total(own.cases)) ** 2;
  if (Math.abs(point.mean[1] - point.mean[0]) < errorsOfFew(errors, Math.min(...point.cases)) * Math.sqrt(spread * (1 / point.cases[0] + 1 / point.cases[1]))) return null;
  const counted = new Set(usable), sideOf = (place: number) => counted.has(of[place]) ? Number(of[place] >= since) : -1;
  // Where the later periods are not over yet, those that still wait count for as long as they have so far. Round LM-C285: of bills that take five weeks since
  // the middle of October only October's were over, half of them written as before: "typically 13 days" instead of 30.
  if (!weights && usable.some((at) => at >= since && !counts.includes(at))) weights = yield* openWaitSlices();
  const middles = (places: readonly number[]): [number, number] => {
    const sides: [number[], number[]] = [[], []];
    if (weights) return [0, 1].map((side) => middleWait(places.filter((place) => sideOf(place) === side))) as [number, number];
    for (const place of places) { const side = sideOf(place); if (side >= 0 && !stands[place]) sides[side].push(spent[place]); }
    return sides.map((list) => list.length ? middleOf(ascending(list)) : NaN) as [number, number];
  };
  const median = middles(weights ? mine : timed);
  if (median.some(Number.isNaN)) return null;
  // Dated anew, a finding still goes the same way and is worth telling.
  if (change && Math.sign(median[1] - median[0]) !== Math.sign(change.median[1] - change.median[0]) || !tells(value, median) || !enoughFor(point.cases, median)) return null;
  const lists: number[][] = groups.map(() => []), halves = weights ? groups.map((_, at) => middleWait(mine.filter((place) => of[place] === at))) : null;
  for (const place of timed) if (of[place] >= 0) lists[of[place]].push(spent[place]);
  const others = change?.others ? middles(Array.from({ length: all }, (_, place) => place).filter((place) => !inGroup(place))) : null;
  // Who took over a step was found by when the cases started: it is counted anew. Which cases came more often is not said of it.
  const known = change?.hands, side = new Int8Array(known ? table.ids.length : 0).fill(-1);
  if (known) for (const place of mine) side[holders[place]] = sideOf(place);
  const now = known && (yield* newHandsSlices(table, known.step, (index) => side[index])), hands = now && plainName(known.name) === now.name ? { ...known, ...now, name: known.name } : undefined;
  return { clear, change: {
    value, group: change?.group ?? null, also: change?.also ?? [], median, others: others?.some(Number.isNaN) ? null : others, cases: [Math.round(point.cases[0]), Math.round(point.cases[1])], since: groups[since].name, from: groups[since].from ?? "", at: since,
    started: change ? { at: change.at, name: change.since.short } : { at: -1, name: "" }, ...(hands ? { hands } : {}),
    periods: groups.map(({ name }, at) => ({ name: name.short, cases: lists[at].length, median: halves ? halves[at] : lists[at].length ? middleOf(ascending(lists[at])) : NaN, usable: counted.has(at) })),
  } };

  /**
   * Round QB: whether waits that began when the case was as old were longer (or shorter) too. An export of the orders of one quarter goes on for
   * months: who comes to a step long after the last order came in is slow, and was so before. "Since May 2024 cases typically spend 24.1 days between
   * “Items packed” and “Goods shipped”, 8.8 days before" was said of a log in which nothing had changed.
   */
  function ofLikeAge(places: readonly number[], counted: ReadonlySet<number>, since: number, gap: number): boolean {
    const { offsets, ends } = table, own = places.filter((place) => counted.has(of[place])), ages = shareRanks(own.map((place) => begins[place] - ends[offsets[holders[place]]]));
    const cases = [new Float64Array(AGES), new Float64Array(AGES)], sums = [new Float64Array(AGES), new Float64Array(AGES)];
    let square = 0;
    own.forEach((place, at) => {
      const age = Math.min(AGES - 1, Math.floor(ages[at] * AGES)), side = Number(of[place] >= since), weight = weights?.[place] ?? 1;
      cases[side][age] += weight; sums[side][age] += weight * ranks[place]; square += weight * ranks[place] ** 2;
    });
    let both = 0, apart = 0, within = square;
    for (let age = 0; age < AGES; age++) {
      const [before, after] = [cases[0][age], cases[1][age]], all = before + after;
      if (all > 0) within -= (sums[0][age] + sums[1][age]) ** 2 / all;
      if (before > 0 && after > 0) { both += before * after / all; apart += before * after / all * (sums[1][age] / after - sums[0][age] / before); }
    }
    const total = cases[0].reduce((sum, value) => sum + value, 0) + cases[1].reduce((sum, value) => sum + value, 0), still = both > 0 ? apart / both * Math.sign(gap) : 0;
    return still >= STILL_THERE * Math.abs(gap) && still >= AGE_ERRORS * Math.sqrt(within / total / both);
  }
  /** Of the cases that still wait: how long so far in `spent`, what that counts as in `ranks`, and the part of such cases that come to this step in the end. */
  function* openWaitSlices(): Slices<Float64Array> {
    const over = ascending(timed.map((place) => spent[place])), parts = new Float64Array(all).fill(1), order = orderOf(waits.onward.took);
    yield;
    // How many of the longest times were to this step, from the longest on.
    const there = new Float64Array(order.length + 1), least = Math.min(order.length, Math.max(5, Math.ceil(0.05 * order.length)));
    for (let at = order.length - 1; at >= 0; at--) there[at] = there[at + 1] + waits.onward.there[order[at]];
    const above = (count: number, value: (at: number) => number, than: number) => { let low = 0, high = count; while (low < high) { const middle = (low + high) >> 1; if (value(middle) > than) high = middle; else low = middle + 1; } return low; };
    for (const place of mine) {
      if (!stands[place]) continue;
      const so = spent[place] = measure(begins[place], ended), from = Math.min(order.length - least, above(order.length, (at) => waits.onward.took[order[at]], so));
      ranks[place] = (above(over.length, (at) => over[at], so) / over.length + 1) / 2;
      parts[place] = order.length ? there[from] / (order.length - from) : 1;
    }
    return parts;
  }
  /** The time half of these have waited at most, those that still do counted for as long as they have; NaN where fewer than half are over by then. */
  function middleWait(places: readonly number[]): number {
    const sorted = [...places].sort((a, b) => spent[a] - spent[b] || stands[a] - stands[b]);
    let left = sorted.reduce((sum, place) => sum + weights![place], 0), share = 1;
    for (const place of sorted) { if (!stands[place] && left > 0) { share *= 1 - 1 / left; if (share <= 0.5) return spent[place]; } left -= weights![place]; }
    return NaN;
  }
}

/** The periods these moments lie in; one time of each quarter of an hour is asked for its period. */
export function* periodsOf(moments: readonly number[], clock: LogClock): Slices<{ groups: readonly CaseGroup[]; of: Int16Array } | null> {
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
