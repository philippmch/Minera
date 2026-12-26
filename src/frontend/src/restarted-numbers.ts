// Round LM-C218: numbers that start over, and the cases made of them.
//
// A kitchen's tickets go from 1 to 99 and then from 1 again, a clinic's from "A001" each morning. Its cases are made of such a
// number and the pause before it came again (csv-visits.ts), and are named after both: "A012 2026-03-02 11:40".

import { cellAt } from "./lean-cases";
import type { Trace } from "./types";

/** A number as it is handed out: "7", "#07", "A012". */
export const HANDED_OUT = /^#?\s?(\p{L}{0,2})[- ]?0*(\d{1,4})$/u;
/** What `visitNames` writes after whose events they are. */
const BEGINS = /(?:^| )\d{4}-\d\d-\d\d(?: \d\d:\d\d)?$/;
/** Of how many cases at most a log's first events are read, and of how many at least. */
const SAMPLE = 2000, FEWEST = 20;

/** Whose events a case made of pauses has ("Press A 2025-03-03 08:00" is of "Press A"; "" of the table as a whole). A case called by a number comes as one. */
export const withoutBeginning = (name: string): string => String(name).replace(BEGINS, "");

/**
 * Whether a column holds the number each case is named after: "cases with Ticket # of 80 or more take longer" was told of a
 * kitchen, though the 80th ticket is like any other. Whose events they are is another matter: a machine or a user is a kind of case.
 */
export function namesCases(traces: readonly Trace[], key: string): boolean {
  const every = Math.max(1, Math.floor(traces.length / SAMPLE));
  let read = 0;
  for (let index = 0; index < traces.length; index += every) {
    const { case_id: name, events } = traces[index], of = withoutBeginning(name), value = events.length ? cellAt(events[0], key)?.trim() : undefined;
    if (value === undefined || of === String(name) || value !== of || !HANDED_OUT.test(value)) return false;
    read++;
  }
  return read >= FEWEST;
}
