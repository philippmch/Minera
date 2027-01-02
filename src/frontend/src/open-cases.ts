// Round LM-C23: cases the log's time frame cuts short.
//
// A log is exported on some day, often for a time frame: the cases started
// shortly before the export stop at whatever step they had reached, and the
// cases that began before the frame start at whatever step they had come to.
// Their durations are cut short, so they make the median case duration, the
// longer/shorter cases and the waits look quicker than the process is.
//
// A case still running at the log's end
//  - stops at a step most cases go on from (fewer than half of the cases
//    with the step end there), and
//  - its last event came less than that step's usual wait (95 % of the times
//    a case went on from the step it did within it) before the log's last
//    time.
// A case stopping at such a step long before the end stopped for good (or
// ended early) and is not counted: receipt.xes' 387 cases ending at "T05
// Print and send confirmation" months before the log ends are left alone.
// A case already running at the log's start is the mirror: it starts at a
// step most cases come to from an earlier one, less than that step's usual
// wait after the log's first time.
//
// Round LM-C24: those cases that stopped at such a step long before the end
// are a finding of their own (`stoppedCases`): they stop early, closed
// outside the log, cancelled or left unfinished (receipt's 537 cases, a
// third of the log; repairExample's 102 cases stopping at "Test Repair" or
// "Inform User" where the others go on to "Archive Repair"). Their durations
// are short as well, and a filter by end activity is the usual first step of
// an analysis that only these names.
//
// Round LM-C187: a case whose last step has started and not ended (open-steps.ts)
// still runs whichever step that is.

import type { AskedAfter } from "./asked-after";
import { codedEvents } from "./event-codes";
import { farDateSlices, isNear } from "./far-dates";
import { eventsIn, stepsIn } from "./lean-cases";
import { casesOfLogSlices } from "./flat-cases";
import { caseSpan, eventTimes, logStartSource, type SpanMeasure } from "./attribute-breakdown";
import { fewLeave, leftAlong, LONGEST_WAY } from "./how-far";
import { withoutLasting } from "./lasting";
import { withoutLateBeginnings } from "./late-beginnings";
import { lateEntrySlices } from "./late-entries";
import { otherEndSlices, withTurnedDown } from "./other-ends";
import { numbersOf } from "./number-list";
import type { DurationStats, Trace } from "./types";
import { calendarSeconds } from "./calendar-seconds";
import { overSteps, shownEndMarks } from "./end-marks";
import { begunLastSlices, byOpenRows, OPEN_ROWS, unendedSlices } from "./open-steps";
import { allComplete, onlyOpen, shownStillOpen } from "./still-open";
import { inChunks, onceThere, sharedSlices, wholly, type Slices } from "./slices";
import { ascending } from "./sorted";
import { passedLastSlices } from "./passed-last";
import { turnedDownSlices } from "./turned-down";
import { durationStats } from "./working-hours";
import { RUNNING, STOPPED } from "./case-target";
import { firstStepsUnknownSlices } from "./under-way";
import { stillUsualSlices, usualWait } from "./usual-waits";
import { mayBeListed, toDoSlices } from "./list-to-do";
import { shownKeptOpen } from "./watched-span";
import { WENT_WRONG } from "./verdict-words";
import type { SheetTable } from "./sheet-export";
import { leaversIn, summarizeDurations, type CaseDuration, type DurationBucket, type DurationSummary } from "./timing-overview";

export interface CutStep {
  /** The step's index in the log's activities. */
  activity: number;
  name: string;
  /** Cases cut short at this step. */
  cases: number;
  /** The times a case went on from the step (came to it from another), and the wait 95 % of them took at most (seconds). */
  goOn: number;
  within: number;
}

export interface CutSide {
  /** The cases' ids, in log order. */
  ids: string[];
  /** By the step they stop (start) at, most cases first. */
  steps: CutStep[];
  /** The log's last (first) time, ms. */
  at: number;
  /** Round LM-C187: the steps that have started and not ended (open-steps.ts), most cases first; those cases are not in `steps`. */
  unended?: { activity: number; name: string; cases: number }[];
  /** Round LM-C299: how many the file has steps of that nobody has done yet (still-open.ts); they are in neither list. */
  openRows?: number;
  /** Round LM-C310: `unended` are states the file sees those cases in up to its end (watched-until.ts), not steps that have started. */
  seen?: boolean;
  /** Round LM-C357: the log seems to hold open cases alone (open-list.ts): `unended` are the steps they stand at, which others may not go on from. */
  listed?: boolean;
  /** The column that says so of every case, where one does. */
  listedBy?: string;
  /** Round LM-C358: as somebody says. */
  listedSaid?: true;
  /** And how long ago half of them or more had begun (seconds). */
  age?: number;
  /** The steps cases usually end (start) with: at least half of the cases with them end (start) there, most cases first. */
  usual: string[];
  /** Round LM-C278: the steps such cases stand at that last until something ends them (lasting.ts), most cases first: they have no usual end to come to. */
  lasting?: string[];
}

