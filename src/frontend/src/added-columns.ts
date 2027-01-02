// Round LM-C235: columns of the reader's own. What a log is looked at by was what its file holds: whether an order was
// late, its margin, the group a region belongs to or how long the approval took had to be worked out in a spreadsheet
// before the file was opened, and again for the next month's. A column can now be added to the open log: a word for the
// cases that meet conditions, a number worked out from others, or what a column holds at one step. The server works it
// out for every case (own_columns_json), so it is a column like any other in filters, tables, Compare, the report and
// the downloads; it goes along with the filters into a saved analysis and to the next export.
import type { AttributeCondition, FilterOptions } from "./api";
import { besideMoment, caseConditionRows, conditionSteps, type CaseCondition, type CaseMoment } from "./case-conditions";
import { caseConditionWords, stepConditionWords } from "./filter-summary";

export type TermSign = "+" | "-" | "*" | "/";
export type WhichValue = "last" | "first" | "sum" | "mean" | "least" | "largest" | "before" | "after";

/** One number of a case, and what is done with it to those before it. */
export interface ColumnTerm {
  sign: TermSign;
  /** A number in a column, how often a step is done (without one: how many events), how many different values a column has, a time, or a number itself. Round LM-C239, of a column of steps: the how-manieth time the step is done in its case, and the how-manieth step of the case it is. Round LM-C348: how many cases with the same value of `key` began before this one, and how long since the last of them (`others`). Round LM-C350: how long that one took, and how many of the last ones in a row had come to `step`. */
  kind: "value" | "times" | "distinct" | "time" | "constant" | "turn" | "place" | "earlier" | "since" | "took" | "streak";
  key?: string;
  step?: string;
  /** Of "earlier": all of them, or only those still open; of "since": from when the last one ended, or began. */
  others?: "any" | "open" | "ended" | "began";
  /** "before" and "after": what the step right beside it says, of a column of steps. */
  which?: WhichValue;
  from?: CaseMoment;
  to?: CaseMoment;
  /** The seconds a time is counted in, and what they are called. */
  unit?: number;
  unitName?: string;
  /** Only these working hours count (as sent, and as typed). */
  workingSlots?: string;
  workingText?: string;
  /** The column the steps' starts come from, for how long a case takes (see start-durations.ts). */
  startColumn?: string;
  startDayFirst?: boolean;
  number?: number;
}

export interface ColumnRule { value: string; when: CaseCondition[][] }

export interface AddedColumn {
  name: string;
  /** Round LM-C238: every step has a value of its own (the team of whoever did it, price times quantity), worked out as if it were the only step of its case; else every case has one. */
  each?: boolean;
  /** "rules": the value of the first rule a case meets; "number": what the terms come to; "taken": what `key` holds at `step`. Round LM-C349, "previous": of the last case with the same value of `among` whether it had come to `step` when this one began ("Yes" or "No"), or what it had in `key` by then ("concept:name": its last step). */
  kind: "rules" | "number" | "taken" | "previous";
  rules?: ColumnRule[];
  /** The value where no rule holds (none when empty). */
  otherwise?: string;
  terms?: ColumnTerm[];
  key?: string;
  step?: string;
  first?: boolean;
  among?: string;
  /** Round LM-C239, "taken" for every step: what `key` holds at the step right before or after it ("concept:name": which step that is). */
  beside?: "before" | "after";
  /** Round LM-C371: the list it was brought from (case-list.ts), which its rules only repeat. */
  list?: string;
}

