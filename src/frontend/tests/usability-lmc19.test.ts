import { describe, expect, it } from "vitest";
import { attributeBreakdowns, caseSpan, durationStandOuts, durationStandOutTable, otherCases, wholeLogCounts } from "../src/attribute-breakdown";
import { parseInstant } from "../src/log-clock";
import type { Trace } from "../src/types";

const ev = (activity: number, timestamp: string, attributes: Record<string, string> = {}) => ({ activity, timestamp, attributes });
const activities = ["Create", "Approve", "Ship"];

// 600 orders: Approve by Risk in every 4th (those take 5 days), Partner orders (every 3rd) take
// a day longer, the rest 2 days; Region (North in 2 of 5) changes nothing.
const log: Trace[] = Array.from({ length: 600 }, (_, index) => {
  const risk = index % 4 === 0, partner = index % 3 === 0;
  const region = index % 5 < 2 ? "North" : "South";
  const channel = partner ? "Partner" : "Web";
  const start = Date.UTC(2024, 2, 1, 9) + (index % 7) * 3_600_000;
  const days = (risk ? 5 : 2) + (partner ? 1 : 0) + (index % 5) * 0.05;
  const at = (ms: number) => new Date(ms).toISOString().replace("Z", "+00:00");
  return {
    case_id: `c${index}`,
    attributes: { Priority: index % 10 === 1 ? "high" : "normal" },
    events: [
      ev(0, at(start), { Team: "Sales", Region: region, Channel: channel }),
      ev(1, at(start + 3_600_000), { Team: risk ? "Risk" : "Finance", Region: region, Channel: channel }),
      ev(2, at(start + days * 86_400_000), { Team: "Sales", Region: region, Channel: channel }),
    ],
  };
}) as unknown as Trace[];

describe("times ending in their offset (round LM-C19)", () => {
  it("reads them as before", () => {
    expect(parseInstant("2024-03-01T10:00:00+02:00")).toBe(Date.UTC(2024, 2, 1, 8));
    expect(parseInstant("2024-03-01 10:00:00+02:00")).toBe(Date.UTC(2024, 2, 1, 8));
    expect(parseInstant("2024-03-01T10:00:00.123456Z")).toBe(Date.UTC(2024, 2, 1, 10, 0, 0, 123));
    expect(parseInstant("2024-03-01T10:00:00z")).toBe(Date.UTC(2024, 2, 1, 10));
    // No offset: UTC, as the backend reads it.
    expect(parseInstant("2024-03-01 10:00:00")).toBe(Date.UTC(2024, 2, 1, 10));
    expect(parseInstant("2024-03-01T10:00:00+0200")).toBe(Date.UTC(2024, 2, 1, 8));
    expect(parseInstant("not a time")).toBeNull();
  });
});

describe("Cases by attribute on big logs (round LM-C19)", () => {
  it("keeps each case's span once, and the breakdowns read the same", () => {
    const span = caseSpan(log[0])!;
    expect(span.last - span.first).toBe(6 * 86_400_000);
    expect(caseSpan(log[0])).toBe(span);
    const breakdowns = attributeBreakdowns(log);
    const channel = breakdowns.find((entry) => entry.key === "Channel")!;
    expect(channel).toMatchObject({ level: "event", perCase: true, cases: 600, events: 1800, distinct: 2 });
    expect(channel.values.map((row) => [row.label, row.cases, row.events])).toEqual([["Web", 400, 1200], ["Partner", 200, 600]]);
    const team = breakdowns.find((entry) => entry.key === "Team")!;
    expect(team.perCase).toBe(false);
    expect(team.values.map((row) => [row.label, row.cases, row.events])).toEqual([["Sales", 600, 1200], ["Finance", 450, 450], ["Risk", 150, 150]]);
    // Risk cases: 5 or 6 days (and the small spread).
    expect(team.values[2].median! / 86_400).toBeGreaterThan(5);
    const onApprove = attributeBreakdowns(log, { key: "Team", activity: 1 })[0];
    expect(onApprove.values.map((row) => [row.label, row.cases])).toEqual([["Finance", 450], ["Risk", 150]]);
    const priority = breakdowns.find((entry) => entry.key === "Priority")!;
    expect(priority).toMatchObject({ level: "case", cases: 600, events: 1800 });
    expect(priority.values.map((row) => [row.label, row.cases, row.events])).toEqual([["normal", 540, 1620], ["high", 60, 180]]);
  });
  it("counts the whole log as before", () => {
    const whole = wholeLogCounts(log, attributeBreakdowns(log));
    expect(whole.columns.get("event:Team")!.values.get("Sales")).toBe(600);
    expect(whole.columns.get("event:Team")!.values.get("Risk")).toBe(150);
    expect(whole.columns.get("case:Priority")!.values.get("high")).toBe(60);
    expect(whole.steps.get("Team")!.get(1)!.get("Risk")).toBe(150);
    expect(whole.steps.get("Team")!.get(0)!.get("Sales")).toBe(600);
  });
});

