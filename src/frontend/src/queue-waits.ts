// Round LM-C157: steps that keep cases waiting because many wait for them at once.
//
// Second-level support solves about fourteen tickets a day. After each release forty come in, and the next one waits three
// days instead of three hours: Minera said with whom, since when and at which hours cases wait longer, never that it was the
// others in front of them. What helps then is another pair of hands or fewer cases sent there, not a word with the ones who
// do the step. For each step cases wait for, those that already wait when another one comes are counted here, and the waits
// of those that came behind many are held against the waits of those that came behind few.
//
// Where a step takes long for another reason, more cases wait for it as well: at night, in the week of a breakdown, since a
// change. So the two are compared within the same months, hours and weekdays and among cases of the same kind; it must have come
// up again and again; and while many wait, about as much must get done as else.
//
// Round LM-C158: and those of one plant, priority or line. Ulm has two test benches for more parts than they get through,
// Kassel and Jena have one free most of the time: all three together show no queue, and their log names nobody who tests. The
// cases of each value of a column are looked at by themselves as well, and those of several values that queue together.
import { beginTogether, caseSpanSlices, dayWords } from "./case-groups";
import type { SpanMeasure } from "./attribute-breakdown";
import { kindColumns, NO_VALUE, saysOutcome } from "./case-columns";
import { errorsAmong } from "./chance";
import { sharesApart, type ComparisonText } from "./compare";
import { helped, type HelpWanted } from "./finding-help";
import type { FlatCases } from "./flat-cases";
import { leastGap } from "./least-gap";
import { clockDay, type LogClock } from "./log-clock";
import type { LogCases } from "./over-time";
import { startPeriods } from "./same-months";
import { hours as hoursCell, type SheetTable } from "./sheet-export";
import { inChunks, sharedSlices, type Slices } from "./slices";
import { ascending, orderOf, placed, ranks } from "./sorted";
import { pairTimes, stepPairSlices } from "./step-spans";
import { workingDuration } from "./timing-overview";
import { hourAndDay, ownHours, weekUnits } from "./week-times";
import { numberList, numbersOf, placeList, type Numbers, type Places } from "./number-list";

/** A step whose waits grow with the cases that wait for it already. */
export interface QueueFinding {
  step: number;
  /** Whose cases queue, where it is those of one of the people who do the step and not everybody's. */
  by?: string;
  /** Round LM-C158: which cases queue, where it is those with these values of a column and not the others. */
  where?: { label: string; values: readonly string[] };
  /** More cases than this waiting is many. */
  cut: number;
  /** Waits that began behind that many, and behind fewer; what each typically took. */
  waits: readonly [many: number, few: number];
  median: readonly [many: number, few: number];
  /** How many get done in an hour or a (working) day while many wait, and else. */
  done: readonly [many: number, few: number];
  per: "hour" | "day";
  /** Counted in the log's own working hours, this many a day. */
  dayHours?: number;
  /** The most that waited at once, and when (ms). */
  most: number;
  mostAt: number;
  /** How often it came to that many. */
  times: number;
  /** The cases that came behind many, by their places in the log. */
  ids: Int32Array;
}

