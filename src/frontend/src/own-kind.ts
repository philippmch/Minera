// Round SB: what is told of one of many customers, machines or lifts by name, though all like it do the same.
//
// Of 9,000 lifts some are looked after under a contract and some on demand, and only what is on demand is billed: "100% of the cases with lift id
// “L13773” end with “Invoice paid”, 39% of the others; also with “L16192” (100%)" stood among the first lines, of three of 3,600 such lifts. Another was
// told for its slow approvals: it is in the region where all approvals are. A value that always comes with one value of another column is held
// against the other cases with that one here.
import { caseValues, rowTest, type AttributeBreakdown, type AttributeValueRow } from "./attribute-breakdown";
import { logFactorial } from "./chance";
import type { LongTail } from "./long-tails";
import { inChunks, type Slices } from "./slices";
import { caseTimesWalk } from "./step-spans";
import type { SpanMeasure } from "./attribute-breakdown";
import type { LogCases } from "./over-time";
import type { Trace } from "./types";

interface Log { traces: readonly Trace[]; breakdowns: readonly AttributeBreakdown[] }
/** Who has more values than this is one of many; a kind has as many at most. */
export const KINDS = 24;
/** Each of the many is of one kind: so few of the cases are of another than most of its own, beside those that are not of the kind most cases are. */
const ASTRAY = 0.1;
/** What must be left of a difference beside its kind; how much of it the kind makes for its luck to be asked, and what luck may do among all of them; cases of its kind to go by. */
const LEFT = 0.4, FROM_KIND = 0.2, BY_LUCK = 0.05, FEWEST = 20;

/** The logarithm of the chance of `held` or more of `cases`, each with `share`. */
function luckOf(held: number, cases: number, share: number): number {
  const each = Math.log(share), not = Math.log1p(-share), ways = (does: number) => logFactorial(cases) - logFactorial(does) - logFactorial(cases - does) + does * each + (cases - does) * not, first = ways(held);
  let sum = 0;
  for (let does = held; does <= cases; does++) { const part = Math.exp(ways(does) - first); sum += part; if (part < 1e-9 * sum) break; }
  return first + Math.log(sum);
}

/** Whether each value of `own` (the place of one by case, -1 without one) comes with one of the `kinds` kinds at most; one that a single case has says nothing of that. */
export function* eachOfOneSlices(own: ArrayLike<number>, count: number, at: ArrayLike<number>, kinds: number): Slices<boolean> {
  const table = new Int32Array(count * kinds), all = new Int32Array(kinds);
  yield* inChunks(own.length, (from, to) => { for (let index = from; index < to; index++) if (own[index] >= 0 && at[index] >= 0) { table[own[index] * kinds + at[index]]++; all[at[index]]++; } });
  let sum = 0, astray = 0;
  for (let value = 0; value < count; value++) { let most = 0, cases = 0; for (let kind = 0; kind < kinds; kind++) { const here = table[value * kinds + kind]; cases += here; if (here > most) most = here; } if (cases > 1) { sum += cases; astray += cases - most; } }
  return sum > 0 && astray <= ASTRAY * (sum - all.reduce((most, cases) => Math.max(most, cases), 0));
}

/** The columns every value of `entry` has one value of: for each the place of its value by case, -1 without one. */
function* kindsOfSlices({ traces, breakdowns }: Log, entry: AttributeBreakdown): Slices<Int32Array[]> {
  const size = traces.length, placed = function* (of: AttributeBreakdown): Slices<{ at: Int32Array; count: number }> {
    const places = new Map<string, number>(), at = new Int32Array(size).fill(-1), valueOf = caseValues(traces, of);
    yield* inChunks(size, (from, to) => { for (let index = from; index < to; index++) {
      const value = valueOf(index);
      if (value === null || value === undefined || value === "") continue;
      let place = places.get(value);
      if (place === undefined) places.set(value, place = places.size);
      at[index] = place;
    } });
    return { at, count: places.size };
  };
  const others = breakdowns.filter((other) => other.key !== entry.key && (other.level === "case" || other.perCase) && !other.numeric && !other.dates && !other.list && other.distinct > 1 && other.distinct <= KINDS);
  if (!others.length) return [];
  const own = yield* placed(entry), out: Int32Array[] = [];
  for (const other of others) {
    const { at, count } = yield* placed(other);
    if (yield* eachOfOneSlices(own.at, own.count, at, count)) out.push(at);
    yield;
  }
  return out;
}

