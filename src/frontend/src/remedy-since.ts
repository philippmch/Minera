// Round LM-C377: whether what was proposed with one export has come about in the next.
//
// "What would help" said what it would bring if nobody waited longer than three days, and the next export counted that anew
// as if nothing had been said before. Whoever proposed it is asked something else a month later: did it happen? So how
// things stood is kept with the change, and what came after that log's last day is held against it.
//
// A new export has of its last days only what went quickly: a wait that began yesterday is in it if it is over already. So
// only what began long enough before the log's end counts, for what was and for what is: a wait of which the limit has
// passed, kept or not; a case begun as long ago as the time it should be over in.

import { calendarSeconds } from "./calendar-seconds";
import { beyondLuck } from "./chance";
import { limitOf, targetAmount, type TargetResult, type TargetSetting, type TimeLimit } from "./case-target";
import { flatSpan } from "./flat-cases";
import { clockDay, type LogClock } from "./log-clock";
import { hasLimit, remedyLimit, type Remedy, type RemedyWas } from "./remedies";
import { effectSlices, outcomeOf, roundLimit, type Chains } from "./remedy-effects";
import { inChunks, type Slices } from "./slices";
import { inOrder } from "./sorted";
import { middleOf } from "./timing-overview";
import type { WorkingSchedule } from "./working-hours";

const SLACK = 0.001;
/** So many times must there have been since for anything to be said of them. */
export const FEWEST_SINCE = 10;
/** And so many for "no change": of a dozen it only says that they are few. */
const FOR_NO_CHANGE = 30;
/** The share that keeps to a change from which on it has come about: there is always somebody on holiday. */
export const COME_ABOUT = 0.9;
/** A change takes weeks to come about: the last month goes by itself where there were so many months since, and it so many times. */
const MONTHS_SINCE = 2, LATE = 30;
/** Of those that do a step over again (or at all), the part that has done so within the time looked at. */
const NEARLY_ALL = 0.9;

/** Each time a change would have been for: when it began, whether it was kept to, and how long it took (Infinity: not over yet). */
export interface Times { at: number[]; kept: boolean[]; took: number[]; }

/** When each case is over or known to have gone on for `least` seconds: what begins later than that before the log's end says nothing yet. */
interface Window { from: number; end: number; }

/** Of two steps, whether the second is where most cases go on to from the first. */
function* leadsTo({ table, before }: Chains, step: number, to: number): Slices<boolean> {
  const { steps, names } = table, next = new Int32Array(names.length);
  yield* inChunks(steps.length, (low, high) => { for (let at = low; at < high; at++) if (before[at] >= 0 && steps[before[at]] === step) next[steps[at]]++; });
  return next[to] * 2 > next.reduce((sum, own) => sum + own, 0);
}

