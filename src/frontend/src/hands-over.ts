// Round LM-C183: after whose work the cases lie longer.
//
// A bank's log said nothing of its compliance check, though what one of the three who do it had checked went on after 4.3
// days and what the others had after 1.6: a wait was only ever held against whoever ends it, and the accounts are opened by
// others, all of them as quickly. In a log of status changes the time after a step is the time in that status, with whoever
// set it. So the wait after each step several people do is held here against the wait after the others'.
//
// Not where the same people take the case on themselves (that wait ends with their own step, resource-waits.ts), and only
// what is left of it among cases that go on to the same step, to the same people and of the same kind.
import { compareMedians, type SpanMeasure } from "./attribute-breakdown";
import { kindColumns } from "./case-columns";
import { leastGap } from "./least-gap";
import type { LogCases } from "./over-time";
import type { SlowHands } from "./resource-waits";
import { inChunks, type Slices } from "./slices";
import { ascending, inOrder } from "./sorted";
import { middleOf } from "./timing-overview";

/** The part of all the cases' time that must go by for it, what must be left of it beside others of the same kind, how many of these there must be, and for how many of the times. */
const LEAST_LOST = 0.003, STAYS = 0.5, BESIDE = 5, HELD = 0.5;

/** `total`: the time of all finished cases, in seconds; `apart`: systems and those outside, by their names in small letters. */
export function* handsOverSlices({ table, running }: Pick<LogCases, "table" | "running">, measure: SpanMeasure, apart: ReadonlySet<string>, total: number): Slices<(SlowHands & { lost: number })[]> {
  const { people, offsets, steps, ends, starts, ids, columns } = table;
  if (!people || !(total > 0)) return [];
  const staff = people.names.map((name) => !apart.has(name)), after = new Map<number, Map<number, { seconds: number[]; events: number[]; cases: number[] }>>();
  yield* inChunks(ids.length, (from, to) => { for (let index = from; index < to; index++) {
    if (running[index]) continue;
    for (let at = offsets[index]; at + 1 < offsets[index + 1]; at++) {
      const who = people.of[at], begun = starts && starts[at + 1] <= ends[at + 1] ? starts[at + 1] : ends[at + 1];
      // A step done again right away is the work itself, taken up once more.
      if (who < 0 || !staff[who] || people.of[at + 1] === who || steps[at + 1] === steps[at] || !(begun >= ends[at])) continue;
      const doers = after.get(steps[at]) ?? after.set(steps[at], new Map()).get(steps[at])!, own = doers.get(who) ?? doers.set(who, { seconds: [], events: [], cases: [] }).get(who)!;
      own.seconds.push(measure(ends[at], begun)); own.events.push(at); own.cases.push(index);
    }
  } });
  const looked = [...after.values()].reduce((sum, doers) => sum + (doers.size > 1 ? doers.size : 0), 0), kinds = kindColumns(columns, people.names), out: (SlowHands & { lost: number })[] = [];
  for (const [step, doers] of after) {
    if (doers.size < 2) continue;
    yield;
    const sorted = new Map([...doers].map(([who, { seconds }]) => [who, ascending(seconds)])), all = inOrder(joined([...sorted.values()]));
    const longer = [...sorted].flatMap(([who, times]) => { const found = compareMedians(all, times, leastGap(table), true, looked); return found && found.median > found.othersMedian ? [{ who, typical: found.median, times: times.length }] : []; });
    if (!longer.length) continue;
    const slower = new Set(longer.map(({ who }) => who)), rest = [...sorted].filter(([who]) => !slower.has(who));
    if (!rest.length || longer.length > rest.length + 1) continue;
    const others = middleOf(inOrder(joined(rest.map(([, times]) => times)))), told = longer.filter(({ typical }) => typical > others);
    // The same step next and the same people to do it, then each column.
    const byKind: ((at: number, index: number) => number)[] = [(at) => steps[at + 1] * (people.names.length + 1) + people.of[at + 1] + 1, (at) => steps[at + 1], ...kinds.map(({ of }) => (_: number, index: number) => of[index])];
    let stays = told;
    for (const kindOf of byKind) {
      if (!stays.length) break;
      yield;
      const strata = (own: { seconds: number[]; events: number[]; cases: number[] }, into: Map<number, number[]>) => own.events.forEach((at, place) => { const kind = kindOf(at, own.cases[place]), list = into.get(kind); if (list) list.push(own.seconds[place]); else into.set(kind, [own.seconds[place]]); });
      const usual = new Map<number, number[]>();
      for (const [who, own] of doers) if (!slower.has(who)) strata(own, usual);
      stays = stays.filter(({ who, typical, times }) => {
        const own = new Map<number, number[]>();
        strata(doers.get(who)!, own);
        let gap = 0, held = 0;
        for (const [kind, list] of own) { const beside = usual.get(kind); if (beside && beside.length >= BESIDE) { gap += list.length * (middleOf(ascending(list)) - middleOf(ascending(beside))); held += list.length; } }
        return held >= HELD * times && gap / held >= STAYS * (typical - others);
      });
    }
    const lost = stays.reduce((sum, { typical, times }) => sum + (typical - others) * times, 0) / total;
    if (stays.length && lost >= LEAST_LOST) out.push({ after: true, step, others, lost, people: stays.sort((a, b) => b.typical - a.typical).map(({ who, typical, times }) => ({ name: people.names[who], typical, times })) });
  }
  return out;
}

function joined(parts: readonly Float64Array[]): Float64Array {
  const all = new Float64Array(parts.reduce((sum, part) => sum + part.length, 0));
  let at = 0;
  for (const part of parts) { all.set(part, at); at += part.length; }
  return all;
}
