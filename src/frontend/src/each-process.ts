// Round SP: what stands out in each process of a log that holds several.
//
// A hospital's log of emergencies, planned surgery and a day clinic said nothing of its worst cause while all of them were shown: of those who
// had surgery and no physiotherapy one in five is back within a month. Held against all stays that is a few in a hundred, and who has no
// physiotherapy is mostly who was never in a bed. It was told once surgery was picked, which who does not know of it has no reason to do.
// Each process is looked at by itself now, after the whole log, as it is when it is picked.
// Round SQ: by the helper threads of the log, where it has any (finding-help.ts): the page did it alone, ten to twenty seconds for each of them on a
// million events, one after the other.
import { shownEndMarks } from "./end-marks";
import { askOfProcesses, shareWithHelpers, type ProcessSettings } from "./finding-help";
import { casesOfLogSlices, flatSpan, type FlatCases } from "./flat-cases";
import { eventsIn } from "./lean-cases";
import { processSlices, type Processes } from "./process-switch";
import { inShort, inShortParts, REPORT_SECTIONS, type ReportBlock, type ReportSection, type SummaryItem } from "./report";
import { reportFindingSlices, type ReportRequest } from "./report-findings";
import { inChunks, sharedSlices, type Slices } from "./slices";
import { tablePathSlices } from "./usual-lines";
import type { DurationStats, MineraExport, Trace } from "./types";

/** What stands out in one process, and how many cases it has. */
export interface OneProcess { value: string; cases: number; lines: readonly SummaryItem[] }
export interface EachProcess extends Pick<Processes, "label" | "key"> { each: readonly OneProcess[] }

/** Lines told of a process, and processes looked at. */
const LINES = 3, MOST = 6;
const PROCESSES_TITLE = REPORT_SECTIONS.find(({ id }) => id === "processes")!.title;

const plain = ({ text }: Pick<SummaryItem, "text">): string => text.map((run) => typeof run === "string" ? run : run.b).join("");
/** What a line is about: the steps and values it names, whose cases those are ("Cost of 500 or more"), or how it begins where it names nothing. */
function about(line: string, value: string): { names: string[]; whose: string | null } {
  // The step something is left out before only says when.
  const names = [...new Set([...line.replace(/(is left out) before “[^”]*”/, "$1").matchAll(/“([^”]*)”/g)].map(([, name]) => name))].filter((name) => name !== value), whose = /(?:^Cases|\bcases) with (.+?),? (?:typically|take|wait|go|end|come|do|spend)\b/.exec(line)?.[1] ?? null;
  return { names: names.length || whose ? names : [line.split(" ", 3).join(" ")], whose: whose?.includes(value) ? null : whose };
}
/** Whether a line says how long something takes, and not where cases go. */
const ofTime = (line: string): boolean => /\btypically\b/.test(line);

/**
 * The lines of one process that none of the whole log's (`told`) says already: of the same steps and values, or of the same cases' time. That
 * the letters of one doctor are late is told of all cases, and need not stand with each of three processes again.
 */
export function ownLines(lines: readonly SummaryItem[], told: readonly SummaryItem[], value: string): SummaryItem[] {
  // The usual path names nearly every step there is.
  const before = told.filter(({ at }) => at?.kind !== "path").map(plain);
  return lines.filter((item) => {
    // That some cases do a step twice is how this process goes.
    if (item.at?.view === "dfg" && !item.at.kind) return false;
    const line = plain(item), { names, whose } = about(line, value);
    return !before.some((other) => names.length > 0 && names.every((name) => other.includes(name)) || ofTime(line) && ofTime(other) && (whose !== null && other.includes(whose) || names.length > 1 && other.includes(names[0]) && names.filter((name) => other.includes(name)).length > names.length / 2));
  });
}

