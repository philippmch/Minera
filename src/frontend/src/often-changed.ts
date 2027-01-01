// Round LM-C346: what comes of a value that keeps changing.
//
// Tickets handed from group to group three times or more end in a complaint in 45% of the cases, the others in 5%; an issue whose due date was put
// off twice is dropped. No single value says so, and what stands in the column at one step or another neither. So the times a case's value has
// changed before it came to a step are counted, and whether it went back to one it had before. Where a step says it ("Reassigned", "Reminder sent"),
// how often that was done is counted: that cases do it more than once was told, and not what comes of them.
import type { AttributeBreakdown, SpanMeasure } from "./attribute-breakdown";
import { errorsAmong } from "./chance";
import { leastGap, leastOfWaits } from "./least-gap";
import type { LogCases } from "./over-time";
import type { Slices } from "./slices";
import { inOrder } from "./sorted";
import { middleOf } from "./timing-overview";
import { apart, comeTo, cutOf, overOf, saidAt, someSlices, spaced, varies, type Beside, type BesideReading, type BesideWait, type Some } from "./two-numbers";
import type { Trace } from "./types";

/** Columns looked at, cases on either side, and different values a column of texts has at most. */
const MOST_COLUMNS = 6, FEWEST = 30, MOST_DIFFERENT = 500;
/** A value that is another one at more of the rows than this is each row's own; and the part of its changes that must not follow from the step they come with. */
const EACH_ROWS = 0.5, NOT_THE_STEPS = 0.2;
/** How much clearer the changes must say it than how many events a case has; how much clearer that it went back than how often it changed. */
const AS_CLEAR = 0.98, CLEARER = 1.1;
/** How many times as long the cases take. */
const LONGER = 1.5;
/** A number that only counts on, or what is left of something, changes as the case goes on. */
const GOES_ON = /(^|[^\p{L}])(id|no|nr|num|number|nummer|numero|seq|sequence|index|line|row|pos|position|version|attempts?|round|total|cumulative|sum|summe|balance|saldo|progress|percent|remaining|rest|hours?|minutes?|seconds?|stunden|minuten|elapsed|duration|dauer|status|state|stage|phase|updated|modified|changed|geändert)([^\p{L}]|$)/iu;

const mayChange = (entry: AttributeBreakdown): boolean => varies(entry) && !entry.restates && !entry.howFar && !entry.list && entry.distinct > 1 && (entry.dates || entry.numeric || entry.distinct <= MOST_DIFFERENT) && !GOES_ON.test(spaced(entry.key));

/** Steps looked at that some of the cases do again. */
const MOST_AGAIN = 8;

/** How often each case's value had changed, whether it had gone back to an earlier one, and how many events there were, before the case came to a step (`step` null: all along). */
interface Changes { times: Float64Array; back: Float64Array; events: Float64Array; came: Uint8Array; }
function changesBefore(own: Float64Array, { cases, offsets, steps }: Some, step: number | null): Changes {
  const size = cases.length, found: Changes = { times: new Float64Array(size).fill(NaN), back: new Float64Array(size), events: new Float64Array(size), came: new Uint8Array(size) };
  for (let one = 0; one < size; one++) {
    let last = NaN, times = 0, back = 0, at = offsets[one];
    const had = new Set<number>();
    for (; at < offsets[one + 1]; at++) {
      if (steps[at] === step) { found.came[one] = 1; break; }
      const value = own[at];
      if (Number.isNaN(value) || value === last) continue;
      if (!Number.isNaN(last)) { times++; if (had.has(value)) back = 1; }
      had.add(value); last = value;
    }
    if (Number.isNaN(last)) continue;
    found.times[one] = times; found.back[one] = back; found.events[one] = at - offsets[one];
  }
  return found;
}

