// Round LM-C103: what the cases do more or less often than they did.
//
// "Orders are reopened more often since October", "nobody approves them by hand any more", "the north keeps its promise
// less often than in spring": such changes need not make a case longer, so nothing told of them, and it took a look at
// every step month by month to find one. Each step (gone through, or done more than once) and each target is looked at
// here by the periods the cases started in, in all cases and in every part of them.
//
// A case that still runs may yet get to a step, and one the log's time frame cuts at its start had done some before: the
// first count against what is told (a step is taken less often only if they all get to it yet), the second are left out.
import type { SetDelay } from "./set-delays";
import { moreAfterText, type MoreAfter } from "./change-hands";
import { asSoonSlices, BEFORE, shareHoldsSlices, SINCE, statusAsSoonSlices, type AsSoon, type Doing, type SideOf } from "./as-soon";
import { kindColumns, saysOutcome } from "./case-columns";
import { errorsAmong } from "./chance";
import type { CaseGroup } from "./case-groups";
import type { LastDone } from "./last-done";
import { MET, NOT_FOR, OPEN, RUNNING, targetDoes, targetGoal, type CaseTarget, type TargetResult } from "./case-target";
import { looksLikeDate } from "./csv-column-guess";
import { inFull, meansDiffer, sharesApart, texts, type ComparisonText, type GroupName, type Told } from "./compare";
import { changePoint, type ChangePoint } from "./group-overview";
import { leastGap } from "./least-gap";
import { BY_ITSELF, A_FEW, FEWEST, hardlyBefore, sinceWords, TO_COME, UNFINISHED, type CasePeriods, type LogPart } from "./log-parts";
import { numbersOf } from "./number-list";
import { besideOddPeriod, oddPeriods, oddText, type PeriodRow } from "./odd-period";
import type { LogCases } from "./over-time";
import { shareText } from "./share-words";
import { sameEndSlices } from "./same-ends";
import { lateByThen } from "./late-by-then";
import { partOrderSlices } from "./part-orders";
import { newSinceSlices } from "./new-steps";
import { hadBegunBefore, onlyOtherKinds } from "./value-after";
import { inChunks, type Slices } from "./slices";

/** What a case does or does not: goes through a step, does it more than once, or keeps a target; round LM-C105: or is one with a column's value; round LM-C115: or goes through without staff (system-work.ts; `words`: "without a person"), or does `step` before `then`; round LM-C123: or goes no further than a step (`ends`). */
export type CaseDeed = { kind: "ends"; step: number; /** Nearly every case that comes to the step ends there: "end with", not "go no further than". */ last?: boolean } | { kind: "order"; step: number; then: number } | { kind: "alone"; words: string; holds: (index: number) => boolean } | { kind: "through"; step: number } | { kind: "again"; step: number; /** Round LM-C138: so many times or more, where most do it more than once anyway (three reviews); not given: more than once. */ times?: number } | { kind: "next"; /** Round LM-C138: of the cases that come to `after`, those that go right on to `step` (onward-changes.ts). */ step: number; after: number; /** Round LM-C208: others come to it later on, so that it is said that these go there at once. */ straight?: true } | { kind: "target"; target: CaseTarget } | { kind: "of"; group: CaseGroup };

/** Round LM-C105: what part of a change comes from more (or fewer) cases doing something else since then, in the change's own measure. */
export interface ChangeOrigin { deed: CaseDeed; /** Round LM-C129: the step whose place the deed's took. */ replaces?: number; more: boolean; part: number; /** Of the whole change; over 1 where something else went the other way. */ of: number; /** Round LM-C137: a step none of them goes through any more: the times to and from it say nothing more. */ gone?: true; /** Round SG: of a share that comes from one kind of case alone: how many of these do it since then, and of the others. */ shares?: readonly [those: number, others: number]; }

export interface ShareChange {
  deed: CaseDeed;
  /** The part of the cases it is told of; null: all of them. */
  group: CaseGroup | null;
  since: GroupName;
  /** The first day of the period it is since. */
  from: string;
  /** The cases before and from then on, how many of them do it, and the same of all other cases. */
  cases: readonly [number, number];
  held: readonly [number, number];
  others: { cases: readonly [number, number]; held: readonly [number, number] } | null;
  /** The step they go through less often in its place, or more often in place of this one: cases before and from then on. */
  instead: { step: number; held: readonly [number, number] } | null;
  periods: readonly { name: string; cases: number; held: number; usable: boolean; /** Round SU: an odd period of all cases, which the figures leave out. */ odd?: true }[];
  at: number;
  /** The cases from then on that make the difference: those that do it where more do, else those that do not. */
  behind: Int32Array;
  /** Round LM-C104: how long the finished cases started from then on take on average that do it, and those that do not, where that is not the same. */
  takes?: readonly [number, number] | null;
  /** Round LM-C266: the step both sides of `takes` come to, where the others that never got so far would have made up the difference. */
  takesTo?: number;
  /** Round LM-C266: what else changed with it, where (nearly) every case does it since then, or none does: no others are left to say whether that comes of it. */
  along?: { deed: CaseDeed; shares: readonly [number, number] };
  /** Round LM-C105: which other change it comes from. */
  origins?: readonly ChangeOrigin[];
  /** Round LM-C115: of two steps that changed places, the one that moved. */
  moved?: number;
  /** Round LM-C115: of cases that go through without staff: the step systems do more often since then, and its shares. */
  systems?: { step: number; shares: readonly [number, number] };
  /** Round LM-C128: the step is for the cases on one side of a limit, which moved then (limit-changes.ts): the column, the range since, the month in words, and the ranges before. */
  limit?: { key: string; range: string; since: string; /** Round LM-C138: null where the step came with its limit. */ before: string | null; /** Round LM-C254: the step the same cases go on to. */ twin?: number;
    /** Round LM-C129: the numbers between a limit and the one before it, and the period and month it moved in (null: the one the change is since). */
    moves: readonly { low: number; high: number; at: number; since: string | null }[];
    /** Round LM-C129: the ranges it spares since then, or no longer does, whose cases take less, or more, time for it. */
    spared?: readonly { words: string; since: string | null; mean: readonly [number, number] }[] };
  /** Round LM-C191: of fewer cases that come to a step, the ones they go no further than instead, and how many do, before and since. */
  stops?: readonly { step: number; shares: readonly [number, number] }[];
  /** Round LM-C213: the step stopped coming before the log ends (last-done.ts). */
  lastDone?: LastDone;
  /** Round LM-C138: the part of the cases all of it lies in, and its shares before and since. */
  within?: { group: CaseGroup; shares: readonly [number, number] };
  /** Round LM-C267: or the part it shows most in, where the others changed as well. */
  above?: { group: CaseGroup; shares: readonly [number, number] };
  /** Round LM-C166: of cases that leave off at a step on the way: the share that gets to its last step, before and since. */
  reach?: { step: number; shares: readonly [number, number] };
  /** Round SF: of a change dated by when the cases came to `reached` (since-they-did.ts): the period it is since among those they started in, and these. */
  began?: { at: number; names: readonly string[] };
  /** Round SZ: the step comes another set number of days after this one since then (set-delays.ts). */
  delay?: SetDelay;
  /** Round LM-C190: the periods are those the cases came to this step in, not those they started in. */
  reached?: number;
  /** Round LM-C261: after whose work it comes more often since then, where that is nearly all of it (change-hands.ts). */
  after?: MoreAfter;
  /** Round LM-C129: the step took the place of `instead`, which hardly a case goes through any more. */
  replaces?: true;
  /** Round LM-C302: of some periods since then many cases still run and may yet do it: they count as cases that do not. */
  atLeast?: true;
}

/** Standard errors a change of all cases and one of a part must have at least, and findings about the steps at most. */
const ERRORS = 4, PART_ERRORS = 4.5, TOLD = 3;
/**
 * Round LM-C194: a part known to do something more often than the others, whenever its cases started, is asked since when. That
 * 27% of the cases from Graz are appealed against, 9% of the others, was told, and not that it was 9% there too until June: that
 * question was one of the thousand asked of every part at every step. It is one of a few: `SPLITS` places to part the periods for each.
 */
const SPLITS = 10, ERRORS_SINCE = 3;
const ASKED_SINCE: ReadonlySet<CaseDeed["kind"]> = new Set(["through", "again", "ends", "target"]);
/** Of a change in one part of the cases, how much of it there may be among the others for it to lie there alone, and the part of all the cases' change it must account for. */
const ELSEWHERE = 0.25, MOST_OF_IT = 0.75;
/** Round LM-C266: the part of the cases a step has at least, before and since, for it neither to have come nor to have gone with another. */
const STILL_THERE = 0.02;
/** And of the cases of either side, the part that must be left without the change told for them to say whether another comes of it. */
const FEW_LEFT = 0.15;
/** Cases that do it, on the side where more do. */
const HOLDERS = 10;
/**
 * Round LM-C302: up to this part of a period's cases may still come to a step for a rise to be seen in it. Weaknesses a scanner finds are
 * put right after seven weeks, but since August one in four is let pass within ten days: as a fifth of those found in September were
 * still open in December, nothing was told of it. Those that may yet count as cases that do not: more do it all the same.
 */
const MAY_YET = 0.3, SEEN_EARLY: ReadonlySet<CaseDeed["kind"]> = new Set(["through", "again"]);

/** Whether a change of shares is worth telling: five points or more, and a quarter more or fewer of those that do it, or do not. */
export const wide = (before: number, after: number) => { const gap = Math.abs(after - before); return gap >= 0.05 && gap >= 0.25 * Math.min(before, after, 1 - before, 1 - after); };

/** Round SU: what hardly a case did and some do since then is a change though they are few: one in twenty refunds of a payment service was paid twice since a release in May, none before, and nothing was told of it. */
export const AS_GOOD_AS_NONE = 0.001;
const SOME = 0.02;
const wideFor = ({ kind }: CaseDeed) => kind !== "again" ? wide : (before: number, after: number) => wide(before, after) || before <= AS_GOOD_AS_NONE && after >= SOME;

/** Deeds looked at together, each case's as places among `deeds`. */
export interface Deeds {
  deeds: readonly CaseDeed[];
  /** Whether a case counts, and whether it may still do what it has not. */
  counts: (index: number) => boolean;
  open: (index: number) => boolean;
  visit: (index: number, does: (deed: number) => void) => void;
  /** Round NL: the same as lists, where there are any: case `c` does does[until[c]] up to does[until[c + 1]]. */
  lists?: { until: Int32Array; does: Int32Array };
  /** Round LM-C124: whether a case that is over may do it after all, so that recent periods say nothing yet. */
  later?: true;
  /** Round LM-C124: how early in a case a deed is done, on average: of those that change together the first is told. */
  place?: (deed: number) => number;
  /** Round LM-C137: whether the deed says nothing of a part's cases: every one with Hall 3 is of Hall 3, and none of Hall 1. */
  idle?: (deed: number, part: LogPart) => boolean;
  /** Round LM-C137: whether it is known of a case that still runs: the hall an order is for stands in its first row, so the last months count. */
  known?: (deed: number) => boolean;
  /** Round LM-C138: how many deeds are looked at in all, where these are some of them. */
  among?: number;
  /** Round LM-C138: the column a deed is a value of. */
  by?: (deed: number) => string;
  /**
   * Round LM-C189: the step each case is at last, and which deeds (`step * deeds + deed`) may still come from there.
   * Refusals come in the first week and customers wait a month for the rest: that four in ten are refused since October was
   * told in January, once the cases of October were over.
   */
  ahead?: { at: Int32Array; may: Uint8Array; /** How likely each case that is over goes on after all from its last step, and is one of others the file does not have. */ goOn?: Float32Array; missing?: Float32Array };
  /** Round LM-C137: what changed among all cases is told before what did in a part of them, and of all of them: that a third of the cases are of another kind says more than whose they mostly are. */
  wholeFirst?: true;
  /** Round OX: the cases it is asked of again, with those from before read as soon after they began (or came to the step `from`) as the file was made after the later ones; and of which deeds: a customer's country is the same on any day, a status is not. */
  soon?: { table: LogCases["table"]; end: number | undefined; from?: number; of?: (deed: number) => boolean };
  /** Round SR: the place among a case's events of the first one that does it, NO_CASE_EVENT without one (value-after.ts). */
  firstAt?: (deed: number, index: number) => number;
}

/** No event of a case. */
export const NO_CASE_EVENT = -1;
/** Cases by period, those still open, and for each deed (`deed * periods + period`) those that do it, those of them still open, those that have not and may yet, and how many of those over may after all. */
export interface Tally { all: Float64Array; open: Float64Array; held: Float64Array; heldOpen: Float64Array; yet: Float64Array; coming: Float64Array; }

const sum = (values: ArrayLike<number>, places: readonly number[]) => { let total = 0; for (const at of places) total += values[at]; return total; };

