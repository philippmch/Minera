import { describe, expect, it } from "vitest";
import { attributeBreakdowns, breakdownTable, dueDateRows, dueDateTable, standOuts, wholeCases, wholeLogCounts } from "../src/attribute-breakdown";
import type { Trace } from "../src/types";

const ev = (activity: number, timestamp: string, attributes: Record<string, string> = {}) => ({ activity, timestamp, attributes });

// Activities: 0 Create, 1 Approve, 2 Ship. 40 cases: Approve by Risk in every 4th case; those (and only those) end late.
const log: Trace[] = Array.from({ length: 40 }, (_, index) => {
  const risk = index % 4 === 0;
  const region = index % 2 === 0 ? "North" : "South";
  const amount = `${100 + index * 10}.50`;
  const end = risk ? "2024-03-08T10:00:00+01:00" : "2024-03-02T10:00:00+01:00";
  return {
    case_id: `c${index}`,
    attributes: { Amount: amount },
    events: [
      ev(0, "2024-03-01T09:00:00+01:00", { Team: "Sales", Region: region, Due: "05.03.2024" }),
      ev(1, "2024-03-01T12:00:00+01:00", { Team: risk ? "Risk" : "Finance", Region: region, Due: "05.03.2024" }),
      ev(2, end, { Team: "Sales", Region: region, Due: "05.03.2024" }),
    ],
  };
}) as unknown as Trace[];
// Dates need more than 12 different values to be read as dates: each case its own due day in March.
log.forEach((trace, index) => { for (const event of trace.events) event.attributes!.Due = `${String((index % 28) + 1).padStart(2, "0")}.03.2024`; });
const activities = ["Create", "Approve", "Ship"];

describe("a filtered view against the whole log (round LM-C18)", () => {
  const whole = wholeLogCounts(log, attributeBreakdowns(log));
  it("counts the whole log's cases per value, per step and per range", () => {
    expect(whole.cases).toBe(40);
    expect(whole.columns.get("event:Region")!.values.get("North")).toBe(20);
    expect(whole.columns.get("event:Region")!.perCase).toBe(true);
    // Team changes within cases: counted per step too.
    expect(whole.steps.get("Team")!.get(1)!.get("Risk")).toBe(10);
    expect(whole.steps.has("Region")).toBe(false);
  });
  it("names the values far more common among the kept cases, not the value kept", () => {
    // The late ones: Risk approved every one of them.
    const late = log.filter((_, index) => index % 4 === 0 || index === 1 || index === 3);
    const breakdowns = attributeBreakdowns(late);
    const found = standOuts(late, breakdowns, whole, activities);
    const risk = found.find((item) => item.label === "Team “Risk” on “Approve”")!;
    expect(risk).toMatchObject({ step: 1, cases: 10, wholeCases: 10 });
    expect(risk.share).toBeCloseTo(10 / 12);
    expect(risk.wholeShare).toBeCloseTo(0.25);
    // Risk is written on Approve only: named once, with its step.
    expect(found.some((item) => item.label === "Team “Risk”")).toBe(false);
    // More common first. Round LM-C20: Finance on Approve is the other half of the same finding (Risk or
    // Finance approves every case), so it is not named again.
    expect(found[0].share).toBeGreaterThan(found[0].wholeShare);
    expect(found.some((item) => item.label === "Team “Finance” on “Approve”")).toBe(false);
    // Region is evenly spread: not named.
    expect(found.some((item) => item.key === "Region")).toBe(false);
    // Kept on Risk itself: every case shown has it, so it is not named.
    const risky = log.filter((_, index) => index % 4 === 0);
    expect(standOuts(risky, attributeBreakdowns(risky), whole, activities).some((item) => item.label.includes("“Risk” on"))).toBe(false);
  });
  it("names nothing on a random half, nor on the whole log itself", () => {
    const half = log.filter((_, index) => index < 20);
    expect(standOuts(half, attributeBreakdowns(half), whole, activities).filter((item) => item.key === "Team" || item.key === "Region")).toEqual([]);
    expect(standOuts(log, attributeBreakdowns(log), whole, activities)).toEqual([]);
  });
  it("gives each row its cases in the whole log: values, steps, ranges and the due date check", () => {
    const late = log.filter((_, index) => index % 4 === 0);
    const breakdowns = attributeBreakdowns(late);
    const region = breakdowns.find((entry) => entry.key === "Region")!;
    expect(wholeCases(whole, region, region.values.find((row) => row.value === "North")!)).toBe(20);
    const [onApprove] = attributeBreakdowns(late, { key: "Team", activity: 1 });
    expect(wholeCases(whole, onApprove, onApprove.values[0], 1)).toBe(10);
    // A range of a case attribute sums the whole log's values in it (a bigger part, to have ranges and months).
    const part = log.filter((_, index) => index < 30);
    const parts = attributeBreakdowns(part);
    const amount = parts.find((entry) => entry.key === "Amount")!;
    expect(amount.values[0].band).toBeDefined();
    const band = amount.values[0].band!;
    const inBand = log.filter((trace) => { const value = Number(trace.attributes!.Amount); return value >= band.min && value <= band.max; }).length;
    expect(wholeCases(whole, amount, amount.values[0])).toBe(inBand);
    // A month of due dates (one per case) sums the whole log's dates in it.
    const due = parts.find((entry) => entry.key === "Due")!;
    expect(due.datePeriod).toBe("month");
    expect(wholeCases(whole, due, due.values[0])).toBe(40);
    // A range of a column that changes within cases is not known exactly.
    const step = { key: "Team", level: "event" as const };
    expect(wholeCases(whole, step, { ...onApprove.values[0], band: { min: 1, max: 2 } })).toBeNull();
    // The due check counts the whole log's cases by and after their date.
    const rows = dueDateRows(part, due)!;
    const wholeRows = dueDateRows(log, attributeBreakdowns(log).find((entry) => entry.key === "Due")!)!;
    expect(wholeCases(whole, due, rows[1])).toBe(wholeRows[1].cases);
    expect(wholeCases(whole, due, rows[0])).toBe(wholeRows[0].cases);
  });
  it("adds the whole log's cases and share to Copy and Excel", () => {
    const late = log.filter((_, index) => index % 4 === 0);
    const region = attributeBreakdowns(late).find((entry) => entry.key === "Region")!;
    const sheet = breakdownTable(region, late.length, null, { cases: whole.cases, count: (row) => wholeCases(whole, region, row) });
    expect(sheet.columns.map((column) => column.header)).toEqual(["Region", "Cases", "Share of cases", "Cases in the whole log", "Share of all cases", "Events", "Median case duration (hours)", "Mean case duration (hours)"]);
    expect([...sheet.rows][0].slice(0, 5)).toEqual(["North", 10, 1, 20, 0.5]);
    // Without the whole log, the sheet is as before.
    expect(breakdownTable(region, late.length).columns).toHaveLength(6);
    const part = log.filter((_, index) => index < 30);
    const due = attributeBreakdowns(part).find((entry) => entry.key === "Due")!;
    const dueSheet = dueDateTable("Due", dueDateRows(part, due)!, part.length, { cases: 40, count: (row) => wholeCases(whole, due, row) });
    expect(dueSheet.columns[3].header).toBe("Cases in the whole log");
  });
});

