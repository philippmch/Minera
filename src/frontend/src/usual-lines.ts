// Round QL: "In short" tells of the cases that go another way, and of those that take unusually long between two steps.
//
// Both stood on a page of their own (Conformance, Behavior), for whoever went there and, on Conformance, asked for a check. That one
// case in ten leaves the usual way is nothing to act on by itself, so a line is told only where it says whose cases do or since when
// more of them do. A few cases read what every one of them does against the main paths' model, which the server finds in a few
// milliseconds; what exactly they do instead is left to Conformance.
import type { BrokenOverTime, OftenBroken } from "./broken-rules";
import { brokenMostOften, brokenOverTimeSlices, namingStep, sinceShares, smallShare } from "./broken-rules";
import { sharesApart } from "./compare";
import { MET, MISSED, OPEN, RUNNING } from "./case-target";
import type { RuleResult } from "./case-rules";
import { casesAt } from "./finding-cases";
import { flowOf, runThrough } from "./flow-blocks";
import type { FlatCases } from "./flat-cases";
import type { LogClock } from "./log-clock";
import type { LogCases } from "./over-time";
import type { ReportText, SummaryItem } from "./report";
import { inChunks, type Slices } from "./slices";
import type { ProcessTreeNode, Trace, VariantStat } from "./types";
import { saysHowItEnded } from "./values-of-an-end";
import { unusualAsRule, unusualCases, unusualSoFar, type UnusualStep } from "./unusual-times";

/** Some of the log's cases, whose they are most often and since when there are more or fewer. */
export interface OddCases { kind: "way" | "times"; /** Their places. */ cases: readonly number[]; of: number; often: OftenBroken | null; over: BrokenOverTime | null; /** Of unusual times: the two steps most of them lie between, and how they are off. */ step?: { from: string; to: string; off: string }; /** Round SF: the step that the cases with the value of `often` go through and hardly any of the others, how many of each do, and where those are. */ does?: { step: string; held: number; of: number; othersHeld: number; others: number; cases: readonly number[] }; }

/** Fewer cases, or a smaller part of them, say little of the process; so do more than half of them. */
const FEWEST = 20, LEAST = 0.02, MOST = 0.5;
/** What reading one path against the model may take; a path of thousands of steps in many loops is not worth more here. */
const MOST_STEPS = 400_000, PATHS_AT_ONCE = 100;

const oddCases = function* (kind: OddCases["kind"], rule: RuleResult, traces: readonly Trace[], cases: LogCases, clock: LogClock, step?: OddCases["step"]): Slices<OddCases | null> {
  const of = rule.kept.met + rule.kept.missed;
  if (rule.broken.length < FEWEST || rule.broken.length < LEAST * of || rule.broken.length > MOST * of) return null;
  const naming = namingStep(cases.table.names), ended = yield* saysHowItEnded(cases.table, traces), often = brokenMostOften(rule, traces, cases.table, (value, label) => naming(value) || ended(value, label));
  yield;
  const over = yield* brokenOverTimeSlices(kind === "times" ? unusualSoFar(rule, cases.running) : rule, cases.table, clock);
  return often || over && over.since !== null ? { kind, cases: rule.broken, of, often, over, ...(step ? { step } : {}) } : null;
};

/** Which cases of a log do what the model of the main paths (`tree`) allows: MET or MISSED, or OPEN for one still running that did what others began with, who kept to it: it may yet do so too. */
function* wayMetSlices(tree: ProcessTreeNode, variants: readonly Pick<VariantStat, "activities">[], { offsets, steps, ids: { length } }: FlatCases, running: Uint8Array): Slices<Int8Array | null> {
  const flow = flowOf(tree);
  if (!flow) return null;
  const kept = new Set<string>(), begun = new Set<string>();
  for (let at = 0; at < variants.length; at++) {
    const { activities } = variants[at], run = runThrough(flow, [{ activities, count: 1 } as VariantStat], MOST_STEPS);
    if (!run) return null;
    if (run.through) {
      kept.add(activities.join());
      for (let until = 1, path = ""; until < activities.length; until++) begun.add(path += `${until > 1 ? "," : ""}${activities[until - 1]}`);
    }
    if (at % PATHS_AT_ONCE === PATHS_AT_ONCE - 1) yield;
  }
  const met = new Int8Array(length);
  yield* inChunks(length, (from, to) => {
    for (let index = from; index < to; index++) {
      const path = steps.subarray(offsets[index], offsets[index + 1]).join();
      met[index] = kept.has(path) ? MET : running[index] === RUNNING && begun.has(path) ? OPEN : MISSED;
    }
  });
  return met;
}

