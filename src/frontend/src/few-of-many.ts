// Round SA: when a few of many customers, products or suppliers make much of something.
//
// Of a wholesaler's 110,000 orders 3% go to forty of its 1,500 customers, and a third of the payment reminders do. Nobody said so: each of
// them has seventy orders, too few to be named among so many, and what was told in their place were things that only happen to come with them: "18% of
// the cases with “Credit check” on a Wednesday between 8:00 and 10:00 go through “Payment reminder”", "when “Shipped” comes more than 4 days after the
// start, 20% go on to “Payment reminder”". Here the values that stand out are counted together, and what is told of other things is held against the
// log without their cases.
import { caseSpan, logStartSource, rowTest, saysNothing, caseValues, tellingColumns, type AttributeBreakdown, type AttributeValueRow, type DurationStandOut, type SpanMeasure, type WaitStandOut } from "./attribute-breakdown";
import { RUNNING } from "./case-target";
import { cameOfCases } from "./case-columns";
import { logFactorial } from "./chance";
import type { CombinedCause } from "./combined-causes";
import type { LateOutcome } from "./late-outcomes";
import { casesWithValue, type FoundCases } from "./finding-cases";
import { firstCell } from "./lean-cases";
import type { LongTail } from "./long-tails";
import { outcomeCounts, type OutcomeStandOut } from "./outcomes";
import type { LogCases } from "./over-time";
import { shareOfCases } from "./share-words";
import type { SheetTable } from "./sheet-export";
import { inChunks, sharedSlices, type Slices } from "./slices";
import { ascending } from "./sorted";
import { caseTimesWalk } from "./step-spans";
import type { Trace } from "./types";
import type { WeekFinding } from "./week-times";

/** What the few make most of: the cases with a step, those that do it again, the longest waits from one step to the next, or the slowest cases (`over`: seconds from which on they count). */
export type FewTarget = { kind: "step" | "again"; step: number; /** Steps the same few make as much of ("Refunded" for "Return registered"). */ twin?: number } | { kind: "wait"; from: number; to: number; over: number } | { kind: "slow"; over: number };
export interface FewShares { target: FewTarget; /** Cases of the few that count, those of them that do it, and the same of all others. */ cases: number; held: number; others: number; othersHeld: number; /** The typical time of the few and of the others, of a wait or of the cases. */ typical?: readonly [number, number] }
export interface FewOfMany extends FewShares {
  key: string;
  level: "case" | "event";
  /** The few, those that make the most of it first, and how many values the column has. */
  values: readonly { value: string; cases: number; held: number }[];
  distinct: number;
  /** All their cases, by their places in the log. */
  ids: Int32Array;
  /** What else the same few make most of. */
  also?: FewShares;
}

/** Values a column has at least and cases each on average, and the part of the cases that must have one. */
const FEWEST_VALUES = 20, EACH = 3, NAMED = 0.8;
/** The few are three at least and a quarter of the values at most, with a quarter of the cases; they make so much of it, so many times their part of the cases. */
const FEW = 3, PART = 0.25, MAKE = 0.25, TIMES = 3;
/** Cases that do it at least, and the most of all: of what more than a third do nobody does three times as much. */
const HOLDERS = 40, SOME = 0.34;
/** One of the few does it with this many times the others' odds; of all values by luck half a one would. */
const ODDS = 4, BY_LUCK = 0.5;
/** The slowest tenth counts, where it takes this many times the typical time; else, as eight of 200 customers are no tenth, the slowest twentieth or fiftieth. */
const SLOW = [0.9, 0.95, 0.98], FAR = 1.5;
const MOST_STEPS = 60, MOST_WAITS = 20, MOST_COLUMNS = 12, MOST_VALUES = 50_000, SAMPLE = 20_000, TOLD = 4;
/** A step only some values know at all is how the process is laid out for them. */
const ALWAYS = 0.98, NEVER = 0.02;
/** The same few, or the same cases, where so much of the smaller is in both. */
const ALIKE = 0.6;
/** A column of kinds (a region) at most; the part of the few's cases with one kind for it to be the kind's, not above so much of all cases, and how often the kind's other cases must do it then. */
const KINDS = 24, OF_ONE_KIND = 0.8, MOST_OF_ALL = 0.6, AS_OFTEN = 0.5;
/** Round SB: or they are so many of it that the others were only luckier: "89 of the 400 lifts have 96% of the longest waits" were 89 of the hundred in the region where all wait. */
const MOST_OF_KIND = 0.6;
/** What must be left of a difference without the few. */
const LEFT = 0.4;
/** Round SA: where fewer of a side's cases than this are not theirs, it is told of nobody else: only their small orders are looked at at all. */
const OTHERS = 0.2;

