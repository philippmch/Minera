// Round QV: cases that began in one export and go on in the next.
//
// An export of what happened since the last one holds the end of the cases that were open then: payment and shipping of an order
// whose approval is in the file before. Held against that file on Compare, 211 of 778 payouts had no first step, so "75% of them
// go through “Payout scheduled”, 100% before", and they took six days less than they did. Both files are there: such a case is
// read on from where the earlier one left it.
import type { FlatCases } from "./flat-cases";
import { inChunks, type Slices } from "./slices";

/** Times this far apart (ms) are one: a workbook keeps the seconds the other file left out. */
const SAME_TIME = 60_000;
/** A step is one that cases start with where so many of the log's do. */
const STARTS = 0.05;

/** The steps the cases from `from` up to `to` start with, but for the odd one. */
export function startSteps({ offsets, steps }: Pick<FlatCases, "offsets" | "steps">, from: number, to: number): Set<number> {
  const counts = new Map<number, number>();
  for (let index = from; index < to; index++) if (offsets[index] < offsets[index + 1]) counts.set(steps[offsets[index]], (counts.get(steps[offsets[index]]) ?? 0) + 1);
  return new Set([...counts].filter(([, cases]) => cases >= STARTS * (to - from)).map(([step]) => step));
}

/** `cases`: so many of each log's began in an earlier one and were read on from there; `on`: which these are, by their places. Round QX: `same`: of each case that an earlier log has as well, begun or whole, its place there. */
export interface BegunBeside { table: FlatCases; cases: readonly number[]; on: ReadonlySet<number>; same: ReadonlyMap<number, number>; }
/**
 * `table`: the cases of several logs, one log after the other; `until`: where those of each end. A case whose id an earlier log has as
 * well, and that begins there, gets the steps it lacks. Not one that starts as cases do: a file may number its cases from 1 again.
 */
export function* begunBesideSlices(table: FlatCases, until: readonly number[]): Slices<BegunBeside> {
  const { offsets, steps, ends, ids } = table, none: BegunBeside = { table, cases: until.map(() => 0), on: new Set(), same: new Map() };
  const firsts = new Float64Array(ids.length).fill(NaN), spans = until.map(() => [Infinity, -Infinity]), logOf = (index: number) => until.findIndex((end) => index < end);
  yield* inChunks(ids.length, (from, to) => {
    let log = logOf(from);
    for (let index = from; index < to; index++) {
      while (index >= until[log]) log++;
      const span = spans[log];
      for (let at = offsets[index]; at < offsets[index + 1]; at++) { const time = ends[at]; if (Number.isNaN(time)) continue; if (!(firsts[index] <= time)) firsts[index] = time; if (time < span[0]) span[0] = time; if (time > span[1]) span[1] = time; }
    }
  });
  const order = until.map((_, log) => log).filter((log) => spans[log][0] <= spans[log][1]).sort((a, b) => spans[a][1] - spans[b][1] || spans[a][0] - spans[b][0]);
  if (order.length < 2) return none;
  const range = (log: number): [number, number] => [log ? until[log - 1] : 0, until[log]], begins = startSteps(table, ...range(order[0]));
  /** The case that has each id last so far, and the steps put before a case's own (their places). */
  const latest = new Map<string, number>(), before = new Map<number, number[]>(), same = new Map<number, number>(), cases = until.map(() => 0);
  for (const [rank, log] of order.entries()) {
    const [start, stop] = range(log), later = rank > 0 && order.slice(0, rank).some((other) => spans[other][0] < spans[log][0] - SAME_TIME);
    const own: [string, number][] = [];
    yield* inChunks(stop - start, (from, to) => {
      for (let index = start + from; index < start + to; index++) {
        own.push([ids[index], index]);
        const was = rank ? latest.get(ids[index]) : undefined, first = firsts[index];
        if (was === undefined) continue;
        if (Math.abs(firsts[was] - first) <= SAME_TIME && steps[offsets[was]] === steps[offsets[index]]) same.set(index, was);
        if (!later || !(firsts[was] < first - SAME_TIME)) continue;
        const has = (place: number) => { for (let at = offsets[index]; at < offsets[index + 1]; at++) if (steps[at] === steps[place] && Math.abs(ends[at] - ends[place]) <= SAME_TIME) return true; return false; };
        const whole = [...before.get(was) ?? []];
        for (let at = offsets[was]; at < offsets[was + 1]; at++) whole.push(at);
        if (begins.has(steps[offsets[index]]) && !whole.some(has)) continue;
        const missing = whole.filter((place) => ends[place] < first - SAME_TIME || ends[place] <= first + SAME_TIME && !has(place));
        if (missing.length) { before.set(index, missing); same.set(index, was); cases[log]++; firsts[index] = firsts[was]; }
      }
    });
    for (const [id, index] of own) latest.set(id, index);
  }
  if (!before.size) return { ...none, same };
  let added = 0;
  for (const places of before.values()) added += places.length;
  const total = steps.length + added, out = { offsets: new Int32Array(ids.length + 1), steps: new Int32Array(total), ends: new Float64Array(total), starts: table.starts && new Float64Array(total), of: table.people && new Int32Array(total) };
  let to = 0;
  const put = (place: number) => { out.steps[to] = steps[place]; out.ends[to] = ends[place]; if (out.starts) out.starts[to] = table.starts![place]; if (out.of) out.of[to] = table.people!.of[place]; to++; };
  yield* inChunks(ids.length, (from, stop) => {
    for (let index = from; index < stop; index++) { for (const place of before.get(index) ?? []) put(place); for (let at = offsets[index]; at < offsets[index + 1]; at++) put(at); out.offsets[index + 1] = to; }
  });
  const begun = table.begun && Uint8Array.from(table.begun, (is, index) => before.has(index) ? 0 : is);
  return { cases, on: new Set(before.keys()), same, table: { ...table, offsets: out.offsets, steps: out.steps, ends: out.ends, starts: out.starts, ...(out.of ? { people: { ...table.people!, of: out.of } } : {}), ...(begun ? { begun } : {}) } };
}
