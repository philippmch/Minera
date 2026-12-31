// Round RT: how many cases do all a model says.
//
// "Every case does what the model says, as far as it has come" stood at the top of a purchasing policy's check, and two screens
// further down that 902 orders above 5,000 EUR had no quotes, 200 above 10,000 no approval and 15 above 50,000 none of the board.
// The headline knew the steps and their order only. A model that says who needs an approval, within how many days and by whom is
// kept to by those that do all of this, so the first line counts them, and what the others do otherwise stands below it, all of it.
import { MET, MISSED, NOT_FOR, OPEN, RUNNING } from "./case-target";
import type { RuleResult } from "./case-rules";
import { asRule, type CheckedCases, type ModelCheck, type TablesBesides } from "./model-check";
import { astrayShort, choiceRule, strayCaseWords, type ChoiceTaken } from "./model-choices";
import { deadlineName, deadlineRule, setAside, type DeadlineKept } from "./model-deadlines";
import { ruleAside, saidRuleName, type ModelRuleKept } from "./model-said-rules";
import type { LogCases } from "./over-time";
import type { OwnModel } from "./own-model";
import { shareText } from "./share-words";

/** What a model says besides its steps, and how the cases keep to it. */
export interface Held { choices: readonly ChoiceTaken[]; times: readonly DeadlineKept[]; rules: readonly ModelRuleKept[]; }
export type HeldKind = "choice" | "time" | "rule";
/** One thing of a kind that cases do not keep to: `says`: what a case does instead. */
export interface HeldItem { name: string; cases: readonly number[]; says?: (index: number) => string; }
export interface HeldPart { kind: HeldKind; cases: readonly number[]; /** Broken most first. */ items: readonly HeldItem[]; }
export interface ModelVerdict {
  /** As a check counts them: cases that do all of it, and those still running that have so far. */
  cases: number; through: number; waiting: number;
  /** Cases that take the steps as the model has them, whatever else they do. */
  steps: number;
  /** What the model says besides its steps, whether or not all keep to it. */
  asks: readonly HeldKind[];
  parts: readonly HeldPart[];
  /** Cases that break anything but the steps. */
  besides: Uint8Array;
  /** All of it as one rule. */
  result: RuleResult;
}

/** What is not set aside by hand and says something of the cases. */
export function heldTo(own: Pick<OwnModel, "columns">, { choices, times, rules }: Held): Held {
  return { choices: choices.filter(({ choice, rule, kept }) => rule && kept.length && !choice.clock), times: times.filter((one) => !setAside(own, one)), rules: rules.filter((one) => !ruleAside(own, one) && one.result.missing === null && one.unknown === undefined && !one.onePerson && one.result.kept.met + one.result.kept.missed > 0) };
}

/** Every case held to the steps, the choices, the times and the rules of a model; null where it says nothing but its steps. */
export function modelVerdict(own: Pick<OwnModel, "columns">, held: Held, { check, found }: { check: ModelCheck; found: CheckedCases }, cases: Pick<LogCases, "table" | "running">): ModelVerdict | null {
  const { choices, times, rules } = heldTo(own, held), all: { kind: HeldKind; item: HeldItem; met: ArrayLike<number> }[] = [
    ...choices.flatMap((one) => { const { met } = choiceRule(one), says = (index: number) => strayCaseWords(one, index), called = new Map<string, number[]>(); for (const { way, broken } of one.kept) { const name = astrayShort(one.choice, way), held_ = called.get(name); if (held_) held_.push(...broken); else called.set(name, [...broken]); } return [...called].map(([name, of]) => ({ kind: "choice" as const, item: { name, cases: [...new Set(of)].sort((a, b) => a - b), says }, met })); }),
    ...times.map((one) => { const { met, broken } = deadlineRule(one, cases); return { kind: "time" as const, item: { name: deadlineName(one.deadline).replace(/\.$/, ""), cases: [...broken].sort((a, b) => a - b) }, met }; }),
    ...rules.map((one) => ({ kind: "rule" as const, item: { name: saidRuleName(one), cases: one.result.broken }, met: one.result.met })),
  ];
  if (!all.length) return null;
  const { met: steps } = asRule(found), met = new Int8Array(steps.length), besides = new Uint8Array(steps.length), broken: number[] = [];
  let through = 0, waiting = 0;
  for (let index = 0; index < met.length; index++) {
    let open = steps[index] === OPEN;
    for (const { met: own_ } of all) { if (own_[index] === MISSED) besides[index] = 1; else if (own_[index] === OPEN && cases.running[index] === RUNNING) open = true; }
    // A case whose steps could not be looked at is not counted, as the check does not count it.
    const how = steps[index] === NOT_FOR ? NOT_FOR : steps[index] === MISSED || besides[index] ? MISSED : open ? OPEN : MET;
    met[index] = how;
    if (how === MET) through++; else if (how === OPEN) waiting++; else if (how === MISSED) broken.push(index);
  }
  const parts = (["choice", "time", "rule"] as const).flatMap((kind): HeldPart[] => {
    const items = all.flatMap((one) => one.kind === kind && one.item.cases.length ? [one.item] : []).sort((a, b) => b.cases.length - a.cases.length);
    return items.length ? [{ kind, items, cases: [...new Set(items.flatMap(({ cases: own_ }) => own_))].sort((a, b) => a - b) }] : [];
  }).sort((a, b) => b.cases.length - a.cases.length);
  return { cases: check.cases, through, waiting, steps: check.through + check.waiting, asks: [...new Set(all.map(({ kind }) => kind))], parts, besides, result: { rule: { kind: "has", a: "", b: "" }, met, kept: { met: through, missed: broken.length }, broken, how: null, groups: null, missing: null, cut: 0 } };
}

