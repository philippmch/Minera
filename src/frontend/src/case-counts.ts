// Round LM-C205: how much there is to do for a case, as a reason for what takes long.
//
// A radiologist who is given the large scans was told to be slow on Resources, while "In short" of the same log named the
// colleague who takes half as long again for every image. Compare said of a department's requests "9.4 hours more between
// “Security review” and “Access granted”" and, two lines on, that they have three times the systems, and not that the one
// is the other. And of translations it was said that those with a fee of 400 or more take longer: the fee goes with the
// words, and it is the words that take the time. What counts the work of a case is read here once for the three of them.
import { caseValues, rowsOfCases, type AttributeBreakdown, type AttributeValueRow } from "./attribute-breakdown";
import { amountKind, type CaseAmounts } from "./case-amounts";
import { personNamed, subjectNamed } from "./csv-column-guess";
import { numbersOf as listOf } from "./number-list";
import { ascending, shareRanks } from "./sorted";
import { mayCount, together } from "./step-pace";
import type { Trace } from "./types";

/** Columns whose numbers say which one it was, not how much. */
export const NUMBERS_NAME = /(?:^|[^\p{L}])(?:no|nr|id|code|number|nummer|key|machine|maschine|station|desk|bench|line|linie|room|raum|zimmer|bay|dock|gate|lane|team|group|gruppe|unit|ward|shift|schicht|plant|werk|store|filiale|zip|plz|postcode|postleitzahl|zone|region|version|batch|charge|lot|resource|clerk|agent|operator)\s*$/iu;
/** Whether a column says how much there is to do: "Sheets", "Volumen (m³)", "Rooms affected". */
export const countsWork = (label: string): boolean => mayCount(label) && !NUMBERS_NAME.test(label.replace(/^\w+:/u, "")) && !personNamed(label) && !subjectNamed(label);

/** How much there is to do for each case (NaN: not said), by each column that says so. */
export interface CaseCount { id: string; label: string; sizes: Float64Array }
export const countsOfCases = (amounts: Pick<CaseAmounts, "columns"> | null | undefined): CaseCount[] =>
  (amounts?.columns ?? []).flatMap(({ id, label, last, added, against, sides, running }) => against || sides || running || added || !countsWork(label) ? [] : [{ id, label, sizes: last }]);

/** Up to so many different numbers are held apart each; more are put into so many groups of as many cases. */
const EACH = 40, GROUPS = 25;
/** Which cases have as much to do as each other: a number for each size, -1 where it is not said; null where all have the same. */
export function alikeInSize(sizes: Float64Array): Int32Array | null {
  const known = ascending(sizes.filter((size) => size > 0)), each = [...new Set(known)];
  if (each.length < 2) return null;
  const cuts = each.length <= EACH ? each : [...new Set(Array.from({ length: GROUPS }, (_, at) => known[Math.floor(at * known.length / GROUPS)]))];
  return listOf(Int32Array, sizes, (size) => {
    if (!(size > 0)) return -1;
    let low = 0, high = cuts.length;
    while (high - low > 1) { const middle = (low + high) >> 1; if (cuts[middle] <= size) low = middle; else high = middle; }
    return low;
  });
}

/** Cases of each side a size needs, the part of the first side's cases that must have such others, and what may be left of the difference beside them. */
const BESIDE = 3, COVERED = 0.6, LEFT = 0.4;
/** Whether one side's cases have more (`values`: 0 and up, NaN for none) only as they are larger: beside the other side's of the same size hardly any of the difference is left. */
export function onlyBySize(alike: Int32Array, values: Float64Array, sides: Uint8Array): boolean {
  const sums = new Map<number, [number, number, number, number]>(), all = [0, 0, 0, 0];
  for (let index = 0; index < values.length; index++) {
    if (alike[index] < 0 || !sides[index] || Number.isNaN(values[index])) continue;
    let own = sums.get(alike[index]);
    if (!own) sums.set(alike[index], own = [0, 0, 0, 0]);
    const at = sides[index] - 1;
    own[at] += values[index]; own[at + 2]++; all[at] += values[index]; all[at + 2]++;
  }
  // The first side is held against the other: each of its sizes counts by its own cases.
  const gap = all[0] / all[2] - all[1] / all[3];
  let left = 0, covered = 0;
  for (const [first, second, cases, others] of sums.values()) if (cases >= BESIDE && others >= BESIDE) { left += cases * (first / cases - second / others); covered += cases; }
  return covered >= COVERED * all[2] && Math.sign(gap) * left / covered <= LEFT * Math.abs(gap);
}

/** Cases read to see whether two numbers go together, and how closely money must go with a count to be only what that costs. */
const READ = 2_000, FOLLOWS = 0.7;
/** What must be left of a difference told by an amount of money where it is told by the count. */
const AS_FAR = 0.6;
interface Told { key: string; level: "case" | "event"; median: number; othersMedian: number }
/**
 * `found` without the amounts of money that only go with how much there is to do: "Fee (EUR) of 400 or more" where the
 * word count of the same cases says (nearly) as much at the same place (`placeOf`). A fee is no work. `breakdowns`: null where
 * the columns were not counted. Round LM-C206: `held`: the count the times are held to already. An amount that goes with
 * it is left out whether or not the count is told: "PLN under 30,000: 28 minutes, at the same Liczba palet" was what is left of a line that is not quite one.
 */
