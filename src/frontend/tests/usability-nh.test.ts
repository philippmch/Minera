// Round NH: what stands out in a big log is found out by helper threads beside the page, and is the same.
import { afterEach, describe, expect, it, vi } from "vitest";
import { attributeBreakdownSlices } from "../src/attribute-breakdown";
import { amountsOfLogSlices, chosenAmount } from "../src/case-amounts";
import { snapshotSlices } from "../src/csv-snapshots";
import { askAhead, helped, helpedByCases, helpersDone, helpersFor, useFindingHelpers, type HelpAsked, type HelpedLog } from "../src/finding-help";
import { findingAnswers } from "../src/finding-jobs";
import { logClock } from "../src/log-clock";
import { burstSlices } from "../src/log-pauses";
import { reportSections } from "../src/report";
import { reportFindingSlices, type ReportRequest } from "../src/report-findings";
import { inSlices, neededNow, SlicesStopped, wholly, type Slices } from "../src/slices";
import type { HelperThread } from "../src/table-work";
import type { MineraExport, Trace } from "../src/types";
import type { WorkingNow } from "../src/working-hours";

const NAMES = ["Receive", "Approve", "Check", "Ship"], START = Date.UTC(2025, 2, 3, 8), HOUR = 3_600_000;
/** Orders through a partner wait longer to be shipped and go through a further check; those from 1,000 on are approved; from summer on all take longer. */
const orders = (count = 600): Trace[] => Array.from({ length: count }, (_, i) => {
  const partner = i % 3 === 0, amount = 200 + (i * 37) % 1600, steps = [0, ...(amount >= 1000 ? [1] : []), ...(partner && i % 4 ? [2] : []), ...(partner && i % 9 === 0 ? [] : [3])];
  return { case_id: `O-${i}`, attributes: { channel: partner ? "Partner" : "Web", amount: String(amount) }, events: steps.map((activity, at) => ({ activity, timestamp: new Date(START + (i * 7 + at * (partner ? 30 : i > 350 ? 14 : 2) + (i * 13) % 5) * HOUR).toISOString(), resource: ["ana", "ben", "cem"][(activity + i) % 3], attributes: { team: i % 2 ? "North" : "South" } })) };
}) as unknown as Trace[];
function analysis(traces: readonly Trace[]): MineraExport {
  const paths = new Map<string, number>(), counts = [0, 0, 0, 0];
  for (const { events } of traces) { const path = events.map(({ activity }) => activity).join(); paths.set(path, (paths.get(path) ?? 0) + 1); for (const { activity } of events) counts[activity]++; }
  return {
    dataset: "orders.csv", trace_count: traces.length, event_count: traces.reduce((sum, { events }) => sum + events.length, 0), activities: NAMES.map((name, at) => ({ name, count: counts[at], start_count: at ? 0 : traces.length, end_count: 0, rework_cases: 0 })),
    edges: [], variants: [...paths].map(([path, count]) => ({ activities: path.split(",").map(Number), count })), resources: { resources: ["ana", "ben", "cem"].map((name) => ({ name, event_count: 1 })) }, traces,
  } as unknown as MineraExport;
}

