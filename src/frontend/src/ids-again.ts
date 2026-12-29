// Round LM-C180: case numbers that are used again later.
//
// A bag's tag, a number plate, a bed or an invoice number that starts over with each year stands for one case after the
// other. Three of 2,400 bags read as one journey of 83 days: "On the carousel" was where most time went by, and the
// longest wait led from there to "Checked in". The cases of such a log are over, and long after begin as a case does.
import { casePartSlices, partFrom } from "./case-parts";
import { csvCell } from "./csv-cells";
import { csvHeaderNames, csvRecords } from "./app-logic";
import { eventTimes } from "./attribute-breakdown";
import { fileRewrittenInPieces } from "./csv-date-time";
import { keepStepsTogether } from "./csv-step-marks";
import { readComings } from "./csv-visits";
import { codedEvents } from "./event-codes";
import { parseInstant } from "./log-clock";
import { inChunks, inSlices, sharedSlices, type Slices } from "./slices";
import { ascending } from "./sorted";
import type { ActivityStat, Trace } from "./types";
import { element, EVENT, rewrittenXes, valueOf, withValue } from "./xes-text";
import { traceJob, tracesRewritten } from "./xes-traces";

/** What parts one use of a number from the next: a step cases end with, this long (ms) without an event, and one they begin with. */
export interface NewUse { starts: ReadonlySet<string>; ends: ReadonlySet<string>; gap: number; }
export interface IdsAgain { rule: NewUse; /** Cases whose number was used again, and how many there are with each use for itself. */ cases: number; made: number; example: { id: string; ended: string; at: number; begins: string; wait: number }; }

/** Share of the cases that begin (end) with a step for it to begin (end) one; and of a step's own cases that end with it. */
const BEGIN = 0.2, END = 0.05, OWN_END = 0.6;
/** How many times as long as nearly all cases (this share) take nothing must happen; and an hour at least. */
const TIMES = 2, NEARLY_ALL = 0.95, LEAST = 3_600_000;
/** With as many uses for each number as this, it is someone who comes back, or a machine (log-pauses.ts, log-rounds.ts). */
const COMES_BACK = 3;

const againOf = sharedSlices<IdsAgain | null>();
export const idsAgainSlices = (traces: readonly Trace[], activities: readonly ActivityStat[]): Slices<IdsAgain | null> => againOf(traces, [], () => findAgain(traces, activities));

function* findAgain(traces: readonly Trace[], activities: readonly ActivityStat[]): Slices<IdsAgain | null> {
  // Round LM-C221: numbers that each of several files gave out are told of there (case-parts.ts).
  const parts = yield* casePartSlices(traces);
  if (parts && partFrom(parts.column)) return null;
  const cases = traces.length;
  const starts = activities.map(({ start_count }) => start_count >= BEGIN * cases), ends = activities.map(({ end_count, count }, step) => !starts[step] && end_count > 0 && (end_count >= END * cases || end_count >= OWN_END * count));
  if (!starts.includes(true) || !ends.includes(true)) return null;
  const known = codedEvents(traces, []), spans: number[] = [], returns: { index: number; at: number; wait: number }[] = [];
  yield* inChunks(cases, (from, to) => { for (let index = from; index < to; index++) {
    const times = eventTimes(traces[index]), events = known ? null : traces[index].events, step = (at: number): number => known ? known.steps[known.starts[index] + at] : events![at].activity;
    if (!times.length) continue;
    let begun = 0;
    for (let at = 1; at < times.length; at++) {
      if (!starts[step(at)] || !ends[step(at - 1)] || at - begun < 2 || !(times[at] >= times[at - 1])) continue;
      returns.push({ index, at, wait: times[at] - times[at - 1] });
      spans.push(times[at - 1] - times[begun]);
      begun = at;
    }
    spans.push(times[times.length - 1] - times[begun]);
  } });
  if (!returns.length) return null;
  const long = ascending(spans.filter((span) => span >= 0)), gap = Math.max(LEAST, TIMES * (long[Math.floor(NEARLY_ALL * (long.length - 1))] ?? 0)), far = returns.filter(({ wait }) => wait > gap);
  // Where cases often begin again soon after they were over, one that does so late is one more of them.
  if (!far.length || 2 * (returns.length - far.length) > far.length || far.length >= (COMES_BACK - 1) * cases) return null;
  const { index, at, wait } = far[0], trace = traces[index], named = (step: number) => activities[step].name;
  return { rule: { starts: new Set(activities.filter((_, step) => starts[step]).map(({ name }) => name)), ends: new Set(activities.filter((_, step) => ends[step]).map(({ name }) => name)), gap },
    cases: new Set(far.map((use) => use.index)).size, made: cases + far.length,
    example: { id: trace.case_id, ended: named(trace.events[at - 1].activity), at: eventTimes(trace)[at - 1], begins: named(trace.events[at].activity), wait } };
}

