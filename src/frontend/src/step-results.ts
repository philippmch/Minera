// Round LM-C316: how often each step comes out well, where a column beside the step says it.
//
//   run_id  name               conclusion        SerialNumber  Station          Result
//   1410…   build              success           SN25000017    Functional Test  FAIL
//   1410…   integration-tests  failure           SN25000017    Rework           DONE
//
// The jobs of a CI server, the stations of a factory's test line, an approval's stages and an exam's parts all have this. With whom a
// step goes wrong more often was told (step-outcomes.ts), but not how often it does at all: how many come through at the first go,
// and at which step the others fail, is the figure such a log is opened for.
import type { AttributeBreakdown } from "./attribute-breakdown";
import { NOT_DONE, saysOpinion, saysOutcome, verdicts, WENT_WRONG } from "./case-columns";
import type { ComparisonText } from "./compare";
import { codedColumn, caseStarts } from "./event-codes";
import { cellAt } from "./lean-cases";
import type { SheetTable } from "./sheet-export";
import { shareText } from "./share-words";
import { inChunks, type Slices } from "./slices";
import type { Trace } from "./types";
import { isRefusal, WENT_RIGHT } from "./verdict-words";

/** What else says that a step went well, or did not. */
const GOOD = /^(?:pass\b.*|(?:auto-?|pre-?)?approved|accepted|confirmed|granted|agreed|signed|conform[eoi]?|compliant|genehmigt|freigegeben|angenommen|in ordnung|approuvée?|acceptée?|aprobad[oa]|aceptad[oa]|approvat[oa]|goedgekeurd|akkoord|geslaagd)$/iu;
const BAD = /^(?:non[- ]?conform(?:e|ing|ity)?|non[- ]?compliant|unstable|refusée?|rechazad[oa]|respint[oa]|afgekeurd|afgewezen|gezakt|durchgefallen)$/iu;

/** Whether a result is a good one or a bad one; null for what says neither ("skipped", "Submitted"). */
export const resultKind = (value: string): "good" | "bad" | null => { const text = value.trim(); return NOT_DONE.test(text) ? null : BAD.test(text) || WENT_WRONG.test(text) ? "bad" : GOOD.test(text) || WENT_RIGHT.test(text) ? "good" : null; };

export interface StepResult {
  step: number;
  /** Times it came to a result, those with a bad one, and the most frequent of these. */
  times: number; bad: number; worst: string | null; worstTimes: number;
  /** Cases with a result there, and those whose first one was bad. */
  cases: number; firstBad: number;
}
export interface StepResults { column: string; /** In the order of the steps' ids. */ steps: readonly StepResult[]; /** Cases with a result, and the places of those with a bad one. */ cases: number; bad: readonly number[]; }

/** Different values at most, results at least and of them bad ones and cases with these, and the part of the values that must be results. */
const MOST_VALUES = 24, FEWEST = 50, SOME_BAD = 10, ARE_RESULTS = 0.4;

/**
 * The column that says how each step came out: some good and some bad results, and little else. Round LM-C317: not one that is the same on
 * all steps of a case, as a request's "Rejected" is: that is how the case ended, and none of its steps went wrong.
 */
export function resultColumn(breakdowns: readonly AttributeBreakdown[]): AttributeBreakdown | null {
  const found = breakdowns.flatMap((entry) => {
    if (entry.level !== "event" || entry.perCase || entry.dates || entry.list || entry.numeric || entry.restates || entry.distinct < 2 || entry.distinct > MOST_VALUES || saysOpinion(entry.key) || !saysOutcome(entry.key) && !verdicts(entry.values)) return [];
    let good = 0, bad = 0, other = 0;
    for (const { value, events } of entry.values) { const kind = resultKind(value); if (kind === "good") good += events; else if (kind === "bad") bad += events; else if (!NOT_DONE.test(value.trim())) other += events; }
    return good && bad && good + bad >= FEWEST && bad >= SOME_BAD && good + bad >= ARE_RESULTS * (good + bad + other) ? [{ entry, results: good + bad }] : [];
  });
  return found.sort((a, b) => b.results - a.results)[0]?.entry ?? null;
}

