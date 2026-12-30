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
  at?: { from: number | null; to: number; mean: number; others: number };
}

const WAYS: readonly OwnWay[] = ["after", "before", "work"];
/** Times of a group and of the others between two steps to be held against each other, and of a group in all. */
const OTHERS_FEWEST = 5, FEWEST = 10;
/** How many times as long it takes, or as short, for it to be told; the part of the difference that lies between two steps for these to be named. */
const LONGER = 1.2, MOST = 0.5;
/** Pairs of steps looked at: a website has hundreds of thousands. */
const MOST_PAIRS = 20_000;

/** Groups told of, and those set aside at most before the one that is asked of. */
const TOLD = 4, ASIDE = 8;

/** Standard errors a group must be apart by, of many looked at and of the one asked of. */
export interface OwnBar { errors: number; /** The place of the group asked of, and its bar. */ asked?: { group: number; errors: number }; }

/**
 * What it takes at the steps of a group, where that is beyond chance beside the same ones with others: of all `groups` the ones that make most of a
 * difference, or the one asked of. One slow machine makes the others quick "beside the others": each is held against those of none told before it.
 * `among`: against the other groups alone. Null where the groups are not told apart by values of single steps.
 */
export function* ownStepsSlices(table: FlatCases, traces: readonly Trace[], measure: SpanMeasure, groups: readonly CaseGroup[], { errors, asked }: OwnBar, among = false): Slices<{ group: number; found: OwnSteps }[] | null> {
  const whose = groups.map(({ inEvent }) => inEvent), width = groups.length;
  if (!width || whose.some((has) => !has)) return null;
  const { offsets, steps, ends, starts } = table, count = table.names.length + 1, places = new Map<number, number>(), keys: number[] = [];
  // Of each way and pair of steps: how many times, their sum and squares, of all and then of each group.
  const of = 3 * (1 + width);
  let sums = new Float64Array(64 * of), own: Int32Array = new Int32Array(64);
  const add = (way: number, from: number, to: number, group: number, seconds: number) => {
    const key = (way * count + from) * count + to;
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
    const held = groups.map((group) => group.holds(index));
    for (let event = 0; event < size; event++) { own[event] = -1; for (let group = 0; group < width; group++) if (held[group] && whose[group]!(index, event)) { own[event] = group; break; } }
    for (let event = 0; event < size; event++) {
      const at = first + event, begun = starts && starts[at] <= ends[at] ? starts[at] : NaN, from = Number.isNaN(begun) ? ends[at] : begun;
      if (!Number.isNaN(begun) && (!among || own[event] >= 0)) add(2, count - 1, steps[at], own[event], measure(begun, ends[at]));
      if (!event || !(from >= ends[at - 1])) continue;
      const seconds = measure(ends[at - 1], from);
      if (!among || own[event - 1] >= 0) add(0, steps[at - 1], steps[at], own[event - 1], seconds);
      if (!among || own[event] >= 0) add(1, steps[at - 1], steps[at], own[event], seconds);
    }
  } });
  yield;
  const aside: number[] = [], byWay = WAYS.map((_, way) => [...keys.keys()].filter((place) => Math.floor(keys[place] / (count * count)) === way));
  const found = (group: number, bar: number): OwnSteps | null => {
    let best: OwnSteps | null = null, surest = bar;
    for (const [number, way] of WAYS.entries()) {
      let times = 0, sum = 0, due = 0, spread = 0, pairs = 0;
      const gaps: { gap: number; at: NonNullable<OwnSteps["at"]> }[] = [];
      for (const place of byWay[number]) {
        const row = place * of, mine = sums[row + 3 * (1 + group)];
        if (!mine) continue;
        let all = sums[row], total = sums[row + 1], squares = sums[row + 2];
        for (const other of aside) { const at = row + 3 * (1 + other); all -= sums[at]; total -= sums[at + 1]; squares -= sums[at + 2]; }
        const rest = all - mine, took = sums[row + 1 + 3 * (1 + group)];
        if (rest < OTHERS_FEWEST) continue;
        const usual = (total - took) / rest, mean = total / all, key = keys[place], from = Math.floor(key / count) % count;
        pairs++; times += mine; sum += took; due += mine * usual;
        spread += Math.max(0, squares / all - mean * mean) * mine * (1 + mine / rest);
        gaps.push({ gap: took - mine * usual, at: { from: from === count - 1 ? null : from, to: key % count, mean: took / mine, others: usual } });
      }
      const gap = sum - due, sure = spread > 0 ? Math.abs(gap) / Math.sqrt(spread) : 0;
      if (times < FEWEST || sure < surest || !(gap > 0 ? sum >= LONGER * due : due >= LONGER * sum)) continue;
      const most = gaps.reduce((one, two) => two.gap * Math.sign(gap) > one.gap * Math.sign(gap) ? two : one);
      surest = sure;
      best = { way, times, mean: sum / times, others: due / times, ...(pairs === 1 || Math.abs(most.gap) >= MOST * Math.abs(gap) ? { at: most.at } : {}) };
    }
    return best;
  };
  const told: { group: number; found: OwnSteps }[] = [], waiting = new Set(groups.keys());
  if (among && asked) { const one = found(asked.group, asked.errors); return one ? [{ group: asked.group, found: one }] : []; }
  while (waiting.size && aside.length < (asked ? ASIDE : TOLD)) {
    let best: { group: number; found: OwnSteps; weight: number } | null = null;
    for (const group of waiting) {
      const one = found(group, group === asked?.group ? asked.errors : errors), weight = one ? Math.abs(one.mean - one.others) * one.times : 0;
      if (one && weight > (best?.weight ?? 0)) best = { group, found: one, weight };
    }
    if (!best) break;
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
const mostlyAt = (at: OwnSteps["at"], names: readonly string[], duration: (seconds: number) => string, other: string): ComparisonText[] => !at || duration(at.mean) === duration(at.others) ? []
  : [` Most of that is ${at.from === null ? `at “${names[at.to]}”` : at.from === at.to ? `between “${names[at.to]}” and doing it again` : `between “${names[at.from]}” and “${names[at.to]}”`}: ${duration(at.mean)}, ${duration(at.others)} ${other}.`];
