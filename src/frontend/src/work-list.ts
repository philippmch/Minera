// Round LM-C253: the unfinished cases as a list to work through.
//
// The app says that 53 invoices wait for a goods receipt nobody posts any more, or that 344 requests are where they stand longer than
// usual, and whoever has to see to them got a table by step, fifteen case numbers and a "Cases as Excel" that says of each case when it
// began and which steps it took. What is asked for is one row a case: where it stands, since when, whether that is longer than usual,
// what usually comes next for a case like it, and who usually does that, with the case's own columns beside it, the longest there first.
import { amountCell } from "./amount-text";
import type { ChosenAmount } from "./case-amounts";
import { kindColumns, NO_VALUE } from "./case-columns";
import { caseTableSlices, type CaseTableOptions } from "./case-table";
import type { StepStanding } from "./case-worth";
import type { FlatCases } from "./flat-cases";
import { timeLike } from "./log-clock";
import { hours, wallClockMs, type SheetCell, type SheetColumn, type SheetTable } from "./sheet-export";
import { inChunks, type Slices } from "./slices";
import { firstStamp } from "./lean-cases";
import type { Trace } from "./types";

/** Times a case must have gone on from a step for what comes next to be said, and those of one kind of cases. */
const SEEN = 10, OF_KIND = 10;
/** The share one step needs to be what usually comes next, and the share two need to be named together. */
const ONE = 0.6, TWO = 0.85;
/** The share of a step's times those named as doing it must have done, and how many are named at most. */
const THEY_DO = 0.85, NAMED = 3;
/** How much surer a column must make it than all cases together. */
const SURER = 0.03;
/** Columns read, values of one, and the share of the cases in which whoever did the step before does the next one too. */
const MOST_COLUMNS = 20, SAME_PERSON = 0.8;
/** Who does a step is asked of the last part of the times it was done: people come and go. */
const LATELY = 1 / 3;

/** What some cases came to, as numbers, and how to tell it of one more. */
type Counts = ReadonlyMap<number, number>;

/**
 * What `outcomes` says of a case like another one: by the column whose values part them best, or the amount from which on it goes
 * otherwise, else of all together. Invoices for goods go on to the goods receipt, those for services to the approval; refunds from 250 on
 * to a team lead.
 */
export function likeOnes(table: Pick<FlatCases, "columns" | "amounts" | "people">, cases: ArrayLike<number>, outcomes: ArrayLike<number>): (index: number) => Counts {
  const every = countsOf(outcomes), size = cases.length, most = (counts: Counts) => Math.max(0, ...counts.values());
  let best = most(every) + SURER * size, like = (_: number): Counts => every;
  for (const { values, of } of kindColumns(table.columns, table.people?.names ?? []).slice(0, MOST_COLUMNS)) {
    const own = values.map(() => new Map<number, number>());
    for (let at = 0; at < size; at++) { const value = of[cases[at]]; if (value !== NO_VALUE && value < own.length) own[value].set(outcomes[at], (own[value].get(outcomes[at]) ?? 0) + 1); }
    let right = 0, known = 0;
    for (const counts of own) { right += most(counts); for (const count of counts.values()) known += count; }
    // Of those without a value nothing is known but what all do.
    right += (size - known) * most(every) / Math.max(1, size);
    if (right > best) { best = right; like = (index) => { const counts = of[index] === NO_VALUE ? undefined : own[of[index]]; return counts && sum(counts) >= OF_KIND ? counts : every; }; }
  }
  for (const { last, likely } of table.amounts?.columns ?? []) {
    if (likely === null) continue;
    const known = Array.from({ length: size }, (_, at) => at).filter((at) => !Number.isNaN(last[cases[at]])).sort((a, b) => last[cases[a]] - last[cases[b]]);
    if (known.length < 2 * OF_KIND) continue;
    const below = new Map<number, number>(), above = new Map(countsOf(known.map((at) => outcomes[at]))), rest = (size - known.length) * most(every) / size;
    // Only the few outcomes most cases have decide which side says more.
    const often = [...above].sort((a, b) => b[1] - a[1]).slice(0, 6).map(([outcome]) => outcome), top = (counts: Counts) => often.reduce((high, outcome) => Math.max(high, counts.get(outcome) ?? 0), 0);
    let cut = NaN;
    known.forEach((at, place) => {
      if (place >= OF_KIND && known.length - place >= OF_KIND && last[cases[at]] > last[cases[known[place - 1]]]) { const right = top(below) + top(above) + rest; if (right > best) { best = right; cut = last[cases[at]]; } }
      below.set(outcomes[at], (below.get(outcomes[at]) ?? 0) + 1); above.set(outcomes[at], above.get(outcomes[at])! - 1);
    });
    if (Number.isNaN(cut)) continue;
    const under = countsOf(known.filter((at) => last[cases[at]] < cut).map((at) => outcomes[at])), from = countsOf(known.filter((at) => last[cases[at]] >= cut).map((at) => outcomes[at]));
    like = (index) => Number.isNaN(last[index]) ? every : last[index] >= cut ? from : under;
  }
  return like;
}
const countsOf = (outcomes: ArrayLike<number>): Map<number, number> => { const counts = new Map<number, number>(); for (let at = 0; at < outcomes.length; at++) counts.set(outcomes[at], (counts.get(outcomes[at]) ?? 0) + 1); return counts; };
const sum = (counts: Counts): number => { let all = 0; for (const count of counts.values()) all += count; return all; };
const ranked = (counts: Counts) => [...counts].sort((a, b) => b[1] - a[1]);

