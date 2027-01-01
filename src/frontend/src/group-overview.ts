// Round LM-C67: every group of cases side by side. "Which region is slow, and
// at what" took a comparison per region (compare.ts sets one group against the
// others). Here each value of a column, each month the cases started in, each
// person has a row: how long its cases take, and how that time is made up of
// the times between steps, so the row that waits at one step stands out.

import { alikeGroupsSlices, type Asked } from "./alike-groups";
import type { SpanMeasure } from "./attribute-breakdown";
import { amountCell, amountShare, amountFigures, type AmountFigures, type ChosenAmount } from "./case-amounts";
import { carriedOverSlices } from "./carried-over";
import { BEFORE, SINCE, spanHoldsSlices } from "./as-soon";
import { caseSpanSlices, type CaseGroup } from "./case-groups";
import { MET, MISSED, RUNNING, targetDoes, targetGoal, targetHead, targetLateHead, targetShareHead, type CaseTarget, type TargetCount, type TargetResult } from "./case-target";
import { AN_END, averagesApart, brokenShare, endedEarly, gapWords, goesOnLater, HELD_BESIDE, inFull, meansDiffer, QUESTIONS, reasonsText, saysItAll, sharesApart, texts, timeWords, type ComparisonText, type GroupName, type Told } from "./compare";
import { errorsAmong } from "./chance";
import { doingSentences, doingTable, groupDoingsSlices, type GroupDoings } from "./group-doings";
import { farApart, farGaps, howFarSlices, type FarApart, type FarCounts } from "./how-far";
import { brokenApart, brokenSince, smallShare } from "./broken-rules";
import { ruleWords, type CaseRule, type RuleResult } from "./case-rules";
import type { FlatCases } from "./flat-cases";
import { leastGap } from "./least-gap";
import { numbersOf } from "./number-list";
import { oddPeriods, oddText } from "./odd-period";
import { largestGroups } from "./smaller-groups";
export { OVERVIEW_GROUPS } from "./smaller-groups";
import { TO_COME } from "./log-parts";
import { endBoardSentences, endBoardTables, type EndBoard } from "./how-they-end";
import { hours, type SheetTable } from "./sheet-export";
import { shareText } from "./share-words";
import type { Trace } from "./types";
import { inChunks, wholly, type Slices } from "./slices";
import { partedTimesWalk, type TimePart } from "./step-spans";
import { groupOwnSteps, ownStepsSlices, ownStepsTable, type OwnSteps } from "./own-steps";
import { middleOf } from "./timing-overview";
import { underWaySlices } from "./under-way";
import { valueByLogSentence, valueByLogTable, type ValueByLog } from "./value-by-log";
import { ascending } from "./sorted";

export interface OverviewTime {
  /** The time between two steps, or (null) the time step `to` itself takes. */
  from: number | null;
  to: number;
  /** Seconds an average case of the whole log spends on it. */
  perCase: number;
  /** Round LM-C111: a piece of a wait other steps go on beside (`waits`), told as that wait instead. */
  piece?: true;
}

export interface OverviewRow {
  name: GroupName;
  /** The group's id in its grouping. */
  id: string;
  cases: number;
  /** Round QX: where not all of its cases are held beside the others', how many it has. */
  whole?: number;
  /** Cases with a duration, and theirs (seconds). */
  timed: number;
  median: number;
  mean: number;
  p90: number;
  /** The average duration less that of all the other cases (seconds; NaN without other cases). */
  gap: number;
  /** That difference is beyond chance. */
  apart: boolean;
  /** Seconds an average case spends at each of `times`. */
  perCase: Float64Array;
  /** What it spends at each of `times`, then of `waits`, less what the other cases spend. */
  gaps: Float64Array;
  /** Which of those differences are beyond chance. */
  notable: readonly boolean[];
  /** Round LM-C68: its cases still running when the log ends. */
  running: number;
  /** A period with so many of them that its cases read shorter than they will be: no finding is told of it. */
  unfinished: boolean;
  /** Round LM-C124: and that not for those still running, but because many may go on from where cases may end. */
  recent?: true;
  /** Round LM-C152: a period told no findings of, as many of its cases are in the log only because they were still open when its time began. */
  early?: true;
  /** Round QB: that because the log lacks the first steps of many of its cases, which were under way when it begins. */
  halfway?: true;
  /** How many of its cases kept each target. */
  targets: readonly TargetCount[];
  /** Round LM-C110: and each rule, and whether it breaks that more or less often than the other cases beyond chance. */
  rules: readonly (TargetCount & { apart: boolean })[];
  /** Round LM-C122: its cases that are over, those that end with each of `ends`, and whether that is more or less often than the other cases beyond chance. */
  ends: EndCounts & { apart: readonly boolean[] };
  /** Round LM-C165: how far its cases get, and where that is beyond chance beside the other cases. */
  far?: FarCounts & { apart: FarApart; others: FarCounts };
  /** Round QD: they get as far as cases as likely to be in the group do. */
  sameFar?: true;
  /** Round LM-C94: what its cases are worth. */
  amount?: AmountFigures;
  /** The first day of a period ("2025-03-01"). */
  from?: string;
}

/** Round LM-C122: cases that are over, and how many of them end with each of some steps. */
export interface EndCounts { over: number; cases: readonly number[]; }

/** Round LM-C68: the period from which on cases take longer or shorter than before. */
export interface OverviewChange {
  /** The period's place among the rows, and its first day. */
  row: number;
  from: string;
  cases: readonly [number, number];
  /** Average durations before it and from it on (seconds). */
  mean: readonly [number, number];
  /** Of the times and waits (`timeOf`): what an average case spends from then on less what it spent before, those that make up the change first. */
  reasons: readonly { time: number; gap: number }[];
  /** Round SU: the rows its figures leave out, odd periods of all cases (odd-period.ts). */
  odd?: readonly number[];
}

export interface GroupOverview {
  names: readonly string[];
  /** In the order given (periods), else the groups with the longest average first. */
  rows: OverviewRow[];
  /** All the log's cases. */
  all: { cases: number; whole?: number; median: number; mean: number; p90: number; running: number; targets: readonly TargetCount[]; rules: readonly TargetCount[]; ends: EndCounts; amount?: AmountFigures };
  /** Where time goes, those the groups differ most at first. */
  times: OverviewTime[];
  /** Round LM-C111: where steps go on side by side, the time each takes from the one it waits for. They overlap, so they are told and not added up. */
  waits: OverviewTime[];
  /** Round SL: the steps the groups go through, or repeat, more or less often than the others (group-doings.ts). */
  doings?: GroupDoings;
  /** Groups left out for having fewer cases than those shown. */
  more: number;
  /** Round SN: the last row is that many more groups together. */
  smaller?: number;
  /** Some case is in several of the groups. */
  overlap: boolean;
  /** The ids of the groups that stand out, the one that matters most first: each beside the cases of none of those before it. */
  standOut: readonly string[];
  started: boolean;
  /** Round LM-C68: the targets the cases are held to (LM-C69: several). */
  targets: readonly CaseTarget[];
  /** Round LM-C110: the rules some case shown breaks. */
  rules: readonly CaseRule[];
  /** Round LM-C122: the steps cases end with, the most common first (ENDS_SHOWN at most); none when all end alike or the groups are the ends. */
  ends: readonly number[];
  /** Round LM-C165: where cases leave off all along the way: its steps, all the cases, and the same groups with only the cases that get to an end. Theirs are then the durations and times of the rows and of `all`, the groups that stand out and since when they changed. */
  far?: { steps: readonly number[]; all: FarCounts; ended: GroupOverview | null };
  /** Round LM-C94: the amount added up for each group. */
  amount?: string;
  /** Round QD: groups by a value of single steps, some of which stand out from all the cases only as cases of many steps come to more of them. */
  asManySteps?: true;
  /** Round QE: groups by a value of single steps at whose own steps it takes longer or shorter than at the same ones of others, the one that makes most of a difference first (own-steps.ts). */
  ownSteps?: readonly { name: GroupName; found: OwnSteps }[];
  /** The groups are periods or logs that follow each other. */
  inOrder: boolean;
  /** Round QX: of logs: only the cases that had the same chance in each are held side by side: what a reader is to know of that. */
  beside?: string;
  /** Round QX: of logs: the kinds of cases that take longer or shorter than the others in some of them only (value-by-log.ts), and the logs' names in the order of their figures. */
  kinds?: { found: readonly ValueByLog[]; logs: readonly string[] };
  /** Of periods: when cases began to take longer or shorter, if they did. */
  change: OverviewChange | null;
  /** Round LM-C123: of the steps cases end with: how many do, since when more, and which (how-they-end.ts). */
  board?: EndBoard;
}