export function* tallySlices({ deeds, counts, open, visit, lists, ahead }: Deeds, { periods, of }: CasePeriods, told: Uint8Array, members: Int32Array | null): Slices<Tally> {
  const count = periods.length, { until, does } = lists ?? {}, found: Tally = { all: new Float64Array(count), open: new Float64Array(count), held: new Float64Array(count * deeds.length), heldOpen: new Float64Array(count * deeds.length), yet: new Float64Array(count * deeds.length), coming: new Float64Array(count * deeds.length) };
  let at = 0, still = false;
  const take = (deed: number) => { found.held[deed * count + at]++; if (still) found.heldOpen[deed * count + at]++; };
  // Round NW: what a case adds to stands side by side, by its period and whether it is still open first, and is added up at the end.
  const room = until ? new Float64Array(2 * found.held.length) : null, standing = ahead ? new Float64Array(ahead.may.length / deeds.length * count) : null, going = standing && ahead!.goOn ? new Float64Array(standing.length) : null;
  yield* inChunks(members?.length ?? of.length, (from, to) => {
    for (let place = from; place < to; place++) {
      const index = members ? members[place] : place;
      at = of[index];
      if (at < 0 || told[index] || !counts(index)) continue;
      still = open(index);
      found.all[at]++;
      if (still) {
        found.open[at]++;
        if (ahead && standing && ahead.at[index] >= 0) { const step = ahead.at[index]; standing[step * count + at]++; visit(index, (deed) => { if (ahead.may[step * deeds.length + deed]) found.yet[deed * count + at]--; }); }
      } else if (going && ahead!.at[index] >= 0) going[ahead!.at[index] * count + at] += ahead!.goOn![index];
      if (until && does && room) for (let next = until[index], row = (2 * at + (still ? 1 : 0)) * deeds.length; next < until[index + 1]; next++) room[row + does[next]]++;
      else visit(index, take);
    }
  });
  if (room) for (let deed = 0; deed < deeds.length; deed++) for (let at = 0; at < count; at++) { const cell = deed * count + at, open = room[(2 * at + 1) * deeds.length + deed]; found.held[cell] = room[2 * at * deeds.length + deed] + open; found.heldOpen[cell] = open; }
  for (let deed = 0; deed < deeds.length; deed++) for (let at = 0; at < count; at++) {
    const cell = deed * count + at;
    if (!ahead || !standing) found.yet[cell] = found.open[at] - found.heldOpen[cell];
    else for (let step = 0; step * count < standing.length; step++) if (ahead.may[step * deeds.length + deed]) { found.yet[cell] += standing[step * count + at]; if (going) found.coming[cell] += going[step * count + at]; }
  }
  return found;
}

export const less = (whole: Tally, own: Tally): Tally => { const without = (key: keyof Tally) => whole[key].map((value, at) => value - own[key][at]); return { all: without("all"), open: without("open"), held: without("held"), heldOpen: without("heldOpen"), yet: without("yet"), coming: without("coming") }; };

/** The periods nothing can be said of yet, whatever the deed. Round LM-C189: where it is known what may still come of each case, those only of which the file lacks the cases that are not over; a file that has them marked as running lacks none. */
function* recentOf({ later, ahead, open }: Deeds, { recent, of }: CasePeriods, { all, open: running }: Tally): Slices<readonly boolean[] | undefined> {
  if (!later || !ahead?.goOn || !ahead.missing) return later ? recent : undefined;
  const { missing } = ahead, lacking = new Float64Array(all.length);
  yield* inChunks(of.length, (from, to) => { for (let index = from; index < to; index++) if (of[index] >= 0 && !open(index)) lacking[of[index]] += missing[index]; });
  return Array.from(lacking, (sum, at) => sum >= TO_COME * Math.max(1, all[at]) && running[at] < 0.5 * sum);
}

interface Candidate { deed: number; part: LogPart | null; before: number[]; after: number[]; gap: number; weight: number; usable: number[]; /** Round SU: left out of `usable` (odd-period.ts). */ odd: readonly number[]; own: Tally; rest: Tally | null; /** Round LM-C194: whether it is only told as its part is known to differ, and by a change of this many standard errors. */ since?: (errors: number) => boolean; /** Round LM-C302: seen only with periods many of whose cases may yet do it. */ early?: true; }

