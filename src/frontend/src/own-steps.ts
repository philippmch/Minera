// Round QE: what it takes at the steps of a group themselves, beside the same steps with another value.
//
// A machine after which everything waits twice as long was told in "In short" and lost in Compare: its cases come to eleven other machines
// as well, so that the whole of them take hardly longer, and "the two are no more apart than chance would have them" was all there was to read.
// Here each time between two steps counts by whose step it follows or leads to, and is held against the times between the same two steps with
// others, so that neither the length of a case nor which steps the machine does makes a difference.

import type { SpanMeasure } from "./attribute-breakdown";
import type { CaseGroup } from "./case-groups";
import type { ComparisonText } from "./compare";
import type { FlatCases } from "./flat-cases";
import { stepsIn } from "./lean-cases";
import type { SheetTable } from "./sheet-export";
import { inChunks, type Slices } from "./slices";
import type { Trace } from "./types";

/** From a step of the group to the next one, from the one before to it, and the step itself where its start is known. */
export type OwnWay = "after" | "before" | "work";
export interface OwnSteps {
  way: OwnWay;
  /** How many times, how long they are on average (seconds), and how long the same ones are with others. */
  times: number;
  mean: number;
  others: number;
  /** The two steps between which most of the difference lies (`from` null: the step itself), and how long it takes there. */
  at?: { from: number | null; to: number; mean: number; others: number; /** Round LM-C335: only the first (1), second (2) or a later time (3) a case goes that way, which are apart. */ nth?: number; /** Round QF: nearly all of it: whoever does one step only is slow at that. */ all?: true; /** Round LM-C337: its other steps are apart by as much too. */ rest?: true };
}

const WAYS: readonly OwnWay[] = ["after", "before", "work"];
/** Times of a group and of the others between two steps to be held against each other, and of a group in all. */
const OTHERS_FEWEST = 5, FEWEST = 10;
/** How many times as long it takes, or as short, for it to be told; the part of the difference that lies between two steps for these to be named. */
const LONGER = 1.2, MOST = 0.5, NEARLY_ALL = 0.9;
/** Pairs of steps looked at: a website has hundreds of thousands. */
const MOST_PAIRS = 20_000;

/** Round LM-C335: cases looked at for pairs of steps a case goes through again, the part of the cases that must, and how many times as long one time must be as the next. */
const SAMPLED = 2000, AGAIN = 0.5, APART = 1.5, LATER = 3;
/**
 * Round LM-C335: a container departs and arrives twice, at the port where it changes ships and at the last one, and the first way takes sixteen days,
 * the second eight. Held against each other, "From “Departed” to “Arrived” with location “MAPTM” it takes 16.9 days on average, with others 8.5 days"
 * was said of each port ships are changed at, and nothing was slow there. Such ways are held against the same time of other cases. The pairs of steps
 * (from * count + to) that most cases go through again, and take otherwise for.
 */
function goneAgain({ offsets, steps, ends, starts }: FlatCases, count: number, measure: SpanMeasure): Set<number> {
  const size = offsets.length - 1, tallies = new Map<number, [cases: number, first: number, again: number, second: number]>(), seen = new Map<number, number>();
  for (let index = 0, stride = Math.max(1, Math.floor(size / SAMPLED)); index < size; index += stride) {
    seen.clear();
    for (let at = offsets[index] + 1; at < offsets[index + 1]; at++) {
      const from = starts && starts[at] <= ends[at] ? starts[at] : ends[at], pair = steps[at - 1] * count + steps[at], nth = (seen.get(pair) ?? 0) + 1;
      if (!(from >= ends[at - 1])) continue;
      seen.set(pair, nth);
      if (nth > 2) continue;
      let tally = tallies.get(pair);
      if (!tally) tallies.set(pair, tally = [0, 0, 0, 0]);
      tally[2 * nth - 2]++; tally[2 * nth - 1] += measure(ends[at - 1], from);
    }
  }
  return new Set([...tallies].filter(([, [cases, first, again, second]]) => again >= Math.max(FEWEST, AGAIN * cases) && Math.max(first / cases, second / again) >= APART * Math.min(first / cases, second / again)).map(([pair]) => pair));
}

