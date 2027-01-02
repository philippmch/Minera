// Round LM-C138: whose cases take two steps the other way round.
//
// Three in ten of the physicists' orders went out before they were approved, nobody else's did. All cases go through both
// steps, so what the cases of a department come to (outcomes.ts) was the same for all, and the log only showed a path of
// its own that 6% of the cases take. Of each two steps it is asked here in which order the cases come to them, and with
// which value of a column that is not the usual one.
import { saysNothing, tellingColumns, type AttributeBreakdown } from "./attribute-breakdown";
import { saysOutcome } from "./case-columns";
import { paidForSteps } from "./paid-for";
import { columnGrouping } from "./case-groups";
import { clockStepsSlices } from "./clock-steps";
import { RUNNING } from "./case-target";
import { errorsAmong } from "./chance";
import { sharesApart } from "./compare";
import { kindWaySlices } from "./kind-ways";
import { numbersOf } from "./number-list";
import type { LogCases } from "./over-time";
import { labelOf, type OutcomeStandOut } from "./outcomes";
import { onlyOtherMonths, startPeriods } from "./same-months";
import { inChunks, type Slices } from "./slices";
import { ascending } from "./sorted";
import { quantile } from "./timing-overview";
import type { Trace } from "./types";

/** Cases with the value, and others, that do both steps; and of them in the other order, at least. */
const FEWEST = 30, HOLDERS = 20;
/** Steps (the most common), pairs of them and columns looked at; findings at most. */
const MOST_STEPS = 40, MOST_PAIRS = 200, MOST_COLUMNS = 60, TOLD = 2;
/** The order is told with the step that comes this many times later, or sooner, than in the other cases. */
const FAR_LATER = 1.5;
/** The order is the usual one where hardly any of the other cases has it turned, and a value's cases turn it this much more often. */
const HARDLY = 0.1, MORE_OFTEN = 0.1;
/** Two steps done too soon by as many cases but for this part: by the same ones. */
const SAME = 0.05;

