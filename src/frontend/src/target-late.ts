// Round LM-C71: why cases miss a target. "421 cases are late" was where Timing
// stopped: what the late ones have in common, and at which step they lost
// their time, took a filter to them, a look at Compare and a guess. Told here
// beside each target: which cases are late most often, where they spend more
// time than those in time (up to the moment the target is for, not after it),
// which steps they go through that the others do not, whether they were given
// less time from the start, and, for a date, how many days early or late.

import { compareMedians, saysNothing, type SpanMeasure } from "./attribute-breakdown";
import { NO_VALUE, saysOutcome } from "./case-columns";
import { saysWhatTheyThought } from "./same-kinds";
import { columnsWithOwners } from "./case-owners";
import { errorsAmong } from "./chance";
import { MET, MISSED, OPEN, type CaseTarget, type TargetResult } from "./case-target";
import { compareSlices, gapWords, sharesApart, timeWords, type ComparisonText } from "./compare";
import type { FlatCases } from "./flat-cases";
import { leastGap } from "./least-gap";
import { shareOrAll, shareText } from "./share-words";
import { inChunks, wholly, type Slices } from "./slices";
import { gapOf, whoDidParts, type HandShare } from "./who-did";
import { bandLabel, bandWords } from "./number-bands";
import { jumpOfSlices } from "./step-limits";

/** Cases on both sides before anything is said of what tells them apart. */
const FEWEST = 5;
/** Times, steps told at most. */
const TIMES = 3, STEPS = 2;
/** Round QY: people told at most. */
const HANDS = 1;

export interface LateWhy {
  names: readonly string[];
  /** The value whose cases are late most often, beside all the other cases that have one. */
  often: { label: string; value: string; /** Round LM-C287: of a range of numbers: "of 20 or more". */ range?: string; late: number; of: number; lateOthers: number; others: number; /** Round LM-C288: among those cases, the value of another column whose cases are late far more often than the rest of them. */ within?: Omit<NonNullable<LateWhy["often"]>, "within"> } | null;
  /** Seconds the late cases take longer on average, and the times that make it up, the largest first. */
  longer: number;
  times: readonly { from: number | null; to: number; gap: number }[];
  /** Steps the late cases go through (or do again) more or less often than those in time: shares of `late` and `met`. */
  steps: readonly { step: number; again: boolean; late: number; met: number }[];
  /** The cases those shares are of. */
  late: number;
  met: number;
  /** Of a target by a date: typical seconds from the case's start to it, where the late cases had notably less. */
  given: { late: number; met: number } | null;
  /** Round QY: who does steps on the way there in far more of the late cases than of those in time: "Marek does “Payout approved” in 90% of the late ones". */
  hands: readonly HandShare[];
  /** Late cases that have not got there yet, and the step most of them wait at. */
  waiting: { cases: number; step: number; at: number } | null;
}

/** The cases with only the steps the target is about: from the first of its two steps to the second, or up to the step that is due. */
function* untilTarget(table: FlatCases, { target, met }: TargetResult): Slices<FlatCases> {
  const { names, offsets, steps, ends, starts } = table, { span, due } = target;
  if (!span && !due?.step) return table;
  const from = span ? names.indexOf(span[0]) : -1, to = names.indexOf(span ? span[1] : due!.step!), size = table.ids.length;
  const kept = { offsets: new Int32Array(size + 1), steps: new Int32Array(steps.length), ends: new Float64Array(steps.length), starts: starts ? new Float64Array(steps.length) : null, of: table.people && new Int32Array(steps.length) };
  let place = 0;
  yield* inChunks(size, (lower, upper) => {
    for (let index = lower; index < upper; index++) {
      if (met[index] === MET || met[index] === MISSED) {
        // As the target is measured: the first time at `from` and at `to` from then on; a date holds the last time.
        let first = span ? Infinity : -Infinity, last = span ? Infinity : -Infinity;
        for (let at = offsets[index]; at < offsets[index + 1]; at++) {
          if (span) { if (steps[at] === from && ends[at] < first) first = ends[at]; }
          else if (steps[at] === to && ends[at] > last) last = ends[at];
        }
        if (span) for (let at = offsets[index]; at < offsets[index + 1]; at++) if (steps[at] === to && ends[at] >= first && ends[at] < last) last = ends[at];
        if (!span && last === -Infinity) last = Infinity;
        let begun = !span, done = false;
        for (let at = offsets[index]; at < offsets[index + 1] && !done; at++) {
          const end = ends[at];
          if (!begun && !(steps[at] === from && end === first)) continue;
          if (Number.isNaN(end) || end > last) continue;
          kept.steps[place] = steps[at]; kept.ends[place] = end;
          // The time runs from the end of the first step: how long that one took is not part of it.
          if (kept.starts) kept.starts[place] = begun ? starts![at] : NaN;
          if (kept.of) kept.of[place] = table.people!.of[at];
          place++;
          begun = true;
          done = span !== null && steps[at] === to && end === last && end >= first && kept.offsets[index] < place - 1;
        }
      }
      kept.offsets[index + 1] = place;
    }
  });
  return { names, ids: table.ids, offsets: kept.offsets, steps: kept.steps.subarray(0, place), ends: kept.ends.subarray(0, place), starts: kept.starts && kept.starts.subarray(0, place), ...(kept.of ? { people: { ...table.people!, of: kept.of.subarray(0, place) } } : {}) };
}

