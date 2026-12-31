// Round RL: what a drawing of the process says, as rules the cases are held to: its steps, its times, its choices.
//
// Conformance says how many cases keep to a company's own drawing. Whether those of one plant do so less often than the others',
// whether it got better since the training in March, and how last year's export did, was not to be had: Compare knew the rules set
// by hand and nothing of the drawing. Each thing the drawing says is a rule here as those are (case-rules.ts), so whatever tells
// groups, periods and logs apart by rules tells them apart by the drawing too.
import { useSyncExternalStore } from "react";
import type { CaseRule, RuleResult } from "./case-rules";
import { countTarget, MET, MISSED, NOT_FOR, OPEN, RUNNING } from "./case-target";
import type { FlatCases } from "./flat-cases";
import { modelCheck, type PathDifference } from "./model-check";
import { brokenWords, choiceName, choiceRule, modelChoicesSlices } from "./model-choices";
import { deadlineName, deadlinePicked, deadlineRule, modelDeadlinesSlices, setAside, type DeadlineClock } from "./model-deadlines";
import { modelSaidRulesSlices, ruleAside, saidRuleName, saidRulePicked } from "./model-said-rules";
import { fineIn } from "./model-fine";
import { finesOf, meantFor } from "./fine-for-some";
import { drawnModel, fineForIn, modelForLog, sessionModel, type OwnModel } from "./own-model";
import { inChunks, sharedSlices, type Slices } from "./slices";
import type { Alignments, MineraExport } from "./types";

/** What the check of a path found: does what the model says; does something else; only stops early, which a case still running may not; begun before the log. */
type Fit = "through" | "differs" | "stops" | "begun";
interface Checked { /** The names it was checked with. */ key: string; alignments: Alignments; activities: MineraExport["activities"]; uncounted: ReadonlySet<string>; over: ReadonlySet<string> | undefined; /** Round RQ: what was fine when its paths were judged. */ fine: string; paths: Map<string, { steps: readonly string[]; fit: Fit }[]>; }

/** The checks made while the page is open, by model, the latest first: a path is judged the same in whichever log it stands. */
const checks = new Map<string, Checked[]>();
/** Models and checks kept, and paths of one: a log in which hardly two cases take the same path is not held twice. */
const MODELS = 4, CHECKS = 4, PATHS = 50_000;
/** Round RR: so many ways of judging a check's paths are kept: what is fine for some cases judges theirs apart. */
const JUDGED = 16;
/** Of so many of a table's cases the path must be known. */
const KNOWN = 0.98;

const modelKey = ({ text, process, name }: Pick<OwnModel, "text" | "process" | "name">) => { let hash = 5381; for (let at = 0; at < text.length; at++) hash = Math.imul(hash, 33) ^ text.charCodeAt(at); return `${hash}|${text.length}|${process}|${text ? "" : name}`; };
const namesKey = ({ match }: Pick<OwnModel, "match">) => JSON.stringify([...match]);
/** Whether both are the same drawing, whatever its steps are called in the log. */
export const sameDrawing = (a: OwnModel, b: OwnModel): boolean => a === b || a.process === b.process && a.text === b.text;

const fineKeys = (own: Pick<OwnModel, "fine" | "match">): string => JSON.stringify([...fineIn(own) ?? []].sort());
const listeners = new Set<() => void>();
let changes = 0;
const tell = () => { changes++; for (const listener of listeners) listener(); };
const subscribe = (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; };
/** Changes with every check made and every model left out or taken again. */
export const useModelChanges = (): number => useSyncExternalStore(subscribe, () => changes, () => changes);

/** Keeps what a check of the model found of each path, for Compare and for another version of the drawing. */
export function keepModelCheck(own: OwnModel, alignments: Alignments, activities: MineraExport["activities"]): void {
  if (!alignments.computed || alignments.variants.length > PATHS) return;
  const model = modelKey(own), key = namesKey(own), all = checks.get(model) ?? [], same = all.find((one) => one.alignments === alignments);
  if (same && same.key === key && same.uncounted.size === own.uncounted.size && [...own.uncounted].every((name) => same.uncounted.has(name)) && same.fine === fineKeys(own)) return;
  checks.delete(model);
  checks.set(model, [{ key, alignments, activities, uncounted: own.uncounted, over: own.over, fine: fineKeys(own), paths: new Map() }, ...all.filter((one) => one !== same)].slice(0, CHECKS));
  while (checks.size > MODELS) checks.delete(checks.keys().next().value!);
  tell();
}
/** Forgets the checks and what was left out (tests start each case without them). */
export function forgetModelChecks(): void { checks.clear(); left = null; tell(); }

