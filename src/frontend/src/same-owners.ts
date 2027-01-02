// Round RZ: cases that belong together: the visits of a patient, the rounds of a contract, the orders of a customer.
//
// 1,100 patients who come three times a week, read with a case for each visit, opened with "Since June 53% of the cases with room “Room 3” have
// ward “B”, 35% before". That is some thirty patients more in one ward than in the other, each of them with a hundred visits, all in the same
// room and the same ward: 20,000 cases, and as much luck in it as in 200. A change counts as many cases as there are, as if each were drawn by
// itself. Where a column says whose they are, what changed is held here against how far the owners lie apart as well, each with all of its cases.
import type { AttributeBreakdown, SpanMeasure } from "./attribute-breakdown";
import type { CaseGroup } from "./case-groups";
import { errorsAmong } from "./chance";
import { firstCell } from "./lean-cases";
import type { GroupOverview } from "./group-overview";
import type { LogChanges } from "./log-changes";
import type { CasePeriods } from "./log-parts";
import type { LogCases } from "./over-time";
import { deedSlices } from "./share-changes";
import { inChunks, sharedSlices, type Slices } from "./slices";
import { caseTimesWalk } from "./step-spans";
import type { Trace } from "./types";
import type { CaseTime } from "./value-changes";

/** Each case's owner, from 0 on, -1 where none is named; and how many there are. */
export interface Owners { label: string; of: Int32Array; count: number; /** Columns that name the owner, or one of what the owner has ("Customer", "Contract"): what is told of one of their values is told of the owner. */ names: ReadonlySet<string> }

/** Owners there are at least, and cases each has on average; the part of the cases that must name one. */
const FEWEST = 20, EACH = 3, NAMED = 0.9;
/** The columns an owner keeps: of so many values at most, none of which nearly all cases have, the same in so many of an owner's cases; how many of them there are, and of all such columns. */
const KINDS = 24, NEARLY_ALL = 0.9, KEPT = 0.98, COLUMNS = 2, OF_ALL = 0.5;

const known = sharedSlices<Owners | null>();
/** Whose cases they are, where a column says so: its values come back in many cases, and what the other columns say of a case goes by them. */
export const ownersSlices = (traces: readonly Trace[], breakdowns: readonly AttributeBreakdown[]): Slices<Owners | null> => known(traces, [breakdowns.map(({ level, key }) => `${level}:${key}`).join("\u0000")], () => findOwners(traces, breakdowns));

function* findOwners(traces: readonly Trace[], breakdowns: readonly AttributeBreakdown[]): Slices<Owners | null> {
  const size = traces.length, own = breakdowns.filter(({ level, perCase, dates, cases }) => (level === "case" || perCase) && !dates && cases >= NAMED * size);
  const several = own.filter(({ distinct }) => distinct >= FEWEST && distinct * EACH <= size), kinds = own.filter(({ distinct }) => distinct > 1 && distinct <= KINDS);
  if (!several.length || kinds.length < COLUMNS) return null;
  const read = function* ({ level, key }: AttributeBreakdown): Slices<{ of: Int32Array; count: number; most: number }> {
    const places = new Map<string, number>(), of = new Int32Array(size).fill(-1), counts: number[] = [];
    yield* inChunks(size, (from, to) => { for (let index = from; index < to; index++) {
      const value = level === "case" ? traces[index].attributes?.[key] : firstCell(traces[index], key);
      if (value === null || value === undefined || value === "") continue;
      let place = places.get(value);
      if (place === undefined) { places.set(value, place = places.size); counts.push(0); }
      of[index] = place; counts[place]++;
    } });
    return { of, count: places.size, most: counts.reduce((most, count) => Math.max(most, count), 0) };
  };
  const said: Int32Array[] = [];
  for (const column of kinds) { const { of, most } = yield* read(column); if (most <= NEARLY_ALL * size) said.push(of); }
  if (said.length < COLUMNS) return null;
  let best: (Omit<Owners, "names"> & { kept: number }) | null = null;
  const naming: { key: string; of: Int32Array; count: number }[] = [];
  for (const column of several) {
    const { of, count } = yield* read(column);
    naming.push({ key: column.key, of, count });
    let kept = 0;
    for (const kind of said) {
      const first = new Int32Array(count).fill(-1);
      let same = 0, all = 0;
      yield* inChunks(size, (from, to) => { for (let index = from; index < to; index++) {
        const owner = of[index];
        if (owner < 0) continue;
        if (first[owner] < 0) { first[owner] = kind[index]; continue; }
        all++;
        if (kind[index] === first[owner]) same++;
      } });
      if (same >= KEPT * all) kept++;
    }
    // Of a customer and each of their contracts the customer: there are fewer of them.
    if (kept >= Math.max(COLUMNS, OF_ALL * said.length) && (!best || kept > best.kept || kept === best.kept && count < best.count)) best = { label: column.key, of, count, kept };
  }
  if (!best) return null;
  const { label, of: owner, count } = best, names = new Set([label]);
  for (const other of naming) if (other.count >= count) {
    const first = new Int32Array(other.count).fill(-1);
    let same = 0;
    yield* inChunks(size, (from, to) => { for (let index = from; index < to; index++) if (other.of[index] >= 0) { if (first[other.of[index]] < 0) first[other.of[index]] = owner[index]; if (first[other.of[index]] === owner[index]) same++; } });
    if (same >= KEPT * size * NAMED) names.add(other.key);
  }
  return { label, of: owner, count, names };
}

