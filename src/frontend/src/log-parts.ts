// Round LM-C103: what the searches for a change read a log by: the periods its cases started in, and its parts (the cases
// with a column's value, through a step, or a person's) as lists of cases. Finding whose cases became slower
// (part-changes.ts) and what cases do more often than they did (share-changes.ts) each ask every part, and asking each
// case for its value again took most of the time.
import type { SpanMeasure } from "./attribute-breakdown";
import { carriedOverSlices, type CarriedOver } from "./carried-over";
import { saysWhen } from "./case-columns";
import { caseSpanSlices, everyGroup, startGroupingSlices, type CaseGroup, type CaseSpans, type Grouping } from "./case-groups";
import type { ComparisonText, GroupName } from "./compare";
import type { FlatCases } from "./flat-cases";
import type { LogClock } from "./log-clock";
import { inChunks, sharedSlices, type Slices } from "./slices";
import { underWaySlices, type UnderWay } from "./under-way";

/** Round SU: how many times as many of the cases must come to a step since then for them to be mostly other ones than before. */
const OTHER_ONES = 2;
/**
 * Round SU: few customers ask where their money is, those whose parcel is lost; since August one in five of Leipzig's does, whose returns wait to be looked at. "Cases going through
 * “Customer asked” take 13 days less" was that they are others now. Whether so many more (or fewer) cases come to a step than before: `own` of `all`, before and since.
 */
export const mostlyOthers = (own: readonly [number, number], all: readonly [number, number]): boolean => { const [before, since] = own.map((cases, side) => cases / Math.max(1, all[side])); return Math.max(before, since) >= OTHER_ONES * Math.min(before, since); };
/** And whether hardly any did before (one in ten at most), so that how those few went says nothing of the ones that do now. */
export const hardlyBefore = (own: readonly [number, number], all: readonly [number, number]): boolean => own[0] < 0.1 * all[0] && mostlyOthers(own, all);

/** Cases on each side of a change, at least; and parts looked at of each column, those with the most cases. */
export const FEWEST = 30;
/**
 * Round LM-C151: a wait that went from five weeks to twenty shows in fifteen cases. Where those on one side are between
 * A_FEW and FEWEST, a change is told if the figure is at least half as much again (or less by a third).
 */
export const A_FEW = 12;
/** Round LM-C182: cases a log needs for a change in it to be looked for: of a podcast's 42 episodes the last 17 took a week longer to edit. */
export const SMALLEST = 3 * A_FEW;
const FAR = 1.5;
/** Whether a change between these figures may be told of so many cases on each side. */
export const enoughFor = (cases: readonly number[], [before, since]: readonly [number, number]): boolean => {
  const fewest = Math.min(...cases);
  return fewest >= FEWEST || fewest >= A_FEW && Math.max(before, since) >= FAR * Math.min(before, since);
};
/** The standard errors an average of fewer than FEWEST cases must differ by to be as far beyond chance as `errors` are of many (Student's t: 4.5 are 7.6 of 12 cases, 6 of 20). */
export const errorsOfFew = (errors: number, cases: number): number => cases >= FEWEST ? errors : Math.sqrt((cases - 1) * Math.expm1(errors * errors / (cases - 1)));
/**
 * Round LM-C185: the standard errors by which a part's change must differ from the others' (chance.ts: what one question needs). That it changed
 * at all is asked of every part at every step, and must be as sure as so many questions ask; whether it did so by itself is asked only then.
 * In Dublin background checks take nine days since September instead of three, elsewhere three as before: seen by 5 errors, but by 4 beside the others.
 */
export const BY_ITSELF = 3;
const PARTS = 12;
/**
 * Round SD: a machine stands with each step, so a board that goes through ten of them has ten of the 27 values of that column. The twelve with the most
 * cases were the ovens and testers every other board comes to; that since October a fifth of what one of six placers placed had to be reworked,
 * 7% before, was nowhere. So as many times more are looked at as a case has values, up to three; not those (nearly) all cases have.
 */
const TIMES_MORE = 3, NEARLY_ALL_HAVE = 0.97;
/** A period is left out while this share of its cases still runs. */
export const UNFINISHED = 0.1;
/** Round LM-C124: and while this share of them is still to go on from where cases may end (`laterCaseSlices`). */
export const TO_COME = 0.03;

export interface CasePeriods {
  periods: readonly CaseGroup[];
  /** The period each case started in, -1 without a time; and how long it takes (seconds). */
  of: Int16Array;
  seconds: Float64Array;
  /** Round LM-C124: the periods too recent to tell what comes of their cases. */
  recent?: readonly boolean[];
  /** Round OX: what a case's time is taken by, and whether only the cases that get to an end have one. */
  measure?: SpanMeasure;
  ended?: true;
}

