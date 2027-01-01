// Round SD: a step that the cases with some values of a column all go through, and none of the others.
//
// Parcels from China, Britain, Switzerland and the United States are declared at customs, those from the EU are not. The report had four lines, one for
// each of the four countries, that their parcels take longer, a fifth that those picked up in Frankfurt do, where customs is, and among its first lines
// "After “Arrived at depot” with Depot “Frankfurt”, “Customs declared” comes next in 44% of the times, after the others in 0%". That customs is for
// four countries, and what it takes, was nowhere: each value was held against all others, and three of these go there as well. So the values are
// looked at together here, and what only follows from it is no longer told by itself. Where nearly each value has steps of its own these are several
// processes (kind-ways.ts).
import { rowTest, saysNothing, type AttributeValueRow, type DurationStandOut } from "./attribute-breakdown";
import { kindColumns, NO_VALUE, saysDoneYet, saysWhen, type CaseColumn } from "./case-columns";
import { fewestOf } from "./chance";
import { meansDiffer, type ComparisonText } from "./compare";
import { casesWithValue, type FoundCases } from "./finding-cases";
import { cellIn, stepsIn } from "./lean-cases";
import type { LogCases } from "./over-time";
import { shareText } from "./share-words";
import { inChunks, type Slices } from "./slices";
import { ascending } from "./sorted";
import { middleOf } from "./timing-overview";
import type { Trace } from "./types";
import { isVerdict } from "./verdict-words";

export interface OnlyTheirs {
  /** The column ("Country"), and as a filter asks for it. */
  label: string;
  key: string;
  level: "case" | "event";
  /** Its values whose cases go through the steps, the most cases first; two or more. */
  values: readonly string[];
  /** All its other values. */
  rest: readonly string[];
  /** In the order they are mostly come to. */
  steps: readonly number[];
  /** The finished cases with one of the values, how many of these go through the first step, and the other cases. */
  cases: number;
  held: number;
  others: number;
  othersHeld: number;
  /** With those that still run, as a filter keeps them. */
  all: number;
  /** How long they take, and the others: only where that is far enough apart. */
  median?: number;
  othersMedian?: number;
  /** Round SQ: the column these are values of, where the same cases are told by one value of another one. */
  same?: Pick<OnlyTheirs, "key" | "level" | "values" | "rest">;
}

/** A value's cases go there where so many do, and do not where no more do. */
const DO = 0.97, NOT = 0.01;
/** Values of a column, steps of a log looked at; the cases on either side, at least. */
const MOST_VALUES = 20, MOST_STEPS = 200, EITHER = 0.03;
/** How many times as long the one side must take for that to be said. */
const LONGER = 1.15;

/** Numbers from (or up to) one of which on the step is done: a limit, which is told as that ("Amount of 50,000 or more"), or a fee of 0 that is not paid. */
const fromOneOn = (own: readonly string[], rest: readonly string[]): boolean => {
  const [a, b] = [own, rest].map((values) => values.map((value) => value.trim() ? Number(value) : NaN));
  return [...a, ...b].every((value) => !Number.isNaN(value)) && (Math.min(...a) > Math.max(...b) || Math.max(...a) < Math.min(...b));
};
/** Whether a column can say whom a step is for: not what came of a case, nor when it was. */
const mayDecide = ({ label, values, tells, late, changes }: CaseColumn): boolean => tells && !late && !changes && values.length > 2 && values.length <= MOST_VALUES && !saysWhen(label) && !saysDoneYet(label, values) && !values.some(isVerdict);

