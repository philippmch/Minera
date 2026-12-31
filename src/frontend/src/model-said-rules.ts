// Round RP: the rules a model says beside its steps (said-rules.ts), held against the cases.
//
// The page Rules has held cases to such rules since LM-C109, once somebody set them there. What a procedure says of them is known
// the moment it is pasted: who may not do both, what comes only after what, what is never done twice.
import { brokenWords, LATER, ruleResultSlices, WITHOUT, type CaseRule, type RuleResult } from "./case-rules";
import { countTarget, MISSED, NOT_FOR, OPEN } from "./case-target";
import { ruleTables, smallShare } from "./broken-rules";
import { numbersSaid } from "./choice-words";
import type { FlatCases } from "./flat-cases";
import type { LogClock } from "./log-clock";
import { namedColumns, saidValues, stepWords, type SaidValues } from "./for-whom";
import { casesSaid } from "./model-choices";
import { valueColumn } from "./model-deadlines";
import type { OwnModel } from "./own-model";
import { onlyWords, ruleLine, saidRuleWords, type SaidRule } from "./said-rules";
import type { SheetTable } from "./sheet-export";
import type { Slices } from "./slices";
import type { Trace } from "./types";

export interface ModelRuleKept {
  /** For what is set aside by hand, as a time's is. */
  id: string;
  said: SaidRule;
  result: RuleResult;
  /** Cases without the first of two steps, where most have none and it is not asked of them. */
  without: number;
  /** "Old Town" is no value of the log: the rule is held against all cases. */
  unknown?: string;
  /** Round RT: of which cases it is asked, as the log says it: "Amount EUR of over 10,000". */
  whom?: string;
  /** The log names one and the same person at every step of its cases. */
  onePerson?: true;
}

/** Holds the cases to each rule of the model. `begun`: cases already under way when the log starts. */
export function* modelSaidRulesSlices(own: Pick<OwnModel, "rules">, { table, running }: { table: FlatCases; running: Uint8Array }, begun: Uint8Array | readonly string[] = table.begun ?? []): Slices<ModelRuleKept[]> {
  const found: ModelRuleKept[] = [], one = !!own.rules?.some(({ rule: { kind } }) => kind === "people") && onePersonCases(table);
  for (const said of own.rules ?? []) {
    const amount = said.only !== undefined && numbersSaid(said.only) ? casesSaid(said.only, table) : null;
    if (amount) {
      const [every] = yield* ruleResultSlices(null, table, running, [said.rule], begun);
      if (every) found.push({ id: ruleLine(said), said, whom: amount.words, ...(said.loose ? loosened(heldWhere(every, (index) => amount.is[index] === 1)) : { result: heldWhere(every, (index) => amount.is[index] === 1), without: 0 }), ...(one && said.rule.kind === "people" ? { onePerson: true as const } : {}) });
      continue;
    }
    const column = said.only === undefined ? null : valueColumn([said.only], table.columns), value = column?.at.get(said.only!), spoken = said.only === undefined || value !== undefined ? undefined : saidValues(said.only, namedColumns(table), stepWords(table.names))[0];
    const rule: CaseRule = column && value !== undefined ? { ...said.rule, when: { column: column.id, test: "is", value: column.values[value] } } : spoken?.values.length === 1 ? { ...said.rule, when: { column: spoken.id, test: "is", value: spoken.values[0] } } : said.rule;
    const [every] = yield* ruleResultSlices(null, table, running, [rule], begun), result = every && spoken && spoken.values.length > 1 ? heldFor(every, table, spoken) : every;
    if (result) found.push({ id: ruleLine(said), said, ...(said.loose ? loosened(result) : { result, without: 0 }), ...(said.only !== undefined && value === undefined && !spoken ? { unknown: said.only } : {}), ...(one && said.rule.kind === "people" ? { onePerson: true as const } : {}) });
  }
  return found;
}

/** Round RS: a rule that is for several values of a column, "not for emergency changes". A case the log says nothing of is held to none. */
function heldFor(result: RuleResult, { columns }: FlatCases, { id, values }: SaidValues): RuleResult {
  const column = columns?.get(id), these = new Set(values.map((value) => column?.values.indexOf(value)));
  return column ? heldWhere(result, (index) => these.has(column.of[index])) : result;
}
function heldWhere(result: RuleResult, for_: (index: number) => boolean): RuleResult {
  const met = result.met.slice();
  for (let index = 0; index < met.length; index++) if (!for_(index)) met[index] = NOT_FOR;
  return { ...result, met, kept: countTarget({ met }), broken: result.broken.filter(for_) };
}

/** Whether nearly every case has one name at all its steps: "Recruiter" is who answers for the case, not who did each step. */
function onePersonCases({ offsets, people }: FlatCases): boolean {
  let several = 0, alone = 0;
  for (let index = 0; people && index + 1 < offsets.length; index++) {
    let first = -1, more = false, other = false;
    for (let at = offsets[index]; at < offsets[index + 1]; at++) { const who = people.of[at]; if (who < 0) continue; if (first < 0) first = who; else { more = true; if (who !== first) other = true; } }
    if (other) several++; else if (more) alone++;
  }
  return alone > 0 && alone >= 19 * several;
}