/** Groups told in a sentence at most. */
const STAND_OUTS = 4;
/** Round OQ: times and waits looked at, those the groups differ most at. */
const MOST_TIMES = 5000;
/** Round QE: times a row is marked at on the page. */
const CELLS = 8;
/** Ends shown side by side at most, and told in a sentence. */
const ENDS_SHOWN = 6, ENDS_TOLD = 2;
/** A period reads short when this share of its cases is still running. */
const UNFINISHED = 0.1;

/** What the cases are held to and by, for an overview of them. */
export interface OverviewHeld { /** Round SL: whether what the groups do differently is asked for. */ doings?: true; running?: Uint8Array | null; /** Round LM-C124: how likely each case goes on after all (`laterCaseSlices`). */ later?: ArrayLike<number> | null; targets?: readonly TargetResult[]; rules?: readonly RuleResult[]; amount?: ChosenAmount | null; /** Round LM-C122: the groups are the steps cases end with. */ byEnd?: boolean; /** Round LM-C165: the only cases looked at. */ only?: (index: number) => boolean; /** Round OX: when the log was made. */ end?: number; /** Round QX: of logs in order: these are the cases that had the same chance in each (every-beside.ts), so those still running make none read shorter than another. */ fair?: boolean; /** Round QX: too few of the logs are long enough to be held against another: none is. */ untold?: boolean; /** Round QD: the cases, to hold groups by a value of single steps against cases as likely to come to it. */ traces?: readonly Trace[]; }

/**
 * Round OZ: which cases a group holds, asked of the log once. Who worked on a case is read from its events, and the page stood
 * still for a second while each of twelve people was asked again for the cases' amounts (190,000 cases, 1.4 million events).
 */
function askedOnce(holds: (index: number) => boolean, size: number): (index: number) => boolean {
  const known = new Uint8Array(size);
  return (index) => (known[index] || (known[index] = holds(index) ? 1 : 2)) === 1;
}