export function* turnedOrderSlices(traces: readonly Trace[], { table, running }: Pick<LogCases, "table" | "running">, breakdowns: readonly AttributeBreakdown[]): Slices<OutcomeStandOut[]> {
  const { names, offsets, steps, ends } = table, size = traces.length, events = new Int32Array(names.length);
  for (const step of steps) events[step]++;
  // Round SZ: what a clock does comes before or after the other steps as these are late or not.
  const byTheClock = yield* clockStepsSlices(table), asked = names.map((_, step) => step).filter((step) => events[step] >= FEWEST && !byTheClock.has(step)).sort((a, b) => events[b] - events[a]).slice(0, MOST_STEPS), width = asked.length, place = new Int32Array(names.length).fill(-1);
  // Round TC: where a log holds several processes, the steps of each have their own order: "100% of the cases with Order type “Repair” … do “Part ordered” first, none of the others".
  const kinds = yield* kindWaySlices({ table, running }), columns = tellingColumns(breakdowns).filter((entry) => !(kinds?.key === entry.key && kinds.level === entry.level) && (entry.level === "case" || entry.perCase) && !entry.dates && !entry.list && entry.values.length > 0 && !saysOutcome(entry.key) && !paidForSteps(traces, entry)).slice(0, MOST_COLUMNS);
  if (width < 2 || !columns.length) return [];
  asked.forEach((step, at) => { place[step] = at; });

  // When a case first came to each of the steps. Two at the same moment (a day without a time) have no order.
  const first = new Float64Array(width), met: number[] = [];
  const read = function* (visit: (index: number, a: number, b: number, turned: boolean) => void): Slices<void> {
    yield* inChunks(size, (from, to) => { for (let index = from; index < to; index++) {
      if (running[index] === RUNNING) continue;
      met.length = 0; first.fill(NaN);
      for (let at = offsets[index]; at < offsets[index + 1]; at++) {
        const step = place[steps[at]];
        if (step < 0 || Number.isNaN(ends[at])) continue;
        if (Number.isNaN(first[step])) { met.push(step); first[step] = ends[at]; } else if (ends[at] < first[step]) first[step] = ends[at];
      }
      for (const a of met) for (const b of met) if (a < b && first[a] !== first[b]) visit(index, a, b, first[b] < first[a]);
    } });
  };
  const ways = new Float64Array(width * width);
  yield* read((_, a, b, turned) => { ways[turned ? b * width + a : a * width + b]++; });
  // Each two steps in the order fewer cases have them in.
  const pairs: { step: number; before: number; times: number }[] = [];
  for (let step = 0; step < width; step++) for (let before = 0; before < width; before++) {
    const times = ways[step * width + before], usual = ways[before * width + step];
    if (step !== before && times >= HOLDERS && usual >= FEWEST && (times < usual || times === usual && step < before)) pairs.push({ step, before, times });
  }
  pairs.sort((a, b) => b.times - a.times).splice(MOST_PAIRS);
  if (!pairs.length) return [];
  const pairAt = new Int32Array(width * width).fill(-1), count = pairs.length;
  pairs.forEach(({ step, before }, at) => { pairAt[Math.min(step, before) * width + Math.max(step, before)] = at; });

  interface Found { column: { entry: AttributeBreakdown }; row: number; of: Int16Array; pair: number; cases: number; held: number; others: number; othersHeld: number; beyond: number; }
  const tallies: { entry: AttributeBreakdown; of: Int16Array; rows: number; cases: Float64Array; held: Float64Array }[] = [];
  for (const entry of columns) {
    yield;
    const grouping = columnGrouping(traces, entry), values = entry.values.filter((row) => row.cases < size), rows = values.length;
    if (!grouping?.placesOf || !rows) continue;
    // As in outcomes.ts: the values that are not listed are among the others, cases without a value are not.
    const of = new Int16Array(size).fill(-1), told = values.map(({ value }) => !saysNothing(value));
    yield* inChunks(size, (from, to) => { for (let index = from; index < to; index++) {
      let row = rows, without = false;
      grouping.placesOf!(index, (at) => { if (at >= rows) without = true; else if (row === rows) row = at; });
      if (!without && (row === rows || told[row])) of[index] = row;
    } });
    tallies.push({ entry: { ...entry, values }, of, rows, cases: new Float64Array((rows + 1) * count), held: new Float64Array((rows + 1) * count) });
  }
  yield* read((index, a, b, turned) => {
    const pair = pairAt[a * width + b];
    if (pair < 0) return;
    const own = turned === (pairs[pair].step === b);
    for (const { of, cases, held } of tallies) if (of[index] >= 0) { const slot = of[index] * count + pair; cases[slot]++; if (own) held[slot]++; }
  });
  const errors = errorsAmong(Math.max(1, tallies.reduce((sum, { rows }) => sum + rows, 0) * count)), found: Found[] = [];
  for (const { entry, of, rows, cases, held } of tallies) for (let pair = 0; pair < count; pair++) {
    let all = 0, allHeld = 0;
    for (let row = 0; row <= rows; row++) { all += cases[row * count + pair]; allHeld += held[row * count + pair]; }
    for (let row = 0; row < rows; row++) {
      const own = cases[row * count + pair], does = held[row * count + pair], others = all - own, othersHeld = allHeld - does, gap = does / own - othersHeld / others;
      if (own < FEWEST || others < FEWEST || does < HOLDERS || othersHeld > HARDLY * others || gap < MORE_OFTEN || !sharesApart(does, own, othersHeld, others, errors)) continue;
      found.push({ column: { entry }, row, of, pair, cases: own, held: does, others, othersHeld, beyond: gap * Math.sqrt(own * others / all) });
    }
  }
  if (!found.length) return [];
  // Round SO: patients operated on before they had signed for it came to the recovery room and to the ward before that too, and the ward, the last of
  // the three, was the step told of. Of the steps the same cases do too soon it is the one they come to first.
  const firstTooSoon = (item: Found): Found => {
    const own = pairs[item.pair];
    let best = item;
    for (const other of found) {
      const { step, before } = pairs[other.pair], now = pairs[best.pair].step;
      if (other.column.entry === item.column.entry && other.row === item.row && before === own.before && step !== now && Math.abs(other.held - item.held) <= SAME * item.held && other.beyond >= (1 - SAME) * item.beyond && ways[step * width + now] > ways[now * width + step]) best = other;
    }
    return best;
  };
  const months = startPeriods(numbersOf(Float64Array, size, (_, index) => offsets[index] < offsets[index + 1] ? ends[offsets[index]] : NaN)), out: Found[] = [];
  for (const first of found.sort((a, b) => b.beyond - a.beyond)) {
    if (out.length === TOLD) break;
    const item = firstTooSoon(first);
    // An order sent before it was approved went out before the second approval as well.
    const { step, before } = pairs[item.pair];
    if (out.some(({ pair }) => [pairs[pair].step, pairs[pair].before].some((other) => other === step || other === before))) continue;
    const does = new Uint8Array(size);
    yield* read((index, a, b, turned) => { if (pairAt[a * width + b] === item.pair && turned === (step === b)) does[index] = 1; });
    if (!onlyOtherMonths(does, item.of.map((own) => own < 0 ? -1 : Number(own === item.row)), months)) out.push(item);
  }
  // How long after a case's start each of the two comes, with the value and without: which of them moved.
  const comes: OutcomeStandOut["comes"][] = [];
  for (const { of, row, pair } of out) {
    const { step, before } = pairs[pair], after: number[][] = [[], [], [], []];
    yield* read((index, a, b) => {
      if (pairAt[a * width + b] !== pair || of[index] < 0) return;
      const begun = ends[offsets[index]], side = of[index] === row ? 0 : 1;
      after[side].push(first[step] - begun); after[2 + side].push(first[before] - begun);
    });
    const [stepOwn, stepOthers, beforeOwn, beforeOthers] = after.map((times) => quantile(ascending(times), 0.5) / 1000), apart = (own: number, others: number) => own > 0 && others > 0 ? Math.max(own / others, others / own) : 0;
    const sooner = apart(stepOwn, stepOthers), later = apart(beforeOwn, beforeOthers);
    comes.push(Math.max(sooner, later) < FAR_LATER ? undefined : later >= sooner ? { step: asked[before], own: beforeOwn, others: beforeOthers } : { step: asked[step], own: stepOwn, others: stepOthers });
  }
  return out.map((item, at): OutcomeStandOut => ({
    key: item.column.entry.key, level: item.column.entry.level, row: item.column.entry.values[item.row], label: labelOf(item), step: asked[pairs[item.pair].step], before: asked[pairs[item.pair].before],
    cases: item.cases, held: item.held, others: item.others, othersHeld: item.othersHeld, ...(comes[at] ? { comes: comes[at] } : {}),
  }));
}

