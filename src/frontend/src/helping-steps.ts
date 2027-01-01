// Round SJ: the step that saves cases.
//
// Of a shop's orders whose payment failed 60% are abandoned where nobody sends a reminder and 15% where somebody does. The log said that orders
// with a reminder take longer ("typically 4.8 days, the others 3.6"), whose payments fail, and of what the reminder does nothing: a step left out
// was held against the others by the waits it makes longer (undone-steps.ts) and, where most cases do it, by what comes next (skipped-steps.ts).
//
// Looked at are steps that stand between one step and what follows it anyway: after "Payment failed" the payment comes or the order is given up,
// with a reminder in between or without. A step that is itself the way on ("Payment received") is none of these: nothing that follows it comes
// without it. And as a reminder goes out to those that have not paid by then, the cases without one are asked as well for those that were still
// waiting at the time it usually comes: whoever paid at once, or gave up at once, needed none.
import { caseKindSlices, leftOnKinds } from "./same-kinds";
import { errorsAmong } from "./chance";
import { sharesApart } from "./compare";
import type { LogCases } from "./over-time";
import { inChunks, type Slices } from "./slices";
import { middleOf } from "./timing-overview";
import { WENT_WRONG } from "./verdict-words";

/** Of the cases that come to `gate` those that go on without `step` end with `end` more often than those with it. */
export interface HelpingStep { gate: number; step: number; end: number; cases: number; held: number; others: number; othersHeld: number; /** Each case: 1 without the step, 0 with it, -1 where it is not counted; running ones too. */ side: Int8Array; }

/** Cases with the step and without it, steps a log may have, and steps looked at. */
const FEWEST = 30, MOST_STEPS = 200, MOST = 60;
/** The part of a step's cases that go right on to the other one, at least and at most. */
const SOME = 0.1, NOT_ALL = 0.9;
/** The part of the cases with the step that go on from it to what comes without it as well, and how many go there without it for it to do so. */
const SAME_WAYS = 0.8, GO_THERE = 0.03;
/** Of the cases that do the step after the other one the part that do it right then. */
const RIGHT_THEN = 0.8;
/** How far apart the shares are, how many times as many it must be, and what is left of that among those still waiting when the step usually comes. */
const APART = 0.1, TIMES = 1.5, LEFT = 0.6;
/** Cases with the step that end so all the same: where none do it is what was decided ("Visa granted") and saves nobody. */
const STILL_ENDS = 3;
/** Standard errors more than chance asks for. */
const SURER = 1;
const TOLD = 2;

