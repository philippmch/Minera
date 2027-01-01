// Round LM-C235: a column of added-columns.ts while it is put together.
import { bareColumn, type AddedColumn, type ColumnTerm, type TermSign, type WhichValue } from "./added-columns";
import { besideMoment, type CaseCondition, type CaseMoment } from "./case-conditions";
import { aboutColumn, columnOf, conditionDraft, draftCondition, newDraft, thanStep, type ConditionDraft, type DraftSchedule } from "./condition-drafts";
import { isWorkingUnit, type DurationUnit } from "./duration-units";

/** What a column is to hold, as it is asked for. */
export type ColumnChoice = "yes" | "groups" | "bands" | "number" | "time" | "taken" | "before";
export const COLUMN_CHOICES: readonly [ColumnChoice, string, string][] = [
  ["yes", "Yes or no", "whether something is true of a case, such as delivered late"],
  ["groups", "Groups", "a name for each kind of case, such as the regions of a country"],
  ["bands", "Bands of a number", "such as small, medium and large orders"],
  ["time", "A time", "from one moment to another, such as order to delivery"],
  ["number", "A calculation", "such as invoiced less ordered"],
  ["taken", "What a column says at one step", "such as who approved it"],
  ["before", "The cases before it", "such as how many the same customer had, or whether the last one was rejected"],
];

/** Round LM-C238: the same of a column that has a value for every step, but for what a column says at one of them. */
const STEP_EXAMPLES: Partial<Record<ColumnChoice, string>> = {
  yes: "whether something is true of a step, such as done by a robot",
  groups: "a name for each kind of step, such as the team of whoever did it",
  bands: "such as small, medium and large bookings",
  time: "such as since the step before, or from its due date",
  number: "such as price times quantity, or how often it was done so far",
  taken: "such as who did it, which step it was, or its status",
};
export const columnChoices = (each: boolean): readonly [ColumnChoice, string, string][] => each ? COLUMN_CHOICES.flatMap(([choice, label]) => STEP_EXAMPLES[choice] ? [[choice, choice === "taken" ? "What the step before or after says" : label, STEP_EXAMPLES[choice]!]] : []) : COLUMN_CHOICES;

export interface RuleDraft { value: string; lines: ConditionDraft[][] }

/** Round LM-C348: what is asked of the earlier cases with the same value of a column. */
export type BeforeWhat = "any" | "open" | "ended" | "began" | "took" | "step" | "streak" | "value";
export const BEFORE_WHAT: readonly [BeforeWhat, string][] = [["any", "How many there were"], ["open", "How many were still open"], ["ended", "The time since the last one ended"], ["began", "The time since the last one began"], ["took", "How long the last one took"], ["step", "Whether the last one came to a step"], ["streak", "How many in a row came to a step"], ["value", "What the last one had in a column"]];

/** `what`: "column:" and a key, "distinct:" and a key, "times", "events", "time", "constant", "turn" or "place". */
export interface TermDraft { sign: TermSign; what: string; step: string; which: WhichValue; from: string; to: string; unit: DurationUnit; number: string }

export interface ColumnDraft {
  name: string;
  /** Round LM-C238: for every step instead of every case (AddedColumn.each). */
  each: boolean;
  choice: ColumnChoice;
  rules: RuleDraft[];
  otherwise: string;
  bandsOf: string;
  limits: string;
  terms: TermDraft[];
  key: string;
  step: string;
  first: boolean;
  /** Round LM-C239: the step beside each one that `key` is taken from. */
  beside: "before" | "after";
  /** Round LM-C348, of the cases before it: with the same `key`. */
  before: BeforeWhat;
  /** Round LM-C349: the column that is read of the last one (`step`: the step that is asked). */
  beforeKey: string;
  beforeUnit: DurationUnit;
}

export const newTerm = (sign: TermSign = "+", what = ""): TermDraft => ({ sign, what, step: "", which: "last", from: "", to: "", unit: "days", number: "" });

export function newColumnDraft(choice: ColumnChoice = "yes", name = "", each = false): ColumnDraft {
  return {
    name, each, choice, otherwise: choice === "yes" ? "No" : "", bandsOf: "", limits: "", key: "", step: "", first: false, beside: "before", before: "any", beforeKey: "", beforeUnit: "days",
    rules: [{ value: choice === "yes" ? "Yes" : "", lines: [[newDraft()]] }],
    terms: choice === "time" ? [{ ...newTerm("+", "time"), ...(each ? { from: "before", to: "start" } : {}) }] : [newTerm(), newTerm("-")],
  };
}

