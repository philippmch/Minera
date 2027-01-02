// Round NH: what a helper thread of finding-help.ts does: it reads the log's cases as the page does, and works out what it
// is asked by the page's own functions.
// Round NS: it holds the cases as numbers (lean-cases.ts).
import { attributeBreakdownSlices, columnsSent, columnsToSend, countedColumns, halfOfColumnsSlices, takeColumns, type SentColumns } from "./attribute-breakdown";
import { calendarSeconds } from "./calendar-seconds";
import { amountsOfLogSlices, chosenAmount, picksGiven, type AmountPick } from "./case-amounts";
import { growingWaitSlices } from "./growing-waits";
import { queueWaitSlices } from "./queue-waits";
import { repeatsEventSlices } from "./csv-doubled-rows";
import { snapshotSlices } from "./csv-snapshots";
import { unorderedStepsSlices } from "./csv-usual-order";
import { setEndMarks, showEndMarksOf, shownEndMarks } from "./end-marks";
import { showStillOpen } from "./still-open";
import { showTimeColumns } from "./time-columns";
import { ownersAsNamed } from "./owner-key";
import { oneProcessSlices, processCasesSlices } from "./each-process";
import { shareFindings, type FindingJob, type FindingSettings, type HelpAnswered, type HelpAsked, type HelpedLog, type ProcessJob, type ProcessSettings, type WhoElse } from "./finding-help";
import { casesOfLogSlices } from "./flat-cases";
import { caseEndingSlices } from "./open-cases";
import { lateOutcomeSlices } from "./late-outcomes";
import { logClock, sameClock, type LogClock } from "./log-clock";
import { changesToSend, logChangeSlices } from "./log-changes";
import { combinedSlices, longerCaseSlices, longerStepSlices, longerThroughSlices, longerWaitSlices, numberSlices, outcomeSlices, ownValueSlices, saidSlices, type FindingsAsked } from "./log-findings";
import { casePeriodSlices } from "./log-parts";
import { burstSlices } from "./log-pauses";
import { roundSlices } from "./log-rounds";
import { endingsToSend, takeEndings, takeTable } from "./sent-table";
import { requestTraces } from "./mine-traces";
import { countedCasesSlices, logCasesSlices, periodOverviewSlices } from "./over-time";
import { showPageLog } from "./page-log";
import { resourceWaitSlices } from "./resource-waits";
import { resourceWorkSlices } from "./resource-work";
import { lookCountSlices } from "./row-looks";
import { skippedStepSlices } from "./skipped-steps";
import { inSlices, SlicesStopped, wholly, type Slices } from "./slices";
import { findStartSource } from "./step-durations";
import type { Trace } from "./types";
import { weekTimeSlices } from "./week-times";
import { workingSchedule, type WorkingSchedule } from "./working-hours";

interface Prepared { asked: Omit<FindingsAsked, "breakdowns">; clock: LogClock; schedule: WorkingSchedule | null; picks: readonly AmountPick[]; who: WhoElse | null; report?: ProcessSettings; }

/** The columns with the picked amount added up for each value, as the Event log shows them: whoever does not ask for it is told the same of the cases. */
function* columnsOf(prepared: Prepared) { return yield* attributeBreakdownSlices(prepared.asked.traces, yield* countedHow(prepared)); }
function* countedHow({ asked: { traces, activities, measure }, picks }: Prepared) { return { measure, amounts: chosenAmount(yield* amountsOfLogSlices(traces, activities), picks)?.values }; }
function* byColumns<T>(prepared: Prepared, find: (asked: FindingsAsked) => Slices<T>): Slices<T> { return yield* find({ ...prepared.asked, breakdowns: countedColumns(prepared.asked.traces, prepared.asked.measure!) ?? (yield* columnsOf(prepared)) }); }
const casesOf = ({ asked: { traces, activities, logSpan } }: Prepared) => logCasesSlices(traces, activities, logSpan?.[1] ?? null);