const fitOf = (differs: readonly PathDifference[]): Fit => differs.every(({ kind }) => kind === "begin") ? "begun" : differs.every(({ kind }) => kind === "stop" || kind === "begin") ? "stops" : "differs";
/** Judged by what is fine now: another version of the drawing is held to no more than this one. */
function pathsOf(one: Checked, fine: string): { steps: readonly string[]; fit: Fit }[] {
  const known = one.paths.get(fine);
  if (known) return known;
  if (one.paths.size >= JUDGED) one.paths.clear();
  const { alignments, activities, uncounted, over } = one, keyOf = (steps: readonly string[]) => steps.join("\u0000"), others = new Map(modelCheck(alignments, activities, uncounted, undefined, over, new Set(JSON.parse(fine) as string[])).paths.map(({ steps, differs }) => [keyOf(steps), fitOf(differs)]));
  const judged = alignments.variants.map(({ activity_names, activities: steps }) => { const names = activity_names ?? steps.map((id) => id === null ? "?" : activities[id]?.name ?? "?"); return { steps: names, fit: others.get(keyOf(names)) ?? "through" }; });
  one.paths.set(fine, judged);
  return judged;
}

/** Whether each case takes the steps the model has, by the checks made of it; null where too few of the paths were checked. */
export function* modelFitSlices(own: OwnModel, table: Pick<FlatCases, "names" | "offsets" | "steps" | "columns" | "amounts">, running: ArrayLike<number> | null): Slices<Int8Array | null> {
  const { names, offsets, steps } = table, all = checks.get(modelKey(own)), size = offsets.length - 1, met = new Int8Array(size).fill(NOT_FOR);
  if (!all || !size) return null;
  const ids = new Map(names.map((name, id) => [name, id])), hash = (from: number, step: number) => Math.imul(from ^ step + 1, 0x01000193) ^ from >>> 15;
  // The check with the names the model has now first, then the latest.
  const key = namesKey(own), sorted = [...all].sort((a, b) => Number(b.key === key) - Number(a.key === key)), some = fineForIn(own), bits = some.length ? meantFor(some, table) : null;
  // Round RR: cases something is fine for are judged by it, each kind of them with all that is fine for it.
  const judged = new Map<number, Map<number, { steps: Int32Array; fit: Fit }[]>>();
  for (const kind of bits ? new Set(bits) : [0]) {
    const found = new Map<number, { steps: Int32Array; fit: Fit }[]>(), fine = kind ? JSON.stringify([...new Set([...fineIn(own) ?? [], ...finesOf(some, kind)])].sort()) : fineKeys(own);
    judged.set(kind, found);
    for (const one of sorted) {
      for (const { steps: path, fit } of pathsOf(one, fine)) {
        const own_ = Int32Array.from(path, (name) => ids.get(name) ?? -1);
        if (own_.includes(-1)) continue;
        const at = own_.reduce(hash, own_.length), same = found.get(at);
        if (!same) found.set(at, [{ steps: own_, fit }]); else if (!same.some((other) => other.steps.length === own_.length && other.steps.every((step, place) => step === own_[place]))) same.push({ steps: own_, fit });
      }
      yield;
    }
  }
  let unknown = 0;
  yield* inChunks(size, (from, to) => { for (let index = from; index < to; index++) {
    const first = offsets[index], length = offsets[index + 1] - first;
    let at = length;
    for (let place = 0; place < length; place++) at = hash(at, steps[first + place]);
    const fit = judged.get(bits?.[index] ?? 0)!.get(at)?.find((path) => path.steps.length === length && path.steps.every((step, place) => step === steps[first + place]))?.fit;
    if (!fit) unknown++;
    else met[index] = fit === "through" ? MET : fit === "begun" ? NOT_FOR : fit === "stops" && running?.[index] === RUNNING ? OPEN : MISSED;
  } });
  return unknown > (1 - KNOWN) * size ? null : met;
}

/** One thing the model says, and how the cases keep to it. */
export interface ModelRule { /** The step, clock, arrow or choice of the drawing; null for the way as a whole. */ id: string | null; kind: "all" | "steps" | "time" | "choice" | "rule"; result: RuleResult; }
/** The model's rules a table of groups has room for, those broken most. */
const MOST = 8;

export const stepsRule = (own: Pick<OwnModel, "name">): CaseRule => ({ kind: "model", a: `“${own.name}”: the steps as drawn`, b: `cases that differ from “${own.name}”` });
/** Round RT: all it says as one rule, where that is more than its steps. */
export const everyRule = (own: Pick<OwnModel, "name">): CaseRule => ({ kind: "model", a: `“${own.name}”: all it says`, b: `cases that do not do all “${own.name}” says` });
/** Whoever breaks one of them breaks it; who may yet break one, or whose steps were not looked at, is not counted yet. */
function everyOf(own: OwnModel, rules: readonly ModelRule[], steps: Int8Array): ModelRule {
  const met = steps.slice();
  for (const { result } of rules) for (let index = 0; index < met.length; index++) if (met[index] !== NOT_FOR && met[index] !== MISSED) { const how = result.met[index]; if (how === MISSED || how === OPEN) met[index] = how; }
  return { id: null, kind: "all", result: resultOf(everyRule(own), met) };
}
const resultOf = (rule: CaseRule, met: Int8Array): RuleResult => { const broken: number[] = []; met.forEach((how, index) => { if (how === MISSED) broken.push(index); }); return { rule, met, kept: countTarget({ met }), broken, how: null, groups: null, missing: null, cut: 0 }; };