/** Round ST: how far off their usual share the others must be in a period for it to be an odd one (odd-period.ts). */
const A_SPELL = 0.05;
/** Round LM-C305: how near what more cases do must come to what fewer do, and how sure it must be beside that, for it to be told in its place. */
const AS_MANY_MORE = 0.25, NEARLY_AS_SURE = 0.7;
/** What cases do more or less often since some period, the clearest first: `most` findings at most, none that the ones before it explain. */
export function* changesOf(deeds: Deeds, parts: readonly LogPart[], when: CasePeriods, most: number, least = ERRORS): Slices<ShareChange[]> {
  const count = when.periods.length, size = when.of.length, told = new Uint8Array(size), within = new Map<number, Uint8Array>(), found: ShareChange[] = [], { among = deeds.deeds.length } = deeds;
  const wholeErrors = Math.max(least, errorsAmong(3 * among)), partErrors = Math.max(PART_ERRORS, errorsAmong(3 * among * parts.length));
  const whole = yield* tallySlices(deeds, when, told, null);
  const recent = yield* recentOf(deeds, when, whole);
  let candidates: Candidate[] = [], differing = 0, short: { key: string; sideOf: SideOf; cases: AsSoon | null } | null = null;
  const differ = (own: Tally, rest: Tally, deed: number, usable: readonly number[]) => {
    if (!ASKED_SINCE.has(deeds.deeds[deed].kind)) return false;
    const of = (tally: Tally): [number, number] => [usable.reduce((total, at) => total + tally.held[deed * count + at], 0), sum(tally.all, usable)], [held, cases] = of(own), [beside, others] = of(rest);
    return Math.min(cases, others) >= FEWEST && wide(held / cases, beside / others) && sharesApart(held, cases, beside, others, partErrors);
  };
  // Round SU: the periods in which all others did it far more or less often than before and after.
  const oddOf = (others: Tally, deed: number, usable: readonly number[]): number[] => {
    const timed = usable.map((at) => others.all[at]), held = usable.map((at) => others.held[deed * count + at]);
    const odd = timed.some((cases) => cases < FEWEST) ? [] : oddPeriods({ timed, sums: held, squares: held }, () => A_SPELL);
    return usable.length - odd.length < 4 ? [] : odd.map((at) => usable[at]);
  };
  for (const part of [null, ...parts]) {
    const own = part ? yield* tallySlices(deeds, when, told, part.cases) : whole, rest = part ? less(whole, own) : null, errors = part ? partErrors : wholeErrors;
    const settled = ({ all, yet, coming }: Tally, deed: number, at: number, bar: number) => yet[deed * count + at] < bar * Math.max(1, all[at]) && !recent?.[at] && !(deeds.ahead?.goOn && coming[deed * count + at] >= TO_COME * Math.max(1, all[at]));
    // Round LM-C298: whether a manuscript is turned down stands in its row once it is: of those handed in since October all that were had not even been reviewed.
    const every = when.periods.map((_, at) => at).filter((at) => whole.all[at] > 0 && !(part?.toCome && whole.open[at] >= UNFINISHED * whole.all[at])), over = (deed: number, bar = UNFINISHED) => every.filter((at) => settled(own, deed, at, bar) && (!rest || settled(rest, deed, at, bar)));
    const enough = (usable: readonly number[]) => usable.length >= 4 && sum(own.all, usable) >= 2 * FEWEST;
    if (!enough(every)) continue;
    for (let deed = 0; deed < deeds.deeds.length; deed++) {
      const known = deeds.known?.(deed) ?? false, settledOnes = known ? every : over(deed);
      if (part && deeds.idle?.(deed, part)) continue;
      let counted = false;
      // Round LM-C302: `early`: where nothing changed in the periods that are over, only what comes more often in those that nearly are.
      for (const early of known || !SEEN_EARLY.has(deeds.deeds[deed].kind) ? [false] : [false, true]) {
        const ready = early ? over(deed, MAY_YET) : settledOnes, odd = oddOf(rest ?? whole, deed, ready), usable = odd.length ? ready.filter((at) => !odd.includes(at)) : ready, all = usable.map((at) => own.all[at]);
        if (!enough(usable) || early && ready.length === settledOnes.length) continue;
        const does = usable.map((at) => own.held[deed * count + at]), total = does.reduce((one, other) => one + other, 0);
        // Where more do it, those still open count as cases that do not; where fewer do, as cases that do.
        const might = known ? does : usable.map((at, place) => does[place] + own.yet[deed * count + at]);
        if (might.reduce((one, other) => one + other, 0) < HOLDERS || total === sum(own.all, usable)) continue;
        // Round SR: the last period speaks by itself only where no later one that is nearly over says more.
        const last = !known && !early && over(deed, MAY_YET).length > ready.length ? null : "either";
        const splitBy = (errors: number) => {
          const among = (find: (does: readonly number[], fewer: boolean) => ChangePoint | null) => { const more = find(does, false), fewer = more && more.mean[1] > more.mean[0] ? null : find(might, true); return more && more.mean[1] > more.mean[0] ? more : fewer && fewer.mean[1] < fewer.mean[0] ? fewer : null; };
          const parting = ({ timed, sums, squares }: PeriodRow) => changePoint(timed, sums, squares, errors, wideFor(deeds.deeds[deed]), last);
          // Round ST: or beside the others, where these had an odd month.
          return among((held) => parting({ timed: all, sums: held, squares: held })) ?? (rest && usable.every((at) => rest.all[at] >= FEWEST) ? among((held, fewer) => besideOddPeriod({ timed: all, sums: held, squares: held }, usable.map((at) => shareOf(rest, deed, [at], fewer)), () => A_SPELL, 1, parting)) : null);
        };
        const differs = rest !== null && differ(own, rest, deed, usable), sure = splitBy(errors), split = sure ?? (differs ? splitBy(ERRORS_SINCE) : null);
        if (differs && !counted) { differing++; counted = true; }
        if (!split || Math.min(...split.cases) < FEWEST || Math.max(split.mean[0] * split.cases[0], split.mean[1] * split.cases[1]) < HOLDERS) continue;
        const before = usable.slice(0, split.at), after = usable.slice(split.at), gap = split.mean[1] - split.mean[0];
        if (early && gap < 0) continue;
        // Two of 87 cases say less of how rare a thing was than their own spread has it: that of both sides together counts too.
        const apart = (errors: number) => sharesApart(split.mean[0] * split.cases[0], split.cases[0], split.mean[1] * split.cases[1], split.cases[1], errors, deeds.deeds[deed].kind === "again" && split.mean[0] <= AS_GOOD_AS_NONE ? SOME : undefined), certain = sure !== null && apart(errors);
        if (!certain && !(differs && apart(ERRORS_SINCE))) continue;
        const spread = split.mean.reduce((total, share, side) => total + share * (1 - share) / split.cases[side], 0);
        let weight = Math.abs(gap) / Math.sqrt(spread);
        if (rest) {
          const cases = [sum(rest.all, before), sum(rest.all, after)], shares = [shareOf(rest, deed, before, gap < 0), shareOf(rest, deed, after, gap < 0 || early)];
          if (Math.min(...cases) < FEWEST) continue;
          const beside = shares[1] - shares[0];
          weight = Math.abs(gap - beside) / Math.sqrt(spread + shares.reduce((total, share, side) => total + share * (1 - share) / cases[side], 0));
          // As for durations: the others changed less than half as much, and by less beyond chance.
          if (Math.sign(gap) * beside >= 0.5 * Math.abs(gap) || weight < BY_ITSELF) continue;
        }
        candidates.push({ deed, part, before, after, gap, weight, usable, odd, own, rest, ...(certain ? {} : { since: apart }), ...(early ? { early } : {}) });
        break;
      }
    }
    yield;
  }
  if (differing) { const errors = errorsAmong(SPLITS * differing); candidates = candidates.filter(({ since }) => !since || since(errors)); }
  /** How far the share of other cases went the same way as a finding. */
  const change = (tally: Tally, { deed, gap, before, after }: Candidate) => Math.sign(gap) * (shareOf(tally, deed, after, gap < 0) - shareOf(tally, deed, before, gap < 0));
  // What more cases do says more than what fewer do in its place, a step they come to more than one they come back to.
  // Round LM-C133: of fewer, too: "Appointment missed" says why appointments were booked again.
  const telling = ({ deed, gap, weight }: Candidate) => weight * (1 + (gap > 0 ? 0.03 : 0) + (deeds.deeds[deed].kind === "again" ? 0 : 0.02));
  const clearest = (among: readonly Candidate[]) => among.reduce<Candidate | null>((best, item) => !best || telling(item) > telling(best) ? item : best, null);
  // Round SU: refunds are paid twice since May, 4% of those by PayPal and none before: what never happened is told beside however many things that changed more.
  const unheardOf = ({ deed, before, after, own, gap }: Candidate) => deeds.deeds[deed].kind === "again" && gap > 0 && shareOf(own, deed, before) <= AS_GOOD_AS_NONE && shareOf(own, deed, after) >= SOME;
  while (found.length <= most && candidates.length) {
    // Round LM-C302: what is known for good comes before what cases still open may yet change.
    const sure = candidates.filter(({ early }) => !early), pool = sure.length ? sure : candidates;
    const first = clearest(deeds.wholeFirst && pool.some(({ part }) => !part) ? pool.filter(({ part }) => !part) : pool)!;
    // A part that changed by itself makes the whole log change a little: it is the part that is told.
    const alone = deeds.wholeFirst && !first.part ? [] : pool.filter((item) => item.deed === first.deed && item.rest && Math.sign(item.gap) === Math.sign(first.gap) && change(item.rest, item) < ELSEWHERE * Math.abs(item.gap));
    const strongest = clearest(alone) ?? pool.find((item) => item.deed === first.deed && !item.part) ?? first;
    // What is asked back is received and refunded: of steps as many more cases go through since then, the one they come to first.
    const { place } = deeds, nearest = !place ? strongest : pool.filter((item) => item.part === strongest.part && deeds.deeds[item.deed].kind === deeds.deeds[strongest.deed].kind && item.after[0] === strongest.after[0] && Math.abs(item.gap - strongest.gap) <= 0.1 * Math.abs(strongest.gap) && item.weight >= 0.9 * strongest.weight)
      .reduce((one, item) => place(item.deed) < place(one.deed) ? item : one, strongest);
    // Round LM-C305: "79% go through “Request Sent”, 95% before; 21% go through “Cancelled by ILL Staff”, 5% before": the news is what as many more cases come to instead.
    const best = clearest(nearest.gap < 0 && deeds.deeds[nearest.deed].kind === "through" ? pool.filter((item) => item.part === nearest.part && deeds.deeds[item.deed].kind === "through" && item.gap > 0 && item.after[0] === nearest.after[0] && Math.abs(item.gap + nearest.gap) <= AS_MANY_MORE * -nearest.gap && item.weight >= NEARLY_AS_SURE * nearest.weight) : []) ?? nearest;
    if (best.part && deeds.firstAt && (hadBegunBefore(best.part, deeds.firstAt, best.deed) || onlyOtherKinds(best.part, best, deeds, when)) || !(yield* holds(best))) { candidates = candidates.filter((item) => item !== best); continue; }
    const there = best.part ? null : yield* whereOf(best), latest = new Uint8Array(size), finding = yield* described(best, deeds, when, latest);
    yield* inChunks(size, (from, to) => { for (let index = from; index < to; index++) if (latest[index]) told[index] = 1; });
    found.push(there ? { ...finding, within: { group: there.part.group, shares: there.shares } } : finding);
    if (found.length > most) break;
    if (found.length === most && !candidates.some((item) => item !== best && item.deed !== best.deed && unheardOf(item))) break;
    // Whoever does what is told does whatever goes with it: another finding must hold for the other cases as well.
    // Round LM-C117: of the same deed it must hold outside the parts it was told of: a take-home assignment only engineers got,
    // and nobody gets any more, was told of the engineers, of those recommended by a colleague, and of all applicants.
    let along: Candidate | null = null;
    const left: Candidate[] = [], tallies = new Map<LogPart | null, Tally>(), outside = new Map<LogPart | null, Tally>(), apart = new Map<LogPart | null, Tally>(), inside = best.part ? within.get(best.deed) ?? new Uint8Array(size) : null;
    if (best.part && inside) { for (const index of best.part.cases) inside[index] = 1; within.set(best.deed, inside); }
    // And that fewer of the copper orders are from the West is the same once more, read the other way.
    const column = best.part ?? there?.part, both = deeds.by && column ? [deeds.by(best.deed), column.by] : null;
    for (const item of candidates) {
      if (item === best || both && item.part && both.includes(item.part.by) && both.includes(deeds.by!(item.deed))) continue;
      if (inside && item.deed === best.deed) {
        let rest = outside.get(item.part);
        if (!rest) outside.set(item.part, rest = yield* tallySlices(deeds, when, inside, item.part?.cases ?? null));
        if (Math.min(sum(rest.all, item.before), sum(rest.all, item.after)) < HOLDERS || change(rest, item) < 0.5 * Math.abs(item.gap)) continue;
      }
      let others = tallies.get(item.part);
      if (!others) tallies.set(item.part, others = yield* tallySlices(deeds, when, told, item.part?.cases ?? null));
      const besideLatest = function* () { let own = apart.get(item.part); if (!own) apart.set(item.part, own = yield* tallySlices(deeds, when, latest, item.part?.cases ?? null)); return own; };
      // Round LM-C302: with more emergencies among the changes fewer are normal ones: of another value of the column it is told only what the others show as surely by themselves.
      const turned = deeds.by && Math.sign(item.gap) !== Math.sign(best.gap) && deeds.by(item.deed) === deeds.by(best.deed), sides = [item.before, item.after].map((side) => [sum(others!.held, side.map((at) => item.deed * count + at)), sum(others!.all, side)] as const);
      if (Math.min(sides[0][1], sides[1][1]) >= HOLDERS && change(others, item) >= 0.5 * Math.abs(item.gap) && (!turned || sharesApart(...sides[0], ...sides[1], item.part ? partErrors : wholeErrors)) || item.part && byItself(item, yield* besideLatest())) left.push(item);
      else if ([item.before, item.after].some((side) => sum(others!.all, side) < Math.max(HOLDERS, FEW_LEFT * sum(item.own.all, side))) && goesAlong(item, best, finding) && (!along || telling(item) > telling(along))) along = item;
    }
    if (along && found.length < most && (yield* holds(along))) found[found.length - 1] = { ...found[found.length - 1], along: { deed: deeds.deeds[along.deed], shares: [shareOf(along.own, along.deed, along.before, along.gap < 0), shareOf(along.own, along.deed, along.after, along.gap < 0)] } };
    candidates = found.length < most ? left : left.filter(unheardOf);
  }
  return found;

  /**
   * Round LM-C266: a surgery sends no reminders since September, and 19% of the appointments are missed since then, 7% before. As no case has a
   * reminder any more there is none to hold the others against, and nothing was said of the appointments. What came with the step, or went with it, is no news:
   * fewer contracts are signed where fewer applications are approved. Told is what went the other way.
   */
  function goesAlong(item: Candidate, best: Candidate, { instead }: ShareChange): boolean {
    const [own, main] = [deeds.deeds[item.deed], deeds.deeds[best.deed]];
    if (item.early || main.kind !== "through" || own.kind !== "through" && own.kind !== "again" || own.step === main.step || instead?.step === own.step || Math.sign(item.gap) === Math.sign(best.gap) || item.part !== best.part || Math.abs(item.after[0] - best.after[0]) > 1) return false;
    const since = shareOf(best.own, best.deed, best.after);
    return (best.gap < 0 ? since : 1 - since) <= FEW_LEFT && Math.min(...[item.before, item.after].map((side) => shareOf(item.own, item.deed, side))) >= STILL_THERE;
  }

  /**
   * Round TB: smart meters send their reading, so fewer cases are asked for one since June, and nobody who withdraws is asked at all: among the others there is no withdrawal, and that 21% instead
   * of 6% of the contracts signed at the door are withdrawn since April was left out as what goes with it. A part's change is its own where much more of it is left than the other one makes of it:
   * were it as frequent as before among the cases that do what was told, and among those that do not.
   */
  function byItself(item: Candidate, others: Tally): boolean {
    const { own, deed, before, after, gap, part } = item;
    if (!part || deeds.deeds[deed].kind !== "through") return false;
    const [was, is] = [before, after].map((side) => {
      const fewer = gap < 0, cases = sum(own.all, side), beside = sum(others.all, side), held = shareOf(own, deed, side, fewer) * cases, among = beside ? shareOf(others, deed, side, fewer) * beside : 0;
      return { cases, held, beside, among };
    });
    if (Math.min(was.beside, was.cases - was.beside) < FEWEST) return false;
    const does = (was.held - was.among) / (was.cases - was.beside), doesNot = was.among / was.beside, usual = (does * (is.cases - is.beside) + doesNot * is.beside) / is.cases;
    return Math.sign(gap) * (is.held / is.cases - usual) >= 0.5 * Math.abs(gap) && sharesApart(usual * is.cases, is.cases, is.held, is.cases, partErrors);
  }

  /** Whether a change is the cases' own, and not that the file was made before all of them were over (as-soon.ts). */
  function* holds({ deed, part, before, after, gap }: Candidate): Slices<boolean> {
    const { soon } = deeds, asked = deeds.deeds[deed];
    if (!soon || soon.of?.(deed) === false) return true;
    const side = new Int8Array(count).fill(-1), key = [part ? parts.indexOf(part) : -1, ...before, "|", ...after].join(" ");
    for (const at of before) side[at] = BEFORE;
    for (const at of after) side[at] = SINCE;
    let read = short;
    if (read?.key !== key) {
      const own = part && new Uint8Array(size);
      if (own) for (const index of part.cases) own[index] = 1;
      const sideOf: SideOf = (index) => when.of[index] >= 0 && (!own || own[index]) && deeds.counts(index) ? side[when.of[index]] : -1;
      short = read = { key, sideOf, cases: yield* asSoonSlices(soon.table, sideOf, soon.end, soon.from ?? null) };
    }
    const { sideOf, cases } = read;
    if (!cases) return true;
    const doing = function* (table: LogCases["table"]): Slices<Doing> {
      const does = yield* deedSlices(asked, table);
      if (asked.kind !== "next") return { does, counts: () => true };
      const comes = yield* deedSlices({ kind: "through", step: asked.after }, table);
      return { does, counts: (index) => comes[index] === 1 };
    };
    const since = yield* doing(soon.table);
    return yield* shareHoldsSlices(gap, sideOf, since, asked.kind === "of" ? { does: yield* statusAsSoonSlices(since.does as Uint8Array, soon.table, cases, sideOf), counts: () => true } : yield* doing(cases.table));
  }

  /**
   * Round LM-C138: the one part of the cases a change of all of them lies in: more fibre in the West alone, which has two
   * in five of the orders. The part is asked for once the change is known, so it need not be as clear as a finding of its own.
   */
  function* whereOf({ deed, before, after, gap }: Candidate): Slices<{ part: LogPart; shares: readonly [number, number] } | null> {
    const sides = new Int8Array(count).fill(-1), all = [0, 0], held = [0, 0], fewer = gap < 0 && !deeds.known?.(deed), errors = errorsAmong(Math.max(1, parts.length));
    for (const at of before) sides[at] = 0;
    for (const at of after) sides[at] = 1;
    // 1: counts, 2: and does it (or, where fewer do, may yet).
    const does = new Uint8Array(size);
    yield* inChunks(size, (from, to) => { for (let index = from; index < to; index++) {
      const side = when.of[index] < 0 ? -1 : sides[when.of[index]];
      if (side < 0 || !deeds.counts(index)) continue;
      does[index] = fewer && mayYet(deeds, index, deed) ? 2 : 1;
      deeds.visit(index, (at) => { if (at === deed) does[index] = 2; });
      all[side]++; if (does[index] === 2) held[side]++;
    } });
    let found: { part: LogPart; shares: readonly [number, number]; weight: number } | null = null;
    for (const part of parts) {
      if (deeds.idle?.(deed, part)) continue;
      const cases = [0, 0], own = [0, 0];
      yield* inChunks(part.cases.length, (from, to) => { for (let at = from; at < to; at++) { const index = part.cases[at]; if (does[index]) { const side = sides[when.of[index]]; cases[side]++; if (does[index] === 2) own[side]++; } } });
      if (Math.min(...cases, all[0] - cases[0], all[1] - cases[1]) < HOLDERS) continue;
      const share = [0, 1].map((side) => own[side] / cases[side]) as [number, number], rest = [0, 1].map((side) => (held[side] - own[side]) / (all[side] - cases[side])), rise = share[1] - share[0], beside = rest[1] - rest[0];
      if (Math.sign(rise) !== Math.sign(gap) || Math.abs(beside) >= ELSEWHERE * Math.abs(rise) || Math.abs(rise) * cases[1] < MOST_OF_IT * Math.abs(gap) * all[1]) continue;
      const spread = [0, 1].reduce((total, side) => total + share[side] * (1 - share[side]) / cases[side] + rest[side] * (1 - rest[side]) / (all[side] - cases[side]), 0), weight = Math.abs(rise - beside) / Math.sqrt(spread || 1e-9);
      if (weight >= errors && weight > (found?.weight ?? 0)) found = { part, shares: share, weight };
    }
    return found;
  }

  /** Round LM-C123: `fewer`: as in the search, a case still open counts as one that does. Held against each other without it, what is left of a change looked like half of it for the cases still running alone. */
  function shareOf(tally: Tally, deed: number, side: readonly number[], fewer = false): number { return side.reduce((total, at) => total + tally.held[deed * count + at] + (fewer && !deeds.known?.(deed) ? tally.yet[deed * count + at] : 0), 0) / sum(tally.all, side); }
}

/** Whether a case that has not done something may yet. */
const mayYet = ({ open, ahead, deeds }: Deeds, index: number, deed: number): boolean => open(index) && (!ahead || ahead.may[ahead.at[index] * deeds.length + deed] === 1);

/** The finding in full; the cases that do what is new are marked in `told`. */
function* described({ deed, part, before, after, gap, usable, odd, own, rest, early }: Candidate, deeds: Deeds, { periods, of }: CasePeriods, told: Uint8Array): Slices<ShareChange> {
  const count = periods.length, start = after[0], decided = deeds.deeds[deed].kind === "of";
  // Only the cases of which it is known count: those that do it, and those over without it. Of a target, those that kept or missed it.
  // Round LM-C123: of steps too; "67% go through “Approved”, 78% before" had the tenth that still ran among those that do not.
  const casesOf = ({ all, yet }: Tally, at: number) => decided || early && at >= start ? all[at] : all[at] - yet[deed * count + at];
  const sides = (tally: Tally, one: number) => { const add = (value: (at: number) => number) => [before, after].map((side) => side.reduce((total, at) => total + value(at), 0)) as unknown as readonly [number, number]; return { cases: add((at) => casesOf(tally, at)), held: add((at) => tally.held[one * count + at]) }; };
  const counted = sides(own, deed), others = rest && sides(rest, deed), members = part?.cases ?? null, length = members?.length ?? of.length;
  // The step taken in its place changed as much the other way at the same time, and hardly a case that takes the new one takes the other.
  let instead: ShareChange["instead"] = null, widest = 0.8 * Math.abs(gap);
  if (deeds.deeds[deed].kind === "through" && !early) deeds.deeds.forEach((other, at) => {
    if (other.kind !== "through" || at === deed) return;
    const { held } = sides(own, at), change = held[1] / counted.cases[1] - held[0] / counted.cases[0];
    if (Math.sign(change) === -Math.sign(gap) && Math.abs(change) >= widest && Math.abs(change) <= 1.25 * Math.abs(gap)) { widest = Math.abs(change); instead = { step: other.step, held }; }
  });
  const swapped = instead === null ? -1 : deeds.deeds.findIndex((other) => other.kind === "through" && other.step === instead!.step);
  const behind: number[] = [], late = new Set(periods.map((_, at) => at).filter((at) => at >= start));
  let both = 0, newer = 0;
  yield* inChunks(length, (from, to) => {
    for (let place = from; place < to; place++) {
      const index = members ? members[place] : place;
      if (of[index] < 0 || !deeds.counts(index)) continue;
      let does = false, other = false;
      deeds.visit(index, (at) => { if (at === deed) does = true; else if (at === swapped) other = true; });
      // "Not one of Lyon's" are most of the log: only the cases there are more of are worth keeping.
      if (late.has(of[index]) && (gap > 0 ? does : !does && !mayYet(deeds, index, deed) && deeds.deeds[deed].kind !== "of")) behind.push(index);
      if (gap > 0 ? does : other) newer++;
      if (does && other) both++;
      if (gap > 0 ? does : !does) told[index] = 1;
    }
  });
  return {
    deed: deeds.deeds[deed], group: part?.group ?? null, since: periods[start].name, from: periods[start].from ?? "", cases: counted.cases, held: counted.held, others,
    instead: instead && both <= 0.1 * newer ? instead : null, at: start, behind: Int32Array.from(behind),
    periods: periods.map((period, at) => ({ name: period.name.short, cases: casesOf(own, at), held: own.held[deed * count + at], usable: usable.includes(at), ...(odd.includes(at) ? { odd: true as const } : {}) })), ...(early ? { atLeast: true as const } : {}),
  };
}

