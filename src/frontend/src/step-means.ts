// Round SS: by whom and with what each step was done, for the findings that ask what one person or one machine did not do for some time.
//
// The flat cases keep a value a case (flat-cases.ts), and step-columns.ts reads the columns of a few values that change within them, of smaller logs. An adjuster
// away for three weeks is one of sixty, and a factory's log of a million events has thirty machines: here every value of up to a few hundred is numbered.
import { saysOutcome } from "./case-columns";
import { codedColumn } from "./event-codes";
import type { FlatCases } from "./flat-cases";
import { cellIn, columnsOf, stepsIn } from "./lean-cases";
import { inChunks, type Slices } from "./slices";
import { caseSteps, findStartSource, stepStartNamed } from "./step-durations";
import { casesOfTable } from "./step-columns";

export interface StepMeans {
  /** The column's name; absent for the people of the log. */
  label?: string;
  values: readonly string[];
  /** The place in `values` at each step of the flat cases, -1 without one. */
  of: Int32Array;
}

/** Columns read at most, values they may have, and events looked at for their names. */
const MOST_COLUMNS = 6, MOST_VALUES = 300, SAMPLED = 400;

/** Who did each step, and the columns that say with what or where it was done. `apart`: columns whose cases are looked at already. */
export function* stepMeansSlices({ names, offsets, steps, people, ids }: FlatCases, apart: ReadonlySet<string>, /** Round TG: these columns alone, and not the people. */ only?: ReadonlySet<string>): Slices<StepMeans[]> {
  const means: StepMeans[] = !only && people && people.names.length > 1 && people.names.length <= MOST_VALUES ? [{ values: people.spelled ?? people.names, of: people.of }] : [], traces = casesOfTable({ steps });
  if (!traces || traces.length !== ids.length || names.length < 2) return means;
  const keys = new Set<string>(), every = Math.max(1, Math.floor(traces.length / SAMPLED)), known = new Set(people?.names), source = findStartSource(traces);
  for (let index = 0; index < traces.length; index += every) { const { events } = traces[index]; if (events.length) for (const key in columnsOf(events[Math.floor(index / every) % events.length])) keys.add(key); }
  for (const key of keys) {
    if (means.length > MOST_COLUMNS) break;
    if (apart.has(key) || only && !only.has(key) || saysOutcome(key) || stepStartNamed(key)) continue;
    const places = new Map<string, number>(), values: string[] = [], of = new Int32Array(steps.length).fill(-1), coded = codedColumn(traces, key), byCode = coded ? new Int32Array(coded.texts.length + 1).fill(-2) : null;
    if (coded && coded.texts.length > MOST_VALUES) continue;
    const placeOf = (text: string | null | undefined) => {
      const plain = text?.trim();
      if (!plain) return -1;
      let place = places.get(plain);
      if (place === undefined) { places.set(plain, place = values.length); values.push(plain); }
      return place;
    };
    let many = false;
    yield* inChunks(traces.length, (from, to) => { for (let index = from; index < to && !many; index++) {
      const first = offsets[index], size = offsets[index + 1] - first, own = stepsIn(traces[index]);
      // The events in the order of the flat cases: nearly always as they stand.
      let same = own.length === size;
      for (let at = 0; at < size && same; at++) same = own[at] === steps[first + at];
      const moved = same ? null : source ? caseSteps(traces[index], source) : null;
      if (!same && moved?.length !== size) continue;
      for (let at = 0; at < size; at++) {
        const event = moved ? moved[at].event : at;
        if (coded && byCode) { const code = coded.codes[coded.starts[index] + event]; if (code) of[first + at] = byCode[code] === -2 ? byCode[code] = placeOf(coded.texts[code - 1]) : byCode[code]; }
        else of[first + at] = placeOf(cellIn(traces[index], event, key));
      }
      many = values.length > MOST_VALUES;
    } });
    // Amounts and dates are no means, and those who do the steps are asked by name.
    if (many || values.length < 2 || 2 * values.filter((value) => /^[-+\d.,:/\s]+(?:T[\d:.]+Z?)?$/.test(value)).length >= values.length || 2 * values.filter((value) => known.has(value.toLowerCase())).length >= values.length) continue;
    means.push({ label: key, values, of });
  }
  return means;
}
