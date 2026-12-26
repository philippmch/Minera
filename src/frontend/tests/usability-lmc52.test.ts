import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { MineraExport, Trace } from "../src/types";
import { END, START } from "../src/types";
import { edgeKey } from "../src/layout";
import { caseHasWho, workOnMap } from "../src/work-on-map";
import { MapWorkNote } from "../src/components/MapWorkFocus";
import { Resources } from "../src/components/Resources";
import { GroupWorkPanel } from "../src/components/GroupWork";
import { workOverTime, workSplit } from "../src/work-over-time";

// Round LM-C52: a person's or group's work on the Process map (the steps they did, the paths into and out of them,
// the wait before work handed to them), and the Resources view opening Work over time with one person alone.

const names = ["Ticket created", "Assigned", "Work started", "Resolved", "Closed"];
const at = (day: number, hour: number) => new Date(Date.UTC(2025, 0, day, hour)).toISOString();
const step = (activity: number, time: string, resource: string, group: string) => ({ activity, timestamp: time, resource, attributes: { "Assignment Group": group } });

// 12 quick tickets the desk solves alone, 12 that go to Network (Dan) a day after they were assigned.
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

describe("a person's or group's work on the Process map (round LM-C52)", () => {
  it("lights the steps they did and the paths into and out of them, with each step's share and the wait before their work", () => {
    const work = workOnMap(traces, { kind: "resource" }, "Dan");
    expect([...work.nodes].sort()).toEqual([2, 3]);
    expect([...work.edges].sort()).toEqual([edgeKey(1, 2), edgeKey(2, 3), edgeKey(3, 4)].sort());
    expect(work.edgeCounts.get(edgeKey(2, 3))).toBe(12);
    // Their paths' mean waits: a day into and out of Work started, 23 hours from their Resolved to Closed.
    expect(work.edgeWaits.get(edgeKey(1, 2))).toBe(86400);
    expect(work.edgeWaits.get(edgeKey(3, 4))).toBe(23 * 3600);
    expect(work).toMatchObject({ events: 24, cases: 12, total: 24 });
    expect(work.steps).toEqual([{ activity: 2, events: 12, all: 12 }, { activity: 3, events: 12, all: 24 }]);
    // Assigned at 9:00, Dan starts a day later: handed to him 12 times, the second step is his own.
    expect(work.pickup).toEqual({ median: 86400, count: 12 });
  });
  it("reads a group from its column, and the first and last steps from START and to END", () => {
    const network = workOnMap(traces, { kind: "event", key: "Assignment Group" }, "Network");
    expect([...network.nodes].sort()).toEqual([2, 3]);
    const desk = workOnMap(traces, { kind: "event", key: "Assignment Group" }, "Service Desk");
    expect(desk.edges.has(edgeKey(START, 0))).toBe(true);
    expect(desk.edges.has(edgeKey(4, END))).toBe(true);
    // Network resolved the slow tickets; the desk's Closed came a day after (Resolved day 4 9:00, Closed day 5 8:00).
    expect(desk.pickup).toEqual({ median: 23 * 3600, count: 12 });
    expect(caseHasWho(slow[0], { kind: "resource" }, "Dan")).toBe(true);
    expect(caseHasWho(quick[0], { kind: "resource" }, "Dan")).toBe(false);
  });
  it("passes through a step hidden at the map's activity detail, as the map draws the cases", () => {
    const work = workOnMap(traces, { kind: "resource" }, "Dan", new Set([2]));
    expect([...work.nodes]).toEqual([3]);
    expect([...work.edges].sort()).toEqual([edgeKey(1, 3), edgeKey(3, 4)].sort());
    // The hidden step still counts as theirs.
    expect(work.steps.map((entry) => entry.activity)).toEqual([2, 3]);
  });
  it("says what is lit, how long work waited for them, with Keep and Clear", () => {
    const work = workOnMap(traces, { kind: "resource" }, "Dan");
    const html = renderToStaticMarkup(createElement(MapWorkNote, { focus: { who: { kind: "resource" }, value: "Dan", serial: 1 }, work, load: { status: "ready", traces },
      stepNames: names, onKeep: () => {}, onClear: () => {} }));
    expect(html).toContain("where <strong>Dan</strong> works (24 steps in 12 of 24 cases)");
    expect(html).toContain("Work started 12 (all)");
    expect(html).toContain("Resolved 12 of 24");
    expect(html).toContain("typically waited <strong>1 day</strong> for their next step (12 times)");
    expect(html).toContain(">Keep their cases</button>");
    const none = renderToStaticMarkup(createElement(MapWorkNote, { focus: { who: { kind: "event", key: "org:group" }, value: "Hardware", serial: 1 },
      work: workOnMap(traces, { kind: "event", key: "org:group" }, "Hardware"), load: { status: "ready", traces }, stepNames: names, onClear: () => {} }));
    expect(none).toContain("Staff group <strong>Hardware</strong> did none of the steps");
  });
  it("offers Map and Over time on each resource and each group", () => {
    const html = renderToStaticMarkup(createElement(Resources, { data, onShowOnMap: () => {}, onShowOverTime: () => {} }));
    expect(html).toContain("aria-label=\"Show the work of “Dan” on the Process map\"");
    expect(html).toContain("aria-label=\"Show the work of “Dan” over time\"");
    const groups = renderToStaticMarkup(createElement(GroupWorkPanel, { data, onShowOnMap: () => {}, onShowOverTime: () => {} }));
    expect(groups).toContain("aria-label=\"Show the work of Assignment Group “Network” on the Process map\"");
    expect(groups).toContain("aria-label=\"Show the work of Assignment Group “Network” over time\"");
  });
});

describe("Work over time with one person of many alone (round LM-C52)", () => {
  it("gives a value asked for that is not among the eight with the most events the eighth place", () => {
    const people = Array.from({ length: 11 }, (_, index) => `P${index}`);
    // P0 does 11 steps, P1 10, ..., P10 one.
    const many: Trace[] = people.map((person, index) => ({
      case_id: `C${index}`, events: Array.from({ length: 11 - index }, (_, k) => ({ activity: 0, timestamp: at(2 + k, 8), resource: person })),
    }));
    const work = workOverTime(many)!;
    const plain = workSplit(many, work, { kind: "resource" }, names);
    expect(plain.labels).not.toContain("P10");
    const pinned = workSplit(many, work, { kind: "resource" }, names, undefined, "P10");
    expect(pinned.labels).toHaveLength(8);
    expect(pinned.labels[7]).toBe("P10");
    expect(pinned.labels.slice(0, 7)).toEqual(plain.labels.slice(0, 7));
    expect(pinned.totals[7]).toEqual({ events: 1, cases: 1 });
    // A value already shown keeps its place.
    expect(workSplit(many, work, { kind: "resource" }, names, undefined, "P2").labels).toEqual(plain.labels);
  });
});
