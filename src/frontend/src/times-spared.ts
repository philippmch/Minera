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
import type { PartChange } from "./part-changes";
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
    const spared = change.group || change.hours || change.doer ? null : yield* sparedOf(change, columns, table, when, clock, measure), only = change.group && !change.hours && !change.doer ? yield* onlyThoseOf(change, columns, table, when, clock, measure) : null;
    out.push(spared ? { ...change, spared } : only ? { ...change, only } : change);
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

type Changed = Pick<ValueChange, "value" | "started" | "from" | "at"> & { periods: readonly { usable: boolean }[] };
/** Each case's first such wait: which side of the change it is on (-1: none), and how long it is. */
function* waitsOf({ value, started, from: since, at, periods }: Changed, { ids, offsets, steps, starts, ends }: LogCases["table"], when: CasePeriods, clock: LogClock, measure: SpanMeasure): Slices<{ side: Int8Array; waits: Float64Array } | null> {
  if (value.kind !== "time" || value.from === null || started && since.length !== 10) return null;
  const side = new Int8Array(ids.length).fill(-1), waits = new Float64Array(ids.length);
  yield* inChunks(ids.length, (lower, upper) => { for (let index = lower; index < upper; index++) for (let one = offsets[index] + 1; one < offsets[index + 1]; one++) {
    if (steps[one] !== value.to || steps[one - 1] !== value.from) continue;
    const until = starts && starts[one] <= ends[one] ? starts[one] : ends[one], own = when.of[index];
    if (until >= ends[one - 1] && own >= 0 && (started || periods[own]?.usable)) { side[index] = Number(started ? clockDay(clock, ends[one - 1]) >= since : own >= at); waits[index] = measure(ends[one - 1], until); }
    break;
  } });
  return { side, waits };
}

/** A value of another column that a change of some cases lies in, and how long its cases among them waited before and wait now. */
export interface OnlyThose { group: CaseGroup; median: readonly [number, number]; }
/** The part of a group's cases that can be told apart in it, and how much of its change the others of the group, and its value elsewhere, may have at most. */
const MOST_OF_GROUP = 0.85, STILL = 0.25;
/**
 * Round TH: whose cases among them it is. "Since Jun 2026 cases with Region “West” typically spend 10.1 days between “Invoice sent” and “Payment received”, 8.4 days before" was of its letters
 * alone, which another office posts since then and which take a week longer: those sent by mail there are paid as ever, and so are the letters of every other region.
 */
function* onlyThoseOf(change: Changed & { group: CaseGroup | null }, columns: readonly LogPart[], table: LogCases["table"], when: CasePeriods, clock: LogClock, measure: SpanMeasure): Slices<OnlyThose | null> {
  const { group } = change, found = yield* waitsOf(change, table, when, clock, measure);
  if (!found || !group) return null;
  const { side, waits } = found, within = new Uint8Array(table.ids.length);
  const all = [numberList(), numberList()];
  yield* inChunks(side.length, (from, to) => { for (let index = from; index < to; index++) if (side[index] >= 0 && group.holds(index)) { within[index] = 1; all[side[index]].push(waits[index]); } });
  const inGroup = all[0].length + all[1].length;
  if (all.some(({ length }) => length < 2 * FEWEST)) return null;
  const [was, is] = all.map((list) => typical(list.all()));
  if (!(is > was)) return null;
  const own = columns.find((part) => part.group.id === group.id)?.by;
  let best: OnlyThose | null = null, most = 0;
  for (const part of columns) {
    if (part.by === own || part.group.band || !part.group.name.words.startsWith("cases with ")) continue;
    yield;
    const theirs = [numberList(), numberList()], elsewhere = [numberList(), numberList()], held = new Uint8Array(side.length);
    let count = 0;
    for (const index of part.cases) if (side[index] >= 0) { held[index] = 1; if (within[index]) { theirs[side[index]].push(waits[index]); count++; } else elsewhere[side[index]].push(waits[index]); }
    if (count > MOST_OF_GROUP * inGroup || theirs.some(({ length }) => length < FEWEST) || elsewhere.some(({ length }) => length < FEWEST)) continue;
    const others = [numberList(), numberList()];
    for (let index = 0; index < side.length; index++) if (within[index] && !held[index]) others[side[index]].push(waits[index]);
    if (others.some(({ length }) => length < FEWEST)) continue;
    const [theirsNow, othersNow, elsewhereNow] = [theirs, others, elsewhere].map((sides) => { const [before, now] = sides.map((list) => middle(list.all())); return { before: before.at, now: now.at, more: now.at - before.at, error: Math.hypot(before.error, now.error) }; });
    // Clearly longer than what is told of all of the group, and neither the others of it nor the same value elsewhere changed.
    const { more, error } = theirsNow;
    if (more < is - was || more <= 2 * ERRORS * error || [othersNow, elsewhereNow].some((other) => Math.abs(other.more) + ERRORS * other.error > STILL * more) || more <= most) continue;
    most = more; best = { group: part.group, median: [theirsNow.before, theirsNow.now] };
  }
  return best;
}

