import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { caseEndings } from "../src/open-cases";
import { pathWaitReasons, stepEnding } from "../src/path-reasons";
import { EndingWhy, PathWhy } from "../src/components/PathWhy";
import type { MineraExport, Trace } from "../src/types";

const ev = (activity: number, ms: number) => ({ activity, timestamp: new Date(ms).toISOString().replace("Z", "+00:00") });
const HOUR = 3_600_000;
const START = Date.UTC(2024, 0, 1);
const activities = ["Create", "Escalate", "Notify", "Check", "Approve", "Ship", "Remind"];

// 200 orders, one every 8 hours: Create, Check an hour later, Approve two hours after that, Ship after
// Approve. Every 4th order is escalated right after Create (and the customer notified): those wait two
// days from Approve to Ship, the others 3 hours (+ a few minutes). Every 5th gets a reminder before Check,
// which changes nothing.
function orders(): Trace[] {
  return Array.from({ length: 200 }, (_, index) => {
    const start = START + index * 8 * HOUR;
    const escalated = index % 4 === 0, reminded = index % 5 === 0;
    const steps: Array<[number, number]> = [[0, start]];
    if (escalated) steps.push([1, start + 10 * 60_000], [2, start + 20 * 60_000]);
    if (reminded) steps.push([6, start + 30 * 60_000]);
    steps.push([3, start + HOUR], [4, start + 3 * HOUR]);
    steps.push([5, start + 3 * HOUR + (escalated ? 48 * HOUR : 3 * HOUR) + (index % 9) * 60_000]);
    return { case_id: `o${index}`, events: steps.map(([step, at]) => ev(step, at)) };
  }) as unknown as Trace[];
}

describe("Why a path of the Process map waits (round LM-C25)", () => {
  it("names the earlier step after which the path waits longer, and the step taken by the same cases in its line", () => {
    const reasons = pathWaitReasons(orders(), activities, 4, 5);
    expect(reasons).toHaveLength(1);
    const [escalate] = reasons;
    expect(escalate.name).toBe("Escalate");
    expect(escalate.kind).toBe("step");
    expect(escalate.also).toEqual(["after “Notify”"]);
    expect(escalate.times).toBe(50);
    expect(escalate.others).toBe(150);
    expect(escalate.median / 3600).toBeCloseTo(48.07, 1);
    expect(escalate.othersMedian / 3600).toBeCloseTo(3.07, 1);
    // Check comes right before Approve in every case (and the path's own steps are not reasons): never named.
    expect(reasons.map((reason) => reason.name)).not.toContain("Check");
  });

  it("names nothing for a path whose wait does not depend on the steps before, or with too few times", () => {
    expect(pathWaitReasons(orders(), activities, 3, 4)).toEqual([]);
    expect(pathWaitReasons(orders().slice(0, 15), activities, 4, 5)).toEqual([]);
  });

  it("leaves out a step that differs only through one named before it", () => {
    // Every escalated order is reminded too, and a third of the others: the reminded ones wait longer only through Escalate.
    const traces = orders().map((trace, index) => {
      const remind = index % 4 === 0 || index % 3 === 0;
      const events = trace.events.filter((event) => event.activity !== 6);
      if (remind) events.splice(1, 0, ev(6, Date.parse(events[0].timestamp) + 5 * 60_000));
      return { ...trace, events };
    }) as unknown as Trace[];
    const names = pathWaitReasons(traces, activities, 4, 5).map((reason) => [reason.name, ...(reason.also ?? [])]);
    expect(names).toEqual([["Escalate", "after “Notify”"]]);
  });

  it("names who did the path's first step, and of a case column's two values the one that tells", () => {
    // No escalations; Ann approves every third order and her approvals wait a day longer before Ship.
    // Partner orders (every other one) wait an extra 6 hours, Web orders do not: Web is only the other side of Partner.
    const traces = Array.from({ length: 240 }, (_, index) => {
      const start = START + index * 8 * HOUR;
      const ann = index % 3 === 0, partner = index % 2 === 0;
      const ship = start + 3 * HOUR + 3 * HOUR + (ann ? 24 * HOUR : 0) + (partner ? 6 * HOUR : 0) + (index % 7) * 60_000;
      return {
        case_id: `p${index}`, attributes: { Channel: partner ? "Partner" : "Web" },
        events: [ev(0, start), ev(3, start + HOUR), { ...ev(4, start + 3 * HOUR), resource: ann ? "Ann" : `Clerk ${index % 5}`, attributes: { Team: "Sales" } }, ev(5, ship)],
      };
    }) as unknown as Trace[];
    const reasons = pathWaitReasons(traces, activities, 4, 5);
    expect(reasons.map((reason) => reason.label)).toEqual(["Resource “Ann” on “Approve”", "Channel “Partner”"]);
    expect(reasons[0].ids).toHaveLength(80);
    expect(reasons[0].ids[0]).toBe("p0");
    expect(reasons[1]).toMatchObject({ kind: "value", level: "case", name: "Channel", value: "Partner", times: 120 });
    // Team is the same on every approval: nothing to compare.
    expect(reasons.some((reason) => reason.name === "Team")).toBe(false);
  });

  it("of a team holding its approvals, names that team, not the others that look quick beside it", () => {
    // Risk (a fifth) holds the orders it approves two days; Finance (half) and Back office ship them in 4-6 hours.
    const teams = ["Risk", "Finance", "Finance", "Back office", "Back office", "Finance", "Risk", "Finance", "Back office", "Finance"];
    const traces = Array.from({ length: 300 }, (_, index) => {
      const start = START + index * 8 * HOUR, team = teams[index % 10];
      return {
        case_id: `t${index}`,
        events: [ev(0, start), ev(3, start + HOUR), { ...ev(4, start + 3 * HOUR), attributes: { Team: team } }, ev(5, start + 3 * HOUR + (team === "Risk" ? 48 : 4) * HOUR + (index % 13) * 600_000)],
      };
    }) as unknown as Trace[];
    expect(pathWaitReasons(traces, activities, 4, 5).map((reason) => reason.short)).toEqual(["Team “Risk”"]);
  });

  it("counts working time when the map does", () => {
    const halved = (from: number, to: number) => (to - from) / 2000;
    const [escalate] = pathWaitReasons(orders(), activities, 4, 5, halved);
    expect(escalate.median / 3600).toBeCloseTo(24.03, 1);
  });
});