/** The periods (months, weeks, hours...) the cases started in, null where there are too few to tell a change by. */
/** `byMonth`: months where a long log is shown by quarters. */
export function casePeriodSlices(table: FlatCases, clock: LogClock, measure: SpanMeasure, later: ArrayLike<number> | null = null, byMonth = false): Slices<CasePeriods | null> {
  // Round NA: worked out once for the views that ask for it.
  return findPeriodsOf(table, [clock, measure, later, byMonth], () => findPeriods(table, clock, measure, later, byMonth));
}
const findPeriodsOf = sharedSlices<CasePeriods | null>();

/** Round LM-C152: of the time before an export's own it holds the slow cases only, which tell nothing of how that time was.
    Round QB: nor do cases whose first steps it lacks (under-way.ts). */
function withoutCarried(spans: CaseSpans, carried: CarriedOver | null, underWay: UnderWay | null): CaseSpans {
  if (!carried && !underWay) return spans;
  const first = spans.first.slice(), seconds = spans.seconds.slice();
  for (const cases of [carried?.cases, underWay?.halfway]) if (cases) for (const index of cases) first[index] = seconds[index] = NaN;
  return { ...spans, first, seconds };
}

function* findPeriods(table: FlatCases, clock: LogClock, measure: SpanMeasure, later: ArrayLike<number> | null, byMonth: boolean): Slices<CasePeriods | null> {
  const spans = withoutCarried(yield* caseSpanSlices(table, measure), yield* carriedOverSlices(yield* caseSpanSlices(table, measure), table), yield* underWaySlices(table)), grouping = yield* startGroupingSlices(spans, clock, null, byMonth), periods = grouping ? everyGroup(grouping) : [], size = table.ids.length;
  if (periods.length < 4 || size < SMALLEST) return null;
  const of = new Int16Array(size).fill(-1);
  yield* inChunks(size, (from, to) => { for (let index = from; index < to; index++) if (!Number.isNaN(spans.seconds[index])) of[index] = periods.findIndex((period) => period.holds(index)); });
  if (!later) return { periods, of, seconds: spans.seconds, measure };
  const cases = periods.map(() => 0), coming = periods.map(() => 0);
  for (let index = 0; index < size; index++) if (of[index] >= 0) { cases[of[index]]++; coming[of[index]] += later[index]; }
  return { periods, of, seconds: spans.seconds, measure, recent: coming.map((sum, at) => sum >= TO_COME * Math.max(1, cases[at])) };
}

/** Some of a log's cases, by their places in it; `by` is the grouping it is a group of ("event:Plant"). */
export interface LogPart { group: CaseGroup; by: string; column: boolean; cases: Int32Array;
  /** Round LM-C155: of a person or team, whether its work was the same before period `at` as since then (same-work.ts). */
  sameWork?: (at: number) => boolean;
  /** Round LM-C286: a value of a column that comes with a step on the way (Grouping.toCome). */
  toCome?: true; }

/** The parts large enough to have changed. */
export function* logPartSlices(groupings: readonly Grouping[], size: number): Slices<LogPart[]> {
  const found: LogPart[] = [];
  for (const { id, label, groups, column, placesOf, toCome } of groupings) {
    if (column && saysWhen(label)) continue;
    const each = column ? Math.round(groups.reduce((sum, { cases = 0 }) => sum + cases, 0) / Math.max(1, size)) : 1, more = Math.min(TIMES_MORE, Math.max(1, each));
    const large = [...groups].filter((item) => (item.cases ?? size) >= 2 * FEWEST && (more === 1 || (item.cases ?? 0) < NEARLY_ALL_HAVE * size)).sort((a, b) => (b.cases ?? 0) - (a.cases ?? 0)).slice(0, more * PARTS), own = large.map((): number[] => []);
    if (!large.length) continue;
    if (placesOf) {
      const lists = groups.map((group) => own[large.indexOf(group)]);
      let at = 0;
      const into = (place: number) => { lists[place]?.push(at); };
      yield* inChunks(size, (from, to) => { for (at = from; at < to; at++) placesOf(at, into); });
    } else yield* inChunks(size, (from, to) => { for (let index = from; index < to; index++) large.forEach((group, place) => { if (group.holds(index)) own[place].push(index); }); });
    large.forEach((group, place) => found.push({ group, by: id, column, cases: Int32Array.from(own[place]), ...(toCome ? { toCome } : {}) }));
  }
  return found;
}

/** A period as a sentence names it. */
export const sinceWords = (period: GroupName): string => `Since ${period.since ?? period.short}`;
/** A finding as one text, without its bold parts. */
export const plainText = (line: readonly ComparisonText[]): string => line.map((run) => typeof run === "string" ? run : run.b).join("");