let threads: { asked: string[]; over: boolean }[] = [];
/** A worker as the browser's: messages are copied and answered later, by its own copy of the cases. `fails`: at its nth question it breaks, or (`mute`) says it cannot. */
const helper = ({ fails = Infinity, mute = false, unread = false } = {}) => (): HelperThread => {
  const own = { asked: [] as string[], over: false }, waiting: Promise<unknown>[] = [];
  threads.push(own);
  const thread: HelperThread = {
    onmessage: null, onerror: null, onmessageerror: null,
    terminate() { own.over = true; },
    postMessage(message) {
      const copy = structuredClone(message) as HelpAsked;
      if ("ask" in copy && own.asked.push(copy.job) >= fails) {
        setTimeout(() => { if (!own.over) if (mute) thread.onmessage?.({ data: { ask: copy.ask } } as MessageEvent); else thread.onerror?.({ preventDefault() {}, message: "out of memory" } as ErrorEvent); });
        return;
      }
      answers(copy);
    },
  };
  const answers = findingAnswers((answer) => { const sent = structuredClone(answer); waiting.push(Promise.resolve()); setTimeout(() => { if (!own.over) thread.onmessage?.({ data: sent } as MessageEvent); }); },
    ({ trace_count }: HelpedLog) => unread ? Promise.reject(new Error("gone")) : Promise.resolve(orders(trace_count)));
  return thread;
};
const hire = (start: (() => HelperThread) | null, rest: Partial<{ cores: number; memory: number; fewestEvents: number }> = {}) => useFindingHelpers(start, { cores: 4, fewestEvents: 1, ...rest });
const open = (traces: readonly Trace[], signal = new AbortController().signal) => helpersFor(traces, { source_id: "s", run_id: "r", trace_count: traces.length, event_count: traces.reduce((sum, { events }) => sum + events.length, 0), names: NAMES }, logClock(traces), signal);
const report = (traces: Trace[], working: WorkingNow = { on: false, text: "" }): ReportRequest => ({ data: analysis(traces), traces, working, map: null, mapNote: "as set" });
const jobs = () => threads.flatMap(({ asked }) => asked);
afterEach(() => { useFindingHelpers(null, { cores: 1 }); threads = []; vi.restoreAllMocks(); vi.useRealTimers(); });

describe("what stands out, by helper threads", () => {
  it.each([["on the calendar", { on: false, text: "" }], ["in working hours", { on: true, text: "Mon-Fri 08:00-18:00" }]])("finds what the page finds, %s", async (_, working) => {
    const alone = reportSections(wholly(reportFindingSlices(report(orders(), working))));
    expect(JSON.stringify(alone)).toContain("Partner");
    hire(helper());
    const traces = orders();
    open(traces);
    expect(threads).toHaveLength(2);
    expect(reportSections(await inSlices(reportFindingSlices(report(traces, working)), undefined, 0))).toEqual(alone);
    expect(jobs()).toEqual(expect.arrayContaining(["cases", "columns", "waits", "steps"]));
    // Nothing is found out twice.
    if (!working.on) expect(new Set(jobs()).size).toBe(jobs().length);
  }, 30_000);

  it.each([["breaks", { fails: 3 }], ["cannot say", { fails: 3, mute: true }], ["cannot read the cases", { unread: true }]])("leaves to the page what a helper that %s owes", async (_, how) => {
    const said = vi.spyOn(console, "warn").mockImplementation(() => undefined), alone = reportSections(wholly(reportFindingSlices(report(orders()))));
    hire(helper(how));
    const traces = orders();
    open(traces);
    expect(reportSections(await inSlices(reportFindingSlices(report(traces)), undefined, 0))).toEqual(alone);
    // Round PE: cases refused are no broken helper (another filter was set meanwhile), and nothing to warn of.
    expect(said).toHaveBeenCalledTimes("mute" in how || "unread" in how ? 0 : 1);
    if (!("mute" in how)) expect(threads.every(({ over }) => over)).toBe(true);
  }, 30_000);

  it("finds the same whoever finds what", async () => {
    const alone = reportSections(wholly(reportFindingSlices(report(orders()))));
    for (const fails of [1, 2, 4, 5, 6]) {
      hire(helper({ fails, mute: true }));
      const traces = orders();
      open(traces);
      expect(reportSections(await inSlices(reportFindingSlices(report(traces)), undefined, 0)), String(fails)).toEqual(alone);
    }
  }, 60_000);

  it("does not wait for a helper where the answer is needed now", () => {
    hire(helper());
    const traces = orders();
    open(traces);
    expect(wholly(helped("steps", { traces, activities: NAMES }, function* () { return neededNow() ? "own" : "?"; }))).toBe("own");
    expect(neededNow()).toBe(false);
  });

  it("asks what a notice looks for once, and takes nothing to say for an answer", async () => {
    hire(helper());
    const traces = orders(), own = vi.fn(() => snapshotSlices(traces));
    open(traces);
    expect(await inSlices(helpedByCases("snapshots", traces, own))).toBe(wholly(snapshotSlices(traces)));
    expect(await inSlices(helpedByCases("bursts", traces, () => burstSlices(traces, null)))).toEqual(wholly(burstSlices(orders(), null)));
    expect(own).not.toHaveBeenCalled();
    // The columns come with the amount picked added up, asked for or not.
    const amounts = chosenAmount(wholly(amountsOfLogSlices(orders(), NAMES)))!.values;
    expect(await inSlices(attributeBreakdownSlices(traces))).toEqual(wholly(attributeBreakdownSlices(orders(), { amounts })));
    expect(jobs().filter((job) => job === "columns")).toHaveLength(1);
  });

  it("starts none for a small log, on a small computer, or for cases it did not read", () => {
    const traces = orders();
    hire(helper(), { fewestEvents: 150_000 }); open(traces);
    hire(helper(), { cores: 2 }); open(traces);
    hire(helper(), { memory: 4 }); open(traces);
    expect(threads).toHaveLength(0);
    expect(helpersDone()).toBeNull();
    hire(helper()); open(traces);
    expect(threads).toHaveLength(2);
    expect(askAhead({ traces: [...traces], activities: NAMES })).toBe(false);
    expect(askAhead({ traces, activities: NAMES, measure: () => 1 })).toBe(false);
    expect(askAhead({ traces, activities: NAMES })).toBe(true);
    // Round NS: two for a log of any size, and a third one where the computer can run it beside them.
    threads = [];
    for (const events of [1_500_000, 2_500_000]) helpersFor(orders(), { source_id: "s", run_id: "r", trace_count: 600, event_count: events, names: NAMES }, logClock(traces), new AbortController().signal);
    expect(threads).toHaveLength(4);
    threads = [];
    hire(helper(), { cores: 8 }); open(orders());
    expect(threads).toHaveLength(3);
  });

  it("lets them go with the log, with the next one, and once they are idle", async () => {
    hire(helper());
    const stop = new AbortController(), first = orders(), waiting = [helpersDone()];
    open(first, stop.signal);
    waiting.push(helpersDone());
    const left = inSlices(helped("waits", { traces: first, activities: NAMES }, function* () { return "own"; }));
    stop.abort();
    expect(threads.map(({ over }) => over)).toEqual([true, true]);
    expect(await left).toBe("own");
    await waiting[1];
    open(orders()); open(orders(300));
    expect(threads.map(({ over }) => over)).toEqual([true, true, true, true, false, false]);
    let done = false;
    void helpersDone()!.then(() => { done = true; });
    await vi.waitFor(() => expect(done).toBe(true), { timeout: 5000 });
    // Done after a moment, let go later; what is asked for then starts them again.
    expect(threads.at(-1)!.over).toBe(false);
  }, 20_000);
});

