// Round QQ: why the slowest cases take so long. Timing had a table of the ten slowest, and the waits that add up to most over all
// cases; what makes a slow case slow is neither: of 457 slow claims 106 had waited for one repair shop's estimate, and nothing said so.
import { saysNothing, type SpanMeasure } from "./attribute-breakdown";
import { caseSpanSlices } from "./case-groups";
import { kindColumns, NO_VALUE, saysOutcome } from "./case-columns";
import { RUNNING } from "./case-target";
import { errorsAmong } from "./chance";
import { sharesApart, type CaseSides, type ComparisonText, type Pair } from "./compare";
import { CLEARLY, farLimit } from "./far-longer";
import type { FlatCases } from "./flat-cases";
import { leastGap } from "./least-gap";
import type { CasePeriods } from "./log-parts";
import { bandLabel, bandWords } from "./number-bands";
import type { LogCases } from "./over-time";
import { halfwayLeftOutSlices } from "./seen-whole";
import { shareOrAll, shareText } from "./share-words";
import type { SheetTable } from "./sheet-export";
import { inChunks, sharedSlices, type Slices } from "./slices";
import { inOrder, orderOf } from "./sorted";
import { jumpOfSlices } from "./step-limits";

const count = (value: number) => value.toLocaleString("en-US");

/** The stretch of a slow case furthest above what it takes otherwise. */
export interface SlowStretch { /** Places of the steps' names. */ after: number; step: number; seconds: number; /** NaN where the steps hardly ever follow each other. */ usual: number; /** Round LM-C344: so much of `seconds` the step itself took, where its start is known. */ work?: number; /** Place of who did the step it waited for, -1 for nobody. */ who: number; }
/** Slow cases with one reason, by the places of the cases, the slowest first. */
/** Round QT: `also`: slow cases counted under another reason that have this one beside it. */
export type SlowReason = { cases: number[]; also?: number[] } & (
  /** One wait makes up most of the time they took beyond the usual: for `step`, mostly after one of `after`. `here`: what it typically took them, `usual`: over all cases (seconds). `who`: whom most of them waited for, where that is far more than their part of all. Round LM-C344: `work`: it was no wait, the step itself took so long; `here` and `usual` are what it took by itself then. */
  | { kind: "wait"; work?: true; step: number; after: number[]; here: number; usual: number; who: { name: string; share: number; otherwise: number } | null }
  /** They go through a step, or do it more than once, as only this share of all cases does. */
  | { kind: "through"; step: number; share: number } | { kind: "again"; step: number; share: number }
  /** More steps than most cases have; or neither: a little longer at many steps, or one wait that few of them share. */
  | { kind: "steps" } | { kind: "rest" });
export interface SlowCases {
  /** The slowest cases took longer than this; half of all that are over took less than `median` (seconds). */ limit: number; median: number;
  /** Round QS: they are no tenth of the cases but the few that took far longer than the others, who all take about as long. */ far: boolean;
  /** All of them, the slowest first; so many are over. */ slow: number[]; over: number;
  reasons: SlowReason[];
  /** Each slow case's longest stretch above the usual, in the order of `slow`; null where nothing took longer than usual. */ stretches: (SlowStretch | null)[];
}

/** The slowest tenth, where so many cases are over; they must take so many times as long as half of the cases do. */
const PART = 0.1, FEWEST = 100;
/** One wait must make up so much of the time a case took beyond the usual to be what made it slow. */
const MOST = 0.5;
/** Round QT: and so much of it to be told beside what did. */
const BESIDE = 0.25;
/** Of cases that have a reason beside another one it is told where they are so many, and so large a part of those that have it. */
const ALSO_CASES = 3, ALSO_PART = 0.1;
/** A reason is told from so many cases and this share of the slow ones on; so many waits are, and so many steps. */
const REASON_CASES = 3, REASON_PART = 0.05, WAITS = 5, STEPS = 3;
/** Two steps must follow each other this often for the usual time between them to be known. */
const KNOWN = 5;
/** One reason is told alone where so many have it. */
const HALF = 0.5;
/** Whom they waited for is told from this share of them on, and only where it is so many times their part of all. */
const WHO_PART = 0.4, WHO_TIMES = 1.5, WHO_CASES = 5;
/** A step before the wait is named if so many of the cases come from it; so many are. */
const AFTER_PART = 0.2, AFTERS = 2;
/** A step is a reason if at most this share of all cases takes it, and the slow ones so many times as often. */
const RARE = 0.5, OFTENER = 2;
/** Two of them go together where the one says nearly as much as the other, and hardly more cases take it. */
const AS_MUCH = 0.9, AS_RARE = 1.25;

