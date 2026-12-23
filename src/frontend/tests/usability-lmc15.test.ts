import { describe, expect, it } from "vitest";
import {
  findSavedFilters, readSavedFilters, savableFilters, savedFiltersOrigin, suggestedFilterName, withSavedFilters, withoutSavedFilters,
  SAVED_FILTERS_LIMIT, type SavedFilterSet,
} from "../src/saved-filters";

const set = (name: string, filters: SavedFilterSet["filters"] = { removeActivities: ["Invoice"] }): SavedFilterSet =>
  ({ name, filters, from: "orders.csv", saved: "2026-12-20T10:00:00.000Z" });

describe("Saved filter sets (round LM-C15)", () => {
  it("reads kept sets and leaves out anything unreadable", () => {
    expect(readSavedFilters(null)).toEqual([]);
    expect(readSavedFilters("not json")).toEqual([]);
    expect(readSavedFilters("{}")).toEqual([]);
    const raw = JSON.stringify([set(" Monthly "), { name: "", filters: {} }, { name: "x" }, { name: "y", filters: [] }, "z", { name: "Old", filters: { topVariants: 3 } }]);
    const sets = readSavedFilters(raw);
    expect(sets.map((entry) => entry.name)).toEqual(["Monthly", "Old"]);
    expect(sets[1]).toEqual({ name: "Old", filters: { topVariants: 3 }, from: "", saved: "" });
  });
  it("puts a new set first, replaces one of the same name and keeps at most the limit", () => {
    let sets = withSavedFilters([], set("Monthly"));
    sets = withSavedFilters(sets, set("North only", { keepResources: ["R1"] }));
    expect(sets.map((entry) => entry.name)).toEqual(["North only", "Monthly"]);
    sets = withSavedFilters(sets, set("  monthly ", { topVariants: 5 }));
    expect(sets.map((entry) => entry.name)).toEqual(["monthly", "North only"]);
    expect(findSavedFilters(sets, "MONTHLY")?.filters).toEqual({ topVariants: 5 });
    expect(withoutSavedFilters(sets, "Monthly").map((entry) => entry.name)).toEqual(["North only"]);
    for (let i = 0; i < SAVED_FILTERS_LIMIT + 5; i++) sets = withSavedFilters(sets, set(`Set ${i}`));
    expect(sets).toHaveLength(SAVED_FILTERS_LIMIT);
    expect(sets[0].name).toBe(`Set ${SAVED_FILTERS_LIMIT + 4}`);
  });
  it("offers to save only when a filter or setting applies", () => {
    expect(savableFilters(null)).toBe(false);
    expect(savableFilters({})).toBe(false);
    expect(savableFilters({ removeActivities: ["Invoice"] })).toBe(true);
    expect(savableFilters({ timeFrom: "2023-07-01T00:00", timeMode: "traces_intersecting" })).toBe(true);
  });
  it("suggests a name from the filters in words, shortened and unique", () => {
    expect(suggestedFilterName({ topVariants: 5 })).toBe("The 5 most common variants");
    const long = suggestedFilterName({ timeFrom: "2023-07-01T00:00", timeTo: "2023-09-30T23:59:59", timeMode: "traces_intersecting", removeActivities: ["Invoice"], caseDurationMin: 86400 });
    expect(long.length).toBeLessThanOrEqual(61);
    expect(long.endsWith("…")).toBe(true);
    expect(long.startsWith("Cases touching July to September 2023")).toBe(true);
    expect(suggestedFilterName({ topVariants: 5 }, [set("The 5 most common variants")])).toBe("The 5 most common variants (2)");
  });
  it("says where and when a set was saved", () => {
    expect(savedFiltersOrigin(set("A"))).toBe("saved from orders.csv on 20 Dec 2026");
    expect(savedFiltersOrigin({ ...set("A"), from: "", saved: "" })).toBe("saved");
  });
});

import { attributeBreakdowns, breakdownFilters, breakdownTable } from "../src/attribute-breakdown";
import { describeFilters } from "../src/filter-summary";
import type { Trace } from "../src/types";

const ev = (timestamp: string, attributes: Record<string, string>) => ({ activity: 0, timestamp, attributes });
const tr = (id: string, hours: number, attributes: Record<string, string>, perEvent: Array<Record<string, string>> = [{}, {}], caseAttributes?: Record<string, string>) => ({
  case_id: id,
  attributes: caseAttributes,
  events: perEvent.map((extra, index) => ev(new Date(Date.UTC(2024, 0, 1) + (index === 0 ? 0 : hours * 3_600_000)).toISOString(), { ...attributes, ...extra })),
}) as unknown as Trace;