/** The steps cases go through, or do again, more or less often since some period. `cutAtStart`: cases that began before the log does. */
export function* stepChangeSlices(cases: Pick<LogCases, "table" | "running" | "later" | "goOn"> & Partial<Pick<LogCases, "end">>, parts: readonly LogPart[], when: CasePeriods, cutAtStart: ReadonlySet<string> = new Set()): Slices<ShareChange[]> {
  const deeds = yield* stepDeedSlices(cases, cutAtStart);
  return deeds ? yield* changesOf(deeds, parts, when, TOLD) : [];
}

/** How many times a step is counted for, and the part of its cases that must do it more than once for the third time to be asked for. */
const MOST_TIMES = 5, USUALLY = 0.5;
/** The steps the cases go through, and those they do again; null where all do the same. */
export function* stepDeedSlices({ table, running, later, goOn, end }: Pick<LogCases, "table" | "running" | "later" | "goOn"> & Partial<Pick<LogCases, "end">>, cutAtStart: ReadonlySet<string>): Slices<Deeds | null> {
  const { names, offsets, steps, ids } = table, size = ids.length, cut = numbersOf(Uint8Array, ids, (id) => cutAtStart.has(id) ? 1 : 0);
  const through = new Int32Array(names.length), again = Array.from({ length: MOST_TIMES + 1 }, () => new Int32Array(names.length)), seen = new Int32Array(names.length);
  const places = new Float64Array(names.length);
  // Each step's first time in a case, and its second, third...
  const times = new Int32Array(names.length), each = (index: number, once: (step: number, place: number) => void, more: (step: number, times: number) => void) => {
    for (let at = offsets[index]; at < offsets[index + 1]; at++) { const step = steps[at]; if (seen[step] !== index) { seen[step] = index; times[step] = 1; once(step, at - offsets[index]); } else if (++times[step] <= MOST_TIMES) more(step, times[step]); }
  };
  seen.fill(-1);
  yield* inChunks(size, (from, to) => { for (let index = from; index < to; index++) each(index, (step, place) => { through[step]++; places[step] += place; }, (step, times) => { again[times][step]++; }); });
  const deeds: CaseDeed[] = [], onceAt = new Int32Array(names.length).fill(-1), againAt = again.map(() => new Int32Array(names.length).fill(-1));
  let listed = 0;
  names.forEach((_, step) => {
    if (through[step] >= HOLDERS && through[step] < size) { onceAt[step] = deeds.length; deeds.push({ kind: "through", step }); listed += through[step]; }
    // Round LM-C138: a manuscript has two reviews since September, three before: it is reviewed more than once either way.
    for (let times = 2; times <= MOST_TIMES; times++) if (again[times][step] >= HOLDERS && again[times][step] < size && (times === 2 || again[2][step] >= USUALLY * through[step])) { againAt[times][step] = deeds.length; deeds.push({ kind: "again", step, ...(times > 2 ? { times } : {}) }); listed += again[times][step]; }
  });
  if (!deeds.length) return null;
  const ahead = yield* aheadSlices({ table, running, later, goOn }, deeds);
  // What each case does, read once: every part asks for it.
  const does = new Int32Array(listed), until = new Int32Array(size + 1);
  let place = 0;
  seen.fill(-1);
  yield* inChunks(size, (from, to) => { for (let index = from; index < to; index++) { each(index, (step) => { if (onceAt[step] >= 0) does[place++] = onceAt[step]; }, (step, times) => { if (againAt[times][step] >= 0) does[place++] = againAt[times][step]; }); until[index + 1] = place; } });
  return {
    deeds, counts: (index) => !cut[index], open: (index) => running[index] === RUNNING, visit: (index, tell) => { for (let at = until[index]; at < until[index + 1]; at++) tell(does[at]); }, lists: { until, does }, later: true, soon: { table, end }, ...(ahead ? { ahead } : {}),
    place: (deed) => { const { step } = deeds[deed] as { step: number }; return places[step] / through[step]; },
    // Of one done again the last time counts.
    firstAt: (deed, index) => { const asked = deeds[deed] as { kind: string; step: number; times?: number }, many = asked.kind === "again" ? asked.times ?? 2 : 1; for (let at = offsets[index], met = 0; at < offsets[index + 1]; at++) if (steps[at] === asked.step && ++met === many) return at - offsets[index]; return NO_CASE_EVENT; },
  };
}

/** Steps up to which it is asked what may still come after each; and the cases a step is known by, and of these the part another must follow in for it to be to come. */
const WIDE = 200, KNOWN = 30, RARELY = 0.01;
/** Round LM-C189: what may still come of a case at each step, as the cases that are over went on from there; null where there are too many steps to ask. */
function* aheadSlices({ table: { names, offsets, steps, ids }, running, later, goOn }: Pick<LogCases, "table" | "running" | "later" | "goOn">, deeds: readonly CaseDeed[]): Slices<Deeds["ahead"] | null> {
  const width = names.length, size = ids.length;
  if (width > WIDE || !running.includes(RUNNING)) return null;
  const from = new Int32Array(width), after = new Int32Array(width * width), at = new Int32Array(size).fill(-1), first = new Int32Array(width), seen = new Int32Array(width).fill(-1), behind: number[] = [];
  yield* inChunks(size, (start, stop) => { for (let index = start; index < stop; index++) {
    if (offsets[index] === offsets[index + 1]) continue;
    at[index] = steps[offsets[index + 1] - 1];
    if (running[index] === RUNNING) continue;
    // From the end on: what follows the first time a case is at a step, the step itself with it where it is done again.
    behind.length = 0;
    for (let event = offsets[index + 1] - 1; event >= offsets[index]; event--) first[steps[event]] = event;
    for (let event = offsets[index + 1] - 1; event >= offsets[index]; event--) {
      const step = steps[event];
      if (first[step] === event) { from[step]++; for (const then of behind) after[step * width + then]++; }
      if (seen[step] !== index) { seen[step] = index; behind.push(step); }
    }
  } });
  const may = new Uint8Array(width * deeds.length);
  for (let step = 0; step < width; step++) deeds.forEach((deed, place) => { may[step * deeds.length + place] = !("step" in deed) || from[step] < KNOWN || after[step * width + deed.step] >= RARELY * from[step] ? 1 : 0; });
  return { at, may, ...(later && goOn ? { goOn, missing: later.map((share, index) => share > goOn[index] ? share : 0) } : {}) };
}

/** Of the cases that come to a step, this share or more go on from it: that a case ends there is told of no other. */
const GO_ON = 0.2;
/** Findings about where the cases end, at most. */
const ENDS_TOLD = 2;
/**
 * Round LM-C123: the steps more or fewer cases go no further than. An offer nobody answers is as many offers as ever, and
 * only fewer acceptances: that since June three in ten customers are never heard of again was told nowhere. Not of the
 * steps nearly every case that comes to them ends with: those are told as steps they go through.
 */
export function* endChangeSlices(cases: Pick<LogCases, "table" | "running" | "later" | "goOn"> & Partial<Pick<LogCases, "end">>, parts: readonly LogPart[], when: CasePeriods, told: readonly ShareChange[] = [], every = false): Slices<ShareChange[]> {
  const deeds = yield* endDeedSlices(cases, every);
  if (!deeds) return [];
  const found = yield* changesOf(deeds, parts, when, ENDS_TOLD);
  // More come to the step at all, or fewer do what follows it: said of these very cases already. Round LM-C124: or as many
  // more go through another step since then: "more is sent back", and so less stays at “Delivered”.
  return found.filter((change) => !told.some((other) => other.deed.kind === "through" && other.group?.id === change.group?.id && Math.abs(other.at - change.at) <= 1 && Math.sign(rise(other)) === -Math.sign(rise(change)) && Math.abs(rise(other)) >= 0.8 * Math.abs(rise(change)) && rise(change) < 0)).filter((change) => !told.some((other) => other.deed.kind === "through" && change.deed.kind === "ends" && other.deed.step === change.deed.step && Math.sign(rise(other)) === Math.sign(rise(change)) && Math.abs(rise(other)) >= 0.8 * Math.abs(rise(change))));
}
/** What part of the cases that no longer come to a step those that stop at the ones told of with it must make up. */
const STOP_THERE = 0.6;
/** Round LM-C261: and how near all those that stop at a step and all those that come to the next must be to every case. */
const THE_REST = 0.02;
/**
 * Round LM-C191: an export made on a day most cases were still open said "64% go no further than “Test Repair”", "20% go no further than “Inform
 * User”" and "13% go through “Archive Repair”, 99% before": they do not get to the end since then, which is one change. The step most of them miss
 * has the two or more they stop at instead with it.
 */
export function withStops(steps: readonly ShareChange[], ends: readonly ShareChange[]): { steps: ShareChange[]; ends: ShareChange[] } {
  const left = [...ends], out = [...steps];
  for (const missed of steps.filter((change) => change.deed.kind === "through" && !change.limit && !change.replaces && rise(change) < 0).sort((a, b) => rise(a) - rise(b))) {
    const stops = left.filter((end) => end.deed.kind === "ends" && !end.deed.last && end.group?.id === missed.group?.id && Math.abs(end.at - missed.at) <= 1 && rise(end) > 0);
    // Round LM-C261: "32% go no further than “started”, 11% before" and "68% go through “document_uploaded”, 89% before" are one thing said twice.
    if (stops.some((end) => [0, 1].every((side) => Math.abs(end.held[side] / end.cases[side] + missed.held[side] / missed.cases[side] - 1) <= THE_REST))) { out.splice(out.indexOf(missed), 1); continue; }
    if (stops.length < 2 || stops.reduce((sum, end) => sum + rise(end), 0) < -STOP_THERE * rise(missed)) continue;
    out[out.indexOf(missed)] = { ...missed, takes: null, stops: stops.sort((a, b) => rise(b) - rise(a)).map(({ deed, cases, held }) => ({ step: (deed as { step: number }).step, shares: [held[0] / cases[0], held[1] / cases[1]] })) };
    for (const end of stops) left.splice(left.indexOf(end), 1);
  }
  return { steps: out, ends: left };
}
/** The steps cases go no further than; `every`: also those nearly every case that comes to them ends with. */
export function* endDeedSlices({ table, running, end }: Pick<LogCases, "table" | "running" | "later" | "goOn"> & Partial<Pick<LogCases, "end">>, every = false): Slices<Deeds | null> {
  const { names, offsets, steps, ids } = table, size = ids.length, last = new Int32Array(size).fill(-1), ended = new Int32Array(names.length), through = new Int32Array(names.length), seen = new Int32Array(names.length).fill(-1);
  yield* inChunks(size, (from, to) => { for (let index = from; index < to; index++) {
    if (running[index] === RUNNING || offsets[index] === offsets[index + 1]) continue;
    for (let at = offsets[index]; at < offsets[index + 1]; at++) if (seen[steps[at]] !== index) { seen[steps[at]] = index; through[steps[at]]++; }
    ended[last[index] = steps[offsets[index + 1] - 1]]++;
  } });
  // Round LM-C209: which of two steps done in either order was the last tells of no other end; that is told of their order.
  const same = yield* sameEndSlices(table, last);
  const passed = (step: number) => ended[step] <= (1 - GO_ON) * through[step], listed = names.map((_, step) => step).filter((step) => ended[step] >= HOLDERS && !same?.has(step) && (every || passed(step)));
  if (!listed.length) return null;
  const place = new Int32Array(names.length).fill(-1);
  listed.forEach((step, at) => { place[step] = at; });
  return {
    deeds: listed.map((step): CaseDeed => ({ kind: "ends", step, ...(passed(step) ? {} : { last: true }) })), counts: () => true, open: (index) => running[index] === RUNNING, visit: (index, does) => { if (last[index] >= 0 && place[last[index]] >= 0) does(place[last[index]]); }, later: true, soon: { table, end },
  };
}
/** Of the cases since then so many may still go through a step for another to have taken its place. */
const GONE = 0.05;
/**
 * Round LM-C129: a step that took another's place is one change. "92% go through “Quality inspection”, 2% before; none still
 * go through “Item checked”, 90% before" was followed by the same the other way round.
 */