const shared = sharedSlices<SlowCases | null>();
/** Null for a log of few cases, whose slowest take hardly longer than the others, or where no reason is found. */
export function slowCaseSlices(cases: LogCases, seconds: Float64Array, measure: SpanMeasure): Slices<SlowCases | null> {
  return shared(cases, [seconds, measure], () => slowCasesOf(cases, seconds, measure));
}

function* slowCasesOf({ table, running }: Pick<LogCases, "table" | "running">, seconds: Float64Array, measure: SpanMeasure): Slices<SlowCases | null> {
  const size = table.ids.length, over: number[] = [];
  for (let index = 0; index < size; index++) if (running[index] !== RUNNING && !Number.isNaN(seconds[index])) over.push(index);
  if (over.length < FEWEST) return null;
  // Round LM-C356: "79% of the slowest cases go through “Referral received”, 39% of all": all do, but of those under way when the log begins it is not in the file.
  const halfway = yield* halfwayLeftOutSlices({ table, running }), begun = halfway && new Set(halfway), usually = { table, over: begun ? over.filter((index) => !begun.has(index)) : over };
  const order = orderOf(Float64Array.from(over, (index) => seconds[index])), took = (place: number) => seconds[over[order[place]]];
  const tenth = over.length - Math.floor(PART * over.length), median = took(over.length >> 1), least = leastGap(table);
  /** Those above the limit, the slowest first. */
  const above = (limit: number) => { const slow: number[] = []; for (let place = over.length - 1; place >= tenth && took(place) > limit; place--) slow.push(over[order[place]]); return slow; };
  yield;
  const limit = took(tenth - 1), clearly = limit > CLEARLY * median && limit - median >= least ? yield* reasonsOf(table, seconds, measure, over, { limit, median, far: false, slow: above(limit) }, usually) : null;
  if (clearly?.reasons.length) return clearly;
  // Round QS: where the slowest tenth begins at an ordinary time, or shares no reason, the few cases far above all the others.
  const beyond = farLimit(Float64Array.from(order, (place) => seconds[over[place]]));
  if (beyond === null || beyond - median < least) return null;
  const few = yield* reasonsOf(table, seconds, measure, over, { limit: beyond, median, far: true, slow: above(beyond) }, usually);
  return few.reasons.length ? few : null;
}

/** Cases and which of them are over. */
export interface OverCases { table: FlatCases; over: readonly number[]; }
/**
 * What made these cases slow; no `reasons` where none is found. Round QT: `usually` are the cases that say what is usual, where these
 * are none of them (newer cases beside the open log's); its steps have the same numbers.
 */
