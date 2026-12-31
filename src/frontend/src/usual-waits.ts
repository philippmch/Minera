// Round LM-C159: how long cases of a kind wait before they go on from a step, where that is far longer than the others do.
//
// The committee of the medical faculty meets after five weeks, the others' after one. Held to what 95% of all cases wait,
// 24 of its applications had "stopped early", so "7% of the cases with faculty “Medicine” end with “Documents checked”, none
// of the others" was told of cases nobody had decided on yet. Those that would be given up on are held to what their own kind waits.
import { NO_VALUE, saysOutcome } from "./case-columns";
import { beyondLuck } from "./chance";
import type { FlatCases } from "./flat-cases";
import { numberList, numbersOf, placeList } from "./number-list";
import { inChunks, type Slices } from "./slices";
import { ascending, placed } from "./sorted";
import { stalledCaseSlices } from "./standstills";

/** The share of the times a case went on from a step (came to it) within that step's usual wait. */
export const OPEN_WAIT_SHARE = 0.95;

/** The wait that share of these took at most; the values are put in order. */
export function usualWait(waits: readonly number[] | Float64Array): number {
  const sorted = ascending(waits);
  return sorted[Math.min(sorted.length - 1, Math.floor(OPEN_WAIT_SHARE * sorted.length))];
}

/** Waits of a kind, and of the others, at least; values of a column at most; and how many times as long a kind typically waits. */
const FEWEST = 30, MOST_VALUES = 12, FAR_LONGER = 2;

/**
 * Of these cases (`stopped`, by their places in the table), each at `step` for `waited` ms and so longer than usual there: the ones that are
 * no longer there than the cases with the same value of a column usually are, where those wait far longer than the others.
 * Round LM-C251: and those that wait for a step nobody has done since they came to it (`stalled`, where asked for, gets these).
 */
export function* stillUsualSlices(table: FlatCases, stopped: readonly Stopped[], stalled?: Set<number>): Slices<Set<number>> {
  let known = askedLast.get(table);
  if (!known || known.waited.length !== stopped.length || !stopped.every(({ index, step, waited }, place) => known!.cases[place] === index && known!.steps[place] === step && known!.waited[place] === waited)) {
    const comings = comingsOf(table, stopped), still = yield* asTheirKindSlices(table, stopped, comings);
    const waiting = [...yield* stalledCaseSlices(table, stopped), ...yield* waitLongerSlices(table, stopped.filter(({ index }) => !still.has(index)), comings)];
    for (const index of waiting) still.add(index);
    for (const index of yield* heldUpThereSlices(table, stopped, still, comings)) { still.add(index); waiting.push(index); }
    askedLast.set(table, known = { cases: numbersOf(Int32Array, stopped, ({ index }) => index), steps: numbersOf(Int32Array, stopped, ({ step }) => step), waited: numbersOf(Float64Array, stopped, ({ waited }) => waited), still, stalled: waiting });
  }
  if (stalled) for (const index of known.stalled) stalled.add(index);
  return new Set(known.still);
}

/** A case (its place in the table) that has been at a step for `waited` ms when the log ends. */
interface Stopped { index: number; step: number; waited: number; }
/** Round QG: what was asked of a table last, and its answer: the cases' ends ask it of the same cases right after which of them still run. */
const askedLast = new WeakMap<object, { cases: Int32Array; steps: Int32Array; waited: Float64Array; still: ReadonlySet<number>; stalled: readonly number[] }>();

/** Each time a case went on from a step: which case, when it had come there, and how long until it went on (ms). */
interface Comings { cases: Int32Array; when: Float64Array; waits: Float64Array; }
/** Round QG: these of the steps cases stopped at, gathered in one go through the log, once something asks for them: both questions about them went through it by themselves. */
function comingsOf({ names, offsets, steps, ends }: FlatCases, stopped: readonly Stopped[]): () => Slices<(step: number) => Comings> {
  let lists: ({ cases: ReturnType<typeof placeList>; when: ReturnType<typeof numberList>; waits: ReturnType<typeof numberList> } | null)[] | null = null;
  return function* () {
    if (!lists) {
      const asked = new Set(stopped.map(({ step }) => step));
      // Round NW: by step in a list: a Map was asked for every event of the log.
      const own = lists = names.map((_, step) => asked.has(step) ? { cases: placeList(), when: numberList(), waits: numberList() } : null);
      yield* inChunks(offsets.length - 1, (from, to) => { for (let index = from; index < to; index++) {
        let before = -1;
        for (let at = offsets[index]; at < offsets[index + 1]; at++) {
          if (Number.isNaN(ends[at])) continue;
          const list = before >= 0 && ends[at] >= ends[before] ? own[steps[before]] : null;
          if (list) { list.cases.push(index); list.when.push(ends[before]); list.waits.push(ends[at] - ends[before]); }
          before = at;
        }
      } });
    }
    const found = lists;
    return (step) => { const { cases, when, waits } = found[step]!; return { cases: cases.all(), when: when.all(), waits: waits.all() }; };
  };
}

