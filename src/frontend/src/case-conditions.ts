// Round LM-C233: conditions on whole cases, combined. The Filters panel had a field for each kind of filter and all of
// them had to hold: "over 10,000 or for a key customer", "approved twice, or paid without an approval" could not be
// asked, nor two columns of numbers, nor a step done a number of times beside another. A filter now holds lines that
// must all be true of a case, and in each line one condition or several of which one is enough.

//
// Round LM-C234: and two things of one case held against each other: a step's time against a date of the case ("delivered
// after the promised date"), one column against another ("invoiced more than ordered"), who did one step against who did
// another; and how many different values a case has ("worked on by at least 4 people").
//
// Round LM-C237: and the phases of the process (phases.ts): how long a case is in one, whether it comes to it, comes
// back to it, or ends in it.
//
// Round LM-C239: a column that has a value for every step (added-columns.ts) can ask about the steps beside one: which is
// done right before or after it, whether the same person did it, whether the step was done before in the case.

export type CaseConditionKind = "step" | "value" | "text" | "blank" | "number" | "duration" | "span" | "first" | "last" | "follows" | "gap" | "difference" | "same" | "differ" | "distinct" | "phase" | "beside" | "alike" | "unlike" | "repeated";

/** A moment of a case: the date in a column, when a step was done (the last time), its start or end, or a date of the calendar ("2025-03-01").
 * Of a step by itself "start" is when it is done; "before" and "after" are the steps right beside it, "opening" and "closing" the first and last of its case. */
export interface CaseMoment {
  kind: "column" | "step" | "start" | "end" | "date" | "before" | "after" | "opening" | "closing";
  /** The column, the step or the date. */
  name?: string;
}

export interface CaseCondition {
  kind: CaseConditionKind;
  /** The cases of which it is not true. */
  not?: boolean;
  /** The step it is about ("step", "span" from, "follows" from), or the one a column is read on (any step without it). */
  step?: string;
  /** The second step of "span" and "follows". */
  other?: string;
  /** The column of "value", "text", "blank", "number", "distinct" and the first one of "difference", "same" and "differ" ("case:" in front of a case's own attribute). */
  key?: string;
  /** The values of "value", the text of "text", the steps of "first" and "last", and those of the phase. */
  values?: string[];
  /** The second column of "difference", "same" and "differ" ("same" and "differ" read each on its step, where one is given). */
  otherKey?: string;
  /** "gap": `moment` lies min to max seconds after `against` (less than 0: before it). */
  moment?: CaseMoment;
  against?: CaseMoment;
  /** Inclusive: how many times ("step") or values ("distinct"), the number, the first column less the second ("difference"), or seconds ("duration", "span", "gap", "phase"). */
  min?: number;
  max?: number;
  /** "follows": as the very next step, not just at some time after. */
  directly?: boolean;
  /** "duration", "span" and "phase": only these working hours count, with a working day's hours and the schedule as typed (not sent). */
  workingSlots?: string;
  workingDayHours?: number;
  workingText?: string;
  /** "duration" and "phase": the column the steps' starts come from (set as the filters are applied, see start-durations.ts). */
  startColumn?: string;
  startDayFirst?: boolean;
  /** "phase": its name, and the steps of the other phases, which a case leaves it with. */
  phase?: string;
  elsewhere?: string[];
  /** "phase": how often the case comes to it (at all without bounds), how long it is in it, or whether it is in it at its last step. */
  measure?: "visits" | "time" | "last";
  /** Of a step by itself, "beside" (the step beside it is one of `values`, or there is one), "alike" and "unlike" (`key` says the same there, or something else): the step after it, not the one before. */
  after?: boolean;
  /** Round LM-C241, "number": what the numbers of all the case's steps (or of `step`, each time it is done) come to together. */
  added?: boolean;
}

/** The moments that only a step by itself has. */
export const BESIDE_MOMENTS = { before: "the step before", after: "the step after", opening: "the start of the case", closing: "the end of the case" } as const;
export const besideMoment = (kind: string | undefined): string | undefined => Object.hasOwn(BESIDE_MOMENTS, kind ?? "") ? BESIDE_MOMENTS[kind as keyof typeof BESIDE_MOMENTS] : undefined;

const momentCells = (moment: CaseMoment | undefined): string[] => [moment?.kind ?? "", moment?.name ?? ""];

