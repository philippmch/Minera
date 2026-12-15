import { describe, expect, it } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { casePathTree, casePathSummary, casePathCsv, initiallyOpen, waitingAt, waitingHandOffs, waitingOverTime, waitText, momentFromInput, momentInput } from "../src/case-paths";
import { streamTaskForm, slowSteps, orderBreaks, unfitCases, STREAM_TASKS } from "../src/stream-tasks";
import { CasePathsView, WaitingWork } from "../src/components/CasePaths";
import { StructuralWorkspace } from "../src/components/StructuralWorkspace";
import { StreamingWorkspace } from "../src/components/StreamingWorkspace";
import type { IntervalTreeResult, MineraExport } from "../src/types";
import type { StreamingResult } from "../src/streaming-workspace";

const activities = [{ name: "Register" }, { name: "Check" }, { name: "Decide" }, { name: "Reject" }];
const variants = [
  { activities: [0, 1, 2], count: 60 },
  { activities: [0, 1, 3], count: 30 },
  { activities: [0, 2], count: 9 },
  { activities: [0], count: 1 },
];
const data = { dataset: "claims.xes", trace_count: 100, activities, variants };

describe("case paths (round KS)", () => {
  it("counts the cases through each step and where they end", () => {
    const tree = casePathTree(data);
    expect(tree.cases).toBe(100);
    expect(tree.variants).toBe(4);
    const first = tree.root.children[0];
    expect(first).toMatchObject({ activity: "Register", cases: 100, ends: 1 });
    expect(first.children.map((child) => [child.activity, child.cases])).toEqual([["Check", 90], ["Decide", 9]]);
    expect(first.children[0].children.map((child) => [child.activity, child.cases, child.ends])).toEqual([["Decide", 60, 60], ["Reject", 30, 30]]);
    expect(tree.nodes).toBe(1 + 1 + 2 + 2);
  });
  it("says how cases start, share a beginning and split", () => {
    const lines = casePathSummary(casePathTree(data));
    expect(lines[0]).toBe("All 100 cases start with Register.");
    expect(lines.join(" ")).toContain("90% of cases begin the same way: Register → Check.");
    expect(lines.join(" ")).toContain("Then they split: Decide (67%), Reject (33%)");
    expect(lines.at(-1)).toBe("4 different paths in all.");
  });
  it("opens the main branches and writes the tree as CSV", async () => {
    const tree = casePathTree(data);
    const open = initiallyOpen(tree);
    expect(open.has(tree.root.children[0].id)).toBe(true);
    const csv = await casePathCsv(tree).text();
    expect(csv.split("\r\n")[0]).toBe("path,step,cases,share_of_cases,cases_ending_here");
    expect(csv).toContain("Register → Check → Reject,3,30,0.3000,30");
  });
  it("renders the tree with counts, and the hidden steps as one line", () => {
    const many = { ...data, activities: [...activities, ...Array.from({ length: 8 }, (_, i) => ({ name: "Step " + i }))], variants: [...variants, ...Array.from({ length: 8 }, (_, i) => ({ activities: [0, 4 + i], count: 1 }))], trace_count: 108 };
    const html = renderToStaticMarkup(createElement(CasePathsView, { data: many }));
    expect(html).toContain("How cases unfold from the start");
    expect(html).toContain("90 cases · 83%");
    expect(html).toContain("4 other next steps · 4 cases");
  });
});

const interval = (case_id: string, start: number, end: number, source = "A", target = "B") => ({ case_id, start, end, source_activity: source, target_activity: target, trace_index: 0, source_event_index: 0, target_event_index: 1 });
const intervals: IntervalTreeResult = { family: "LOG_TO_INTERVAL_TREE", interval_count: 4, intervals: [interval("c1", 0, 100), interval("c2", 50, 150), interval("c3", 60, 70, "B", "C"), interval("c4", 200, 200)] };

describe("waiting work (round KS)", () => {
  it("finds the cases waiting at a moment, longest first, grouped by hand-off", () => {
    const waiting = waitingAt(intervals, 65);
    expect(waiting.map((item) => [item.interval.case_id, item.waitedSoFar])).toEqual([["c1", 65], ["c2", 15], ["c3", 5]]);
    expect(waitingHandOffs(waiting)).toEqual([{ from: "A", to: "B", cases: 2 }, { from: "B", to: "C", cases: 1 }]);
    expect(waitingAt(intervals, 200)).toEqual([]);
  });
  it("draws the waiting count over time with its peak", () => {
    const curve = waitingOverTime(intervals, 15);
    expect(curve.peak.open).toBe(3);
    expect(curve.peak.time).toBe(60);
    expect(Math.max(...curve.points.map((point) => point.open))).toBe(3);
    expect(curve.points.at(-1)!.open).toBeLessThanOrEqual(1);
  });
  it("writes waits and moments plainly", () => {
    expect(waitText(3 * 86400 + 4 * 3600)).toBe("3 days 4 h");
    expect(waitText(7500)).toBe("2 h 5 min");
    expect(waitText(40)).toBe("40 s");
    expect(momentFromInput(momentInput(1300000000))).toBe(1300000000 - 1300000000 % 60);
  });
  it("renders the chart, the moment and the waiting cases", () => {
    const html = renderToStaticMarkup(createElement(WaitingWork, { result: intervals }));
    expect(html).toContain("Most cases waited at once: <strong>3</strong>");
    expect(html).toContain("most of them for B after A (2)");
    expect(html).toContain('aria-label="Cases waiting over time"');
  });
});

