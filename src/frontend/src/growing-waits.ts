// Round LM-C158: steps that ever more cases wait for, as more come to them than get done.
//
// A building office surveys four sites a day, and since April five applications a day come to the survey: 9 waited for it
// then, 214 at the end of October. "What changed" said that the way there takes 40 days longer since May, as if somebody had
// become slower, and queue-waits.ts tells only of cases that pile up and are got through again, time after time. For each step
// the cases that wait for it are counted here over the log's time, with those that still do at its end, and the day is looked
// for from which on they only became more.
//
// Not every step that cases are missing from is behind: whoever has not paid by the end may never pay. So whoever does get
// to the step must have waited longer and longer for it, and of the cases that came to wait early on nearly all must be through.
import { beginTogether, caseSpanSlices, dayWords } from "./case-groups";
import type { SpanMeasure } from "./attribute-breakdown";
import type { ComparisonText } from "./compare";
import { helped, type HelpWanted } from "./finding-help";
import { clockDay, type LogClock } from "./log-clock";
import type { LogCases } from "./over-time";
import type { QueueCourse } from "./queue-waits";
import { onlyOpen } from "./still-open";
import { hours as hoursCell, type SheetTable } from "./sheet-export";
import { inChunks, sharedSlices, type Slices } from "./slices";
import { placed } from "./sorted";
import { workingDuration } from "./timing-overview";
import { ownHours, weekUnits } from "./week-times";
import { numberList, placeList } from "./number-list";

/** A step more cases come to than get done. */
export interface GrowingWait {
  step: number;
  /** Since when they only become more (ms), and whether that is since the log began. */
  since: number;
  always: boolean;
  /** Cases that waited then, and at the log's end. */
  waiting: readonly [then: number, end: number];
  /** How many came to wait and how many got done in a (working) day since. */
  came: number;
  done: number;
  /** What those done first and those done last had typically waited; counted in the log's own working hours, this many a day. */
  median: readonly [first: number, last: number];
  dayHours?: number;
  /** The hours of a day `came` and `done` are counted in. */
  day: number;
  /** The cases that wait at the end, by their places in the log. */
  ids: Int32Array;
  /** How many waited at any time. */
  course: QueueCourse;
}

/** Cases that must have come through a step for it to be looked at, and wait for it at the end; findings told. */
const FEWEST = 60, WAITING = 15, TOLD = 2;
/** Of the cases that came to a step early on, how many must have gone on to the one they wait for: elsewhere it is not known what they wait for. */
const GO_THERE = 0.7, EARLY = 1 / 3;
/** The parts of the log's time the waiting are counted in, and how many of them it must have gone on for. */
const PARTS = 120, LASTS = 0.15;
/** How many times as many must wait at the end as before, by how much the two sides must differ beyond chance (standard errors), and how well a line must describe it. */
const TIMES = 3, SURE = 3, LINE = 0.8;
/** How much of the growth must be in its second half: a log that begins with nobody waiting fills up first. */
const GOES_ON = 0.3;
/** How many times as long those done last must have waited, and how much of the time it took so many to come: else others are done long before those that wait. */
const LONGER = 1.5, IN_TURN = 0.4;

/**
 * How many of `times` are not after each of `ends`, which rise by `part` from `from` on. Round PH: counted by the part each
 * lies in. All times cases come to a step were put in order for it, and 6.8 million events held the page for 1.6 s.
 */
function* countedBy(times: Float64Array, ends: Float64Array, from: number, part: number): Slices<Float64Array> {
  const counts = new Float64Array(ends.length), last = ends.length - 1;
  yield* inPieces(times, (time) => {
    if (!(time <= ends[last])) return;
    let place = Math.min(last, Math.max(0, Math.floor((time - from) / part)));
    while (place > 0 && time <= ends[place - 1]) place--;
    while (time > ends[place]) place++;
    counts[place]++;
  });
  for (let place = 1; place <= last; place++) counts[place] += counts[place - 1];
  return counts;
}
/** `visit` for each of many numbers, so many before the page has its turn. */
function* inPieces(values: ArrayLike<number>, visit: (value: number, place: number) => void): Slices<void> {
  for (let from = 0; from < values.length; from += PIECE) {
    if (from) yield;
    for (let place = from, to = Math.min(values.length, from + PIECE); place < to; place++) visit(values[place], place);
  }
}
const PIECE = 50_000;
/** Two lists as one. */
const joinedLists = (lists: readonly Float64Array[]): Float64Array => { const all = new Float64Array(lists.reduce((sum, { length }) => sum + length, 0)); let at = 0; for (const list of lists) { all.set(list, at); at += list.length; } return all; };

const median = (values: Float64Array) => values.length ? placed(values, Math.max(0, Math.ceil(0.5 * values.length) - 1)) : NaN;