describe("How the cases ending at a step end, on the Process map (round LM-C25)", () => {
  // 100 cases Create, Check, Approve, Ship a day apart; 13 stopped at Check long before the log ends; the last 3 are still at Check.
  const traces = Array.from({ length: 100 }, (_, index) => {
    // The last 3 come in on the last day, ten minutes apart, and have not gone on from Check yet.
    const start = index >= 97 ? START + 99 * 24 * HOUR + (index - 97) * 10 * 60_000 : START + index * 24 * HOUR;
    const stops = index % 8 === 0 || index >= 97;
    const steps = stops ? [0, 3] : [0, 3, 4, 5];
    return { case_id: `c${index}`, events: steps.map((step, position) => ev(step, start + position * HOUR)) };
  }) as unknown as Trace[];
  const data = { activities: activities.map((name) => ({ name, count: 1, start_count: 0, end_count: 0 })), traces } as unknown as MineraExport;

  it("splits the cases ending at a step most cases go on from into those that stop early and those still running", () => {
    const ending = stepEnding(traces, 3, true, caseEndings(traces, activities))!;
    expect(ending).toEqual({ stopped: 13, open: 3 });
    expect(stepEnding(traces, 5, true, caseEndings(traces, activities))).toEqual({ stopped: 0, open: 0 });
  });

  it("says so in the details of the path to END", () => {
    const html = renderToStaticMarkup(createElement(EndingWhy, { cases: { data }, name: "Check", end: true, here: 16, withStep: 100 }));
    expect(html).toContain("Most cases go on from “Check”: only 16 of the 100 cases with it (16%) end here.");
    expect(html).toContain("13 of them stop long before the log ends");
    expect(html).toContain("3 were probably still running when the log ends");
    // A usual end says nothing.
    expect(renderToStaticMarkup(createElement(EndingWhy, { cases: { data }, name: "Ship", end: true, here: 85, withStep: 85 }))).toBe("");
  });

  it("explains a path's wait in its details, with Keep and Leave out", () => {
    const orderData = { activities: activities.map((name) => ({ name, count: 1, start_count: 0, end_count: 0 })), traces: orders() } as unknown as MineraExport;
    const html = renderToStaticMarkup(createElement(PathWhy, { cases: { data: orderData }, from: "Approve", to: "Ship", onFilter: () => {} }));
    expect(html).toContain("The wait depends on:");
    expect(html).toMatch(/After “Escalate” \(also after “Notify”\): typically <strong>2 days<\/strong> \(50 times\), otherwise 3\.1 hours/u);
    expect(html).toContain(">Keep<");
    expect(html).toContain(">Leave out<");
    expect(renderToStaticMarkup(createElement(PathWhy, { cases: { data: orderData }, from: "Check", to: "Approve" }))).toBe("");
  });
});
