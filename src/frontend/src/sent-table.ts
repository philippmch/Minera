// Round PC: a big log's case table goes from the page to its helper threads.
//
// Nearly every finding of a big log (finding-help.ts) begins with the same things: the cases as flat arrays with their
// columns, which of them still run, how likely each goes on, which stop early. The page needs them for the Event log
// itself, and each helper thread worked them out once more: 2 to 4 s of each thread's 10 to 12 on 1.5 million events.
// They are arrays of numbers, which are copied to another thread in a few hundredths of a second.
import type { SpanMeasure } from "./attribute-breakdown";
import { statesToSend, takeStates, type SentStates } from "./case-target";
import { casesOfLogSlices, takeCasesOfLog, type FlatCases } from "./flat-cases";
import { caseEndingSlices, takeCaseEndings, type CaseEndings } from "./open-cases";
import { logCasesSlices } from "./over-time";
import type { Slices } from "./slices";
import type { Trace } from "./types";

/** The case table without what each thread has of its own: the names, the cases' ids and, read for its columns, the amounts. */
export type SentTable = Omit<FlatCases, "names" | "ids" | "amounts" | "begun">;
/** Which of the cases still run or stopped early, by the log's end and how time is counted. */
export interface SentEndings { states: SentStates; endings: CaseEndings; }

/** A log as the findings ask of it. */
export interface TableOf { traces: readonly Trace[]; names: readonly string[]; }
export interface EndingsOf extends TableOf { logSpan: readonly [number, number] | null; measure: SpanMeasure; }

export function* tableToSend({ traces, names }: TableOf): Slices<SentTable> {
  const { offsets, steps, ends, starts, columns, gaps, dates, people, turned } = yield* casesOfLogSlices(traces, names);
  return { offsets, steps, ends, starts, columns, gaps, dates, ...(people ? { people } : {}), ...(turned ? { turned } : {}) };
}
export function* endingsToSend({ traces, names, logSpan, measure }: EndingsOf): Slices<SentEndings> {
  const { table, end } = yield* logCasesSlices(traces, names, logSpan?.[1] ?? null);
  return { states: yield* statesToSend(table, end), endings: yield* caseEndingSlices(traces, names, logSpan, measure) };
}

/** What another thread sent, as if it had been worked out here. */
export const takeTable = ({ traces, names }: TableOf, sent: SentTable): Slices<void> => takeCasesOfLog(traces, names, sent);
export function* takeEndings({ traces, names, logSpan, measure }: EndingsOf, { states, endings }: SentEndings): Slices<void> {
  takeStates(yield* casesOfLogSlices(traces, names), states);
  yield* takeCaseEndings(traces, names, logSpan, measure, endings);
}
