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

function* asTheirKindSlices({ names, offsets, steps, ends, columns }: FlatCases, stopped: readonly { index: number; step: number; waited: number }[]): Slices<Set<number>> {
  const kinds = [...columns?.values() ?? []].filter(({ tells, label, values }) => tells && values.length <= MOST_VALUES && !saysOutcome(label)), still = new Set<number>();
  if (!stopped.length || !kinds.length) return still;
  // Round OP: the cases of each step together: they were all looked through for every step, half a minute where cases stop at tens of thousands.
  const asked = new Map<number, { cases: ReturnType<typeof placeList>; waits: ReturnType<typeof numberList>; at: { index: number; waited: number }[] }>();
  for (const item of stopped) { const found = asked.get(item.step); if (found) found.at.push(item); else asked.set(item.step, { cases: placeList(), waits: numberList(), at: [item] }); }
  // Round NW: by step in a list: a Map was asked for every event of the log.
  const lists = Array.from({ length: names.length }, (_, step) => asked.get(step) ?? null);
  yield* inChunks(offsets.length - 1, (from, to) => { for (let index = from; index < to; index++) {
    let before = -1;
    for (let at = offsets[index]; at < offsets[index + 1]; at++) {
      if (Number.isNaN(ends[at])) continue;
      const own = before >= 0 && ends[at] >= ends[before] ? lists[steps[before]] : null;
      if (own) { own.cases.push(index); own.waits.push(ends[at] - ends[before]); }
      before = at;
    }
  } });
  const typical = (waits: Float64Array) => placed(waits, Math.ceil(0.5 * waits.length) - 1);
  for (const found of asked.values()) {
    if (found.waits.length < 2 * FEWEST) continue;
    const cases = found.cases.all(), waits = found.waits.all(), room = new Float64Array(waits.length);
    for (const { values, of } of kinds) {
      const theirs = found.at.filter((item) => !still.has(item.index) && of[item.index] !== NO_VALUE);
      for (let value = 0; value < values.length; value++) {
        const mine = theirs.filter(({ index }) => of[index] === value);
        if (!mine.length) continue;
        // Round OZ: before each one, not only after one that waits longer: the page stood still for 0.4 s, twice.
        yield;
        // Theirs from the front of one array, the others' from its end.
        let front = 0, back = waits.length;
        for (let place = 0; place < waits.length; place++) if (of[cases[place]] === value) room[front++] = waits[place]; else room[--back] = waits[place];
        const own = room.subarray(0, front), others = room.subarray(back);
        if (own.length < FEWEST || others.length < FEWEST || !(typical(own) >= FAR_LONGER * typical(others))) continue;
        const usual = usualWait(own);
        for (const { index, waited } of mine) if (waited <= usual) still.add(index);
      }
    }
  }
  return still;
}
