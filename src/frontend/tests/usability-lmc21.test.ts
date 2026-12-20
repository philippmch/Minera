import { describe, expect, it } from "vitest";
import { attributeBreakdowns, breakdownTable, dueDateRows, durationStandOuts, durationStandOutTable, inWorkingHours, standOuts, waitStandOuts, waitStandOutTable, wholeLogCounts } from "../src/attribute-breakdown";
import { parseBusinessHours, workingSeconds } from "../src/business-hours";
import type { Trace } from "../src/types";

const ev = (activity: number, ms: number, attributes: Record<string, string> = {}) => ({ activity, timestamp: new Date(ms).toISOString().replace("Z", "+00:00"), attributes });
const activities = ["Create", "Check", "Ship"];
const HOUR = 3_600_000;
const parsed = parseBusinessHours("Mon-Fri 09:00-17:00");
if ("error" in parsed) throw new Error(parsed.error);
const working = workingSeconds(parsed.slots);

// 600 orders over 50 weeks. Partner orders (every 3rd) come in on Friday at 15:00 and are checked on
// Monday at 10:00: three working hours, but 67 hours on the calendar. Web orders come in on Tuesday
// at 10:00 and are checked at 13:00 (three hours either way). Then Team "Risk" (every 4th) ships two
// working days after the check, the others two working hours after it.
const log: Trace[] = Array.from({ length: 600 }, (_, index) => {
  const partner = index % 3 === 0, risk = index % 4 === 0;
  const week = Date.UTC(2024, 0, 1) + (index % 50) * 7 * 24 * HOUR; // a Monday
  const created = partner ? week + 4 * 24 * HOUR + 15 * HOUR : week + 24 * HOUR + 10 * HOUR;
  const checked = partner ? week + 7 * 24 * HOUR + 10 * HOUR : week + 24 * HOUR + 13 * HOUR;
  const shipped = checked + (risk ? 2 * 24 * HOUR : 2 * HOUR) + (index % 7) * 60_000;
  const base = { Channel: partner ? "Partner" : "Web", "Due date": new Date(created + 3 * 24 * HOUR).toISOString().slice(0, 10) };
  return { case_id: `c${index}`, events: [ev(0, created, { ...base, Team: "Sales" }), ev(1, checked, { ...base, Team: "Finance" }), ev(2, shipped, { ...base, Team: risk ? "Risk" : "Logistics" })] };
}) as unknown as Trace[];

describe("Cases by attribute in working hours (round LM-C21)", () => {
  it("counts each value's case durations in working hours when asked", () => {
    const onCalendar = attributeBreakdowns(log).find((entry) => entry.key === "Channel")!;
    const inWorking = attributeBreakdowns(log, { measure: working }).find((entry) => entry.key === "Channel")!;
    const partner = (entry: typeof onCalendar) => entry.values.find((row) => row.label === "Partner")!;
    // Partner's weekend counts on the calendar only.
    expect(partner(onCalendar).median! / 3600).toBeGreaterThan(60);
    expect(partner(inWorking).median! / 3600).toBeLessThan(6);
  });
  it("names the weekend as a longer wait on the calendar only", () => {
    const calendarWaits = waitStandOuts(log, attributeBreakdowns(log), activities);
    expect(calendarWaits.some((item) => item.label === "Channel “Partner”")).toBe(true);
    const breakdowns = attributeBreakdowns(log, { measure: working });
    const workingWaits = waitStandOuts(log, breakdowns, activities, 5, working);
    expect(workingWaits.some((item) => item.key === "Channel")).toBe(false);
    // Risk's two working days stay.
    const risk = workingWaits.find((item) => item.label === "Team “Risk” on “Ship”")!;
    expect(risk.median / 3600).toBeCloseTo(16, 0);
    expect(risk.othersMedian / 3600).toBeCloseTo(2, 0);
  });
  it("names the longer cases by working time", () => {
    const onCalendar = durationStandOuts(log, attributeBreakdowns(log), activities);
    expect(onCalendar.some((item) => item.label === "Channel “Partner”")).toBe(true);
    const breakdowns = attributeBreakdowns(log, { measure: working });
    const found = durationStandOuts(log, breakdowns, activities, 5, working);
    expect(found.some((item) => item.key === "Channel")).toBe(false);
    expect(found[0]).toMatchObject({ label: "Team “Risk” on “Ship”", cases: 150 });
  });
  it("reads one step's waits in working hours", () => {
    const onCheck = attributeBreakdowns(log, { key: "Channel", activity: 1, measure: working })[0];
    const partner = onCheck.values.find((row) => row.label === "Partner")!;
    expect(partner.before! / 3600).toBeCloseTo(3, 5);
    expect(attributeBreakdowns(log, { key: "Channel", activity: 1 })[0].values.find((row) => row.label === "Partner")!.before! / 3600).toBeCloseTo(67, 5);
  });
  it("keeps the time past a due date on the calendar", () => {
    const entry = attributeBreakdowns(log, { measure: working }).find((item) => item.key === "Due date")!;
    const rows = dueDateRows(log, entry, working)!;
    const calendarRows = dueDateRows(log, entry)!;
    expect(rows[1].lateBy).toBe(calendarRows[1].lateBy);
    expect(rows[1].median!).toBeLessThan(calendarRows[1].median!);
  });
  it("says so in the sheets' headers", () => {
    const entry = attributeBreakdowns(log, { measure: working }).find((item) => item.key === "Channel")!;
    expect(inWorkingHours(breakdownTable(entry, log.length)).columns.map((column) => column.header)).toContain("Median case duration (working hours)");
    const breakdowns = attributeBreakdowns(log, { measure: working });
    expect(inWorkingHours(durationStandOutTable(durationStandOuts(log, breakdowns, activities, 5, working))).columns[2].header).toBe("Their median duration (working hours)");
    expect(inWorkingHours(waitStandOutTable(waitStandOuts(log, breakdowns, activities, 5, working), activities)).columns[3].header).toBe("Their median wait (working hours)");
    expect(inWorkingHours({ name: "x", columns: [{ header: "Median time past the date (hours)", kind: "hours" }], rows: [] }).columns[0].header).toBe("Median time past the date (hours)");
  });
});

