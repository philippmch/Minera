// Round RZ: what is told of a region, a team or two things together, held against whose cases they are (same-owners.ts).
//
// Customers differ: one returns half of what it orders, one takes a month to pay. A region or a team is its customers, so each of them is off by the few it
// happened to get, and as each customer has a hundred orders, nothing of that looks like luck. Four logs of 28,000 orders in which neither region, segment,
// size nor team made any difference had ten lines like "26% of the cases with region “South” and account team “Team 1” go through “Returned”, 6% of the
// others". What is told of a customer by name stays: that is what stands behind it.
import { caseSpan, caseValues, logStartSource, rowTest, type AttributeBreakdown, type AttributeValueRow, type DurationStandOut, type SpanMeasure, type WaitStandOut } from "./attribute-breakdown";
import { bunchSlices } from "./bunches";
import type { CombinedCause } from "./combined-causes";
import { casesOfLogSlices } from "./flat-cases";
import type { OutcomeStandOut } from "./outcomes";
import type { LogCases } from "./over-time";
import { beyondOwners, ownersSlices, type Owners } from "./same-owners";
import { beyondKindSlices } from "./own-kind";
import { inChunks, type Slices } from "./slices";
import { caseTimesWalk } from "./step-spans";
import type { Trace } from "./types";

interface Log { traces: readonly Trace[]; breakdowns: readonly AttributeBreakdown[]; activities?: readonly string[] }
/** Whose cases they are; round SZ: or which came together (bunches.ts). */
function* ownersOfLog({ traces, breakdowns, activities }: Log): Slices<Owners | null> { return (yield* ownersSlices(traces, breakdowns)) ?? (activities ? yield* bunchSlices(yield* casesOfLogSlices(traces, activities)) : null); }
/** What a finding counts of each case: NaN for one that does not count. */
type Valued = Float64Array;

/** What a value by itself is asked for: each has passed the bar of all that were asked once, and of 300 customers a true difference seldom goes four errors beyond. */
export const BY_ITSELF = 1;
/** The values asked about, any two of which may come together. */
const valuesOf = ({ breakdowns }: Log, { names }: Owners) => breakdowns.reduce((sum, { key, level, perCase, values }) => sum + ((level === "case" || perCase) && !names.has(key) ? values.length : 0), 0);
const pairsOf = (values: number) => Math.max(1, values * (values - 1) / 2);

/** 1 for the cases with a value of the column, 0 for those with another, -1 for those without one. */
function* sideOfRow({ traces, breakdowns }: Log, key: string, level: string, row: AttributeValueRow): Slices<Int8Array | null> {
  const entry = breakdowns.find((one) => one.key === key && one.level === level), side = new Int8Array(traces.length).fill(-1);
  if (!entry) return null;
  const valueOf = caseValues(traces, entry), hit = rowTest(row);
  yield* inChunks(traces.length, (from, to) => { for (let index = from; index < to; index++) { const value = valueOf(index); if (value !== null && value !== undefined && value !== "") side[index] = hit(value) ? 1 : 0; } });
  return side;
}

/** Whether each case that is over goes through a step, does it again or ends with it; NaN for those that do not come to `after`. */
function* comesValued({ table: { offsets, steps, ids }, running }: LogCases, step: number, { after, again }: { after?: number; again?: true }): Slices<Valued> {
  const value = new Float64Array(ids.length).fill(NaN);
  yield* inChunks(ids.length, (from, to) => { for (let index = from; index < to; index++) {
    if (running[index]) continue;
    let times = 0, reached = after === undefined;
    for (let at = offsets[index]; at < offsets[index + 1]; at++) { if (steps[at] === step) times++; if (steps[at] === after) reached = true; }
    if (reached) value[index] = times >= (again ? 2 : 1) ? 1 : 0;
  } });
  return value;
}

