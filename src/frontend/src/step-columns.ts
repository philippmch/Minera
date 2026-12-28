// Round LM-C181: what each step was done with or where, for the columns that change within the cases: the belt a bag was
// sorted on, the workstation a prescription was filled at, the hub a parcel lay in.
//
// The flat cases (flat-cases.ts) keep a value a case and who did each step. That a wait is long at night was therefore told
// of the one belt whose bags wait only once the belt was chosen as the resource: opened from its file, the same log said
// "51 minutes where “Sorted” is between 22:00 and 5:00", which is of one belt in three.
import { saysNothing } from "./attribute-breakdown";
import { eventNumbers, numberIn } from "./case-amounts";
import { CHANGING, MOST_VALUES, NO_VALUE, saysOutcome } from "./case-columns";
import type { FlatCases } from "./flat-cases";
import { cellAt } from "./lean-cases";
import { inChunks, sharedSlices, type Slices } from "./slices";
import { caseSteps, findStartSource } from "./step-durations";
import type { Trace } from "./types";
import { saysStepLength } from "./step-lengths";
import { onlyOffsets } from "./zoned-times";

/** A column's value at each step of the flat cases: its place in `values`, NO_VALUE without one. */
export interface StepColumn { label: string; values: readonly string[]; of: Uint8Array; /** Round LM-C242: it says what came of the step ("Check result"): to be asked for, not to be found out. */ outcome?: true; }

/** Logs of more steps are not read once more for it, unless it is asked for (round LM-C243: in Tables), and so many columns at most. */
const MOST_STEPS = 600_000, MOST_ASKED = 5_000_000, MOST_COLUMNS = 6;

/** The rows a table was read from, for as long as the log is held: a table is kept longer, for the cases a filter leaves out. */
const rowsOf = new WeakMap<Int32Array, WeakRef<readonly Trace[]>>();
/** The cases a table was read from, while anything holds them. */
export const casesOfTable = ({ steps }: Pick<FlatCases, "steps">): readonly Trace[] | undefined => rowsOf.get(steps)?.deref();
export function rememberRows({ steps }: Pick<FlatCases, "steps">, traces: readonly Trace[]): void { rowsOf.set(steps, new WeakRef(traces)); }

const columnsRead = sharedSlices<StepColumn[]>();
/** The columns of a few values that change within the cases; none of a table whose rows are gone, nor where they name the people who do the steps. What came of the steps is marked. `asked`: somebody waits for them, so that a big log is read too. */
export const stepColumnSlices = (table: Pick<FlatCases, "steps" | "offsets" | "people">, asked = false): Slices<StepColumn[]> => { const most = asked ? MOST_ASKED : MOST_STEPS; return columnsRead(table.steps, [table.steps.length <= most], () => read(table, most)); };