/** The steps that the cases with some values of one column go through and no others; null without any. `seconds`: how long each case takes, NaN where that is not known. */
export function* onlyTheirsSlices({ table, running }: Pick<LogCases, "table" | "running">, seconds: ArrayLike<number>): Slices<OnlyTheirs | null> {
  const { offsets, steps, names, ids, people } = table, size = ids.length, width = names.length, fewest = Math.max(fewestOf(size), EITHER * size);
  const columns = kindColumns(table.columns, people?.names ?? []).filter(mayDecide);
  if (!columns.length || width > MOST_STEPS || width < 3) return null;
  const through = columns.map(({ values }) => new Int32Array(values.length * width)), cases = columns.map(({ values }) => new Int32Array(values.length)), all = columns.map(({ values }) => new Int32Array(values.length)), seen = new Int32Array(width), places = new Float64Array(width), comes = new Int32Array(width);
  yield* inChunks(size, (from, to) => { for (let index = from; index < to; index++) {
    for (let at = 0; at < columns.length; at++) { const { of } = columns[at]; if (of[index] !== NO_VALUE) { all[at][of[index]]++; if (!running[index]) cases[at][of[index]]++; } }
    if (running[index]) continue;
    for (let place = offsets[index]; place < offsets[index + 1]; place++) {
      const step = steps[place];
      if (seen[step] === index + 1) continue;
      seen[step] = index + 1; comes[step]++; places[step] += place - offsets[index];
      for (let at = 0; at < columns.length; at++) { const { of } = columns[at]; if (of[index] !== NO_VALUE) through[at][of[index] * width + step]++; }
    }
  } });
  let best: { at: number; own: number[]; steps: number[]; cases: number; others: number } | null = null;
  for (const [at, { values }] of columns.entries()) {
    const counted = cases[at].reduce((sum, count) => sum + count, 0), asked = values.flatMap((_, value) => cases[at][value] ? [value] : []), sets = new Map<string, { own: number[]; steps: number[] }>();
    for (let step = 0; step < width; step++) {
      if (comes[step] < fewest || comes[step] > size - fewest) continue;
      const share = (value: number) => through[at][value * width + step] / cases[at][value], own = asked.filter((value) => share(value) >= DO);
      if (own.length < 2 || own.length === asked.length || !asked.every((value) => own.includes(value) || share(value) <= NOT) || own.some((value) => saysNothing(values[value])) || fromOneOn(own.map((value) => values[value]), asked.filter((value) => !own.includes(value)).map((value) => values[value]))) continue;
      const known = sets.get(own.join()) ?? { own, steps: [] };
      known.steps.push(step); sets.set(own.join(), known);
    }
    for (const { own, steps: its } of sets.values()) {
      const held = own.reduce((sum, value) => sum + cases[at][value], 0), others = counted - held;
      // Of two columns that say the same the one with fewer values does it in fewer words.
      if (held >= fewest && others >= fewest && (!best || its.length > best.steps.length || its.length === best.steps.length && own.length < best.own.length)) best = { at, own, steps: its, cases: held, others };
    }
  }
  if (!best) return null;
  const one = yield* byOneValue(columns, best.at, best.own, running), { at, own } = one ? { ...best, ...one } : best, column = columns[at], { of } = column, id = [...table.columns!].find(([, one]) => one === column)![0], theirs = new Uint8Array(column.values.length);
  for (const value of own) theirs[value] = 1;
  const spans: number[][] = [[], []], sums = [0, 0], squares = [0, 0];
  yield* inChunks(size, (from, to) => { for (let index = from; index < to; index++) {
    if (running[index] || of[index] === NO_VALUE || !(seconds[index] > 0)) continue;
    const side = theirs[of[index]], log = Math.log(seconds[index]);
    spans[side].push(seconds[index]); sums[side] += log; squares[side] += log * log;
  } });
  yield;
  const [othersMedian, median] = spans.map((side) => side.length ? middleOf(ascending(side)) : NaN), order = [...best.steps].sort((a, b) => places[a] / comes[a] - places[b] / comes[b]);
  const apart = Math.max(median, othersMedian) >= LONGER * Math.min(median, othersMedian) && meansDiffer(sums[0], squares[0], spans[0].length, sums[1], squares[1], spans[1].length);
  const first = columns[best.at], firstId = [...table.columns!].find(([, item]) => item === first)![0], firstOwn = best.own.map((value) => first.values[value]);
  const same = one ? { key: firstId.slice(firstId.indexOf(":") + 1), level: firstId.startsWith("case:") ? "case" as const : "event" as const, values: firstOwn, rest: first.values.filter((value, place) => !firstOwn.includes(value) && cases[best.at][place]) } : undefined;
  if (one) { best.cases = cases[at][own[0]]; best.others = cases[at].reduce((sum, count) => sum + count, 0) - best.cases; }
  return {
    ...(same ? { same } : {}),
    label: column.label, key: id.slice(id.indexOf(":") + 1), level: id.startsWith("case:") ? "case" : "event", values: [...own].sort((a, b) => cases[at][b] - cases[at][a]).map((value) => column.values[value]), rest: column.values.filter((_, value) => !theirs[value] && cases[at][value]), steps: order,
    cases: best.cases, held: own.reduce((sum, value) => sum + through[at][value * width + order[0]], 0), others: best.others, othersHeld: column.values.reduce((sum, _, value) => sum + (theirs[value] ? 0 : through[at][value * width + order[0]]), 0), all: own.reduce((sum, value) => sum + all[at][value], 0), ...(apart ? { median, othersMedian } : {}),
  };
}

