// Round LM-C297: the steps nobody has done yet though their own day has passed.
//
// A list of tasks has a due date on every row, and the rows of what is still to do have no time of completion. That laptops are handed
// over 4 days late was told, and of the 60 people whose security training was due weeks ago and has not taken place nothing was,
// though they are the ones somebody can see to today. overdue.ts knew a date a case alone.
import type { ComparisonText } from "./compare";
import { saysDoneYet, saysOutcome, STILL_OPEN } from "./case-columns";
import { cellAt, eventsIn } from "./lean-cases";
import type { LogCases } from "./over-time";
import { inChunks, type Slices } from "./slices";
import { ascending } from "./sorted";
import { casesOfTable } from "./step-columns";
import { caseSteps, findStartSource, startNamed } from "./step-durations";
import { stepPlanSlices } from "./step-plans";
import { mostOftenSlices, type LateWhy } from "./target-late";
import { MET, MISSED, OPEN } from "./case-target";

export interface OverdueTasks {
  /** The planned column of the rows. */
  label: string;
  /** How many tasks are overdue, the steps they are, the commonest first, and the places of the cases that have one, those overdue longest first. */
  tasks: number;
  steps: readonly { name: string; tasks: number }[];
  ids: Int32Array;
  /** How long half of the tasks are overdue at most (seconds). */
  typical: number;
  often: LateWhy["often"];
}

/** Rows without a completion, at most, of a table where the empty cell means "not done": with more of them it is not always filled in. */
const UNDONE = 0.4;
/** Overdue tasks for it to be told, and the part of all whose day has come they may be. */
const FEWEST = 5, AT_MOST = 0.25;
/** Cases read to find the status, and how many texts one may have. */
const SAMPLED = 400, TEXTS = 12;
/** Steps named beside their number. */
export const STEPS_NAMED = 3;

/** The column that says of each step whether it is done yet, if there is one. */
function statusColumn(traces: NonNullable<ReturnType<typeof casesOfTable>>): string | null {
  const seen = new Map<string, Set<string>>();
  for (let index = 0, every = Math.max(1, Math.floor(traces.length / SAMPLED)); index < traces.length; index += every) for (const { attributes } of traces[index].events) if (attributes) for (const key in attributes) {
    const value = attributes[key];
    if (!value) continue;
    const texts = seen.get(key);
    if (texts) { if (texts.size <= TEXTS) texts.add(value); } else if (!seen.has(key)) seen.set(key, new Set(saysOutcome(key) ? [value] : []));
  }
  return [...seen].find(([key, texts]) => texts.size > 1 && saysDoneYet(key, [...texts]))?.[0] ?? null;
}

/** The tasks whose own day has passed as the log ends and that nobody has done, one item for each planned column. */
export function* overdueTaskSlices({ table, running, end }: LogCases): Slices<OverdueTasks[]> {
  const { starts, ends, steps, offsets, names } = table, traces = casesOfTable(table), size = table.ids.length;
  if (!traces || traces.length !== size) return [];
  const plans = (yield* stepPlanSlices(table)).filter(({ label }) => !startNamed(label));
  if (!plans.length) return [];
  const source = findStartSource(traces), status = statusColumn(traces);
  // What is not done yet has a word that says so, or a start and no end.
  if (status === null && !starts) return [];
  const undone = new Uint8Array(steps.length);
  let left = 0;
  yield* inChunks(size, (from, to) => { for (let index = from; index < to; index++) {
    const { events } = traces[index], own = source ? caseSteps(traces[index], source) : null, first = offsets[index], many = own?.length ?? eventsIn(traces[index]);
    for (let place = 0; place < many; place++) {
      const at = first + place;
      if (starts && !Number.isNaN(starts[at]) || Number.isNaN(ends[at])) continue;
      left++;
      // Without a word on it, what a case that is over has left out will not be done any more.
      if (status === null ? running[index] : STILL_OPEN.test((cellAt(events[own ? own[place].event : place], status) ?? "").trim())) undone[at] = 1;
    }
  } });
  if (!left || starts && left > UNDONE * steps.length) return [];
  const found: OverdueTasks[] = [];
  for (const { label, at: planned } of plans) {
    const met = new Int8Array(size).fill(OPEN), waited: number[] = [], oldest = new Float64Array(size).fill(Infinity), of = new Uint32Array(names.length);
    let due = 0;
    yield* inChunks(size, (from, to) => { for (let index = from; index < to; index++) for (let at = offsets[index]; at < offsets[index + 1]; at++) {
      if (!(planned[at] < end)) continue;
      due++;
      if (!undone[at]) { if (met[index] === OPEN) met[index] = MET; continue; }
      met[index] = MISSED;
      waited.push((end - planned[at]) / 1000); of[steps[at]]++;
      oldest[index] = Math.min(oldest[index], planned[at]);
    } });
    if (waited.length < FEWEST || waited.length > AT_MOST * due) continue;
    const times = ascending(waited), ids = Int32Array.from(met.keys()).filter((index) => met[index] === MISSED).sort((a, b) => oldest[a] - oldest[b]);
    found.push({ label, tasks: waited.length, ids, typical: times[Math.ceil(0.5 * times.length) - 1], often: yield* mostOftenSlices({ met }, table),
      steps: [...of].flatMap((tasks, step) => tasks ? [{ name: names[step], tasks }] : []).sort((a, b) => b.tasks - a.tasks) });
  }
  return found;
}

const counted = (many: number, one: string) => `${many.toLocaleString("en-US")} ${one}${many === 1 ? "" : "s"}`;
/** " Most are “Security training” (31)." or " The most are “Security training” (31), “Medical check” (20) and “Laptop ordered” (9)." */
export function taskStepsText({ steps, tasks }: Pick<OverdueTasks, "steps" | "tasks">): string {
  const times = ({ name, tasks: many }: OverdueTasks["steps"][number]) => `“${name}” (${many.toLocaleString("en-US")})`;
  if (steps.length === 1) return ` All are “${steps[0].name}”.`;
  if (steps[0].tasks > 0.6 * tasks) return ` Most are ${times(steps[0])}.`;
  const named = steps.slice(0, STEPS_NAMED).map(times);
  return ` ${steps.length > STEPS_NAMED ? "The most are" : "They are"} ${named.slice(0, -1).join(", ")} and ${named.at(-1)}.`;
}
/** "148 steps of 120 cases are overdue as the log ends: their “Due date” has passed, typically 9 days ago, and they are not done yet." */
export const overdueTasksWords = (item: OverdueTasks, duration: (seconds: number) => string): ComparisonText[] =>
  [{ b: counted(item.tasks, "step") }, ` of ${counted(item.ids.length, "case")} are `, { b: "overdue" }, ` as the log ends: their “${item.label}” has passed, typically ${duration(item.typical)} ago, and nobody has done them yet.${taskStepsText(item)}`];
