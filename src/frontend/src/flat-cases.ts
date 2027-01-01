// Round LM-C66: a log's cases as flat arrays: each case's steps in order and
// when they started and ended. Two groups of cases are compared on it
// (compare.ts), and the log as opened is kept this way beside its filtered
// views (about 12 bytes an event, 20 with step starts), so the cases a filter
// left out can still be read against those it kept. Round LM-C67: so are the
// logs opened before it, to compare this year's export with last year's.

import { eventTimes } from "./attribute-breakdown";
import { amountsOfLogSlices, joinAmounts, type CaseAmounts } from "./case-amounts";
import { caseColumnSlices, caseGapSlices, joinColumns, joinGaps, type CaseColumns, type CaseGaps } from "./case-columns";
import { caseDateSlices, joinDates, type CaseDates } from "./case-dates";
import { farDateSlices } from "./far-dates";
import { eventsIn, leanLog, type LeanCases } from "./lean-cases";
import { clockWall, logClock, UTC_CLOCK, wallToInstant, type LogClock } from "./log-clock";
import { inChunks, sharedOnce, sharedSlices, SLICED_EVENTS, type Slices } from "./slices";
import { rememberRows } from "./step-columns";
import { caseSteps, findStartSource, logStarts, type StartSource } from "./step-durations";
import type { StillOpen } from "./still-open";
import { turnedDownSlices } from "./turned-down";
import type { Trace } from "./types";

export interface FlatCases {
  /** The names `steps` refers to. */
  names: readonly string[];
  ids: readonly string[];
  /** Case `c` holds the steps from offsets[c] up to offsets[c + 1]. */
  offsets: Int32Array;
  steps: Int32Array;
  /** When each step ended (ms), NaN without a readable time. */
  ends: Float64Array;
  /** When each step started (ms), NaN where not recorded; null for a log without step starts. */
  starts: Float64Array | null;
  /** Round LM-C69: each case's value in the columns that tell cases apart. */
  columns?: CaseColumns;
  /** Round LM-C164: and the cases without a value in a column. */
  gaps?: CaseGaps;
  /** Round LM-C70: and the dates it is due by. */
  dates?: CaseDates;
  /** Round LM-C94: and what it is worth. */
  amounts?: CaseAmounts;
  /** Round LM-C110: who did each step, by its place in `names`, -1 for nobody (names in small letters: people are told apart by them, not shown); absent where the log names nobody. */
  people?: { names: readonly string[]; of: Int32Array; /** Round LM-C136: as the log first writes them. */ spelled?: readonly string[] };
  /** Round LM-C110: the cases already under way when the log starts, 1 each; kept with a log whose cases are compared later. */
  begun?: Uint8Array;
  /** Round LM-C291: the cases that were turned down at their last step (turned-down.ts), 1 each. */
  turned?: Uint8Array;
}

/** `within` (far-dates.ts): times outside it stand for no date and are not read as times. */
export function* flatCaseSlices(traces: readonly Trace[], names: readonly string[], within?: readonly [number, number] | null): Slices<FlatCases> {
  const source = findStartSource(traces);
  let events = 0;
  for (const trace of traces) events += eventsIn(trace);
  const offsets = new Int32Array(traces.length + 1), steps = new Int32Array(events), ends = new Float64Array(events);
  const starts = source ? new Float64Array(events) : null;
  const near = (time: number) => within && (time < within[0] || time > within[1]) ? NaN : time;
  const known = new Map<string, number>(), spelled: string[] = [], who = new Int32Array(events).fill(-1);
  const person = (name: string | undefined) => {
    const plain = name?.trim().toLowerCase();
    if (!plain) return -1;
    let place = known.get(plain);
    if (place === undefined) { known.set(plain, place = known.size); spelled.push(name!.trim()); }
    return place;
  };
  let at = 0;
  const lean = leanLog(traces), copied = lean && source?.kind !== "lifecycle" ? copyOf(lean, source, person, near, { steps, ends, starts, who }) : null;
  yield* inChunks(traces.length, (from, to) => {
    for (let index = from; index < to; index++) {
      const trace = traces[index];
      if (copied?.(index, at)) at += eventsIn(trace);
      else if (source) for (const step of caseSteps(trace, source)) {
        steps[at] = step.activity;
        who[at] = person(trace.events[step.event].resource);
        ends[at] = near(step.end);
        starts![at++] = step.startEvent === undefined ? NaN : near(step.start);
      } else {
        const times = eventTimes(trace);
        for (let event = 0; event < times.length; event++) { steps[at] = trace.events[event].activity; who[at] = person(trace.events[event].resource); ends[at++] = near(times[event]); }
      }
      offsets[index + 1] = at;
    }
  });
  return {
    names, ids: traces.map((trace) => trace.case_id), offsets,
    steps: at < events ? steps.slice(0, at) : steps, ends: at < events ? ends.slice(0, at) : ends,
    starts: starts && at < events ? starts.slice(0, at) : starts,
    ...(known.size ? { people: { names: [...known.keys()], of: at < events ? who.slice(0, at) : who, spelled } } : {}),
  };
}