/** How long each case takes, or waits from one step to another, by its size: a few that take far longer make an average of their own. */
const sized = (seconds: number) => Math.log1p(Math.max(0, seconds));
function* spanValued(traces: readonly Trace[], measure: SpanMeasure): Slices<Valued> {
  const value = new Float64Array(traces.length).fill(NaN), source = logStartSource(traces);
  yield* inChunks(traces.length, (from, to) => { for (let index = from; index < to; index++) { const span = caseSpan(traces[index], source); if (span) value[index] = sized(measure(span.first, span.last)); } });
  return value;
}
/** Round SD: the same in seconds. */
export function* caseSecondsSlices(traces: readonly Trace[], measure: SpanMeasure): Slices<Valued> {
  const value = yield* spanValued(traces, measure);
  return Float64Array.from(value, Math.expm1);
}
function* timeValued(table: LogCases["table"], holds: (from: number | null, to: number) => boolean, measure: SpanMeasure): Slices<Valued> {
  const size = table.ids.length, value = new Float64Array(size).fill(NaN), walk = yield* caseTimesWalk(table, measure);
  yield* inChunks(size, (from, to) => { for (let index = from; index < to; index++) {
    let sum = 0, times = 0;
    walk(index, (begin, end, own) => { if (holds(begin, end)) { sum += own; times++; } });
    if (times) value[index] = sized(sum / times);
  } });
  return value;
}

/** Without the other value nearly all of it is said to lie with ("Above all with account team “Team 5”: 48%, the others there 11%"), where that is luck. */
function* placedBeyond<T extends { within?: { label: string } }>(item: T, side: Int8Array, value: Valued, log: Log, owners: Owners): Slices<T> {
  const { label } = item.within ?? {}, entry = label && log.breakdowns.find(({ key, level, perCase, values }) => (level === "case" || perCase) && !owners.names.has(key) && values.some((row) => `${key} “${row.label}”` === label));
  if (!entry) return item;
  const there = yield* sideOfRow(log, entry.key, entry.level, entry.values.find((row) => `${entry.key} “${row.label}”` === label)!), values = valuesOf(log, owners);
  return !there || beyondOwners(owners, there.map((one, index) => side[index] === 1 ? one : -1), value, pairsOf(values)) ? item : { ...item, within: undefined };
}

/**
 * What `find` finds in the columns and `stands` leaves; where some of it goes, looked for once more without these values: three of a region's four customers
 * pay late, which was told as the region's and said of none of them.
 */
export function* foundBeyondOwners<T extends { key: string; level: string; row: AttributeValueRow }>(breakdowns: readonly AttributeBreakdown[], find: (breakdowns: readonly AttributeBreakdown[]) => Slices<T[]>, stands: (found: T[]) => Slices<T[]>): Slices<T[]> {
  const found = yield* find(breakdowns), left = yield* stands(found), gone = found.filter(({ key, row }) => !left.some((item) => item.key === key && item.row === row));
  if (!gone.length) return left;
  const without = breakdowns.flatMap((entry) => {
    const own = gone.filter(({ key, level }) => key === entry.key && level === entry.level).map(({ row }) => row);
    // Of ranges told as one the column goes.
    return !own.length ? [entry] : own.every((row) => entry.values.includes(row)) ? [{ ...entry, values: entry.values.filter((row) => !own.includes(row)) }] : [];
  });
  return yield* stands(yield* find(without));
}

/** The outcomes that go with a value whoever's cases they are. */
export function* outcomesBeyondOwners(found: OutcomeStandOut[], log: Log, counted: LogCases): Slices<OutcomeStandOut[]> {
  const asked = found.filter(({ limit }) => !limit), owners = asked.length ? yield* ownersOfLog(log) : null;
  if (!owners) return found;
  const out: OutcomeStandOut[] = [];
  for (const item of found) {
    if (item.limit || item.before !== undefined || owners.names.has(item.key)) { out.push(item); continue; }
    const side = yield* sideOfRow(log, item.key, item.level, item.row);
    if (!side) { out.push(item); continue; }
    const value = yield* comesValued(counted, item.step, {});
    if (beyondOwners(owners, side, value, BY_ITSELF)) out.push(yield* placedBeyond(item, side, value, log, owners));
    yield;
  }
  return out;
}

/** The values whose cases take longer whoever's they are. */
export function* longerBeyondOwners(found: DurationStandOut[], log: Log, measure: SpanMeasure): Slices<DurationStandOut[]> {
  const owners = found.length ? yield* ownersOfLog(log) : null;
  if (!owners || found.every(({ key, step }) => step !== null || owners.names.has(key))) return found;
  const value = yield* spanValued(log.traces, measure), out: DurationStandOut[] = [];
  for (const item of found) {
    const side = item.step !== null || owners.names.has(item.key) ? null : yield* sideOfRow(log, item.key, item.level, item.row);
    if (!side) out.push(item);
    else if (beyondOwners(owners, side, value, BY_ITSELF)) out.push(yield* placedBeyond(item, side, value, log, owners));
    yield;
  }
  return out;
}

