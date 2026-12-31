// Round LM-C109: rules every case should keep, and the cases that break them.
// An auditor or a process owner asks "was anything paid before it was
// approved", "did the same person enter and approve it", "do invoices over
// 10,000 have a second approval", "is one paid twice". Each took a filter
// under its technical name (the four-eyes one an "LTL predicate"), one at a
// time, and none of it stayed. The rules are set once, on Rules, in words;
// each says how many cases keep it and which do not, also in the report.
//
// As with the targets (case-target.ts) a case still running when the log ends
// has not broken a rule yet that it can still keep: it is not counted.

import { useSyncExternalStore } from "react";
import { amountValues } from "./case-amounts";
import { columnLabel, countTarget, MET, MISSED, NOT_FOR, OPEN, RUNNING, type TargetCount } from "./case-target";
import { NO_VALUE } from "./case-columns";
import type { FlatCases } from "./flat-cases";
import { firstCell } from "./lean-cases";
import { numbersOf } from "./number-list";
import { inChunks, type Slices } from "./slices";
import { listParts, listSeparator } from "./attribute-breakdown";
import { readStored, writeStored } from "./storage";
import type { Trace } from "./types";

/**
 * before: `b` only after `a`. has: every case has `a`. after: after `a` comes `b`. people: `a` and `b` by different
 * people. never: not both `a` and `b`. once: `a` at most once. unlike: no two cases with the same values in `columns`.
 * Round RL: model: what a drawing of the process says (model-rules.ts): `a` in words, `b` the cases that do not keep to it;
 * never set by hand, and its cases are found there.
 */
export type RuleKind = "before" | "has" | "after" | "people" | "never" | "once" | "unlike" | "model";
export const RULE_KINDS: readonly RuleKind[] = ["before", "has", "after", "people", "never", "once", "unlike"];
export const TWO_STEPS: ReadonlySet<RuleKind> = new Set(["before", "after", "people", "never"]);

/**
 * Which cases a rule is for: those with `value` in a column ("case:Site", "event:Amount"), or an amount from it on or below it.
 * Round LM-C193: or, of a column of lists ("laptop; access"), those that hold it among others or lack it; `list` is what stands between two.
 */
export type RuleTest = "is" | "not" | "from" | "below" | "holds" | "lacks";
export interface RuleWhen { column: string; test: RuleTest; value: string; list?: string; }

/** A rule as set; one with a step, a column or a value still to be picked is not in effect. */
export interface CaseRule { kind: RuleKind; a: string; b: string; columns?: readonly string[]; when?: RuleWhen; }

export const MOST_RULES = 20;
const MOST_COLUMNS = 4;
const TESTS: readonly RuleTest[] = ["is", "not", "from", "below", "holds", "lacks"];
/** The tests an amount is given for; the others name a value. */
export const byAmount = (test: RuleTest): boolean => test === "from" || test === "below";
export const byItem = (test: RuleTest): boolean => test === "holds" || test === "lacks";

/** A number as typed ("10000", "10,000", "2.5"), NaN for anything else. */
export function ruleNumber(text: string): number {
  const plain = text.trim().replace(/^([+-]?\d{1,3})((?:,\d{3})+)(?=\.|$)/, (_, first: string, rest: string) => first + rest.replaceAll(",", ""));
  return /^[+-]?(?:\d+\.?\d*|\.\d+)$/.test(plain) ? Number(plain) : NaN;
}

const whenReady = (when: RuleWhen | undefined) => !when || when.column !== "" && when.value !== "" && (byItem(when.test) ? !!when.list : !byAmount(when.test) || !Number.isNaN(ruleNumber(when.value)));
export const ruleReady = ({ kind, a, b, columns, when }: CaseRule): boolean =>
  whenReady(when) && (kind === "unlike" ? (columns?.length ?? 0) > 0 : a !== "" && (!TWO_STEPS.has(kind) || b !== "" && (a !== b || kind === "after")));
export const sameRule = (x: CaseRule, y: CaseRule): boolean => ruleKey(x) === ruleKey(y);
export const ruleKey = ({ kind, a, b, columns, when }: CaseRule): string => JSON.stringify(kind === "unlike" ? [kind, [...columns ?? []].sort(), when?.column, when?.test, when?.value]
  : [kind, ...(TWO_STEPS.has(kind) || kind === "model" ? kind === "people" || kind === "never" ? [a, b].sort() : [a, b] : [a]), when?.column, when?.test, when?.value]);