/** Numbers that name somebody or something, and count nothing. */
const NAMES = /(customer|client|kunden?|debitor|vendor|supplier|lieferant|kreditor|product|produkt|material|article|artikel|item|sku|patient|machine|maschine|member|account|konto|partner|contract|vertrag|store|filiale|branch|plant|werk|site|device|asset|equipment|employee|driver|user|company|merchant|seller|shop|student|provider|school|route|part)/i;
const NUMBERED = /(^|[\s_.:-])(id|ids|no|nr|num|number|nummer|code|key|ref)\.?$|[a-z](ID|Id|No|Nr)$/;
const namesOnes = ({ key, numeric }: AttributeBreakdown) => !numeric || NUMBERED.test(key.trim()) || NAMES.test(key) && !/(count|qty|quantity|amount|value|price|cost|age|days|score|weight|size)/i.test(key);

/** The logarithm of the chance that `held` or more of `cases` do what each does with `share`. */
function luckOf(held: number, cases: number, share: number): number {
  const each = Math.log(share), not = Math.log1p(-share), ways = (does: number) => logFactorial(cases) - logFactorial(does) - logFactorial(cases - does) + does * each + (cases - does) * not, first = ways(held);
  let sum = 0;
  for (let does = held; does <= cases; does++) { const part = Math.exp(ways(does) - first); sum += part; if (part < 1e-9 * sum) break; }
  return first + Math.log(sum);
}

/** Which values do it far more often than the rest, each beyond luck: the rest is counted anew without them until none is added. Null where these are not few, or do not make most of it. */
export function fewWho(cases: ArrayLike<number>, held: ArrayLike<number>): number[] | null {
  let all = 0, does = 0, values = 0;
  for (let value = 0; value < cases.length; value++) { all += cases[value]; does += held[value]; if (cases[value]) values++; }
  if (does < HOLDERS || values < FEWEST_VALUES) return null;
  const luck = Math.log(BY_LUCK / values);
  let few: number[] = [];
  for (let round = 0; round < 12; round++) {
    let ownCases = 0, ownHeld = 0;
    for (const value of few) { ownCases += cases[value]; ownHeld += held[value]; }
    const share = Math.min(0.99, (does - ownHeld + 0.5) / (all - ownCases + 1)), odds = share / (1 - share), next: number[] = [];
    for (let value = 0; value < cases.length; value++) if (held[value] >= ODDS * odds * (cases[value] - held[value]) && luckOf(held[value], cases[value], share) < luck) next.push(value);
    const same = next.length === few.length;
    few = next;
    if (same) break;
  }
  const ownCases = few.reduce((sum, value) => sum + cases[value], 0), ownHeld = few.reduce((sum, value) => sum + held[value], 0);
  if (few.length < FEW || few.length > PART * values || ownCases > PART * all || ownHeld < MAKE * does || ownHeld * all < TIMES * ownCases * does) return null;
  if (ownHeld >= ALWAYS * ownCases && does - ownHeld <= NEVER * (all - ownCases)) return null;
  return few.sort((a, b) => held[b] - held[a]);
}

interface Column { entry: AttributeBreakdown; values: string[]; of: Int32Array; cases: Float64Array }
/** Of a column of any number of values: each case's place among them, -1 for none. */
export function* columnSlices(traces: readonly Trace[], entry: Pick<AttributeBreakdown, "level" | "key">): Slices<Omit<Column, "entry">> {
  const places = new Map<string, number>(), of = new Int32Array(traces.length).fill(-1), counts: number[] = [];
  yield* inChunks(traces.length, (from, to) => { for (let index = from; index < to; index++) {
    const value = entry.level === "case" ? traces[index].attributes?.[entry.key] : firstCell(traces[index], entry.key);
    if (value === null || value === undefined) continue;
    let place = places.get(value);
    if (place === undefined) { places.set(value, place = saysNothing(value) ? -1 : counts.length); if (place >= 0) counts.push(0); }
    if (place >= 0) { of[index] = place; counts[place]++; }
  } });
  const values: string[] = [];
  for (const [value, place] of places) if (place >= 0) values[place] = value;
  return { values, of, cases: Float64Array.from(counts) };
}

