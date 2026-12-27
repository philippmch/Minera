import { describe, expect, it } from "vitest";
import { mineFormEntries, type FilterOptions } from "../src/api";
import { attributeBreakdowns, breakdownFilters, dateWall, dueDateRows, dueDateTable } from "../src/attribute-breakdown";
import { describeFilters } from "../src/filter-summary";
import { withCarriedOptions } from "../src/filter-form-seed";
import { carriedFiltersOffer } from "../src/carry-filters";
import { hasActiveFilters } from "../src/app-logic";
import type { Trace } from "../src/types";

const encodeFilterOptions = (filters: FilterOptions) => new Map(mineFormEntries(filters));

const ev = (activity: number, timestamp: string, attributes: Record<string, string> = {}) => ({ activity, timestamp, attributes });

// Activities: 0 Create, 1 Approve, 2 Pay.
const teams: Trace[] = [
  { case_id: "c1", events: [ev(0, "2024-01-08T09:00:00+01:00", { Team: "North" }), ev(1, "2024-01-08T10:00:00+01:00", { Team: "South" }), ev(2, "2024-01-09T10:00:00+01:00", { Team: "North" })] },
  { case_id: "c2", events: [ev(0, "2024-01-08T09:00:00+01:00", { Team: "South" }), ev(1, "2024-01-08T11:00:00+01:00", { Team: "North" })] },
  { case_id: "c3", events: [ev(0, "2024-01-08T09:00:00+01:00", { Team: "North" }), ev(2, "2024-01-08T12:00:00+01:00", { Team: "South" })] },
] as unknown as Trace[];

describe("Keep or leave out by one step's value (round LM-C17)", () => {
  it("sends the step with the value, whole cases, and says it in words", () => {
    const [onApprove] = attributeBreakdowns(teams, { key: "Team", activity: 1 });
    const north = onApprove.values.find((row) => row.value === "North")!;
    expect(north.cases).toBe(1);
    const { filters } = breakdownFilters(null, { key: "Team", level: "event", keep: true, row: north, activity: "Approve" });
    expect(filters).toEqual({ attributeKey: "Team", attributeMode: "traces", attributeActivity: "Approve", keepAttributeValues: ["North"] });
    expect(describeFilters(filters)).toEqual(["only cases with Team “North” on “Approve”"]);
    const body = encodeFilterOptions(filters);
    expect(body.get("attribute_activity")).toBe("Approve");
    expect(body.get("attribute_mode")).toBe("traces");
    // Leaving out on a step says so too.
    const left = breakdownFilters(null, { key: "Team", level: "event", keep: false, row: north, activity: "Approve" }).filters;
    expect(describeFilters(left)).toEqual(["cases with Team “North” on “Approve” left out"]);
  });
  it("joins a second value on the same step, and replaces a filter on every step", () => {
    const [onApprove] = attributeBreakdowns(teams, { key: "Team", activity: 1 });
    const [north, south] = ["North", "South"].map((value) => onApprove.values.find((row) => row.value === value)!);
    const first = breakdownFilters(null, { key: "Team", level: "event", keep: true, row: north, activity: "Approve" }).filters;
    const second = breakdownFilters(first, { key: "Team", level: "event", keep: true, row: south, activity: "Approve" });
    expect(second.filters.keepAttributeValues).toEqual(["North", "South"]);
    expect(second.replaces).toBeNull();
    const everyStep = breakdownFilters(first, { key: "Team", level: "event", keep: true, row: south });
    expect(everyStep.replaces).toBe("Team on Approve");
    expect(everyStep.filters.attributeActivity).toBeUndefined();
    expect(everyStep.filters.keepAttributeValues).toEqual(["South"]);
  });
  it("keeps a first filter when a second column's value is kept: one more condition (round LM-C55; by id before)", () => {
    const [onApprove] = attributeBreakdowns(teams, { key: "Team", activity: 1 });
    const [onPay] = attributeBreakdowns(teams, { key: "Team", activity: 2 });
    const first = breakdownFilters(null, { key: "Team", level: "event", keep: false, row: onApprove.values.find((row) => row.value === "North")!, activity: "Approve", activityIndex: 1, shown: teams }).filters;
    // c2 is left out; the cases shown now are c1 and c3.
    const shown = teams.filter((trace) => trace.case_id !== "c2");
    const south = onPay.values.find((row) => row.value === "South")!;
    const second = breakdownFilters(first, { key: "Team", level: "event", keep: true, row: south, activity: "Pay", activityIndex: 2, shown });
    expect(second.replaces).toBeNull();
    // Round LM-C55: one more condition beside the first (was: the shown cases by id).
    expect(second.filters).toMatchObject({ attributeActivity: "Approve", removeAttributeValues: ["North"], attributeConditions: [{ key: "Team", activity: "Pay", keep: ["South"] }] });
    expect(second.filters.keepCaseIds).toBeUndefined();
    expect(describeFilters(second.filters)).toEqual(["cases with Team “North” on “Approve” left out", "only cases with Team “South” on “Pay”"]);
    // A third, on another step (any), is one more.
    const north = attributeBreakdowns(shown, { key: "Team" })[0].values.find((row) => row.value === "North")!;
    const third = breakdownFilters(second.filters, { key: "Team", level: "event", keep: true, row: north, shown: [teams[2]] });
    expect(third.filters.attributeConditions).toEqual([{ key: "Team", activity: "Pay", keep: ["South"] }, { key: "Team", keep: ["North"] }]);
    // Without the shown cases the old filter gives way, as before.
    expect(breakdownFilters(first, { key: "Team", level: "event", keep: true, row: south, activity: "Pay" }).replaces).toBe("Team on Approve");
  });
  it("lets an attribute filter typed in the form replace a carried one on another column", () => {
    const carried = { attributeKey: "Team", attributeMode: "traces" as const, attributeActivity: "Approve", keepAttributeValues: ["North"], topVariants: 3 };
    expect(withCarriedOptions({ attributeKey: "Channel", removeAttributeValues: ["Web"] }, carried))
      .toEqual({ attributeKey: "Channel", removeAttributeValues: ["Web"], topVariants: 3 });
    // The same column keeps what the form does not set.
    expect(withCarriedOptions({ topVariants: 5 }, carried)).toEqual({ ...carried, topVariants: 5 });
  });
  it("names a step a later log lacks", () => {
    const offer = carriedFiltersOffer({ from: "a.csv", filters: { attributeKey: "Team", attributeMode: "traces", attributeActivity: "Approve", keepAttributeValues: ["North"] } },
      { activities: ["Create", "Pay"], resources: [] });
    expect(offer.missing).toEqual(["has no activity “Approve”"]);
  });
});