export function replacedSteps(found: readonly ShareChange[]): ShareChange[] {
  const rises = found.filter(({ deed, instead, ...change }) => deed.kind === "through" && instead && rise({ deed, instead, ...change }) > 0);
  return found.filter((change) => rises.includes(change) || change.deed.kind !== "through" || !rises.some((other) => other.group?.id === change.group?.id && Math.abs(other.at - change.at) <= 1 && other.instead!.step === (change.deed as { step: number }).step && (change.instead === null || change.instead.step === (other.deed as { step: number }).step)))
    .map((change) => rises.includes(change) && change.instead!.held[1] <= GONE * change.cases[1] ? { ...change, replaces: true as const } : change);
}
/** The same of every step cases end with, for what is told of how they end only (how-they-end.ts). */
export const endShiftSlices = (cases: Pick<LogCases, "table" | "running" | "later" | "goOn">, parts: readonly LogPart[], when: CasePeriods): Slices<ShareChange[]> => endChangeSlices(cases, parts, when, [], true);
const rise = ({ cases, held }: ShareChange) => held[1] / cases[1] - held[0] / cases[0];

/** The targets kept more or less often since some period, one finding each. */
export function* targetChangeSlices(results: readonly TargetResult[], parts: readonly LogPart[], when: CasePeriods): Slices<ShareChange[]> {
  const found: ShareChange[] = [];
  for (const { target, met } of results) found.push(...yield* changesOf({
    deeds: [{ kind: "target", target }], counts: (index) => met[index] !== NOT_FOR, open: (index) => met[index] === OPEN, visit: (index, does) => { if (met[index] === MET) does(0); },
  }, parts, when, 1));
  return found;
}

/** Findings about which cases come, at most. */
const KINDS = 2;
/** A column whose values mostly last this share of the periods or less (a quarter, a campaign, a version) follows the calendar. */
const PASSING = 1 / 3;

/** Round LM-C153: a column that some periods hardly have (nearly all of their cases without a value), and others mostly do. */
const HARDLY = 0.9, MOSTLY = 0.5;

/**
 * Round LM-C105: the values of the columns that more or fewer of the cases have since some period: "cases with Channel
 * “Broker” make up 48% of all since September, 20% before". Nothing any case does need have changed for the log as a
 * whole to take longer then, and no part of it shows it.
 * Round LM-C137: and of a part's cases: "since January 71% of the cases with Hall “Hall 3” have Order type “Corrective”,
 * 35% before". Among all of the plant's orders that was too small a change to be seen.
 */
/** `status`: the columns that say how far a case has come: more or fewer cases may have one of their values, but none is told of the cases with one. */
// Round PA: nor is it asked of those something came of. "Since Jul 2025 22% of the cases with DefectCode “RESET” have PartNumber “PCB-100”" is a new
// fault of these boards read backwards.
export function* kindChangeSlices(cases: Pick<LogCases, "table" | "running" | "later" | "goOn"> & Partial<Pick<LogCases, "end">>, columns: readonly LogPart[], when: CasePeriods, status: ReadonlySet<string> = new Set()): Slices<ShareChange[]> {
  const deeds = yield* kindDeedSlices(cases, columns, when);
  if (!deeds) return [];
  const asked = new Set(deeds.deeds.map((deed) => deed.kind === "of" ? deed.group : null));
  const found = yield* changesOf(deeds, columns.filter(({ group, by }) => asked.has(group) && !status.has(by) && !saysOutcome(by.replace(/^(?:case|event):/, ""))), when, KINDS, PART_ERRORS);
  return found.filter((change) => stillAmongThoseWithOne(change, columns, when));
}
/** Of a change in who has a value, what must be left of it among the cases that have any. */
const LEFT_OF_IT = 0.5;
/**
 * Round LM-C286: a sample gets its instrument at the measurement, and those rejected before never get one: "since October 19% of the cases with
 * Client “Aqua Nord” have Instrument “ICP-1”, 33% before" was that more of them are rejected. Of a column whose values come with a step on the
 * way it must be so of the cases with one as well.
 */
function stillAmongThoseWithOne({ deed, group, at, cases, held, periods }: ShareChange, columns: readonly LogPart[], when: CasePeriods): boolean {
  const own = deed.kind === "of" ? columns.find((part) => part.group === deed.group) : undefined;
  if (!own?.toCome) return true;
  const among = group && new Set(columns.find((part) => part.group === group)?.cases), any = [new Set<number>(), new Set<number>()];
  for (const { by, cases } of columns) if (by === own.by) for (const index of cases) if (periods[when.of[index]]?.usable && (!among || among.has(index))) any[when.of[index] < at ? 0 : 1].add(index);
  if (!any[0].size || !any[1].size) return false;
  const gap = held[1] / any[1].size - held[0] / any[0].size, all = held[1] / cases[1] - held[0] / cases[0];
  return Math.sign(gap) === Math.sign(all) && Math.abs(gap) >= LEFT_OF_IT * Math.abs(all);
}

/** Periods from which on a slow change can be told from a sudden one. */
const TO_TELL_APART = 5;
/**
 * Round LM-C265: whether a share moved a little with every period rather than at once. "Claims before" counts a customer's claims from the first day
 * of the log on, so ever fewer have none: "Since Jun 2025 cases with claims_before of 0 make up 50% of all, 65% before" stood first, and nothing
 * happened in June. Of the two, a line through the periods and a step at that one, the nearer to their shares is what it was.
 * Asked only of columns of numbers (`columns`): a way of selling that slowly wins customers is news.
 */
export function bitByBit({ deed, group, periods, since }: ShareChange, columns: readonly LogPart[]): boolean {
  if (deed.kind !== "of" || group) return false;
  const by = columns.find((part) => part.group === deed.group)?.by;
  if (!by || columns.some((part) => part.by === by && part.group.id !== "\u0000none" && (!/\d/.test(part.group.id) || /\p{L}/u.test(part.group.id)))) return false;
  const shown = periods.map((period, at) => ({ ...period, at })).filter(({ usable, cases }) => usable && cases > 0), from = periods.findIndex(({ name }) => name === since.short);
  if (shown.length < TO_TELL_APART || from < 0) return false;
  const total = (value: (one: (typeof shown)[number]) => number, among = shown) => among.reduce((sum, one) => sum + value(one), 0), mean = (value: (one: (typeof shown)[number]) => number, among = shown) => total((one) => one.cases * value(one), among) / total(({ cases }) => cases, among);
  const share = ({ held, cases }: (typeof shown)[number]) => held / cases, [x, y] = [mean(({ at }) => at), mean(share)], slope = total((one) => one.cases * (one.at - x) * (share(one) - y)) / total((one) => one.cases * (one.at - x) ** 2);
  const sides = [shown.filter(({ at }) => at < from), shown.filter(({ at }) => at >= from)], means = sides.map((side) => mean(share, side));
  return total((one) => one.cases * (share(one) - y - slope * (one.at - x)) ** 2) < sides.reduce((sum, side, place) => sum + total((one) => one.cases * (share(one) - means[place]) ** 2, side), 0);
}

/** The values the cases have, but for those of columns that follow the calendar. */
export function* kindDeedSlices({ table, running, end }: Pick<LogCases, "table" | "running" | "later" | "goOn"> & Partial<Pick<LogCases, "end">>, columns: readonly LogPart[], when: CasePeriods): Slices<Deeds | null> {
  const count = when.periods.length, size = table.ids.length, byColumn = new Map<string, { part: LogPart; lasts: number }[]>(), all = new Float64Array(count);
  yield* inChunks(size, (from, to) => { for (let index = from; index < to; index++) if (when.of[index] >= 0) all[when.of[index]]++; });
  // Round LM-C153: nor does a column that the export has from some month on: "since July cases with Channel “Web” make up 52% of all, none before".
  const begins = new Set<string>();
  for (const part of columns) {
    // A value that is missing says something of the records, not of the business.
    if (part.group.id === "\u0000none") {
      const without = new Float64Array(count);
      yield* inChunks(part.cases.length, (from, to) => { for (let at = from; at < to; at++) { const period = when.of[part.cases[at]]; if (period >= 0) without[period]++; } });
      const asked = [...without.keys()].filter((period) => all[period] >= A_FEW);
      if (asked.some((period) => without[period] >= HARDLY * all[period]) && asked.some((period) => without[period] <= MOSTLY * all[period])) begins.add(part.by);
      continue;
    }
    const own = new Float64Array(count);
    yield* inChunks(part.cases.length, (from, to) => { for (let at = from; at < to; at++) { const period = when.of[part.cases[at]]; if (period >= 0) own[period]++; } });
    // The periods with a quarter of an even share of its cases or more.
    const lasts = own.reduce((total, cases) => total + (cases > 0 && cases >= part.cases.length / count / 4 ? 1 : 0), 0);
    byColumn.set(part.by, [...byColumn.get(part.by) ?? [], { part, lasts }]);
  }
  // Round LM-C222: nor does what stands for a case until it is over: "since Sep cases with Estado “En trámite” make up 92% of all" is so of every list of tenders, as the latest are not decided yet.
  let still = 0;
  for (const one of running) if (one === RUNNING) still++;
  if (still >= A_FEW) for (const { by, cases } of columns) {
    if (begins.has(by) || !saysOutcome(by.replace(/^(?:case|event):/, ""))) continue;
    const own = cases.reduce((sum, index) => sum + (running[index] === RUNNING ? 1 : 0), 0);
    if (2 * own >= cases.length && 2 * own >= still) begins.add(by);
  }
  // Nor do dates: the day of the export on each of its rows is another one in the next.
  for (const [by, values] of byColumn) if (values.every(({ part }) => looksLikeDate(part.group.id))) begins.add(by);
  const kept = [...byColumn].filter(([by]) => !begins.has(by)).map(([, values]) => values).filter((values) => {
    const all = values.reduce((total, { part }) => total + part.cases.length, 0), passing = values.reduce((total, { part, lasts }) => total + (lasts <= PASSING * count ? part.cases.length : 0), 0);
    return passing < 0.5 * all;
  }).flat().map(({ part }) => part);
  if (!kept.length) return null;
  const fixed = new Set<string>();
  // Round TF: a refusal's reason stands in the case for half a year, until its data is deleted, so those still running had one as often as the others, and "Since Nov 2026 5% of the cases with
  // Department “Engineering” have Decline reason “Another candidate”, 12% before" was told of applications not decided yet: what comes with a later step is never known from the start.
  for (const by of new Set(kept.filter((part) => !part.toCome).map((part) => part.by))) { if (yield* fromTheStart(columns.filter((part) => part.by === by), running)) fixed.add(by); }
  const until = new Int32Array(size + 1);
  for (const { cases } of kept) for (const index of cases) until[index + 1]++;
  for (let index = 0; index < size; index++) until[index + 1] += until[index];
  const next = until.slice(), has = new Int32Array(until[size]);
  kept.forEach(({ cases }, deed) => { for (const index of cases) has[next[index]++] = deed; });
  yield;
  return {
    soon: { table, end, of: (deed) => saysOutcome(kept[deed].by.replace(/^(?:case|event):/, "")) },
    deeds: kept.map(({ group }): CaseDeed => ({ kind: "of", group })), idle: (deed, part) => kept[deed].by === part.by,
    firstAt: (deed, index) => { const { inEvent, holds } = kept[deed].group; if (!inEvent || !holds(index)) return NO_CASE_EVENT; for (let event = 0; event < table.offsets[index + 1] - table.offsets[index]; event++) if (inEvent(index, event)) return event; return NO_CASE_EVENT; },
    by: (deed) => kept[deed].by, known: (deed) => fixed.has(kept[deed].by), wholeFirst: true, counts: () => true, open: (index) => running[index] === RUNNING, visit: (index, tell) => { for (let at = until[index]; at < until[index + 1]; at++) tell(has[at]); }, lists: { until, does: has },
  };
}

/** The cases of a column that may have several of its values, and by how much fewer of those still running may have one, for its values to be known from the start. */
const SEVERAL = 0.01, FEWER = 0.05;
/** Whether the cases that still run have the column's values as often as those that are over, one each. */
function* fromTheStart(parts: readonly LogPart[], running: LogCases["running"]): Slices<boolean> {
  const values = new Uint8Array(running.length), all = [0, 0], held = [0, 0];
  let several = 0;
  for (const { cases } of parts) yield* inChunks(cases.length, (from, to) => { for (let at = from; at < to; at++) if (values[cases[at]]++ === 1) several++; });
  yield* inChunks(values.length, (from, to) => { for (let index = from; index < to; index++) { const side = running[index] === RUNNING ? 1 : 0; all[side]++; if (values[index]) held[side]++; } });
  return several <= SEVERAL * values.length && (!all[1] || held[1] / all[1] >= held[0] / Math.max(1, all[0]) - FEWER);
}

/** 1: the case first does `a` before it first does `b`; 0: after it; -1: it lacks one of them, or did both at the same time. */
export function orderIn({ offsets, steps, ends }: LogCases["table"], index: number, a: number, b: number): number {
  let one = NaN, other = NaN;
  for (let at = offsets[index]; at < offsets[index + 1]; at++) if (steps[at] === a && Number.isNaN(one)) one = ends[at]; else if (steps[at] === b && Number.isNaN(other)) other = ends[at];
  return one < other ? 1 : one > other ? 0 : -1;
}