/** Round LM-C74: a column that tells whether the case was late ("SLA breached", "On time") is the outcome, not what brought it about. */
const OUTCOME = /(?:^|[^a-z])(?:sla|(?:is)?late|on[ _-]?time|in[ _-]?time|met|missed)(?:$|[^a-z])|breach|overdue|delay|versp[aä]t|verzug|p[uü]nktlich|termintreu|retard|retras|te laat/iu;

/** Round LM-C286: how much further a value whose cases are seldom late must lie apart than one whose cases often are, to be told instead. */
const SELDOM_COUNTS = 1.5;
/** A column the import made from the texts of another ("Summary (step)"): of two that say the same the file's own is named. */
const MADE = /\(step(?: \d+)?\)$/;
/** The value whose cases miss the target most often, weighed by its cases; null when none does beyond chance. */
/** `either` (round LM-C286): or least often, where that sets one value further apart: the loans within the country, of which 9% come back late, 41% of the others. */
export const mostOften = (result: Parameters<typeof valueMostOften>[0], table: FlatCases, either = false): LateWhy["often"] => valueMostOften(result, table, either)?.often ?? null;
function valueMostOften({ target, met }: Pick<TargetResult, "met"> & { target?: Pick<CaseTarget, "by"> }, table: FlatCases, either: boolean): Often | null {
  const found: Often[] = [];
  let looked = 0;
  for (const [id, column] of table.columns ?? []) {
    // Where the target differs by a column, Timing has a table of its values beside it.
    // Round LM-C341: nor what whoever waited thought of it: "With Satisfaction (1-5) “2” 100% are late" was told of repairs, and not whose they were.
    if (!column.tells || id === target?.by?.id || saysWhatTheyThought(column)) continue;
    const late = new Int32Array(column.values.length), of = new Int32Array(column.values.length);
    let allLate = 0, all = 0;
    for (let index = 0; index < met.length; index++) {
      const value = column.of[index];
      if (value === NO_VALUE || (met[index] !== MET && met[index] !== MISSED)) continue;
      of[value]++; all++;
      if (met[index] === MISSED) { late[value]++; allLate++; }
    }
    column.values.forEach((value, place) => {
      const others = all - of[place], lateOthers = allLate - late[place];
      if (saysNothing(value) || of[place] < FEWEST || others < FEWEST) return;
      looked++;
      if (!sharesApart(late[place], of[place], lateOthers, others)) return;
      if (OUTCOME.test(column.label) && (late[place] >= 0.9 * of[place] && lateOthers <= 0.1 * others || late[place] <= 0.1 * of[place] && lateOthers >= 0.9 * others)) return;
      const gap = late[place] / of[place] - lateOthers / others, weight = gap * gap * of[place] * others / all;
      if (gap > 0 || either) found.push({ weight: gap > 0 ? weight : weight / SELDOM_COUNTS, id, holds: (index) => column.of[index] === place, often: { label: column.label, value, late: late[place], of: of[place], lateOthers, others } });
    });
  }
  // Round LM-C78: beyond chance among as many values as were looked at.
  // Round LM-C287: for a few points as sure as what comes of cases (chance.ts): in 5 of 120 made-up logs somebody was named by luck, "With Kind “Theatre” 15% are late, with the others 21%".
  return found.filter(({ often }) => sharesApart(often.late, often.of, often.lateOthers, often.others, errorsAmong(looked))).sort((a, b) => b.weight - a.weight || Number(MADE.test(a.often.label)) - Number(MADE.test(b.often.label)))[0] ?? null;
}
/** Round QZ: which cases have the value or range told, for whoever keeps them. */
const holding = new WeakMap<NonNullable<LateWhy["often"]>, (index: number) => boolean>();
/** A value or a range whose cases are late more or less often, and how much that says. */
interface Often { often: NonNullable<LateWhy["often"]>; weight: number; /** The column, and whether a case has it. */ id: string; holds: (index: number) => boolean; }

