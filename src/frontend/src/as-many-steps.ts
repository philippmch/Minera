// Round QD: cases some step of which has a value, beside the others.
//
// A machine, a clerk or a room stands with each step, so a case of twelve steps comes to more of them than one of four: "cases with Machine
// “M08” typically take 7.8 days, the other cases 6.9 days", "37% of them do “Work started” more than once, 25%", and the same of every other
// machine, in a log where the machine had nothing to do with anything. So it is asked how likely each case was to come to the value, by the
// steps it goes through, and the two groups are set beside each other a second time with their cases alike in that: of the ones with the value
// those that were likely to come to it count less, of the others those that were unlikely to. What is not there then is not told as a finding.

import type { CaseGroup } from "./case-groups";
import type { CaseSides, ComparedFar, Comparison, Pair } from "./compare";
import { stepsIn } from "./lean-cases";
import { inChunks, type Slices } from "./slices";
import type { Trace } from "./types";

/** The part of a difference that must be there still. */
const STILL_THERE = 0.4, NEARLY_ALL = 0.8, ERRORS = 3;
/** Where this share of both sides counts in full they are alike as they are. */
const ALIKE = 0.98;
const SPREAD = (Math.sqrt(5) - 1) / 2;

/** The sides with the cases alike in how likely they were to come to the value; null where they are, or where the groups are not told apart by one of single steps. `names`: how many steps the log has. */
export function* alikeSidesSlices(traces: readonly Trace[], names: number, sides: CaseSides, a: CaseGroup, b: CaseGroup | null): Slices<CaseSides | null> {
  const one = a.inEvent, two = b?.inEvent;
  if (!one || b && !two) return null;
  const size = traces.length, all = new Float64Array(names), own = [new Float64Array(names), new Float64Array(names)], pairs = [0, 0], again = [0, 0], wouldBe = [0, 0];
  const holds = [one, ...(two ? [two] : [])];
  yield* inChunks(size, (from, to) => { for (let index = from; index < to; index++) {
    const steps = stepsIn(traces[index]);
    for (let at = 0; at < steps.length; at++) { all[steps[at]]++; holds.forEach((has, side) => { if (has(index, at)) own[side][steps[at]]++; }); }
  } });
  const share = own.map((counts) => counts.map((count, step) => all[step] ? count / all[step] : 0));
  // Who does one step of a case often does the next one as well.
  yield* inChunks(size, (from, to) => { for (let index = from; index < to; index++) {
    const steps = stepsIn(traces[index]);
    holds.forEach((has, side) => { let before = false; for (let at = 0; at < steps.length; at++) { const has1 = has(index, at); if (before && share[side][steps[at]] > 0) { pairs[side]++; again[side] += Number(has1); wouldBe[side] += share[side][steps[at]]; } before = has1; } });
  } });
  const anew = holds.map((_, side) => pairs[side] - wouldBe[side] > 0 ? 1 - Math.min(1, Math.max(0, (again[side] - wouldBe[side]) / (pairs[side] - wouldBe[side]))) : 1);
  const weights = new Float64Array(size), most = [0, 0];
  yield* inChunks(size, (from, to) => { for (let index = from; index < to; index++) {
    if (!sides[index]) continue;
    const steps = stepsIn(traces[index]);
    let without = 1, neither = 1, first = true;
    for (let at = 0; at < steps.length; at++) {
      const mine = share[0][steps[at]], other = two ? share[1][steps[at]] : 0;
      if (!mine && !other) continue;
      without *= 1 - mine * (first ? 1 : anew[0]);
      neither *= Math.max(0, 1 - mine * (first ? 1 : anew[0]) - other * (first ? 1 : anew[1]));
      first = false;
    }
    const withOne = 1 - without, rest = two ? without - neither : without, weight = withOne + rest > 0 ? (sides[index] === 1 ? rest : withOne) / (withOne + rest) : 0;
    weights[index] = weight;
    if (weight > most[sides[index] - 1]) most[sides[index] - 1] = weight;
  } });
  const alike = new Uint8Array(size), turn = [0, 0], kept = [0, 0], cases = [0, 0];
  for (let index = 0; index < size; index++) {
    const side = sides[index] - 1;
    if (side < 0) continue;
    cases[side]++;
    if (weights[index] > 0 && turn[side]++ * SPREAD % 1 < weights[index] / most[side]) { alike[index] = side + 1; kept[side]++; }
  }
  return kept.every((count, side) => count >= ALIKE * cases[side]) ? null : alike;
}