const log = { dataset: "claims.xes", activities: [{ name: "A", start_count: 2, end_count: 0 }, { name: "B", start_count: 0, end_count: 2 }, { name: "C, D", start_count: 0, end_count: 0 }], edges: [{ source: 0, target: 1, count: 2 }], temporal_profile: [{ source: 0, target: 1, count: 2, mean_seconds: 3600, standard_deviation_seconds: 600 }, { source: 1, target: 0, count: 1, mean_seconds: 60, standard_deviation_seconds: 0 }, { source: 0, target: 2, count: 3, mean_seconds: 60, standard_deviation_seconds: 5 }] } as unknown as MineraExport;

describe("stream checks (round KS)", () => {
  it("builds the monitors from the open log, leaving out what the stream cannot read", () => {
    const slow = streamTaskForm("slow", log, 3);
    expect(slow.form.method).toBe("temporal");
    expect(JSON.parse(slow.form.profile)).toEqual([["A", "B", 3600, 600]]);
    expect(slow.form.zeta).toBe("3");
    expect(slow.skipped).toEqual(["C, D"]);
    const order = streamTaskForm("order", log, 3);
    expect(order.form).toMatchObject({ method: "footprints", finalize: true, activities: '["A","B"]', starts: '["A"]', ends: '["B"]', sequence: '[["A","B"]]', parallel: "" });
    expect(streamTaskForm("model", log, 3).form.method).toBe("tbr");
    expect(streamTaskForm("watch", log, 3).form.method).toBe("dfg");
    expect(() => streamTaskForm("slow", { ...log, temporal_profile: [] }, 3)).toThrow(/no timing/);
    expect(STREAM_TASKS.at(-1)!.id).toBe("other");
  });
  it("reads the flags as plain rows", () => {
    const temporal = { family: "STREAMING_TEMPORAL", total_events_processed: 4, total_deviations: 2, cases: { c1: { events: 2, deviations: 2 } }, deviations: { c1: [{ source: "A", target: "B", elapsed_seconds: 36000, standard_deviation_distance: 54 }, { source: "A", target: "B", elapsed_seconds: 36000, standard_deviation_distance: 54 }] }, input: { event_order: "input", parsed_events: 4 } } as unknown as StreamingResult;
    expect(slowSteps(temporal, log)).toEqual([{ caseId: "c1", from: "A", to: "B", took: 36000, usual: 3600, spread: 600, distance: 54, faster: false }]);
    const footprints = { family: "STREAMING_FOOTPRINTS", total_events_processed: 3, total_deviations: 1, cases: [], prefix: { family: "STREAMING_FOOTPRINTS", total_events_processed: 3, total_deviations: 1, cases: [{ case_id: "c1", events: 2, deviations: 0, is_fit: true, first_activity: "A", last_activity: "B" }, { case_id: "c2", events: 1, deviations: 1, is_fit: false, first_activity: "B", last_activity: "B" }] }, terminated_cases: [{ case_id: "c1", is_fit: true }, { case_id: "c2", is_fit: false }], input: { event_order: "input", parsed_events: 3 } } as unknown as StreamingResult;
    expect(orderBreaks(footprints)).toEqual({ cases: 2, broken: [{ caseId: "c2", events: 1, deviations: 1, fitsSoFar: false, endsWell: false, first: "B", last: "B" }] });
    const tbr = { family: "STREAMING_TBR", variant: "FORWARD", total_events_processed: 3, total_missing: 1, cases: {}, terminated_cases: [{ case_id: "c1", is_fit: true, missing: 0, remaining: 0, marking: [] }, { case_id: "c2", is_fit: false, missing: 1, remaining: 2, marking: [] }], input: { event_order: "input", parsed_events: 3 } } as unknown as StreamingResult;
    expect(unfitCases(tbr)).toEqual({ cases: 2, unfit: [{ caseId: "c2", missing: 1, remaining: 2 }] });
  });
  it("opens both groups on everyday questions", () => {
    const html = renderToStaticMarkup(createElement(StreamingWorkspace, { data: log }));
    expect(html).toContain("What do you want to do?");
    expect(html).toContain("Use the open log (claims.xes)");
    expect(html).toContain("Choose a CSV of new events");
    expect(html).toContain("3 standard deviations from usual");
    const structural = renderToStaticMarkup(createElement(StructuralWorkspace, { data: { ...log, trace_count: 2, event_count: 4, variants: [{ activities: [0, 1], count: 2 }] } as unknown as MineraExport, available: true, mining: false }));
    expect(structural).toContain("What do you want to see?");
    expect(structural).toContain("All 2 cases start with A.");
  });
});
