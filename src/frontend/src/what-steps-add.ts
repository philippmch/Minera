// Round LM-C208: what each step adds to what a case comes to.
//
// The cost of a repair follows from what was done, and the app said so in up to three findings of their own: "Cases going
// through “Part ordered” have a higher Cost: typically 228.44 EUR, the others 94.66 EUR", then the same of "Second repair",
// whose cases often had a part as well. None said what the part costs. Here the steps are looked at together: a sum of what
// each adds, step by step the one that explains the most of what is left, as long as each adds something of its own.
import type { Trace } from "./types";
import { inChunks, type Slices } from "./slices";
import { inOrder } from "./sorted";

export interface StepAdds { step: number; /** What it adds, each time it is done where `each`. */ amount: number; each: boolean; /** Cases of the log that go through it. */ cases: number; }

/** Cases read, spread over the log; steps told at most. */
const SAMPLED = 20_000, MOST = 5;
/** How much of what the cases come to must follow from the steps told together, how much one more must explain, and how many errors what it adds must be from nothing. */
const EXPLAINED = 0.6, ONE_MORE = 0.01, ERRORS = 5;
/** Of the largest and the smallest amounts, the share taken for the next one: one bill of a million is no step's. */
const CUT = 0.005;

/** The steps that make up an amount of the cases (`values`; NaN: none), the one that adds the most first; null where no two of them do. */
export function* stepsAddSlices(traces: readonly Trace[], values: Float64Array, width: number, fewest: number): Slices<StepAdds[] | null> {
  const size = traces.length, came = new Int32Array(width), again = new Int32Array(width), places = new Float64Array(width), known: number[] = [];
  const times = new Int32Array(width);
  const countOf = (index: number, touch: (step: number, count: number, place: number) => void) => {
    const steps: number[] = [];
    for (const { activity, lifecycle } of traces[index].events) if (lifecycle !== "start" && times[activity]++ === 0) steps.push(activity);
    steps.forEach((step, place) => { touch(step, times[step], place); times[step] = 0; });
  };
  yield* inChunks(size, (from, to) => { for (let index = from; index < to; index++) if (!Number.isNaN(values[index])) { known.push(index); countOf(index, (step, count, place) => { came[step]++; places[step] += place; if (count > 1) again[step]++; }); } });
  if (known.length < 4 * fewest) return null;
  const every = Math.max(1, Math.ceil(known.length / SAMPLED)), read = known.filter((_, at) => at % every === 0), rows = read.length;
  const sorted = inOrder(Float64Array.from(read, (index) => values[index])), low = sorted[Math.floor(CUT * (rows - 1))], high = sorted[Math.ceil((1 - CUT) * (rows - 1))];
  const y = Float64Array.from(read, (index) => Math.min(high, Math.max(low, values[index])));

  // Whether a case goes through a step, and how often where some do it again.
  let tried: { step: number; each: boolean; x: Float64Array }[] = [], placeOf = new Map<string, number>();
  // Of the steps the same cases go through the one they come to first is named: what is repaired is tested, and then paid.
  for (const step of [...came.keys()].filter((step) => came[step] > 0).sort((a, b) => places[a] / came[a] - places[b] / came[b])) {
    if (came[step] >= fewest && known.length - came[step] >= fewest) { placeOf.set(`${step}`, tried.length); tried.push({ step, each: false, x: new Float64Array(rows) }); }
    if (again[step] >= fewest) { placeOf.set(`${step}+`, tried.length); tried.push({ step, each: true, x: new Float64Array(rows) }); }
  }
  if (tried.length < 2) return null;
  yield* inChunks(rows, (from, to) => { for (let row = from; row < to; row++) countOf(read[row], (step, count) => {
    const once = placeOf.get(`${step}`), each = placeOf.get(`${step}+`);
    if (once !== undefined) tried[once].x[row] = 1;
    if (each !== undefined) tried[each].x[row] = count;
  }); });

  // Tested again is what was repaired again: the second repair is what is charged for, and it has a name of its own.
  tried = tried.filter((one) => !one.each || !tried.some((other) => !other.each && other.step !== one.step && alike(one.x, other.x)));

  // One step after the other, each made free of those before it: what is left of its own is what it can explain.
  const centred = (list: Float64Array) => { const middle = list.reduce((sum, one) => sum + one, 0) / rows; for (let row = 0; row < rows; row++) list[row] -= middle; return list; };
  const dot = (a: Float64Array, b: Float64Array) => { let sum = 0; for (let row = 0; row < rows; row++) sum += a[row] * b[row]; return sum; };
  const left = centred(Float64Array.from(y)), all = dot(left, left), own = tried.map(({ x }) => centred(Float64Array.from(x))), first = own.map((x) => dot(x, x));
  if (!all) return null;
  const picked: number[] = [];
  let rest = all;
  while (picked.length < MOST) {
    let best = -1, most = ONE_MORE * all;
    for (let at = 0; at < tried.length; at++) {
      if (picked.some((other) => tried[other].step === tried[at].step)) continue;
      yield;
      const length = dot(own[at], own[at]);
      // (Nearly) the same cases as those before it: nothing of its own to tell.
      if (length < 0.05 * first[at]) continue;
      const with_ = dot(own[at], left), explains = with_ * with_ / length;
      if (with_ > 0 && explains > most * (best < 0 ? 1 : 1.001)) { best = at; most = explains; }
    }
    if (best < 0) break;
    const base = own[best], length = dot(base, base);
    picked.push(best);
    const take = (list: Float64Array) => { const part = dot(list, base) / length; if (part) for (let row = 0; row < rows; row++) list[row] -= part * base[row]; };
    take(left);
    own.forEach((list, at) => { if (at !== best && !picked.includes(at)) take(list); });
    rest -= most;
    yield;
  }
  if (picked.length < 2 || 1 - rest / all < EXPLAINED) return null;
  const amounts = solved(picked.map((at) => centred(Float64Array.from(tried[at].x))), centred(Float64Array.from(y)), dot);
  if (!amounts) return null;
  const noise = Math.sqrt(rest / Math.max(1, rows - picked.length - 1));
  // Each adds something beyond chance: a step that takes something off, or nothing, is no part of a sum.
  if (amounts.some(({ amount, error }) => amount < ERRORS * noise * error)) return null;
  return picked.map((at, place): StepAdds => ({ step: tried[at].step, each: tried[at].each, amount: amounts[place].amount, cases: came[tried[at].step] })).sort((a, b) => b.amount - a.amount);
}