/** The cases of one process, as a log of them alone. */
export function* processLogSlices(data: MineraExport, traces: readonly Trace[]): Slices<MineraExport> {
  const names = data.activities.map(({ name }) => name), table = yield* casesOfLogSlices(traces, names), { offsets, steps, ends, people } = table, width = names.length, size = traces.length;
  const activities = names.map((name) => ({ name, count: 0, start_count: 0, end_count: 0, rework_cases: 0 })), waits = new Map<number, number[]>(), lasted: number[] = [], who = new Int32Array(people?.names.length ?? 0), last = new Int32Array(width).fill(-1), again = new Int32Array(width).fill(-1);
  let events = 0;
  yield* inChunks(size, (from, to) => { for (let index = from; index < to; index++) {
    const first = offsets[index], end = offsets[index + 1];
    events += eventsIn(traces[index]);
    if (first === end) continue;
    activities[steps[first]].start_count++; activities[steps[end - 1]].end_count++;
    lasted.push((ends[end - 1] - ends[first]) / 1000);
    for (let at = first; at < end; at++) {
      const step = steps[at];
      activities[step].count++;
      if (people && people.of[at] >= 0) who[people.of[at]]++;
      if (last[step] === index && again[step] !== index) { again[step] = index; activities[step].rework_cases++; }
      last[step] = index;
      if (at === first) continue;
      const pair = steps[at - 1] * width + step, wait = Math.max(0, (ends[at] - ends[at - 1]) / 1000), all = waits.get(pair);
      if (Number.isNaN(wait)) continue;
      if (all) all.push(wait); else waits.set(pair, [wait]);
    }
  } });
  const variants = yield* tablePathSlices(table), pairs = [...waits], timed: DurationStats[] = [];
  for (const [, all] of pairs) { timed.push(statsOf(all)); yield; }
  const ends_ = pairs.map(([pair]) => ({ source: Math.floor(pair / width), target: pair % width }));
  return {
    dataset: data.dataset, trace_count: size, event_count: events, activities, variants,
    edges: ends_.map((pair, place) => ({ ...pair, count: timed[place].count })),
    performance: { timed_traces: size, case_duration: statsOf(lasted.filter((time) => !Number.isNaN(time))), edges: ends_.map((pair, place) => ({ ...pair, stats: timed[place] })) },
    resources: { resources: [...people?.spelled ?? people?.names ?? []].flatMap((name, place) => who[place] ? [{ name, event_count: who[place] }] : []).sort((a, b) => b.event_count - a.event_count), handovers: [] },
  } as unknown as MineraExport;
}
function statsOf(values: number[]): DurationStats {
  const sorted = Float64Array.from(values).sort(), { length: count } = sorted, mid = count >> 1, total = sorted.reduce((sum, value) => sum + value, 0);
  return { count, total, mean: count ? total / count : 0, median: !count ? 0 : count % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2, min: sorted[0] ?? 0, max: sorted[count - 1] ?? 0 };
}

const eachOf = sharedSlices<EachProcess | null>();
/** How far the work on a log's cases is: a view opened while another one's is under way hears of it too. */
const soFar = new WeakMap<readonly Trace[], EachProcess>();
/** What stands out in each process among the cases shown, one process after the other; null where they are of one. `tell`: which column it is, then after each. Found once. */
export function* eachProcessSlices(request: ReportRequest, tell?: (found: EachProcess) => void): Slices<EachProcess | null> {
  const { data, traces, working, logSpan, targets, rules, systemMarks } = request;
  const work = eachOf(traces, [data.activities, working.on && working, logSpan?.[0], logSpan?.[1], targets, rules, systemMarks, shownEndMarks()], () => lookAtEach(request));
  for (let told: EachProcess | undefined; ;) {
    const step = work.next(), now = soFar.get(traces);
    if (now && now !== told) tell?.(told = now);
    if (step.done) return step.value;
    yield step.value;
  }
}
/** The log's processes that are looked at, and the column that tells them apart; null for a log of one. */
function* processesLooked({ data, traces }: Pick<ReportRequest, "data" | "traces">) {
  const table: FlatCases = yield* casesOfLogSlices(traces, data.activities.map(({ name }) => name)), processes = yield* processSlices(table);
  // The column by its key among the filters: "case:Kind", or "Kind" of an event.
  const column = processes && table.columns?.get(processes.key.startsWith("case:") ? processes.key : `event:${processes.key}`);
  return processes && column ? { table, column, label: processes.label, key: processes.key, of: processes.of.slice(0, MOST) } : null;
}
/** The cases of one of them, by its place among them. */
function casesOfOne(traces: readonly Trace[], { column, of }: NonNullable<Finished<typeof processesLooked>>, at: number): readonly Trace[] {
  const place = column.values.indexOf(of[at].value);
  return traces.filter((_, index) => column.of[index] === place);
}
/** Round TC: the same for a helper thread that finds a part of what stands out there. */
export function* processCasesSlices(traces: readonly Trace[], names: readonly string[], at: number): Slices<readonly Trace[]> { return casesOfOne(traces, (yield* processesLooked(namedLog(traces, names)))!, at); }
const namedLog = (traces: readonly Trace[], names: readonly string[], dataset = "") => ({ traces, data: { dataset, activities: names.map((name) => ({ name })) } as unknown as MineraExport });