/** The part of the cases with some values, and of those with one of another column, that must be the same. */
const SAME = 0.99;
/**
 * Round SQ: the one value of another column that stands for the same cases: "98% of the cases with currency “AED”, “CHF”, “GBP” and “USD” go through
 * “Exchange rate fixed”" were the payments of type “Foreign payment”. It is what they are, in fewer words.
 */
function* byOneValue(columns: readonly CaseColumn[], at: number, own: readonly number[], running: LogCases["running"]): Slices<{ at: number; own: number[] } | null> {
  const { of } = columns[at], theirs = new Uint8Array(columns[at].values.length), both = columns.map(({ values }) => new Int32Array(values.length)), all = columns.map(({ values }) => new Int32Array(values.length));
  for (const value of own) theirs[value] = 1;
  let held = 0;
  yield* inChunks(of.length, (from, to) => { for (let index = from; index < to; index++) {
    if (running[index]) continue;
    const mine = of[index] !== NO_VALUE && theirs[of[index]];
    if (mine) held++;
    columns.forEach((column, place) => { const value = column.of[index]; if (value !== NO_VALUE) { all[place][value]++; if (mine) both[place][value]++; } });
  } });
  let found: { at: number; own: number[] } | null = null, most = 0;
  columns.forEach(({ values }, place) => values.forEach((value, one) => {
    if (place !== at && !saysNothing(value) && both[place][one] > most && both[place][one] >= SAME * Math.max(held, all[place][one])) { most = both[place][one]; found = { at: place, own: [one] }; }
  }));
  return found;
}

/** Values named, and steps, before it is said how many more there are. */
const NAMED = 4;
const listed = (names: readonly string[], most = NAMED): string => {
  const told = (names.length > most + 1 ? names.slice(0, most) : names).map((name) => `“${name}”`), more = names.length - told.length;
  return more ? `${told.join(", ")} and ${more} more` : told.length > 1 ? `${told.slice(0, -1).join(", ")} and ${told[told.length - 1]}` : told[0];
};
/** Whether it takes fewer words to say who does not go there. */
export const allButOne = ({ rest, cases, held, othersHeld }: OnlyTheirs): boolean => rest.length === 1 && held === cases && !othersHeld;
/**
 * "All cases with Country “CN”, “GB”, “CH” and “US” go through “Customs declared” and “Customs cleared”, none of the others. They typically take 3.8 days, the others 2.7 days."
 * "All cases but those with Change type “Emergency” go through “Change scheduled”. They typically take 11 days, those with “Emergency” 7 days."
 */
