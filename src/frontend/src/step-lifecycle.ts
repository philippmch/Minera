// Round LM-C92: steps recorded by their whole life, not only by a start and an end.
//
// Workflow systems write each state of a work item as an event of its own: it is scheduled or assigned, starts, is
// suspended, resumes, and completes, is withdrawn or aborted (XES's standard transitions; the loan logs of BPIC 2012
// and 2017). Opened event by event, a step was up to a dozen steps with loops from it to itself; "Count each step
// once" kept the ends and lost how long each step took. Each step is one event here: at its end, with its start, how
// long it was on hold and how it ended beside it. LM-C91 did this for tables with starts and ends only.

import { csvHeaderNames, csvRecords } from "./app-logic";
import { fileRewrittenInPieces, forEachPieceOf } from "./csv-date-time";
import { runState, runStatesText } from "./csv-run-states";
import { keepStepsTogether, stepMark } from "./csv-step-marks";
import { textPieces } from "./log-sample";
import { parseInstant } from "./log-clock";
import { markUtf8 } from "./opened-log-file";
import { inChunks, inSlices } from "./slices";
import { dayFirstColumn, HOLD_COLUMN, parseStartTime } from "./step-durations";
import { tableJob } from "./table-jobs";
import { eachPartBy } from "./table-work";
import { element, EVENT, unpackedXes, valueOf, withElements, xesParts } from "./xes-text";

/** What an event says of its step. The last three end it without its being done. */
export type StepMoment = "wait" | "start" | "suspend" | "resume" | "complete" | "aborted" | "withdrawn" | "skipped";

const MOMENTS = new Map<string, StepMoment>([
  ...["schedule", "scheduled", "assign", "assigned", "reassign", "reassigned", "allocate", "allocated"].map((word) => [word, "wait"] as const),
  ...["suspend", "suspended", "pause", "paused"].map((word) => [word, "suspend"] as const),
  ...["resume", "resumed", "unpause", "unpaused"].map((word) => [word, "resume"] as const),
  ...["ate_abort", "pi_abort", "abort", "aborted"].map((word) => [word, "aborted"] as const),
  ...["withdraw", "withdrawn"].map((word) => [word, "withdrawn"] as const),
  ...["autoskip", "manualskip", "skip", "skipped"].map((word) => [word, "skipped"] as const),
]);

export const stepMoment = (value: string): StepMoment | null => MOMENTS.get(value.trim().toLowerCase()) ?? stepMark(value);

/** The start, the wait before it and the outcome, as columns of the log; Timing reads the start and the time on hold. */
const START_COLUMNS = ["start_timestamp", "step start", "step start time"];
/** Not "scheduled": a column named so is read as a date to keep, and every case was late for it. */
const WAIT_COLUMN = "waiting since", OUTCOME_COLUMN = "step outcome";

/**
 * Whether the words of a lifecycle tell a step's whole life: starts and ends, and states between or before them.
 * A status that a step can have ("Closed", "In Progress") makes it another kind of log, as does a start and an end
 * alone, which fileWithStepsTogether reads.
 */
export const wholeLifecycle = (words: Iterable<string>): boolean => wholeLife(new Set([...words].map(stepMoment)));
const wholeLife = (moments: ReadonlySet<StepMoment | null>) => !moments.has(null) && moments.has("start") && moments.has("complete") && moments.size > 2;

/**
 * Round LM-C333: whether the words are the states of runs and not a lifecycle's: among "STARTED" and "COMPLETED" a few runs "FAILED", which no
 * lifecycle knows. Read as a lifecycle these stood as steps that never ended, and nothing said that they failed.
 */
export const statesOfRuns = (words: readonly string[]): boolean => {
  const states = words.map(runState);
  return states.every((state) => state !== null) && states.includes("complete") && states.some((state) => state !== "complete") && words.some((word) => stepMoment(word) === null);
};

export interface Moment { step: string; moment: StepMoment; /** The instant, in ms, and the text it was written as. */ at: number; time: string }
/** One step of a case. `row` is the event that stands for it: its end, or where it never ended its first. */
export interface LivedStep { row: number; start?: string; waiting?: string; /** Milliseconds. */ held: number; paused: boolean; outcome: "completed" | "aborted" | "withdrawn" | "skipped" | "not finished" | "not begun" }

