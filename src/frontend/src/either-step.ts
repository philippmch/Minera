// Round SX: what a step turned out to be, by who did it, where and when.
//
// A technician comes, and it is written down as "Line installed" or as "Visit failed"; a driver rings, and it is "Delivered" or "Nobody at home". Who came, in which
// slot and at what hour stands on that step itself and on none before it. What comes of a step was asked of whoever did the step before, and of two values of the whole
// case: that one contractor's people do not come in the afternoon (17% of the visits, 3% of all others) was told as "1% of the cases with Contractor “Arges” do “Visit failed” more than once", and that one carrier's
// drivers meet nobody after three was a few more "Nobody at home" after all it sent out. So where the same ones do one of two steps next, the two are
// looked at as one step here that ends one way or the other: in a log of its own, in which each case comes to that step, and then to the rarer of the two if it was that.
import type { FlatCases } from "./flat-cases";
import { cellIn, stepsIn } from "./lean-cases";
import { numberList } from "./number-list";
import { inChunks, type Slices } from "./slices";
import { ascending } from "./sorted";
import type { Trace } from "./types";

/** After `from` it is `usual` or, more rarely, `rarer`. */
export interface EitherStep { from: number; usual: number; rarer: number; }
/** Its own log: each case first starts (0), comes to the step that is either of them (1) and then to the rarer one (2) if it is that. A case that comes to neither is empty. */
export interface EitherLog { traces: Trace[]; table: FlatCases; }

/** Times a step is the rarer one, at least, and the part of what follows; the part the usual one must be of it; and how many such steps are looked at. */
const FEWEST = 60, RARE = 0.01, USUALLY = 0.4, MOST = 3, MOST_STEPS = 100;
/** The part of each of the two that must be done by people who do the other one as well. */
const SAME_HANDS = 0.8;
/** Cases without anybody named: the part of both that must have a value in the same column, which the step before lacks. */
const FILLED = 0.9, MISSING = 0.5;
/** Round SY: the part of the usual one that the rarer one comes right after: both are done then, and a case with the rarer one alone skips the other. */
const BOTH = 0.5;

/**
 * The steps that are one of two, those that most often are the rarer one first. `columns`: those that change within the cases. Round TC: `ofOneKind`: the steps of one kind of case (steps-of-a-kind.ts): which
 * of two comes next is then said by the kind. "After “Technician on site” it is “Fault found” instead of “Inspection done” in 33% of the cases between 22:00 and 8:00" was of breakdowns, beside planned visits.
 */
export function* eitherSteps(traces: readonly Trace[], table: Pick<FlatCases, "names" | "offsets" | "steps" | "ends" | "people">, columns: readonly string[], ofOneKind: { has(step: number): boolean } = new Set()): Slices<EitherStep[]> {
  const { names, offsets, steps, people } = table;
  const width = names.length, next = new Int32Array(width * width);
  if (width < 4 || width > MOST_STEPS) return [];
  yield* inChunks(offsets.length - 1, (low, high) => { for (let index = low; index < high; index++) for (let at = offsets[index] + 1; at < offsets[index + 1]; at++) next[steps[at - 1] * width + steps[at]]++; });
  const asked: (EitherStep & { times: number })[] = [];
  // Round SY: garages need no fire officer, and the letters to the neighbours go out at once: "it is “Neighbours notified” instead of “Fire safety asked” in 20% of the cases with Listed building “No” between 9:00 and 19:00".
  const done = new Int32Array(width);
  for (const step of steps) done[step]++;
  for (let from = 0; from < width; from++) {
    const after = next.subarray(from * width, (from + 1) * width), all = after.reduce((sum, count) => sum + count, 0), usual = after.indexOf(Math.max(...after));
    if (usual === from || after[usual] < USUALLY * all) continue;
    after.forEach((times, rarer) => { if (rarer !== usual && rarer !== from && !ofOneKind.has(usual) && !ofOneKind.has(rarer) && times >= Math.max(FEWEST, RARE * all) && next[usual * width + rarer] < BOTH * done[usual]) asked.push({ from, usual, rarer, times }); });
  }
  const found: EitherStep[] = [];
  for (const { from, usual, rarer } of asked.sort((a, b) => b.times - a.times)) {
    if (found.length === MOST) break;
    if (found.some((other) => other.usual === usual && other.rarer === rarer || other.usual === rarer && other.rarer === usual)) continue;
    if (!(yield* asSoonAfter(table, { from, usual, rarer }))) continue;
    if (people ? yield* bySameHands({ offsets, steps }, people, { from, usual, rarer }) : yield* withSameColumn(traces, { offsets, steps }, { from, usual, rarer }, columns)) found.push({ from, usual, rarer });
  }
  return found;
}

/**
 * Whether the two come about as long after the step before: half of each at least as late, and as soon, as nine in ten of the other. After “Nobody at home” a parcel is left at the shop within hours or goes out
 * again the next morning: "“Left at parcel shop” instead of “Out for delivery” in 52% of the cases between 8:00 and 20:00" is when each of them is done, not what one visit comes to.
 */
function* asSoonAfter({ offsets, steps, ends }: Pick<FlatCases, "offsets" | "steps" | "ends">, { from, usual, rarer }: EitherStep): Slices<boolean> {
  const waits = [numberList(), numberList()];
  yield* inChunks(offsets.length - 1, (low, high) => { for (let index = low; index < high; index++) for (let at = offsets[index] + 1; at < offsets[index + 1]; at++) if (steps[at - 1] === from && (steps[at] === usual || steps[at] === rarer) && !Number.isNaN(ends[at] - ends[at - 1])) waits[Number(steps[at] === rarer)].push(ends[at] - ends[at - 1]); });
  const [one, other] = waits.map((own) => ascending(own.all())), part = (times: Float64Array, share: number) => times[Math.floor(share * (times.length - 1))];
  return one.length > 0 && other.length > 0 && ([[one, other], [other, one]] as const).every(([own, rest]) => part(own, 0.5) >= part(rest, 0.1) && part(own, 0.5) <= part(rest, 0.9));
}

