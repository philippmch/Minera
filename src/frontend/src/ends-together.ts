// Round LM-C125: what leads to an end only together.
//
// A discount wins a machine builder's new customers and makes no difference to those who have bought before. The board of
// ends told of each by itself ("66% of the cases going through “Discount offered” end with “Order confirmed”, 51% ..."), so
// everybody gets a discount. Of two columns, or of a column and a step on the way, each value is asked here whether the
// other makes a difference among its cases that it does not make among the rest.
import type { ComparisonText } from "./compare";
import { errorsAmong } from "./chance";
import { FEWEST } from "./log-parts";
import { shareText } from "./share-words";
import { inChunks, type Slices } from "./slices";

/** Something the cases are told apart by: a column, or a step on the way (its cases in group 1, those without it in 0). */
export interface Factor { by: string; /** Each case's place in `groups`, -1 for one that counts nowhere. */ of: ArrayLike<number>; groups: readonly { /** "cases with Customer type “New customer”". */ words: string; /** "with Region “Nordics”", "going through “Discount offered”". */ among: string; /** Not asked about: a missing value, or being without the step. */ left?: boolean; }[]; step?: { without: string }; }

/** Cases that end with `end`, of the cases with the value (`inside`) and all others (`outside`), by whether the other holds for them. */
export interface EndTogether { /** What tells the cases apart, and what makes the difference among them (Factor.by). */ by: string; other: string; words: string; among: string; without: string; end: number; inside: TwoShares; outside: TwoShares; }
interface TwoShares { withIt: { cases: number; held: number }; others: { cases: number; held: number }; }

/** How far apart the shares must be among the value's cases, and what part of that there may be among the others. */
const APART = 0.15, ELSEWHERE = 0.35;
/** Standard errors on the scale of odds: where nearly all or none end so, there is no room for a difference. Round LM-C169: as many as by the shares: 97% of 40 cases beside 75% was chance. */
const ODDS = 3;
const TOLD = 2;
/** Round LM-C191: how closely two values must go together (their correlation) to say one thing: the cases due in January 2011 are those planned to end then. */
const SAME = 0.6;
/** Groups of a column looked at: those with the most cases. */
const GROUPS = 12;
/**
 * Round SQ: the part of the cases that must have a value of a column for "all other cases" and "the others" to be said of it. A bank names a reason where a payment is looked
 * into: "61% of the cases with reason “Name match” end with “Settled” … Among all other cases … 0% without it, 0% with it", where 60% of all end so.
 */
const HAVE_ONE = 0.5;

export function* endsTogetherSlices(factors: readonly Factor[], of: ArrayLike<number>, width: number, asked: readonly boolean[],
  /** Round RZ: whether, among the cases of `value`, those the other holds for end so more or less often whoever's they are (same-owners.ts). */
  beyondOwners: ((value: Factor, at: number, other: Factor, beside: number, end: number) => boolean) | null = null): Slices<EndTogether[]> {
  const found: { item: EndTogether; errors: number; pair: string; by: string; both: readonly [Factor, number, Factor, number]; stands: () => boolean }[] = [], size = of.length;
  let looked = 0, counted = 0;
  const have = new Float64Array(factors.length);
  yield* inChunks(size, (from, to) => { for (let index = from; index < to; index++) { if (of[index] < 0) continue; counted++; factors.forEach(({ of: own, groups }, at) => { if (own[index] >= 0 && !groups[own[index]].left) have[at]++; }); } });
  const asking = factors.filter(({ step }, at) => step || have[at] >= HAVE_ONE * counted);
  for (const [place, first] of asking.entries()) for (const second of asking.slice(place + 1)) {
    if (first.step && second.step) continue;
    const across = second.groups.length, cells = new Float64Array(first.groups.length * across * width);
    yield* inChunks(size, (from, to) => { for (let index = from; index < to; index++) { const a = first.of[index], b = second.of[index]; if (of[index] >= 0 && a >= 0 && b >= 0) cells[(a * across + b) * width + of[index]]++; } });
    // By the first's groups, and by those of each of the second.
    const known = [first, second].map(({ groups }) => groups.map(({ left }, at) => ({ at, left: left === true })));
    const kept = [first, second].map(({ step }, side) => known[side].filter(({ left }) => step || !left));
    const sum = (rows: readonly { at: number }[], columns: readonly { at: number }[]) => { const total = new Float64Array(width); for (const { at: a } of rows) for (const { at: b } of columns) for (let end = 0; end < width; end++) total[end] += cells[(a * across + b) * width + end]; return total; };
    const large = [first, second].map((_, side) => known[side].filter(({ left }) => !left).map((group) => ({ ...group, cases: (side ? sum(kept[0], [group]) : sum([group], kept[1])).reduce((all, own) => all + own, 0) })).filter(({ cases }) => cases >= 2 * FEWEST).sort((a, b) => b.cases - a.cases).slice(0, GROUPS));
    const rests = [0, 1].map((side) => large[side].map(({ at }) => kept[side].filter((other) => other.at !== at)));
    for (const [i, a] of large[0].entries()) for (const [j, b] of large[1].entries()) {
      const four = [sum([a], [b]), sum([a], rests[1][j]), sum(rests[0][i], [b]), sum(rests[0][i], rests[1][j])], cases = four.map((counts) => counts.reduce((all, own) => all + own, 0));
      if (Math.min(...cases) < FEWEST) continue;
      looked += asked.filter(Boolean).length;
      for (let end = 0; end < width; end++) {
        if (!asked[end]) continue;
        const [both, onlyA, onlyB, neither] = four.map((counts, at) => ({ cases: cases[at], held: counts[end] })), share = (own: { cases: number; held: number }) => own.held / own.cases;
        const gap = share(both) - share(onlyA) - share(onlyB) + share(neither), errors = Math.abs(gap) / Math.sqrt([both, onlyA, onlyB, neither].reduce((all, own) => all + (own.held + 0.5) * (own.cases - own.held + 0.5) / (own.cases + 1) ** 3, 0));
        const odds = ({ cases: all, held }: typeof both) => Math.log((held + 0.5) / (all - held + 0.5)), onOdds = (odds(both) - odds(onlyA) - odds(onlyB) + odds(neither)) / Math.sqrt([both, onlyA, onlyB, neither].reduce((all, own) => all + 1 / (own.held + 0.5) + 1 / (own.cases - own.held + 0.5), 0));
        if (errors < 3 || onOdds * Math.sign(gap) < ODDS) continue;
        // Of the first's cases the second tells apart, or of the second's the first; a step is what is done with cases of a kind, never the kind.
        const ways: { value: Factor; at: number; other: Factor; beside: number; inside: TwoShares; outside: TwoShares }[] = [
          { value: first, at: a.at, other: second, beside: b.at, inside: { withIt: both, others: onlyA }, outside: { withIt: onlyB, others: neither } },
          { value: second, at: b.at, other: first, beside: a.at, inside: { withIt: both, others: onlyB }, outside: { withIt: onlyA, others: neither } },
        ];
        for (const { value, at, other, beside, inside, outside } of ways) {
          if (value.step) continue;
          const here = share(inside.withIt) - share(inside.others), there = share(outside.withIt) - share(outside.others);
          if (Math.abs(here) < APART || Math.abs(there) > ELSEWHERE * Math.abs(here)) continue;
          found.push({ item: { by: value.by, other: other.by, words: value.groups[at].words, among: other.groups[beside].among, without: other.step?.without ?? "the others", end, inside, outside }, errors, pair: [first.by, second.by].join("\u0000"), by: value.by, both: [first, a.at, second, b.at], stands: () => !beyondOwners || beyondOwners(value, at, other, beside, end) });
        }
      }
    }
    yield;
  }
  const least = errorsAmong(Math.max(1, looked)), told: typeof found = [];
  for (const item of found.filter(({ errors }) => errors >= least).sort((a, b) => b.errors - a.errors || Math.abs(gapOf(b.item)) - Math.abs(gapOf(a.item)))) {
    if (told.length === TOLD) break;
    if (!told.some((other) => other.pair === item.pair || samePair(other.both, item.both, of)) && item.stands()) told.push(item);
  }
  return told.map(({ item }) => item);
}