/**
 * The steps of one case, from its events in the order of time. What was scheduled first is started first, and what
 * was started first ends first (as Timing pairs starts and ends); a pause is of the step started last that is not
 * paused. Every event belongs to one step, so none is lost.
 */
export function livedSteps(events: readonly Moment[]): LivedStep[] {
  interface Open extends LivedStep { begun: boolean; pausedAt: number | null }
  const open = new Map<string, Open[]>(), done: LivedStep[] = [];
  events.forEach(({ step, moment, at, time }, row) => {
    let own = open.get(step);
    if (!own) open.set(step, own = []);
    const fresh = (begun: boolean): Open => { const item: Open = { row, held: 0, paused: false, begun, pausedAt: null, outcome: begun ? "not finished" : "not begun" }; own.push(item); return item; };
    const waiting = () => own.find((item) => !item.begun);
    if (moment === "wait") { if (!waiting()) fresh(false).waiting = time; return; }
    if (moment === "start") {
      const item = waiting() ?? fresh(true);
      Object.assign(item, { row, begun: true, start: time, outcome: "not finished" });
      return;
    }
    if (moment === "suspend" || moment === "resume") {
      const pause = moment === "suspend";
      const item = pause ? [...own].reverse().find((other) => other.begun && other.pausedAt === null) : own.find((other) => other.pausedAt !== null);
      if (item) {
        if (!pause) item.held += Math.max(0, at - item.pausedAt!);
        item.pausedAt = pause ? at : null;
        item.paused = true;
      } else if (!own.some((other) => other.begun)) {
        // Its start was never written: when it began is not known.
        const begun = waiting() ?? fresh(true);
        Object.assign(begun, { row, begun: true, outcome: "not finished", pausedAt: pause ? at : null, paused: pause });
      }
      return;
    }
    // A step withdrawn or skipped was waiting; any other end is of one begun.
    const ends = (moment === "withdrawn" || moment === "skipped" ? waiting() : undefined) ?? own.find((item) => item.begun) ?? waiting() ?? fresh(false);
    own.splice(own.indexOf(ends), 1);
    if (ends.pausedAt !== null) ends.held += Math.max(0, at - ends.pausedAt);
    done.push({ row, start: ends.start, waiting: ends.waiting, held: ends.held, paused: ends.paused, outcome: moment === "complete" ? "completed" : moment });
  });
  for (const own of open.values()) for (const { row, waiting, held, paused, outcome } of own) done.push({ row, waiting, held, paused, outcome });
  return done.sort((a, b) => a.row - b.row);
}

/** Share of a sample's begun steps that must come to an end or a pause. */
const FOLLOWED = 0.6, ENOUGH = 5;
/** Whether these events (cases one after the other or mixed) are steps told by their whole life. */
export function tellsWholeLives(events: readonly { id: string; step: string; value: string }[]): boolean {
  if (!wholeLifecycle(new Set(events.map(({ value }) => value)))) return false;
  const cases = new Map<string, Moment[]>();
  events.forEach(({ id, step, value }, at) => { const own = cases.get(id), item: Moment = { step, moment: stepMoment(value)!, at, time: String(at) }; if (own) own.push(item); else cases.set(id, [item]); });
  let begun = 0, followed = 0;
  for (const own of cases.values()) for (const step of livedSteps(own)) {
    if (step.outcome === "not finished") { begun++; if (step.paused) followed++; }
    else if (step.start !== undefined) { begun++; followed++; }
  }
  return begun >= ENOUGH && followed >= begun * FOLLOWED;
}

const hoursText = (ms: number) => String(Math.round(ms / 3_600_000 * 10_000) / 10_000);
const listed = (words: readonly string[]) => words.length < 2 ? words.join("") : `${words.slice(0, -1).join(", ")} and ${words.at(-1)}`;