/** The cases that do something the model of the main paths does not allow. */
export function* wayCaseSlices(tree: ProcessTreeNode, variants: readonly VariantStat[], traces: readonly Trace[], cases: LogCases, clock: LogClock): Slices<OddCases | null> {
  const met = yield* wayMetSlices(tree, variants, cases.table, cases.running), broken: number[] = [];
  if (!met) return null;
  let through = 0;
  met.forEach((how, index) => { if (how === MET) through++; else if (how === MISSED) broken.push(index); });
  const found = yield* oddCases("way", { rule: { kind: "has", a: "", b: "" }, met, kept: { met: through, missed: broken.length }, broken, how: null, groups: null, missing: null, cut: 0 }, traces, cases, clock), does = found?.often && found.often.broken >= ALL_OF_THEM * found.often.of ? yield* ownStepSlices(found.often, met, cases.table) : null;
  return found && does ? { ...found, does } : found;
}

/** Of the cases with a value, the part that leaves the usual way and that goes through one step for it to be what they do; of the others, the part that does so at most. */
const ALL_OF_THEM = 0.9, NO_OTHERS = 0.02;
/**
 * Round SF: "5.7% of the cases do not go the usual way: 100% of those with priority “P1”, 4.2% of the others" says nothing to whoever reads it: every one of them goes through
 * “Major incident call”, which is a step for them only.
 */
function* ownStepSlices({ label, value }: OftenBroken, met: Int8Array, { columns, offsets, steps, names }: FlatCases): Slices<OddCases["does"] | null> {
  const column = [...columns?.values() ?? []].find((own) => own.label === label), place = column?.values.indexOf(value) ?? -1;
  if (!column || place < 0) return null;
  const last = new Int32Array(names.length).fill(-1), counts = [new Int32Array(names.length), new Int32Array(names.length)], all = [0, 0], cases: number[] = [];
  yield* inChunks(met.length, (from, to) => { for (let index = from; index < to; index++) {
    if (met[index] !== MET && met[index] !== MISSED) continue;
    const side = Number(column.of[index] === place);
    all[side]++;
    if (side) cases.push(index);
    for (let at = offsets[index]; at < offsets[index + 1]; at++) if (last[steps[at]] !== index) { last[steps[at]] = index; counts[side][steps[at]]++; }
  } });
  const only = names.map((_, step) => step).filter((step) => counts[1][step] >= ALL_OF_THEM * all[1] && counts[0][step] <= NO_OTHERS * all[0]);
  // Of several, the one the fewest others do: what sets these cases apart.
  const step = only.reduce((best, own) => best < 0 || counts[0][own] < counts[0][best] ? own : best, -1);
  return step < 0 ? null : { step: names[step], held: counts[1][step], of: all[1], othersHeld: counts[0][step], others: all[0], cases };
}

/** The paths of a log's cases and how many take each, the most frequent first. */
export function* tablePathSlices({ offsets, steps, ids: { length } }: FlatCases): Slices<VariantStat[]> {
  const paths = new Map<string, VariantStat>();
  yield* inChunks(length, (from, to) => {
    for (let index = from; index < to; index++) {
      const own = steps.subarray(offsets[index], offsets[index + 1]), key = own.join(), known = paths.get(key);
      if (known) known.count++; else paths.set(key, { activities: [...own], count: 1 } as VariantStat);
    }
  });
  return [...paths.values()].sort((x, y) => y.count - x.count);
}

/**
 * Round QM: how many of the cases a filter keeps leave the usual way of the whole log, beside those it leaves out; null where that
 * is no news. By the whole log's own paths: those of the cases shown would make whatever they do the usual way.
 */
export function* besideWaySlices(tree: ProcessTreeNode, variants: readonly VariantStat[], whole: FlatCases, running: Uint8Array, traces: readonly Trace[]): Slices<SummaryItem | null> {
  const met = yield* wayMetSlices(tree, variants, whole, running);
  if (!met) return null;
  const places = new Map(traces.map(({ case_id }, index) => [case_id, index])), cases: number[] = [], shown = [0, 0], others = [0, 0];
  met.forEach((how, index) => {
    if (how === OPEN) return;
    const place = places.get(whole.ids[index]), side = place === undefined ? others : shown;
    side[1]++;
    if (how === MISSED) { side[0]++; if (place !== undefined) cases.push(place); }
  });
  // All of them or none: the filter picked them by their path.
  if (!shown[0] || shown[0] === shown[1] || !sharesApart(shown[0], shown[1], others[0], others[1])) return null;
  return { at: { view: "log" }, text: [{ b: `${smallShare(shown[0], shown[1])} of the cases shown` }, ` do not go the usual way of the whole log, ${smallShare(others[0], others[1])} of the cases the filters leave out.`], cases: casesAt(cases.sort((x, y) => x - y), WORDS.way, shown[1]) };
}

