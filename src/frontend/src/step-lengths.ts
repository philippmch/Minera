// Round LM-C269: a column that says again how long its step took.
//
// A contact centre's list of calls has the start of each leg and its "Duration". The steps get their end from it
// (csv-step-duration.ts), and the column stayed beside them as if it told one kind of case from another: "Cases with
// Duration “00:00:04” take longer" was that a transfer takes four seconds and only some calls are transferred, and
// "Since Sep 2025 cases with Duration “00:00:00” …" that something else is the last leg.
import { DURATION_UNIT_SECONDS, durationColumn, durationSeconds, tookName, type DurationReading, type DurationUnit } from "./csv-durations";
import { eventTimes } from "./attribute-breakdown";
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

/** How many of the steps must cost the same for each hour, and how far from it a rounded amount may be. */
const ONE_RATE = 0.9, RATE_APART = 0.05;
/**
 * Round LM-C331: an amount that is the time of its own step at an hourly rate, as a garage bills its mechanics: "“Brakes” typically takes longer with
 * Labour (£) of 200 or more" and four lines like it said of each step that long work costs more. `key`: a column of amounts.
 */
export function costsStepLength(traces: readonly Trace[], key: string): boolean {
  const source = findStartSource(traces);
  if (!source) return false;
  const every = Math.max(1, Math.floor(traces.length / SAMPLED)), costs: number[] = [], took: number[] = [];
  for (let index = 0; index < traces.length; index += every) {
    const { events } = traces[index];
    for (const { event, start, end, startEvent } of caseSteps(traces[index], source)) {
      const cost = startEvent === undefined ? NaN : Number(cellAt(events[event], key)?.trim() || NaN);
      if (cost > 0 && end > start) { costs.push(cost); took.push((end - start) / 1000); }
    }
  }
  if (costs.length < FEWEST || new Set(costs).size < FEWEST / 2) return false;
  // A step written down to the minute may have taken half a minute more or less.
  const rates = costs.map((cost, at) => cost / took[at]).sort((a, b) => a - b), rate = rates[rates.length >> 1];
  return costs.filter((cost, at) => Math.abs(cost / rate - took[at]) <= Math.max(60, RATE_APART * took[at])).length >= ONE_RATE * costs.length
    && Math.max(...took) > 2 * Math.min(...took);
}

/** "Days in stage", "Time in status", "Hours at step", which name no duration. */
const STAYED = /(?:^|[^\p{L}])(?:days?|hours?|minutes?|time|tage|stunden|zeit)[\s_-]+(?:spent[\s_-]+)?(?:in|at|im|in der)[\s_-]+(?:the[\s_-]+)?(?:stage|status|state|step|phase|queue|schritt)(?:$|[^\p{L}])/iu;
/** Stays shorter than so many units agree with any small number. */
const TELLING = 2;

/**
 * Round LM-C329: a CRM's history of its deals has a row a stage and "Stage Duration (Calendar Days)", how long the deal stayed there: the
 * time from the row to the next one of its case (or since the one before). "Cases with Stage Duration (Calendar Days) of 12 or more take
 * longer" was the second line of that log.
 */
export function saysStayLength(traces: readonly Trace[], key: string): boolean {
  if (!tookName(key) && !STAYED.test(key)) return false;
  const every = Math.max(1, Math.floor(traces.length / SAMPLED)), cells: string[] = [], until: number[] = [], since: number[] = [];
  for (let index = 0; index < traces.length; index += every) {
    const { events } = traces[index], at = eventTimes(traces[index]);
    for (let place = 0; place < at.length; place++) {
      const cell = cellAt(events[place], key);
      if (cell) { cells.push(cell); until.push((at[place + 1] - at[place]) / 1000); since.push((at[place] - at[place - 1]) / 1000); }
    }
  }
  const column = cells.length < FEWEST ? null : durationColumn(key, cells);
  if (!column) return false;
  const readings: DurationReading[] = column.reading.unit === null && !column.written ? [...UNITS, "d" as const].map((unit) => ({ ...column.reading, unit })) : [column.reading];
  return readings.some((reading) => {
    const least = column.written ? column.twoPart ? 60 : 1 : DURATION_UNIT_SECONDS[reading.unit!], read = cells.map((cell) => durationSeconds(cell, reading));
    return [until, since].some((spans) => {
      let same = 0, long = 0;
      // The last row of a case has nobody after it.
      read.forEach((seconds, at) => { if (seconds === null || !(spans[at] >= TELLING * least)) return; long++; if (Math.abs(seconds - spans[at]) <= Math.max(1, least, 0.01 * spans[at])) same++; });
      return long >= FEWEST && same >= SAME * long;
    });
  });
}