/** Whether enough of a difference is left: enough of it where that is beyond chance by itself (`apart`), else nearly all. */
export const still = (told: number, left: number, apart: boolean): boolean => Math.sign(told) === Math.sign(left) && Math.abs(left) >= (apart ? STILL_THERE : NEARLY_ALL) * Math.abs(told);
/** The same of two shares, which are beyond chance from ERRORS standard errors on. */
function shareStill(cases: Pair<number>, of: Pair<number>, leftCases: Pair<number>, leftOf: Pair<number>): boolean {
  const [a, b] = leftOf, all = (leftCases[0] + leftCases[1]) / Math.max(1, a + b), left = between(leftCases, leftOf);
  return a > 0 && b > 0 && still(between(cases, of), left, Math.abs(left) >= ERRORS * Math.sqrt(all * (1 - all) * (1 / a + 1 / b)));
}
const between = (cases: Pair<number>, of: Pair<number>): number => cases[0] / Math.max(1, of[0]) - cases[1] / Math.max(1, of[1]);

/** `compared` with what is no longer there among cases alike (`beside`, null where too few are) told as no finding. */
export function stillThere(compared: Comparison, beside: Comparison | null): Comparison {
  const sizes = ({ groups: [a, b] }: Comparison): Pair<number> => [a.cases, b.cases], all = sizes(compared), left: Pair<number> = beside ? sizes(beside) : [0, 0];
  const steps = new Map(beside?.steps.map((step) => [step.step, step])), times = new Map(beside?.times.map((time) => [`${time.from} ${time.to}`, time])), next = new Map(beside?.next.map((way) => [`${way.from} ${way.to}`, way]));
  const kinds = new Map(beside?.kinds.map((kind) => [`${kind.id}\0${kind.value}`, kind])), hands = new Map(beside?.hands.map((hand) => [`${hand.step} ${hand.who}`, hand])), numbers = new Map(beside?.numbers?.map((number) => [number.id, number])), ends = new Map(beside?.ends.steps.map((step) => [step.step, step]));
  const [a, b] = compared.groups, [c, d] = beside?.groups ?? compared.groups;
  const typicalHolds = beside !== null && still(a.median - b.median, c.median - d.median, beside.durationsApart), averageHolds = beside !== null && still(a.mean - b.mean, c.mean - d.mean, beside.meansApart);
  const heldFar = (far: ComparedFar): ComparedFar => {
    const other = beside?.far, end = far.steps.length - 1;
    if (!other) return { ...far, ...(far.apart.came[end] ? { asManySteps: true as const } : {}), durationsApart: false, apart: { came: far.apart.came.map(() => false), left: far.apart.left.map(() => false) } };
    const [one, two] = far.groups, [three, four] = other.groups, alike = far.steps.length === other.steps.length && far.steps.every((step, place) => step === other.steps[place]);
    const gone = far.apart.came[end] && !(alike && shareStill([one.came[end], two.came[end]], [one.of[end], two.of[end]], [three.came[end], four.came[end]], [three.of[end], four.of[end]]));
    return { ...far, ...(gone ? { asManySteps: true as const } : {}), durationsApart: far.durationsApart && still(far.typical[0] - far.typical[1], other.typical[0] - other.typical[1], other.durationsApart), apart: {
      came: far.apart.came.map((own, at) => own && alike && shareStill([one.came[at], two.came[at]], [one.of[at], two.of[at]], [three.came[at], four.came[at]], [three.of[at], four.of[at]])),
      left: far.apart.left.map((own, at) => own && alike && shareStill([one.left[at], two.left[at]], [one.past[at], two.past[at]], [three.left[at], four.left[at]], [three.past[at], four.past[at]])),
    } };
  };
  const behind = compared.ends.behind !== undefined && ends.has(compared.ends.behind) ? compared.ends.behind : undefined;
  const result: Comparison = { ...compared, alikeSteps: true,
    durationsApart: compared.durationsApart && typicalHolds, meansApart: compared.meansApart && averageHolds,
    steps: compared.steps.map((step) => { const other = steps.get(step.step); return { ...step, notable: step.notable && other !== undefined && shareStill(step.cases, all, other.cases, left), notableAgain: step.notableAgain && other !== undefined && shareStill(step.again, all, other.again, left) }; }),
    times: compared.times.map((time) => { const other = times.get(`${time.from} ${time.to}`); return { ...time, notable: time.notable && other !== undefined && still(time.perCase[0] - time.perCase[1], other.perCase[0] - other.perCase[1], other.notable) }; }),
    next: compared.next.map((way) => { const other = next.get(`${way.from} ${way.to}`); return { ...way, notable: way.notable && other !== undefined && shareStill(way.cases, way.of, other.cases, other.of) }; }),
    kinds: compared.kinds.map((kind) => { const other = kinds.get(`${kind.id}\0${kind.value}`); return { ...kind, notable: kind.notable && other !== undefined && shareStill(kind.cases, kind.of, other.cases, other.of) }; }),
    hands: compared.hands.map((hand) => { const other = hands.get(`${hand.step} ${hand.who}`); return { ...hand, notable: hand.notable && other !== undefined && shareStill(hand.cases, hand.of, other.cases, other.of) }; }),
    ...(compared.numbers ? { numbers: compared.numbers.map((number) => { const other = numbers.get(number.id); return { ...number, notable: number.notable && other !== undefined && still(number.figures[0] - number.figures[1], other.figures[0] - other.figures[1], other.notable) }; }) } : {}),
    ends: { ...compared.ends, behind, steps: compared.ends.steps.map((step) => { const other = ends.get(step.step); return { ...step, notable: step.notable && other !== undefined && shareStill(step.cases, compared.ends.over, other.cases, beside!.ends.over) }; }) },
    rules: compared.rules.map((item, place) => { const other = beside?.rules[place], of = ({ kept }: typeof item): Pair<number> => [kept[0].met + kept[0].missed, kept[1].met + kept[1].missed], missed = ({ kept }: typeof item): Pair<number> => [kept[0].missed, kept[1].missed];
      return { ...item, notable: item.notable && other !== undefined && shareStill(missed(item), of(item), missed(other), of(other)) }; }),
    ...(compared.far ? { far: heldFar(compared.far) } : {}),
    ...(compared.amount ? { amount: { ...compared.amount, apart: compared.amount.apart && Boolean(beside?.amount) && still(compared.amount.groups[0].median - compared.amount.groups[1].median, beside!.amount!.groups[0].median - beside!.amount!.groups[1].median, beside!.amount!.apart) } } : {}),
    ...(compared.phases ? { phases: compared.phases.map((phase, place) => { const other = beside?.phases?.[place]; return { ...phase, notable: phase.notable && other !== undefined && still(phase.perCase[0] - phase.perCase[1], other.perCase[0] - other.perCase[1], other.notable), notableAgain: phase.notableAgain && other !== undefined && shareStill(phase.again, phase.cases, other.again, other.cases) }; }) } : {}),
  };
  return (compared.durationsApart || compared.meansApart) && !result.durationsApart && !result.meansApart && !result.far
    ? { ...result, asManySteps: beside !== null && still(a.median - b.median, c.median - d.median, true) ? "partly" : "wholly" } : result;
}