/** How often each case had done the step `done` before it came to `step`, and how many events there were. */
function doneBefore({ cases, offsets, steps }: Some, done: number, step: number): Changes {
  const size = cases.length, found: Changes = { times: new Float64Array(size), back: new Float64Array(size), events: new Float64Array(size), came: new Uint8Array(size) };
  for (let one = 0; one < size; one++) {
    let at = offsets[one];
    for (; at < offsets[one + 1]; at++) { if (steps[at] === step) { found.came[one] = 1; break; } if (steps[at] === done) found.times[one]++; }
    found.events[one] = at - offsets[one];
  }
  return found;
}
/** The steps enough of the cases do again, those most of them do first. */
function doneAgain({ cases, offsets, steps }: Some, width: number): number[] {
  const times = new Int32Array(width), again = new Int32Array(width);
  for (let one = 0; one < cases.length; one++) {
    for (let at = offsets[one]; at < offsets[one + 1]; at++) if (++times[steps[at]] === 2) again[steps[at]]++;
    for (let at = offsets[one]; at < offsets[one + 1]; at++) times[steps[at]] = 0;
  }
  return Array.from(again.keys()).filter((step) => again[step] >= FEWEST).sort((a, b) => again[b] - again[a]).slice(0, MOST_AGAIN);
}

/** Whether a value changes by itself: not at nearly every row, and not just where the case goes on to a step that always changes it. */
function changesByItself(own: Float64Array, { cases, offsets, steps }: Some, width: number): boolean {
  const ways = new Map<number, [number, number]>();
  let read = 0, changes = 0, cased = 0;
  for (let one = 0; one < cases.length; one++) {
    let last = NaN, before = -1, own1 = 0;
    for (let at = offsets[one]; at < offsets[one + 1]; at++) {
      if (Number.isNaN(own[at])) continue;
      if (before >= 0) {
        const way = steps[before] * width + steps[at], sums = ways.get(way) ?? [0, 0], changed = Number(own[at] !== last);
        sums[0]++; sums[1] += changed; ways.set(way, sums); read++; changes += changed; own1 += changed;
      }
      last = own[at]; before = at;
    }
    if (own1) cased++;
  }
  if (cased < FEWEST || changes > EACH_ROWS * read) return false;
  let left = 0;
  for (const [all, changed] of ways.values()) left += Math.min(changed, all - changed);
  return left >= NOT_THE_STEPS * changes;
}

