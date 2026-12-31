// Round LM-C149: cases that hold the same round of steps again and again.
//
// A machine's log opened as three cases of 1,500 events: "Load, Heat, Press, Cool, Eject" three hundred times over. Every
// case had a path of its own, the map said that each step comes 300 times, and nothing told how long one round takes or
// which went wrong. A pause (log-pauses.ts) tells the visits of a person apart; a machine goes on without one. Here the
// step that begins a round does: a new case starts each time it comes.
import { csvHeaderNames, csvRecords } from "./app-logic";
import { csvCell } from "./csv-cells";
import { forEachPieceOf } from "./csv-date-time";
import { keepStepsTogether } from "./csv-step-marks";
import { doesSteps, startText } from "./csv-visits";
import { withoutBeginning } from "./restarted-numbers";
import { eventInstants, parseInstant, timestampOffset } from "./log-clock";
import { inChunks, inSlices, sharedSlices, type Slices } from "./slices";
import { dayFirstColumn, parseStartTime } from "./step-durations";
import type { Trace } from "./types";
import { element, EVENT, valueOf, withValue } from "./xes-text";
import { traceJob, tracesRewritten } from "./xes-traces";
import { xmlEscape } from "./xes-starts";
import { eventsOf } from "./lean-cases";

const MINUTE = 60_000;

/** A step a round can begin with, and how many cases there are then. */
export interface RoundStart { step: number; cases: number; }
export interface Rounds { whole: number; /** The likeliest first. */ starts: RoundStart[]; }

/** The steps of one machine (person, line) in order; `at`: when each came (NaN where unknown). */
interface Run { steps: readonly number[]; at: ArrayLike<number>; }

/** Rounds there are at least, in all and for each case; steps of a round; how many of its steps come in (nearly) every round; how few come again in one (a tour has several stops), and how few lie before the first. */
const ENOUGH = 20, EACH = 5, STEPS = 3, REGULAR = 0.7, TWICE = 0.65, BEFORE = 0.1;
/** Steps looked at. */
const LOOKED_AT = 24;
/** What the first step of a round is often called. */
const BEGINS_BY_NAME = /(^|[^a-z])(start|begin|beginn|load|laden|open|login|log ?in|clock ?in|check ?in|arrive[sd]?|arrival|ankunft|new|init|setup|pick ?up|receive[sd]?|enter|entry|kommen)([^a-z]|$)/i;

function* runsOf(traces: readonly Trace[], made: boolean): Slices<Run[]> {
  const by = new Map<string, Trace[]>(), out: Run[] = [];
  if (made) for (const trace of traces) {
    const of = withoutBeginning(trace.case_id), list = by.get(of);
    if (list) list.push(trace); else by.set(of, [trace]);
  }
  const lists = [...by.values()], events = eventsOf(traces);
  // Round NP: of 400,000 cases of eight steps each a list was made of the steps and one of the times, 3 s of work, to find that they are too short.
  if (tooFew(events, made ? lists.filter((list) => list.some((trace) => trace.events.length)).length : traces.reduce((sum, trace) => sum + Number(trace.events.length > 0), 0))) return [];
  yield* inChunks(made ? lists.length : traces.length, (from, to) => { for (let index = from; index < to; index++) {
    if (!made) {
      const own = traces[index].events;
      if (own.length) out.push({ steps: own.map(({ activity }) => activity), at: eventInstants(own) });
      continue;
    }
    const list = lists[index], events = list.flatMap((trace) => { const times = eventInstants(trace.events); return trace.events.map(({ activity }, i) => ({ step: activity, at: times[i] })); });
    if (list.length > 1) events.sort((a, b) => a.at - b.at || 0);
    if (events.length) out.push({ steps: events.map(({ step }) => step), at: events.map(({ at }) => at) });
  } });
  return out;
}
/** Whether so many runs have too few events for several rounds each. */
const tooFew = (events: number, runs: number) => events < runs * EACH * STEPS || events < ENOUGH * STEPS;

const median = (values: number[]) => values.length ? values.sort((a, b) => a - b)[values.length >> 1] : 0;

