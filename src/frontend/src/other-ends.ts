// Round LM-C207: steps that are an end for some cases only.
//
// A repaired machine is handed back and then paid. One not worth repairing is handed back, and that is that: 302 of the 303
// cases that "stop early" at "Handed back" had been through "Not worth repairing", and leaving them out left out every one
// of a kind. Where (nearly) all cases that took some step before end at a place the others go on from, they are over there.
import { MOST_VALUES, NO_VALUE, NOT_DONE, saysHowItEnded, saysOutcome, type CaseColumns } from "./case-columns";
import type { CaseSteps } from "./late-entries";
import { inChunks, type Slices } from "./slices";

/** Round LM-C278: the part of the others that go on to one same step from there, of a kind's cases that never do at most, and of those that end there at least. */
const GO_ON = 0.75, NEVER = 0.02, MANY_END = 0.5, KIND_FEWEST = 30;
/** The part of the cases that have not come so far that must have a value, for the ones without to be of another kind and not just without it yet. */
const KNOWN = 0.25;
/** Places looked at, those most cases end at first; cases needed on either side; the part of theirs that ends there, and of the others at most. */
const PLACES = 4, FEWEST = 10, ENDS = 0.9, OTHERS = 0.25;

/**
 * 1 for each case that ends (`last`) at a step that is no usual end, but is one for the cases that took another step before
 * it; null where there is none. `long`: whether a case has stood at its last step for longer than cases usually do: one that
 * has not says nothing of whether it goes on. Round LM-C278: `columns`, asked for only where cases end at such a step: a vet's
 * visits with the insurer "None" are over once they are paid, the others go on to "Claim sent".
 */
export function* otherEndSlices({ cases, names, length, step }: CaseSteps, last: ArrayLike<number>, ending: ArrayLike<number>, withStep: ArrayLike<number>, usual: ArrayLike<number>, long: (index: number) => boolean, columns?: () => Slices<CaseColumns | undefined>): Slices<Uint8Array | null> {
  const steps = names.length, places = names.map((_, place) => place).filter((place) => !usual[place] && ending[place] >= FEWEST && withStep[place] - ending[place] >= FEWEST).sort((a, b) => ending[b] - ending[a]).slice(0, PLACES);
  if (!places.length) return null;
  // Where most cases leave off somewhere along the way (loan applications declined at any step), no end is the usual one to tell others from.
  // Round LM-C291: what kind of case it is still tells: approvals of hardware end with “Finance”, those of software go on to “Legal”.
  const mostEnd = 2 * names.reduce((sum, _, place) => sum + (usual[place] ? ending[place] : 0), 0) >= cases;
  if (!mostEnd && !columns) return null;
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
  const ways = met.map((count, id) => { const at = Math.floor(id / steps), others = all[at] - count; return Number(mostEnd && count >= FEWEST && others >= FEWEST && stayed[id] >= ENDS * count && stays[at] - stayed[id] <= OTHERS * others); });
  // Round SB: a refused application is over with its letter, though one in four comes back with an appeal: 11,453 cases "stopped early" there. Half of those
  // that took such a step end at the place, and none goes on to where (nearly) all the others do.
  const maybe = [...ways.keys()].filter((id) => { const at = Math.floor(id / steps), others = all[at] - met[id]; return mostEnd && !ways[id] && met[id] >= KIND_FEWEST && others >= KIND_FEWEST && stayed[id] >= MANY_END * met[id] && stays[at] - stayed[id] <= OTHERS * others; });
  if (maybe.length) {
    // Where the cases go on to from each place: all of them, and those that took each of these steps before.
    const onward = places.map(() => new Uint32Array(steps)), theirs = new Map(maybe.map((id) => [id, new Uint32Array(steps)]));
    yield* inChunks(cases, (from, to) => { for (let index = from; index < to; index++) gone(index, (at, place) => {
      const next = ends[at] + 1 < length(index) ? step(index, ends[at] + 1) : -1;
      if (last[index] === place || next < 0 || next >= steps) return;
      onward[at][next]++;
      for (const took of before) { const own = theirs.get(at * steps + took); if (own) own[next]++; }
    }); });
    for (const [id, own] of theirs) {
      const at = Math.floor(id / steps), elsewhere = onward[at].reduce((sum, count, next) => own[next] <= NEVER * met[id] ? sum + count - own[next] : sum, 0);
      if (elsewhere >= GO_ON * (all[at] - met[id])) ways[id] = MANY;
    }
  }
  const kinds = columns ? yield* kindsOver(yield* columns(), places, cases, { length, step }, last, long, mostEnd) : [];
  if (!ways.some(Boolean) && !kinds.length) return null;
  const over = new Uint8Array(cases);
  if (ways.some(Boolean)) yield* inChunks(cases, (from, to) => { for (let index = from; index < to; index++) if ((slot[last[index]] ?? -1) >= 0) gone(index, (at, place) => { if (last[index] === place && before.some((took) => ways[at * steps + took] === ALL || ways[at * steps + took] === MANY && long(index))) over[index] = 1; }); });
  for (const { place, of, ends } of kinds) yield* inChunks(cases, (from, to) => { for (let index = from; index < to; index++) if (last[index] === place) { const how = ends[of[index] === NO_VALUE ? ends.length - 1 : of[index]]; if (how === ALL || how === MANY && long(index)) over[index] = 1; } });
  return over;
}