/** "Price differences must be settled before payment" asks nothing of the cases that have none, where these are most of them. */
function loosened(result: RuleResult): { result: RuleResult; without: number } {
  const { how, broken, kept } = result, lack = how ? broken.filter((index) => how[index] === WITHOUT) : [];
  if (lack.length * 2 <= kept.met + kept.missed) return { result, without: 0 };
  const met = result.met.slice();
  for (const index of lack) met[index] = NOT_FOR;
  return { result: { ...result, met, kept: countTarget({ met }), broken: broken.filter((index) => how![index] !== WITHOUT) }, without: lack.length };
}

export const ruleAside = ({ columns }: Pick<OwnModel, "columns">, { id }: Pick<ModelRuleKept, "id">): boolean => columns?.get(id) === "";

const count = (value: number) => value.toLocaleString("en-US");
const cases = (value: number) => `${count(value)} ${value === 1 ? "case" : "cases"}`;

/** "“Permit issued” only after “Heritage review”, for District “Old Town”". */
export function saidRuleName({ said, unknown, result: { rule: { when } } }: ModelRuleKept): string { return `${saidRuleWords(said)}${when ? `, for ${when.column.slice(when.column.indexOf(":") + 1)} “${when.value}”` : said.only !== undefined && unknown === undefined ? `, ${onlyWords(said.only)}` : ""}`; }

/** What the cases do about it: `broken` where some do not keep to it, `line` what else there is to say. */
export function saidRuleWordsOf({ said: { rule: { kind, a, b } }, result, without, unknown, onePerson, whom }: ModelRuleKept): { broken: string | null; line: string } {
  const { kept: { met, missed }, how, broken, missing, cut } = result, all = met + missed, share = smallShare(missed, all), one = missed === 1, lines: string[] = [];
  const open = result.met.reduce((sum, own) => sum + Number(own === OPEN), 0), later = how ? broken.filter((index) => how[index] === LATER).length : 0, never = missed - later;
  let wrong: string | null = null;
  if (missing !== null) return { broken: null, line: kind === "people" ? "The log does not say who did the steps, so this cannot be told." : `${missing} is not among the cases shown.` };
  if (missed) {
    if (kind === "people") wrong = `In ${count(missed)} of ${cases(all)} (${share}) the same person does both.`;
    else if (kind === "before") { wrong = `${count(missed)} of ${cases(all)} (${share}) ${one ? "comes" : "come"} to “${b}” without “${a}” before it.`; if (later && never) lines.push(`${count(never)} never ${never === 1 ? "has" : "have"} it, ${count(later)} only later.`); else lines.push(later ? `${one ? "It has" : "They have"} it later.` : `${one ? "It never has" : "They never have"} it.`); }
    else if (kind === "never") wrong = `${count(missed)} of ${cases(all)} (${share}) ${one ? "has" : "have"} both.`;
    else if (kind === "once") wrong = `${count(missed)} of ${cases(all)} (${share}) ${one ? "has" : "have"} it more than once.`;
    else if (kind === "has") wrong = `${count(missed)} of ${cases(all)} (${share}) ${one ? "does" : "do"} not have it.`;
    else wrong = `${count(missed)} of ${cases(all)} (${share}) ${one ? "does" : "do"} not keep to it.`;
  } else lines.push(all ? all === 1 ? "The one case it is for keeps to it." : `All ${cases(all)} it is for keep to it.` : kind === "people" ? "No case has both steps done by somebody named." : kind === "before" ? `No case comes to ${without ? "both" : `“${b}”`}.` : "No case is one it is for.");
  if (whom) lines.push(`Asked of the cases with ${whom}.`);
  if (without) lines.push(`${cases(without)} without “${a}” ${without === 1 ? "is" : "are"} not counted.`);
  if (open) lines.push(`${count(open)} still running ${open === 1 ? "is" : "are"} not counted.`);
  if (cut) lines.push(`${count(cut)} already under way when the log starts ${cut === 1 ? "is" : "are"} not counted.`);
  if (unknown !== undefined) lines.push(numbersSaid(unknown) ? `No column of the log says which cases are “${unknown}”, so it is asked of all cases.` : `“${unknown}” is no value of the log, so it is asked of all cases.`);
  if (onePerson && missed) lines.push("But the log names the same person at every step of a case: that may be who answers for the case, not who did each step.");
  else if (missed * 2 > all) lines.push("Most cases do not keep to it: it may be meant in another way than it is read here.");
  return { broken: wrong, line: lines.join(" ") };
}
/** The cases that break it, as the filters name them. */
export const saidRulePicked = ({ result: { rule } }: ModelRuleKept): string => brokenWords(rule);

export function saidRuleTables(kept: readonly ModelRuleKept[], traces: readonly Trace[], table: FlatCases, clock: LogClock, duration: (seconds: number) => string): SheetTable[] {
  return kept.length ? ruleTables(kept.map(({ result }) => result), traces, table, clock, duration).map((sheet, at) => ({ ...sheet, name: at ? "Break the model's rules" : "Rules in the model" })) : [];
}
export const brokenByAny = (kept: readonly ModelRuleKept[]): number => new Set(kept.flatMap(({ result }) => result.met.reduce<number[]>((all, own, index) => { if (own === MISSED) all.push(index); return all; }, []))).size;