/** Whether (nearly) everybody who does one of the two does the other as well. */
function* bySameHands({ offsets, steps }: Pick<FlatCases, "offsets" | "steps">, { names, of }: NonNullable<FlatCases["people"]>, { from, usual, rarer }: EitherStep): Slices<boolean> {
  const does = [new Int32Array(names.length), new Int32Array(names.length)], all = [0, 0];
  yield* inChunks(offsets.length - 1, (low, high) => { for (let index = low; index < high; index++) for (let at = offsets[index] + 1; at < offsets[index + 1]; at++) {
    if (steps[at - 1] !== from || steps[at] !== usual && steps[at] !== rarer) continue;
    const side = Number(steps[at] === rarer);
    all[side]++;
    if (of[at] >= 0) does[side][of[at]]++;
  } });
  // Somebody who did the usual one often enough to have done the rarer one by chance, and does not, has another job.
  return [0, 1].every((side) => does[side].reduce((sum, times, one) => does[1 - side][one] ? sum + times : sum, 0) >= SAME_HANDS * all[side]) && does[1].filter(Boolean).length > 1;
}

/** Where in a case's events the step at `at` of the table stands: as many steps in, but where a step's start and end are two events. */
function eventOf(trace: Trace, { offsets, steps }: Pick<FlatCases, "offsets" | "steps">, index: number, at: number): number {
  const acts = stepsIn(trace);
  return acts.length === offsets[index + 1] - offsets[index] ? at - offsets[index] : Array.prototype.indexOf.call(acts, steps[at]);
}

/** Whether both of them have a value in a column that the step before has not. */
function* withSameColumn(traces: readonly Trace[], { offsets, steps }: Pick<FlatCases, "offsets" | "steps">, { from, usual, rarer }: EitherStep, columns: readonly string[]): Slices<boolean> {
  const times = [0, 0, 0], filled = columns.map(() => [0, 0, 0]);
  yield* inChunks(offsets.length - 1, (low, high) => { for (let index = low; index < high; index++) {
    if (times[1] + times[2] > SAMPLED) return;
    for (let at = offsets[index] + 1; at < offsets[index + 1]; at++) {
      if (steps[at - 1] !== from || steps[at] !== usual && steps[at] !== rarer) continue;
      const side = steps[at] === rarer ? 2 : 1, before = eventOf(traces[index], { offsets, steps }, index, at - 1), place = eventOf(traces[index], { offsets, steps }, index, at);
      times[0]++; times[side]++;
      columns.forEach((key, one) => { if (cellIn(traces[index], before, key)) filled[one][0]++; if (cellIn(traces[index], place, key)) filled[one][side]++; });
    }
  } });
  return filled.some((own) => own[0] < MISSING * times[0] && own[1] >= FILLED * times[1] && own[2] >= FILLED * times[2]);
}
const SAMPLED = 20_000;

/** The log of one such step: the first time each case comes to it. `columns`: those whose values are wanted there. */
export function* eitherLog(traces: readonly Trace[], table: FlatCases, { from, usual, rarer }: EitherStep, columns: readonly string[]): Slices<EitherLog> {
  const { names, offsets, steps, ends, starts, people } = table, size = offsets.length - 1, at = new Int32Array(size).fill(-1), start = new Int32Array(size + 1), own: Trace[] = new Array<Trace>(size);
  let events = 0;
  yield* inChunks(size, (low, high) => { for (let index = low; index < high; index++) {
    for (let place = offsets[index] + 1; place < offsets[index + 1]; place++) if (steps[place - 1] === from && (steps[place] === usual || steps[place] === rarer)) { at[index] = place; break; }
    start[index + 1] = events += at[index] < 0 ? 0 : steps[at[index]] === rarer ? 3 : 2;
  } });
  const did = new Int32Array(events), until = new Float64Array(events), who = new Int32Array(events).fill(-1);
  yield* inChunks(size, (low, high) => { for (let index = low; index < high; index++) {
    const trace = traces[index], { case_id, attributes } = trace, place = at[index], first = start[index], none = { activity: 0, timestamp: "", attributes: {} };
    if (place < 0) { own[index] = { case_id, attributes, events: [] }; continue; }
    const cells: Record<string, string | null> = {};
    const event = eventOf(trace, table, index, place);
    for (const key of columns) { const value = cellIn(trace, event, key); if (value) cells[key] = value; }
    own[index] = { case_id, attributes, events: [none, { activity: 1, timestamp: "", attributes: cells }, ...(steps[place] === rarer ? [{ ...none, activity: 2 }] : [])] };
    until[first] = starts && starts[offsets[index]] <= ends[offsets[index]] ? starts[offsets[index]] : ends[offsets[index]];
    did[first + 1] = 1; until[first + 1] = ends[place];
    if (people) who[first + 1] = people.of[place];
    if (steps[place] === rarer) { did[first + 2] = 2; until[first + 2] = ends[place]; }
  } });
  return { traces: own, table: { names: ["", names[usual], names[rarer]], ids: table.ids, offsets: start, steps: did, ends: until, starts: null, ...(people ? { people: { ...people, of: who } } : {}) } };
}