/** A list of stored rules, without what cannot be read. */
export function readRules(value: unknown): CaseRule[] {
  return (Array.isArray(value) ? value as Partial<CaseRule>[] : []).flatMap((rule): CaseRule[] => {
    if (typeof rule !== "object" || rule === null || !RULE_KINDS.includes(rule.kind!)) return [];
    const { kind, a, b, columns, when } = rule;
    const names = Array.isArray(columns) ? columns.filter((name): name is string => typeof name === "string").slice(0, MOST_COLUMNS) : [];
    return [{ kind: kind!, a: typeof a === "string" ? a : "", b: typeof b === "string" ? b : "", ...(kind === "unlike" ? { columns: names } : {}),
      ...(when && typeof when.column === "string" && typeof when.value === "string" && TESTS.includes(when.test) ? { when: { column: when.column, test: when.test, value: when.value, ...(typeof when.list === "string" ? { list: when.list } : {}) } } : {}) }];
  }).slice(0, MOST_RULES);
}

const KEY = "minera.caseRules", OTHER_LOGS = 20;
interface Stored { log: string; rules: readonly CaseRule[]; }

let current: readonly Stored[] | undefined;
const listeners = new Set<() => void>(), NONE: readonly CaseRule[] = [];
function snapshot(): readonly Stored[] {
  if (current) return current;
  try {
    const value = JSON.parse(readStored(KEY) ?? "[]") as unknown;
    current = (Array.isArray(value) ? value as Partial<Stored>[] : []).flatMap((item) => { const rules = typeof item?.log === "string" ? readRules(item.rules) : []; return rules.length ? [{ log: item.log!, rules }] : []; });
  } catch { current = []; }
  return current;
}
const subscribe = (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; };

export function setCaseRules(log: string, rules: readonly CaseRule[]): void {
  current = [...(rules.length ? [{ log, rules }] : []), ...snapshot().filter((other) => other.log !== log)].slice(0, OTHER_LOGS);
  writeStored(KEY, JSON.stringify(current));
  for (const listener of listeners) listener();
}
/** Forgets the rules read so far (tests start each case from storage). */
export function resetCaseRules(): void { current = undefined; }
export const caseRulesOf = (log: string): readonly CaseRule[] => snapshot().find((other) => other.log === log)?.rules ?? NONE;
/** The rules set on `log` and their setter, the same in every view. */
export function useCaseRules(log: string): [readonly CaseRule[], (next: readonly CaseRule[]) => void] {
  const all = useSyncExternalStore(subscribe, snapshot, snapshot);
  return [all.find((other) => other.log === log)?.rules ?? NONE, (next) => setCaseRules(log, next)];
}

/** A log opened to be compared with the one before it is held to the same rules. */
export function carryCaseRules(from: string, to: string): void { if (caseRulesOf(from).length && !caseRulesOf(to).length) setCaseRules(to, caseRulesOf(from)); }

/** The rules with their steps by the names they have now: `follow` gives a step's names after a rename (several where a merge was taken back: the rule keeps the old name). */
export function followRules(rules: readonly CaseRule[], follow: (name: string) => readonly string[]): readonly CaseRule[] {
  const one = (name: string) => { const found = name ? follow(name) : []; return found.length === 1 ? found[0] : name; };
  return rules.some(({ a, b }) => one(a) !== a || one(b) !== b) ? rules.map((rule) => ({ ...rule, a: one(rule.a), b: one(rule.b) })) : rules;
}

const list = (names: readonly string[]) => names.length < 2 ? names.join("") : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
const numberWords = (text: string) => ruleNumber(text).toLocaleString("en-US", { maximumFractionDigits: 6 });
/** "where Site is “Lyon”", "where Amount is 10,000 or more". */
export function whenWords({ column, test, value }: RuleWhen): string {
  const name = columnLabel(column);
  return byItem(test) ? `where ${name} ${test === "holds" ? "holds" : "does not hold"} “${value}”` : test === "from" ? `where ${name} is ${numberWords(value)} or more` : test === "below" ? `where ${name} is below ${numberWords(value)}` : `where ${name} is ${test === "not" ? "not " : ""}“${value}”`;
}

