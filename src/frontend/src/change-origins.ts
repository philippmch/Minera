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
import { lateByThen } from "./late-by-then";
import { MET, NOT_FOR, OPEN, type TargetResult } from "./case-target";
import { timeOf, type GroupOverview } from "./group-overview";
import { numbersOf } from "./number-list";
import type { LogCases } from "./over-time";
import type { PartChange } from "./part-changes";
import { deedSlices, orderIn, type CaseDeed, type ChangeOrigin, type ShareChange } from "./share-changes";
import { inChunks, type Slices } from "./slices";
import { ascending } from "./sorted";
import { middleOf } from "./timing-overview";
import { changeRankSlices, type ValueChange } from "./value-changes";
import type { SpanMeasure } from "./attribute-breakdown";
import type { CaseGroup } from "./case-groups";
import type { ChosenAmount } from "./case-amounts";

/** Changes named as the origin of one, at most, and the part of it each accounts for at least; of a share, most of it. */
const NAMED = 2, FIRST = 0.25, NEXT = 0.15, MOST = 0.5;
/** The part of the cases that go on with the step another one replaces, for them to say what would have changed without it. */
const STILL = 0.05;
/** Which cases come is told before what they do, unless that accounts for so much more. */
const KIND_FIRST = 0.7;

const explained = (origins: readonly ChangeOrigin[]) => origins.reduce((total, origin) => total + origin.of, 0) >= MOST;

