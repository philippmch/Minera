// Round LM-C300: whose cases are left lying, though most of them wait no longer than the others.
//
// A landlord has thirty days to protect a tenant's deposit. In one branch a quarter of them waited five weeks and more, in the
// others one in fifty; the rest of that branch's took a week like everybody's, so by their typical wait ("7.5 days, the others
// 6 days") nothing was wrong there. How long cases typically wait says who is slow; what is forgotten now and then shows only in
// how many wait longer than a round time hardly any of the other cases do.
import { saysNothing, tellingColumns, type AttributeBreakdown, type SpanMeasure } from "./attribute-breakdown";
import { columnGrouping } from "./case-groups";
import { saysOutcome } from "./case-columns";
import { RUNNING } from "./case-target";
import { errorsAmong } from "./chance";
import { sharesApart, type ComparisonText } from "./compare";
import { roundTimes, type RoundTime } from "./late-outcomes";
import { FEWEST } from "./log-parts";
import { numbersOf } from "./number-list";
import type { LogCases } from "./over-time";
import { labelOf, type OutcomeStandOut } from "./outcomes";
import { paidForSteps } from "./paid-for";
import { onlyOtherMonths, startPeriods } from "./same-months";
import { shareText } from "./share-words";
import { inChunks, type Slices } from "./slices";
import { quantile } from "./timing-overview";
import { ascending } from "./sorted";
import type { LogClock } from "./log-clock";
import { periodsOf } from "./waits-began";
import type { Trace } from "./types";

/** Of the cases with the value (`cases`) `held` take longer than `cut` from one step to the other; of the others `othersHeld`. `ids`: those, by their places. */
export interface LongTail extends Pick<OutcomeStandOut, "key" | "level" | "row" | "label"> { from: number; to: number; cut: RoundTime; cases: number; held: number; others: number; othersHeld: number; /** Round SH: hardly any of its own cases were late before this period, and half of them or more are since: `cases` and `held` are since then. */ since?: { name: string; before: { cases: number; held: number } }; ids: Int32Array; }

/** Pairs of steps, and columns, looked at; findings told. */
const MOST_PAIRS = 12, MOST_COLUMNS = 30, TOLD = 2;
/** Cases left lying at least; the share of the value's cases that are, and how many times that of the others, who hardly ever are. */
const HOLDERS = 10, MANY = 0.1, TIMES = 4, HARDLY = 0.05;
/**
 * What is slower all in all is late more often as well, and that is told of it already (waitStandOuts): with the others' waits
 * made as long as its own typically are, so many times as many of its cases must be late still.
 */
const BEYOND_SLOWER = 3;
/** A step that comes between the two, and after both in fewer cases than this part of those, is a way round and no work beside them. */
const BESIDE = 0.1;
/** The step before that so many of the cases come from; and the part of those that go on from it that must come to the step for one still there to be waiting for it. */
const FROM = 0.5, GOES_THERE = 0.8;
/** Round SI: and the part of a value's cases that come there right from the step before, for one still there to be waiting for it. */
const STRAIGHT = 0.5;

/**
 * Round LM-C327: 27% of the requests for records without "Expedited Processing Requested" took more than 30 days, hardly any of the others: nine in ten of the
 * complex ones do, which are never expedited, and that was told. So many of a value's late cases with one other value, late so many times as often, are its cases.
 */
const NEARLY_ALL = 0.9, MORE_OFTEN = 1.5;
/** Round SH: the part of a value's cases that are late from some period on, for it to be told since when. */
const SINCE = 0.5;

