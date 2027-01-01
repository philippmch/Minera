// Round LM-C233: the conditions of case-conditions.ts while they are put together in the Filters panel.
import { APART, besideNumber, JUST_BESIDE, type CaseCondition, type CaseMoment } from "./case-conditions";
import { durationSeconds, isWorkingUnit, type DurationUnit } from "./duration-units";
import { boundsInUnit } from "./filter-form-seed";
import { phaseCondition, type PhaseSteps } from "./phase-conditions";

/** What a condition's bounds are typed as. */
export type BoundRelation = "least" | "most" | "between" | "exactly";
export type ConditionRelation = BoundRelation | "more" | "less" | "done" | "not done" | "is" | "not" | "contains" | "not contains" | "empty" | "filled" | "later" | "directly" | "not later" | "not directly"
  | TimeRelation | ColumnRelation | PhaseRelation | BesideRelation | "many" | "few" | AddedRelation;
/** Round LM-C234: a date or a step's time against another. */
export type TimeRelation = "after" | "not after" | "before" | "not before" | "later by" | "earlier by";
/** Round LM-C234: a column against another one of the case. */
export type ColumnRelation = "above column" | "below column" | "same column" | "other column";

/** Round LM-C237: a phase of the process that a case comes to, comes back to, or ends in. */
export type PhaseRelation = "reached" | "not reached" | "again" | "not again" | "ends" | "not ends";

/** Round LM-C239: what a step's column says against the step before or after it, and whether the step was done before. */
export type BesideRelation = "as before" | "not as before" | "as after" | "not as after" | "repeated" | "not repeated";

/** Round LM-C241: what a case's numbers in a column come to together (minutes booked, payments). */
export type AddedRelation = "adds least" | "adds most";
export const isAdded = (relation: ConditionRelation): relation is AddedRelation => relation === "adds least" || relation === "adds most";

/** A condition as the panel holds it while it is being put together. */
export interface ConditionDraft {
  /** "", a kind that is about no column, or "column:" and the column's key. */
  about: string;
  relation: ConditionRelation;
  /** The bounds are not met: set by a search left out ("amount > 400"), kept until another comparison is chosen. */
  not?: boolean;
  step: string;
  other: string;
  values: string[];
  text: string;
  min: string;
  max: string;
  unit: DurationUnit;
  /** Round LM-C234: what it is held against: "column:" and a key, "step:" and a step, "start", "end", of a step "before", "after", "opening" or "closing" (BESIDE_MOMENTS), or "" for the date typed. */
  than: string;
  date: string;
  /** Round LM-C237: the phase it is about, with its steps. */
  phase?: PhaseSteps;
}

const BOUNDS: readonly [ConditionRelation, string][] = [["least", "at least"], ["most", "at most"], ["between", "between"], ["exactly", "exactly"]];
const COLUMN = "column:";
export const columnOf = (about: string): string | null => about.startsWith(COLUMN) ? about.slice(COLUMN.length) : null;
export const aboutColumn = (key: string): string => COLUMN + key;
const STEP = "step:";
export const thanStep = (step: string): string => STEP + step;

const TIMES: readonly [TimeRelation, string][] = [["after", "is after"], ["before", "is before"], ["not after", "is on or before"], ["not before", "is on or after"], ["later by", "is later by at least"], ["earlier by", "is earlier by at least"]];
export const isTimeRelation = (relation: ConditionRelation): relation is TimeRelation => TIMES.some(([known]) => known === relation);
const COLUMNS: readonly [ColumnRelation, string][] = [["above column", "is more than the column"], ["below column", "is less than the column"], ["same column", "is the same as the column"], ["other column", "is not the same as the column"]];
export const isColumnRelation = (relation: ConditionRelation): relation is ColumnRelation => COLUMNS.some(([known]) => known === relation);
const PEOPLE = "org:resource";
const PHASES: readonly [ConditionRelation, string][] = [["least", "takes at least"], ["most", "takes at most"], ["between", "takes between"], ["reached", "is reached"], ["not reached", "is never reached"],
  ["again", "is returned to"], ["not again", "is never returned to"], ["ends", "is the last one"], ["not ends", "is not the last one"]];
