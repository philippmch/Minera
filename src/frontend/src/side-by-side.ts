// Round SY: two steps of which now one, now the other comes first.
//
// The fire officer and the structural engineer each look at a building's drawings in their own time. Where the engineer's answer happened to come next after the officer's, the hours between were
// told as a wait: "From “Fire safety approved” to “Structure checked” it typically takes 18 working hours where “Fire safety approved” is from Tuesday to Thursday, 9.6 working hours on other days".
// And what hardly a case does ("from “Structure checked” to “Permit sent”", 103 of 31,000) was told beside what they all do. Nobody waits for the one or the other.
import type { FlatCases } from "./flat-cases";
import { inChunks, type Slices } from "./slices";

/** The part of the cases with both in which each of the two comes first, at least; and the part of those in which the one comes before the other that go straight on from it to that, at least. */
const EACH_FIRST = 0.1, STRAIGHT_ON = 0.1;

export interface StepsInTurn { from: number; to: number; }
type Order = Pick<FlatCases, "offsets" | "steps" | "names">;

/** Whether the two of each of `asked` go on side by side (`beside`), and whether hardly a case goes from the one to the other next (`hardly`). */
export function* stepsInTurn({ offsets, steps, names }: Order, asked: readonly StepsInTurn[]): Slices<{ beside: (from: number, to: number) => boolean; hardly: (from: number, to: number) => boolean }> {
  const width = names.length, pairs = [...new Map(asked.map(({ from, to }) => [from * width + to, { from, to }])).values()], key = new Map(pairs.map(({ from, to }, at) => [from * width + to, at]));
  const first = new Int32Array(width), seen = new Int32Array(width).fill(-1), inOrder = new Int32Array(pairs.length), other = new Int32Array(pairs.length), next = new Int32Array(pairs.length), noted = new Int32Array(pairs.length).fill(-1);
  const follows = new Int32Array(width * width).fill(-1);
  for (const [at, place] of key) follows[at] = place;
  if (pairs.length) yield* inChunks(offsets.length - 1, (low, high) => { for (let index = low; index < high; index++) {
    for (let at = offsets[index]; at < offsets[index + 1]; at++) {
      const step = steps[at];
      if (seen[step] !== index) { seen[step] = index; first[step] = at; }
      const pair = at > offsets[index] ? follows[steps[at - 1] * width + step] : -1;
      if (pair >= 0 && noted[pair] !== index) { noted[pair] = index; next[pair]++; }
    }
    for (let at = 0; at < pairs.length; at++) { const { from, to } = pairs[at]; if (from !== to && seen[from] === index && seen[to] === index) (first[from] < first[to] ? inOrder : other)[at]++; }
  } });
  const ask = (rule: (at: number) => boolean) => (from: number, to: number) => { const at = key.get(from * width + to); return at !== undefined && rule(at); };
  return {
    beside: ask((at) => Math.min(inOrder[at], other[at]) >= EACH_FIRST * Math.max(1, inOrder[at] + other[at])),
    hardly: ask((at) => next[at] < STRAIGHT_ON * inOrder[at]),
  };
}
