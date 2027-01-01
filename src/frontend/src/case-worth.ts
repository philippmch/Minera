// Round LM-C95: where the money is. The amounts of the cases (case-amounts.ts)
// were added up by value and by group; the questions a purchase or claims
// desk asks next are where they stand: which steps the unfinished cases are
// at and what those are worth, how much waits between two steps on an average
// day, how much came in each month, and which paths the large ones take.

import type { SpanMeasure } from "./attribute-breakdown";
import { amountCell, amountFigures, amountKey, type AmountFigures, type ChosenAmount } from "./case-amounts";
import { stepOfDate } from "./case-dates";
import { RUNNING, STOPPED, runningCaseSlices, stalledCasesOf } from "./case-target";
import { flatSpan, type FlatCases } from "./flat-cases";
import { edgeKey } from "./layout";
import { OPEN_ROWS, unendedSlices } from "./open-steps";
import { onlyOpen, openWords } from "./still-open";
import { hours, type SheetTable } from "./sheet-export";
import { hiddenKey, inChunks, sharedSlices, type Slices } from "./slices";
import { middleOf } from "./timing-overview";
import { END, START, type Trace } from "./types";
import type { WorkOverTime, WorkSplit } from "./work-over-time";

/** The unfinished cases that got as far as one step. */
export interface StepStanding {
  activity: string;
  /** Their places in the table, those there longest first. */
  cases: number[];
  /** How long each has been there when the log ends (seconds). */
  since: number[];
  /** Those there longer than nearly all cases that went on from it needed: probably stuck, or given up. */
  long: number;
  /** Round LM-C253: which of `cases` those are, in the same order. */
  late?: readonly boolean[];
  /** Typically, and the longest. */
  median: number;
  max: number;
  worth: AmountFigures | null;
  /** Round LM-C187: those for which the step has started and not ended, where there are such (open-steps.ts). */
  ongoing?: number;
  /** Round LM-C299: those with steps in the file that nobody has done yet (still-open.ts). */
  undone?: number;
  /** Round LM-C287: those with a date of theirs still ahead as the log ends ("Due back"), which one, and that what it is for is not done yet. */
  ahead?: { label: string; cases: number };
}

/** Where fewer than this share of the cases get to an end, there is none to stand short of (as open-cases.ts has it). */
const FEWEST_FINISHED = 0.01;

/**
 * The step each unfinished case is at when the log ends: one most cases go on from (`running`, runningCaseSlices).
 * The steps with the most money first, or with the most cases; empty for a log whose cases have no end to get to.
 * Where most cases stop long before the log ends, that is how they go (`mostStop` of open-cases.ts), and only those that
 * may still go on are listed: of BPIC 2012's applications 79% were "unfinished", the 3,429 declined at once among them.
 */
export function standingSlices(table: FlatCases, running: Uint8Array, end: number, measure: SpanMeasure, amount: ChosenAmount | null): Slices<StepStanding[]> {
  // Round NA: worked out once for the views that ask for it.
  return findStandingOf(table, [running, end, measure, ...amountKey(amount)], () => findStanding(table, running, end, measure, amount));
}
const findStandingOf = sharedSlices<StepStanding[]>();

/**
 * Round LM-C252: the same of the cases a filter keeps, which of them are unfinished being asked of the log as opened: of the 53 invoices kept
 * because they wait for their goods receipt none goes on, so by themselves they all ended where they stand, and nothing was said of it.
 */