/** What usually comes next for a case, and who usually does it; nothing where the log does not say. */
export interface NextStep { steps: string[]; who: string[]; }

/** For unfinished cases, by their step and their place in `table` (the log as opened, so that a filter on the cases that wait does not hide what others did). */
export function* nextStepSlices(table: FlatCases, standing: ReadonlyMap<string, readonly number[]>): Slices<Map<number, NextStep>> {
  const { names, offsets, steps, ends, people } = table, size = table.ids.length, out = new Map<number, NextStep>(), at = new Map<number, { cases: number[]; next: number[] }>();
  for (const name of standing.keys()) { const step = names.indexOf(name); if (step >= 0) at.set(step, { cases: [], next: [] }); }
  yield* inChunks(size, (from, to) => { for (let index = from; index < to; index++) for (let event = offsets[index]; event + 1 < offsets[index + 1]; event++) {
    const own = at.get(steps[event]);
    if (own) { own.cases.push(index); own.next.push(steps[event + 1]); }
  } });
  const doers = new Map<number, (index: number) => string[]>();
  for (const [name, waiting] of standing) {
    const own = at.get(names.indexOf(name));
    if (!own || own.cases.length < SEEN) continue;
    const like = likeOnes(table, own.cases, own.next);
    yield;
    for (const index of waiting) {
      const counts = like(index), all = sum(counts), [first, second] = ranked(counts);
      const said = first[1] >= ONE * all ? [first[0]] : second && first[1] + second[1] >= TWO * all ? [first[0], second[0]] : [];
      let who: string[] = [];
      if (said.length === 1) { let does = doers.get(said[0]); if (!does) doers.set(said[0], does = yield* whoDoes(said[0])); who = does(index); }
      if (said.length) out.set(index, { steps: said.map((step) => names[step]), who });
    }
  }
  return out;

  function* whoDoes(step: number): Slices<(index: number) => string[]> {
    if (!people) return () => [];
    const times: { index: number; at: number }[] = [];
    let same = 0, before = 0;
    yield* inChunks(size, (from, to) => { for (let index = from; index < to; index++) for (let event = offsets[index]; event < offsets[index + 1]; event++) if (steps[event] === step && people.of[event] >= 0) {
      times.push({ index, at: event });
      if (event > offsets[index] && people.of[event - 1] >= 0) { before++; if (people.of[event - 1] === people.of[event]) same++; }
    } });
    if (times.length < SEEN) return () => [];
    const spelled = people.spelled ?? people.names;
    // Where whoever did the step before goes on with the case, it is theirs.
    if (before >= SEEN && same >= SAME_PERSON * before) return (index) => { const last = people.of[offsets[index + 1] - 1]; return last >= 0 ? [spelled[last]] : []; };
    const lately = [...times].sort((a, b) => ends[a.at] - ends[b.at]).slice(-Math.max(SEEN * NAMED, Math.ceil(LATELY * times.length)));
    const like = likeOnes(table, lately.map(({ index }) => index), lately.map((time) => people.of[time.at]));
    return (index) => {
      const counts = like(index), all = sum(counts), named: string[] = [];
      let share = 0;
      for (const [who, count] of ranked(counts)) { if (share >= THEY_DO * all) break; named.push(spelled[who]); share += count; }
      return named.length <= NAMED ? named : [];
    };
  }
}

/** Rows of the list in a workbook that holds much besides: nobody works through more, and Timing gives them all by themselves. */
const IN_A_WORKBOOK = 20_000;
export const listedInWorkbook = (rows: readonly StepStanding[]): boolean => rows.reduce((all, { cases }) => all + cases.length, 0) <= IN_A_WORKBOOK;

