// Round LM-C78: values that stand out only because another column's value does.
//
// The columns of a log go together: escalated tickets sit with "Applications", whose two agents each came out as
// people cases wait long for; large orders have more scrap, so "Scrap Qty 0" was named beside "Order Qty 500". Of two
// such findings the one that brings the other about is told: a value is left out when, among cases alike in the other
// column (one group, one quantity), little of its difference is left, while the other's stays among cases alike in it.

import type { Slices } from "./slices";

/** Each value's place in order; equal values share the middle of theirs. */
export function ranks(values: ArrayLike<number>): Float64Array {
  const order = Uint32Array.from({ length: values.length }, (_, index) => index).sort((a, b) => values[a] - values[b]), out = new Float64Array(values.length);
  for (let from = 0, to = 0; from < order.length; from = to) {
    while (to < order.length && values[order[to]] === values[order[from]]) to++;
    for (let at = from; at < to; at++) out[order[at]] = (from + to - 1) / 2;
  }
  return out;
}

/** One value that stands out, beside the others of the same times. */
export interface Standing {
  /** The column it is a value of, and which of the column's values each time has (-1: none). */
  column: string;
  values: Int32Array;
  value: number;
}

/** The part of a difference that must be left among cases alike in the other column. */
const OWN_SHARE = 0.4;
/** Cases alike but for the value (weighed by the smaller side) before anything is told from them. */
const FEWEST_ALIKE = 5;
/** Times read at most: a share of the difference needs no more. */
export const STANDING_TIMES = 20_000;

/** How far the times with the value lie from the others, in places; and how far among times alike in `alike` (null: too few to tell). */
function difference(places: Float64Array, { values, value }: Standing, alike: Standing): { all: number; within: number | null } {
  // Per group of the other column (0: none): how many times hold the value and how many do not, and their places.
  let groups = 1;
  for (let index = 0; index < values.length; index++) if (alike.values[index] + 2 > groups) groups = alike.values[index] + 2;
  const held = new Float64Array(groups), rest = new Float64Array(groups), heldPlaces = new Float64Array(groups), restPlaces = new Float64Array(groups);
  for (let index = 0; index < values.length; index++) {
    if (values[index] < 0) continue;
    const group = alike.values[index] + 1;
    if (values[index] === value) { held[group]++; heldPlaces[group] += places[index]; } else { rest[group]++; restPlaces[group] += places[index]; }
  }
  const sum = (list: Float64Array) => list.reduce((total, one) => total + one, 0);
  let weights = 0, gaps = 0;
  for (let group = 0; group < groups; group++) {
    if (!held[group] || !rest[group]) continue;
    const weight = held[group] * rest[group] / (held[group] + rest[group]);
    weights += weight; gaps += weight * (heldPlaces[group] / held[group] - restPlaces[group] / rest[group]);
  }
  return { all: sum(heldPlaces) / sum(held) - sum(restPlaces) / sum(rest), within: weights >= FEWEST_ALIKE ? gaps / weights : null };
}

/** Those of `items` (all about the same times, each `standing` as given) that only stand in for another column's value. */
export function* standIns<T>(items: readonly T[], times: ArrayLike<number>, standing: (item: T) => Standing | null): Slices<Set<T>> {
  const out = new Set<T>(), known = items.flatMap((item) => { const own = standing(item); return own ? [{ item, own }] : []; });
  if (new Set(known.map(({ own }) => own.column)).size < 2) return out;
  const places = ranks(times);
  for (const { item, own } of known) for (const { own: other } of known) {
    if (own.column === other.column || out.has(item)) continue;
    yield;
    const mine = difference(places, own, other);
    if (mine.within === null || !(mine.within / mine.all < OWN_SHARE)) continue;
    const theirs = difference(places, other, own);
    // Two that each explain the other are one finding: the wider one is told.
    if (theirs.within !== null && theirs.within / theirs.all < OWN_SHARE && Math.abs(theirs.all) <= Math.abs(mine.all)) continue;
    out.add(item);
  }
  return out;
}