/** The cases with an unusual time between two steps (unusual-times.ts). */
export function* timeCaseSlices(steps: readonly UnusualStep[], traces: readonly Trace[], cases: LogCases, clock: LogClock): Slices<OddCases | null> {
  if (!steps.length) return null;
  // As Behavior says it.
  const [{ from, to }] = steps, longer = steps.some((step) => step.longer), off = !longer ? "far shorter" : steps.some((step) => step.shorter) ? "far longer or shorter" : "far longer";
  return yield* oddCases("times", unusualAsRule(unusualCases(steps), traces), traces, cases, clock, { from, to, off });
}

const WORDS = { way: "cases that do not go the usual way", times: "cases with an unusual time between two steps" };
/** Where on its view each of them is told. */
const PARTS = { way: "Which cases do not go the usual way?", times: undefined };

/**
 * Round SE: "7.8% of the cases do not go the usual way: 23% of those with connection min “35”" stood below "22% of the cases with connection min under 50 end with “Delivered to address”":
 * whether a line tells of numbers of the column (`key`) the value is one of.
 */
export function inRangeTold(line: string, key: string, value: string): boolean {
  const number = Number(value), at = line.indexOf(`${key} `);
  if (at < 0 || value.trim() === "" || !Number.isFinite(number)) return false;
  const rest = line.slice(at + key.length + 1).replace(/(\d),(?=\d{3}(?!\d))/g, "$1").replace(/[$€£]/g, ""), [, under] = /^(?:of )?(?:under|below|up to) (-?[\d.]*\d)/.exec(rest) ?? [], [, over] = /^(?:of )?(-?[\d.]*\d)(?: \S+)? or more/.exec(rest) ?? [], [, from, to] = /^(?:in )?(-?[\d.]*\d) – (-?[\d.]*\d)/.exec(rest) ?? [];
  return under !== undefined ? number <= Number(under) : over !== undefined ? number >= Number(over) : from !== undefined && number >= Number(from) && number <= Number(to);
}

/**
 * The line of each, beside those `told` already: what these say of the same value, or (round RB) of the same cases by another one, or of times since then, is not said again.
 * `besides`: what else was found and is not among the lines told. Round SE: what one of these says of the same value says what its cases do instead, and is told in place of that they leave the way.
 */
export function oddLines(found: readonly OddCases[], told: readonly SummaryItem[], { besides = [] }: { besides?: readonly SummaryItem[] } = {}): SummaryItem[] {
  const lines = told.map(({ text }) => text.map((run) => typeof run === "string" ? run : run.b).join(""));
  return found.flatMap(({ kind, cases, of, often, over, step, does }) => {
    const which: ReportText[][] = [], since = over && over.since !== null ? over.periods[over.since].name : null;
    const whose = often && `${often.label} “${often.value}”`, plainer = kind === "way" && whose ? besides.find((item) => item.cases && saysWhatTheyDo(item, whose)) : undefined;
    if (plainer && since === null && !lines.some((line) => line.includes(whose!))) return [plainer];
    if (often && !lines.some((line) => inRangeTold(line, often.label, often.value)) && !lines.some((line) => line.includes(whose!)) && !told.some(({ also }) => also?.includes(whose!)))
      which.push([{ b: `${smallShare(often.broken, often.of)} of those with ${often.label} “${often.value}”` }, `, ${often.others.broken ? smallShare(often.others.broken, often.others.of) : "none"} of the others`]);
    if (since !== null && !(kind === "times" && lines.some((line) => line.startsWith(`Since ${since} `)))) {
      const shares = sinceShares(over!)!;
      which.push([{ b: `${shares.after} of those started since ${since}` }, `, ${shares.before} before`]);
    }
    if (!which.length) return [];
    if (does && since === null) return [{ at: { view: "log" as const }, text: [`${does.held === does.of ? "All" : `${smallShare(does.held, does.of)} of the`} cases with `, { b: whose! }, ` go through “${does.step}”, ${does.othersHeld ? smallShare(does.othersHeld, does.others) : "none"} of the others.`], cases: casesAt(does.cases, `cases with ${whose!}`, of) }];
    const text: ReportText[] = [`${smallShare(cases.length, of)} of the cases ${kind === "way" ? "do not go the usual way" : `take ${step!.off} between two steps than usual, most often between “${step!.from}” and “${step!.to}”`}: `, ...which[0], ...(which[1] ? ["; ", ...which[1]] : []), "."];
    return [{ at: { view: kind === "way" ? "conformance" as const : "behavior" as const, ...(PARTS[kind] ? { part: PARTS[kind] } : {}) }, text, cases: casesAt(cases, WORDS[kind], of) }];
  });
}

/** Whether a line says what the cases with a value go through or end with: "9% of the cases with Zustellpartner “Kurier24” go through “Damaged”, 1% of the others." */
const saysWhatTheyDo = ({ text }: SummaryItem, whose: string): boolean => text.some((run) => typeof run !== "string" && run.b === whose) && / (?:go through|end with) “/.test(text.map((run) => typeof run === "string" ? run : run.b).join(""));
