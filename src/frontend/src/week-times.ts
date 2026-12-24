// Round LM-C127: when in the day and the week cases wait longer, or end otherwise.
//
// Patients who come to an emergency department in the evening wait twice as long for a doctor, and one in ten of them
// leaves again unseen: Minera said which triage levels wait, since when more is waited, and nothing of the evenings,
// though every step has its time. Each wait is held here against the same wait at other hours and on other days of the
// week, by when the step before it was done; how long cases take, and which steps they go through, by when they started.
//
// Where nobody works at night or at the weekend, whatever is left over in the evening waits until morning: that is no
// finding, and such waits are asked for only in working hours.
//
// Round LM-C142: and the work itself, where the log knows when each step started, by when that was; and with whom: an analyser that
// is slow at weekends only read "“Analysed” takes 14 minutes with Cobas 2, its other times 13".
//
// Round LM-C144: a wait is told with whom, too, and where steps go on side by side it is the wait for the step that has to
// be over first: of two fuel companies one came late in the mornings, and the wait for it was cut into pieces by the
// cleaners, the caterers and the baggage. And most logs are of offices and laboratories that close: there nothing was
// looked at that lasts over a night or a weekend. Such times are now counted in the log's own working hours, and told so.
import { helped, type HelpWanted } from "./finding-help";
import type { SpanMeasure } from "./attribute-breakdown";
import { parseBusinessHours, workingSeconds } from "./business-hours";
import { NO_VALUE, saysOutcome } from "./case-columns";
import { RUNNING } from "./case-target";
import { errorsAmong } from "./chance";
import { sharesApart, type ComparisonText } from "./compare";
import type { FlatCases } from "./flat-cases";
import { clockOffset, type LogClock } from "./log-clock";
import { isMadeUp } from "./made-up-day";
import type { LogCases } from "./over-time";
import { startPeriods } from "./same-months";
import { numberList, placeList, numbersOf } from "./number-list";
import { shareOfCases } from "./share-words";
import { hours as hoursCell, type SheetCell, type SheetTable } from "./sheet-export";
import { inChunks, sharedSlices, type Slices } from "./slices";
import { placed } from "./sorted";
import { pairTimes, stepPairSlices } from "./step-spans";
import { firstTwin, twinWords } from "./step-twins";
import { workingDuration } from "./timing-overview";
import { workCalendarSlices } from "./work-calendar";
import { scheduleDayHours } from "./working-hours";

export const WEEKDAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];

/** Hours of the day (0 to 23) or days of the week (0: Monday), `length` of them from `from` on, past the end from the first again. */
export interface WeekWindow { unit: "hour" | "day"; from: number; length: number; }

/** Whom it takes longer with then, and what it typically takes the others at that time and else; without: everybody. */
interface WithWhom { by?: { name: string; others: readonly [number, number] }; }

/** A wait (`from`, `to`), how long a step (`work`) or cases take (`case`), or a step cases go through: inside the window and outside of it. */
export type WeekFinding = { window: WeekWindow; /** Cases, or times waited, inside and outside. */ cases: readonly [number, number]; /** The cases inside, by their places in the log. */ ids: Int32Array; /** Counted in the log's own working hours, this many a day: over a night or a weekend everything takes longer. */ dayHours?: number } & (
  | { kind: "wait"; from: number; to: number; median: readonly [number, number]; mean: readonly [number, number] } & WithWhom
  | { kind: "work"; step: number; median: readonly [number, number]; mean: readonly [number, number] } & WithWhom
  | { kind: "case"; median: readonly [number, number]; mean: readonly [number, number] }
  | { kind: "step"; step: number; twin?: number; held: readonly [number, number] });

/** Cases on each side of a window, waits and steps looked at, findings told. */
const FEWEST = 30, MOST_WAITS = 20, MOST_STEPS = 40, TOLD = 5;
/** The longest windows looked at, and the shortest one of hours. */
const HOURS = [2, 12] as const, DAYS = [1, 3] as const;
/** How many times as long the longer of two typical times is at least. */
const LONGER = 1.25;
/** Of how much longer it takes somebody then, how much less it must be with the others for it to be told of that one, and how much there may be for it to be told of that one alone. */
const LESS = 0.5, ALONE = 0.25;
/** Six hours, or two days, with less than this share of what is done are a pause. */
const PAUSE = 0.05;
/** Work, or a wait, this long (seconds) may lie over a pause. */
const OVER_NIGHT = 6 * 3600;
/** The log's working hours are true to an hour or so: counted in them, a wait is longer by this much of a working day. */
const HALF_A_DAY = 0.5;
/** What must be left of a difference among cases of one kind, how many of those inside must have others beside them there, and how sure it must be. */
const LEFT = 0.5, BESIDE = 0.5, SURE = 3;
/** Two steps this much alike (or each other's opposite) are one finding. */
const ALIKE = 0.8;
const HOUR = 3_600_000, DAY = 24 * HOUR;