const dueLog = (rows: Array<[string, string, string, string]>): Trace[] => rows.map(([id, start, end, due]) => ({
  case_id: id, attributes: { "Due date": due }, events: [ev(0, start), ev(2, end)],
})) as unknown as Trace[];

describe("A date column as each case's deadline (round LM-C17)", () => {
  it("reads a date's wall clock as written, a date alone until the end of its day", () => {
    expect(dateWall("14.03.2024")).toBe(Date.UTC(2024, 2, 15) - 1);
    expect(dateWall("2024-03-14")).toBe(Date.UTC(2024, 2, 15) - 1);
    expect(dateWall("2024-03-14 00:00:00")).toBe(Date.UTC(2024, 2, 15) - 1);
    expect(dateWall("2024-03-14T17:30:00+01:00")).toBe(Date.UTC(2024, 2, 14, 17, 30));
    expect(dateWall("03/14/2024")).toBe(Date.UTC(2024, 2, 15) - 1);
    expect(dateWall("14/03/2024", true)).toBe(Date.UTC(2024, 2, 15) - 1);
    expect(dateWall("n/a")).toBeNull();
    expect(dateWall("2024-13-01")).toBeNull();
  });
  it("counts the cases that ended by or after their date, on the log's clock", () => {
    const traces = dueLog([
      // Ends 23:30 Berlin time on the due day: met (in UTC it is 22:30, also met; the day is what counts).
      ["on time", "2024-03-01T09:00:00+01:00", "2024-03-14T23:30:00+01:00", "14.03.2024"],
      // Ends 00:30 Berlin time the next day: missed by half an hour, though in UTC it is still the 14th.
      ["just late", "2024-03-01T09:00:00+01:00", "2024-03-15T00:30:00+01:00", "14.03.2024"],
      ["late", "2024-03-01T09:00:00+01:00", "2024-03-20T12:00:00+01:00", "14.03.2024"],
      ["early", "2024-03-01T09:00:00+01:00", "2024-03-05T12:00:00+01:00", "14.03.2024"],
    ]);
    const entry = { key: "Due date", level: "case" as const, perCase: true, dates: true };
    const rows = dueDateRows(traces, entry)!;
    expect(rows.map((row) => [row.label, row.cases, row.picked!.ids])).toEqual([
      ["Ended by their Due date", 2, ["on time", "early"]],
      ["Ended after their Due date", 2, ["just late", "late"]],
    ]);
    // Typically late by the median of 30 minutes and 5 days 12 h past the end of the 14th.
    expect(rows[1].lateBy).toBe((1800 + (5 * 86400 + 12 * 3600)) / 2);
    const sheet = dueDateTable("Due date", rows, 4);
    expect(sheet.columns[0].header).toBe("Against Due date");
    expect([...sheet.rows][1][1]).toBe(2);
  });
  it("is not offered for dates before the cases start (a contract start), or dates that change within cases", () => {
    const starts = dueLog([
      ["a", "2024-03-01T09:00:00Z", "2024-03-02T09:00:00Z", "2023-01-01"],
      ["b", "2024-03-01T09:00:00Z", "2024-03-02T09:00:00Z", "2023-02-01"],
    ]);
    expect(dueDateRows(starts, { key: "Due date", level: "case", perCase: true, dates: true })).toBeNull();
    expect(dueDateRows(starts, { key: "Due date", level: "event", perCase: false, dates: true })).toBeNull();
  });
  it("keeps or leaves out the picked cases by what is true of them, else by id, in words", () => {
    const traces = dueLog([
      ["1", "2024-03-01T09:00:00Z", "2024-03-20T09:00:00Z", "2024-03-14"],
      ["2", "2024-03-01T09:00:00Z", "2024-03-02T09:00:00Z", "2024-03-14"],
    ]);
    const [, ended] = dueDateRows(traces, { key: "Due date", level: "case", perCase: true, dates: true })!;
    // Round LM-C234: the filters can say it themselves, for the next log too.
    const asRule = breakdownFilters({ topVariants: 4 }, { key: "Due date", level: "case", keep: true, row: ended }).filters;
    expect(asRule).toEqual({ topVariants: 4, caseConditions: [[{ kind: "gap", moment: { kind: "end" }, against: { kind: "column", name: "case:Due date" }, min: 0.001 }]] });
    expect(breakdownFilters(asRule, { key: "Due date", level: "case", keep: true, row: ended }).filters).toEqual(asRule);
    expect(describeFilters(asRule)).toContain("cases where the case ends after Due date");
    expect(describeFilters(breakdownFilters(null, { key: "Due date", level: "case", keep: false, row: ended }).filters)).toEqual(["cases where the case does not end after Due date"]);
    const late = { ...ended, picked: { ids: ended.picked!.ids, text: ended.picked!.text } };
    const kept = breakdownFilters({ topVariants: 4 }, { key: "Due date", level: "case", keep: true, row: late });
    expect(kept.filters).toEqual({ topVariants: 4, keepCaseIds: ["1"], keepCaseIdsText: "cases that ended after their Due date" });
    expect(describeFilters(kept.filters)).toContain("only cases that ended after their Due date (1)");
    expect(hasActiveFilters({ keepCaseIds: ["1"] })).toBe(true);
    expect(encodeFilterOptions(kept.filters).get("keep_case_ids_json")).toBe('["1"]');
    const left = breakdownFilters(null, { key: "Due date", level: "case", keep: false, row: late }).filters;
    expect(describeFilters(left)).toEqual(["cases that ended after their Due date left out (1)"]);
    // Another log is told the picked cases may not be its own.
    const offer = carriedFiltersOffer({ from: "march.csv", filters: kept.filters }, { activities: [], resources: [], dataset: "april.csv" });
    expect(offer.missing).toEqual(["may not hold the cases picked by their id in march.csv"]);
    expect(carriedFiltersOffer({ from: "march.csv", filters: kept.filters }, { activities: [], resources: [], dataset: "march.csv" }).missing).toEqual([]);
  });
});
