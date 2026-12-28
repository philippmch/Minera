// Round LM-C262: steps that a case goes round in: the stops of a delivery round, the cycles of a machine.
//
// One driver finds nobody at home at 31% of the stops, the others at 9%, and what was told of them is that "Tour closed"
// comes next less often after their return to the depot. What comes right after a step was counted at the first time a case comes
// to it: a second repair hangs on how the first went. A round's eleventh stop hangs on nothing but the stop, and its first says
// little of a day's work. So where cases do a step so many times, each time counts, here and in week-times.ts.
//
// The stops of one round are not as many cases, though: they share the van, the weather and the quarter. How far apart two
// shares are is measured by how much the rounds differ from each other, not by the number of stops.
import type { FlatCases } from "./flat-cases";
import { inChunks, type Slices } from "./slices";

/** The times those that come to a step do it on average, and the cases of them needed. */
const TIMES = 3, FEWEST = 30;

/** For each step, whether each time a case does it is looked at by itself. */
export function* everyTimeSlices({ names, offsets, steps }: Pick<FlatCases, "names" | "offsets" | "steps">): Slices<Uint8Array> {
  const cases = new Int32Array(names.length), times = new Float64Array(names.length), seen = new Int32Array(names.length);
  yield* inChunks(offsets.length - 1, (from, to) => { for (let index = from; index < to; index++) for (let at = offsets[index]; at < offsets[index + 1]; at++) {
    const step = steps[at];
    times[step]++;
    if (seen[step] !== index + 1) { seen[step] = index + 1; cases[step]++; }
  } });
  return Uint8Array.from(cases, (count, step) => Number(count >= FEWEST && times[step] >= TIMES * count));
}

/** The part of the times `then` comes right after a step from which on the case is back at that step later on: it belongs to the round, and does not end it. */
const BACK = 0.5;
/**
 * For those steps, whether each other one right after it belongs to the round (`step * steps + then`). That the drive home comes
 * next in the afternoon, or after whoever has the short rounds, says how long the rounds are.
 */
export function* withinRoundSlices({ names, offsets, steps }: Pick<FlatCases, "names" | "offsets" | "steps">, every: Uint8Array): Slices<Uint8Array> {
  const width = names.length, went = new Int32Array(width * width), back = new Int32Array(width * width), later = new Int32Array(width);
  if (every.includes(1)) yield* inChunks(offsets.length - 1, (from, to) => { for (let index = from; index < to; index++) for (let at = offsets[index + 1] - 1; at >= offsets[index]; at--) {
    const step = steps[at];
    if (!every[step]) continue;
    if (at + 1 < offsets[index + 1]) { const way = step * width + steps[at + 1]; went[way]++; if (later[step] === index + 1) back[way]++; }
    later[step] = index + 1;
  } });
  return Uint8Array.from(went, (count, way) => Number(count > 0 && back[way] >= BACK * count));
}

/** Times counted on two sides, case by case: `add` for each time, those of one case one after another. */
export class TimesByCase {
  private readonly all = [0, 0];
  private readonly held = [0, 0];
  // Sums over the cases of their times squared, of those held squared, and of the one by the other.
  private readonly squares = [0, 0];
  private readonly heldSquares = [0, 0];
  private readonly both = [0, 0];
  private readonly own = [0, 0];
  private readonly ownHeld = [0, 0];
  private index = -1;

  add(index: number, side: 0 | 1, does: boolean): void {
    if (index !== this.index) { this.close(); this.index = index; }
    this.own[side]++;
    if (does) this.ownHeld[side]++;
  }
  private close(): void {
    for (const side of [0, 1]) {
      const times = this.own[side], held = this.ownHeld[side];
      if (!times) continue;
      this.all[side] += times; this.held[side] += held;
      this.squares[side] += times * times; this.heldSquares[side] += held * held; this.both[side] += times * held;
      this.own[side] = this.ownHeld[side] = 0;
    }
  }
  /** How many standard errors the two sides' shares lie apart, by how much the cases of each differ among themselves. */
  errors(): number {
    this.close();
    let spread = 0;
    const share = [0, 1].map((side) => this.held[side] / this.all[side]);
    for (const side of [0, 1]) {
      const off = this.heldSquares[side] - 2 * share[side] * this.both[side] + share[side] ** 2 * this.squares[side], [there, ...rest] = [this.all[side], this.held[side]];
      // Where none, or every one, does it the cases do not differ at all: then as much as chance alone has it with one more or less.
      const least = rest[0] === 0 || rest[0] === there ? 1 : 0;
      spread += Math.max(off, least) / there ** 2;
    }
    return Math.abs(share[0] - share[1]) / Math.sqrt(spread);
  }
}
