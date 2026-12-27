// Round LM-C233: the conditions of case-conditions.ts while they are put together in the Filters panel.
import { besideNumber, JUST_BESIDE, type CaseCondition } from "./case-conditions";
import { durationSeconds, isWorkingUnit, type DurationUnit } from "./duration-units";
import { boundsInUnit } from "./filter-form-seed";

/** What a condition's bounds are typed as. */
export type BoundRelation = "least" | "most" | "between" | "exactly";
export type ConditionRelation = BoundRelation | "more" | "less" | "done" | "not done" | "is" | "not" | "contains" | "not contains" | "empty" | "filled" | "later" | "directly" | "not later" | "not directly";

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
}

const BOUNDS: readonly [ConditionRelation, string][] = [["least", "at least"], ["most", "at most"], ["between", "between"], ["exactly", "exactly"]];
const COLUMN = "column:";
export const columnOf = (about: string): string | null => about.startsWith(COLUMN) ? about.slice(COLUMN.length) : null;
export const aboutColumn = (key: string): string => COLUMN + key;

/** What can be said about a step, a time or a column, the first of them the one it begins with. */
export function relationsFor(about: string, numeric: boolean): readonly [ConditionRelation, string][] {
  if (about === "step") return [["done", "is done"], ["not done", "is not done"], ["least", "is done at least"], ["most", "is done at most"], ["exactly", "is done exactly"], ["between", "is done between"]];
  if (about === "first" || about === "last") return [["is", "is"], ["not", "is not"]];
  if (about === "follows") return [["later", "is later followed by"], ["directly", "is directly followed by"], ["not later", "is never followed by"], ["not directly", "is not directly followed by"]];
  if (about === "duration" || about === "span") return BOUNDS.slice(0, 3);
  const words: [ConditionRelation, string][] = [["is", "is"], ["not", "is not"], ["contains", "contains"], ["not contains", "does not contain"], ["empty", "is empty"], ["filled", "is filled in"]];
  return numeric ? [["more", "is more than"], ["less", "is less than"], ...BOUNDS.map(([relation, text]): [ConditionRelation, string] => [relation, `is ${text}`]), ...words] : words;
}

export const newDraft = (): ConditionDraft => ({ about: "", relation: "is", step: "", other: "", values: [], text: "", min: "", max: "", unit: "days" });

/** The draft turned to another subject; what fits the new one stays. */
export function draftAbout(draft: ConditionDraft, about: string, numeric: boolean): ConditionDraft {
  const relations = relationsFor(about, numeric), stepped = (kind: string) => kind === "step" || kind === "span" || kind === "follows";
  return {
    ...newDraft(), about, unit: draft.unit,
    relation: draft.about && relations.some(([relation]) => relation === draft.relation) ? draft.relation : relations[0][0],
    ...(stepped(draft.about) && stepped(about) ? { step: draft.step, other: draft.other } : {}),
    ...(["first", "last"].includes(draft.about) && ["first", "last"].includes(about) ? { values: draft.values } : {}),
  };
}

export type DraftSchedule = { wire: string; dayHours: number; text: string } | { error: string };

const NUMBER = /^[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?$/i;

/** The condition a draft stands for, or what it still lacks. */
export function draftCondition(draft: ConditionDraft, schedule: DraftSchedule): { condition: CaseCondition } | { lacks: string } {
  const { about, relation, step, other, values } = draft, key = columnOf(about), unmet = draft.not ? { not: true } : {};
  if (!about) return { lacks: "choose what it is about" };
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
  if (about === "duration" || about === "span") {
    if (about === "span" && (!step || !other)) return { lacks: "pick both steps" };
    const working = isWorkingUnit(draft.unit);
    if (working && "error" in schedule) return { lacks: `Working hours: ${schedule.error}` };
    const hours = working && !("error" in schedule) ? schedule : null, seconds = (value: number | undefined) => value === undefined ? undefined : durationSeconds(String(value), draft.unit, hours?.dayHours);
    const min = seconds(bounds.min), max = seconds(bounds.max);
    return { condition: {
      kind: about, ...unmet, ...(about === "span" ? { step, other } : {}), ...(min !== undefined ? { min } : {}), ...(max !== undefined ? { max } : {}),
      ...(hours ? { workingSlots: hours.wire, workingDayHours: hours.dayHours, workingText: hours.text } : {}),
    } };
  }
  const column = { key: key!, ...(step ? { step } : {}) };
  if (bounded) return { condition: { kind: "number", ...unmet, ...column, ...bounds } };
  if (relation === "empty" || relation === "filled") return { condition: { kind: "blank", ...(relation === "filled" ? { not: true } : {}), ...column } };
  if (relation === "contains" || relation === "not contains") return draft.text.trim() ? { condition: { kind: "text", ...(relation === "not contains" ? { not: true } : {}), ...column, values: [draft.text.trim()] } } : { lacks: "type a text" };
  return values.length ? { condition: { kind: "value", ...(relation === "not" ? { not: true } : {}), ...column, values } } : { lacks: "pick a value" };
}

/** A condition as the panel shows it again. */
export function conditionDraft(condition: CaseCondition): ConditionDraft {
  const { kind, not, step = "", other = "", key = "", values = [], min, max } = condition, bounded = min !== undefined || max !== undefined;
  const base: ConditionDraft = { ...newDraft(), ...(not && bounded ? { not: true } : {}) };
  const bounds: ConditionRelation = min !== undefined && max !== undefined ? min === max ? "exactly" : "between" : max !== undefined ? "most" : "least";
  const typed = (value: number | undefined) => value === undefined ? "" : String(value);
  if (kind === "step") return { ...base, about: kind, step, relation: min === undefined && max === undefined ? not ? "not done" : "done" : bounds, min: typed(min), max: typed(max) };
  if (kind === "first" || kind === "last") return { ...base, about: kind, values: [...values], relation: not ? "not" : "is" };
  if (kind === "follows") return { ...base, about: kind, step, other, relation: `${not ? "not " : ""}${condition.directly ? "directly" : "later"}` as ConditionRelation };
  if (kind === "duration" || kind === "span") {
    const shown = boundsInUnit([min, max], condition.workingSlots ? condition.workingDayHours ?? 8 : undefined);
    return { ...base, about: kind, step, other, relation: bounds === "exactly" ? "between" : bounds, min: shown.shown(min), max: shown.shown(max), unit: shown.unit };
  }
  const about = aboutColumn(key);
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