/** Round LM-C24: the words that name the cases that stop early, as the filters say them. */
export const STOPPED_CASES_TEXT = "cases that stop early";

/**
 * Whether the filters already keep or leave out the cases that stop early.
 * The note is then not shown again: without them the waits that tell how
 * long cases usually take to go on shift, and a few more cases would read
 * as stopping early after each Leave out. Round LM-C240: nor where only some
 * of the steps count: a case ends with "Solve" as somebody else's "Close" was
 * taken out, not as it stopped there.
 */
export function stoppedCasesFiltered(filters: { keepCaseIdsText?: string; removeCaseIdsText?: string; stepConditions?: readonly unknown[]; keepResources?: readonly string[]; removeResources?: readonly string[] } | null | undefined): boolean {
  return Boolean(filters?.stepConditions?.length || filters?.keepResources?.length || filters?.removeResources?.length) || [filters?.keepCaseIdsText, filters?.removeCaseIdsText].some((text) => !!text && text.includes(STOPPED_CASES_TEXT.replace(/^cases /u, "")));
}

/** Round LM-C24: the cases that stop early, at a step most cases go on from, long before the log ends. */
export interface StoppedCases {
  /** The cases' ids, in log order. */
  ids: string[];
  /** By the step they stop at, most cases first (`within`: the usual wait they stopped longer than before the end). */
  steps: CutStep[];
  /** The steps cases usually end with, most cases first. */
  usual: string[];
  /** Median duration (seconds) of these cases and of the cases ending with a usual end step. */
  median: number | null;
  finishedMedian: number | null;
  /** Median duration of all the cases, and of all but these. */
  allMedian: number | null;
  othersMedian: number | null;
  /** The cases with a readable time, and those ending with a usual end step. */
  total: number;
  finished: number;
  /** Round LM-C340: of these the cases that ended with a step at which something went wrong ("app_exception"), where others got to another end. */
  failed?: number;
  /** Round LM-C164: the steps cases usually take one after the other, where cases leave off all along them (see `dropOffs`). */
  along?: DropOff[];
}

/** Round LM-C340: "474 of 1,500 cases end with “purchase” or “app_exception”" counted the visits a crash ended among those that bought: the cases that got to an end, and those that something ended. */
export function endsReached({ usual, finished, failed = 0 }: Pick<StoppedCases, "usual" | "finished" | "failed">): { got: number; there: string[]; failed: number; wrong: string[] } {
  return failed ? { got: finished - failed, there: usual.filter((name) => !WENT_WRONG.test(name)), failed, wrong: usual.filter((name) => WENT_WRONG.test(name)) } : { got: finished, there: usual, failed, wrong: [] };
}

/** Round LM-C193: of the cases that stop early the part at one step, and of those that come to it the part that ends there, for the step to be a likely end. */
const AT_ONE_STEP = 0.8, OFTEN_LAST = 0.25;
/**
 * Round LM-C193: the one step where (nearly) all cases that stop early stop, and which is the last of a good part of those that come to it:
 * deliveries end with "Delivered", and six in ten are rated afterwards. Whether they are finished is asked then, before they are left out.
 */
export function likelyEnd({ ids, steps: [first] }: Pick<StoppedCases, "ids" | "steps">): CutStep | null {
  return first !== undefined && first.cases >= AT_ONE_STEP * ids.length && first.cases >= OFTEN_LAST * (first.cases + first.goOn) ? first : null;
}

/** Different usual ends up to which it says something that a case stops before one. */
const MOST_ENDS = 100;

/** Round LM-C164: how many cases come to a step of the usual way, and those that go no further. */
export interface DropOff { activity: number; name: string; came: number; ids: string[]; }

/** Round LM-C165: and that as a sheet. */
export const howFarTable = ({ along, total }: StoppedCases): SheetTable => ({ name: "How far the cases get", columns: [{ header: "Step" }, { header: "Cases that get there", kind: "count" }, { header: "Of all", kind: "percent" }, { header: "Leave off there", kind: "count" }, { header: "Of those that come to it", kind: "percent" }],
  rows: (along ?? []).map(({ name, came, ids }) => [name, came, came / Math.max(1, total), ids.length, ids.length / Math.max(1, came)]) });

/** How long the cases take that get to the end `name` of a way others leave off along, how many leave off, and the bands with those in each. */
export interface ReachedEnd { /** Null where the cases are a list of things to do (list-to-do.ts): then `left` are still open. */ name: string | null; left: number; summary: DurationSummary; buckets: DurationBucket[]; }

/**
 * Round LM-C166: "Half the cases finish within 17 minutes" of a sign-up is when the first half of the people have left it.
 * Null in a log that cases do not leave off in all along the way (`dropOffs`).
 */