/** What a change of the times and amounts is read from, and the parts that are ranges of an amount. */
interface ChangeSources { amounts: readonly ChosenAmount[]; measure: SpanMeasure; ranges: ReadonlySet<CaseGroup>; }
export interface Cause { deed: CaseDeed; does: Uint8Array; /** Round SV: the cases that could do it: of two steps in an order those with both. */ may?: Uint8Array; /** Round LM-C129: the step whose place this one took, and the cases that went through that. */ replaces?: number; did?: Uint8Array; /** Round SC: the part of the log whose cases do it more or less often. */ of?: CaseGroup; }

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
      if (cause.of) {
        const part = yield* withinPart(values, sides, cause.does, cause.of, told);
        if (part) parts.push({ cause, more: part.more, part: part.saved / all[1] });
        continue;
      }
      const cases = [0, 0], held = [0, 0], own = [0, 0], squares = [0, 0], was = [0, 0], still = [0, 0];
      yield* inChunks(size, (from, to) => { for (let index = from; index < to; index++) {
        const side = sides[index], does = cause.does[index];
        if (side < 0 || told[index] || cause.may?.[index] === 0) continue;
        cases[side]++; held[side] += does;
        if (cause.did && side && !does && cause.did[index]) { still[0]++; still[1] += values[index]; }
        if (cause.did) { if (side ? does : cause.did[index]) { was[side]++; own[side] += values[index]; squares[side] += values[index] * values[index]; } }
        else if (side) { own[does] += values[index]; squares[does] += values[index] * values[index]; }
      } });
      const others = cases[1] - held[1];
      // Held against the cases that went through the step before it: whoever goes through neither never came so far.
      if (cause.did) {
        if (sharesApart(held[0], cases[0], held[1], cases[1]) && meansDiffer(own[0], squares[0], was[0], own[1], squares[1], was[1])) {
          // Round SV: loans whose income a payroll link verifies since June wait for an underwriter since August like those that still hand in papers: what these wait longer too is not of the new step.
          const gained = own[1] / was[1] - own[0] / was[0], beyond = still[0] >= STILL * cases[1] ? own[1] / was[1] - still[1] / still[0] : gained;
          if (gained * beyond > 0) parts.push({ cause, more: true, part: cases[1] / all[1] * (held[1] / cases[1] - held[0] / cases[0]) * (Math.abs(beyond) < Math.abs(gained) ? beyond : gained) });
        }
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

/** How much longer than usual a step must take to come, and the part of the cases without it that wait as long, for it to come only of the waiting. */
const LATER_THAN = 1.5, AS_LONG = 0.1;
/**
 * Round SU: a shop's returns wait five days to be looked at in Leipzig since August, one before, and who waits that long asks where the money is: "18 hours of that come from
 * more cases going through “Customer asked”" had it the wrong way round. A step that comes long after the next one usually does, where many cases without it wait as long by now,
 * only follows from the wait. Papers asked for at once, or an approval nobody else waits for, do make a case longer.
 */
export function* followsWaiting(table: LogCases["table"], deed: CaseDeed, sides: Int8Array): Slices<boolean> {
  if (deed.kind !== "through") return false;
  const { offsets, steps, ends, ids, names } = table;
  const { step } = deed;
  if (yield* lateByThen(table, table.names.length, step, sides)) return true;
  const from = new Int32Array(names.length), came: number[][] = names.map(() => []);
  yield* inChunks(ids.length, (lower, upper) => { for (let index = lower; index < upper; index++) if (sides[index] === 1) {
    for (let at = offsets[index] + 1; at < offsets[index + 1]; at++) if (steps[at] === step) { from[steps[at - 1]]++; came[steps[at - 1]].push(ends[at] - ends[at - 1]); break; }
  } });
  const before = from.indexOf(Math.max(...from));
  if (came[before].length < ENOUGH) return false;
  const waits: [number[], number[]] = [[], []];
  yield* inChunks(ids.length, (lower, upper) => { for (let index = lower; index < upper; index++) if (sides[index] >= 0) {
    for (let at = offsets[index]; at < offsets[index + 1] - 1; at++) if (steps[at] === before) { if (steps[at + 1] !== step) waits[sides[index]].push(ends[at + 1] - ends[at]); break; }
  } });
  if (Math.min(waits[0].length, waits[1].length) < ENOUGH) return false;
  const own = middleOf(ascending(came[before]));
  return own >= LATER_THAN * middleOf(ascending(waits[0])) && waits[1].filter((wait) => wait >= own).length >= AS_LONG * waits[1].length;
}
/** The causes of a longer time without the steps that only follow from it. */
function* notFollowing(causes: readonly Cause[], table: LogCases["table"], sides: Int8Array): Slices<Cause[]> {
  const kept: Cause[] = [];
  for (const cause of causes) if (!(yield* followsWaiting(table, cause.deed, sides))) kept.push(cause);
  return kept;
}

/** Cases a mean is read from, at least. */
const ENOUGH = 30;
/**
 * Round SC: single houses are no longer surveyed since January, and since April an apartment house has its owners' consent two weeks sooner. "Since April
 * fewer of the cases go through “Survey”, so cases take 7.5 days less": whoever is still surveyed is an apartment house, and these take longer. So where it is
 * a part of the log that does a step more or less often, its cases are held against each other: those that do and those that do not, the ones from before the
 * change where all of them do now, or none. What it comes to for all the part's cases since then, in the unit of `values`; null where it makes no difference.
 */
function* withinPart(values: Float64Array, sides: Int8Array, does: Uint8Array, { holds }: CaseGroup, told: Uint8Array): Slices<{ saved: number; more: boolean } | null> {
  // Of each side, those that do not and those that do: how many, the sum of their values and of its squares.
  const cases = new Float64Array(4), sums = new Float64Array(4), squares = new Float64Array(4), rest = [0, 0], restSums = [0, 0];
  yield* inChunks(values.length, (from, to) => { for (let index = from; index < to; index++) {
    if (sides[index] < 0 || told[index]) continue;
    if (!holds(index)) { rest[sides[index]]++; restSums[sides[index]] += values[index]; continue; }
    const at = 2 * sides[index] + does[index];
    cases[at]++; sums[at] += values[index]; squares[at] += values[index] * values[index];
  } });
  const all = [cases[0] + cases[1], cases[2] + cases[3]], own = [0, 1].map((side) => cases[2 + side] >= ENOUGH ? 2 + side : side), [not, those] = own;
  if (!sharesApart(cases[1], all[0], cases[3], all[1]) || !meansDiffer(sums[those], squares[those], cases[those], sums[not], squares[not], cases[not])) return null;
  const change = cases[3] / all[1] - cases[1] / all[0];
  // Round SV: whoever still hands in papers is from before June, and since August all large loans wait for an underwriter: what became longer for the log's others too is not of the step.
  const apart = sums[those] / cases[those] - sums[not] / cases[not], from = Math.floor(not / 2), to = Math.floor(those / 2);
  const drift = from !== to && rest[0] >= ENOUGH && rest[1] >= ENOUGH ? restSums[to] / rest[to] - restSums[from] / rest[from] : 0, left = drift * apart > 0 ? apart - drift : apart;
  return left * apart > 0 ? { saved: all[1] * change * left, more: change > 0 } : null;
}

/** Of the cases on either side, the share that goes through a step where hardly any does, and where nearly all do. */
const HARDLY = 0.1, NEARLY = 0.8;
/**
 * Round LM-C137: a step that is new for all of them, or that none goes through any more. Since December every request for
 * access waits for an approval: beside those that go through it there is nobody left to hold them against, so the 4 days
 * more and the new step stood as two findings. What the times to and from such steps make up of the change is theirs.
 */
function* newStepOrigin({ offsets, steps, names, ids }: LogCases["table"], sides: Int8Array, shares: readonly ShareChange[], group: CaseGroup | null, at: number, gap: number, reasons: readonly { from: number | null; to: number; gap: number }[]): Slices<ChangeOrigin[]> {
  const asked = shares.filter((share) => share.deed.kind === "through" && !share.limit && (!share.group || share.group.id === group?.id && share.group.name.words === group?.name.words) && Math.abs(share.at - at) <= 1);
  if (!asked.length || !reasons.length) return [];
  const cases = [0, 0], through = [new Int32Array(names.length), new Int32Array(names.length)], seen = new Int32Array(names.length).fill(-1);
  yield* inChunks(ids.length, (from, to) => { for (let index = from; index < to; index++) {
    const side = sides[index];
    if (side < 0) continue;
    cases[side]++;
    for (let event = offsets[index]; event < offsets[index + 1]; event++) if (seen[steps[event]] !== index) { seen[steps[event]] = index; through[side][steps[event]]++; }
  } });
  // Longer with a new step, shorter without an old one.
  const [without, by] = gap > 0 ? [0, 1] : [1, 0], turned = (step: number | null) => step !== null && through[without][step] <= HARDLY * cases[without] && through[by][step] >= NEARLY * cases[by];
  const found = asked.find(({ deed }) => deed.kind === "through" && turned(deed.step)), part = reasons.reduce((total, reason) => total + (turned(reason.from) || turned(reason.to) ? reason.gap : 0), 0);
  return found && part / gap >= MOST ? [{ deed: found.deed, more: gap > 0, part, of: part / gap, ...(gap > 0 ? {} : { gone: true as const }) }] : [];
}

/** Round OB: what a change may come from; the steps' own only where something can come from them. */
export type ToldCause = Pick<ShareChange, "deed"> & Partial<Pick<ShareChange, "group" | "replaces" | "instead">>;
function* causesOf(told: readonly ToldCause[], table: LogCases["table"]): Slices<Cause[]> {
  const causes: Cause[] = [];
  for (const { deed, group, replaces, instead } of told) causes.push({ deed, does: yield* deedSlices(deed, table), ...(deed.kind === "order" ? { may: numbersOf(Uint8Array, table.ids.length, (_, index) => Number(orderIn(table, index, deed.step, deed.then) >= 0)) } : {}), ...(group && !(replaces && instead) ? { of: group } : {}), ...(replaces && instead ? { replaces: instead.step, did: yield* deedSlices({ kind: "through", step: instead.step }, table) } : {}) });
  return causes;
}
const sidesOf = ({ of }: CasePeriods, usable: (period: number) => boolean, since: number, counts: (index: number) => boolean) =>
  numbersOf(Int8Array, of.length, (_, index) => of[index] < 0 || !usable(of[index]) || !counts(index) ? -1 : of[index] < since ? 0 : 1);
/** A change in what cases do, with its origins among these. */
function* shareOrigins(change: ShareChange, values: Float64Array, counts: (index: number) => boolean, among: readonly Cause[], when: CasePeriods): Slices<ShareChange> {
  const { group } = change, own = yield* originsOf(values, sidesOf(when, (at) => change.periods[at].usable, change.at, (index) => counts(index) && (!group || group.holds(index))), among, NAMED);
  if (!explained(own)) return change;
  // Round SG: of one kind of case how many do it, and of the others (kindWithEffectTold).
  const [only] = own, cause = own.length === 1 && only.deed.kind === "of" ? among.find(({ deed }) => deed === only.deed) : undefined;
  if (!cause || group) return { ...change, origins: own };
  const sides = sidesOf(when, (at) => change.periods[at].usable, change.at, counts), cases = [0, 0], held = [0, 0];
  for (let index = 0; index < sides.length; index++) if (sides[index] === 1) { cases[cause.does[index]]++; held[cause.does[index]] += values[index]; }
  return { ...change, origins: [{ ...only, shares: [held[1] / cases[1], held[0] / cases[0]] }] };
}
/** Dearer freight is what goes further: that orders of one range of it are others than they were is no finding beside that. */
const isOwn = (ranges: ReadonlySet<CaseGroup>) => ({ group, origins }: { group: CaseGroup | null; origins?: readonly ChangeOrigin[] }) => !(group && ranges.has(group) && explained(origins ?? []));

/** The targets kept more or less often with where that comes from: apart from the rest, which is the same whatever the targets are. */
export function* targetOriginsSlices(targets: readonly ShareChange[], told: readonly ToldCause[], { table }: Pick<LogCases, "table">, when: CasePeriods, results: readonly TargetResult[], ranges: ReadonlySet<CaseGroup>): Slices<readonly ShareChange[]> {
  if (!told.length) return targets;
  const causes = yield* causesOf(told, table), kept: ShareChange[] = [];
  for (const change of targets) {
    const { deed } = change, result = deed.kind === "target" ? results.find(({ target }) => target === deed.target) : undefined;
    kept.push(result ? yield* shareOrigins(change, numbersOf(Float64Array, result.met, (met) => met === MET ? 1 : 0), (index) => result.met[index] !== OPEN && result.met[index] !== NOT_FOR, causes, when) : change);
  }
  return kept.filter(isOwn(ranges));
}

/** The findings with where each comes from: which cases come (`kinds`), or what more of them do (`steps`); and the origins of the whole log's longer or shorter cases. */
export function* withOriginsSlices<Changes extends { alone?: ShareChange; order?: readonly ShareChange[]; ends?: readonly ShareChange[]; kinds: readonly ShareChange[]; steps: readonly ShareChange[]; parts: readonly PartChange[]; times: readonly ValueChange[]; amounts: readonly ValueChange[] }>(changes: Changes, { table }: Pick<LogCases, "table">, when: CasePeriods, periods: GroupOverview | null, { amounts, measure, ranges }: ChangeSources): Slices<Changes & { whole: readonly ChangeOrigin[]; causes?: readonly ToldCause[] }> {
  const { seconds } = when, whole = periods?.change, own = isOwn(ranges);
  // Round LM-C115: "2.1 days of that come from more cases that go through without a person."
  const before = [...changes.kinds, ...(changes.alone ? [changes.alone] : []), ...changes.order ?? [], ...changes.ends ?? []].map(({ deed }): ToldCause => ({ deed }));
  const told = [...before, ...changes.steps.map(({ deed, group, replaces, instead }): ToldCause => ({ deed, ...(group && deed.kind === "through" ? { group } : {}), ...(replaces && instead ? { replaces, instead } : {}) }))];
  const causes = yield* causesOf(whole || changes.parts.length || changes.times.length ? told : before, table), kinds = causes.slice(0, changes.kinds.length);
  if (!causes.length) return { ...changes, whole: [], ...(told.length ? { causes: told } : {}) };
  const timed = (index: number) => !Number.isNaN(seconds[index]);

  let origins: readonly ChangeOrigin[] = [];
  if (periods && whole) {
    const counted = new Set(periods.rows.filter((row, at) => !row.unfinished && !whole.odd?.includes(at)).map((row) => row.from)), since = when.periods.findIndex((period) => period.from === whole.from);
    if (since > 0) {
      const sides = sidesOf(when, (at) => counted.has(when.periods[at].from), since, timed);
      origins = yield* originsOf(seconds, sides, yield* notFollowing(causes, table, sides), NAMED);
      if (!origins.length) origins = yield* newStepOrigin(table, sides, changes.steps, null, since, whole.mean[1] - whole.mean[0], whole.reasons.map(({ time, gap }) => ({ ...timeOf(periods, time), gap })));
    }
  }
  const shares: ShareChange[] = [], slower: PartChange[] = [];
  for (const change of changes.steps) shares.push(kinds.length ? yield* shareOrigins(change, Float64Array.from(yield* deedSlices(change.deed, table)), () => true, kinds, when) : change);
  for (const change of changes.parts) {
    const sides = sidesOf(when, (at) => change.periods[at].usable, change.at, (index) => timed(index) && change.group.holds(index));
    let own = yield* originsOf(seconds, sides, yield* notFollowing(causes.filter(({ deed }) => deed.kind !== "of" || deed.group !== change.group), table, sides), NAMED);
    if (!own.length) own = yield* newStepOrigin(table, sides, changes.steps, change.group, change.at, change.mean[1] - change.mean[0], change.reasons ?? []);
    slower.push(own.length ? { ...change, origins: own } : change);
  }
  // Round LM-C106: a longer wait, by what each case is among all of them (value-changes.ts); an amount only by which cases come, as what they do follows from it.
  const value = function* (change: ValueChange, among: readonly Cause[]): Slices<ValueChange> {
    if (!among.length) return change;
    const ranks = yield* changeRankSlices(change, { table }, amounts, measure), { group } = change;
    const sides = sidesOf(when, (at) => change.periods[at].usable, change.at, (index) => !Number.isNaN(ranks[index]) && (!group || group.holds(index))), others = among.filter(({ deed }) => deed.kind !== "of" || deed.group !== group);
    const own = yield* originsOf(ranks, sides, change.value.kind === "time" ? yield* notFollowing(others, table, sides) : others, NAMED);
    return explained(own) ? { ...change, origins: own } : change;
  };
  const times: ValueChange[] = [], worth: ValueChange[] = [];
  for (const change of changes.times) times.push(yield* value(change, causes));
  for (const change of changes.amounts) worth.push(yield* value(change, kinds));
  // Round LM-C129: how long cases take with a step in another's place is said where they are said to take longer for it.
  const said = [...origins, ...slower.flatMap(({ origins: from }) => from ?? [])], once = (change: ShareChange): ShareChange => change.replaces && change.takes && said.some(({ deed }) => deed === change.deed) ? { ...change, takes: null } : change;
  return { ...changes, whole: origins, steps: shares.filter(own).map(once), parts: slower.filter(own), times: times.filter(own), amounts: worth, causes: told };
}