/** The values whose cases wait longer whoever's they are. */
export function* waitsBeyondOwners(found: WaitStandOut[], log: Log, table: LogCases["table"], measure: SpanMeasure): Slices<WaitStandOut[]> {
  const owners = found.length ? yield* ownersOfLog(log) : null;
  if (!owners || found.every(({ key, onStep }) => onStep || owners.names.has(key))) return found;
  const out: WaitStandOut[] = [];
  for (const item of found) {
    const side = item.onStep || owners.names.has(item.key) ? null : yield* sideOfRow(log, item.key, item.level, item.row), { step, direction, neighbour } = item;
    if (!side) { out.push(item); continue; }
    const value = yield* timeValued(table, (from, to) => from !== null && (direction === "before" ? to === step && (neighbour === null || from === neighbour) : from === step && (neighbour === null || to === neighbour)), measure);
    if (beyondOwners(owners, side, value, BY_ITSELF)) out.push(yield* placedBeyond(item, side, value, log, owners));
    yield;
  }
  return out;
}

/** What goes with two things together whoever's cases they are. */
export function* combinedBeyondOwners(found: CombinedCause[], log: Log, counted: LogCases, measure: SpanMeasure): Slices<CombinedCause[]> {
  const owners = found.length ? yield* ownersOfLog(log) : null;
  if (!owners) return found;
  const values = valuesOf(log, owners), out: CombinedCause[] = [];
  let spans: Valued | null = null;
  for (const item of found) {
    const { causes, ids, comes, waits } = item;
    if (causes.some((cause) => "key" in cause && owners.names.has(cause.key))) { out.push(item); continue; }
    const side = new Int8Array(log.traces.length);
    for (const index of ids) side[index] = 1;
    const value: Valued | null = comes ? yield* comesValued(counted, comes.step, comes) : !waits ? null
      : waits.from === null && waits.to === null ? spans ??= yield* spanValued(log.traces, measure)
      : yield* timeValued(counted.table, (from, to) => from === waits.from && to === waits.to, measure);
    if (!value || beyondOwners(owners, side, value, causes.length > 1 ? pairsOf(values) : BY_ITSELF)) out.push(item);
    yield;
  }
  return out;
}

/** Round SB: and of those told by name what is not told of all their kind (own-kind.ts). */
export function* outcomesBeyondKind(found: OutcomeStandOut[], log: Log, counted: LogCases): Slices<OutcomeStandOut[]> {
  const kinds = new Map<AttributeBreakdown, Int32Array[]>(), stand = (item: OutcomeStandOut) => beyondKindSlices([item], log, function* (item) { return item.limit || item.before !== undefined ? null : yield* comesValued(counted, item.step, {}); }, true, kinds), out: OutcomeStandOut[] = [];
  for (const item of found) {
    const [own] = yield* stand(item), { further } = item;
    if (!further || item.limit || item.before !== undefined) { if (own) out.push(own); continue; }
    // What else it does stands by itself: one lift is called for again nine times in ten, and closed as all under a contract are.
    const [other] = yield* stand({ ...item, step: further.step, twin: further.twin, last: further.last, held: further.held, othersHeld: further.othersHeld, further: undefined, more: undefined, after: undefined, within: undefined, leads: undefined });
    if (own) out.push(other ? own : { ...own, further: undefined }); else if (other) out.push(other);
  }
  return out;
}
export const longerBeyondKind = (found: DurationStandOut[], log: Log, measure: SpanMeasure): Slices<DurationStandOut[]> => beyondKindSlices(found, log, function* (item) { return item.step !== null ? null : yield* spanValued(log.traces, measure); }, false);
export const waitsBeyondKind = (found: WaitStandOut[], log: Log, table: LogCases["table"], measure: SpanMeasure): Slices<WaitStandOut[]> => beyondKindSlices(found, log, function* ({ onStep, step, direction, neighbour }) {
  return onStep ? null : yield* timeValued(table, (from, to) => from !== null && (direction === "before" ? to === step && (neighbour === null || from === neighbour) : from === step && (neighbour === null || to === neighbour)), measure);
}, false);