describe("one gap named once when waits gather on a few values (round LM-C21)", () => {
  // Three channels; Web waits 8 hours before Ship, Mail and Phone 4 (as working hours fall on whole
  // hours); Mail has the most cases, Web more than Phone: Mail lies as far below the rest (8 hours) as
  // Web lies above it (4 hours).
  const even: Trace[] = Array.from({ length: 900 }, (_, index) => {
    const channel = index % 90 < 31 ? "Mail" : index % 90 < 61 ? "Web" : "Phone";
    const start = Date.UTC(2024, 2, 4, 9) + (index % 40) * 24 * HOUR;
    const shipped = start + HOUR + (channel === "Web" ? 8 : 4) * HOUR;
    return { case_id: `e${index}`, events: [ev(0, start, { Channel: channel }), ev(1, start + HOUR, { Channel: channel }), ev(2, shipped, { Channel: channel })] };
  }) as unknown as Trace[];
  it("names the value that splits the cases, not the two on the other side", () => {
    const found = waitStandOuts(even, attributeBreakdowns(even), activities);
    expect(found.map((item) => item.label)).toEqual(["Channel “Web”"]);
    expect(durationStandOuts(even, attributeBreakdowns(even), activities).map((item) => item.label)).toEqual(["Channel “Web”"]);
  });
});

describe("a case attribute read on one step (round LM-C21)", () => {
  // XES-style: the channel is a trace attribute. Partner cases wait 10 hours before Approve.
  const cases: Trace[] = Array.from({ length: 300 }, (_, index) => {
    const partner = index % 3 === 0;
    const start = Date.UTC(2024, 2, 4, 9) + index * HOUR;
    const events = [ev(0, start), ev(1, start + 2 * HOUR + (partner ? 10 * HOUR : 0)), ev(2, start + 5 * HOUR + (partner ? 10 * HOUR : 0))];
    // Every 10th case skips the last step.
    return { case_id: `t${index}`, attributes: { channel: partner ? "Partner" : "Web" }, events: index % 10 === 9 ? events.slice(0, 2) : events };
  }) as unknown as Trace[];
  it("lists every step of the case attribute", async () => {
    const { columnSteps } = await import("../src/attribute-breakdown");
    expect(columnSteps(cases, "channel", "case")).toEqual([{ activity: 0, events: 300 }, { activity: 1, events: 300 }, { activity: 2, events: 270 }]);
  });
  it("counts the cases with the step and the waits around it per value", () => {
    const onCheck = attributeBreakdowns(cases, { key: "channel", activity: 1 })[0];
    expect(onCheck.level).toBe("case");
    const partner = onCheck.values.find((row) => row.label === "Partner")!, web = onCheck.values.find((row) => row.label === "Web")!;
    expect(partner).toMatchObject({ cases: 100, events: 100 });
    expect(partner.before! / 3600).toBeCloseTo(12, 5);
    expect(web.before! / 3600).toBeCloseTo(2, 5);
    expect(web.after! / 3600).toBeCloseTo(3, 5);
    const onShip = attributeBreakdowns(cases, { key: "channel", activity: 2 })[0];
    expect(onShip.cases).toBe(270);
    // Not on the every-step view.
    expect(attributeBreakdowns(cases)[0].values[0].before).toBeUndefined();
  });
});