export function* groupOverviewSlices(table: FlatCases, groups: readonly CaseGroup[], measure: SpanMeasure, inOrder: boolean,
  held: OverviewHeld = {}): Slices<GroupOverview | null> {
  const still = held.running ?? null, targets = held.targets ?? [], amount = held.amount ?? null, rules = (held.rules ?? []).filter(({ kept }) => kept.missed > 0);
  const size = table.ids.length, count = table.names.length;
  // Round SN: those left over can be a row of their own (smaller-groups.ts).
  const smaller = groups.find((group) => group.smaller), picked = [...largestGroups(groups.filter((group) => group !== smaller)), ...(smaller ? [smaller] : [])];
  const shown = picked.map((group) => ({ ...group, holds: askedOnce(group.holds, size) }));
  // The last place stands for every case, in a group or not.
  const every = shown.length, cases = new Int32Array(every + 1), running = new Int32Array(every + 1), coming = new Float64Array(every + 1), kept = Array.from({ length: every + 1 }, () => targets.map(({ ended }): TargetCount => ({ met: 0, missed: 0, ...(ended ? { ended } : {}) }))), ruled = Array.from({ length: every + 1 }, () => rules.map(() => ({ met: 0, missed: 0 }))); let overlap = false;
  const durations: number[][] = Array.from({ length: every + 1 }, () => []), endedWith = Array.from({ length: held.byEnd ? 0 : every + 1 }, () => new Int32Array(count)), over = new Int32Array(every + 1);
  // Each case's time, for groups that share cases (see `besideThose`).
  const spans = new Float64Array(size).fill(NaN);
  interface Entry { from: number | null; to: number; /** Of each group's cases, then of all, seconds spent on it in all, and their squares. */ sum: Float64Array; squares: Float64Array; part: TimePart; }
  const walk = yield* partedTimesWalk(table, measure);
  // Round OQ: a website of 3,500 pages has 495,000 ways from one to the next: an entry's figures stand in lists all entries share, not in two of its own.
  const width = every + 1, entries = new Map<number, number>(), keys: number[] = [], parts: TimePart[] = [], touched: number[] = [], own: number[] = [];
  let entrySums = new Float64Array(64 * width), entrySquares = new Float64Array(64 * width), inCase = new Float64Array(64), lastCase = new Int32Array(64).fill(-1);
  const grown = <T extends Float64Array | Int32Array>(list: T, into: T): T => { into.set(list); return into; };
  const waitKey = (count + 1) * (count + 1);
  yield* inChunks(size, (lower, upper) => {
    for (let index = lower; index < upper; index++) {
      if (held.only && !held.only(index)) continue;
      own.length = 0;
      for (let group = 0; group < every; group++) if (shown[group].holds(index)) own.push(group);
      if (own.length > 1) overlap = true;
      own.push(every);
      const seconds = walk(index, (from, to, _shown, spent, part) => {
        const key = (part === "wait" ? waitKey : 0) + (from ?? count) * (count + 1) + to;
        let entry = entries.get(key);
        if (entry === undefined) {
          entries.set(key, entry = keys.length);
          keys.push(key);
          parts.push(part);
          if (entry === lastCase.length) { entrySums = grown(entrySums, new Float64Array(2 * entrySums.length)); entrySquares = grown(entrySquares, new Float64Array(2 * entrySquares.length)); inCase = grown(inCase, new Float64Array(2 * entry)); lastCase = grown(lastCase, new Int32Array(2 * entry).fill(-1)); }
        }
        if (lastCase[entry] !== index) { lastCase[entry] = index; inCase[entry] = 0; touched.push(entry); }
        inCase[entry] += spent;
      });
      for (const group of own) {
        cases[group]++;
        if (held.later) coming[group] += held.later[index];
        if (still?.[index] === RUNNING) running[group]++;
        else if (endedWith.length && table.offsets[index + 1] > table.offsets[index]) { over[group]++; endedWith[group][table.steps[table.offsets[index + 1] - 1]]++; }
        for (let place = 0; place < targets.length; place++) { const did = targets[place].met[index]; if (did === MET) kept[group][place].met++; else if (did === MISSED) kept[group][place].missed++; }
        for (let place = 0; place < rules.length; place++) { const did = rules[place].met[index]; if (did === MET) ruled[group][place].met++; else if (did === MISSED) ruled[group][place].missed++; }
        if (!Number.isNaN(seconds)) { durations[group].push(seconds); spans[index] = seconds; }
        for (const entry of touched) { entrySums[entry * width + group] += inCase[entry]; entrySquares[entry * width + group] += inCase[entry] * inCase[entry]; }
      }
      touched.length = 0;
    }
  });
  const timed = durations.map((values) => values.length);
  if (!timed[every]) return null;
  yield;
  const figures = durations.map((values) => {
    const sorted = ascending(values), rank = (share: number) => sorted.length ? sorted[Math.ceil(share * sorted.length) - 1] : NaN;
    let sum = 0, squares = 0;
    for (const value of sorted) { sum += value; squares += value * value; }
    return { median: middleOf(sorted), p90: rank(0.9), mean: sorted.length ? sum / sorted.length : NaN, sum, squares };
  });
  yield;
  // Many rows hold a difference of three standard errors by chance now and then.
  const errors = every > 12 ? 4 : every > 4 ? 3.5 : 3;
  const cellErrors = Math.max(errors, errorsAmong(every * CELLS));
  // Periods whose cases have not all finished read short: they are shown, but neither told nor set against the others.
  // Round LM-C152: and those of before the log's time hold their slow cases only.
  const carried = inOrder && shown.some((group) => group.from) ? yield* carriedOverSlices(yield* caseSpanSlices(table, measure), table) : null;
  const many = (places: Int32Array | undefined | null, place: number) => !!places && places.reduce((sum, index) => sum + (shown[place].holds(index) ? 1 : 0), 0) >= UNFINISHED * Math.max(1, cases[place]);
  const underWay = inOrder && shown.some((group) => group.from) ? yield* underWaySlices(table) : null;
  const halfway = shown.map((_, place) => many(underWay?.cases, place)), early = halfway.map((cut, place) => cut || many(carried?.cases, place));
  const unfinished = shown.map((_, group) => early[group] || held.untold === true || inOrder && !held.fair && (running[group] >= UNFINISHED * cases[group] && running[group] > 0 || coming[group] > 0 && coming[group] >= TO_COME * cases[group]));
  const finished = (values: ArrayLike<number>) => { let sum = values[every]; for (let group = 0; group < every; group++) if (unfinished[group]) sum -= values[group]; return sum; };
  const finishedTimed = finished(timed);
  const against = (group: number, sum: ArrayLike<number>, squares: ArrayLike<number>, bar: number, over = finished(sum), overSquares = finished(squares)) => {
    const own = unfinished[group] ? 0 : 1, others = finishedTimed - own * timed[group], rest = over - own * sum[group];
    return {
      gap: timed[group] && others ? sum[group] / timed[group] - rest / others : NaN,
      apart: own === 1 && averagesApart(sum[group], squares[group], timed[group], rest, overSquares - squares[group], others, bar),
    };
  };
  // Where the groups differ most, weighed by their cases.
  const spreads = new Float64Array(keys.length);
  yield* inChunks(keys.length, (from, to) => { for (let entry = from; entry < to; entry++) {
    const at = entry * width, average = entrySums[at + every] / timed[every];
    let total = 0;
    for (let group = 0; group < every; group++) if (timed[group]) total += Math.abs(entrySums[at + group] - average * timed[group]);
    spreads[entry] = total;
  } });
  const spent = (entry: number) => entrySums[entry * width + every], those = [...keys.keys()].filter((entry) => spent(entry) > 0);
  // Round OQ: the first few thousand of them hold all that sets groups apart: each group was held against the others at every one of 495,000, for 7 s.
  const least = those.length > MOST_TIMES ? ascending(those.map((entry) => spreads[entry]))[those.length - MOST_TIMES] : 0;
  yield;
  const all = those.filter((entry) => spreads[entry] >= least).sort((a, b) => spreads[b] - spreads[a] || spent(b) - spent(a)).slice(0, MOST_TIMES).map((entry): Entry => {
    const at = entry * width, key = keys[entry] % waitKey, from = Math.floor(key / (count + 1));
    return { from: from === count ? null : from, to: key % (count + 1), sum: entrySums.slice(at, at + width), squares: entrySquares.slice(at, at + width), part: parts[entry] };
  });
  const added = all.filter(({ part }) => part !== "wait"), waits = all.filter(({ part }) => part === "wait"), ranked = [...added, ...waits];
  yield;
  // Round LM-C122: how the cases of each end, but where more of them still run than of the others: what ends quickly came first there.
  const everyEnd = endedWith.length ? [...endedWith[every].keys()].filter((step) => endedWith[every][step] >= AN_END * Math.max(1, over[every])) : [], endErrors = errorsAmong(everyEnd.length * every);
  const endApart = (group: number, step: number) => !unfinished[group] && !endedEarly([running[group], running[every] - running[group]], [cases[group], cases[every] - cases[group]])
    && sharesApart(endedWith[group][step], over[group], endedWith[every][step] - endedWith[group][step], over[every] - over[group], endErrors);
  const commonest = [...everyEnd].sort((a, b) => endedWith[every][b] - endedWith[every][a] || a - b), telling = new Set(everyEnd.length > ENDS_SHOWN ? commonest.filter((step) => shown.some((_, group) => endApart(group, step))) : []);
  const listed = new Set([...commonest.filter((step) => telling.has(step)), ...commonest.filter((step) => !telling.has(step))].slice(0, ENDS_SHOWN)), ends = everyEnd.length > 1 ? commonest.filter((step) => listed.has(step)) : [];
  const endCounts = (group: number): EndCounts => ({ over: over[group], cases: ends.map((step) => endedWith[group][step]) });
  const sums = figures.map((item) => item.sum), squares = figures.map((item) => item.squares);
  // Round ON: what the finished groups have of each entry is added up once, not anew for every group (17,000 paths, 12 months).
  const ofFinished = ranked.map((entry) => [finished(entry.sum), finished(entry.squares)] as const);
  const rowOf = (group: CaseGroup, index: number): OverviewRow => {
    const parts = ranked.map((entry, at) => against(index, entry.sum, entry.squares, cellErrors, ...ofFinished[at]));
    // Round RT: a case still running may only have kept to a rule once it ends, so those told by then are all broken: that sets them apart from nothing.
    const noneKept = group.id === "\u0000running";
    return {
      name: group.name, id: group.id, cases: cases[index], timed: timed[index], median: figures[index].median, mean: figures[index].mean, p90: figures[index].p90, ...against(index, sums, squares, errors),
      perCase: Float64Array.from(added, (entry) => timed[index] ? entry.sum[index] / timed[index] : NaN), gaps: Float64Array.from(parts, (part) => part.gap), notable: parts.map((part) => part.apart),
      running: running[index], unfinished: unfinished[index], ...(early[index] ? { early: true as const, ...(halfway[index] ? { halfway: true as const } : {}) } : unfinished[index] && running[index] < UNFINISHED * cases[index] ? { recent: true as const } : {}), targets: kept[index], rules: ruled[index].map((own, place) => ({ ...own, apart: !(noneKept && !own.met) && brokenApart(own, { met: ruled[every][place].met - own.met, missed: ruled[every][place].missed - own.missed }, every * rules.length) })), ends: { ...endCounts(index), apart: ends.map((step) => endApart(index, step)) }, ...(amount ? { amount: amountFigures(amount.values, group.holds) } : {}), ...(group.from ? { from: group.from } : {}),
    };
  };
  const rows: OverviewRow[] = [];
  for (let index = 0; index < every; index++) { if (cases[index] > 0) rows.push(rowOf(shown[index], index)); yield; }
  // Round QD: every machine's cases took longer "than the other cases": those of many steps come to more of them.
  const got = (index: number) => still![index] === 0 || inOrder && !held.fair && still![index] === RUNNING;
  // Round LM-C165: phones "take 6.7 hours less" where only more of them leave off before the long waits.
  const far = held.byEnd || !every ? null : yield* howFarSlices(table, still, every + 1, (index, into) => { for (let group = 0; group < every; group++) if (shown[group].holds(index)) into(group); if (!held.only || held.only(index)) into(every); }, measure);
  const isOver = (index: number) => still?.[index] !== RUNNING && table.offsets[index + 1] > table.offsets[index], met = (result: { met: ArrayLike<number> }): Asked => (index) => result.met[index] === MET ? 1 : result.met[index] === MISSED ? 0 : NaN;
  const asked: Asked[] = [(index) => spans[index], ...(far ? [(index: number) => still![index] === RUNNING ? NaN : Number(got(index))] : []), ...ends.map((step): Asked => (index) => isOver(index) ? Number(table.steps[table.offsets[index + 1] - 1] === step) : NaN), ...rules.map(met), ...targets.map(met)];
  const alike = overlap && !inOrder && held.traces ? yield* alikeGroupsSlices(held.traces, count, shown, asked, errors, held.only) : null, onlySteps = new Set<string>();
  if (alike) for (const row of rows) {
    const from = shown.findIndex(({ id }) => id === row.id) * asked.length, endsFrom = from + (far ? 2 : 1), rulesFrom = endsFrom + ends.length, targetsFrom = rulesFrom + rules.length;
    if (!alike[from]) { if (row.apart) onlySteps.add(row.id); row.apart = false; row.notable = row.notable.map(() => false); }
    if (far && !alike[from + 1]) row.sameFar = true;
    row.ends = { ...row.ends, apart: row.ends.apart.map((apart, place) => apart && alike[endsFrom + place] === 1) };
    row.rules = row.rules.map((own, place) => ({ ...own, apart: own.apart && alike[rulesFrom + place] === 1 }));
    row.targets = row.targets.map((own, place) => alike[targetsFrom + place] ? own : { ...own, alike: true });
  }
  // One slow group makes all the others shorter "than the other cases": the one that explains most is told first, and
  // the next beside what is left without it.
  const standOut: string[] = [];
  let left = { cases: finishedTimed, sum: finished(sums), squares: finished(squares) };
  let change = inOrder && !overlap ? findChange(shown, rows, { timed, sums, squares }, ranked) : null;
  if (change && change.mean[1] < change.mean[0]) {
    // Round OX: cases are no quicker where the slow ones are only not over yet.
    const sides = shown.map((group, place) => { const row = rows.findIndex(({ id }) => id === group.id); return row < 0 || unfinished[place] ? -1 : row < change!.row ? BEFORE : SINCE; }), only = held.only;
    const side = numbersOf(Int8Array, spans, (seconds, index) => { if (Number.isNaN(seconds)) return -1; const place = shown.findIndex((group) => group.holds(index)); return place < 0 ? -1 : sides[place]; });
    if (!(yield* spanHoldsSlices(change.mean[1] - change.mean[0], table, (index) => side[index], held.end, measure, only ? (_index, _table, cut) => !cut : undefined, still ? (index) => still[index] === RUNNING : undefined))) change = null;
  }
  const turned = change ? shown.findIndex((group) => group.id === rows[change.row].id) : -1;
  const waiting = new Set([...shown.keys()].filter((group) => !unfinished[group] && (!alike || alike[group * asked.length] === 1)));
  // Round LM-C193: groups that share cases (tags) are looked at among the cases in none of those told before: "software takes
  // 20 hours less" was only that few of its cases hold "laptop", the tag that takes longer.
  const told: CaseGroup[] = [];
  let beside: { timed: Float64Array; sums: Float64Array; squares: Float64Array } | null = null;
  function* besideThose(): Slices<void> {
    const own = { timed: new Float64Array(every), sums: new Float64Array(every), squares: new Float64Array(every) };
    left = { cases: 0, sum: 0, squares: 0 };
    yield* inChunks(size, (lower, upper) => {
      for (let index = lower; index < upper; index++) {
        const seconds = spans[index];
        if (Number.isNaN(seconds) || told.some((group) => group.holds(index))) continue;
        left.cases++; left.sum += seconds; left.squares += seconds * seconds;
        for (const group of waiting) if (shown[group].holds(index)) { own.timed[group]++; own.sums[group] += seconds; own.squares[group] += seconds * seconds; }
      }
    });
    beside = own;
  }
  while (standOut.length < STAND_OUTS) {
    let best = -1, most = 0;
    for (const group of waiting) {
      const own: { timed: ArrayLike<number>; sums: ArrayLike<number>; squares: ArrayLike<number> } = beside ?? { timed, sums, squares };
      const mine = own.timed[group], sum = own.sums[group], others = left.cases - mine;
      if (!averagesApart(sum, own.squares[group], mine, left.sum - sum, left.squares - own.squares[group], others, errors)) continue;
      const gap = sum / mine - (left.sum - sum) / others, weight = Math.abs(gap) < leastGap(table) ? 0 : gap * gap * mine * others / left.cases;
      // Told is how it compares with all other cases, so that has to go the same way.
      if (beside && !(rows.find((row) => row.id === shown[group].id)!.gap * gap > 0)) continue;
      // Once a change is told, a month that is slow or quick like the others on its side of it is no news.
      if (change && Math.sign(gap) === Math.sign(change.mean[1] - change.mean[0]) * (group < turned ? -1 : 1)) continue;
      if (weight > most) { best = group; most = weight; }
    }
    if (best < 0) break;
    standOut.push(shown[best].id);
    waiting.delete(best);
    // A case in several groups cannot be taken out of the rest from sums alone.
    if (overlap && !inOrder) { told.push(shown[best]); if (standOut.length < STAND_OUTS) yield* besideThose(); }
    else if (!overlap) left = { cases: left.cases - timed[best], sum: left.sum - sums[best], squares: left.squares - squares[best] };
  }
  // Round QE: a slow machine whose cases come to many others as well is slow at its own steps.
  const atOwn = inOrder || held.only || !held.traces ? null : yield* ownStepsSlices(table, held.traces, measure, shown, { errors: errorsAmong(QUESTIONS * every) });
  const ownSteps = (atOwn ?? []).map(({ group, found }) => ({ name: shown[group].name, found }));
  const { median, mean, p90 } = figures[every];
  // Round LM-C166: of periods too; those of their cases that still run make a period read short, as they do elsewhere.
  const ended = far ? yield* groupOverviewSlices(table, shown.map((group) => ({ ...group, holds: (index: number) => got(index) && group.holds(index) })), measure, inOrder, { byEnd: true, only: got, ...(held.traces ? { traces: held.traces } : {}), ...(held.end === undefined ? {} : { end: held.end }), ...(inOrder ? held.fair ? { fair: true } : { running: still, later: held.later } : {}) }) : null;
  if (far) for (const row of rows) {
    const group = shown.findIndex(({ id }) => id === row.id), all = far.groups[every], own = far.groups[group], less = (a: readonly number[], b: readonly number[]) => a.map((count, step) => count - b[step]), others = { of: less(all.of, own.of), came: less(all.came, own.came), past: less(all.past, own.past), left: less(all.left, own.left), took: [] };
    const apart = farApart(own, others, sharesApart, every), none = (list: readonly boolean[]) => list.map(() => false);
    row.far = { ...own, others, apart: row.sameFar ? { came: none(apart.came), left: none(apart.left) } : apart };
  }
  // A case left at the second step was not quick: beside each other stand the times of those that get to an end.
  if (ended) for (const row of rows) {
    const own = ended.rows.find(({ id }) => id === row.id), none = () => new Float64Array(ended.times.length).fill(NaN);
    Object.assign(row, own ? { timed: own.timed, median: own.median, mean: own.mean, p90: own.p90, gap: own.gap, apart: own.apart, perCase: own.perCase, gaps: own.gaps, notable: own.notable, unfinished: row.unfinished || own.unfinished }
      : { timed: 0, median: NaN, mean: NaN, p90: NaN, gap: NaN, apart: false, perCase: none(), gaps: none(), notable: Array.from(none(), () => false) });
  }
  const doings = held.doings && !held.byEnd ? yield* groupDoingsSlices(table, still, shown, unfinished, new Set(far?.steps), held.only) : null;
  const since = ended?.change && rows.findIndex(({ id }) => id === ended.rows[ended.change!.row].id);
  if (!inOrder) rows.sort((a, b) => Number(a.id === smaller?.id) - Number(b.id === smaller?.id) || (Number.isNaN(b.mean) ? -1 : b.mean) - (Number.isNaN(a.mean) ? -1 : a.mean));
  return {
    ...(ownSteps.length ? { ownSteps } : {}), ...(doings ? { doings } : {}),
    ...(far ? { far: { steps: far.steps, all: far.groups[every], ended } } : {}),
    names: table.names, rows, all: { cases: held.only ? cases[every] : size, ...(ended ? { median: ended.all.median, mean: ended.all.mean, p90: ended.all.p90 } : { median, mean, p90 }), running: running[every], targets: kept[every], rules: ruled[every], ends: endCounts(every), ...(amount ? { amount: amountFigures(amount.values) } : {}) }, ends, ...(amount ? { amount: amount.label } : {}), targets: targets.map((result) => result.target), rules: rules.map((result) => result.rule), inOrder, change: ended ? ended.change && { ...ended.change, row: since! } : change, more: smaller ? 0 : groups.length - shown.length, ...(smaller ? { smaller: smaller.smaller! } : {}), overlap, ...((ended ? ended.asManySteps : rows.some(({ id, gap }) => onlySteps.has(id) && gap > 0)) ? { asManySteps: true as const } : {}), standOut: ended ? ended.standOut : standOut, started: table.starts !== null,
    times: ended ? ended.times : added.map((entry) => ({ from: entry.from, to: entry.to, perCase: entry.sum[every] / timed[every], ...(entry.part ? { piece: true as const } : {}) })),
    waits: ended ? ended.waits : waits.map((entry) => ({ from: entry.from, to: entry.to, perCase: entry.sum[every] / timed[every] })),
  };
}

