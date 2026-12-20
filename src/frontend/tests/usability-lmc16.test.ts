import { describe, expect, it } from "vitest";
import {
  attributeBreakdowns, breakdownFilters, breakdownTable, columnSteps, dateMonth, datePeriodLabel,
} from "../src/attribute-breakdown";
import { describeFilters } from "../src/filter-summary";
import {
  mergeSavedFilters, readSavedFiltersFile, savedFiltersFile, savedFiltersFileName, SAVED_FILTERS_LIMIT, type SavedFilterSet,
} from "../src/saved-filters";
import type { Trace } from "../src/types";

const set = (name: string, filters: SavedFilterSet["filters"] = { removeActivities: ["Invoice"] }): SavedFilterSet =>
  ({ name, filters, from: "orders.csv", saved: "2026-12-20T10:00:00.000Z" });

describe("Saved filters to and from a file (round LM-C16)", () => {
  it("writes the sets as a named JSON file and reads them back", () => {
    const sets = [set("North only", { caseAttributeKey: "Region", keepCaseAttributeValues: ["North"] }), set("Monthly")];
    const text = savedFiltersFile(sets);
    expect(JSON.parse(text)).toMatchObject({ kind: "minera-saved-filters", version: 1 });
    const read = readSavedFiltersFile(text);
    expect("sets" in read && read.sets).toEqual(sets);
    // A byte-order mark, a bare list (as the browser keeps them) and a single set are read too.
    expect(readSavedFiltersFile(`\uFEFF${text}`)).toEqual(read);
    expect(readSavedFiltersFile(JSON.stringify(sets))).toEqual(read);
    expect(readSavedFiltersFile(JSON.stringify(sets[0]))).toEqual({ sets: [sets[0]] });
  });
  it("says in words what is wrong with another file", () => {
    expect(readSavedFiltersFile("Case ID,Activity\n1,A")).toEqual({ error: "This file is not a Minera filters file (it is not JSON)." });
    expect(readSavedFiltersFile('{"name":"x"}')).toEqual({ error: "This file holds no saved filters (it is JSON, but not a Minera filters file)." });
    expect(readSavedFiltersFile('{"sets":[{"name":"","filters":{}}]}')).toEqual({ error: "This file holds no saved filters a log could use." });
  });
  it("names the file after the set, without characters a file name cannot hold", () => {
    expect(savedFiltersFileName([set("North: Q3/2023?")])).toBe("Minera filters - North Q3 2023.json");
    expect(savedFiltersFileName([set("a"), set("b"), set("c")])).toBe("Minera filters - 3 sets.json");
  });
  it("adds a file's sets first, replaces those of the same name, skips those kept already", () => {
    const kept = [set("Monthly"), set("North only", { caseAttributeKey: "Region", keepCaseAttributeValues: ["North"] })];
    const merged = mergeSavedFilters(kept, [
      set("New one", { topVariants: 3 }), set("north ONLY", { keepCaseAttributeValues: ["North"], caseAttributeKey: "Region" }), set("Monthly", { topVariants: 5 }),
    ]);
    expect(merged.added).toEqual(["New one"]);
    expect(merged.replaced).toEqual(["Monthly"]);
    expect(merged.same).toEqual(["north ONLY"]);
    expect(merged.dropped).toEqual([]);
    expect(merged.sets.map((entry) => entry.name)).toEqual(["New one", "Monthly", "North only"]);
    expect(merged.sets[1].filters).toEqual({ topVariants: 5 });
    // Beyond the limit the oldest give way, and are named.
    const full = Array.from({ length: SAVED_FILTERS_LIMIT }, (_, i) => set(`Set ${i}`));
    const over = mergeSavedFilters(full, [set("Shared", { topVariants: 2 })]);
    expect(over.sets).toHaveLength(SAVED_FILTERS_LIMIT);
    expect(over.dropped).toEqual([`Set ${SAVED_FILTERS_LIMIT - 1}`]);
  });
});