/**
 * Round NT: puts a case of a big log in at place `at` by its numbers; false where its steps are not in the order they
 * ended in, or one has no time: such a case is read as any other.
 */
function copyOf(log: LeanCases, source: Extract<StartSource, { kind: "column" }> | null, person: (name: string | undefined) => number, near: (time: number) => number, to: { steps: Int32Array; ends: Float64Array; starts: Float64Array | null; who: Int32Array }): (index: number, at: number) => boolean {
  const { instants, who: { numbers, texts }, reader } = log, begun = source && logStarts(log, source);
  /** Each name's place counted from 1, -1 for a blank one, once it was asked for. */
  const places = new Int32Array(texts.length + 1);
  return (index, at) => {
    const from = reader.starts[index], end = reader.starts[index + 1];
    if (begun) for (let event = from; event < end; event++) {
      const time = instants[event];
      if (!(event === from ? time === time : time > instants[event - 1])) return false;
    }
    for (let event = from; event < end; event++, at++) {
      to.steps[at] = reader.steps[event];
      to.ends[at] = near(instants[event]);
      if (begun) to.starts![at] = begun[event] <= instants[event] ? near(begun[event]) : NaN;
      const number = numbers === null ? 0 : numbers[event];
      if (number) to.who[at] = (places[number] ||= person(texts[number - 1]) + 1 || -1) > 0 ? places[number] - 1 : -1;
    }
    return true;
  };
}

const casesRead = sharedSlices<FlatCases>();

/** Round LM-C69: the cases of a log's traces with their columns, far dates left out, as every view reads them; read once. Round NA: also by views that ask at the same time. */
export const casesOfLogSlices = (traces: readonly Trace[], names: readonly string[]): Slices<FlatCases> => casesRead(traces, [], () => readCases(traces, names));

/** Round PC: the same as another thread read them (sent-table.ts); the amounts are read here, for the columns or by now. */
export function* takeCasesOfLog(traces: readonly Trace[], names: readonly string[], sent: Omit<FlatCases, "names" | "ids" | "amounts">): Slices<void> {
  const flat: FlatCases = { ...sent, names, ids: traces.map((trace) => trace.case_id), amounts: yield* amountsOfLogSlices(traces, names) };
  rememberRows(flat, traces);
  casesRead.tell(traces, [], flat);
}

function* readCases(traces: readonly Trace[], names: readonly string[]): Slices<FlatCases> {
  const far = yield* farDateSlices(traces);
  const flat = yield* flatCaseSlices(traces, names, far?.within);
  rememberRows(flat, traces);
  const turned = yield* turnedDownSlices(traces);
  return { ...flat, ...(turned ? { turned } : {}), columns: yield* caseColumnSlices(traces), gaps: yield* caseGapSlices(traces), dates: yield* caseDateSlices(traces, logClock(traces), firstTimes(flat), lastTimes(flat)), amounts: yield* amountsOfLogSlices(traces, names) };
}

