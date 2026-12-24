// Round LM-C135: what stands out said as a log opens, and Primavera's dates, Buildkite's builds, badges and who completed a task.
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { attributeBreakdowns, standOuts, wholeLogCounts } from "../src/attribute-breakdown";
import { CaseEndNotes } from "../src/components/OpenCasesNote";
import { guessCsvRoles } from "../src/csv-column-guess";
import { oldDate, oldDateColumns } from "../src/csv-old-dates";
import { forgeFeeds } from "../src/json-forges";
import { inShort, reportSections } from "../src/report";
import { reportFindingSlices } from "../src/report-findings";
import type { StoppedCases } from "../src/open-cases";
import { wholly } from "../src/slices";
import { longDuration } from "../src/timing-overview";
import type { MineraExport, Trace } from "../src/types";

const DAY = 86_400_000, NAMES = ["Ordered", "Packed", "Delivery failed", "Delivered"], FROM = Date.UTC(2025, 0, 1);

/** 900 orders over ten months; from July on a third of carrier North's deliveries fail and take five days more. */
function orders(count: number, planted = true): Trace[] {
  return Array.from({ length: count }, (_, at) => {
    const start = FROM + at * (300 * DAY / count), carrier = ["North", "South", "West"][at % 3], fails = planted ? carrier === "North" && start >= Date.UTC(2025, 6, 1) && at % 2 === 0 : false;
    const steps: [number, number][] = [[0, 0], [1, 1 + (at % 5) / 5], ...(fails ? [[2, 3], [3, 8]] : [[3, 3 + (at % 7) / 7]]) as [number, number][]];
    return { case_id: `O-${at}`, attributes: {}, events: steps.map(([activity, days]) => ({ activity, timestamp: new Date(start + days * DAY).toISOString(), attributes: { Carrier: carrier } })) } as unknown as Trace;
  });
}
function findingsOf(traces: readonly Trace[]) {
  const paths = new Map<string, { activities: number[]; count: number }>();
  for (const { events } of traces) { const activities = events.map(({ activity }) => activity), key = activities.join(), path = paths.get(key) ?? { activities, count: 0 }; path.count++; paths.set(key, path); }
  const waits = new Map<string, number[]>();
  for (const { events } of traces) for (let at = 1; at < events.length; at++) { const key = `${events[at - 1].activity}:${events[at].activity}`; waits.set(key, [...waits.get(key) ?? [], (Date.parse(events[at].timestamp!) - Date.parse(events[at - 1].timestamp!)) / 1000]); }
  const data = { dataset: "orders.csv", trace_count: traces.length, event_count: traces.reduce((sum, { events }) => sum + events.length, 0), activities: NAMES.map((name, at) => ({ name, count: traces.filter(({ events }) => events.some(({ activity }) => activity === at)).length, start_count: at ? 0 : traces.length, end_count: 0, rework_cases: 0 })),
    edges: [], variants: [...paths.values()].sort((a, b) => b.count - a.count), resources: { resources: [] }, traces } as unknown as MineraExport;
  return wholly(reportFindingSlices({ data, traces, working: { on: false, text: "" }, map: null, mapNote: null }));
}
const words = (text: readonly (string | { b: string })[]) => text.map((run) => typeof run === "string" ? run : run.b).join("");

describe("in short, on the page a log opens on", () => {
  const findings = findingsOf(orders(900)), { shown, more } = inShort(findings);
  it("begins with what changed, and names the view with its figures", () => {
    expect(shown[0].at).toEqual({ view: "timing", kind: "news", part: "What changed" });
    expect(words(shown[0].text)).toContain("“North”");
    expect(shown.some(({ at }) => at!.view === "dfg" && at!.kind === "path")).toBe(true);
    expect(shown.length).toBeLessThanOrEqual(6);
    expect(more).toBeGreaterThanOrEqual(0);
  });
  it("leaves out what stands on that page already", () => {
    const text = shown.map((item) => words(item.text)).join("\n");
    expect(text).not.toMatch(/Half the cases finish within|900 cases with/);
    expect(shown.every(({ at }) => at !== null)).toBe(true);
  });
  it("says nothing the report does not", () => {
    const summary = reportSections(findings).find(({ id }) => id === "summary")!.blocks.flatMap((block) => block.kind === "list" ? block.items : []);
    for (const { text } of shown) expect(summary).toContainEqual(text);
    expect(summary.some((item) => words(item).startsWith("Half the cases finish within"))).toBe(true);
  });
  it("tells no news where nothing changed", () => expect(inShort(findingsOf(orders(900, false))).shown.filter(({ at }) => at!.kind === "news")).toEqual([]));
});