function* read({ steps, offsets, people }: Pick<FlatCases, "steps" | "offsets" | "people">, most: number): Slices<StepColumn[]> {
  const traces = rowsOf.get(steps)?.deref();
  if (!traces || traces.length !== offsets.length - 1 || steps.length > most) return [];
  interface Found { values: Map<string, number>; of: Uint8Array; changing: number; last: number; }
  const source = findStartSource(traces), found = new Map<string, Found | null>();
  yield* inChunks(traces.length, (from, to) => { for (let index = from; index < to; index++) {
    const { events } = traces[index], own = source ? caseSteps(traces[index], source) : null, first = offsets[index];
    for (let at = first; at < offsets[index + 1]; at++) {
      const attributes = events[own ? own[at - first].event : at - first]?.attributes;
      if (attributes) for (const key in attributes) {
        const value = attributes[key];
        if (!value) continue;
        let column = found.get(key);
        if (column === null) continue;
        if (!column) found.set(key, column = { values: new Map(), of: new Uint8Array(steps.length).fill(NO_VALUE), changing: 0, last: -1 });
        let place = column.values.get(value);
        if (place === undefined) {
          if (saysNothing(value)) continue;
          if (column.values.size === MOST_VALUES) { found.set(key, null); continue; }
          column.values.set(value, place = column.values.size);
        }
        // Each case that holds another value than its first one counts once.
        if (column.last !== index && at > first) { for (let before = at - 1; before >= first; before--) if (column.of[before] !== NO_VALUE) { if (column.of[before] !== place) { column.changing++; column.last = index; } break; } }
        column.of[at] = place;
      }
    }
  } });
  const known = new Set(people?.names), columns: StepColumn[] = [], outcomes: StepColumn[] = [];
  for (const [label, column] of found) {
    if (!column || column.values.size < 2 || column.changing <= CHANGING * traces.length) continue;
    const outcome = saysOutcome(label), into = outcome ? outcomes : columns;
    if (into.length === MOST_COLUMNS) continue;
    const values = [...column.values.keys()];
    // Amounts and counts are told by their size, and the one who did the step by name.
    if (onlyOffsets(values) || values.every((value) => Number.isFinite(Number(value))) || saysStepLength(traces, label) || 2 * values.filter((value) => known.has(value.trim().toLowerCase())).length >= values.length) continue;
    into.push({ label, values, of: column.of, ...(outcome ? { outcome } : {}) });
  }
  return [...columns, ...outcomes];
}

const numbersRead = sharedSlices<Float64Array | null>();
/** Round LM-C242: the number each step of the flat cases has in a column, NaN without one; null for a table whose rows are gone. A step with its start and its completion on two rows has that of the completion. */
export const stepNumberSlices = (table: Pick<FlatCases, "steps" | "offsets">, key: string): Slices<Float64Array | null> => numbersRead(table.steps, [key], () => readNumbers(table, key));

const casesRead = sharedSlices<Float64Array | null>();
/** The number of each case in a column by its id ("event:Minutes", "case:Score"): what its steps have added up, or the last of them. */
export const caseNumberSlices = (table: Pick<FlatCases, "steps" | "offsets">, id: string, added: boolean): Slices<Float64Array | null> => casesRead(table.steps, [id, added], () => readCases(table, id, added));

function* readCases(table: Pick<FlatCases, "steps" | "offsets">, id: string, added: boolean): Slices<Float64Array | null> {
  const { steps, offsets } = table, size = offsets.length - 1, [level, key] = id.split(/:(.*)/su), numbers = new Float64Array(size).fill(NaN);
  if (level === "case") {
    const traces = rowsOf.get(steps)?.deref();
    if (!traces || traces.length !== size) return null;
    yield* inChunks(size, (from, to) => { for (let index = from; index < to; index++) numbers[index] = numberIn(traces[index].attributes?.[key]); });
    return numbers;
  }
  const values = yield* stepNumberSlices(table, key);
  if (!values) return null;
  yield* inChunks(size, (from, to) => { for (let index = from; index < to; index++) for (let at = offsets[index]; at < offsets[index + 1]; at++) if (!Number.isNaN(values[at])) numbers[index] = added ? (numbers[index] || 0) + values[at] : values[at]; });
  return numbers;
}

function* readNumbers({ steps, offsets }: Pick<FlatCases, "steps" | "offsets">, key: string): Slices<Float64Array | null> {
  const traces = rowsOf.get(steps)?.deref();
  if (!traces || traces.length !== offsets.length - 1) return null;
  const source = findStartSource(traces), numbers = new Float64Array(steps.length).fill(NaN), eventsOf = eventNumbers(traces, key, (cells) => numberIn(cells[key]));
  yield* inChunks(traces.length, (from, to) => { for (let index = from; index < to; index++) {
    let at = offsets[index];
    if (!source) { eventsOf(index, (value) => { numbers[at++] = value; }); continue; }
    const { events } = traces[index];
    for (const { event } of caseSteps(traces[index], source)) numbers[at++] = numberIn(cellAt(events[event], key));
  } });
  return numbers;
}
