// Round LM-C107: steps that wait for each other while others go on.
//
// In an emergency department blood is drawn, a scan is ordered and the pulse is taken again, all at once. What comes
// right before "CT started" is then the pulse or a lab result as often as "CT ordered", the step it waits for, and
// "how long do they wait for the scan" was in none of the tables: each wait was cut in pieces by whatever came between.
// Each step is looked at here together with the one that always comes before it, whatever is done in the meantime.
import type { SpanMeasure } from "./attribute-breakdown";
import type { FlatCases } from "./flat-cases";
import type { SheetTable } from "./sheet-export";
import { hours } from "./sheet-export";
import { inChunks, type Slices } from "./slices";
import { middleOf } from "./timing-overview";

/** The share of the cases with a step that must have been through the one before it; in more than this share it comes right after it: then the wait between two steps in a row says it all. */
const ALWAYS = 0.95, RIGHT_AFTER = 0.7;
/** Of the cases with two steps, the share that have them in the other order from which on neither comes first. */
const EITHER_WAY = 0.1;
/** From this share on a step sends the case back to one done before ("Repair" after a failed test): no step waited for. */
const SENDS_BACK = 0.8;
const FEWEST = 20, MOST_STEPS = 100;

export interface StepPair { from: number; to: number; }
export interface StepSpan extends StepPair { cases: number; median: number; p90: number; total: number; }

/** Where the case first ends each of its steps, in the order of the steps: their places in the table, into `out`. */
function firstOnes({ offsets, steps, ends }: FlatCases, index: number, seen: Int32Array, out: number[]): void {
  out.length = 0;
  for (let at = offsets[index]; at < offsets[index + 1]; at++) if (!Number.isNaN(ends[at]) && seen[steps[at]] !== index) { seen[steps[at]] = index; out.push(at); }
}

const known = new WeakMap<FlatCases, StepPair[]>();
/** Each step that others often come in front of, with the nearest of the steps that always come before it. */
export function* stepPairSlices(table: FlatCases): Slices<StepPair[]> {
  let pairs = known.get(table);
  if (!pairs) known.set(table, pairs = yield* findPairs(table));
  return pairs;
}

function* findPairs(table: FlatCases): Slices<StepPair[]> {
  const count = table.names.length, size = table.ids.length, { steps } = table;
  if (count > MOST_STEPS || count < 3 || size < FEWEST) return [];
  const holds = new Int32Array(count), before = new Int32Array(count * count), away = new Float64Array(count * count), right = new Int32Array(count * count), back = new Int32Array(count), seen = new Int32Array(count).fill(-1), own: number[] = [];
  yield* inChunks(size, (lower, upper) => { for (let index = lower; index < upper; index++) {
    firstOnes(table, index, seen, own);
    for (let at = 0; at < own.length; at++) {
      const to = steps[own[at]];
      holds[to]++;
      for (let other = 0; other < at; other++) { const cell = steps[own[other]] * count + to; before[cell]++; away[cell] += at - other; }
      const next = own[at] + 1;
      if (next < table.offsets[index + 1] && own.some((place, before) => before <= at && steps[place] === steps[next])) back[to]++;
      // A step done twice may stand right before it the second time.
      if (own[at] > table.offsets[index]) right[steps[own[at] - 1] * count + to]++;
    }
  } });
  const found: StepPair[] = [];
  for (let to = 0; to < count; to++) {
    if (holds[to] < FEWEST || back[to] >= SENDS_BACK * holds[to]) continue;
    let best = -1;
    for (let from = 0; from < count; from++) {
      const cell = from * count + to;
      if (from !== to && before[cell] >= ALWAYS * holds[to] && (best < 0 || away[cell] / before[cell] < away[best * count + to] / before[best * count + to])) best = from;
    }
    if (best >= 0 && right[best * count + to] < RIGHT_AFTER * holds[to]) found.push({ from: best, to });
  }
  if (!found.length) return found;
  // What comes in between must go on beside them: done before already, or as well after the second one. A step now and
  // then on the way from one to the other ("Ask for papers") is part of the way, and the waits around it say it all.
  const beside = new Int32Array(found.length), between = new Int32Array(found.length), place = new Int32Array(count);
  const eitherWay = (step: number, to: number) => { const [first, last] = [before[step * count + to], before[to * count + step]]; return Math.min(first, last) >= EITHER_WAY * (first + last) && last > 0; };
  seen.fill(-1);
  yield* inChunks(size, (lower, upper) => { for (let index = lower; index < upper; index++) {
    firstOnes(table, index, seen, own);
    for (const at of own) place[steps[at]] = at;
    found.forEach(({ from, to }, pair) => {
      if (seen[from] !== index || seen[to] !== index) return;
      for (let at = place[from] + 1; at < place[to]; at++) { between[pair]++; if (seen[steps[at]] === index && place[steps[at]] < place[from] || eitherWay(steps[at], to)) beside[pair]++; }
    });
  } });
  return found.filter((_, pair) => beside[pair] > 0.5 * between[pair]);
}

/** A case's time from the first time it was through `from` to the first time it came to `to`; NaN without both in that order. */
export function pairTimes(table: FlatCases, pairs: readonly StepPair[], measure: SpanMeasure): (index: number, visit: (pair: number, seconds: number) => void) => void {
  const { ends, starts, steps } = table, seen = new Int32Array(table.names.length).fill(-1), place = new Int32Array(table.names.length), own: number[] = [];
  return (index, visit) => {
    firstOnes(table, index, seen, own);
    for (const at of own) place[steps[at]] = at;
    pairs.forEach(({ from, to }, pair) => {
      if (seen[from] !== index || seen[to] !== index || place[from] >= place[to]) return;
      const start = ends[place[from]], begun = starts?.[place[to]] ?? NaN, until = begun <= ends[place[to]] ? begun : ends[place[to]];
      visit(pair, until > start ? measure(start, until) : 0);
    });
    seen.fill(-1);
  };
}

/** How long cases take between them, the pairs all cases together spend most time between first. */
export function* stepSpansSlices(table: FlatCases, measure: SpanMeasure): Slices<StepSpan[]> {
  const pairs = yield* stepPairSlices(table);
  if (!pairs.length) return [];
  const lists: number[][] = pairs.map(() => []), each = pairTimes(table, pairs, measure);
  yield* inChunks(table.ids.length, (from, to) => { for (let index = from; index < to; index++) each(index, (pair, seconds) => { lists[pair].push(seconds); }); });
  return pairs.flatMap((pair, at) => {
    const own = Float64Array.from(lists[at]).sort();
    return own.length ? [{ ...pair, cases: own.length, median: middleOf(own), p90: own[Math.ceil(0.9 * own.length) - 1], total: own.reduce((sum, value) => sum + value, 0) }] : [];
  }).filter((span) => span.total > 0).sort((a, b) => b.total - a.total);
}

export const stepSpansTable = (spans: readonly StepSpan[], names: readonly string[], working: boolean): SheetTable => {
  const unit = working ? "working hours" : "hours";
  return { name: "Steps side by side", columns: [{ header: "From" }, { header: "To" }, { header: "Cases", kind: "count" }, { header: `Half within (${unit})`, kind: "hours" }, { header: `Nine in ten within (${unit})`, kind: "hours" }],
    rows: spans.map(({ from, to, cases, median, p90 }) => [names[from], names[to], cases, hours(median), hours(p90)]) };
};