describe("sliced work that waits", () => {
  it("lets other work go on while a helper is at it, and stops at once", async () => {
    let answer!: () => void;
    const over = new Promise<void>((resolve) => { answer = resolve; }), said: string[] = [];
    const steps = function* (name: string): Slices<string> { for (let at = 0; at < 3; at++) { said.push(name); yield; } return name; };
    const waits = inSlices((function* (): Slices<string> { yield over; said.push("answered"); return "waited"; })(), undefined, 0);
    expect(await inSlices(steps("quiet"), undefined, 0, true)).toBe("quiet");
    expect(said).toEqual(["quiet", "quiet", "quiet"]);
    answer();
    expect(await waits).toBe("waited");
    const stop = new AbortController(), endless = inSlices((function* (): Slices<void> { yield new Promise(() => undefined); })(), stop.signal);
    stop.abort();
    await expect(endless).rejects.toBeInstanceOf(SlicesStopped);
  });

  it("does what may never be asked for after what is only not waited for yet", async () => {
    const said: string[] = [], steps = function* (name: string): Slices<void> { for (let at = 0; at < 5; at++) { said.push(name); yield; } };
    await Promise.all([inSlices(steps("last"), undefined, 0, "last"), inSlices(steps("quiet"), undefined, 0, true), inSlices(steps("asked"), undefined, 0)]);
    expect(said.lastIndexOf("asked")).toBeLessThan(said.indexOf("quiet", 2));
    expect(said.lastIndexOf("quiet")).toBeLessThan(said.lastIndexOf("last"));
    expect(said.slice(-3)).toEqual(["last", "last", "last"]);
  });
});