/** Which steps begin a round, where nearly all the cases are is one round after another; null where a case is one (a ticket reworked five times has its own beginning and end). */
export function* roundsOfRuns(runs: readonly Run[], names: readonly string[]): Slices<Rounds | null> {
  const events = runs.reduce((sum, run) => sum + run.steps.length, 0);
  if (tooFew(events, runs.length)) return null;
  const counts = new Map<number, number>(), first = new Map<number, number>();
  yield* inChunks(runs.length, (from, to) => {
    for (const { steps } of runs.slice(from, to)) {
      first.set(steps[0], (first.get(steps[0]) ?? 0) + 1);
      for (const step of steps) counts.set(step, (counts.get(step) ?? 0) + 1);
    }
  });
  const kinds = Math.max(...counts.keys()) + 1;
  // Round LM-C277: a book that is out as the log ends was last "renewed", as in the middle of many of its loans: that is where the log cuts
  // a round off. "Closed" comes at the end of a case and nowhere else.
  const outer = new Int32Array(kinds);
  for (const { steps } of runs) { outer[steps[0]]++; if (steps.length > 1) outer[steps[steps.length - 1]]++; }
  const ofItsOwn = (step: number) => 2 * outer[step] >= counts.get(step)!;
  const candidates = [...counts].filter(([, count]) => count >= ENOUGH && count >= EACH * runs.length && count * (STEPS - 0.2) <= events)
    .sort(([a, m], [b, n]) => (first.get(b) ?? 0) - (first.get(a) ?? 0) || n - m).slice(0, LOOKED_AT);
  const found: { step: number; cases: number; wait: number; begins: number; regular: number }[] = [];
  for (const [start, count] of candidates) {
    const present = new Int32Array(kinds), seen = new Int32Array(kinds).fill(-1), waits: number[] = [];
    let round = -1, twice = 0, before = 0, led = 0;
    for (const { steps, at } of runs) {
      let begun = false;
      for (let i = 0; i < steps.length; i++) {
        const step = steps[i];
        if (step === start) { round++; begun = true; if (i) { const wait = at[i] - at[i - 1]; if (wait >= 0) waits.push(wait); } }
        if (!begun) { before++; continue; }
        if (seen[step] === round) twice++; else { seen[step] = round; present[step]++; }
      }
      if (steps[0] !== start) led++;
    }
    yield;
    if (twice > events * TWICE || before > events * BEFORE) continue;
    const usual = (step: number) => present[step] / count;
    let regular = 0;
    for (const [step, times] of counts) regular += times * usual(step);
    if (regular < events * REGULAR || present.reduce((sum, times) => sum + times, 0) < count * (STEPS - 0.2)) continue;
    // A case that begins or ends with what no round has is a way of its own, with a loop in it.
    const own = runs.filter(({ steps }) => usual(steps[0]) < 0.5 && ofItsOwn(steps[0]) || usual(steps[steps.length - 1]) < 0.5 && ofItsOwn(steps[steps.length - 1])).length;
    if (own > runs.length * 0.2) continue;
    found.push({ step: start, cases: count + led, wait: median(waits), begins: (first.get(start) ?? 0) / runs.length, regular: regular / events });
  }
  if (!found.length) return null;
  const longest = Math.max(...found.map(({ wait }) => wait)), best = Math.max(...found.map(({ regular }) => regular));
  // Two or three cases may all have been cut out of the middle of a round.
  const likely = ({ step, wait, begins, regular }: typeof found[number]) => (runs.length < 5 ? 0.6 : 2) * begins + 10 * (regular - best) + (longest ? wait / longest : 0) + (BEGINS_BY_NAME.test(names[step] ?? "") ? 0.5 : 0);
  return { whole: runs.length, starts: found.sort((a, b) => likely(b) - likely(a)).map(({ step, cases }) => ({ step, cases })) };
}

const roundsShared = sharedSlices<Rounds | null>();
/** The rounds in the cases of an open log; `made`: its cases were made of pauses, and are put together again. */
export const roundSlices = (traces: readonly Trace[], names: readonly string[], made = false): Slices<Rounds | null> =>
  roundsShared(traces, [made], function* () { return yield* roundsOfRuns(yield* runsOf(traces, made), names); });

const plural = (count: number) => `${count.toLocaleString("en-US")} case${count === 1 ? "" : "s"}`;
export const roundsText = (step: string, whole: number, cases: number, before = 0) => `A new case starts with each “${step}”: the ${plural(whole)} of the file ${whole === 1 ? "is" : "are"} read as ${cases.toLocaleString("en-US")}.${before ? ` ${before === 1 ? "The one event" : `The ${before.toLocaleString("en-US")} events`} before the first of each ${before === 1 ? "is" : "are"} left out.` : ""}`;

