// Round LM-C269: a column that says again how long its step took.
//
// A contact centre's list of calls has the start of each leg and its "Duration". The steps get their end from it
// (csv-step-duration.ts), and the column stayed beside them as if it told one kind of case from another: "Cases with
// Duration “00:00:04” take longer" was that a transfer takes four seconds and only some calls are transferred, and
// "Since Sep 2025 cases with Duration “00:00:00” …" that something else is the last leg.
import { DURATION_UNIT_SECONDS, durationColumn, durationSeconds, tookName, type DurationReading, type DurationUnit } from "./csv-durations";
import { cellAt } from "./lean-cases";
import { caseSteps, findStartSource } from "./step-durations";
import type { Trace } from "./types";

/** Cases read for it, steps it must be read at, and how many of them must have the length it says. */
const SAMPLED = 1000, FEWEST = 20, SAME = 0.95;
/** Without a unit in its name a number may count any of these. */
const UNITS: readonly DurationUnit[] = ["s", "min", "h"];

/** Whether a column named for how long something took has, at (nearly) every step, the time from the step's start to its end. */
export function saysStepLength(traces: readonly Trace[], key: string): boolean {
  if (!tookName(key)) return false;
  const source = findStartSource(traces);
  if (!source) return false;
  const every = Math.max(1, Math.floor(traces.length / SAMPLED)), cells: string[] = [], took: number[] = [];
  for (let index = 0; index < traces.length; index += every) {
    const { events } = traces[index];
    for (const { event, start, end, startEvent } of caseSteps(traces[index], source)) {
      const cell = startEvent === undefined ? null : cellAt(events[event], key);
      if (cell && end >= start) { cells.push(cell); took.push((end - start) / 1000); }
    }
  }
  const column = cells.length < FEWEST ? null : durationColumn(key, cells);
  if (!column) return false;
  const readings: DurationReading[] = column.reading.unit === null && !column.written ? UNITS.map((unit) => ({ ...column.reading, unit })) : [column.reading];
  return readings.some((reading) => {
    // Rounded to the unit it is written in, and to a hundredth of itself ("1.4" hours).
    const least = column.written ? column.twoPart ? 60 : 1 : DURATION_UNIT_SECONDS[reading.unit!];
    let same = 0;
    cells.forEach((cell, at) => { const seconds = durationSeconds(cell, reading); if (seconds !== null && Math.abs(seconds - took[at]) <= Math.max(1, least, 0.01 * took[at])) same++; });
    return same >= SAME * cells.length && new Set(cells).size > 1;
  });
}
