import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { MineraExport, Trace } from "../src/types";
import { resourceWork } from "../src/resource-work";
import { resourceTable } from "../src/stat-tables";
import { Resources } from "../src/components/Resources";
import { groupWork } from "../src/group-work";
import { GroupWorkPanel, groupWorkTables } from "../src/components/GroupWork";

// Round LM-C51: each person's cases, typical case time and main steps on the Resources view; the time a case stays
// with each group, and whether cases handed from one group to another take longer.

const names = ["Ticket created", "Assigned", "Work started", "Resolved", "Closed"];
const at = (day: number, hour: number) => new Date(Date.UTC(2025, 0, day, hour)).toISOString();
const step = (activity: number, time: string, resource: string, group: string) => ({ activity, timestamp: time, resource, attributes: { "Assignment Group": group } });

// 12 quick tickets the desk solves alone (2 hours), 12 slow ones that go to Network and back (Dan, 3 days).
const quick: Trace[] = Array.from({ length: 12 }, (_, index) => ({
  case_id: `Q${index}`,
  events: [step(0, at(2 + index, 8), "Alice", "Service Desk"), step(3, at(2 + index, 9), "Alice", "Service Desk"), step(4, at(2 + index, 10), "System", "Service Desk")],
}));
const slow: Trace[] = Array.from({ length: 12 }, (_, index) => ({
  case_id: `S${index}`,
  events: [step(0, at(2 + index, 8), "Alice", "Service Desk"), step(1, at(2 + index, 9), "Alice", "Service Desk"),
    step(2, at(3 + index, 9), "Dan", "Network"), step(3, at(4 + index, 9), "Dan", "Network"), step(4, at(5 + index, 8), "System", "Service Desk")],
}));
const traces = [...quick, ...slow];
const data = {
  dataset: "tickets.csv", trace_count: traces.length, event_count: 96, traces,
  activities: names.map((name) => ({ name, count: 1 })),
  resources: {
    resources: [{ name: "Alice", event_count: 48 }, { name: "System", event_count: 24 }, { name: "Dan", event_count: 24 }],
    handovers: [{ source: 0, target: 1, count: 12 }, { source: 0, target: 2, count: 12 }, { source: 2, target: 1, count: 12 }],
    total_handovers: 36,
  },
  event_attributes: [{ key: "Assignment Group", events: 96, distinct_values: 2, values: [] }],
} as unknown as MineraExport;

describe("each person's work on the Resources view (round LM-C51)", () => {
  it("counts each resource's cases, their typical time and its main steps", () => {
    const work = resourceWork(traces, names);
    expect(work.get("Alice")).toMatchObject({ cases: 24, steps: [{ name: "Ticket created", events: 24 }, { name: "Assigned", events: 12 }, { name: "Resolved", events: 12 }] });
    // Alice: 12 cases of 2 hours and 12 of 3 days minus an hour: the median between the two middle ones.
    expect(work.get("Alice")!.caseTime).toBe((2 * 3600 + 72 * 3600) / 2);
    expect(work.get("Dan")).toMatchObject({ cases: 12, caseTime: 72 * 3600, steps: [{ name: "Work started", events: 12 }, { name: "Resolved", events: 12 }] });
    // Dan's cases take three days, the others two hours: named. Alice and System are on every case: no others to compare.
    expect(work.get("Dan")!.versus).toEqual({ median: 72 * 3600, othersMedian: 2 * 3600 });
    expect(work.get("Alice")!.versus).toBeNull();
  });
  it("shows the cases, typical case time and main steps, sortable, and names whose cases take longer", () => {
    const html = renderToStaticMarkup(createElement(Resources, { data, fileBase: "tickets", onKeepResource: () => {} }));
    expect(html).toContain(">Typical case</button>");
    expect(html).toContain(">Main steps</th>");
    expect(html).toContain("Work started · Resolved");
    // Round LM-C114: whom the cases wait for, rather than whose cases are long.
    expect(html).toMatch(/<strong>\d+% goes by waiting for Dan<\/strong>/);
    expect(html).toContain(">Waited for</button>");
    expect(html).toContain(">longer</span>");
  });
  it("writes the cases, typical time and main steps to the sheet once the cases are read", () => {
    const table = resourceTable(data, resourceWork(traces, names));
    expect(table.columns.map((column) => column.header)).toEqual(["Resource", "Events", "Share of events", "Cases", "Typical case time (hours)", "The other cases' typical time, where notably different (hours)", "Main steps"]);
    expect([...table.rows][2]).toEqual(["Dan", 24, 0.25, 12, 72, 2, "Work started (12), Resolved (12)"]);
    // Without the cases, the table is as before.
    expect(resourceTable(data).columns).toHaveLength(3);
  });
});

describe("time with each group and slower handovers (round LM-C51)", () => {
  it("adds up the time a case stays with a group, from the step that handed it the work", () => {
    const work = groupWork(traces, "Assignment Group");
    // Network: from Alice's hand-over (day d 09:00) to Dan's last step (day d+2 09:00).
    expect(work.groups.find((group) => group.name === "Network")!.time).toBe(48 * 3600);
    // Service Desk: 2 hours on a quick ticket; 1 hour + 23 hours back on a slow one.
    expect(work.groups.find((group) => group.name === "Service Desk")!.time).toBe((2 * 3600 + 24 * 3600) / 2);
  });
  it("says when the cases with a handover take notably longer than those without", () => {
    const work = groupWork(traces, "Assignment Group");
    const handover = work.handovers.find((entry) => entry.from === "Service Desk" && entry.to === "Network")!;
    expect(handover).toMatchObject({ cases: 12, caseTime: 72 * 3600, othersTime: 2 * 3600 });
    const html = renderToStaticMarkup(createElement(GroupWorkPanel, { data, onKeepCases: () => {} }));
    expect(html).toContain("Typical time with it");
    expect(html).toContain("Cases stay longest with <strong>Network</strong>: typically 2 days");
    expect(html).toContain('typically take 3 days, the cases without it 2 hours">longer</span>');
    const [, sheet] = groupWorkTables(work);
    expect([...sheet.rows].find((row) => row[0] === "Service Desk")).toEqual(["Service Desk", "Network", 12, 12, 24, 72, 2]);
  });
});
