// Round LM-C94: the pause that starts a new case, seen from the log that is open.
//
// A log read with one case for all that a person, machine or visitor ever did opened without a word: a few cases of
// hundreds of steps, no two alike. A table could be split at its longer pauses in the column picker since LM-C93, an
// XES log not at all, and another pause meant the picker again. The open log's cases tell how many each pause makes.
import { eventTimes } from "./attribute-breakdown";
import { casesByPause, EACH_DAY, likelyPause, newCaseText, PAUSES, pauseStarts, SELDOM, startText, type Comings } from "./csv-visits";
import { keepStepsTogether } from "./csv-step-marks";
import { codedEvents } from "./event-codes";
import { cellAt } from "./lean-cases";
import { eventInstants, parseInstant, timestampOffset } from "./log-clock";
import { inChunks, sharedSlices, type Slices } from "./slices";
import { eventStarts, sourceKey, type StartSource } from "./step-durations";
import { withoutBeginning } from "./restarted-numbers";
import { readStored, writeStored } from "./storage";
import type { Trace } from "./types";
import { element, EVENT, valueOf, withValue } from "./xes-text";
import { traceJob, tracesRewritten } from "./xes-traces";
import { xmlEscape } from "./xes-starts";

const MINUTE = 60_000, DAY = 86_400_000;
/** The events of an open log as a table's are held to be split; `made`: its cases were made of pauses, and are put together again. */
export function* tracesComings(traces: readonly Trace[], start: StartSource | null, made: boolean): Slices<Comings> {
  type Event = { from: number; to: number; zone: number; step: string };
  const by = new Map<string, Event[]>();
  let clock = false, rows = 0;
  yield* inChunks(traces.length, (first, end) => {
    for (const trace of traces.slice(first, end)) {
      const of = made ? withoutBeginning(trace.case_id) : trace.case_id;
      let list = by.get(of);
      if (!list) by.set(of, list = []);
      // Round NA: the times as they were read for the views before.
      const times = eventInstants(trace.events), starts = start?.kind === "column" ? eventStarts(trace, start) : null;
      for (let index = 0; index < trace.events.length; index++) {
        const event = trace.events[index], { timestamp, activity } = event, to = times[index];
        rows++;
        if (Number.isNaN(to)) continue;
        const zone = (timestampOffset(timestamp) ?? 0) * MINUTE, said = start?.kind === "column" ? cellAt(event, start.key) : undefined;
        // A start without an offset is on the clock of the end beside it.
        const begun = said ? starts![index] - (timestampOffset(said) === null ? zone : 0) : NaN;
        if ((to + zone) % DAY) clock = true;
        list.push({ from: Number.isFinite(begun) && begun <= to ? begun : to, to, zone, step: String(activity) });
      }
    }
  });
  const groups: Comings["groups"] = [], lists = [...by].filter(([, list]) => list.length);
  yield* inChunks(lists.length, (first, end) => {
    for (const [of, list] of lists.slice(first, end)) {
      list.sort((a, b) => a.from - b.from);
      groups.push({ of, from: list.map((event) => event.from), to: list.map((event) => event.to), zone: list.map((event) => event.zone), rows: [], steps: list.map((event) => event.step) });
    }
  });
  return { groups, clock, rows };
}

/** How many cases each pause makes; `whole` is how many there are without one. */
export interface PauseCounts { whole: number; cases: ReadonlyMap<number, number>; }
export function* pauseCounts(traces: readonly Trace[], start: StartSource | null, made: boolean): Slices<PauseCounts> {
  return yield* countsOf(yield* tracesComings(traces, start, made));
}
function* countsOf(comings: Comings): Slices<PauseCounts> {
  const cases = new Map<number, number>();
  for (const pause of [...PAUSES, EACH_DAY]) { cases.set(pause, casesByPause(comings, pause)); yield; }
  return { whole: comings.groups.length, cases };
}

/** How much of two mixes of steps is the same (0 to 1). */
function overlap(a: ReadonlyMap<string, number>, b: ReadonlyMap<string, number>): number {
  const sum = (counts: ReadonlyMap<string, number>) => [...counts.values()].reduce((total, count) => total + count, 0), [all, others] = [sum(a), sum(b)];
  let same = 0;
  for (const [step, count] of a) same += Math.min(count / all, (b.get(step) ?? 0) / others);
  return same;
}

/** Bursts a case has at least, on average; and how alike the bursts must begin and end to the cases as a whole. */
const BURSTS = 3, ALIKE = 0.6, ENOUGH = 20, FEW = 5;
export interface Bursts extends PauseCounts { pause: number; /** Cases after the split. */ bursts: number; }

/**
 * Whether the cases of a log are people, machines or visitors who come back: their steps come in bursts, and what comes
 * after a pause begins and ends the way the cases do. A ticket that rests goes on where it was.
 */
export const burstSlices = (traces: readonly Trace[], start: StartSource | null): Slices<Bursts | null> =>
  // Round NA: looked for once a log, not each time its Event log is shown.
  burstsOf(traces, start ? sourceKey(start) : [], () => findBursts(traces, start));
const burstsOf = sharedSlices<Bursts | null>();

