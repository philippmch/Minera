// Round LM-C159: how long cases of a kind wait before they go on from a step, where that is far longer than the others do.
//
// The committee of the medical faculty meets after five weeks, the others' after one. Held to what 95% of all cases wait,
// 24 of its applications had "stopped early", so "7% of the cases with faculty “Medicine” end with “Documents checked”, none
// of the others" was told of cases nobody had decided on yet. Those that would be given up on are held to what their own kind waits.
import { NO_VALUE, saysOutcome } from "./case-columns";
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
  for (const index of yield* stalledCaseSlices(table, stopped)) { still.add(index); stalled?.add(index); }
  return still;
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