const ev = (activity: number, timestamp: string, attributes: Record<string, string>) => ({ activity, timestamp, attributes });
const day = (n: number) => new Date(Date.UTC(2024, 0, 1) + n * 86_400_000).toISOString();

describe("Date columns by month, quarter or year (round LM-C16)", () => {
  it("reads the month a date is written in, on its own clock", () => {
    expect(dateMonth("2024-03-31T23:30:00-05:00")).toEqual({ year: 2024, month: 3 });
    expect(dateMonth("2011-10-11T00:00:00.000+02:00")).toEqual({ year: 2011, month: 10 });
    expect(dateMonth("05.03.2024 10:00")).toEqual({ year: 2024, month: 3 });
    expect(dateMonth("03/05/24")).toEqual({ year: 2024, month: 3 });
    expect(dateMonth("05/03/2024", true)).toEqual({ year: 2024, month: 3 });
    expect(dateMonth("2024-13-01")).toBeNull();
    expect(dateMonth("soon")).toBeNull();
    expect(datePeriodLabel(2024, 3, "month")).toBe("March 2024");
    expect(datePeriodLabel(2024, 8, "quarter")).toBe("Q3 2024");
    expect(datePeriodLabel(2024, 8, "year")).toBe("2024");
  });
  it("counts the cases per month in time order and keeps a month's cases by its dates", () => {
    // 60 cases due on 60 different days from 2024-01-01; each case takes as many hours as its index.
    const traces = Array.from({ length: 60 }, (_, i) => ({
      case_id: `c${i}`, attributes: { Deadline: day(i).slice(0, 10) },
      events: [ev(0, day(0), {}), ev(1, new Date(Date.UTC(2024, 0, 1) + i * 3_600_000).toISOString(), {})],
    })) as unknown as Trace[];
    traces.push({ case_id: "x", attributes: { Deadline: "n/a" }, events: [ev(0, day(0), {})] } as unknown as Trace);
    const deadline = attributeBreakdowns(traces).find((entry) => entry.key === "Deadline")!;
    expect(deadline.datePeriod).toBe("month");
    expect(deadline.values.map((row) => [row.label, row.cases])).toEqual([["January 2024", 31], ["February 2024", 29]]);
    expect(deadline.values[0].median).toBe(15 * 3600);
    expect(deadline.values[0].period!.members).toHaveLength(31);
    expect(deadline.more).toEqual({ values: 1, cases: 1 });
    const { filters } = breakdownFilters({ removeActivities: ["Invoice"] }, { key: "Deadline", level: "case", keep: true, row: deadline.values[1] });
    expect(filters.keepCaseAttributeValues).toHaveLength(29);
    expect(filters.caseAttributeValuesText).toBe("February 2024");
    expect(describeFilters(filters)).toEqual(["“Invoice” dropped", "only cases with Deadline in February 2024"]);
    // A second month joins the first, and reads so.
    const both = breakdownFilters(filters, { key: "Deadline", level: "case", keep: true, row: deadline.values[0] }).filters;
    expect(both.keepCaseAttributeValues).toHaveLength(60);
    expect(describeFilters(both)).toContain("only cases with Deadline in February 2024 or January 2024");
    // Leaving a month out of event columns reads as what is left out.
    const out = breakdownFilters(null, { key: "Due", level: "event", keep: false, row: deadline.values[0] }).filters;
    expect(out).toMatchObject({ attributeKey: "Due", attributeMode: "traces", attributeValuesText: "January 2024" });
    expect(describeFilters(out)).toEqual(["cases with Due in January 2024 left out"]);
    // Another column's plain value drops the period words.
    const plain = breakdownFilters(both, { key: "Region", level: "case", keep: true, row: { label: "North", value: "North", cases: 1, events: 1, median: null, mean: null } });
    expect(plain.filters.caseAttributeValuesText).toBeUndefined();
    expect(plain.replaces).toBe("Deadline");
    expect(breakdownTable(deadline, 61).columns[0].header).toBe("Deadline (month)");
  });
  it("goes to quarters past three years and years past ten", () => {
    const at = (dates: string[]) => attributeBreakdowns(dates.map((date, i) => ({
      case_id: `c${i}`, attributes: { Start: date }, events: [ev(0, day(0), {})],
    }) as unknown as Trace)).find((entry) => entry.key === "Start")!;
    const quarters = at(Array.from({ length: 48 }, (_, i) => `${2020 + Math.floor(i / 12)}-${String((i % 12) + 1).padStart(2, "0")}-15`));
    expect(quarters.datePeriod).toBe("quarter");
    expect(quarters.values).toHaveLength(16);
    expect(quarters.values[0]).toMatchObject({ label: "Q1 2020", cases: 3 });
    const years = at(Array.from({ length: 30 }, (_, i) => `${2000 + i}-06-01`));
    expect(years.datePeriod).toBe("year");
    expect(years.values.map((row) => row.label).slice(0, 2)).toEqual(["2000", "2001"]);
    // Slashed dates are day first when one first number is past 12.
    const slashed = at(Array.from({ length: 20 }, (_, i) => `${String(i + 10).padStart(2, "0")}/02/2024`));
    expect(slashed.values.map((row) => row.label)).toEqual(["February 2024"]);
  });
});