/** Steps whose order is looked at, those most cases go through, and by how much the share of the cases must change. */
const ORDERED = 30, TURNED = 0.4;
/** Round LM-C272: a third of a museum's loans are looked at only once they are shipped, since September: a change of so much is one too where the other order was hardly ever taken before, or is hardly any more, and no part of the cases explains it. */
const TURNED_SOME = 0.15, HARDLY_EVER = 0.1;
/** Round LM-C278: the pairs looked at for one that is so of what comes soon after the start as well, the part of the change that must be left among cases that had as long; the earlier cases a later one needs beside it for that, and how many times as many must do both where few did. */
const MOST_TURNS = 5, IN_TIME = 0.5, AS_SOON = 10, SOONER = 2;
const turns = (from: number, to: number) => Math.abs(to - from) >= TURNED || Math.abs(to - from) >= TURNED_SOME && [from, 1 - from, to, 1 - to].some((share) => share <= HARDLY_EVER);

/**
 * Round LM-C115: two steps that change places. Since June the nurse orders the blood tests at the desk, before the doctor
 * is seen: no case does another step than before, and what was told were waits that are an hour shorter here and an hour
 * longer there. Of the cases that do both, how many do the one before the other; the clearest pair, as whatever is beside
 * a step that moved changes places with it as well.
 */
export function* orderChangeSlices(cases: Pick<LogCases, "table" | "running" | "later" | "goOn">, when: CasePeriods, /** Round LM-C250: the parts of the log to look at where the order of all cases stayed. */ parts: readonly LogPart[] = []): Slices<ShareChange[]> {
  const { table } = cases, { periods, of } = when, count = periods.length, size = table.ids.length, tally = yield* orderTallySlices(cases, when), { looked, both, before } = tally, width = looked.length;
  const errors = Math.max(ERRORS, errorsAmong(3 * width * width));
  type Turned = { a: number; b: number; usable: number[]; at: number; weight: number; flip: boolean; some: boolean };
  const found: Turned[] = [];
  const started = new Int32Array(count);
  for (const period of of) if (period >= 0) started[period]++;
  for (let a = 0; a < width; a++) for (let b = a + 1; b < width; b++) {
    const row = (a * width + b) * count, usable = periods.map((_, at) => at).filter((at) => both[row + at] > 0 && orderKnown(tally, row, at));
    if (usable.length < 4) continue;
    const cases = usable.map((at) => both[row + at]), does = usable.map((at) => before[row + at]), change = changePoint(cases, does, does, errors, turns);
    if (!change || Math.min(...change.cases) < FEWEST) continue;
    // Round SU: one in a hundred customers asked for a lost parcel, and a third of those whose parcel waits to be looked at do since June: that it has arrived before they ask is no step that moved.
    const all = [usable.slice(0, change.at), usable.slice(change.at)].map((side) => sum(started, side)) as [number, number];
    if (hardlyBefore([change.cases[0], change.cases[1]], all)) continue;
    const gap = change.mean[1] - change.mean[0];
    found.push({ a, b, usable, at: change.at, weight: Math.abs(gap) * Math.sqrt(sum(change.cases, [0, 1])), flip: gap < 0, some: Math.abs(gap) < TURNED });
  }
  let best: Turned | undefined;
  for (const item of found.sort((one, other) => other.weight - one.weight).slice(0, MOST_TURNS)) { if (yield* turnedInTime(item)) { best = item; break; } }
  const ofPart = !best || best.some ? yield* partOrderSlices(cases, parts, when, tally) : [];
  if (!best || ofPart.length) return ofPart;
  const { a, b, usable, at, flip } = best, row = (a * width + b) * count, deed = { kind: "order", step: looked[flip ? b : a], then: looked[flip ? a : b] } as const, start = usable[at];
  const heldIn = (period: number) => flip ? both[row + period] - before[row + period] : before[row + period], sides = (value: (period: number) => number) => [usable.slice(0, at), usable.slice(at)].map((side) => side.reduce((total, period) => total + value(period), 0)) as unknown as readonly [number, number];
  // The one that moved stands elsewhere among the other steps, too.
  const elsewhere = (one: number) => looked.reduce((total, _, other) => {
    if (other === a || other === b) return total;
    const place = (Math.min(one, other) * width + Math.max(one, other)) * count, [then, now] = sides((period) => both[place + period]), [early, late] = sides((period) => before[place + period]);
    return then >= FEWEST && now >= FEWEST ? total + Math.abs(late / now - early / then) : total;
  }, 0), one = looked.indexOf(deed.step), then = looked.indexOf(deed.then), moved = elsewhere(then) > elsewhere(one) ? deed.then : deed.step;
  const behind: number[] = [];
  yield* inChunks(size, (from, to) => { for (let index = from; index < to; index++) if (of[index] >= start && orderIn(table, index, deed.step, deed.then) === 1) behind.push(index); });
  return [{ deed, moved, group: null, since: periods[start].name, from: periods[start].from ?? "", cases: sides((period) => both[row + period]), held: sides(heldIn), others: null, instead: null, at: start, behind: Int32Array.from(behind),
    periods: periods.map((period, place) => ({ name: period.name.short, cases: both[row + place], held: heldIn(place), usable: usable.includes(place) })) }];

  /**
   * Round LM-C278: whether it is so of cases that had as long, too. "Since June “Returned unpaid” comes before “Paid” in 93% of the policies with both, 30% before":
   * of those that began in June the ones paid first and returned a year later are not there yet. Each later case is held against the earlier ones that did both
   * within the time it has had by the log's end.
   */
  function* turnedInTime({ a, b, usable, at }: Turned): Slices<boolean> {
    const { offsets, ends } = table, since = usable[at], seen = new Set(usable), early: { took: number; first: number }[] = [], later: { left: number; first: number }[] = [];
    let end = -Infinity, begun = 0;
    yield* inChunks(ends.length, (from, to) => { for (let place = from; place < to; place++) if (ends[place] > end) end = ends[place]; });
    yield* inChunks(size, (from, to) => { for (let index = from; index < to; index++) {
      if (!seen.has(of[index])) continue;
      let one = NaN, other = NaN, began = NaN;
      for (let place = offsets[index]; place < offsets[index + 1]; place++) {
        const time = ends[place], step = table.steps[place];
        if (!(began <= time) && !Number.isNaN(time)) began = time;
        if (step === looked[a] && Number.isNaN(one)) one = time; else if (step === looked[b] && Number.isNaN(other)) other = time;
      }
      const both = !Number.isNaN(one) && !Number.isNaN(other) && one !== other, first = Number(one < other);
      if (of[index] >= since) later.push({ left: end - began, first: both ? first : NaN });
      else { begun++; if (both) early.push({ took: Math.max(one, other) - began, first }); }
    } });
    early.sort((one, other) => one.took - other.took);
    const firsts = new Float64Array(early.length + 1);
    early.forEach(({ first }, place) => { firsts[place + 1] = firsts[place] + first; });
    let cases = 0, came = 0, known = 0, now = 0, then = 0;
    for (const { left, first } of later) {
      let low = 0, high = early.length;
      while (low < high) { const middle = low + high >> 1; if (early[middle].took <= left) low = middle + 1; else high = middle; }
      came += low / begun;
      if (Number.isNaN(first)) continue;
      cases++;
      if (low >= AS_SOON) { known++; now += first; then += firsts[low] / low; }
    }
    const gap = later.reduce((total, { first }) => total + (first || 0), 0) / cases - firsts[early.length] / early.length;
    // Where hardly any did both in that time before, that far more do now is the change; else nothing is known of them yet.
    return 2 * known >= cases ? (now - then) / known * Math.sign(gap) >= IN_TIME * Math.abs(gap) : cases >= SOONER * came;
  }
}

/** How many of the cases of each period do both steps of a pair, and how many the first of the two before the other: `(a * width + b) * periods + period`, a before b in `looked`. */
export interface OrderTally { looked: readonly number[]; both: Float64Array; before: Float64Array; all: Float64Array; open: Float64Array; /** Round LM-C272: of `both`, the cases that still run. */ still: Float64Array; }
/**
 * Round LM-C272: whether enough of the cases of a period are as far as their order shows. A museum's loans last half a year, so of those since
 * August most still run, though they were shipped long ago and it is known whether the paintings were looked at before: that was never told.
 */
export const orderKnown = ({ all, open, still }: OrderTally, row: number, period: number): boolean => open[period] - still[row + period] < UNFINISHED * Math.max(1, all[period]);
function* orderTallySlices({ table, running }: Pick<LogCases, "table" | "running">, { periods, of }: CasePeriods): Slices<OrderTally> {
  const { names, offsets, steps, ends, ids } = table, count = periods.length, size = ids.length, seen = new Int32Array(names.length).fill(-1), through = new Int32Array(names.length);
  yield* inChunks(size, (from, to) => { for (let index = from; index < to; index++) for (let at = offsets[index]; at < offsets[index + 1]; at++) if (seen[steps[at]] !== index) { seen[steps[at]] = index; through[steps[at]]++; } });
  const looked = names.map((_, step) => step).filter((step) => through[step] >= 2 * FEWEST).sort((a, b) => through[b] - through[a] || a - b).slice(0, ORDERED), width = looked.length, place = new Int32Array(names.length).fill(-1);
  looked.forEach((step, at) => { place[step] = at; });
  // Round LM-C262: a step that is new since July comes after all that was done before then: of the cases that began earlier nothing is known of its order.
  const since = yield* newSinceSlices(table), fresh = looked.map((step) => since[step]), anyNew = fresh.some((day) => !Number.isNaN(day));
  // For each pair and period the cases with both, and those with the first of the pair before the second.
  const both = new Float64Array(width * width * count), before = new Float64Array(width * width * count), all = new Float64Array(count), open = new Float64Array(count), still = new Float64Array(both.length), first = new Float64Array(width);
  yield* inChunks(size, (from, to) => { for (let index = from; index < to; index++) {
    const period = of[index];
    if (period < 0) continue;
    all[period]++;
    const runs = running[index] === RUNNING;
    if (runs) open[period]++;
    first.fill(NaN);
    for (let at = offsets[index]; at < offsets[index + 1]; at++) { const one = place[steps[at]]; if (one >= 0 && Number.isNaN(first[one])) first[one] = ends[at]; }
    if (anyNew) { const began = ends[offsets[index]]; for (let a = 0; a < width; a++) if (began < fresh[a]) first[a] = NaN; }
    for (let a = 0; a < width; a++) if (!Number.isNaN(first[a])) for (let b = a + 1; b < width; b++) if (first[a] !== first[b] && !Number.isNaN(first[b])) { const cell = (a * width + b) * count + period; both[cell]++; if (runs) still[cell]++; if (first[a] < first[b]) before[cell]++; }
  } });
  return { looked, both, before, all, open, still };
}

/** Whether a case does it, asked of every case at once. */
export function* deedSlices(deed: CaseDeed, table: LogCases["table"]): Slices<Uint8Array> {
  const { offsets, steps, ids } = table;
  const does = new Uint8Array(ids.length);
  yield* inChunks(ids.length, (from, to) => { for (let index = from; index < to; index++) {
    if (deed.kind === "of" || deed.kind === "alone") { if (deed.kind === "of" ? deed.group.holds(index) : deed.holds(index)) does[index] = 1; continue; }
    if (deed.kind === "target") continue;
    if (deed.kind === "ends") { if (offsets[index] < offsets[index + 1] && steps[offsets[index + 1] - 1] === deed.step) does[index] = 1; continue; }
    if (deed.kind === "order") { does[index] = orderIn(table, index, deed.step, deed.then) === 1 ? 1 : 0; continue; }
    if (deed.kind === "next") { for (let at = offsets[index] + 1; at < offsets[index + 1] && !does[index]; at++) if (steps[at] === deed.step && steps[at - 1] === deed.after) does[index] = 1; continue; }
    let times = 0;
    for (let at = offsets[index]; at < offsets[index + 1]; at++) if (steps[at] === deed.step) times++;
    if (times >= (deed.kind === "again" ? deed.times ?? 2 : 1)) does[index] = 1;
  } });
  return does;
}