/** The hour of the day of a time on the log's clock, and its day of the week from Monday on. */
export function hourAndDay(clock: LogClock, time: number): readonly [hour: number, day: number] {
  const wall = time + clockOffset(clock, time) * 60_000, day = Math.floor(wall / DAY);
  // 1 January 1970 was a Thursday.
  return [Math.floor((wall - day * DAY) / HOUR), ((day + 3) % 7 + 7) % 7];
}

const inside = ({ from, length, unit }: WeekWindow, at: number) => (at - from + (unit === "hour" ? 24 : 7)) % (unit === "hour" ? 24 : 7) < length;

/** Which of the two can be told from a log's times: not the hour of dates without one, nor the weekday of made-up days or of a few weeks. */
export function weekUnits({ ends }: Pick<FlatCases, "ends">, clock: LogClock): readonly WeekWindow["unit"][] {
  let first = Infinity, last = -Infinity, midnight = 0, all = 0;
  for (const time of ends) if (!Number.isNaN(time)) { all++; if (time < first) first = time; if (time > last) last = time; if ((time + clockOffset(clock, time) * 60_000) % DAY === 0) midnight++; }
  if (!all || isMadeUp(first, last)) return [];
  return [...(last - first >= 5 * DAY && midnight < 0.3 * all ? ["hour" as const] : []), ...(last - first >= 28 * DAY ? ["day" as const] : [])];
}

/** The least of `length` hours or days in a row, as a share of all. */
function quietest(counts: ArrayLike<number>, length: number): number {
  let all = 0, least = Infinity;
  for (let from = 0; from < counts.length; from++) { all += counts[from]; let sum = 0; for (let at = 0; at < length; at++) sum += counts[(from + at) % counts.length]; if (sum < least) least = sum; }
  return least / Math.max(1, all);
}

/** What is asked of: when each was (its hour or day), and whether it is one of the longer half, or goes through the step. */
interface Asked { places: Uint8Array; does: Uint8Array; cases: Int32Array; }

interface Best { window: WeekWindow; weight: number; cases: [number, number]; held: [number, number]; }

/** The window whose cases differ most from the others; with `more`, only one whose cases do it more. */
function bestWindow({ places, does }: Asked, unit: WeekWindow["unit"], more: boolean, errors: number): Best | null {
  const width = unit === "hour" ? 24 : 7, all = new Float64Array(width), held = new Float64Array(width), [least, most] = unit === "hour" ? HOURS : DAYS;
  for (let at = 0; at < places.length; at++) { all[places[at]]++; held[places[at]] += does[at]; }
  const cases = places.length, total = held.reduce((sum, count) => sum + count, 0);
  let best: Best | null = null;
  for (let from = 0; from < width; from++) {
    let own = 0, ownHeld = 0;
    for (let length = 1; length <= most; length++) {
      const place = (from + length - 1) % width;
      own += all[place]; ownHeld += held[place];
      if (length < least || own < FEWEST || cases - own < FEWEST || !all[from] || !all[place]) continue;
      const share = ownHeld / own, beside = (total - ownHeld) / (cases - own);
      if (more && share < beside || !sharesApart(ownHeld, own, total - ownHeld, cases - own, errors)) continue;
      const weight = Math.abs(Math.asin(Math.sqrt(share)) - Math.asin(Math.sqrt(beside))) * 2 * Math.sqrt(own * (cases - own) / cases);
      if (!best || weight > best.weight) best = { window: { unit, from, length }, weight, cases: [own, cases - own], held: [ownHeld, total - ownHeld] };
    }
  }
  return best;
}

/** The hours the log itself is worked in, where it tells them. */
function* ownHours(table: FlatCases, clock: LogClock): Slices<{ measure: SpanMeasure; dayHours: number } | null> {
  const { hours, daysOff } = yield* workCalendarSlices(table, clock), parsed = hours === null ? null : parseBusinessHours(hours);
  return !parsed || "error" in parsed || !parsed.slots.length ? null : { measure: workingSeconds(parsed.slots, (time) => clockOffset(clock, time), daysOff), dayHours: scheduleDayHours(parsed.slots) };
}

/** The windows looked at for one question. */
const windowsOf = (unit: WeekWindow["unit"]) => unit === "hour" ? 24 * (HOURS[1] - HOURS[0] + 1) : 7 * DAYS[1];

/** Five points or more, and a quarter more or fewer of those that do it, or do not. */
const wide = (a: number, b: number) => { const gap = Math.abs(a - b); return gap >= 0.05 && gap >= 0.25 * Math.min(a, b, 1 - a, 1 - b); };

