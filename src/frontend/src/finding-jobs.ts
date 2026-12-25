// Round NH: what a helper thread of finding-help.ts does: it reads the log's cases as the page does, and works out what it
// is asked by the page's own functions.
import { attributeBreakdownSlices, columnsFromNumbers, columnsSent, columnsToSend, countedColumns, takeColumns, type ColumnNumbers, type SentColumns } from "./attribute-breakdown";
import { calendarSeconds } from "./calendar-seconds";
import { amountsOfLogSlices, chosenAmount, picksGiven, type AmountPick } from "./case-amounts";
import { pairsOfFacets, type Facet } from "./combined-causes";
import { growingWaitSlices } from "./growing-waits";
import { queueWaitSlices } from "./queue-waits";
import { repeatsEventSlices } from "./csv-doubled-rows";
import { snapshotSlices } from "./csv-snapshots";
import { unorderedStepsSlices } from "./csv-usual-order";
import { setEndMarks, showEndMarksOf, shownEndMarks } from "./end-marks";
import type { FindingJob, FindingSettings, HelpAnswered, HelpAsked, HelpedLog, SentCases } from "./finding-help";
import { casesOfLogSlices } from "./flat-cases";
import { lateOutcomeSlices } from "./late-outcomes";
import { logClock, sameClock, type LogClock } from "./log-clock";
import { combinedSlices, longerCaseSlices, longerStepSlices, longerThroughSlices, longerWaitSlices, outcomeSlices, type FindingsAsked } from "./log-findings";
import { casePeriodSlices } from "./log-parts";
import { burstSlices } from "./log-pauses";
import { roundSlices } from "./log-rounds";
import { requestTraces } from "./mine-traces";
import { logCasesSlices, type LogCases } from "./over-time";
import { showPageLog } from "./page-log";
import { resourceWaitSlices } from "./resource-waits";
import { resourceWorkSlices } from "./resource-work";
import { lookCountSlices } from "./row-looks";
import { known, wholly, type Slices } from "./slices";
import { findStartSource } from "./step-durations";
import type { Trace } from "./types";
import { weekTimeSlices } from "./week-times";
import { workingSchedule, type WorkingSchedule } from "./working-hours";

interface Prepared { asked: Omit<FindingsAsked, "breakdowns">; clock: LogClock; schedule: WorkingSchedule | null; picks: readonly AmountPick[]; /** Given by the page, and nothing else of the log. */ cases: LogCases | null; /** Round NR: what else the page has read for a finding. */ given: Map<FindingJob, unknown>; }

/** The columns with the picked amount added up for each value, as the Event log shows them: whoever does not ask for it is told the same of the cases. */
function* columnsOf({ asked: { traces, activities, measure }, picks }: Prepared) { return yield* attributeBreakdownSlices(traces, { measure, amounts: chosenAmount(yield* amountsOfLogSlices(traces, activities), picks)?.values }); }
function* byColumns<T>(prepared: Prepared, find: (asked: FindingsAsked) => Slices<T>): Slices<T> { return yield* find({ ...prepared.asked, breakdowns: countedColumns(prepared.asked.traces, prepared.asked.measure!) ?? (yield* columnsOf(prepared)) }); }
const casesOf = ({ asked: { traces, activities, logSpan }, cases }: Prepared) => cases ? known(cases) : logCasesSlices(traces, activities, logSpan?.[1] ?? null);

const jobs: Record<FindingJob, (prepared: Prepared) => Slices<unknown>> = {
  * cases({ asked: { traces, activities } }) { yield* casesOfLogSlices(traces, activities); return null; },
  * columns(prepared) {
    const { given, asked: { traces, measure } } = prepared, numbers = given.get("columns") as ColumnNumbers | undefined;
    // They are counted once and handed over: nothing else goes by them.
    given.delete("columns");
    return columnsToSend(traces, numbers ? yield* columnsFromNumbers(numbers, measure!) : yield* columnsOf(prepared));
  },
  longer: (prepared) => byColumns(prepared, longerCaseSlices),
  * pairs({ asked: { measure }, cases, given }) { const facets = given.get("pairs") as Facet[]; given.delete("pairs"); return yield* pairsOfFacets(facets, cases!, measure!); },
  waits: (prepared) => byColumns(prepared, longerWaitSlices),
  outcomes: (prepared) => byColumns(prepared, outcomeSlices),
  combined: (prepared) => byColumns(prepared, combinedSlices),
  through: ({ asked }) => longerThroughSlices({ ...asked, breakdowns: [] }),
  steps: ({ asked }) => longerStepSlices({ ...asked, breakdowns: [] }),
  * week(prepared) { return yield* weekTimeSlices(yield* casesOf(prepared), prepared.clock, prepared.asked.measure ?? calendarSeconds, prepared.schedule !== null); },
  * late(prepared) {
    const cases = yield* casesOf(prepared), measure = prepared.asked.measure ?? calendarSeconds;
    return yield* lateOutcomeSlices(cases, yield* casePeriodSlices(cases.table, prepared.clock, measure, cases.later), measure, prepared.schedule?.dayHours ?? null);
  },
  * queues(prepared) { return yield* queueWaitSlices(yield* casesOf(prepared), prepared.clock, prepared.asked.measure ?? calendarSeconds, prepared.schedule?.dayHours ?? null); },
  * growing(prepared) { return yield* growingWaitSlices(yield* casesOf(prepared), prepared.clock, prepared.asked.measure ?? calendarSeconds, prepared.schedule?.dayHours ?? null); },
  people: ({ asked: { traces, activities } }) => resourceWorkSlices(traces, activities),
  * hands(prepared) { return yield* resourceWaitSlices(yield* casesOf(prepared), prepared.asked.measure ?? calendarSeconds); },
  snapshots: ({ asked: { traces } }) => snapshotSlices(traces),
  repeats: ({ asked: { traces } }) => repeatsEventSlices(traces),
  looks: ({ asked: { traces } }) => lookCountSlices(traces),
  unordered: ({ asked: { traces } }) => unorderedStepsSlices(traces),
  bursts: ({ asked: { traces } }) => burstSlices(traces, findStartSource(traces)),
  rounds: ({ asked: { traces, activities } }) => roundSlices(traces, activities),
};