export function* reasonsOf(table: FlatCases, seconds: Float64Array, measure: SpanMeasure, over: readonly number[], picked: Pick<SlowCases, "limit" | "median" | "far" | "slow">, usually: OverCases = { table, over }): Slices<SlowCases> {
  const { offsets, steps, ends, names, people } = table, base = usually.table, size = base.ids.length, wide = Math.max(1, names.length), { median, slow } = picked;
  // The pairs of steps the slow cases have, and every time any case takes from the one to the other.
  const pairs = new Map<number, number>(), own: number[] = [];
  for (const index of slow) for (let at = offsets[index] + 1; at < offsets[index + 1]; at++) { const key = steps[at - 1] * wide + steps[at]; if (!pairs.has(key)) { pairs.set(key, own.length); own.push(0); } }
  yield;
  const pairOf = new Int32Array(base.ends.length).fill(-1), waits = new Float64Array(base.ends.length);
  yield* inChunks(size, (start, stop) => {
    for (let index = start; index < stop; index++) for (let at = base.offsets[index] + 1; at < base.offsets[index + 1]; at++) {
      const pair = pairs.get(base.steps[at - 1] * wide + base.steps[at]);
      if (pair === undefined) continue;
      const wait = measure(base.ends[at - 1], base.ends[at]);
      if (wait >= 0) { waits[at] = wait; pairOf[at] = pair; own[pair]++; }
    }
  });
  const starts = new Int32Array(own.length + 1);
  own.forEach((times, pair) => { starts[pair + 1] = starts[pair] + times; });
  const sorted = new Float64Array(starts[own.length]), next = starts.slice(0, own.length), usual = new Float64Array(own.length).fill(NaN);
  yield* inChunks(size, (start, stop) => { for (let at = base.offsets[start]; at < base.offsets[stop]; at++) if (pairOf[at] >= 0) sorted[next[pairOf[at]]++] = waits[at]; });
  for (let pair = 0; pair < own.length; pair++) {
    if (own[pair] < KNOWN) continue;
    usual[pair] = inOrder(sorted.subarray(starts[pair], starts[pair + 1]))[own[pair] >> 1];
    yield;
  }
  const lengths = Int32Array.from(usually.over, (index) => base.offsets[index + 1] - base.offsets[index]).sort(), many = lengths[lengths.length >> 1];
  yield;
  /** Places in `slow` by the step they waited for. */
  const waited = new Map<number, number[]>(), stretches: SlowCases["stretches"] = [], more: number[] = [], rest: number[] = [];
  yield* inChunks(slow.length, (start, stop) => {
    for (let place = start; place < stop; place++) {
      const index = slow[place];
      let best = -1, most = 0, took = 0, typical = NaN;
      for (let at = offsets[index] + 1; at < offsets[index + 1]; at++) { const wait = measure(ends[at - 1], ends[at]); if (!(wait >= 0)) continue; const often = usual[pairs.get(steps[at - 1] * wide + steps[at])!], beyond = wait - (often || 0); if (beyond > most) { most = beyond; best = at; took = wait; typical = often; } }
      stretches.push(best < 0 ? null : { after: steps[best - 1], step: steps[best], seconds: took, usual: typical, ...(best >= 0 && table.starts ? { work: workOf(table, best, measure) } : {}), who: people?.of[best] ?? -1 });
      if (best >= 0 && !Number.isNaN(typical) && most >= MOST * (seconds[index] - median)) { const there = waited.get(steps[best]); if (there) there.push(place); else waited.set(steps[best], [place]); }
      else (offsets[index + 1] - offsets[index] > many ? more : rest).push(place);
    }
  });
  const enough = Math.max(REASON_CASES, REASON_PART * slow.length), middle = (values: number[]) => inOrder(Float64Array.from(values))[values.length >> 1], casesAt = (places: readonly number[]) => places.map((place) => slow[place]);
  const reasons: SlowReason[] = [];
  for (const [step, there] of [...waited].sort((a, b) => b[1].length - a[1].length || a[0] - b[0])) {
    if (reasons.length === WAITS || there.length < enough) { rest.push(...there); continue; }
    const theirs = there.map((place) => stretches[place]!), work = theirs.filter((one) => one.work !== undefined && one.work >= HALF * one.seconds).length > HALF * theirs.length, after = counted(theirs.map((one) => one.after));
    reasons.push({ kind: "wait", ...(work ? { work } : {}), step, after: after.filter(([, cases], rank) => !rank || rank < AFTERS && cases >= AFTER_PART * there.length).map(([name]) => name), cases: casesAt(there), here: middle(theirs.map((one) => work ? one.work ?? 0 : one.seconds)), usual: work ? yield* usualWork(base, step, measure) : middle(theirs.map((one) => one.usual)), who: people ? yield* whoOf(table, theirs, pairOf, base) : null });
  }
  // Round QS: also those with no more steps than others: 12,000 of the slowest traffic fines went to credit collection, which takes as many steps as paying does.
  const others = casesAt([...more, ...rest].sort((a, b) => a - b)), byStep = others.length >= enough ? yield* stepReasonSlices(table, usually, others, enough) : { reasons: [], left: others };
  reasons.push(...byStep.reasons);
  if (!reasons.length) return { ...picked, over: over.length, reasons, stretches };
  // Round QT: a slow case with two reasons is counted under the first: 79% of the slow traffic fines go through credit collection, and more that wait long for it.
  const beside: number[][] = reasons.map(() => []), counts = reasons.map(({ cases }) => new Set(cases)), wanted = reasons.flatMap((reason, at) => "step" in reason ? [{ at, reason }] : []);
  yield* inChunks(slow.length, (start, stop) => {
    for (let place = start; place < stop; place++) {
      const index = slow[place], beyond = BESIDE * (seconds[index] - median);
      for (const { at: own, reason } of wanted) {
        if (counts[own].has(index)) continue;
        let times = 0, most = 0;
        for (let at = offsets[index]; at < offsets[index + 1]; at++) if (steps[at] === reason.step) { times++; if (reason.kind === "wait" && at > offsets[index]) most = Math.max(most, measure(ends[at - 1], ends[at]) - usual[pairs.get(steps[at - 1] * wide + steps[at])!] || 0); }
        if (reason.kind === "wait" ? most > 0 && most >= beyond : times > Number(reason.kind === "again")) beside[own].push(index);
      }
    }
  });
  reasons.forEach((reason, at) => { if (beside[at].length >= Math.max(ALSO_CASES, ALSO_PART * reason.cases.length)) reason.also = beside[at]; });
  const longer = new Set(casesAt(more)), [withMore, neither] = [byStep.left.filter((index) => longer.has(index)), byStep.left.filter((index) => !longer.has(index))];
  reasons.sort((a, b) => b.cases.length - a.cases.length);
  if (withMore.length) reasons.push({ kind: "steps", cases: withMore });
  if (neither.length) reasons.push({ kind: "rest", cases: neither });
  return { ...picked, over: over.length, reasons, stretches };
}