/** What each round is called: whose it is and when it begins, to the second or by its number where the minute does not tell two apart. */
function roundNames(of: string, begins: readonly number[]): string[] {
  const told = (text: (at: number) => string) => { const all = begins.map((at) => Number.isFinite(at) ? text(at) : ""); return all.every(Boolean) && new Set(all).size === all.length ? all : null; };
  const width = String(begins.length).length;
  const named = told((at) => startText(at, false)) ?? told((at) => `${startText(at, false)}:${String(new Date(at).getUTCSeconds()).padStart(2, "0")}`) ?? begins.map((_, i) => `#${String(i + 1).padStart(width, "0")}`);
  return named.map((name) => of ? `${of} ${name}` : name);
}

/** The round (from 0) each event of a run is in, in order. */
function placed(steps: readonly boolean[]): number[] {
  let round = 0;
  return steps.map((starts, i) => starts && i ? ++round : round);
}

/**
 * The columns an open table is read by; `made`: the case column was written for the pauses, over what `of` names (null: the whole table).
 * Round RZ: `whole`: rounds alone. Of a contract billed every month "Contract signed", "Credit check" and "Activated" made a case too, of another kind than
 * all the others: "13% of the cases do not go the usual way: 28% of those started before October 2021", when most contracts were signed.
 */
export interface RoundColumns { id: string; step: string; time: string; made?: { of: string | null }; whole?: boolean; }

/**
 * The table with a column more, the round each row belongs to (in place of the cases made of pauses). `apart` is the file to go back to,
 * read by `roles`. The machine's column stays: it says who did the steps where nobody else does.
 */
export async function fileWithRounds(file: File, delimiter: string, columns: RoundColumns, step: string, apart: File, roles?: Readonly<Record<string, string>>): Promise<{ file: File; column: string }> {
  const records: string[] = [];
  let header = "";
  await forEachPieceOf(file, (text) => { const [first, ...rows] = csvRecords(text, false, Number.POSITIVE_INFINITY); header ||= first; for (const row of rows) records.push(row); });
  const names = csvHeaderNames(header, delimiter), [id, what, time] = [columns.id, columns.step, columns.time].map((name) => names.indexOf(name));
  const taken = new Set(names.map((name) => name.trim().toLowerCase()));
  let column = "case";
  for (let next = 2; taken.has(column); next++) column = `case ${next}`;
  if (columns.made) column = columns.id;
  const { rows, whole, cases, before } = await inSlices((function* (): Slices<{ rows: string[]; whole: number; cases: number; before: number }> {
    const dayFirst = dayFirstColumn(records.slice(0, 1000).map((record) => csvHeaderNames(record, delimiter)[time] ?? ""));
    const runs = new Map<string, { row: number; at: number; zone: number; starts: boolean }[]>(), out = [...records], widths = new Int32Array(records.length);
    yield* inChunks(records.length, (from, to) => {
      for (let row = from; row < to; row++) {
        const cells = csvHeaderNames(records[row], delimiter), said = (cells[id] ?? "").trim(), of = columns.made ? withoutBeginning(said) : said, when = (cells[time] ?? "").trim();
        widths[row] = cells.length;
        if (!said) continue;
        const event = { row, at: parseStartTime(when, dayFirst), zone: (timestampOffset(when) ?? 0) * MINUTE, starts: (cells[what] ?? "").trim() === step }, run = runs.get(of);
        if (run) run.push(event); else runs.set(of, [event]);
      }
    });
    const ids = new Array<string>(records.length).fill("");
    let count = 0, before = 0;
    const left = columns.whole ? new Uint8Array(records.length) : null, lists = [...runs];
    yield* inChunks(lists.length, (from, to) => {
      for (const [of, all] of lists.slice(from, to)) {
        let list = all;
        // A row without a time stays behind the one written before it.
        list.forEach((event, i) => { if (!Number.isFinite(event.at)) { event.at = i ? list[i - 1].at : -Infinity; } });
        list.sort((a, b) => a.at === b.at ? a.row - b.row : a.at - b.at);
        if (left) {
          const first = list.findIndex(({ starts }) => starts), led = first < 0 ? list : list.slice(0, first);
          for (const { row } of led) left[row] = 1;
          before += led.length;
          list = list.slice(led.length);
          if (!list.length) continue;
        }
        const rounds = placed(list.map(({ starts }) => starts)), begins: number[] = [];
        rounds.forEach((round, i) => { if (begins.length === round) begins.push(list[i].at + list[i].zone); });
        const called = roundNames(of, begins);
        count += called.length;
        list.forEach(({ row }, i) => { ids[row] = called[rounds[i]]; });
      }
    });
    yield* inChunks(records.length, (from, to) => {
      for (let row = from; row < to; row++) {
        if (columns.made) { const cells = csvHeaderNames(records[row], delimiter); if (ids[row]) cells[id] = ids[row]; out[row] = cells.map((cell) => csvCell(cell, delimiter)).join(delimiter); }
        // A row cut short keeps the new column in its place.
        else out[row] = records[row] + delimiter.repeat(Math.max(1, names.length - widths[row] + 1)) + csvCell(ids[row], delimiter);
      }
    });
    return { rows: left ? out.filter((_, row) => !left[row]) : out, whole: columns.made ? runs.size : lists.length, cases: count, before };
  })());
  const parts: string[] = [`${header}${columns.made ? "" : `${delimiter}${csvCell(column, delimiter)}`}\n`];
  for (let start = 0; start < rows.length; start += 20_000) parts.push(`${rows.slice(start, start + 20_000).join("\n")}\n`);
  const written = new File(parts, file.name, { type: file.type || "text/csv", lastModified: file.lastModified });
  keepStepsTogether(written, { apart, text: roundsText(step, whole, cases, before), back: columns.made ? "Split at the pauses again" : "Keep the cases of the file", ...(roles ? { roles } : {}) });
  return { file: written, column };
}

