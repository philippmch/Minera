import { describe, expect, it } from "vitest";
import { attributeBreakdowns, breakdownTable, durationStandOuts, eventTimes, standOuts, waitStandOuts, waitStandOutTable, waitWords, wholeLogCounts } from "../src/attribute-breakdown";
import type { Trace } from "../src/types";

const ev = (activity: number, ms: number, attributes: Record<string, string> = {}) => ({ activity, timestamp: new Date(ms).toISOString().replace("Z", "+00:00"), attributes });
const activities = ["Create", "Check credit", "Approve", "Ship"];
const HOUR = 3_600_000;

// 900 orders. Approve is done by Risk (every 3rd), Finance or Back office (every 10th of the rest);
// Risk holds the order 36 hours once it approved. Partner orders (every 4th) wait 12 hours more
// after the credit check. Region changes nothing. Waits otherwise 2 to 6 hours.
const log: Trace[] = Array.from({ length: 900 }, (_, index) => {
  const risk = index % 3 === 0, partner = index % 4 === 0;
  const team = risk ? "Risk" : index % 10 === 1 ? "Back office" : "Finance";
  const base = { Region: index % 5 < 2 ? "North" : "South", Channel: partner ? "Partner" : "Web" };
  // 2 to 6 hours, spread alike over every team and channel.
  const jitter = (step: number) => (2 + (((index * 2_654_435_761 + step * 40_503) >>> 7) % 41) / 10) * HOUR;
  let at = Date.UTC(2024, 2, 1, 8) + (index % 11) * HOUR;
  const events = [ev(0, at, { ...base, Team: "Sales" })];
  at += jitter(1); events.push(ev(1, at, { ...base, Team: "Finance" }));
  at += jitter(2) + (partner ? 12 * HOUR : 0); events.push(ev(2, at, { ...base, Team: team }));
  at += jitter(3) + (risk ? 36 * HOUR : 0); events.push(ev(3, at, { ...base, Team: "Logistics" }));
  return { case_id: `c${index}`, events };
}) as unknown as Trace[];

describe("waits around one step by value (round LM-C20)", () => {
  it("reads each event's time once", () => {
    const times = eventTimes(log[0]);
    expect(times.length).toBe(4);
    expect(eventTimes(log[0])).toBe(times);
    expect(eventTimes({ case_id: "x", events: [{ activity: 0, timestamp: "not a time" }] } as unknown as Trace)[0]).toBeNaN();
  });
  it("shows the typical time before the step and to the next step per value", () => {
    const onApprove = attributeBreakdowns(log, { key: "Team", activity: 2 })[0];
    const risk = onApprove.values.find((row) => row.label === "Risk")!;
    const finance = onApprove.values.find((row) => row.label === "Finance")!;
    expect(risk.cases).toBe(300);
    // Risk holds the order 36 hours more after Approve; before it, the same as Finance.
    expect(risk.after! - finance.after!).toBeGreaterThan(30 * 3600);
    expect(Math.abs(risk.before! - finance.before!)).toBeLessThan(6 * 3600);
    // Not on the every-step view.
    expect(attributeBreakdowns(log).find((entry) => entry.key === "Team")!.values[0].after).toBeUndefined();
  });
  it("puts the waits in the step's sheet", () => {
    const onApprove = attributeBreakdowns(log, { key: "Team", activity: 2 })[0];
    const sheet = breakdownTable(onApprove, log.length, "Approve");
    expect(sheet.columns.slice(-2).map((column) => column.header)).toEqual(["Median time before Approve (hours)", "Median time from Approve to the next step (hours)"]);
    const row = [...sheet.rows].find((cells) => cells[0] === "Risk")!;
    expect(row[row.length - 1]).toBeCloseTo(onApprove.values.find((item) => item.label === "Risk")!.after! / 3600);
    expect(breakdownTable(onApprove, log.length).columns.length).toBe(6);
  });
});