const BESIDE: readonly [BesideRelation, string][] = [["as before", "same as the step before"], ["not as before", "unlike the step before"], ["as after", "same as the step after"], ["not as after", "unlike the step after"]];
/** Whether a condition is about which step lies right beside one. */
export const isBeside = (about: string): boolean => about === "before" || about === "after";
/** What is said of a step's time, and of the start and the end of a case. */
const isMoment = (about: string) => about === "moment" || about === "start" || about === "end";

/** What a column holds: numbers, dates, or neither; and whether there is another one to hold it against. */
export interface ColumnKind { numeric?: boolean; dated?: boolean; others?: boolean; /** Of one step alone. */ each?: boolean }

/** What can be said about a step, a time or a column, the first of them the one it begins with. */
export function relationsFor(about: string, kind: ColumnKind = {}): readonly [ConditionRelation, string][] {
  // Round LM-C238: a step by itself has one value in a column.
  if (!kind.each) return relationsOf(about, kind);
  if (isBeside(about)) return [["is", "is"], ["not", "is not"], ["filled", "is there"], ["empty", about === "before" ? "is missing (it is the first)" : "is missing (it is the last)"]];
  if (about === "repeated") return [["repeated", "yes, it is done again"], ["not repeated", "no, it is the first time"]];
  const own = columnOf(about);
  return [...relationsOf(about, kind).filter(([relation]) => relation !== "many" && relation !== "few" && !isAdded(relation)), ...own !== null && !own.startsWith("case:") ? BESIDE : []];
}

function relationsOf(about: string, { numeric, dated, others }: ColumnKind): readonly [ConditionRelation, string][] {
  if (isMoment(about)) return TIMES;
  if (about === "people") return [["same column", "are done by the same person"], ["other column", "are done by different people"]];
  if (about === "step") return [["done", "is done"], ["not done", "is not done"], ["least", "is done at least"], ["most", "is done at most"], ["exactly", "is done exactly"], ["between", "is done between"]];
  if (about === "first" || about === "last") return [["is", "is"], ["not", "is not"]];
  if (about === "follows") return [["later", "is later followed by"], ["directly", "is directly followed by"], ["not later", "is never followed by"], ["not directly", "is not directly followed by"]];
  if (about === "duration" || about === "span") return BOUNDS.slice(0, 3);
  if (about === "phase") return PHASES;
  const words: [ConditionRelation, string][] = [["is", "is"], ["not", "is not"], ["contains", "contains"], ["not contains", "does not contain"], ["empty", "is empty"], ["filled", "is filled in"]];
  // A case's own column has one value, and nothing to add up.
  const added: [ConditionRelation, string][] = numeric && !dated && !about.startsWith(`${COLUMN}case:`) ? [["adds least", "adds up to at least"], ["adds most", "adds up to at most"]] : [];
  // A case's own column has one value; who worked on it is asked with "Two steps" where two are held against each other.
  const several: [ConditionRelation, string][] = about === aboutColumn(PEOPLE) ? [["many", "are at least"], ["few", "are at most"]] : about.startsWith(`${COLUMN}case:`) ? [] : [["many", "has at least"], ["few", "has at most"]];
  const against = others && about !== aboutColumn(PEOPLE) ? COLUMNS.filter(([relation]) => dated ? false : numeric || relation === "same column" || relation === "other column") : [];
  return [
    ...dated ? TIMES : [],
    ...numeric && !dated ? [["more", "is more than"], ["less", "is less than"], ...BOUNDS.map(([relation, text]): [ConditionRelation, string] => [relation, `is ${text}`])] as [ConditionRelation, string][] : [],
    ...added,
    ...words, ...against, ...several,
  ];
}

export const newDraft = (): ConditionDraft => ({ about: "", relation: "is", step: "", other: "", values: [], text: "", min: "", max: "", unit: "days", than: "", date: "" });

