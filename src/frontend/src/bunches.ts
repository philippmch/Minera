// Round SZ: cases that came together: the containers of a ship, the parcels of a lorry, the claims of one storm.
//
// A port unloads 1,900 ships a year with some forty containers each. "Since Sep 2026 cases with Shipping line “Maris” make up 14% of all, 9% before", "Since Feb 2026 cases with Shipping line “Blue Star”
// typically spend 1.1 days between “Vessel arrived” and “Freight paid”, 1.4 days before" and two more such lines were a few ships that came on a Friday instead of a Monday. Each container counted as if it had come
// by itself. What came at the same moment is alike as the orders of one customer are, so it is counted together as theirs are (same-owners.ts).
import { NO_VALUE } from "./case-columns";
import type { FlatCases } from "./flat-cases";
import type { Owners } from "./same-owners";
import { inChunks, sharedSlices, type Slices } from "./slices";

/** The part of the cases that must have the step they came together at; how many bunches there are at least, and cases in one on average. */
const HELD = 0.9, FEWEST = 20, EACH = 5;
/** One bunch in so many is looked at to begin with, all of its cases. */
const SAMPLE = 16, ENOUGH = 200;
/** A column a bunch has one value of: of so many values at most, the most frequent of which not nearly all cases have, the same in so many of a bunch's cases. */
const KINDS = 24, NEARLY_ALL = 0.9, KEPT = 0.98;

const known = sharedSlices<Owners | null>();
/** Which cases came together, at the one step (nearly) all go through at the same minute with several others, and with something else in common; null where they come one by one. */
export const bunchSlices = (table: FlatCases): Slices<Owners | null> => known(table.ids, [table.steps, table.columns], () => findBunches(table));

function* findBunches({ names, ids, offsets, steps, ends, columns }: FlatCases): Slices<Owners | null> {
  const size = ids.length, width = names.length;
  if (size < FEWEST * EACH || !columns?.size) return null;
  // Of the times of each step one in sixteen, with all the cases that have it: few cases a time is what most steps of most logs have, and they are done with here.
  const every = size < ENOUGH * SAMPLE ? 1 : SAMPLE, last = new Int32Array(width).fill(-1), held = new Int32Array(width), met = new Int32Array(width), times = names.map(() => new Set<number>());
  yield* inChunks(size, (low, high) => { for (let index = low; index < high; index++) for (let at = offsets[index]; at < offsets[index + 1]; at++) {
    const step = steps[at], time = ends[at];
    if (last[step] === index || Number.isNaN(time)) continue;
    last[step] = index; held[step]++;
    if (every > 1 && Math.imul(Math.floor(time / 60_000), 0x9E3779B1) >>> 28 !== 0) continue;
    met[step]++; times[step].add(time);
  } });
  const asked = names.map((_, step) => step).filter((step) => held[step] >= HELD * size && times[step].size >= FEWEST / 2 && met[step] >= EACH * times[step].size).sort((a, b) => times[a].size - times[b].size);
  const kinds = [...columns.values()].filter(({ values }) => values.length > 1 && values.length <= KINDS);
  if (!asked.length || !kinds.length) return null;
  for (const step of asked) {
    const places = new Map<number, number>(), of = new Int32Array(size).fill(-1);
    yield* inChunks(size, (low, high) => { for (let index = low; index < high; index++) for (let at = offsets[index]; at < offsets[index + 1]; at++) if (steps[at] === step) {
      if (Number.isNaN(ends[at])) break;
      let place = places.get(ends[at]);
      if (place === undefined) places.set(ends[at], place = places.size);
      of[index] = place;
      break;
    } });
    if (places.size < FEWEST || size < EACH * places.size) continue;
    for (const { of: value } of kinds) {
      const first = new Int32Array(places.size).fill(-1), counts = new Map<number, number>();
      let same = 0, all = 0, more = 0;
      yield* inChunks(size, (low, high) => { for (let index = low; index < high; index++) {
        const own = value[index], bunch = of[index];
        if (bunch < 0 || own === NO_VALUE) continue;
        counts.set(own, (counts.get(own) ?? 0) + 1); all++;
        if (first[bunch] < 0) { first[bunch] = own; continue; }
        more++;
        if (own === first[bunch]) same++;
      } });
      if (more && same >= KEPT * more && Math.max(...counts.values()) <= NEARLY_ALL * all) return { label: "", of, count: places.size, names: new Set() };
    }
  }
  return null;
}