const known = sharedSlices<FewOfMany[]>();
/** What a few of a column's many values make most of, the plainest first. */
export const fewOfManySlices = (traces: readonly Trace[], cases: LogCases, breakdowns: readonly AttributeBreakdown[], measure: SpanMeasure): Slices<FewOfMany[]> => known(traces, [cases.table.names, measure, ...breakdowns], () => findFew(traces, cases, breakdowns, measure));

function* findFew(traces: readonly Trace[], { table, running }: LogCases, breakdowns: readonly AttributeBreakdown[], measure: SpanMeasure): Slices<FewOfMany[]> {
  const { offsets, steps, names } = table, size = traces.length, width = names.length;
  const telling = tellingColumns(breakdowns).filter((entry) => (entry.level === "case" || entry.perCase) && !entry.dates && !entry.list && !cameOfCases(entry, size));
  const asked = telling.filter((entry) => entry.distinct >= FEWEST_VALUES && entry.distinct <= MOST_VALUES && entry.distinct * EACH <= size && entry.cases >= NAMED * size && namesOnes(entry)).sort((a, b) => a.distinct - b.distinct).slice(0, MOST_COLUMNS);
  if (!asked.length || offsets.length !== size + 1) return [];

  // How many of the cases that are over go through each step, or do it again, and where in them it typically stands.
  const through = new Int32Array(width), again = new Int32Array(width), at = new Float64Array(width), times = new Int32Array(width), seen: number[] = [];
  let over = 0;
  const ofCase = (index: number) => { seen.length = 0; for (let event = offsets[index]; event < offsets[index + 1]; event++) if (times[steps[event]]++ === 0) seen.push(steps[event]); };
  yield* inChunks(size, (from, to) => { for (let index = from; index < to; index++) {
    if (running[index] === RUNNING || offsets[index] === offsets[index + 1]) continue;
    over++;
    ofCase(index);
    seen.forEach((step, place) => { through[step]++; at[step] += place; if (times[step] > 1) again[step]++; times[step] = 0; });
  } });
  const some = (count: number) => count >= HOLDERS && count <= SOME * over;
  const stepTargets = [...through.keys()].flatMap((step): FewTarget[] => [...(some(through[step]) ? [{ kind: "step" as const, step }] : []), ...(some(again[step]) ? [{ kind: "again" as const, step }] : [])])
    .sort((a, b) => Number(a.kind === "again") - Number(b.kind === "again") || through[(b as { step: number }).step] - through[(a as { step: number }).step]).slice(0, MOST_STEPS);

  // The waits that take the most time, and from when on one is among the slowest tenth.
  const walk = yield* caseTimesWalk(table, measure), waits = new Map<number, { from: number; to: number; count: number; sum: number; some: number[] }>();
  const source = logStartSource(traces), spans = new Float64Array(size).fill(NaN);
  yield* inChunks(size, (from, to) => { for (let index = from; index < to; index++) {
    walk(index, (begin, end, seconds) => {
      if (begin === null || Number.isNaN(seconds)) return;
      const key = begin * width + end;
      let wait = waits.get(key);
      if (!wait) waits.set(key, wait = { from: begin, to: end, count: 0, sum: 0, some: [] });
      // Every one of the first, then ever fewer, so that a log's end counts as its beginning does.
      if (wait.some.length < SAMPLE) wait.some.push(seconds); else if (wait.count % 7 === 0) wait.some[(wait.count / 7 * 7919) % SAMPLE] = seconds;
      wait.count++; wait.sum += Math.max(0, seconds);
    });
    if (running[index] === RUNNING) continue;
    const span = caseSpan(traces[index], source);
    if (span) spans[index] = measure(span.first, span.last);
  } });
  const slowOf = (values: number[], count: number) => { const sorted = ascending(Float64Array.from(values)), typical = sorted[sorted.length >> 1]; return SLOW.filter((part) => count * (1 - part) >= HOLDERS).map((part) => sorted[Math.floor(part * sorted.length)]).find((slow) => slow > 60 && slow >= FAR * typical) ?? null; };
  const waitTargets = [...waits.values()].sort((a, b) => b.sum - a.sum).slice(0, MOST_WAITS).flatMap(({ from, to, count, some: values }): FewTarget[] => { const slow = slowOf(values, count); return slow === null ? [] : [{ kind: "wait", from, to, over: slow }]; });
  yield;
  const finished = Array.from(spans).filter((seconds) => !Number.isNaN(seconds)), slowest = slowOf(finished, finished.length);
  const targets: FewTarget[] = [...stepTargets, ...waitTargets, ...(slowest === null ? [] : [{ kind: "slow" as const, over: slowest }])];
  if (!targets.length) return [];

  // Each case's targets: 0 where it does not count, 1 where it does not do it, 2 where it does.
  const placeOf = new Map(targets.map((target, place) => [target.kind === "wait" ? `${target.from * width + target.to}` : target.kind === "slow" ? "slow" : `${target.kind}${target.step}`, place])), stands = new Uint8Array(targets.length);
  const waitPlaces = new Map(waitTargets.map((target) => { const { from, to } = target as { from: number; to: number }; return [from * width + to, placeOf.get(`${from * width + to}`)!]; })), slowPlace = placeOf.get("slow"), stepPlaces = Int32Array.from(names, (_, step) => placeOf.get(`step${step}`) ?? -1), againPlaces = Int32Array.from(names, (_, step) => placeOf.get(`again${step}`) ?? -1);
  const read = (index: number) => {
    const done = running[index] !== RUNNING && offsets[index] < offsets[index + 1];
    stands.fill(0);
    if (done) {
      stands.fill(1, 0, stepTargets.length);
      ofCase(index);
      for (const step of seen) { if (stepPlaces[step] >= 0) stands[stepPlaces[step]] = 2; if (times[step] > 1 && againPlaces[step] >= 0) stands[againPlaces[step]] = 2; times[step] = 0; }
      if (slowPlace !== undefined && !Number.isNaN(spans[index])) stands[slowPlace] = spans[index] >= slowest! ? 2 : 1;
    }
    if (waitPlaces.size) walk(index, (begin, end, seconds) => {
      const place = begin === null ? undefined : waitPlaces.get(begin * width + end);
      if (place !== undefined && !Number.isNaN(seconds) && stands[place] !== 2) stands[place] = seconds >= (targets[place] as { over: number }).over ? 2 : 1;
    });
  };
  const columns: Column[] = [];
  for (const entry of asked) columns.push({ entry, ...yield* columnSlices(traces, entry) });
  const counted = columns.map(({ values }) => ({ cases: new Float64Array(values.length * targets.length), held: new Float64Array(values.length * targets.length) }));
  yield* inChunks(size, (from, to) => { for (let index = from; index < to; index++) {
    read(index);
    columns.forEach(({ of }, column) => {
      const value = of[index], { cases, held } = counted[column];
      if (value >= 0) for (let place = 0; place < stands.length; place++) if (stands[place]) { cases[value * targets.length + place]++; if (stands[place] === 2) held[value * targets.length + place]++; }
    });
  } });

  interface Found { column: Column; few: number[]; place: number; shares: FewShares; cases: Float64Array; held: Float64Array }
  let found: Found[] = [];
  for (const [which, column] of columns.entries()) for (const [place, target] of targets.entries()) {
    const own = (all: Float64Array) => column.values.map((_, value) => all[value * targets.length + place]), cases = Float64Array.from(own(counted[which].cases)), held = Float64Array.from(own(counted[which].held)), few = fewWho(cases, held);
    if (few) {
      const sum = (of: Float64Array, only?: number[]) => only ? only.reduce((all, value) => all + of[value], 0) : of.reduce((all, one) => all + one, 0), ownCases = sum(cases, few), ownHeld = sum(held, few);
      found.push({ column, few, place, cases, held, shares: { target, cases: ownCases, held: ownHeld, others: sum(cases) - ownCases, othersHeld: sum(held) - ownHeld } });
    }
    if (place % 16 === 15) yield;
  }
  if (!found.length) return [];

  // Where nearly all of the few are of one region, and whoever else is there does so as well, or nobody else is, it is the region.
  const kinds = telling.filter(({ distinct, numeric }) => distinct > 1 && distinct <= KINDS && !numeric), kept: Found[] = [];
  const kindColumns: Column[] = [];
  for (const entry of kinds) kindColumns.push({ entry, ...yield* columnSlices(traces, entry) });
  for (const item of found) {
    const own = new Uint8Array(item.column.values.length), stand = new Uint8Array(size);
    for (const value of item.few) own[value] = 1;
    yield* inChunks(size, (from, to) => { for (let index = from; index < to; index++) if (item.column.of[index] >= 0) { read(index); stand[index] = stands[item.place]; } });
    const ofKind = kindColumns.some(({ entry, values, of }) => {
      if (entry.key === item.column.entry.key) return false;
      const all = new Float64Array(values.length), few = new Float64Array(values.length), rest = new Float64Array(values.length);
      let any = 0;
      for (let index = 0; index < size; index++) if (stand[index] && of[index] >= 0) { any++; all[of[index]]++; if (own[item.column.of[index]]) few[of[index]]++; else if (stand[index] === 2) rest[of[index]]++; }
      return values.some((_, kind) => few[kind] >= OF_ONE_KIND * item.shares.cases && all[kind] <= MOST_OF_ALL * any && (rest[kind] >= AS_OFTEN * item.shares.held / item.shares.cases * (all[kind] - few[kind]) || few[kind] >= MOST_OF_KIND * all[kind] || luckyThere(kind, rest[kind] / (all[kind] - few[kind]))));
      /** Round TA: only suppliers of raw materials grant a discount that can be lost; among these alone, four of whom lost three in a hundred where the others lost one and a half are what luck makes of two dozen. */
      function luckyThere(kind: number, share: number): boolean {
        const there = new Set<number>();
        for (let index = 0; index < size; index++) if (stand[index] && of[index] === kind) there.add(item.column.of[index]);
        const luck = Math.log(BY_LUCK / there.size);
        return !(share > 0) ? false : item.few.filter((value) => luckOf(item.held[value], item.cases[value], Math.min(0.99, share)) < luck).length < FEW;
      }
    });
    if (!ofKind) kept.push(item);
    yield;
  }

  // A step before a wait, a wait before how long the whole takes; of steps as good as the same, the one that comes first.
  const rank = ({ target }: FewShares) => target.kind === "step" ? 0 : target.kind === "again" ? 1 : target.kind === "wait" ? 2 : 3, makes = ({ held, othersHeld }: FewShares) => held / (held + othersHeld), stepOf = ({ target }: FewShares) => "step" in target ? at[target.step] / Math.max(1, through[target.step]) : 0;
  found = kept.sort((a, b) => rank(a.shares) - rank(b.shares) || Math.round(20 * makes(b.shares)) - Math.round(20 * makes(a.shares)) || b.shares.held - a.shares.held || stepOf(a.shares) - stepOf(b.shares));
  const told: (Found & { twin?: number; further?: FewShares; ids: Int32Array })[] = [];
  for (const item of found) {
    const own = new Set(item.few), same = told.find((other) => other.column === item.column && other.few.filter((value) => own.has(value)).length >= ALIKE * Math.min(own.size, other.few.length));
    if (same) {
      if (same.shares.target.kind === "step" && item.shares.target.kind === "step") { if (same.twin === undefined && Math.abs(same.shares.held - item.shares.held) <= 0.1 * same.shares.held) same.twin = item.shares.target.step; }
      else if (!same.further && item.shares.target.kind !== "slow" && item.shares.target.kind !== "again") same.further = item.shares;
      continue;
    }
    const ids: number[] = [];
    yield* inChunks(size, (from, to) => { for (let index = from; index < to; index++) if (own.has(item.column.of[index])) ids.push(index); });
    // The same cases by another name, whatever they make most of: a customer and their site.
    const theirs = new Uint8Array(size);
    for (const index of ids) theirs[index] = 1;
    if (told.some((other) => other.ids.reduce((sum, index) => sum + theirs[index], 0) >= ALIKE * Math.min(ids.length, other.ids.length))) continue;
    if (told.length < TOLD) told.push({ ...item, ids: Int32Array.from(ids) });
  }
  const out: FewOfMany[] = [];
  for (const { column: { entry, values }, few, shares, cases, held, twin, further, ids } of told) {
    const timed = function* (item: FewShares): Slices<FewShares> {
      const { target } = item;
      if (target.kind !== "wait" && target.kind !== "slow") return item;
      const theirs = new Uint8Array(size), sides: [number[], number[]] = [[], []];
      for (const index of ids) theirs[index] = 1;
      yield* inChunks(size, (from, to) => { for (let index = from; index < to; index++) {
        const side = sides[theirs[index] ? 0 : 1];
        if (target.kind === "slow") { if (!Number.isNaN(spans[index])) side.push(spans[index]); }
        else walk(index, (begin, end, seconds) => { if (begin === target.from && end === target.to && !Number.isNaN(seconds)) side.push(seconds); });
      } });
      const [own, others] = sides.map((side) => { const sorted = ascending(Float64Array.from(side)); return sorted[sorted.length >> 1]; });
      return { ...item, typical: [own, others] };
    };
    const { target, ...rest } = yield* timed(shares);
    out.push({
      key: entry.key, level: entry.level, distinct: values.length, values: few.map((value) => ({ value: values[value], cases: cases[value], held: held[value] })), ids, target: twin !== undefined && target.kind === "step" ? { ...target, twin } : target, ...rest, ...(further ? { also: yield* timed(further) } : {}),
    });
  }
  return out;
}

