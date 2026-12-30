// Round RA: the cases a sentence of Compare is about.
//
// "29% of them end with “Quote declined”, 13% of the other cases" is where one wants to look at these: which they are, what else they have in
// common. It took a filter by hand for the end, or the step, or the person, beside the one for the group. As on Timing (target-late.ts, round QZ).
import type { CaseRule, RuleResult } from "./case-rules";
import { MISSED, RUNNING, STOPPED } from "./case-target";
import type { FlatCases } from "./flat-cases";
import type { MissingValues } from "./missing-values";

/** What two groups were compared by: the same cases and states the numbers were counted from. */
export interface HeldCases {
  table: FlatCases;
  /** Which group each case counts in; 1: the first, which the sentences are about. */
  sides: Uint8Array;
  running: Uint8Array | null;
  rules: readonly RuleResult[];
  /** The cases without a value, a column each. */
  missing: () => readonly MissingValues[];
}
export interface SideCases {
  count: number;
  /** What they have beside being of the group: "that go through “Complaint”", "with Country “PL”". */
  words: string;
  /** Whether a case of the group is one, asked of the cases compared once. */
  holds: (held: HeldCases) => (index: number) => boolean;
}

/** Whether it has the step, so many times. */
export const doesStep = (step: number, times = 1): SideCases["holds"] => ({ table: { offsets, steps } }) => (index) => { let done = 0; for (let at = offsets[index]; at < offsets[index + 1]; at++) if (steps[at] === step && ++done >= times) return true; return false; };
/** Whether it goes right on from the one step to the other. */
export const goesOn = (from: number, to: number): SideCases["holds"] => ({ table: { offsets, steps } }) => (index) => { for (let at = offsets[index]; at + 1 < offsets[index + 1]; at++) if (steps[at] === from && steps[at + 1] === to) return true; return false; };
/** Whether it is over and ends with the step; `stopped`: having left off there before the end. */
export const endsAt = (step: number, stopped = false): SideCases["holds"] => ({ table: { offsets, steps }, running }) => (index) => offsets[index] < offsets[index + 1] && steps[offsets[index + 1] - 1] === step && (stopped ? running?.[index] === STOPPED : running?.[index] !== RUNNING);
export const stillRuns: SideCases["holds"] = ({ table: { offsets }, running }) => (index) => running?.[index] === RUNNING || offsets[index] === offsets[index + 1];
export const breaksRule = (rule: CaseRule): SideCases["holds"] => ({ rules }) => { const met = rules.find((result) => result.rule === rule)?.met; return (index) => met?.[index] === MISSED; };
export const doneBy = (step: number, who: string): SideCases["holds"] => ({ table: { offsets, steps, people } }) => {
  const names = people?.spelled ?? people?.names;
  return (index) => { for (let at = offsets[index]; at < offsets[index + 1]; at++) if (steps[at] === step && people!.of[at] >= 0 && names![people!.of[at]] === who) return true; return false; };
};
/** Whether the step was first done by them and the other came right after, or `later` at any time. */
export const followsWork = (step: number, who: string, then: number, later: boolean): SideCases["holds"] => (held) => {
  const { offsets, steps, people } = held.table, names = people?.spelled ?? people?.names, own = who.trim().toLowerCase();
  return (index) => {
    let at = offsets[index];
    const end = offsets[index + 1];
    while (at < end && steps[at] !== step) at++;
    if (at === end || !people || people.of[at] < 0 || names![people.of[at]].toLowerCase() !== own) return false;
    if (!later) return at + 1 < end && steps[at + 1] === then;
    for (at++; at < end; at++) if (steps[at] === then) return true;
    return false;
  };
};
export const hasValue = (id: string, value: string, none: boolean): SideCases["holds"] => ({ table: { columns }, missing }) => {
  if (none) { const lacks = missing().find((column) => column.id === id)?.lacks; return (index) => Boolean(lacks?.[index]); }
  const column = columns?.get(id), place = column?.values.indexOf(value) ?? -1;
  return (index) => place >= 0 && column!.of[index] === place;
};

/** Of more of the group than this it keeps hardly any others than the button for the whole group does. */
const NEARLY_ALL = 0.97;
/** Only where the group has more of them than the others: of "3% of them come to “Paid”, 60% of the others" it is not these one asks for. */
export const worthKeeping = (count: number, of: number, others: number, ofOthers: number, all: number): boolean => count > 0 && count <= NEARLY_ALL * all && !(count / of <= others / ofOthers);

/** The ids of the cases meant. */
export function sideCaseIds({ holds }: Pick<SideCases, "holds">, held: HeldCases): string[] {
  const has = holds(held), { ids } = held.table, found: string[] = [];
  for (let index = 0; index < ids.length; index++) if (held.sides[index] === 1 && has(index)) found.push(ids[index]);
  return found;
}

/** How the filter names them: "cases with Channel “Phone” and Country “PL”", "slowest cases that go through “Complaint”". `group`: null where the log is the group already. */
export function sideCaseWords({ words }: Pick<SideCases, "words">, group: string | null): string {
  const of = group?.replace(/^the /, "") ?? "cases";
  return `${of} ${/ with /.test(of) ? words.replace(/^with /, "and ") : words}`;
}