export function* changeSlices(traces: readonly Trace[], { table, running }: Pick<LogCases, "table" | "running">, breakdowns: readonly AttributeBreakdown[], measure: SpanMeasure): Slices<{ readings: BesideReading[]; waits: BesideWait[] }> {
  const readings: BesideReading[] = [], waits: BesideWait[] = [], columns = breakdowns.filter(mayChange).slice(0, MOST_COLUMNS), { over, sampled } = overOf(table, running), width = table.names.length;
  if (over.length < 2 * FEWEST) return { readings, waits };
  const some = yield* someSlices(sampled, table), { asked } = comeTo(some, width), again = doneAgain(some, width), errors = errorsAmong((columns.length + again.length) * (asked.length + 1) * 10), least = leastOfWaits(leastGap(table));
  yield;
  for (const entry of columns) {
    const { key } = entry, text = !entry.numeric && !entry.dates, own = yield* saidAt(traces, table.offsets, some, entry, text, entry.dates);
    if (!changesByItself(own, some, width)) continue;
    let best: { by: "times" | "back"; step: number | null; limit: number; beyond: number } | null = null;
    // The step it goes with most clearly, or that the cases take longer.
    const looked = (step: number | null, { times, back, events, came }: Changes) => {
      const cut = (values: Float64Array) => { const found = cutOf(values, came, 1, [0], errors, true); return found?.more ? found : null; }, often = cut(times), returned = cut(back.map((one, at) => Number.isNaN(times[at]) ? NaN : one));
      const clearer = returned && returned.beyond >= CLEARER * (often?.beyond ?? 0) ? { ...returned, by: "back" as const } : often && { ...often, by: "times" as const };
      // Who has more events has more changes as well: what the events say as clearly is no news of the value.
      if (!clearer || clearer.beyond < AS_CLEAR * (cut(events.map((all, at) => Number.isNaN(times[at]) ? NaN : all))?.beyond ?? 0)) return;
      if (!best || clearer.beyond > best.beyond) best = { by: clearer.by, step, limit: clearer.by === "back" ? 0 : clearer.limit, beyond: clearer.beyond };
    };
    for (const step of asked) { looked(step, changesBefore(own, some, step)); yield; }
    const whole = sampled === over ? some : yield* someSlices(over, table);
    const spanOf = (index: number) => { const from = table.offsets[index], to = table.offsets[index + 1] - 1, begun = table.starts && table.starts[from] <= table.ends[from] ? table.starts[from] : table.ends[from]; return to > from ? measure(begun, table.ends[to]) : NaN; };
    if (!best) {
      const took = Float64Array.from(some.cases, spanOf), middle = middleOf(inOrder(took.filter((seconds) => !Number.isNaN(seconds)))), all = changesBefore(own, some, null);
      looked(null, { ...all, times: all.times.map((times, one) => Number.isNaN(took[one]) ? NaN : times), came: Uint8Array.from(took, (seconds) => Number(seconds > middle)) });
      yield;
    }
    if (!best) continue;
    // And how it is in all of the cases.
    const { by, step, limit, beyond } = best as { by: "times" | "back"; step: number | null; limit: number; beyond: number }, said = whole === some ? own : yield* saidAt(traces, table.offsets, whole, entry, text, entry.dates), { times, back, came } = changesBefore(said, whole, step);
    const beside: Beside = { key, by, above: true, limit }, sideOf = (one: number) => Number(by === "back" ? back[one] > 0 : times[one] >= limit), ids: number[] = [], cases = [0, 0], held = [0, 0], spans: number[][] = [[], []];
    times.forEach((many, one) => { if (Number.isNaN(many)) return; const side = sideOf(one), index = whole.cases[one]; if (step === null) { const seconds = spanOf(index); if (Number.isNaN(seconds)) return; spans[side].push(seconds); } cases[side]++; held[side] += came[one]; if (side) ids.push(index); });
    if (step !== null) { if (apart(held[1], cases[1], held[0], cases[0], errors)) readings.push({ beside, step, cases: cases[1], held: held[1], others: cases[0], othersHeld: held[0], ids: Int32Array.from(ids), beyond }); continue; }
    const [othersMedian, median] = spans.map((all) => middleOf(inOrder(Float64Array.from(all)))), mean = (all: readonly number[]) => all.reduce((sum, seconds) => sum + seconds, 0) / all.length;
    if (Math.min(...cases) >= FEWEST && median >= LONGER * othersMedian && median - othersMedian >= least(median, othersMedian)) waits.push({ beside, step: null, other: null, times: cases[1], median, others: cases[0], othersMedian, lost: (mean(spans[1]) - mean(spans[0])) * cases[1], ids: Int32Array.from(ids) });
  }
  const often = yield* oftenDone(some, again, asked, errors);
  // A ticket handed on three times has five notes: that is told once, of the group.
  if (often && !readings.some(({ step, beyond }) => step === often.step && beyond * CLEARER >= often.beyond)) {
    const whole = sampled === over ? some : yield* someSlices(over, table), { done, step, limit, beyond } = often, { times, came } = doneBefore(whole, done, step), cases = [0, 0], held = [0, 0], ids: number[] = [];
    times.forEach((many, one) => { const side = Number(many >= limit); cases[side]++; held[side] += came[one]; if (side) ids.push(whole.cases[one]); });
    if (apart(held[1], cases[1], held[0], cases[0], errors)) readings.push({ beside: { key: table.names[done], done, by: "times", above: true, limit }, step, cases: cases[1], held: held[1], others: cases[0], othersHeld: held[0], ids: Int32Array.from(ids), beyond });
  }
  return { readings, waits };
}

/** The step that, done so many times or more, goes most clearly with one the cases come to after it. */
function* oftenDone(some: Some, again: readonly number[], asked: readonly number[], errors: number): Slices<{ done: number; step: number; limit: number; beyond: number } | null> {
  let best: { done: number; step: number; limit: number; beyond: number } | null = null;
  for (const done of again) for (const step of asked) if (step !== done) {
    const { times, events, came } = doneBefore(some, done, step), cut = (values: Float64Array) => { const found = cutOf(values, came, 1, [0], errors, true); return found?.more ? found : null; }, own = cut(times);
    yield;
    // That they do it at all is told of the step; and who has more events does every step more often.
    if (own && own.limit >= 2 && own.beyond > (best?.beyond ?? 0) && own.beyond >= AS_CLEAR * (cut(events)?.beyond ?? 0)) best = { done, step, limit: own.limit, beyond: own.beyond };
  }
  return best;
}
