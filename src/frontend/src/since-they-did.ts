// Round SF: since when more or fewer cases go through a step, by when they came to where that is decided, not by when they began.
//
// A hospital has too few beds since April: a quarter of its operations are cancelled on the day, 7% before. A patient is admitted two
// months after the referral, and "Since Feb 2025 25% of the cases with hospital “St Anne” go through “Cancelled on the day”" named
// those referred in February. Whoever looks for what happened in February finds nothing. So a changed share is looked at again by
// when the cases came to the step before it, and dated so where that parts the periods at least as clearly. Waits are dated in the
// same way by waits-began.ts, and what only some of the cases come to by onward-changes.ts. Where cases take days, both say the same.
import { RUNNING } from "./case-target";
import type { CaseGroup } from "./case-groups";
import { changePoint } from "./group-overview";
import type { LogChanges } from "./log-changes";
import type { LogClock } from "./log-clock";
import { UNFINISHED, type CasePeriods } from "./log-parts";
import type { LogCases } from "./over-time";
import { wide, type ShareChange } from "./share-changes";
import { inChunks, type Slices } from "./slices";
import { periodsOf } from "./waits-began";

/** Standard errors a change must have at least, as by when the cases started. */
const ERRORS = 4.5;
/** Of the cases that do the step, the part that comes to it straight from the same one before; and of all cases told of, the part that must come to that one. */
const FROM_THERE = 0.6, COME_THERE = 0.5;
/** How much of what parts the periods by the start the new day must part at least: a little less is luck, and the day is the right one. */
const AS_CLEAR = 0.95;
/** Changes looked at again, at most: one goes through the whole log twice. */
const MOST = 8;

/** The period a change is since among those the cases started in, however it is dated. */
export const startedAt = ({ began, at }: Pick<ShareChange, "began" | "at">): number => began?.at ?? at;
/** The place of a period of that name among those the cases started in, -1 for none. */
export const startPlace = ({ began, periods }: Pick<ShareChange, "began" | "periods">, name: string): number => began ? began.names.indexOf(name) : periods.findIndex((period) => period.name === name);

/** Whether a change is one of how many cases go through a step, and no more is told of it that goes by when they started. */
export const mayBeDated = ({ deed, limit, replaces, lastDone, atLeast, along, systems, stops, reach, after, reached, began }: ShareChange) =>
  deed.kind === "through" && !limit && replaces === undefined && !lastDone && !atLeast && !along && !systems && !stops && !reach && !after && reached === undefined && !began;

/** What was found, with the changed shares of steps that come long after the start dated by when the cases came there. */
export function* sinceTheyDidSlices(found: LogChanges, cases: Pick<LogCases, "table" | "running">, when: CasePeriods, clock: LogClock): Slices<LogChanges> {
  const steps: ShareChange[] = [];
  let looked = 0;
  for (const change of found.steps) steps.push(mayBeDated(change) && looked++ < MOST ? (yield* datedSlices(change, cases, when, clock)) ?? change : change);
  return { ...found, steps };
}

