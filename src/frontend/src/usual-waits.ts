// Round LM-C159: how long cases of a kind wait before they go on from a step, where that is far longer than the others do.
//
// The committee of the medical faculty meets after five weeks, the others' after one. Held to what 95% of all cases wait,
// 24 of its applications had "stopped early", so "7% of the cases with faculty “Medicine” end with “Documents checked”, none
// of the others" was told of cases nobody had decided on yet. Those that would be given up on are held to what their own kind waits.
import { NO_VALUE, saysOutcome } from "./case-columns";
import { beyondLuck } from "./chance";
import type { FlatCases } from "./flat-cases";
import { numberList, placeList } from "./number-list";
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
export function* stillUsualSlices(table: FlatCases, stopped: readonly { index: number; step: number; waited: number }[], stalled?: Set<number>): Slices<Set<number>> {
  const still = yield* asTheirKindSlices(table, stopped);
  for (const index of [...yield* stalledCaseSlices(table, stopped), ...yield* waitLongerSlices(table, stopped.filter(({ index }) => !still.has(index)))]) { still.add(index); stalled?.add(index); }
  return still;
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
function* waitLongerSlices({ offsets, steps, ends, names, ids }: FlatCases, stopped: readonly { index: number; step: number; waited: number }[]): Slices<number[]> {
  if (!stopped.length) return [];
  const asked = new Map<number, { index: number; waited: number }[]>();
  for (const item of stopped) { const own = asked.get(item.step); if (own) own.push(item); else asked.set(item.step, [item]); }
  const lists = names.map((_, step) => asked.has(step) ? { when: numberList(), took: numberList() } : null), stands = new Map(stopped.map((item) => [item.index, item]));
  // Each time a case came to one of these steps, and how long until it went on; Infinity where it is taken for stopped there.
  yield* inChunks(ids.length, (from, to) => { for (let index = from; index < to; index++) {
    let before = -1;
    for (let at = offsets[index]; at < offsets[index + 1]; at++) {
      if (Number.isNaN(ends[at])) continue;
      const own = before >= 0 && ends[at] >= ends[before] ? lists[steps[before]] : null;
      if (own) { own.when.push(ends[before]); own.took.push(ends[at] - ends[before]); }
      before = at;
    }
    const stand = stands.get(index), own = stand && lists[stand.step];
    if (own && before >= 0) { own.when.push(ends[before]); own.took.push(Infinity); }
  } });
  const out: number[] = [];
  for (const [step, theirs] of asked) {
    yield;
    const when = lists[step]!.when.all(), took = lists[step]!.took.all(), waits = took.filter((wait) => wait !== Infinity);
    if (waits.length < OF_THEM) continue;
    const usual = usualWait(waits), first = theirs[0], end = lists[step]!.when.all().reduce((most, time) => Math.max(most, time), -Infinity), logEnd = Math.max(end, whenOf(first.index) + first.waited), long = logEnd - LONG_AGO * usual;
    let before = 0, left = 0, since = 0, there = 0;
    const late: number[] = [];
    for (let at = 0; at < when.length; at++) {
      if (when[at] < long) { before++; if (took[at] === Infinity) left++; else if (took[at] > usual) late.push(took[at]); }
      else if (when[at] <= logEnd - usual) { since++; if (took[at] === Infinity) there++; }
    }
    if (before < OF_THEM) continue;
    const more = there >= MORE_WAIT && there * before >= MORE_LEFT * left * since && beyondLuck(there, since, left, before, SURE);
    for (const { index, waited } of theirs) if (waited <= LONG_AGO * usual && (more || late.reduce((sum, wait) => sum + Number(wait > waited), 0) > left)) out.push(index);
  }
  return out;

  function whenOf(index: number): number { let last = -Infinity; for (let at = offsets[index]; at < offsets[index + 1]; at++) if (ends[at] > last) last = ends[at]; return last; }
}

/** Round PD: by table, what cases of a kind usually wait at a step ("step/kind/value"; "step" alone: too few waits there to tell), null where no longer than the others. The cases' ends ask it of the same steps right after which of them still run. */
const usualOfKind = new WeakMap<object, Map<string, number | null>>();

function* asTheirKindSlices(table: FlatCases, stopped: readonly { index: number; step: number; waited: number }[]): Slices<Set<number>> {
  const { names, offsets, steps, ends, columns } = table;
  const kinds = [...columns?.values() ?? []].filter(({ tells, label, values }) => tells && values.length <= MOST_VALUES && !saysOutcome(label)), still = new Set<number>();
  if (!stopped.length || !kinds.length) return still;
  let known = usualOfKind.get(table);
  if (!known) usualOfKind.set(table, known = new Map());
  // Round OP: the cases of each step together: they were all looked through for every step, half a minute where cases stop at tens of thousands.
  const asked = new Map<number, { index: number; waited: number }[]>();
  for (const item of stopped) { const found = asked.get(item.step); if (found) found.push(item); else asked.set(item.step, [item]); }
  let gathered: ({ cases: ReturnType<typeof placeList>; waits: ReturnType<typeof numberList> } | null)[] | null = null;
  const gather = function* () {
    // Round NW: by step in a list: a Map was asked for every event of the log.
    const lists = gathered = Array.from({ length: names.length }, (_, step) => asked.has(step) ? { cases: placeList(), waits: numberList() } : null);
    yield* inChunks(offsets.length - 1, (from, to) => { for (let index = from; index < to; index++) {
      let before = -1;
      for (let at = offsets[index]; at < offsets[index + 1]; at++) {
        if (Number.isNaN(ends[at])) continue;
        const own = before >= 0 && ends[at] >= ends[before] ? lists[steps[before]] : null;
        if (own) { own.cases.push(index); own.waits.push(ends[at] - ends[before]); }
        before = at;
      }
    } });
    return lists;
  };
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
            const own = (gathered ?? (yield* gather()))[step]!;
            if (own.waits.length < 2 * FEWEST) { known.set(String(step), null); break; }
            at = { cases: own.cases.all(), waits: own.waits.all(), room: new Float64Array(own.waits.length) };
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