/** The limits typed ("1,000; 5,000", "1000, 5000", "0.5 2"), in order, each once; null where one is no number. */
export function readLimits(text: string): number[] | null {
  const numbers = text.trim().split(/[;\s]+/).flatMap((part) => part.replace(/,(?=\d{3}(?:\D|$))/g, "").split(",")).filter(Boolean).map((part) => /^-?(?:\d+\.?\d*|\.\d+)$/.test(part) ? Number(part) : NaN);
  return numbers.some(Number.isNaN) ? null : [...new Set(numbers)].sort((a, b) => a - b);
}

const number = (value: number) => value.toLocaleString("en-US", { maximumFractionDigits: 6 });
/** The bands between limits, the highest first: of a case with several numbers the highest one says the band. */
function bandRules(key: string, limits: readonly number[]): { value: string; when: CaseCondition[][] }[] {
  const over = limits.map((min, at) => ({ value: at === limits.length - 1 ? `${number(min)} or more` : `${number(min)} to under ${number(limits[at + 1])}`, when: [[{ kind: "number" as const, key, min }]] })).reverse();
  return [...over, { value: `under ${number(limits[0])}`, when: [[{ kind: "number", key, max: limits[0] }]] }];
}

const momentOf = (text: string): CaseMoment | null => {
  const column = columnOf(text);
  if (column !== null) return { kind: "column", name: column };
  if (text.startsWith("step:")) return { kind: "step", name: text.slice(5) };
  return text === "start" || text === "end" || besideMoment(text) ? { kind: text as CaseMoment["kind"] } : null;
};
const momentText = (of: CaseMoment | undefined): string => of?.kind === "column" ? aboutColumn(of.name ?? "") : of?.kind === "step" ? thanStep(of.name ?? "") : of?.kind ?? "";

const UNIT_SECONDS: Partial<Record<DurationUnit, number>> = { seconds: 1, minutes: 60, hours: 3600, days: 86_400, weeks: 604_800 };
const NUMBER = /^[+-]?(?:\d+\.?\d*|\.\d+)$/;

function termOf(draft: TermDraft, schedule: DraftSchedule): ColumnTerm | { lacks: string } {
  const { sign, what, step } = draft, key = columnOf(what), at = step ? { step } : {};
  if (!what) return { lacks: "choose what to reckon with" };
  if (key !== null) return { sign, kind: "value", key, ...at, ...(draft.which !== "last" ? { which: draft.which } : {}) };
  if (what.startsWith("distinct:")) return { sign, kind: "distinct", key: what.slice(9), ...at };
  if (what === "turn" || what === "place") return { sign, kind: what };
  if (what === "events") return { sign, kind: "times" };
  if (what === "times") return step ? { sign, kind: "times", step } : { lacks: "pick the step" };
  if (what === "constant") return NUMBER.test(draft.number.trim()) ? { sign, kind: "constant", number: Number(draft.number) } : { lacks: "type a number" };
  const from = momentOf(draft.from), to = momentOf(draft.to);
  if (!from || !to) return { lacks: "pick both moments" };
  if (draft.from === draft.to) return { lacks: "pick two different moments" };
  if (!isWorkingUnit(draft.unit)) return { sign, kind: "time", from, to, unit: UNIT_SECONDS[draft.unit] ?? 86_400, unitName: draft.unit };
  if (from.kind === "column" || to.kind === "column") return { lacks: "count in hours or days: a date in a column has no working hours" };
  if ("error" in schedule) return { lacks: `Working hours: ${schedule.error}` };
  return { sign, kind: "time", from, to, unit: draft.unit === "working days" ? schedule.dayHours * 3600 : 3600, unitName: draft.unit, workingSlots: schedule.wire, workingText: schedule.text };
}

/** The column a draft stands for, or what it still lacks (its name aside). */
export function draftColumn(draft: ColumnDraft, schedule: DraftSchedule): { column: AddedColumn } | { lacks: string } {
  const read = columnRead(draft, schedule);
  return draft.each && "column" in read ? { column: { ...read.column, each: true } } : read;
}

