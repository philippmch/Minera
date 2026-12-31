// Round LM-C326: several processes in one log, told apart by a column.
//
// An HR system's report holds raises, job requisitions, hires and requests for time off, each with its own approvals. "In short" began with
// "97% of the cases with Business Process Type “Job Requisition” end with “Recruiter Review”, none of the others", and two more lines said the
// same of hires and raises: how the processes are laid out, which who works there knows. That one department's requests are sent back five
// times as often had no room beside them. The column is named once, with the steps each of its values has alone, and those lines are left out.
import { saysNothing } from "./attribute-breakdown";
import { kindColumns, NO_VALUE, saysDoneYet, saysWhen, type CaseColumn } from "./case-columns";
import { fewestOf } from "./chance";
import type { ComparisonText } from "./compare";
import { isVerdict } from "./verdict-words";
import type { LogCases } from "./over-time";
import { inChunks, type Slices } from "./slices";

export interface KindWays {
  /** The column ("Business Process Type"). */
  label: string;
  /** Its values with steps that (nearly) all of their cases do and (nearly) none of the others, the most cases first. */
  kinds: readonly { value: string; cases: number; steps: readonly number[] }[];
}

/** A step is a kind's own where so many of its finished cases do it and no more of all others. */
const DO = 0.8, OTHERS = 0.02;
/** Values with own steps there must be, what part of all cases they hold, and values a column has at most. */
const KINDS = 2, HELD = 0.4, MOST_VALUES = 12, MOST_STEPS = 200;

/** The column whose values have steps of their own, most of them if there are several; null for a log of one process. */
export function* kindWaySlices({ table, running }: Pick<LogCases, "table" | "running">): Slices<KindWays | null> {
  const { offsets, steps, names, ids, people } = table, size = ids.length, width = names.length, fewest = fewestOf(size);
  const columns = kindColumns(table.columns, people?.names ?? []).filter((column) => tellsKinds(column));
  if (!columns.length || width > MOST_STEPS || width < KINDS + 1) return null;
  const through = columns.map(({ values }) => new Int32Array(values.length * width)), cases = columns.map(({ values }) => new Int32Array(values.length)), all = columns.map(() => new Int32Array(width)), counted = new Int32Array(columns.length), seen = new Int32Array(width);
  yield* inChunks(size, (from, to) => { for (let index = from; index < to; index++) {
    if (running[index]) continue;
    for (const [at, { of }] of columns.entries()) if (of[index] !== NO_VALUE) { cases[at][of[index]]++; counted[at]++; }
    for (let place = offsets[index]; place < offsets[index + 1]; place++) {
      const step = steps[place];
      if (seen[step] === index + 1) continue;
      seen[step] = index + 1;
      for (const [at, { of }] of columns.entries()) if (of[index] !== NO_VALUE) { through[at][of[index] * width + step]++; all[at][step]++; }
    }
  } });
  let best: KindWays | null = null;
  for (const [at, { label, values }] of columns.entries()) {
    const kinds = values.flatMap((value, own) => {
      const its = cases[at][own], others = counted[at] - its;
      if (its < fewest || others < fewest || saysNothing(value)) return [];
      const alone = names.flatMap((_, step) => { const held = through[at][own * width + step]; return held >= DO * its && all[at][step] - held <= OTHERS * others ? [step] : []; });
      return alone.length ? [{ value, cases: its, steps: alone }] : [];
    }).sort((a, b) => b.cases - a.cases);
    if (kinds.length < KINDS || kinds.reduce((sum, kind) => sum + kind.cases, 0) < HELD * counted[at]) continue;
    if (!best || kinds.length > best.kinds.length) best = { label, kinds };
  }
  return best;
}
/** Whether a column can say which process a case is of: not what came of it, nor when it was. */
const tellsKinds = ({ label, values, tells, late, changes }: CaseColumn): boolean => tells && !late && !changes && values.length <= MOST_VALUES && !saysWhen(label) && !saysDoneYet(label, values) && 2 * values.filter(isVerdict).length < values.length;

/** Whether something told of the cases with a value is only that its process has other steps: `label` the column's. */
export const saidByWays = (ways: KindWays | null | undefined, column: string, steps: readonly (number | undefined)[]): boolean => Boolean(ways && ways.label === column && ways.kinds.some((kind) => steps.some((step) => step !== undefined && kind.steps.includes(step))));

/** Kinds named at most. */
const NAMED = 3;
/** "Each “Business Process Type” has steps of its own: “Recruiter Review” with “Job Requisition”, “Onboarding” with “Hire Employee”. Keep one of them to look at it alone." */
export function kindWaysSentence({ label, kinds }: KindWays, names: readonly string[]): ComparisonText[] {
  const told = kinds.slice(0, NAMED), more = kinds.length - told.length;
  return ["The log holds ", { b: "several processes" }, `, each with steps of its own, by ${label}: `,
    ...told.flatMap((kind, at): ComparisonText[] => [at ? at === told.length - 1 && !more ? " and " : ", " : "", `“${names[kind.steps[kind.steps.length - 1]]}” only with `, { b: `“${kind.value}”` }]),
    ...(more ? [` and ${more} more`] : []), ". Keep one of them to look at it alone."];
}