/** `limit`: seconds of a wait or of work, as durations are counted; `within`: calendar seconds in which a step is looked for. Null where the log lacks a step. */
export function* timesSlices(chains: Chains, running: Uint8Array, remedy: Remedy, { limit, within }: { limit: number; within: number }, { from, end }: Window): Slices<Times | null> {
  const { table, measure, before, wait, work } = chains, { names, ids, offsets, steps, ends, starts } = table, { kind } = remedy;
  const step = names.indexOf(remedy.step), to = kind === "wait" ? names.indexOf(remedy.to ?? "") : -1, found: Times = { at: [], kept: [], took: [] };
  const tell = (at: number, kept: boolean, took: number) => { found.at.push(at); found.kept.push(kept); found.took.push(took); };
  const begun = (at: number) => starts && starts[at] <= ends[at] ? starts[at] : ends[at];
  if (step < 0 && kind !== "without" || kind === "wait" && to < 0 || kind === "work" && !work) return null;
  if (kind === "wait") {
    const waits = yield* leadsTo(chains, step, to), held = (since: number) => since > from && measure(since, end) >= limit;
    yield* inChunks(ids.length, (low, high) => { for (let index = low; index < high; index++) {
      let last = -1;
      for (let at = offsets[index]; at < offsets[index + 1]; at++) {
        if (Number.isNaN(ends[at])) continue;
        if (last < 0 || ends[at] >= ends[last]) last = at;
        if (steps[at] === to && before[at] >= 0 && steps[before[at]] === step && held(ends[before[at]])) tell(ends[before[at]], wait[at] <= limit + SLACK, wait[at]);
      }
      // One that still waits has gone over the limit by now, or it would be too soon to say.
      if (waits && last >= 0 && steps[last] === step && running[index] && held(ends[last])) tell(ends[last], false, Infinity);
    } });
  } else if (kind === "work") {
    yield* inChunks(steps.length, (low, high) => { for (let at = low; at < high; at++) if (steps[at] === step && !Number.isNaN(ends[at]) && begun(at) > from && measure(begun(at), end) >= limit) tell(begun(at), work![at] <= limit + SLACK, work![at]); });
  } else yield* inChunks(ids.length, (low, high) => { for (let index = low; index < high; index++) {
    // Since the step was first done, or since the case began: does it come (again)?
    let since = Infinity, next = Infinity;
    for (let at = offsets[index]; at < offsets[index + 1]; at++) if (!Number.isNaN(ends[at]) && (kind === "without" || steps[at] === step)) since = Math.min(since, kind === "without" ? begun(at) : ends[at]);
    if (!(since > from) || since === Infinity || calendarSeconds(since, end) < within) continue;
    let seen = false;
    for (let at = offsets[index]; at < offsets[index + 1]; at++) if (steps[at] === step && !Number.isNaN(ends[at])) { if (kind === "without" || seen) next = Math.min(next, ends[at]); seen = true; }
    const took = next === Infinity ? Infinity : calendarSeconds(since, next);
    tell(since, took > within, took);
  } });
  return found;
}

/** The cases over within `limit` seconds, of those begun after `from` and as long as that before the end; `seconds`: how long each took, or would have. Those that leave off on the way are none. */
function* overSlices({ table: { ids, offsets, ends, starts }, measure }: Chains, running: Uint8Array, counts: (index: number) => boolean, seconds: ArrayLike<number>, limit: number, { from, end }: Window): Slices<{ cases: number; kept: number }> {
  let cases = 0, kept = 0;
  yield* inChunks(ids.length, (low, high) => { for (let index = low; index < high; index++) {
    if (!running[index] && !counts(index)) continue;
    let first = Infinity;
    for (let at = offsets[index]; at < offsets[index + 1]; at++) { const own = starts && starts[at] <= ends[at] ? starts[at] : ends[at]; if (own < first) first = own; }
    if (first === Infinity || first <= from || measure(first, end) < limit) continue;
    cases++;
    if (!running[index] && seconds[index] <= limit + SLACK) kept++;
  } });
  return { cases, kept };
}

const tally = ({ kept }: Times) => ({ cases: kept.length, kept: kept.reduce((sum, own) => sum + Number(own), 0) });
/** What half of them took at most; undefined where half are not over, or nothing is known of it. */
function typicalOf({ took }: Times): number | undefined { const middle = took.length ? middleOf(inOrder(Float64Array.from(took))) : NaN; return Number.isFinite(middle) ? middle : undefined; }

export interface SinceBasis { chains: Chains; running: Uint8Array; counts: (index: number) => boolean; /** When the log as opened ends (ms). */ end: number; schedule: WorkingSchedule | null; }

/** A target for the whole case with one limit for all, as typed: what the changes are proposed for. */
export const wholeTarget = (settings: readonly TargetSetting[]): TimeLimit | null => { const own = settings.find(({ amount, span, by, due }) => !span && by === undefined && due === undefined && targetAmount(amount) !== null); return own ? { amount: own.amount, unit: own.unit } : null; };