export function* standingKeptSlices(whole: FlatCases, { table, running, end }: { table: FlatCases; running: Uint8Array; end: number }, measure: SpanMeasure, amount: ChosenAmount | null): Slices<StepStanding[]> {
  const all = yield* runningCaseSlices(whole), kept = yield* runningKeptOf(table, [whole, all, running], () => runningKept(whole, all, table, running));
  return yield* findStandingOf(table, [kept, end, measure, ...amountKey(amount)], () => findStanding(table, kept.running, end, measure, amount, haveEnds(whole, all), kept.stalled));
}
const runningKeptOf = sharedSlices<{ running: Uint8Array; stalled: ReadonlySet<number> }>();
/** Of the cases a filter keeps, how each stands in the log as opened (runningCaseSlices); null where nothing says when a case is over. */
export function* keptStateSlices(whole: FlatCases, { table, running }: { table: FlatCases; running: Uint8Array }): Slices<Uint8Array | null> {
  const all = yield* runningCaseSlices(whole);
  return haveEnds(whole, all) ? (yield* runningKeptOf(table, [whole, all, running], () => runningKept(whole, all, table, running))).running : null;
}
/**
 * Round LM-C273: the cases a filter keeps, each still running or over as the log as opened says it, for whether they are in time: of 26 grants kept
 * because their answer is overdue "92% finish by their Decision due", as among themselves they all end where they wait.
 */
export function* casesInWholeSlices<C extends { table: FlatCases; running: Uint8Array }>(whole: FlatCases | null | undefined, cases: C): Slices<C> {
  const states = whole ? yield* keptStateSlices(whole, cases) : null;
  return states ? { ...cases, running: states } : cases;
}
const haveEnds = (whole: FlatCases, running: Uint8Array) => onlyOpen() || running.reduce((sum, state) => sum + Number(state === 0), 0) >= FEWEST_FINISHED * whole.ids.length;

/** From this part of the cases kept on, unfinished ones are what was filtered for, and their durations are only how long they have taken so far. */
export const ALL_STAND = 0.95;
/** Whether (nearly) all of the cases a filter keeps are unfinished in the log as opened. */
export function* keptUnfinishedSlices(whole: FlatCases, ids: readonly string[]): Slices<boolean> {
  if (ids.length > whole.ids.length) return false;
  const all = yield* runningCaseSlices(whole), kept = new Set<string>();
  if (!haveEnds(whole, all)) return false;
  yield* inChunks(ids.length, (from, to) => { for (let index = from; index < to; index++) kept.add(ids[index]); });
  let open = 0;
  yield* inChunks(whole.ids.length, (from, to) => { for (let index = from; index < to; index++) if (all[index] && kept.has(whole.ids[index])) open++; });
  return kept.size > 0 && open >= ALL_STAND * kept.size;
}

/** A case a filter has cut short is read as it stands now. */
function* runningKept(whole: FlatCases, all: Uint8Array, table: FlatCases, running: Uint8Array): Slices<{ running: Uint8Array; stalled: ReadonlySet<number> }> {
  const places = new Map<string, number>(), kept = running.slice(), waiting = yield* stalledCasesOf(whole), stalled = new Set<number>();
  yield* inChunks(table.ids.length, (from, to) => { for (let index = from; index < to; index++) places.set(table.ids[index], index); });
  yield* inChunks(whole.ids.length, (from, to) => { for (let index = from; index < to; index++) {
    const place = places.get(whole.ids[index]);
    if (place !== undefined && Object.is(whole.ends[whole.offsets[index + 1] - 1], table.ends[table.offsets[place + 1] - 1])) { kept[place] = all[index]; if (waiting.has(index)) stalled.add(place); }
  } });
  return { running: kept, stalled };
}