/** What stands out in one of them, by its place among them; `share` lets other threads help with it. */
function* lookAtOne(request: ReportRequest, looked: NonNullable<Finished<typeof processesLooked>>, at: number, share: (its: readonly Trace[], at: number) => void): Slices<OneProcess> {
  const { data, traces } = request, { table, of } = looked, { value, cases } = of[at], its = casesOfOne(traces, looked, at);
  share(its, at);
  yield;
  const findings = yield* reportFindingSlices({
    ...request, data: yield* processLogSlices(data, its), traces: its, logSpan: request.logSpan ?? flatSpan(table), allCases: request.allCases ?? traces.length, whole: request.whole ?? table, allAmounts: request.allAmounts ?? table.amounts, filters: [], map: null, mapNote: null,
  });
  // The cases behind a line are not asked for here, and hold on to all that was made of the process.
  return { value, cases, lines: inShortParts(inShort(findings).shown).apart.map(({ at, text }) => ({ at, text })) };
}
type Finished<F extends (...args: never[]) => Slices<unknown>> = ReturnType<F> extends Slices<infer T> ? T : never;

/** Asks the helper threads of a log for its processes, if it has both; null where the page looks at them itself: a filtered log is held against the cases left out, which only the page has. */
const askedOf = ({ data, traces, logSpan, whole, working, targets, rules, systemMarks, stoppedFiltered, allCases }: ReportRequest, count: number) => {
  const report: ProcessSettings = { dataset: data.dataset, working, targets, rules, systemMarks, stoppedFiltered, allCases };
  return whole ? null : askOfProcesses<OneProcess>({ traces, activities: data.activities.map(({ name }) => name), logSpan }, report, count);
};
/** Lets the helper threads begin with the processes once they have nothing else to do. */
export function* askForProcessesSlices(request: ReportRequest): Slices<void> {
  const found = yield* processesLooked(request);
  if (found) askedOf(request, found.of.length);
}
/** What a helper thread does of it. */
export function* oneProcessSlices({ dataset, ...asked }: ProcessSettings, traces: readonly Trace[], names: readonly string[], logSpan: readonly [number, number] | null, at: number, share: (its: readonly Trace[], at: number) => void): Slices<OneProcess> {
  const request = { ...asked, ...namedLog(traces, names, dataset), logSpan, map: null, mapNote: null };
  return yield* lookAtOne(request, (yield* processesLooked(request))!, at, share);
}

function* lookAtEach(request: ReportRequest): Slices<EachProcess | null> {
  const { traces } = request, found = yield* processesLooked(request);
  if (!found) return null;
  const { label, key, of } = found, each: OneProcess[] = [], asked = askedOf(request, of.length);
  soFar.set(traces, { label, key, each: [] });
  for (const at of of.keys()) {
    each.push((asked && (yield* asked[at]())) ?? (yield* lookAtOne(request, found, at, (its) => shareWithHelpers(traces, its, at))));
    soFar.set(traces, { label, key, each: [...each] });
  }
  return { label, key, each };
}

/** Round SP: the same for the report, below its “In short”; `told`: every line there. */
export function processesSection(found: EachProcess, told: readonly SummaryItem[]): ReportSection | null {
  const shown = besidesAll(found, told);
  return shown.length ? { id: "processes", title: PROCESSES_TITLE, blocks: [
    { kind: "text", text: [`What is so in one of the ${found.each.length} processes by ${found.label}, and does not show with all of them together. Cases are held against the others of the same process.`] },
    ...shown.flatMap(({ value, cases, lines }): ReportBlock[] => [{ kind: "subheading", text: `${value}: ${cases.toLocaleString("en-US")} ${cases === 1 ? "case" : "cases"}` }, { kind: "list", items: lines.map(({ text }) => text) }]),
  ] } : null;
}

/** Of each process the first lines that are not told of all of them together (`told`); without those that have none. */
export const besidesAll = ({ each }: EachProcess, told: readonly SummaryItem[]): OneProcess[] =>
  each.map((one) => ({ ...one, lines: ownLines(one.lines, told, one.value).slice(0, LINES) })).filter(({ lines }) => lines.length);
