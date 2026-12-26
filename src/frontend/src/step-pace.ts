// Round LM-C204: how long a step takes by the piece.
//
// Painting a car takes as long as it has parts to paint: "“Lackieren” typically takes 1.2 hours with “1”, its other times 2.8
// hours; 5.5 hours with 8 and 7.2 hours with 9" is one plain figure, "about 42 minutes for each". And whoever is given the
// large orders was slow, while the one who takes half as long again for every part was not told where the parts vary more
// than that. Where a step's own time grows evenly with a column that counts what is done, the step's times are compared as
// they would be at the same count (path-reasons.ts), and the figure is told by itself.
import { amountKind, shareNamed } from "./case-amounts";
import { saysOutcome } from "./case-columns";
import { comesOfWork } from "./numbers-by-value";
import { partOf, saysQuantity } from "./per-quantity";
import { ascending, shareRanks } from "./sorted";
import { middleOf } from "./timing-overview";
import { namedWithUnit, unitOf } from "./unit-words";

/** A step's time by the piece: `each` seconds for one of `of`, and `besides` whatever their number; `usual`: the number most have about. */
export interface Pace { of: string; each: number; besides: number; usual: number }
/** A pace with what it was read from: the count each time had (NaN: none), and the usual one. */
export interface PaceFound extends Pace { sizes: Float64Array }

/** Times needed, groups of them by size, and how many a group needs. */
const FEWEST = 100, GROUPS = 5, IN_GROUP = 10;
/** How closely times and counts must go together, by the order of both; how many times as large the largest group is as the smallest, and how much longer it takes. */
const TOGETHER = 0.3, LARGER = 1.8, LONGER = 1.4;
/** How far each group may lie off the line: a part of its time, and errors of its own middle. */
const OFF = 0.15, ERRORS = 2;
/** Of the times so many must have a count; from this part of the usual time on, what a step takes whatever the count is said with it. */
const KNOWN = 0.9, BESIDES = 0.25;
/** Whole numbers that count nothing to be done. */
const NO_COUNT = /(?:^|[^\p{L}])(?:ages?|alter|years?|jahre?|baujahr|months?|monate?|weeks?|days?|tage?|hours?|minutes?|seconds?|level|stufe|priority|priorität|prio|severity|urgency|impact|grade|class|klasse|tier|stage|rank|attempts?|version|floor|etage|week|day|sequence|position|order|km ?stand|mileage|odometer)(?!\p{L})/iu;

const spaced = (label: string) => label.replace(/^\w+:/u, "").replace(/(\p{Ll})(\p{Lu})/gu, "$1 $2").replace(/_+/gu, " ");

/** Whether a column may say how much there is to do: "Quantity", "Anzahl Teile", "pages", "Weight (kg)"; not money, a share, an age, or what came of the work ("Scrap"). */
export const mayCount = (label: string): boolean => !shareNamed(label) && !saysOutcome(label) && !comesOfWork(label) && (saysQuantity(label) || amountKind(label) === 0 && !NO_COUNT.test(spaced(label)));

/** How closely two numbers go together, by their places in the order of all (0 to 1): 1 where both are in the same order. */
export function together(a: Float64Array, b: Float64Array): number {
  let across = 0, own = 0, others = 0;
  for (let at = 0; at < a.length; at++) { across += (a[at] - 0.5) * (b[at] - 0.5); own += (a[at] - 0.5) ** 2; others += (b[at] - 0.5) ** 2; }
  return own > 0 && others > 0 ? across / Math.sqrt(own * others) : 0;
}

/** The line through the groups' middles, each held to its own time: a group half as long may lie half as far off. */
function lineOf(groups: readonly { size: number; time: number; times: number }[]): { each: number; besides: number } {
  let weights = 0, sizes = 0, times = 0, squares = 0, across = 0;
  for (const { size, time, times: count } of groups) { const weight = count / time ** 2; weights += weight; sizes += weight * size; times += weight * time; squares += weight * size * size; across += weight * size * time; }
  const each = (weights * across - sizes * times) / (weights * squares - sizes * sizes), besides = (times - each * sizes) / weights;
  return besides < 0 ? { each: across / squares, besides: 0 } : { each, besides };
}

/** The pace of a step by one column, and how closely the two go together; null where its times do not grow evenly with the column. */
function paceBy(label: string, seconds: Float64Array, sizes: Float64Array): { found: PaceFound; close: number } | null {
  const both: number[] = [];
  let whole = true;
  for (let at = 0; at < seconds.length; at++) if (sizes[at] > 0) { both.push(at); whole &&= Number.isInteger(sizes[at]); }
  // Round LM-C205: "Volumen (m³)" and "Fläche (m²)" measure something by their unit, whatever they are called.
  if (both.length < FEWEST || both.length < KNOWN * seconds.length || !whole && !saysQuantity(label) && unitOf(label) === undefined) return null;
  const own = Float64Array.from(both, (at) => seconds[at]), counts = Float64Array.from(both, (at) => sizes[at]), close = together(shareRanks(own), shareRanks(counts));
  if (close < TOGETHER) return null;
  const sorted = ascending(counts), cuts = [...new Set(Array.from({ length: GROUPS - 1 }, (_, at) => sorted[Math.floor((at + 1) * sorted.length / GROUPS)]))].filter((cut) => cut > sorted[0]);
  const parts = Array.from({ length: cuts.length + 1 }, () => ({ sizes: [] as number[], times: [] as number[] }));
  for (let at = 0; at < own.length; at++) { let place = 0; while (place < cuts.length && counts[at] >= cuts[place]) place++; parts[place].sizes.push(counts[at]); parts[place].times.push(own[at]); }
  if (parts.length < 3 || parts.some(({ times }) => times.length < IN_GROUP)) return null;
  const groups = parts.map((part) => { const times = ascending(part.times), at = (share: number) => times[Math.floor(share * (times.length - 1))]; return { size: middleOf(ascending(part.sizes)), time: middleOf(times), times: times.length, error: 1.2533 * (at(0.75) - at(0.25)) / 1.349 / Math.sqrt(times.length) }; });
  const first = groups[0], last = groups[groups.length - 1];
  if (first.time <= 0 || last.size < LARGER * first.size) return null;
  const { each, besides } = lineOf(groups), at = (size: number) => besides + each * size;
  if (!(each > 0) || at(last.size) < LONGER * at(first.size) || groups.some(({ size, time, error }) => Math.abs(time - at(size)) > OFF * at(size) + ERRORS * error)) return null;
  return { found: { of: label, each, besides, sizes, usual: sorted[(sorted.length - 1) >> 1] }, close };
}