function* findStanding(table: FlatCases, running: Uint8Array, end: number, measure: SpanMeasure, amount: ChosenAmount | null, /** Whether it is known that cases get to an end. */ ending = false, waiting?: ReadonlySet<number>): Slices<StepStanding[]> {
  const size = table.ids.length, { offsets, ends, steps } = table, since = new Float64Array(size).fill(NaN), at = new Map<number, number[]>();
  let timed = 0, unfinished = 0, stopped = 0;
  for (const state of running) if (state === STOPPED) stopped++;
  yield* inChunks(size, (from, to) => {
    for (let index = from; index < to; index++) {
      let last = -1;
      for (let place = offsets[index]; place < offsets[index + 1]; place++) if (!Number.isNaN(ends[place]) && (last < 0 || ends[place] >= ends[last])) last = place;
      if (last < 0) continue;
      timed++;
      if (!running[index]) continue;
      unfinished++;
      if (running[index] === STOPPED && 2 * stopped > size) continue;
      since[index] = end > ends[last] ? measure(ends[last], end) : 0;
      const own = at.get(steps[last]);
      if (own) own.push(index); else at.set(steps[last], [index]);
    }
  });
  if (!ending && !onlyOpen() && timed - unfinished < FEWEST_FINISHED * timed) return [];
  // Round LM-C252: 53 invoices that wait 18 days for what takes one were none of them there "longer than usual".
  const ahead = yield* stillAhead(table, end, [...at.values()].flat());
  const rows: StepStanding[] = [], unended = yield* unendedSlices(table, end), stalled = waiting ?? (yield* stalledCasesOf(table, end));
  for (const [step, cases] of at) {
    yield;
    cases.sort((a, b) => since[b] - since[a] || a - b);
    const worth = amount && amountFigures(cases.map((index) => amount.values[index]));
    const late = cases.map((index) => running[index] === STOPPED || stalled.has(index));
    const ongoing = unended ? cases.reduce((sum, index) => sum + Number(unended[index] === 1), 0) : 0, undone = unended ? cases.reduce((sum, index) => sum + Number(unended[index] === OPEN_ROWS), 0) : 0;
    const due = ahead ? cases.reduce((sum, index) => sum + Number(ahead.holds(index)), 0) : 0;
    rows.push({ ...(ongoing ? { ongoing } : {}), ...(undone ? { undone } : {}), ...(due ? { ahead: { label: ahead!.label, cases: due } } : {}), activity: table.names[step], cases, since: cases.map((index) => since[index]), long: late.reduce((sum, own) => sum + Number(own), 0), late, median: middleOf(Float64Array.from(cases, (index) => since[index]).sort()), max: since[cases[0]], worth });
  }
  const total = (row: StepStanding) => row.worth?.total ?? 0;
  return rows.sort((a, b) => total(b) - total(a) || b.cases.length - a.cases.length || a.activity.localeCompare(b.activity));
}

/** The cases, and the part of the unfinished ones, whose day must be ahead for it to be said. */
const FEWEST_AHEAD = 5, PART_AHEAD = 0.05;
/** The date most of the unfinished cases still have ahead of them, without those that have done what it is for. */
function* stillAhead({ dates, names, offsets, steps }: FlatCases, end: number, cases: readonly number[]): Slices<{ label: string; holds: (index: number) => boolean } | null> {
  let best: { label: string; holds: (index: number) => boolean; cases: number } | null = null;
  for (const date of dates?.values() ?? []) {
    yield;
    const { label, at } = date, step = stepOfDate(date, { names, offsets, steps }), done = step === null ? -1 : names.indexOf(step);
    const holds = (index: number) => { if (!(at[index] > end)) return false; for (let place = offsets[index]; place < offsets[index + 1]; place++) if (steps[place] === done) return false; return true; };
    const held = cases.reduce((sum, index) => sum + Number(holds(index)), 0);
    if (held > (best?.cases ?? 0)) best = { label, holds, cases: held };
  }
  return best && best.cases >= Math.max(FEWEST_AHEAD, PART_AHEAD * cases.length) ? best : null;
}
/**
 * Round LM-C287: " 141 of them have their “Due back” still ahead." Of a costume house's hires "324 cases have got no further than a step most cases go
 * on from" sounded as if they were stuck, when nearly half are out with the customers and not due yet.
 */
