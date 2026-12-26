import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { MineraExport, Trace } from "../src/types";
import { caseBounces, caseHandsOver, caseReturns, changesWithinCases, groupColumnCandidates, groupTurns, groupWork } from "../src/group-work";
import { GroupWorkPanel, groupWorkTables } from "../src/components/GroupWork";
import { DottedChartView } from "../src/components/DottedChart";
import { EventLogView } from "../src/components/EventLogView";
import { ShowCaseOnChartContext } from "../src/components/CaseLink";
import { AttributeBreakdownPanel } from "../src/components/AttributeBreakdownPanel";

// Round LM-C50: work between groups on the Resources view, a case marked on the dotted chart from the Event log, and
// Cases by attribute opening Work over time split by a column.

const event = (activity: number, timestamp: string, resource: string | undefined, group: string | undefined, priority = "P3") =>
  ({ activity, timestamp, ...(resource ? { resource } : {}), attributes: { ...(group ? { "Assignment Group": group } : {}), Priority: priority } });
const names = ["Ticket created", "Assigned to group", "Work started", "Resolved", "Closed", "Reassigned"];
const traces: Trace[] = [
  // Service Desk -> Network -> Service Desk (closed by the desk).
  { case_id: "INC1", events: [event(0, "2025-01-06T08:00:00Z", "Alice", "Service Desk"), event(1, "2025-01-06T09:00:00Z", "Alice", "Service Desk"),
    event(2, "2025-01-07T09:00:00Z", "Dan", "Network"), event(3, "2025-01-07T15:00:00Z", "Dan", "Network"), event(4, "2025-01-10T15:00:00Z", "System", "Service Desk")] },
  // Reassigned: Service Desk -> Hardware -> Network -> Hardware -> Service Desk.
  { case_id: "INC2", events: [event(0, "2025-01-06T08:00:00Z", "Ben", "Service Desk", "P1"), event(5, "2025-01-06T12:00:00Z", "Jill", "Hardware", "P1"),
    event(2, "2025-01-06T14:00:00Z", "Eva", "Network", "P1"), event(3, "2025-01-06T20:00:00Z", "Jill", "Hardware", "P1"), event(4, "2025-01-08T20:00:00Z", "System", "Service Desk", "P1")] },
  // Stays with the Service Desk; an event without a group breaks the chain.
  { case_id: "INC3", events: [event(0, "2025-01-07T08:00:00Z", "Chloe", "Service Desk"), event(2, "2025-01-07T09:00:00Z", "Caller", undefined), event(3, "2025-01-07T10:00:00Z", "Chloe", "Network")] },
];