/** How a kind's cases end at a place: not, (nearly) all of them, or many, and none goes on as the others do: one that has only just come there may still go elsewhere. */
const ALL = 1, MANY = 2;

/**
 * Round LM-C278: the columns whose values say which cases are over at a place: (nearly) all with some values end there and
 * few of the others, or many, and none goes on to the step (nearly) all of the others do: visits without an insurer never go on from "Paid" to "Claim sent",
 * though some come back for a "Recheck". Round LM-C285: nor those whose Outcome is “Taken home untouched”: they stopped early only as nothing was done. Not a column that says how far a case has come, nor (the last of
 * `ends`) cases without a value where it may be filled in later: "Insurer" stands with those that never came to be paid as well, "Payment method" does not.
 */
function* kindsOver(columns: CaseColumns | undefined, places: readonly number[], cases: number, { length, step }: Pick<CaseSteps, "length" | "step">, last: ArrayLike<number>, long: (index: number) => boolean, mostEnd: boolean): Slices<{ place: number; of: ArrayLike<number>; ends: number[] }[]> {
  const asked = [...columns?.values() ?? []].filter(({ tells, label, values }) => tells && values.length > 0 && values.length <= MOST_VALUES && (!saysOutcome(label) || saysHowItEnded(label)));
  if (!asked.length) return [];
  // The cases that come to each place, but those that have only just come to it, and the step each goes on to from there (-1: none).
  const came = places.map((): number[] => []), next = places.map((): number[] => []), elsewhere = places.map((): number[] => []);
  yield* inChunks(cases, (from, to) => { for (let index = from; index < to; index++) {
    const size = length(index);
    for (let at = 0; at < places.length; at++) {
      if (last[index] === places[at] && !long(index)) { elsewhere[at].push(index); continue; }
      let own = 0;
      while (own < size && step(index, own) !== places[at]) own++;
      if (own === size) { elsewhere[at].push(index); continue; }
      while (own < size && step(index, own) === places[at]) own++;
      came[at].push(index); next[at].push(own < size ? step(index, own) : -1);
    }
  } });
  const found: { place: number; of: ArrayLike<number>; ends: number[] }[] = [];
  for (const [at, place] of places.entries()) for (const { of, values } of asked) {
    yield;
    const without = values.length, all = new Array<number>(without + 1).fill(0), stay = all.slice(), tally = new Map<number, number[]>();
    came[at].forEach((index, own) => {
      const value = of[index] === NO_VALUE ? without : of[index];
      all[value]++; if (last[index] === place) stay[value]++;
      let to = tally.get(next[at][own]); if (!to) tally.set(next[at][own], to = new Array<number>(without + 1).fill(0));
      to[value]++;
    });
    // Whether cases that have not come so far, or only just, have a value too.
    const known = all[without] >= FEWEST ? elsewhere[at].reduce((sum, index) => sum + Number(of[index] !== NO_VALUE), 0) : 0, telling = all.map((_, value) => value < without ? !NOT_DONE.test(values[value].trim()) : known >= FEWEST && known >= KNOWN * elsewhere[at].length);
    const sum = (counts: readonly number[], ends: readonly number[]) => counts.reduce((total, count, value) => ends[value] ? total : total + count, 0);
    const holds = (ends: readonly number[]) => ends.some(Boolean) && sum(all, ends) >= FEWEST && sum(stay, ends) <= OTHERS * sum(all, ends);
    let ends: number[] = all.map((_, value) => telling[value] && all[value] >= FEWEST && stay[value] >= ENDS * all[value] ? ALL : 0);
    if (!holds(ends)) for (const [to, counts] of tally) {
      if (to < 0) continue;
      ends = all.map((_, value) => telling[value] && all[value] >= KIND_FEWEST && stay[value] >= MANY_END * all[value] && counts[value] <= NEVER * all[value] ? stay[value] >= ENDS * all[value] ? ALL : MANY : 0);
      // Round LM-C291: to that step or to another these never go on to: software goes on to “Information Security” or to “Legal”.
      const theirs = [...tally].reduce((total, [step, own]) => step >= 0 && all.every((count, value) => !ends[value] || own[value] <= NEVER * count) ? total + sum(own, ends) : total, 0);
      if (holds(ends) && theirs >= GO_ON * sum(all, ends)) break;
      ends = [];
    }
    // Round LM-C291: where cases leave off all along the way, half of a kind's must end here, not the last of them to give up a sign-up.
    if (holds(ends) && !mostEnd) {
      const own = new Array<number>(without + 1).fill(0);
      yield* inChunks(cases, (from, to) => { for (let index = from; index < to; index++) own[of[index] === NO_VALUE ? without : of[index]]++; });
      ends = ends.map((how, value) => stay[value] >= MANY_END * own[value] ? how : 0);
    }
    if (holds(ends)) { found.push({ place, of, ends }); break; }
  }
  return found;
}

/** These and the cases turned down at their last step (turned-down.ts), 1 each. */
export function withTurnedDown(over: Uint8Array | null, turned: Uint8Array | null | undefined): Uint8Array | null {
  return !turned ? over : !over ? turned : over.map((one, index) => one || turned[index]);
}