/** The conditions as the server reads them: a row each, the rows of one line under its number. */
export function caseConditionRows(lines: readonly (readonly CaseCondition[])[]): string[][] {
  const bound = (value: number | undefined) => value === undefined ? "" : String(value);
  return lines.flatMap((line, at) => line.map((condition) => {
    const { kind, step = "", other = "", key = "", values = [] } = condition, bounds = [bound(condition.min), bound(condition.max)];
    const rest = kind === "step" ? [step, ...bounds]
      : kind === "value" || kind === "text" ? [key, step, ...values]
        : kind === "blank" ? [key, step]
          : kind === "number" ? [key, step, ...bounds, ...(condition.added ? ["sum"] : [])]
            : kind === "duration" ? [...bounds, condition.workingSlots ?? "", condition.startColumn ?? "", condition.startDayFirst ? "true" : ""]
              : kind === "span" ? [step, other, ...bounds, condition.workingSlots ?? ""]
                : kind === "follows" ? [step, other, condition.directly ? "directly" : "later"]
                  : kind === "gap" ? [...momentCells(condition.moment), ...momentCells(condition.against), ...bounds]
                    : kind === "difference" ? [key, step, condition.otherKey ?? "", other, ...bounds]
                      : kind === "same" || kind === "differ" ? [key, step, condition.otherKey ?? "", other]
                        : kind === "distinct" ? [key, step, ...bounds]
                          : kind === "phase" ? [condition.measure ?? "visits", ...bounds, condition.workingSlots ?? "", condition.startColumn ?? "", condition.startDayFirst ? "true" : "", String(values.length), ...values, ...condition.elsewhere ?? []]
                            : kind === "beside" ? [condition.after ? "after" : "before", ...values]
                              : kind === "alike" || kind === "unlike" ? [key, condition.after ? "after" : "before"]
                                : kind === "repeated" ? [] : values;
    return [String(at + 1), condition.not ? "not" : "is", kind, ...rest];
  }));
}

/** Whether a condition counts from a step's start, which a log may have in a column of its own. */
export const countsFromStarts = ({ kind, measure }: CaseCondition): boolean => kind === "duration" || (kind === "phase" && measure === "time");

/** The steps a condition names. A phase does without one of its steps: it is not about them. */
export const conditionSteps = (condition: CaseCondition): string[] =>
  [condition.step, condition.other, ...[condition.moment, condition.against].map((moment) => moment?.kind === "step" ? moment.name : undefined), ...(condition.kind === "first" || condition.kind === "last" || condition.kind === "beside" ? condition.values ?? [] : [])].filter((name): name is string => Boolean(name));

/** The columns the lines are about. */
export const conditionColumns = (lines: readonly (readonly CaseCondition[])[] | undefined): string[] =>
  (lines ?? []).flatMap((line) => line.flatMap(({ key, otherKey, moment, against }) => [key, otherKey, ...[moment, against].map((of) => of?.kind === "column" ? of.name : undefined)].filter((name): name is string => Boolean(name))));

/** Bounds are met by the number itself: "more than 1,000" is a millionth over it. */
export const JUST_BESIDE = 1e-6;
/** The number a bound is just over (or, for the upper one, just under); null for a bound that is one itself. */
export function besideNumber(value: number | undefined, upper = false): number | null {
  if (value === undefined || Number.isInteger(value) || Math.abs(value) > 1e9) return null;
  const number = Number((upper ? value + JUST_BESIDE : value - JUST_BESIDE).toFixed(6));
  return Number(number.toFixed(3)) === number ? number : null;
}

/** Two moments are apart from a thousandth of a second on. */
export const APART = 0.001;
const MONTH = "(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\\.?", CLOCK = "(?:[ T,]+\\d{1,2}:\\d\\d.*)?";
/** The dates the server reads (written_moment in log_filter.cpp). */
const DATE = new RegExp(`^(?:\\d{4}-\\d\\d-\\d\\d${CLOCK}|\\d{1,2}([./-])\\d{1,2}\\1(?:\\d{4}|\\d\\d)${CLOCK}|\\d{1,2}[-/ ]${MONTH}[-/ ](?:\\d{4}|\\d\\d)${CLOCK}|${MONTH} \\d{1,2},? \\d{4}${CLOCK}|(?:19|20)\\d\\d(?:0[1-9]|1[0-2])(?:0[1-9]|[12]\\d|3[01]))$`, "i");
/** Whether a column's values are dates that can be held against others. */
export function holdsDates(values: readonly string[], share = 0.9): boolean {
  const filled = values.map((value) => value.trim()).filter(Boolean);
  return filled.length > 0 && filled.filter((value) => DATE.test(value)).length >= share * filled.length;
}