/** Round LM-C344: how long a step took by itself, from its start or the end of the one before it, whichever is later; 0 where its start is not known. */
export function workOf({ starts, ends }: Pick<FlatCases, "starts" | "ends">, at: number, measure: SpanMeasure): number {
  return starts && starts[at] < ends[at] ? Math.max(0, measure(ends[at - 1] > starts[at] ? Math.min(ends[at - 1], ends[at]) : starts[at], ends[at])) : 0;
}
/** How long it typically takes by itself behind another step. */
function* usualWork(table: FlatCases, step: number, measure: SpanMeasure): Slices<number> {
  const { offsets, steps, starts, ends } = table, took: number[] = [];
  yield* inChunks(table.ids.length, (from, to) => { for (let index = from; index < to; index++) for (let at = offsets[index] + 1; at < offsets[index + 1]; at++) if (steps[at] === step && starts && starts[at] <= ends[at]) took.push(workOf(table, at, measure)); });
  return took.length ? inOrder(Float64Array.from(took))[took.length >> 1] : NaN;
}

const counted = (values: readonly number[]): [number, number][] => {
  const counts = new Map<number, number>();
  for (const value of values) counts.set(value, (counts.get(value) ?? 0) + 1);
  return [...counts].sort((a, b) => b[1] - a[1] || a[0] - b[0]);
};

/** Who did the step most of these cases waited for, unless they do it that often anyway. */
function* whoOf({ people }: FlatCases, theirs: readonly SlowStretch[], pairOf: Int32Array, { people: others, ids, offsets, steps }: FlatCases): Slices<{ name: string; share: number; otherwise: number } | null> {
  const [first] = counted(theirs.map(({ who }) => who).filter((who) => who >= 0)), { step } = theirs[0];
  if (!first || first[1] < WHO_CASES || first[1] < WHO_PART * theirs.length) return null;
  let all = 0, own = 0;
  const there = others ? others === people ? first[0] : others.names.indexOf(people!.names[first[0]]) : -1;
  if (others) yield* inChunks(ids.length, (start, stop) => { for (let at = offsets[start]; at < offsets[stop]; at++) if (steps[at] === step && pairOf[at] >= 0) { all++; if (others.of[at] === there) own++; } });
  const share = first[1] / theirs.length, otherwise = all ? own / all : 0;
  return share >= WHO_TIMES * otherwise ? { name: people!.spelled?.[first[0]] ?? people!.names[first[0]], share, otherwise } : null;
}

/** Cases no one wait made slow, by the step that most of them take, or do again, and few others: one after another, each of those the ones before leave. */
function* stepReasonSlices({ offsets, steps, names }: FlatCases, { table: base, over }: OverCases, slow: readonly number[], enough: number): Slices<{ reasons: SlowReason[]; left: number[] }> {
  const wide = names.length, seen = new Int32Array(wide).fill(-1), again = new Int32Array(wide).fill(-1), all = new Int32Array(2 * wide);
  /** Hears each step of a case once, and once more (`+ wide`) if it is done again. */
  const each = ({ offsets, steps }: Pick<FlatCases, "offsets" | "steps">, index: number, tell: (deed: number) => void) => {
    for (let at = offsets[index]; at < offsets[index + 1]; at++) {
      const step = steps[at];
      if (seen[step] !== index) { seen[step] = index; again[step] = -1; tell(step); } else if (again[step] !== index) { again[step] = index; tell(step + wide); }
    }
  };
  yield* inChunks(over.length, (start, stop) => { for (let place = start; place < stop; place++) each(base, over[place], (deed) => { all[deed]++; }); });
  const reasons: SlowReason[] = [], deeds: Set<number>[] = [];
  yield* inChunks(slow.length, (start, stop) => { for (let place = start; place < stop; place++) { seen.fill(-1); const own = new Set<number>(); each({ offsets, steps }, slow[place], (deed) => { own.add(deed); }); deeds.push(own); } });
  let left = slow.map((_, place) => place);
  while (reasons.length < STEPS && left.length >= enough) {
    const theirs = new Int32Array(2 * wide);
    for (const place of left) for (const deed of deeds[place]) theirs[deed]++;
    const telling: { deed: number; beyond: number }[] = [];
    for (let deed = 0; deed < 2 * wide; deed++) {
      const share = all[deed] / over.length;
      if (theirs[deed] >= enough && share <= RARE && theirs[deed] >= OFTENER * share * left.length) telling.push({ deed, beyond: theirs[deed] - share * left.length });
    }
    if (!telling.length) break;
    // “Damage assessed” only follows from “Assessor ordered”: of deeds that go together the first one is the reason.
    // Round QS: not a step twice as many cases take: all applicants for whom the works council was asked had a second interview, as had as many who were quick.
    const most = telling.reduce((first, one) => one.beyond > first.beyond ? one : first), together = telling.filter(({ deed, beyond }) => beyond >= AS_MUCH * most.beyond && all[deed] <= AS_RARE * all[most.deed]).map(({ deed }) => ({ deed, at: left.reduce((sum, place) => sum + [...deeds[place]].indexOf(deed), 0) / theirs[deed] }));
    const best = together.reduce((first, one) => one.at < first.at ? one : first).deed;
    reasons.push({ kind: best < wide ? "through" : "again", step: best % wide, share: all[best] / over.length, cases: left.filter((place) => deeds[place].has(best)).map((place) => slow[place]) });
    left = left.filter((place) => !deeds[place].has(best));
    yield;
  }
  return { reasons, left: left.map((place) => slow[place]) };
}