export function aheadWords(rows: readonly StepStanding[]): string {
  const { cases } = standingTotal(rows), ahead = rows.reduce((sum, row) => sum + (row.ahead?.cases ?? 0), 0), label = rows.find((row) => row.ahead)?.ahead!.label;
  if (!ahead) return "";
  return ahead === cases ? cases === 1 ? ` Its “${label}” is still ahead.` : ` All of them have their “${label}” still ahead.` : ` ${ahead.toLocaleString("en-US")} of them ${ahead === 1 ? "has its" : "have their"} “${label}” still ahead.`;
}

/** Round LM-C187: where they are: "12 cases (4%) have got no further than a step most cases go on from". Round LM-C278: `last`: of cases that last until something ends them (lasting.ts), "still go on". */
export function standingWords(rows: readonly StepStanding[], last = false): string {
  const { cases } = standingTotal(rows), ongoing = rows.reduce((sum, row) => sum + (row.ongoing ?? 0), 0), one = cases === 1;
  if (last) return `still ${one ? "goes" : "go"} on`;
  // Round LM-C357: the file holds open cases alone (open-list.ts), at whichever step they stand.
  if (onlyOpen()) return `${one ? "is" : "are"} still open`;
  // Round LM-C299: or the file has steps of theirs that nobody has done yet (still-open.ts).
  const undone = rows.reduce((sum, row) => sum + (row.undone ?? 0), 0);
  if (!ongoing && !undone) return `${one ? "has" : "have"} got no further than a step most cases go on from`;
  const ways = [...(undone ? [openWords(one)] : []), ...(ongoing ? [`${one ? "is" : "are"} at a step that has not ended`] : []), ...(ongoing + undone < cases ? ["have got no further than one most cases go on from,"] : [])];
  return ways.length > 2 ? `${ways[0]}, ${ways[1]}, or ${ways[2]}` : ways.join(", or ");
}

/** All of them together: the cases, and what they are worth. */
export function standingTotal(rows: readonly StepStanding[]): { cases: number; long: number; worth: number; carrying: number } {
  return rows.reduce((sum, row) => ({ cases: sum.cases + row.cases.length, long: sum.long + row.long, worth: sum.worth + (row.worth?.total ?? 0), carrying: sum.carrying + (row.worth?.cases ?? 0) }), { cases: 0, long: 0, worth: 0, carrying: 0 });
}

/** Round LM-C126: the case whose step is the last of the log has "just arrived" there, not been there for "0 seconds". */
export const stoodFor = (seconds: number, duration: (seconds: number) => string): string => seconds < 1 ? "just arrived" : duration(seconds);

export function standingTable(rows: readonly StepStanding[], amount: string | null, working: boolean, /** What usually comes next for cases at some places, in words. */ next: ((cases: readonly number[]) => string) | null = null): SheetTable {
  const unit = working ? "working hours" : "hours";
  return {
    name: "Unfinished cases",
    columns: [{ header: "Step they are at" }, { header: "Cases", kind: "count" }, { header: "Longer than usual", kind: "count" }, { header: `Median time there (${unit})`, kind: "hours" }, { header: `Longest there (${unit})`, kind: "hours" }, ...(amount ? [{ header: `${amount}, total` }] : []), ...(next ? [{ header: "Usually comes next" }] : [])],
    rows: rows.map((row) => [row.activity, row.cases.length, row.long, hours(row.median), hours(row.max), ...(amount ? [row.worth?.cases ? amountCell(row.worth.total) : null] : []), ...(next ? [next(row.cases) || null] : [])]),
  };
}

/** What the cases waiting at a step, or between two, are worth on an average day of the log. */
export interface TiedUp {
  /** What the cases in progress on an average day are worth. */
  all: number;
  /** By step: from reaching it to the case's next step. */
  steps: ReadonlyMap<string, number>;
  /** By "from\u0000to": from the end of one to the start (without step starts: the end) of the next. */
  waits: ReadonlyMap<string, number>;
}

