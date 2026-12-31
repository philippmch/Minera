// Round LM-C269: when each step was planned for, where a table has the plan on every row.
//
// A turnaround's tasks, a maintenance plan or a project's activities are a row a step, each with its own "Scheduled" or "Due date" beside
// when it was done. Only a date that stays the same through a case was read as one (case-dates.ts), and so nothing was said of the aircraft
// fuelled half an hour late.
import { dayFirstDates, readsAsDate } from "./attribute-breakdown";
import { dateInstant, endOfDay } from "./case-dates";
import { plannedColumnName } from "./csv-column-guess";
import type { FlatCases } from "./flat-cases";
import { cellAt, eventsIn } from "./lean-cases";
import { logClock } from "./log-clock";
import { inChunks, sharedSlices, type Slices } from "./slices";
import { casesOfTable } from "./step-columns";
import { caseSteps, findStartSource, SEEN_UNTIL } from "./step-durations";

export interface StepPlan {
  label: string;
  /** When each step of the flat cases was planned for (ms), the end of the day for a day alone; NaN without one. */
  at: Float64Array;
  /** They are days, without a time of day. */
  days: boolean;
}

/** Cases read to find the columns, planned columns read at most, and different dates kept. */
const SAMPLED = 400, MOST = 3, MANY_DATES = 20_000;

/** The planned dates that change from step to step; none of a table whose rows are gone. */
export const stepPlanSlices = (table: Pick<FlatCases, "steps" | "offsets" | "dates">): Slices<StepPlan[]> => plansOf(table, [], () => findStepPlans(table));
const plansOf = sharedSlices<StepPlan[]>();
/** Round LM-C335: the dates of other names that change from step to step, such as when each task was handed out. */
export const stepDateSlices = (table: Pick<FlatCases, "steps" | "offsets" | "dates">, named: (column: string) => boolean): Slices<StepPlan[]> => datesOf(table, [named], () => findStepPlans(table, named));
const datesOf = sharedSlices<StepPlan[]>();

function* findStepPlans(table: Pick<FlatCases, "steps" | "offsets" | "dates">, named: (column: string) => boolean = plannedColumnName): Slices<StepPlan[]> {
  const { steps, offsets, dates } = table, traces = casesOfTable(table), size = offsets.length - 1;
  if (!traces || traces.length !== size) return [];
  const seen = new Map<string, { filled: number; dates: number }>();
  for (let index = 0, every = Math.max(1, Math.floor(size / SAMPLED)); index < size; index += every) for (const { attributes } of traces[index].events) if (attributes) for (const key in attributes) {
    const value = attributes[key];
    if (!value || key === SEEN_UNTIL) continue;
    let column = seen.get(key);
    if (!column) seen.set(key, column = { filled: 0, dates: named(key) ? 0 : NaN });
    column.filled++;
    if (readsAsDate(value)) column.dates++;
  }
  const plans: StepPlan[] = [], source = findStartSource(traces), clock = logClock(traces);
  for (const [label, column] of seen) {
    if (!(column.dates >= 0.9 * column.filled) || dates?.has(`event:${label}`) || source?.kind === "column" && source.key === label) continue;
    if (plans.length === MOST) break;
    yield;
    const texts: (string | null)[] = new Array(steps.length).fill(null);
    yield* inChunks(size, (from, to) => { for (let index = from; index < to; index++) {
      const { events } = traces[index], own = source ? caseSteps(traces[index], source) : null, first = offsets[index], many = own?.length ?? eventsIn(traces[index]);
      for (let place = 0; place < many; place++) texts[first + place] = cellAt(events[own ? own[place].event : place], label) || null;
    } });
    const dayFirst = dayFirstDates(texts), read = new Map<string, number>(), at = new Float64Array(steps.length).fill(NaN);
    let days = true;
    yield* inChunks(steps.length, (from, to) => { for (let place = from; place < to; place++) {
      const text = texts[place];
      if (text === null) continue;
      let time = read.get(text);
      if (time === undefined) {
        time = dateInstant(text, dayFirst, clock);
        if (days && !Number.isNaN(time) && !endOfDay(clock, time)) days = false;
        if (read.size < MANY_DATES) read.set(text, time);
      }
      at[place] = time;
    } });
    plans.push({ label, at, days });
  }
  return plans;
}