/**
 * By how many standard errors the average of `value` differs between the cases of side 0 and those of side 1 (-1: neither), an owner's cases counted
 * together, whichever side they are on; the difference; how many owners there are; and how many of a side, less one, with equally many cases each there
 * would be (`free`): of nine customers of whom one has half the cases some three. Null where either side has no case.
 */
export function apartByOwner({ of, count }: Pick<Owners, "of" | "count">, side: ArrayLike<number>, value: ArrayLike<number>): { errors: number; gap: number; owners: number; free: number } | null {
  const cases = [0, 0], sums = [0, 0], each = [new Float64Array(count), new Float64Array(count)], off = new Float64Array(count), least = [Infinity, Infinity], most = [-Infinity, -Infinity];
  for (let index = 0; index < of.length; index++) if (side[index] >= 0 && of[index] >= 0 && !Number.isNaN(value[index])) { const at = side[index]; cases[at]++; sums[at] += value[index]; each[at][of[index]]++; least[at] = Math.min(least[at], value[index]); most[at] = Math.max(most[at], value[index]); }
  if (!cases[0] || !cases[1]) return null;
  const means = sums.map((sum, at) => sum / cases[at]), gap = means[1] - means[0];
  // Round SZ: none of an airline's planes that landed since July came from where the vet looks at what they bring, 18% of its freight before. A side on which all are alike does not say how far its owners differ: both
  // are held against the average of all then, as if nothing had changed.
  const alike = [0, 1].some((at) => least[at] === most[at]), all = (sums[0] + sums[1]) / (cases[0] + cases[1]);
  for (let index = 0; index < of.length; index++) if (side[index] >= 0 && of[index] >= 0 && !Number.isNaN(value[index])) off[of[index]] += (side[index] ? 1 : -1) * (value[index] - (alike ? all : means[side[index]])) / cases[side[index]];
  const free = Math.min(...each.map((own, at) => cases[at] ** 2 / own.reduce((sum, one) => sum + one * one, 0))) - 1, squares = off.reduce((sum, one) => sum + one * one, 0) * (free > 0 ? (free + 1) / free : 1);
  return { gap, errors: squares ? Math.abs(gap) / Math.sqrt(squares) : gap ? Infinity : 0, owners: each[0].reduce((sum, one, at) => sum + Number(one + each[1][at] > 0), 0), free };
}
/** The bar of so few owners: Student's t, by the first terms of its expansion around the normal distribution. */
const barOf = (z: number, free: number) => free < 1 ? Infinity : z + (z ** 3 + z) / (4 * free) + (5 * z ** 5 + 16 * z ** 3 + 3 * z) / (96 * free * free);

/** Fewer owners than this on both sides together: what changed is told of these. */
const FEW = 10;

/** Round SB: whether that all cases take longer or shorter since a period is within what whose cases came before and since then makes, as one change of `periods` looked for. */
export function* onlyWhoCameSlices(owners: Owners, when: CasePeriods, { change, rows }: Pick<GroupOverview, "change" | "rows">): Slices<boolean> {
  const at = change ? when.periods.findIndex(({ from }) => from === change.from) : -1;
  if (at < 0) return false;
  const told = when.periods.map(({ id }) => rows.find((row) => row.id === id)), side = new Int8Array(when.of.length).fill(-1);
  yield* inChunks(side.length, (from, to) => { for (let index = from; index < to; index++) { const period = when.of[index]; if (period >= 0 && told[period] && !told[period].unfinished) side[index] = period >= at ? 1 : 0; } });
  const apart = apartByOwner(owners, side, when.seconds.map((value) => Math.log1p(Math.max(0, value))));
  return apart !== null && apart.owners >= FEW && apart.errors < barOf(errorsAmong(rows.length), apart.free);
}

/** Whether all that is counted of both sides is one owner's: that is told of them by name ("40% of the cases started in March were ones with customer “C12”"). */
function ofOneOwner(of: Int32Array, side: ArrayLike<number>, value: ArrayLike<number>): boolean {
  let only = -1;
  for (let index = 0; index < of.length; index++) if (side[index] >= 0 && of[index] >= 0 && value[index]) { if (only >= 0 && only !== of[index]) return false; only = of[index]; }
  return only >= 0;
}