/** The column of a sheet of waits, or of stays, that says it. */
export interface TiedColumn { label: string; tied: TiedUp; }
export const tiedHeader = (label: string) => `${label} waiting there on an average day`;

/**
 * Each case's amount for as long as it waits, over the length of the log: 10,000 waiting for 3 days in a log of 30 is
 * 1,000 on an average day. On the calendar, whatever hours the page counts: the money waits at night too.
 * Round LM-C281: a case still open (`cases`) waits at its last step until the log ends, as "Cases in progress" counts it:
 * cars parked until today counted for nothing at the step they stand at.
 */
export function tiedUpSlices(table: FlatCases, amount: ChosenAmount | null, cases?: { running: Uint8Array; end: number | null }): Slices<TiedUp | null> {
  // Round NA: worked out once for the views that ask for it.
  return addTiedUpOf(table, [...amountKey(amount), cases?.running, cases?.end], () => addTiedUp(table, amount, cases));
}
const addTiedUpOf = sharedSlices<TiedUp | null>();

function* addTiedUp(table: FlatCases, amount: ChosenAmount | null, cases?: { running: Uint8Array; end: number | null }): Slices<TiedUp | null> {
  const span = flatSpan(table);
  if (!amount || amount.difference || !span) return null;
  const { offsets, ends, steps, starts, names, ids } = table, { values } = amount, until = cases?.running.includes(RUNNING) ? Math.max(span[1], cases.end ?? span[1]) : span[1], length = until - span[0], count = names.length;
  if (length <= 0) return null;
  // Round LM-C96: what is left of money in and out ties nothing up where it is as often below nothing.
  let above = 0, below = 0;
  for (const value of values) if (value > 0) above += value; else if (value < 0) below -= value;
  if (below > 0.1 * above) return null;
  const byStep = new Float64Array(count), byPair = new Map<number, number>();
  let all = 0;
  yield* inChunks(ids.length, (from, to) => {
    for (let index = from; index < to; index++) {
      const worth = values[index];
      if (Number.isNaN(worth)) continue;
      let before = -1, first = Infinity, last = -Infinity;
      for (let at = offsets[index]; at < offsets[index + 1]; at++) {
        if (Number.isNaN(ends[at])) continue;
        const start = starts && starts[at] <= ends[at] ? starts[at] : ends[at];
        if (start < first) first = start;
        if (ends[at] > last) last = ends[at];
        if (before >= 0 && start > ends[before]) {
          const held = worth * (start - ends[before]) / length, pair = steps[before] * count + steps[at];
          byStep[steps[before]] += held;
          byPair.set(pair, (byPair.get(pair) ?? 0) + held);
        }
        before = at;
      }
      if (before >= 0 && cases?.running[index] === RUNNING && until > last) { byStep[steps[before]] += worth * (until - last) / length; last = until; }
      if (last > first) all += worth * (last - first) / length;
    }
  });
  return { all, steps: new Map(names.map((name, step) => [name, byStep[step]])), waits: new Map([...byPair].map(([pair, held]) => [`${names[Math.floor(pair / count)]}\u0000${names[pair % count]}`, held])) };
}

/** What the cases on each path and at each step of the Process map are worth, a case once however often it takes the path. */
export interface MapWorth { edges: ReadonlyMap<string, number>; nodes: ReadonlyMap<number, number>; total: number; }

/** `hidden`: activities the map leaves off, its paths running through them. */
export const mapWorthSlices = (traces: readonly Trace[], values: Float64Array, hidden?: ReadonlySet<number>): Slices<MapWorth> =>
  mapWorthOf(traces, [values, hiddenKey(hidden)], () => addMapWorth(traces, values, hidden));
const mapWorthOf = sharedSlices<MapWorth>();

