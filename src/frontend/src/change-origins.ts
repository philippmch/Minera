// Round LM-C105: which change another one comes from.
//
// "Since September cases take 1.6 days longer", "54% need more documents, 35% before", "76% kept the target, 63% do
// now": three findings, and one thing happened. More applications come from brokers, whose papers have always taken
// longer. So each change of the whole log, or of a part of it, is parted here: how much of it is there because more (or
// fewer) cases are of a kind, or take a step, that makes the difference, and how much would be there without that.
//
// The part is the change of the kind's share, times how far its cases are from the others since then.
import type { CasePeriods } from "./log-parts";
import { meansDiffer, sharesApart } from "./compare";
import { MET, NOT_FOR, OPEN, type TargetResult } from "./case-target";
import type { GroupOverview } from "./group-overview";
import type { LogCases } from "./over-time";
import type { PartChange } from "./part-changes";
import { deedSlices, type CaseDeed, type ChangeOrigin, type ShareChange } from "./share-changes";
import { inChunks, type Slices } from "./slices";
import { changeRankSlices, type ValueChange } from "./value-changes";
import type { SpanMeasure } from "./attribute-breakdown";
import type { CaseGroup } from "./case-groups";
import type { ChosenAmount } from "./case-amounts";

/** Changes named as the origin of one, at most, and the part of it each accounts for at least; of a share, most of it. */
const NAMED = 2, FIRST = 0.25, NEXT = 0.15, MOST = 0.5;
/** Which cases come is told before what they do, unless that accounts for so much more. */
const KIND_FIRST = 0.7;

const explained = (origins: readonly ChangeOrigin[]) => origins.reduce((total, origin) => total + origin.of, 0) >= MOST;

/** What a change of the times and amounts is read from, and the parts that are ranges of an amount. */
interface ChangeSources { amounts: readonly ChosenAmount[]; measure: SpanMeasure; ranges: ReadonlySet<CaseGroup>; }
export interface Cause { deed: CaseDeed; does: Uint8Array; /** Round LM-C129: the step whose place this one took, and the cases that went through that. */ replaces?: number; did?: Uint8Array; }

/** `sides`: 0 for the cases before the change, 1 for those since, -1 for those that do not count; `values`: what changed, of each case. */
export function* originsOf(values: Float64Array, sides: Int8Array, causes: readonly Cause[], named: number): Slices<ChangeOrigin[]> {
  const size = values.length, told = new Uint8Array(size), found: ChangeOrigin[] = [], all = [0, 0], sums = [0, 0];
  yield* inChunks(size, (from, to) => { for (let index = from; index < to; index++) if (sides[index] >= 0) { all[sides[index]]++; sums[sides[index]] += values[index]; } });
  const gap = sums[1] / all[1] - sums[0] / all[0];
  if (!all[0] || !all[1] || !gap) return found;
  let left = [...causes];
  while (found.length < named && left.length) {
    const parts: { cause: Cause; part: number; more: boolean }[] = [];
    for (const cause of left) {
      const cases = [0, 0], held = [0, 0], own = [0, 0], squares = [0, 0], was = [0, 0];
      yield* inChunks(size, (from, to) => { for (let index = from; index < to; index++) {
        const side = sides[index], does = cause.does[index];
        if (side < 0 || told[index]) continue;
        cases[side]++; held[side] += does;
        if (cause.did) { if (side ? does : cause.did[index]) { was[side]++; own[side] += values[index]; squares[side] += values[index] * values[index]; } }
        else if (side) { own[does] += values[index]; squares[does] += values[index] * values[index]; }
      } });
      const others = cases[1] - held[1];
      // Held against the cases that went through the step before it: whoever goes through neither never came so far.
      if (cause.did) {
        if (sharesApart(held[0], cases[0], held[1], cases[1]) && meansDiffer(own[0], squares[0], was[0], own[1], squares[1], was[1])) parts.push({ cause, more: true, part: cases[1] / all[1] * (held[1] / cases[1] - held[0] / cases[0]) * (own[1] / was[1] - own[0] / was[0]) });
        continue;
      }
      if (!sharesApart(held[0], cases[0], held[1], cases[1]) || !meansDiffer(own[1], squares[1], held[1], own[0], squares[0], others)) continue;
      const change = held[1] / cases[1] - held[0] / cases[0];
      parts.push({ cause, more: change > 0, part: cases[1] / all[1] * change * (own[1] / held[1] - own[0] / others) });
    }
    const going = parts.filter(({ part }) => part / gap >= (found.length ? NEXT : FIRST)).sort((a, b) => Math.abs(b.part) - Math.abs(a.part)), first = going[0];
    if (!first) break;
    const best = going.find(({ cause, part }) => cause.deed.kind === "of" && part / first.part >= KIND_FIRST) ?? first;
    found.push({ deed: best.cause.deed, ...(best.cause.replaces === undefined ? {} : { replaces: best.cause.replaces }), more: best.more, part: best.part, of: best.part / gap });
    // What goes with it is no second origin: the next must hold among the other cases.
    for (let index = 0; index < size; index++) if (best.cause.does[index]) told[index] = 1;
    left = left.filter((cause) => cause !== best.cause);
  }
  return found;
}

