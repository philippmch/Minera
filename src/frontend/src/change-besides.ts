// Round LM-C249: what the change of all cases is without some of them.
//
// "Since May cases take 2.4 days longer" and "since July cases with Crane Supplier “HubLift” take 25.7 days longer": one
// crane firm had become slower, its few cases moved the average of all of them, and from a few months more or less the
// first was dated too early. Without these cases there is no change left beyond chance (`beyond`).
//
// And the other way round: interviews were held two weeks later since September, at every post but one: "cases take 8.5
// days longer" left out that those in Oslo do not (`spared`).
import type { CaseGroup } from "./case-groups";
import type { ComparisonText } from "./compare";
import type { GroupOverview } from "./group-overview";
import type { CasePeriods, LogPart } from "./log-parts";
import { inChunks, type Slices } from "./slices";
import type { PartChange } from "./part-changes";
import type { SparedTime } from "./times-spared";

export interface ChangeBesides {
  /** The part of the log without whose cases the others' change is no more than chance. */
  beyond?: PartChange;
  /** The values of one column whose cases take as long as before, and how long that is. */
  spared?: { groups: readonly CaseGroup[]; mean: number };
  /** Round LM-C285: the value whose cases wait as before where most of the change is one wait (times-spared.ts). */
  waitsAsBefore?: SparedTime;
}

/** Without the part no more than this of the change is left, and it is within the standard errors a change of all cases must have (findChange, group-overview.ts: every split was tried). */
const LEFT = 0.6, CHANCE = 4;
/** Of a value that is spared: how far its cases can have changed at most (part of the whole change, with so many standard errors added), the part each other value's cases have changed by at least, and the cases of it on either side. */
const AS_BEFORE = 0.4, ERRORS = 2, CHANGED = 0.6, FEWEST = 50;
/** Values that are spared at most, and the least there must be besides them; and columns of more values are not asked. */
const MOST_SPARED = 2, MOST_VALUES = 30;

interface Side { cases: number; sum: number; squares: number; }
const nothing = (): [Side, Side] => [{ cases: 0, sum: 0, squares: 0 }, { cases: 0, sum: 0, squares: 0 }];
const add = (side: Side, value: number) => { side.cases++; side.sum += value; side.squares += value * value; };
/** How much longer the cases since then take, and the standard error of that. */
const gapOf = ([before, since]: readonly [Side, Side]) => { const spread = ({ cases, sum, squares }: Side) => (squares / cases - (sum / cases) ** 2) / cases; return { gap: since.sum / since.cases - before.sum / before.cases, error: Math.sqrt(spread(before) + spread(since)) }; };

/** `parts`: the parts that changed; `columns`: every value of the log's columns. */
export function* changeBesidesSlices(whole: GroupOverview | null, parts: readonly PartChange[], columns: readonly LogPart[], { of, seconds, periods, recent }: CasePeriods): Slices<ChangeBesides> {
  const change = whole?.change, start = change ? periods.findIndex(({ from }) => from === change.from) : -1;
  if (!change || start < 1) return {};
  const counts = (index: number) => of[index] >= 0 && !recent?.[of[index]] && !Number.isNaN(seconds[index]), all = nothing();
  yield* inChunks(of.length, (from, to) => { for (let index = from; index < to; index++) if (counts(index)) add(all[Number(of[index] >= start)], seconds[index]); });
  if (all.some(({ cases }) => cases < 2)) return {};
  const { gap } = gapOf(all), found: ChangeBesides = {}, way = Math.sign(change.mean[1] - change.mean[0]);
  if (Math.sign(gap) !== way) return {};
  for (const part of parts) {
    if (Math.sign(part.mean[1] - part.mean[0]) !== way || part.at < start - 1) continue;
    const rest = nothing();
    yield* inChunks(of.length, (from, to) => { for (let index = from; index < to; index++) if (counts(index) && !part.group.holds(index)) add(rest[Number(of[index] >= start)], seconds[index]); });
    if (rest.some(({ cases }) => cases < FEWEST)) continue;
    const left = gapOf(rest);
    if (left.gap * way <= LEFT * gap * way && Math.abs(left.gap) <= CHANCE * left.error) return { beyond: part };
  }
  const spared = yield* sparedSlices(whole, columns, { of, seconds, periods, recent });
  if (spared) found.spared = spared;
  return found;
}

