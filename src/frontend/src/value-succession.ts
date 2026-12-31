// Round SB: values that take the place of others while the log goes on.
//
// Two of a city's twelve offices were put together in September: their cases stand under "Nord-Hafen" from then on. "Since Sep 2025 cases with Office
// “Nord” make up none of all, 8% before", said the page, and "since Sep 2025 cases typically spend 6.7 days between “Income check” and “Decision drafted”,
// 6 days before". What had happened was told nowhere: at the new office it takes 13 days, and at the two it was made of it had taken 6. No value could
// be held against how it was before, as none was there on both sides. Here the values that end and those that begin at one moment, with as many of the cases
// after it as before, are found (renamed-midway.ts does it for steps), and the searches for a change read them as one part of the log.
import type { CaseGroup, Grouping } from "./case-groups";
import type { ComparisonText, Told } from "./compare";
import type { CasePeriods } from "./log-parts";
import { numbersOf } from "./number-list";
import { shareText } from "./share-words";
import { inChunks, type Slices } from "./slices";
import { ascending } from "./sorted";

export interface ValueSuccession {
  label: string;
  /** The values as the page writes them, those with the most cases first. */
  from: readonly string[];
  to: readonly string[];
  /** The period from which on the later ones are there, by its place and in words, and its first day. */
  at: number;
  since: string;
  day: string;
  /** The cases started before and since then, those with the values, and how long these take on average (seconds, NaN where none tells). */
  cases: readonly [number, number];
  held: readonly [number, number];
  mean: readonly [number, number];
  periods: readonly { name: string; cases: number; held: number; usable: boolean }[];
  /** The cases with the later values. */
  behind: Int32Array;
  /** The part of the log both are read as; none where they are nearly all of it, or where several give way to several. */
  group?: CaseGroup;
}

/** Cases a value has at least; that it has none any more, or had none before, is no chance where this many would have been expected. */
const USED = 30, EXPECTED = 12;
/** So many of a value's first or last cases may come out of their time; how much larger the part of the cases may be on one side than on the other. */
const STRAY = 0.03, AS_MANY = 1.4;
/** Values on either side at most (NAMED of them by name), and of all cases those they have for nothing to be left to hold them against. */
const MOST = 6, NEARLY_ALL = 0.9;

/** A value's cases by their places in the order the log's cases started in, and how many of all it has while it is there. */
interface Stretch { group: CaseGroup; ranks: Float64Array; first: number; last: number; share: number; }

/** "1.4" and "1.5", "Lot 17" and "Lot 18": numbered ones follow each other all the time. */
const numbered = (from: readonly CaseGroup[], to: readonly CaseGroup[]) => { const bare = ({ name }: CaseGroup) => name.short.replace(/\d+/gu, "#"), were = new Set(from.map(bare)); return to.every((group) => /\d/u.test(group.name.short) && were.has(bare(group))); };

export function* valueSuccessionSlices(groupings: readonly Grouping[], when: CasePeriods, first: ArrayLike<number>): Slices<{ found: ValueSuccession[]; groupings: Grouping[] }> {
  const size = when.of.length, order = numbersOf(Int32Array, size, (_, index) => index).filter((index) => !Number.isNaN(first[index]) && when.of[index] >= 0).sort((a, b) => first[a] - first[b] || a - b), all = order.length;
  const found: ValueSuccession[] = [], read: Grouping[] = [];
  yield;
  for (const grouping of groupings) {
    const pairs = grouping.column && !grouping.toCome && !grouping.lacking && all ? yield* pairsOf(grouping, order) : [];
    let groups = [...grouping.groups];
    for (const { from, to } of pairs) {
      const own = yield* told(grouping.label, from, to, order, when);
      found.push(own);
      const gone = new Set([...from, ...to].map(({ group }) => group));
      groups = groups.filter((group) => !gone.has(group));
      if (own.group) groups.push(own.group);
    }
    // `placesOf` names the places of the groups as they were.
    read.push(pairs.length ? { ...grouping, groups, placesOf: undefined } : grouping);
    yield;
  }
  return { found, groupings: read };
}

