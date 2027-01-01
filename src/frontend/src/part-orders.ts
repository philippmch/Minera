// Round LM-C250: since when the cases of one part of the log take two steps the other way round.
//
// Since October the Dutch branch pays the money back before the parcel is opened. One case in five is Dutch, so the order of
// all cases (orderChangeSlices) had hardly moved, and what was told was what follows from it: that no Dutch case is sent an
// exchange any more, and that parcels opened on a Friday "go on to “Refund calculated”" less often. Asked here is each part
// of the log, of the few pairs of steps whose order changed for some of the cases.
import { errorsAmong } from "./chance";
import { changePoint } from "./group-overview";
import { FEWEST, hardlyBefore, type CasePeriods, type LogPart } from "./log-parts";
import type { LogCases } from "./over-time";
import { orderIn, orderKnown, type OrderTally, type ShareChange } from "./share-changes";
import { inChunks, type Slices } from "./slices";

/** By how much the order of all cases must have moved for a pair to be looked at, the pairs at most, and how alike two of them are for the one with less between its steps to be told. */
const MOVED = 0.02, PAIRS = 8, ALIKE = 0.9;
/** By how much the share of the part's cases must change, and how much of that the other cases may have changed by. */
const TURNED = 0.4, STILL = 0.25;
/** Standard errors a change must have at least. */
const ERRORS = 4.5;
const PERIODS = 4;

export function* partOrderSlices({ table }: Pick<LogCases, "table">, parts: readonly LogPart[], { periods, of }: CasePeriods, tally: OrderTally): Slices<ShareChange[]> {
  const { looked, both, before } = tally, width = looked.length, count = periods.length, size = table.ids.length, sum = (values: readonly number[]) => values.reduce((total, value) => total + value, 0);
  const known = (row: number) => periods.map((_, at) => at).filter((at) => both[row + at] > 0 && orderKnown(tally, row, at));
  if (!parts.length) return [];
  const pairs: { a: number; b: number; weight: number }[] = [];
  for (let a = 0; a < width; a++) for (let b = a + 1; b < width; b++) {
    const row = (a * width + b) * count, own = known(row), cases = own.map((at) => both[row + at]), does = own.map((at) => before[row + at]);
    if (own.length < PERIODS) continue;
    const found = changePoint(cases, does, does, ERRORS, (from, to) => Math.abs(to - from) >= MOVED);
    if (found) pairs.push({ a, b, weight: Math.abs(found.mean[1] - found.mean[0]) * Math.sqrt(sum(found.cases)) });
  }
  pairs.sort((one, other) => other.weight - one.weight);
  const asked = pairs.slice(0, PAIRS), errors = Math.max(ERRORS, errorsAmong(Math.max(1, 3 * asked.length * parts.length)));
  interface Found { part: LogPart; a: number; b: number; own: number[]; at: number; flip: boolean; weight: number; cases: Float64Array; held: Float64Array; every: Float64Array; everyHeld: Float64Array; }
  const found: Found[] = [];
  for (const { a, b } of asked) {
    // Of each case that does both: 1 for a before b, 0 the other way round, else -1.
    const order = new Int8Array(size), every = new Float64Array(count), everyHeld = new Float64Array(count);
    yield* inChunks(size, (from, to) => { for (let index = from; index < to; index++) {
      const way = order[index] = of[index] < 0 ? -1 : orderIn(table, index, looked[a], looked[b]);
      if (way >= 0) { every[of[index]]++; everyHeld[of[index]] += way; }
    } });
    for (const part of parts) {
      const cases = new Float64Array(count), held = new Float64Array(count);
      yield* inChunks(part.cases.length, (from, to) => { for (let place = from; place < to; place++) { const index = part.cases[place], way = order[index]; if (way >= 0) { cases[of[index]]++; held[of[index]] += way; } } });
      const own = known((a * width + b) * count).filter((at) => cases[at] > 0), does = own.map((at) => held[at]);
      if (own.length < PERIODS) continue;
      const change = changePoint(own.map((at) => cases[at]), does, does, errors, (from, to) => Math.abs(to - from) >= TURNED);
      if (!change || Math.min(...change.cases) < FEWEST) continue;
      const gap = change.mean[1] - change.mean[0], [then, now] = [own.slice(0, change.at), own.slice(change.at)].map((side) => { const of = sum(side.map((at) => every[at] - cases[at])); return of < FEWEST ? NaN : sum(side.map((at) => everyHeld[at] - held[at])) / of; });
      if (!(Math.abs(now - then) <= STILL * Math.abs(gap))) continue;
      // Round SU: nor of customers who ask, one in twenty-five before and a third since (share-changes.ts).
      const all: [number, number] = [0, 0], sides = new Map(own.map((period, place) => [period, place < change.at ? 0 : 1] as const));
      for (const index of part.cases) { const side = sides.get(of[index]); if (side !== undefined) all[side]++; }
      if (hardlyBefore([change.cases[0], change.cases[1]], all)) continue;
      found.push({ part, a, b, own, at: change.at, flip: gap < 0, weight: Math.abs(gap) * Math.sqrt(sum(change.cases)), cases, held, every, everyHeld });
    }
    yield;
  }
  if (!found.length) return [];
  // A step that moved changes places with all beside it: told is the nearest one it passed.
  const most = Math.max(...found.map(({ weight }) => weight));
  let best: Found | null = null, least = Infinity;
  for (const item of found.filter(({ weight }) => weight >= ALIKE * most)) {
    const { between, turned } = gapBetween(table, item.part, of, item.own[item.at], looked[item.flip ? item.b : item.a], looked[item.flip ? item.a : item.b]);
    if (turned && between / turned < least) { best = item; least = between / turned; }
  }
  if (!best) return [];
  const { part, a, b, own, at, flip, cases, held, every, everyHeld } = best, deed = { kind: "order", step: looked[flip ? b : a], then: looked[flip ? a : b] } as const, start = own[at];
  const does = (from: Float64Array, period: number, among: Float64Array) => flip ? among[period] - from[period] : from[period], sides = (value: (period: number) => number) => [own.slice(0, at), own.slice(at)].map((side) => sum(side.map(value))) as unknown as readonly [number, number];
  const behind = Array.from(part.cases).filter((index) => of[index] >= start && orderIn(table, index, deed.step, deed.then) === 1);
  return [{ deed, moved: deed.step, group: part.group, since: periods[start].name, from: periods[start].from ?? "", cases: sides((period) => cases[period]), held: sides((period) => does(held, period, cases)), instead: null, at: start, behind: Int32Array.from(behind),
    others: { cases: sides((period) => every[period] - cases[period]), held: sides((period) => does(everyHeld, period, every) - does(held, period, cases)) },
    periods: periods.map((period, place) => ({ name: period.name.short, cases: cases[place], held: does(held, place, cases), usable: own.includes(place) })) }];
}

/** Of the part's cases since then that do `step` first: how many, and the steps between the two. */
function gapBetween(table: LogCases["table"], part: LogPart, of: CasePeriods["of"], start: number, step: number, then: number): { between: number; turned: number } {
  const { offsets, steps } = table;
  let between = 0, turned = 0;
  for (const index of part.cases) {
    if (of[index] < start || orderIn(table, index, step, then) !== 1) continue;
    let first = -1;
    for (let at = offsets[index]; at < offsets[index + 1]; at++) if (steps[at] === step && first < 0) first = at; else if (steps[at] === then && first >= 0) { between += at - first - 1; break; }
    turned++;
  }
  return { between, turned };
}