export function reachedEnd(durations: readonly CaseDuration[], buckets: readonly DurationBucket[], endings: CaseEndings | null | undefined): ReachedEnd | null {
  // Round LM-C367: of a list of tickets, those still open had been done on the day they came in.
  if (endings?.toDo) {
    const ids = new Set(endings.toDo), summary = summarizeDurations(durations.filter(({ caseId }) => !ids.has(caseId)));
    return summary && { name: null, left: ids.size, summary, buckets: leaversIn(buckets, durations, ids) };
  }
  const along = endings?.stopped?.along;
  if (!along) return null;
  const left = new Set(endings!.stopped!.ids), open = new Set(endings!.open?.end?.ids), summary = summarizeDurations(durations.filter(({ caseId }) => !left.has(caseId) && !open.has(caseId)));
  return summary && { name: along[along.length - 1].name, left: left.size, summary, buckets: leaversIn(buckets, durations, left) };
}

/**
 * Round LM-C167: the same for the figures above the log: "median case duration 3.1h" of sign-ups stood right over a table
 * of who gets how far, and was when the first half of the people had left. `stopsLeftOut`: the filters keep only cases
 * that do not stop early, so every one that is not still running got to the end.
 */
export function* reachedStatSlices(traces: readonly Trace[], activities: readonly string[], span?: readonly [number, number] | null, stopsLeftOut = false): Slices<{ name: string | null; left: number; /** Round LM-C367: of a list of things to do, those that are done. */ toDo?: true; stats: DurationStats } | null> {
  const { open, stopped, toDo } = yield* caseEndingSlices(traces, activities, span), along = stopped?.along;
  if (!along && !toDo && (!stopsLeftOut || stopped)) return null;
  const others = new Set(toDo ?? [...stopped?.ids ?? [], ...open?.end?.ids ?? []]), source = logStartSource(traces), took: number[] = [];
  yield* inChunks(traces.length, (from, to) => { for (let index = from; index < to; index++) {
    const bounds = others.has(traces[index].case_id) ? null : caseSpan(traces[index], source);
    if (bounds) took.push(calendarSeconds(bounds.first, bounds.last));
  } });
  const stats = durationStats(took);
  return stats && (toDo ? { name: null, left: toDo.length, toDo: true, stats } : { name: along ? along[along.length - 1].name : null, left: stopped?.ids.length ?? 0, stats });
}

/** What the figures of `reached` leave out, under them. */
export const leaversNote = ({ name, left, summary }: ReachedEnd, all: number, duration: (seconds: number) => string): string => name === null
  ? `These are the times of the ${summary.count.toLocaleString("en-US")} cases that are over. The ${left.toLocaleString("en-US")} that ${left === 1 ? "has" : "have"} no end yet ${left === 1 ? "is" : "are"} marked in the bars.`
  : `These are the times of the cases that get to “${name}”. The ${left.toLocaleString("en-US")} that leave off on the way are the darker part of the bars; with them half of all cases are over within ${duration(all)}.`;

/** The step the largest share of those that come to it leave off at. */
export const worstDropOff = (along: readonly DropOff[]): DropOff => along.reduce((most, step) => step.ids.length / step.came > most.ids.length / most.came ? step : most);

/**
 * Round LM-C164: an online application, a sign-up or a campaign loses people at every step: "608 cases stop early: they
 * may have been closed outside the log" said nothing of what its owner asks, how many get how far. Null unless the cases
 * leave off all along one way that hardly any of them goes around.
 */
function dropOffs(traces: readonly Trace[], activities: readonly string[], early: readonly number[], lasts: ReadonlyArray<readonly [number, number]>, ends: Uint8Array, withStep: Uint32Array, unended: Uint8Array | null): DropOff[] | undefined {
  if (fewLeave(early.length, traces.length)) return undefined;
  const ways = new Map<string, number>(), left = activities.map(() => [] as string[]);
  for (let c = 0; c < traces.length; c++) {
    if (unended?.[c] || lasts[c][0] < 0 || !ends[lasts[c][0]] || traces[c].events.length > LONGEST_WAY) continue;
    const way = [...new Set(traces[c].events.map(({ activity }) => activity))].join(" ");
    ways.set(way, (ways.get(way) ?? 0) + 1);
  }
  for (const c of early) left[lasts[c][0]]?.push(traces[c].case_id);
  return leftAlong({ cases: traces.length, early: early.length, leftAt: left.map((ids) => ids.length), withStep, ways })?.map((step) => ({ activity: step, name: activities[step], came: withStep[step], ids: left[step] }));
}

/** Round LM-C87: whether most of the cases leave off on the way: then stopping there is how cases go, not an exception. */
export const mostStop = (stopped: Pick<StoppedCases, "ids" | "total"> | null | undefined): boolean => !!stopped && 2 * stopped.ids.length > stopped.total;

export interface OpenCases {
  /** The cases still running at the log's end, or null. */
  end: CutSide | null;
  /** The cases already running at the log's start, or null. */
  start: CutSide | null;
  /** Both, in log order. */
  ids: string[];
  /** Median duration (seconds, first to last event) of these cases and of the others. */
  median: number | null;
  othersMedian: number | null;
  /** Median duration of all the cases (what the overview shows). */
  allMedian: number | null;
  /** The cases with a readable time. */
  total: number;
}