export function* helpingStepSlices(table: LogCases["table"], over: ArrayLike<number>, /** The month each case started in, or whatever it is taken by: what is so in a few of them only is not of the step. */ periods?: ArrayLike<number>): Slices<HelpingStep[]> {
  const { names, offsets, steps, ends } = table, width = names.length, size = offsets.length - 1;
  if (width < 4 || width > MOST_STEPS) return [];
  // What cases go on to from the first time they come to a step, how many do it at all, and what they end with.
  const next = new Int32Array(width * width), reached = new Int32Array(width), last = new Int32Array(width), seen = new Int32Array(width);
  let finished = 0;
  yield* inChunks(size, (from, until) => { for (let index = from; index < until; index++) {
    const start = offsets[index], stop = offsets[index + 1];
    if (!over[index] || start === stop) continue;
    finished++; last[steps[stop - 1]]++;
    for (let at = start; at < stop - 1; at++) if (seen[steps[at]] !== index + 1) { seen[steps[at]] = index + 1; reached[steps[at]]++; next[steps[at] * width + steps[at + 1]]++; }
  } });
  const main = last.indexOf(Math.max(...last)), tried: { gate: number; step: number }[] = [];
  for (let gate = 0; gate < width; gate++) for (let step = 0; step < width; step++) {
    const went = next[gate * width + step];
    if (step === gate || went < FEWEST || reached[gate] - went < FEWEST || went < SOME * reached[gate] || went > NOT_ALL * reached[gate]) continue;
    let ways = 0, same = 0;
    for (let to = 0; to < width; to++) { const count = next[step * width + to]; ways += count; if (next[gate * width + to] >= GO_THERE * (reached[gate] - went) && to !== step) same += count; }
    if (ways >= FEWEST && same >= SAME_WAYS * ways) tried.push({ gate, step });
  }
  if (!tried.length) return [];
  const kinds = yield* caseKindSlices(table, null), found: (HelpingStep & { weight: number })[] = [], errors = errorsAmong(tried.length * 2) + SURER;
  if (periods) { let count = 1; for (let index = 0; index < size; index++) count = Math.max(count, periods[index] + 2); kinds.push({ count, of: (index) => periods[index] + 1 }); }
  for (const { gate, step } of tried.sort((a, b) => next[b.gate * width + b.step] - next[a.gate * width + a.step]).slice(0, MOST)) {
    const side = new Int8Array(size).fill(-1), waited = new Float64Array(size), came: number[] = [], counted: number[] = [], held = [new Int32Array(width), new Int32Array(width)], cases = [0, 0];
    let later = 0;
    yield* inChunks(size, (from, until) => { for (let index = from; index < until; index++) {
      const stop = offsets[index + 1];
      let at = offsets[index];
      while (at < stop && steps[at] !== gate) at++;
      if (at >= stop - 1) continue;
      const own = steps[at + 1] === step ? 0 : 1;
      if (own) { let after = at + 2; while (after < stop && steps[after] !== step) after++; if (after < stop) { later++; continue; } }
      side[index] = own; waited[index] = ends[at + 1] - ends[at];
      if (!over[index]) continue;
      counted.push(index); cases[own]++; held[own][steps[stop - 1]]++;
      if (!own) came.push(waited[index]);
    } });
    if (Math.min(...cases) < FEWEST || later > (1 - RIGHT_THEN) * (later + cases[0])) continue;
    let best: HelpingStep & { weight: number } | null = null;
    for (let end = 0; end < width; end++) {
      const [withIt, without] = [held[0][end], held[1][end]], [share, beside] = [without / cases[1], withIt / cases[0]];
      if (end === step || end === gate || withIt < STILL_ENDS || end === main && !WENT_WRONG.test(names[end]) || share - beside < APART || share < TIMES * beside || !sharesApart(without, cases[1], withIt, cases[0], errors)) continue;
      if (!best || share - beside > best.weight / cases[1]) best = { gate, step, end, cases: cases[1], held: without, others: cases[0], othersHeld: withIt, side, weight: (share - beside) * cases[1] };
    }
    if (!best) continue;
    const usual = middleOf(Float64Array.from(came).sort()), { end } = best, gap = best.held / best.cases - best.othersHeld / best.others, still = counted.filter((index) => !side[index] || waited[index] >= usual);
    let waiting = 0, gone = 0;
    for (const index of still) if (side[index]) { waiting++; gone += Number(steps[offsets[index + 1] - 1] === end); }
    if (waiting < FEWEST || gone / waiting - best.othersHeld / best.others < LEFT * gap) continue;
    const told = Uint8Array.from(counted, (index) => side[index]), did = Uint8Array.from(counted, (index) => Number(steps[offsets[index + 1] - 1] === end));
    let alike = true;
    for (const { count, of } of kinds) { yield; if (leftOnKinds(told, did, gap, { count, of: (at) => of(counted[at]) }) !== true) { alike = false; break; } }
    if (alike) found.push(best);
  }
  // What one step does is told once, of where it does the most.
  return found.sort((a, b) => b.weight - a.weight).filter((item, at, all) => !all.slice(0, at).some((other) => other.step === item.step || other.gate === item.gate && other.end === item.end)).slice(0, TOLD).map(({ weight: _, ...item }) => item);
}
