// Round LM-C136: who does the steps in each of two groups of cases.
//
// "What have the slowest claims in common" was answered by their columns, their steps and their waits. That one approver
// has 45% of them on their desk and 13% of the others was to be seen on Resources alone, by whoever thought of looking.
import { errorsAmong } from "./chance";
import { sharesApart, type ComparisonText, type Pair } from "./compare";
import type { FlatCases } from "./flat-cases";
import { inChunks, type Slices } from "./slices";

/** Of the cases of each group in which somebody did the step (`of`), those in which this one did (`cases`). */
export interface HandShare { step: number; who: string; cases: Pair<number>; of: Pair<number>; notable: boolean;
  /** Hardly ever done by them in the second group, where a column parts the two: each region has its own staff, which is no finding. */ own?: boolean; }

/** Cases with somebody at the step a group needs, and cases somebody must have done to be looked at. */
const FEWEST = 5;
/** Told: people at most, steps named for each, and the share of a group's cases with a step from which on it is what all of them do. */
const TOLD = 2, STEPS_NAMED = 3, NEARLY_ALL = 0.95;
/** Of the first group's cases, how many must come to a step for who does it to be worth a sentence. */
const COME = 0.1;
/** Round LM-C201: "Dahl does “Mixing” in 31% of them, in 22% of the others" is what luck and a rota bring, and no reason for anything: from this many points on, or so many times as often. */
const APART = 0.1, TIMES_AS_OFTEN = 1.5;
/** Round LM-C252: from so many times as often done in each case of the one group as of the other, it is asked who does it how many of the times. */
const MORE_ROUNDS = 1.2;
/** The part of the widest difference another step of the same person must have to be named instead. */
const NEARLY = 0.6;

export const gapOf = ({ cases, of }: Pick<HandShare, "cases" | "of">) => cases[0] / of[0] - cases[1] / of[1];

interface Doer { cases: [number, number]; times: [number, number]; last: number; }
/** Who does each step in the cases of side 1 and of side 2, the widest difference first; steps that one alone does are left out. */
export function* whoDidSlices({ ids, offsets, steps, names, people }: FlatCases, sides: Uint8Array, byColumn = false): Slices<HandShare[]> {
  if (!people || people.names.length < 2) return [];
  const width = names.length, of = [new Int32Array(width), new Int32Array(width)], times = [new Int32Array(width), new Int32Array(width)], met = new Int32Array(width).fill(-1), keys = width * people.names.length, doers = new Map<number, Doer>(), listed = keys <= 1_000_000 ? new Array<Doer | undefined>(keys).fill(undefined) : null;
  yield* inChunks(ids.length, (from, to) => { for (let index = from; index < to; index++) {
    const side = sides[index] - 1;
    if (side < 0) continue;
    for (let at = offsets[index]; at < offsets[index + 1]; at++) {
      const step = steps[at], who = people.of[at];
      if (who < 0) continue;
      if (met[step] !== index) { met[step] = index; of[side][step]++; }
      times[side][step]++;
      const key = who * width + step;
      let doer = listed ? listed[key] : doers.get(key);
      if (!doer) { doers.set(key, doer = { cases: [0, 0], times: [0, 0], last: -1 }); if (listed) listed[key] = doer; }
      if (doer.last !== index) { doer.last = index; doer.cases[side]++; }
      doer.times[side]++;
    }
  } });
  const found: (HandShare & { rounds?: Pair<number> })[] = [];
  for (const [key, { cases, times: theirs }] of doers) {
    const step = key % width, both: Pair<number> = [of[0][step], of[1][step]], own = cases[0] + cases[1];
    if (Math.min(...both) < FEWEST || own < FEWEST || own === both[0] + both[1]) continue;
    const who = Math.floor(key / width);
    // Round LM-C252: a ticket handed on three times is in anyone's hands more often than one handed on once: nobody does more of it for that.
    const [here, there] = both.map((count, side) => times[side][step] / count), again = Math.max(here, there) >= MORE_ROUNDS * Math.min(here, there);
    found.push({ step, who: people.spelled?.[who] ?? people.names[who], cases, of: both, notable: false, ...(again ? { rounds: theirs } : {}) });
  }
  const errors = errorsAmong(found.length);
  for (const item of found) { const { step, rounds } = item; delete item.rounds; item.notable = sharesApart(item.cases[0], item.of[0], item.cases[1], item.of[1], errors) && (!rounds || sharesApart(rounds[0], times[0][step], rounds[1], times[1][step], errors)); if (byColumn && item.cases[1] <= 0.01 * item.of[1]) item.own = true; }
  return found.sort((a, b) => Math.abs(gapOf(b)) - Math.abs(gapOf(a)) || a.step - b.step);
}