/** Waits looked at for one step at least, on either side; steps, and people of each, looked at at most; findings told. */
const FEWEST = 120, SIDE = 30, MOST_STEPS = 20, MOST_PEOPLE = 8, TOLD = 3;
/** The part of all the time waited that a step must hold, and somebody's cases at it. */
const HOLDS = 0.04;
/** Cases that wait already from which on they are many, and the share of the waits that begin behind so many. */
const MANY = 3, MOST_BEHIND = 0.5, LEAST_BEHIND = 0.05;
/** How well a number of cases must tell the waits apart, beside the one that does so best. */
const NEARLY = 0.8;
/** How many times as long is waited behind many, by an hour at least where working hours are counted. */
const LONGER = 1.5;
/** How often it must have come to that many (and gone back to half of it between). */
const TIMES = 3;
/** What gets done while many wait, as a part of what does else: less, and it is not the many that hold it up. */
const GOES_ON = 0.75;
/** What must be left of the difference among cases alike, how many must have others beside them there, and how sure it must be. */
const LEFT = 0.5, BESIDE = 0.5, SURE = 3;
/** How closely the wait goes by how many are in front within a week, from 0 (not at all) to 1; from CLOSE on all who do the step share one queue. */
const IN_A_WEEK = 0.25, CLOSE = 0.6, WEEK = 7 * 86_400_000;
/** The same either way: what gets done differs by no more than this. */
const EITHER_WAY = 0.2;
/** Round LM-C158: values of a column at most for its cases to be looked at each by themselves, and how much closer their waits must go by those in front than everybody's do. */
const MOST_KINDS = 12, CLOSER = 0.1;
/** How many times as long they wait on average as the others: where only theirs queue, they do; the others need not be looked at. */
const WAIT_MORE = 1.25;

/** Round numbers of cases: 3, 4, 5, 6, 8, 10, 12, 15, 20, 25, 30, 40, 50, 60, 80, 100, 120 and so on. */
function roundCounts(low: number, high: number): number[] {
  const counts = [3, 4, 5, 6, 8];
  for (let unit = 10; unit <= high; unit *= 10) counts.push(...[1, 1.2, 1.5, 2, 2.5, 3, 4, 5, 6, 8].map((times) => Math.round(times * unit)));
  return counts.filter((count) => count >= low && count <= high);
}

const median = (values: Float64Array) => values.length ? placed(values, Math.max(0, Math.ceil(0.5 * values.length) - 1)) : NaN;

/** The waits for a step: where each began and ended (places in the table), whose case it was and how long it took. */
interface Waits { since: Places; until: Places; cases: Places; seconds: Numbers; all: number; }
interface Found extends Omit<QueueFinding, "ids" | "by" | "where"> { ids: Int32Array; /** How closely the waits go by those in front. */ close: number; lost: number; }

const queuesOf = sharedSlices<QueueFinding[]>();
/** `dayHours`: `measure` counts working hours only, this many a day; null for the calendar. `wanted`: by a helper thread of the log, where it has one. */
export const queueWaitSlices = ({ table, end }: Pick<LogCases, "table" | "end">, clock: LogClock, measure: SpanMeasure, dayHours: number | null, wanted?: HelpWanted): Slices<QueueFinding[]> =>
  queuesOf(table, [end, clock, measure, dayHours], () => { const own = () => findQueues(table, clock, measure, dayHours); return wanted ? helped("queues", wanted, own, clock) : own(); });