/** Round QX: the logs with how many cases each has, and what all of those are worth, where only some of them are held side by side. `holds`: which are each log's, by its id. */
export function withWholeLogs(overview: GroupOverview, holds: ReadonlyMap<string, (index: number) => boolean>, size: number, amount: ChosenAmount | null, note: string): GroupOverview {
  const cases = (own: (index: number) => boolean) => { let count = 0; for (let index = 0; index < size; index++) if (own(index)) count++; return count; }, worth = (own?: (index: number) => boolean) => amount ? { amount: amountFigures(amount.values, own) } : {};
  return { ...overview, beside: note, rows: overview.rows.map((row) => { const own = holds.get(row.id)!; return { ...row, whole: cases(own), ...worth(own) }; }), all: { ...overview.all, whole: cases((index) => [...holds.values()].some((own) => own(index))), ...worth() } };
}

export const groupOverview = (table: FlatCases, groups: readonly CaseGroup[], measure: SpanMeasure, inOrder = false, held: OverviewHeld = {}): GroupOverview | null =>
  wholly(groupOverviewSlices(table, groups, measure, inOrder, held));

/** Periods on each side of a change, at least; and the share of them that lie on their own side of the middle. */
const CHANGE_PERIODS = 2, CHANGE_HELD = 0.8;
/** Round LM-C194: that share where the periods on the wrong side are of so few cases that luck puts them there, the standard errors that is judged by, and how many more the change must have then. */
const MOSTLY_HELD = 2 / 3, OF_LUCK = 3, SURER = 0.5;