/**
 * Round LM-C287: the same with the columns of numbers. Of a costume house's hires 52% of those of 20 costumes or more come back late, 11% of the
 * others, and "375 are late" named nobody: a number is no value of a column. The one from which on cases are late more often is looked for as that
 * of a step is (step-limits.ts), and told where it says more than any value does.
 */
export function* mostOftenSlices(result: Parameters<typeof valueMostOften>[0], cases: FlatCases, either = false): Slices<LateWhy["often"]> {
  // Round LM-C318: nor whose the case is, where one has it from start to end. Who did a step on time or late is told by that step's own column.
  const table = cases.columns?.has(BY) ? cases : { ...cases, columns: yield* columnsWithOwners(cases) };
  const best = yield* sliceMostOften(result, table, either);
  if (best) holding.set(best.often, best.holds);
  if (!best || best.often.late / best.often.of <= best.often.lateOthers / best.often.others) return best?.often ?? null;
  // Round LM-C288: burials in a coffin are to be held within ten days and urns within six weeks: "with “Erdbestattung” 16% are late, with the others 0%" left out that 38% are at one cemetery and 9% at the three others.
  yield;
  const { id, holds, often } = best, columns = table.columns && new Map([...table.columns].filter(([own]) => own !== id)), amounts = table.amounts && { ...table.amounts, columns: table.amounts.columns.filter((column) => column.id !== id) };
  const among = yield* sliceMostOften({ ...result, met: result.met.map((state, index) => holds(index) ? state : OPEN) }, { ...table, columns, amounts }, false);
  if (!among) return often;
  const { late, of, lateOthers, others } = among.often, share = late / of, beside = lateOthers / others;
  if (late < FEWEST || share - beside < WITHIN_GAP || share < WITHIN_TIMES * beside) return often;
  const both = { ...often, within: among.often };
  holding.set(both, holds);
  return both;
}
/** Round LM-C288: how far apart, and how many times as often, some of the cases late most often must be late for it to be said of them. */
const WITHIN_GAP = 0.1, WITHIN_TIMES = 2;
function* sliceMostOften(result: Parameters<typeof valueMostOften>[0], table: FlatCases, either: boolean): Slices<Often | null> {
  const { target, met } = result, state = (index: number) => met[index] === MISSED ? 1 : met[index] === MET ? 0 : NaN;
  let best = valueMostOften(result, table, either);
  for (const { id, label, last, added, running, against } of table.amounts?.columns ?? []) {
    // What changes on the way may have been given once the case was late already.
    if (added || running || against || id === target?.by?.id || saysOutcome(label) || OUTCOME.test(label)) continue;
    yield;
    const jump = yield* jumpOfSlices(last, state);
    if (!jump) continue;
    const { at, until = NaN } = jump, low = Math.min(at, Number.isNaN(until) ? at : until), high = Math.max(at, until), part = (value: number) => value < low ? 0 : value < high || Number.isNaN(high) ? 1 : 2, late = [0, 0, 0], of = [0, 0, 0];
    let whole = true, min = Infinity, max = -Infinity;
    for (let index = 0; index < met.length; index++) {
      const value = last[index];
      if (Number.isNaN(value) || Number.isNaN(state(index))) continue;
      of[part(value)]++; late[part(value)] += state(index);
      whole &&= Number.isInteger(value); min = Math.min(min, value); max = Math.max(max, value);
    }
    const all = of[0] + of[1] + of[2], allLate = late[0] + late[1] + late[2], share = (place: number) => late[place] / of[place] - (allLate - late[place]) / (all - of[place]);
    // Those within two numbers, or on the side of the one on which more are late.
    const place = of[2] ? 1 : share(1) > 0 ? 1 : 0, others = all - of[place], lateOthers = allLate - late[place], gap = share(place);
    if (of[place] < FEWEST || others < FEWEST || gap <= 0 && !either || !sharesApart(late[place], of[place], lateOthers, others)) continue;
    const weight = gap * gap * of[place] * others / all / (gap > 0 ? 1 : SELDOM_COUNTS);
    if (best && best.weight >= weight) continue;
    const value = bandLabel(of[2] ? { min: low, max: high, from: low, below: high } : place ? { min: low, max, from: low } : { min, max: low, below: low }, whole, !place, !of[2] && place === 1);
    best = { weight, id, holds: (index) => part(last[index]) === place && !Number.isNaN(last[index]), often: { label, value, range: bandWords(value), late: late[place], of: of[place], lateOthers, others } };
  }
  return best;
}
/** The name of the column that says who did a step, which the file has none for (on-plan.ts). */
export const BY = "\u0000who did it";
/** "Country “UK”", "Costumes of 20 or more". */
export const oftenWords = ({ label, value, range }: Pick<NonNullable<LateWhy["often"]>, "label" | "value" | "range">): string => `${label} ${range ?? `“${value}”`}`;

