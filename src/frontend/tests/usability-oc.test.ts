// Round OC: a step, person or value named anew leaves nothing out of a log, and a target set on it asks only for what goes by targets.
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { FilterOptions } from "../src/api";
import { leavesOut } from "../src/app-logic";
import { attributeBreakdowns } from "../src/attribute-breakdown";
import { calendarSeconds } from "../src/calendar-seconds";
import { endGrouping, groupingSlices } from "../src/case-groups";
import { AttributeBreakdownPanel } from "../src/components/AttributeBreakdownPanel";
import { endBoardSlices } from "../src/how-they-end";
import { UTC_CLOCK } from "../src/log-clock";
import { logCasesSlices } from "../src/over-time";
import { reportAbout } from "../src/report";
import { foundBefore, reportFindingSlices, type ReportRequest } from "../src/report-findings";
import { ownApprovalSlices } from "../src/rule-suggestions";
import { wholly } from "../src/slices";
import { longDuration } from "../src/timing-overview";
import type { MineraExport, Trace } from "../src/types";

const NAMES = ["Entered", "Checked", "Papers", "Approved", "Refused"], HOUR = 3_600_000;
/** 900 orders; a broker's are refused more often, most of them after their papers, and one in twelve is approved by who entered it. */
const orders = (): Trace[] => {
  let seed = 9_001;
  const next = () => (seed = (seed * 48_271) % 2_147_483_647) / 2_147_483_647;
  return Array.from({ length: 900 }, (_, index) => {
    const broker = next() < 0.4, papers = next() < (broker ? 0.8 : 0.2), refused = next() < (papers ? 0.6 : 0.1), clerk = `Clerk ${Math.floor(next() * 6)}`, own = next() < 0.08;
    let time = Date.UTC(2025, 0, 6, 8) + index * 7 * HOUR;
    return { case_id: `O${index}`, attributes: { Channel: broker ? "Broker" : "Online" }, events: [0, 1, ...(papers ? [2] : []), refused ? 4 : 3].map((activity, at) => {
      if (at) time += (activity === 2 ? 90 : 20) * HOUR * (0.5 + next());
      return { activity, timestamp: new Date(time).toISOString(), resource: activity === 0 || own ? clerk : `Lead ${Math.floor(next() * 4)}`, attributes: {} };
    }) };
  }) as unknown as Trace[];
};

describe("whether filters leave something of a log out", () => {
  const with_ = (filters: object) => leavesOut(filters as FilterOptions);
  it("names given anew do not", () => {
    expect(with_({})).toBe(false);
    expect(with_({ renameActivities: [{ from: "Checked", to: "Check" }], renameResources: [{ from: "ana", to: "Ana" }], renameValues: [{ key: "Channel", from: "broker", to: "Broker" }] })).toBe(false);
  });
  it("others do, also beside new names", () => {
    expect(with_({ removeActivities: ["Checked"] })).toBe(true);
    expect(with_({ removeActivities: ["Checked"], renameActivities: [{ from: "Checked", to: "Check" }] })).toBe(true);
  });
  it("is what the notes beside the cases go by", () => {
    const panel = (more: object) => renderToStaticMarkup(createElement(AttributeBreakdownPanel, { traces: orders().map((trace) => ({ ...trace, attributes: { ...trace.attributes, Currency: "EUR" } })), activities: NAMES, ...more }));
    const whole = panel({}), named = panel({ filtered: true, part: false }), part = panel({ filtered: true });
    expect(whole).toContain("The same in every case: ");
    expect(named).toContain("The same in every case: ");
    expect(part).toContain("The same in every case shown: ");
  });
  it("is what the report says it covers", () => {
    const f = (filters: string[], allCases: number | null) => reportAbout({ filters, allCases, data: { trace_count: 900 }, summary: null, workingHours: null } as never, "orders.csv", new Date(2025, 5, 2)).flat().join("");
    expect(f(["“Checked” named “Check”"], null)).toContain("The whole log, with “Checked” named “Check”.");
    expect(f(["only cases with channel “Broker”"], 2_000)).toContain("A part of the log: 900 of 2,000 cases, only cases with channel “Broker”.");
    expect(f([], null)).not.toMatch(/whole log|part of the log/);
  });
});

describe("what a target cannot change", () => {
  const opened = () => { const traces = orders(), cases = wholly(logCasesSlices(traces, NAMES)); return { traces, cases }; };
  it("approvals of one's own work are found once, and anew when other cases are still running", () => {
    const { traces, cases: { table, running } } = opened(), found = wholly(ownApprovalSlices(traces, table, running));
    expect(found).not.toBeNull();
    expect(wholly(ownApprovalSlices(traces, table, running))).toBe(found);
    const others = running.slice();
    expect(wholly(ownApprovalSlices(traces, table, others))).not.toBe(found);
    expect(wholly(ownApprovalSlices(traces, table, others))).toEqual(found);
  });
  it("the steps on the way to an end are those of the ends as they are now", () => {
    const board = ({ traces, cases: { table } }: ReturnType<typeof opened>, running: Uint8Array) =>
      wholly(endBoardSlices(table, running, endGrouping(table, running)!, wholly(groupingSlices(traces, table, attributeBreakdowns(traces), { measure: calendarSeconds, clock: UTC_CLOCK, duration: longDuration, since: null, running })), UTC_CLOCK, calendarSeconds));
    const log = opened(), first = board(log, log.cases.running);
    expect(first.told.length).toBeGreaterThan(0);
    expect(board(log, log.cases.running)).toEqual(first);
    // Half of the refused are not over: other ends, so other steps, the same as of a log never looked at before.
    const half = log.cases.running.slice();
    log.traces.forEach(({ events }, index) => { if (index % 2 && events.at(-1)!.activity === 4) half[index] = 1; });
    const now = board(log, half);
    expect(now).toEqual(board(opened(), half));
    expect(now).not.toEqual(first);
    expect(board(log, log.cases.running)).toEqual(first);
  });
});

describe("coming back to the list of cases", () => {
  it("knows of a log whether all was found of it once", () => {
    const traces = orders(), data = { dataset: "o.csv", trace_count: 900, event_count: 3_200, edges: [], variants: [], traces, activities: NAMES.map((name) => ({ name, count: 1, start_count: 0, end_count: 0 })) } as unknown as MineraExport;
    const work = reportFindingSlices({ data, traces, working: { on: false, text: "" }, map: null, mapNote: null } as unknown as ReportRequest);
    work.next();
    expect(foundBefore(traces)).toBe(false);
    wholly(work);
    expect(foundBefore(traces)).toBe(true);
    expect(foundBefore(orders())).toBe(false);
  });
});