describe("values that wait notably longer or shorter (round LM-C20)", () => {
  const breakdowns = attributeBreakdowns(log);
  const found = waitStandOuts(log, breakdowns, activities);
  it("names the team holding the order after Approve and the channel waiting before it", () => {
    expect(found.map((item) => [item.label, item.direction, item.step])).toEqual([
      ["Team “Risk” on “Approve”", "after", 2],
      ["Channel “Partner”", "before", 2],
    ]);
    expect(found[0]).toMatchObject({ cases: 300, others: 600, neighbour: 3, onStep: true });
    expect(found[0].median - found[0].othersMedian).toBeGreaterThan(30 * 3600);
    expect(found[1]).toMatchObject({ cases: 225, others: 675, neighbour: 1, onStep: false });
    expect(waitWords(found[0], activities)).toBe("from “Approve” to “Ship”");
    expect(waitWords(found[1], activities)).toBe("from “Check credit” to “Approve”");
    expect(waitWords({ step: 2, direction: "before", neighbour: null }, activities)).toBe("from the step before to “Approve”");
    expect(waitWords({ step: 2, direction: "after", neighbour: null }, activities)).toBe("from “Approve” to the next step");
  });
  it("does not name the values that only look quick beside them", () => {
    // Finance and Back office approvals are not quicker: Risk's are slower; Web is the other channel.
    const labels = found.map((item) => item.label);
    expect(labels).not.toContain("Team “Finance” on “Approve”");
    expect(labels).not.toContain("Team “Back office” on “Approve”");
    expect(labels).not.toContain("Channel “Web”");
    expect(found.some((item) => item.key === "Region")).toBe(false);
  });
  it("carries the row its Keep sends", () => {
    expect(found[0].row).toMatchObject({ label: "Risk", value: "Risk", cases: 300 });
    expect(found[1].row).toBe(breakdowns.find((entry) => entry.key === "Channel")!.values.find((row) => row.label === "Partner"));
  });
  it("names nothing when the waits do not differ, or on a few cases", () => {
    const even = log.map((trace) => ({ ...trace, events: trace.events.map((event, index) => ({ ...event, timestamp: new Date(Date.UTC(2024, 2, 1) + index * 5 * HOUR).toISOString() })) })) as Trace[];
    expect(waitStandOuts(even, attributeBreakdowns(even), activities)).toEqual([]);
    const few = log.slice(0, 15);
    expect(waitStandOuts(few, attributeBreakdowns(few), activities)).toEqual([]);
  });
  it("downloads as a sheet in hours", () => {
    const sheet = waitStandOutTable(found, activities);
    expect(sheet.columns.map((column) => column.header)).toEqual(["Value", "Wait", "Cases with it", "Their median wait (hours)", "Other cases", "Their median wait (hours)", "Longer or shorter", "Where"]);
    expect([...sheet.rows][0]).toEqual(["Team “Risk” on “Approve”", "from “Approve” to “Ship”", 300, found[0].median / 3600, 600, found[0].othersMedian / 3600, "longer", ""]);
  });
});

describe("one finding named once (round LM-C20)", () => {
  it("longer cases: Risk, not Finance and Back office beside it", () => {
    const labels = durationStandOuts(log, attributeBreakdowns(log), activities).map((item) => item.label);
    expect(labels).toContain("Team “Risk” on “Approve”");
    expect(labels).not.toContain("Team “Finance” on “Approve”");
    expect(labels).not.toContain("Team “Back office” on “Approve”");
  });
  it("a filtered view: the value more common, not its other half less common", () => {
    const whole = wholeLogCounts(log, attributeBreakdowns(log));
    // The slow cases: Risk's (and some others).
    const slow = log.filter((_, index) => index % 3 === 0 || index % 7 === 0);
    const found = standOuts(slow, attributeBreakdowns(slow), whole, activities);
    const labels = found.map((item) => item.label);
    expect(labels[0]).toBe("Team “Risk” on “Approve”");
    expect(found[0].row).toMatchObject({ value: "Risk" });
    // Risk is more common, so Finance and Back office are less: Finance (with Back office the rest) is still named,
    // as the two do not split the cases alone.
    // Channel splits into Partner and Web: one of them at most.
    expect(labels.filter((label) => label.startsWith("Channel")).length).toBeLessThanOrEqual(1);
  });
  it("two values that split the cases: the more common one", () => {
    const two = log.map((trace, index) => ({ ...trace, events: trace.events.map((event) => event.activity === 2 ? { ...event, attributes: { ...event.attributes, Team: index % 3 === 0 ? "Risk" : "Finance" } } : event) })) as Trace[];
    const whole = wholeLogCounts(two, attributeBreakdowns(two));
    const slow = two.filter((_, index) => index % 3 === 0 || index % 7 === 0);
    const labels = standOuts(slow, attributeBreakdowns(slow), whole, activities).map((item) => item.label);
    expect(labels).toContain("Team “Risk” on “Approve”");
    expect(labels).not.toContain("Team “Finance” on “Approve”");
  });
});