/** Round LM-C174: steps whose shares of the late cases and of the others are this near each other are the same cases going on: "84% go through “Contract drawn up”, 6% of those in time" and once more of “Contract signed”. */
const SAME = 0.02;

/** Round LM-C286: " With Country “UK” 9% are late, with the others 41%." */
export const lateWithText = (often: NonNullable<LateWhy["often"]>, { late, of, lateOthers, others } = often): ComparisonText[] =>
  [" With ", { b: oftenWords(often) }, ` ${shareText(late, of)} are late, with the others ${shareText(lateOthers, others)}.`, ...withinText(often)];
/** Round LM-C288: " Among them it is above all those with Friedhof “Südfriedhof”: 38%, the rest 9%." */
export const withinText = ({ within }: NonNullable<LateWhy["often"]>): ComparisonText[] =>
  within ? [` Among them it is above all those ${within.label === BY ? "done by" : "with"} `, { b: within.label === BY ? within.value : oftenWords(within) }, `: ${shareText(within.late, within.of)}, the rest ${shareText(within.lateOthers, within.others)}.`] : [];

/** What the cases late for a target have in common, or null while too few are late (or in time) to tell. */
export function* lateWhySlices(table: FlatCases, result: TargetResult, measure: SpanMeasure): Slices<LateWhy | null> {
  const { target, met, waits } = result, size = met.length, sides = new Uint8Array(size);
  let late = 0, inTime = 0, waiting = 0;
  const lastStep = new Int32Array(table.names.length);
  for (let index = 0; index < size; index++) {
    if (met[index] === MET) { sides[index] = 2; inTime++; continue; }
    if (met[index] !== MISSED) continue;
    if (!waits[index]) { sides[index] = 1; late++; continue; }
    waiting++;
    let last = -1;
    for (let at = table.offsets[index]; at < table.offsets[index + 1]; at++) if (!Number.isNaN(table.ends[at]) && (last < 0 || table.ends[at] >= table.ends[last])) last = at;
    if (last >= 0) lastStep[table.steps[last]]++;
  }
  if (late + waiting < FEWEST) return null;
  const step = lastStep.indexOf(Math.max(...lastStep));
  const why = { names: table.names, often: yield* mostOftenSlices(result, table), longer: 0, times: [], steps: [], late, met: inTime, given: null, hands: [], waiting: waiting ? { cases: waiting, step, at: lastStep[step] } : null };
  if (late < FEWEST || inTime < FEWEST) return why;
  yield;
  const compared = yield* compareSlices(yield* untilTarget(table, result), sides, measure);
  if (!compared) return why;
  const longer = compared.groups[0].mean - compared.groups[1].mean, least = leastGap(table);
  // Between two steps that follow each other there is nothing to find but the time itself.
  const itself = (from: number | null, to: number) => target.span !== null && from !== null && table.names[from] === target.span[0] && table.names[to] === target.span[1];
  const gaps = compared.times.map((time) => ({ from: time.from, to: time.to, gap: time.perCase[0] - time.perCase[1], notable: time.notable }))
    .filter((time) => time.notable && time.gap >= Math.max(least, 0.1 * longer)).slice(0, TIMES);
  const times = compared.meansApart && longer >= least && !(gaps.length === 1 && itself(gaps[0].from, gaps[0].to)) ? gaps.map(({ from, to, gap }) => ({ from, to, gap })) : [];
  const share = (pair: readonly [number, number]) => pair[0] / late - pair[1] / inTime;
  const steps = compared.steps.flatMap((item) => [
    ...(item.notable ? [{ step: item.step, again: false, late: item.cases[0], met: item.cases[1], gap: share(item.cases) }] : []),
    ...(item.notableAgain ? [{ step: item.step, again: true, late: item.again[0], met: item.again[1], gap: share(item.again) }] : []),
  // What the late ones do says more than what they do not.
  ]).sort((a, b) => Number(b.gap > 0) - Number(a.gap > 0) || Math.abs(b.gap) - Math.abs(a.gap));
  const told: { step: number; again: boolean; late: number; met: number }[] = [];
  for (const { step: at, again, late: of, met: ofMet } of steps) if (told.length < STEPS && !told.some((other) => other.step === at || !again && !other.again && Math.abs(other.late - of) <= SAME * late && Math.abs(other.met - ofMet) <= SAME * inTime)) told.push({ step: at, again, late: of, met: ofMet });
  yield;
  return { ...why, longer: times.length ? longer : 0, times, steps: told, hands: handsLate(compared.hands, why.often, { ...table, columns: yield* columnsWithOwners(table) }), given: target.due ? givenTime(table, target.due.id, sides, measure) : null };
}

