// Round QL: "In short" tells of the cases that go another way, and of those that take unusually long between two steps.
//
// Both stood on a page of their own (Conformance, Behavior), for whoever went there and, on Conformance, asked for a check. That one
// case in ten leaves the usual way is nothing to act on by itself, so a line is told only where it says whose cases do or since when
// more of them do. A few cases read what every one of them does against the main paths' model, which the server finds in a few
// milliseconds; what exactly they do instead is left to Conformance.
import type { BrokenOverTime, OftenBroken } from "./broken-rules";
import { brokenMostOften, brokenOverTimeSlices, sinceShares, smallShare } from "./broken-rules";
import { namingStep, writtenForStep } from "./step-naming";
import { sharesApart } from "./compare";
import { MET, MISSED, OPEN, RUNNING } from "./case-target";
import type { RuleResult } from "./case-rules";
import { casesAt } from "./finding-cases";
import { flowOf, runThrough } from "./flow-blocks";
import type { FlatCases } from "./flat-cases";
import type { LogClock } from "./log-clock";
import type { LogCases } from "./over-time";
import { stepsIn } from "./lean-cases";
import { stepsNamed, type ReportText, type SummaryItem } from "./report";
import { saysItIsOpen } from "./verdict-words";
import { inChunks, type Slices } from "./slices";
import { halfwayLeftOutSlices } from "./seen-whole";
import { earlierOf } from "./time-columns";
import type { ProcessTreeNode, Trace, VariantStat } from "./types";
import { unusualAsRule, unusualCases, unusualSoFar, type UnusualStep } from "./unusual-times";

/** Some of the log's cases, whose they are most often and since when there are more or fewer. */
export interface OddCases { kind: "way" | "times"; /** Their places. */ cases: readonly number[]; of: number; often: OftenBroken | null; over: BrokenOverTime | null; /** Of unusual times: the two steps most of them lie between, and how they are off. */ step?: { from: string; to: string; off: string }; }

/** Fewer cases, or a smaller part of them, say little of the process; so do more than half of them. */
const FEWEST = 20, LEAST = 0.02, MOST = 0.5;
/** What reading one path against the model may take; a path of thousands of steps in many loops is not worth more here. */
const MOST_STEPS = 400_000, PATHS_AT_ONCE = 100;

const oddCases = function* (kind: OddCases["kind"], rule: RuleResult, traces: readonly Trace[], cases: LogCases, clock: LogClock, step?: OddCases["step"]): Slices<OddCases | null> {
  const of = rule.kept.met + rule.kept.missed;
  if (rule.broken.length < FEWEST || rule.broken.length < LEAST * of || rule.broken.length > MOST * of) return null;
  const often = brokenMostOften(rule, traces, cases.table, namingStep(cases.table.names), kind === "way" ? writtenForStep(traces, cases.table, rule.met) : undefined);
  yield;
  const over = yield* brokenOverTimeSlices(kind === "times" ? unusualSoFar(rule, cases.running) : rule, cases.table, clock);
  return often || over && over.since !== null ? { kind, cases: rule.broken, of, often, over, ...(step ? { step } : {}) } : null;
};

/** Which cases of a log do what the model of the main paths (`tree`) allows: MET or MISSED, or OPEN for one still running that did what others began with, who kept to it: it may yet do so too. */
function* wayMetSlices(tree: ProcessTreeNode, variants: readonly Pick<VariantStat, "activities">[], { names, offsets, steps, ids: { length } }: FlatCases, running: Uint8Array): Slices<Int8Array | null> {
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
  const met = new Int8Array(length), stands = names.map(saysItIsOpen);
  yield* inChunks(length, (from, to) => {
    for (let index = from; index < to; index++) {
      const end = offsets[index + 1], path = steps.subarray(offsets[index], end).join();
      // Round LM-C365: the last step of a ticket that is open may be how it stands (“Blocked”): that is no other way than the usual one.
      const onWay = () => begun.has(path) || end - offsets[index] > 1 && stands[steps[end - 1]] && begun.has(steps.subarray(offsets[index], end - 1).join());
      met[index] = kept.has(path) ? MET : running[index] === RUNNING && onWay() ? OPEN : MISSED;
    }
  });
  return met;
}