/** Of the unfinished cases only those at some places of the log. */
export function onlyThese(rows: readonly StepStanding[], places: ArrayLike<number>): StepStanding[] {
  const wanted = new Set(Array.from(places));
  return rows.flatMap((row) => { const own = row.cases.flatMap((index, place) => wanted.has(index) ? [place] : []); return own.length ? [{ ...row, cases: own.map((place) => row.cases[place]), since: own.map((place) => row.since[place]), ...(row.late ? { late: own.map((place) => row.late![place]) } : {}) }] : []; });
}

/** The headers of the table of cases that say what this list says better, or what its reader does not ask. */
const LEFT_OUT = new Set(["Ended", "Duration (hours)", "Working hours", "Events", "First step", "Last step", "Path", "Resources", "Cut short"]);

/**
 * One row for each of the unfinished cases in `rows`, those longest where they stand first. `traces` are the cases shown, in `table`'s order;
 * `whole` is the log as opened, where they are a part of it.
 */
export function* workListSlices(rows: readonly StepStanding[], traces: readonly Trace[], table: FlatCases, whole: FlatCases | null, options: Pick<CaseTableOptions, "activities" | "clock" | "startSource"> & { working?: boolean; /** What each case is worth, by its place in `table`: a column of its own where no column of the cases says it. */ amount?: ChosenAmount | null }): Slices<SheetTable> {
  const listed = rows.flatMap(({ activity, cases, since, late }) => cases.map((index, place) => ({ activity, index, since: since[place], late: late?.[place] ?? false }))).sort((a, b) => b.since - a.since || a.index - b.index);
  // Where the log as opened has them.
  const log = whole ?? table, places = new Map<number, number>();
  if (log === table) for (const { index } of listed) places.set(index, index);
  else {
    const wanted = new Map(listed.map(({ index }) => [table.ids[index], index]));
    yield* inChunks(log.ids.length, (from, to) => { for (let place = from; place < to; place++) { const index = wanted.get(log.ids[place]); if (index !== undefined) places.set(index, place); } });
  }
  const standing = new Map(rows.map(({ activity, cases }) => [activity, cases.flatMap((index) => { const place = places.get(index); return place === undefined ? [] : [place]; })] as const));
  const next = yield* nextStepSlices(log, standing), own = yield* caseTableSlices(listed.map(({ index }) => traces[index]), { activities: options.activities, clock: options.clock, startSource: options.startSource, hidden: LEFT_OUT });
  const { people } = table, lastOf = (index: number) => { const who = people?.of[table.offsets[index + 1] - 1] ?? -1; return who < 0 ? null : (people!.spelled ?? people!.names)[who]; };
  const anyNext = next.size > 0, anyWho = [...next.values()].some(({ who }) => who.length), anyLast = people !== undefined && listed.some(({ index }) => lastOf(index) !== null), [id, started, ...others] = own.columns, unit = options.working ? "working hours" : "hours";
  const amount = options.amount && !others.some(({ header }) => header === options.amount!.label) ? options.amount : null;
  const columns: SheetColumn[] = [id, { header: "Stands at" }, { header: "Since", kind: "date" }, { header: `There for (${unit})`, kind: "hours" }, { header: "Longer than usual" },
    ...(anyNext ? [{ header: "Usually comes next" }] : []), ...(anyWho ? [{ header: "Usually done by" }] : []), ...(anyLast ? [{ header: "Last done by" }] : []), ...(amount ? [{ header: amount.label }] : []), started, ...others];
  function* cells(): Generator<SheetCell[]> {
    let place = 0;
    for (const [name, begun, ...rest] of own.rows) {
      const { activity, index, since, late } = listed[place++], place1 = places.get(index), comes = place1 === undefined ? undefined : next.get(place1);
      yield [name, activity, lastTime(index), hours(since), late ? "yes" : null, ...(anyNext ? [comes?.steps.join(" or ") ?? null] : []), ...(anyWho ? [comes?.who.join(", ") || null] : []), ...(anyLast ? [lastOf(index)] : []), ...(amount ? [amountCell(amount.values[index])] : []), begun, ...rest];
    }
  }
  /** When the case came to where it stands, as its times are written. */
  function lastTime(index: number): SheetCell {
    let last = NaN;
    for (let at = table.offsets[index]; at < table.offsets[index + 1]; at++) if (!(table.ends[at] < last) && !Number.isNaN(table.ends[at])) last = table.ends[at];
    const sample = firstStamp(traces[index]), wall = Number.isNaN(last) || !sample ? null : wallClockMs(timeLike(last, sample, options.clock));
    return wall === null ? null : { date: wall };
  }
  return { name: "Unfinished one by one", columns, rows: { [Symbol.iterator]: cells }, size: listed.length };
}