function columnRead(draft: ColumnDraft, schedule: DraftSchedule): { column: AddedColumn } | { lacks: string } {
  const name = draft.name.trim(), { choice } = draft;
  if (choice === "taken" && draft.each) return draft.key ? { column: { name, kind: "taken", key: draft.key, beside: draft.beside } } : { lacks: "pick what it says" };
  if (choice === "taken") return draft.key ? { column: { name, kind: "taken", key: draft.key, ...(draft.step ? { step: draft.step } : {}), ...(draft.first ? { first: true } : {}) } } : { lacks: "pick the column" };
  if (choice === "before") {
    if (!draft.key) return { lacks: "pick what they have in common, such as the customer" };
    const { before, beforeUnit, beforeKey, step } = draft;
    if (before === "step") return step ? { column: { name, kind: "previous", among: draft.key, step } } : { lacks: "pick the step" };
    if (before === "streak") return step ? { column: { name, kind: "number", terms: [{ sign: "+", kind: "streak", key: draft.key, step }] } } : { lacks: "pick the step" };
    if (before === "took") return { column: { name, kind: "number", terms: [{ sign: "+", kind: "took", key: draft.key, unit: UNIT_SECONDS[beforeUnit] ?? 86_400, unitName: beforeUnit }] } };
    if (before === "value") return beforeKey ? { column: { name, kind: "previous", among: draft.key, key: beforeKey } } : { lacks: "pick what it had" };
    return { column: { name, kind: "number", terms: [before === "any" || before === "open" ? { sign: "+", kind: "earlier", key: draft.key, others: before } : { sign: "+", kind: "since", key: draft.key, others: before, unit: UNIT_SECONDS[beforeUnit] ?? 86_400, unitName: beforeUnit }] } };
  }
  if (choice === "bands") {
    if (!draft.bandsOf) return { lacks: "pick the column" };
    const limits = readLimits(draft.limits);
    return !limits ? { lacks: "type the limits as numbers, such as 1000; 5000" } : !limits.length ? { lacks: "type at least one limit" } : { column: { name, kind: "rules", rules: bandRules(draft.bandsOf, limits) } };
  }
  if (choice === "number" || choice === "time") {
    const terms: ColumnTerm[] = [];
    for (const term of choice === "time" ? draft.terms.slice(0, 1) : draft.terms) {
      const read = termOf(term, schedule);
      if ("lacks" in read) return read;
      terms.push(read);
    }
    return terms.length ? { column: { name, kind: "number", terms } } : { lacks: "choose what to reckon with" };
  }
  const rules: { value: string; when: CaseCondition[][] }[] = [];
  for (const { value, lines } of draft.rules) {
    const said = value.trim(), when: CaseCondition[][] = [];
    if (!said) return { lacks: "name every group" };
    for (const line of lines) {
      const conditions: CaseCondition[] = [];
      for (const condition of line) {
        const read = draftCondition(condition, schedule);
        if ("lacks" in read) return read;
        conditions.push(read.condition);
      }
      if (conditions.length) when.push(conditions);
    }
    if (!when.length) return { lacks: `say which ${draft.each ? "steps" : "cases"} are “${said}”` };
    rules.push({ value: said, when });
  }
  return rules.length ? { column: { name, kind: "rules", rules, ...(draft.otherwise.trim() ? { otherwise: draft.otherwise.trim() } : {}) } } : { lacks: "add a group" };
}

const termDraft = (term: ColumnTerm): TermDraft => ({
  ...newTerm(term.sign), step: term.step ?? "", which: term.which ?? "last", from: momentText(term.from), to: momentText(term.to),
  unit: (term.unitName ?? "days") as DurationUnit, number: term.number === undefined ? "" : String(term.number),
  what: term.kind === "value" ? aboutColumn(term.key ?? "") : term.kind === "distinct" ? `distinct:${term.key ?? ""}` : term.kind === "times" ? term.step ? "times" : "events" : term.kind,
});

/** A column as the form shows it again. */
export function columnDraft(column: AddedColumn): ColumnDraft {
  return { ...draftOf(column), each: Boolean(column.each) };
}

function draftOf(column: AddedColumn): ColumnDraft {
  const { name, kind, rules = [], otherwise = "", terms = [] } = column;
  if (kind === "taken") return { ...newColumnDraft("taken", name), key: column.key ?? "", step: column.step ?? "", first: Boolean(column.first), beside: column.beside ?? "before" };
  if (kind === "previous") return { ...newColumnDraft("before", name), key: column.among ?? "", ...(column.step ? { before: "step", step: column.step } : { before: "value", beforeKey: column.key ?? "" }) };
  if (kind === "number" && terms.length === 1 && (terms[0].kind === "took" || terms[0].kind === "streak")) return { ...newColumnDraft("before", name), key: terms[0].key ?? "", before: terms[0].kind, step: terms[0].step ?? "", beforeUnit: (terms[0].unitName ?? "days") as DurationUnit };
  if (kind === "number" && terms.length === 1 && (terms[0].kind === "earlier" || terms[0].kind === "since")) return { ...newColumnDraft("before", name), key: terms[0].key ?? "", before: terms[0].others ?? (terms[0].kind === "earlier" ? "any" : "ended"), beforeUnit: (terms[0].unitName ?? "days") as DurationUnit };
  if (kind === "number") return { ...newColumnDraft(terms.length === 1 && terms[0].kind === "time" && terms[0].sign === "+" ? "time" : "number", name), terms: terms.map(termDraft) };
  const key = rules[0]?.when[0]?.[0]?.key, limits = rules.flatMap(({ when }) => when.length === 1 && when[0].length === 1 && when[0][0].kind === "number" && when[0][0].min !== undefined ? [when[0][0].min] : []).sort((a, b) => a - b);
  if (key && !otherwise && limits.length && JSON.stringify(bandRules(key, limits)) === JSON.stringify(rules)) return { ...newColumnDraft("bands", name), bandsOf: key, limits: limits.join("; ") };
  return { ...newColumnDraft(rules.length === 1 && (otherwise === "No" || rules[0].value === "Yes") ? "yes" : "groups", name), otherwise, rules: rules.map(({ value, when }) => ({ value, lines: when.map((line) => line.map(conditionDraft)) })) };
}

