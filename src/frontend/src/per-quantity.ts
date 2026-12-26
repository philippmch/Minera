// Round LM-C202: scrap, defects, returns or energy by how much was made or ordered.
//
// An order of 5,000 parts has more scrap than one of 500, on whichever machine it is made. Compared as they stand, the
// scrap of the machine with the large orders was "higher", and a material that wastes three times as much of a part was
// missed where it goes into small ones. Where a log has the quantity beside it and the number grows with the quantity,
// what is compared (numbers-by-value.ts) is its share: "typically 6.4% of the Quantity, the others 2.1%", or of what has
// a unit of its own, "2.2 kWh per 100 of Quantity". A number that does not grow with the quantity stays as it is.
import { amountKind, amountText, shareNamed } from "./case-amounts";
import { ascending, shareRanks } from "./sorted";
import { middleOf } from "./timing-overview";
import { namedWithUnit, unitOf } from "./unit-words";

/** What a number is told by: `share`: as so many percent of the quantity; else as so much for each `scale` of it. */
export interface PerQuantity { /** The quantity's column. */ of: string; scale: number; share: boolean }
/** A number by a quantity: its shares (times the scale), and the two they are made of. */
export interface ByQuantity { per: PerQuantity; values: Float64Array; parts: Float64Array; quantities: Float64Array }

const spaced = (label: string) => label.replace(/^\w+:/u, "").replace(/(\p{Ll})(\p{Lu})/gu, "$1 $2").replace(/_+/gu, " ");
/** How much was made, ordered or sent. Hours are a quantity to add up, and nothing scrap is a part of. */
const SIZE = /(?:^|[^\p{L}])(?:(?:batch|lot|order|run) (?:size|qty)|produced|output|losgröße|chargengröße|hergestellt)(?!\p{L})/iu, TIME = /(?:^|[^\p{L}])(?:hours|effort|\p{L}*(?:stunden|aufwand))(?!\p{L})/iu;
/** What is no part of the quantity, though neither column names its unit. */
const NOT_OF_IT = /(?:^|[^\p{L}])(?:energy|electricity|emissions?|co2|consumption|consumed|downtime|complaints?|costs?|consommation|consumo|énergie|energía|energie|\p{L}*(?:verbrauch|energie|ausfälle|kosten))(?!\p{L})/iu;
const PIECES = /^(?:pcs|pieces|stk|stück|units)$/iu;

export const saysQuantity = (label: string): boolean => (amountKind(label) === 1 || SIZE.test(spaced(label))) && !TIME.test(spaced(label)) && !shareNamed(label);