/** Cases of each kind their durations are compared by, at least. */
const TIMED = 20;
/** Of how long the ones take, what the others take at most that went no way at all. */
const HARDLY_ANY = 0.01;
/** Round LM-C266: of the cases that do a step, the part that comes to the one after it, and of the others the part from which on they are as far. */
const GOES_ON = 0.9, AS_FAR_ON = 0.75;
/** Round ST: the part of what the cases that do it take longer that their kinds took longer before. */
const OF_THEIR_KIND = 0.6;
/** Round LM-C104: the finding with what it comes to: of the cases started since then, how long those take that do it, and the others. */
export function* shareTakesSlices(change: ShareChange, { table, running }: Pick<LogCases, "table" | "running" | "later" | "goOn">, { periods, of, seconds, recent }: CasePeriods): Slices<ShareChange> {
  const { deed, group } = change;
  // How long a case takes that went no further is how far it came.
  if (deed.kind === "target" || deed.kind === "order" || deed.kind === "ends" || deed.kind === "next") return change;
  // Round LM-C266: of a step given up those that still did it are the ones that began first: how long either took says nothing of it.
  // Round LM-C302: nor where many of the others still run.
  if (change.lastDone || change.atLeast) return change;
  const count = [0, 0], sums = [0, 0], squares = [0, 0], doing = yield* deedSlices(deed, table), sides = new Int8Array(doing.length).fill(-1);
  // Round LM-C137: which cases came is known of the last months too, how long they take is not.
  const started = periods.map(() => 0), still = periods.map(() => 0);
  yield* inChunks(doing.length, (from, to) => { for (let index = from; index < to; index++) if (of[index] >= 0) { started[of[index]]++; if (running[index] === RUNNING) still[of[index]]++; } });
  const unfinished = periods.map((_, at) => deed.kind === "of" && (still[at] >= UNFINISHED * Math.max(1, started[at]) || Boolean(recent?.[at])));
  // Round LM-C129: a step in another's place is held against the cases that went through that one before. Without it are now only those that never came so far.
  const replaced = change.replaces && change.instead ? yield* deedSlices({ kind: "through", step: change.instead.step }, table) : null;
  // Round LM-C266: applicants' references are asked for since October, just before the offer: "those that do take 50 days longer: 59 days, 8.9 without it" was
  // that all others had been turned down long before. Held against each other are those that come to the step after it, with earlier ones where hardly any is without it since then.
  const beyond = deed.kind === "through" && !replaced && risen(change) ? yield* stepAfterSlices(deed.step, doing, table, running) : null;
  const counts = (index: number) => !(running[index] === RUNNING || of[index] < 0 || !change.periods[of[index]].usable || unfinished[of[index]] || group && !group.holds(index) || Number.isNaN(seconds[index]));
  let without = 0;
  if (beyond) yield* inChunks(doing.length, (from, to) => { for (let index = from; index < to; index++) if (!doing[index] && beyond.comes[index] && of[index] >= change.at && counts(index)) without++; });
  yield* inChunks(doing.length, (from, to) => { for (let index = from; index < to; index++) {
    if (!counts(index)) continue;
    const since = of[index] >= change.at;
    if (replaced ? !since ? !replaced[index] : !doing[index] : beyond ? !beyond.comes[index] || !since && (doing[index] === 1 || without >= TIMED) : !since) continue;
    const side = (replaced ? since : doing[index]) ? 0 : 1, took = seconds[index];
    sides[index] = side; count[side]++; sums[side] += took; squares[side] += took * took;
  } });
  const does = sums[0] / count[0], others = sums[1] / count[1];
  // Round LM-C261: "1.1 hours on average since then, 0 seconds without it": those without it stopped at their first step.
  const told = Math.min(...count) >= TIMED && Math.min(does, others) > HARDLY_ANY * Math.max(does, others) && Math.abs(does - others) >= Math.max(leastGap(table), 0.1 * Math.max(does, others)) && meansDiffer(sums[0], squares[0], count[0], sums[1], squares[1], count[1], ERRORS);
  // Round SV: whoever calls after two weeks does not make the loan late.
  const late = told && deed.kind === "through" && does > others && !replaced && (yield* lateByThen(table, table.names.length, deed.step, sides.map((side, index) => side >= 0 && of[index] >= change.at ? 1 : -1)));
  return told && !late && !(yield* endElsewhereSlices(table, sides, does < others ? 0 : 1)) && !(yield* asTheirKindsTook(does - others)) ? { ...change, takes: [does, others], ...(beyond ? { takesTo: beyond.step } : {}) } : change;

  /**
   * Round ST: since August normal results are released by themselves, in the chemistry and the blood counts. "Those with “Released automatically” take 19 hours less: 2.9 hours
   * on average since then, 22 hours without it": the others are the cultures, which had taken a day and a half all along. So where the kinds of case that do it were as much
   * quicker (or slower) than the kinds that do not before any of them did, nothing is said of how long they take.
   */
  function* asTheirKindsTook(gap: number): Slices<boolean> {
    if (deed.kind === "of" || replaced) return false;
    for (const column of kindColumns(table.columns, table.people?.names ?? [])) {
      if (column.late || !column.tells) continue;
      const width = column.values.length, cases = [new Float64Array(width), new Float64Array(width)], before = new Float64Array(width), took = new Float64Array(width);
      yield* inChunks(doing.length, (from, to) => { for (let index = from; index < to; index++) {
        const value = column.of[index];
        if (value >= width) continue;
        if (sides[index] >= 0) cases[sides[index]][value]++;
        if (!doing[index] && of[index] >= 0 && of[index] < change.at && counts(index)) { before[value]++; took[value] += seconds[index]; }
      } });
      const usual = cases.map((own) => { let known = 0, sum = 0, all = 0; own.forEach((times, value) => { all += times; if (before[value] >= TIMED) { known += times; sum += times * took[value] / before[value]; } }); return known >= GOES_ON * all && known ? sum / known : NaN; });
      if ((usual[0] - usual[1]) / gap >= OF_THEIR_KIND) return true;
    }
    return false;
  }
}

/**
 * Round SW: "16% go through “Order cancelled”. Those that do take 13 days less", and "Those that went through “Router delivered” took 16.7 days longer": whoever gives up is done sooner. Whether the cases
 * of the side that takes less (`shorter`; -1: on neither) nearly all end with steps that those of the other side hardly ever end with.
 */
export function* endElsewhereSlices({ names, offsets, steps }: Pick<LogCases["table"], "names" | "offsets" | "steps">, sides: ArrayLike<number>, shorter: 0 | 1): Slices<boolean> {
  const ends = [new Float64Array(names.length), new Float64Array(names.length)], count = [0, 0];
  yield* inChunks(sides.length, (from, to) => { for (let index = from; index < to; index++) if (sides[index] >= 0 && offsets[index] < offsets[index + 1]) { count[sides[index]]++; ends[sides[index]][steps[offsets[index + 1] - 1]]++; } });
  const own = ends[shorter], other = ends[1 - shorter];
  return own.reduce((sum, cases, step) => other[step] / count[1 - shorter] < (1 - GOES_ON) * cases / count[shorter] ? sum + cases : sum, 0) >= GOES_ON * count[shorter];
}

const risen = ({ cases, held }: ShareChange) => held[1] / cases[1] > held[0] / cases[0];

/**
 * Round LM-C266: the step (nearly) all cases that do `step` come to next, and which cases come to it; null where there is none, or the others mostly come as far
 * as the step before it: a parcel that is lost takes 15 days longer than those that arrive, which are never refunded.
 */
function* stepAfterSlices(step: number, doing: Uint8Array, { names, offsets, steps }: LogCases["table"], running: LogCases["running"]): Slices<{ step: number; comes: Uint8Array } | null> {
  const next = new Int32Array(names.length), prior = new Int32Array(names.length), most = (counts: Int32Array) => counts.reduce((best, cases, other) => cases > counts[best] ? other : best, 0);
  yield* inChunks(doing.length, (from, to) => { for (let index = from; index < to; index++) if (doing[index]) for (let at = offsets[index]; at < offsets[index + 1]; at++) if (steps[at] === step) {
    if (at > offsets[index]) prior[steps[at - 1]]++;
    if (at + 1 < offsets[index + 1] && steps[at + 1] !== step) next[steps[at + 1]]++;
    break;
  } });
  const after = most(next), before = most(prior), comes = new Uint8Array(doing.length), cases = [0, 0], held = [0, 0];
  if (!next[after] || !prior[before]) return null;
  let far = 0;
  yield* inChunks(doing.length, (from, to) => { for (let index = from; index < to; index++) {
    for (let at = offsets[index]; at < offsets[index + 1]; at++) if (steps[at] === after) { comes[index] = 1; break; }
    if (running[index] === RUNNING) continue;
    cases[1 - doing[index]]++; held[1 - doing[index]] += comes[index];
    if (!doing[index]) for (let at = offsets[index]; at < offsets[index + 1]; at++) if (steps[at] === before) { far++; break; }
  } });
  return held[0] >= GOES_ON * cases[0] && far < AS_FAR_ON * cases[1] ? { step: after, comes } : null;
}

/** "more than once", "3 times or more". */
export const againWords = ({ times = 2 }: { times?: number }): string => times > 2 ? `${times} times or more` : "more than once";
const endWords = ({ last }: { last?: boolean }) => last ? "end with" : "go no further than";
/** Round LM-C208: "go straight on to “Payment”", where as many more come to it after another step. */
export const onTo = ({ straight }: { straight?: true }, verb = "go"): string => `${verb} ${straight ? "straight " : ""}on`;
const quoted = (step: number, names: readonly string[]) => `“${names[step] ?? "?"}”`;
/** Of cases of one kind, that they are of another: "have Order type “Corrective”". */
const kindDone = ({ words }: GroupName): string => words.startsWith("cases with ") ? words.replace("cases with ", "have ") : `are ${words}`;

/** "more cases with Channel “Broker”", "fewer cases going through “Quick check”". */
export function originWords({ deed, more, replaces }: Pick<ChangeOrigin, "deed" | "more" | "replaces">, names: readonly string[]): string {
  if (replaces !== undefined && deed.kind === "through") return `${quoted(deed.step, names)} in place of ${quoted(replaces, names)}`;
  const what = deed.kind === "of" ? deed.group.name.words : deed.kind === "target" ? "cases" : deed.kind === "alone" ? `cases that go through ${deed.words}` : deed.kind === "order" ? `cases with ${quoted(deed.step, names)} before ${quoted(deed.then, names)}` : deed.kind === "ends" ? `cases that ${endWords(deed)} ${quoted(deed.step, names)}` : deed.kind === "through" ? `cases going through ${quoted(deed.step, names)}` : deed.kind === "next" ? `cases ${onTo(deed, "going")} from ${quoted(deed.after, names)} to ${quoted(deed.step, names)}` : `cases doing ${quoted(deed.step, names)} ${againWords(deed)}`;
  return `${more ? "more" : "fewer"} ${what}`;
}

/** `shares`: how many of the cases do that, where it is not told by itself.
 * " 1.3 days of that come from more cases with Channel “Broker”, 4 hours from more cases going through “Second review”.", of a duration. */
export function originTimes(origins: readonly ChangeOrigin[] | undefined, gap: number, names: readonly string[], duration: (seconds: number) => string, shares: (deed: CaseDeed) => string = () => ""): string {
  if (!origins?.length) return "";
  // What one accounts for may be more than all of it, where something else made the cases quicker.
  if (origins[0].of >= 0.85) return ` That comes from ${originWords(origins[0], names)}${shares(origins[0].deed)}.`;
  return ` ${origins.map((origin, place) => `${duration(Math.abs(gap * origin.of))} ${place ? "" : "of that come "}from ${originWords(origin, names)}${shares(origin.deed)}`).join(", ")}.`;
}

/**
 * Round LM-C285: what a change comes from in short: what cases do more often (`causes`) or where their time goes (`where`). Of a language whose callers are rung
 * back a day later, "8.5 hours of that come from more cases doing “no_answer” more than once" was said, of 1.2 days, and not the wait for the call.
 */
export function mainlyFrom(causes: string, where: string, origins: readonly ChangeOrigin[] | undefined, reasons: readonly { gap: number }[] | undefined, gap: number, timeOfReason?: (reason: number) => { from: number | null; to: number | null }): string {
  const of = (origins ?? []).reduce((sum, origin) => sum + origin.of, 0), waits = reasons?.length ? reasons[0].gap / gap : 0;
  // Round LM-C300: "15 hours more between “Receipt attached” and “Approved by manager” and 11 hours more between “Receipt missing” and “Receipt attached”"
  // is that 28% of the reports go through “Receipt missing” since then, 10% before: the waits are those of the step more cases go through.
  const [origin] = origins ?? [], itsOwn = timeOfReason && origin && origin.deed.kind === "through" && of >= A_THIRD
    && (reasons ?? []).some((_, at) => { const { from, to } = timeOfReason(at), { step } = origin.deed as { step: number }; return from === step || to === step; });
  return where && (!causes || !itsOwn && of < HALF_OF_IT && waits > of) ? where : causes;
}
const HALF_OF_IT = 0.5, A_THIRD = 0.33;

/**
 * Round LM-C139: cases that take less time because fewer of them come to a step, or more are lost on the way, did not become
 * quicker: of the leads from a webinar half as many book a demo, and "they take 6.1 days less" stood first, as if that were
 * good. How many go through the step is told first then ("fewer of the", "go through “Demo booked”"), and the time as what
 * comes of it. Null where the change is another.
 */
export function goneWithout(origins: readonly ChangeOrigin[] | undefined, mean: readonly [before: number, since: number], names: readonly string[], duration: (seconds: number) => string, they: string, shares: (deed: CaseDeed) => string = () => ""): readonly [who: string, what: string] | null {
  const [origin] = origins ?? [], gap = mean[1] - mean[0], less = duration(-gap), figures = `: ${duration(mean[1])} on average, ${duration(mean[0])} before.`;
  if (!origin || !names.length || gap >= 0 || origin.deed.kind !== "through" || origin.gone || origin.replaces !== undefined || origin.of < (origin.more ? MUCH_SAVED : MOST_SAVED)) return null;
  const what = `go through ${quoted(origin.deed.step, names)}${shares(origin.deed)}`;
  return [`${origin.more ? "more" : "fewer"} of the`, origin.of >= MOST_SAVED ? `${what}, so ${they} take ${less} less${figures}` : `${what}; ${duration(-gap * origin.of)} of the ${less} ${they} take less come from that${figures}`];
}
/** How much of the time saved must come of it. Round SI: less where more cases do the step, as those end early with it: that of a broker's applications 27% are withdrawn since August, 7% before, stood behind "take 8 days less", of which it was 4.8. */
const MOST_SAVED = 0.6, MUCH_SAVED = 0.4;

/** " Most of that comes from more cases with Channel “Broker”.", of a change that is no average. */
export const originShares = (origins: readonly ChangeOrigin[], names: readonly string[], shares: (deed: CaseDeed) => string = () => ""): string =>
  ` ${origins.reduce((total, origin) => total + origin.of, 0) >= 0.85 ? "That comes" : "Most of that comes"} from ${origins.map((origin) => `${originWords(origin, names)}${shares(origin.deed)}`).join(" and ")}.`;