/** How things stand in this log, to be kept with changes proposed on it; null for one of a step it does not have. */
export function* wasSlices({ chains, running, counts, end, schedule }: SinceBasis, remedies: readonly Remedy[], { log, part, days, target, result = null }: { log: string; part: boolean; days: boolean; target: TimeLimit | null; /** How the cases do against it now. */ result?: TargetResult | null }): Slices<(RemedyWas | null)[]> {
  const own: (RemedyWas | null)[] = [], all: Window = { from: -Infinity, end };
  for (const remedy of remedies) {
    const limit = hasLimit(remedy) ? remedyLimit(remedy, schedule)?.seconds ?? 0 : 0;
    let within: number | undefined;
    if (!hasLimit(remedy)) {
      const every = yield* timesSlices(chains, running, remedy, { limit, within: 0 }, all), came = inOrder(Float64Array.from((every?.took ?? []).filter(Number.isFinite)));
      within = came.length ? Math.ceil(came[Math.ceil(NEARLY_ALL * came.length) - 1]) : 0;
    }
    const times = yield* timesSlices(chains, running, remedy, { limit, within: within ?? 0 }, all), typical = times && hasLimit(remedy) ? typicalOf(times) : undefined;
    own.push(times && { log, until: end, ...(part ? { part: true as const } : {}), ...(schedule ? { hours: schedule.dayHours } : {}), ...(hasLimit(remedy) ? { amount: remedy.amount, unit: remedy.unit } : {}), ...tally(times), ...(typical === undefined ? {} : { typical }), ...(within === undefined ? {} : { within }) });
  }
  const there = remedies.filter((_, at) => own[at]), effect = there.length ? yield* effectSlices(chains, there, there.map((remedy) => hasLimit(remedy) ? remedyLimit(remedy, schedule)?.seconds ?? 0 : 0), result ? [result] : []) : null;
  if (!effect) return own;
  // Held to the target, or else to what half of the cases would have kept to.
  const dayHours = schedule?.dayHours ?? 24;
  const then = inOrder(Float64Array.from(effect.seconds).filter((seconds, index) => !Number.isNaN(seconds) && counts(index))), limit = target ?? (then.length ? roundLimit(Math.max(middleOf(then), days ? dayHours * 3600 : 0), dayHours, days) : null), seconds = limit && limitOf(limit, schedule)?.seconds;
  if (!limit || !seconds) return own;
  // The very figures the page and the report show for it: these are what somebody was told.
  const [held] = result ? outcomeOf(chains, effect, counts, [result]).targets : [], over = (own: Float64Array) => own.reduce((sum, value, index) => sum + Number(!Number.isNaN(value) && counts(index) && value <= seconds + SLACK), 0);
  const [cases, kept, hoped] = target && held ? [held.now.of, held.now.met, held.then.met] : [then.length, over(chains.seconds), over(effect.seconds)];
  return own.map((was) => was && cases ? { ...was, all: { changes: there.length, ...limit, ...(target ? { target: true as const } : {}), cases, kept, hoped } } : was);
}

/** `done`: it has come about; `early`: too few since to say; `hours`: one was counted in working hours, the other by the clock; `gone`: a step it names is not in this log. */
export type Since = "done" | "better" | "same" | "worse" | "early" | "hours" | "gone";
export interface RemedySince { remedy: Remedy; was: RemedyWas; state: Since; now: { cases: number; kept: number; typical?: number; /** The last month by itself. */ late?: SinceShare & { month: string } } | null; }
export interface SinceShare { cases: number; kept: number; }
export interface SinceMonth { month: string; told: (SinceShare | null)[]; }
/** What came of the changes proposed with one earlier log. */
export interface SinceTold {
  log: string; until: number; part: boolean;
  each: RemedySince[];
  all: { was: NonNullable<RemedyWas["all"]>; state: Since; now: { cases: number; kept: number } } | null;
  /** Month by month in this log, also before they were proposed where it goes back that far; empty for a log of one month. */
  months: SinceMonth[];
}

/** How it stands now beside how it was: better or worse only beyond chance. */
function stateOf(was: { cases: number; kept: number }, now: { cases: number; kept: number }, goal = COME_ABOUT): Since {
  if (now.cases < FEWEST_SINCE) return "early";
  if (now.kept >= goal * now.cases) return "done";
  if (!was.cases || !beyondLuck(now.kept, now.cases, was.kept, was.cases)) return now.cases < FOR_NO_CHANGE ? "early" : "same";
  return now.kept * was.cases > was.kept * now.cases ? "better" : "worse";
}