/** The middle one of the values, which are put in another order. */
const median = (values: Float64Array) => values.length ? placed(values, Math.max(0, Math.ceil(0.5 * values.length) - 1)) : NaN;
const mean = (values: Float64Array) => values.reduce((sum, value) => sum + value, 0) / values.length;

const weekTimesOf = sharedSlices<WeekFinding[]>();
/** `working`: `measure` counts working hours only. Round NA: found once a log for Timing and the report (nobody may change it). Round NH: `wanted`: by a helper thread of the log, where it has one. */
export const weekTimeSlices = ({ table, running }: Pick<LogCases, "table" | "running">, clock: LogClock, measure: SpanMeasure, working = false, wanted?: HelpWanted): Slices<WeekFinding[]> =>
  weekTimesOf(table, [running, clock, measure, working], () => { const own = () => findWeekTimes(table, running, clock, measure, working); return wanted ? helped("week", wanted, own, clock) : own(); });

function* findWeekTimes(table: FlatCases, running: LogCases["running"], clock: LogClock, measure: SpanMeasure, working: boolean): Slices<WeekFinding[]> {
  const units = weekUnits(table, clock), { names, offsets, steps, ends, starts, columns, people } = table, size = table.ids.length, width = names.length;
  if (!units.length || size < 4 * FEWEST) return [];
  const moment = (at: number) => starts && starts[at] <= ends[at] ? starts[at] : ends[at];
  // When everything was done, and what each step was done at.
  const hour = new Uint8Array(steps.length), day = new Uint8Array(steps.length), busy = { hour: Array.from({ length: width + 1 }, () => new Float64Array(24)), day: Array.from({ length: width + 1 }, () => new Float64Array(7)) };
  const since = starts && { hour: new Uint8Array(steps.length), day: new Uint8Array(steps.length) };
  yield* inChunks(size, (from, to) => { for (let at = offsets[from]; at < offsets[to]; at++) {
    if (Number.isNaN(ends[at])) continue;
    [hour[at], day[at]] = hourAndDay(clock, ends[at]);
    if (since) [since.hour[at], since.day[at]] = hourAndDay(clock, moment(at));
    for (const step of [steps[at], width]) { busy.hour[step][hour[at]]++; busy.day[step][day[at]]++; }
  } });
  const placeOf = { hour, day }, pauses = (unit: WeekWindow["unit"], step: number) => !working && quietest(busy[unit][step], unit === "hour" ? 6 : 2) < PAUSE;

  // Each case's start and its duration, and the waits between steps that follow each other, or that wait for each other while others go on.
  // `at`: the step waited from, or done; `done`: the one waited for. Round NK: each time is noted once, and only those of the longest waits are gathered.
  interface Spent { from: number; step: number; who: number; count: number; all: number }
  interface Times { from: number; at: Int32Array; done: Int32Array; cases: Int32Array; seconds: Float64Array }
  const began = new Int32Array(size).fill(-1), start = { hour: new Uint8Array(size), day: new Uint8Array(size) }, over: number[] = [];
  const noted = { at: placeList(), done: placeList(), cases: placeList(), seconds: numberList() };
  // Waits and how long each step took (`from`: -1), with each who did it (`who`; -1: with everybody).
  const spent = new Map<number, Spent>(), everybody = (people?.names.length ?? 0) + 1, keyOf = (from: number, step: number, who: number) => ((from + 1) * width + step) * everybody + who + 1;
  const add = (from: number, step: number, who: number, seconds: number) => {
    const key = keyOf(from, step, who), times = spent.get(key);
    if (times) { times.count++; times.all += seconds; } else spent.set(key, { from, step, who, count: 1, all: seconds });
  };
  const doer = (at: number) => people ? people.of[at] : -1;
  const pairs = yield* stepPairSlices(table), paired = new Set(pairs.map(({ to }) => to)), spans = pairs.length ? pairTimes(table, pairs, measure) : null;
  yield* inChunks(size, (from, to) => { for (let index = from; index < to; index++) {
    const first = offsets[index], last = offsets[index + 1] - 1;
    if (last < first || Number.isNaN(ends[first])) continue;
    began[index] = first;
    [start.hour[index], start.day[index]] = hourAndDay(clock, moment(first));
    if (running[index] !== RUNNING) over.push(index);
    const told = (since: number, step: number, at: number, done: number, seconds: number) => {
      noted.at.push(at); noted.done.push(done); noted.cases.push(index); noted.seconds.push(seconds);
      add(since, step, -1, seconds);
      if (doer(done) >= 0) add(since, step, doer(done), seconds);
    };
    if (starts) for (let at = first; at <= last; at++) if (starts[at] < ends[at]) told(-1, steps[at], at, at, measure(starts[at], ends[at]));
    for (let at = first + 1; at <= last; at++) {
      const until = moment(at);
      if (until >= ends[at - 1] && steps[at] !== steps[at - 1] && !paired.has(steps[at])) told(steps[at - 1], steps[at], at - 1, at, measure(ends[at - 1], until));
    }
    spans?.(index, (pair, seconds, at, done) => told(pairs[pair].from, pairs[pair].to, at, done, seconds));
  } });
  const often = [...spent.values()].filter(({ count }) => count >= 4 * FEWEST).sort((a, b) => b.all - a.all);
  // The longest of each: waits and work, with everybody and with one.
  const longest = [false, true].flatMap((work) => [false, true].flatMap((one) => often.filter(({ from, who }) => from < 0 === work && who >= 0 === one).slice(0, MOST_WAITS)));
  const timesOf = yield* gathered(longest);
  const through = new Float64Array(width), last = new Float64Array(width), seen = new Int32Array(width);
  for (const index of over) { for (let at = offsets[index]; at < offsets[index + 1]; at++) if (seen[steps[at]] !== index + 1) { seen[steps[at]] = index + 1; through[steps[at]]++; } last[steps[offsets[index + 1] - 1]]++; }
  const asked = names.map((_, step) => step).filter((step) => through[step] >= FEWEST && over.length - through[step] >= FEWEST).sort((a, b) => through[b] - through[a]).slice(0, MOST_STEPS);
  const errors = errorsAmong((longest.length + asked.length + 1) * units.reduce((sum, unit) => sum + windowsOf(unit), 0));
  yield;

  const office = !working && units.includes("day") && names.some((_, step) => pauses("day", step)) ? yield* ownHours(table, clock) : null;
  /** How long each of them took in those hours. */
  const officeTimes = ({ from, at, done }: Times): Float64Array | null => { if (!office) return null; return numbersOf(Float64Array, at, (place, index) => from < 0 ? office.measure(starts![place], ends[place]) : moment(done[index]) > ends[place] ? office.measure(ends[place], moment(done[index])) : 0); };
  interface Candidate { best: Best; weight: number; asked: Asked; seconds?: Float64Array; /** In the log's working hours. */ office?: boolean; what: { kind: "wait"; from: number; to: number; who: number } | { kind: "work"; step: number; who: number } | { kind: "case" } | { kind: "step"; step: number }; }
  const found: Candidate[] = [];
  /** Times are held against each other by how many are over the middle of all: a few cases of a month each move no typical time. */
  const timed = (cases: Int32Array, at: (unit: WeekWindow["unit"], place: number) => number, calendar: Float64Array, inOffice: () => Float64Array | null, until: number, what: Candidate["what"]) => {
    let counted: Float64Array | null | undefined;
    for (const unit of units) {
      const paused = pauses(unit, until);
      // By the day alone: what comes late in the day is done some time the next morning, which no working hours tell.
      for (const seconds of paused && unit === "day" ? [calendar, counted ??= inOffice()] : [calendar]) {
        if (!seconds) continue;
        // Round LM-C142: work of minutes is over before a pause; only what often lasts over the night is longer for that.
        // Round LM-C144: so are waits of minutes. What is left over in the evening is a few of all, but most of those then.
        const byHours = seconds !== calendar, overNight = (counts: (place: number) => boolean, of: number) => paused && !byHours && seconds.reduce((sum, value, place) => sum + Number(value >= OVER_NIGHT && counts(place)), 0) >= PAUSE * of;
        if (overNight(() => true, seconds.length)) continue;
        const middle = median(seconds.slice()), does = numbersOf(Uint8Array, seconds, (value) => Number(value > middle));
        const one: Asked = { places: numbersOf(Uint8Array, cases, (_, place) => at(unit, place)), does, cases }, best = bestWindow(one, unit, true, errors);
        if (best && overNight((place) => inside(best.window, one.places[place]), best.cases[0])) continue;
        if (best) {
          const [own, others] = [true, false].map((side) => median(seconds.filter((_, place) => inside(best.window, one.places[place]) === side)));
          if (own >= LONGER * others && own - others >= (byHours ? HALF_A_DAY * office!.dayHours * 3600 : 60)) found.push({ best, weight: best.weight, asked: one, seconds, office: byHours, what });
        }
        break;
      }
    }
  };
  for (const times of longest) {
    const { from, step, who } = times, own = timesOf.get(keyOf(from, step, who))!;
    timed(own.cases, (unit, place) => (from < 0 ? since! : placeOf)[unit][own.at[place]], own.seconds, () => officeTimes(own), step, from < 0 ? { kind: "work", step, who } : { kind: "wait", from, to: step, who });
    yield;
  }
  if (over.length >= 2 * FEWEST) {
    const cases = Int32Array.from(over);
    const lasted = (by: SpanMeasure) => numbersOf(Float64Array, cases, (index) => { const until = ends[offsets[index + 1] - 1], from = moment(began[index]); return until >= from ? by(from, until) : 0; });
    timed(cases, (unit, place) => start[unit][cases[place]], lasted(measure), () => office && lasted(office.measure), width, { kind: "case" });
    yield;
    for (const step of asked) {
      const does = new Uint8Array(cases.length);
      for (let place = 0; place < cases.length; place++) for (let at = offsets[cases[place]]; at < offsets[cases[place] + 1]; at++) if (steps[at] === step) { does[place] = 1; break; }
      for (const unit of units) {
        const one: Asked = { places: numbersOf(Uint8Array, cases, (index) => start[unit][index]), does, cases }, best = bestWindow(one, unit, false, errors);
        if (!best || !wide(best.held[0] / best.cases[0], best.held[1] / best.cases[1])) continue;
        // What cases end with, and what they do more often, is told first.
        found.push({ best, asked: one, what: { kind: "step", step }, weight: best.weight * (last[step] >= 0.02 * over.length ? 1.5 : 1) * (best.held[0] * best.cases[1] > best.held[1] * best.cases[0] ? 1.5 : 1) });
      }
      yield;
    }
  }
  // Where a step (or the wait for it) takes longer then with one of those who do it, and hardly with the others, it is told of that one; else of everybody.
  const others = new Map<Candidate, readonly [number, number]>(), alone = new Set<string>(), sameTimes = (from: number, step: number, unit: string) => `${from} ${step} ${unit}`;
  for (const item of found) {
    const { what, best: { window } } = item;
    if (what.kind !== "work" && what.kind !== "wait" || what.who < 0) continue;
    const [from, step] = what.kind === "work" ? [-1, what.step] : [what.from, what.to], all = timesOf.get(keyOf(from, step, -1))!, places = (from < 0 ? since! : placeOf)[window.unit];
    // The others' times: everybody's, without the ones that are this one's.
    const sides = [numberList(), numberList()], ours = [numberList(), numberList()], lasted = item.office ? officeTimes(all)! : all.seconds;
    for (let place = 0; place < lasted.length; place++) (doer(all.done[place]) === what.who ? ours : sides)[inside(window, places[all.at[place]]) ? 0 : 1].push(lasted[place]);
    const [longer, rest] = [ours, sides].map((both) => both.map((side) => side.length ? median(side.all()) : NaN) as [number, number]);
    if (!(rest[0] - rest[1] <= LESS * (longer[0] - longer[1]))) continue;
    others.set(item, rest);
    if (rest[0] - rest[1] <= ALONE * (longer[0] - longer[1])) alone.add(sameTimes(from, step, window.unit));
    yield;
  }
  const apart = found.filter((item) => {
    const { what, best: { window: { unit } } } = item;
    return what.kind !== "work" && what.kind !== "wait" || (what.who >= 0 ? others.has(item) : !alone.has(what.kind === "work" ? sameTimes(-1, what.step, unit) : sameTimes(what.from, what.to, unit)));
  });
  found.splice(0, found.length, ...apart);
  found.sort((a, b) => b.weight - a.weight);
  const kinds = found.length ? kindsOfCases() : [], told: Candidate[] = [];
  for (const item of found) {
    if (told.length === TOLD) break;
    if (told.some((other) => saysTheSame(other, item)) || !kinds.every(({ count, of }) => stands(item, count, of))) continue;
    told.push(item);
    yield;
  }
  // Where a wait told accounts for most of it, that cases take longer then is no second finding.
  const gapOf = ({ seconds, asked: { places }, best: { window } }: Candidate) => mean(seconds!.filter((_, place) => inside(window, places[place]))) - mean(seconds!.filter((_, place) => !inside(window, places[place])));
  const kept = told.filter((item) => item.what.kind !== "case" || !told.some((other) => (other.what.kind === "wait" || other.what.kind === "work") && overlap(other.best.window, item.best.window) >= 0.5 && gapOf(other) * other.asked.cases.length / item.asked.cases.length >= 0.5 * gapOf(item)));
  return kept.map((item): WeekFinding => {
    const { best: { window, cases, held }, asked: { places, cases: of }, seconds, what } = item, rest = others.get(item);
    const own = (_: number, place: number) => inside(window, places[place]), base = { window, cases, ids: Int32Array.from(new Set(of.filter(own))), ...(item.office ? { dayHours: office!.dayHours } : {}) };
    if (what.kind === "step") { const twin = firstTwin(table, what.step); return { ...base, ...what, held, ...(twin === undefined ? {} : { twin }) }; }
    const sides = [seconds!.filter(own), seconds!.filter((_, place) => !inside(window, places[place]))];
    const told = what.kind === "work" ? { kind: what.kind, step: what.step } : what.kind === "wait" ? { kind: what.kind, from: what.from, to: what.to } : what;
    const by = rest && what.kind !== "case" ? { by: { name: people!.spelled?.[what.who] ?? people!.names[what.who], others: rest } } : {};
    return { ...base, ...told, ...by, median: [median(sides[0]), median(sides[1])], mean: [mean(sides[0]), mean(sides[1])] };
  });

  /** The times of these, and of everybody where they are one's. */
  function* gathered(wanted: readonly Spent[]): Slices<Map<number, Times>> {
    const found = new Map<number, Times & { filled: number }>(), at = noted.at.all(), done = noted.done.all(), cases = noted.cases.all(), seconds = noted.seconds.all();
    for (const { from, step, who } of wanted) for (const one of [who, -1]) {
      const key = keyOf(from, step, one), count = spent.get(key)!.count;
      if (!found.has(key)) found.set(key, { from, at: new Int32Array(count), done: new Int32Array(count), cases: new Int32Array(count), seconds: new Float64Array(count), filled: 0 });
    }
    const into = (key: number, place: number) => {
      const times = found.get(key);
      if (!times) return;
      const to = times.filled++;
      times.at[to] = at[place]; times.done[to] = done[place]; times.cases[to] = cases[place]; times.seconds[to] = seconds[place];
    };
    yield* inChunks(at.length, (lower, upper) => { for (let place = lower; place < upper; place++) {
      const until = done[place], from = at[place] === until ? -1 : steps[at[place]], who = doer(until);
      into(keyOf(from, steps[until], -1), place);
      if (who >= 0) into(keyOf(from, steps[until], who), place);
    } });
    return found;
  }

  /** What tells the cases apart: their columns, and the months they started in. */
  function kindsOfCases(): { count: number; of: ArrayLike<number> }[] {
    const months = startPeriods(numbersOf(Float64Array, began, (at) => at < 0 ? NaN : ends[at]));
    return [{ count: months.reduce((most, month) => Math.max(most, month), 0) + 2, of: months.map((month) => month + 1) },
      ...[...columns?.values() ?? []].filter(({ values, label }) => values.length > 1 && !saysOutcome(label)).map(({ values, of }) => ({ count: values.length + 1, of: of.map((value) => value === NO_VALUE ? 0 : value + 1) }))];
  }

  /** Whether the cases inside still differ from the others of their own kind: orders that come at night are the web shop's. */
  function stands({ best: { window, cases, held }, asked: { places, does, cases: of } }: Candidate, count: number, kind: ArrayLike<number>): boolean {
    const all = new Float64Array(2 * count), did = new Float64Array(2 * count), gap = held[0] / cases[0] - held[1] / cases[1];
    for (let place = 0; place < of.length; place++) { const at = 2 * kind[of[place]] + Number(inside(window, places[place])); all[at]++; did[at] += does[place]; }
    let compared = 0, more = 0, beyond = 0, spread = 0;
    for (let at = 0; at < count; at++) {
      const others = all[2 * at], own = all[2 * at + 1], both = others + own, doing = did[2 * at] + did[2 * at + 1];
      if (others < 5) continue;
      compared += own; more += did[2 * at + 1] - own * did[2 * at] / others;
      beyond += did[2 * at + 1] - own * doing / both; spread += own * others * doing * (both - doing) / (both * both * (both - 1));
    }
    return compared >= BESIDE * cases[0] && more / compared * Math.sign(gap) >= LEFT * Math.abs(gap) && beyond * Math.sign(gap) >= SURE * Math.sqrt(spread);
  }

  /** Whether the same wait, or a step the same cases go through (or just the others), is told already for much the same time. */
  function saysTheSame(a: Candidate, b: Candidate): boolean {
    if (a.what.kind !== b.what.kind || a.best.window.unit !== b.best.window.unit) return false;
    const oneOfThem = (one: number, other: number) => one === other || one < 0 || other < 0;
    if (a.what.kind === "wait" && b.what.kind === "wait") return a.what.from === b.what.from && a.what.to === b.what.to && oneOfThem(a.what.who, b.what.who);
    if (a.what.kind === "work" && b.what.kind === "work") return a.what.step === b.what.step && oneOfThem(a.what.who, b.what.who);
    if (a.what.kind === "case") return true;
    let both = 0, one = 0, other = 0;
    const size = a.asked.does.length;
    for (let at = 0; at < size; at++) { both += a.asked.does[at] & b.asked.does[at]; one += a.asked.does[at]; other += b.asked.does[at]; }
    if (Math.abs((size * both - one * other) / Math.sqrt(one * (size - one) * other * (size - other))) >= ALIKE) return true;
    // More leave in the evening, and so fewer are discharged then: of those that stay as many are as ever.
    const all = [0, 0], did = [0, 0], { best: { window, cases, held }, asked: { places, does } } = b;
    for (let at = 0; at < size; at++) if (!a.asked.does[at]) { const side = inside(window, places[at]) ? 0 : 1; all[side]++; did[side] += does[at]; }
    const gap = held[0] / cases[0] - held[1] / cases[1];
    return Math.min(...all) < FEWEST || (did[0] / all[0] - did[1] / all[1]) * Math.sign(gap) < LEFT * Math.abs(gap);
  }
}