function* findQueues(table: FlatCases, clock: LogClock, measure: SpanMeasure, dayHours: number | null): Slices<QueueFinding[]> {
  const { names, ids, offsets, steps, ends, starts, columns, people } = table, size = ids.length, units = weekUnits(table, clock);
  if (size < FEWEST) return [];
  // Round LM-C227: times counted from each case's own start say nothing of who stood in front of whom.
  if (beginTogether(yield* caseSpanSlices(table, measure))) return [];
  const moment = (at: number) => starts && starts[at] <= ends[at] ? starts[at] : ends[at];
  // Over a night nobody gets anything done: where the log keeps hours, waits are counted in them.
  const office = dayHours === null && units.includes("day") ? yield* ownHours(table, clock) : null;
  const by = office?.measure ?? measure, inDay = office?.dayHours ?? dayHours;

  const waits = names.map((): Waits => ({ since: placeList(), until: placeList(), cases: placeList(), seconds: numberList(), all: 0 })), began = new Float64Array(size).fill(NaN);
  let time = 0;
  const pairs = yield* stepPairSlices(table), paired = new Set(pairs.map(({ to }) => to)), spans = pairs.length ? pairTimes(table, pairs, by) : null, taken = new Int32Array(names.length).fill(-1);
  const add = (index: number, since: number, until: number, seconds: number) => {
    const own = waits[steps[until]];
    own.since.push(since); own.until.push(until); own.cases.push(index); own.seconds.push(seconds); own.all += seconds; time += seconds;
  };
  yield* inChunks(size, (from, to) => { for (let index = from; index < to; index++) {
    if (offsets[index] < offsets[index + 1]) began[index] = moment(offsets[index]);
    for (let at = offsets[index] + 1; at < offsets[index + 1]; at++) {
      const until = moment(at);
      if (until >= ends[at - 1] && steps[at] !== steps[at - 1] && !paired.has(steps[at])) add(index, at - 1, at, by(ends[at - 1], until));
    }
    // A step may wait for either of two others: once a case will do.
    spans?.(index, (_, seconds, since, until) => { if (moment(until) >= ends[since] && taken[steps[until]] !== index) { taken[steps[until]] = index; add(index, since, until, seconds); } });
  } });

  const asked = names.map((_, step) => step).filter((step) => waits[step].seconds.length >= FEWEST && waits[step].all >= HOLDS * time).sort((a, b) => waits[b].all - waits[a].all).slice(0, MOST_STEPS);
  let kinds: { count: number; of: (since: number, index: number) => number }[] | null = null;
  const found: (Found & Pick<QueueFinding, "by" | "where">)[] = [], sorts = kindColumns(columns, people?.names ?? []).filter(({ values }) => values.length <= MOST_KINDS);
  for (const step of asked) {
    const own = waits[step], since = own.since.all(), until = own.until.all(), cases = own.cases.all(), seconds = own.seconds.all();
    const everybody = yield* lookAt(step, since, until, cases, seconds);
    if (everybody && everybody.close >= CLOSE) { found.push(everybody); continue; }
    // One of them may have more than there is time for while the others keep up.
    const each = new Map<number, { count: number; all: number }>(), theirs: typeof found = [];
    if (people) until.forEach((at, place) => { const who = people.of[at]; if (who < 0) return; const sum = each.get(who) ?? each.set(who, { count: 0, all: 0 }).get(who)!; sum.count++; sum.all += seconds[place]; });
    const some = [...each].filter(([, { count }]) => count >= SIDE), most = some.filter(([, { count, all }]) => count >= FEWEST && count < until.length && all >= HOLDS * time).sort(([, a], [, b]) => b.all - a.all).slice(0, MOST_PEOPLE);
    for (const [who] of most) {
      const of = <List extends Int32Array | Float64Array>(list: List) => list.filter((_: number, place: number) => people!.of[until[place]] === who) as List;
      const one = yield* lookAt(step, of(since), of(until), of(cases), of(seconds));
      if (one && one.close > (everybody?.close ?? 0)) theirs.push({ ...one, by: people!.spelled?.[who] ?? people!.names[who] });
    }
    const kind = yield* queueingKind();
    if (kind && theirs.every(({ close }) => kind.close > close)) { found.push(kind); continue; }
    // Where most of them have, it is told of the step.
    if (everybody && (!theirs.length || 2 * theirs.length > some.length)) found.push(everybody); else found.push(...theirs);

    /** The cases of one value of a column, or of several that queue together, whose waits go by those in front the closest. */
    function* queueingKind(): Slices<(typeof found)[number] | null> {
      let closest: (typeof found)[number] | null = null;
      for (const { label, values, of } of sorts) {
        const sums = values.map(() => ({ count: 0, all: 0 }));
        cases.forEach((index, place) => { if (of[index] !== NO_VALUE) { const sum = sums[of[index]]; sum.count++; sum.all += seconds[place]; } });
        const waited = own.all, wide = sums.flatMap(({ count, all }, value) => count >= FEWEST && count < cases.length && all >= HOLDS * time && all / count >= WAIT_MORE * (waited - all) / (cases.length - count) ? [value] : []);
        const among = function* (those: readonly number[]) {
          const mine = placeList();
          for (let place = 0; place < cases.length; place++) if (those.includes(of[cases[place]])) mine.push(place);
          const at = mine.all();
          return yield* lookAt(step, numbersOf(Int32Array, at, (place) => since[place]), numbersOf(Int32Array, at, (place) => until[place]), numbersOf(Int32Array, at, (place) => cases[place]), numbersOf(Float64Array, at, (place) => seconds[place]));
        };
        const queueing: { value: number; one: Found }[] = [];
        for (const value of wide) { const one = yield* among([value]); if (one && one.close >= (everybody?.close ?? 0) + CLOSER) queueing.push({ value, one }); }
        // Where most values have a queue each, it is not one of them that has too few hands.
        if (!queueing.length || 2 * queueing.length > sums.filter(({ count }) => count >= SIDE).length) continue;
        let one = queueing.reduce((most, item) => item.one.close > most.one.close ? item : most).one, told = queueing.filter((item) => item.one === one).map(({ value }) => value);
        if (queueing.length > 1) { const all = queueing.map(({ value }) => value), together = yield* among(all); if (together && together.close >= one.close) { one = together; told = all; } }
        if (!closest || one.close > closest.close) closest = { ...one, where: { label, values: told.map((value) => values[value]) } };
      }
      return closest;
    }
  }
  return found.sort((a, b) => b.lost - a.lost).slice(0, TOLD).map(({ close: _, lost: __, ...item }) => ({ ...item, ids: Int32Array.from(new Set(item.ids)) }));

  /** Whether those of these waits that began behind many others took longer, and from how many on. */
  function* lookAt(step: number, since: Int32Array, until: Int32Array, cases: Int32Array, seconds: Float64Array): Slices<Found | null> {
    const count = since.length, joined = numbersOf(Float64Array, since, (at) => ends[at]), left = ascending(numbersOf(Float64Array, until, moment)), order = orderOf(joined);
    yield;
    // Those that came before, without those that were through by then.
    const ahead = new Int32Array(count);
    let most = 0, mostAt = NaN;
    for (let place = 0, first = 0, gone = 0; place < count; place++) {
      const now = joined[order[place]];
      if (place && now > joined[order[place - 1]]) first = place;
      while (gone < count && left[gone] <= now) gone++;
      const many = Math.max(0, first - gone);
      ahead[order[place]] = many;
      if (place + 1 - gone > most) { most = place + 1 - gone; mostAt = now; }
    }
    yield;
    const sorted = ascending(ahead), at = (share: number) => sorted[Math.min(count - 1, Math.floor(share * count))];
    const cuts = roundCounts(Math.max(MANY, at(1 - MOST_BEHIND)), at(1 - LEAST_BEHIND));
    if (!cuts.length) return null;
    const middle = median(seconds.slice()), long = numbersOf(Uint8Array, seconds, (value) => Number(value > middle)), all = new Float64Array(cuts.length + 1), longer = new Float64Array(cuts.length + 1);
    for (let place = 0; place < count; place++) { let band = 0; while (band < cuts.length && ahead[place] > cuts[band]) band++; all[band]++; longer[band] += long[place]; }
    const total = longer.reduce((sum, held) => sum + held, 0), errors = errorsAmong(asked.length * 2 * cuts.length);
    const looked: { cut: number; many: number; held: number; weight: number }[] = [];
    for (let cut = cuts.length - 1, many = 0, held = 0; cut >= 0; cut--) {
      many += all[cut + 1]; held += longer[cut + 1];
      const few = count - many;
      if (many < SIDE || few < SIDE || !sharesApart(held, many, total - held, few, errors) || held / many <= (total - held) / few) continue;
      looked.push({ cut: cuts[cut], many, held, weight: (Math.asin(Math.sqrt(held / many)) - Math.asin(Math.sqrt((total - held) / few))) * 2 * Math.sqrt(many * few / count) });
    }
    if (!looked.length) return null;
    const close = yield* inEachWeek(joined, ahead, seconds);
    if (close < IN_A_WEEK) return null;
    // The most of them that tell the waits apart nearly as well as any: that it is longer behind 3 than behind 2 says little of a queue of 60.
    const clearest = looked.reduce((most, { weight }) => Math.max(most, weight), 0);
    for (const one of looked) if (one.weight >= NEARLY * clearest) { const found = yield* behindSoMany(one); if (found) return found; }
    return null;

    function* behindSoMany({ cut, many, held }: (typeof looked)[0]): Slices<Found | null> {
      const behind = (place: number) => ahead[place] > cut, typical = [median(seconds.filter((_, place) => behind(place))), median(seconds.filter((_, place) => !behind(place)))] as const;
      if (!(typical[0] >= LONGER * typical[1]) || typical[0] - typical[1] < (inDay === null ? leastGap(table) : 3600)) return null;
      yield;
      const pace = paceOf(order, joined, left, cut);
      if (pace.times < TIMES || !(pace.done[0] >= GOES_ON * pace.done[1])) return null;
      kinds ??= kindsOfWaits();
      for (const { count: groups, of } of kinds) {
        yield;
        const all = new Float64Array(2 * groups), did = new Float64Array(2 * groups);
        for (let place = 0; place < count; place++) { const at = 2 * of(since[place], cases[place]) + Number(behind(place)); all[at]++; did[at] += long[place]; }
        let compared = 0, more = 0, beyond = 0, spread = 0;
        for (let at = 0; at < groups; at++) {
          const few = all[2 * at], own = all[2 * at + 1], both = few + own, doing = did[2 * at] + did[2 * at + 1];
          if (few < 5) continue;
          compared += own; more += did[2 * at + 1] - own * did[2 * at] / few;
          beyond += did[2 * at + 1] - own * doing / both; spread += own * few * doing * (both - doing) / (both * both * (both - 1));
        }
        if (compared < BESIDE * many || more / compared < LEFT * (held / many - (total - held) / (count - many)) || beyond < SURE * Math.sqrt(spread)) return null;
      }
      const aDay = inDay === null ? 86_400 : inDay * 3600, perHour = pace.done[0] * aDay >= 100, unit = perHour ? 3600 : aDay;
      return { step, cut, waits: [many, count - many], median: typical, done: [pace.done[0] * unit, pace.done[1] * unit], per: perHour ? "hour" : "day", ...(office ? { dayHours: office.dayHours } : {}), most, mostAt, times: pace.times, ids: cases.filter((_, place) => behind(place)), close, lost: many * (typical[0] - typical[1]) };
    }
  }

  /**
   * How closely the waits go by how many are in front within one and the same week: where whoever does it is slow for a week,
   * cases pile up as well, but the first of them waits as long as the last.
   */
  function* inEachWeek(joined: Float64Array, ahead: Int32Array, seconds: Float64Array): Slices<number> {
    const [front, long] = [ranks(ahead), ranks(seconds)];
    yield;
    const weeks = new Map<number, [cases: number, front: number, long: number]>(), weekOf = (time: number) => Math.floor(time / WEEK);
    for (let place = 0; place < joined.length; place++) { const week = weekOf(joined[place]), sum = weeks.get(week) ?? weeks.set(week, [0, 0, 0]).get(week)!; sum[0]++; sum[1] += front[place]; sum[2] += long[place]; }
    let both = 0, one = 0, other = 0;
    for (let place = 0; place < joined.length; place++) { const [cases, fronts, longs] = weeks.get(weekOf(joined[place]))!, a = front[place] - fronts / cases, b = long[place] - longs / cases; both += a * b; one += a * a; other += b * b; }
    return both / Math.max(1, Math.sqrt(one * other));
  }

  /** How many a second get done while more than `cut` wait and else, and how often it came to that many. */
  function paceOf(order: Int32Array, joined: Float64Array, left: Float64Array, cut: number): { done: [number, number]; times: number } {
    const spent = [0, 0], done = [0, 0], count = order.length;
    let waiting = 0, times = 0, low = true, side = 1, since = joined[order[0]];
    for (let come = 0, gone = 0; gone < count;) {
      const joins = come < count && joined[order[come]] <= left[gone], now = joins ? joined[order[come]] : left[gone];
      if (joins) { come++; waiting++; } else { gone++; waiting--; done[side]++; }
      if (waiting > cut && low) { low = false; times++; } else if (waiting <= cut / 2) low = true;
      const next = waiting > cut ? 0 : 1;
      if (next !== side) { spent[side] += by(since, now); since = now; side = next; }
    }
    spent[side] += by(since, left[count - 1]);
    return { done: [done[0] / Math.max(1, spent[0]), done[1] / Math.max(1, spent[1])], times };
  }

  /** What tells the waits apart besides: the month, the hour and the weekday each began at, and the case's columns. */
  function kindsOfWaits(): NonNullable<typeof kinds> {
    const months = startPeriods(began);
    return [{ count: months.reduce((most, month) => Math.max(most, month), 0) + 2, of: (_, index) => months[index] + 1 },
      ...(units.includes("hour") ? [{ count: 24, of: (since: number) => hourAndDay(clock, ends[since])[0] }] : []), ...(units.includes("day") ? [{ count: 7, of: (since: number) => hourAndDay(clock, ends[since])[1] }] : []),
      ...[...columns?.values() ?? []].filter(({ values, label }) => values.length > 1 && !saysOutcome(label)).map(({ values, of }) => ({ count: values.length + 1, of: (_: number, index: number) => of[index] === NO_VALUE ? 0 : of[index] + 1 }))];
  }
}