/** Round QR: what most slow cases with one reason have in common and far fewer of the others do: "region “Coast”", "amount of 3,000 or more", "started in May 2025". */
export interface SlowShared { words: string; share: number; otherwise: number; }
/** It is told where this share of them has it, and so many times their part of the others. */
export const SHARED_PART = 0.25, SHARED_TIMES = 1.5;

const sharedKinds = sharedSlices<(SlowShared | null)[]>();
/** Of each reason in turn; null where nothing stands out beyond chance. `periods`: when the cases started. */
export function slowSharedSlices(cases: Pick<LogCases, "table" | "running">, found: SlowCases, periods: CasePeriods | null): Slices<(SlowShared | null)[]> {
  return sharedKinds(found, [cases.table, periods], function* () { const out: (SlowShared | null)[] = []; for (const reason of found.reasons) out.push(reason.kind === "rest" ? null : yield* sharedOf(cases, reason, periods)); return out; });
}
/** Those with the reason are held against the other cases that are over; of a wait, those that came to the step as well. */
function* sharedOf({ table, running }: Pick<LogCases, "table" | "running">, reason: SlowReason, periods: CasePeriods | null): Slices<SlowShared | null> {
  const { offsets, steps } = table, size = table.ids.length, sides = new Float64Array(size).fill(NaN);
  yield* inChunks(size, (start, stop) => { for (let index = start; index < stop; index++) if (running[index] !== RUNNING && (reason.kind !== "wait" || steps.subarray(offsets[index], offsets[index + 1]).includes(reason.step))) sides[index] = 0; });
  for (const index of reason.cases) sides[index] = 1;
  const best = yield* sharedAmongSlices(table, sides, periods);
  // The shop that is waited for is named already, and often stands in a column as well.
  if (!best || reason.kind === "wait" && reason.who && best.name.trim().toLowerCase() === reason.who.name.trim().toLowerCase()) return null;
  const { words, share, otherwise } = best;
  return { words, share, otherwise };
}

/** Round QV: what a case has where it shares it: a value of the column `label`, or a number from `low` on (`part` 1) or below it, or between the two; of 2 and of 0 beside those what lies above and below. */
export type Held = { label: string; value: string } | { label: string; low: number; high: number; part: number };
/** Whether each case has it, 1 or 0; -1 where the column says nothing of it. Null where these cases have no such column. */
export function* holdsSlices({ ids, columns, amounts }: Pick<FlatCases, "ids" | "columns" | "amounts">, has: Held): Slices<Int8Array | null> {
  const out = new Int8Array(ids.length).fill(-1);
  if ("value" in has) {
    const column = kindColumns(columns, []).find(({ label }) => label === has.label);
    if (!column) return null;
    const wanted = column.values.indexOf(has.value);
    yield* inChunks(ids.length, (start, stop) => { for (let index = start; index < stop; index++) if (column.of[index] !== NO_VALUE) out[index] = Number(column.of[index] === wanted); });
    return out;
  }
  const column = amounts?.columns.find(({ label }) => label === has.label);
  if (!column) return null;
  yield* inChunks(ids.length, (start, stop) => { for (let index = start; index < stop; index++) { const value = column.last[index]; if (!Number.isNaN(value)) out[index] = Number(partOf(value, has) === has.part); } });
  return out;
}
const partOf = (value: number, { low, high }: { low: number; high: number }): number => value < low ? 0 : high <= low || value < high ? 1 : 2;

/** Something else than a column that may be behind it: `of` says each case's place in `words`, below 0 for none. */
export interface AlsoAsked { words: readonly string[]; of: Int32Array; }
/**
 * Round QU: what most cases of side 1 have and far fewer of side 0 do, further apart than chance among all that is looked at: a value of a column, an
 * amount, a period, or one of `also`. Cases of neither side (NaN) are not asked. `name`: the value alone; `has`: the value or amount.
 */