/** The hours (days) two windows share, as a part of those in either. */
function overlap(a: WeekWindow, b: WeekWindow): number {
  if (a.unit !== b.unit) return 0;
  let both = 0, either = 0;
  for (let at = 0; at < (a.unit === "hour" ? 24 : 7); at++) { const [x, y] = [inside(a, at), inside(b, at)]; both += Number(x && y); either += Number(x || y); }
  return both / either;
}

const clockHour = (hour: number) => `${hour % 24}:00`;
/** "between 17:00 and 23:00", "on a Friday", "from Friday to Sunday", "at the weekend". */
export function windowWords({ unit, from, length }: WeekWindow): string {
  if (unit === "hour") return `between ${clockHour(from)} and ${clockHour(from + length)}`;
  if (length === 1) return `on a ${WEEKDAYS[from]}`;
  return from === 5 && length === 2 ? "at the weekend" : length === 2 ? `on a ${WEEKDAYS[from]} or ${WEEKDAYS[(from + 1) % 7]}` : `from ${WEEKDAYS[from]} to ${WEEKDAYS[(from + length - 1) % 7]}`;
}

/** The finding as a sentence. */
export function weekSentence(item: WeekFinding, names: readonly string[], shown: (seconds: number) => string): ComparisonText[] {
  const { dayHours } = item, duration = dayHours === undefined ? shown : (seconds: number) => workingDuration(seconds, dayHours);
  const when = windowWords(item.window), rest = item.window.unit === "hour" ? "at other times" : "on other days";
  if (item.kind === "wait" || item.kind === "work") {
    const { by, median: [long, short] } = item, [others, usual] = by?.others.map(duration) ?? [];
    const beside = !by || Number.isNaN(by.others[0]) ? "" : `; with the others ${others === usual ? `${others} either way` : Math.abs(by.others[0] - by.others[1]) < 0.1 * by.others[1] ? `about ${usual} either way` : `${others} and ${usual}`}`;
    if (item.kind === "wait") return [`From “${names[item.from]}” to “${names[item.to]}” it typically takes `, { b: duration(long) }, ...(by ? [" with ", { b: by.name }] : []), ` where “${names[item.from]}” is `, { b: when }, `, ${duration(short)} ${rest}${beside}.`];
    return [`“${names[item.step]}” typically takes `, { b: duration(long) }, ...(by ? [" with ", { b: by.name }] : []), " ", { b: when }, `, ${duration(short)} ${rest}${beside}.`];
  }
  if (item.kind === "case") return ["Cases that start ", { b: when }, " typically take ", { b: duration(item.median[0]) }, `, the others ${duration(item.median[1])}.`];
  return [{ b: shareOfCases(item.held[0], item.cases[0], true) }, " of the cases that start ", { b: when }, ` go through ${twinWords(names, item.step, item.twin)}, ${shareOfCases(item.held[1], item.cases[1])} of the others.`];
}

