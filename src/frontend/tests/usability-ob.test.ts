// Round OB: a step marked as an end, other working hours or a target set on a big log answer sooner: what does not go by them
// is not found out again.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { attributeBreakdowns } from "../src/attribute-breakdown";
import { calendarSeconds } from "../src/calendar-seconds";
import { caseTargets } from "../src/case-target";
import { resetEndMarks, setEndMarks, showEndMarksOf } from "../src/end-marks";
import { askAhead, helpersDone, helpersFor, useFindingHelpers, WHATEVER, type FindingJob, type FindingSettings, type HelpAnswered, type HelpAsked } from "../src/finding-help";
import { findingAnswers } from "../src/finding-jobs";
import { UTC_CLOCK } from "../src/log-clock";
import { logChangeSlices, type LogChanges } from "../src/log-changes";
import { logCasesSlices, periodOverviewSlices, targetsOfLogSlices } from "../src/over-time";
import { inSlices, wholly } from "../src/slices";
import type { HelperThread } from "../src/table-work";
import type { Trace } from "../src/types";

const NAMES = ["Asked", "Checked", "Papers", "Decided", "Paid"], HOUR = 3_600_000;
/** Loans of three channels: from the middle on more of them are a broker's, who hand papers in later. Some stop after the check. */
const loans = (count = 900): Trace[] => {
  let seed = 4_711;
  const next = () => (seed = (seed * 48_271) % 2_147_483_647) / 2_147_483_647;
  return Array.from({ length: count }, (_, index) => {
    const late = index > count * 0.6, broker = next() < (late ? 0.6 : 0.2), steps = [0, 1, ...(next() < (broker ? 0.9 : 0.1) ? [2] : []), ...(next() < 0.15 ? [] : [3, 4])];
    let time = Date.UTC(2025, 0, 6, 8) + index * 9 * HOUR;
    return { case_id: `L${index}`, attributes: { Channel: broker ? "Broker" : next() < 0.5 ? "Branch" : "Online" }, events: steps.map((activity, at) => {
      if (at) time += (activity === 2 ? 140 : 20) * HOUR * (0.5 + next());
      return { activity, timestamp: new Date(time).toISOString(), resource: `Person ${Math.floor(next() * 5)}`, attributes: { Site: `Site ${Math.floor(next() * 3)}` } };
    }) };
  }) as unknown as Trace[];
};
const PLAIN: FindingSettings = { names: NAMES, logSpan: null, hours: null, clock: UTC_CLOCK, endMarks: [], picks: [] };
const HOURS = { on: true, text: "Mon-Fri 08:00-17:00" } as NonNullable<FindingSettings["hours"]>;

interface Made { asked: { job: FindingJob; settings: number }[]; over: boolean; }
let threads: Made[] = [];
const helper = (cases: () => Trace[]) => () => {
  const own: Made = { asked: [], over: false };
  threads.push(own);
  const thread: HelperThread = { onmessage: null, onerror: null, onmessageerror: null, terminate() { own.over = true; }, postMessage(message) { const copy = structuredClone(message) as HelpAsked; if ("ask" in copy) own.asked.push(copy); answers(copy); } };
  const answers = findingAnswers((answer: HelpAnswered) => { const copy = structuredClone(answer); setTimeout(() => { if (!own.over) thread.onmessage?.({ data: copy } as MessageEvent); }); }, async () => cases());
  return thread;
};
const timesAsked = () => { const count: Partial<Record<FindingJob, number>> = {}; for (const { job } of threads.flatMap(({ asked }) => asked)) count[job] = (count[job] ?? 0) + 1; return count; };
const opened = (traces: Trace[], events: number) => {
  useFindingHelpers(helper(() => loans()), { cores: 4, fewestEvents: 1 });
  helpersFor(traces, { source_id: "1", run_id: "r", trace_count: traces.length, event_count: events, names: NAMES }, UTC_CLOCK, new AbortController().signal);
};

beforeEach(() => { showEndMarksOf("loans.csv"); });
afterEach(() => { useFindingHelpers(null, { cores: 1 }); resetEndMarks(); threads = []; vi.useRealTimers(); });