export function* sharedAmongSlices({ ids, columns, amounts }: Pick<FlatCases, "ids" | "columns" | "amounts">, sides: Float64Array, periods: CasePeriods | null, also: AlsoAsked | null = null): Slices<SlowShared & { name: string; has: Held | null } | null> {
  const size = ids.length;
  const said: { words: string; name: string; has: Held | null; held: [others: number, own: number]; of: [others: number, own: number] }[] = [];
  /** Counts the cases on both sides by what they have: a place among `many`, or below 0 for nothing. */
  function* count(many: number, placeOf: (index: number) => number, wordsOf: (place: number) => string | null, nameOf = wordsOf, hasOf: (place: number) => Held | null = () => null): Slices<void> {
    const held = [new Float64Array(many), new Float64Array(many)], of: [number, number] = [0, 0];
    yield* inChunks(size, (start, stop) => { for (let index = start; index < stop; index++) { const side = sides[index], place = placeOf(index); if (Number.isNaN(side) || !(place >= 0)) continue; held[side][place]++; of[side]++; } });
    for (let place = 0; place < many; place++) { const words = wordsOf(place); if (words !== null) said.push({ words, name: nameOf(place) ?? "", has: hasOf(place), held: [held[0][place], held[1][place]], of }); }
  }
  if (also) yield* count(also.words.length, (index) => also.of[index], (place) => also.words[place]);
  for (const { label, values, of, tells, late } of kindColumns(columns, [])) if (tells && !late) yield* count(values.length, (index) => of[index] === NO_VALUE ? -1 : of[index], (place) => saysNothing(values[place]) ? null : `${label} “${values[place]}”`, (place) => values[place], (place) => ({ label, value: values[place] }));
  if (periods) yield* count(periods.periods.length, (index) => periods.of[index], (place) => periods.periods[place].name.words.replace(/^cases /, ""));
  for (const { label, last, added, running: soFar, against } of amounts?.columns ?? []) {
    if (added || soFar || against || saysOutcome(label)) continue;
    const jump = yield* jumpOfSlices(last, (index) => sides[index]);
    if (!jump) continue;
    const low = Math.min(jump.at, jump.until ?? jump.at), high = Math.max(jump.at, jump.until ?? jump.at), ranged = high > low;
    let whole = true, min = Infinity, max = -Infinity;
    yield* inChunks(size, (start, stop) => { for (let index = start; index < stop; index++) { const value = last[index]; if (Number.isNaN(value) || Number.isNaN(sides[index])) continue; whole &&= Number.isInteger(value); if (value < min) min = value; if (value > max) max = value; } });
    yield* count(3, (index) => Number.isNaN(last[index]) ? -1 : partOf(last[index], { low, high }), (place) => place === 2 || ranged && place === 0 ? null : `${label} ${bandWords(bandLabel(ranged ? { min: low, max: high, from: low, below: high } : place ? { min: low, max, from: low } : { min, max: low, below: low }, whole, !place, !ranged && place === 1))}`, undefined, (part) => ({ label, low, high, part }));
  }
  yield;
  const errors = errorsAmong(said.length);
  let best: (typeof said)[number] | null = null, clearest = 0;
  for (const one of said) {
    const { held: [others, own], of: [ofOthers, ofOwn] } = one, share = own / ofOwn, otherwise = others / ofOthers, all = (own + others) / (ofOwn + ofOthers);
    if (!(share >= SHARED_PART && share >= SHARED_TIMES * otherwise) || !sharesApart(own, ofOwn, others, ofOthers, errors)) continue;
    const clear = (share - otherwise) / Math.sqrt(all * (1 - all) * (1 / ofOwn + 1 / ofOthers));
    if (clear > clearest) { best = one; clearest = clear; }
  }
  if (!best) return null;
  const { words, name, has, held: [others, own], of: [ofOthers, ofOwn] } = best;
  return { words, name, has, share: own / ofOwn, otherwise: others / ofOthers };
}