describe("A column read for one step (round LM-C16)", () => {
  // Team per step: Approve (activity 1) is done by Finance in 3 cases and by Sales in 1.
  const teams = [["Sales", "Finance", "Logistics"], ["Sales", "Finance", "Logistics"], ["Sales", "Finance", "Finance"], ["Sales", "Sales", "Logistics"]];
  const traces = teams.map((row, i) => ({
    case_id: `c${i}`, events: row.map((team, step) => ev(step, day(step * (i + 1)), { Team: team })),
  })) as unknown as Trace[];
  it("lists the steps a column is written on and counts one step's values", () => {
    expect(columnSteps(traces, "Team")).toEqual([{ activity: 0, events: 4 }, { activity: 1, events: 4 }, { activity: 2, events: 4 }]);
    const every = attributeBreakdowns(traces).find((entry) => entry.key === "Team")!;
    expect(every.perCase).toBe(false);
    expect(every.values.map((row) => [row.label, row.cases])).toEqual([["Sales", 4], ["Finance", 3], ["Logistics", 3]]);
    const approve = attributeBreakdowns(traces, { key: "Team", activity: 1 });
    expect(approve).toHaveLength(1);
    expect(approve[0].values.map((row) => [row.label, row.cases, row.events])).toEqual([["Finance", 3, 3], ["Sales", 1, 1]]);
    expect(approve[0].cases).toBe(4);
    // The sheet names the step.
    const sheet = breakdownTable(approve[0], 4, "Approve");
    expect(sheet.name).toBe("Team on Approve");
    expect(sheet.columns[0].header).toBe("Team on Approve");
  });
});

import { workOverTime } from "../src/work-over-time";
import { workOverTimeTable } from "../src/components/WorkOverTime";

describe("Work over time names the cases still open at each period's end (round LM-C16)", () => {
  it("counts those in progress that did not finish in the period", () => {
    const at = (iso: string) => new Date(iso).toISOString();
    const traces = [
      { case_id: "a", events: [ev(0, at("2024-01-05T10:00:00Z"), {}), ev(1, at("2024-03-02T10:00:00Z"), {})] },
      { case_id: "b", events: [ev(0, at("2024-01-20T10:00:00Z"), {}), ev(1, at("2024-01-25T10:00:00Z"), {})] },
      { case_id: "c", events: [ev(0, at("2024-02-10T10:00:00Z"), {})] },
    ] as unknown as Trace[];
    const table = workOverTimeTable(workOverTime(traces, "month")!);
    expect(table.columns.at(-1)!.header).toBe("Cases open at the end");
    expect([...table.rows].map((row) => [row[0], row[3], row[5], row[6]])).toEqual([["Jan 2024", 2, 1, 1], ["Feb 2024", 2, 1, 1], ["Mar 2024", 1, 1, 0]]);
  });
});