const growingOf = sharedSlices<GrowingWait[]>();
/** `dayHours`: `measure` counts working hours only, this many a day; null for the calendar. `wanted`: by a helper thread of the log, where it has one. */
export const growingWaitSlices = ({ table, end }: Pick<LogCases, "table" | "end">, clock: LogClock, measure: SpanMeasure, dayHours: number | null, wanted?: HelpWanted): Slices<GrowingWait[]> =>
  growingOf(table, [end, clock, measure, dayHours, onlyOpen()], () => { const own = () => findGrowing(table, end, clock, measure, dayHours); return wanted ? helped("growing", wanted, own, clock) : own(); });

function* findGrowing(table: LogCases["table"], end: number, clock: LogClock, measure: SpanMeasure, dayHours: number | null): Slices<GrowingWait[]> {
  const { names, ids, offsets, steps, ends, starts } = table, size = ids.length, width = names.length;
  // Round LM-C357: of an open list's early cases there are only those that waited long.
  if (size < FEWEST || onlyOpen()) return [];
  // Round LM-C227: times counted from each case's own start say nothing of who stood in front of whom.
  if (beginTogether(yield* caseSpanSlices(table, measure))) return [];
  const moment = (at: number) => starts && starts[at] <= ends[at] ? starts[at] : ends[at];
  // The first time a case comes to each step, and from where; where each case stops.
  const came = names.map(() => ({ since: numberList(), until: numberList(), from: placeList() })), stopped = names.map(() => ({ at: numberList(), index: placeList() })), left = names.map(() => ({ at: numberList(), to: placeList() })), seen = new Int32Array(width);
  yield* inChunks(size, (lower, upper) => { for (let index = lower; index < upper; index++) {
    for (let at = offsets[index]; at < offsets[index + 1]; at++) {
      const step = steps[at], again = seen[step] === index + 1;
      seen[step] = index + 1;
      if (at === offsets[index]) continue;
      const since = ends[at - 1], until = moment(at);
      left[steps[at - 1]].at.push(since); left[steps[at - 1]].to.push(step);
      if (!again && until >= since) { came[step].since.push(since); came[step].until.push(until); came[step].from.push(steps[at - 1]); }
    }
    const last = offsets[index + 1] - 1;
    if (last >= offsets[index] && ends[last] <= end) { stopped[steps[last]].at.push(ends[last]); stopped[steps[last]].index.push(index); }
  } });

  const found: GrowingWait[] = [];
  let office: { measure: SpanMeasure; dayHours: number } | null | undefined;
  /** The step the cases that stop at `from` wait for: where nearly all that came there early on went next. */
  const waitFor = new Int32Array(width).fill(-1);
  for (let from = 0; from < width; from++) {
    if (stopped[from].at.length < WAITING) continue;
    const at = left[from].at.all(), to = left[from].to.all(), rest = stopped[from].at.all(), all = joinedLists([at, rest]);
    yield;
    const early = placed(all, Math.floor(EARLY * (all.length - 1))), next = new Float64Array(width);
    let count = 0;
    yield* inPieces(at, (time, place) => { if (time <= early) { count++; next[to[place]]++; } });
    for (const time of rest) if (time <= early) count++;
    const most = next.indexOf(Math.max(...next));
    if (next[most] >= GO_THERE * count) waitFor[from] = most;
  }
  for (let step = 0; step < width; step++) {
    const still = names.flatMap((_, from) => waitFor[from] === step ? [stopped[from]] : []);
    if (!still.length || came[step].since.length < FEWEST) continue;
    yield;
    const since = came[step].since.all(), until = came[step].until.all(), open = joinedLists(still.map(({ at }) => at.all())), joined = joinedLists([since, open]);
    let from = Infinity;
    yield* inPieces(joined, (time) => { if (time < from) from = time; });
    const part = (end - from) / PARTS;
    if (!(part > 0) || open.length < WAITING) continue;
    const partEnds = new Float64Array(PARTS).map((_, place) => place + 1 === PARTS ? end : from + (place + 1) * part);
    const come = yield* countedBy(joined, partEnds, from, part), went = yield* countedBy(until, partEnds, from, part);
    const counts = new Int32Array(PARTS).map((_, place) => come[place] - went[place]);
    const line = levelThenLine(counts), last = counts[PARTS - 1];
    if (!line || PARTS - 1 - line.at < LASTS * PARTS || last - line.level < WAITING || last < TIMES * line.level || line.fits < LINE) continue;
    const half = counts[Math.floor((line.at + PARTS - 1) / 2)], begin = from + line.at * part;
    if (last - half < GOES_ON * (last - line.level)) continue;
    let comes = 0, goes = 0;
    yield* inPieces(joined, (time) => { if (time > begin) comes++; });
    yield* inPieces(until, (time) => { if (time > begin) goes++; });
    if (comes - goes < SURE * Math.sqrt(comes + goes)) continue;
    // Over a night nobody gets anything done: where the log keeps hours, waits are counted in them.
    office ??= dayHours === null && weekUnits(table, clock).includes("day") ? yield* ownHours(table, clock) : null;
    const by = office?.measure ?? measure, inDay = office?.dayHours ?? dayHours;
    const waits = (lower: number, upper: number) => { const own = numberList(); until.forEach((time, place) => { if (time > lower && time <= upper) own.push(by(since[place], time)); }); return own.all(); };
    // Those done before it began, where there are enough of them, else in its first fifth.
    const fifth = (end - begin) / 5, before = waits(-Infinity, begin), first = before.length >= WAITING ? before : waits(-Infinity, begin + fifth), latest = waits(end - fifth, end), typical = [median(first), median(latest)] as const;
    if (first.length < WAITING || latest.length < WAITING || !(typical[1] >= LONGER * typical[0])) continue;
    const all = by(begin, end), days = all / (inDay === null ? 86_400 : inDay * 3600);
    if (typical[1] < IN_TURN * last * all / comes) continue;
    found.push({
      step, since: begin, always: line.at < 0.05 * PARTS, waiting: [Math.max(0, Math.round(line.level)), last], came: comes / days, done: goes / days, median: typical, ...(office ? { dayHours: office.dayHours } : {}), day: inDay ?? 24,
      ids: Int32Array.from(joinedLists(still.map(({ index }) => Float64Array.from(index.all())))).sort(), course: { from, to: end, counts },
    });
  }
  return found.sort((a, b) => b.waiting[1] * b.median[1] - a.waiting[1] * a.median[1]).slice(0, TOLD);
}