/** Which use of its number each event of a case is in (from 0), the events in order of time. */
export function usesOf(steps: readonly string[], times: ArrayLike<number>, { starts, ends, gap }: NewUse): number[] {
  let use = 0, begun = 0;
  return steps.map((step, at) => {
    if (at - begun >= 2 && times[at] - times[at - 1] > gap && starts.has(step.trim()) && ends.has(steps[at - 1].trim())) { use++; begun = at; }
    return use;
  });
}

/** "0220100039 (2)", or the next number no other case has. */
function laterName(of: string, use: number, taken: Set<string>): string {
  let number = use + 1;
  while (taken.has(`${of} (${number})`)) number++;
  const name = `${of} (${number})`;
  taken.add(name);
  return name;
}

const plural = (count: number) => `${count.toLocaleString("en-US")} case number${count === 1 ? "" : "s"}`;
const keptApart = (file: File, apart: File, numbers: number, cases: number) => keepStepsTogether(file, { apart, text: `${plural(numbers)} used again later ${numbers === 1 ? "is" : "are"} read as ${cases.toLocaleString("en-US")} cases, the later ones with “(2)” behind the number.`, back: "Keep the cases of the file" });

/** The table with every later use of a case's number under a name of its own; `apart` is the file to go back to. */
export async function fileWithIdsApart(file: File, delimiter: string, columns: { id: string; step: string; time: string }, rule: NewUse, apart: File): Promise<File> {
  const { groups } = await readComings(file, delimiter, { of: columns.id, time: columns.time }, columns.step, true), names = new Map<number, string>(), taken = new Set(groups.map(({ of }) => of));
  let numbers = 0, cases = 0;
  await inSlices((function* (): Slices<void> {
    yield* inChunks(groups.length, (from, to) => { for (const group of groups.slice(from, to)) {
      const uses = usesOf(group.steps, group.to, rule), last = uses[uses.length - 1];
      if (!last) continue;
      numbers++; cases += last + 1;
      const called = Array.from({ length: last }, (_, use) => laterName(group.of, use + 1, taken));
      uses.forEach((use, at) => { if (use) names.set(group.rows[at], called[use - 1]); });
    } });
  })());
  let row = 0;
  const written = await fileRewrittenInPieces(file, (text) => {
    const [header, ...rows] = csvRecords(text, false, Number.POSITIVE_INFINITY), id = csvHeaderNames(header, delimiter).indexOf(columns.id);
    return `${header}\n${rows.map((record) => {
      const name = names.get(row++);
      if (name === undefined) return `${record}\n`;
      const cells = csvHeaderNames(record, delimiter);
      cells[id] = name;
      return `${cells.map((cell) => csvCell(cell, delimiter)).join(delimiter)}\n`;
    }).join("")}`;
  });
  keptApart(written, apart, numbers, cases);
  return written;
}

const NAME = element("concept:name"), TIME = element("time:timestamp");
/** The XES log with a trace for every use of a case's number, its attributes on each of them. */
export async function xesWithIdsApart(file: File, rule: NewUse, taken: Iterable<string>, apart: File): Promise<File> {
  const plan = { rule, taken: new Set(taken) }, { log, told } = await tracesRewritten(file, idsApartJob, plan), split = told.flat();
  const said = (log: File, split: readonly SplitCase[]) => { keptApart(log, apart, split.length, split.reduce((sum, { cases }) => sum + cases, 0)); return log; };
  if (new Set(split.map(({ of }) => of)).size === split.length) return said(log, split);
  // A number that several traces have: their uses are counted on from one to the next, which takes one pass over all of them.
  const { rewrite, told: all } = idsApartPass(plan)();
  return said(await rewrittenXes(file, rewrite), all());
}
interface SplitCase { of: string; cases: number }
const idsApartPass = ({ rule, taken }: { rule: NewUse; taken: ReadonlySet<string> }) => {
  const others = new Set(taken);
  return () => { const split: SplitCase[] = []; return { told: () => split, rewrite: (trace: string) => {
    const found = [...trace.matchAll(EVENT)];
    if (found.length < 3) return trace;
    const events = found.map(([text], place) => ({ text, place, at: parseInstant(valueOf(text, TIME)) ?? NaN }));
    // An event without a time stays behind the one written before it.
    events.forEach((event, at) => { if (!Number.isFinite(event.at)) event.at = at ? events[at - 1].at : -Infinity; });
    events.sort((a, b) => a.at === b.at ? a.place - b.place : a.at - b.at);
    const uses = usesOf(events.map(({ text }) => valueOf(text, NAME)), events.map(({ at }) => at), rule), last = uses[uses.length - 1], end = found[found.length - 1];
    const head = trace.slice(0, found[0].index), tail = trace.slice(end.index + end[0].length);
    if (!last || !NAME.test(head)) return trace;
    const of = valueOf(head, NAME);
    split.push({ of, cases: last + 1 });
    return Array.from({ length: last + 1 }, (_, use) => (use ? withValue(head, NAME, laterName(of, use, others)) : head) + events.filter((_, at) => uses[at] === use).map(({ text }) => text).join("\n") + tail).join("\n");
  } }; };
};
const idsApartJob = traceJob("ids apart", idsApartPass);