/** Round QR: two groups of cases by what makes their slow ones slow: consignee Nordmart's by the empties they return late, the others' by the crossing. */
export interface SlowBeside {
  /** Cases that took longer than this (seconds) are the slowest tenth of all those compared, or (`far`) the few far above the others. */ limit: number; far: boolean;
  /** So many of the cases of each that are over are among them. */ slow: Pair<number>; over: Pair<number>;
  rows: { /** "The wait for “Empty returned”". */ words: string; cases: Pair<number>; notable: boolean }[];
}
/** Each group needs so many slow cases for their reasons to be held against each other. */
const SLOW_BESIDE = 12;
/** Null where hardly any case of one of them is slow, or the slow ones say no reason. `given`: a step all cases of one go through. */
export function* slowBesideSlices(cases: Pick<LogCases, "table" | "running">, sides: CaseSides, measure: SpanMeasure, given: number | null): Slices<SlowBeside | null> {
  const { table, running } = cases, compared = running.map((state, index) => sides[index] ? state : RUNNING), { seconds } = yield* caseSpanSlices(table, measure);
  const found = yield* slowCasesOf({ table, running: compared }, seconds, measure);
  if (!found) return null;
  const over: [number, number] = [0, 0], slow: [number, number] = [0, 0];
  for (let index = 0; index < sides.length; index++) if (sides[index] && running[index] !== RUNNING && !Number.isNaN(seconds[index])) over[sides[index] - 1]++;
  for (const index of found.slow) slow[sides[index] - 1]++;
  if (Math.min(...slow) < SLOW_BESIDE) return null;
  const reasons = found.reasons.filter((reason) => !(reason.kind === "through" && reason.step === given)), errors = errorsAmong(reasons.length);
  const rows = reasons.map((reason) => { const own: [number, number] = [0, 0]; for (const index of reason.cases) own[sides[index] - 1]++; return { words: deedWords(reason, table.names), cases: own, last: reason.kind === "rest" || reason.kind === "steps", notable: reason.kind !== "rest" && sharesApart(own[0], slow[0], own[1], slow[1], errors) }; });
  const gap = ({ cases: [a, b] }: (typeof rows)[number]) => Math.abs(a / slow[0] - b / slow[1]);
  return rows.length ? { limit: found.limit, far: found.far, slow, over, rows: rows.sort((a, b) => Number(a.last) - Number(b.last) || gap(b) - gap(a)).map(({ words, cases, notable }) => ({ words, cases, notable })) } : null;
}
/** What stands over the rows. */
export function slowBesideIntro({ limit, far, slow, over }: SlowBeside, names: Pair<{ words: string }>, duration: (seconds: number) => string): string {
  const side = (at: 0 | 1) => `${count(slow[at])} ${names[at].words.startsWith("the ") ? "of " : ""}${names[at].words} (${shareText(slow[at], over[at])}${at ? "" : " of them"})`;
  return `${far ? "The few cases that took far longer than the others" : "The tenth of the cases that took longest"}, over ${duration(limit)}: ${side(0)} and ${side(1)}. The shares are of these, the widest difference first.`;
}

/** What made these cases slow, in words: "Going through “Reopened”". */
function deedWords(reason: SlowReason, names: readonly string[]): string {
  switch (reason.kind) {
    case "wait": return reason.work ? `“${names[reason.step]}” itself took long` : `The wait for “${names[reason.step]}”`;
    case "through": return `Going through “${names[reason.step]}”`;
    case "again": return `Doing “${names[reason.step]}” again`;
    case "steps": return "More steps than most cases";
    default: return "A little longer at many steps, or one long wait elsewhere";
  }
}
/** The same with how many cases do so at all: ", as 8% of all cases do". */
export const reasonWords = (reason: SlowReason, names: readonly string[]): string => deedWords(reason, names) + (reason.kind === "through" || reason.kind === "again" ? `, as ${shareText(reason.share, 1)} of all cases do` : "");
/** Round QT: how many slow cases have a reason, with those counted under another; null where that says nothing new. */
export const inAll = ({ cases, also }: SlowReason): number | null => also ? cases.length + also.length : null;
/** "“Cover confirmed” or “Damage assessed”". */
export const afterWords = ({ after }: { after: readonly number[] }, names: readonly string[]): string => after.map((step) => `“${names[step]}”`).join(" or ");
export const slowIntro = ({ slow, limit, median, far, over }: SlowCases, duration: (seconds: number) => string): string =>
  far ? `Most cases take about as long, but ${count(slow.length)} (${shareText(slow.length, over)}) took far longer than the others: over ${duration(limit)}, while half of all are over within ${duration(median)}.` : `The slowest tenth (${count(slow.length)} cases) took longer than ${duration(limit)}, while half of all are over within ${duration(median)}.`;