const jobs: Record<Exclude<FindingJob, ProcessJob>, (prepared: Prepared) => Slices<unknown>> = {
  * cases({ asked: { traces, activities } }) { yield* casesOfLogSlices(traces, activities); return null; },
  ends: ({ asked: { traces, activities, logSpan, measure } }) => endingsToSend({ traces, names: activities, logSpan: logSpan ?? null, measure: measure! }),
  * columns(prepared) { return columnsToSend(prepared.asked.traces, yield* columnsOf(prepared)); },
  * columns1(prepared) { return yield* halfOfColumnsSlices(prepared.asked.traces, yield* countedHow(prepared), 0); },
  * columns2(prepared) { return yield* halfOfColumnsSlices(prepared.asked.traces, yield* countedHow(prepared), 1); },
  longer: (prepared) => byColumns(prepared, longerCaseSlices),
  waits: (prepared) => byColumns(prepared, longerWaitSlices),
  outcomes: (prepared) => byColumns(prepared, outcomeSlices),
  said: (prepared) => byColumns(prepared, saidSlices),
  combined: (prepared) => byColumns(prepared, combinedSlices),
  numbers: (prepared) => byColumns(prepared, numberSlices),
  own: (prepared) => byColumns(prepared, ownValueSlices),
  changes: (prepared) => byColumns(prepared, function* ({ traces, breakdowns, activities, logSpan }) {
    const { clock, schedule, picks } = prepared, measure = prepared.asked.measure ?? calendarSeconds, cases = yield* casesOf(prepared);
    const endings = yield* caseEndingSlices(traces, activities, logSpan ?? null, schedule?.measure), periods = yield* periodOverviewSlices(cases, clock, measure);
    return changesToSend(yield* logChangeSlices(traces, cases, breakdowns, clock, measure, [], endings.open?.start?.ids, chosenAmount(cases.table.amounts, picks), periods), traces.length);
  }),
  through: ({ asked }) => longerThroughSlices({ ...asked, breakdowns: [] }),
  steps: ({ asked }) => longerStepSlices({ ...asked, breakdowns: [] }),
  * week(prepared) { return yield* weekTimeSlices(yield* casesOf(prepared), prepared.clock, prepared.asked.measure ?? calendarSeconds, prepared.schedule !== null); },
  * late(prepared) {
    const cases = yield* casesOf(prepared), measure = prepared.asked.measure ?? calendarSeconds;
    return yield* lateOutcomeSlices(cases, yield* casePeriodSlices(cases.table, prepared.clock, measure, cases.later), measure, prepared.schedule?.dayHours ?? null, prepared.clock);
  },
  * skipped(prepared) {
    const cases = yield* casesOf(prepared), { traces, activities, logSpan } = prepared.asked;
    return yield* skippedStepSlices(yield* countedCasesSlices(traces, activities, logSpan?.[1] ?? null), yield* casePeriodSlices(cases.table, prepared.clock, prepared.asked.measure ?? calendarSeconds, cases.later));
  },
  * queues(prepared) { return yield* queueWaitSlices(yield* casesOf(prepared), prepared.clock, prepared.asked.measure ?? calendarSeconds, prepared.schedule?.dayHours ?? null); },
  * growing(prepared) { return yield* growingWaitSlices(yield* casesOf(prepared), prepared.clock, prepared.asked.measure ?? calendarSeconds, prepared.schedule?.dayHours ?? null); },
  people: ({ asked: { traces, activities } }) => resourceWorkSlices(traces, activities),
  * hands(prepared) { return yield* resourceWaitSlices(yield* casesOf(prepared), prepared.asked.measure ?? calendarSeconds, prepared.who?.apart, prepared.who?.systems); },
  snapshots: ({ asked: { traces } }) => snapshotSlices(traces),
  repeats: ({ asked: { traces } }) => repeatsEventSlices(traces),
  looks: ({ asked: { traces } }) => lookCountSlices(traces),
  unordered: ({ asked: { traces } }) => unorderedStepsSlices(traces),
  bursts: ({ asked: { traces } }) => burstSlices(traces, findStartSource(traces)),
  rounds: ({ asked: { traces, activities } }) => roundSlices(traces, activities),
};

function prepare(traces: readonly Trace[], { names, logSpan, hours, clock: given, picks, who = null, report }: FindingSettings): Prepared {
  // The clock the cases themselves give, where it is the same: what is found by it then answers every question.
  const own = traces.length ? logClock(traces) : given, clock = sameClock(own, given) ? own : given, schedule = hours && workingSchedule(hours, clock);
  return { asked: { traces, activities: names, logSpan, measure: schedule?.measure ?? calendarSeconds }, clock, schedule, picks, who, report };
}

/** Reads a log's cases as the page does, and names it as the page does: another tab may have opened another one since. */
async function read({ names, run_id, counts, owner, ...log }: HelpedLog, body?: ReadableStream<Uint8Array>): Promise<Trace[]> {
  showPageLog(log.source_id, run_id);
  ownersAsNamed(owner);
  const traces = await requestTraces({ ...log, event_attributes: counts, activities: new Array(names.length), trace_summary: { run_id } as never }, undefined, "compact", { given: body, lean: true });
  logClock(traces);
  return traces;
}

const isProcess = (job: FindingJob): job is ProcessJob => job.startsWith("process");
type Share = Parameters<typeof oneProcessSlices>[5];
const processOf = ({ asked: { traces, activities, logSpan }, report }: Prepared, job: ProcessJob, share: Share) => oneProcessSlices(report!, traces, activities, logSpan ?? null, Number(job.slice("process".length)), share);
/** How long a helper is at a process before it looks for a message (ms). */
const LOOKS_UP = 100;