const median = (values: readonly number[]) => {
  if (!values.length) return null;
  const sorted = ascending(values), middle = sorted.length >> 1;
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
};

/** The case's last (first) step with a readable time, as [activity, time]; [-1, NaN] when none has one. */
function edgeStep(steps: ArrayLike<number>, at: Float64Array, last: boolean): [number, number] {
  let index = -1, time = last ? -Infinity : Infinity;
  for (let i = 0; i < at.length; i++) {
    if (Number.isNaN(at[i])) continue;
    if (last ? at[i] >= time : at[i] < time) { time = at[i]; index = i; }
  }
  return index < 0 ? [-1, NaN] : [steps[index], time];
}

/**
 * The cases the log's time frame cuts short, or null when there are none (or
 * no times). `span` is the whole log's first and last time (ms) when the
 * cases shown are filtered; `measure` how the durations are counted
 * (working hours).
 */
export function openCases(traces: readonly Trace[], activities: readonly string[], span?: readonly [number, number] | null, measure?: SpanMeasure): OpenCases | null {
  return caseEndings(traces, activities, span, measure).open;
}

/**
 * Round LM-C24: the cases that stop early (at a step most cases go on from,
 * longer than its usual wait before the log ends), or null when none do.
 */
export function stoppedCases(traces: readonly Trace[], activities: readonly string[], span?: readonly [number, number] | null, measure?: SpanMeasure): StoppedCases | null {
  return caseEndings(traces, activities, span, measure).stopped;
}

/** Both in one pass: the cases the time frame cuts short, and those that stop early. */
export function caseEndings(traces: readonly Trace[], activities: readonly string[], span?: readonly [number, number] | null, measure?: SpanMeasure): CaseEndings {
  return wholly(caseEndingSlices(traces, activities, span, measure));
}

/**
 * Round LM-C211: what only asks the customer once a case is done (asked-after.ts): the steps, those the cases are over with
 * before, how many were asked, and how long a case typically takes with the time until an answer and up to the end.
 */
export interface AskedNote { asked: readonly string[]; done: readonly string[]; cases: number; total: number; median: number | null; doneMedian: number | null; }

/** Whether the time until an answer makes a case typically take longer by enough to be said. */
export const measuresAnswers = ({ median, doneMedian }: AskedNote): boolean => median !== null && doneMedian !== null && doneMedian > 0 && median - doneMedian >= 0.05 * median;

export type CaseEndings = { open: OpenCases | null; stopped: StoppedCases | null; asked?: AskedNote; /** Round LM-C367: in a list of things to do, the cases not over yet (list-to-do.ts). */ toDo?: string[] };

/** Round LM-C278: whether the cases last until something ends them, so that how long they take says how long ago they began. */
export const casesLast = (endings: CaseEndings | null | undefined): boolean => Boolean(endings?.open?.end?.lasting);

/** Round LM-C85: the cases cut short by the log's time frame and those that stop early, as one set of ids. */
/** Those still running when the log ends. */
export const runningIds = (endings: CaseEndings): ReadonlySet<string> => new Set(endings.open?.end?.ids);
export const unfinishedIds = (endings: CaseEndings): ReadonlySet<string> => new Set([...endings.open?.ids ?? [], ...endings.stopped?.ids ?? []]);

/** Round LM-C164: where leaving off on the way is how cases go, those that did or may yet; null elsewhere. */
export const leftOffIds = (endings: CaseEndings): ReadonlySet<string> | null => endings.toDo ? new Set(endings.toDo) : endings.stopped?.along || mostStop(endings.stopped) ? new Set([...endings.stopped!.ids, ...endings.open?.end?.ids ?? []]) : null;

/** Round LM-C110: the cases already under way when the log starts, 1 each in the order of `traces`. */
export function* begunCaseSlices(traces: readonly Trace[], activities: readonly string[], span?: readonly [number, number] | null): Slices<Uint8Array> {
  const ids = new Set(yield* firstStepsUnknownSlices(yield* casesOfLogSlices(traces, activities), (yield* caseEndingSlices(traces, activities, span)).open?.start?.ids));
  return numbersOf(Uint8Array, traces, (trace) => Number(ids.has(trace.case_id)));
}

const YEAR = 365 * 86_400_000;