/** The same of a part of the log whose cases take longer since then, where one wait is most of that. */
export function* withOnlyThoseSlices(parts: readonly PartChange[], columns: readonly LogPart[], { table }: Pick<LogCases, "table">, when: CasePeriods, clock: LogClock, measure: SpanMeasure): Slices<PartChange[]> {
  const out: PartChange[] = [];
  for (const part of parts) {
    const { group, mean, reasons, origins, ofStep, hands, from: since, at, periods } = part, [first] = reasons ?? [];
    const only = first && !origins?.length && !ofStep && !hands && mean[1] > mean[0] && first.gap >= MOST_OF_IT * (mean[1] - mean[0]) ? yield* onlyThoseOf({ value: { kind: "time", from: first.from, to: first.to }, from: since, at, periods, group }, columns, table, when, clock, measure) : null;
    out.push(only ? { ...part, only } : part);
  }
  return out;
}

/** Without a `median` it is that of all these cases. */
function* sparedOf({ median, ...change }: Changed & { median?: ValueChange["median"] }, columns: readonly LogPart[], table: LogCases["table"], when: CasePeriods, clock: LogClock, measure: SpanMeasure): Slices<SparedTime | null> {
  const sides = median && !(median[1] > median[0]) ? null : yield* waitsOf(change, table, when, clock, measure);
  if (!sides) return null;
  const { side, waits } = sides;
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
export const sparedTimeText = ({ spared, only }: Pick<ValueChange, "spared" | "only">, duration: (seconds: number) => string): string =>
  only ? ` It is only those with ${only.group.name.words.slice("cases with ".length)}: ${duration(only.median[1])}, ${duration(only.median[0])} before.` : spared ? ` ${spared.group.name.words[0].toUpperCase()}${spared.group.name.words.slice(1)} still spend ${duration(spared.median)} there.` : "";

/**
 * " The wait is longer since Aug 2025, but not for cases with Vorhaben “Umbau”.": beside a step that more cases come to than get done, which has the figures
 * in working days already. `dated`: it is said there since when.
 */
export function longerWaitText({ since, spared }: Pick<ValueChange, "since" | "spared">, dated: boolean): ComparisonText[] {
  const named = spared?.group.name.words;
  if (dated) return named ? [` ${named[0].toUpperCase()}${named.slice(1)} wait no longer than before.`] : [];
  return [" The wait is longer ", { b: `since ${since.since ?? since.short}` }, ...(named ? [", but not for ", { b: named }] : []), "."];
}

/** Round TH: " It is only those with Sent by “Letter”, which spend 13 days there, 8.4 days before." */
export const onlyThoseText = ({ only }: Pick<PartChange, "only">, duration: (seconds: number) => string): string =>
  only ? ` It is only those with ${only.group.name.words.slice("cases with ".length)}, which spend ${duration(only.median[1])} there, ${duration(only.median[0])} before.` : "";