/** The last time of each case (ms), NaN without one. */
function lastTimes({ offsets, ends, ids }: FlatCases): Float64Array {
  const lasts = new Float64Array(ids.length).fill(NaN);
  for (let index = 0; index < lasts.length; index++) for (let at = offsets[index]; at < offsets[index + 1]; at++) if (!(ends[at] <= lasts[index]) && !Number.isNaN(ends[at])) lasts[index] = ends[at];
  return lasts;
}

/** The first time of each case (ms), NaN without one. */
function firstTimes({ offsets, ends, starts, ids }: FlatCases): Float64Array {
  const firsts = new Float64Array(ids.length).fill(NaN);
  for (let index = 0; index < firsts.length; index++) for (let at = offsets[index]; at < offsets[index + 1]; at++) {
    const time = starts && starts[at] <= ends[at] ? starts[at] : ends[at];
    if (!(time >= firsts[index])) firsts[index] = Number.isNaN(time) ? firsts[index] : time;
  }
  return firsts;
}

/** A log (or, `filtered`, the cases of it that were shown) kept while the app is open. */
export interface KeptLog {
  /** Names the file and how it was read (App's wholeId). */
  id: string;
  /** Its file's name, as shown. */
  name: string;
  table: FlatCases;
  clock: LogClock;
  filtered: boolean;
  /** Round LM-C358: which of its cases its file calls open (still-open.ts); null for none, absent where that was not asked. */
  stillOpen?: StillOpen | null;
}

/** Round LM-C67: the logs opened last, the latest first: this one for its filtered views, the others to compare it with. */
let kept: readonly KeptLog[] = [];
/** Logs kept beside the latest, and the events they hold together (about 20 bytes each); the last one is kept whatever its size. */
const KEPT_LOGS = 4, KEPT_EVENTS = 4_000_000;

/** The file's hash and name, the first two parts of an id: the same file read another way is not another log. */
const fileOf = (id: string) => id.split("\u0000", 2).join("\u0000");

export function keepLog(log: KeptLog): void {
  const others = kept.filter((other) => fileOf(other.id) !== fileOf(log.id) || (other.id === log.id && other.filtered !== log.filtered));
  let events = 0;
  kept = [log, ...others.filter((other, index) => { events += other.table.steps.length; return index === 0 || (index < KEPT_LOGS && events <= KEPT_EVENTS); })];
}

/** Round LM-C76: a log opened in an earlier session, behind those of this one; false where it is held already or there is no room. */
export function keepEarlierLog(log: KeptLog): boolean {
  const events = kept.slice(1).reduce((sum, other) => sum + other.table.steps.length, 0);
  if (kept.some((other) => other.name === log.name || fileOf(other.id) === fileOf(log.id)) || kept.length > KEPT_LOGS || events + log.table.steps.length > KEPT_EVENTS) return false;
  kept = [...kept, log];
  return true;
}
/** Forgets the logs held (tests start each case without any). */
export function forgetKeptLogs(): void { kept = []; }

export function keepWholeCases(id: string, table: FlatCases, name = id, clock: LogClock = UTC_CLOCK, stillOpen?: StillOpen | null): void { keepLog({ id, name, table, clock, filtered: false, ...(stillOpen === undefined ? {} : { stillOpen }) }); }
export const wholeFlatCases = (id: string | undefined): FlatCases | null => kept.find((log) => log.id === id && !log.filtered)?.table ?? null;
/**
 * Round PE: whether what is held against the log as opened may be worked out at once: a few filtered cases are few, but
 * they were held against 1.9 million events while the page stood still. `whole`: null where it is not asked.
 */
export const smallBeside = (whole: FlatCases | null): boolean => !whole || whole.steps.length < SLICED_EVENTS;
/** The logs opened before the one `id` names, the latest first. */
export const otherLogs = (id: string | undefined): readonly KeptLog[] => id === undefined ? kept : kept.filter((log) => fileOf(log.id) !== fileOf(id));

const plainName = (name: string) => name.trim().replace(/[\s_]+/g, " ").toLowerCase();

export interface JoinedLogs {
  table: FlatCases;
  /** 1 for the first log's cases, 2 for the second's. */
  sides: Uint8Array;
  /** Cases whose id is in both logs. */
  shared: number;
  /** Only one of the logs knows when steps started (its name's place): both are read by when steps ended. */
  startsLeftOut: 0 | 1 | null;
  /** The steps only the first and only the second log has (`same` not counted). */
  only: readonly [readonly string[], readonly string[]];
}

