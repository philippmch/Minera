// Round LM-C125: the time after which hardly any case still comes to an end.
//
// Of a machine builder's quotes 56% are ordered, but of those not answered within three weeks 3%: whoever chases them
// longer does so for nothing. The app told how long cases wait and how they end, never that waiting on is no use. Each
// step cases come to is looked at: of those for which it was still open (decided-cases.ts) so many days later how they
// end, how many came to each end after all.
import type { SpanMeasure } from "./attribute-breakdown";
import { sharesApart, type ComparisonText } from "./compare";
import type { FlatCases } from "./flat-cases";
import { roundTimes, type RoundTime } from "./late-outcomes";
import { FEWEST } from "./log-parts";
import { shareText } from "./share-words";
import { inChunks, type Slices } from "./slices";
import { cameToNothing } from "./verdict-words";

/** Of the cases that came to `step` and were still open more than `cut` after it, how many end with `end`, and of those settled sooner. */
export interface OpenTooLong { step: number; end: number; cut: RoundTime; open: { cases: number; held: number }; sooner: { cases: number; held: number }; }

/** Steps looked at at most. */
const LOOKED = 30;
/** The end is the commonest of the cases that come to the step: that those settled early all end one way ("Rejected" at once) says nothing. This common among the cases that come to a step, and this rare among those still open: by itself, and beside how common it was. */
const COMMON = 0.2, RARE = 0.1, RARER = 0.2;
/** Where more of the cases that end otherwise than this go through the end too, it is a step on the way: "Delivered", with a review or a return to come. */
const PASSING = 0.1;
/** The share of the cases still open then, at least. */
const LEFT_OPEN = 0.05;
/** Round LM-C173: where (nearly) all of those settled sooner end so and (nearly) none of those left, the time is the end by another name: a trial that ends after two weeks. */
const ALL_SOONER = 0.98, NONE_LATER = 0.02;
/**
 * Round LM-C302: nor where nearly all of them do and most of those left are settled before as long again: that a pallet is turned down takes
 * three hours, that it is handed over one, and nobody is waiting for either. A quote is open for weeks after the last ones that were accepted.
 */
const MOST_SOONER = 0.95, FEW_LATER = 0.05, HALF_LEFT = 0.5;
/**
 * Round LM-C341: and where nearly all of those settled sooner end so, those left must come to nothing for it to be of no use: "Of the cases still undecided
 * more than 1 hour after “Disposition Decision” only 3% end with “ED Discharge”" was said of patients who wait for a bed, and are "Admitted".
 */
const waitsForAnother = (own: readonly number[], end: number, asked: readonly (number | null)[], names: readonly string[]): boolean => {
  const other = own.reduce((most, cases, way) => way !== end && (most < 0 || cases > own[most]) ? way : most, -1), step = asked[other];
  return typeof step === "number" && !cameToNothing(names[step]);
};
/** Steps this near to the clearest are about as clear. */
const ABOUT = 0.85;

