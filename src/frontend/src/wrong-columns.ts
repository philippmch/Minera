// Round LM-C80: a log that opened with the wrong column as its case or step.
//
// A column named "requestID" or "Event" is taken by its name, but the ids of
// calls are one a row, and some tools call a free text "Event". The log then
// opened without a word as hundreds of cases of one event each, or with
// hundreds of steps, and an empty or black map was all there was to see. Both
// are said now, with the columns that would make a log one click away.
import { caseNamed, looksLikeDate, personNamed, stepNamed } from "./csv-column-guess";
import type { Trace } from "./types";
import { eventsIn, eventsOf } from "./lean-cases";

export interface WrongColumn {
  role: "case" | "step";
  /** Columns that hold cases (or steps) by what is in them, the likeliest first. */
  better: string[];
}

/** Events from which on a log is judged, and at most looked at. */
const FEW = 20, MOST = 20_000;
/** Of a hundred cases this many may have more than one event before the case column is taken to be right. */
const SEVERAL = 0.05;
/** Step names from which on, and per event, they are no steps. */
const MANY_STEPS = 50, STEPS_AN_EVENT = 0.5;

interface Column { name: string; filled: number; groups: Map<string, { events: number; steps: Set<number>; cases: Set<number> }>; }

function columnsOf(traces: readonly Trace[]): { columns: Column[]; events: number } {
  const columns = new Map<string, Column>();
  let events = 0;
  outer: for (let index = 0; index < traces.length; index++) for (const event of traces[index].events) {
    if (events++ >= MOST) break outer;
    for (const values of [event.attributes, traces[index].attributes]) for (const [name, value] of Object.entries(values ?? {})) {
      if (!value) continue;
      let column = columns.get(name);
      if (!column) columns.set(name, column = { name, filled: 0, groups: new Map() });
      column.filled++;
      let group = column.groups.get(value);
      if (!group) column.groups.set(value, group = { events: 0, steps: new Set(), cases: new Set() });
      group.events++; group.steps.add(event.activity); group.cases.add(index);
    }
  }
  return { columns: [...columns.values()], events: Math.min(events, MOST) };
}

/** "userIdentity.accessKeyId" is an access key, whatever it is a part of. */
const lastPart = (name: string) => name.slice(name.lastIndexOf(".") + 1);
const first = (column: Column) => [...column.groups.keys()].slice(0, 50);
/** Amounts, dates, texts of several words and lists name no case. */
const plainIds = (column: Column) => { const values = first(column); return values.filter((value) => /^-?\d+[.,]\d+$|^(true|false|yes|no)$|^[[{]/i.test(value) || looksLikeDate(value) || value.length > 80).length < values.length * 0.2; };

/** What is wrong with the columns an unfiltered log was read by; null where nothing is. */
export function wrongColumn(traces: readonly Trace[], steps: number): WrongColumn | null {
  const cases = traces.length, all = eventsOf(traces);
  if (all < FEW) return null;
  if (cases >= FEW && traces.filter((trace) => eventsIn(trace) > 1).length <= SEVERAL * cases) {
    const { columns, events } = columnsOf(traces);
    const better = columns.filter((column) => {
      const { groups, filled } = column;
      // Several events a value, that say different things, and enough values that each may be one case.
      return filled >= 0.6 * events && groups.size >= 5 && groups.size <= 0.7 * filled && groups.size >= 0.01 * filled && plainIds(column) && !personNamed(lastPart(column.name)) &&
        [...groups.values()].filter((group) => group.steps.size > 1).length >= 0.4 * groups.size;
    });
    const score = (column: Column) => (caseNamed(column.name) ? 1 : 0) + column.filled / events + Math.min(1, column.groups.size / (0.1 * column.filled));
    return { role: "case", better: [...better].sort((a, b) => score(b) - score(a)).slice(0, 3).map((column) => column.name) };
  }
  if (steps >= MANY_STEPS && steps >= STEPS_AN_EVENT * all) {
    const { columns, events } = columnsOf(traces);
    const better = columns.filter((column) => {
      const { groups, filled } = column, values = first(column);
      return filled >= 0.6 * events && groups.size >= 2 && groups.size <= Math.min(100, 0.2 * filled) && !personNamed(column.name) && values.every((value) => /\p{L}/u.test(value) && !looksLikeDate(value)) && !values.every((value) => /^(true|false)$/i.test(value)) &&
        // Steps change within a case; a region does not.
        traces.slice(0, 500).some((trace) => new Set(trace.events.map((event) => event.attributes?.[column.name])).size > 1);
    });
    const score = (column: Column) => (stepNamed(column.name) ? 2 : 0) + column.filled / events;
    return { role: "step", better: [...better].sort((a, b) => score(b) - score(a)).slice(0, 3).map((column) => column.name) };
  }
  return null;
}