/** The other names of a step under `same`, those paired with it first, then those paired with them ("Pack" of 2023, "Pack goods" of 2024, "Packing" of 2025). */
export function sameSteps(name: string, same: readonly (readonly [string, string])[]): string[] {
  const found = [name];
  for (let at = 0; at < found.length; at++) for (const [x, y] of same) { const other = x === found[at] ? y : y === found[at] ? x : undefined; if (other !== undefined && !found.includes(other)) found.push(other); }
  return found.slice(1);
}

/**
 * Two logs' cases as one table. A step is the same in both when its name is, or differs only in case and spaces
 * ("Check credit", "CHECK_CREDIT"). The second log's times are moved to the first one's clock (its wall-clock times
 * stay), so working hours count in both as each was written. `same` pairs steps that are one under two names ("Pack",
 * "Pack goods"), whichever log has which.
 */
export function* joinLogSlices(first: { table: FlatCases; clock: LogClock }, second: { table: FlatCases; clock: LogClock }, same: readonly (readonly [string, string])[] = []): Slices<JoinedLogs> {
  const a = first.table, b = second.table, names = [...a.names];
  const exact = new Map(names.map((name, step) => [name, step])), plain = new Map<string, number[]>(), plainB = new Map<string, number>();
  for (const [name, step] of exact) plain.set(plainName(name), [...plain.get(plainName(name)) ?? [], step]);
  for (const name of b.names) plainB.set(plainName(name), (plainB.get(plainName(name)) ?? 0) + 1);
  const inB = new Set(b.steps);
  // Two names of one log that differ in case only are two steps there: neither is taken for the other log's.
  const alike = (name: string) => { const found = plain.get(plainName(name)); return found?.length === 1 && plainB.get(plainName(name)) === 1 ? found[0] : undefined; };
  const paired = (name: string) => { for (const other of sameSteps(name, same)) { const found = exact.get(other); if (found !== undefined) return found; } return undefined; };
  // Round LM-C152: a step renamed while the first log went on stands there under both names.
  const own = same.length ? a.names.map((name, at) => Math.min(at, ...sameSteps(name, same).map((other) => exact.get(other) ?? at))) : null, one = (step: number) => own && step < own.length ? own[step] : step;
  const step = b.names.map((name) => one(paired(name) ?? exact.get(name) ?? alike(name) ?? names.push(name) - 1));
  const stepsA = own?.some((step, at) => step !== at) ? a.steps.map(one) : a.steps, inA = new Set(stepsA);
  yield;
  const sizeA = a.ids.length, size = sizeA + b.ids.length, events = a.steps.length, total = events + b.steps.length;
  const offsets = new Int32Array(size + 1), steps = new Int32Array(total), ends = new Float64Array(total);
  const starts = a.starts && b.starts ? new Float64Array(total) : null, sides = new Uint8Array(size).fill(1, 0, sizeA).fill(2, sizeA);
  offsets.set(a.offsets); steps.set(stepsA); ends.set(a.ends); starts?.set(a.starts!);
  const oneClock = first.clock === second.clock || (first.clock.utc && second.clock.utc);
  const moved = (time: number) => oneClock || Number.isNaN(time) ? time : wallToInstant(first.clock, clockWall(second.clock, time).getTime());
  yield* inChunks(b.ids.length, (from, to) => {
    for (let index = from; index < to; index++) {
      offsets[sizeA + index + 1] = events + b.offsets[index + 1];
      for (let at = b.offsets[index]; at < b.offsets[index + 1]; at++) {
        steps[events + at] = step[b.steps[at]]; ends[events + at] = moved(b.ends[at]);
        if (starts) starts[events + at] = moved(b.starts![at]);
      }
    }
  });
  const people = a.people && b.people ? joinPeople(a.people, b.people) : undefined;
  const marked = (one: Uint8Array | undefined, other: Uint8Array | undefined) => { if (!one && !other) return undefined; const both = new Uint8Array(size); if (one) both.set(one); if (other) both.set(other, sizeA); return both; };
  const begun = marked(a.begun, b.begun), turned = marked(a.turned, b.turned);
  const ids = new Set(a.ids), usedByB = new Set([...inB].map((id) => step[id]));
  return {
    table: { names, ids: [...a.ids, ...b.ids], offsets, steps, ends, starts, columns: joinColumns(a.columns, b.columns), gaps: joinGaps(a.gaps, b.gaps, sizeA, b.ids.length), dates: joinDates(a.dates, b.dates, moved), amounts: joinAmounts(a.amounts, b.amounts), ...(people ? { people } : {}), ...(begun ? { begun } : {}), ...(turned ? { turned } : {}) }, sides, shared: b.ids.reduce((sum, id) => sum + (ids.has(id) ? 1 : 0), 0),
    startsLeftOut: a.starts && !b.starts ? 0 : b.starts && !a.starts ? 1 : null,
    only: [[...inA].filter((id) => !usedByB.has(id)).map((id) => names[id]), [...usedByB].filter((id) => !inA.has(id)).map((id) => names[id])],
  };
}

