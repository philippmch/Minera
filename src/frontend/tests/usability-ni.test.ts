// Round NI: a big log's times are read digit by digit, its columns counted once (by the page while its helper threads still
// read the cases), and "In short" says its first lines at once; everything it finds is the same.
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { attributeBreakdownSlices, attributeBreakdowns, countedColumns, wholeLogCounts } from "../src/attribute-breakdown";
import { amountsOfLogSlices, chosenAmount } from "../src/case-amounts";
import { InShort } from "../src/components/InShort";
import { helpersFor, useFindingHelpers, type HelpAsked, type HelpedLog } from "../src/finding-help";
import { findingAnswers } from "../src/finding-jobs";
import { logClock, parseInstant, timestampOffset } from "../src/log-clock";
import { inShort, inShortSoon, reportSections } from "../src/report";
import { reportFindingSlices, soonFindingSlices, type ReportRequest } from "../src/report-findings";
import { inSlices, SlicesStopped, wholly, type Slices } from "../src/slices";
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
    edges: [], performance: { edges: [{ source: 0, target: 3, stats: { count: 400, total: 4e7, median: 90_000, mean: 100_000 } }] }, variants: [...paths].sort((a, b) => b[1] - a[1]).map(([path, count]) => ({ activities: path.split(",").map(Number), count })), resources: { resources: ["ana", "ben", "cem"].map((name) => ({ name, event_count: 1 })) }, traces,
  } as unknown as MineraExport;
}

let threads: { asked: string[]; over: boolean }[] = [];
/** A worker as the browser's: messages are copied and answered later, by its own copy of the cases. `fails`: at its nth question it breaks, or (`mute`) says it cannot. */
const helper = ({ fails = Infinity, mute = false, unread = false, until = Promise.resolve() } = {}) => (): HelperThread => {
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
    ({ trace_count }: HelpedLog) => unread ? Promise.reject(new Error("gone")) : until.then(() => orders(trace_count)));
  return thread;
};
const hire = (start: (() => HelperThread) | null, rest: Partial<{ cores: number; memory: number; fewestEvents: number }> = {}) => useFindingHelpers(start, { cores: 4, fewestEvents: 1, ...rest });
const open = (traces: readonly Trace[], signal = new AbortController().signal) => helpersFor(traces, { source_id: "s", run_id: "r", trace_count: traces.length, event_count: traces.reduce((sum, { events }) => sum + events.length, 0), names: NAMES }, logClock(traces), signal);
const report = (traces: Trace[], working: WorkingNow = { on: false, text: "" }): ReportRequest => ({ data: analysis(traces), traces, working, map: null, mapNote: "as set" });
const jobs = () => threads.flatMap(({ asked }) => asked);
afterEach(() => { useFindingHelpers(null, { cores: 1 }); threads = []; vi.restoreAllMocks(); vi.useRealTimers(); });

