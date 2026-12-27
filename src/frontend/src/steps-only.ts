// Round LM-C241: "Keep" and "Leave out" in the tables of people, teams and columns act on whole cases. The steps of one
// of them alone, such as what a robot did, had to be asked for in the Filters panel ("Only some of the steps"), which
// whoever looks at that very row does not think of. A row now gives the same condition itself.
import type { FilterOptions } from "./api";
import type { CaseCondition } from "./case-conditions";
import { cellAt } from "./lean-cases";
import { inChunks, type Slices } from "./slices";
import type { Trace } from "./types";

const RESOURCE = "org:resource";

/** The steps with a value (one of `values`), a number or none in a column: what a row of a table is about. */
export type StepsWith = Pick<CaseCondition, "kind" | "key" | "step" | "values" | "min" | "max">;

/** The steps of whoever, or whatever, `values` name. */
export const stepsOf = (key: string, values: readonly string[]): StepsWith => ({ kind: "value", key, values: [...values] });

const about = ({ kind, key, step }: CaseCondition) => JSON.stringify([kind, key, step ?? ""]);

/** The filters with only these steps kept, or with them left out. A value left out after another of its column joins it, and one that was kept is taken off those kept. */
export function withStepsOnly<T extends FilterOptions>(filters: T, steps: StepsWith, keep: boolean): T {
  const lines = filters.stepConditions ?? [], values = steps.values ?? [];
  const put = (stepConditions: CaseCondition[][]): T => ({ ...filters, stepConditions });
  const alone = (line: readonly CaseCondition[], not: boolean) => line.length === 1 && Boolean(line[0].not) === not && about(line[0]) === about(steps);
  if (!keep && steps.kind === "value") {
    const kept = lines.findIndex((line) => alone(line, false) && line[0].values!.some((value) => values.includes(value)) && line[0].values!.some((value) => !values.includes(value)));
    if (kept >= 0) return put(lines.map((line, at) => at === kept ? [{ ...line[0], values: line[0].values!.filter((value) => !values.includes(value)) }] : line));
    const out = lines.findIndex((line) => alone(line, true));
    if (out >= 0) return put(lines.map((line, at) => at === out ? [{ ...line[0], values: [...new Set([...line[0].values!, ...values])] }] : line));
  }
  const line: CaseCondition[] = [{ ...steps, ...(keep ? {} : { not: true }) }], same = JSON.stringify(line);
  return lines.some((other) => JSON.stringify(other) === same) ? filters : put([...lines, line]);
}

/** Whether a step is one of them. */
export function stepTest({ kind, key = "", step, values = [], min = -Infinity, max = Infinity }: StepsWith, activities: readonly string[]): (event: Trace["events"][number]) => boolean {
  const wanted = new Set(values), at = step === undefined ? -1 : activities.indexOf(step);
  const cell = (event: Trace["events"][number]) => key === RESOURCE ? event.resource : cellAt(event, key);
  const holds = (event: Trace["events"][number]) => {
    const value = cell(event);
    if (kind === "blank") return !value?.trim();
    if (value === null || value === undefined) return false;
    if (kind === "value") return wanted.has(value);
    const number = value.trim() ? Number(value) : NaN;
    return number >= min && number <= max;
  };
  return step === undefined ? holds : (event) => event.activity === at && holds(event);
}

export interface StepsFound { events: number; all: number; /** The cases with one of them, and those without any other step. */ cases: number; only: number; }

/** How many events they are, in how many cases, and how many cases would be left without a step. */
export function* stepsFoundSlices(traces: readonly Trace[], steps: StepsWith, activities: readonly string[]): Slices<StepsFound> {
  const test = stepTest(steps, activities), found: StepsFound = { events: 0, all: 0, cases: 0, only: 0 };
  yield* inChunks(traces.length, (from, to) => { for (let index = from; index < to; index++) {
    const { events } = traces[index];
    let here = 0;
    for (const event of events) if (test(event)) here++;
    found.events += here; found.all += events.length;
    if (here) { found.cases++; if (here === events.length) found.only++; }
  } });
  return found;
}