/** The columns as the server reads them (parse_mine_params). */
export function addedColumnRows(columns: readonly AddedColumn[]): string[][] {
  const moment = (of: CaseMoment | undefined) => [of?.kind ?? "", of?.name ?? ""];
  return columns.flatMap(({ name, each, kind, rules = [], otherwise = "", terms = [], key = "", step = "", first, beside, among = "" }) => kind === "rules" ? [
    [each ? "step column" : "column", name, kind, otherwise],
    ...rules.flatMap(({ value, when }) => [["value", value], ...caseConditionRows(when).map((row) => ["when", ...row])]),
  ] : kind === "previous" ? [["column", name, kind, among, ...(step ? ["step", step] : ["value", key])]] : kind === "taken" ? [[each ? "step column" : "column", name, kind, key, step, beside ?? (first ? "first" : "last")]] : [
    [each ? "step column" : "column", name, kind],
    ...terms.map((term) => [term.sign, term.kind, ...term.kind === "value" ? [term.key ?? "", term.step ?? "", term.which ?? "last"]
      : term.kind === "times" ? [term.step ?? ""] : term.kind === "distinct" ? [term.key ?? "", term.step ?? ""] : term.kind === "constant" ? [String(term.number ?? 0)] : term.kind === "turn" || term.kind === "place" ? []
        : term.kind === "earlier" ? [term.key ?? "", term.others ?? "any"] : term.kind === "since" ? [term.key ?? "", term.others ?? "ended", String(term.unit ?? 86_400)]
        : term.kind === "took" ? [term.key ?? "", String(term.unit ?? 86_400)] : term.kind === "streak" ? [term.key ?? "", term.step ?? ""]
        : [...moment(term.from), ...moment(term.to), String(term.unit ?? 86_400), term.workingSlots ?? "", term.startColumn ?? "", term.startDayFirst ? "true" : ""]]),
  ]);
}

/** A column's name as conditions and filters give it, "case:" in front of a case's own. */
export const bareColumn = (key: string): string => key.replace(/^case:(?=.)/, "");
const shown = (key: string | undefined) => key === "org:resource" ? "who did it" : bareColumn(key ?? "");

const momentWords = (of: CaseMoment | undefined, each = false): string => each && (of?.kind === "start" || of?.kind === "end") ? "the step" : of?.kind === "step" ? `“${of.name}”` : of?.kind === "start" ? "the start of the case" : of?.kind === "end" ? "the end of the case" : besideMoment(of?.kind) ?? (of?.name ? bareColumn(of.name) : "");
const WHICH: Record<WhichValue, string> = { last: "", first: "the first ", sum: "the sum of ", mean: "the average ", least: "the lowest ", largest: "the highest ", before: "", after: "" };
const SIGNS: Record<TermSign, string> = { "+": "plus", "-": "less", "*": "times", "/": "divided by" };

function termWords(term: ColumnTerm, each = false): string {
  const at = term.step ? ` at “${term.step}”` : "";
  if (term.kind === "constant") return (term.number ?? 0).toLocaleString("en-US", { maximumFractionDigits: 6 });
  if (term.kind === "times") return term.step ? `how often “${term.step}” is done` : "the number of events";
  if (term.kind === "distinct") return term.key === "org:resource" ? `the number of people${at}` : `the number of different values of ${shown(term.key)}${at}`;
  if (term.kind === "time") return `the ${term.unitName ?? "days"} from ${momentWords(term.from, each)} to ${momentWords(term.to, each)}`;
  if (term.kind === "earlier") return term.others === "open" ? `how many other cases with the same ${shown(term.key)} were open when it began` : `how many cases with the same ${shown(term.key)} began before it`;
  if (term.kind === "since") return `the ${term.unitName ?? "days"} since the last case with the same ${shown(term.key)} ${term.others === "began" ? "began" : "ended"}`;
  if (term.kind === "took") return `how many ${term.unitName ?? "days"} the last case with the same ${shown(term.key)} took`;
  if (term.kind === "streak") return `how many of the last cases with the same ${shown(term.key)}, one after another, had come to “${term.step}” when it began`;
  if (term.kind === "turn") return "how often the step was done so far in the case";
  if (term.kind === "place") return "its place among the steps of the case";
  return `${WHICH[term.which ?? "last"]}${shown(term.key)}${term.which === "before" || term.which === "after" ? ` at the step ${term.which}` : at}`;
}

const sentence = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

const previousWords = (key: string | undefined, last: string): string => key === "concept:name" ? `The step ${last} had come to when it began` : key === "org:resource" ? `Who had worked on ${last} when it began` : `${sentence(shown(key))} of ${last}, as it was when it began`;

