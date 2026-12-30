// Round LM-C177: cases that are only shorter, or longer, because they end another way.
//
// "Cases with source “Booking.com” take less time: typically 20.4 days, the others 25.2 days" was told of a hotel's
// bookings, and nothing goes quicker with them: more of them are cancelled, and whoever cancels has no stay. Among the
// bookings that end the same way both take as long. So each value whose cases take longer or shorter is asked whether
// that is left among cases with the same last step; where it is not, the line says what it is: "as more of them end with
// “Cancelled” (29%, 10% of the others)".
import { caseValues, rowTest, saysNothing, type AttributeBreakdown, type DurationStandOut } from "./attribute-breakdown";
import { RUNNING } from "./case-target";
import { AN_END, sharesApart } from "./compare";
import { cellAt } from "./lean-cases";
import type { LogCases } from "./over-time";
import { amongCases, shareOfCases } from "./share-words";
import { inChunks, type Slices } from "./slices";

/** The step a value's cases end with more, or less, often than the others, which is all that their durations differ by. */
export interface EndedOtherwise { step: number; name: string; cases: number; held: number; others: number; othersHeld: number; }

/** Cases on either side for an end to be compared, and the part of a value's cases that must have such an end. */
const FEWEST = 5, COVERED = 0.5;
/** What is left at most of the difference among cases with the same end, or where that may be chance (by standard errors), and the part of it one end must account for. */
const LEFT = 0.3, LEFT_BY_CHANCE = 0.5, CHANCE = 3, ACCOUNTS = 0.5;

/** Times a step is done in a case that are told apart: that often, or more. */
const MOST_TIMES = 4;

/** Of each end the cases of either side and the sum of their durations' places in the order of all: whether those only differ as one side ends otherwise more often, and by which end (its place in the lists). */
export function endBehind(own: { cases: ArrayLike<number>; sum: ArrayLike<number> }, others: { cases: ArrayLike<number>; sum: ArrayLike<number> }): number | null {
  const size = own.cases.length, total = (list: ArrayLike<number>) => { let sum = 0; for (let at = 0; at < size; at++) sum += list[at]; return sum; };
  const [cases, rest] = [total(own.cases), total(others.cases)];
  if (cases < FEWEST || rest < FEWEST) return null;
  const mean = total(own.sum) / cases, gap = mean - total(others.sum) / rest, middle = (total(own.sum) + total(others.sum)) / (cases + rest);
  let covered = 0, within = 0, error = 0, best = -1, most = 0;
  for (let end = 0; end < size; end++) {
    const [a, b] = [own.cases[end], others.cases[end]];
    if (a >= FEWEST && b >= FEWEST) { covered += a; within += a * (own.sum[end] / a - others.sum[end] / b); error += a * a * (1 / a + 1 / b); }
    if (!sharesApart(a, cases, b, rest)) continue;
    const by = (a / cases - b / rest) * ((own.sum[end] + others.sum[end]) / (a + b) - middle) * Math.sign(gap);
    if (by > most) { most = by; best = end; }
  }
  if (best < 0 || covered < COVERED * cases || most < ACCOUNTS * Math.abs(gap)) return null;
  // Places in an order are spread evenly.
  const left = within / covered * Math.sign(gap), spread = (cases + rest) / Math.sqrt(12) * Math.sqrt(error) / covered;
  return left <= LEFT * Math.abs(gap) || left <= LEFT_BY_CHANCE * Math.abs(gap) && left < CHANCE * spread ? best : null;
}

