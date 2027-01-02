// Round LM-C170: whose cases have to do a step again.
//
// A second visit, a drawing revised, a sample measured twice: that 11% of the cases do a step more than once was said, and of
// what they have in common only where the log writes a step of its own for it ("Repeat ordered"). Of a utility's meter jobs
// 42% of those with a dial meter on the night tariff were visited twice, 5% of the others, and nothing told so. Each step
// that some cases do more than once is held here against the columns, one value and two together, as the steps are that a
// case comes to (outcomes.ts, combined-causes.ts): "again" is a step of its own in a table made for them.
//
// Round LM-C266: a step few cases come to is asked of those that do. One applicant in six gets as far as a second interview, and of these 30% of the
// remote ones have two of them, 7% of the others: among all applicants that is 5% and 1%, and nothing was said of it.
import { requestTest, type AttributeBreakdown } from "./attribute-breakdown";
import { RUNNING as OPEN } from "./case-target";
import { sharesApart } from "./compare";
import type { CombinedCause } from "./combined-causes";
import type { FlatCases } from "./flat-cases";
import { outcomeStandOutSlices } from "./outcomes";
import type { LogCases } from "./over-time";
import { inChunks, type Slices } from "./slices";
import type { Trace } from "./types";

/** Cases that do a step again, at least; the share of all from which on it is how the process goes, not work done over; steps looked at, and what is told. */
const FEWEST = 30, USUAL = 1 / 3, MOST_STEPS = 12, TOLD = 2;
/** Of the cases with one of two things, the share that has both for them to be one. */
const ALIKE = 0.95;
/** What must be left of a difference among the cases that do the step at all. */
const LEFT = 0.5;
/** And by how many standard errors: this is asked beside all that is asked of the steps themselves. */
const SURE = 3.75;

/** Round LM-C266: the part of all cases that come to a step at most for it to be asked of those alone, and how many such steps are. */
const FEW_COME = 0.6, MOST_FEW = 3;

type AgainTable = Pick<FlatCases, "names" | "ids" | "offsets" | "steps" | "ends" | "starts">;

/** The steps some cases do more than once, the first of those the same cases do again, without those another step stands for: "Implement" again where a change was "Rolled back". */
function* stepsAgain({ names, offsets, steps }: LogCases["table"], running: Uint8Array): Slices<number[]> {
  const width = names.length, size = offsets.length - 1, times = new Int32Array(width), seen = new Int32Array(width), again = new Int32Array(width), where = new Float64Array(width);
  let finished = 0;
  const each = function* (visit: (own: number[], done: number[], index: number) => void): Slices<void> {
    seen.fill(0);
    yield* inChunks(size, (from, to) => { for (let index = from; index < to; index++) {
      if (running[index] === OPEN || offsets[index] === offsets[index + 1]) continue;
      const own: number[] = [], done: number[] = [];
      for (let at = offsets[index]; at < offsets[index + 1]; at++) {
        const step = steps[at];
        if (seen[step] !== index + 1) { seen[step] = index + 1; times[step] = 1; done.push(step); } else if (++times[step] === 2) own.push(step);
      }
      visit(own, done, index);
    } });
  };
  yield* each((own, done) => { finished++; for (const step of own) { again[step]++; where[step] += done.indexOf(step); } });
  const asked = names.map((_, step) => step).filter((step) => again[step] >= FEWEST && again[step] <= USUAL * finished).sort((a, b) => again[b] - again[a]).slice(0, MOST_STEPS);
  if (!asked.length) return [];
  const place = new Map(asked.map((step, at) => [step, at])), through = new Int32Array(width), beside = new Int32Array(asked.length * width), both = new Int32Array(asked.length ** 2);
  yield* each((own, done) => {
    for (const step of done) through[step]++;
    const ats = own.flatMap((step) => place.get(step) ?? []);
    for (const at of ats) { for (const step of done) beside[at * width + step]++; for (const other of ats) both[at * asked.length + other]++; }
  });
  const alike = (shared: number, one: number, two: number) => shared >= ALIKE * (one + two - shared);
  const left = asked.filter((step, at) => !names.some((_, other) => other !== step && alike(beside[at * width + other], again[step], through[other])));
  const early = (step: number) => where[step] / again[step];
  return left.filter((step) => !left.some((other) => other !== step && alike(both[place.get(step)! * asked.length + place.get(other)!], again[step], again[other]) && (early(other) < early(step) || early(other) === early(step) && other < step)));
}