/**
 * Round SR: of a log of half a year whatever changed in its last full month was told of nowhere, as two months must show it: a paint shop's housings came back six
 * times as often in June, and "what got worse lately" is what a log is opened for. One period by itself is enough where the difference is beyond anything the
 * `LAST_AFTER` or more before it did: so many times what the furthest of them lies off their average, with so many more standard errors, and of no fewer cases than this part of a usual one.
 */
const LAST_AFTER = 4, BEYOND_ALL = 3, LAST_SURER = 1.5, AS_MANY = 0.5;

/** Where a row of periods is best parted in two: its place, and the cases and average durations before it and from it on. */
export interface ChangePoint { at: number; cases: readonly [number, number]; mean: readonly [number, number]; }

/**
 * The split of a row of periods (cases, sums and sums of squares of their durations) that explains most of how the
 * durations vary, when the two sides differ by `errors` standard errors and by a tenth or more, and the periods keep to
 * their side, so that one odd month is not a change; else null. `wide` says which differences are worth telling:
 * a minute of cases that take ten, and (round LM-C149) a fifth of a machine's rounds of one or two. `last`: whether the last
 * period may be a side of its own, where it is higher ("more": its slow cases may not be over yet) or either way.
 */
export function changePoint(timed: readonly number[], sums: readonly number[], squares: readonly number[], errors = 4,
  wide = (before: number, after: number) => Math.abs(after - before) >= Math.max(Math.min(60, 0.2 * before), 0.1 * before), last: "more" | "either" | null = null): ChangePoint | null {
  const size = timed.length, total = (values: readonly number[], from: number, to: number) => { let sum = 0; for (let at = from; at < to; at++) sum += values[at]; return sum; };
  let best = 0, most = 0;
  for (let at = CHANGE_PERIODS; at <= size - CHANGE_PERIODS; at++) {
    const before = total(timed, 0, at), after = total(timed, at, size);
    if (!before || !after) continue;
    const gap = total(sums, at, size) / after - total(sums, 0, at) / before, weight = gap * gap * before * after / (before + after);
    if (weight > most) { best = at; most = weight; }
  }
  const lately = last && lastByItself();
  if (lately) return lately;
  if (!best) return null;
  const sides = (values: readonly number[]) => [total(values, 0, best), total(values, best, size)] as const;
  const cases = sides(timed), sum = sides(sums), square = sides(squares), mean = [sum[0] / cases[0], sum[1] / cases[1]] as const, gap = mean[1] - mean[0];
  if (!wide(mean[0], mean[1]) || !meansDiffer(sum[0], square[0], cases[0], sum[1], square[1], cases[1], errors)) return null;
  // A period of few cases (the days of a month just begun) is no witness either way.
  const middle = (mean[0] + mean[1]) / 2, few = total(timed, 0, size) / size / 4;
  const holds = (from: number, to: number, side: number) => {
    let own = 0, all = 0;
    for (let at = from; at < to; at++) if (timed[at] > few) { all++; if (Math.sign(sums[at] / timed[at] - middle) === side) own++; }
    return all >= CHANGE_PERIODS && (own >= CHANGE_HELD * all || own >= MOSTLY_HELD * all && byLuck(from, to, side));
  };
  /**
   * Round LM-C194: of some fifty claims a month three in ten are 7 one month and 17 the next. That "Region South" has had 29% refused
   * since August, 11% before, was not told for the one month of 16%. The periods on the wrong side must be within luck of
   * their own side's average, and the change must be there without the period that speaks for it most.
   */
  const byLuck = (from: number, to: number, side: number): boolean => {
    if (!meansDiffer(sum[0], square[0], cases[0], sum[1], square[1], cases[1], errors + SURER)) return false;
    const own = from ? 1 : 0, other = 1 - own, spread = Math.max(0, square[own] / cases[own] - mean[own] * mean[own]);
    let strongest = from, most = -Infinity;
    for (let at = from; at < to; at++) {
      if (timed[at] > few && Math.sign(sums[at] / timed[at] - middle) !== side && Math.abs(sums[at] / timed[at] - mean[own]) > OF_LUCK * Math.sqrt(spread / timed[at])) return false;
      const part = side * (sums[at] - middle * timed[at]);
      if (part > most) { most = part; strongest = at; }
    }
    const left = cases[own] - timed[strongest], rest = sum[own] - sums[strongest];
    return left > 0 && wide(own ? mean[0] : rest / left, own ? rest / left : mean[1]) && Math.sign(rest / left - mean[other]) === side && meansDiffer(sum[other], square[other], cases[other], rest, square[own] - squares[strongest], left, OF_LUCK);
  };
  return holds(0, best, -Math.sign(gap)) && holds(best, size, Math.sign(gap)) ? { at: best, cases, mean } : null;

  /** Round SR: the last period, where parting it off explains more than any other split. */
  function lastByItself(): ChangePoint | null {
    const at = size - 1, before = total(timed, 0, at), after = timed[at];
    if (at < LAST_AFTER || !before || after < AS_MANY * before / at) return null;
    const mean = [total(sums, 0, at) / before, sums[at] / after] as const, gap = mean[1] - mean[0];
    if (gap * gap * before * after / (before + after) <= most || last === "more" && gap < 0 || !wide(mean[0], mean[1])) return null;
    if (!meansDiffer(total(sums, 0, at), total(squares, 0, at), before, sums[at], squares[at], after, errors + LAST_SURER)) return null;
    const usual = before / at / 4;
    for (let one = 0; one < at; one++) if (timed[one] > usual && BEYOND_ALL * Math.abs(sums[one] / timed[one] - mean[0]) > Math.abs(gap)) return null;
    return { at, cases: [before, after], mean };
  }
}

/** Round SU: how far from what comes before and after it a period must be to be an odd one. */
const A_SPELL = 0.2;
/**
 * Since when the cases of a row of periods take longer or shorter (four standard errors: every split was tried), and the
 * times between steps that make up the difference.
 */
function findChange(shown: readonly CaseGroup[], rows: readonly OverviewRow[], durations: { timed: readonly number[]; sums: readonly number[]; squares: readonly number[] },
  times: readonly { from: number | null; sum: Float64Array; squares: Float64Array; part: TimePart }[]): OverviewChange | null {
  const every = rows.map((row, at) => ({ row, at, group: shown.findIndex((group) => group.id === row.id) })).filter(({ row }) => !row.unfinished && row.timed > 0 && row.from);
  const pick = (values: readonly number[]) => every.map(({ group }) => values[group]), odd = oddPeriods({ timed: pick(durations.timed), sums: pick(durations.sums), squares: pick(durations.squares) }, (usual) => A_SPELL * usual), left = every.filter((_, at) => !odd.includes(at)), usable = left.length < 4 ? every : left;
  const total = (values: ArrayLike<number>, from: number, to: number) => { let sum = 0; for (let at = from; at < to; at++) sum += values[usable[at].group]; return sum; };
  const own = (values: readonly number[]) => usable.map(({ group }) => values[group]), found = changePoint(own(durations.timed), own(durations.sums), own(durations.squares), undefined, undefined, "more");
  if (!found) return null;
  const { at: best, cases, mean } = found, gap = mean[1] - mean[0], sides = (values: ArrayLike<number>) => [total(values, 0, best), total(values, best, usable.length)] as const;
  const gaps = times.map((time, index) => {
    const spent = sides(time.sum), spread = sides(time.squares);
    return { time: index, from: time.from, part: time.part, /* Round SV: nobody did it before, or nobody does since: newStepOrigin in change-origins.ts says what that comes to. */ turned: !spent[0] || !spent[1], gap: spent[1] / cases[1] - spent[0] / cases[0], apart: meansDiffer(spent[0], spread[0], cases[0], spent[1], spread[1], cases[1], 4) };
  }).filter((time) => time.part !== "piece"), later = goesOnLater(gaps);
  const reasons = gaps.filter((time) => time.apart && (time.turned || later(time)) && Math.sign(time.gap) === Math.sign(gap) && Math.abs(time.gap) >= 0.1 * Math.abs(gap)).sort((a, b) => Math.abs(b.gap) - Math.abs(a.gap)).slice(0, 2).filter((_, place, [most]) => !place || !saysItAll(most.gap, gap)).map(({ time, gap }) => ({ time, gap }));
  return { row: usable[best].at, from: usable[best].row.from!, cases, mean, reasons, ...(usable.length < every.length ? { odd: odd.map((at) => every[at].at) } : {}) };
}