/** Groups told of, and those set aside at most before the one that is asked of. */
const TOLD = 4, ASIDE = 8;
/** Round LM-C332: how many of those apart the other way are asked whether they are the odd one. */
const RIVALS = 4;

/** Standard errors a group must be apart by, of many looked at and of the one asked of. */
export interface OwnBar {
  errors: number;
  /** The place of the group asked of, and its bar. */
  asked?: { group: number; errors: number };
  /** Round QF: the group of an event by itself (-1: none), where the column's values are numbered: of a hundred machines each event was held against every one. */
  placeAt?: (index: number, event: number) => number;
  /** Round QF: only groups whose cases take as usual at the steps of others: where a plant is slow, so are the machines that only it has. */
  apart?: boolean;
}

/**
 * What it takes at the steps of a group, where that is beyond chance beside the same ones with others: of all `groups` the ones that make most of a
 * difference, or the one asked of. One slow machine makes the others quick "beside the others": each is held against those of none told before it.
 * `among`: against the other groups alone. Null where the groups are not told apart by values of single steps.
 */
export function* ownStepsSlices(table: FlatCases, traces: readonly Trace[], measure: SpanMeasure, groups: readonly Pick<CaseGroup, "holds" | "inEvent">[], { errors, asked, placeAt, apart = false }: OwnBar, among = false): Slices<{ group: number; found: OwnSteps }[] | null> {
  const whose = groups.map(({ inEvent }) => inEvent), width = groups.length;
  if (!width || !placeAt && whose.some((has) => !has)) return null;
  const { offsets, steps, ends, starts } = table, count = table.names.length + 1, places = new Map<number, number>(), keys: number[] = [];
  // Of each way and pair of steps: how many times, their sum and squares, of all and then of each group.
  const of = 3 * (1 + width);
  let sums = new Float64Array(64 * of), own: Int32Array = new Int32Array(64);
  const again = goneAgain(table, count, measure), gone = new Map<number, number>();
  /** Which time a case goes from one step to another, 0 where that makes no difference; asked once for each time it does, in order. */
  const nthOf = (from: number, to: number): number => {
    const pair = from * count + to;
    if (!again.size || !again.has(pair)) return 0;
    const nth = Math.min(LATER, (gone.get(pair) ?? 0) + 1);
    gone.set(pair, nth);
    return nth;
  };
  const add = (way: number, from: number, to: number, group: number, seconds: number, nth = 0) => {
    const key = ((nth * WAYS.length + way) * count + from) * count + to;
    let place = places.get(key);
    if (place === undefined) {
      if (keys.length === MOST_PAIRS) return;
      places.set(key, place = keys.length); keys.push(key);
      if (keys.length * of > sums.length) { const more = new Float64Array(2 * sums.length); more.set(sums); sums = more; }
    }
    for (let at = place * of; ; at += 3 * (1 + group)) {
      sums[at]++; sums[at + 1] += seconds; sums[at + 2] += seconds * seconds;
      if (group < 0 || at > place * of) break;
    }
  };
  yield* inChunks(traces.length, (lower, upper) => { for (let index = lower; index < upper; index++) {
    const first = offsets[index], size = offsets[index + 1] - first, events = stepsIn(traces[index]);
    // Where a start and an end are two events the table has one step for both.
    if (events.length !== size) continue;
    if (own.length < size) own = new Int32Array(2 * size);
    if (placeAt) for (let event = 0; event < size; event++) own[event] = placeAt(index, event);
    if (again.size) gone.clear();
    const held = placeAt ? [] : groups.map((group) => group.holds(index));
    if (!placeAt) for (let event = 0; event < size; event++) { own[event] = -1; for (let group = 0; group < width; group++) if (held[group] && whose[group]!(index, event)) { own[event] = group; break; } }
    for (let event = 0; event < size; event++) {
      const at = first + event, begun = starts && starts[at] <= ends[at] ? starts[at] : NaN, from = Number.isNaN(begun) ? ends[at] : begun;
      if (!Number.isNaN(begun) && (!among || own[event] >= 0)) add(2, count - 1, steps[at], own[event], measure(begun, ends[at]));
      if (!event || !(from >= ends[at - 1])) continue;
      const seconds = measure(ends[at - 1], from), nth = nthOf(steps[at - 1], steps[at]);
      if (!among || own[event - 1] >= 0) add(0, steps[at - 1], steps[at], own[event - 1], seconds, nth);
      if (!among || own[event] >= 0) add(1, steps[at - 1], steps[at], own[event], seconds, nth);
    }
  } });
  yield;
  const aside: number[] = [], byWay = WAYS.map((_, way) => [...keys.keys()].filter((place) => Math.floor(keys[place] / (count * count)) % WAYS.length === way));
  /** The spread of what was found last, as a standard error of its sum. */
  const spreadOf = new WeakMap<OwnSteps, number>();
  const found = (group: number, bar: number): OwnSteps | null => {
    let best: OwnSteps | null = null, surest = bar;
    for (const [number, way] of WAYS.entries()) {
      let times = 0, sum = 0, due = 0, spread = 0, pairs = 0;
      const gaps: { gap: number; took: number; at: NonNullable<OwnSteps["at"]> }[] = [];
      for (const place of byWay[number]) {
        const row = place * of, mine = sums[row + 3 * (1 + group)];
        if (!mine) continue;
        let all = sums[row], total = sums[row + 1], squares = sums[row + 2];
        for (const other of aside) { const at = row + 3 * (1 + other); all -= sums[at]; total -= sums[at + 1]; squares -= sums[at + 2]; }
        const rest = all - mine, took = sums[row + 1 + 3 * (1 + group)];
        if (rest < OTHERS_FEWEST) continue;
        const usual = (total - took) / rest, mean = total / all, key = keys[place], from = Math.floor(key / count) % count, nth = Math.floor(key / (count * count * WAYS.length));
        pairs++; times += mine; sum += took; due += mine * usual;
        spread += Math.max(0, squares / all - mean * mean) * mine * (1 + mine / rest);
        gaps.push({ gap: took - mine * usual, took, at: { from: from === count - 1 ? null : from, to: key % count, mean: took / mine, others: usual, ...(nth ? { nth } : {}) } });
      }
      const gap = sum - due, sure = spread > 0 ? Math.abs(gap) / Math.sqrt(spread) : 0;
      if (times < FEWEST || sure < surest || !(gap > 0 ? sum >= LONGER * due : due >= LONGER * sum)) continue;
      const most = gaps.reduce((one, two) => two.gap * Math.sign(gap) > one.gap * Math.sign(gap) ? two : one);
      surest = sure;
      const left = sum - most.took, leftDue = due - (most.took - most.gap), rest = gap > 0 ? left >= LONGER * leftDue : leftDue >= LONGER * left;
      best = { way, times, mean: sum / times, others: due / times, ...(pairs === 1 || Math.abs(most.gap) >= MOST * Math.abs(gap) ? { at: pairs > 1 && Math.abs(most.gap) < NEARLY_ALL * Math.abs(gap) ? rest ? { ...most.at, rest: true } : most.at : { ...most.at, all: true } } : {}) };
      spreadOf.set(best, Math.sqrt(spread));
    }
    return best;
  };
  /** Whether the cases of a group take that much longer at the steps of others too: then it is the cases, and not whoever does the step. */
  function* longCases(group: number, told: OwnSteps): Slices<boolean> {
    const { way, mean, others } = told;
    const number = WAYS.indexOf(way), usual = new Map<number, number>();
    for (const place of byWay[number]) {
      const row = place * of; let all = sums[row], total = sums[row + 1];
      for (const other of aside) { all -= sums[row + 3 * (1 + other)]; total -= sums[row + 1 + 3 * (1 + other)]; }
      all -= sums[row + 3 * (1 + group)]; total -= sums[row + 1 + 3 * (1 + group)];
      if (all >= OTHERS_FEWEST) usual.set(keys[place], total / all);
    }
    let times = 0, took = 0, due = 0;
    yield* inChunks(traces.length, (lower, upper) => { for (let index = lower; index < upper; index++) {
      const first = offsets[index], size = offsets[index + 1] - first;
      if (stepsIn(traces[index]).length !== size) continue;
      const isOwn = (event: number) => placeAt ? placeAt(index, event) === group : whose[group]!(index, event);
      let any = false;
      for (let event = 0; event < size && !any; event++) any = isOwn(event);
      if (!any) continue;
      if (again.size) gone.clear();
      for (let event = 0; event < size; event++) {
        const at = first + event, begun = starts && starts[at] <= ends[at] ? starts[at] : NaN, from = Number.isNaN(begun) ? ends[at] : begun;
        if (way === "work") {
          const expected = Number.isNaN(begun) || isOwn(event) ? undefined : usual.get((number * count + count - 1) * count + steps[at]);
          if (expected !== undefined) { times++; took += measure(begun, ends[at]); due += expected; }
        } else if (event && from >= ends[at - 1]) {
          const nth = nthOf(steps[at - 1], steps[at]), expected = isOwn(way === "after" ? event - 1 : event) ? undefined : usual.get(((nth * WAYS.length + number) * count + steps[at - 1]) * count + steps[at]);
          if (expected !== undefined) { times++; took += measure(ends[at - 1], from); due += expected; }
        }
      }
    } });
    // Told by nothing else than those steps, or as slow at the others: half of it is enough. What is left has to be beyond chance by itself.
    if (times < FEWEST || !(due > 0)) return true;
    const longer = mean > others, there = longer ? Math.max(1, took / due) : Math.min(1, took / due), usually = others * there;
    return Math.abs(there - 1) > Math.abs(mean / others - 1) / 2 || !(longer ? mean >= LONGER * usually : usually >= LONGER * mean) || Math.abs(mean - usually) * told.times < errors * spreadOf.get(told)!;
  }
  const told: { group: number; found: OwnSteps }[] = [], waiting = new Set(groups.keys());
  const barOf = (group: number) => group === asked?.group ? asked.errors : errors;
  /** Whether `group` is still apart from the others with `left` out of them. */
  const without = (left: number, group: number): boolean => { aside.push(left); const still = found(group, barOf(group)) !== null; aside.pop(); return still; };
  if (among && asked) { const one = found(asked.group, asked.errors); return one ? [{ group: asked.group, found: one }] : []; }
  while (waiting.size && aside.length < (asked ? ASIDE : TOLD)) {
    const apartOnes: { group: number; found: OwnSteps; weight: number }[] = [];
    for (const group of waiting) {
      const one = found(group, barOf(group)), weight = one ? Math.abs(one.mean - one.others) * one.times : 0;
      if (one && weight > 0) apartOnes.push({ group, found: one, weight });
    }
    apartOnes.sort((one, two) => two.weight - one.weight);
    let best = apartOnes[0];
    if (!best) break;
    // Round LM-C332: of three zones the two that were as they should be were told to take "12 minutes on average, with others 1.3 hours", as the third
    // one kept its orders waiting. The odd one is the one without which the other is as usual, and that stays apart without it or, of two
    // alone, is the rarer.
    const odd = apartOnes.slice(1, 1 + RIVALS).find((rival) => !without(rival.group, best.group) && (rival.found.times < best.found.times || without(best.group, rival.group)));
    if (odd) best = odd;
    if (apart && (yield* longCases(best.group, best.found))) { waiting.delete(best.group); continue; }
    if (!asked || best.group === asked.group) told.push({ group: best.group, found: best.found });
    if (best.group === asked?.group) break;
    aside.push(best.group); waiting.delete(best.group);
    yield;
  }
  return told;
}