/** The cases inside, as a filter names them. */
export const weekCasesWords = (item: WeekFinding, names: readonly string[]): string =>
  item.kind === "wait" ? `cases with “${names[item.from]}” ${windowWords(item.window)}, then “${names[item.to]}”${item.by ? ` by ${item.by.name}` : ""}` : item.kind === "work" ? `cases with “${names[item.step]}” ${item.by ? `by ${item.by.name} ` : ""}${windowWords(item.window)}` : `cases that start ${windowWords(item.window)}`;

/** How often cases start (`step` null), or a step is done, in each hour of each day of the week: 7 rows of 24. */
export function* weekCountSlices({ offsets, steps, ends, starts }: Pick<FlatCases, "offsets" | "steps" | "ends" | "starts">, clock: LogClock, step: number | null): Slices<number[][]> {
  const counts = Array.from({ length: 7 }, () => new Array<number>(24).fill(0));
  const add = (time: number) => { if (!Number.isNaN(time)) { const [hour, day] = hourAndDay(clock, time); counts[day][hour]++; } };
  yield* inChunks(offsets.length - 1, (from, to) => {
    if (step !== null) { for (let at = offsets[from]; at < offsets[to]; at++) if (steps[at] === step) add(ends[at]); }
    else for (let index = from; index < to; index++) { const at = offsets[index]; if (at < offsets[index + 1]) add(starts && starts[at] <= ends[at] ? starts[at] : ends[at]); }
  });
  return counts;
}

