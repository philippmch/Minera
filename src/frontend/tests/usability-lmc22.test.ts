import { describe, expect, it } from "vitest";
import { attributeBreakdowns, breakdownFilters, durationStandOuts, requestCaseIds, requestText, stepStandOuts, stepStandOutTable, type BreakdownFilterRequest } from "../src/attribute-breakdown";
import { describeFilters } from "../src/filter-summary";
import { parseBusinessHours, workingSeconds } from "../src/business-hours";
import type { Trace } from "../src/types";

const ev = (activity: number, ms: number) => ({ activity, timestamp: new Date(ms).toISOString().replace("Z", "+00:00") });
const activities = ["Create", "Check", "Escalate", "Ship", "Penalty", "Collect", "Pay"];
const HOUR = 3_600_000;

// 400 orders. Every 10th is escalated (3 days more), every 5th (not escalated) checked twice (a day more);
// the rest take about a day (a few minutes apart, so the medians are not ties).
const orders: Trace[] = Array.from({ length: 400 }, (_, index) => {
  const start = Date.UTC(2024, 0, 1) + index * 6 * HOUR;
  const escalate = index % 10 === 0, twice = !escalate && index % 5 === 0;
  const events = [ev(0, start), ev(1, start + 2 * HOUR)];
  let at = start + 2 * HOUR;
  if (twice) { at += 24 * HOUR; events.push(ev(1, at)); }
  if (escalate) { at += 72 * HOUR; events.push(ev(2, at)); }
  events.push(ev(3, at + 20 * HOUR + (index % 13) * 60_000));
  return { case_id: `o${index}`, events };
}) as unknown as Trace[];

