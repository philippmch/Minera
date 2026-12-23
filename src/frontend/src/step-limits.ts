// Round LM-C126: the amount from which on a step is taken.
//
// A director approves whatever costs 1,000 or more. The ranges of the amount ended at a fifth of the cases each, so the
// Event log said "Amount of 500 or more: 23% of the 681 cases go through “Director approval”", a limit nobody has. Where
// nearly every case from a number on goes through a step and hardly any below it (or the other way round), the ranges end
// at that number, everywhere they are used, and the finding is told by it (outcomes.ts).
import { roundest } from "./number-bands";
import type { AttributeBreakdown } from "./attribute-breakdown";
import { inChunks, type Slices } from "./slices";
import type { Trace } from "./types";

/** A step taken by the cases with `from` or more of a column (`above`), or by those with less. */
export interface StepLimit { step: number; from: number; above: boolean; }

/** Cases on each side of a limit, and different numbers on each: a column that is nothing but 0 or 1 says what the step says. */
export const LIMIT_CASES = 30;
const FEWEST_VALUES = 5;
/** Of the cases a step is for this many go without it (withdrawn before they came to it), and of the others so many through it. */
const WITHOUT = 0.15, ELSEWHERE = 0.01;
/** Steps looked at for each column, and the limits a column can have. */
const MOST_STEPS = 60, MOST_LIMITS = 2;

/** Whether a step is for the cases on one side of a limit only. */
export const forOneSide = (held: number, cases: number, othersHeld: number, others: number): boolean =>
  cases >= LIMIT_CASES && others >= LIMIT_CASES && cases - held <= WITHOUT * cases && othersHeld <= ELSEWHERE * others;

/** Digits a number needs: 1,000 is rounder than 1,004. */
const digits = (value: number) => String(Math.abs(value)).replace(".", "").replace(/^0+|0+$/g, "").length;

/** The number a limit is said by, above `low` (the largest number below it) and up to `high`. "Over 1,000" is from 1,000.01 on. */
function limitBetween(low: number, high: number, whole: boolean): number {
  const round = roundest(low, high, high) ?? high, next = Number((low + (whole ? 1 : 0.01)).toPrecision(12));
  return digits(low) < digits(round) && next > low && next <= high ? next : round;
}

/** The limits of a column with one number a case, the ones that part most cases first. */
export function* stepLimitSlices(traces: readonly Trace[], { key, level }: Pick<AttributeBreakdown, "key" | "level">): Slices<StepLimit[]> {
  const size = traces.length, values = new Float64Array(size).fill(NaN), known: number[] = [], from = new Int32Array(size + 1), did: number[] = [], through: number[] = [], seen: number[] = [];
  yield* inChunks(size, (start, to) => { for (let index = start; index < to; index++) {
    const trace = traces[index];
    let text = level === "case" ? trace.attributes?.[key] : undefined;
    if (level === "event") for (const event of trace.events) { text = event.attributes?.[key]; if (text) break; }
    const value = text ? Number(text) : NaN;
    if (Number.isFinite(value)) {
      values[index] = value; known.push(index);
      for (const { activity } of trace.events) if (seen[activity] !== index) { seen[activity] = index; did.push(activity); through[activity] = (through[activity] ?? 0) + 1; }
    }
    from[index + 1] = did.length;
  } });
  const cases = known.length, asked = through.flatMap((count, step) => count >= LIMIT_CASES * (1 - WITHOUT) && cases - count >= LIMIT_CASES * (1 - ELSEWHERE) ? [step] : []).sort((a, b) => through[b] - through[a]).slice(0, MOST_STEPS);
  if (cases < 2 * LIMIT_CASES || !asked.length) return [];
  const place = new Map(asked.map((step, at) => [step, at])), order = Int32Array.from(known).sort((a, b) => values[a] - values[b]), whole = known.every((index) => Number.isInteger(values[index]));
  yield;
  // Going up the numbers: how many of the cases below went through each step, and where the fewest are on the wrong side.
  const below = new Float64Array(asked.length), best = asked.map((_, at) => [true, false].map((above) => ({ at, above, wrong: Infinity, place: 0, held: 0, distinct: 0 }))).flat();
  let distinct = 0;
  yield* inChunks(cases, (start, to) => { for (let at = start; at < to; at++) {
    if (at === 0 || values[order[at]] > values[order[at - 1]]) {
      if (at > 0) for (const side of best) {
        const all = through[asked[side.at]], held = below[side.at], over = cases - at, wrong = side.above ? held + over - (all - held) : at - held + all - held;
        if (wrong < side.wrong) { side.wrong = wrong; side.place = at; side.held = held; side.distinct = distinct; }
      }
      distinct++;
    }
    for (let one = from[order[at]]; one < from[order[at] + 1]; one++) { const step = place.get(did[one]); if (step !== undefined) below[step]++; }
  } });
  const found: (StepLimit & { parts: number })[] = [];
  for (const { at, above, place: cut, held, distinct: under } of best) {
    const all = through[asked[at]], sides = [[all - held, cases - cut], [held, cut]] as const, [own, others] = above ? sides : [sides[1], sides[0]];
    if (under < FEWEST_VALUES || distinct - under < FEWEST_VALUES || !forOneSide(own[0], own[1], others[0], others[1])) continue;
    found.push({ step: asked[at], above, from: limitBetween(values[order[cut - 1]], values[order[cut]], whole), parts: Math.min(own[1], others[1]) });
  }
  found.sort((a, b) => b.parts - a.parts || through[b.step] - through[a.step]);
  const told = new Set<number>();
  return found.filter(({ from }) => told.has(from) || told.size < MOST_LIMITS && told.add(from)).map(({ parts: _, ...limit }) => limit);
}