function* datedSlices(change: ShareChange, { table, running }: Pick<LogCases, "table" | "running">, when: CasePeriods, clock: LogClock): Slices<ShareChange | null> {
  const { offsets, steps, ends, names } = table, size = when.of.length, { group, deed } = change, step = (deed as { step: number }).step, mine = (index: number) => !group || group.holds(index);
  // The step most of them come from.
  const from = new Int32Array(names.length);
  let doing = 0, all = 0;
  yield* inChunks(size, (lower, upper) => { for (let index = lower; index < upper; index++) {
    if (when.of[index] < 0 || !mine(index)) continue;
    all++;
    for (let at = offsets[index]; at < offsets[index + 1]; at++) if (steps[at] === step) { doing++; if (at > offsets[index]) from[steps[at - 1]]++; break; }
  } });
  const before = from.indexOf(Math.max(...from));
  if (!doing || before === step || from[before] < FROM_THERE * doing) return null;
  // When each case first came there, what it came to from then on, and whether it stands there still.
  const places: number[] = [], moments: number[] = [];
  yield* inChunks(size, (lower, upper) => { for (let index = lower; index < upper; index++) {
    if (when.of[index] < 0) continue;
    let at = offsets[index];
    while (at < offsets[index + 1] && steps[at] !== before) at++;
    if (at < offsets[index + 1] && !Number.isNaN(ends[at])) { places.push(index); moments.push(ends[at]); }
  } });
  const came = Uint8Array.from(places, (index) => mine(index) ? 1 : 0);
  if (came.reduce((sum, own) => sum + own, 0) < COME_THERE * all) return null;
  const periods = yield* periodsOf(moments, clock);
  if (!periods) return null;
  const { groups, of } = periods, stands = (index: number) => running[index] === RUNNING && steps[offsets[index + 1] - 1] === before;
  const does = (index: number, what: number) => { let at = offsets[index]; while (steps[at] !== before) at++; for (at++; at < offsets[index + 1]; at++) if (steps[at] === what) return true; return false; };
  const held = new Uint8Array(places.length), still = new Uint8Array(places.length);
  yield* inChunks(places.length, (lower, upper) => { for (let place = lower; place < upper; place++) { held[place] = Number(does(places[place], step)); still[place] = Number(stands(places[place])); } });
  const tally = { all: groups.map(() => 0), held: groups.map(() => 0), open: groups.map(() => 0) };
  places.forEach((_, place) => { if (came[place] && of[place] >= 0) { tally.all[of[place]]++; tally.held[of[place]] += held[place]; tally.open[of[place]] += still[place]; } });
  const usable = groups.map((_, at) => at).filter((at) => tally.all[at] > tally.open[at] && tally.open[at] < UNFINISHED * tally.all[at]);
  if (usable.length < 4) return null;
  const pick = (values: readonly number[]) => usable.map((at) => values[at]), point = changePoint(pick(tally.all), pick(tally.held), pick(tally.held), ERRORS, wide);
  if (!point) return null;
  const since = usable[point.at], [was, is] = change.held.map((own, side) => own / change.cases[side]), from1 = groups[since].from ?? "";
  // The same way round, and later: a step cannot change for cases before they come to it.
  if (Math.sign(point.mean[1] - point.mean[0]) !== Math.sign(is - was) || !(from1 > change.from)) return null;
  const apart = ([first, second]: readonly [number, number], [a, b]: readonly [number, number]) => (b - a) ** 2 * first * second / (first + second) ** 2;
  if (apart(point.cases, point.mean) < AS_CLEAR * apart(change.cases, [was, is])) return null;
  const counts = new Set(usable);
  yield;
  /** Of those `among`, before and since: how many came there, and how many of them came to `what`. */
  const sides = (among: (index: number) => boolean, what = step): { cases: [number, number]; held: [number, number] } => {
    const out: { cases: [number, number]; held: [number, number] } = { cases: [0, 0], held: [0, 0] };
    places.forEach((index, place) => { if (!counts.has(of[place]) || still[place] || !among(index)) return; const side = Number(of[place] >= since); out.cases[side]++; out.held[side] += what === step ? held[place] : Number(does(index, what)); });
    return out;
  };
  const shares = (of: CaseGroup): readonly [number, number] => { const { cases, held } = sides((index) => mine(index) && of.holds(index)); return [held[0] / Math.max(1, cases[0]), held[1] / Math.max(1, cases[1])]; };
  const own = sides(mine), others = change.others ? sides((index) => !mine(index)) : null, rises = is > was;
  if (Math.min(...own.cases) === 0 || others && Math.min(...others.cases) === 0) return null;
  const behind: number[] = [];
  places.forEach((index, place) => { if (came[place] && counts.has(of[place]) && of[place] >= since && !still[place] && Boolean(held[place]) === rises) behind.push(index); });
  return {
    ...change, ...own, others, since: groups[since].name, from: from1, at: since, reached: before, behind: Int32Array.from(behind),
    began: { at: change.at, names: change.periods.map(({ name }) => name) },
    instead: change.instead && { step: change.instead.step, held: sides(mine, change.instead.step).held },
    ...(change.within ? { within: { ...change.within, shares: shares(change.within.group) } } : {}), ...(change.above ? { above: { ...change.above, shares: shares(change.above.group) } } : {}),
    periods: groups.map(({ name }, at) => ({ name: name.short, cases: tally.all[at], held: tally.held[at], usable: counts.has(at) })),
  };
}