/** Who did the steps of two logs, one after the other. */
function joinPeople(a: NonNullable<FlatCases["people"]>, b: NonNullable<FlatCases["people"]>): NonNullable<FlatCases["people"]> {
  const names = [...a.names], spelled = [...a.spelled ?? a.names], known = new Map(names.map((name, place) => [name, place])), place = b.names.map((name, at) => known.get(name) ?? (spelled.push(b.spelled?.[at] ?? name), names.push(name) - 1)), of = new Int32Array(a.of.length + b.of.length);
  of.set(a.of);
  b.of.forEach((who, at) => { of[a.of.length + at] = who < 0 ? -1 : place[who]; });
  return { names, of, spelled };
}

/** Round LM-C71: several logs' cases as one table, each log's after those of the one before it, on the first one's clock. */
export interface LogsTogether {
  table: FlatCases;
  /** Where each log's cases end. */
  until: readonly number[];
  /** When each log ends (ms), NaN without a time. */
  ends: readonly number[];
  /** The steps no other of the logs has. */
  only: readonly (readonly string[])[];
  /** Round LM-C73: the steps another of the logs has and this one has not. */
  lacks: readonly (readonly string[])[];
}

export function* togetherSlices(logs: readonly { table: FlatCases; clock: LogClock }[], same: readonly (readonly [string, string])[] = []): Slices<LogsTogether> {
  let table = logs[0].table;
  const until = [table.ids.length];
  for (const log of logs.slice(1)) { ({ table } = yield* joinLogSlices({ table, clock: logs[0].clock }, log, same)); until.push(table.ids.length); }
  const ends: number[] = [], used: Set<number>[] = [];
  let at = 0;
  for (const last of until) {
    const steps = new Set<number>();
    let end = NaN;
    for (; at < table.offsets[last]; at++) { steps.add(table.steps[at]); if (!(table.ends[at] <= end) && !Number.isNaN(table.ends[at])) end = table.ends[at]; }
    ends.push(end); used.push(steps);
    yield;
  }
  const any = new Set(used.flatMap((steps) => [...steps]));
  return { table, until, ends, lacks: used.map((steps) => [...any].filter((step) => !steps.has(step)).map((step) => table.names[step])), only: used.map((steps, own) => [...steps].filter((step) => used.every((others, log) => log === own || !others.has(step))).map((step) => table.names[step])) };
}

/** The first and last time in a table (ms), or null without any. */
export const flatSpan = (table: FlatCases): readonly [number, number] | null => spanOf(table, [], () => readSpan(table));
const spanOf = sharedOnce<FlatCases, readonly [number, number] | null>();

function readSpan(table: FlatCases): readonly [number, number] | null {
  let first = Infinity, last = -Infinity;
  for (const time of table.ends) { if (time < first) first = time; if (time > last) last = time; }
  if (table.starts) for (const time of table.starts) if (time < first) first = time;
  return first <= last ? [first, last] : null;
}