describe("what helper threads found, with a step marked as an end or other working hours", () => {
  /** What a thread answers with these settings, as a text. */
  const answersWith = async (are: FindingSettings, jobs: readonly FindingJob[]) => {
    const said: HelpAnswered[] = [], tell = findingAnswers((answer: HelpAnswered) => { said.push(answer); }, async () => loans());
    tell({ log: { source_id: "1", run_id: "r", trace_count: 900, event_count: 3_000, names: NAMES } });
    tell({ settings: 0, are });
    jobs.forEach((job, ask) => { tell({ ask, job, settings: 0 }); });
    await vi.waitFor(() => { expect(said).toHaveLength(jobs.length); }, 20_000);
    return new Map(said.map(({ ask, answer }) => [jobs[ask], structuredClone(answer?.value)]));
  };

  it("is used again only where it comes out the same", async () => {
    const jobs = Object.keys(WHATEVER) as FindingJob[], plain = await answersWith(PLAIN, [...jobs, "hands"]);
    const marked = await answersWith({ ...PLAIN, endMarks: ["Checked"] }, [...jobs, "hands"]), timed = await answersWith({ ...PLAIN, hours: HOURS }, [...jobs, "hands"]);
    for (const job of jobs) {
      expect(plain.get(job), job).toBeDefined();
      if (WHATEVER[job]!.includes("endMarks")) expect(marked.get(job), job).toEqual(plain.get(job));
      if (WHATEVER[job]!.includes("hours")) expect(timed.get(job), job).toEqual(plain.get(job));
    }
    // The marks and the hours do matter to others.
    for (const other of [marked, timed]) expect(other.get("hands")).not.toEqual(plain.get("hands"));
  }, 30_000);

  it("is asked for once more only where it can be another", async () => {
    const traces = loans(), wanted = { traces, activities: NAMES };
    opened(traces, 500_000);
    // The threads here share the page's marks.
    showEndMarksOf("loans.csv");
    await helpersDone();
    // They stay, and nobody has to wait for them.
    expect([threads.some(({ over }) => over), helpersDone()]).toEqual([false, null]);
    expect(askAhead(wanted)).toBe(true);
    await helpersDone();
    const before = timesAsked();
    // Round OV: the columns of a log of this many events in two halves.
    expect([before.cases, before.columns1, before.columns2, before.waits, before.changes, before.steps]).toEqual([1, 1, 1, 1, 1, 1]);
    setEndMarks("loans.csv", ["Checked"]);
    expect(askAhead(wanted)).toBe(true);
    await helpersDone();
    const after = timesAsked();
    for (const job of Object.keys(WHATEVER) as FindingJob[]) expect(after[job], job).toBe(before[job]);
    expect([after.changes, after.steps, after.week]).toEqual([2, 2, 2]);
    // Taken back: all of it is known.
    setEndMarks("loans.csv", []);
    askAhead(wanted);
    await helpersDone();
    expect(timesAsked()).toEqual(after);
  }, 30_000);

  it("finds the threads still there a minute later, but for a very big log", async () => {
    vi.useFakeTimers();
    for (const [events, stay] of [[500_000, true], [3_000_000, false]] as const) {
      threads = [];
      opened(loans(), events);
      await vi.advanceTimersByTimeAsync(2_000);
      await vi.advanceTimersByTimeAsync(20_000);
      expect(threads.map(({ over }) => over)).toEqual([!stay, !stay]);
      await vi.advanceTimersByTimeAsync(60_000);
      expect(threads.every(({ over }) => over)).toBe(true);
    }
  });
});

describe("what changed in a log with a target set", () => {
  const traces = loans(), cases = wholly(logCasesSlices(traces, NAMES)), breakdowns = attributeBreakdowns(traces), periods = wholly(periodOverviewSlices(cases, UTC_CLOCK, calendarSeconds));
  const resultsOf = (...days: string[]) => wholly(targetsOfLogSlices(cases, caseTargets(days.map((amount) => ({ amount, unit: "days" as const })), null), calendarSeconds));
  const changes = (results: ReturnType<typeof resultsOf>, wanted?: { traces: Trace[]; activities: string[] }) => logChangeSlices(traces, cases, breakdowns, UTC_CLOCK, calendarSeconds, results, [], null, periods, null, wanted);

  it("is what is known of the log, and the targets beside it", () => {
    const without = wholly(changes([])), results = resultsOf("8"), { targets, ...rest } = wholly(changes(results)), { targets: none, ...known } = without;
    expect(none).toEqual([]);
    expect(targets.length).toBeGreaterThan(0);
    expect(targets.every(({ deed }) => deed.kind === "target" && deed.target === results[0].target)).toBe(true);
    // Missed more often since more of them are a broker's: one of what a change may come from, found without the target.
    expect(without.causes!.map(({ deed }) => deed)).toContain(targets[0].origins![0].deed);
    for (const [key, value] of Object.entries(known)) expect(rest[key as keyof typeof rest], key).toBe(value);
    // Another target later, and none again.
    expect(wholly(changes(resultsOf("4"))).steps).toBe(without.steps);
    expect(wholly(changes([]))).toBe(without);
  });

  it("is still found by a helper thread", async () => {
    const own = wholly(changes(resultsOf("8")));
    const other = loans(), again = wholly(logCasesSlices(other, NAMES));
    opened(other, 3_000_000);
    const results = wholly(targetsOfLogSlices(again, caseTargets([{ amount: "8", unit: "days" }], null), calendarSeconds));
    const found: LogChanges = await inSlices(logChangeSlices(other, again, attributeBreakdowns(other), UTC_CLOCK, calendarSeconds, results, [], null, wholly(periodOverviewSlices(again, UTC_CLOCK, calendarSeconds)), null, { traces: other, activities: NAMES }), undefined, 0);
    expect(timesAsked().changes).toBe(1);
    const told = ({ targets }: LogChanges) => targets.map(({ deed, group, at, held, origins }) => ({ kind: deed.kind, group: group?.id, at, held, origins: origins?.map(({ deed, more, part }) => ({ kind: deed.kind, more, part })) }));
    expect(told(found)).toEqual(told(own));
    expect(told(found)[0].origins).toBeDefined();
  }, 30_000);
});