/** How a column is worked out, in words. */
export function columnWords(column: AddedColumn): string {
  const { kind, each, rules = [], otherwise, terms = [], key, step, first, beside, among, list } = column;
  if (list) return `What ${list} says of each case`;
  if (kind === "previous") return step ? `Whether the last case with the same ${shown(among)} had come to “${step}” when it began` : previousWords(key, `the last case with the same ${shown(among)}`);
  if (beside) return key === "concept:name" ? `Which step comes right ${beside} it` : `${sentence(shown(key))} at the step ${beside}`;
  if (kind === "taken") return `${sentence(`${first ? "the first " : ""}${shown(key)}`)}${step ? ` at “${step}”` : ""}`;
  if (kind === "number") return sentence(terms.map((term, at) => `${at ? `${SIGNS[term.sign]} ` : term.sign === "-" ? "less " : ""}${termWords(term, each)}`).join(" "));
  const line = (when: CaseCondition[][]) => when.map((conditions) => conditions.map(each ? stepConditionWords : caseConditionWords).join(" or ")).join(", and ");
  const said = rules.slice(0, 4).map(({ value, when }) => `“${value}” where ${line(when)}`);
  return `${said.join("; ")}${rules.length > 4 ? `; and ${rules.length - 4} more` : ""}${otherwise ? `; otherwise “${otherwise}”` : ""}`;
}

const conditionsOf = (column: AddedColumn): CaseCondition[] => (column.rules ?? []).flatMap(({ when }) => when.flat());
const momentsOf = (column: AddedColumn): CaseMoment[] => [...conditionsOf(column).flatMap(({ moment, against }) => [moment, against]), ...(column.terms ?? []).flatMap(({ from, to }) => [from, to])].filter((of): of is CaseMoment => Boolean(of));

/** The steps a column is worked out from. */
export const columnSteps = (column: AddedColumn): string[] => [...new Set([
  ...conditionsOf(column).flatMap(conditionSteps), column.step, ...(column.terms ?? []).map(({ step }) => step),
  ...momentsOf(column).map((of) => of.kind === "step" ? of.name : undefined),
].filter((name): name is string => Boolean(name)))];

/** The columns it is worked out from, by their bare names. */
export const columnSources = (column: AddedColumn): string[] => [...new Set([
  ...conditionsOf(column).flatMap(({ kind, key, otherKey }) => kind === "duration" || kind === "phase" ? [] : [key, otherKey]), column.key === "concept:name" ? undefined : column.key, column.among, ...(column.terms ?? []).map(({ key }) => key),
  ...momentsOf(column).map((of) => of.kind === "column" ? of.name : undefined),
].filter((name): name is string => Boolean(name)).map(bareColumn))];

const conditionWith = (condition: CaseCondition, key: (name: string) => string): CaseCondition => {
  const moment = (of: CaseMoment | undefined) => of?.kind === "column" && of.name ? { ...of, name: key(of.name) } : of;
  return {
    ...condition, ...(condition.key && condition.kind !== "duration" ? { key: key(condition.key) } : {}), ...(condition.otherKey ? { otherKey: key(condition.otherKey) } : {}),
    ...(condition.moment ? { moment: moment(condition.moment) } : {}), ...(condition.against ? { against: moment(condition.against) } : {}),
  };
};
const namesOf = (condition: CaseCondition): string[] => columnSources({ name: "", kind: "rules", rules: [{ value: "", when: [[condition]] }] });