const count = (value: number) => value.toLocaleString("en-US");
const listed = (words: readonly string[]) => words.length > 1 ? `${words.slice(0, -1).join(", ")} and ${words.at(-1)}` : words[0];
const ASKS: Record<HeldKind, string> = { choice: "choices", time: "times", rule: "rules" };
export const HELD_WORDS: Record<HeldKind, string> = { choice: "They go another way at a choice than the model says", time: "They do not keep to a time the model gives", rule: "They break a rule the model gives" };
/** "its steps, its choices and its times". */
export const asksWords = ({ asks }: Pick<ModelVerdict, "asks">): string => listed(["steps", ...asks.map((kind) => ASKS[kind])].map((words) => `its ${words}`));

/** "79% of the cases do what the model says", and how many the others are; as checkWords says it of the steps alone. */
export function verdictWords(verdict: Pick<ModelVerdict, "cases" | "through" | "waiting" | "steps" | "asks">): { head: string; line: string } {
  const { cases, through, waiting, steps } = verdict, all = asksWords(verdict), others = cases - through - waiting, still = waiting ? `${count(waiting)} more ${waiting === 1 ? "is probably still running and has" : "are probably still running and have"} kept to it so far` : "";
  const start = `${count(through)} of ${count(cases)} ${cases === 1 ? "case" : "cases"} ${through === 1 ? "keeps" : "keep"} to ${all}`;
  if (!others) return { head: `Every case does what the model says${waiting ? ", as far as it has come" : ""}`, line: waiting ? `${start}; ${still}.` : `${cases === 1 ? "The one case keeps" : `All ${count(cases)} cases keep`} to ${all}.` };
  const rest = `The other ${count(others)} ${others === 1 ? "does" : "do"} not`;
  return { head: through ? `${shareText(through, cases)} of the cases do what the model says` : "No case does all the model says", line: `${start}${still ? `; ${still}` : ""}. ${steps === cases ? `${rest}, though every case takes the steps as the model has them:` : `${rest}:`}` };
}
/** "“Orders above 5,000 EUR?” (902 cases) and “Above 50,000 EUR?” (15)". */
export function heldPartWords({ items }: HeldPart): string {
  const [first, second] = items, more = items.length - 2;
  if (!second) return first.name;
  return `${more > 0 ? "most often " : ""}${first.name} (${count(first.cases.length)} ${first.cases.length === 1 ? "case" : "cases"}) and ${second.name} (${count(second.cases.length)})${more > 0 ? `; ${count(more)} more` : ""}`;
}

const CASE_WORDS: Record<HeldKind, (name: string) => string> = { choice: (name) => `another way at ${name}`, time: (name) => `not in the time for ${name}`, rule: (name) => `breaks ${name}` };
/** What each case does otherwise besides its steps, by its place in the log. */
export function heldCaseWords({ parts }: Pick<ModelVerdict, "parts">): Map<number, string[]> {
  const said = new Map<number, string[]>();
  for (const { kind, items } of parts) for (const { name, cases, says } of items) for (const index of cases) { const words = says ? says(index) : CASE_WORDS[kind](name), own = said.get(index); if (own) own.push(words); else said.set(index, [words]); }
  return said;
}

/** The same for the tables of the check (model-check.ts). */
export const verdictTables = (verdict: ModelVerdict): TablesBesides => ({ through: verdict.through, waiting: verdict.waiting, broken: verdict.result.broken, says: heldCaseWords(verdict),
  lines: verdict.parts.flatMap(({ kind, items }) => items.map(({ name, cases }) => ({ words: HELD_WORDS[kind].replace(/^They (.)/u, (_, first: string) => first.toUpperCase()), name, cases: cases.length }))) });