/** The values of a column that give way to others at one moment. */
function* pairsOf({ groups, placesOf }: Grouping, order: Int32Array): Slices<{ from: Stretch[]; to: Stretch[] }[]> {
  const all = order.length, asked = groups.map((group, place) => ({ group, place })).filter(({ group }) => !group.id.startsWith("\u0000") && !group.band && !group.period && (group.cases ?? all) >= USED);
  if (asked.length < 2) return [];
  const count = new Int32Array(groups.length), low = new Int32Array(groups.length).fill(all), high = new Int32Array(groups.length).fill(-1);
  const each = function* (visit: (place: number, rank: number) => void): Slices<void> {
    let rank = 0;
    const into = (place: number) => visit(place, rank);
    yield* inChunks(all, (start, until) => { for (rank = start; rank < until; rank++) if (placesOf) placesOf(order[rank], into); else for (const { group, place } of asked) if (group.holds(order[rank])) visit(place, rank); });
  };
  yield* each((place, rank) => { count[place]++; if (rank < low[place]) low[place] = rank; if (rank > high[place]) high[place] = rank; });
  // Most columns end here: with a stray case at the end of the log a value is looked at more closely below.
  const slack = Math.ceil(all / 200), maybe = asked.filter(({ place }) => count[place] >= USED && (count[place] * (low[place] + slack) >= EXPECTED * all || count[place] * (all - 1 - high[place] + slack) >= EXPECTED * all));
  if (maybe.length < 2) return [];
  const lists = new Map(maybe.map(({ place }) => [place, new Float64Array(count[place])])), filled = new Int32Array(groups.length);
  yield* each((place, rank) => { const list = lists.get(place); if (list) list[filled[place]++] = rank; });
  const stretches = maybe.map(({ group, place }): Stretch => {
    const ranks = ascending(lists.get(place)!), out = Math.floor(STRAY * ranks.length), start = ranks[out], end = ranks[ranks.length - 1 - out];
    return { group, ranks, first: start, last: end, share: (ranks.length - 2 * out) / (end - start + 1) };
  });
  const old = stretches.filter(({ last, share }) => (all - 1 - last) * share >= EXPECTED), fresh = stretches.filter(({ first, share }) => first * share >= EXPECTED);
  /** Whether the one ends as the other begins: next to no case of either in the time of the other, and none missing between them. */
  const meet = (one: Stretch, other: Stretch) => {
    if (one === other) return false;
    const share = Math.min(one.share, other.share), late = one.ranks.filter((rank) => rank > other.first).length, soon = other.ranks.filter((rank) => rank < one.last).length;
    return late <= 2 * STRAY * one.ranks.length && soon <= 2 * STRAY * other.ranks.length && (other.first - one.last) * share <= EXPECTED + STRAY * (one.ranks.length + other.ranks.length);
  };
  const pairs: { from: Stretch[]; to: Stretch[] }[] = [], taken = new Set<Stretch>(), bySize = (a: Stretch, b: Stretch) => b.ranks.length - a.ranks.length;
  for (const later of [...fresh].sort(bySize)) {
    if (taken.has(later)) continue;
    const from = old.filter((one) => !taken.has(one) && meet(one, later)).sort(bySize), to = fresh.filter((other) => !taken.has(other) && from.some((one) => meet(one, other))).sort(bySize);
    if (!from.length || from.length > MOST || to.length > MOST || numbered(from.map(({ group }) => group), to.map(({ group }) => group))) continue;
    const shares = [from, to].map((side) => side.reduce((sum, { share }) => sum + share, 0));
    if (Math.max(...shares) > AS_MANY * Math.min(...shares)) continue;
    for (const one of [...from, ...to]) taken.add(one);
    pairs.push({ from, to });
    yield;
  }
  return pairs;
}

