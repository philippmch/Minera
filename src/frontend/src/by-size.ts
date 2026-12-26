// Round LM-C203: a delivery of 30 boxes sets off the temperature alarm more often than one of 5.
//
// That is no news of the large ones: each box is as likely to get warm as any other. "49% of the cases with carrier “Polar” and
// boxes of 18 or more go through “Temperature alarm”" stood first in such a log, and "24% with destination “Hospital”, 7% of
// the others", whose deliveries are only larger; that one carrier's boxes get warm three times as often came fourth. What is
// asked here is whether the share of the cases that come to a step grows with a number as it does where every single piece
// has the same chance of it, and how many of the cases with a value would come to the step by their size alone.
import { amountKind } from "./case-amounts";
import { saysQuantity } from "./per-quantity";
import { ascending } from "./sorted";

/** Groups of cases by size, the cases and those that come to the step needed, how many times as large the largest must be as the smallest, and how often they must come to it beside those. */
const GROUPS = 5, FEWEST = 100, HOLDERS = 20, LARGER = 1.8, MORE = 1.4;
/** How far off (squared errors a group, and the part of its share that is let pass) the groups may lie. */
const OFF = 3, LET_PASS = 0.12;
/** Cases read for one rate. */
const READ = 40_000;

/** Whether a column counts pieces: "Quantity", "boxes", "Anzahl Teile"; not an amount of money, a score or a year. */
export function countsPieces(label: string, numbers: Float64Array): boolean {
  if (saysQuantity(label)) return true;
  if (amountKind(label) !== 0) return false;
  let known = 0;
  for (const value of numbers) { if (Number.isNaN(value)) continue; if (!Number.isInteger(value) || value < 1 || value > 1e6) return false; known++; }
  return known > 0;
}

/** The chance that a case of this size comes to the step, where each piece has the chance `rate` (as a rate: 1 - e^-rate). */
export const shareOfSize = (rate: number, size: number): number => 1 - Math.exp(-rate * size);

/**
 * The rate of each piece, where the cases asked for come to the step the more often the larger they are and as often as
 * that rate has it at every size; null where they do not, or too few cases say so.
 */
export function rateOfPieces(numbers: Float64Array, does: ArrayLike<number>, asked: (index: number) => boolean): number | null {
  const own: number[] = [];
  let through = 0;
  for (let index = 0; index < numbers.length; index++) if (numbers[index] > 0 && asked(index)) own.push(index);
  const every = Math.max(1, Math.ceil(own.length / READ)), read = every === 1 ? own : own.filter((_, at) => at % every === 0);
  for (const index of read) through += does[index];
  if (read.length < FEWEST || through < HOLDERS || read.length - through < HOLDERS) return null;
  const sizes = Float64Array.from(read, (index) => numbers[index]), sorted = ascending(sizes), cuts = [...new Set(Array.from({ length: GROUPS - 1 }, (_, at) => sorted[Math.floor((at + 1) * sorted.length / GROUPS)]))].filter((cut) => cut > sorted[0]);
  if (cuts.length < 2) return null;
  const groups = Array.from({ length: cuts.length + 1 }, () => ({ cases: 0, held: 0, size: 0, expected: 0 })), placeOf = (size: number) => { let at = 0; while (at < cuts.length && size >= cuts[at]) at++; return at; };
  read.forEach((index, at) => { const group = groups[placeOf(sizes[at])]; group.cases++; group.held += does[index]; group.size += sizes[at]; });
  const least = groups[0], most = groups[groups.length - 1];
  if (most.size / most.cases < LARGER * least.size / least.cases || most.held / most.cases < MORE * least.held / least.cases) return null;
  const often = new Map<number, number>();
  for (const size of sizes) often.set(size, (often.get(size) ?? 0) + 1);
  const all = (rate: number) => { let sum = 0; for (const [size, cases] of often) sum += cases * shareOfSize(rate, size); return sum; };
  let low = 0, high = 1 / sorted[0];
  while (all(high) < through) high *= 2;
  for (let turn = 0; turn < 40; turn++) { const middle = (low + high) / 2; if (all(middle) < through) low = middle; else high = middle; }
  const rate = (low + high) / 2;
  for (const [size, cases] of often) groups[placeOf(size)].expected += cases * shareOfSize(rate, size);
  const off = groups.reduce((sum, { cases, held, expected }) => { const share = Math.min(0.999, expected / cases); return sum + (held / cases - share) ** 2 / (share * (1 - share) / cases + (LET_PASS * share) ** 2); }, 0);
  return off <= OFF * groups.length ? rate : null;
}

/** How many of the cases asked for would come to the step by their size alone, at that rate (and the square of the error of that); and how many of them have a size. */
export function bySizeAlone(rate: number, numbers: Float64Array, asked: (index: number) => boolean): { cases: number; expected: number; spread: number } {
  let cases = 0, expected = 0, spread = 0;
  for (let index = 0; index < numbers.length; index++) if (numbers[index] > 0 && asked(index)) { const share = shareOfSize(rate, numbers[index]); cases++; expected += share; spread += share * (1 - share); }
  return { cases, expected, spread };
}

/** So many times as many may come to it, or so many errors more. */
const BY_SIZE = 1.2, ERRORS = 2.5;
/**
 * Whether these cases come to a step no more often than their size has it, by what all that are asked for do at every size.
 * `less`: it is a step they come to the less often the larger they are: counted are those that do not.
 */
export function onlyLarger(numbers: Float64Array, does: Uint8Array, asked: (index: number) => boolean, these: (index: number) => boolean, less: boolean): boolean {
  const counted = less ? does.map((one) => 1 - one) : does, rate = rateOfPieces(numbers, counted, asked);
  if (rate === null) return false;
  const { expected, spread } = bySizeAlone(rate, numbers, (index) => asked(index) && these(index));
  let held = 0;
  for (let index = 0; index < numbers.length; index++) if (numbers[index] > 0 && asked(index) && these(index)) held += counted[index];
  return held <= Math.max(BY_SIZE * expected, expected + ERRORS * Math.sqrt(spread));
}