/** Nearly all of what somebody does is of the cases of one value; and how much more often than those theirs must be late to be told beside it. */
const ONE_KIND = 0.9, LATER = 1.25;
/** Without those who are only there as they do the cases late most often: the staff of the one region, each of whom has a part of its late cases. */
function handsLate(hands: readonly HandShare[], often: LateWhy["often"], { offsets, steps, columns, people }: FlatCases): HandShare[] {
  const column = often && !often.range ? [...columns?.values() ?? []].find(({ label, values }) => label === often.label && values.includes(often.value)) : undefined, value = column?.values.indexOf(often!.value);
  return hands.filter((hand) => {
    if (!hand.notable || gapOf(hand) <= 0 || !column || !people) return hand.notable;
    if (hand.cases[0] / (hand.cases[0] + hand.cases[1]) >= LATER * often!.late / often!.of) return true;
    const who = (people.spelled ?? people.names).indexOf(hand.who);
    let of = 0, all = 0;
    for (let index = 0; index + 1 < offsets.length; index++) for (let at = offsets[index]; at < offsets[index + 1]; at++) if (steps[at] === hand.step && people.of[at] === who) { all++; if (column.of[index] === value) of++; break; }
    return of < ONE_KIND * all;
  });
}

/** How long the late cases had from their start to their date, and the others, where the late ones had notably less. */
function givenTime(table: FlatCases, id: string, sides: Uint8Array, measure: SpanMeasure): LateWhy["given"] {
  const { offsets, ends, starts, dates } = table, least = leastGap(table);
  const due = dates?.get(id)?.at, all: number[] = [], late: number[] = [];
  if (!due) return null;
  for (let index = 0; index < sides.length; index++) {
    if (!sides[index]) continue;
    let first = Infinity;
    for (let at = offsets[index]; at < offsets[index + 1]; at++) { const time = starts && starts[at] <= ends[at] ? starts[at] : ends[at]; if (time < first) first = time; }
    if (first === Infinity || first > due[index]) continue;
    const seconds = measure(first, due[index]);
    all.push(seconds);
    if (sides[index] === 1) late.push(seconds);
  }
  const found = compareMedians(Float64Array.from(all).sort(), Float64Array.from(late).sort(), least);
  return found && found.median < found.othersMedian ? { late: found.median, met: found.othersMedian } : null;
}

const count = (value: number) => value.toLocaleString("en-US");