/**
 * Round SG: "Since Sep cases with app_version “7.2” make up 54% of all, none before. 18% of them go through “Payment failed”, 3% of the others: 11% of all
 * cases since then, 3% before." These were three lines of six: what came, what more cases do, and which of them do it. `comes`: that they are more, `does`: what they do.
 */
export function kindWithEffectTold(comes: ShareChange, does: ShareChange, names: readonly string[], duration?: (seconds: number) => string): Told | null {
  const told = shareChangeTold(comes, names, duration), [those, others] = does.origins?.[0]?.shares ?? [], words = doesWords(does, names);
  if (those === undefined || others === undefined || words === null) return null;
  const said = (share: number) => { const text = shareText(share, 1); return text === "0%" ? "none" : text === "100%" ? "all" : text; }, effect: ComparisonText[] = [" ", { b: `${said(those).replace(/^./, (letter) => letter.toUpperCase())} of them ${words}` }, `, ${said(others)} of the others: ${shareText(does.held[1], does.cases[1])} of all since then, ${said(does.held[0] / does.cases[0])} before.`];
  return { head: told.head, rest: [...effect, ...told.rest], why: [...effect, ...told.why] };
}
const doesWords = ({ deed, limit, replaces, instead, began }: ShareChange, names: readonly string[]): string | null =>
  limit || replaces || instead || began ? null : deed.kind === "through" ? `go through ${quoted(deed.step, names)}` : deed.kind === "ends" ? `${endWords(deed)} ${quoted(deed.step, names)}` : null;

/** "Since Sep 2025 30% of the cases with Plant “Lyon” go through “Correct price”, 7% before. Of the other cases 7% do, as before." */
export const shareChangeSentence = (change: ShareChange, names: readonly string[], duration?: (seconds: number) => string): ComparisonText[] => inFull(shareChangeTold(change, names, duration));

const orderDone = ({ step, then }: { step: number; then: number }, names: readonly string[]): string => `do ${quoted(step, names)} before ${quoted(then, names)}`;
export function shareChangeTold({ deed, group, since, cases, held, others, instead, takes, takesTo, along, origins, systems, limit, replaces, within, above, reach, stops, lastDone, after, atLeast, began, reached, periods, delay }: ShareChange, names: readonly string[], duration?: (seconds: number) => string): Told {
  const share = (side: 0 | 1, from = { cases, held }) => shareText(from.held[side], from.cases[side]);
  // Round LM-C128: "Since May 2025 “Second approval” is for cases with Amount of 15,000 or more. Before, it was for those of 10,000 or more. 22% of all cases go through it since then, 48% before."
  if (limit && deed.kind === "through") return { why: [], head: [`Since ${limit.since} `, { b: `${limit.twin === undefined ? `${quoted(deed.step, names)} is` : `${quoted(deed.step, names)} and ${quoted(limit.twin, names)} are`} for cases with ${limit.key} ${limit.range}` }, limit.before === null ? `. ${held[0] ? "Hardly a" : "No"} case went through ${limit.twin === undefined ? "it" : "them"} before.` : `. Before, ${limit.twin === undefined ? "it was" : "they were"} for those ${limit.before}.`], rest: [` ${share(1)} of all cases go through ${limit.twin === undefined ? "it" : "them"} since then${limit.before === null ? "" : `, ${share(0)} before`}.`,
    // Round LM-C129: "Those of 10,000 – 14,999 take 2.4 days less since then: 5.2 days on average, 7.5 days before."
    ...(duration ? limit.spared ?? [] : []).flatMap(({ words, since: from, mean }) => [` ${words.charAt(0).toUpperCase()}${words.slice(1)} take `, { b: `${duration!(Math.abs(mean[1] - mean[0]))} ${mean[1] > mean[0] ? "longer" : "less"}` }, ` since ${from ?? "then"}: ${duration!(mean[1])} on average, ${duration!(mean[0])} before.`])] };
  // Round LM-C138: "That is among the cases with Region “West” alone: 82% of them, 38% before."
  const none = (text: string) => text === "0%" ? "none" : text === "100%" ? "all" : text, where: ComparisonText[] = within ? [" That is among the ", { b: within.group.name.words }, ` alone: ${none(shareText(within.shares[1], 1))} of them, ${none(shareText(within.shares[0], 1))} before.`]
    // Round LM-C267: "That is above all among the cases with Practice area “Family”: 37% of them, 9% before."
    : above ? [" That is above all among the ", { b: above.group.name.words }, `: ${none(shareText(above.shares[1], 1))} of them, ${none(shareText(above.shares[0], 1))} before.`] : after ? moreAfterText(after, names) : [];
  // Round LM-C105: "Since Sep 2025 cases with Channel “Broker” make up 48% of all, 20% before. They take 4.9 days longer than the others: …"
  if (deed.kind === "of" && !group) {
    const take: ComparisonText[] = takes && duration ? [" They take ", { b: `${duration(Math.abs(takes[0] - takes[1]))} ${takes[0] > takes[1] ? "longer" : "less"}` }, ` than the others: ${duration(takes[0])} on average since then, the others ${duration(takes[1])}.`] : [];
    // Round LM-C303: "cases with version “5.2.0” make up all of all, 4% before".
    if (none(share(1)) === "all") return { head: [`${sinceWords(since)} `, { b: `all cases ${kindDone(deed.group.name)}` }, `, ${none(share(0))} before.`], rest: [...where, ...take], why: [...where, ...take] };
    return { head: [`${sinceWords(since)} `, { b: `${deed.group.name.words} make up ${none(share(1))}` }, ` of all, ${none(share(0))} before.`], rest: [...where, ...take], why: [...where, ...take] };
  }
  const what = deed.kind === "order" ? orderDone(deed, names) : deed.kind === "of" ? kindDone(deed.group.name) : deed.kind === "target" ? `${targetDoes(deed.target)} ${targetGoal(deed.target)}` : deed.kind === "alone" ? `go through ${deed.words}` : deed.kind === "ends" ? `${endWords(deed)} ${quoted(deed.step, names)}` : deed.kind === "through" ? `${began && reached !== undefined ? `that come to ${quoted(reached, names)} ` : ""}go through ${quoted(deed.step, names)}` : deed.kind === "next" ? `that come to ${quoted(deed.after, names)} ${onTo(deed)} to ${quoted(deed.step, names)}` : `do ${quoted(deed.step, names)} ${againWords(deed)}`;
  // Round LM-C115: "Since Jun 2025 “Blood tests ordered” comes before “Seen by physician” in all cases with both steps, in none before."
  if (deed.kind === "order" && !group) {
    const [then, now] = ([0, 1] as const).map((side) => { const text = share(side); return text === "0%" ? "no" : text === "100%" ? "all" : `${text} of the`; });
    return { rest: [], why: [], head: [`${sinceWords(since)} `, { b: `“${names[deed.step]}” comes before “${names[deed.then]}”` }, ` in ${now} cases with both steps, in ${then === "no" ? "none" : then.replace(" of the", "")} before.`] };
  }
  const said = (text: string, none: string) => text === "0%" ? none : text === "100%" ? "all" : text, before = said(share(0), "none");
  const line: ComparisonText[] = [`${sinceWords(since)} `, { b: `${atLeast ? "at least " : ""}${said(share(1), "none")} of the ${group ? group.name.words : "cases"}` }, ` ${what}${replaces && instead ? ` instead of ${quoted(instead.step, names)}` : ""}, ${before} before`];
  if (instead && !replaces) line.push(`; ${said(share(1, { cases, held: instead.held }), "none")} ${held[1] / cases[1] > held[0] / cases[0] ? "still " : ""}go through ${quoted(instead.step, names)}, ${said(share(0, { cases, held: instead.held }), "none")} before`);
  line.push(".");
  const rest: ComparisonText[] = [], take: ComparisonText[] = [], [got, gets] = reach ? reach.shares.map((part) => said(shareText(part, 1), "none")) : [];
  const far: ComparisonText[] = reach ? [" ", { b: `${gets.charAt(0).toUpperCase()}${gets.slice(1)} get to ${quoted(reach.step, names)}` }, `, ${got} before.`] : [];
  // Round LM-C115: the step it comes with: "Since then systems do 41% of “Approved”, under 1% before."
  if (systems) rest.push(` Since then systems do ${shareText(systems.shares[1], 1)} of ${quoted(systems.step, names)}, ${systems.shares[0] > 0 ? shareText(systems.shares[0], 1) : "none"} before.`);
  if (takes && duration && replaces && instead) take.push(" They take ", { b: `${duration(Math.abs(takes[0] - takes[1]))} ${takes[0] > takes[1] ? "longer" : "less"}` }, `: ${duration(takes[0])} on average, ${duration(takes[1])} with ${quoted(instead.step, names)}.`);
  else if (takes && duration && deed.kind === "of") take.push(" These take ", { b: `${duration(Math.abs(takes[0] - takes[1]))} ${takes[0] > takes[1] ? "longer" : "less"}` }, `: ${duration(takes[0])} on average since then, the rest of them ${duration(takes[1])}.`);
  else if (takes && duration && takesTo !== undefined) take.push(" They take ", { b: `${duration(Math.abs(takes[0] - takes[1]))} ${takes[0] > takes[1] ? "longer" : "less"}` }, ` than the others that come to ${quoted(takesTo, names)}: ${duration(takes[0])} on average since then, the others ${duration(takes[1])}.`);
  // Round TE: not "none of the cases … go through “Reminder sent”, 36% before. Those that do take 13.5 days longer".
  else if (takes && duration && share(1) !== "0%") take.push(` Those ${instead && !replaces && (deed.kind === "through" || deed.kind === "ends" || deed.kind === "next") ? `with ${quoted(deed.step, names)}` : "that do"} take `, { b: `${duration(Math.abs(takes[0] - takes[1]))} ${takes[0] > takes[1] ? "longer" : "less"}` }, `: ${duration(takes[0])} on average since then, ${duration(takes[1])} without it.`);
  const from = texts(origins?.length && originShares(origins, names));
  // Round LM-C191: "… 13% of the cases go through “Archive Repair”, 99% before. 64% go no further than “Test Repair”, under 1% before, and 20% no further than “Inform User”, under 1% before."
  const stop: ComparisonText[] = stops ? [` ${stops.map(({ step, shares: [then, now] }) => `${shareText(now, 1)} go no further than ${quoted(step, names)}, ${said(shareText(then, 1), "none")} before`).join(", and ")}.`] : [];
  far.push(...stop);
  // Round LM-C213: "“Archive Repair” was last done on 22 Jan 2026, 20:13, 1.5 days before the log ends."
  if (lastDone && deed.kind === "through") far.unshift(` ${quoted(deed.step, names)} was last done on ${lastDone.when}${duration ? `, ${duration(lastDone.before)} before the log ends` : ""}.`);
  // Round LM-C266: "Since then 19% go through “Missed appointment”, 7% before."
  if (along && (along.deed.kind === "through" || along.deed.kind === "again")) far.push(" Since then ", { b: `${shareText(along.shares[1], 1)} ${along.deed.kind === "through" ? `go through ${quoted(along.deed.step, names)}` : `do ${quoted(along.deed.step, names)} ${againWords(along.deed)}`}` }, `, ${shareText(along.shares[0], 1)} before.`);
  // Round SZ: "“Storage fee charged” comes 5 days after “Stacked in yard” since then, 7 before."
  if (delay) { const [then, now] = delay.days; far.unshift(" It comes ", { b: now ? `${now} ${now === 1 ? "day" : "days"} after ${quoted(delay.from, names)}` : `on the day of ${quoted(delay.from, names)}` }, ` since then, ${then || "on the same day"} before.`); }
  rest.push(...far, ...where, ...take, ...from);
  if (others) { const now = said(share(1, others), "none"), then = said(share(0, others), "none"); rest.push(` Of the other cases ${now} do, ${now === then ? "as" : then} before.`); }
  const odd = oddText(periods);
  if (odd) rest.push(odd);
  return { head: line, rest, why: [...far, ...where, ...(take.length ? take : from)] };
}

/** The cases behind a change, as the filters name them: "cases with Plant “Lyon” going through “Correct price” since Sep 2025". */
export function shareChangeCases({ deed, group, since, cases, held }: ShareChange, names: readonly string[]): string {
  const more = held[1] / cases[1] > held[0] / cases[0], of = group?.name.words ?? "cases", when = sinceWords(since).replace("Since", "since");
  if (deed.kind === "of") return group ? `${of} that ${kindDone(deed.group.name)} ${when}` : `${deed.group.name.words} ${when}`;
  if (deed.kind === "order") return group ? `${of} that ${orderDone(deed, names)} ${when}` : `cases with ${quoted(deed.step, names)} before ${quoted(deed.then, names)} ${when}`;
  const what = deed.kind === "target" ? `that ${more ? "" : "do not "}${targetDoes(deed.target)} ${targetGoal(deed.target)}` : deed.kind === "alone" ? `${more ? "" : "not "}going through ${deed.words}` : deed.kind === "ends" ? `${more ? "" : "not "}ending with ${quoted(deed.step, names)}` : deed.kind === "through" ? `${more ? "going" : "not going"} through ${quoted(deed.step, names)}` : deed.kind === "next" ? `${more ? "" : "not "}${onTo(deed, "going")} from ${quoted(deed.after, names)} to ${quoted(deed.step, names)}` : `${more ? "doing" : "not doing"} ${quoted(deed.step, names)} ${againWords(deed)}`;
  return `${of} ${what} ${when}`;
}

/** What a finding's periods go by: "when they started", "when they came to “Reminder sent”". */
export const periodsBy = ({ reached }: Pick<ShareChange, "reached">, names: readonly string[]): string => reached === undefined ? "when they started" : `when they came to ${quoted(reached, names)}`;