/** Times in an hour of the week from which on a typical one is told. */
export const FEW_TIMES = 5;
/**
 * Round LM-C132: how long the cases that start in each hour of the week take (`step` null; those still running left out), or how
 * long it takes from a step done then to the next one: the typical times, null where there are fewer than `FEW_TIMES`, and how many.
 */
export function* weekLengthSlices({ table: { offsets, steps, ends, starts }, running }: { table: Pick<FlatCases, "offsets" | "steps" | "ends" | "starts">; running: LogCases["running"] }, clock: LogClock, step: number | null, measure: SpanMeasure): Slices<{ typical: (number | null)[][]; times: number[][] }> {
  const held = Array.from({ length: 7 }, () => Array.from({ length: 24 }, (): number[] => [])), moment = (at: number) => starts && starts[at] <= ends[at] ? starts[at] : ends[at];
  const add = (from: number, to: number) => { if (to >= from) { const [hour, day] = hourAndDay(clock, from); held[day][hour].push(measure(from, to)); } };
  yield* inChunks(offsets.length - 1, (from, to) => { for (let index = from; index < to; index++) {
    const first = offsets[index], last = offsets[index + 1] - 1;
    if (last < first) continue;
    if (step === null) { if (running[index] !== RUNNING) add(moment(first), ends[last]); continue; }
    for (let at = first; at < last; at++) if (steps[at] === step && steps[at + 1] !== step) add(ends[at], moment(at + 1));
  } });
  return { typical: held.map((hours) => hours.map((found) => found.length >= FEW_TIMES ? median(Float64Array.from(found)) : null)), times: held.map((hours) => hours.map((found) => found.length)) };
}