export function* longTailSlices(traces: readonly Trace[], { table, running, end }: Pick<LogCases, "table" | "running" | "end">, breakdowns: readonly AttributeBreakdown[], measure: SpanMeasure, dayHours: number | null = null, clock: LogClock | null = null): Slices<LongTail[]> {
  const { names, offsets, steps, ends } = table, size = table.ids.length, count = names.length;
  if (size < 2 * FEWEST || count < 2 || count > 200) return [];
  const columns = tellingColumns(breakdowns).filter((entry) => (entry.level === "case" || entry.perCase) && !entry.dates && !entry.list && entry.values.length > 0 && !saysOutcome(entry.key) && !paidForSteps(traces, entry)).slice(0, MOST_COLUMNS);
  if (!columns.length) return [];
  // The step most cases come from to each step the first time.
  const seen = new Int32Array(count).fill(-1), came = new Int32Array(count * count), first = new Int32Array(count);
  yield* inChunks(size, (from, to) => { for (let index = from; index < to; index++) for (let at = offsets[index]; at < offsets[index + 1]; at++) {
    if (seen[steps[at]] === index) continue;
    seen[steps[at]] = index;
    if (at > offsets[index] && steps[at - 1] !== steps[at]) { came[steps[at - 1] * count + steps[at]]++; first[steps[at]]++; }
  } });
  const pairs: { from: number; to: number; cases: number }[] = [];
  for (let to = 0; to < count; to++) for (let from = 0; from < count; from++) { const cases = came[from * count + to]; if (cases >= 2 * FEWEST && cases >= FROM * first[to]) pairs.push({ from, to, cases }); }
  pairs.sort((a, b) => b.cases - a.cases).splice(MOST_PAIRS);
  if (!pairs.length) return [];

  const placed: { entry: AttributeBreakdown; of: Int16Array; rows: number }[] = [];
  for (const entry of columns) {
    yield;
    const grouping = columnGrouping(traces, entry), values = entry.values.filter((row) => row.cases < size), rows = values.length;
    if (!grouping?.placesOf || !rows) continue;
    // As in turned-orders.ts: the values that are not listed are among the others, cases without a value are not.
    const of = new Int16Array(size).fill(-1), told = values.map(({ value }) => !saysNothing(value));
    yield* inChunks(size, (from, to) => { for (let index = from; index < to; index++) {
      let row = rows, without = false;
      grouping.placesOf!(index, (at) => { if (at >= rows) without = true; else if (row === rows) row = at; });
      if (!without && (row === rows || told[row])) of[index] = row;
    } });
    placed.push({ entry: { ...entry, values }, of, rows });
  }
  const times = roundTimes(dayHours), bands = times.length + 1, errors = errorsAmong(Math.max(1, pairs.length * placed.reduce((sum, { rows }) => sum + rows, 0) * 3));
  const months = startPeriods(numbersOf(Float64Array, size, (_, index) => offsets[index] < offsets[index + 1] ? ends[offsets[index]] : NaN));
  /** Whether nearly all of the late cases of a value have one value of another column in common, whose cases are late far more often still. */
  const saidByAnother = (entry: AttributeBreakdown, late: Uint8Array, holds: Int8Array): boolean => placed.some((other) => {
    if (other.entry.key === entry.key) return false;
    const cases = new Int32Array(other.rows + 1), all = new Int32Array(other.rows + 1), own = new Int32Array(other.rows + 1);
    let held = 0, of = 0;
    for (let index = 0; index < size; index++) if (holds[index] >= 0) {
      const row = other.of[index], its = holds[index] === 1;
      if (its) { of++; held += late[index]; }
      if (row < 0) continue;
      cases[row]++; all[row] += late[index]; if (its) own[row] += late[index];
    }
    return own.some((count, row) => row < other.rows && count >= NEARLY_ALL * held && all[row] / cases[row] >= MORE_OFTEN * held / of);
  });
  const found: (LongTail & { beyond: number })[] = [];
  for (const { from, to } of pairs) {
    // How long each case took, NaN where it did not do both, went a longer way round, or cannot be told yet.
    const took = new Float64Array(size).fill(NaN), between = new Int32Array(count), after = new Int32Array(count);
    const span = (index: number): [number, number] => {
      let start = -1, until = -1;
      for (let at = offsets[index]; at < offsets[index + 1] && until < 0; at++) if (steps[at] === to && start >= 0) until = at; else if (steps[at] === to) return [-1, -1]; else if (steps[at] === from) start = at;
      return [start, until];
    };
    yield* inChunks(size, (low, high) => { for (let index = low; index < high; index++) {
      const [start, until] = span(index);
      if (start < 0 || until < 0) continue;
      for (let at = start + 1; at < offsets[index + 1]; at++) if (at < until) between[steps[at]]++; else if (at > until) after[steps[at]]++;
    } });
    const beside = (step: number) => after[step] > 0 && after[step] >= BESIDE * between[step];
    // 1: came there; 0: went on to something else; -1: neither.
    const went = new Int8Array(size).fill(-1);
    yield* inChunks(size, (low, high) => { for (let index = low; index < high; index++) {
      const [start, until] = span(index);
      if (until >= 0 || start >= 0 && start < offsets[index + 1] - 1) went[index] = Number(until >= 0);
    } });
    const comesThere = (left: number, arrived: number) => arrived >= GOES_THERE * left, waits = comesThere(went.reduce((sum, one) => sum + Number(one >= 0), 0), went.reduce((sum, one) => sum + Number(one > 0), 0));
    // Round SI: those that came there by way of something else.
    const another = new Uint8Array(size);
    yield* inChunks(size, (low, high) => { for (let index = low; index < high; index++) {
      const [start, until] = span(index);
      if (start < 0 || until < 0 && !(waits && running[index] === RUNNING)) continue;
      let round = false;
      for (let at = start + 1; at < (until < 0 ? offsets[index + 1] : until); at++) if (!beside(steps[at])) round = true;
      if (round && until >= 0) another[index] = 1;
      if (round || Number.isNaN(ends[start])) continue;
      if (until >= 0) { if (ends[until] >= ends[start]) took[index] = measure(ends[start], ends[until]); }
      // One that still waits is known to be late only once it is.
      else took[index] = -Math.max(0, measure(ends[start], end));
    } });
    const band = Uint8Array.from(took, (value) => { let place = 0; const waited = Math.abs(value); while (place < times.length && waited > times[place].seconds) place++; return place; });
    for (const { entry, of, rows } of placed) {
      yield;
      const done = new Float64Array((rows + 1) * bands), open = new Float64Array((rows + 1) * bands), left = new Int32Array(rows + 1), arrived = new Int32Array(rows + 1), straight = new Int32Array(rows + 1);
      for (let index = 0; index < size; index++) if (of[index] >= 0 && went[index] >= 0) { left[of[index]]++; arrived[of[index]] += went[index]; straight[of[index]] += went[index] - another[index]; }
      // Round SG: "100% of the cases with Altanbieter “keiner” take more than 7 days ... to “Portierung angefragt”, none of the others": they have no number to bring along and never go there. Nor do those of them that are not over yet wait for it.
      // Round SI: nor do those that mostly go somewhere else first: trusts come from “Documents checked” to “Risk rated” by way of “Ownership clarified”, and the ones still there wait for that.
      const never = Array.from(left, (count, row) => !comesThere(count, arrived[row]) || straight[row] < STRAIGHT * arrived[row]), counts = (index: number) => !Number.isNaN(took[index]) && (took[index] > 0 || Object.is(took[index], 0) || !never[of[index]]);
      for (let index = 0; index < size; index++) if (of[index] >= 0 && counts(index)) (took[index] < 0 || Object.is(took[index], -0) ? open : done)[of[index] * bands + band[index]]++;
      for (let row = 0; row < rows; row++) {
        let best: { cut: number; cases: number; held: number; others: number; othersHeld: number; beyond: number } | null = null;
        // From the longest time down: those that took longer than it.
        let held = 0, allHeld = 0;
        const total = (own: number | null) => { let sum = 0; for (let other = 0; other <= rows; other++) if (own === null || other === own) for (let at = 0; at < bands; at++) sum += done[other * bands + at]; return sum; };
        const ownDone = total(row), allDone = total(null);
        let ownOpen = 0, allOpen = 0;
        for (let cut = times.length - 1; cut >= 0; cut--) {
          held += done[row * bands + cut + 1] + open[row * bands + cut + 1]; ownOpen += open[row * bands + cut + 1];
          for (let other = 0; other <= rows; other++) { allHeld += done[other * bands + cut + 1] + open[other * bands + cut + 1]; allOpen += open[other * bands + cut + 1]; }
          const cases = ownDone + ownOpen, others = allDone + allOpen - cases, othersHeld = allHeld - held, share = held / cases, beside = othersHeld / others;
          if (cases < FEWEST || others < FEWEST || held < HOLDERS || share < MANY || beside > HARDLY || share < TIMES * beside || !sharesApart(held, cases, othersHeld, others, errors)) continue;
          const beyond = (share - beside) / Math.sqrt((share * (1 - share) + 1 / cases) / cases + (beside * (1 - beside) + 1 / others) / others);
          if (!best || beyond > 1.05 * best.beyond) best = { cut, cases, held, others, othersHeld, beyond };
        }
        if (!best) continue;
        const own: number[] = [], rest: number[] = [];
        for (let index = 0; index < size; index++) if (of[index] >= 0 && took[index] >= 0) (of[index] === row ? own : rest).push(took[index]);
        const { cut, ...shares } = best, slower = own.length && rest.length ? Math.max(1, quantile(ascending(own), 0.5) / quantile(ascending(rest), 0.5)) : 1;
        // Where half of the others wait no time at all, nothing says how much slower these are.
        if (!Number.isFinite(slower) || best.held / best.cases < BEYOND_SLOWER * rest.filter((value) => value * slower > times[cut].seconds).length / rest.length) continue;
        const late = new Uint8Array(size), holds = Int8Array.from(of, (at) => at < 0 ? -1 : Number(at === row));
        for (let index = 0; index < size; index++) { if (of[index] < 0 || !counts(index)) holds[index] = -1; else if (band[index] > cut) late[index] = 1; }
        if (onlyOtherMonths(late, holds, months) || saidByAnother(entry, late, holds)) continue;
        const value = { key: entry.key, level: entry.level, row: entry.values[row] };
        const since = clock && (yield* sinceWhen(Array.from(holds.keys()).filter((index) => holds[index] === 1 && (late[index] === 1 || took[index] >= 0 && !Object.is(took[index], -0))), (index) => ends[span(index)[0]], late, clock));
        found.push({ ...value, label: labelOf({ column: { entry }, row }), from, to, cut: times[cut], ...shares, ...since, ids: Int32Array.from(late.keys()).filter((index) => late[index] === 1 && holds[index] === 1) });
      }
    }
  }
  const out: LongTail[] = [];
  for (const { beyond: _, ...item } of found.sort((a, b) => b.beyond - a.beyond)) {
    if (out.length === TOLD) break;
    // One reason for each wait, and of a wait and the next one the same cases are late for only the clearest.
    if (!out.some((other) => other.to === item.to || other.key === item.key && other.row === item.row)) out.push(item);
  }
  return out;
}