/** "a step with Machine “M03”", "a step by “Kaya”", from what the cases of the group are called. */
function stepOf(words: string): string | null {
  const [, value] = /^cases with (.+)$/s.exec(words) ?? [], [, who] = /^cases (“.+”) worked on$/s.exec(words) ?? [];
  return value ? `with ${value}` : who ? `by ${who}` : null;
}

/** "After a step with Machine “M03” the next one comes 8.5 days later on average, after the same steps with others 4.1 days later." `against`: what the cases of the other group are called, null for all the others. */
export function ownStepsSentence({ way, mean, others, at }: OwnSteps, words: string, against: string | null, started: boolean, names: readonly string[], duration: (seconds: number) => string): ComparisonText[] | null {
  const own = stepOf(words), other = against === null ? own?.startsWith("by") ? "by others" : "with others" : stepOf(against);
  if (!own || !other || duration(mean) === duration(others)) return null;
  // Round QF: "A step with Gang “G07” takes 7.6 minutes … Most of that is at “Picking”: 7.5 minutes" for an aisle where nothing but picking is done.
  // Round LM-C337: nor "After a step with Location “KANSAS CITY MO” the next one is done 1.4 days later on average, after the same steps with others 14 hours
  // later. Most of that is between “Arrived” and “Departed”: 2.2 days, 15 hours with others": the one wait it is, unless its other steps are slow as well.
  if (at && !at.rest && duration(at.mean) !== duration(at.others)) {
    const from = at.from === null ? "" : `“${names[at.from]}”`, to = `“${names[at.to]}”`;
    return [way === "work" ? `${to} ${own} takes ` : way === "after" ? `From ${from} ${own} to ${at.from === at.to ? "doing it again" : to} it takes ` : `From ${from} to ${at.from === at.to ? "doing it again" : to} ${own} it takes `, { b: duration(at.mean) }, ` on average${nthWords(at)}, ${other} ${duration(at.others)}.`];
  }
  const line: ComparisonText[] = way === "after" ? [`After a step ${own} the next one ${started ? "starts" : "is done"} `, { b: `${duration(mean)} later` }, ` on average, after the same steps ${other} ${duration(others)} later.`]
    : way === "before" ? [`A step ${own} ${started ? "starts" : "is done"} `, { b: `${duration(mean)} after the one before it` }, ` on average, the same steps ${other} ${duration(others)} after.`]
    : [`A step ${own} takes `, { b: duration(mean) }, ` on average, the same steps ${other} ${duration(others)}.`];
  return [...line, ...mostlyAt(at, names, duration, other)];
}
/** The same in a list of groups: "M03: after its steps the next one comes 8.5 days later on average, after the same steps of others 4.1 days later." */
export function groupOwnSteps({ way, mean, others, at }: OwnSteps, short: string, started: boolean, names: readonly string[], duration: (seconds: number) => string): ComparisonText[] | null {
  if (duration(mean) === duration(others)) return null;
  return [{ b: short }, ...(way === "after" ? [`: after its steps the next one ${started ? "starts" : "is done"} `, { b: `${duration(mean)} later` }, ` on average, after the same steps of others ${duration(others)} later.`]
    : way === "before" ? [`: its steps ${started ? "start" : "are done"} `, { b: `${duration(mean)} after the one before` }, ` on average, the same steps of others ${duration(others)} after.`]
    : [": its steps take ", { b: duration(mean) }, ` on average, the same ones of others ${duration(others)}.`]), ...mostlyAt(at, names, duration, "of others")];
}
const nthWords = ({ nth }: { nth?: number }) => nth ? ` ${["the first time", "the second time", "after that"][nth - 1]}` : "";
const mostlyAt = (at: OwnSteps["at"], names: readonly string[], duration: (seconds: number) => string, other: string): ComparisonText[] => !at || duration(at.mean) === duration(at.others) ? []
  : [` Most of that is ${at.from === null ? `at “${names[at.to]}”` : at.from === at.to ? `between “${names[at.to]}” and doing it again` : `between “${names[at.from]}” and “${names[at.to]}”`}${nthWords(at)}: ${duration(at.mean)}, ${duration(at.others)} ${other}.`];

/** Round QF: a sheet of what it takes at the own steps of each value, for the workbooks of Compare and the report. `of`: what the first columns (`heads`) say of it. */
export const ownStepsTable = (rows: readonly { of: readonly string[]; found: OwnSteps }[], heads: readonly string[], names: readonly string[], unit: string): SheetTable => ({
  name: "At their own steps",
  about: "How long it takes at the steps done with each value, whichever they are, and at the same steps with the others",
  columns: [...heads.map((header) => ({ header })), { header: "Time" }, { header: "Times", kind: "count" }, { header: `Average (${unit})`, kind: "hours" }, { header: `At the same steps of the others (${unit})`, kind: "hours" }, { header: "Mostly from" }, { header: "Mostly to" }, { header: `Average there (${unit})`, kind: "hours" }, { header: `Of the others there (${unit})`, kind: "hours" }],
  rows: rows.map(({ of, found: { way, times, mean, others, at } }) => [...of, way === "after" ? "from its step to the next one" : way === "before" ? "from the step before to its own" : "the step itself", times, mean / 3600, others / 3600,
    at ? at.from === null ? "(the step itself)" : names[at.from] : null, at ? names[at.to] : null, at ? at.mean / 3600 : null, at ? at.others / 3600 : null]),
});