/** Round LM-C134: the times the palest and the darkest hour of the week stand for, of all in order: the few longest share the darkest. Hours that hardly differ stay pale. */
export function weekShades(values: readonly number[]): [low: number, top: number] {
  const top = values[Math.floor((values.length - 1) * 0.95)], low = values[Math.floor((values.length - 1) * 0.05)];
  return [Math.min(low, 0.8 * top), top];
}

/** The counts of the week as a sheet: when cases start, then each step, the most common first. */
export function* weekCountTableSlices(table: Pick<FlatCases, "names" | "offsets" | "steps" | "ends" | "starts">, clock: LogClock): Slices<SheetTable> {
  const often = new Float64Array(table.names.length), rows: SheetCell[][] = [];
  for (const step of table.steps) often[step]++;
  const listed = table.names.map((_, step) => step).filter((step) => often[step]).sort((a, b) => often[b] - often[a]).slice(0, MOST_WAITS);
  for (const step of [null, ...listed]) (yield* weekCountSlices(table, clock, step)).forEach((hours, day) => rows.push([step === null ? "Cases start" : table.names[step], WEEKDAYS[day], ...hours]));
  return { name: "When in the week", columns: [{ header: "What" }, { header: "Weekday" }, ...Array.from({ length: 24 }, (_, hour) => ({ header: `${hour}:00`, kind: "count" as const }))], rows };
}