/** The filters after `next` took the place of the column `name` (null: it is taken off). What names it follows its new name; what named one that is gone goes with it, `also` in number. */
export function withColumnChanged<T extends FilterOptions>(filters: T, name: string, next: AddedColumn | null): { filters: T; also: number } {
  if (next) {
    const key = (own: string) => bareColumn(own) === name ? own.slice(0, own.length - name.length) + next.name : own;
    const condition = (own: CaseCondition) => conditionWith(own, key);
    const moment = (of: CaseMoment | undefined) => of?.kind === "column" && of.name ? { ...of, name: key(of.name) } : of;
    const out: FilterOptions = { ...filters, addedColumns: (filters.addedColumns ?? []).map((column) => column.name === name ? next : {
      ...column, ...(column.key ? { key: key(column.key) } : {}), ...(column.among ? { among: key(column.among) } : {}), ...(column.rules ? { rules: column.rules.map((rule) => ({ ...rule, when: rule.when.map((line) => line.map(condition)) })) } : {}),
      ...(column.terms ? { terms: column.terms.map((term) => ({ ...term, ...(term.key ? { key: key(term.key) } : {}), ...(term.from ? { from: moment(term.from) } : {}), ...(term.to ? { to: moment(term.to) } : {}) })) } : {}),
    }) };
    for (const family of KEYS) if (out[family.key]) (out as Record<string, unknown>)[family.key] = key(out[family.key] as string);
    if (out.attributeConditions) out.attributeConditions = out.attributeConditions.map((own): AttributeCondition => ({ ...own, key: key(own.key) }));
    for (const family of ["caseConditions", "stepConditions"] as const) if (out[family]) out[family] = out[family]!.map((line) => line.map(condition));
    return { filters: out as T, also: 0 };
  }
  const gone = new Set([name]);
  const left = (filters.addedColumns ?? []).filter((column) => {
    if (!gone.has(column.name) && columnSources(column).some((source) => gone.has(source))) gone.add(column.name);
    return !gone.has(column.name);
  });
  const out: FilterOptions = { ...filters };
  let also = gone.size - 1;
  const put = <K extends keyof FilterOptions>(key: K, list: FilterOptions[K] & unknown[] | undefined) => { if (list?.length) out[key] = list; else delete out[key]; };
  put("addedColumns", left);
  const of = (key: string) => gone.has(bareColumn(key));
  for (const { key, rest } of KEYS) if (out[key] && of(out[key] as string)) { also++; for (const part of [key, ...rest]) delete out[part]; }
  if (out.attributeConditions) { const kept = out.attributeConditions.filter(({ key }) => !of(key)); also += out.attributeConditions.length - kept.length; put("attributeConditions", kept); }
  for (const family of ["caseConditions", "stepConditions"] as const) if (out[family]) { const kept = out[family]!.filter((line) => !line.some((condition) => namesOf(condition).some((source) => gone.has(source)))); also += out[family]!.length - kept.length; put(family, kept); }
  return { filters: out as T, also };
}

/** The filters that are about one column, and the options that go with each. */
const KEYS: readonly { key: "attributeKey" | "caseAttributeKey" | "numericAttributeKey" | "topActivitiesAttributeKey"; rest: readonly (keyof FilterOptions)[] }[] = [
  { key: "attributeKey", rest: ["attributeMode", "keepAttributeValues", "removeAttributeValues", "attributeActivity", "attributeValuesText"] },
  { key: "caseAttributeKey", rest: ["keepCaseAttributeValues", "removeCaseAttributeValues", "caseAttributeValuesText"] },
  { key: "numericAttributeKey", rest: ["numericAttributeMin", "numericAttributeMax", "numericAttributeMode", "numericAttributePositive"] },
  { key: "topActivitiesAttributeKey", rest: ["maxActivities"] },
];

/** The filters without the added columns the log `columns` belong to has itself (its download with them in it opened again): what asks about them asks about its own. */
export function withoutOwnedColumns<T extends FilterOptions>(filters: T, columns: Iterable<string>): T {
  if (!filters.addedColumns?.length) return filters;
  const held = new Set([...columns].map(bareColumn)), left = filters.addedColumns.filter(({ name }) => !held.has(name));
  if (left.length === filters.addedColumns.length) return filters;
  const { addedColumns: _all, ...rest } = filters;
  return (left.length ? { ...rest, addedColumns: left } : rest) as T;
}

const LOG_NAMES: ReadonlySet<string> = new Set(["case", "case id", "case_id", "activity", "step", "timestamp", "time", "resource", "lifecycle", "concept:name", "time:timestamp", "org:resource", "lifecycle:transition", "case:concept:name", "start_timestamp"]);
/** What keeps a column from having this name, or null. `held`: the names the log's own columns have. */
export function nameTaken(name: string, held: Iterable<string>, columns: readonly AddedColumn[], own?: string): string | null {
  const wanted = name.trim();
  if (!wanted) return "give it a name";
  if (LOG_NAMES.has(wanted.toLowerCase()) || /^case:/i.test(wanted)) return `“${wanted}” cannot be the name of a column`;
  if ([...held].some((other) => bareColumn(other).toLowerCase() === wanted.toLowerCase())) return `the log has a column “${wanted}” already`;
  return columns.some((other) => other.name !== own && other.name.toLowerCase() === wanted.toLowerCase()) ? `you have a column “${wanted}” already` : null;
}
