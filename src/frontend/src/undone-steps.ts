// Round SG: the cases that leave a step out, as one of two things that come together.
//
// Large baskets that went out without the bag check lacked something in 30% of the orders, small ones and checked ones in 4%. What is
// told of two things (combined-causes.ts) knew who did a step, when and with what, but not that it was not done at all: the log said
// "11% of the orders of 8 items or more", and of the check nothing, as most orders are small and do not need it.
import type { LogCases } from "./over-time";
import { inChunks, type Slices } from "./slices";
import type { SpanMeasure } from "./attribute-breakdown";

/** For each case whether it came to the step that usually follows (`to`) without `step` (0) or with it (1), -1 where neither can be said; `at`: where it came there. */
export interface UndoneStep { step: number; to: number; of: Int16Array; at: Int32Array; /** Round SH: whether a step comes after `to`, or is it: only the waits from there on can come of it. */ onward: Uint8Array;
  /** Round SI: the step it stands after in most cases that do it, and how long each case took from there to `to` with or without it, NaN where anything else came between. */ around: { from: number; waits: Float64Array } | null; }

/** Steps looked at, and the cases with and without one. */
const MOST_STEPS = 100, MOST = 4, FEWEST = 60;
/** The part of the cases that do the step on their way, at least, and at most; and how many of the others may do it after the next one all the same. */
const DO_IT = 0.25, NOT_ALL = 0.97, LATER = 0.1;
/** Of the cases without the step, the part that did some other one instead, and how many times as often as the others. */
const INSTEAD = 0.5, TIMES = 2;
/** Round SH: the part of the cases with both steps that do one after the other, for it to come after it. */
const ONWARD = 0.9;
/** Round SI: the part of a step's cases that come to it from one other step, and of those without it that go from that step right to the next, for its place to be known. */
const STANDS = 0.5;

/** Of the steps that lead to another one in most cases the few that are left out most, or done by few enough to tell the cases apart. */
export function* undoneStepSlices(table: Pick<LogCases["table"], "names" | "offsets" | "steps" | "ends" | "starts">, over: ArrayLike<number>, /** Round SH: only these cases are asked, whether they are over or not. */ among?: ArrayLike<number>, /** Round SI: how the time around a step left out is counted, where it is asked for. */ measure?: SpanMeasure): Slices<UndoneStep[]> {
  const { names, offsets, steps } = table, width = names.length, size = offsets.length - 1;
  if (width < 4 || width > MOST_STEPS) return [];
  const next = new Int32Array(width * width), reached = new Int32Array(width), earlier = new Int32Array(width * width), seen = new Int32Array(width), firsts: number[] = [];
  yield* inChunks(size, (from, until) => { for (let index = from; index < until; index++) if (over[index] && (!among || among[index])) {
    firsts.length = 0;
    for (let at = offsets[index]; at < offsets[index + 1]; at++) {
      const step = steps[at];
      if (seen[step] === index + 1) continue;
      seen[step] = index + 1; reached[step]++;
      for (const other of firsts) earlier[other * width + step]++;
      if (at + 1 < offsets[index + 1]) next[step * width + steps[at + 1]]++;
      firsts.push(step);
    }
  } });
  const found: { step: number; to: number; weight: number }[] = [];
  for (let step = 0; step < width; step++) {
    let to = -1;
    for (let other = 0; other < width; other++) if (other !== step && next[step * width + other] > (to < 0 ? 0 : next[step * width + to])) to = other;
    if (to < 0) continue;
    const did = earlier[step * width + to], lacking = reached[to] - did;
    if (Math.min(did, lacking) >= FEWEST && did >= DO_IT * reached[to] && did <= NOT_ALL * reached[to]) found.push({ step, to, weight: Math.min(did, lacking) });
  }
  const out: UndoneStep[] = [];
  for (const { step, to } of found.sort((a, b) => b.weight - a.weight)) {
    if (out.length === MOST) break;
    const of = new Int16Array(size).fill(-1), at = new Int32Array(size).fill(-1), cases = [0, 0], passed = [new Int32Array(width), new Int32Array(width)], mark = new Int32Array(width).fill(-1);
    let later = 0;
    yield* inChunks(size, (from, until) => { for (let index = from; index < until; index++) {
      if (among && !among[index]) continue;
      let place = offsets[index], without = 1;
      for (; place < offsets[index + 1] && steps[place] !== to; place++) if (steps[place] === step) without = 0;
      if (place === offsets[index + 1]) continue;
      // Done only after the next one it is late, and not left out.
      if (without) { let after = place + 1; while (after < offsets[index + 1] && steps[after] !== step) after++; if (after < offsets[index + 1]) { later++; continue; } }
      of[index] = 1 - without; at[index] = place; cases[without]++;
      for (let own = offsets[index]; own < place; own++) if (mark[steps[own]] !== index) { mark[steps[own]] = index; passed[without][steps[own]]++; }
    } });
    if (Math.min(...cases) < FEWEST || later > LATER * (cases[1] + later)) continue;
    // Another way to the same place leaves nothing out.
    if (names.some((_, other) => other !== step && passed[1][other] >= INSTEAD * cases[1] && passed[1][other] * cases[0] >= TIMES * passed[0][other] * cases[1])) continue;
    const around = measure ? yield* aroundSlices(table, { step, to, of, at }, measure) : null;
    out.push({ step, to, of, at, around, onward: Uint8Array.from(names, (_, other) => Number(other === to || other !== step && earlier[to * width + other] > ONWARD * (earlier[to * width + other] + earlier[other * width + to]))) });
  }
  return out;
}