export function* stepResultSlices(traces: readonly Trace[], width: number, breakdowns: readonly AttributeBreakdown[]): Slices<StepResults | null> {
  const entry = resultColumn(breakdowns);
  if (!entry) return null;
  const starts = caseStarts(traces), coded = codedColumn(traces, entry.key), values: string[] = [], known = new Map<string, number>();
  /** 0: neither; below: a good one; above: a bad one, by its place among the texts met. */
  const read = (text: string | null | undefined): number => {
    if (!text) return 0;
    let code = known.get(text);
    if (code === undefined) { const kind = resultKind(text); known.set(text, code = kind === "bad" ? values.push(text.trim()) : kind === "good" ? -1 : 0); }
    return code;
  };
  const byCode = coded && Int32Array.from([null, ...coded.texts], read);
  const times = new Int32Array(width), bad = new Int32Array(width), cases = new Int32Array(width), firstBad = new Int32Array(width), seen = new Int32Array(width).fill(-1), worst = Array.from({ length: width }, () => new Map<number, number>()), badCases: number[] = [];
  let withResult = 0;
  yield* inChunks(traces.length, (from, to) => { for (let index = from; index < to; index++) {
    let any = false, wrong = false;
    const { events } = traces[index];
    for (let at = 0; at < events.length; at++) {
      const code = byCode ? byCode[coded!.codes[starts[index] + at]] : read(cellAt(events[at], entry.key));
      if (!code) continue;
      const step = events[at].activity, first = seen[step] !== index;
      any = true; times[step]++;
      if (first) { seen[step] = index; cases[step]++; }
      if (code > 0) { wrong = true; bad[step]++; if (first) firstBad[step]++; worst[step].set(code, (worst[step].get(code) ?? 0) + 1); }
    }
    if (any) withResult++;
    if (wrong) badCases.push(index);
  } });
  if (badCases.length < SOME_BAD) return null;
  // Round LM-C324: "“PERMIT_REFUSED” goes wrong most often, in 100% of its 77 times (“refused”)": where every step always comes out alike, the column says what the steps' names say.
  if (bad.every((count, step) => count === 0 || count === times[step])) return null;
  const steps = Array.from({ length: width }, (_, step): StepResult => { const [most, often] = [...worst[step]].sort((a, b) => b[1] - a[1])[0] ?? [0, 0]; return { step, times: times[step], bad: bad[step], worst: values[most - 1] ?? null, worstTimes: often, cases: cases[step], firstBad: firstBad[step] }; }).filter((item) => item.times > 0);
  return { column: entry.key, steps, cases: withResult, bad: badCases };
}

/** Round LM-C317: whether every bad result is somebody's no. */
export const onlyRefused = ({ steps }: Pick<StepResults, "steps">): boolean => steps.every((item) => item.bad === 0 || item.worst !== null && item.worstTimes === item.bad && isRefusal(item.worst));

/** The part of all bad results a step has at least to be named, and times it was done. */
const MOST_OF_THEM = 0.4, OFTEN_DONE = 20;
/** "81% of the cases go well at every step (by their “Result”); “Functional Test” goes wrong most often, in 14% of its 701 times (“FAIL”)."
 *  Round LM-C317: "78% of the cases are never turned down (by their “Action”); “Budget approval” is turned down most often, …" where all bad ones are a no. */
export function stepResultsSentence({ column, steps, cases, bad }: StepResults, names: readonly string[]): ComparisonText[] {
  const all = steps.reduce((sum, item) => sum + item.bad, 0), [first] = steps.filter((item) => item.times >= OFTEN_DONE).sort((a, b) => b.bad - a.bad);
  const refused = onlyRefused({ steps });
  const start: ComparisonText[] = [{ b: `${shareText(cases - bad.length, cases)} of the cases ${refused ? "are never turned down" : "go well at every step"}` }, ` (by their “${column}”)`];
  if (!first || first.bad < MOST_OF_THEM * all || steps.length < 2) return [...start, "."];
  return [...start, "; ", { b: `“${names[first.step]}” ${refused ? "is turned down" : "goes wrong"} most often` }, `, in ${shareText(first.bad, first.times)} of its ${first.times.toLocaleString("en-US")} times (${first.worstTimes < first.bad ? "mostly " : ""}“${first.worst}”).`];
}
export const badResultCases = (results: StepResults): string => onlyRefused(results) ? "cases turned down at least once" : `cases with a bad ${results.column}`;

/** The steps, those that go wrong most often first; those that never do after them, by how often they are done. */
export const resultsByStep = ({ steps }: StepResults): StepResult[] => [...steps].sort((a, b) => b.bad / b.times - a.bad / a.times || b.times - a.times || a.step - b.step);

export const stepResultsTable = (results: StepResults, names: readonly string[]): SheetTable => ({
  name: "How steps come out",
  columns: [{ header: "Step" }, { header: `Times with a ${results.column}`, kind: "count" }, { header: onlyRefused(results) ? "Turned down" : "Bad", kind: "count" }, { header: "Share", kind: "percent" }, { header: "Cases", kind: "count" }, { header: onlyRefused(results) ? "Through at the first go" : "Good at the first go", kind: "count" }, { header: "Share", kind: "percent" }, { header: "Most frequent bad one" }],
  rows: resultsByStep(results).map((item) => [names[item.step], item.times, item.bad, item.bad / item.times, item.cases, item.cases - item.firstBad, (item.cases - item.firstBad) / item.cases, item.worst ?? ""]),
});