/** The times that make up a row's difference from the other cases: those beyond chance that go its way, a tenth of it or more. */
export function rowReasons({ times }: Pick<GroupOverview, "times">, row: OverviewRow, most = 2): number[] {
  if (!row.apart) return [];
  return [...row.gaps.keys()].filter((index) => row.notable[index] && !times[index]?.piece && Math.sign(row.gaps[index]) === Math.sign(row.gap) && Math.abs(row.gaps[index]) >= 0.1 * Math.abs(row.gap))
    .sort((a, b) => Math.abs(row.gaps[b]) - Math.abs(row.gaps[a])).slice(0, most);
}

/** Round SL: "13 hours longer: 3.8 days more … and 1.7 days more …" leaves out what it is less 5.8 days of: the largest time that goes the other way, where that is as much as the difference or more. */
export function rowBesides({ times }: Pick<GroupOverview, "times">, row: OverviewRow, told: readonly number[]): number | null {
  if (!told.length) return null;
  const [most] = [...row.gaps.keys()].filter((index) => row.notable[index] && index < times.length && !times[index].piece && row.gaps[index] * row.gap < 0).sort((a, b) => Math.abs(row.gaps[b]) - Math.abs(row.gaps[a]));
  return most !== undefined && Math.abs(row.gaps[most]) >= Math.abs(row.gap) ? most : null;
}

/** The time a place in a row's `gaps` or a change's reasons stands for. */
export const timeOf = ({ times, waits }: Pick<GroupOverview, "times" | "waits">, index: number): OverviewTime => times[index] ?? waits[index - times.length];

/** "3.7 days more between “Check” and “Ship”". */
export const reasonWords = (overview: GroupOverview, row: OverviewRow, index: number, duration: (seconds: number) => string): string =>
  `${gapWords([row.gaps[index], 0], duration)} ${timeWords(timeOf(overview, index), overview.names)}`;

/** A period as a sentence names it: "Jun 2025", "the week of 3 Mar". */
export const sinceName = (row: OverviewRow): string => row.name.since ?? row.name.short;

/** "Since Jun 2025 cases take 24 hours shorter: 30 hours on average, 2.2 days before. They spend 24 hours less between …"; null without a change. */
export const changeSentence = (overview: GroupOverview, duration: (seconds: number) => string): ComparisonText[] | null => { const told = changeTold(overview, duration); return told && inFull(told); };

/** How many times what half of the cases take at most the average is, where a few of them make it, and how little of its change that half may share. */
const MADE_BY_FEW = 4, HARDLY_MOVED = 0.1;
/** Round LM-C264: "calls take 7.2 hours longer: 11 hours on average" of calls of nine minutes, a third of whose callers ring again a day later: that half of them take as long as ever is what makes it readable. */
export const fewMake = (mean: readonly [number, number], half: readonly [number, number]): boolean => half[1] > 0 && mean[1] >= MADE_BY_FEW * half[1] && Math.abs(half[1] - half[0]) <= HARDLY_MOVED * Math.abs(mean[1] - mean[0]);
export const halfWords = (half: number, duration: (seconds: number) => string): string => ` Half of them still take ${duration(half)} or less; the average comes from those that take far longer.`;

export function changeTold(overview: GroupOverview, duration: (seconds: number) => string): Told | null {
  const { change, rows } = overview;
  if (!change) return null;
  const gap = change.mean[1] - change.mean[0];
  const where = texts(reasonsText(change.reasons.map(({ time, gap: part }) => ({ ...timeOf(overview, time), gap: part })), overview.names, duration));
  // Round LM-C264: the half of them that take no longer than that, where a few make the average (`fewMake`).
  const halves = (own: readonly OverviewRow[]) => { const timed = own.filter(({ median }) => median > 0); return timed.length ? Math.max(...timed.map(({ median }) => median)) : NaN; };
  const half = fewMake(change.mean, [halves(rows.slice(0, change.row)), halves(rows.slice(change.row))]) ? halfWords(halves(rows.slice(change.row)), duration) : "";
  return { head: [{ b: `Since ${sinceName(rows[change.row])}` }, overview.far?.ended ? " cases that get to the end take " : " cases take ", { b: `${duration(Math.abs(gap))} ${gap > 0 ? "longer" : "less"}` }, `: ${duration(change.mean[1])} on average, ${duration(change.mean[0])} before.${half}`], rest: [...where, ...texts(oddText((change.odd ?? []).map((at) => ({ name: rows[at].name.short, odd: true }))))], why: where };
}

/** The groups that stand out by how long their cases take, a sentence each; of periods, first when that changed; with a target, who keeps it. */
export function overviewSentences(overview: GroupOverview, duration: (seconds: number) => string): ComparisonText[][] {
  const { change, targets, rows } = overview, out: ComparisonText[][] = [];
  if (overview.board) return [...endBoardSentences(overview.board, overview.names), ...ruleSentences(overview)];
  const changed = changeSentence(overview, duration);
  if (changed) out.push(changed);
  // Round LM-C165: where cases leave off all along the way, how far those of each group get, and how long the ones take that get to the end.
  const far = !overview.inOrder && overview.far ? overview.far : null, timed = far ? far.ended : overview;
  if (far) out.push(...farSentences(overview, far.steps));
  else if (overview.far) out.push(...farSince(rows, overview.far.steps, overview.names));
  const apart = timed?.standOut.map((id) => timed.rows.find((row) => row.id === id)!) ?? [];
  for (const row of apart) {
    const line: ComparisonText[] = [{ b: row.name.short }, `: ${far ? "those that get to the end take " : ""}${duration(row.mean)} on average, `, { b: `${duration(Math.abs(row.gap))} ${row.gap > 0 ? "longer" : "shorter"}` }, ` than ${far ? "those of the others" : "the other cases"}`];
    const reasons = rowReasons(timed!, row), besides = rowBesides(timed!, row, reasons);
    reasons.forEach((index, place) => line.push(place ? " and " : ": ", reasonWords(timed!, row, index, duration)));
    if (besides !== null) line.push(", but ", reasonWords(timed!, row, besides, duration));
    line.push(".");
    out.push(line);
  }
  const more = "Cases with many steps come to more of the groups, so the groups’ averages are above that of all cases.";
  const kinds = (overview.kinds?.found ?? []).map((one) => valueByLogSentence(one, overview.kinds!.logs, overview.inOrder, overview.names, duration, overview.all.mean));
  // Round QX: where all are left out, or all but one, none was held against another.
  if (!out.length && overview.inOrder && rows.length > 1 && rows.filter((row) => !row.unfinished).length < 2) out.push([`Whether ${rows.some((row) => row.from) ? "the cases of one period" : "the cases of one log"} take longer than those of another cannot be told: too few of them are over.`]);
  else if (!out.length) out.push([overview.asManySteps ? `No group’s cases take longer or shorter than others that go through as many steps. ${more}` : "No group's cases take longer or shorter than the others on average, beyond what chance would have."]);
  else if (overview.asManySteps) out.push([more]);
  out.push(...kinds);
  for (const { name, found } of overview.ownSteps ?? []) { const line = groupOwnSteps(found, name.short, overview.started, overview.names, duration); if (line) out.push(line); }
  targets.forEach((target, place) => out.push(...targetSentences(overview.all.targets[place], target, place, rows, change)));
  out.push(...ruleSentences(overview), ...endSentences(overview, far ? new Set(far.steps) : undefined));
  // Round SL: of periods, since when is told (share-changes.ts), and an end is told as one.
  if (overview.doings && !overview.inOrder) out.push(...doingSentences(overview.doings, rows, overview.names, new Set(overview.ends.filter((_, place) => rows.some((row) => row.ends.apart[place])))));
  return out;
}