/** Round NT: whether the cases' steps repeat too seldom for bursts, as likelyPause would find once all is put together; false also where that is not known. */
function* seldomRepeats(traces: readonly Trace[]): Slices<boolean> {
  const known = codedEvents(traces, []);
  if (!known || new Set(traces.map(({ case_id }) => case_id)).size < traces.length) return false;
  const { starts, steps, width } = known, last = new Int32Array(width).fill(-1);
  let events = 0, kinds = 0;
  yield* inChunks(traces.length, (from, to) => {
    for (let index = from; index < to; index++) {
      const times = eventTimes(traces[index]);
      for (let at = 0; at < times.length; at++) {
        if (Number.isNaN(times[at])) continue;
        const step = steps[starts[index] + at];
        events++;
        if (last[step] !== index) { last[step] = index; kinds++; }
      }
    }
  });
  return events > 0 && events < kinds * SELDOM;
}

function* findBursts(traces: readonly Trace[], start: StartSource | null): Slices<Bursts | null> {
  if (yield* seldomRepeats(traces)) return null;
  const comings = yield* tracesComings(traces, start, false), pause = likelyPause(comings);
  if (pause === null) return null;
  const count = (counts: Map<string, number>, step: string) => counts.set(step, (counts.get(step) ?? 0) + 1);
  const caseFirst = new Map<string, number>(), caseLast = new Map<string, number>(), first = new Map<string, number>(), last = new Map<string, number>();
  let bursts = 0;
  yield* inChunks(comings.groups.length, (from, to) => {
    for (const group of comings.groups.slice(from, to)) {
      const begins = pauseStarts(group, pause);
      bursts += begins.length;
      count(caseFirst, group.steps[0]); count(caseLast, group.steps.at(-1)!);
      for (const at of begins.slice(1)) { count(first, group.steps[at]); count(last, group.steps[at - 1]); }
    }
  });
  if (bursts < ENOUGH || bursts < BURSTS * comings.groups.length) return null;
  // One machine's or one house's log is a case or two: too few beginnings to compare with.
  if (comings.groups.length >= FEW && (overlap(first, caseFirst) < ALIKE || overlap(last, caseLast) < ALIKE)) return null;
  return { pause, bursts, ...yield* countsOf(comings) };
}

const NAME = element("concept:name"), TIME = element("time:timestamp");
const plural = (count: number) => `${count.toLocaleString("en-US")} case${count === 1 ? "" : "s"}`;

/** The XES log with a new trace after each pause, named as a table's cases are ("u1007 2025-03-01 08:12"); `apart` is the file to go back to. */
export async function xesWithPauses(file: File, pause: number, start: StartSource | null, apart: File): Promise<File> {
  const { log, told } = await tracesRewritten(file, pausesJob, { pause, column: start?.kind === "column" ? start.key : null }), whole = told.reduce((sum, part) => sum + part.whole, 0), cases = told.reduce((sum, part) => sum + part.cases, 0);
  keepStepsTogether(log, { apart, pause, text: `A new case starts ${newCaseText(pause)}: the ${plural(whole)} of the file ${whole === 1 ? "is" : "are"} read as ${cases.toLocaleString("en-US")}.`, back: "Keep the cases of the file" });
  return log;
}
const pausesJob = traceJob("pauses", ({ pause, column }: { pause: number; column: string | null }) => { const begun = column === null ? null : element(column); return () => {
  let whole = 0, cases = 0;
  return { told: () => ({ whole, cases }), rewrite: (trace, place) => {
    const events = [...trace.matchAll(EVENT)];
    whole++;
    if (!events.length) { cases++; return trace; }
    const timed = events.flatMap((match, place) => {
      const said = valueOf(match[0], TIME), to = parseInstant(said) ?? NaN, zone = (timestampOffset(said) ?? 0) * MINUTE;
      if (!Number.isFinite(to)) return [];
      const from = begun ? parseInstant(valueOf(match[0], begun)) ?? NaN : NaN;
      return [{ place, to, zone, from: Number.isFinite(from) && from <= to ? from : to }];
    }).sort((a, b) => a.from - b.from || a.place - b.place);
    if (!timed.length) { cases++; return trace; }
    const group = { of: "", from: timed.map((event) => event.from), to: timed.map((event) => event.to), zone: timed.map((event) => event.zone), rows: [], steps: [] };
    const begins = pauseStarts(group, pause), part = new Int32Array(events.length).fill(-1);
    begins.forEach((first, index) => { for (let i = first; i < (begins[index + 1] ?? timed.length); i++) part[timed[i].place] = index; });
    // An event without a time stays with the one written before it.
    for (let place = 0; place < part.length; place++) if (part[place] < 0) part[place] = place ? part[place - 1] : 0;
    const head = trace.slice(0, events[0].index), last = events[events.length - 1], tail = trace.slice(last.index + last[0].length), of = NAME.test(head) ? valueOf(head, NAME) : `trace ${place()}`;
    cases += begins.length;
    return begins.map((first, index) => {
      const name = `${of} ${startText(group.from[first] + group.zone[first], pause === EACH_DAY)}`;
      const named = NAME.test(head) ? withValue(head, NAME, name) : `${head}<string key="concept:name" value="${xmlEscape(name)}"/>`;
      return named + events.filter((_, place) => part[place] === index).map((match) => match[0]).join("\n") + tail;
    }).join("\n");
  } };
}; });

const KEPT_WHOLE = "minera.cases-kept-whole";
const keptWhole = (): string[] => { try { const list: unknown = JSON.parse(readStored(KEPT_WHOLE) ?? "[]"); return Array.isArray(list) ? list.filter((name): name is string => typeof name === "string") : []; } catch { return []; } };
/** The person said that the cases of this log are right as they are; it is not asked again. */
export const casesKeptWhole = (log: string): boolean => keptWhole().includes(log);
export function keepCasesWhole(log: string): void { writeStored(KEPT_WHOLE, JSON.stringify([log, ...keptWhole().filter((name) => name !== log)].slice(0, 50))); }