/** Round LM-C33: `caseEndings` in slices (see slices.ts): the Event log no longer waits on it (0.7 s on a million events). */
export function* caseEndingSlices(traces: readonly Trace[], activities: readonly string[], span?: readonly [number, number] | null, measure?: SpanMeasure): Slices<CaseEndings> {
  span = yield* spanThatCounts(traces, span);
  // Round MV: worked out once for the views that ask for it.
  return yield* endingsOf(traces, endingsBy(activities, span, measure), () => onceThere(traces, () => endingSlices(traces, activities, span, measure)));
}
const endingsOf = sharedSlices<CaseEndings>(), endingsBy = (activities: readonly string[], span: readonly [number, number] | null | undefined, measure?: SpanMeasure) => [activities.join("\u0000"), shownEndMarks(), shownStillOpen(), shownKeptOpen(), span?.[0], span?.[1], measure ?? calendarSeconds];
/** Round NT: a whole log's span says no more than its cases do: with and without it they were gone through twice. */
function* spanThatCounts(traces: readonly Trace[], span?: readonly [number, number] | null): Slices<readonly [number, number] | null | undefined> {
  if (span && !(yield* farDateSlices(traces))) { const [first, last] = yield* timesSpan(traces); if (!(span[0] < first || span[1] > last)) return null; }
  return span;
}
/** Round PC: the same as another thread found them (sent-table.ts). */
export function* takeCaseEndings(traces: readonly Trace[], activities: readonly string[], span: readonly [number, number] | null, measure: SpanMeasure, endings: CaseEndings): Slices<void> {
  endingsOf.tell(traces, endingsBy(activities, yield* spanThatCounts(traces, span), measure), endings);
}

/** The first and the last time of these cases. */
const timesSpan = (traces: readonly Trace[]): Slices<readonly [number, number]> => spanOf(traces, [], function* () {
  let first = Infinity, last = -Infinity;
  yield* inChunks(traces.length, (from, to) => { for (let c = from; c < to; c++) for (const time of eventTimes(traces[c])) { if (time < first) first = time; if (time > last) last = time; } });
  return [first, last] as const;
});
const spanOf = sharedSlices<readonly [number, number]>();