/** The rule in words: "“Paid” only after “Approved”, where Amount is 10,000 or more". */
export function ruleWords({ kind, a, b, columns, when }: CaseRule): string {
  if (kind === "model") return a;
  const said = kind === "before" ? `“${b}” only after “${a}”` : kind === "has" ? `Every case has “${a}”` : kind === "after" ? a === b ? `“${a}” is done again` : `After “${a}” comes “${b}”`
    : kind === "people" ? `“${a}” and “${b}” by different people` : kind === "never" ? `Never both “${a}” and “${b}”` : kind === "once" ? `“${a}” at most once`
      : `No two cases with the same ${list((columns ?? []).map(columnLabel))}`;
  return when ? `${said}, ${whenWords(when)}` : said;
}

/** The cases that break it, in words, as the filters name them. */
export function brokenWords({ kind, a, b, columns, when }: CaseRule): string {
  if (kind === "model") return b;
  const said = kind === "before" ? `“${b}” without “${a}” before it` : kind === "has" ? `no “${a}”` : kind === "after" ? `“${a}” and no “${b}” after it`
    : kind === "people" ? `“${a}” and “${b}” by the same person` : kind === "never" ? `both “${a}” and “${b}”` : kind === "once" ? `“${a}” more than once`
      : `the same ${list((columns ?? []).map(columnLabel))} as another`;
  return `cases with ${said}${when ? `, ${whenWords(when)}` : ""}`;
}

/** Of a case that breaks a rule of order: the step was never done, or came later. */
export const WITHOUT = 1, LATER = 2;

export interface RuleResult {
  rule: CaseRule;
  /** MET, MISSED, OPEN or NOT_FOR for each case of the table, as a target's. */
  met: Int8Array;
  kept: TargetCount;
  /** The cases that break it, in log order. */
  broken: readonly number[];
  /** Of a rule of order (before): WITHOUT or LATER for each case that breaks it. */
  how: Uint8Array | null;
  /** Of `unlike`: the cases each of those broken shares its values with, by index, itself included. */
  groups: ReadonlyMap<number, readonly number[]> | null;
  /** The log does not have a step or column the rule names. */
  missing: string | null;
  /** Cases already under way when the log starts and without the step they should have had by then: not counted. */
  cut: number;
}

/** A case's value in a column: the first one given ("case:" of the case, "event:" of its rows). */
export function caseText(trace: Trace, id: string): string {
  const key = columnLabel(id);
  if (id.startsWith("case:")) return trace.attributes?.[key]?.trim() ?? "";
  return firstCell(trace, key)?.trim() ?? "";
}

/** Round LM-C193: the items of a column whose values are lists, the most frequent first, and what stands between two; null of any other column. */
export function listedItems(traces: readonly Trace[], id: string): { list: string; items: string[] } | null {
  const texts = new Map<string, number>(), items = new Map<string, number>();
  for (const trace of traces) { const text = caseText(trace, id); if (text) texts.set(text, (texts.get(text) ?? 0) + 1); }
  const list = listSeparator([...texts]);
  if (list === null) return null;
  for (const [text, cases] of texts) for (const item of listParts(text, list)) items.set(item, (items.get(item) ?? 0) + cases);
  return { list, items: [...items].sort(([a, x], [b, y]) => y - x || (a < b ? -1 : 1)).map(([item]) => item) };
}

/** For which cases a rule is; null for all of them. Without the traces (a log kept as a table), by the columns the table has. */
function* whenSlices(when: RuleWhen | undefined, traces: readonly Trace[] | null, table: FlatCases): Slices<Uint8Array | null> {
  if (!when) return null;
  const size = table.ids.length, text = (index: number) => traces ? caseText(traces[index], column) : "", holds = new Uint8Array(size), { column, test, value } = when;
  const known = table.columns?.get(column), place = known?.values.indexOf(value);
  if (test === "from" || test === "below") {
    const bound = ruleNumber(value), amount = table.amounts?.columns.find((item) => item.id === column), numbers = amount && amountValues(amount, { how: "last" });
    yield* inChunks(size, (from, to) => { for (let index = from; index < to; index++) { const own = numbers ? numbers[index] : ruleNumber(known ? valueIn(known, index) : text(index)); holds[index] = test === "from" ? Number(own >= bound) : Number(own < bound); } });
    return holds;
  }
  if (byItem(test)) {
    const read = new Map<string, boolean>(), among = (own: string) => { let has = read.get(own); if (has === undefined) read.set(own, has = listParts(own, when.list!).includes(value)); return has; };
    yield* inChunks(size, (from, to) => { for (let index = from; index < to; index++) { const own = known ? valueIn(known, index) : text(index); holds[index] = Number(own !== "" && among(own) === (test === "holds")); } });
    return holds;
  }
  yield* inChunks(size, (from, to) => { for (let index = from; index < to; index++) {
    const own = known ? known.of[index] === place : text(index) === value, any = known ? known.of[index] !== NO_VALUE : text(index) !== "";
    holds[index] = Number(test === "is" ? own : any && !own);
  } });
  return holds;
}