/** The number of what answers no question. */
const OFFERED = -2;
const MARKS = "helped";
/** What a helper does with each message, one after another; `reply` sends an answer back. */
export function findingAnswers(reply: (answer: HelpAnswered) => void, readLog = read): (asked: unknown) => void {
  let traces: Promise<Trace[] | null> = Promise.resolve(null), turn: Promise<void> = Promise.resolve();
  const given = new Map<number, FindingSettings>(), prepared = new Map<number, Prepared>();
  const ready = (cases: readonly Trace[], settings: number) => {
    const are = given.get(settings)!;
    if (are.endMarks.join("\u0000") !== shownEndMarks().join("\u0000")) setEndMarks(MARKS, are.endMarks);
    showStillOpen(are.stillOpen ?? null);
    picksGiven(are.picks); showTimeColumns(are.timed);
    let made = prepared.get(settings);
    if (!made) prepared.set(settings, made = prepare(cases, are));
    return made;
  };
  // Round TC: what this helper has for others with nothing to do, by its number, and the process whose findings it takes from another one.
  let offers = 0, its: { settings: number; prepared: Prepared } | null = null;
  const offered = new Map<number, (found: { value: unknown } | null) => void>();
  const share: Share = (cases, at) => shareFindings(cases, at, (job, are, answer) => {
    const offer = offers++;
    offered.set(offer, answer);
    reply({ ask: OFFERED, offered: { offer, job, are } });
    return () => { if (offered.has(offer)) reply({ ask: OFFERED, offered: { back: offer } }); };
  });
  function* partOf(all: readonly Trace[], job: Exclude<FindingJob, ProcessJob>, settings: number): Slices<unknown> {
    const are = given.get(settings)!;
    if (its?.settings !== settings) its = { settings, prepared: prepare(yield* processCasesSlices(all, are.names, are.process!), are) };
    return yield* jobs[job](its.prepared);
  }
  showEndMarksOf(MARKS);
  // Round SQ: the processes begun, by what was asked: one is left where it is for whatever else there is to do. Only the page's last settings count. Round TC: and the same for the parts of one.
  const begun: Record<"whole" | "part", { settings: number; works: Map<FindingJob, Slices<unknown>> } | null> = { whole: null, part: null };
  let stop: { ask: number; by: AbortController } | null = null;
  /** Told before it was begun. */
  const stopped = new Set<number>();
  const process = async (cases: readonly Trace[], ask: number, job: FindingJob, settings: number): Promise<void> => {
    const by = new AbortController(), kind = isProcess(job) ? "whole" : "part";
    stop = { ask, by };
    if (stopped.delete(ask)) by.abort();
    try {
      const own = ready(cases, settings);
      if (begun[kind]?.settings !== settings) begun[kind] = { settings, works: new Map() };
      const { works } = begun[kind]!, work = works.get(job) ?? (isProcess(job) ? processOf(own, job, share) : partOf(cases, job, settings));
      works.set(job, work);
      const value = await inSlices(work, by.signal, LOOKS_UP);
      works.delete(job);
      reply({ ask, answer: { value } });
    } catch (error) {
      if (error instanceof SlicesStopped) { reply({ ask, stopped: true }); return; }
      begun[kind]?.works.delete(job);
      reply({ ask });
    } finally { stop = null; }
  };
  // Round NP: what the page hands on of the server's answer, as the answer itself.
  let pieces: ReadableStreamDefaultController<Uint8Array> | null = null;
  const handedOn = () => new ReadableStream<Uint8Array>({ start: (controller) => { pieces = controller; } });
  const answer = async (asked: Exclude<HelpAsked, { piece: unknown } | { stop: number } | { given: number }>, body?: ReadableStream<Uint8Array>) => {
    if ("log" in asked) {
      traces = readLog(asked.log, body).catch(() => null);
      if (!await traces) reply({ ask: -1 });
      return;
    }
    const cases = await traces;
    if (!cases && !("are" in asked)) return;
    if ("are" in asked) given.set(asked.settings, asked.are);
    else if (!cases) return;
    else if ("table" in asked) wholly(takeTable({ traces: cases, names: given.get(asked.settings)!.names }, asked.table));
    else if ("endings" in asked) { const { activities, logSpan, measure } = ready(cases, asked.settings).asked; wholly(takeEndings({ traces: cases, names: activities, logSpan: logSpan ?? null, measure: measure! }, asked.endings)); }
    else if ("columns" in asked) takeColumns(cases, columnsSent(cases, asked.columns as SentColumns), ready(cases, asked.settings).asked.measure!);
    else if (isProcess(asked.job) || given.get(asked.settings)!.process !== undefined) await process(cases, asked.ask, asked.job, asked.settings);
    else {
      let value: unknown;
      // What goes wrong here goes wrong on the page too, which says it. Round TB: but for an answer that cannot be sent, which took the page as long once more and nobody saw.
      try { value = wholly(jobs[asked.job](ready(cases, asked.settings))); reply({ ask: asked.ask, answer: { value } }); } catch (error) { console.warn(`A helper thread has no answer for “${asked.job}”, which the page finds itself:`, error); reply({ ask: asked.ask }); }
    }
  };
  return (message) => {
    const asked = message as HelpAsked;
    if ("piece" in asked) { if (asked.piece) pieces?.enqueue(new Uint8Array(asked.piece)); else { pieces?.close(); pieces = null; } return; }
    if ("stop" in asked) { if (stop?.ask === asked.stop) stop.by.abort(); else stopped.add(asked.stop); return; }
    if ("given" in asked) { offered.get(asked.given)?.(asked.answer ?? null); offered.delete(asked.given); return; }
    const body = "log" in asked && asked.follows ? handedOn() : undefined;
    turn = turn.then(() => answer(asked, body));
  };
}