describe("what a Leave out took away is not named as a stand-out (round LM-C21)", () => {
  // 600 orders: Approve by Risk (every 3rd), Finance or Back office; Region North for every 4th order;
  // Partner orders (every 5th) are mostly Risk's.
  const orders: Trace[] = Array.from({ length: 600 }, (_, index) => {
    const team = index % 3 === 0 ? "Risk" : index % 7 === 1 ? "Back office" : "Finance";
    const base = { Region: index % 4 === 0 ? "North" : "South" };
    const start = Date.UTC(2024, 2, 4, 9) + index * HOUR;
    return { case_id: `o${index}`, events: [ev(0, start, { ...base, Team: "Sales" }), ev(1, start + HOUR, { ...base, Team: team }), ev(2, start + 3 * HOUR, { ...base, Team: "Logistics" })] };
  }) as unknown as Trace[];
  const whole = wholeLogCounts(orders, attributeBreakdowns(orders));
  it("drops the other teams on the step left out, keeps a real difference", () => {
    const withoutRisk = orders.filter((trace) => trace.events[1].attributes!.Team !== "Risk");
    const found = standOuts(withoutRisk, attributeBreakdowns(withoutRisk), whole, activities);
    expect(found.some((item) => item.key === "Team")).toBe(false);
  });
  it("still names a value whose cases all fall in a set kept by another column", () => {
    // Keep North: every North case is here, but the Region column is what was kept, so it is not named;
    // Team values keep their shares.
    const north = orders.filter((trace) => trace.events[0].attributes!.Region === "North");
    const found = standOuts(north, attributeBreakdowns(north), whole, activities);
    expect(found.some((item) => item.key === "Region")).toBe(false);
    // Risk approves every 3rd order and every 4th order is North: Risk is on 1 in 3 North orders too.
    expect(found.some((item) => item.label === "Team “Risk” on “Check”")).toBe(false);
    // A filter by another column: the slow cases (ids) keep Risk's approvals more often.
    const slow = orders.filter((_, index) => index % 3 === 0 || index % 10 === 1);
    const named = standOuts(slow, attributeBreakdowns(slow), whole, activities);
    expect(named.some((item) => item.label === "Team “Risk” on “Check”")).toBe(true);
  });
});

describe("values on a step some cases skip (round LM-C21)", () => {
  // 400 cases; 60 go through "Escalate" (and take 10 days instead of 1). On Escalate, group "Night"
  // (20 cases) takes 20 days, "Day" (40) 5 days. Deadline and Planned end are written alike.
  const cases: Trace[] = Array.from({ length: 400 }, (_, index) => {
    const escalated = index < 60, night = index < 20;
    const days = night ? 20 : escalated ? 5 : 1;
    const start = Date.UTC(2024, 0, 1, 9) + index * HOUR, end = start + days * 24 * HOUR + (index % 9) * HOUR;
    const month = index % 2 ? "2024-03-15" : "2024-05-15";
    const attributes = { deadline: month, planned: month };
    const events = escalated ? [ev(0, start), ev(1, start + HOUR, { group: night ? "Night" : "Day" }), ev(2, end)] : [ev(0, start), ev(2, end)];
    return { case_id: `s${index}`, attributes, events };
  }) as unknown as Trace[];
  const steps = ["Open", "Escalate", "Close"];
  it("compares a value on the step with the other cases that have the step", () => {
    const found = durationStandOuts(cases, attributeBreakdowns(cases), steps);
    // The group is written on Escalate only (one value per case): read against the cases with a group.
    const night = found.find((item) => item.label === "group “Night”")!;
    expect(night).toMatchObject({ cases: 20, others: 40, among: "with a group" });
    expect(night.othersMedian / 86400).toBeCloseTo(5, 0);
    // "Day" is quicker than Night but slower than the cases without a group: not named for having one.
    expect(found.some((item) => item.label === "group “Day”")).toBe(false);
    // A group that changes within cases is read on the step, against the other cases with the step.
    const varying = cases.map((trace, index) => index < 60 ? { ...trace, events: [...trace.events.slice(0, 2), { ...trace.events[1], attributes: { group: "Review" } }, trace.events[2]] } as Trace : trace);
    const onStep = durationStandOuts(varying, attributeBreakdowns(varying), steps);
    expect(onStep.find((item) => item.label === "group “Night” on “Escalate”")).toMatchObject({ cases: 20, others: 40, among: "with “Escalate”" });
  });
  it("names two columns with the same cases once", () => {
    const halves: Trace[] = cases.map((trace, index) => ({ ...trace, attributes: { deadline: index % 2 ? "early" : "late", planned: index % 2 ? "early" : "late" }, events: trace.events.map((event, at) => at === trace.events.length - 1 ? { ...event, timestamp: new Date(Date.parse(event.timestamp) + (index % 2 ? 0 : 3 * 24 * HOUR)).toISOString() } : event) }) as Trace);
    const found = durationStandOuts(halves, attributeBreakdowns(halves), steps);
    const late = found.filter((item) => item.label.includes("“late”"));
    expect(late.length).toBe(1);
    expect(late[0].also).toEqual([late[0].key === "deadline" ? "planned “late”" : "deadline “late”"]);
    expect([...durationStandOutTable(found).rows].map((cells) => cells[0])).toContain(`${late[0].label} (also ${late[0].also![0]})`);
  });
});