/** A case's value in a column of the table; "" without one. */
const valueIn = ({ values, of }: { values: readonly string[]; of: ArrayLike<number> }, index: number) => of[index] === NO_VALUE ? "" : values[of[index]];

/** Whether a column the rule names is in the log: read from its first cases. */
const hasColumn = (traces: readonly Trace[], id: string) => traces.some((trace) => caseText(trace, id) !== "");

/** What a rule asks for that the log does not have. */
function missingIn({ kind, a, b, columns, when }: CaseRule, traces: readonly Trace[] | null, { names, columns: held, amounts, people }: FlatCases): string | null {
  const steps = kind === "unlike" ? [] : TWO_STEPS.has(kind) ? [a, b] : [a];
  // A step no case has is broken by all of them where each should have it, and says so itself.
  const step = steps.find((name) => !names.includes(name));
  if (step !== undefined) return `“${step}”`;
  const column = [...(kind === "unlike" ? columns ?? [] : []), ...(when ? [when.column] : [])].find((id) => traces ? !hasColumn(traces, id) : !held?.has(id) && !amounts?.columns.some((item) => item.id === id));
  return column !== undefined ? columnLabel(column) : !traces && kind === "people" && !people ? "Who did the steps" : null;
}

/**
 * How each case does against each rule. `running` as targetResultSlices has it; `cut`: the cases already under way when
 * the log starts: a step they lack may have been done before. Round LM-C110: without `traces`, for the cases of a log
 * kept as a table (flat-cases.ts), all but the rules that no value may come twice (`inTables`).
 */
export function* ruleResultSlices(traces: readonly Trace[] | null, table: FlatCases, running: Uint8Array, rules: readonly CaseRule[], cut: readonly string[] | Uint8Array = traces ? [] : table.begun ?? []): Slices<RuleResult[]> {
  const results: RuleResult[] = [], cutIds = cut instanceof Uint8Array ? null : new Set(cut), begun = cut instanceof Uint8Array ? cut : numbersOf(Uint8Array, table.ids, (id) => Number(cutIds!.has(id)));
  for (const rule of rules) if (ruleReady(rule) && (traces || inTables(rule))) results.push(yield* ruleResult(rule, traces, table, running, begun));
  return results;
}

/** Whether a rule can be read off a log kept as a table: its documents' numbers are not kept. */
export const inTables = ({ kind }: CaseRule): boolean => kind !== "unlike";

