// Round QP: one case held against those that went as it did. "Similar cases" said that a case took longer than all of them, and left it to
// the reader to find where; and that a third of them share its region, or that those do take longer, was nowhere.
import { DURATION_CASES, compareMedians, type SpanMeasure } from "./attribute-breakdown";
import { amountTextOf } from "./case-amounts";
import { NO_VALUE } from "./case-columns";
import type { FlatCases } from "./flat-cases";
import { leastGap } from "./least-gap";
import { alikeFacts, alikeSlices, type AlikeFacts, type CasesAlike } from "./like-case";
import type { LogCases } from "./over-time";
import type { Slices } from "./slices";
import { ascending } from "./sorted";

const middle = (times: readonly number[]): number => { const sorted = ascending(times); return sorted[sorted.length >> 1]; };

/** A stretch of the case that took longer than it does in the cases like it. */
export interface Longer {
  after: string; step: string;
  /** What it did in between, which the others mostly do not. */ between: string[];
  seconds: number;
  /** What the others typically take; null where they do not go this way. */ typical: number | null;
  /** Who did the step it waited for. */ who: string | null;
}
/** Another case must do a step after another at least this often for it to be what they do. */
const FEWEST = 5, PART = 0.2;
/** The case must have taken so many times as long as the others typically do for the reason to be asked for; what is told holds this share of the difference, each stretch at least this. */
const CLEARLY = 1.25, MOST = 0.7, WORTH_TELLING = 0.15, STRETCHES = 3;

/** How long the cases like it took from one step to the next, up to where they were compared. */
function stretchesOf({ offsets, steps, ends }: FlatCases, { cases }: Pick<CasesAlike, "cases">, measure: SpanMeasure): (from: number, to: number) => number | null {
  const found = new Map<number, Map<number, number[]>>(), known = new Map<number, number | null>(), wide = 1 << 20;
  for (const { index, upTo } of cases) for (let at = offsets[index] + 1; at < offsets[index] + upTo; at++) {
    const took = measure(ends[at - 1], ends[at]);
    if (!(took >= 0)) continue;
    let own = found.get(steps[at - 1]);
    if (!own) found.set(steps[at - 1], own = new Map());
    const list = own.get(steps[at]);
    if (list) list.push(took); else own.set(steps[at], [took]);
  }
  const least = Math.max(Math.min(FEWEST, cases.length), PART * cases.length);
  return (from, to) => {
    const key = from * wide + to;
    let typical = known.get(key);
    if (typical === undefined) { const times = found.get(from)?.get(to); known.set(key, typical = times && times.length >= least ? middle(times) : null); }
    return typical;
  };
}

/** Where a case that took clearly longer than those like it lost its time, the most first; none where it did not. */
export function whereLonger({ table }: LogCases, seconds: Float64Array, found: CasesAlike, typicalCase: number | null, measure: SpanMeasure): Longer[] {
  const { offsets, steps, ends, names, people } = table, from = offsets[found.own], to = offsets[found.own + 1], own = seconds[found.own];
  if (found.running || typicalCase === null || !(own > CLEARLY * typicalCase) || own - typicalCase < leastGap(table) || found.cases.length < FEWEST) return [];
  const typicalOf = stretchesOf(table, found, measure), stretches: (Longer & { over: number })[] = [], extra = own - typicalCase;
  for (let at = from; at < to - 1;) {
    // Steps the others do not do lie between two that follow each other there.
    let next = at + 1, typical = typicalOf(steps[at], steps[next]);
    if (typical === null) for (let further = at + 2; further < Math.min(to, at + 12); further++) { const there = typicalOf(steps[at], steps[further]); if (there !== null) { next = further; typical = there; break; } }
    const took = measure(ends[at], ends[next]), doer = people?.of[next] ?? -1;
    if (took >= 0) stretches.push({ after: names[steps[at]], step: names[steps[next]], between: [...new Set(steps.subarray(at + 1, next))].map((step) => names[step]), seconds: took, typical, who: doer < 0 ? null : people!.spelled?.[doer] ?? people!.names[doer], over: took - (typical ?? 0) });
    at = next;
  }
  const told: Longer[] = [];
  let sum = 0;
  for (const { over, ...stretch } of stretches.sort((a, b) => b.over - a.over)) {
    if (told.length === STRETCHES || sum >= MOST * extra || over < WORTH_TELLING * extra) break;
    told.push(stretch); sum += over;
  }
  return told;
}

/** "“Car repaired” came 40 days after “Repair approved”, typically 8 days". */
export function longerWords({ after, step, between, seconds, typical, who }: Longer, words: (seconds: number) => string): string {
  const others = typical === null ? "which hardly any of the others do" : typical < 1 ? "typically at once" : `typically ${words(typical)}`, by = who ? `, done by ${who},` : "";
  if (between.length) return `${after === step ? `from one “${step}” to the next` : `from “${after}” to “${step}”`} it took ${words(seconds)} with ${between.slice(0, 2).map((name) => `“${name}”`).join(" and ")}${between.length > 2 ? " and more" : ""} in between, ${others}`;
  if (after === step) return `“${step}” was done again after ${words(seconds)}${who ? ` by ${who}` : ""}, ${others}`;
  return `“${step}”${by} came ${words(seconds)} after “${after}”, ${others}`;
}