function* endingSlices(traces: readonly Trace[], activities: readonly string[], span?: readonly [number, number] | null, measure?: SpanMeasure): Slices<CaseEndings> {
  const steps = activities.length;
  const withStep = new Uint32Array(steps), ending = new Uint32Array(steps), starting = new Uint32Array(steps);
  const seen = new Int32Array(steps).fill(-1);
  const after: number[][] = Array.from({ length: steps }, () => []), before: number[][] = Array.from({ length: steps }, () => []);
  const lasts: Array<[number, number]> = new Array(traces.length), firsts: Array<[number, number]> = new Array(traces.length);
  // Round LM-C309: the steps with a time in each case so far, -1 once two cases have not as many (overSteps).
  let logEnd = -Infinity, logStart = Infinity, each = NaN;
  // Round LM-C65: a date far from all the others ("9999-12-31") is read as no date: the log does not end there.
  const far = yield* farDateSlices(traces), farCases = new Set(far?.cases);
  yield* inChunks(traces.length, (from, to) => { for (let c = from; c < to; c++) {
    const trace = traces[c], own = stepsIn(trace);
    const at = farCases.has(trace.case_id) ? eventTimes(trace).map((time) => isNear(far!.within, time) ? time : NaN) : eventTimes(trace);
    let done = 0;
    for (let i = 0; i < own.length; i++) if (!Number.isNaN(at[i])) done++;
    each = Number.isNaN(each) || each === done ? done : -1;
    for (let i = 0; i < own.length; i++) {
      const step = own[i];
      if (step < 0 || step >= steps) continue;
      if (seen[step] !== c) { seen[step] = c; withStep[step]++; }
      if (Number.isNaN(at[i])) continue;
      // The wait to the case's next step with a time (from its step before): how long cases take to go on from (come to) this one.
      for (let j = i + 1; j < own.length; j++) if (!Number.isNaN(at[j])) { if (at[j] >= at[i]) after[step].push(at[j] - at[i]); break; }
      for (let j = i - 1; j >= 0; j--) if (!Number.isNaN(at[j])) { if (at[i] >= at[j]) before[step].push(at[i] - at[j]); break; }
    }
    const last = edgeStep(own, at, true), first = edgeStep(own, at, false);
    lasts[c] = last; firsts[c] = first;
    if (last[0] >= 0 && last[0] < steps) ending[last[0]]++;
    if (first[0] >= 0 && first[0] < steps) starting[first[0]]++;
    if (last[1] > logEnd) logEnd = last[1];
    if (first[1] < logStart) logStart = first[1];
  } });
  if (!Number.isFinite(logEnd)) return { open: null, stopped: null };
  // The log as opened held such dates too when its span goes a year beyond.
  if (far && span && (span[0] < far.within[0] - YEAR || span[1] > far.within[1] + YEAR)) span = null;
  const end = span && Number.isFinite(span[1]) && span[1] > logEnd ? span[1] : logEnd;
  const start = span && Number.isFinite(span[0]) && span[0] < logStart ? span[0] : logStart;
  // Round LM-C82: a log whose every step is at one moment (a table without times) does not end anywhere.
  if (end === start || allComplete()) return { open: null, stopped: null };
  // A step is an end (a beginning) where at least half of the cases with it end (begin) there; an end also where it was marked as one.
  // Round LM-C355: of them not those that only seem so in a log shorter than its cases.
  const seemSteps = Uint8Array.from(activities, (_, step) => Number(starting[step] > 0 && 2 * starting[step] >= withStep[step])), beginSteps = yield* withoutLateBeginnings(seemSteps, withStep, starting, { cases: traces.length, step: (c) => firsts[c][0], time: (c) => firsts[c][1], span: [logStart, logEnd],
    eachOf: (c, tell) => { const own = stepsIn(traces[c]), at = eventTimes(traces[c]); for (let i = 0; i < own.length; i++) if (!Number.isNaN(at[i])) tell(own[i], at[i]); } });
  const usualSteps = (counts: Uint32Array, are: Uint8Array) => {
    const usual: Array<[string, number]> = [];
    for (let step = 0; step < steps; step++) if (are[step]) usual.push([activities[step], counts[step]]);
    usual.sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
    return usual.map(([name]) => name);
  };
  const stepsOf = (count: Uint32Array, waits: number[][], within: Float64Array) => {
    const found: CutStep[] = [];
    for (let step = 0; step < steps; step++) if (count[step]) found.push({ activity: step, name: activities[step], cases: count[step], goOn: waits[step].length, within: within[step] / 1000 });
    return found.sort((a, b) => b.cases - a.cases || a.name.localeCompare(b.name));
  };
  // Round LM-C187: a case whose last step has started and not ended is not over, whichever step that is.
  const unended = yield* stillAtSlices(traces, activities, end);
  // Round LM-C107: a case with a late entry after its end ends at the end it reached.
  const lastSteps = Int32Array.from(lasts, ([step]) => step), known = codedEvents(traces, []), stepAt = known ? (c: number, at: number) => known.steps[known.starts[c] + at] : (c: number, at: number) => traces[c].events[at].activity;
  const askedOf = yield* lateEntrySlices({ cases: traces.length, names: activities, length: (c) => eventsIn(traces[c]), step: stepAt }, lastSteps, ending, withStep);
  for (let c = 0; c < lasts.length; c++) if (lastSteps[c] !== lasts[c][0]) lasts[c] = [lastSteps[c], lasts[c][1]];
  // Round LM-C278: nor is one an end that the cases go on from until the log stops (lasting.ts).
  const ordinary = overSteps(activities, ending, withStep, each >= 0 && traces.length > 1), lastOnes = withoutLasting(activities, ordinary, ending, after, (tell) => { for (const [step, time] of lasts) if (step >= 0 && step < steps) tell(step, time); }, [start, end]);
  // The cases stopping early (at the end side only), gathered beside those cut short.
  const early: number[] = [], earlyCount = new Uint32Array(steps);
  let over: Uint8Array | null = null;
  // The wait within which 95 % of the cases going on from (coming to) a step do so, for the steps most cases go on from (come to).
  const usualWaits = (counts: Uint32Array, are: Uint8Array, waits: number[][]) => numbersOf(Float64Array, steps, (_, step) => counts[step] && !are[step] && waits[step].length ? usualWait(waits[step]) : NaN);
  /** `still`: those longer there than that, as cases of their kind are. */
  const side = (edges: Array<[number, number]>, counts: Uint32Array, are: Uint8Array, waits: number[][], within: Float64Array, distance: (time: number) => number, at: number, last: boolean, still?: ReadonlySet<number>): CutSide | null => {
    const ids: string[] = [], count = new Uint32Array(steps), standing = new Uint32Array(steps);
    let openRows = 0;
    for (let c = 0; c < traces.length; c++) {
      const [step, time] = edges[c];
      if (last && unended?.[c] === OPEN_ROWS) { ids.push(traces[c].case_id); openRows++; continue; }
      if (last && unended?.[c]) { ids.push(traces[c].case_id); if (step >= 0 && step < steps) standing[step]++; continue; }
      if (step < 0 || step >= steps || Number.isNaN(within[step]) || last && over?.[c]) continue;
      if (distance(time) <= within[step] || still?.has(c)) { ids.push(traces[c].case_id); count[step]++; }
      else if (last) { early.push(c); earlyCount[step]++; }
    }
    if (!ids.length) return null;
    const own = stepsOf(standing, waits, within).map(({ activity, name, cases }) => ({ activity, name, cases }));
    return { ids, steps: stepsOf(count, waits, within), ...(own.length ? { unended: own, ...(shownStillOpen()?.seen ? { seen: true } : {}), ...(onlyOpen() ? { listed: true, ...(shownStillOpen()!.stated === undefined ? {} : { listedBy: shownStillOpen()!.stated }), ...(shownStillOpen()!.said ? { listedSaid: true as const } : {}) } : {}) } : {}), ...(openRows ? { openRows } : {}), at, usual: usualSteps(counts, are) };
  };
  yield;
  const earlyWithin = usualWaits(ending, lastOnes, after), long: { index: number; step: number; waited: number }[] = [];
  // Round LM-C207: cases of one kind may be over at a step the others go on from.
  over = yield* otherEndSlices({ cases: traces.length, names: activities, length: (c) => eventsIn(traces[c]), step: stepAt }, lastSteps, ending, withStep, lastOnes, (c) => !unended?.[c] && end - lasts[c][1] > earlyWithin[lasts[c][0]], function* () { return (yield* casesOfLogSlices(traces, activities)).columns; });
  // Round LM-C291: nor is one unfinished that was turned down at its last step.
  over = withTurnedDown(over, yield* turnedDownSlices(traces));
  // Round LM-C320: nor one that passed there, where those that failed come again.
  over = withTurnedDown(over, yield* passedLastSlices(traces));
  yield;
  lasts.forEach(([step, time], index) => { if (step >= 0 && step < steps && !unended?.[index] && !over?.[index] && end - time > earlyWithin[step]) long.push({ index, step, waited: end - time }); });
  const still = long.length ? yield* stillUsualSlices(yield* casesOfLogSlices(traces, activities), long) : undefined;
  const atEnd = side(lasts, ending, lastOnes, after, earlyWithin, (time) => end - time, end, true, still);
  const go = activities.map((_, step) => step).filter((step) => ordinary[step] && !lastOnes[step]).sort((a, b) => ending[b] - ending[a]);
  if (atEnd?.listed) atEnd.age = median(firsts.flatMap(([step, time]) => step < 0 ? [] : [(measure ?? calendarSeconds)(time, end)])) ?? undefined;
  if (atEnd && go.length && !atEnd.listed) atEnd.lasting = go.map((step) => activities[step]);
  yield;
  // In a log shorter than its cases nobody knows how long they take to come to a step: all that begin halfway had begun before.
  const atStart = side(firsts, starting, beginSteps, before, beginSteps === seemSteps ? usualWaits(starting, beginSteps, before) : Float64Array.from(activities, (_, step) => starting[step] && !beginSteps[step] ? Infinity : NaN), (time) => time - start, start, false);
  yield;
  const length = measure ?? calendarSeconds;
  // Round OP: "end with “/product/17017” or 36,117 other steps" says nothing: so many ends are names or addresses, not ends.
  const stopped = early.length && lastOnes.reduce((sum, one) => sum + one, 0) <= MOST_ENDS ? stoppedOf(traces, early, stepsOf(earlyCount, after, earlyWithin), usualSteps(ending, lastOnes), activities, lasts, lastOnes, length, farCases, unended, over) : null;
  yield;
  if (stopped) { const along = dropOffs(traces, activities, early, lasts, lastOnes, withStep, unended); if (along) stopped.along = along; }
  yield;
  const toDo = !stopped?.along && (yield* mayBeListed(traces)) ? yield* openOfListSlices(traces, activities, new Map([...(atEnd?.ids ?? []).map((id) => [id, RUNNING] as const), ...early.map((c) => [traces[c].case_id, STOPPED] as const)])) : null;
  yield;
  const asked = askedOf ? { asked: yield* askedNote(traces, activities, askedOf, measure ?? calendarSeconds, farCases) } : {};
  yield;
  const besides = { ...asked, ...(toDo ? { toDo } : {}) };
  if (!atEnd && !atStart) return { open: null, stopped, ...besides };
  const cut = new Set([...(atEnd?.ids ?? []), ...(atStart?.ids ?? [])]);
  const ids: string[] = [], open: number[] = [], others: number[] = [];
  let total = 0;
  // Round LM-C39: durations from the first step start when the log has a start column, as Timing measures them.
  const source = logStartSource(traces);
  for (const trace of traces) {
    const bounds = caseSpan(trace, source);
    if (!bounds) continue;
    total++;
    const duration = farCases.has(trace.case_id) ? NaN : length(bounds.first, bounds.last);
    const isCut = cut.has(trace.case_id);
    if (isCut) ids.push(trace.case_id);
    if (Number.isFinite(duration)) (isCut ? open : others).push(duration);
  }
  const all = [...open, ...others];
  return { open: { end: atEnd, start: atStart, ids, median: median(open), othersMedian: median(others), allMedian: median(all), total }, stopped, ...besides };
}