describe("values that go with longer or shorter cases (round LM-C19)", () => {
  const breakdowns = attributeBreakdowns(log);
  const found = durationStandOuts(log, breakdowns, activities);
  it("names the step's value and the channel, longer first, not the region", () => {
    const labels = found.map((item) => item.label);
    expect(labels[0]).toBe("Team “Risk” on “Approve”");
    expect(found[0]).toMatchObject({ step: 1, cases: 150, others: 450 });
    expect(found[0].median).toBeGreaterThan(found[0].othersMedian);
    expect(labels).toContain("Channel “Partner”");
    // Finance is every other approval, and Web every other channel: the same finding, not named again.
    expect(labels).not.toContain("Team “Finance” on “Approve”");
    expect(labels).not.toContain("Channel “Web”");
    // Risk is written on Approve only: named once, with its step.
    expect(labels).not.toContain("Team “Risk”");
    expect(found.some((item) => item.key === "Region")).toBe(false);
    // Longer ones before shorter ones.
    const longer = found.map((item) => item.median > item.othersMedian);
    expect(longer).toEqual([...longer].sort((a, b) => Number(b) - Number(a)));
  });
  it("the other cases' median is that of the cases without the value", () => {
    const risk = found[0];
    const others = log.filter((_, index) => index % 4 !== 0).map((trace) => { const span = caseSpan(trace)!; return (span.last - span.first) / 1000; }).sort((a, b) => a - b);
    expect(risk.othersMedian).toBe((others[224] + others[225]) / 2);
  });
  it("names nothing when every case takes about as long, or on a few cases", () => {
    const even = log.map((trace) => ({ ...trace, events: [trace.events[0], trace.events[1], { ...trace.events[2], timestamp: new Date(Date.parse(trace.events[0].timestamp) + 2 * 86_400_000).toISOString() }] })) as Trace[];
    expect(durationStandOuts(even, attributeBreakdowns(even), activities)).toEqual([]);
    const few = log.slice(0, 12);
    expect(durationStandOuts(few, attributeBreakdowns(few), activities)).toEqual([]);
  });
  it("downloads as a sheet in hours", () => {
    const sheet = durationStandOutTable(found);
    expect(sheet.columns.map((column) => column.header)).toEqual(["Value", "Cases with it", "Their median duration (hours)", "Other cases", "Their median duration (hours)", "Longer or shorter", "Compared with", "Where"]);
    const [first] = [...sheet.rows];
    // Round LM-C21: Approve is on every case, so Risk is compared with all the other cases.
    expect(first[6]).toBe("the other cases");
    expect(first[0]).toBe("Team “Risk” on “Approve”");
    expect(first[5]).toBe("longer");
    expect(first[2]).toBeCloseTo(found[0].median / 3600);
  });
});

describe("kept cases against the log's other cases (round LM-C19)", () => {
  it("subtracts the cases shown from the whole log's", () => {
    // 501 of 1,189 late cases had Risk, 894 of all 3,000: 393 of the other 1,811.
    expect(otherCases(501, 894, 1189, 3000)).toEqual({ cases: 393, of: 1811 });
    // Not a part of the log as opened: not said.
    expect(otherCases(10, 5, 20, 100)).toBeNull();
    expect(otherCases(10, 10, 100, 100)).toBeNull();
  });
});