/** Whether the difference between the cases of `side` 1 and those of 0 is there beside the other cases of its kind as well; `yes`: each case does it (1) or not (0), and the value is one of `many`. */
export function beyondKind(kind: ArrayLike<number>, side: ArrayLike<number>, value: ArrayLike<number>, yes: boolean, many: number): boolean {
  const counts = new Map<number, number>();
  for (let index = 0; index < side.length; index++) if (side[index] === 1) counts.set(kind[index], (counts.get(kind[index]) ?? 0) + 1);
  const own = [...counts].sort((a, b) => b[1] - a[1])[0]?.[0] ?? -1;
  if (own < 0) return true;
  // Its cases, all others, and the others of its kind.
  const cases = [0, 0, 0], sums = [0, 0, 0];
  for (let index = 0; index < side.length; index++) {
    const one = value[index];
    if (side[index] < 0 || Number.isNaN(one)) continue;
    const at = side[index] === 1 ? 0 : 1;
    cases[at]++; sums[at] += one;
    if (at && kind[index] === own) { cases[2]++; sums[2] += one; }
  }
  if (!cases[0] || !cases[1] || cases[2] < FEWEST) return true;
  const [its, all, alike] = sums.map((sum, at) => sum / cases[at]), gap = its - all, left = (its - alike) * Math.sign(gap);
  if (left < LEFT * Math.abs(gap)) return false;
  if (!yes || left > (1 - FROM_KIND) * Math.abs(gap)) return true;
  const share = Math.min(1 - 0.5 / cases[2], Math.max(0.5 / cases[2], alike));
  return (gap > 0 ? luckOf(sums[0], cases[0], share) : luckOf(cases[0] - sums[0], cases[0], 1 - share)) < Math.log(BY_LUCK / many);
}

/** What is told of one of many by name, without what all of its kind do; `valued`: what a finding counts of each case, NaN for one that does not count, null where it is not held against them. */
export function* beyondKindSlices<T extends { key: string; level: string; row: AttributeValueRow; more?: readonly { row: AttributeValueRow }[] }>(found: T[], log: Log, valued: (item: T) => Slices<Float64Array | null>, yes: boolean, /** What was found of the columns, for the next that asks. */ kinds = new Map<AttributeBreakdown, Int32Array[]>()): Slices<T[]> {
  const { traces, breakdowns } = log, out: T[] = [];
  for (const item of found) {
    const entry = breakdowns.find(({ key, level, perCase }) => key === item.key && level === item.level && (level === "case" || perCase));
    if (!entry || entry.distinct <= KINDS || item.row.band || item.row.period || item.row.item || item.row.values || item.row.picked || entry.dates || entry.list) { out.push(item); continue; }
    let own = kinds.get(entry);
    if (!own) kinds.set(entry, own = yield* kindsOfSlices(log, entry));
    const value = own.length ? yield* valued(item) : null;
    if (!value) { out.push(item); continue; }
    const valueOf = caseValues(traces, entry), stands = function* (row: AttributeValueRow): Slices<boolean> {
      const side = new Int8Array(traces.length).fill(-1), hit = rowTest(row);
      yield* inChunks(traces.length, (from, to) => { for (let index = from; index < to; index++) { const one = valueOf(index); if (one !== null && one !== undefined && one !== "") side[index] = hit(one) ? 1 : 0; } });
      return own.every((kind) => beyondKind(kind, side, value, yes, entry.distinct));
    };
    if (!(yield* stands(item.row))) continue;
    const more: { row: AttributeValueRow }[] = [];
    for (const other of item.more ?? []) if (yield* stands(other.row)) more.push(other);
    out.push(item.more && more.length < item.more.length ? { ...item, more: more.length ? more : undefined } : item);
    yield;
  }
  return out;
}

/** The same of who is left lying long, now and then (long-tails.ts). */
export const tailsBeyondKind = (found: LongTail[], log: Log, { table }: Pick<LogCases, "table">, measure: SpanMeasure): Slices<LongTail[]> => beyondKindSlices(found, log, function* ({ from: begin, to: end, cut }) {
  const size = table.ids.length, value = new Float64Array(size).fill(NaN), walk = yield* caseTimesWalk(table, measure);
  yield* inChunks(size, (from, to) => { for (let index = from; index < to; index++) walk(index, (a, b, seconds) => { if (a === begin && b === end && !Number.isNaN(seconds)) value[index] = Math.max(Number.isNaN(value[index]) ? 0 : value[index], seconds > cut.seconds ? 1 : 0); }); });
  return value;
}, true);
