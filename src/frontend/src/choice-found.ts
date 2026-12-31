// Round RK: by what the cases really go at a choice of a drawn process.
//
// "Zweitvotum nötig?" does not say when, and "Ab 500.000 €?" may be a limit nobody goes by any more. Whoever drew the process asks
// the log then: is there a number from which on nearly all go one way and nearly none below it, or a column whose values go
// different ways? It is only said where it parts the ways nearly without exception: what merely comes with a way more often is told
// by Compare.
import { amountKind, amountTextOf, amountValues, type AmountColumn } from "./case-amounts";
import { NO_VALUE, saysBilled, saysDelay, saysDoneYet, saysOutcome, saysWhen, type CaseColumns } from "./case-columns";
import { conditionWords, type NumberCondition } from "./choice-words";
import { digits, roundest } from "./number-bands";
import type { Slices } from "./slices";
import { orderOf } from "./sorted";

export interface FoundRule {
  id: string;
  label: string;
  /** The number the ways part at; null for a column of values. */
  limit: number | null;
  /** For each way what its cases have in the column: "400,000 or more", "“New”"; null for a way too few go. */
  words: readonly (string | null)[];
  /** Round RR: the same to be held against another case: the values, or the numbers. */
  takes: readonly (readonly string[] | NumberCondition | null)[];
  /** For each way: how many cases have that, and how many of them go it. */
  sides: readonly { of: number; go: number }[];
  /** The cases that go another way than theirs. */
  other: readonly number[];
  /** How surely it tells the ways, 0 to 1: the ways counted alike. */
  agrees: number;
  /** What a case has in the column. */
  has: (index: number) => string;
}

/** Cases a way needs, how often its cases must have what is said of it, how often those who have it must go it, and in how many the column must hold something. */
const ENOUGH = 12, HAVE = 0.85, GO = 0.7, KNOWN = 0.8;
/** Limits that tell the ways about as well: the roundest of them is what people go by. */
const AS_WELL = 0.004;

/** The one way each case goes, by its place; -1 for none or several. */
const onlyWay = (ways: Int32Array): Int8Array => Int8Array.from(ways, (went) => went && !(went & (went - 1)) ? 31 - Math.clz32(went) : -1);

function judged(want: (index: number) => number, way: Int8Array, many: number): Pick<FoundRule, "sides" | "other" | "agrees"> | null {
  const sides = Array.from({ length: many }, () => ({ of: 0, go: 0 })), went = new Int32Array(many), known = new Int32Array(many), other: number[] = [];
  way.forEach((own, index) => {
    if (own < 0) return;
    went[own]++;
    const should = want(index);
    if (should < 0) return;
    known[own]++; sides[should].of++;
    if (should === own) sides[should].go++; else other.push(index);
  });
  const asked = sides.flatMap((_, at) => went[at] >= ENOUGH ? [at] : []);
  if (asked.length < 2 || asked.some((at) => known[at] < KNOWN * went[at] || sides[at].go < HAVE * known[at] || sides[at].go < GO * sides[at].of)) return null;
  return { sides, other, agrees: asked.reduce((sum, at) => sum + sides[at].go / known[at], 0) / asked.length };
}

function byLimit({ id, label, ...column }: AmountColumn, way: Int8Array, pair: readonly [number, number], many: number): FoundRule | null {
  const values = amountValues({ id, label, ...column }, { how: column.likely ?? "last" }), asked: number[] = [];
  way.forEach((own, index) => { if ((own === pair[0] || own === pair[1]) && !Number.isNaN(values[index])) asked.push(index); });
  if (asked.length < 2 * ENOUGH) return null;
  const sorted = Array.from(orderOf(Float64Array.from(asked, (index) => values[index])), (at) => asked[at]), all = [0, 0];
  for (const index of asked) all[Number(way[index] === pair[1])]++;
  if (!all[0] || !all[1]) return null;
  // Going up the numbers: how well the ways are told apart by a limit before each, the first way above it or below.
  const cuts: { at: number; tells: number; above: 0 | 1 }[] = [], below = [0, 0];
  sorted.forEach((index, at) => {
    if (at && values[index] > values[sorted[at - 1]]) { const first = (1 - below[0] / all[0] + below[1] / all[1]) / 2; cuts.push(first >= 0.5 ? { at, tells: first, above: 0 } : { at, tells: 1 - first, above: 1 }); }
    below[Number(way[index] === pair[1])]++;
  });
  if (!cuts.length) return null;
  const best = cuts.reduce((most, cut) => cut.tells > most.tells ? cut : most), middle = cuts.indexOf(best);
  let from = middle, to = middle;
  while (from > 0 && cuts[from - 1].tells >= best.tells - AS_WELL) from--;
  while (to + 1 < cuts.length && cuts[to + 1].tells >= best.tells - AS_WELL) to++;
  const low = values[sorted[cuts[from].at - 1]], high = values[sorted[cuts[to].at]], own = values[sorted[best.at]], round = roundest(low, high, own) ?? own;
  // "Over 10,000": the rounder number is the last one that still goes the lower way.
  const limit = digits(low) < digits(round) ? low : round, at = asked.filter((index) => values[index] === limit), upto = at.filter((index) => way[index] === pair[1 - best.above]).length * 2 > at.length;
  const said: NumberCondition = { from: limit, fromIn: !upto, to: Infinity, toIn: false }, above = pair[best.above], under = pair[1 - best.above];
  const kept = judged((index) => Number.isNaN(values[index]) ? -1 : (upto ? values[index] > limit : values[index] >= limit) ? above : under, way, many);
  if (!kept) return null;
  const text = amountTextOf(label), takes = kept.sides.map((_, at): NumberCondition | null => at === above ? said : at === under ? { from: -Infinity, fromIn: false, to: limit, toIn: upto } : null);
  return { id, label, limit, takes, words: takes.map((one) => one && conditionWords(one)), ...kept, has: (index) => Number.isNaN(values[index]) ? "" : text(values[index]) };
}

