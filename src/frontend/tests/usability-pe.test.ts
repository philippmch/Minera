// Round PE: a filter set on a big log: its cases are held against all others soon, once, and without holding the page; helper threads outlast an Undo.
import { afterEach, describe, expect, it, vi } from "vitest";
import { calendarSeconds } from "../src/calendar-seconds";
import { FILTER_NAMES, filterSides } from "../src/case-groups";
import { laterCaseSlices, runningCaseSlices } from "../src/case-target";
import { compareSlices } from "../src/compare";
import { askAhead, helpersAgain, helpersFor, useFindingHelpers, type FindingJob, type HelpAnswered, type HelpAsked } from "../src/finding-help";
import { findingAnswers } from "../src/finding-jobs";
import { casesOfLogSlices, smallBeside, type FlatCases } from "../src/flat-cases";
import { logClock } from "../src/log-clock";
import { besideTheRest, inShort, inShortSoFar, type SummaryItem } from "../src/report";
import { reportFindingSlices, type ReportRequest } from "../src/report-findings";
import { SLICED_EVENTS, wholly } from "../src/slices";
import type { HelperThread } from "../src/table-work";
import type { MineraExport, Trace } from "../src/types";

const NAMES = ["Receive", "Check", "Ship", "Return"], START = Date.UTC(2025, 2, 3, 8), HOUR = 3_600_000;
/** Orders of one carrier wait far longer to be shipped, those of one shop are returned more often; the last ones are still on their way. */
const orders = (count = 900): Trace[] => Array.from({ length: count }, (_, i) => {
  const slow = i % 4 === 0, back = i % 5 === 0 ? i % 3 > 0 : i % 19 === 0, open = i > count - 8, steps = [0, 1, ...(open ? [] : [2]), ...(back && !open ? [3] : [])], hours = [0, 2 + i % 5, (slow ? 60 : 9) + i % 7, 40 + i % 11];
  let at = START + i * 7 * HOUR;
  return { case_id: `O-${i}`, attributes: { carrier: slow ? "Snail" : ["Kite", "Swift", "Arrow"][i % 3], shop: i % 5 === 0 ? "North" : ["South", "East"][i % 2] }, events: steps.map((activity) => ({ activity, timestamp: new Date(at += hours[activity] * HOUR).toISOString(), resource: ["ana", "ben", "cem"][(i + activity) % 3] })) };
}) as unknown as Trace[];
const pause = (ms: number) => new Promise<void>((resolve) => { setTimeout(resolve, ms); });

describe("the log as opened, held for its filtered views (round PE)", () => {
  it("has the cases' states found for it as it opened", () => {
    const table = wholly(casesOfLogSlices(orders(), NAMES)), kept: FlatCases = { ...table, begun: new Uint8Array(table.ids.length) };
    expect(wholly(runningCaseSlices(kept))).toBe(wholly(runningCaseSlices(table)));
    expect(wholly(laterCaseSlices(kept))).toBe(wholly(laterCaseSlices(table)));
  });

  it("is told from a table of the same cases read another way", () => {
    const table = wholly(casesOfLogSlices(orders(), NAMES)), running = wholly(runningCaseSlices(table));
    expect(running.some((state) => state > 0)).toBe(true);
    const later: FlatCases = { ...table, ends: table.ends.map((end) => end + HOUR) }, renamed: FlatCases = { ...table, names: ["Receive", "Check", "Closed", "Return"] };
    expect(wholly(runningCaseSlices(later))).not.toBe(running);
    expect(wholly(runningCaseSlices(renamed))).not.toBe(running);
  });

  it("is small only where all of it is, however few cases a filter keeps", () => {
    const table = wholly(casesOfLogSlices(orders(), NAMES));
    expect(smallBeside(null)).toBe(true);
    expect(smallBeside(table)).toBe(true);
    expect(smallBeside({ ...table, steps: new Int32Array(SLICED_EVENTS) })).toBe(false);
  });
});

