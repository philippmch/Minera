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
import type { SpanMeasure } from "./attribute-breakdown";
import { NO_VALUE, saysOutcome } from "./case-columns";
import { RUNNING } from "./case-target";
import { errorsAmong } from "./chance";
import { sharesApart, type ComparisonText } from "./compare";
import type { FlatCases } from "./flat-cases";
import { clockOffset, type LogClock } from "./log-clock";
import { isMadeUp } from "./made-up-day";
import type { LogCases } from "./over-time";
import { startPeriods } from "./same-months";
import { shareOfCases } from "./share-words";
import { hours as hoursCell, type SheetCell, type SheetTable } from "./sheet-export";
import { inChunks, sharedSlices, type Slices } from "./slices";
import { firstTwin, twinWords } from "./step-twins";
import { quantile } from "./timing-overview";

export const WEEKDAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];

/** Hours of the day (0 to 23) or days of the week (0: Monday), `length` of them from `from` on, past the end from the first again. */
export interface WeekWindow { unit: "hour" | "day"; from: number; length: number; }

/** A wait (`from`, `to`), how long a step (`work`) or cases take (`case`), or a step cases go through: inside the window and outside of it. */
export type WeekFinding = { window: WeekWindow; /** Cases, or times waited, inside and outside. */ cases: readonly [number, number]; /** The cases inside, by their places in the log. */ ids: Int32Array } & (
  | { kind: "wait"; from: number; to: number; median: readonly [number, number]; mean: readonly [number, number] }
  | { kind: "work"; step: number; /** Whom it takes longer with then, and what it typically takes the others at that time and else; without: everybody. */ by?: { name: string; others: readonly [number, number] }; median: readonly [number, number]; mean: readonly [number, number] }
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
/** Work this long (seconds) may lie over a pause. */
const OVER_NIGHT = 6 * 3600;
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

/** The windows looked at for one question. */
const windowsOf = (unit: WeekWindow["unit"]) => unit === "hour" ? 24 * (HOURS[1] - HOURS[0] + 1) : 7 * DAYS[1];

/** Five points or more, and a quarter more or fewer of those that do it, or do not. */
const wide = (a: number, b: number) => { const gap = Math.abs(a - b); return gap >= 0.05 && gap >= 0.25 * Math.min(a, b, 1 - a, 1 - b); };

const median = (values: Float64Array) => quantile(values.sort(), 0.5);
const mean = (values: Float64Array) => values.reduce((sum, value) => sum + value, 0) / values.length;

const weekTimesOf = sharedSlices<WeekFinding[]>();
/** `working`: `measure` counts working hours only. Round NA: found once a log for Timing and the report (nobody may change it). */
export const weekTimeSlices = ({ table, running }: Pick<LogCases, "table" | "running">, clock: LogClock, measure: SpanMeasure, working = false): Slices<WeekFinding[]> =>
  weekTimesOf(table, [running, clock, measure, working], () => findWeekTimes(table, running, clock, measure, working));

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

  // Each case's start and its duration, and the waits between steps that follow each other.
  const began = new Int32Array(size).fill(-1), start = { hour: new Uint8Array(size), day: new Uint8Array(size) }, over: number[] = [], waits = new Map<number, { from: number; to: number; at: number[]; cases: number[]; seconds: number[]; all: number }>();
  // How long each step took, and with each who did it (`who`; -1: with everybody).
  const works = new Map<number, { step: number; who: number; at: number[]; cases: number[]; seconds: number[]; all: number }>();
  const worked = (step: number, who: number, at: number, index: number, seconds: number) => {
    const key = step * ((people?.names.length ?? 0) + 1) + who + 1;
    let work = works.get(key);
    if (!work) works.set(key, work = { step, who, at: [], cases: [], seconds: [], all: 0 });
    work.at.push(at); work.cases.push(index); work.seconds.push(seconds); work.all += seconds;
  };
  yield* inChunks(size, (from, to) => { for (let index = from; index < to; index++) {
    const first = offsets[index], last = offsets[index + 1] - 1;
    if (last < first || Number.isNaN(ends[first])) continue;
    began[index] = first;
    [start.hour[index], start.day[index]] = hourAndDay(clock, moment(first));
    if (running[index] !== RUNNING) over.push(index);
    if (starts) for (let at = first; at <= last; at++) if (starts[at] < ends[at]) {
      const seconds = measure(starts[at], ends[at]);
      worked(steps[at], -1, at, index, seconds);
      if (people && people.of[at] >= 0) worked(steps[at], people.of[at], at, index, seconds);
    }
    for (let at = first + 1; at <= last; at++) {
      const until = moment(at);
      if (!(until >= ends[at - 1]) || steps[at] === steps[at - 1]) continue;
      const key = steps[at - 1] * width + steps[at], seconds = measure(ends[at - 1], until);
      let wait = waits.get(key);
      if (!wait) waits.set(key, wait = { from: steps[at - 1], to: steps[at], at: [], cases: [], seconds: [], all: 0 });
      wait.at.push(at - 1); wait.cases.push(index); wait.seconds.push(seconds); wait.all += seconds;
    }
  } });
  const longest = [...waits.values()].filter(({ at }) => at.length >= 4 * FEWEST).sort((a, b) => b.all - a.all).slice(0, MOST_WAITS);
  const busiest = [...works.values()].filter(({ at }) => at.length >= 4 * FEWEST).sort((a, b) => b.all - a.all), lasting = [...busiest.filter(({ who }) => who < 0).slice(0, MOST_WAITS), ...busiest.filter(({ who }) => who >= 0).slice(0, MOST_WAITS)];
  const through = new Float64Array(width), last = new Float64Array(width), seen = new Int32Array(width);
  for (const index of over) { for (let at = offsets[index]; at < offsets[index + 1]; at++) if (seen[steps[at]] !== index + 1) { seen[steps[at]] = index + 1; through[steps[at]]++; } last[steps[offsets[index + 1] - 1]]++; }
  const asked = names.map((_, step) => step).filter((step) => through[step] >= FEWEST && over.length - through[step] >= FEWEST).sort((a, b) => through[b] - through[a]).slice(0, MOST_STEPS);
  const errors = errorsAmong((longest.length + lasting.length + asked.length + 1) * units.reduce((sum, unit) => sum + windowsOf(unit), 0));
  yield;

  interface Candidate { best: Best; weight: number; asked: Asked; seconds?: Float64Array; what: { kind: "wait"; from: number; to: number } | { kind: "work"; step: number; who: number } | { kind: "case" } | { kind: "step"; step: number }; }
  const found: Candidate[] = [];
  /** Times are held against each other by how many are over the middle of all: a few cases of a month each move no typical time. */
  const timed = (cases: Int32Array, at: (unit: WeekWindow["unit"], place: number) => number, seconds: Float64Array, until: number, what: Candidate["what"]) => {
    const middle = median(seconds.slice()), does = Uint8Array.from(seconds, (value) => Number(value > middle));
    for (const unit of units) {
      // Round LM-C142: work of minutes is over before a pause; only what often lasts over the night is longer for that.
      if (pauses(unit, until) && (what.kind !== "work" || seconds.reduce((sum, value) => sum + Number(value >= OVER_NIGHT), 0) >= PAUSE * seconds.length)) continue;
      const one: Asked = { places: Uint8Array.from(cases, (_, place) => at(unit, place)), does, cases }, best = bestWindow(one, unit, true, errors);
      if (!best) continue;
      const [own, others] = [true, false].map((side) => median(seconds.filter((_, place) => inside(best.window, one.places[place]) === side)));
      if (own >= LONGER * others && own - others >= 60) found.push({ best, weight: best.weight, asked: one, seconds, what });
    }
  };
  for (const { from, to, at, cases, seconds } of longest) { timed(Int32Array.from(cases), (unit, place) => placeOf[unit][at[place]], Float64Array.from(seconds), to, { kind: "wait", from, to }); yield; }
  for (const { step, who, at, cases, seconds } of lasting) { timed(Int32Array.from(cases), (unit, place) => since![unit][at[place]], Float64Array.from(seconds), step, { kind: "work", step, who }); yield; }
  if (over.length >= 2 * FEWEST) {
    const cases = Int32Array.from(over);
    timed(cases, (unit, place) => start[unit][cases[place]], Float64Array.from(cases, (index) => { const until = ends[offsets[index + 1] - 1], from = moment(began[index]); return until >= from ? measure(from, until) : 0; }), width, { kind: "case" });
    yield;
    for (const step of asked) {
      const does = new Uint8Array(cases.length);
      for (let place = 0; place < cases.length; place++) for (let at = offsets[cases[place]]; at < offsets[cases[place] + 1]; at++) if (steps[at] === step) { does[place] = 1; break; }
      for (const unit of units) {
        const one: Asked = { places: Uint8Array.from(cases, (index) => start[unit][index]), does, cases }, best = bestWindow(one, unit, false, errors);
        if (!best || !wide(best.held[0] / best.cases[0], best.held[1] / best.cases[1])) continue;
        // What cases end with, and what they do more often, is told first.
        found.push({ best, asked: one, what: { kind: "step", step }, weight: best.weight * (last[step] >= 0.02 * over.length ? 1.5 : 1) * (best.held[0] * best.cases[1] > best.held[1] * best.cases[0] ? 1.5 : 1) });
      }
      yield;
    }
  }
  // Where a step takes longer then with one of those who do it, and hardly with the others, it is told of that one; else of everybody.
  const typically = (step: number, window: WeekWindow, who: (person: number) => boolean) => {
    const work = works.get(step * ((people?.names.length ?? 0) + 1))!, sides: number[][] = [[], []];
    work.at.forEach((at, place) => { if (who(people!.of[at])) sides[inside(window, since![window.unit][at]) ? 0 : 1].push(work.seconds[place]); });
    return sides.map((side) => side.length ? median(Float64Array.from(side)) : NaN) as [number, number];
  };
  const others = new Map<Candidate, readonly [number, number]>(), alone = new Set<string>();
  for (const item of found) if (item.what.kind === "work" && item.what.who >= 0) {
    const { step, who } = item.what, own = typically(step, item.best.window, (person) => person === who), rest = typically(step, item.best.window, (person) => person !== who);
    if (!(rest[0] - rest[1] <= LESS * (own[0] - own[1]))) continue;
    others.set(item, rest);
    if (rest[0] - rest[1] <= ALONE * (own[0] - own[1])) alone.add(`${step} ${item.best.window.unit}`);
    yield;
  }
  const apart = found.filter((item) => item.what.kind !== "work" || (item.what.who < 0 ? !alone.has(`${item.what.step} ${item.best.window.unit}`) : others.has(item)));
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
    const own = (_: number, place: number) => inside(window, places[place]), base = { window, cases, ids: Int32Array.from(new Set(of.filter(own))) };
    if (what.kind === "step") { const twin = firstTwin(table, what.step); return { ...base, ...what, held, ...(twin === undefined ? {} : { twin }) }; }
    const sides = [seconds!.filter(own), seconds!.filter((_, place) => !inside(window, places[place]))];
    const told = what.kind === "work" ? { kind: what.kind, step: what.step, ...(rest ? { by: { name: people!.spelled?.[what.who] ?? people!.names[what.who], others: rest } } : {}) } : what;
    return { ...base, ...told, median: [median(sides[0]), median(sides[1])], mean: [mean(sides[0]), mean(sides[1])] };
  });

  /** What tells the cases apart: their columns, and the months they started in. */
  function kindsOfCases(): { count: number; of: ArrayLike<number> }[] {
    const months = startPeriods(Float64Array.from(began, (at) => at < 0 ? NaN : ends[at]));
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
    if (a.what.kind === "wait" && b.what.kind === "wait") return a.what.from === b.what.from && a.what.to === b.what.to;
    if (a.what.kind === "work" && b.what.kind === "work") return a.what.step === b.what.step && (a.what.who === b.what.who || a.what.who < 0 || b.what.who < 0);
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
export function weekSentence(item: WeekFinding, names: readonly string[], duration: (seconds: number) => string): ComparisonText[] {
  const when = windowWords(item.window), rest = item.window.unit === "hour" ? "at other times" : "on other days";
  if (item.kind === "wait") return [`From “${names[item.from]}” to “${names[item.to]}” it typically takes `, { b: duration(item.median[0]) }, ` where “${names[item.from]}” is `, { b: when }, `, ${duration(item.median[1])} ${rest}.`];
  if (item.kind === "work") {
    const { by, median: [long, short] } = item, [others, usual] = by?.others.map(duration) ?? [];
    return [`“${names[item.step]}” typically takes `, { b: duration(long) }, ...(by ? [" with ", { b: by.name }] : []), " ", { b: when }, `, ${duration(short)} ${rest}${!by || Number.isNaN(by.others[0]) ? "" : `; with the others ${others === usual ? `${others} either way` : Math.abs(by.others[0] - by.others[1]) < 0.1 * by.others[1] ? `about ${usual} either way` : `${others} and ${usual}`}`}.`];
  }
  if (item.kind === "case") return ["Cases that start ", { b: when }, " typically take ", { b: duration(item.median[0]) }, `, the others ${duration(item.median[1])}.`];
  return [{ b: shareOfCases(item.held[0], item.cases[0], true) }, " of the cases that start ", { b: when }, ` go through ${twinWords(names, item.step, item.twin)}, ${shareOfCases(item.held[1], item.cases[1])} of the others.`];
}

/** The cases inside, as a filter names them. */
export const weekCasesWords = (item: WeekFinding, names: readonly string[]): string =>
  item.kind === "wait" ? `cases with “${names[item.from]}” ${windowWords(item.window)}, then “${names[item.to]}”` : item.kind === "work" ? `cases with “${names[item.step]}” ${item.by ? `by ${item.by.name} ` : ""}${windowWords(item.window)}` : `cases that start ${windowWords(item.window)}`;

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
  const unit = working ? "working hours" : "hours";
  return {
    name: "Hours and weekdays",
    columns: [{ header: "Finding" }, { header: "When" }, { header: "Cases or waits then", kind: "count" }, { header: "At other times", kind: "count" }, { header: `Typical time then (${unit})`, kind: "hours" }, { header: `Typical time else (${unit})`, kind: "hours" }, { header: "Share then", kind: "percent" }, { header: "Share else", kind: "percent" }],
    rows: items.map((item) => [weekSentence(item, names, duration).map((run) => typeof run === "string" ? run : run.b).join(""), windowWords(item.window), ...item.cases, ...(item.kind === "step" ? [null, null, item.held[0] / item.cases[0], item.held[1] / item.cases[1]] : [hoursCell(item.median[0]), hoursCell(item.median[1]), null, null])]),
  };
}

/** Round LM-C129: whether the hours of a week differ by no more than chance: "Most often on Mondays from 21:00 to 22:00: under 1%" was said of a web shop's returns. */
export function evenWeek(counts: readonly (readonly number[])[]): boolean {
  const all = counts.flat(), mean = all.reduce((sum, times) => sum + times, 0) / Math.max(1, all.length);
  // The squared distances from the mean add up to the number of hours, give or take four times their own spread.
  return mean > 0 && all.reduce((sum, times) => sum + (times - mean) ** 2, 0) / mean <= all.length + 4 * Math.sqrt(2 * all.length);
}