/** The cases that do something the model of the main paths does not allow. Round LM-C356: not those under way when the log begins: "26% before" was of the cases whose first steps are not in the file. */
export function* wayCaseSlices(tree: ProcessTreeNode, variants: readonly VariantStat[], traces: readonly Trace[], cases: LogCases, clock: LogClock): Slices<OddCases | null> {
  const met = yield* wayMetSlices(tree, variants, cases.table, cases.running), broken: number[] = [];
  if (!met) return null;
  for (const index of (yield* halfwayLeftOutSlices(cases, true)) ?? []) if (met[index] === MISSED) met[index] = OPEN;
  let through = 0;
  met.forEach((how, index) => { if (how === MET) through++; else if (how === MISSED) broken.push(index); });
  return yield* oddCases("way", { rule: { kind: "has", a: "", b: "" }, met, kept: { met: through, missed: broken.length }, broken, how: null, groups: null, missing: null, cut: 0 }, traces, cases, clock);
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
  // Round LM-C360: of a list with a row a case the way is how each stands now: that none of those not due yet was reminded is no news.
  if (whole.offsets[whole.ids.length] <= whole.ids.length) return null;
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

/**
 * Round LM-C333: "11% of the cases do not go the usual way: 32% of those with 민원유형 “불법주정차”" stood below that 32% of the cases of the traffic office end
 * with “반려”: the same 69 cases, by what they go through instead. Whether they are (nearly) all of those with a step told of.
 */
function takeStepTold(odd: readonly number[], told: readonly SummaryItem[], { traces, names }: { traces: readonly Trace[]; names: readonly string[] }): boolean {
  const steps = [...stepsNamed(told)].map((name) => names.indexOf(name)).filter((step) => step >= 0);
  if (!steps.length) return false;
  const off = new Set(odd);
  return steps.some((step) => {
    let through = 0, both = 0;
    for (let index = 0; index < traces.length; index++) if (Array.prototype.includes.call(stepsIn(traces[index]), step)) { through++; if (off.has(index)) both++; }
    return both >= SAME * odd.length && both >= SAME * through;
  });
}
/** The part of two groups of cases that lies in both for them to be the same ones. */
const SAME = 0.95;

const WORDS = { way: "cases that do not go the usual way", times: "cases with an unusual time between two steps" };
/** Where on its view each of them is told. */
const PARTS = { way: "Which cases do not go the usual way?", times: undefined };

/** The line of each, beside those `told` already: what these say of the same value, or (round RB) of the same cases by another one, or of times since then, is not said again. */
export function oddLines(found: readonly OddCases[], told: readonly SummaryItem[], log?: { traces: readonly Trace[]; names: readonly string[] }): SummaryItem[] {
  const lines = told.map(({ text }) => text.map((run) => typeof run === "string" ? run : run.b).join(""));
  return found.flatMap(({ kind, cases, of, often, over, step }) => {
    const which: ReportText[][] = [], since = over && over.since !== null ? over.periods[over.since].name : null;
    const whose = often && `${often.label} “${often.value}”`;
    // Round LM-C328: "18% of the cases with Copay in $50 – $90 end with “Returned To Stock”" is told, and the unusual way of those with "90.00" is that end.
    const amounts = often && /^[\d.,\s]+$/.test(often.value) ? [often.label, often.label.replace(/\s*\([^)]*\)$/, "")] : [], inRange = lines.some((line) => amounts.some((name) => [" of ", " in ", " under ", " over "].some((word) => line.includes(`with ${name}${word}`))));
    // Nor that one of several processes goes another way than the one most cases follow.
    const process = often && kind === "way" && told.some(({ kinds }) => kinds?.includes(often.label));
    // Round LM-C349: nor by a column of what came before, which the customer's column tells.
    if (often && earlierOf(often.label) === undefined && !inRange && !process && !(kind === "way" && log && takeStepTold(cases, told, log)) && !lines.some((line) => line.includes(whose!)) && !told.some(({ also }) => also?.includes(whose!)))
      which.push([{ b: `${smallShare(often.broken, often.of)} of those with ${often.label} “${often.value}”` }, `, ${often.others.broken ? smallShare(often.others.broken, often.others.of) : "none"} of the others`]);
    if (since !== null && !(kind === "times" && lines.some((line) => line.startsWith(`Since ${since} `)))) {
      const shares = sinceShares(over!)!;
      which.push([{ b: `${shares.after} of those started since ${since}` }, `, ${shares.before} before`]);
    }
    if (!which.length) return [];
    const text: ReportText[] = [`${smallShare(cases.length, of)} of the cases ${kind === "way" ? "do not go the usual way" : `take ${step!.off} between two steps than usual, most often between “${step!.from}” and “${step!.to}”`}: `, ...which[0], ...(which[1] ? ["; ", ...which[1]] : []), "."];
    return [{ at: { view: kind === "way" ? "conformance" as const : "behavior" as const, ...(PARTS[kind] ? { part: PARTS[kind] } : {}) }, text, cases: casesAt(cases, WORDS[kind], of) }];
  });
}