const NAMED = 3;
const listed = (values: readonly string[], last: string) => { const names = values.length > NAMED + 1 ? [...values.slice(0, NAMED), `${values.length - NAMED} more`] : values; return names.length < 2 ? names.join("") : `${names.slice(0, -1).join(", ")} ${last} ${names[names.length - 1]}`; };
const quotes = (values: readonly string[]) => values.map((value) => `“${value}”`);

function* told(label: string, from: readonly Stretch[], to: readonly Stretch[], order: Int32Array, { periods, of, seconds, recent }: CasePeriods): Slices<ValueSuccession> {
  const names = (side: readonly Stretch[]) => side.map(({ group }) => group.name.short), [before, after] = [names(from), names(to)], size = of.length;
  const at = of[order[Math.min(...to.map(({ first }) => first))]], every = periods.map(() => 0), held = periods.map(() => 0), behind: number[] = [], cases = [0, 0], own = [0, 0], sums = [0, 0], timed = [0, 0];
  const has = new Uint8Array(size);
  for (const [side, stretches] of [from, to].entries()) for (const { ranks } of stretches) for (const rank of ranks) { has[order[rank]] = 1; if (side) behind.push(order[rank]); }
  yield* inChunks(size, (start, until) => { for (let index = start; index < until; index++) {
    const period = of[index], side = period < at ? 0 : 1;
    if (period < 0) continue;
    every[period]++; cases[side]++;
    if (!has[index]) continue;
    held[period]++; own[side]++;
    if (!recent?.[period] && !Number.isNaN(seconds[index])) { sums[side] += seconds[index]; timed[side]++; }
  } });
  const since = periods[at].name.since ?? periods[at].name.short;
  const group = from.length > 1 && to.length > 1 || own[0] + own[1] > NEARLY_ALL * order.length ? undefined : {
    id: to.map(({ group: { id } }) => id).join(" + "), cases: own[0] + own[1], holds: (index: number) => has[index] === 1,
    name: { short: after.join(" / "), words: `cases with ${label} ${listed(quotes(after), "or")} (before ${since} ${listed(quotes(before), "and")})` },
  };
  return { label, from: before, to: after, at, since, day: periods[at].from ?? "", cases: [cases[0], cases[1]], held: [own[0], own[1]], mean: [sums[0] / timed[0], sums[1] / timed[1]], behind: Int32Array.from(behind).sort(),
    periods: periods.map(({ name }, place) => ({ name: name.short, cases: every[place], held: held[place], usable: true })), ...(group ? { group } : {}) };
}

/** "Since Sep 2025 Office “Nord-Hafen” stands in place of “Nord” and “Hafen”: 15% of the cases, 16% before. They take 30 days on average, 28 days before." */
export function successionTold({ label, from, to, since, cases, held, mean }: ValueSuccession, duration: (seconds: number) => string): Told {
  const [before, after] = [0, 1].map((side) => shareText(held[side], cases[side])), took = mean.map(duration), rest: ComparisonText[] = [];
  if (held[0] + held[1] <= NEARLY_ALL * (cases[0] + cases[1])) rest.push(` ${after} of the cases have ${to.length > 1 ? "one of them" : "it"}, ${after === before ? "as many as before" : `${before} before`}.`);
  if (mean.every(Number.isFinite)) rest.push(` These take ${took[1]} on average, ${took[0] === took[1] ? "as long as before" : `${took[0]} before`}.`);
  return { head: [`Since ${since} `, { b: `${label} ${listed(quotes(to), "and")}` }, ` ${to.length > 1 ? "stand" : "stands"} in place of `, { b: listed(quotes(from), "and") }, "."], rest, why: [] };
}

/** The cases behind it, as the filters name them. */
export const successionCases = ({ label, to }: ValueSuccession): string => `cases with ${label} ${listed(quotes(to), "or")}`;