/** The changes found that hold with an owner's cases counted together; `looked`: how many were asked of each kind. */
export function* beyondOwnersSlices(found: LogChanges, { of: ownerOf, ...owners }: Owners, { table }: Pick<LogCases, "table">, when: CasePeriods, seconds: Float64Array, measure: SpanMeasure, looked: number): Slices<LogChanges> {
  const size = ownerOf.length, needed = errorsAmong(looked), counted: Owners = { ...owners, of: ownerOf };
  const sides = function* (group: CaseGroup | null, at: number, usable: readonly { usable: boolean }[], among?: number): Slices<Int8Array> {
    const side = new Int8Array(size).fill(-1);
    yield* inChunks(size, (from, to) => { for (let index = from; index < to; index++) {
      const period = when.of[index];
      if (period < 0 || usable[period]?.usable === false || group && !group.holds(index)) continue;
      if (among !== undefined && !table.steps.subarray(table.offsets[index], table.offsets[index + 1]).includes(among)) continue;
      side[index] = period >= at ? 1 : 0;
    } });
    return side;
  };
  const stands = (side: Int8Array, value: ArrayLike<number>) => { const apart = apartByOwner(counted, side, value); return !apart || apart.owners < FEW || apart.errors >= barOf(needed, apart.free); };
  const shares = function* <T extends LogChanges["steps"][number]>(list: readonly T[]): Slices<T[]> {
    const kept: T[] = [];
    for (const change of list) {
      // A limit that moved is read off the amounts, and a target's cases are not known here.
      if (change.limit || change.deed.kind === "target" || stands(yield* sides(change.group, change.at, change.periods, change.reached), yield* deedSlices(change.deed, table))) kept.push(change);
      yield;
    }
    return kept;
  };
  /**
   * Round SA: months that stood out and passed. Customers who order in bursts, each quick or slow to pay by nature, made each month that of whoever was
   * there: twelve such logs without any difference had four lines each like "Cases with team “Team 6” started in Apr to Jun 2024 took 5.3 days longer".
   */
  const passing = function* <T extends { group: CaseGroup | null; within: readonly number[]; around: readonly number[] }>(list: readonly T[], valueOf: (spell: T) => Slices<ArrayLike<number>>): Slices<T[]> {
    const kept: T[] = [];
    for (const spell of list) {
      const inside = new Set(spell.within), beside = new Set(spell.around), side = new Int8Array(size).fill(-1), value = yield* valueOf(spell);
      yield* inChunks(size, (from, to) => { for (let index = from; index < to; index++) if (!spell.group || spell.group.holds(index)) side[index] = inside.has(when.of[index]) ? 1 : beside.has(when.of[index]) ? 0 : -1; });
      const apart = apartByOwner(counted, side, value);
      if (!apart || ofOneOwner(ownerOf, side, value) || apart.errors >= barOf(needed, apart.free)) kept.push(spell);
      yield;
    }
    return kept;
  };
  const parts: LogChanges["parts"][number][] = [], times: LogChanges["times"][number][] = [];
  // Durations by their size: a few that take far longer make an average of their own.
  const sized = (values: Float64Array) => values.map((value) => Math.log1p(Math.max(0, value)));
  if (found.parts.length) { const long = sized(seconds); for (const change of found.parts) { if (stands(yield* sides(change.group, change.at, change.periods), long)) parts.push(change); yield; } }
  const walk = found.times.length || found.spells?.some(({ wait }) => wait) ? yield* caseTimesWalk(table, measure) : null;
  const spentAt = function* (value: CaseTime): Slices<Float64Array> {
    const spent = new Float64Array(size).fill(NaN);
    yield* inChunks(size, (from, to) => { for (let index = from; index < to; index++) {
      let sum = 0, comings = 0;
      walk!(index, (begin, end, own) => { if (begin === value.from && end === value.to) { sum += own; comings++; } });
      if (comings) spent[index] = sum / comings;
    } });
    return sized(spent);
  };
  for (const change of found.times) {
    const { value } = change;
    if (value.kind !== "time" || stands(yield* sides(change.group, change.started?.at ?? change.at, change.periods), yield* spentAt(value))) times.push(change);
  }
  // Round SZ: of a wait that was longer for some months the wait, not how long the cases took in all: three weeks in which ships lay off the port are lost in what the trucks take.
  const spells = found.spells?.length ? yield* passing(found.spells, function* ({ wait }) { return wait ? yield* spentAt(wait) : sized(seconds); }) : null, passed = found.passed?.length ? yield* passing(found.passed, ({ deed }) => deedSlices(deed, table)) : null;
  return { ...found, ...(spells ? { spells } : {}), ...(passed ? { passed } : {}), parts, times, kinds: yield* shares(found.kinds), steps: yield* shares(found.steps), ...(found.ends ? { ends: yield* shares(found.ends) } : {}), ...(found.onward ? { onward: yield* shares(found.onward) } : {}) };
}

/**
 * Whether the cases of side 1 differ from those of side 0 (-1: neither) by more than whose they are, as one of `looked` asked. Of 28,000 orders of 300
 * customers, each quick or slow to pay by nature, "26% of the cases with region “South” and account team “Team 1” go through “Returned”, 6% of the others" was
 * told, and three more of the kind in each such log: the nine customers of that team there, and one of them returns half of all it orders.
 */
export function beyondOwners(owners: Owners, side: ArrayLike<number>, value: ArrayLike<number>, looked: number): boolean {
  const apart = apartByOwner(owners, side, value);
  return !apart || apart.errors >= barOf(errorsAmong(looked), apart.free);
}