function prepare(traces: readonly Trace[], { names, logSpan, hours, clock: given, picks }: FindingSettings): Prepared {
  // The clock the cases themselves give, where it is the same: what is found by it then answers every question.
  const own = traces.length ? logClock(traces) : given, clock = sameClock(own, given) ? own : given, schedule = hours && workingSchedule(hours, clock);
  return { asked: { traces, activities: names, logSpan, measure: schedule?.measure ?? calendarSeconds }, clock, schedule, picks, cases: null, given: new Map() };
}

/** Reads a log's cases as the page does, and names it as the page does: another tab may have opened another one since. */
async function read({ names, run_id, counts, ...log }: HelpedLog, body?: ReadableStream<Uint8Array>): Promise<Trace[]> {
  showPageLog(log.source_id, run_id);
  const traces = await requestTraces({ ...log, event_attributes: counts, activities: new Array(names.length), trace_summary: { run_id } as never }, undefined, "compact", { given: body });
  logClock(traces);
  return traces;
}

/** The cases of a page that sent their table: of their names only how many there are. */
const casesSent = ({ count, table, ...cases }: SentCases): LogCases => ({ ...cases, table: { ...table, ids: new Array<string>(count) } });

const MARKS = "helped";
/** What a helper does with each message, one after another; `reply` sends an answer back. */
export function findingAnswers(reply: (answer: HelpAnswered) => void, readLog = read): (asked: unknown) => void {
  let traces: Promise<Trace[] | null> = Promise.resolve(null), turn: Promise<void> = Promise.resolve();
  const given = new Map<number, FindingSettings>(), prepared = new Map<number, Prepared>();
  const ready = (cases: readonly Trace[], settings: number) => {
    const are = given.get(settings)!;
    if (are.endMarks.join("\u0000") !== shownEndMarks().join("\u0000")) setEndMarks(MARKS, are.endMarks);
    picksGiven(are.picks);
    let made = prepared.get(settings);
    if (!made) prepared.set(settings, made = prepare(cases, are));
    return made;
  };
  showEndMarksOf(MARKS);
  // Round NP: what the page hands on of the server's answer, as the answer itself.
  let pieces: ReadableStreamDefaultController<Uint8Array> | null = null;
  const handedOn = () => new ReadableStream<Uint8Array>({ start: (controller) => { pieces = controller; } });
  const answer = async (asked: Exclude<HelpAsked, { piece: unknown }>, body?: ReadableStream<Uint8Array>) => {
    if ("log" in asked) {
      traces = readLog(asked.log, body).catch(() => null);
      if (!await traces) reply({ ask: -1 });
      return;
    }
    if ("table" in asked) { traces = Promise.resolve([]); ready([], asked.settings).cases = casesSent(asked.table); return; }
    if ("given" in asked) { traces = Promise.resolve([]); ready([], asked.settings).given.set(asked.job, asked.given); return; }
    const cases = await traces;
    if (!cases && !("are" in asked)) return;
    if ("are" in asked) given.set(asked.settings, asked.are);
    else if (!cases) return;
    else if ("columns" in asked) takeColumns(cases, columnsSent(cases, asked.columns as SentColumns), ready(cases, asked.settings).asked.measure!);
    else {
      let value: unknown;
      // What goes wrong here goes wrong on the page too, which says it.
      try { value = wholly(jobs[asked.job](ready(cases, asked.settings))); reply({ ask: asked.ask, answer: { value } }); } catch { reply({ ask: asked.ask }); }
    }
  };
  return (message) => {
    const asked = message as HelpAsked;
    if ("piece" in asked) { if (asked.piece) pieces?.enqueue(new Uint8Array(asked.piece)); else { pieces?.close(); pieces = null; } return; }
    const body = "log" in asked && asked.follows ? handedOn() : undefined;
    turn = turn.then(() => answer(asked, body));
  };
}