function byValues(id: string, { label, values, of }: CaseColumns extends ReadonlyMap<string, infer C> ? C : never, way: Int8Array, many: number): FoundRule | null {
  const counts = values.map(() => new Int32Array(many)), all = new Int32Array(many);
  way.forEach((own, index) => { if (own >= 0) { all[own]++; if (of[index] !== NO_VALUE) counts[of[index]][own]++; } });
  // The way more of its cases go than of the others: of ways of 80% and 20% the first is most values' most common one.
  const wayOf = counts.map((own) => { let best = -1, most = 0; own.forEach((cases, at) => { const part = all[at] ? cases / all[at] : 0; if (part > most) { most = part; best = at; } }); return best; });
  if (new Set(wayOf.filter((own) => own >= 0)).size < 2) return null;
  const kept = judged((index) => of[index] === NO_VALUE ? -1 : wayOf[of[index]], way, many);
  if (!kept) return null;
  const named = (at: number) => { const own = values.flatMap((value, place) => wayOf[place] === at ? [{ value, cases: counts[place].reduce((sum, cases) => sum + cases, 0) }] : []).sort((a, b) => b.cases - a.cases); return own.length ? `${own.slice(0, 3).map(({ value }) => `“${value}”`).join(own.length === 2 ? " or " : ", ")}${own.length > 3 ? ` or ${own.length - 3} more` : ""}` : null; };
  return { id, label, limit: null, takes: kept.sides.map((_, at) => { const own = values.filter((_, place) => wayOf[place] === at); return own.length ? own : null; }), words: kept.sides.map((_, at) => named(at)), ...kept, has: (index) => of[index] === NO_VALUE ? "" : values[of[index]] };
}

/** What parts the ways of a choice in the log; null where nothing does nearly without exception. `ways`: those each case went, a bit for each. */
export function* foundRuleSlices(ways: Int32Array, many: number, { amounts, columns }: { amounts?: { columns: readonly AmountColumn[] }; columns?: CaseColumns }): Slices<FoundRule | null> {
  const way = onlyWay(ways), went = new Int32Array(many);
  for (const own of way) if (own >= 0) went[own]++;
  const asked = [...went.keys()].filter((at) => went[at] >= ENOUGH), found: FoundRule[] = [];
  if (asked.length < 2) return null;
  if (asked.length === 2) for (const column of amounts?.columns ?? []) {
    if (column.running || column.against || saysBilled(column.label) || saysDelay(column.label) || saysWhen(column.label)) continue;
    yield;
    const own = byLimit(column, way, [asked[0], asked[1]], many);
    if (own) found.push(own);
  }
  for (const [id, column] of columns ?? []) {
    // What came of the choice, or came with a later step, did not decide it.
    if (column.late || column.came !== undefined || column.changes || column.values.length < 2 || saysOutcome(column.label) || saysWhen(column.label) || saysDoneYet(column.label, column.values)) continue;
    yield;
    const own = byValues(id, column, way, many);
    if (own && !found.some((other) => other.id === id)) found.push(own);
  }
  // Of two as good a sum of money is what limits are set in.
  return found.sort((a, b) => Math.round(100 * (b.agrees - a.agrees)) || Number(amountKind(b.label) === 2) - Number(amountKind(a.label) === 2))[0] ?? null;
}
