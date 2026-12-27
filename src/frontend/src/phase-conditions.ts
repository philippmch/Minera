// Round LM-C237: conditions on the phases of the process (phases.ts), for the filters and the rules of a column of one's
// own. A condition holds the steps of its phase and those of the others, so it says the same on the server, in a saved
// analysis and on the next export; when the phases are changed, it follows them.
import type { FilterOptions } from "./api";
import type { CaseCondition } from "./case-conditions";
import { ownTablesOf, setOwnTables } from "./own-tables";
import { setPhases, tablesWithPhases, type Phase } from "./phases";

/** A phase as a condition holds it. */
export interface PhaseSteps { name: string; steps: readonly string[]; elsewhere: readonly string[] }

export const phaseSteps = (phases: readonly Phase[], name: string): PhaseSteps | null => {
  const phase = phases.find((other) => other.name === name);
  return phase ? { name, steps: phase.steps, elsewhere: phases.flatMap((other) => other === phase ? [] : other.steps) } : null;
};

/** A condition on a phase: its bounds, the working hours that count and the rest as given. */
export const phaseCondition = ({ name, steps, elsewhere }: PhaseSteps, measure: NonNullable<CaseCondition["measure"]>, rest: Partial<CaseCondition> = {}): CaseCondition =>
  ({ kind: "phase", ...rest, phase: name, values: [...steps], elsewhere: [...elsewhere], measure });

/** Keeps the phases as they were set, and has the log's own tables call them by the names they have now. */
export function putPhases(log: string, phases: readonly Phase[], renamed: ReadonlyMap<string, string>): void {
  setPhases(log, phases);
  if (renamed.size) setOwnTables(log, tablesWithPhases(ownTablesOf(log), renamed));
}

/** The filters with their conditions on phases, also those of added columns, as the phases are now; the same object where nothing changes. A phase that is gone stays as it was asked for. */
export function filtersWithPhases<T extends FilterOptions>(filters: T, phases: readonly Phase[], renamed: ReadonlyMap<string, string> = new Map()): T {
  let changed = false;
  const follow = (condition: CaseCondition): CaseCondition => {
    const now = condition.kind === "phase" && condition.phase !== undefined ? phaseSteps(phases, renamed.get(condition.phase) ?? condition.phase) : null;
    if (!now) return condition;
    const next = { ...condition, phase: now.name, values: [...now.steps], elsewhere: [...now.elsewhere] };
    if (JSON.stringify(next) === JSON.stringify(condition)) return condition;
    changed = true;
    return next;
  };
  const caseConditions = filters.caseConditions?.map((line) => line.map(follow));
  const addedColumns = filters.addedColumns?.map((column) => column.rules ? { ...column, rules: column.rules.map((rule) => ({ ...rule, when: rule.when.map((line) => line.map(follow)) })) } : column);
  return changed ? { ...filters, ...(caseConditions ? { caseConditions } : {}), ...(addedColumns ? { addedColumns } : {}) } : filters;
}

/** The filters with one more condition that must be true of a case; the same one asked before is not asked twice. */
export function withCondition<T extends FilterOptions>(filters: T, condition: CaseCondition): T {
  const asked = filters.caseConditions ?? [], same = JSON.stringify([condition]);
  return asked.some((line) => JSON.stringify(line) === same) ? filters : { ...filters, caseConditions: [...asked, [condition]] };
}