export function weekTable(items: readonly WeekFinding[], names: readonly string[], duration: (seconds: number) => string, working = false): SheetTable {
  const unit = working ? "working hours" : "hours", counted = items.some(({ dayHours }) => dayHours !== undefined);
  return {
    name: "Hours and weekdays",
    columns: [{ header: "Finding" }, { header: "When" }, { header: "Cases or waits then", kind: "count" }, { header: "At other times", kind: "count" }, { header: `Typical time then (${unit})`, kind: "hours" }, { header: `Typical time else (${unit})`, kind: "hours" }, { header: "Share then", kind: "percent" }, { header: "Share else", kind: "percent" }, ...(counted ? [{ header: "Counted in" }] : [])],
    rows: items.map((item) => [weekSentence(item, names, duration).map((run) => typeof run === "string" ? run : run.b).join(""), windowWords(item.window), ...item.cases, ...(item.kind === "step" ? [null, null, item.held[0] / item.cases[0], item.held[1] / item.cases[1]] : [hoursCell(item.median[0]), hoursCell(item.median[1]), null, null]), ...(counted ? [item.kind === "step" ? "" : item.dayHours === undefined ? unit : "working hours"] : [])]),
  };
}

/** Round LM-C129: whether the hours of a week differ by no more than chance: "Most often on Mondays from 21:00 to 22:00: under 1%" was said of a web shop's returns. */
export function evenWeek(counts: readonly (readonly number[])[]): boolean {
  const all = counts.flat(), mean = all.reduce((sum, times) => sum + times, 0) / Math.max(1, all.length);
  // The squared distances from the mean add up to the number of hours, give or take four times their own spread.
  return mean > 0 && all.reduce((sum, times) => sum + (times - mean) ** 2, 0) / mean <= all.length + 4 * Math.sqrt(2 * all.length);
}