/** How long ago, in usual waits, a case must have come to a step for what became of it to be known; such cases at least, and cases that wait there to be told from those of before. */
const LONG_AGO = 2, OF_THEM = 60, MORE_WAIT = 8;
/** How many times the share left behind of before is left behind now, at least, and beyond luck by so many standard errors. */
const MORE_LEFT = 3, SURE = 4;

/**
 * Round LM-C281: a scan has taken 45 days since October, 20 before. Of those referred in October a third still wait in December, longer than
 * 95% ever did, and "98 cases stop early" was said of them; what is over of October was the quick part, so nothing told of the longer wait
 * either. What became of the cases that came to the step long ago says which it is: where (nearly) all of them went on in the end, however
 * late, those there now still wait; and so do they where far more are there than were ever left behind. Where cases have always been given
 * up at that step, they are.
 */
function* waitLongerSlices({ offsets, ends }: FlatCases, stopped: readonly Stopped[], comings: ReturnType<typeof comingsOf>): Slices<number[]> {
  if (!stopped.length) return [];
  const asked = new Map<number, Stopped[]>(), out: number[] = [];
  for (const item of stopped) { const own = asked.get(item.step); if (own) own.push(item); else asked.set(item.step, [item]); }
  const comingsAt = yield* comings();
  for (const [step, theirs] of asked) {
    yield;
    const { when, waits } = comingsAt(step);
    if (waits.length < OF_THEM) continue;
    // When those taken for stopped there came to it.
    const stand = theirs.flatMap(({ index }) => { let last = offsets[index + 1] - 1; while (last >= offsets[index] && Number.isNaN(ends[last])) last--; return last < offsets[index] ? [] : [ends[last]]; });
    const usual = usualWait(waits), first = theirs[0];
    let logEnd = whenOf(first.index) + first.waited, before = 0, left = 0, since = 0, there = 0;
    for (let at = 0; at < when.length; at++) if (when[at] > logEnd) logEnd = when[at];
    for (const time of stand) if (time > logEnd) logEnd = time;
    const long = logEnd - LONG_AGO * usual, over = logEnd - usual, late: number[] = [];
    for (let at = 0; at < when.length; at++) if (when[at] < long) { before++; if (waits[at] > usual) late.push(waits[at]); } else if (when[at] <= over) since++;
    for (const time of stand) if (time < long) { before++; left++; } else if (time <= over) { since++; there++; }
    if (before < OF_THEM) continue;
    const more = there >= MORE_WAIT && there * before >= MORE_LEFT * left * since && beyondLuck(there, since, left, before, SURE), longest = ascending(late);
    // Of the late ones that went on in the end, more waited longer than this than were ever left behind.
    const wentOn = (waited: number) => left < longest.length && longest[longest.length - 1 - left] > waited;
    for (const { index, waited } of theirs) if (waited <= LONG_AGO * usual && (more || wentOn(waited))) out.push(index);
  }
  return out;

  function whenOf(index: number): number { let last = -Infinity; for (let at = offsets[index]; at < offsets[index + 1]; at++) if (ends[at] > last) last = ends[at]; return last; }
}

/** Of a kind's cases that came to the step since the first of these did, the part that is still there at least; how many times the others' part; and of its own before, at most. */
const HELD = 0.5, MORE_OFTEN = 3, LEFT_BEFORE = 0.1;

/**
 * Round SC: hearings of chamber 4 are fixed after a year since its judge is ill, those of the others after two months. Whoever of its cases has waited longer
 * than anyone before had "stopped early", so only those were over that need no hearing: "since January cases with chamber “4” take 99 days less" stood beside
 * "274 cases with chamber “4” are still at “Defence”" (held-up.ts). Where most of a kind's cases that came to a step since some time are there yet, hardly
 * any of the others and hardly any of its own before, they wait.
 */