/** From which part on the counts leave the level they were at in a straight line: the one that describes them best. */
function levelThenLine(counts: Int32Array): { at: number; level: number; fits: number } | null {
  const size = counts.length, mean = counts.reduce((sum, value) => sum + value, 0) / size, all = counts.reduce((sum, value) => sum + (value - mean) ** 2, 0);
  let best: { at: number; level: number; off: number } | null = null;
  for (let at = 0, sum = 0; at < size - 2; at++) {
    sum += counts[at];
    const level = sum / (at + 1);
    let up = 0, wide = 0, off = 0;
    for (let place = at + 1; place < size; place++) { up += (counts[place] - level) * (place - at); wide += (place - at) ** 2; }
    const rise = up / wide;
    if (rise <= 0) continue;
    for (let place = 0; place < size; place++) off += (counts[place] - level - (place > at ? rise * (place - at) : 0)) ** 2;
    if (!best || off < best.off) best = { at, level, off };
  }
  return best && all > 0 ? { at: best.at, level: best.level, fits: 1 - best.off / all } : null;
}

/** "14", "3.5", "0.8": how many a day. */
const pace = (value: number) => value >= 10 ? Math.round(value).toLocaleString("en-US") : String(Number(value.toFixed(1)));
const count = (value: number) => value.toLocaleString("en-US");

/** "More cases come to “Site survey” than get done: 214 waited for it at the end of the log, 9 on 2 Apr 2026. Since then about 5.1 a day came and 3.7 were done, and those done last had waited 5.2 working weeks, 1.1 working days before." */
export function growingSentence({ step, since, always, waiting: [then, end], came, done, median: [first, last], dayHours }: GrowingWait, names: readonly string[], clock: LogClock, shown: (seconds: number) => string): ComparisonText[] {
  const duration = dayHours === undefined ? shown : (seconds: number) => workingDuration(seconds, dayHours);
  return ["More cases come to ", { b: `“${names[step]}”` }, " than get done: ", { b: `${count(end)} waited for it at the end of the log` }, `, ${always ? `and they became more all the time` : `${then ? `about ${count(then)}` : "hardly any"} until ${dayWords(clockDay(clock, since))}`}. ${always ? "About" : "Since then about"} ${pace(came)} a day came and ${pace(done)} were done; those done last had typically waited ${duration(last)}, ${always ? "the first ones" : "those before"} ${duration(first)}.`];
}

/** "Cases waiting for it. At the pace of late, the 214 are the work of 52 working days." */
export function growingWorkWords({ waiting: [, end], done, day, dayHours }: GrowingWait, shown: (seconds: number) => string): string {
  const seconds = end / done * day * 3600;
  return `Cases waiting for it. At ${pace(done)} a day, the ${count(end)} are the work of ${dayHours === undefined ? shown(seconds) : workingDuration(seconds, dayHours)}.`;
}

/** The cases that still wait, as a filter names them. */
export const growingCasesWords = ({ step }: GrowingWait, names: readonly string[]): string => `cases that waited for “${names[step]}” at the end of the log`;

export function growingTable(items: readonly GrowingWait[], names: readonly string[], working: boolean): SheetTable {
  const unit = working || items.some(({ dayHours }) => dayHours !== undefined) ? "working hours" : "hours";
  return {
    name: "Ever more waiting",
    columns: [{ header: "Step" }, { header: "Since", kind: "date" }, { header: "Waiting then", kind: "count" }, { header: "Waiting at the end", kind: "count" }, { header: "Came a day" }, { header: "Done a day" }, { header: `Typical wait before (${unit})`, kind: "hours" }, { header: `Typical wait of the last done (${unit})`, kind: "hours" }],
    rows: items.map(({ step, since, waiting, came, done, median }) => [names[step], { date: since }, waiting[0], waiting[1], Number(came.toFixed(1)), Number(done.toFixed(1)), hoursCell(median[0]), hoursCell(median[1])]),
  };
}