/** Round LM-C202: "Damaged pallets" are some of the "Pallets", and "items_returned" of the "items", whatever they are called. */
export function partOf(label: string, whole: string): boolean {
  const wordsOf = (text: string) => spaced(text).replace(/[([].*$/u, "").toLowerCase().split(/[^\p{L}]+/u).filter(Boolean).map((word) => word.replace(/s$/u, ""));
  const own = wordsOf(label), all = wordsOf(whole);
  return all.length > 0 && own.length > all.length && own.length <= all.length + 2 && all.every((word) => own.includes(word));
}

/** The number has to grow with the quantity by this much (of the order of both), and at least about half as fast: of twice as many parts more than 1.4 times the scrap. */
const GROWS = 0.15, AS_FAST = 0.5, FEWEST = 20;
/** Of the cases with the number so many have the quantity, too; and of a share so many are no more than all of it. */
const HAVE_BOTH = 0.9, WITHIN = 0.99;

const unitIn = (label: string) => { const unit = unitOf(label)?.toLowerCase(); return unit === undefined || PIECES.test(unit) ? "" : unit; };

function together(a: Float64Array, b: Float64Array): number {
  let across = 0, own = 0, others = 0;
  for (let at = 0; at < a.length; at++) { across += (a[at] - 0.5) * (b[at] - 0.5); own += (a[at] - 0.5) ** 2; others += (b[at] - 0.5) ** 2; }
  return own > 0 && others > 0 ? across / Math.sqrt(own * others) : 0;
}

/** How fast the number grows with the quantity, from the smaller half of the cases to the larger: 1 for a share that stays, 0 for a number that is the same for all. */
function growth(parts: Float64Array, sizes: Float64Array): number {
  const middle = middleOf(ascending(sizes)), sums = [0, 0, 0, 0, 0, 0], larger = sizes.some((size) => size > middle);
  for (let at = 0; at < parts.length; at++) {
    // Where most orders are of the largest size, those of it are the larger half.
    const side = sizes[at] > middle || !larger && sizes[at] === middle ? 3 : 0;
    sums[side] += parts[at]; sums[side + 1] += sizes[at]; sums[side + 2]++;
  }
  if (!sums[2] || !sums[5] || !sums[3]) return 0;
  return sums[0] ? Math.log(sums[3] / sums[5] / (sums[0] / sums[2])) / Math.log(sums[4] / sums[5] / (sums[1] / sums[2])) : 1;
}

/**
 * A number that is never nothing is left empty where there is none: "items_returned" of the orders of which nothing came
 * back. Without them a small order would always have returned most of it.
 */
function withNothing(parts: Float64Array, sizes: Float64Array): Float64Array {
  let least = Infinity, whole = true, missing = false;
  for (let at = 0; at < parts.length; at++) if (!Number.isNaN(parts[at])) { least = Math.min(least, parts[at]); whole &&= Number.isInteger(parts[at]); } else if (sizes[at] > 0) missing = true;
  return missing && whole && least === 1 ? parts.map((value, at) => Number.isNaN(value) && sizes[at] > 0 ? 0 : value) : parts;
}

/** The number `parts` by the quantity it is a part of or grows with most; null where it grows with none, or most cases have none. */
export function byQuantity(label: string, parts: Float64Array, quantities: readonly { label: string; values: Float64Array }[]): ByQuantity | null {
  const parted = quantities.filter((other) => partOf(label, other.label)), asked = parted.length ? parted : quantities.filter((other) => saysQuantity(other.label));
  if (!asked.length || shareNamed(label)) return null;
  let numbers = 0, most = 0, whole = true;
  for (const value of parts) if (!Number.isNaN(value)) { if (value < 0) return null; numbers++; most = Math.max(most, value); whole &&= Number.isInteger(value); }
  // Yes or no, written as 1 or 0.
  if (numbers < FEWEST || whole && most <= 1) return null;
  let best: { label: string; values: Float64Array; read: Float64Array; grows: number; shares: Float64Array; within: number } | null = null;
  for (const { label: name, values } of asked) {
    const read = parted.length ? withNothing(parts, values) : parts, both: number[] = [];
    for (let at = 0; at < read.length; at++) if (!Number.isNaN(read[at]) && values[at] > 0) both.push(at);
    if (both.length < HAVE_BOTH * numbers || both.length < FEWEST) continue;
    const own = Float64Array.from(both, (at) => read[at]), sizes = Float64Array.from(both, (at) => values[at]), shares = own.map((value, at) => value / sizes[at]);
    const grows = together(shareRanks(own), shareRanks(sizes));
    if (grows < Math.max(GROWS, 3 / Math.sqrt(both.length)) || grows <= (best?.grows ?? 0) || growth(own, sizes) < AS_FAST) continue;
    best = { label: name, values, read, grows, shares, within: shares.reduce((sum, share) => sum + Number(share <= 1), 0) / shares.length };
  }
  if (!best) return null;
  const { label: of, values: sizes, read, shares, within } = best, unit = unitIn(of);
  const share = unitIn(label) === unit && within >= WITHIN && (parted.length > 0 || !NOT_OF_IT.test(spaced(label)) && amountKind(label) !== 2);
  // "0.022 kWh" for one part is told for a hundred or a thousand of them.
  let all = 0;
  for (const own of shares) all += own / shares.length;
  if (!all) return null;
  const scale = share ? 100 : [...unit ? [1] : [], 100, 1000, 10_000].find((times) => all * times >= 1) ?? 100_000;
  return { per: { of, scale, share }, parts: read, quantities: sizes, values: read.map((value, at) => sizes[at] > 0 ? scale * value / sizes[at] : NaN) };
}

/** "6.4%", "0.42%", "31%". */
const percent = (value: number) => `${value >= 10 ? Math.round(value) : Number(value.toPrecision(2))}%`;
/** One figure: "6.4%", or "2.2" to stand before its unit. */
export const perFigure = (label: string, { share }: PerQuantity) => (value: number): string => share ? percent(value) : namedWithUnit(label).say(amountText(value >= 100 ? Math.round(value) : Number(value.toPrecision(2))).replace(/(\.\d*?)0+$/u, "$1").replace(/\.$/u, ""));
/** What stands behind the first of two figures: " of the Quantity", " per 100 of Quantity", " per 100 kg". */
export function perWords({ of, scale, share }: PerQuantity): string {
  const { name } = namedWithUnit(of), unit = unitOf(of);
  if (share) return ` of the ${name}`;
  return ` per ${scale === 1 ? "" : `${scale.toLocaleString("en-US")} `}${unit ?? `of ${name}`}`;
}
/** Its name in a table: "Scrap as a share of the Quantity", "Energy per 100 of Quantity". */
export const perName = (name: string, per: PerQuantity): string => `${name}${per.share ? " as a share" : ""}${perWords(per)}`;