/** Round LM-C367: the cases of a list of things to do that are not over; null in any other log. */
function* openOfListSlices(traces: readonly Trace[], activities: readonly string[], known: ReadonlyMap<string, number>): Slices<string[] | null> {
  const open = yield* toDoSlices(yield* casesOfLogSlices(traces, activities), Uint8Array.from(traces, ({ case_id }) => known.get(case_id) ?? 0));
  return open && traces.flatMap(({ case_id }, index) => open[index] ? [case_id] : []);
}

/** Round LM-C211: how long the cases take with what the customer is asked, and up to the step they are over with. */
function* askedNote(traces: readonly Trace[], activities: readonly string[], { asked, done, cases, endsAt }: AskedAfter, length: SpanMeasure, farCases: ReadonlySet<string>): Slices<AskedNote> {
  const source = logStartSource(traces), only = new Set(asked), whole: number[] = [], upTo: number[] = [];
  yield* inChunks(traces.length, (from, to) => { for (let c = from; c < to; c++) {
    const bounds = farCases.has(traces[c].case_id) ? null : caseSpan(traces[c], source);
    if (!bounds) continue;
    let last = bounds.last;
    if (endsAt[c] >= 0) {
      const own = stepsIn(traces[c]), at = eventTimes(traces[c]);
      last = -Infinity;
      for (let i = 0; i < own.length; i++) if (at[i] > last && !only.has(own[i])) last = at[i];
      if (last < bounds.first) last = bounds.last;
    }
    whole.push(length(bounds.first, bounds.last)); upTo.push(length(bounds.first, last));
  } });
  const names = (steps: readonly number[]) => steps.map((step) => activities[step]);
  return { asked: names(asked), done: names(done), cases, total: traces.length, median: median(whole), doneMedian: median(upTo) };
}