/** The column that says whose rounds they are, where the log names nobody who did the steps. */
export const roundsBy = (columns: Pick<RoundColumns, "id" | "made">): string | undefined => { const of = columns.made ? columns.made.of : columns.id; return of !== null && doesSteps(of) ? of : undefined; };

const NAME = element("concept:name"), TIME = element("time:timestamp");
/** The XES log with a trace for each round, its attributes on every one of them; `only`: without what comes before the first. */
export async function xesWithRounds(file: File, step: string, apart: File, only = false): Promise<File> {
  const { log, told } = await tracesRewritten(file, roundsJob, { step, only }), sum = (of: "whole" | "cases" | "before") => told.reduce((all, part) => all + part[of], 0);
  keepStepsTogether(log, { apart, text: roundsText(step, sum("whole"), sum("cases"), sum("before")), back: "Keep the cases of the file" });
  return log;
}
const roundsJob = traceJob("rounds", ({ step, only }: { step: string; only: boolean }) => () => {
  let whole = 0, cases = 0, before = 0;
  return { told: () => ({ whole, cases, before }), rewrite: (trace, place) => {
    const found = [...trace.matchAll(EVENT)];
    whole++;
    if (!found.length) { if (only) return ""; cases++; return trace; }
    let events = found.map((match, place) => { const said = valueOf(match[0], TIME); return { text: match[0], place, at: parseInstant(said) ?? NaN, zone: (timestampOffset(said) ?? 0) * MINUTE, starts: valueOf(match[0], NAME).trim() === step }; });
    events.forEach((event, i) => { if (!Number.isFinite(event.at)) event.at = i ? events[i - 1].at : -Infinity; });
    events.sort((a, b) => a.at === b.at ? a.place - b.place : a.at - b.at);
    if (only) {
      const first = events.findIndex(({ starts }) => starts), led = first < 0 ? events.length : first;
      before += led;
      events = events.slice(led);
      if (!events.length) return "";
    }
    const rounds = placed(events.map(({ starts }) => starts)), parts: string[][] = [], begins: number[] = [];
    rounds.forEach((round, i) => { if (parts.length === round) { parts.push([]); begins.push(events[i].at + events[i].zone); } parts[round].push(events[i].text); });
    const head = trace.slice(0, found[0].index), last = found[found.length - 1], tail = trace.slice(last.index + last[0].length), of = NAME.test(head) ? valueOf(head, NAME) : `trace ${place()}`;
    cases += parts.length;
    return roundNames(of, begins).map((name, i) => (NAME.test(head) ? withValue(head, NAME, name) : `${head}<string key="concept:name" value="${xmlEscape(name)}"/>`) + parts[i].join("\n") + tail).join("\n");
  } };
});