export function onlyTheirsSentence(only: OnlyTheirs, names: readonly string[], duration: (seconds: number) => string): ComparisonText[] {
  const { label, values, rest, steps, cases, held, others, othersHeld, median, othersMedian } = only, but = allButOne(only), through = { b: listed(steps.map((step) => names[step]), 2) };
  return [...(but ? ["All cases but those with ", { b: `${label} “${rest[0]}”` }, " go through ", through, "."]
    : [held === cases ? "All cases with " : `${shareText(held, cases)} of the cases with `, { b: `${label} ${listed(values)}` }, " go through ", through, `, ${othersHeld ? shareText(othersHeld, others) : "none"} of the others.`]),
    ...(median === undefined ? [] : [" They typically take ", { b: duration(median) }, `, ${but ? `those with “${rest[0]}”` : "the others"} ${duration(othersMedian!)}.`])];
}

/** The cases, by their values. */
export function onlyTheirsCases({ key, level, label, values, all }: OnlyTheirs, total: number): FoundCases | undefined {
  return casesWithValue({ key, level, label: `${label} ${listed(values)}`, row: { label: listed(values), value: values[0], values: [...values], cases: all, events: 0, median: null, mean: null } as AttributeValueRow }, total);
}

/** Whether something told of the cases with a value is one of these: `one` the values it is told of. Those without any of the values are the same line the other way round. */
export const isTheirs = ({ same, ...own }: OnlyTheirs, of: string, one: readonly string[]): boolean => [own, ...(same ? [same] : [])].some(({ key, values, rest }) => key === of && (one.every((value) => values.includes(value)) || rest.every((value) => one.includes(value))));

/** What must be left of a difference among the cases that go there and among those that do not, and the cases with a value and without one to tell that by. */
const LEFT = 0.4, ENOUGH = 20;
/** Of a big log's cases about so many are looked at for that: their middle is the same to an hour. */
const SAMPLED = 30_000;
/** The values whose cases take longer, without those that only stand where the step is done: of the parcels that see no customs those picked up in Frankfurt are as quick as all others. */
export function* longerBesideTheirs(found: DurationStandOut[], theirs: OnlyTheirs | null, { ids, columns }: LogCases["table"], traces: readonly Trace[], seconds: ArrayLike<number>): Slices<DurationStandOut[]> {
  if (!theirs || theirs.median === undefined) return found;
  const size = ids.length, every = Math.max(1, Math.floor(size / SAMPLED)), column = columns!.get(`${theirs.level}:${theirs.key}`)!, its = column.values.map((value) => Number(theirs.values.includes(value))), out: DurationStandOut[] = [];
  for (const item of found) {
    const { key, level, step, value, row, median, othersMedian } = item;
    if (row.picked || item.reached) { out.push(item); continue; }
    const hit = rowTest(row), sides: number[][] = [[], [], [], []];
    yield* inChunks(size, (from, to) => { for (let index = Math.ceil(from / every) * every; index < to; index += every) {
      if (column.of[index] === NO_VALUE || !(seconds[index] >= 0)) continue;
      let has = -1;
      if (level === "case") { const cell = traces[index].attributes?.[key]; if (cell) has = Number(hit(cell)); }
      else { const done = stepsIn(traces[index]); for (let at = 0; at < done.length && has < 1; at++) if (step === null || done[at] === step) { const cell = cellIn(traces[index], at, key); if (cell) has = Math.max(has, Number(hit(cell))); } }
      if (has >= 0) sides[2 * its[column.of[index]] + has].push(seconds[index]);
    } });
    const gap = median - othersMedian;
    let left = 0, cases = 0;
    for (const kind of [0, 2]) if (sides[kind].length >= ENOUGH && sides[kind + 1].length >= ENOUGH) { left += sides[kind + 1].length * (middleOf(ascending(sides[kind + 1])) - middleOf(ascending(sides[kind]))); cases += sides[kind + 1].length; }
    // Of the countries none of the others go there, so each is held against the other three: a kind of change that takes longer than the others with the step is told.
    if (cases ? left / cases * Math.sign(gap) >= LEFT * Math.abs(gap) : !isTheirs(theirs, key, row.values ?? [value])) out.push(item);
  }
  return out;
}