// What is told of something else, without the few.

/** Whether a difference between the cases of side 1 and those of side 0 (-1: neither) is there without the few as well. */
export function leftWithout(theirs: Uint8Array, side: ArrayLike<number>, value: ArrayLike<number>): boolean {
  const all = [0, 0], sums = [0, 0], rest = [0, 0], restSums = [0, 0];
  for (let index = 0; index < theirs.length; index++) {
    const at = side[index], one = value[index];
    if (at < 0 || Number.isNaN(one)) continue;
    all[at]++; sums[at] += one;
    if (!theirs[index]) { rest[at]++; restSums[at] += one; }
  }
  if (!all[0] || !all[1]) return true;
  if (!rest[0] || rest[1] < OTHERS * all[1]) return false;
  const gap = sums[1] / all[1] - sums[0] / all[0], left = restSums[1] / rest[1] - restSums[0] / rest[0];
  return left * Math.sign(gap) >= LEFT * Math.abs(gap);
}

const sized = (seconds: number) => Math.log1p(Math.max(0, seconds));

/** Holds what is told of other things against the log without the few. */
export function* besideFewSlices(traces: readonly Trace[], cases: LogCases, breakdowns: readonly AttributeBreakdown[], measure: SpanMeasure) {
  const few = yield* fewOfManySlices(traces, cases, breakdowns, measure), size = traces.length;
  const theirs = new Uint8Array(size), own = new Set(few.map(({ key }) => key)), { table: { offsets, steps }, running } = cases;
  for (const { ids } of few) for (const index of ids) theirs[index] = 1;
  const none = !few.length;
  const comes = function* (step: number, after?: number | null, again?: boolean): Slices<Float64Array> {
    const value = new Float64Array(size).fill(NaN);
    yield* inChunks(size, (from, to) => { for (let index = from; index < to; index++) {
      if (running[index] === RUNNING) continue;
      let times = 0, reached = after === undefined || after === null;
      for (let at = offsets[index]; at < offsets[index + 1]; at++) { if (steps[at] === step) times++; if (steps[at] === after) reached = true; }
      if (reached) value[index] = times >= (again ? 2 : 1) ? 1 : 0;
    } });
    return value;
  };
  const waited = function* (holds: (from: number | null, to: number) => boolean): Slices<Float64Array> {
    const value = new Float64Array(size).fill(NaN), walk = yield* caseTimesWalk(cases.table, measure);
    yield* inChunks(size, (from, to) => { for (let index = from; index < to; index++) {
      let sum = 0, times = 0;
      walk(index, (begin, end, seconds) => { if (holds(begin, end)) { sum += seconds; times++; } });
      if (times) value[index] = sized(sum / times);
    } });
    return value;
  };
  const lasted = function* (): Slices<Float64Array> {
    const value = new Float64Array(size).fill(NaN), source = logStartSource(traces);
    yield* inChunks(size, (from, to) => { for (let index = from; index < to; index++) { const span = caseSpan(traces[index], source); if (span) value[index] = sized(measure(span.first, span.last)); } });
    return value;
  };
  const ofIds = (ids: ArrayLike<number>) => { const side = new Int8Array(size); for (let at = 0; at < ids.length; at++) side[ids[at]] = 1; return side; };
  const ofRow = function* (key: string, level: string, row: AttributeValueRow): Slices<Int8Array | null> {
    const entry = breakdowns.find((one) => one.key === key && one.level === level), side = new Int8Array(size).fill(-1);
    if (!entry || level === "event" && !entry.perCase || own.has(key)) return null;
    const valueOf = caseValues(traces, entry), hit = rowTest(row);
    yield* inChunks(size, (from, to) => { for (let index = from; index < to; index++) { const value = valueOf(index); if (value !== null && value !== undefined && value !== "") side[index] = hit(value) ? 1 : 0; } });
    return side;
  };
  const kept = function* <T>(found: T[], stands: (item: T) => Slices<boolean>): Slices<T[]> {
    if (none) return found;
    const out: T[] = [];
    for (const item of found) { if (yield* stands(item)) out.push(item); yield; }
    return out;
  };
  return {
    outcomes: (found: OutcomeStandOut[]) => kept(found, function* ({ key, level, row, step, limit, before, after }) { const side = limit || before !== undefined ? null : yield* ofRow(key, level, row); return !side || leftWithout(theirs, side, yield* comes(step, after?.step)); }),
    longer: (found: DurationStandOut[]) => kept(found, function* ({ key, level, row, step }) { const side = step !== null ? null : yield* ofRow(key, level, row); return !side || leftWithout(theirs, side, yield* lasted()); }),
    waits: (found: WaitStandOut[]) => kept(found, function* ({ key, level, row, step, direction, neighbour, onStep }) {
      const side = onStep ? null : yield* ofRow(key, level, row);
      return !side || leftWithout(theirs, side, yield* waited((from, to) => from !== null && (direction === "before" ? to === step && (neighbour === null || from === neighbour) : from === step && (neighbour === null || to === neighbour))));
    }),
    combined: (found: CombinedCause[]) => kept(found, function* ({ causes, ids, comes: does, waits }) {
      if (causes.some((cause) => "key" in cause && own.has(cause.key)) || !does && !waits) return true;
      return leftWithout(theirs, ofIds(ids), does ? yield* comes(does.step, does.after, does.again) : waits!.from === null && waits!.to === null ? yield* lasted() : yield* waited((from, to) => from === waits!.from && to === waits!.to));
    }),
    tails: (found: LongTail[]) => kept(found, function* ({ key, level, row, from: begin, to: end }) { const side = yield* ofRow(key, level, row); return !side || leftWithout(theirs, side, yield* waited((from, to) => from === begin && to === end)); }),
    late: (found: LateOutcome[]) => kept(found, function* ({ ids, to, then, value: said }) { return Boolean(said) || leftWithout(theirs, ofIds(ids), yield* comes(then, to)); }),
    week: (found: WeekFinding[]) => kept(found, function* (item) { return item.kind !== "step" || item.next === true || item.instead !== undefined || item.at === item.step || leftWithout(theirs, ofIds(item.ids), yield* comes(item.step, item.at)); }),
  };
}