/** Counted with those that did the step before the other one, no more than this of the difference is left. */
const LEFT_OF_IT = 0.5;

/**
 * Round LM-C322: "4% of the cases with Lender “Halcyon BS” that come to “Mortgage offer” go on to “Enquiries raised”, 44% of the others" was the first
 * thing said of a law firm's sales. The enquiries are raised at every sale, of this lender's long before its late offer. Where the cases that do not go
 * on to a step have been at it before, nothing came of them otherwise, and which step comes first is told by itself (turnedOrderSlices).
 */
export function* withoutDoneBefore(traces: readonly Trace[], { table, running }: Pick<LogCases, "table" | "running">, breakdowns: readonly AttributeBreakdown[], found: readonly OutcomeStandOut[]): Slices<OutcomeStandOut[]> {
  const { offsets, steps } = table, gone = new Set<OutcomeStandOut>();
  for (const item of found) {
    const entry = item.after && !item.limit ? breakdowns.find(({ key, level }) => key === item.key && level === item.level) : undefined, row = entry?.values.findIndex(({ value }) => value === item.row.value) ?? -1, grouping = entry && row >= 0 ? columnGrouping(traces, entry) : null;
    if (!grouping?.placesOf) continue;
    // Of the value's cases and of the others: how many come to the step it is told after, and how many of those are at the other one at any time.
    const come = [0, 0], held = [0, 0], after = item.after!;
    yield* inChunks(traces.length, (from, to) => { for (let index = from; index < to; index++) {
      if (running[index] === RUNNING) continue;
      let comes = false, does = false, own = 1;
      for (let at = offsets[index]; at < offsets[index + 1]; at++) { if (steps[at] === after.step) comes = true; else if (steps[at] === item.step) does = true; }
      if (!comes) continue;
      grouping.placesOf!(index, (at) => { if (at === row) own = 0; });
      come[own]++; if (does) held[own]++;
    } });
    const gap = after.held / after.cases - after.othersHeld / after.others, left = held[0] / Math.max(1, come[0]) - held[1] / Math.max(1, come[1]);
    if (left / gap < LEFT_OF_IT) gone.add(item);
  }
  return gone.size ? found.filter((item) => !gone.has(item)) : [...found];
}

/** The part of the cases with two steps the other way round that must come to a further step, and of that step's cases that must have them so. */
const COMES_WITH = 0.95;

/**
 * Round LM-C318: where a supplier's invoices arrive before the goods a payment block has to be removed, there and hardly ever else: "41% of the
 * cases with Supplier “Nordmetall” go through “Remove Payment Block”" and "41% … do “Invoice” before “Goods”" were two lines about the same cases.
 * Such a step is told with the order (`leads`), and no longer by itself.
 */
export function* withWhatFollows(traces: readonly Trace[], { table, running }: Pick<LogCases, "table" | "running">, turned: readonly OutcomeStandOut[], found: readonly OutcomeStandOut[]): Slices<{ turned: OutcomeStandOut[]; found: OutcomeStandOut[] }> {
  const { offsets, steps, ends } = table, gone = new Set<OutcomeStandOut>(), told: OutcomeStandOut[] = [];
  for (const item of turned) {
    const same = found.filter((other) => !other.limit && !other.after && !other.within && !other.further && !other.more && other.label === item.label && other.step !== item.step && other.step !== item.before && other.held * other.others > other.othersHeld * other.cases);
    if (!same.length) { told.push(item); continue; }
    const both = same.map(() => 0), any = same.map(() => 0);
    let does = 0;
    yield* inChunks(traces.length, (from, to) => { for (let index = from; index < to; index++) {
      if (running[index] === RUNNING) continue;
      let one = NaN, other = NaN;
      const comes = same.map(() => false);
      for (let at = offsets[index]; at < offsets[index + 1]; at++) {
        if (steps[at] === item.step && !(ends[at] >= one)) one = ends[at];
        if (steps[at] === item.before && !(ends[at] >= other)) other = ends[at];
        same.forEach(({ step }, place) => { if (steps[at] === step) comes[place] = true; });
      }
      const so = one < other;
      if (so) does++;
      comes.forEach((held, place) => { if (held) { any[place]++; if (so) both[place]++; } });
    } });
    const at = same.findIndex((_, place) => both[place] >= COMES_WITH * does && both[place] >= COMES_WITH * any[place]);
    if (at < 0) { told.push(item); continue; }
    gone.add(same[at]);
    told.push({ ...item, leads: same[at].step });
  }
  return { turned: told, found: found.filter((item) => !gone.has(item)) };
}