describe("Steps that go with longer or shorter cases (round LM-C22)", () => {
  it("names a step only some cases go through, and a step taken more than once", () => {
    const found = stepStandOuts(orders, activities);
    const escalate = found.find((item) => item.kind === "through" && item.step === 2)!;
    expect(escalate).toMatchObject({ label: "through “Escalate”", cases: 40, others: 360 });
    expect(escalate.median / 3600).toBeGreaterThan(90);
    expect(escalate.othersMedian / 3600).toBeLessThan(50);
    expect(escalate.ids).toHaveLength(40);
    expect(escalate.ids[0]).toBe("o0");
    const again = found.find((item) => item.kind === "again")!;
    expect(again).toMatchObject({ label: "“Check” more than once", step: 1, cases: 40 });
    // Every case has Check: compared with all the other cases, so no "with".
    expect(again.among).toBeUndefined();
    // Longer first.
    expect(found.every((item) => item.median > item.othersMedian)).toBe(true);
    // Steps every case takes are not named.
    expect(found.some((item) => item.kind === "through" && (item.step === 0 || item.step === 3))).toBe(false);
  });

  it("compares a repeated step with the other cases that take it", () => {
    // Only the cases checked twice and half of the others are checked at all.
    const half = orders.map((trace, index) => index % 2 && index % 5 ? { ...trace, events: trace.events.filter((event) => event.activity !== 1) } : trace) as Trace[];
    const again = stepStandOuts(half, activities).find((item) => item.kind === "again");
    expect(again?.among).toBe("with “Check”");
    expect(again!.cases).toBe(40);
    expect(again!.cases + again!.others).toBe(half.filter((trace) => trace.events.some((event) => event.activity === 1)).length);
  });

  it("names a step through the same cases once, and leaves out one that is long only through another", () => {
    // Fines: 60 of 300 get a penalty, 40 of those are sent for collection (and take a year); the penalty
    // cases not collected take as long as the rest. Penalty and "Collect" share the long cases.
    const fines: Trace[] = Array.from({ length: 300 }, (_, index) => {
      const start = Date.UTC(2023, 0, 1) + index * 3 * HOUR;
      const penalty = index % 5 === 0, collect = penalty && index % 15 !== 0;
      const paidAfter = 10 * 24 * HOUR + (index % 17) * HOUR;
      const events = [ev(0, start)];
      if (penalty) events.push(ev(4, start + 2 * 24 * HOUR));
      if (collect) events.push(ev(5, start + 365 * 24 * HOUR + index * 60_000));
      else events.push(ev(6, start + paidAfter));
      return { case_id: `f${index}`, events };
    }) as unknown as Trace[];
    const found = stepStandOuts(fines, activities);
    const labels = found.map((item) => item.label);
    expect(labels[0]).toBe("ending with “Collect”");
    // Penalty cases are long only because most are collected.
    expect(labels).not.toContain("through “Penalty”");
    // Paying is the other side of being collected: one finding.
    expect(labels).not.toContain("through “Pay”");
    // Two steps on the very same cases: one line, the other named in it.
    const twin = fines.map((trace) => trace.events.some((event) => event.activity === 5)
      ? { ...trace, events: [...trace.events, { ...trace.events[trace.events.length - 1], activity: 3 }] } : trace) as Trace[];
    const merged = stepStandOuts(twin, activities);
    expect(merged.filter((item) => item.kind === "through" && item.median > item.othersMedian)).toHaveLength(1);
    expect(merged[0].also).toEqual(["through “Ship”"]);
  });

  it("counts working hours when asked", () => {
    const parsed = parseBusinessHours("Mon-Fri 09:00-17:00");
    if ("error" in parsed) throw new Error(parsed.error);
    const found = stepStandOuts(orders, activities, 5, workingSeconds(parsed.slots));
    const escalate = found.find((item) => item.label === "through “Escalate”")!;
    // Three calendar days are at most 24 working hours.
    expect(escalate.median - escalate.othersMedian).toBeLessThanOrEqual(24 * 3600 + 60);
  });

  it("keeps or leaves out the cases through a step by the activity filter, or by one more condition when that filter holds a column", () => {
    const row = { label: "Escalate", value: "Escalate", cases: 40, events: 0, median: null, mean: null };
    const request: BreakdownFilterRequest = { key: "concept:name", level: "event", keep: true, row, shown: orders, valueStep: 2 };
    expect(breakdownFilters(null, request).filters).toMatchObject({ attributeKey: "concept:name", attributeMode: "traces", keepAttributeValues: ["Escalate"] });
    expect(describeFilters(breakdownFilters(null, request).filters).join("; ")).toContain("cases with “Escalate”");
    const left = breakdownFilters(null, { ...request, keep: false }).filters;
    expect(left.removeAttributeValues).toEqual(["Escalate"]);
    expect(describeFilters(left).join("; ")).toContain("cases without “Escalate”");
    // Team already kept: the cases through Escalate are one more condition (round LM-C55; by id before).
    const { filters } = breakdownFilters({ attributeKey: "Team", attributeMode: "traces", keepAttributeValues: ["Risk"] }, request);
    expect(filters.keepAttributeValues).toEqual(["Risk"]);
    expect(filters.keepCaseIds).toBeUndefined();
    expect(filters.attributeConditions).toEqual([{ key: "concept:name", keep: ["Escalate"] }]);
    expect(describeFilters(filters)).toContain("cases with “Escalate”");
    expect(requestText(request)).toBe("cases through “Escalate”");
    expect(requestCaseIds(orders, request)).toEqual(stepStandOuts(orders, activities).find((item) => item.step === 2)!.ids);
  });

  it("lists the steps in a sheet", () => {
    const table = stepStandOutTable(stepStandOuts(orders, activities));
    const rows = [...table.rows];
    expect(table.name).toBe("Longer or shorter by step");
    expect(rows[0][0]).toBe("through “Escalate”");
    expect(rows[0][5]).toBe("longer");
    expect(rows[0][6]).toBe("the other cases");
  });

  it("names one value on two steps of the same cases once", () => {
    // The escalated orders only (all through Check and Escalate): Team Risk does both on half of them,
    // which then ship two days later.
    const teams = orders.filter((trace) => trace.events.some((event) => event.activity === 2)).map((trace, index) => {
      const risk = index % 2 === 0;
      return { ...trace, events: trace.events.map((event) => ({
        ...event, timestamp: event.activity === 3 && risk ? new Date(Date.parse(event.timestamp) + 48 * HOUR).toISOString().replace("Z", "+00:00") : event.timestamp,
        attributes: { Team: event.activity === 0 || event.activity === 3 ? "Sales" : risk ? "Risk" : "Finance" },
      })) };
    }) as unknown as Trace[];
    const found = durationStandOuts(teams, attributeBreakdowns(teams), activities);
    const risk = found.filter((item) => item.value === "Risk");
    expect(risk).toHaveLength(1);
    expect(risk[0].label).toBe("Team “Risk” on “Check”");
    expect(risk[0].also).toEqual(["Team “Risk” on “Escalate”"]);
  });
});
