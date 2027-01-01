// Round SR: columns that only say what time of the day a step was done at.
//
// A factory's export has a "Shift" on every row. "Cases with Shift “Late” on “Grinding” typically wait 3 hours from “Hardening”, the others 1.4" was told
// as if the late shift were slow: the furnace is emptied shortly before it begins, and what the shift before did not get to is left for it. And since a
// furnace is no longer filled at night "80% of the urgent orders have Shift “Night”, 93% before" stood among the first lines. At which hours cases wait longer
// is asked by when the wait began (week-times.ts); who gets what is left over is not slow for it.
import type { AttributeBreakdown } from "./attribute-breakdown";
import { codedColumn } from "./event-codes";
import type { FlatCases } from "./flat-cases";
import { cellIn } from "./lean-cases";
import type { LogClock } from "./log-clock";
import { inChunks, type Slices } from "./slices";
import type { Trace } from "./types";
import { hourOf } from "./week-times";

/** Values of such a column at most, events looked at, and those it takes. */
const MOST_VALUES = 8, SAMPLED = 60_000, FEWEST = 200;
/** The part of the events that may have another value than most of their hour, of all and of those that do not have the most common one. */
const ODD = 0.06, ODD_OF_REST = 0.15;

const known = new WeakMap<readonly Trace[], Map<string, boolean>>();
/** The event columns whose value is told by the hour (of a step's start, or of its end) and not by the step. */
export function* clockColumnSlices(traces: readonly Trace[], { offsets, steps, ends, starts, names }: FlatCases, breakdowns: readonly AttributeBreakdown[], clock: LogClock): Slices<ReadonlySet<string>> {
  const asked = breakdowns.filter(({ key, level, perCase, dates, list, distinct, values }) => level === "event" && key !== "org:resource" && !perCase && !dates && !list && distinct > 1 && distinct <= MOST_VALUES && values.length > 1).map(({ key }) => key);
  let of = known.get(traces);
  if (!of) known.set(traces, of = new Map());
  const every = Math.max(1, Math.ceil(steps.length / SAMPLED));
  for (const key of asked) {
    if (of.has(key)) continue;
    const coded = codedColumn(traces, key), values = new Map<string, number>(), width = names.length, times = starts ? [starts, ends] : [ends], byHour = times.map(() => new Float64Array(24 * MOST_VALUES)), byStep = new Float64Array(width * MOST_VALUES), all = new Float64Array(MOST_VALUES);
    let count = 0;
    yield* inChunks(Math.ceil(traces.length / every), (from, to) => { for (let turn = from; turn < to; turn++) {
      const index = turn * every;
      for (let at = offsets[index]; at < offsets[index + 1]; at++) {
        const event = at - offsets[index], code = coded ? coded.codes[coded.starts[index] + event] : 0, text = coded ? code ? coded.texts[code - 1] : null : cellIn(traces[index], event, key);
        if (!text || Number.isNaN(ends[at])) continue;
        const value = values.get(text) ?? values.set(text, values.size).get(text)!;
        if (value >= MOST_VALUES) continue;
        count++; all[value]++; byStep[steps[at] * MOST_VALUES + value]++;
        times.forEach((when, place) => { byHour[place][hourOf(clock, when[at] <= ends[at] ? when[at] : ends[at]) * MOST_VALUES + value]++; });
      }
    } });
    /** The events that have not the value most of their row have. */
    const odd = (rows: Float64Array) => { let held = 0; for (let row = 0; row < rows.length; row += MOST_VALUES) held += Math.max(...rows.subarray(row, row + MOST_VALUES)); return count - held; };
    const rest = odd(all), hours = Math.min(...byHour.map(odd));
    of.set(key, values.size > 1 && values.size <= MOST_VALUES && count >= FEWEST && hours <= ODD * count && hours <= ODD_OF_REST * rest && hours < 0.5 * odd(byStep));
  }
  return new Set(asked.filter((key) => of.get(key)));
}
