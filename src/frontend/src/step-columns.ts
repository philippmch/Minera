// Round LM-C181: what each step was done with or where, for the columns that change within the cases: the belt a bag was
// sorted on, the workstation a prescription was filled at, the hub a parcel lay in.
//
// The flat cases (flat-cases.ts) keep a value a case and who did each step. That a wait is long at night was therefore told
// of the one belt whose bags wait only once the belt was chosen as the resource: opened from its file, the same log said
// "51 minutes where “Sorted” is between 22:00 and 5:00", which is of one belt in three.
import { saysNothing } from "./attribute-breakdown";
import { CHANGING, MOST_VALUES, NO_VALUE, saysOutcome } from "./case-columns";
import type { FlatCases } from "./flat-cases";
import { inChunks, sharedSlices, type Slices } from "./slices";
import { caseSteps, findStartSource } from "./step-durations";
import type { Trace } from "./types";
import { onlyOffsets } from "./zoned-times";

/** A column's value at each step of the flat cases: its place in `values`, NO_VALUE without one. */
export interface StepColumn { label: string; values: readonly string[]; of: Uint8Array; }

/** Logs of more steps are not read once more for it, and so many columns at most. */
const MOST_STEPS = 600_000, MOST_COLUMNS = 6;

/** The rows a table was read from, for as long as the log is held: a table is kept longer, for the cases a filter leaves out. */
const rowsOf = new WeakMap<Int32Array, WeakRef<readonly Trace[]>>();
export function rememberRows({ steps }: Pick<FlatCases, "steps">, traces: readonly Trace[]): void { rowsOf.set(steps, new WeakRef(traces)); }

const columnsRead = sharedSlices<StepColumn[]>();
/** The columns of a few values that change within the cases; none of a table whose rows are gone, nor where they name the people who do the steps or what came of them. */
export const stepColumnSlices = (table: Pick<FlatCases, "steps" | "offsets" | "people">): Slices<StepColumn[]> => columnsRead(table.steps, [], () => read(table));

function* read({ steps, offsets, people }: Pick<FlatCases, "steps" | "offsets" | "people">): Slices<StepColumn[]> {
  const traces = rowsOf.get(steps)?.deref();
  if (!traces || traces.length !== offsets.length - 1 || steps.length > MOST_STEPS) return [];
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
  const known = new Set(people?.names), columns: StepColumn[] = [];
  for (const [label, column] of found) {
    if (!column || column.values.size < 2 || column.changing <= CHANGING * traces.length || saysOutcome(label)) continue;
    const values = [...column.values.keys()];
    // Amounts and counts are told by their size, and the one who did the step by name.
    if (onlyOffsets(values) || values.every((value) => Number.isFinite(Number(value))) || 2 * values.filter((value) => known.has(value.trim().toLowerCase())).length >= values.length) continue;
    columns.push({ label, values, of: column.of });
    if (columns.length === MOST_COLUMNS) break;
  }
  return columns;
}
