// Round LM-C253: the unfinished cases as a list to work through.
//
// The app says that 53 invoices wait for a goods receipt nobody posts any more, or that 344 requests are where they stand longer than
// usual, and whoever has to see to them got a table by step, fifteen case numbers and a "Cases as Excel" that says of each case when it
// began and which steps it took. What is asked for is one row a case: where it stands, since when, whether that is longer than usual,
// what usually comes next for a case like it, and who usually does that, with the case's own columns beside it, the longest there first.
import { amountCell } from "./amount-text";
import { amountFigures, type ChosenAmount } from "./case-amounts";
import { kindColumns, NO_VALUE } from "./case-columns";
import { caseTableSlices, type CaseTableOptions } from "./case-table";
import type { StepStanding } from "./case-worth";
import type { FlatCases } from "./flat-cases";
import { timeLike } from "./log-clock";
import { hours, wallClockMs, type SheetCell, type SheetColumn, type SheetTable } from "./sheet-export";
import { inChunks, sharedSlices, SLICE_CASES, type Slices } from "./slices";
import { numbersOf, placeList, type Places } from "./number-list";
import { orderOf } from "./sorted";
import { middleOf } from "./timing-overview";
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
 * to a team lead. Round PE: in slices, as it held the page for 0.4 s on a big log.
 */
export function* likeOnesSlices(table: Pick<FlatCases, "columns" | "amounts" | "people">, cases: ArrayLike<number>, outcomes: ArrayLike<number>): Slices<(index: number) => Counts> {
  // Round PJ: the outcomes by numbers from 0 on, counted in lists: a Map asked twice for each case and column was 0.6 s of what a filtered big log's "In short" waited for.
  const size = cases.length, codeOf = new Map<number, number>(), coded = new Int32Array(size), named: number[] = [];
  yield* inChunks(size, (from, to) => { for (let at = from; at < to; at++) { let code = codeOf.get(outcomes[at]); if (code === undefined) { codeOf.set(outcomes[at], code = named.length); named.push(outcomes[at]); } coded[at] = code; } });
  const width = named.length, counted = (part: Int32Array): Counts => { const counts = new Int32Array(width), order: number[] = []; for (let at = 0; at < part.length; at++) if (!counts[part[at]]++) order.push(part[at]); return new Map(order.map((code) => [named[code], counts[code]] as const)); };
  const every = counted(coded), most = (counts: Counts) => Math.max(0, ...counts.values());
  let best = most(every) + SURER * size, like = (_: number): Counts => every;
  for (const { values, of } of kindColumns(table.columns, table.people?.names ?? [], true).slice(0, MOST_COLUMNS)) {
    const held = new Int32Array(values.length * width), order = values.map((): number[] => []);
    yield* inChunks(size, (from, to) => { for (let at = from; at < to; at++) { const value = of[cases[at]]; if (value < values.length && value !== NO_VALUE && !held[value * width + coded[at]]++) order[value].push(coded[at]); } });
    const own = order.map((codes, value): Counts => new Map(codes.map((code) => [named[code], held[value * width + code]] as const)));
    let right = 0, known = 0;
    for (const counts of own) { right += most(counts); for (const count of counts.values()) known += count; }
    // Of those without a value nothing is known but what all do.
    right += (size - known) * most(every) / Math.max(1, size);
    if (right > best) { best = right; like = (index) => { const counts = of[index] === NO_VALUE ? undefined : own[of[index]]; return counts && sum(counts) >= OF_KIND ? counts : every; }; }
  }
  for (const { last, likely } of table.amounts?.columns ?? []) {
    if (likely === null) continue;
    // Round PI: by sorted.ts, and the outcomes by numbers from 0 on: a call for each two of a million numbers took 2 s after a filter of a big log.
    const having = new Int32Array(size), held = new Float64Array(size);
    let count = 0;
    for (let at = 0; at < size; at++) { const value = last[cases[at]]; if (!Number.isNaN(value)) { having[count] = at; held[count++] = value; } }
    yield;
    if (count < 2 * OF_KIND) continue;
    const order = orderOf(held.subarray(0, count));
    yield;
    const amounts = new Float64Array(order.length), came = new Int32Array(order.length);
    for (let place = 0; place < order.length; place++) { const from = order[place]; amounts[place] = held[from]; came[place] = coded[having[from]]; }
    yield;
    const below = new Float64Array(width), above = new Float64Array(width), rest = (size - order.length) * most(every) / size;
    for (const code of came) above[code]++;
    // Only the few outcomes most cases have decide which side says more.
    const often = [...above.keys()].sort((a, b) => above[b] - above[a]).slice(0, 6), top = (counts: Float64Array) => { let high = 0; for (const code of often) if (counts[code] > high) high = counts[code]; return high; };
    let cut = 0;
    yield* inChunks(order.length, (from, to) => { for (let place = from; place < to; place++) {
      if (place >= OF_KIND && order.length - place >= OF_KIND && amounts[place] > amounts[place - 1]) { const right = top(below) + top(above) + rest; if (right > best) { best = right; cut = place; } }
      below[came[place]]++; above[came[place]]--;
    } });
    if (!cut) continue;
    const split = amounts[cut];
    const under = counted(came.subarray(0, cut)), from = counted(came.subarray(cut));
    like = (index) => Number.isNaN(last[index]) ? every : last[index] >= split ? from : under;
  }
  return like;
}
const sum = (counts: Counts): number => { let all = 0; for (const count of counts.values()) all += count; return all; };
const ranked = (counts: Counts) => [...counts].sort((a, b) => b[1] - a[1]);