/** Whether (nearly) the same cases do one step more than once (`times`) and go through another (`through`). */
function alike(times: Float64Array, through: Float64Array): boolean {
  let both = 0, either = 0;
  for (let row = 0; row < times.length; row++) { const again = times[row] > 1, does = through[row] > 0; if (again || does) either++; if (again && does) both++; }
  return both >= 0.9 * either;
}

/** What each of some columns adds with the others beside it, and how unsure that is for noise of 1; null where they cannot be told apart. */
function solved(columns: readonly Float64Array[], y: Float64Array, dot: (a: Float64Array, b: Float64Array) => number): { amount: number; error: number }[] | null {
  const width = columns.length, table = columns.map((a, row) => [...columns.map((b) => dot(a, b)), dot(a, y), ...columns.map((_, at) => Number(at === row))]);
  for (let at = 0; at < width; at++) {
    let most = at;
    for (let row = at + 1; row < width; row++) if (Math.abs(table[row][at]) > Math.abs(table[most][at])) most = row;
    [table[at], table[most]] = [table[most], table[at]];
    const top = table[at][at];
    if (!(Math.abs(top) > 1e-9)) return null;
    table[at] = table[at].map((cell) => cell / top);
    for (let row = 0; row < width; row++) if (row !== at) { const part = table[row][at]; table[row] = table[row].map((cell, place) => cell - part * table[at][place]); }
  }
  return table.map((row, at) => ({ amount: row[width], error: Math.sqrt(Math.max(0, row[width + 1 + at])) }));
}