/** Round SS: of the cases that leave a step out, the part that goes on to a step which also comes right after it. */
const SAME_WAY = 0.8;
/**
 * Round SS: the same of a step after which it is decided how a case goes on. Thefts without a police report are refused in 55%, those with one in 10%; a claim is approved
 * or refused next, so of those that came to "Claim approved", the step that usually follows, nothing was to be seen. Here the cases are those that came to the step
 * it mostly stands after, and went on. `to` is -1.
 */
export function* forkedStepSlices({ names, offsets, steps }: Pick<LogCases["table"], "names" | "offsets" | "steps">, over: ArrayLike<number>, among: ArrayLike<number>, step: number): Slices<Pick<UndoneStep, "of" | "onward"> & { from: number } | null> {
  const width = names.length, size = offsets.length - 1, before = new Int32Array(width), next = new Int32Array(width);
  let all = 0;
  yield* inChunks(size, (low, high) => { for (let index = low; index < high; index++) if (over[index] && among[index]) for (let at = offsets[index]; at < offsets[index + 1]; at++) if (steps[at] === step) {
    all++;
    if (at > offsets[index]) before[steps[at - 1]]++;
    let after = at + 1;
    while (after < offsets[index + 1] && steps[after] === step) after++;
    if (after < offsets[index + 1]) next[steps[after]]++;
    break;
  } });
  const from = before.indexOf(Math.max(...before)), follows = Array.from(next, (count, other) => other !== from && count >= 0.01 * all);
  // Where one step nearly always follows nothing is decided there.
  if (all < FEWEST || before[from] < STANDS * all || Math.max(...next) > NOT_ALL * all) return null;
  const of = new Int16Array(size).fill(-1), cases = [0, 0], past = new Int32Array(width), later = new Int32Array(width);
  let same = 0;
  yield* inChunks(size, (low, high) => { for (let index = low; index < high; index++) if (among[index]) {
    let came = -1, did = false;
    for (let at = offsets[index]; at < offsets[index + 1]; at++) { if (steps[at] === from) came = at; if (steps[at] === step) { did = true; break; } }
    if (!did && (came < 0 || came + 1 === offsets[index + 1])) continue;
    of[index] = Number(did);
    if (!over[index]) continue;
    cases[Number(did)]++;
    if (!did && follows[steps[came + 1]]) same++;
    if (did) { let reached = false; const seen = new Set<number>(); for (let at = offsets[index]; at < offsets[index + 1]; at++) { if (steps[at] === step) reached = true; else if (!seen.has(steps[at])) { seen.add(steps[at]); (reached ? later : past)[steps[at]]++; } } }
  } });
  if (Math.min(...cases) < FEWEST || cases[1] < DO_IT * (cases[0] + cases[1]) || cases[1] > NOT_ALL * (cases[0] + cases[1]) || same < SAME_WAY * cases[0]) return null;
  return { from, of, onward: Uint8Array.from(names, (_, other) => Number(other !== step && later[other] > ONWARD * (later[other] + past[other]))) };
}

/**
 * Round SI: how long the way past a step takes, from the one before it to the one after it. Large accounts wait 12 days for their approval where nobody
 * reminded the approver, 3 with a reminder: those with one go to the reminder first and from there to the approval, so no wait between two steps
 * that follow each other held the two against each other, and only "large accounts wait 4.2 days, the others 3" was said.
 */
function* aroundSlices({ names, offsets, steps, ends, starts }: Parameters<typeof undoneStepSlices>[0], { step, to, of, at }: Pick<UndoneStep, "step" | "to" | "of" | "at">, measure: SpanMeasure): Slices<UndoneStep["around"]> {
  const size = of.length, came = new Int32Array(names.length), straight = new Int32Array(names.length), cases = [0, 0];
  // The place of the last step before the next one that is not the step itself.
  const before = new Int32Array(size).fill(-1);
  yield* inChunks(size, (low, high) => { for (let index = low; index < high; index++) {
    if (of[index] < 0) continue;
    cases[of[index]]++;
    let place = at[index] - 1;
    while (place >= offsets[index] && steps[place] === step) place--;
    if (place < offsets[index]) continue;
    before[index] = place;
    // Done, but earlier on the way: it does not stand here.
    if (of[index] === 1 && place === at[index] - 1) before[index] = -1; else (of[index] ? came : straight)[steps[place]]++;
  } });
  const from = came.indexOf(Math.max(...came));
  if (from === to || came[from] < STANDS * cases[1] || straight[from] < STANDS * cases[0]) return null;
  const waits = new Float64Array(size).fill(NaN);
  yield* inChunks(size, (low, high) => { for (let index = low; index < high; index++) {
    if (before[index] < 0 || steps[before[index]] !== from) continue;
    const since = ends[before[index]], begun = starts && starts[at[index]] <= ends[at[index]] ? starts[at[index]] : ends[at[index]];
    if (begun >= since) waits[index] = measure(since, begun);
  } });
  return { from, waits };
}