/** How many wait for a step over the log's time, the most in each of `counts`' equal parts of it. */
export interface QueueCourse { from: number; to: number; counts: Int32Array; }
const PARTS = 240;

/** Round LM-C157: how many cases wait for the step of a finding (with the one it is told of) at any time. */
export function* queueCourseSlices(table: FlatCases, { step, by, where }: Pick<QueueFinding, "step" | "by" | "where">): Slices<QueueCourse | null> {
  const { offsets, steps, ends, starts, people } = table, joined = numberList(), left = numberList(), who = by === undefined ? -1 : people?.names.indexOf(by.trim().toLowerCase()) ?? -1;
  const pairs = (yield* stepPairSlices(table)).filter(({ to }) => to === step).slice(0, 1), spans = pairs.length ? pairTimes(table, pairs, () => 0) : null;
  const column = where && [...table.columns?.values() ?? []].find(({ label }) => label === where.label), those = column && new Set(where.values.map((value) => column.values.indexOf(value)));
  const add = (since: number, until: number) => {
    const start = ends[since], end = starts && starts[until] <= ends[until] ? starts[until] : ends[until];
    if (end >= start && (who < 0 || people!.of[until] === who)) { joined.push(start); left.push(end); }
  };
  yield* inChunks(offsets.length - 1, (lower, upper) => { for (let index = lower; index < upper; index++) {
    if (those && !those.has(column!.of[index])) continue;
    if (spans) spans(index, (_, __, since, until) => add(since, until));
    else for (let at = offsets[index] + 1; at < offsets[index + 1]; at++) if (steps[at] === step && steps[at - 1] !== step) add(at - 1, at);
  } });
  if (!joined.length) return null;
  const come = ascending(joined.all()), gone = ascending(left.all()), from = come[0], to = gone[gone.length - 1], counts = new Int32Array(PARTS);
  if (!(to > from)) return null;
  const partOf = (time: number) => Math.min(PARTS - 1, Math.floor((time - from) / (to - from) * PARTS));
  for (let next = 0, over = 0, part = 0; over < gone.length;) {
    const joins = next < come.length && come[next] < gone[over], now = joins ? come[next] : gone[over];
    // Those that wait on from one part into the next.
    for (const until = partOf(now); part < until;) counts[++part] = next - over;
    if (joins) next++; else over++;
    counts[part] = Math.max(counts[part], next - over);
  }
  return { from, to, counts };
}

