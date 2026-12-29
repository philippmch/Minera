// Round LM-C284: whose wait is as short as before, where that of all others is longer.
//
// A building office takes 45 days for its decisions since August, 15 before, but for conversions, which one clerk does as ever:
// "Since Aug 2025 cases typically spend 37 days between “Statement received” and “Decision written”, 16 days before" left out that
// one kind of case does not wait. Of cases that take longer as a whole that is said already (change-besides.ts); here it is
// asked of the one wait, by when it began, as a wait may change while most of the longer cases are not over yet.
import type { SpanMeasure } from "./attribute-breakdown";
import type { CaseGroup } from "./case-groups";
import type { ComparisonText } from "./compare";
import { timeOf, type GroupOverview } from "./group-overview";
import { clockDay, type LogClock } from "./log-clock";
import type { CasePeriods, LogPart } from "./log-parts";
import { numberList } from "./number-list";
import type { LogCases } from "./over-time";
import { inChunks, type Slices } from "./slices";
import { ascending, placed } from "./sorted";
import type { ValueChange } from "./value-changes";

/** The one value of a column whose cases wait as before, and how long that typically is since then. */
export interface SparedTime { group: CaseGroup; median: number; }

/** Waits of a value on either side for it to be asked, and the values of a column. */
const FEWEST = 50, LEAST_VALUES = 3, MOST_VALUES = 30;
/** How far those who are spared can have changed at most, a part of the whole change with two standard errors added; and each other value's cases at least. */
const AS_BEFORE = 0.4, CHANGED = 0.6, ERRORS = 2;

const typical = (values: Float64Array) => placed(values, Math.max(0, Math.ceil(0.5 * values.length) - 1));
/** The middle one and about how sure it is: of the standard deviation, as the middle half lies apart. */
function middle(values: Float64Array): { at: number; error: number } {
  const own = ascending(Array.from(values)), quarter = (part: number) => own[Math.floor(part * (own.length - 1))];
  return { at: typical(values), error: 1.25 * (quarter(0.75) - quarter(0.25)) / 1.35 / Math.sqrt(own.length) };
}

export function* withSparedTimesSlices(times: readonly ValueChange[], columns: readonly LogPart[], { table }: Pick<LogCases, "table">, when: CasePeriods, clock: LogClock, measure: SpanMeasure): Slices<ValueChange[]> {
  const out: ValueChange[] = [];
  for (const change of times) {
    const spared = change.group || change.hours || change.doer ? null : yield* sparedOf(change, columns, table, when, clock, measure);
    out.push(spared ? { ...change, spared } : change);
  }
  return out;
}

/** The part of a change of all cases that one wait must make up for whose wait is as before to be asked. */
const MOST_OF_IT = 0.6;
/**
 * Round LM-C285: a school calls the parents two days later since October, but not those of its last year. "Cases take 1.1 days longer" said nothing of that: how long a case
 * takes as a whole depends on much else, and of 230 pupils it is not sure enough. Of the wait that most of the change is, it is.
 */
export function* sparedOfWholeSlices(whole: GroupOverview | null, columns: readonly LogPart[], { table }: Pick<LogCases, "table">, when: CasePeriods, clock: LogClock, measure: SpanMeasure): Slices<SparedTime | null> {
  const change = whole?.change, at = change ? when.periods.findIndex(({ from }) => from === change.from) : -1, gap = change ? change.mean[1] - change.mean[0] : 0, [first] = change?.reasons ?? [];
  if (!first || at < 1 || first.gap < MOST_OF_IT * gap || !(gap > 0)) return null;
  const { from, to } = timeOf(whole!, first.time);
  if (from === null || to === null || from === to) return null;
  return yield* sparedOf({ value: { kind: "time", from, to }, from: change!.from, at, periods: when.periods.map((_, place) => ({ usable: !when.recent?.[place] })) }, columns, table, when, clock, measure);
}

/** Without a `median` it is that of all these cases. */
function* sparedOf({ value, median, started, from: since, at, periods }: Pick<ValueChange, "value" | "started" | "from" | "at"> & { median?: ValueChange["median"]; periods: readonly { usable: boolean }[] }, columns: readonly LogPart[], { ids, offsets, steps, starts, ends }: LogCases["table"], when: CasePeriods, clock: LogClock, measure: SpanMeasure): Slices<SparedTime | null> {
  if (value.kind !== "time" || value.from === null || median && !(median[1] > median[0]) || started && since.length !== 10) return null;
  // Each case's first such wait: which side of the change it is on, and how long it is.
  const side = new Int8Array(ids.length).fill(-1), waits = new Float64Array(ids.length);
  yield* inChunks(ids.length, (lower, upper) => { for (let index = lower; index < upper; index++) for (let one = offsets[index] + 1; one < offsets[index + 1]; one++) {
    if (steps[one] !== value.to || steps[one - 1] !== value.from) continue;
    const until = starts && starts[one] <= ends[one] ? starts[one] : ends[one], own = when.of[index];
    if (until >= ends[one - 1] && own >= 0 && (started || periods[own]?.usable)) { side[index] = Number(started ? clockDay(clock, ends[one - 1]) >= since : own >= at); waits[index] = measure(ends[one - 1], until); }
    break;
  } });
  const [before, now] = median ?? [0, 1].map((one) => { const own = waits.filter((_, index) => side[index] === one); return own.length ? typical(own) : NaN; }), gap = now - before;
  if (!(gap > 0)) return null;
  let found: SparedTime | null = null, most = 0;
  for (const by of new Set(columns.map((part) => part.by))) {
    const own = columns.filter((part) => part.by === by);
    if (own.length < LEAST_VALUES || own.length > MOST_VALUES || own.some(({ group }) => group.band)) continue;
    yield;
    const each = own.flatMap(({ group, cases }) => {
      const sides = [numberList(), numberList()];
      for (const index of cases) if (side[index] >= 0) sides[side[index]].push(waits[index]);
      const [before, now] = sides.map((list) => list.all());
      if (Math.min(before.length, now.length) < FEWEST) return [];
      const [was, is] = [middle(before), middle(now)];
      return [{ group, count: now.length, median: is.at, more: is.at - was.at, error: Math.hypot(was.error, is.error) }];
    });
    const still = each.filter(({ more, error }) => Math.abs(more) + ERRORS * error <= AS_BEFORE * gap), others = each.filter((item) => !still.includes(item));
    if (still.length !== 1 || others.length < LEAST_VALUES - 1 || others.some(({ more }) => more < CHANGED * gap) || still[0].count <= most) continue;
    most = still[0].count;
    found = { group: still[0].group, median: still[0].median };
  }
  return found;
}

/** " Cases with Vorhaben “Umbau” still spend 15 days there." */
export const sparedTimeText = ({ spared }: Pick<ValueChange, "spared">, duration: (seconds: number) => string): string =>
  spared ? ` ${spared.group.name.words[0].toUpperCase()}${spared.group.name.words.slice(1)} still spend ${duration(spared.median)} there.` : "";

/**
 * " The wait is longer since Aug 2025, but not for cases with Vorhaben “Umbau”.": beside a step that more cases come to than get done, which has the figures
 * in working days already. `dated`: it is said there since when.
 */
export function longerWaitText({ since, spared }: Pick<ValueChange, "since" | "spared">, dated: boolean): ComparisonText[] {
  const named = spared?.group.name.words;
  if (dated) return named ? [` ${named[0].toUpperCase()}${named.slice(1)} wait no longer than before.`] : [];
  return [" The wait is longer ", { b: `since ${since.since ?? since.short}` }, ...(named ? [", but not for ", { b: named }] : []), "."];
}
