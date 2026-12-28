// Round LM-C255: the one person a time is longer or shorter by since then.
//
// A bank's new clerk needs four days to check an applicant's papers, the others one. "Since Sep 2025 cases typically spend
// 1.7 days between “Credit checked” and “Papers checked”, 1.1 before" was said of all cases, as if everybody had become
// slower; change-hands.ts names who does most of a step since then, and a new colleague among six does a sixth of it. Where
// a time is what it was as soon as one person's cases are left out, it is told of them: new to the step, or not.
import type { SpanMeasure } from "./attribute-breakdown";
import { errorsAmong } from "./chance";
import type { GroupName } from "./compare";
import type { FlatCases } from "./flat-cases";
import { clockDay, type LogClock } from "./log-clock";
import { FEWEST, type CasePeriods } from "./log-parts";
import { numberList, placeList } from "./number-list";
import { inChunks, type Slices } from "./slices";
import { ascending, shareRanks } from "./sorted";
import { caseTimesWalk } from "./step-spans";
import { middleOf } from "./timing-overview";
import type { ValueChange } from "./value-changes";

/** Who does the step the time ends with, the middle one of theirs since then and before (null: hardly any), and of all others before and since. */
export interface ChangeDoer { name: string; step: number; now: number; before: number | null; others: readonly [number, number]; /** Their cases since then, by their places in the log. */ ids: Int32Array; }

/** The part of the change with them that there may be with the others, and of the change in all that may be left without them. */
const ELSEWHERE = 0.2, LEFT = 0.4;
/** From this share of the step on since then it is everybody's time that changed, or change-hands.ts tells who took it over. */
const MOST_OF_IT = 0.6;
/** People looked at, those with the most of the step. */
const LOOKED_AT = 200;

/** The changed times with the person they changed by, where nothing else is told of them yet. */
export function* withDoersSlices(changes: readonly ValueChange[], table: FlatCases, { of }: CasePeriods, clock: LogClock, measure: SpanMeasure): Slices<ValueChange[]> {
  const out: ValueChange[] = [];
  for (const change of changes) { const doer = change.hands || change.hours ? null : yield* doerOf(change, table, of, clock, measure); out.push(doer ? { ...change, doer } : change); }
  return out;
}

function* doerOf({ value, group, at, from: since, periods, median, started }: ValueChange, table: FlatCases, of: CasePeriods["of"], clock: LogClock, measure: SpanMeasure): Slices<ChangeDoer | null> {
  const { offsets, steps, ends, people } = table;
  if (value.kind !== "time" || !people) return null;
  const walk = yield* caseTimesWalk(table, measure), times = numberList(), sides = placeList(), doers = placeList();
  yield* inChunks(table.ids.length, (lower, upper) => { for (let index = lower; index < upper; index++) {
    if (of[index] < 0 || !started && !periods[of[index]].usable || group && !group.holds(index)) continue;
    let spent = NaN, begun = value.from === null;
    walk(index, (from, to, own) => { if (Number.isNaN(spent) && from === value.from && to === value.to) spent = own; });
    if (Number.isNaN(spent)) continue;
    // The first time the step is done after the one it is waited from.
    let place = offsets[index], moment = NaN;
    for (; place < offsets[index + 1] && !(begun && steps[place] === value.to); place++) if (steps[place] === value.from) { begun = true; moment = ends[place]; }
    if (place === offsets[index + 1] || people.of[place] < 0) continue;
    if (Number.isNaN(moment)) moment = ends[place];
    if (started && Number.isNaN(moment)) continue;
    times.push(spent); doers.push(people.of[place]); sides.push(Number(started ? clockDay(clock, moment) >= since : of[index] >= at));
  } });
  const all = times.all(), who = doers.all(), side = sides.all();
  if (all.length < 4 * FEWEST) return null;
  yield;
  const count = people.names.length, cases = new Float64Array(2 * count), sums = new Float64Array(2 * count), ranks = shareRanks(all), total = [0, 0], sum = [0, 0], longer = median[1] > median[0] ? 1 : -1;
  for (let one = 0; one < all.length; one++) { const cell = 2 * who[one] + side[one]; cases[cell]++; sums[cell] += ranks[one]; total[side[one]]++; sum[side[one]] += ranks[one]; }
  let best = -1, most = errorsAmong(LOOKED_AT);
  for (let person = 0; person < count; person++) {
    const own = cases[2 * person + 1], rest = total[1] - own;
    if (own < FEWEST || own >= MOST_OF_IT * total[1]) continue;
    // Ranks from 0 to 1 are spread with a variance of a twelfth.
    const errors = longer * (sums[2 * person + 1] / own - (sum[1] - sums[2 * person + 1]) / rest) / Math.sqrt((1 / own + 1 / rest) / 12);
    if (errors > most) { best = person; most = errors; }
  }
  if (best < 0) return null;
  yield;
  const own: number[][] = [[], []], others: number[][] = [[], []];
  for (let one = 0; one < all.length; one++) (who[one] === best ? own : others)[side[one]].push(all[one]);
  if (others[0].length < FEWEST) return null;
  const middle = (list: number[]) => middleOf(ascending(list)), now = middle(own[1]), before = own[0].length >= FEWEST ? middle(own[0]) : null, rest = [middle(others[0]), middle(others[1])] as const;
  const theirs = longer * (now - (before ?? rest[0])), without = longer * (rest[1] - rest[0]);
  if (!(theirs > 0 && without <= ELSEWHERE * theirs && without <= LEFT * longer * (median[1] - median[0]))) return null;
  yield;
  // Round LM-C256: whoever keeps their cases means all of them since then, also those that came to the step another way, or are of a month not over yet.
  const ids = placeList();
  yield* inChunks(table.ids.length, (lower, upper) => { for (let index = lower; index < upper; index++) {
    if (of[index] < 0 || !started && of[index] < at || group && !group.holds(index)) continue;
    for (let place = offsets[index]; place < offsets[index + 1]; place++) if (steps[place] === value.to && people.of[place] === best && (!started || clockDay(clock, ends[place]) >= since)) { ids.push(index); break; }
  } });
  return { name: (people.spelled ?? people.names)[best], step: value.to, now, before, others: rest, ids: ids.all() };
}

/** Their cases, for a filter. */
export const doerCasesWords = ({ name, step }: Pick<ChangeDoer, "name" | "step">, since: GroupName, names: readonly string[]): string => `cases since ${since.since ?? since.short} where ${name} did “${names[step]}”`;

/** " That comes from J. Kaya, new to “Papers checked”: 4.9 days there; with the others 1.2 days, 1.1 days before." */
export function doerText({ name, step, now, before, others: [then, still] }: ChangeDoer, names: readonly string[], duration: (seconds: number) => string): string {
  const [own, was, rest, until] = [now, before, still, then].map((seconds) => seconds === null ? "" : duration(seconds));
  return ` That comes from ${name}${before === null ? `, new to “${names[step]}”: ${own} there` : `: ${own} where “${names[step]}” is theirs, ${was} before`}; with the others ${rest}, ${rest === until ? "as before" : `${until} before`}.`;
}