/** Each case as what it does again: a first step they all have, then one for each of `asked` it does more than once. */
function* againTable({ names, ids, offsets, steps, ends }: LogCases["table"], asked: readonly number[], /** Round LM-C266: the cases it is asked of; the others do nothing in it. */ those?: Uint8Array): Slices<AgainTable> {
  const size = offsets.length - 1, place = new Int32Array(names.length), start = new Int32Array(size + 1), did: number[] = [], when: number[] = [], times = new Int32Array(asked.length + 1), seen = new Int32Array(asked.length + 1);
  asked.forEach((step, at) => { place[step] = at + 1; });
  yield* inChunks(size, (from, to) => { for (let index = from; index < to; index++) {
    if (those && !those[index]) { start[index + 1] = did.length; continue; }
    if (offsets[index] < offsets[index + 1]) { did.push(0); when.push(ends[offsets[index]]); }
    for (let at = offsets[index]; at < offsets[index + 1]; at++) {
      const own = place[steps[at]];
      if (!own) continue;
      if (seen[own] !== index + 1) { seen[own] = index + 1; times[own] = 1; } else if (++times[own] === 2) { did.push(own); when.push(ends[at]); }
    }
    start[index + 1] = did.length;
  } });
  return { names: ["", ...asked.map((step) => names[step])], ids, offsets: start, steps: Int32Array.from(did), ends: Float64Array.from(when), starts: null };
}

/** Whether these cases do a step again more often (or less) than the others among those that do it at all: not only that more of them come to it. `but` are the cases of what is told of the step already: "night" and "Wednesday" must not be told for the jobs of "dial" and "night" that fall on one. */
function* amongDoers({ offsets, steps }: LogCases["table"], running: Uint8Array, { ids, comes }: CombinedCause, but: readonly CombinedCause[]): Slices<boolean> {
  const size = offsets.length - 1, own = new Uint8Array(size), did = [0, 0], again = [0, 0], step = comes!.step;
  for (const index of ids) own[index] = 1;
  for (const item of but) for (const index of item.ids) own[index] = 2;
  yield* inChunks(size, (from, to) => { for (let index = from; index < to; index++) {
    if (running[index] === OPEN || own[index] === 2) continue;
    let times = 0;
    for (let at = offsets[index]; at < offsets[index + 1]; at++) if (steps[at] === step) times++;
    if (times) did[own[index]]++;
    if (times > 1) again[own[index]]++;
  } });
  const gap = comes!.held / comes!.cases - comes!.othersHeld / comes!.others;
  return did[0] > 0 && did[1] > 0 && (again[1] / did[1] - again[0] / did[0]) * Math.sign(gap) >= LEFT * Math.abs(gap) && sharesApart(again[1], did[1], again[0], did[0], SURE);
}

/**
 * Round TC: whether another step, after which (nearly) all do this one again, is what sets these cases apart: lifts with one controller are called out again after an update, 27% of them, 6% of the others. "40% of them
 * do “Technician on site” more than once, 29% of the others" only says that somebody comes then, as somebody does after a part was ordered: of those nobody called out again it is as many as of the others.
 */
function* byAnotherStep({ names, offsets, steps }: LogCases["table"], running: Uint8Array, { ids, comes }: CombinedCause): Slices<boolean> {
  // For each step those with it and those without, of these cases and of the others: that do the step at all, and that do it again.
  const size = offsets.length - 1, width = names.length, own = new Uint8Array(size), seen = new Int32Array(width), did = [0, 0], again = [0, 0], with_ = [new Int32Array(width), new Int32Array(width)], withAgain = [new Int32Array(width), new Int32Array(width)], step = comes!.step;
  for (const index of ids) own[index] = 1;
  yield* inChunks(size, (from, to) => { for (let index = from; index < to; index++) {
    if (running[index] === OPEN) continue;
    let times = 0;
    for (let at = offsets[index]; at < offsets[index + 1]; at++) if (steps[at] === step) times++;
    if (!times) continue;
    const side = own[index], twice = Number(times > 1);
    did[side]++; again[side] += twice;
    for (let at = offsets[index]; at < offsets[index + 1]; at++) if (seen[steps[at]] !== index + 1) { seen[steps[at]] = index + 1; with_[side][steps[at]]++; withAgain[side][steps[at]] += twice; }
  } });
  const gap = again[1] / did[1] - again[0] / did[0];
  return names.some((_, other) => {
    const all = with_[0][other] + with_[1][other], [rest, others] = [did[1] - with_[1][other], did[0] - with_[0][other]];
    if (other === step || all < FEWEST || withAgain[0][other] + withAgain[1][other] < ALIKE * all || rest < FEWEST || others < FEWEST) return false;
    return ((again[1] - withAgain[1][other]) / rest - (again[0] - withAgain[0][other]) / others) * Math.sign(gap) < LEFT * Math.abs(gap);
  });
}