function* ruleResult(rule: CaseRule, traces: readonly Trace[] | null, table: FlatCases, running: Uint8Array, begun: Uint8Array): Slices<RuleResult> {
  const { kind } = rule, { names, offsets, steps, ends, starts } = table, size = table.ids.length, met = new Int8Array(size).fill(NOT_FOR);
  const how = kind === "before" ? new Uint8Array(size) : null, missing = missingIn(rule, traces, table);
  let cut = 0;
  const done = (groups: RuleResult["groups"] = null): RuleResult => { const broken: number[] = []; met.forEach((did, index) => { if (did === MISSED) broken.push(index); }); return { rule, met, kept: countTarget({ met }), broken, how, groups, missing, cut }; };
  if (missing !== null) return done();
  const holds = yield* whenSlices(rule.when, traces, table);
  if (kind === "unlike") return done(yield* alikeSlices(rule.columns!, traces!, holds, met));
  const a = names.indexOf(rule.a), b = names.indexOf(rule.b);
  yield* inChunks(size, (from, to) => {
    for (let index = from; index < to; index++) {
      if (holds && !holds[index]) continue;
      if (kind === "people") { met[index] = traces ? samePerson(traces[index], a, b) : samePersonIn(table, index, a, b); continue; }
      // The first and last time at each step, with its place where no time tells.
      let timesA = 0, timesB = 0, firstA = -1, lastA = -1, firstB = -1, lastB = -1;
      for (let at = offsets[index]; at < offsets[index + 1]; at++) {
        if (steps[at] === a) { timesA++; if (firstA < 0) firstA = at; lastA = at; }
        if (steps[at] === b) { timesB++; if (firstB < 0) firstB = at; lastB = at; }
      }
      const open = running[index] === RUNNING;
      if (!timesA && begun[index] && (kind === "has" || kind === "before" && timesB)) cut++;
      else if (kind === "has") met[index] = timesA ? MET : open ? OPEN : MISSED;
      else if (kind === "once") { if (timesA) met[index] = timesA > 1 ? MISSED : MET; }
      else if (kind === "never") { if (timesA || timesB) met[index] = timesA && timesB ? MISSED : MET; }
      else if (kind === "after") {
        if (!timesA) continue;
        const later = a === b ? timesA > 1 : timesB > 0 && !comesBefore(lastB, lastA, ends, ends);
        met[index] = later ? MET : open ? OPEN : MISSED;
      } else if (timesB) {
        if (!timesA) { met[index] = MISSED; how![index] = WITHOUT; }
        // Where a step has a start, it must not start before the other one is done.
        else if (comesBefore(firstB, firstA, starts, ends)) { met[index] = MISSED; how![index] = LATER; }
        else met[index] = MET;
      }
    }
  });
  return done();
}

/** Whether the step at `x` comes before the one at `y`: by their times, those at the same time not; by their order where one has none. */
function comesBefore(x: number, y: number, startsOf: Float64Array | null, ends: Float64Array): boolean {
  const own = startsOf && !Number.isNaN(startsOf[x]) ? startsOf[x] : ends[x], other = ends[y];
  return Number.isNaN(own) || Number.isNaN(other) ? x < y : own < other;
}

const plainName = (name: string | undefined) => name?.trim().toLowerCase() ?? "";
/** Whoever did both steps of a case, as written; "" for nobody. */
export function personOfBoth(trace: Trace, a: number, b: number): string {
  let first: Set<string> | null = null;
  for (const { activity, resource } of trace.events) if (activity === a && resource) (first ??= new Set()).add(plainName(resource));
  if (first) for (const { activity, resource } of trace.events) if (activity === b && resource && first.has(plainName(resource))) return resource;
  return "";
}
function samePerson(trace: Trace, a: number, b: number): number {
  let one = false, other = false;
  for (const { activity, resource } of trace.events) if (resource) { if (activity === a) one = true; if (activity === b) other = true; }
  return !one || !other ? NOT_FOR : personOfBoth(trace, a, b) ? MISSED : MET;
}

/** The same of a log kept as a table. */
function samePersonIn({ offsets, steps, people }: FlatCases, index: number, a: number, b: number): number {
  const first = new Set<number>(), second = new Set<number>(), { of } = people!;
  for (let at = offsets[index]; at < offsets[index + 1]; at++) if (of[at] >= 0) { if (steps[at] === a) first.add(of[at]); if (steps[at] === b) second.add(of[at]); }
  return !first.size || !second.size ? NOT_FOR : [...first].some((who) => second.has(who)) ? MISSED : MET;
}

/** Marks the cases whose values in `columns` another case has too, and which those are. */
function* alikeSlices(columns: readonly string[], traces: readonly Trace[], holds: Uint8Array | null, met: Int8Array): Slices<ReadonlyMap<number, readonly number[]>> {
  const groups = new Map<string, number[]>(), shared = new Map<number, readonly number[]>();
  yield* inChunks(traces.length, (from, to) => {
    for (let index = from; index < to; index++) {
      if (holds && !holds[index]) continue;
      const values = columns.map((id) => caseText(traces[index], id).toLowerCase());
      if (values.some((value) => value === "")) continue;
      met[index] = MET;
      const key = values.join("\u0000"), group = groups.get(key);
      if (group) group.push(index); else groups.set(key, [index]);
    }
  });
  for (const group of groups.values()) if (group.length > 1) for (const index of group) { met[index] = MISSED; shared.set(index, group); }
  return shared;
}