describe("work between groups (round LM-C50)", () => {
  it("offers event columns with a few values, those named like a group first", () => {
    const data = { event_attributes: [
      { key: "Priority", events: 9, distinct_values: 4, values: [] },
      { key: "Assignment Group", events: 9, distinct_values: 4, values: [] },
      { key: "Ticket text", events: 9, distinct_values: 900, values: [] },
      { key: "org:resource", events: 9, distinct_values: 11, values: [] },
      { key: "Flag", events: 9, distinct_values: 1, values: [] },
    ] } as unknown as MineraExport;
    expect(groupColumnCandidates(data)).toEqual([{ key: "Assignment Group", values: 4, named: true }, { key: "Priority", values: 4, named: false }]);
    expect(groupColumnCandidates({ event_attributes: [{ key: "org:group", events: 1, distinct_values: 3, values: [] }] } as unknown as MineraExport)[0].named).toBe(true);
    expect(groupColumnCandidates({ event_attributes: [{ key: "Abteilung", events: 1, distinct_values: 3, values: [] }] } as unknown as MineraExport)[0].named).toBe(true);
  });
  it("leaves out a column that never changes within a case", () => {
    expect(changesWithinCases(traces, "Assignment Group")).toBe(true);
    expect(changesWithinCases(traces, "Priority")).toBe(false);
  });
  it("counts each group's events, cases and people", () => {
    const work = groupWork(traces, "Assignment Group");
    expect(work.groups).toEqual([
      { name: "Service Desk", events: 6, cases: 3, people: 4, time: 48 * 3600 },
      { name: "Network", events: 4, cases: 3, people: 3, time: 2 * 3600 },
      { name: "Hardware", events: 2, cases: 1, people: 1, time: 10 * 3600 },
    ]);
    expect(work.casesWithGroup).toBe(3);
  });
  it("counts handovers between groups with the typical wait, an event without a group breaking the chain", () => {
    const work = groupWork(traces, "Assignment Group");
    const handover = (from: string, to: string) => work.handovers.find((entry) => entry.from === from && entry.to === to);
    expect(handover("Service Desk", "Network")).toMatchObject({ from: "Service Desk", to: "Network", times: 1, cases: 1, wait: 24 * 3600 });
    expect(handover("Network", "Service Desk")).toMatchObject({ from: "Network", to: "Service Desk", times: 1, cases: 1, wait: 72 * 3600 });
    expect(handover("Hardware", "Network")?.wait).toBe(2 * 3600);
    // INC3: Service Desk, (no group), Network: no handover.
    expect(work.total).toBe(6);
    expect(work.casesHanded).toBe(2);
    expect(caseHandsOver(traces[2], "Assignment Group", "Service Desk", "Network")).toBe(false);
    expect(caseHandsOver(traces[0], "Assignment Group", "Service Desk", "Network")).toBe(true);
  });
  it("finds the cases that went back to a group, and the most common direct returns", () => {
    expect(groupTurns(traces[1], "Assignment Group")).toEqual(["Service Desk", "Hardware", "Network", "Hardware", "Service Desk"]);
    expect(traces.map((trace) => caseBounces(trace, "Assignment Group"))).toEqual([true, true, false]);
    const work = groupWork(traces, "Assignment Group");
    expect(work.bounces.cases).toBe(2);
    expect(work.bounces.returns).toEqual([
      { path: ["Hardware", "Network", "Hardware"], cases: 1 },
      { path: ["Service Desk", "Network", "Service Desk"], cases: 1 },
    ]);
    expect(caseReturns(traces[1], "Assignment Group", "Hardware", "Network")).toBe(true);
    expect(caseReturns(traces[1], "Assignment Group", "Service Desk", "Hardware")).toBe(false);
  });
  it("writes the groups and the handovers as sheets", () => {
    const [groups, handovers] = groupWorkTables(groupWork(traces, "Assignment Group"));
    expect(groups.columns.map((column) => column.header)).toEqual(["Assignment Group", "Events", "Cases", "People", "Typical time with a case (hours)"]);
    expect([...handovers.rows][0]).toEqual(["Hardware", "Network", 1, 1, 2, 60, null]);
  });
  const data = { dataset: "tickets.csv", trace_count: traces.length, event_count: 13, traces, activities: names.map((name) => ({ name, count: 1 })),
    event_attributes: [{ key: "Assignment Group", events: 12, distinct_values: 3, values: [] }, { key: "Priority", events: 13, distinct_values: 2, values: [] }] } as unknown as MineraExport;
  it("shows the groups, the handovers and the returns, each with Keep and Leave out", () => {
    const html = renderToStaticMarkup(createElement(GroupWorkPanel, { data, fileBase: "tickets", onFilter: () => {}, onKeepCases: () => {} }));
    expect(html).toContain("Work between groups");
    expect(html).toContain("3 groups · 6 handovers in 2 of 3 cases");
    expect(html).toContain("2 (67%) went back to a group they had handed on");
    expect(html).toContain('aria-label="Keep the cases handed from Assignment Group “Service Desk” to “Network”"');
    expect(html).toContain('aria-label="Leave out the cases that went from Assignment Group “Hardware” to “Network” and back"');
    expect(html).toContain('aria-label="Keep the cases Assignment Group “Hardware” worked on"');
    // Priority never changes within a case: not offered.
    expect(html).not.toContain("Priority (2 values)");
  });
  it("shows nothing for a log without a group-like column that changes", () => {
    const flat = { ...data, event_attributes: [{ key: "Priority", events: 13, distinct_values: 2, values: [] }] } as unknown as MineraExport;
    expect(renderToStaticMarkup(createElement(GroupWorkPanel, { data: { ...flat, event_attributes: [] } as unknown as MineraExport }))).toBe("");
    // A column not named like a group waits for a pick before its cases are read.
    const html = renderToStaticMarkup(createElement(GroupWorkPanel, { data: { ...flat, traces: undefined } as unknown as MineraExport }));
    expect(html).toContain("pick a column");
  });
  it("reads XES's org:group as Staff group", () => {
    const xes = traces.map((trace) => ({ ...trace, events: trace.events.map((entry) => ({ ...entry, attributes: { "org:group": entry.attributes?.["Assignment Group"] ?? "" } })) }));
    const html = renderToStaticMarkup(createElement(GroupWorkPanel, { data: { ...data, traces: xes, event_attributes: [{ key: "org:group", events: 12, distinct_values: 3, values: [] }] } as unknown as MineraExport, onKeepCases: () => {} }));
    expect(html).toContain("Staff group (3 values)");
    expect(html).toContain("cases handed from Staff group “Service Desk” to “Network”");
  });
});

describe("a case marked on the dotted chart (round LM-C50)", () => {
  const data = { dataset: "tickets.csv", trace_count: traces.length, event_count: 13, traces, activities: names.map((name) => ({ name, count: 1 })) } as unknown as MineraExport;
  it("draws the case's dots over the others and says which case it is", () => {
    const html = renderToStaticMarkup(createElement(DottedChartView, { data, marked: { id: "INC2", serial: 1 }, onClearMark: () => {} }));
    expect(html).toContain('class="dotted-marked"');
    expect(html.match(/<g class="dotted-marked">.*?<\/g>/)?.[0].match(/<circle/g)?.length).toBe(5);
    expect(html).toContain("Case <strong>INC2</strong> is marked: 5 events, ");
    expect(html).toContain(">Clear<");
  });
  it("says when the case is not among those shown", () => {
    const html = renderToStaticMarkup(createElement(DottedChartView, { data, marked: { id: "INC9", serial: 2 } }));
    expect(html).toContain("Case <strong>INC9</strong> is not among the 3 cases shown.");
    expect(html).not.toContain('class="dotted-marked"');
  });
  it("is asked for from an open case in the Event log", () => {
    const shown = renderToStaticMarkup(createElement(ShowCaseOnChartContext.Provider, { value: () => {} },
      createElement(EventLogView, { data, caseRequest: { id: "INC1", from: "Timing", serial: 1 } })));
    expect(shown).toContain("Show on the dotted chart");
    expect(renderToStaticMarkup(createElement(EventLogView, { data, caseRequest: { id: "INC1", from: "Timing", serial: 1 } }))).not.toContain("Show on the dotted chart");
  });
});

describe("Cases by attribute over time (round LM-C50)", () => {
  it("offers the column and each value over time", () => {
    const html = renderToStaticMarkup(createElement(AttributeBreakdownPanel, { traces, activities: names, onShowOverTime: () => {} }));
    expect(html).toMatch(/See (Assignment Group|Priority) over time/);
    expect(html).toContain("over time\"");
    expect(renderToStaticMarkup(createElement(AttributeBreakdownPanel, { traces, activities: names }))).not.toContain("over time");
  });
});