export function withoutPrices<T extends Told>(traces: readonly Trace[], found: readonly T[], breakdowns: readonly AttributeBreakdown[] | null, placeOf: (item: T) => string, held: Pick<Told, "key" | "level"> | null = null): T[] {
  if (!found.some(({ key }) => amountKind(key) === 2) || !held && !found.some(({ key }) => countsWork(key))) return [...found];
  const every = Math.max(1, Math.floor(traces.length / READ)), read = new Map<string, Float64Array | null>(), known = new Map<string, boolean>();
  const numbersOf = ({ key, level }: Pick<Told, "key" | "level">): Float64Array | null => {
    const id = `${level}:${key}`;
    if (!read.has(id)) {
      const entry = breakdowns?.find((other) => other.key === key && other.level === level), valueOf = !breakdowns || entry?.numeric && (level === "case" || entry.perCase) ? caseValues(traces, { level, key }) : null;
      read.set(id, valueOf && Float64Array.from({ length: Math.ceil(traces.length / every) }, (_, at) => { const text = valueOf(at * every)?.trim(); return text ? Number(text) : NaN; }));
    }
    return read.get(id)!;
  };
  const follows = (money: Told, count: Pick<Told, "key" | "level">) => {
    const id = `${money.level}:${money.key}\u0000${count.level}:${count.key}`;
    if (!known.has(id)) {
      const prices = numbersOf(money), sizes = numbersOf(count);
      known.set(id, prices !== null && sizes !== null && goTogether(prices, sizes));
    }
    return known.get(id)!;
  };
  const gap = ({ median, othersMedian }: Told) => median - othersMedian;
  return found.filter((item) => amountKind(item.key) !== 2 || !(held && follows(item, held)) && !found.some((other) => other !== item && placeOf(other) === placeOf(item) && countsWork(other.key) && Math.sign(gap(other)) === Math.sign(gap(item)) && Math.abs(gap(other)) >= AS_FAR * Math.abs(gap(item)) && follows(item, other)));
}

/**
 * Round LM-C207: whether the cases with an amount of money take longer, or less long, only as there is more, or less, to do
 * for them: "Value under 30,000 PLN: 3.6 days, the others 4" are the few pallets, whose own ranges do not stand out and so
 * said nothing. Held against each other are the cases of one count; `durations`: null for a case that is not looked at.
 */
export function pricedBySize(traces: readonly Trace[], breakdowns: readonly AttributeBreakdown[], durations: ReadonlyArray<number | null>): (item: { key: string; level: "case" | "event"; row: AttributeValueRow }) => boolean {
  const counts = breakdowns.filter((entry) => entry.numeric && (entry.level === "case" || entry.perCase) && countsWork(entry.key)), whole = (entry: AttributeBreakdown) => entry.level === "case" || entry.perCase;
  let ranked: Float64Array | null = null;
  const numbersOf = (entry: AttributeBreakdown) => { const valueOf = caseValues(traces, entry); return Float64Array.from({ length: traces.length }, (_, index) => { const text = valueOf(index)?.trim(); return text ? Number(text) : NaN; }); };
  const sizes = new Map<AttributeBreakdown, { of: Float64Array; alike: Int32Array | null }>();
  return ({ key, level, row }) => {
    const entry = amountKind(key) === 2 && counts.length ? breakdowns.find((other) => other.key === key && other.level === level && whole(other)) : undefined, own = entry?.values.indexOf(row) ?? -1;
    if (!entry || own < 0 || !row.band) return false;
    const prices = numbersOf(entry), rows = rowsOfCases(traces, entry);
    if (!ranked) {
      const known = durations.flatMap((took, index) => took === null ? [] : [index]), ranks = shareRanks(Float64Array.from(known, (index) => durations[index]!));
      ranked = new Float64Array(traces.length).fill(NaN);
      known.forEach((index, at) => { ranked![index] = ranks[at]; });
    }
    const sides = Uint8Array.from(rows, (place) => place < 0 ? 0 : place === own ? 1 : 2);
    return counts.some((count) => {
      let size = sizes.get(count);
      if (!size) { const of = numbersOf(count); sizes.set(count, size = { of, alike: alikeInSize(of) }); }
      const { of, alike } = size;
      return alike !== null && goTogether(prices, of) && explainedBySize(alike, ranked!, sides);
    });
  };
}
/**
 * Whether hardly any of what sets the first side's times apart is left once each is held against what is usual for its size.
 * Not `onlyBySize`: under 30,000 there are nearly only the small sizes, and few others of those to hold them against.
 */
function explainedBySize(alike: Int32Array, values: Float64Array, sides: Uint8Array): boolean {
  const sums = new Map<number, [number, number]>(), all = [0, 0], left = [0, 0], cases = [0, 0], counted = (index: number) => alike[index] >= 0 && sides[index] > 0 && !Number.isNaN(values[index]);
  for (let index = 0; index < values.length; index++) if (counted(index)) { let own = sums.get(alike[index]); if (!own) sums.set(alike[index], own = [0, 0]); own[0] += values[index]; own[1]++; }
  for (let index = 0; index < values.length; index++) if (counted(index)) { const [sum, of] = sums.get(alike[index])!, at = sides[index] - 1; all[at] += values[index]; left[at] += values[index] - sum / of; cases[at]++; }
  const gap = all[0] / cases[0] - all[1] / cases[1];
  return Math.min(...cases) >= BESIDE && Math.sign(gap) * (left[0] / cases[0] - left[1] / cases[1]) <= LEFT * Math.abs(gap);
}
/** Whether an amount goes closely with a count, by some of the cases that have both. */
function goTogether(prices: Float64Array, sizes: Float64Array): boolean {
  const every = Math.max(1, Math.floor(prices.length / READ)), both: number[] = [];
  for (let at = 0; at < prices.length; at += every) if (!Number.isNaN(prices[at]) && !Number.isNaN(sizes[at])) both.push(at);
  return both.length >= 20 && together(shareRanks(Float64Array.from(both, (at) => prices[at])), shareRanks(Float64Array.from(both, (at) => sizes[at]))) >= FOLLOWS;
}