/** What made at least half of them slow, for a line that ends on it; "" where no one reason did. `told`: the step whose wait the line has named. */
export function mostSlowWords({ reasons, slow, limit, far }: SlowCases, names: readonly string[], duration: (seconds: number) => string, told: string): string {
  // Those have a line of their own (farSlowSentence).
  if (far) return "";
  const [first] = [...reasons].sort((a, b) => b.cases.length - a.cases.length);
  if (first.kind === "steps" || first.kind === "rest" || first.cases.length < HALF * slow.length) return "";
  const share = shareOrAll(first.kind === "wait" ? first.cases.length : inAll(first) ?? first.cases.length, slow.length, first.kind !== "wait" || names[first.step] !== told), name = `“${names[first.step]}”`, those = `of the slowest cases, which took longer than ${duration(limit)},`;
  if (first.kind === "wait" && first.work) return ` ${shareOrAll(first.cases.length, slow.length, true)} ${those} lost most of that time at ${name} itself, which typically took ${duration(first.here)} there instead of ${duration(first.usual)}.`;
  if (first.kind === "wait") return names[first.step] === told ? ` In ${share} ${those} it is typically ${duration(first.here)}.` : ` ${share} ${those} lost most of that time waiting for ${name}, typically ${duration(first.here)} there.`;
  return ` ${share} ${those} ${first.kind === "through" ? `go through ${name}` : `do ${name} more than once`}, ${shareText(first.share, 1)} of all.`;
}
/** Round QS: a few cases took far longer though all others are alike, for a line of its own; what made at least half of them slow, or the two reasons most have. */
export function farSlowSentence({ reasons, slow, over, limit, median }: SlowCases, shared: readonly (SlowShared | null)[] | null | undefined, names: readonly string[], duration: (seconds: number) => string): ComparisonText[] {
  const told = reasons.map((reason, place) => ({ reason, place })).filter(({ reason: { kind } }) => kind !== "steps" && kind !== "rest").sort((a, b) => b.reason.cases.length - a.reason.cases.length);
  const does = (reason: SlowReason) => reason.kind === "wait" ? reason.work ? `took long at “${names[reason.step]}” itself` : `waited for “${names[reason.step]}”` : reason.kind === "through" ? `went through “${names[reason.step]}”` : reason.kind === "again" ? `did “${names[reason.step]}” more than once` : "";
  const share = (reason: SlowReason) => { const cases = inAll(reason) ?? reason.cases.length; return cases === slow.length ? "All" : shareText(cases, slow.length); }, [first, second] = told, most = first.reason.cases.length >= HALF * slow.length, common = most ? shared?.[first.place] : null;
  return [{ b: `${count(slow.length)} ${slow.length === 1 ? "case" : "cases"}` }, ` (${shareText(slow.length, over)}) took far longer than the others: over ${duration(limit)}, while half of all are over within ${duration(median)}. ${share(first.reason)} of them ${does(first.reason)}`
    + (common ? ` (${common.words}: ${shareText(common.share, 1)}, otherwise ${shareText(common.otherwise, 1)}).` : !most && second ? `, ${share(second.reason)} ${does(second.reason)}.` : ".")];
}
/** "waited for Autohaus Kern: 62%, otherwise 20%", "region “Coast”: 82%, otherwise 20%". */
export function slowSharedWords(reason: SlowReason, shared: SlowShared | null | undefined): string[] {
  const line = (words: string, { share, otherwise }: { share: number; otherwise: number }) => `${words}: ${shareText(share, 1)}, otherwise ${shareText(otherwise, 1)}`;
  return [...reason.kind === "wait" && reason.who ? [line(reason.work ? `by ${reason.who.name}` : `waited for ${reason.who.name}`, reason.who)] : [], ...shared ? [line(shared.words, shared)] : []];
}

const hours = (seconds: number) => Number.isNaN(seconds) ? null : seconds / 3600;
/** The slowest cases as a sheet, a row each: how long they took, what made them slow, and the wait furthest above the usual one. */
export function slowCaseTable(found: SlowCases, table: FlatCases, seconds: Float64Array, working: boolean): SheetTable {
  const unit = working ? "working hours" : "hours", { names, ids, offsets, people } = table, why = new Map(found.reasons.flatMap((reason) => { const words = reason.kind === "rest" ? "A little longer at many steps" : deedWords(reason, names); return reason.cases.map((index) => [index, words] as const); }));
  const also = new Map<number, string[]>();
  for (const reason of found.reasons) for (const index of reason.also ?? []) { const own = also.get(index), words = deedWords(reason, names); if (own) own.push(words); else also.set(index, [words]); }
  // A wait too few of them share to be a reason of the table is still what made this one case slow.
  const waited = (own: SlowStretch | null, index: number) => own && own.seconds - own.usual >= MOST * (seconds[index] - found.median) ? own.work !== undefined && own.work >= HALF * own.seconds ? `“${names[own.step]}” itself took long` : `The wait for “${names[own.step]}”` : undefined;
  return {
    name: "Slowest cases", about: "The slowest of the cases that are over (a tenth of them at most), what made each slow, and its longest wait beyond the usual time",
    columns: [{ header: "Case" }, { header: `Duration (${unit})`, kind: "hours" }, { header: "Events", kind: "count" }, { header: "What made it slow" }, ...also.size ? [{ header: "Also" }] : [], { header: "Longest wait: after" }, { header: "Until" }, { header: `It took (${unit})`, kind: "hours" }, { header: `Usually (${unit})`, kind: "hours" }, { header: "Waited for" }],
    rows: found.slow.map((index, place) => {
      const own = found.stretches[place];
      return [ids[index], hours(seconds[index]), offsets[index + 1] - offsets[index], waited(own, index) ?? why.get(index), ...also.size ? [also.get(index)?.join("; ") ?? null] : [], ...own ? [names[own.after], names[own.step], hours(own.seconds), hours(own.usual), own.who < 0 ? null : people!.spelled?.[own.who] ?? people!.names[own.who]] : [null, null, null, null, null]];
    }),
    size: found.slow.length,
  };
}