function* heldUpThereSlices({ columns, offsets, ends }: FlatCases, stopped: readonly Stopped[], still: ReadonlySet<number>, comings: ReturnType<typeof comingsOf>): Slices<number[]> {
  const out = new Set<number>(), kinds = [...columns?.values() ?? []].filter(({ tells, label }) => tells && !saysOutcome(label)), asked = new Map<number, Stopped[]>();
  if (!kinds.length) return [];
  for (const item of stopped) { const own = asked.get(item.step); if (own) own.push(item); else asked.set(item.step, [item]); }
  const cameTo = (index: number) => { for (let at = offsets[index + 1] - 1; at >= offsets[index]; at--) if (!Number.isNaN(ends[at])) return ends[at]; return NaN; };
  for (const [step, theirs] of asked) {
    if (theirs.length < MORE_WAIT || theirs.every(({ index }) => still.has(index))) continue;
    const { cases, when, waits } = (yield* comings())(step), stand = numbersOf(Float64Array, theirs, ({ index }) => cameTo(index));
    if (waits.length < OF_THEM) continue;
    // Whoever came later than this may be there as usual.
    const over = stand[0] + theirs[0].waited - usualWait(waits);
    for (const { values, of } of kinds) {
      const many = new Int32Array(values.length);
      for (const { index } of theirs) if (of[index] !== NO_VALUE) many[of[index]]++;
      for (const [value, count] of many.entries()) {
        if (count < MORE_WAIT || theirs.every(({ index }) => of[index] !== value || still.has(index) || out.has(index))) continue;
        yield;
        const mine = ascending(stand.filter((_, place) => of[theirs[place].index] === value)), since = mine[Math.floor(0.1 * mine.length)];
        let there = 0, left = 0, othersThere = 0, gone = 0, before = 0, othersGone = 0;
        for (let place = 0; place < theirs.length; place++) { const own = of[theirs[place].index]; if (own === value) { if (stand[place] < since) left++; else if (stand[place] <= over) there++; } else if (own !== NO_VALUE && stand[place] >= since && stand[place] <= over) othersThere++; }
        for (let at = 0; at < when.length; at++) { const own = of[cases[at]]; if (own === value) { if (when[at] < since) before++; else if (when[at] <= over) gone++; } else if (own !== NO_VALUE && when[at] >= since && when[at] <= over) othersGone++; }
        const all = there + gone, others = othersThere + othersGone, earlier = left + before;
        if (there < MORE_WAIT || there < HELD * all || earlier < FEWEST || left > LEFT_BEFORE * earlier || others < FEWEST || there * others < MORE_OFTEN * othersThere * all) continue;
        if (beyondLuck(there, all, left, earlier, SURE) && beyondLuck(there, all, othersThere, others, SURE)) theirs.forEach(({ index }, place) => { if (of[index] === value && stand[place] >= since) out.add(index); });
      }
    }
  }
  return [...out].filter((index) => !still.has(index));
}

/** Round PD: by table, what cases of a kind usually wait at a step ("step/kind/value"; "step" alone: too few waits there to tell), null where no longer than the others. The cases' ends ask it of the same steps right after which of them still run. */
const usualOfKind = new WeakMap<object, Map<string, number | null>>();

function* asTheirKindSlices(table: FlatCases, stopped: readonly Stopped[], comings: ReturnType<typeof comingsOf>): Slices<Set<number>> {
  const { columns } = table;
  const kinds = [...columns?.values() ?? []].filter(({ tells, label, values }) => tells && values.length <= MOST_VALUES && !saysOutcome(label)), still = new Set<number>();
  if (!stopped.length || !kinds.length) return still;
  let known = usualOfKind.get(table);
  if (!known) usualOfKind.set(table, known = new Map());
  // Round OP: the cases of each step together: they were all looked through for every step, half a minute where cases stop at tens of thousands.
  const asked = new Map<number, Stopped[]>();
  for (const item of stopped) { const found = asked.get(item.step); if (found) found.push(item); else asked.set(item.step, [item]); }
  const typical = (waits: Float64Array) => placed(waits, Math.ceil(0.5 * waits.length) - 1);
  for (const [step, stand] of asked) {
    if (known.has(String(step))) continue;
    let at: { cases: Int32Array; waits: Float64Array; room: Float64Array } | null = null;
    for (const [kind, { values, of }] of kinds.entries()) {
      const theirs = stand.filter((item) => !still.has(item.index) && of[item.index] !== NO_VALUE);
      for (let value = 0; value < values.length; value++) {
        const mine = theirs.filter(({ index }) => of[index] === value);
        if (!mine.length) continue;
        const key = `${step}/${kind}/${value}`;
        let usual = known.get(key);
        if (usual === undefined) {
          if (!at) {
            const { cases, waits } = (yield* comings())(step);
            if (waits.length < 2 * FEWEST) { known.set(String(step), null); break; }
            at = { cases, waits, room: new Float64Array(waits.length) };
          }
          // Round OZ: before each one, not only after one that waits longer: the page stood still for 0.4 s, twice.
          yield;
          const { cases, waits, room } = at;
          let count = 0;
          for (let place = 0; place < waits.length; place++) if (of[cases[place]] === value) room[count++] = waits[place];
          const own = room.subarray(0, count), others = waits.length - count;
          usual = null;
          if (count >= FEWEST && others >= FEWEST) {
            // Whether half of the others waited no longer than this can be counted: they need not be put in order.
            const most = typical(own) / FAR_LONGER;
            let within = 0;
            for (let place = 0; place < waits.length; place++) if (waits[place] <= most && of[cases[place]] !== value) within++;
            if (within >= Math.ceil(0.5 * others)) usual = usualWait(own);
          }
          known.set(key, usual);
        }
        if (usual !== null) for (const { index, waited } of mine) if (waited <= usual) still.add(index);
      }
      if (known.has(String(step))) break;
    }
  }
  return still;
}