describe("Cases by attribute (round LM-C15)", () => {
  const traces = [
    tr("a", 2, { Region: "North" }, [{ Team: "Sales" }, { Team: "Finance" }], { Priority: "high" }),
    tr("b", 4, { Region: "North" }, [{ Team: "Sales" }, { Team: "Sales" }], { Priority: "low" }),
    tr("c", 10, { Region: "South" }, [{ Team: "Finance" }, { Team: "Finance" }]),
  ];
  it("counts cases, events and durations per value, per case and per event", () => {
    const all = attributeBreakdowns(traces);
    const region = all.find((entry) => entry.key === "Region")!;
    expect(region).toMatchObject({ level: "event", perCase: true, cases: 3, events: 6, distinct: 2, numeric: false, more: null });
    expect(region.values.map((row) => [row.label, row.cases, row.events, row.median, row.mean])).toEqual([
      ["North", 2, 4, 3 * 3600, 3 * 3600], ["South", 1, 2, 10 * 3600, 10 * 3600],
    ]);
    const team = all.find((entry) => entry.key === "Team")!;
    expect(team.perCase).toBe(false);
    expect(team.values.map((row) => [row.label, row.cases, row.events])).toEqual([["Finance", 2, 3], ["Sales", 2, 3]]);
    const priority = all.find((entry) => entry.key === "Priority")!;
    expect(priority).toMatchObject({ level: "case", perCase: true, cases: 2 });
    expect(priority.values.map((row) => [row.label, row.cases, row.events])).toEqual([["high", 1, 2], ["low", 1, 2]]);
  });
  it("bands numbers with many values so each band keeps exactly its cases, and leaves ids and free text unlisted", () => {
    const many = Array.from({ length: 100 }, (_, i) => tr(`c${i}`, i + 1, { Amount: (i * 10 + 0.5).toFixed(2), "Order No": String(5000 + i), Note: `text ${i}` }));
    const all = attributeBreakdowns(many);
    const amount = all.find((entry) => entry.key === "Amount")!;
    expect(amount.numeric).toBe(true);
    expect(amount.values.map((row) => [row.label, row.cases])).toEqual([
      // Round LM-C125: at round numbers.
      ["under 200", 20], ["200 – 400", 20], ["400 – 600", 20], ["600 – 800", 20], ["800 or more", 20],
    ]);
    expect(amount.values[0].band).toEqual({ min: 0.5, max: 190.5, below: 200 });
    expect(amount.values[0].median).toBe(10.5 * 3600);
    expect(all.find((entry) => entry.key === "Order No")!.values).toEqual([]);
    expect(all.find((entry) => entry.key === "Note")!.values).toEqual([]);
    // Columns with a breakdown come first.
    expect(all.map((entry) => entry.key)).toEqual(["Amount", "Note", "Order No"]);
    const sheet = breakdownTable(amount, 100);
    expect([...sheet.rows][0]).toEqual(["under 200", 20, 0.2, 40, 10.5, 10.5]);
  });
  it("gives a value most cases hold a band of its own and shares the rest, and puts dates by month (LM-C16)", () => {
    const paid = Array.from({ length: 100 }, (_, i) => tr(`p${i}`, 1, { Paid: i < 60 ? "0" : String(10 + i), Deadline: `2011-${String(1 + (i % 12)).padStart(2, "0")}-${String(1 + (i % 28)).padStart(2, "0")}T01:06:40.000+01:00` }));
    const all = attributeBreakdowns(paid);
    expect(all.find((entry) => entry.key === "Paid")!.values.map((row) => [row.label, row.cases])).toEqual([
      ["0", 60], ["70 – 79", 10], ["80 – 89", 10], ["90 – 99", 10], ["100 or more", 10],
    ]);
    const deadline = all.find((entry) => entry.key === "Deadline")!;
    expect(deadline.dates).toBe(true);
    // Round LM-C16: the dates are counted per month they fall in.
    expect(deadline.datePeriod).toBe("month");
    expect(deadline.values.map((row) => row.label)).toEqual(["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"].map((month) => `${month} 2011`));
  });
  it("keeps or leaves out a value's cases on top of the filters applied, and says so", () => {
    const region = attributeBreakdowns(traces).find((entry) => entry.key === "Region")!;
    const keep = breakdownFilters({ timeFrom: "2024-01-01T00:00" }, { key: "Region", level: "event", keep: true, row: region.values[0] });
    expect(keep).toEqual({ filters: { timeFrom: "2024-01-01T00:00", attributeKey: "Region", attributeMode: "traces", keepAttributeValues: ["North"] }, replaces: null });
    expect(describeFilters(keep.filters)).toContain("only cases with Region “North”");
    const more = breakdownFilters(keep.filters, { key: "Region", level: "event", keep: true, row: region.values[1] });
    expect(more.filters.keepAttributeValues).toEqual(["North", "South"]);
    const out = breakdownFilters({ attributeKey: "concept:name", attributeMode: "traces", keepAttributeValues: ["Approve"] }, { key: "Region", level: "event", keep: false, row: region.values[1] });
    expect(out.replaces).toBe("activities");
    expect(out.filters).toMatchObject({ attributeKey: "Region", removeAttributeValues: ["South"] });
    expect(out.filters.keepAttributeValues).toBeUndefined();
    const priority = attributeBreakdowns(traces).find((entry) => entry.key === "Priority")!;
    const kept = breakdownFilters(null, { key: "Priority", level: "case", keep: true, row: priority.values[0] }).filters;
    expect(kept).toEqual({ caseAttributeKey: "Priority", keepCaseAttributeValues: ["high"] });
    expect(describeFilters(kept)).toEqual(["only cases with Priority “high”"]);
    const band = breakdownFilters(null, { key: "Amount", level: "event", keep: false, row: { label: "1 – 5", value: "1..5", band: { min: 1, max: 5 }, cases: 1, events: 1, median: null, mean: null } }).filters;
    expect(band).toEqual({ numericAttributeKey: "Amount", numericAttributeMin: 1, numericAttributeMax: 5, numericAttributeMode: "traces", numericAttributePositive: false });
  });
});