/** How long a case still running has been at its last step, beside how long the cases like it stayed there. */
export interface StaysAt { step: string; seconds: number; typical: number; /** So many of `of` went on sooner. */ sooner: number; of: number; }
export function staysAt({ table, end }: LogCases, found: CasesAlike, measure: SpanMeasure): StaysAt | null {
  const { offsets, steps, ends, names } = table, last = offsets[found.own + 1] - 1, seconds = measure(ends[last], end), waits: number[] = [];
  if (!found.running || !(seconds > 0)) return null;
  for (const { index, upTo } of found.cases) {
    const at = offsets[index] + upTo - 1;
    if (steps[at] !== steps[last] || at + 1 >= offsets[index + 1]) continue;
    const wait = measure(ends[at], ends[at + 1]);
    if (wait >= 0) waits.push(wait);
  }
  return waits.length < FEWEST ? null : { step: names[steps[last]], seconds, typical: middle(waits), sooner: waits.filter((wait) => wait < seconds).length, of: waits.length };
}

/** A value of the case that others may share: its region, or an amount about as high. */
export interface SharedKind { id: string; label: string; value: string; holds: (index: number) => boolean; }
/** An amount is about as high within this many times. */
const ABOUT = 1.25;

/** What kind of case it is, by the columns that tell cases apart; not what came of it in the end. */
export function kindsOf(table: FlatCases, own: number): SharedKind[] {
  const kinds: SharedKind[] = [];
  for (const [id, { label, values, of, tells, late }] of table.columns ?? []) if (tells && !late && of[own] !== NO_VALUE) { const place = of[own]; kinds.push({ id, label, value: values[place], holds: (index) => of[index] === place }); }
  for (const { id, label, last, likely, running, against } of table.amounts?.columns ?? []) {
    const amount = last[own];
    if (likely === null || running || against || !(amount > 0) || kinds.some((kind) => kind.id === id)) continue;
    const text = amountTextOf(label), low = amount / ABOUT, high = amount * ABOUT;
    kinds.push({ id, label, value: `about ${text(amount)}`, holds: (index) => last[index] >= low && last[index] <= high });
  }
  return kinds;
}

/** Among the cases like it, those that also share a value (not one that all of them do), and whether that goes with other times. */
export interface KindBeside { kind: SharedKind; cases: number; apart: { median: number; others: number } | null; }
export function* kindsBesideSlices(table: FlatCases, seconds: Float64Array, { own, kin, running }: CasesAlike, kinds: readonly SharedKind[], /** Those it is compared within already. */ within: readonly string[] = []): Slices<KindBeside[]> {
  const timed = kin.filter((index) => !Number.isNaN(seconds[index])), compared = !running && timed.length >= 2 * DURATION_CASES && !Number.isNaN(seconds[own]);
  yield;
  const all = compared ? ascending(timed.map((index) => seconds[index])) : null, least = leastGap(table), found: KindBeside[] = [];
  for (const kind of kinds) {
    yield;
    const cases = kin.reduce((sum, index) => sum + Number(kind.holds(index)), 0);
    if (cases === kin.length && !within.includes(kind.id)) continue;
    yield;
    const theirs = all && compareMedians(all, ascending(timed.filter(kind.holds).map((index) => seconds[index])), least, true, kinds.length);
    found.push({ kind, cases, apart: theirs && { median: theirs.median, others: theirs.othersMedian } });
  }
  return found;
}

/** So many cases must have gone much the same way for what they took to be typical, and be as like as this. */
const TO_GO_BY = 10, MUCH_ALIKE = 0.8;
/** What an opened case is told by: those that went as it did, what they took, and where it was slower; null where too few did. */
export interface Beside { near: CasesAlike; facts: AlikeFacts; longer: Longer[]; stays: StaysAt | null; }
export function* besideSlices(cases: LogCases, seconds: Float64Array, index: number, measure: SpanMeasure): Slices<Beside | null> {
  const found = yield* alikeSlices(cases, index), near = { ...found, cases: found.cases.filter(({ alike }) => alike >= MUCH_ALIKE) };
  if (near.cases.length < TO_GO_BY) return null;
  yield;
  const facts = alikeFacts(cases, seconds, near);
  return { near, facts, longer: whereLonger(cases, seconds, near, facts.median, measure), stays: staysAt(cases, near, measure) };
}

/** For each of a few cases, by their ids, where it lost its time beside those that went as it did; and the wait most of them have in common. */
export interface SlowWhere { of: Map<string, Longer | null>; common: { after: string; step: string; cases: number } | null; }
export function* slowWhereSlices(cases: LogCases, seconds: Float64Array, ids: readonly string[], measure: SpanMeasure): Slices<SlowWhere> {
  const wanted = new Set(ids), of: SlowWhere["of"] = new Map(), counts = new Map<string, { after: string; step: string; cases: number }>();
  for (let index = 0; index < cases.table.ids.length; index++) {
    const id = cases.table.ids[index];
    if (!wanted.has(id) || of.has(id)) continue;
    const first = (yield* besideSlices(cases, seconds, index, measure))?.longer[0] ?? null;
    of.set(id, first);
    if (!first) continue;
    const key = `${first.after}\u0000${first.step}`, own = counts.get(key);
    if (own) own.cases++; else counts.set(key, { after: first.after, step: first.step, cases: 1 });
  }
  const [common] = [...counts.values()].sort((a, b) => b.cases - a.cases);
  return { of, common: common && common.cases >= 3 && 2 * common.cases >= of.size ? common : null };
}