/** Round LM-C149: the steps somebody does in the very same cases, on one line: a machine that does every step of its rounds had one for each. */
export function handsTogether(hands: readonly HandShare[]): (HandShare & { steps: readonly number[] })[] {
  const lines = new Map<string, HandShare & { steps: number[] }>();
  for (const item of hands) {
    const key = JSON.stringify([item.who, item.cases, item.of, item.notable]), line = lines.get(key);
    if (line) line.steps.push(item.step); else lines.set(key, { ...item, steps: [item.step] });
  }
  return [...lines.values()];
}
/** "Load, Heat, Press and 2 more". */
export const handSteps = (steps: readonly number[], names: readonly string[]): string => steps.length <= STEPS_NAMED + 1 ? steps.map((step) => names[step]).join(", ") : `${steps.slice(0, STEPS_NAMED).map((step) => names[step]).join(", ")} and ${steps.length - STEPS_NAMED} more`;

/**
 * "R. Quist does “Claim approved” and “Claim closed” in 45% of them, in 13% of the other cases." Those who do more of the
 * first group's: who does less of it follows. `waited`: the steps the first group waits longer for, the longest first: of all
 * a person does in these cases that one is named. `bySide` (round QY): cases may have been picked by who works on them, which the late ones of a target are not. `said`: the numbers of cases told already, by a column that names a team, say.
 */
export const whoDidLines = (...asked: Parameters<typeof whoDidParts>): ComparisonText[][] => whoDidParts(...asked).map(({ text }) => text);
/** Round QZ: the same, each with whose line it is: so many of the first group's cases have their `step`, the first it names, done by them. */
export function whoDidParts(hands: readonly HandShare[], cases: Pair<number>, names: readonly string[], others: string, share: (part: number, whole: number) => string, said: readonly Pair<number>[] = [], waited: readonly number[] = [], them = "them", bySide = true): { text: ComparisonText[]; hand: HandShare }[] {
  const alike = (x: Pair<number>, y: Pair<number>) => x.every((count, side) => Math.abs(count - y[side]) <= 0.05 * Math.max(count, y[side]) + 1);
  const clearly = (item: HandShare) => gapOf(item) >= APART || item.cases[0] / item.of[0] >= TIMES_AS_OFTEN * item.cases[1] / item.of[1];
  const weight = (item: HandShare) => gapOf(item) * item.of[0];
  // What all of the one and none of the others are is what they were picked by.
  // Round LM-C158: "Amy does “Solved by first level” in 100% of those that come to it" was told of a twentieth of the cases.
  // Round LM-C168: nor whose cases are left with those of one owner left out: nobody works on cases of both sides.
  if (bySide && hands.every(({ cases: [here, there] }) => !here || !there)) return [];
  const more = hands.filter((own) => own.notable && !own.own && own.of[0] >= COME * cases[0] && gapOf(own) > 0 && (!bySide || gapOf(own) < 1) && clearly(own) && !said.some((counts) => alike(counts, own.cases))).sort((a, b) => weight(b) - weight(a));
  return [...new Set(more.map(({ who }) => who))].slice(0, TOLD).map((who) => {
    const own = more.filter((item) => item.who === who), lead = waited.flatMap((step) => own.filter((item) => item.step === step && weight(item) >= NEARLY * weight(own[0])))[0] ?? own[0];
    const same = [lead, ...own.filter((item) => item !== lead && alike(lead.cases, item.cases))], items = same.slice(0, same.length > STEPS_NAMED + 1 ? 1 : STEPS_NAMED);
    const [first] = items, all = first.of.every((count, side) => count >= NEARLY_ALL * cases[side]), steps = items.map(({ step }) => `“${names[step]}”`);
    return { hand: first, text: [{ b: first.who }, ` does ${items.length < 2 && same.length > 1 ? `${steps[0]} and ${same.length - 1} other steps` : steps.join(", ").replace(/, (“[^“]*”)$/, " and $1")} in `, { b: share(first.cases[0], first.of[0]) }, ` of ${all ? them : `those that come to ${same.length > 1 ? "that" : "it"}`}, in ${share(first.cases[1], first.of[1])} of ${others}.`] };
  });
}
