// Round LM-C220: steps a case does several times because it has several parts, not because it goes round.
//
// A laboratory's order has one to four tests, each analysed, resulted and verified on its own. One of three analyzers takes
// two and a half times as long, so its results come last: "“Result available” is done again later less often after Cobas-2
// (32% of the times) than after the others (67%)" and "Cases with Resource “Cobas-2” on “Result available” do “Analysis
// started” less often: 1.6 times" were told as news of its work, though the tests had all been ordered before any result
// was there. A second repair after a first that failed comes of the first; the second of four tests does not.
//
// The two are told apart by a second step that comes as often: going round, the two take turns (repaired, tested, repaired,
// tested), while the parts of a case are begun before the first of them is done (started, started, result, result), and each
// has both. A clerk who does one thing three times running and then another twice goes from part to part of nothing.
import type { FlatCases } from "./flat-cases";
import { inChunks, type Slices } from "./slices";

/** Of the cases that do a step again: the share that do the other as often, as each part has both, and the share where it is ahead of the other by two; the fewest such cases; and steps looked at, as each is held against each. */
const AS_OFTEN = 0.8, AHEAD = 0.5, FEWEST = 20, MOST_STEPS = 200;

/** For each step, whether cases that do it again mostly do so for one part after the other (1), and not because the first time led to a second. */
export function* itemStepSlices({ names, offsets, steps }: Pick<FlatCases, "names" | "offsets" | "steps">): Slices<Uint8Array> {
  const width = names.length, items = new Uint8Array(width);
  if (width > MOST_STEPS) return items;
  // Of two steps: the cases that do the first again and the second as often, and those of them where one of the two gets two ahead of the other.
  const again = new Int32Array(width), alike = new Int32Array(width * width), ahead = new Int32Array(width * width);
  const count = new Int32Array(width), of = new Int32Array(width);
  yield* inChunks(offsets.length - 1, (from, to) => { for (let index = from; index < to; index++) {
    const stamp = index + 1, own: number[] = [];
    for (let at = offsets[index]; at < offsets[index + 1]; at++) { const step = steps[at]; if (of[step] !== stamp) { of[step] = stamp; count[step] = 0; own.push(step); } count[step]++; }
    const twice = own.filter((step) => count[step] > 1);
    for (const step of twice) again[step]++;
    if (twice.length < 2) continue;
    const times = new Map(twice.map((step) => [step, count[step]])), before = new Set<number>();
    for (const step of twice) count[step] = 0;
    for (let at = offsets[index]; at < offsets[index + 1]; at++) {
      const step = steps[at];
      if (!times.has(step)) continue;
      count[step]++;
      for (const other of twice) if (count[step] - count[other] >= 2) { before.add(step * width + other); before.add(other * width + step); }
    }
    for (const step of twice) for (const other of twice) if (step !== other && times.get(step) === times.get(other)) { alike[step * width + other]++; if (before.has(step * width + other)) ahead[step * width + other]++; }
  } });
  for (let step = 0; step < width; step++) for (let other = 0; other < width && !items[step]; other++) if (again[step] >= FEWEST && alike[step * width + other] >= AS_OFTEN * again[step] && ahead[step * width + other] >= AHEAD * again[step]) items[step] = 1;
  return items;
}