/**
 * Round SH: since when a value's cases are left lying, by when they came to the wait. An insurer that pays after 38 days since October, after 14 before, was told as
 * "10% of the cases with insurer “Castle” take more than 30 days": of the cases that began since, few had come as far, and by their start nothing showed.
 */
function* sinceWhen(cases: readonly number[], cameAt: (index: number) => number, late: Uint8Array, clock: LogClock): Slices<Pick<LongTail, "cases" | "held" | "since"> | undefined> {
  const periods = yield* periodsOf(cases.map(cameAt), clock);
  if (!periods) return undefined;
  const { groups, of } = periods, all = groups.map(() => 0), held = groups.map(() => 0);
  cases.forEach((index, place) => { if (of[place] >= 0) { all[of[place]]++; held[of[place]] += late[index]; } });
  const total = all.reduce((sum, count) => sum + count, 0), lates = held.reduce((sum, count) => sum + count, 0);
  let best: { at: number; gap: number; before: { cases: number; held: number } } | null = null;
  for (let at = 1, before = all[0], own = held[0]; at < groups.length; before += all[at], own += held[at], at++) {
    const after = total - before, gap = (lates - own) / after - own / before;
    if (before >= FEWEST && after >= HOLDERS && lates - own >= Math.max(HOLDERS, SINCE * after) && own <= HARDLY * before && all[at] > 0 && (!best || gap > best.gap)) best = { at, gap, before: { cases: before, held: own } };
  }
  return best ? { cases: total - best.before.cases, held: lates - best.before.held, since: { name: groups[best.at].name.short, before: best.before } } : undefined;
}

export const longTailCases = ({ from, to, cut, label }: LongTail, names: readonly string[]): string => `cases with ${label} that took more than ${cut.words} from “${names[from]}” to “${names[to]}”`;

/** "26% of the cases with Branch “Leith” take more than 30 days from “Deposit paid” to “Deposit protected”, 2% of the others.", "Since Oct 2025 97% of the cases with … , none before and 1% of the others." */
export const longTailSentence = ({ label, from, to, cut, cases, held, others, othersHeld, since }: LongTail, names: readonly string[]): ComparisonText[] =>
  [`${since ? `Since ${since.name} ` : ""}${shareText(held, cases)} of the cases with `, { b: label }, ` take more than ${cut.words} from “${names[from]}” to “${names[to]}”, ${since ? `${since.before.held ? shareText(since.before.held, since.before.cases) : "none"} before and ` : ""}${othersHeld ? shareText(othersHeld, others) : "none"} of the others.`];