/** Round LM-C166: "Since May 2026 48% of those that come to “Price shown” leave off there, 19% before. 33% of the cases get to “Policy issued”, 54% before." */
function farSince(rows: readonly OverviewRow[], steps: readonly number[], names: readonly string[]): ComparisonText[][] {
  const held = rows.filter((row) => row.far && !row.unfinished), end = steps.length - 1;
  const since = steps.slice(0, end).flatMap((step, place) => {
    const past = held.map((row) => row.far!.past[place]), left = held.map((row) => row.far!.left[place]);
    const found = changePoint(past, left, left, errorsAmong(end * rows.length), (before, after) => Math.abs(after - before) >= 0.05);
    return found ? [{ ...found, step, weight: Math.abs(found.mean[1] - found.mean[0]) * found.cases[1] }] : [];
  }).sort((a, b) => b.weight - a.weight).slice(0, 2);
  return since.map(({ at, mean, step }) => {
    const gets = (side: readonly OverviewRow[]) => shareText(side.reduce((sum, row) => sum + row.far!.came[end], 0), side.reduce((sum, row) => sum + row.far!.of[end], 0));
    return [{ b: `Since ${sinceName(held[at])}` }, " ", { b: `${shareText(mean[1], 1)} of those that come to “${names[step]}”` }, ` leave off there, ${shareText(mean[0], 1)} before. ${gets(held.slice(at))} of the cases get to “${names[steps[end]]}”, ${gets(held.slice(0, at))} before.`];
  });
}

/** Groups told of by how far their cases get. */
const FAR_TOLD = 3;
/** Round LM-C165: "Phone: 43% of its cases get to “Account opened”, 59% of the others. 36% of those that come to “Email confirmed” leave off there, 10% of the others." */
function farSentences({ rows, names, overlap, far: whole }: GroupOverview, steps: readonly number[]): ComparisonText[][] {
  const end = steps.length - 1, less = (a: readonly number[], b: readonly number[]) => a.map((count, step) => count - b[step]), without = (a: FarCounts, b: FarCounts): FarCounts => ({ of: less(a.of, b.of), came: less(a.came, b.came), past: less(a.past, b.past), left: less(a.left, b.left), took: [] });
  // Where phones leave off, desktops and tablets get further "than the others": the group that explains most is told first, the next beside those left.
  const lines: { name: GroupName; far: NonNullable<OverviewRow["far"]>; at: number | undefined }[] = [], waiting = new Set(rows.filter(({ far, sameFar }) => far && !sameFar));
  for (let rest = whole!.all; lines.length < FAR_TOLD && waiting.size > (rows.some(({ sameFar }) => sameFar) ? 0 : 1);) {
    const [best] = [...waiting].flatMap((row) => {
      const far = row.far!, others = without(rest, far), apart = farApart(far, others, sharesApart, rows.length), [at] = farGaps(far, others, apart), of = Math.min(far.of[end], others.of[end]);
      if (of <= 0 || !apart.came[end] && at === undefined) return [];
      const gap = far.came[end] / far.of[end] - others.came[end] / others.of[end];
      return [{ row, far, at, gap, weight: (apart.came[end] ? 1 : 0) + gap * gap * far.of[end] * others.of[end] / rest.of[end] }];
    }).sort((a, b) => Math.abs(b.weight - a.weight) > 1e-9 ? b.weight - a.weight : a.gap - b.gap);
    if (!best) break;
    lines.push({ name: best.row.name, far: best.far, at: best.at });
    waiting.delete(best.row);
    if (!overlap) rest = without(rest, best.far);
  }
  if (!lines.length) return [[`The cases of each group get to “${names[steps[end]]}” about as often as ${rows.some(({ sameFar }) => sameFar) ? "others that go through as many steps" : "the others"}.`]];
  return lines.map(({ name, far, at }) => [{ b: name.short }, `: ${shareText(far.came[end], far.of[end])} of its cases get to “${names[steps[end]]}”, ${shareText(far.others.came[end], far.others.of[end])} of the others.`,
    ...(at === undefined ? [] : [" ", { b: shareText(far.left[at], far.past[at]) }, ` of those that come to “${names[steps[at]]}” leave off there, ${shareText(far.others.left[at], far.others.past[at])} of the others.`])]);
}

/** Round LM-C122: the groups whose cases end with a step much more often than the others' do. Of periods the steps they go through tell it (share-changes.ts). */
function endSentences({ rows, all, ends, names, inOrder, beside }: GroupOverview, said?: ReadonlySet<number>): ComparisonText[][] {
  if (inOrder && !beside) return [];
  return ends.flatMap((step, place) => {
    if (said?.has(step)) return [];
    const [most] = rows.filter((row) => row.ends.apart[place]).map((row) => {
      const own = row.ends.cases[place], over = row.ends.over, others = all.ends.cases[place] - own, rest = all.ends.over - over;
      return { row, own, over, others, rest, gap: own / over - others / rest };
    }).sort((a, b) => b.gap - a.gap);
    return most && most.gap > 0 ? [{ ...most, step }] : [];
  }).sort((a, b) => b.gap - a.gap).slice(0, ENDS_TOLD)
    .map(({ row, own, over, others, rest, step }) => [{ b: row.name.short }, `: ${shareText(own, over)} of its cases${all.running ? " that are over" : ""} end with “${names[step]}”, ${shareText(others, rest)} of the others.`]);
}

/** Rules told in sentences at most. */
const RULES_TOLD = 3;

/** Round LM-C110: of the rules, since when more or fewer cases break one, or the group that does so most beyond the others. */
function ruleSentences({ rows, all, rules, inOrder }: GroupOverview): ComparisonText[][] {
  const share = ({ met, missed }: TargetCount) => smallShare(missed, met + missed), add = (counts: readonly TargetCount[]) => counts.reduce((sum, own) => ({ met: sum.met + own.met, missed: sum.missed + own.missed }), { met: 0, missed: 0 });
  return rules.flatMap((rule, place): { line: ComparisonText[]; gap: number }[] => {
    const words = `the rule ${ruleWords(rule)}`;
    if (inOrder) {
      const held = rows.filter((row) => row.rules[place].met + row.rules[place].missed > 0), since = brokenSince(held.map(({ rules: own }) => ({ cases: own[place].met + own[place].missed, broken: own[place].missed })));
      if (since !== null) {
        const before = add(held.slice(0, since).map((row) => row.rules[place])), after = add(held.slice(since).map((row) => row.rules[place]));
        return [{ line: [{ b: `Since ${sinceName(held[since])}` }, ` ${share(after)} of the cases break ${words}, ${share(before)} before.`], gap: Math.abs(brokenShare(after) - brokenShare(before)) }];
      }
    }
    const [most] = rows.filter((row) => row.rules[place].apart).map((row) => ({ row, own: row.rules[place], others: { met: all.rules[place].met - row.rules[place].met, missed: all.rules[place].missed - row.rules[place].missed } }))
      .map((item) => ({ ...item, gap: brokenShare(item.own) - brokenShare(item.others) })).sort((a, b) => b.gap - a.gap);
    return most && most.gap > 0 ? [{ line: [{ b: most.row.name.short }, `: ${share(most.own)} of its cases break ${words}, ${share(most.others)} of the others.`], gap: most.gap }] : [];
  }).sort((a, b) => b.gap - a.gap).slice(0, RULES_TOLD).map(({ line }) => line);
}