describe("times of a large log", () => {
  const utc = (text: string) => Date.parse(`${text.replace(" ", "T")}Z`);
  it("are read as Date.parse reads them", () => {
    for (const text of ["2024-02-29 23:59:59", "2025-01-03T12:35:00", "1970-01-01 00:00:00", "1899-12-31 06:07:08", "9999-12-31 23:59:59", "2024-06-01 08:00:00.5", "2024-06-01 08:00:00.123456"]) expect(parseInstant(text), text).toBe(utc(text));
    for (const text of ["2024-06-01T08:00:00Z", "2024-06-01T08:00:00.120Z", "2024-06-01T08:00:00+02:00", "2024-06-01T00:30:00.25-05:45", "2024-12-31T23:59:59+14:00"]) expect(parseInstant(text), text).toBe(Date.parse(text));
    // One after another, on days that take turns.
    for (let at = 0; at < 2000; at++) { const time = Date.UTC(2020, 0, 1) + at * 86_399_000 * (at % 2 ? 1 : 3), text = new Date(time).toISOString(); expect(parseInstant(text)).toBe(time); expect(parseInstant(text.slice(0, 19).replace("T", " "))).toBe(time); }
  });
  it("are no times where the day, the hour or the text is none", () => {
    for (const text of ["2023-02-29 08:00:00", "2024-13-01 08:00:00", "2024-00-10 08:00:00", "2024-01-00 08:00:00", "2024-01-01 25:00:00", "2024-01-01 08:60:00", "2024-01-01 08:00:0x", "2024-01-01 08:00:00+2:00", "2024-01-01 08:00:00 or so"]) {
      const read = parseInstant(text), parsed = Date.parse(`${text.replace(" ", "T")}Z`);
      expect(read === null || Number.isNaN(read) || read === parsed || read === Date.parse(text), `${text} ${read}`).toBe(true);
    }
    expect(parseInstant("")).toBeNull();
  });
  it("say their offset, or none", () => {
    for (const [text, offset] of [["2024-06-01 08:00:00", null], ["2024-06-01T08:00:00Z", 0], ["2024-06-01T08:00:00.12Z", 0], ["2024-06-01T08:00:00+02:00", 120], ["2024-06-01T08:00:00-0545", -345], ["2024-06-01", null], ["2024-06-01T08:00:00z", 0]] as const) expect(timestampOffset(text), text).toBe(offset);
  });
});

describe("a log's columns", () => {
  it("are the same whichever order an event names them in", () => {
    const fixed = orders(300), turned = fixed.map((trace, index) => ({ ...trace, events: trace.events.map((event, at) => ({ ...event, attributes: (index + at) % 2 ? { tool: `T${at % 3}`, team: event.attributes!.team } : { team: event.attributes!.team, tool: `T${at % 3}` } })) })) as Trace[];
    const straight = turned.map((trace) => ({ ...trace, events: trace.events.map((event) => ({ ...event, attributes: { team: event.attributes!.team, tool: event.attributes!.tool } })) })) as Trace[];
    const [a, b] = [turned, straight].map((traces) => { const columns = attributeBreakdowns(traces); return { columns, counts: wholeLogCounts(traces, columns) }; });
    const byKey = (columns: typeof a.columns) => [...columns].sort((x, y) => x.key < y.key ? -1 : 1);
    expect(byKey(a.columns)).toEqual(byKey(b.columns));
    expect(a.counts).toEqual(b.counts);
    expect(a.columns.map(({ key }) => key)).toEqual(expect.arrayContaining(["team", "tool", "channel"]));
  });

  it.each([["on the calendar", { on: false, text: "" }], ["in working hours", { on: true, text: "Mon-Fri 08:00-18:00" }]])("are counted by the page while its helpers read the cases, and given to them, %s", async (_, working) => {
    const alone = reportSections(wholly(reportFindingSlices(report(orders(), working))));
    let read!: () => void;
    hire(helper({ until: new Promise((done) => { read = done; }) }));
    const traces = orders();
    open(traces);
    const amounts = chosenAmount(wholly(amountsOfLogSlices(orders(), NAMES)))!.values;
    expect(await inSlices(attributeBreakdownSlices(traces), undefined, 0)).toEqual(wholly(attributeBreakdownSlices(orders(), { amounts })));
    read();
    expect(reportSections(await inSlices(reportFindingSlices(report(traces, working)), undefined, 0))).toEqual(alone);
    expect(jobs()).toEqual(expect.arrayContaining(["cases", "waits", "steps"]));
    if (!working.on) expect(jobs()).not.toContain("columns");
  }, 30_000);

  it("are not counted again by a helper that was given them", async () => {
    const counted: unknown[] = [];
    let own: Trace[] = [];
    const answers = findingAnswers(({ answer }) => counted.push(answer?.value), async () => own = orders());
    const settings = { names: NAMES, logSpan: null, hours: null, clock: logClock(orders()), endMarks: [], picks: [] };
    answers({ log: { source_id: "s", run_id: "r", trace_count: 600, event_count: 1, names: NAMES } });
    answers({ settings: 0, are: settings });
    answers({ ask: 0, job: "columns", settings: 0 });
    await vi.waitFor(() => expect(counted).toHaveLength(1));
    const [columns] = counted;
    // Another helper is told them.
    let other: Trace[] = [];
    const told = findingAnswers(({ answer }) => counted.push(answer?.value), async () => other = orders());
    told({ log: { source_id: "s", run_id: "r", trace_count: 600, event_count: 1, names: NAMES } });
    told({ settings: 0, are: settings });
    told({ settings: 0, columns: structuredClone(columns) });
    told({ ask: 1, job: "longer", settings: 0 });
    answers({ ask: 1, job: "longer", settings: 0 });
    await vi.waitFor(() => expect(counted).toHaveLength(3));
    expect(counted[1]).toEqual(counted[2]);
    const calendar = (await import("../src/calendar-seconds")).calendarSeconds;
    expect(countedColumns(other, calendar)).toHaveLength(countedColumns(own, calendar)!.length);
    expect(countedColumns(orders(), calendar)).toBeNull();
  });
});

