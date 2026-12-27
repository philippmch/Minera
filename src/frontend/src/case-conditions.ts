// Round LM-C233: conditions on whole cases, combined. The Filters panel had a field for each kind of filter and all of
// them had to hold: "over 10,000 or for a key customer", "approved twice, or paid without an approval" could not be
// asked, nor two columns of numbers, nor a step done a number of times beside another. A filter now holds lines that
// must all be true of a case, and in each line one condition or several of which one is enough.

export type CaseConditionKind = "step" | "value" | "text" | "blank" | "number" | "duration" | "span" | "first" | "last" | "follows";

export interface CaseCondition {
  kind: CaseConditionKind;
  /** The cases of which it is not true. */
  not?: boolean;
  /** The step it is about ("step", "span" from, "follows" from), or the one a column is read on (any step without it). */
  step?: string;
  /** The second step of "span" and "follows". */
  other?: string;
  /** The column of "value", "text", "blank" and "number" ("case:" in front of a case's own attribute). */
  key?: string;
  /** The values of "value", the text of "text", the steps of "first" and "last". */
  values?: string[];
  /** Inclusive: how many times ("step"), the number, or seconds ("duration", "span"). */
  min?: number;
  max?: number;
  /** "follows": as the very next step, not just at some time after. */
  directly?: boolean;
  /** "duration" and "span": only these working hours count, with a working day's hours and the schedule as typed (not sent). */
  workingSlots?: string;
  workingDayHours?: number;
  workingText?: string;
  /** "duration": the column the steps' starts come from (set as the filters are applied, see start-durations.ts). */
  startColumn?: string;
  startDayFirst?: boolean;
}

/** The conditions as the server reads them: a row each, the rows of one line under its number. */
export function caseConditionRows(lines: readonly (readonly CaseCondition[])[]): string[][] {
  const bound = (value: number | undefined) => value === undefined ? "" : String(value);
  return lines.flatMap((line, at) => line.map((condition) => {
    const { kind, step = "", other = "", key = "", values = [] } = condition, bounds = [bound(condition.min), bound(condition.max)];
    const rest = kind === "step" ? [step, ...bounds]
      : kind === "value" || kind === "text" ? [key, step, ...values]
        : kind === "blank" ? [key, step]
          : kind === "number" ? [key, step, ...bounds]
            : kind === "duration" ? [...bounds, condition.workingSlots ?? "", condition.startColumn ?? "", condition.startDayFirst ? "true" : ""]
              : kind === "span" ? [step, other, ...bounds, condition.workingSlots ?? ""]
                : kind === "follows" ? [step, other, condition.directly ? "directly" : "later"]
                  : values;
    return [String(at + 1), condition.not ? "not" : "is", kind, ...rest];
  }));
}

/** The steps a condition names. */
export const conditionSteps = (condition: CaseCondition): string[] =>
  [condition.step, condition.other, ...(condition.kind === "first" || condition.kind === "last" ? condition.values ?? [] : [])].filter((name): name is string => Boolean(name));

/** The columns the lines are about. */
export const conditionColumns = (lines: readonly (readonly CaseCondition[])[] | undefined): string[] =>
  (lines ?? []).flatMap((line) => line.flatMap(({ key }) => key ? [key] : []));

/** Bounds are met by the number itself: "more than 1,000" is a millionth over it. */
export const JUST_BESIDE = 1e-6;
/** The number a bound is just over (or, for the upper one, just under); null for a bound that is one itself. */
export function besideNumber(value: number | undefined, upper = false): number | null {
  if (value === undefined || Number.isInteger(value) || Math.abs(value) > 1e9) return null;
  const number = Number((upper ? value + JUST_BESIDE : value - JUST_BESIDE).toFixed(6));
  return Number(number.toFixed(3)) === number ? number : null;
}