/** Everything the model says that the log can tell of, held against its cases: the way as a whole first, then each time and choice. */
export function* modelRuleSlices(own: OwnModel, { table, running, end }: { table: FlatCases; running: Uint8Array; end: number }, counted: DeadlineClock, /** Cases already under way when the log starts. */ begun: Uint8Array | undefined = table.begun): Slices<ModelRule[]> {
  const found: ModelRule[] = [], met = yield* modelFitSlices(own, table, running);
  if (met) found.push({ id: null, kind: "steps", result: resultOf(stepsRule(own), met) });
  for (const one of yield* modelDeadlinesSlices(own, { table, running, end }, counted)) {
    if (setAside(own, one)) continue;
    const { deadline } = one, name = deadlineName(deadline), waited = [...deadline.by].slice(0, 2).map((step) => `“${step}”`).join(" or ");
    found.push({ id: deadline.id, kind: "time", result: { ...deadlineRule(one, { table, running }), rule: { kind: "model", a: deadline.at === null && !deadline.whole ? `${name} before ${waited}` : name, b: deadlinePicked(one) } } });
  }
  for (const one of yield* modelChoicesSlices(own, table, running)) {
    if (!one.rule || !one.kept.length || one.choice.clock) continue;
    const name = choiceName(one.choice);
    found.push({ id: one.choice.id, kind: "choice", result: { ...choiceRule(one), rule: { kind: "model", a: `${name} as ${one.rule.label} says`, b: brokenWords(one, null).replace(/ than the model says$/, ` at ${one.choice.name ? name : name.replace(/^The/, "the")} than the model says`) } } });
  }
  // What the log cannot tell for sure stands by itself and does not count here (model-verdict.ts).
  const sure = [...found];
  for (const one of yield* modelSaidRulesSlices(own, { table, running }, begun)) if (!ruleAside(own, one) && one.result.missing === null) { const rule: ModelRule = { id: one.id, kind: "rule", result: { ...one.result, rule: { kind: "model", a: saidRuleName(one), b: saidRulePicked(one) } } }; found.push(rule); if (one.unknown === undefined && !one.onePerson) sure.push(rule); }
  return met && sure.length > 1 ? [everyOf(own, sure, met), ...found] : found;
}
const rulesOf = sharedSlices<ModelRule[]>();
/** The same, once for whichever view asks. */
export const sharedModelRules = (own: OwnModel, cases: { table: FlatCases; running: Uint8Array; end: number }, counted: DeadlineClock, begun?: Uint8Array): Slices<ModelRule[]> =>
  rulesOf(cases.table, [modelKey(own), namesKey(own), JSON.stringify([...own.columns ?? []]), fineKeys(own), JSON.stringify(own.fineFor ?? []), cases.running, cases.end, JSON.stringify(counted), changes, begun], () => modelRuleSlices(own, cases, counted, begun));
/** Those that say something of these cases, as Compare holds groups to them. `end`: NaN for cases of two logs, which end each at its own time. */
export function* comparedRuleSlices(cases: { table: FlatCases; running: Uint8Array; end: number }, counted: DeadlineClock, begun?: Uint8Array): Slices<RuleResult[]> {
  const model = comparedModel(cases.table.names);
  return model && !model.out ? toCompare(yield* sharedModelRules(model.own, cases, counted, begun)) : [];
}
export const toCompare = (rules: readonly ModelRule[]): RuleResult[] => {
  const broken = rules.filter(({ result: { kept } }) => kept.missed > 0), kept = new Set([...broken].sort((a, b) => Number(b.id === null) - Number(a.id === null) || b.result.kept.missed - a.result.kept.missed).slice(0, MOST));
  return rules.filter((rule) => kept.has(rule)).map(({ result }) => result);
};

/** The model Compare was told to leave out, by its text and process. */
let left: string | null = null;
export function leaveModelOut(own: OwnModel, out: boolean): void { left = out ? modelKey(own) : null; tell(); }
export interface ComparedModel { own: OwnModel; out: boolean; /** Its steps were checked in one of the logs. */ checked: boolean; }
/** The model checked while the page is open, with its steps found in a log of these; null where there is none, or it is of another process. */
export function comparedModel(names: readonly string[]): ComparedModel | null {
  const held = sessionModel() ? modelForLog(names) : null, own = held && drawnModel(held.name, held.text, names, held);
  return own ? { own, out: left === modelKey(own), checked: checks.has(modelKey(own)) } : null;
}