/** `lateWhySlices` in sentences: who is late, where the time went, what they do that the others do not. */
export const lateSentences = (why: LateWhy, target: CaseTarget, duration: (seconds: number) => string): ComparisonText[][] => lateLines(why, target, duration).map(({ text }) => text);
const NEARLY_ALL = 0.97;
/** Round QZ: which of the late cases a sentence is about, and how many: "Marek does “Payout approved” in 98% of the late ones" named 41 cases nobody could get at. */
export interface LateCases { count: number; /** What they have beside being late: "with country “PL”". */ words: string; holds: (index: number, at: Pick<FlatCases, "offsets" | "steps" | "people">) => boolean; /** Late as they are not there yet; else those that got there late, or either where null. */ waiting: boolean | null }
export interface LateLine { text: ComparisonText[]; cases?: LateCases }
export function lateLines(why: LateWhy, target: CaseTarget, duration: (seconds: number) => string): LateLine[] {
  const { names, often, times, given, waiting } = why, out: LateLine[] = [], name = (step: number) => `“${names[step]}”`;
  const having = often && holding.get(often);
  if (often) out.push({ ...(having ? { cases: { count: often.late, words: `with ${oftenWords(often)}`, holds: having, waiting: null } } : {}), text: ["Late most often: cases with ", { b: oftenWords(often) }, `, ${shareText(often.late, often.of)} of them; ${shareText(often.lateOthers, often.others)} of the others.`, ...withinText(often)] });
  if (times.length) {
    const line: ComparisonText[] = ["The late ones take ", { b: `${duration(why.longer)} longer` }, target.span || target.due?.step ? " to get there, on average: " : " on average: "];
    times.forEach((time, index) => line.push(index === 0 ? "" : index === times.length - 1 ? " and " : ", ", `${gapWords([time.gap, 0], duration)} `, { b: timeWords(time, names) }));
    out.push({ text: [...line.filter((run) => run !== ""), "."] });
  }
  if (given) out.push({ text: ["They were ", { b: "given less time" }, `: typically ${duration(given.late)} from their start to the ${target.due!.label}, those in time ${duration(given.met)}.`] });
  const does = (step: number, times: number): LateCases["holds"] => (index, { offsets, steps }) => { let done = 0; for (let at = offsets[index]; at < offsets[index + 1]; at++) if (steps[at] === step && ++done >= times) return true; return false; };
  for (const step of why.steps) out.push({ cases: { count: step.late, words: `that ${step.again ? "do" : "go through"} ${name(step.step)}${step.again ? " more than once" : ""}`, holds: does(step.step, step.again ? 2 : 1), waiting: false }, text: [{ b: shareOrAll(step.late, why.late, true) }, ` of the late ones ${step.again ? "do" : "go through"} `, { b: name(step.step) }, `${step.again ? " more than once" : ""}, ${shareOrAll(step.met, why.met)} of those in time.`] });
  // Whose the late step is, of what they wait longest for first.
  const goal = target.span ? names.indexOf(target.span[1]) : target.due?.step ? names.indexOf(target.due.step) : -1;
  out.push(...whoDidParts(why.hands, [why.late, why.met], names, "those in time", shareOrAll, often ? [[often.late, often.of - often.late]] : [], [...times.map(({ to }) => to), ...goal < 0 ? [] : [goal]], "the late ones", false).slice(0, HANDS).map(({ text, hand: { who, step, cases: [count] } }): LateLine => ({ text, cases: { count, words: `with ${name(step)} by ${who}`, waiting: false,
    holds: (index, { offsets, steps, people }) => { for (let at = offsets[index]; at < offsets[index + 1]; at++) if (steps[at] === step && people && people.of[at] >= 0 && (people.spelled ?? people.names)[people.of[at]] === who) return true; return false; } } })));
  if (waiting) out.push({ cases: { count: waiting.cases, words: "not there yet", holds: () => true, waiting: true }, text: [{ b: count(waiting.cases) }, ` of the late ones ${waiting.cases === 1 ? "is" : "are"} not there yet${waiting.at ? `, ${waiting.at === waiting.cases ? "" : "most often "}waiting after ${name(waiting.step)}${waiting.at === waiting.cases ? "" : ` (${count(waiting.at)})`}` : ""}.`] });
  // What is so of nearly all the late cases keeps hardly any others than the button for all of them does.
  const all = why.late + (waiting?.cases ?? 0);
  return out.map(({ text, cases }) => cases && cases.count > 0 && cases.count <= NEARLY_ALL * all ? { text, cases } : { text });
}
/** Round QZ: the places of the cases a sentence is about: read as it was found, up to the step the target is about. */
export function lateCasesAt({ holds, waiting }: LateCases, table: FlatCases, result: TargetResult): number[] {
  const { met, waits } = result, until = wholly(untilTarget(table, result)), out: number[] = [];
  for (let index = 0; index < met.length; index++) if (met[index] === MISSED && (waiting === null || Boolean(waits[index]) === waiting) && holds(index, until)) out.push(index);
  return out;
}