/** The change as it was proposed, whatever limit it has now. */
export const asProposed = (remedy: Remedy): Remedy => remedy.was?.amount === undefined ? remedy : { ...remedy, amount: remedy.was.amount, unit: remedy.was.unit };
/** Those proposed with a log that ended before this one does. */
export const proposedBefore = (remedies: readonly Remedy[], end: number): Remedy[] => remedies.filter(({ was }) => was !== undefined && was.until < end);

const MOST_MONTHS = 12;
/** What came of the changes proposed before this log's end, by the log they were proposed with, the latest first. */
export function* sinceSlices({ chains, running, counts, end, schedule }: SinceBasis, remedies: readonly Remedy[], clock: LogClock): Slices<SinceTold[]> {
  const before = proposedBefore(remedies, end), logs = [...new Set(before.map(({ was }) => was!.until))].sort((a, b) => b - a), told: SinceTold[] = [], first = flatSpan(chains.table)?.[0] ?? end;
  for (const until of logs) {
    const own = before.filter(({ was }) => was!.until === until), each: RemedySince[] = [], every: (Times | null)[] = [];
    for (const stored of own) {
      const remedy = asProposed(stored), was = stored.was!, other = hasLimit(remedy) && (was.hours !== undefined) !== (schedule !== null);
      const limits = { limit: hasLimit(remedy) ? remedyLimit(remedy, schedule)?.seconds ?? 0 : 0, within: was.within ?? 0 }, times = other ? null : yield* timesSlices(chains, running, remedy, limits, { from: first - 1, end });
      every.push(times);
      if (!times) { each.push({ remedy, was, state: other ? "hours" : "gone", now: null }); continue; }
      const places = times.at.flatMap((at, place) => at > until ? [place] : []), since: Times = { at: places.map((place) => times.at[place]), kept: places.map((place) => times.kept[place]), took: places.map((place) => times.took[place]) };
      const counted = tally(since), typical = hasLimit(remedy) ? typicalOf(since) : undefined;
      const own = monthsOf([since], clock).flatMap(({ month, told: [share] }) => share && share.cases >= LATE ? [{ month, ...share }] : []), late = own.length >= MONTHS_SINCE ? own[own.length - 1] : undefined, state = stateOf(was, counted), lately = late && stateOf(was, late);
      each.push({ remedy, was, state: lately === "done" && state === "better" ? "done" : state, now: { ...counted, ...(typical === undefined ? {} : { typical }), ...(late ? { late } : {}) } });
    }
    const [{ was }] = each, whole = was.all, limit = whole && whole.changes === each.length && (was.hours !== undefined) === (schedule !== null) ? limitOf(whole, schedule)?.seconds : undefined;
    const now = limit === undefined ? null : yield* overSlices(chains, running, counts, chains.seconds, limit, { from: until, end });
    told.push({ log: was.log, until, part: was.part === true, each, all: whole && now ? { was: whole, state: stateOf(whole, now, whole.hoped / whole.cases), now } : null, months: monthsOf(every, clock) });
    yield;
  }
  return told;
}

function monthsOf(every: readonly (Times | null)[], clock: LogClock): SinceMonth[] {
  const months = new Map<string, { cases: number; kept: number }[]>();
  every.forEach((times, change) => times?.at.forEach((at, place) => {
    const month = clockDay(clock, at).slice(0, 7);
    let own = months.get(month);
    if (!own) months.set(month, own = every.map(() => ({ cases: 0, kept: 0 })));
    own[change].cases++; own[change].kept += Number(times.kept[place]);
  }));
  const listed = [...months].sort(([a], [b]) => a < b ? -1 : 1).slice(-MOST_MONTHS);
  return listed.length < 2 ? [] : listed.map(([month, own]) => ({ month, told: own.map((counted, change) => every[change] && counted.cases ? counted : null) }));
}