/** Each of `items` that differs by nothing but how its cases end with that end. Durations are compared by their order: one case of a year is no reason. */
export function* endedOtherwiseSlices(given: readonly DurationStandOut[], breakdowns: readonly AttributeBreakdown[], cases: () => Slices<Pick<LogCases, "table" | "running">>, traces: Parameters<typeof caseValues>[0], tookOf: (index: number) => number): Slices<DurationStandOut[]> {
  // Round PF: and of what a step was done with, beside the other cases with the step: suppliers' changes refused as the old contract still runs are "quicker" as they are cancelled then.
  const asked = given.map((item) => item.reached ? undefined : breakdowns.find((entry) => entry.key === item.key && entry.level === item.level && !entry.list && (item.step !== null || entry.level === "case" || entry.perCase)));
  if (!asked.some(Boolean)) return [...given];
  const { table: { offsets, steps, names }, running } = yield* cases(), size = traces.length;
  const last = new Int32Array(size).fill(-1), ended = new Int32Array(names.length), took = new Float64Array(size).fill(NaN);
  yield* inChunks(size, (from, to) => { for (let index = from; index < to; index++) if (running[index] !== RUNNING && offsets[index] < offsets[index + 1]) { last[index] = steps[offsets[index + 1] - 1]; ended[last[index]]++; took[index] = tookOf(index); } });
  // The place of each case's duration among all of them, that of equal ones the middle of theirs.
  const sorted = took.filter((value) => !Number.isNaN(value)).sort(), rank = new Float64Array(size);
  const upTo = (value: number, equal: boolean) => { let low = 0, high = sorted.length; while (low < high) { const middle = (low + high) >> 1; if (equal ? sorted[middle] <= value : sorted[middle] < value) low = middle + 1; else high = middle; } return low; };
  yield* inChunks(size, (from, to) => { for (let index = from; index < to; index++) rank[index] = (upTo(took[index], true) + upTo(took[index], false)) / 2; });
  // Round LM-C300: a bag loaded at Paris, Frankfurt or Amsterdam took longer than the others, each on a line of its own: they are where bags are loaded
  // a second time. Where the value is read on a step, cases that do the step as many times are held against each other.
  const onlyMoreTimes = new Set<DurationStandOut>();
  for (const [at, item] of given.entries()) {
    if (!asked[at] || item.step === null) continue;
    const holds = rowTest(item.row), valueOf = onItsStep(traces, item), sides = [0, 1].map(() => ({ cases: new Float64Array(MOST_TIMES), sum: new Float64Array(MOST_TIMES) }));
    yield* inChunks(size, (from, to) => { for (let index = from; index < to; index++) {
      const value = last[index] < 0 || Number.isNaN(took[index]) ? undefined : valueOf(index);
      if (value === undefined) continue;
      let times = 0;
      for (let own = offsets[index]; own < offsets[index + 1]; own++) if (steps[own] === item.step) times++;
      const side = sides[holds(value) ? 0 : 1], place = Math.min(times, MOST_TIMES) - 1;
      if (place >= 0) { side.cases[place]++; side.sum[place] += rank[index]; }
    } });
    if (endBehind(sides[0], sides[1]) !== null) onlyMoreTimes.add(item);
  }
  const items = given.filter((item) => !onlyMoreTimes.has(item));
  const over = ended.reduce((sum, count) => sum + count, 0), place = new Int32Array(names.length).fill(-1), ends = names.map((_, step) => step).filter((step) => ended[step] >= AN_END * over);
  if (ends.length < 2) return [...items];
  ends.forEach((step, at) => { place[step] = at; });
  yield;
  const out: DurationStandOut[] = [];
  for (const [at, item] of given.entries()) {
    if (onlyMoreTimes.has(item)) continue;
    const entry = asked[at];
    if (!entry) { out.push(item); continue; }
    const holds = rowTest(item.row), valueOf = item.step === null ? caseValues(traces, entry) : onItsStep(traces, item), sides = [0, 1].map(() => ({ cases: new Float64Array(ends.length), sum: new Float64Array(ends.length) })), all = [0, 0];
    yield* inChunks(size, (from, to) => { for (let index = from; index < to; index++) {
      if (last[index] < 0 || Number.isNaN(took[index])) continue;
      const value = valueOf(index);
      if (value === undefined && item.step !== null || item.among && (!value || saysNothing(value))) continue;
      const side = sides[holds(value) ? 0 : 1], end = place[last[index]];
      all[holds(value) ? 0 : 1]++;
      if (end >= 0) { side.cases[end]++; side.sum[end] += rank[index]; }
    } });
    const end = endBehind(sides[0], sides[1]);
    if (end === null) { out.push(item); continue; }
    // Where else the difference lies is where more of them end so.
    const { within: _, ...rest } = item;
    out.push({ ...rest, ends: { step: ends[end], name: names[ends[end]], cases: all[0], held: sides[0].cases[end], others: all[1], othersHeld: sides[1].cases[end] } });
  }
  return out;
}

/** The first value a case has at the step an item is told of, or, where it is none, its value the first time; undefined without the step. */
function onItsStep(traces: Parameters<typeof caseValues>[0], { step, key, row }: DurationStandOut): (index: number) => string | null | undefined {
  const holds = rowTest(row);
  return (index) => {
    let first: string | null | undefined;
    for (const event of traces[index].events) if (event.activity === step) { const value = cellAt(event, key) ?? null; if (value !== null && holds(value)) return value; first ??= value; }
    return first;
  };
}

/** "as more of them end with “Cancelled” (29%, 10% of the others)". */
export const endedOtherwiseWords = ({ name, cases, held, others, othersHeld }: EndedOtherwise): string =>
  `as ${held * others > othersHeld * cases ? "more" : "fewer"} of them end with “${name}” (${amongCases(held, cases)}, ${shareOfCases(othersHeld, others)} of the others)`;