/** Whether a draft's bounds are a time, counted in a unit. */
export const isLong = (about: string): boolean => about === "duration" || about === "span" || about === "phase";

/** The draft turned to another subject; what fits the new one stays. */
export function draftAbout(draft: ConditionDraft, about: string, column: ColumnKind = {}): ConditionDraft {
  const relations = relationsFor(about, column), stepped = (kind: string) => ["step", "span", "follows", "moment", "people"].includes(kind), timed = isTimeRelation(draft.relation) && isTimeRelation(relations[0][0]);
  return {
    ...newDraft(), about, unit: draft.unit,
    relation: draft.about && relations.some(([relation]) => relation === draft.relation) ? draft.relation : relations[0][0],
    ...(stepped(draft.about) && stepped(about) ? { step: draft.step, other: draft.other } : {}),
    ...(timed ? { than: draft.than === about ? "" : draft.than, date: draft.date, min: draft.min } : {}),
    ...([draft.about, about].every((kind) => ["first", "last", "before", "after"].includes(kind)) ? { values: draft.values } : {}),
  };
}

export type DraftSchedule = { wire: string; dayHours: number; text: string } | { error: string };

const NUMBER = /^[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?$/i;

/** The condition a draft stands for, or what it still lacks. */
export function draftCondition(draft: ConditionDraft, schedule: DraftSchedule): { condition: CaseCondition } | { lacks: string } {
  const { about, relation, step, other, values } = draft, key = columnOf(about), unmet = draft.not ? { not: true } : {};
  if (!about) return { lacks: "choose what it is about" };
  if (about === "people") {
    if (!step || !other) return { lacks: "pick both steps" };
    if (step === other) return { lacks: "pick two different steps" };
    return { condition: { kind: relation === "other column" ? "differ" : "same", key: PEOPLE, step, otherKey: PEOPLE, other } };
  }
  if (about === "repeated") return { condition: { kind: "repeated", ...(relation === "not repeated" ? { not: true } : {}) } };
  if (isBeside(about)) {
    const after = about === "after" ? { after: true } : {};
    if (relation === "empty" || relation === "filled") return { condition: { kind: "beside", ...(relation === "empty" ? { not: true } : {}), ...after } };
    return values.length ? { condition: { kind: "beside", ...(relation === "not" ? { not: true } : {}), ...after, values } } : { lacks: "pick a step" };
  }
  if (BESIDE.some(([known]) => known === relation)) return { condition: { kind: relation.startsWith("not") ? "unlike" : "alike", key: key!, ...(relation.endsWith("after") ? { after: true } : {}) } };
  if (isTimeRelation(relation)) return timeCondition(draft, relation);
  if (isColumnRelation(relation)) {
    const than = columnOf(draft.than);
    if (!than) return { lacks: "pick the column to compare with" };
    if (relation === "same column" || relation === "other column") return { condition: { kind: relation === "same column" ? "same" : "differ", key: key!, otherKey: than } };
    return { condition: { kind: "difference", key: key!, otherKey: than, ...(relation === "above column" ? { min: JUST_BESIDE } : { max: -JUST_BESIDE }) } };
  }
  if (relation === "many" || relation === "few") {
    if (!/^\d+$/.test(draft.min.trim())) return { lacks: "type a whole number" };
    return { condition: { kind: "distinct", key: key!, ...(step ? { step } : {}), ...(relation === "many" ? { min: Number(draft.min) } : { max: Number(draft.min) }) } };
  }
  if (isAdded(relation)) {
    if (!NUMBER.test(draft.min.trim())) return { lacks: "type a number" };
    return { condition: { kind: "number", ...unmet, added: true, key: key!, ...(step ? { step } : {}), ...(relation === "adds least" ? { min: Number(draft.min) } : { max: Number(draft.min) }) } };
  }
  if (relation === "more" || relation === "less") {
    if (!NUMBER.test(draft.min.trim())) return { lacks: "type a number" };
    const beside = Number(draft.min);
    return { condition: { kind: "number", ...unmet, key: key!, ...(step ? { step } : {}), ...(relation === "more" ? { min: beside + JUST_BESIDE } : { max: beside - JUST_BESIDE }) } };
  }
  const bounded = relation === "least" || relation === "most" || relation === "between" || relation === "exactly";
  let bounds: { min?: number; max?: number } = {};
  if (bounded) {
    const read = (text: string) => NUMBER.test(text.trim()) ? Number(text) : null, low = read(draft.min), high = read(draft.max);
    if (relation !== "most" && low === null || (relation === "most" || relation === "between") && high === null) return { lacks: relation === "between" ? "type both numbers" : "type a number" };
    if (relation === "between" && low! > high!) return { lacks: "the first number is above the second" };
    bounds = { ...(relation !== "most" ? { min: low! } : {}), ...(relation === "exactly" ? { max: low! } : relation !== "least" ? { max: high! } : {}) };
    if (key === null && Object.values(bounds).some((value) => value < 0)) return { lacks: "the number must not be below 0" };
  }
  if (about === "step") {
    if (!step) return { lacks: "pick a step" };
    return { condition: { kind: "step", ...(relation === "not done" ? { not: true } : bounded ? unmet : {}), step, ...bounds } };
  }
  if (about === "first" || about === "last") return values.length ? { condition: { kind: about, ...(relation === "not" ? { not: true } : {}), values } } : { lacks: "pick a step" };
  if (about === "follows") {
    if (!step || !other) return { lacks: "pick both steps" };
    return { condition: { kind: "follows", ...(relation.startsWith("not") ? { not: true } : {}), step, other, ...(relation.endsWith("directly") ? { directly: true } : {}) } };
  }
  if (about === "phase" && !draft.phase) return { lacks: "pick a phase" };
  if (about === "phase" && !bounded) {
    const denied = relation.startsWith("not") ? { not: true } : {};
    return { condition: phaseCondition(draft.phase!, relation.endsWith("ends") ? "last" : "visits", { ...denied, ...(relation.endsWith("again") ? { min: 2 } : {}) }) };
  }
  if (isLong(about)) {
    if (about === "span" && (!step || !other)) return { lacks: "pick both steps" };
    const working = isWorkingUnit(draft.unit);
    if (working && "error" in schedule) return { lacks: `Working hours: ${schedule.error}` };
    const hours = working && !("error" in schedule) ? schedule : null, seconds = (value: number | undefined) => value === undefined ? undefined : durationSeconds(String(value), draft.unit, hours?.dayHours);
    const min = seconds(bounds.min), max = seconds(bounds.max);
    const held = {
      ...unmet, ...(about === "span" ? { step, other } : {}), ...(min !== undefined ? { min } : {}), ...(max !== undefined ? { max } : {}),
      ...(hours ? { workingSlots: hours.wire, workingDayHours: hours.dayHours, workingText: hours.text } : {}),
    };
    return { condition: about === "phase" ? phaseCondition(draft.phase!, "time", held) : { kind: about as "duration" | "span", ...held } };
  }
  const column = { key: key!, ...(step ? { step } : {}) };
  if (bounded) return { condition: { kind: "number", ...unmet, ...column, ...bounds } };
  if (relation === "empty" || relation === "filled") return { condition: { kind: "blank", ...(relation === "filled" ? { not: true } : {}), ...column } };
  if (relation === "contains" || relation === "not contains") return draft.text.trim() ? { condition: { kind: "text", ...(relation === "not contains" ? { not: true } : {}), ...column, values: [draft.text.trim()] } } : { lacks: "type a text" };
  return values.length ? { condition: { kind: "value", ...(relation === "not" ? { not: true } : {}), ...column, values } } : { lacks: "pick a value" };
}

/** Round LM-C234: a step's time, a date or the start or end of a case held against another. */
function timeCondition(draft: ConditionDraft, relation: TimeRelation): { condition: CaseCondition } | { lacks: string } {
  const { about, step, than } = draft, key = columnOf(about);
  if (about === "moment" && !step) return { lacks: "pick a step" };
  const moment: CaseMoment = about === "moment" ? { kind: "step", name: step } : key === null ? { kind: about as "start" | "end" } : { kind: "column", name: key };
  const column = columnOf(than);
  const against: CaseMoment = column !== null ? { kind: "column", name: column } : than.startsWith(STEP) ? { kind: "step", name: than.slice(STEP.length) }
    : than ? { kind: than as "start" | "end" } : { kind: "date", name: draft.date };
  if (relation === "later by" || relation === "earlier by") {
    const apart = isWorkingUnit(draft.unit) ? NaN : durationSeconds(draft.min.trim() || "x", draft.unit);
    if (!(apart > 0)) return { lacks: "type how much" };
    if (against.kind === "date" && !against.name) return { lacks: "pick a date or a column" };
    return { condition: { kind: "gap", moment, against, ...(relation === "later by" ? { min: apart } : { max: -apart }) } };
  }
  if (against.kind === "date" && !against.name) return { lacks: "pick a date or a column" };
  return { condition: { kind: "gap", moment, against, ...(relation === "after" ? { min: APART } : relation === "before" ? { max: -APART } : relation === "not before" ? { min: 0 } : { max: 0 }) } };
}

/** A condition as the panel shows it again. */
export function conditionDraft(condition: CaseCondition): ConditionDraft {
  const { kind, not, step = "", other = "", key = "", values = [], min, max } = condition, bounded = min !== undefined || max !== undefined;
  const base: ConditionDraft = { ...newDraft(), ...(not && bounded ? { not: true } : {}) };
  const bounds: ConditionRelation = min !== undefined && max !== undefined ? min === max ? "exactly" : "between" : max !== undefined ? "most" : "least";
  const typed = (value: number | undefined) => value === undefined ? "" : String(value);
  if (kind === "step") return { ...base, about: kind, step, relation: min === undefined && max === undefined ? not ? "not done" : "done" : bounds, min: typed(min), max: typed(max) };
  if (kind === "first" || kind === "last") return { ...base, about: kind, values: [...values], relation: not ? "not" : "is" };
  if (kind === "repeated") return { ...base, about: kind, relation: not ? "not repeated" : "repeated" };
  if (kind === "beside") return { ...base, about: condition.after ? "after" : "before", values: [...values], relation: values.length ? not ? "not" : "is" : not ? "empty" : "filled" };
  if (kind === "alike" || kind === "unlike") return { ...base, about: aboutColumn(key), relation: `${Boolean(not) !== (kind === "unlike") ? "not " : ""}as ${condition.after ? "after" : "before"}` as BesideRelation };
  if (kind === "follows") return { ...base, about: kind, step, other, relation: `${not ? "not " : ""}${condition.directly ? "directly" : "later"}` as ConditionRelation };
  const phase = kind === "phase" ? { name: condition.phase ?? "", steps: values, elsewhere: condition.elsewhere ?? [] } : undefined;
  if (phase && condition.measure !== "time") return { ...newDraft(), about: kind, phase, relation: `${not ? "not " : ""}${condition.measure === "last" ? "ends" : bounded ? "again" : "reached"}` as ConditionRelation };
  if (kind === "duration" || kind === "span" || kind === "phase") {
    const shown = boundsInUnit([min, max], condition.workingSlots ? condition.workingDayHours ?? 8 : undefined);
    return { ...base, about: kind, step, other, ...(phase ? { phase } : {}), relation: bounds === "exactly" ? "between" : bounds, min: shown.shown(min), max: shown.shown(max), unit: shown.unit };
  }
  if (kind === "gap") {
    const { moment, against } = condition, bound = min ?? max ?? 0;
    const relation: TimeRelation = bound === APART ? "after" : bound === -APART ? "before" : bound === 0 ? min === undefined ? "not after" : "not before" : min !== undefined ? "later by" : "earlier by";
    const shown = relation === "later by" || relation === "earlier by" ? boundsInUnit([Math.abs(bound)]) : null;
    return {
      ...base, relation, about: moment?.kind === "step" ? "moment" : moment?.kind === "column" ? aboutColumn(moment.name ?? "") : moment?.kind ?? "end", ...(moment?.kind === "step" ? { step: moment.name ?? "" } : {}),
      than: against?.kind === "column" ? aboutColumn(against.name ?? "") : against?.kind === "step" ? thanStep(against.name ?? "") : against?.kind === "date" ? "" : against?.kind ?? "", date: against?.kind === "date" ? against.name ?? "" : "",
      ...(shown ? { min: shown.shown(Math.abs(bound)), unit: shown.unit } : {}),
    };
  }
  if ((kind === "same" || kind === "differ") && step && other) return { ...base, about: "people", step, other, relation: kind === "same" ? "same column" : "other column" };
  const about = aboutColumn(key);
  if (kind === "same" || kind === "differ" || kind === "difference")
    return { ...base, about, than: aboutColumn(condition.otherKey ?? ""), relation: kind === "same" ? "same column" : kind === "differ" ? "other column" : min !== undefined ? "above column" : "below column" };
  if (kind === "distinct") return { ...base, about, step, relation: min !== undefined ? "many" : "few", min: typed(min ?? max) };
  if (condition.added) return { ...base, about, step, relation: min !== undefined ? "adds least" : "adds most", min: typed(min ?? max) };
  const over = kind === "number" && max === undefined ? besideNumber(min) : null, under = kind === "number" && min === undefined ? besideNumber(max, true) : null;
  if (over !== null || under !== null) return { ...base, about, step, relation: over !== null ? "more" : "less", min: String(over ?? under) };
  if (kind === "number") return { ...base, about, step, relation: bounds, min: typed(min), max: typed(max) };
  if (kind === "blank") return { ...base, about, step, relation: not ? "filled" : "empty" };
  if (kind === "text") return { ...base, about, step, relation: not ? "not contains" : "contains", text: values[0] ?? "" };
  return { ...base, about, step, relation: not ? "not" : "is", values: [...values] };
}

/** The lines the drafts stand for (those that lack nothing), and the place of each of their conditions among the drafts. */
export function draftLines(drafts: readonly (readonly ConditionDraft[])[], schedule: DraftSchedule): { lines: CaseCondition[][]; places: string[] } {
  const lines: CaseCondition[][] = [], places: string[] = [];
  drafts.forEach((line, at) => {
    const whole = line.flatMap((draft, place) => {
      const read = draftCondition(draft, schedule);
      if (!("condition" in read)) return [];
      places.push(`${at}.${place}`);
      return [read.condition];
    });
    if (whole.length) lines.push(whole);
  });
  return { lines, places };
}

/** Round SL: the range a column's numbers are held to by a line of its own, as typed beside its values; null without one. */
export function rangeOf(lines: readonly (readonly ConditionDraft[])[], key: string): { at: number; from: string; to: string } | null {
  const at = lines.findIndex((line) => line.length === 1 && line[0].about === aboutColumn(key) && !line[0].not && !line[0].step && (line[0].relation === "least" || line[0].relation === "most" || line[0].relation === "between"));
  return at < 0 ? null : { at, from: lines[at][0].relation === "most" ? "" : lines[at][0].min, to: lines[at][0].relation === "least" ? "" : lines[at][0].max };
}

/** `lines` with the column's numbers held to that range: a line of its own, changed in its place, or none without bounds. */
export function withRange(lines: ConditionDraft[][], key: string, from: string, to: string): ConditionDraft[][] {
  const known = rangeOf(lines, key), draft: ConditionDraft | null = from || to ? { ...newDraft(), about: aboutColumn(key), relation: from && to ? "between" : from ? "least" : "most", min: from, max: to } : null;
  if (!known) return draft ? [...lines, [draft]] : lines;
  return draft ? lines.map((line, at) => at === known.at ? [draft] : line) : lines.filter((_, at) => at !== known.at);
}