/** The times between a step and those beside it, by the moments they run from and to. */
const BESIDE_TIMES: Record<string, string> = { "before start": "Since the step before", "start after": "Until the step after", "opening start": "Since the case began", "start closing": "Until the case ends" };
const sentence = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

/** A name for a column nobody has named yet, from what it holds. */
export function suggestedName(column: AddedColumn): string {
  const { kind, rules = [], terms = [], key = "", step } = column, bare = (own: string | undefined) => own === "org:resource" ? "Person" : bareColumn(own ?? "");
  if (column.beside) return key === "concept:name" ? column.beside === "before" ? "Step before" : "Next step" : `${bare(key)} at the step ${column.beside}`;
  if (kind === "previous") return `${step || (key === "concept:name" ? "Last step" : bare(key))} last time (${bare(column.among)})`;
  if (kind === "taken") return step ? `${bare(key)} at ${step}` : `Last ${bare(key)}`;
  if (kind === "number") {
    const [first, second] = terms, words = (of: CaseMoment | undefined) => column.each && of?.kind === "start" ? "Step" : of?.kind === "start" ? "Start" : of?.kind === "end" ? "End" : besideMoment(of?.kind) ? sentence(besideMoment(of?.kind)!) : bareColumn(of?.name ?? "");
    const span = terms.length === 1 && first.kind === "time" && BESIDE_TIMES[`${first.from?.kind} ${first.to?.kind}`];
    if (span) return `${span} (${first.unitName ?? "days"})`;
    if (terms.length === 1 && first.kind === "earlier") return first.others === "open" ? `Others open with this ${bare(first.key)}` : `Earlier cases with this ${bare(first.key)}`;
    if (terms.length === 1 && first.kind === "since") return `${sentence(first.unitName ?? "days")} since the last with this ${bare(first.key)}${first.others === "began" ? " began" : ""}`;
    if (terms.length === 1 && first.kind === "took") return `${sentence(first.unitName ?? "days")} the last one took (${bare(first.key)})`;
    if (terms.length === 1 && first.kind === "streak") return first.step ? `${first.step} in a row before (${bare(first.key)})` : "";
    if (terms.length === 1 && first.kind === "turn") return "Times done so far";
    if (terms.length === 1 && first.kind === "place") return "Place in the case";
    if (terms.length === 2 && first.kind === "value" && second.kind === "value" && second.sign === "-" && first.key === second.key && second.which === "before") return `Change of ${bare(first.key)}`;
    if (terms.length === 1 && first.kind === "time") return `${words(first.from)} to ${words(first.to)} (${first.unitName ?? "days"})`;
    if (terms.length === 2 && first.kind === "value" && second.kind === "value") return `${bare(first.key)} ${second.sign === "-" ? "less" : second.sign === "/" ? "per" : second.sign === "*" ? "times" : "and"} ${bare(second.key)}`;
    return "";
  }
  if (rules.length === 1 && rules[0].when.length === 1 && rules[0].when[0].length === 1) {
    const { kind: asked, not, key: own } = rules[0].when[0][0];
    if (asked === "repeated") return not ? "First time" : "Done again";
    if ((asked === "alike" || asked === "unlike") && own === "org:resource" && !rules[0].when[0][0].after) return asked === "unlike" ? "Handed over" : "Same person as before";
  }
  const [only] = rules, condition = only?.when.length === 1 && only.when[0].length === 1 ? only.when[0][0] : null;
  if (column.otherwise === undefined && condition?.kind === "number") return `${bare(condition.key)} band`;
  return "";
}