/** "Werk “Ulm”", "triage “4” or “5”". */
const whereWords = ({ label, values }: NonNullable<QueueFinding["where"]>) => `${label} ${values.map((value) => `“${value}”`).join(", ").replace(/, (?=[^,]*$)/, " or ")}`;

/** "with Werk “Ulm” ": whose cases a finding is about, "" for everybody's. */
export const queueWhose = ({ where }: QueueFinding): string => where ? `with ${whereWords(where)} ` : "";

/** "14", "3.5", "0.8": how many get done. */
const pace = (value: number) => value >= 10 ? Math.round(value).toLocaleString("en-US") : String(Number(value.toFixed(1)));

/** "Once more than 40 cases wait for “Solved by second level”, the next one typically waits 3.1 working days, otherwise 5 working hours. About 14 a day get done, however many wait." */
export function queueSentence({ step, by, where, cut, median: [many, few], done, per, dayHours }: QueueFinding, names: readonly string[], shown: (seconds: number) => string): ComparisonText[] {
  const duration = dayHours === undefined ? shown : (seconds: number) => workingDuration(seconds, dayHours), alike = Math.abs(done[0] - done[1]) <= EITHER_WAY * done[1];
  return ["Once ", { b: `more than ${cut.toLocaleString("en-US")} cases` }, ` wait for “${names[step]}”${by ? " with " : ""}`, ...(by ? [{ b: by }] : []), ...(where ? [" with ", { b: whereWords(where) }] : []), ", the next one typically waits ", { b: duration(many) }, `, otherwise ${duration(few)}. About ${pace(done[0])} ${per === "hour" ? "an hour" : "a day"} get done${alike ? ", however many wait" : " then"}.`];
}