describe("work that comes first", () => {
  const steps = function* (name: string, count: number, said: string[]): Slices<string> { for (let at = 0; at < count; at++) { said.push(name); yield; } return name; };
  it("has all other work rest until it is done", async () => {
    const said: string[] = [], others = [inSlices(steps("asked", 10, said), undefined, 0), inSlices(steps("quiet", 10, said), undefined, 0, true)];
    const first = inSlices(steps("first", 10, said), undefined, 0, "first");
    expect(await Promise.all([...others, first])).toEqual(["asked", "quiet", "first"]);
    expect(said.slice(0, said.lastIndexOf("first")).filter((name) => name !== "first").length).toBeLessThanOrEqual(2);
    expect(said).toHaveLength(30);
  });
  it("lets the others go on when it is stopped or fails", async () => {
    const stop = new AbortController(), endless = inSlices((function* (): Slices<void> { for (;;) yield; })(), stop.signal, 0, "first"), asked = inSlices(steps("asked", 5, []), undefined, 0);
    stop.abort();
    await expect(endless).rejects.toBeInstanceOf(SlicesStopped);
    await expect(asked).resolves.toBe("asked");
    await expect(inSlices((function* (): Slices<void> { yield; throw new Error("broken"); })(), undefined, 0, "first")).rejects.toThrow("broken");
    await expect(inSlices(steps("asked", 5, []), undefined, 0)).resolves.toBe("asked");
  });
});

describe("the first lines of what a big log says in short", () => {
  it.each([["on the calendar", { on: false, text: "" }], ["in working hours", { on: true, text: "Mon-Fri 08:00-18:00" }]])("are among those it says in the end, %s", (_, working) => {
    const request = report(orders(), working), soon = inShortSoon(wholly(soonFindingSlices(request))), { shown } = inShort(wholly(reportFindingSlices(request)));
    expect(soon.map(({ at }) => at!.kind)).toEqual(["path", "wait"]);
    // Round QQ: the line on the longest wait may go on in the end with what the slowest cases have in common; it says nothing else than at first.
    const words = (line: (typeof soon)[number]) => line.text.map((part) => typeof part === "string" ? part : (part as { b: string }).b).join("");
    for (const line of soon) expect(shown.some((later) => later.at!.kind === line.at!.kind && words(later).startsWith(words(line)))).toBe(true);
  });
  it("are looked for on a big log only", () => {
    const traces = orders(200), data = analysis(traces), shown = renderToStaticMarkup(createElement(InShort, { data, traces, allCases: null, filtered: false, stoppedFiltered: false }));
    expect(shown).toContain("Looking for what stands out…");
    expect(shown).not.toContain("<ul");
  });
});