function* addMapWorth(traces: readonly Trace[], values: Float64Array, hidden?: ReadonlySet<number>): Slices<MapWorth> {
  const edges = new Map<string, number>(), nodes = new Map<number, number>(), key = new Map<number, string>();
  let total = 0, most = 0;
  for (const trace of traces) for (const event of trace.events) if (event.activity > most) most = event.activity;
  yield;
  const wide = most + 3, own = (step: number) => step === START ? most + 1 : step === END ? most + 2 : step;
  yield* inChunks(traces.length, (from, to) => {
    for (let index = from; index < to; index++) {
      const worth = values[index];
      if (Number.isNaN(worth)) continue;
      total += worth;
      const paths = new Set<number>(), steps = new Set<number>();
      let before: number = START;
      const go = (step: number) => {
        const path = own(before) * wide + own(step);
        if (!paths.has(path)) {
          paths.add(path);
          let name = key.get(path);
          if (name === undefined) key.set(path, name = edgeKey(before, step));
          edges.set(name, (edges.get(name) ?? 0) + worth);
        }
        before = step;
      };
      for (const { activity } of traces[index].events) {
        if (hidden?.has(activity)) continue;
        go(activity);
        if (!steps.has(activity)) { steps.add(activity); nodes.set(activity, (nodes.get(activity) ?? 0) + worth); }
      }
      go(END);
    }
  });
  return { edges, nodes, total };
}

/** What the cases of each period of Work over time are worth, in all and (`parts`) by the value it is split by. */
export interface WorthOverTime {
  /** Those started, those finished in the period, and those in progress at some time of it. */
  started: Float64Array;
  finished: Float64Array;
  open: Float64Array;
  /** By period and part, flat as WorkSplit's events; null where a case's value changes along it, or without a split. */
  parts: { started: Float64Array; open: Float64Array } | null;
}

export function worthOverTime(work: WorkOverTime, values: Float64Array, split?: WorkSplit | null): WorthOverTime {
  const size = work.buckets.length, count = split?.caseParts ? split.parts : 0;
  const started = new Float64Array(size), finished = new Float64Array(size), change = new Float64Array(size + 1);
  const own = new Float64Array(size * count), changes = new Float64Array((size + 1) * count);
  for (let at = 0; at < work.caseOf.length; at++) {
    // Round LM-C280: a case still open when the log ends is not finished by its last event.
    const worth = values[work.caseOf[at]], from = work.caseRanges[2 * at], to = work.goingOn?.open[work.caseOf[at]] === 1 ? size : work.caseRanges[2 * at + 1];
    if (Number.isNaN(worth)) continue;
    // Round LM-C259: a case may have begun before what is shown, or go on after it.
    const first = Math.max(0, from), end = Math.min(size, to + 1);
    if (from >= 0) started[from] += worth;
    if (to < size) finished[to] += worth;
    change[first] += worth; change[end] -= worth;
    if (!count) continue;
    const part = split!.caseParts![at];
    if (from >= 0) own[from * count + part] += worth;
    changes[first * count + part] += worth; changes[end * count + part] -= worth;
  }
  if (work.goingOn) for (const place of work.before ?? []) if (work.goingOn.open[place] === 1 && !Number.isNaN(values[place])) change[0] += values[place];
  if (count) for (const [place, part] of split!.before ?? []) if (!Number.isNaN(values[place])) changes[part] += values[place];
  const summed = (cells: Float64Array, wide: number) => {
    const sums = new Float64Array(size * wide), largest = new Float64Array(wide);
    for (let at = 0; at < sums.length; at++) {
      const part = at % wide, sum = (at >= wide ? sums[at - wide] : 0) + cells[at];
      largest[part] = Math.max(largest[part], Math.abs(sum));
      // Adding and taking away again leaves 0.000000003 where nothing is.
      sums[at] = Math.abs(sum) < 1e-9 * largest[part] ? 0 : sum;
    }
    return sums;
  };
  return { started, finished, open: summed(change, 1), parts: count ? { started: own, open: summed(changes, count) } : null };
}