/** Of all cases that are over, those with the value and the others: outcomes.ts leaves other values that do it as often out of "the others" and names them, "also with “9” (12%)", which is not said here. */
function* sharesAgain({ offsets, steps }: AgainTable, running: Uint8Array, ids: readonly number[], step: number): Slices<{ cases: number; held: number; others: number; othersHeld: number }> {
  const size = offsets.length - 1, own = new Uint8Array(size), all = [0, 0], held = [0, 0];
  for (const index of ids) own[index] = 1;
  yield* inChunks(size, (from, to) => { for (let index = from; index < to; index++) {
    if (running[index] === OPEN || offsets[index] === offsets[index + 1]) continue;
    all[own[index]]++;
    for (let at = offsets[index]; at < offsets[index + 1]; at++) if (steps[at] === step) { held[own[index]]++; break; }
  } });
  return { cases: all[1], held: held[1], others: all[0], othersHeld: held[0] };
}

/** What goes with doing a step again: a value of a column, or two things together (`pairs` finds these in the table made for it). */
export function* againCauseSlices(traces: readonly Trace[], { table, running, later }: Pick<LogCases, "table" | "running" | "later">, breakdowns: readonly AttributeBreakdown[], pairs: (cases: Pick<LogCases, "table" | "running">) => Slices<CombinedCause[]>): Slices<CombinedCause[]> {
  const asked = yield* stepsAgain(table, running);
  if (!asked.length) return [];
  const made = { table: yield* againTable(table, asked), running, later }, named = (item: CombinedCause): CombinedCause => ({ ...item, comes: { ...item.comes!, step: asked[item.comes!.step - 1], twin: undefined, again: true } });
  const two = (yield* pairs(made)).filter(({ comes }) => comes && comes.held * comes.others > comes.othersHeld * comes.cases).map(named);
  // The limits of a column are of the log's own steps.
  const one = (yield* outcomeStandOutSlices(traces, made, breakdowns.map((entry) => entry.limits ? { ...entry, limits: undefined } : entry), TOLD + two.length))
    .filter(({ after, limit }) => !after && !limit);
  const told: CombinedCause[] = [...two];
  for (const { key, level, row, label, step } of one) {
    const words = label.slice(key.length + 1), own = asked[step - 1];
    if (told.length >= TOLD || two.some(({ causes, comes }) => comes!.step === own && causes.some((cause) => cause.kind === "value" && cause.key === key && cause.words === words))) continue;
    const holds = requestTest({ key, level, row }), ids: number[] = [];
    if (!holds) continue;
    yield* inChunks(traces.length, (from, to) => { for (let index = from; index < to; index++) if (holds(traces[index])) ids.push(index); });
    told.push({ causes: [{ kind: "value", key, words }], ids: Int32Array.from(ids), comes: { step: own, again: true, ...yield* sharesAgain(made.table, running, ids, step) } });
  }
  if (told.length < TOLD) for (const item of yield* amongThoseSlices(traces, { table, running, later }, breakdowns, asked.filter((step) => !told.some(({ comes }) => comes!.step === step)))) if (told.length < TOLD) told.push(item);
  const kept: CombinedCause[] = [];
  for (const item of told) if ((yield* amongDoers(table, running, item, kept.filter(({ comes }) => comes!.step === item.comes!.step))) && !(yield* byAnotherStep(table, running, item))) kept.push(item);
  return kept.slice(0, TOLD);
}

/** Round LM-C266: of each step only some cases come to, the value whose cases do it again more often than the others that come to it. */
function* amongThoseSlices(traces: readonly Trace[], { table, running, later }: Pick<LogCases, "table" | "running" | "later">, breakdowns: readonly AttributeBreakdown[], asked: readonly number[]): Slices<CombinedCause[]> {
  const { offsets, steps } = table, size = offsets.length - 1, out: CombinedCause[] = [];
  let looked = 0;
  for (const step of asked) {
    if (looked === MOST_FEW) break;
    const comes = new Uint8Array(size);
    let all = 0, there = 0;
    yield* inChunks(size, (from, to) => { for (let index = from; index < to; index++) {
      if (offsets[index] === offsets[index + 1]) continue;
      for (let at = offsets[index]; at < offsets[index + 1]; at++) if (steps[at] === step) { comes[index] = 1; break; }
      if (running[index] !== OPEN) { all++; there += comes[index]; }
    } });
    if (there > FEW_COME * all) continue;
    looked++;
    const made = yield* againTable(table, [step], comes);
    const [first] = (yield* outcomeStandOutSlices(traces, { table: made, running, later }, breakdowns.map((entry) => entry.limits ? { ...entry, limits: undefined } : entry), TOLD)).filter(({ after, limit, cases, held, others, othersHeld }) => !after && !limit && held * others > othersHeld * cases);
    if (!first) continue;
    const { key, level, row, label } = first, holds = requestTest({ key, level, row }), ids: number[] = [];
    if (!holds) continue;
    yield* inChunks(size, (from, to) => { for (let index = from; index < to; index++) if (comes[index] && holds(traces[index])) ids.push(index); });
    out.push({ causes: [{ kind: "value", key, words: label.slice(key.length + 1) }], ids: Int32Array.from(ids), comes: { step, after: step, again: true, ...yield* sharesAgain(made, running, ids, 1) } });
  }
  return out;
}