/** What is said of a log read so. */
export function livesText(moments: ReadonlySet<StepMoment>): string {
  const ends = [...moments].some((moment) => moment === "aborted" || moment === "withdrawn" || moment === "skipped");
  const beside = ["when it started", ...(moments.has("suspend") ? ["how long it was on hold"] : []), ...(ends ? [`how it ended (“${OUTCOME_COLUMN}”)`] : [])];
  const before = [...(moments.has("wait") ? ["scheduled"] : []), "started", ...(moments.has("suspend") ? ["paused"] : []), "completed"];
  return `This log records each step as several events (${before.join(", ")}). They are read together: a step is one event at its end, with ${listed(beside)} beside it.`;
}

const cell = (value: string, delimiter: string) => value.includes(delimiter) || /["\r\n]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value;

export interface LifecycleColumns {
  id: string; step: string; time: string; lifecycle: string;
  /** Round LM-C332: the column holds the states of a scheduler's runs ("Queued", "Failed") and stays, as how each one ended; `run` names the run, `started` is when it began where the table says so itself. */
  states?: { run?: string; started?: string };
}

/** The table with one row for each step, or null where some row tells no moment of a step. `apart` is the file to go back to. */
export async function fileWithLivedSteps(file: File, delimiter: string, columns: LifecycleColumns, apart: File): Promise<File | null> {
  const { states } = columns, momentOf = states ? runState : stepMoment, words = new Set<string>();
  const cases = new Map<string, { row: number; step: string; moment: StepMoment; time: string }[]>(), moments = new Set<StepMoment>(), sample: string[] = [];
  const at = (names: readonly string[]) => ({ id: names.indexOf(columns.id), step: names.indexOf(columns.step), time: names.indexOf(columns.time), lifecycle: names.indexOf(columns.lifecycle), run: states?.run ? names.indexOf(states.run) : -1 });
  let row = 0, other = false;
  await forEachPieceOf(file, (text) => {
    if (other) return;
    const [header, ...records] = csvRecords(text, false, Number.POSITIVE_INFINITY), where = at(csvHeaderNames(header, delimiter));
    for (const record of records) {
      const index = row++;
      if (!record.trim()) continue;
      const values = csvHeaderNames(record, delimiter), said = values[where.lifecycle] ?? "", moment = momentOf(said), id = (values[where.id] ?? "").trim();
      if (!moment) { other = true; return; }
      moments.add(moment);
      if (states) words.add(said.trim());
      const step = (values[where.step] ?? "").trim(), item = { row: index, step: where.run < 0 ? step : `${step}\u0000${values[where.run] ?? ""}`, moment, time: (values[where.time] ?? "").trim() }, own = cases.get(id);
      if (own) own.push(item); else cases.set(id, [item]);
      if (sample.length < 1000) sample.push(item.time);
    }
  });
  if (other || !(states ? moments.has("complete") && moments.size > 1 : wholeLife(moments))) return null;
  const dayFirst = dayFirstColumn(sample), kept = new Map<number, LivedStep>(), all = [...cases.values()];
  cases.clear();
  await inSlices(inChunks(all.length, (from, to) => {
    for (let index = from; index < to; index++) {
      const own = all[index].map((item) => ({ ...item, at: parseStartTime(item.time, dayFirst) }));
      // A row whose time cannot be read stays where it is written, a step of its own.
      const timed = own.filter((item) => !Number.isNaN(item.at)).sort((a, b) => a.at - b.at || a.row - b.row);
      for (const item of own) if (Number.isNaN(item.at)) kept.set(item.row, { row: item.row, held: 0, paused: false, outcome: item.moment === "complete" ? "completed" : "not finished" });
      for (const step of livedSteps(timed)) kept.set(timed[step.row].row, step);
    }
  }));
  // A column only where it says something.
  const used = { waiting: false, held: false, outcome: false };
  for (const step of kept.values()) { used.waiting ||= step.waiting !== undefined; used.held ||= step.paused; used.outcome ||= !states && step.outcome !== "completed"; }
  row = 0;
  const written = await fileRewrittenInPieces(file, (text) => {
    const [header, ...records] = csvRecords(text, false, Number.POSITIVE_INFINITY), names = csvHeaderNames(header, delimiter), where = at(names);
    const own = (name: string) => names.includes(name) ? `${name} (step)` : name;
    const line = (values: readonly string[], start: string, waiting: string, held: string, outcome: string) =>
      [...values.filter((_, index) => states || index !== where.lifecycle), ...(states?.started ? [] : [start]), ...(used.waiting ? [waiting] : []), ...(used.held ? [held] : []), ...(used.outcome ? [outcome] : [])].map((value) => cell(value, delimiter)).join(delimiter);
    const lines = [line(names, START_COLUMNS.find((name) => !names.includes(name)) ?? "begun", own(WAIT_COLUMN), own(HOLD_COLUMN), own(OUTCOME_COLUMN))];
    for (const record of records) {
      const step = kept.get(row++);
      if (!step) continue;
      const values = csvHeaderNames(record, delimiter);
      while (values.length < names.length) values.push("");
      lines.push(line(values, step.start ?? "", step.waiting ?? "", step.start !== undefined || step.paused ? hoursText(step.held) : "", step.outcome));
    }
    return lines.join("\n") + "\n";
  });
  keepStepsTogether(written, { apart, text: states ? runStatesText(columns.lifecycle, [...words]) : livesText(moments) });
  return written;
}

const isXesName = (name: string) => /\.xes(\.gz)?$/i.test(name);
const NAME = element("concept:name"), TRANSITION = element("lifecycle:transition"), TIME = element("time:timestamp");
/** The transition's whole element, also one written with a closing tag. */
const TRANSITION_ELEMENT = new RegExp(`${TRANSITION.source}(?:\\s*</string>)?`);
const TRANSITIONS = /<\w+\s[^<>]*?["']lifecycle:transition["'][^<>]*>/g;
const TRANSITION_KEY = "lifecycle:transition";
/** Text of an XES log looked at to tell what its transitions say; and ways of writing a name or transition kept at once. */
const SAMPLE = 2 << 20, MOST_KNOWN = 5_000;

/**
 * An XES log with one event for each step, for logs of starts and ends and of whole lives; null where its transitions
 * say something else. Without `asked` only where the log's start shows steps begun and ended, as it opens.
 */
export async function xesWithLivedSteps(file: File, apart: File, asked = false): Promise<File | null> {
  if (!isXesName(file.name)) return null;
  const reads = (words: ReadonlySet<StepMoment | null>) => !words.has(null) && words.has("start") && words.has("complete");
  const reader = await textPieces(file);
  let head = "", traces = false;
  for (;;) {
    const { done, value } = await reader.read();
    head += value ?? "";
    // What stands before the traces (globals, megabytes of metadata in BPIC 2012) has transitions of its own.
    if (!traces) { const first = head.search(/<trace\b/); traces = first >= 0; if (!done || traces) head = head.slice(traces ? first : -16); }
    if (done) break;
    if (traces && head.length >= SAMPLE) { await reader.cancel(); break; }
  }
  // Read to its end only where its first cases tell of steps begun: most logs hold ends alone.
  const events = head.split(/<trace\b/).slice(1).flatMap((trace, index) => (trace.match(EVENT) ?? []).map((event) => ({ id: String(index), step: valueOf(event, NAME), value: valueOf(event, TRANSITION) })));
  const said = new Set(events.map((event) => stepMoment(event.value)));
  if (!asked && (!reads(said) || !(said.size === 2 ? pairedStarts(events) : tellsWholeLives(events)))) return null;
  // Round PX: each part of the log is read and written once by a helper thread, with the columns its first cases ask for. Where later ones ask for others too, once more.
  const plain = await unpackedXes(file), moments = new Set<StepMoment | null>(said);
  moments.delete(null);
  for (;;) {
    const plan = plannedColumns(moments), parts: Blob[] = [];
    let known = true;
    await eachPartBy(plain, xesParts(plain), livedStepsJob, plan, ({ text, words }) => {
      for (const word of words) moments.add(stepMoment(word));
      parts.push(text);
      known = !moments.has(null);
      return known;
    });
    if (!known || !reads(moments)) return null;
    const { ends, pauses } = plannedColumns(moments);
    if (ends !== plan.ends || pauses !== plan.pauses) continue;
    const log = markUtf8(new File(parts, plain.name, { type: "application/xml", lastModified: file.lastModified }));
    keepStepsTogether(log, { apart, text: livesText(moments as Set<StepMoment>) });
    return log;
  }
}

/** Which columns the steps of a log get besides their start: how they ended, and how long they were on hold. */
const plannedColumns = (moments: ReadonlySet<StepMoment | null>) => ({ ends: ["aborted", "withdrawn", "skipped"].some((moment) => moments.has(moment as StepMoment)), pauses: moments.has("suspend") });

/** Round PX: whole traces with one event for each step, and what all their transitions say. In the first part the traces begin after the log's own attributes. */
export const livedStepsJob = tableJob<{ ends: boolean; pauses: boolean }, { text: Blob; words: string[] }>("lived-steps", ({ ends, pauses }) => {
  // A log has a few names and transitions, each written the same way every time.
  const saidBy = (key: RegExp) => { const known = new Map<string, string>(); return (event: string) => { const tag = key.exec(event)?.[0]; if (tag === undefined) return ""; let value = known.get(tag); if (value === undefined) { value = valueOf(tag, key); if (known.size < MOST_KNOWN) known.set(tag, value); } return value; }; };
  const stepOf = saidBy(NAME), transitionOf = saidBy(TRANSITION);
  const rewrite = (trace: string) => {
    const events = [...trace.matchAll(EVENT)].map((match) => { const time = valueOf(match[0], TIME); return { from: match.index, text: match[0], step: stepOf(match[0]), moment: stepMoment(transitionOf(match[0])), time, at: parseInstant(time) ?? NaN }; });
    // An event without a transition or a time that can be read is a step of its own.
    const told = (event: { moment: StepMoment | null; at: number }) => event.moment !== null && !Number.isNaN(event.at);
    const timed = (events as (typeof events[number] & { moment: StepMoment })[]).filter(told).sort((a, b) => a.at - b.at || a.from - b.from), kept = new Map(livedSteps(timed).map((step) => [timed[step.row].from, step]));
    let out = "", at = 0;
    for (const event of events) {
      out += trace.slice(at, event.from);
      at = event.from + event.text.length;
      const step = kept.get(event.from);
      if (!step && told(event)) continue;
      out += withElements(event.text.replace(TRANSITION_ELEMENT, ""), [
        ...(step?.start !== undefined ? [["date", START_COLUMNS[0], step.start] as const] : []),
        ...(step?.waiting !== undefined ? [["date", WAIT_COLUMN, step.waiting] as const] : []),
        ...(pauses && step && (step.start !== undefined || step.paused) ? [["float", HOLD_COLUMN, hoursText(step.held)] as const] : []),
        ...(step && (ends || step.outcome !== "completed") ? [["string", OUTCOME_COLUMN, step.outcome] as const] : []),
      ]);
    }
    return out + trace.slice(at);
  };
  return (piece, part) => {
    const words = new Set<string>(), first = part === 0 ? piece.search(/<trace\b/) : 0;
    if (first >= 0) for (const tag of transitionTags(piece, first)) words.add(valueOf(tag, TRANSITION));
    return { text: new Blob([piece.replace(/<trace\b[^>]*>[\s\S]*?<\/trace>/g, rewrite)]), words: [...words] };
  };
});

/** The ways transitions are written in `text` from `from` on, each once. */
function transitionTags(text: string, from: number): Set<string> {
  const met = new Set<string>(), tags = new Set<string>();
  for (let at = text.indexOf(TRANSITION_KEY, from); at >= 0; at = text.indexOf(TRANSITION_KEY, at + TRANSITION_KEY.length)) {
    const end = text.indexOf(">", at);
    if (end >= 0) met.add(text.slice(text.lastIndexOf("<", at), end + 1));
  }
  for (const written of met) for (const [tag] of written.matchAll(TRANSITIONS)) tags.add(tag);
  return tags;
}

/** Whether most starts of a log's first events have their end (startsAndEnds asks the same of a table). */
function pairedStarts(events: readonly { id: string; step: string; value: string }[]): boolean {
  const open = new Map<string, number>();
  let starts = 0, pairs = 0;
  for (const { id, step, value } of events) {
    const key = `${id}\u0000${step}`, held = open.get(key) ?? 0;
    if (stepMoment(value) === "start") { starts++; open.set(key, held + 1); }
    else if (held > 0) { pairs++; open.set(key, held - 1); }
  }
  return starts >= ENOUGH && pairs >= starts * 0.8;
}