/** The values of one column whose cases take as long as before, while those of all its others changed. */
function* sparedSlices(whole: GroupOverview | null, columns: readonly LogPart[], { of, seconds, periods, recent }: Pick<CasePeriods, "of" | "seconds" | "periods" | "recent">): Slices<Spared | undefined> {
  const change = whole?.change, start = change ? periods.findIndex(({ from }) => from === change.from) : -1;
  if (!change || start < 1) return undefined;
  const counts = (index: number) => of[index] >= 0 && !recent?.[of[index]] && !Number.isNaN(seconds[index]), all = nothing();
  yield* inChunks(of.length, (from, to) => { for (let index = from; index < to; index++) if (counts(index)) add(all[Number(of[index] >= start)], seconds[index]); });
  if (all.some(({ cases }) => cases < 2)) return undefined;
  const { gap } = gapOf(all), way = Math.sign(change.mean[1] - change.mean[0]);
  if (Math.sign(gap) !== way) return undefined;
  let found: Spared | undefined;
  let widest = 0;
  for (const by of new Set(columns.map((part) => part.by))) {
    const own = columns.filter((part) => part.by === by);
    if (own.length < 3 || own.length > MOST_VALUES) continue;
    yield;
    const each = own.map(({ group, cases }) => { const sides = nothing(); for (const index of cases) if (counts(index)) add(sides[Number(of[index] >= start)], seconds[index]); return { group, sides, ...gapOf(sides) }; }).filter(({ sides }) => sides.every(({ cases }) => cases >= FEWEST));
    const still = each.filter((item) => Math.abs(item.gap) + ERRORS * item.error <= AS_BEFORE * Math.abs(gap)), others = each.filter((item) => !still.includes(item));
    const cases = still.reduce((sum, { sides }) => sum + sides[1].cases, 0);
    if (!still.length || still.length > MOST_SPARED || others.length < 2 * still.length || others.some((item) => item.gap * way < CHANGED * gap * way) || cases <= widest) continue;
    widest = cases;
    found = { groups: still.map(({ group }) => group), mean: still.reduce((sum, { sides }) => sum + sides[1].sum, 0) / cases };
  }
  return found;
}
type Spared = NonNullable<ChangeBesides["spared"]>;

/** The part of a range's cases that must be with, or without, the spared values for the range to stand for that; and the part of the cases such a column must have. */
const STANDS_FOR = 0.98, NEARLY_ALL = 0.95;
/**
 * Round LM-C283: a recycling yard's customers pay three weeks later since August, all but private ones, who pay at the gate. They come in cars, so
 * "Since Aug 2025 cases with Tara (kg) of 3,750 or more typically spend 35 days between “Weighed out” and “Payment”" was told: nobody is
 * asked to pay by the weight of the car. Where the ranges of a number only part the spared kind of cases from the others, those others are looked at in their place.
 */
export function* allButSparedSlices(whole: GroupOverview | null, parts: readonly LogPart[], columns: readonly LogPart[], when: CasePeriods): Slices<readonly LogPart[]> {
  const ranges = new Map<string, LogPart[]>();
  for (const part of columns) if (part.group.band) ranges.set(part.by, [...ranges.get(part.by) ?? [], part]);
  if (!ranges.size) return parts;
  const spared = yield* sparedSlices(whole, columns.filter(({ group }) => !group.band && group.name.words.endsWith(` “${group.name.short}”`)), when);
  if (!spared) return parts;
  const { groups } = spared, size = when.of.length, is = new Uint8Array(size), names = groups.map(({ name }) => `“${name.short}”`).join(" or ");
  yield* inChunks(size, (from, to) => { for (let index = from; index < to; index++) if (groups.some((group) => group.holds(index))) is[index] = 1; });
  const standsFor = [...ranges].flatMap(([by, own]) => {
    const sides = own.map(({ cases }) => cases.reduce((sum, index) => sum + is[index], 0) / cases.length);
    return own.length > 1 && own.reduce((sum, { cases }) => sum + cases.length, 0) >= NEARLY_ALL * size && sides.every((share) => share >= STANDS_FOR || share <= 1 - STANDS_FOR) && sides.some((share) => share >= STANDS_FOR) ? [by] : [];
  });
  if (!standsFor.length) return parts;
  const of = columns.find(({ group }) => group === groups[0])!, { short, words } = groups[0].name, holds = (index: number) => is[index] === 0;
  const group: CaseGroup = { id: `not:${groups.map(({ id }) => id).join("|")}`, name: { short: `not ${names}`, words: `${words.slice(0, -short.length - 2)}other than ${names}` }, holds };
  return [...parts.filter(({ by }) => !standsFor.includes(by)), { group, by: of.by, column: true, cases: Int32Array.from({ length: size }, (_, index) => index).filter(holds) }];
}

/** " Cases with Post “Oslo” take 17 days, as before." */
export const sparedWords = ({ groups, mean }: NonNullable<ChangeBesides["spared"]>, duration: (seconds: number) => string): ComparisonText[] =>
  [` ${sentenceCase(groups[0].name.words)}${groups[1] ? ` or ${groups[1].name.short}` : ""} still take `, { b: duration(mean) }, "."];
const sentenceCase = (words: string) => words[0].toUpperCase() + words.slice(1);