/** What usually comes next for a case, and who usually does it; nothing where the log does not say. */
export interface NextStep { steps: string[]; who: string[]; }

/** For unfinished cases, by their step and their place in `table` (the log as opened, so that a filter on the cases that wait does not hide what others did). */
export function* nextStepSlices(table: FlatCases, standing: ReadonlyMap<string, readonly number[]>): Slices<Map<number, NextStep>> {
  const { names, offsets, steps, ends, people } = table, size = table.ids.length, out = new Map<number, NextStep>(), at: ({ cases: Places; next: Places } | null)[] = names.map(() => null);
  for (const name of standing.keys()) { const step = names.indexOf(name); if (step >= 0) at[step] = { cases: placeList(), next: placeList() }; }
  yield* inChunks(size, (from, to) => { for (let index = from; index < to; index++) for (let event = offsets[index]; event + 1 < offsets[index + 1]; event++) {
    const own = at[steps[event]];
    if (own) { own.cases.push(index); own.next.push(steps[event + 1]); }
  } });
  const doers = new Map<number, (index: number) => string[]>();
  for (const [name, waiting] of standing) {
    const own = at[names.indexOf(name)];
    if (!own || own.cases.length < SEEN) continue;
    const like = yield* likeOnesSlices(table, own.cases.all(), own.next.all());
    yield;
    let done = 0;
    for (const index of waiting) {
      if (++done % SLICE_CASES === 0) yield;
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
    const cases = placeList(), events = placeList();
    let same = 0, before = 0;
    yield* inChunks(size, (from, to) => { for (let index = from; index < to; index++) {
      // Round LM-C254: the last one known, a customer's own step between the two being nobody's.
      let last = -1;
      for (let event = offsets[index]; event < offsets[index + 1]; event++) {
        const who = people.of[event];
        if (who < 0) continue;
        if (steps[event] === step) { cases.push(index); events.push(event); if (last >= 0) { before++; if (last === who) same++; } }
        last = who;
      }
    } });
    if (cases.length < SEEN) return () => [];
    yield;
    const spelled = people.spelled ?? people.names;
    // Where whoever did the step before goes on with the case, it is theirs.
    if (before >= SEEN && same >= SAME_PERSON * before) return (index) => { for (let event = offsets[index + 1] - 1; event >= offsets[index]; event--) if (people.of[event] >= 0) return [spelled[people.of[event]]]; return []; };
    // Round QG: as numbers: each time was an object of its own, sorted by a call for every two of them.
    const caseOf = cases.all(), eventOf = events.all(), timed = numbersOf(Int32Array, eventOf.length, (_, place) => place).filter((place) => !Number.isNaN(ends[eventOf[place]]));
    const order = orderOf(numbersOf(Float64Array, timed, (place) => ends[eventOf[place]])), lately = numbersOf(Int32Array, order.subarray(-Math.max(SEEN * NAMED, Math.ceil(LATELY * eventOf.length))), (at) => timed[at]);
    yield;
    const like = yield* likeOnesSlices(table, numbersOf(Int32Array, lately, (place) => caseOf[place]), numbersOf(Int32Array, lately, (place) => people.of[eventOf[place]]));
    return (index) => {
      const counts = like(index), all = sum(counts), named: string[] = [];
      let share = 0;
      for (const [who, count] of ranked(counts)) { if (share >= THEY_DO * all) break; named.push(spelled[who]); share += count; }
      return named.length <= NAMED ? named : [];
    };
  }
}

/** Round LM-C254: what usually comes next for each of the unfinished cases, and who does it, by the case's place in `table`. */
export type ComesNext = ReadonlyMap<number, NextStep>;

/** Round LM-C254: that of all `rows` of `table`; `whole` is the log as opened, where `table` is a part of it. Worked out once for the views that ask for it. */
export const comesNextSlices = (rows: readonly StepStanding[], table: FlatCases, whole: FlatCases | null): Slices<ComesNext> => comesNextOf(table, [rows, whole], () => findComesNext(rows, table, whole ?? table));
const comesNextOf = sharedSlices<ComesNext>();

function* findComesNext(rows: readonly StepStanding[], table: FlatCases, log: FlatCases): Slices<ComesNext> {
  // Where the log as opened has them.
  const places = new Map<number, number>();
  if (log === table) for (const { cases } of rows) for (const index of cases) places.set(index, index);
  else {
    const wanted = new Map(rows.flatMap(({ cases }) => cases.map((index) => [table.ids[index], index] as const)));
    yield* inChunks(log.ids.length, (from, to) => { for (let place = from; place < to; place++) { const index = wanted.get(log.ids[place]); if (index !== undefined) places.set(index, place); } });
  }
  const next = yield* nextStepSlices(log, new Map(rows.map(({ activity, cases }) => [activity, cases.flatMap((index) => { const place = places.get(index); return place === undefined ? [] : [place]; })] as const)));
  return new Map([...places].flatMap(([index, place]) => { const own = next.get(place); return own ? [[index, own] as const] : []; }));
}

/** What usually comes next for some cases, most cases first: each step (or two of them), with how many cases. */
export function nextOfCases(cases: readonly number[], next: ComesNext): { steps: string[]; cases: number }[] {
  const counts = new Map<string, { steps: string[]; cases: number }>();
  for (const index of cases) {
    const steps = next.get(index)?.steps;
    if (!steps) continue;
    const sorted = [...steps].sort(), key = JSON.stringify(sorted), own = counts.get(key);
    if (own) own.cases++; else counts.set(key, { steps: sorted, cases: 1 });
  }
  return [...counts.values()].sort((a, b) => b.cases - a.cases);
}

/** "Goods receipt posted (41), Invoice approved (10)"; how many only where they are not all of the cases. */
export function nextWords(cases: readonly number[], next: ComesNext, most = 2): string {
  const found = nextOfCases(cases, next), named = found.slice(0, most), all = found.length === 1 && found[0].cases === cases.length;
  return named.map(({ steps, cases: count }) => `${steps.join(" or ")}${all ? "" : ` (${count.toLocaleString("en-US")})`}`).join(", ") + (found.length > named.length ? ", …" : "");
}

/** The same for a sheet, all of it. */
export const nextInSheet = (next: ComesNext | null | undefined) => next?.size ? (cases: readonly number[]) => nextWords(cases, next, Infinity) : null;

/** Round LM-C254: the unfinished cases whose next step the same people usually do. */
export interface TurnOf extends StepStanding {
  /** Who that is, by name; none where the log does not say it of these cases. */
  who: readonly string[];
}

/**
 * Round LM-C254: whose turn it usually is. The table said at which step the cases stand, and who has to do something about them stood in the
 * downloaded list alone, a case at a time. `activity` is who it is, in words; those of whom it is not said come last. Empty where fewer than
 * two rows would come of it, or where it is not known of half of the cases.
 */
export function turnsOf(rows: readonly StepStanding[], next: ComesNext, amount: ChosenAmount | null): TurnOf[] {
  const groups = new Map<string, { who: string[]; cases: { index: number; since: number; late: boolean }[] }>();
  let known = 0, all = 0;
  for (const { cases, since, late } of rows) cases.forEach((index, place) => {
    const who = [...next.get(index)?.who ?? []].sort((a, b) => a.localeCompare(b)), key = JSON.stringify(who), own = groups.get(key) ?? { who, cases: [] };
    all++; if (who.length) known++;
    own.cases.push({ index, since: since[place], late: late?.[place] ?? false });
    groups.set(key, own);
  });
  if (groups.size < 2 || 2 * known < all) return [];
  return [...groups.values()].map(({ who, cases }): TurnOf => {
    cases.sort((a, b) => b.since - a.since || a.index - b.index);
    return {
      who, activity: who.length ? oneOf(who) : NOT_SAID, cases: cases.map(({ index }) => index), since: cases.map(({ since }) => since), late: cases.map(({ late }) => late), long: cases.filter(({ late }) => late).length,
      median: middleOf(Float64Array.from(cases, ({ since }) => since).sort()), max: cases[0].since, worth: amount && amountFigures(cases.map(({ index }) => amount.values[index])),
    };
  }).sort((a, b) => Number(b.who.length > 0) - Number(a.who.length > 0) || b.cases.length - a.cases.length || a.activity.localeCompare(b.activity));
}
const NOT_SAID = "No one in particular";
const oneOf = (names: readonly string[]) => names.length > 1 ? `${names.slice(0, -1).join(", ")} or ${names[names.length - 1]}` : names[0];

/** Whose turn it is as a sheet. */
export function turnsTable(rows: readonly TurnOf[], next: ComesNext, amount: string | null, working: boolean): SheetTable {
  const unit = working ? "working hours" : "hours";
  return {
    name: "Unfinished by whose turn",
    columns: [{ header: "Usually goes on with them" }, { header: "What comes next" }, { header: "Cases", kind: "count" }, { header: "Longer than usual", kind: "count" }, { header: `Median time waiting (${unit})`, kind: "hours" }, { header: `Longest waiting (${unit})`, kind: "hours" }, ...(amount ? [{ header: `${amount}, total` }] : [])],
    rows: rows.map((row) => [row.activity, nextWords(row.cases, next, Infinity) || null, row.cases.length, row.long, hours(row.median), hours(row.max), ...(amount ? [row.worth?.cases ? amountCell(row.worth.total) : null] : [])]),
  };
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
  const next = yield* comesNextSlices(rows, table, whole), own = yield* caseTableSlices(listed.map(({ index }) => traces[index]), { activities: options.activities, clock: options.clock, startSource: options.startSource, hidden: LEFT_OUT });
  const { people } = table, lastOf = (index: number) => { const who = people?.of[table.offsets[index + 1] - 1] ?? -1; return who < 0 ? null : (people!.spelled ?? people!.names)[who]; };
  const anyNext = next.size > 0, anyWho = [...next.values()].some(({ who }) => who.length), anyLast = people !== undefined && listed.some(({ index }) => lastOf(index) !== null), [id, started, ...others] = own.columns, unit = options.working ? "working hours" : "hours";
  const amount = options.amount && !others.some(({ header }) => header === options.amount!.label) ? options.amount : null;
  const columns: SheetColumn[] = [id, { header: "Stands at" }, { header: "Since", kind: "date" }, { header: `There for (${unit})`, kind: "hours" }, { header: "Longer than usual" },
    ...(anyNext ? [{ header: "Usually comes next" }] : []), ...(anyWho ? [{ header: "Usually done by" }] : []), ...(anyLast ? [{ header: "Last done by" }] : []), ...(amount ? [{ header: amount.label }] : []), started, ...others];
  function* cells(): Generator<SheetCell[]> {
    let place = 0;
    for (const [name, begun, ...rest] of own.rows) {
      const { activity, index, since, late } = listed[place++], comes = next.get(index);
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