/** Round LM-C187: 1 for each case whose last step has started and not ended when the log ends; null where there is none. */
function* stillAtSlices(traces: readonly Trace[], activities: readonly string[], end: number): Slices<Uint8Array | null> {
  const source = logStartSource(traces);
  if (!source) return byOpenRows(null, traces, end);
  if (source.kind === "column") return yield* unendedSlices(yield* casesOfLogSlices(traces, activities), end);
  // The start of a step is the last thing the case has: it runs if such steps end otherwise, and it began no longer ago than twice the longest.
  return yield* begunLastSlices(traces, activities.length, end);
}

function stoppedOf(traces: readonly Trace[], early: number[], steps: CutStep[], usual: string[], names: readonly string[], lasts: Array<[number, number]>, ends: Uint8Array,
  length: (from: number, to: number) => number, farCases: ReadonlySet<string>, unended: Uint8Array | null, over: Uint8Array | null): StoppedCases | null {
  const marked = new Uint8Array(traces.length);
  for (const c of early) marked[c] = 1;
  const ids: string[] = [], stopped: number[] = [], finished: number[] = [], others: number[] = [];
  let total = 0, failed = 0;
  const source = logStartSource(traces), wrong = names.map((name, step) => ends[step] === 1 && WENT_WRONG.test(name));
  for (let c = 0; c < traces.length; c++) {
    if (marked[c]) ids.push(traces[c].case_id);
    const bounds = caseSpan(traces[c], source);
    if (!bounds) continue;
    total++;
    const duration = farCases.has(traces[c].case_id) ? NaN : length(bounds.first, bounds.last);
    if (!Number.isFinite(duration)) continue;
    if (marked[c]) { stopped.push(duration); continue; }
    others.push(duration);
    const step = lasts[c][0];
    if (step >= 0 && step < ends.length && (ends[step] || over?.[c]) && !unended?.[c]) { finished.push(duration); if (wrong[step]) failed++; }
  }
  const finishedCount = finished.length;
  // Round LM-C94: where next to no case gets to an end (visits to a site, a machine's alarms), there is none to stop short of.
  if (2 * ids.length > total && finishedCount < 0.01 * total) return null;
  return { ids, steps, usual, median: median(stopped), finishedMedian: median(finished), othersMedian: median(others), allMedian: median([...stopped, ...others]), total, finished: finishedCount, ...(failed && failed < finishedCount ? { failed } : {}) };
}

/**
 * Round LM-C24: each case's last step (by time) and how it ends, for the
 * case sheets: "as usual" (a step at least half of the cases with it end
 * at), "stops early", "probably still running at the log's end", "probably
 * already running at the log's start" (with its end), or "" (no time).
 * Round LM-C252: `known` says how cases a filter keeps stand in the log as opened: of those kept as they wait, none seems to go on.
 */
export function caseEndWords(traces: readonly Trace[], activities: readonly string[], endings: { open: OpenCases | null; stopped: StoppedCases | null } | null): Map<string, { last: string; ends: string }> {
  return wholly(caseEndWordSlices(traces, activities, endings));
}

/** Round MM: `caseEndWords` in slices, for Timing's workbook of a big log. */
export function* caseEndWordSlices(traces: readonly Trace[], activities: readonly string[], endings: { open: OpenCases | null; stopped: StoppedCases | null } | null, known?: { ids: ArrayLike<string>; states: Uint8Array } | null): Slices<Map<string, { last: string; ends: string }>> {
  const kinds = new Map<string, string>();
  if (known) for (let index = 0; index < known.states.length; index++) if (known.states[index]) kinds.set(known.ids[index], known.states[index] === STOPPED ? "stops early" : "probably still running at the log's end");
  for (const id of endings?.stopped?.ids ?? []) kinds.set(id, "stops early");
  for (const id of endings?.open?.end?.ids ?? []) kinds.set(id, "probably still running at the log's end");
  const starts = new Set(endings?.open?.start?.ids ?? []);
  const words = new Map<string, { last: string; ends: string }>();
  yield* inChunks(traces.length, (from, to) => { for (let index = from; index < to; index++) {
    const trace = traces[index];
    const [step] = edgeStep(stepsIn(trace), eventTimes(trace), true);
    const last = step >= 0 ? activities[step] ?? "" : "";
    const end = step < 0 ? "" : kinds.get(trace.case_id) ?? "as usual";
    words.set(trace.case_id, { last, ends: starts.has(trace.case_id) ? (end && end !== "as usual" ? `${end}, already running at its start` : "probably already running at the log's start") : end });
  } });
  return words;
}