// In words.

const THINGS = /(?:^|[^a-z])(customer|client|vendor|supplier|product|material|article|item|patient|machine|member|account|partner|contract|store|shop|branch|plant|site|device|asset|employee|driver|user|company|merchant|seller|student|provider|school|route|part|carrier|agent|doctor|city|town|postcode|warehouse|location|team|project|tenant|broker|dealer|hospital|station|line|tool|courier|manufacturer)(?:[\s_-]?(?:id|no|nr|number|code|name|key))?$/i;
const manyOf = (noun: string) => /(?:s|x|z|ch|sh)$/.test(noun) ? `${noun}es` : /[^aeiou]y$/.test(noun) ? `${noun.slice(0, -1)}ies` : `${noun}s`;
/** "1,497 customers", "88 values of “Sachgebiet”". */
export function thingsWords(key: string, count: number): string {
  const label = key.replace(/^case:/, "").replace(/([a-z])([A-Z])/g, "$1 $2"), noun = THINGS.exec(label)?.[1]?.toLowerCase();
  return `${count.toLocaleString("en-US")} ${noun ? manyOf(noun) : `values of “${key.replace(/^case:/, "")}”`}`;
}
const quoted = (value: string) => `“${value}”`;
/** "“K1”, “K2”, “K3” and 37 more". */
export function fewNamed({ values }: Pick<FewOfMany, "values">, named: number): string {
  const shown = values.length <= named + 1 ? values : values.slice(0, named), names = shown.map(({ value }) => quoted(value));
  return values.length > shown.length ? `${names.join(", ")} and ${(values.length - shown.length).toLocaleString("en-US")} more` : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`;
}
/** Their values as one, and their cases by these, as a filter that is kept for the next log can say. */
export const fewValue = (item: FewOfMany) => ({ key: item.key, level: item.level, label: `${item.key} ${fewNamed(item, 2)}`, row: { label: fewNamed(item, 2), value: item.values[0].value, values: item.values.map(({ value }) => value), cases: item.ids.length, events: 0, median: null, mean: null } as AttributeValueRow });
export const fewCases = (item: FewOfMany, total: number): FoundCases | undefined => casesWithValue(fewValue(item), total);

const partOf = ({ held, othersHeld }: FewShares) => shareOfCases(held, held + othersHeld);
const targetWords = (target: FewTarget, names: readonly string[], duration: (seconds: number) => string): string => target.kind === "step" ? `the cases that go through ${quoted(names[target.step])}${target.twin === undefined ? "" : ` and ${quoted(names[target.twin])}`}` : target.kind === "again" ? `the cases that do ${quoted(names[target.step])} more than once`
  : target.kind === "wait" ? `the longest waits from ${quoted(names[target.from])} to ${quoted(names[target.to])}, those over ${duration(target.over)}` : `the slowest cases, those over ${duration((target as { over: number }).over)}`;
/** "40 of the 1,497 customers make 56% of the cases that go through “Payment reminder”, though only 4% of all cases are theirs: 60% of theirs do, 3% of the others." */
export function fewSentence(item: FewOfMany, names: readonly string[], duration: (seconds: number) => string, named = 3): (string | { b: string })[] {
  const { values, distinct, key, target, cases, held, others, othersHeld, typical, also } = item;
  const how = typical ? `typically ${duration(typical[0])}, the others ${duration(typical[1])}` : `${shareOfCases(held, cases)} of theirs do, ${shareOfCases(othersHeld, others)} of the others`;
  return [{ b: `${values.length.toLocaleString("en-US")} of the ${thingsWords(key, distinct)}` }, ` ${target.kind === "wait" || target.kind === "slow" ? "have" : "make"} `, { b: partOf(item) }, ` of ${targetWords(target, names, duration)}, though only ${shareOfCases(cases, cases + others)} of the cases ${target.kind === "wait" ? "there " : ""}are theirs: ${how}.`,
    ...(also ? [` They also have ${partOf(also)} of ${targetWords(also.target, names, duration)}${also.typical ? `: typically ${duration(also.typical[0])}, the others ${duration(also.typical[1])}` : ""}.`] : []), ` They are ${fewNamed(item, named)}.`];
}
/** Whether what is told of a value of the column is told of the few already; `steps`: that its cases go through one of these, null where it is told that they do not: whose orders are returned pay for fewer. */
export const saidOfFew = (few: readonly FewOfMany[] | undefined, key: string, value: string, more: readonly string[], steps: readonly (number | undefined)[] | null): boolean => Boolean(few?.some((item) => {
  const { target } = item;
  return item.key === key && [value, ...more].every((one) => item.values.some((other) => other.value === one)) && (!steps || "step" in target && (steps.includes(target.step) || target.twin !== undefined && steps.includes(target.twin)));
}));

/** What cases come to, how long they take and wait, without one or two of the few by name: that 54% of the orders of one product are returned, and 58% of another's, is said with the fourteen that make a third of all returns. */
export const outcomesBesideFew = <T extends OutcomeStandOut>(few: readonly FewOfMany[] | undefined, found: readonly T[]): T[] => found.filter((item) => { const { held, cases, othersHeld, others } = outcomeCounts(item); return !saidOfFew(few, item.key, item.row.value, (item.more ?? []).map(({ row }) => row.value), held * others < othersHeld * cases ? null : [item.step, item.twin]); });
/** Of the waits those they are told to have most of. */
export const waitsBesideFew = <T extends Pick<WaitStandOut, "key" | "row" | "step" | "direction" | "neighbour">>(few: readonly FewOfMany[] | undefined, found: readonly T[]): T[] => found.filter((item) => {
  const there = few?.filter(({ target, also }) => [target, also?.target].some((one) => one?.kind === "wait" && (item.direction === "before" ? one.to === item.step && (item.neighbour === null || one.from === item.neighbour) : one.from === item.step && (item.neighbour === null || one.to === item.neighbour))));
  return !saidOfFew(there, item.key, item.row.value, [], null);
});
export const longerBesideFew = <T extends { key: string; row: AttributeValueRow }>(few: readonly FewOfMany[] | undefined, found: readonly T[]): T[] => found.filter(({ key, row }) => !saidOfFew(few, key, row.value, [], null));

/** Every one of them on a row, for the workbook. */
export const fewTable = (items: readonly FewOfMany[], names: readonly string[], duration: (seconds: number) => string): SheetTable => ({
  name: "A few make much of it",
  columns: [{ header: "Column" }, { header: "Value" }, { header: "What" }, { header: "Cases counted", kind: "count" }, { header: "Of them so", kind: "count" }, { header: "Share", kind: "percent" }],
  rows: items.flatMap((item) => [...item.values.map(({ value, cases, held }) => [item.key, value, targetWords(item.target, names, duration), cases, held, held / cases]), [item.key, "all others", targetWords(item.target, names, duration), item.others, item.othersHeld, item.othersHeld / item.others]]),
});