/** Cases by how long before or after their date they get there; `late` for those after it. */
export interface LateBand { label: string; late: boolean; cases: readonly number[]; }

const HOUR = 3600, DAY = 24 * HOUR;
/** Upper ends of the bands on each side, for scales from hours to years: in seconds, and in whole days for dates without a time of day. */
const TIME_ENDS: readonly (readonly number[])[] = [[HOUR, 4 * HOUR, 8 * HOUR, DAY], [4 * HOUR, DAY, 3 * DAY, 7 * DAY], [DAY, 3 * DAY, 7 * DAY, 14 * DAY], [7 * DAY, 30 * DAY, 90 * DAY, 365 * DAY]];
const DAY_ENDS: readonly (readonly number[])[] = [[1, 3, 7, 14], [3, 7, 14, 30], [7, 30, 90, 365]];

const amount = (size: number, unit: string) => `${size} ${unit}${size === 1 ? "" : "s"}`;

/**
 * How early or late the cases of a target by a date are, in bands of the calendar; empty for other targets. Where the date
 * is a day, in days as people count them: done on it is on time, the day after is one day late.
 */
export function lateBands({ target, met, margin }: TargetResult, table: Pick<FlatCases, "dates">): LateBand[] {
  const date = target.due && table.dates?.get(target.due.id);
  if (!date || !margin) return [];
  const known: number[] = [];
  for (let index = 0; index < met.length; index++) if (met[index] !== OPEN && !Number.isNaN(margin[index])) known.push(index);
  if (!known.length) return [];
  // Days late: 0 on the day itself, 1 the day after; early ones count down from there.
  const value = (index: number) => date.days ? Math.ceil(margin[index] / DAY) : margin[index];
  const apart = Float64Array.from(known, (index) => Math.abs(value(index))).sort(), typical = apart[Math.floor(apart.length / 2)];
  const scales = date.days ? DAY_ENDS : TIME_ENDS, ends = scales.find((scale) => typical <= scale[2]) ?? scales[scales.length - 1];
  const words = (place: number, side: string) => {
    const from = place ? ends[place - 1] : 0, to = ends[place];
    if (date.days) return to === undefined ? `over ${amount(from, "day")} ${side}` : from + 1 === to ? `${amount(to, "day")} ${side}` : `${from + 1} to ${amount(to, "day")} ${side}`;
    const inDays = (to ?? from) >= DAY && from % DAY === 0, size = inDays ? DAY : HOUR, unit = inDays ? "day" : "hour";
    if (to === undefined) return `over ${amount(from / size, unit)} ${side}`;
    return from ? `${from / size} to ${amount(to / size, unit)} ${side}` : `up to ${amount(to / size, unit)} ${side}`;
  };
  // From the earliest to the latest.
  const early = [...ends, undefined].map((_, place): LateBand & { cases: number[] } => ({ label: words(place, "early"), late: false, cases: [] })).reverse();
  const onDay = { label: "on the day", late: false, cases: [] as number[] }, late = [...ends, undefined].map((_, place) => ({ label: words(place, "late"), late: true, cases: [] as number[] }));
  const placeOf = (size: number) => { const place = ends.findIndex((end) => size <= end); return place < 0 ? ends.length : place; };
  for (const index of known) {
    const own = value(index);
    if (date.days && own === 0) onDay.cases.push(index);
    else if (own > 0) late[placeOf(own)].cases.push(index);
    else early[ends.length - placeOf(-own)].cases.push(index);
  }
  const bands = [...early, ...(date.days ? [onDay] : []), ...late], filled = bands.map((band) => band.cases.length > 0);
  return bands.slice(filled.indexOf(true), filled.lastIndexOf(true) + 1);
}