/** "Most waited on 12 May 2026: 96 cases." */
export const queueMostWords = ({ most, mostAt, times }: QueueFinding, clock: LogClock): string => `It came to that ${times.toLocaleString("en-US")} times; the most at once were ${most.toLocaleString("en-US")}, on ${dayWords(clockDay(clock, mostAt))}.`;

/** The cases that came behind many, as a filter names them. */
export const queueCasesWords = (item: QueueFinding, names: readonly string[]): string => `cases ${queueWhose(item)}that came to wait for “${names[item.step]}”${item.by ? ` by ${item.by}` : ""} behind more than ${item.cut.toLocaleString("en-US")} others`;

export function queueTable(items: readonly QueueFinding[], names: readonly string[], working: boolean): SheetTable {
  const unit = working || items.some(({ dayHours }) => dayHours !== undefined) ? "working hours" : "hours";
  return {
    name: "Many waiting at once",
    columns: [{ header: "Step" }, { header: "By" }, { header: "Of the cases with" }, { header: "More waiting than", kind: "count" }, { header: "Waits behind that many", kind: "count" }, { header: `Typical wait then (${unit})`, kind: "hours" }, { header: "Other waits", kind: "count" }, { header: `Typical wait else (${unit})`, kind: "hours" }, { header: "Done then" }, { header: "Done else" }, { header: "Per" }, { header: "Most at once", kind: "count" }, { header: "On", kind: "date" }, { header: "Times it came to that many", kind: "count" }],
    rows: items.map(({ step, by, where, cut, waits, median, done, per, most, mostAt, times }) => [names[step], by ?? "", where ? whereWords(where) : "", cut, waits[0], hoursCell(median[0]), waits[1], hoursCell(median[1]), Number(pace(done[0]).replace(/,/g, "")), Number(pace(done[1]).replace(/,/g, "")), per, most, { date: mostAt }, times]),
  };
}