describe("a filtered view", () => {
  const log = Array.from({ length: 400 }, (_, at) => ({ case_id: `c${at}`, attributes: { Amount: String(100 + (at * 37) % 400 * 25), Region: at % 2 ? "North" : (at * 37) % 400 >= 300 ? "South" : "East" },
    events: [{ activity: 0, timestamp: "2025-03-01T09:00:00Z" }, { activity: 1, timestamp: "2025-03-02T09:00:00Z" }] })) as unknown as Trace[];
  const whole = wholeLogCounts(log, attributeBreakdowns(log)), amount = (trace: Trace) => Number(trace.attributes!.Amount), found = (kept: Trace[]) => standOuts(kept, attributeBreakdowns(kept), whole, ["A", "B"]);
  it("is not told apart by the ranges of the amount it was kept by", () => {
    const names = found(log.filter((trace) => amount(trace) >= 7600)).map(({ key }) => key);
    expect(names).toContain("Region");
    expect(names).not.toContain("Amount");
  });
  it("is told apart by an amount that others have as well", () => {
    const kept = log.filter((trace, at) => amount(trace) >= 7600 ? at % 4 : at % 12 === 0);
    expect(found(kept).map(({ key }) => key)).toContain("Amount");
  });
  const stopped = (cases: number, allMedian: number) => ({ ids: Array.from({ length: cases }, (_, at) => `c${at}`), total: 3000, steps: [{ name: "Checked", cases }], usual: ["Paid"], finished: 3000 - cases, median: 4e5, finishedMedian: 13e5, allMedian, othersMedian: 13e5 }) as unknown as StoppedCases;
  it("folds a note on cases that hardly move the median", () => {
    const note = (cases: number, median: number) => renderToStaticMarkup(createElement(CaseEndNotes, { endings: { open: null, stopped: stopped(cases, median) }, timeText: String, duration: (seconds) => longDuration(seconds ?? NaN) }));
    expect(note(110, 129e4)).toContain("too few to change the figures");
    expect(note(110, 12e5)).not.toContain("too few to change the figures");
    expect(note(400, 129e4)).not.toContain("too few to change the figures");
  });
});

describe("exports", () => {
  it("reads Primavera's dates with their marks", () => {
    const names = ["Activity ID", "Start", "Finish"], rows = [["A1000", "03-Mar-25 A", "07-Mar-25 A"], ["A1010", "10-Mar-25 A", "14-Mar-25"], ["A1020", "17-Mar-25*", "21-Mar-25"], ["A1030", "24-Mar-25", "28-Mar-25"]];
    expect(oldDateColumns(names, rows)).toEqual([{ at: 1, kind: "marked" }, { at: 2, kind: "marked" }]);
    expect(["03-Mar-25 A", "17-Mar-25*", "24-Mar-25", "TBD"].map((value) => oldDate(value, "marked"))).toEqual(["03-Mar-25", "17-Mar-25", "24-Mar-25", "TBD"]);
    // Dates without a mark are left as they are, and a time in the morning is none.
    expect(oldDateColumns(names, rows.map(([id, , finish]) => [id, "03/04/2025 8:15 AM", finish.replace(" A", "")]))).toEqual([]);
  });
  it("reads Buildkite's builds by their jobs", () => {
    const job = (name: string | null, minute: number) => ({ id: `${name}${minute}`, type: "script", name, state: "passed", started_at: `2025-03-03T08:${minute}:00Z`, finished_at: `2025-03-03T08:${minute + 5}:00Z`, agent: { name: "agent-1" } });
    const builds = [12, 11, 10].map((number) => ({ number, state: "passed", branch: "main", created_at: `2025-03-0${number - 9}T08:00:00Z`, pipeline: { slug: "shop" }, creator: { name: "Ann" }, jobs: [job("Lint", 10), job(null, 16), job("Test", 20)] }));
    const read = forgeFeeds.map((feed) => feed(builds as never)).find(Boolean)!;
    expect(read.records.map((record) => `${record.case_id} ${record.activity}`)).toEqual(["#10 Lint", "#10 Test", "#11 Lint", "#11 Test", "#12 Lint", "#12 Test"]);
    expect(read.records[0]).toMatchObject({ start_timestamp: "2025-03-03T08:10:00Z", timestamp: "2025-03-03T08:15:00Z", resource: "agent-1", "started by": "Ann" });
  });
  const steps = ["Cut", "Bend", "Weld", "Paint"], table = (cells: (order: number, step: number) => string[]) => Array.from({ length: 80 }, (_, at) => cells(Math.floor(at / 4), at % 4));
  it.each([
    ["the badge scanned at a machine", ["Work Order", "Station", "Scan Time", "Badge"], (order: number, step: number) => [`WO${order}`, steps[step], `2025-03-${10 + step} 08:${10 + order}`, String(4000 + (order + step) % 7)], "Badge"],
    ["SAP's personnel number", ["AUFNR", "LTXA1", "Datum", "PERNR"], (order: number, step: number) => [`4000${order}`, steps[step], `2025-03-${10 + step} 08:${10 + order}`, String(4000 + (order + step) % 7)], "PERNR"],
    ["who completed a task, beside whom it was given to", ["Employee #", "Task", "Assigned To", "Completed Date", "Completed By"], (order: number, step: number) => [String(700 + order), steps[step], ["Ann", "Ben"][step % 2], `2025-03-${10 + step}`, ["Cy", "Dee", "Eve"][(order + step) % 3]], "Completed By"],
  ] as const)("takes %s as who did it", (_, names, cells, who) => expect(guessCsvRoles([...names], table(cells as never)).resourceColumn).toBe(who));
});