/** The column a step's times grow evenly with, the one they go together with most closely; null where there is none. "Damaged pallets" say no more than the pallets do. */
export function paceOf(seconds: Float64Array, columns: readonly { label: string; sizes: Float64Array }[]): PaceFound | null {
  let best: { found: PaceFound; close: number } | null = null;
  for (const { label, sizes } of columns) {
    if (columns.some((other) => partOf(label, other.label))) continue;
    const own = paceBy(label, seconds, sizes);
    if (own && own.close > (best?.close ?? 0)) best = own;
  }
  return best && best.found;
}

/** The times as they would be with the usual count; those without a count stay as they are. */
export function atUsual(seconds: Float64Array, { sizes, usual, each, besides }: PaceFound): Float64Array {
  const typical = besides + each * usual;
  return seconds.map((value, at) => sizes[at] > 0 ? value * typical / (besides + each * sizes[at]) : value);
}

/** A name for how many there are, and not for what they are: "8 seconds for each piece of the Quantity", but "for each of the pallets". */
const HOW_MANY = /(?:quantity|qty|size|volume|count|menge|anzahl|stückzahl|größe|groesse|cantidad|quantité|quantità|quantidade|aantal)$/iu;
/** A minute or more is told for each of them, less for every ten, hundred or thousand, as many as there usually are. */
export const scaleOf = ({ each, usual }: Pick<Pace, "each" | "usual">) => each >= 60 ? 1 : [10_000, 1000, 100, 10].find((times) => times <= 0.7 * usual) ?? 1;
/** What a column counts: "Teile" of "Anzahl Teile", "pages" of "Nombre de pages", "words" of "Word count"; for a name that says no more than how many, "pieces of the Quantity". */
function countedWords(name: string, one: boolean): string {
  const things = /^(?:anzahl(?: der)?|(?:number|no\.?|nr\.?|count|qty\.?|quantity) of|#(?: of)?|nombre (?:de |d['’])|nb\.? (?:de |d['’])?|n[uú]mero de|n\.? ?[ºo°]\.? de|cantidad de|numero di|n\.? ?° di|quantità di|n[uú]mero d[eo]s?|quantidade de|qtde?\.?(?: de)?|cant\.?(?: de)?|aantal|antall?|liczba|ilość|počet|кол-во|количество|число) ?(\p{L}.*)$/iu.exec(name)?.[1] ?? /^(?:num|nbr|n)[ _](\p{L}.*s)$/iu.exec(name)?.[1];
  if (things) return `${one ? "of the " : ""}${things}`;
  const counted = /^(\p{L}+) counts?$/iu.exec(name)?.[1].toLowerCase();
  return counted ? `${one ? "of the " : ""}${counted}${counted.endsWith("s") ? "" : "s"}` : `${HOW_MANY.test(name) ? one ? "piece " : "pieces " : ""}of the ${name}`;
}

/** "42 minutes for each of the Anzahl Teile", "12 minutes for every 100 of the Quantity", "3 minutes for every 10 kg", with "and 20 minutes besides" where that is much; `short`: without what they are. */
export function paceWords({ of, each, besides, usual }: Pace, duration: (seconds: number) => string, short = false): string {
  const scale = scaleOf({ each, usual }), unit = unitOf(of), many = scale === 1 ? "" : scale.toLocaleString("en-US");
  const what = unit ? `every ${many ? `${many} ` : ""}${unit}` : short ? scale === 1 ? "each" : `every ${many}` : `${scale === 1 ? "each" : `every ${many}`} ${countedWords(namedWithUnit(of).name, scale === 1)}`;
  return `${duration(each * scale)} for ${what}${besides >= BESIDES * (besides + each) && besides >= 60 && besides >= 2 * each ? ` and ${duration(besides)} besides` : ""}`;
}
/** Round LM-C207: a name that says what is counted and not that it is a number: "Lines", "pallets". */
const THINGS = /^(?!(?:number|num|nbr|n|no|nr|count|qty|quantity|nombre|nb|cantidad|numero|número|quantidade) )[\p{L}][\p{L} _-]*(?<![sui])s$/iu;
/** ", at the same Anzahl Teile (3)", "at the same number of pallets (9)": what the two times compared have in common. */
export function sameWords({ of, usual }: { of: string; usual: number }): string {
  const { name, say } = namedWithUnit(of);
  return `, at the same ${THINGS.test(name) && !unitOf(of) && !HOW_MANY.test(name) ? "number of " : ""}${name} (${say(usual.toLocaleString("en-US", { maximumFractionDigits: 1 }))})`;
}
