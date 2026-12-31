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
const SAMPLE = 20_000, FEWEST = 20;

/** Up to so many different numbers may be those of a few routes or machines; how nearly all come as often then, and in what part of the steps from one number to the next the higher one comes clearly more often. */
const KINDS = 40, EVEN = 0.5, MORE = 1.1, RISES = 0.25;

/**
 * Round LM-C277: whether numbers name a few things and are not handed out: "R07" is a route of a waste collector, driven 131 times, and that
 * half of its rounds leave bins unemptied was not told. Handed out from 1 each morning, a higher number never comes more often than a lower
 * one; the routes "R01" to "R12" all come about as often, and machines as they are used.
 */
function numbersOfThings(counts: ReadonlyMap<string, number>): boolean {
  if (counts.size < 2 || counts.size > KINDS) return false;
  const often = [...counts].map(([value, count]) => { const [, letters, number] = HANDED_OUT.exec(value)!; return { letters, number: Number(number), count }; }).sort((a, b) => a.letters < b.letters ? -1 : a.letters > b.letters ? 1 : a.number - b.number).map(({ count }) => count);
  if (Math.max(...often) < 5) return false;
  return Math.min(...often) >= EVEN * Math.max(...often) || often.slice(1).filter((count, at) => count > MORE * often[at]).length >= RISES * (often.length - 1);
}

/** Whose events a case made of pauses has ("Press A 2025-03-03 08:00" is of "Press A"; "" of the table as a whole). A case called by a number comes as one. */
export const withoutBeginning = (name: string): string => String(name).replace(BEGINS, "");

/**
 * Whether a column holds the number each case is named after: "cases with Ticket # of 80 or more take longer" was told of a
 * kitchen, though the 80th ticket is like any other. Round LM-C330: also beside the branch that gave it out ("A012 · South"). Whose events they are is another matter: a machine or a user is a kind of case.
 */
export function namesCases(traces: readonly Trace[], key: string): boolean {
  const every = Math.max(1, Math.floor(traces.length / SAMPLE));
  const counts = new Map<string, number>();
  let read = 0;
  for (let index = 0; index < traces.length; index += every) {
    const { case_id: name, events } = traces[index], of = withoutBeginning(name), value = events.length ? cellAt(events[0], key)?.trim() : undefined, number = value?.split(" · ")[0] ?? "";
    if (value === undefined || of === String(name) || value !== of && !of.startsWith(`${value} · `) || !HANDED_OUT.test(number)) return false;
    counts.set(number, (counts.get(number) ?? 0) + 1);
    read++;
  }
  return read >= FEWEST && !numbersOfThings(counts);
}