import { mergeSavedFilters, readSavedFilters, readSavedFiltersFile, savedFiltersFile, withSavedFilterNote, SAVED_FILTER_NOTE_LIMIT } from "../src/saved-filters";

describe("a note on what a saved set is for (round LM-C18)", () => {
  const set = { name: "Late, Risk approved", filters: { keepCaseIds: ["c1"] }, from: "orders.csv", saved: "2026-12-20T10:00:00Z" };
  it("keeps, changes and removes a note, and carries it in the file", () => {
    const noted = withSavedFilterNote([set], "late, risk approved", "  monthly report for the board  ");
    expect(noted[0].note).toBe("monthly report for the board");
    const back = readSavedFiltersFile(savedFiltersFile(noted));
    expect("sets" in back && back.sets[0].note).toBe("monthly report for the board");
    expect(withSavedFilterNote(noted, set.name, " ")[0]).not.toHaveProperty("note");
    // Kept in the browser: an overlong note is cut, a note that is not text is dropped.
    expect(readSavedFilters(JSON.stringify([{ ...set, note: "x".repeat(400) }]))[0].note).toHaveLength(SAVED_FILTER_NOTE_LIMIT);
    expect(readSavedFilters(JSON.stringify([{ ...set, note: 3 }]))[0]).not.toHaveProperty("note");
  });
  it("takes a file's note for a set kept here with the same filters and none", () => {
    const merged = mergeSavedFilters([set], [{ ...set, note: "for Anna's review" }]);
    expect(merged.same).toEqual([set.name]);
    expect(merged.sets[0].note).toBe("for Anna's review");
    // A note kept here stays.
    expect(mergeSavedFilters([{ ...set, note: "mine" }], [{ ...set, note: "theirs" }]).sets[0].note).toBe("mine");
  });
});