/** The findings with where each comes from: which cases come (`kinds`), or what more of them do (`steps`); and the origins of the whole log's longer or shorter cases. */
export function* withOriginsSlices<Changes extends { alone?: ShareChange; order?: readonly ShareChange[]; ends?: readonly ShareChange[]; kinds: readonly ShareChange[]; steps: readonly ShareChange[]; targets: readonly ShareChange[]; parts: readonly PartChange[]; times: readonly ValueChange[]; amounts: readonly ValueChange[] }>(changes: Changes, { table }: Pick<LogCases, "table">, when: CasePeriods, periods: GroupOverview | null, results: readonly TargetResult[], { amounts, measure, ranges }: ChangeSources): Slices<Changes & { whole: readonly ChangeOrigin[] }> {
  const { of, seconds } = when, size = of.length, kinds: Cause[] = [], steps: Cause[] = [], whole = periods?.change;
  for (const { deed } of changes.kinds) kinds.push({ deed, does: yield* deedSlices(deed, table) });
  if (whole || changes.targets.length || changes.parts.length || changes.times.length) for (const { deed, replaces, instead } of changes.steps) steps.push({ deed, does: yield* deedSlices(deed, table), ...(replaces && instead ? { replaces: instead.step, did: yield* deedSlices({ kind: "through", step: instead.step }, table) } : {}) });
  // Round LM-C115: "2.1 days of that come from more cases that go through without a person."
  const turned: Cause[] = [];
  for (const { deed } of [...changes.order ?? [], ...changes.ends ?? []]) turned.push({ deed, does: yield* deedSlices(deed, table) });
  const alone = changes.alone ? [{ deed: changes.alone.deed, does: yield* deedSlices(changes.alone.deed, table) }] : [], causes = [...kinds, ...alone, ...turned, ...steps];
  if (!causes.length) return { ...changes, whole: [] };
  const sidesOf = (usable: (period: number) => boolean, since: number, counts: (index: number) => boolean) =>
    Int8Array.from({ length: size }, (_, index) => of[index] < 0 || !usable(of[index]) || !counts(index) ? -1 : of[index] < since ? 0 : 1);
  const timed = (index: number) => !Number.isNaN(seconds[index]);

  let origins: readonly ChangeOrigin[] = [];
  if (periods && whole) {
    const counted = new Set(periods.rows.filter((row) => !row.unfinished).map((row) => row.from)), since = when.periods.findIndex((period) => period.from === whole.from);
    if (since > 0) origins = yield* originsOf(seconds, sidesOf((at) => counted.has(when.periods[at].from), since, timed), causes, NAMED);
  }
  const share = function* (change: ShareChange, values: Float64Array, counts: (index: number) => boolean, among: readonly Cause[]): Slices<ShareChange> {
    const { group } = change, own = yield* originsOf(values, sidesOf((at) => change.periods[at].usable, change.at, (index) => counts(index) && (!group || group.holds(index))), among, NAMED);
    return explained(own) ? { ...change, origins: own } : change;
  };
  const told: ShareChange[] = [], kept: ShareChange[] = [], slower: PartChange[] = [];
  for (const change of changes.steps) told.push(kinds.length ? yield* share(change, Float64Array.from(yield* deedSlices(change.deed, table)), () => true, kinds) : change);
  for (const change of changes.targets) {
    const result = change.deed.kind === "target" ? results.find(({ target }) => change.deed.kind === "target" && target === change.deed.target) : undefined;
    kept.push(result ? yield* share(change, Float64Array.from(result.met, (met) => met === MET ? 1 : 0), (index) => result.met[index] !== OPEN && result.met[index] !== NOT_FOR, causes) : change);
  }
  for (const change of changes.parts) {
    const own = yield* originsOf(seconds, sidesOf((at) => change.periods[at].usable, change.at, (index) => timed(index) && change.group.holds(index)), causes.filter(({ deed }) => deed.kind !== "of" || deed.group !== change.group), NAMED);
    slower.push(own.length ? { ...change, origins: own } : change);
  }
  // Round LM-C106: a longer wait, by what each case is among all of them (value-changes.ts); an amount only by which cases come, as what they do follows from it.
  const value = function* (change: ValueChange, among: readonly Cause[]): Slices<ValueChange> {
    if (!among.length) return change;
    const ranks = yield* changeRankSlices(change, { table }, amounts, measure), { group } = change;
    const own = yield* originsOf(ranks, sidesOf((at) => change.periods[at].usable, change.at, (index) => !Number.isNaN(ranks[index]) && (!group || group.holds(index))), among.filter(({ deed }) => deed.kind !== "of" || deed.group !== group), NAMED);
    return explained(own) ? { ...change, origins: own } : change;
  };
  const times: ValueChange[] = [], worth: ValueChange[] = [];
  for (const change of changes.times) times.push(yield* value(change, causes));
  for (const change of changes.amounts) worth.push(yield* value(change, kinds));
  // Dearer freight is what goes further: that orders of one range of it are others than they were is no finding beside that.
  const own = ({ group, origins: from }: { group: CaseGroup | null; origins?: readonly ChangeOrigin[] }) => !(group && ranges.has(group) && explained(from ?? []));
  // Round LM-C129: how long cases take with a step in another's place is said where they are said to take longer for it.
  const said = [...origins, ...slower.flatMap(({ origins: from }) => from ?? [])], once = (change: ShareChange): ShareChange => change.replaces && change.takes && said.some(({ deed }) => deed === change.deed) ? { ...change, takes: null } : change;
  return { ...changes, whole: origins, steps: told.filter(own).map(once), targets: kept.filter(own), parts: slower.filter(own), times: times.filter(own), amounts: worth };
}