/** "82% of the cases finish within the target of 5 days; 412 take longer." and the two groups furthest from the others. */
function targetSentences(all: TargetCount, target: CaseTarget, place: number, rows: readonly OverviewRow[], change: OverviewChange | null): ComparisonText[][] {
  const line = targetSentence(all, target);
  if (!line) return [];
  if (change) {
    // Beside a change, what became of the target with it; the months follow from it.
    const side = (from: number, to: number) => rows.slice(from, to).filter((row) => !row.unfinished).reduce((sum, row) => ({ met: sum.met + row.targets[place].met, of: sum.of + row.targets[place].met + row.targets[place].missed }), { met: 0, of: 0 });
    const before = side(0, change.row), since = side(change.row, rows.length);
    return [line, ...(before.of && since.of ? [[`Since ${sinceName(rows[change.row])} `, { b: shareText(since.met, since.of) }, ` of them do, ${shareText(before.met, before.of)} before${sharesApart(before.met, before.of, since.met, since.of) ? "" : ": no notable difference"}.`]] : [])];
  }
  const shared = rows.filter((row) => !row.unfinished).map((row) => {
    const own = row.targets[place], of = own.met + own.missed, metOthers = all.met - own.met, others = all.met + all.missed - of;
    return { row, met: own.met, of, metOthers, others, gap: of && others ? own.met / of - metOthers / others : 0, apart: !own.alike && of > 0 && others > 0 && sharesApart(own.met, of, metOthers, others) };
  }).filter((item) => item.apart).sort((a, b) => a.gap - b.gap);
  const told = shared.length > 2 ? [shared[0], shared[shared.length - 1]] : shared;
  return [line, ...told.map((item): ComparisonText[] => [{ b: item.row.name.short }, ` keeps it ${item.gap < 0 ? "less" : "more"} often: `, { b: shareText(item.met, item.of) }, ` of its cases, ${shareText(item.metOthers, item.others)} of the others.`])];
}

/** How many cases keep a target, in words; null when none has finished. `lateness`: how late those are that miss it, of a target by a date. */
export function targetSentence(all: TargetCount, target: CaseTarget, lateness?: string): ComparisonText[] | null {
  const of = all.met + all.missed;
  return of ? [{ b: shareText(all.met, of) }, ` of the cases ${all.ended ? "that get to the end " : ""}${targetDoes(target)} ${targetGoal(target)}`,
    all.missed ? `; ${all.missed.toLocaleString("en-US")} ${target.due ? `${all.missed === 1 ? "is" : "are"} late${lateness ? `, ${all.missed === 1 ? "" : "typically "}by ${lateness}` : ""}` : `${all.missed === 1 ? "takes" : "take"} longer`}.` : "."] : null;
}

/** Round QX: the cases of a row, and those of them held side by side where that is not all. */
export const heldCells = ({ cases, whole }: { cases: number; whole?: number }): number[] => whole === undefined ? [cases] : [whole, cases];

const orNull = (value: number) => Number.isNaN(value) ? null : value;

/** Every group and every time, as sheets. */
export function overviewTables(overview: GroupOverview, label: string, working = false): SheetTable[] {
  const unit = working ? "working hours" : "hours", { names, times, rows, targets } = overview, those = overview.far?.ended ? " of those that get to the end" : "";
  const targetCells = (all: readonly TargetCount[]) => all.flatMap((kept) => [kept.met, kept.missed, kept.met + kept.missed ? kept.met / (kept.met + kept.missed) : null]);
  const worth = (own: AmountFigures | undefined) => overview.amount ? own?.cases ? [amountCell(own.total), amountShare(own.total, overview.all.amount!.total), amountCell(own.median)] : [null, null, null] : [];
  const heads = rows.map((row) => row.name.short), used = new Map<string, number>();
  const distinct = heads.map((head) => { const seen = (used.get(head) ?? 0) + 1; used.set(head, seen); return seen > 1 ? `${head} (${seen})` : head; });
  return [
    { name: "Side by side", columns: [{ header: label }, { header: "Cases", kind: "count" }, ...(overview.beside ? [{ header: HELD_BESIDE, kind: "count" as const }] : []), { header: `Typical duration${those} (${unit})`, kind: "hours" }, { header: `Average duration${those} (${unit})`, kind: "hours" },
      { header: `Nine in ten finish within (${unit})`, kind: "hours" }, { header: `Average against the other cases (${unit})`, kind: "hours" }, { header: "Beyond chance" }, { header: "Still running", kind: "count" },
      ...targets.flatMap((target) => [{ header: targetHead(target), kind: "count" as const }, { header: targetLateHead(target), kind: "count" as const }, { header: targetShareHead(target), kind: "percent" as const }]),
      ...(overview.amount ? [{ header: `${overview.amount}, total`, kind: "number" as const }, { header: `Share of ${overview.amount}`, kind: "percent" as const }, { header: `${overview.amount}, typical case`, kind: "number" as const }] : [])],
      rows: [...rows.map((row) => [row.name.short, ...heldCells(row), hours(row.median), hours(row.mean), hours(row.p90), hours(row.gap), row.apart ? "yes" : "no", row.running, ...targetCells(row.targets), ...worth(row.amount)]),
        ["All cases", ...heldCells(overview.all), hours(overview.all.median), hours(overview.all.mean), hours(overview.all.p90), null, "", overview.all.running, ...targetCells(overview.all.targets), ...worth(overview.all.amount)]] },
    ...(overview.far ? [{ name: "How far they get", columns: [{ header: label }, { header: "Step" }, { header: "Get there", kind: "count" as const }, { header: "Share of all", kind: "percent" as const }, { header: "Leave off there", kind: "count" as const }, { header: "Of those that come to it", kind: "percent" as const }, { header: "Leave off beyond chance" }],
      rows: [...rows.flatMap((row) => row.far ? [{ name: row.name.short, far: row.far as FarCounts, apart: row.far.apart as FarApart | null }] : []), { name: "All cases", far: overview.far.all, apart: null }].flatMap(({ name, far, apart }) => overview.far!.steps.map((step, at) => [name, names[step], far.came[at], far.came[at] / Math.max(1, far.of[at]), far.left[at], far.left[at] / Math.max(1, far.past[at]), apart ? apart.left[at] ? "yes" : "no" : ""])) }] : []),
    { name: "Where the time goes", columns: [{ header: "From" }, { header: "To" }, { header: `All cases${overview.far?.ended ? " that get to the end" : ""} (${unit})`, kind: "hours" }, ...distinct.map((head) => ({ header: `${head} (${unit})`, kind: "hours" as const }))],
      rows: times.map((time, index) => [time.from === null ? "(the step itself)" : names[time.from], names[time.to], hours(time.perCase), ...rows.map((row) => hours(row.perCase[index]))]) },
    ...(overview.ownSteps?.length ? [ownStepsTable(overview.ownSteps.map(({ name, found }) => ({ of: [name.short], found })), [label], names, unit)] : []),
    ...(overview.kinds ? [valueByLogTable(overview.kinds.found, overview.kinds.logs, unit)] : []),
    ...(overview.board ? endBoardTables(overview.board) : []),
    ...(overview.doings ? [doingTable(overview.doings, rows, names, label)] : []),
    ...(overview.ends.length ? [{ name: "Ends by group", columns: [{ header: label }, { header: "Ends with" }, { header: "Cases", kind: "count" as const }, { header: "Share of those over", kind: "percent" as const }, { header: "Beyond chance" }],
      rows: overview.ends.flatMap((step, place) => [...rows.map((row) => [row.name.short, names[step], row.ends.cases[place], row.ends.over ? row.ends.cases[place] / row.ends.over : null, row.ends.apart[place] ? "yes" : "no"]),
        ["All cases", names[step], overview.all.ends.cases[place], overview.all.ends.over ? overview.all.ends.cases[place] / overview.all.ends.over : null, ""]]) }] : []),
    ...(overview.rules.length ? [{ name: "Rules by group", columns: [{ header: label }, { header: "Rule" }, { header: "Cases it is for", kind: "count" as const }, { header: "Broken", kind: "count" as const }, { header: "Share broken", kind: "percent" as const }, { header: "Beyond chance" }],
      rows: overview.rules.flatMap((rule, place) => [...rows.map((row) => [row.name.short, ruleWords(rule), row.rules[place].met + row.rules[place].missed, row.rules[place].missed, orNull(brokenShare(row.rules[place])), row.rules[place].apart ? "yes" : "no"]),
        ["All cases", ruleWords(rule), overview.all.rules[place].met + overview.all.rules[place].missed, overview.all.rules[place].missed, orNull(brokenShare(overview.all.rules[place])), ""]]) }] : []),
  ];
}