describe("the first lines of a filtered log (round PE)", () => {
  const requestOf = (traces: Trace[]): ReportRequest => {
    const paths = new Map<string, number>(), counts = NAMES.map(() => 0);
    for (const { events } of traces) { const path = events.map(({ activity }) => activity).join(); paths.set(path, (paths.get(path) ?? 0) + 1); for (const { activity } of events) counts[activity]++; }
    const data = {
      dataset: "orders.csv", trace_count: traces.length, event_count: counts.reduce((sum, count) => sum + count, 0), activities: NAMES.map((name, at) => ({ name, count: counts[at], start_count: at ? 0 : traces.length, end_count: 0 })), edges: [],
      variants: [...paths].map(([path, count]) => ({ activities: path.split(",").map(Number), count })), resources: { resources: ["ana", "ben", "cem"].map((name) => ({ name, event_count: 1 })) }, traces,
    } as unknown as MineraExport;
    return { data, traces, working: { on: false, text: "" }, map: null, mapNote: null, filters: ["carrier is Snail"], allCases: 900 };
  };
  const written = ({ text }: SummaryItem) => text.map((run) => typeof run === "string" ? run : run.b).join("");
  const filling = () => {
    const every = orders(), whole = wholly(casesOfLogSlices(every, NAMES)), shown = every.filter((_, i) => i % 4 === 0), request = { ...requestOf(shown), whole };
    const compared = wholly(compareSlices(whole, filterSides(whole, shown)!, calendarSeconds, [], null, null, [], wholly(runningCaseSlices(whole))))!, comparison = { compared, names: FILTER_NAMES, given: null, byDuration: false };
    const stages: SummaryItem[][] = [], findings = wholly(reportFindingSlices(request, undefined, (now) => {
      const beside = { ...now, comparison };
      stages.push(inShortSoFar(beside, stages.at(-1) ?? besideTheRest(beside)));
    }));
    return { first: besideTheRest({ ...findings, comparison }).map(written), stages: stages.map((items) => items.map(written)), end: inShort({ ...findings, comparison }).shown.map(written) };
  };

  it("say what sets its cases apart, and stay there while the rest is found", () => {
    const { first, stages, end } = filling();
    expect(first.length).toBeGreaterThan(0);
    expect(first[0]).toContain("the cases the filters leave out");
    expect(end.slice(0, first.length)).toEqual(first);
    for (const [at, lines] of stages.entries()) {
      expect(lines.slice(0, first.length)).toEqual(first);
      expect(new Set(lines).size).toBe(lines.length);
      if (at) stages[at - 1].forEach((line, place) => expect(lines[place].startsWith(line)).toBe(true));
    }
    // Nobody read a line that is gone at the end.
    for (const line of stages.at(-1)!) expect(end).toContain(line);
    expect(stages.at(-1)!.length).toBeGreaterThan(first.length);
  });
});

describe("helper threads whose cases the backend no longer has (round PE)", () => {
  afterEach(() => { useFindingHelpers(null, { cores: 1 }); vi.restoreAllMocks(); });
  it("are asked again once these cases are shown again, and not before", async () => {
    const asked: FindingJob[] = [], logs: string[] = [], warned = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    let there = "first";
    useFindingHelpers(() => {
      const thread: HelperThread = { onmessage: null, onerror: null, onmessageerror: null, terminate() {}, postMessage(message) {
        const copy = structuredClone(message) as HelpAsked;
        if ("log" in copy) logs.push(copy.log.source_id);
        if ("job" in copy) asked.push(copy.job);
        answers(copy);
      } };
      const answers = findingAnswers((answer: HelpAnswered) => { const data = structuredClone(answer); setTimeout(() => thread.onmessage?.({ data } as MessageEvent)); }, (log) => log.source_id === there ? Promise.resolve(orders()) : Promise.reject(new Error("another log is open")));
      return thread;
    }, { cores: 4, fewestEvents: 1 });
    const traces = orders(), wanted = { traces, activities: NAMES, measure: calendarSeconds }, signal = new AbortController().signal;
    there = "none";
    helpersFor(traces, { source_id: "first", run_id: "r", trace_count: traces.length, event_count: 2_600, names: NAMES }, logClock(traces), signal);
    await pause(30);
    const started = logs.length;
    expect(started).toBeGreaterThan(0);
    expect(askAhead(wanted)).toBe(false);
    expect(logs).toHaveLength(started);
    there = "second";
    helpersAgain(traces, { source_id: "second", run_id: "r" }, signal);
    asked.length = 0;
    expect(askAhead(wanted)).toBe(true);
    await pause(30);
    expect(logs.slice(started)).toContain("second");
    expect(asked.length).toBeGreaterThan(0);
    expect(warned).not.toHaveBeenCalled();
  });
});