/** Whether two pairs of values part the cases that count nearly the same way, value by value; of "yes" and "no" either parts them as the other does. */
function samePair([a, i, b, j]: readonly [Factor, number, Factor, number], [c, k, d, l]: readonly [Factor, number, Factor, number], of: ArrayLike<number>): boolean {
  const alike = (one: Factor, value: number, other: Factor, its: number) => {
    let all = 0, both = 0, ones = 0, others = 0;
    for (let index = 0; index < of.length; index++) {
      if (of[index] < 0) continue;
      const here = one.of[index] === value, there = other.of[index] === its;
      all++; ones += Number(here); others += Number(there); both += Number(here && there);
    }
    return Math.abs(all * both - ones * others) >= SAME * Math.sqrt(ones * (all - ones) * others * (all - others));
  };
  return alike(a, i, c, k) && alike(b, j, d, l) || alike(a, i, d, l) && alike(b, j, c, k);
}

/** Whether what is told of a factor by itself, `gap` apart, is only this. */
export const saysAlone = ({ by, other, inside, outside }: EndTogether, factor: string, gap: number): boolean =>
  factor === other || factor === by && Math.abs(inside.others.held / inside.others.cases - outside.others.held / outside.others.cases) < 0.5 * Math.abs(gap);

const gapOf = ({ inside: { withIt, others } }: Pick<EndTogether, "inside">) => withIt.held / withIt.cases - others.held / others.cases;

/** "Of the cases with Customer type “New customer”, 84% of those going through “Discount offered” end with “Order confirmed”, 54% of those that go on without it. Among all other cases it makes little difference: 51% and 50%." (Round LM-C189: ended "…; of all other cases 51% and 50%.", which had to be read twice.) */
export function endTogetherSentence({ words, among, without, inside, outside }: EndTogether, end: string, verb = "end with"): ComparisonText[] {
  const say = ({ cases, held }: { cases: number; held: number }) => shareText(held, cases);
  const elsewhere = Math.abs(gapOf({ inside: outside })) <= 0.05 ? "little" : "less of a";
  // Round LM-C204: "Of the cases with reason “Worn”, 5% of those with grade “A” end with “Sent back”, 25% of the others" had what is rare first, and had to be read twice.
  if (without === "the others" && among.startsWith("with ") && gapOf({ inside }) < 0) return [{ b: `${say(inside.others)} of the ${words}` }, ` ${verb} “${end}”, unless they have ${among.slice(5)} (${say(inside.withIt)}). Among all other cases that makes ${elsewhere} difference: ${say(outside.others)} without it, ${say(outside.withIt)} with it.`];
  return [`Of the ${words}, `, { b: `${say(inside.withIt)} of those ${among}` }, ` ${verb} “${end}”, ${say(inside.others)} of ${without}. Among all other cases it makes ${elsewhere} difference: ${say(outside.withIt)} and ${say(outside.others)}.`];
}
