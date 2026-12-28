// Round LM-C207: steps that are an end for some cases only.
//
// A repaired machine is handed back and then paid. One not worth repairing is handed back, and that is that: 302 of the 303
// cases that "stop early" at "Handed back" had been through "Not worth repairing", and leaving them out left out every one
// of a kind. Where (nearly) all cases that took some step before end at a place the others go on from, they are over there.
import type { CaseSteps } from "./late-entries";
import { inChunks, type Slices } from "./slices";

/** Places looked at, those most cases end at first; cases needed on either side; the part of theirs that ends there, and of the others at most. */
const PLACES = 4, FEWEST = 10, ENDS = 0.9, OTHERS = 0.25;

/**
 * 1 for each case that ends (`last`) at a step that is no usual end, but is one for the cases that took another step before
 * it; null where there is none. `long`: whether a case has stood at its last step for longer than cases usually do: one that
 * has not says nothing of whether it goes on.
 */
export function* otherEndSlices({ cases, names, length, step }: CaseSteps, last: ArrayLike<number>, ending: ArrayLike<number>, withStep: ArrayLike<number>, usual: ArrayLike<number>, long: (index: number) => boolean): Slices<Uint8Array | null> {
  const steps = names.length, places = names.map((_, place) => place).filter((place) => !usual[place] && ending[place] >= FEWEST && withStep[place] - ending[place] >= FEWEST).sort((a, b) => ending[b] - ending[a]).slice(0, PLACES);
  // Where most cases leave off somewhere along the way (loan applications declined at any step), no end is the usual one to tell others from.
  if (!places.length || 2 * names.reduce((sum, _, place) => sum + (usual[place] ? ending[place] : 0), 0) < cases) return null;
  const slot = new Int8Array(steps).fill(-1), met = new Uint32Array(steps * places.length), stayed = new Uint32Array(steps * places.length), all = new Uint32Array(places.length), stays = new Uint32Array(places.length);
  places.forEach((place, at) => { slot[place] = at; });
  const seen = new Int32Array(steps).fill(-1), before: number[] = [], ends = new Int32Array(places.length);
  /** Calls `visit` with every place a case comes to and the steps it took before it came there last. */
  const gone = (index: number, visit: (at: number, place: number) => void) => {
    const size = length(index);
    ends.fill(-1);
    for (let own = 0; own < size; own++) { const at = slot[step(index, own)] ?? -1; if (at >= 0) ends[at] = own; }
    for (let at = 0; at < ends.length; at++) {
      const until = ends[at];
      if (until < 0) continue;
      before.length = 0;
      for (let own = 0; own < until; own++) { const took = step(index, own); if (took >= 0 && took < steps && took !== places[at] && seen[took] !== index) { seen[took] = index; before.push(took); } }
      visit(at, places[at]);
      for (const took of before) seen[took] = -1;
    }
  };
  yield* inChunks(cases, (from, to) => { for (let index = from; index < to; index++) gone(index, (at, place) => {
    const stands = last[index] === place;
    if (stands && !long(index)) return;
    all[at]++; if (stands) stays[at]++;
    for (const took of before) { met[at * steps + took]++; if (stands) stayed[at * steps + took]++; }
  }); });
  const ways = met.map((count, id) => { const at = Math.floor(id / steps), others = all[at] - count; return Number(count >= FEWEST && others >= FEWEST && stayed[id] >= ENDS * count && stays[at] - stayed[id] <= OTHERS * others); });
  if (!ways.includes(1)) return null;
  const over = new Uint8Array(cases);
  yield* inChunks(cases, (from, to) => { for (let index = from; index < to; index++) if ((slot[last[index]] ?? -1) >= 0) gone(index, (at, place) => { if (last[index] === place && before.some((took) => ways[at * steps + took])) over[index] = 1; }); });
  return over;
}