/** `of`: how each case ends, -1 for one that still runs or started too recently to tell; `asked`: the step each end is, null for none. */
export function* openTooLongSlices({ names, offsets, steps, ends, ids }: FlatCases, of: ArrayLike<number>, asked: readonly (number | null)[], decided: Float64Array, measure: SpanMeasure, dayHours: number | null, errors: number): Slices<OpenTooLong | null> {
  const size = ids.length, count = names.length, width = asked.length, through = new Int32Array(count), seen = new Int32Array(count).fill(-1);
  yield* inChunks(size, (from, to) => { for (let index = from; index < to; index++) if (of[index] >= 0) for (let at = offsets[index]; at < offsets[index + 1]; at++) if (seen[steps[at]] !== index && ends[at] < decided[index]) { seen[steps[at]] = index; through[steps[at]]++; } });
  const looked = names.map((_, step) => step).filter((step) => through[step] >= 2 * FEWEST).sort((a, b) => through[b] - through[a]).slice(0, LOOKED), times = roundTimes(dayHours);
  if (!looked.length) return null;
  const place = new Int32Array(count).fill(-1), bands = times.length + 1, held = looked.map(() => new Float64Array(bands * width));
  looked.forEach((step, at) => { place[step] = at; }); seen.fill(-1);
  yield* inChunks(size, (from, to) => { for (let index = from; index < to; index++) {
    if (of[index] < 0) continue;
    for (let at = offsets[index]; at < offsets[index + 1]; at++) {
      const step = steps[at];
      if (place[step] < 0 || seen[step] === index || !(ends[at] < decided[index])) continue;
      seen[step] = index;
      const waited = measure(ends[at], decided[index]);
      let band = 0;
      while (band < times.length && waited > times[band].seconds) band++;
      held[place[step]][band * width + of[index]]++;
    }
  } });
  // Ends that cases with another end go through as well.
  const otherwise = asked.map(() => 0), met = asked.map(() => 0);
  yield* inChunks(size, (from, to) => { for (let index = from; index < to; index++) if (of[index] >= 0) for (let end = 0; end < width; end++) {
    if (of[index] === end || asked[end] === null) continue;
    otherwise[end]++;
    for (let at = offsets[index]; at < offsets[index + 1]; at++) if (steps[at] === asked[end]) { met[end]++; break; }
  } });
  const passing = met.map((cases, end) => cases > PASSING * otherwise[end]);
  // The step it is clearest after (of those about as clear, the one with the least time to wait), and of the times after it the first: from then on it is no use.
  const found: (OpenTooLong & { weight: number })[] = [];
  for (const [at, step] of looked.entries()) for (let end = 0; end < width; end++) {
    // Round LM-C303: "Of the cases still undecided more than 10 days after “Import Failed” none ends with “Import Failed”": they had been there already.
    if (asked[end] === null || asked[end] === step || passing[end]) continue;
    const cases = new Float64Array(bands), ours = new Float64Array(bands);
    for (let band = bands - 1; band >= 0; band--) {
      for (let way = 0; way < width; way++) cases[band] += held[at][band * width + way];
      ours[band] = held[at][band * width + end];
      if (band < bands - 1) { cases[band] += cases[band + 1]; ours[band] += ours[band + 1]; }
    }
    // From band + 1 on: open for longer than times[band].
    if (ours[0] < COMMON * cases[0] || Array.from({ length: width }, (_, way) => held[at].reduce((sum, own, cell) => cell % width === way ? sum + own : sum, 0)).some((other) => other > ours[0])) continue;
    let first: OpenTooLong | null = null, clearest = 0;
    for (let band = 0; band < times.length; band++) {
      const open = { cases: cases[band + 1], held: ours[band + 1] }, sooner = { cases: cases[0] - open.cases, held: ours[0] - open.held };
      if (open.cases < Math.max(FEWEST, LEFT_OPEN * cases[0]) || sooner.cases < FEWEST) continue;
      const share = open.held / open.cases;
      if (share <= NONE_LATER && sooner.held >= ALL_SOONER * sooner.cases) { first = null; break; }
      if (share > RARE || share > RARER * ours[0] / cases[0] || !sharesApart(open.held, open.cases, sooner.held, sooner.cases, errors)) continue;
      if (!first && share <= FEW_LATER && sooner.held >= MOST_SOONER * sooner.cases) {
        const twice = times.findIndex(({ seconds }) => seconds >= 2 * times[band].seconds);
        if (twice >= 0 && cases[twice + 1] < HALF_LEFT * open.cases) break;
        if (waitsForAnother(Array.from({ length: width }, (_, way) => { let left = 0; for (let later = band + 1; later < bands; later++) left += held[at][later * width + way]; return left; }), end, asked, names)) break;
      }
      first ??= { step, end, cut: times[band], open, sooner };
      clearest = Math.max(clearest, Math.abs(Math.asin(Math.sqrt(share)) - Math.asin(Math.sqrt(sooner.held / sooner.cases))) * Math.sqrt(open.cases * sooner.cases / cases[0]));
    }
    if (first) found.push({ ...first, weight: clearest });
  }
  const most = Math.max(...found.map(({ weight }) => weight)), [best] = found.filter(({ weight }) => weight >= ABOUT * most).sort((a, b) => a.cut.seconds - b.cut.seconds || b.weight - a.weight);
  if (!best) return null;
  const { weight: _, ...told } = best;
  return told;
}

/** "Of the cases still undecided more than 21 days after “Quote sent” only 3% end with “Order confirmed”, 71% of those decided sooner." */
export const openTooLongSentence = ({ step, cut, open, sooner }: OpenTooLong, end: string, names: readonly string[]): ComparisonText[] =>
  [`Of the cases still undecided `, { b: `more than ${cut.words} after “${names[step]}”` }, ...open.held ? [" only ", { b: shareText(open.held, open.cases) }, " end"] : [" ", { b: "none" }, " ends"], ` with “${end}”, ${shareText(sooner.held, sooner.cases)} of those decided sooner.`];
