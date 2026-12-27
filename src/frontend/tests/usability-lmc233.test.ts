// Round LM-C233: conditions on whole cases combined with "and" and "or" in the Filters panel, and how many cases its
// filters would keep before they are applied.
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { mineFormEntries, type FilterOptions } from "../src/api";
import { hasActiveFilters } from "../src/app-logic";
import { caseConditionRows, conditionColumns, conditionSteps, type CaseCondition } from "../src/case-conditions";
import { carriedFiltersOffer } from "../src/carry-filters";
import { columnValues, parseCaseQuery, queryColumnNames, searchFilters } from "../src/case-search";
import { CaseConditions } from "../src/components/CaseConditions";
import { conditionDraft, draftAbout, draftCondition, draftLines, newDraft, relationsFor, type ConditionDraft, type DraftSchedule } from "../src/condition-drafts";
import { countFiltered, filterCountWords } from "../src/filter-count";
import { carriedWithoutFilters, filterFormSeed } from "../src/filter-form-seed";
import { filterParts } from "../src/filter-parts";
import { describeFilters } from "../src/filter-summary";
import { filtersWithRenames } from "../src/rename-carry";
import { needsStartColumn, withDurationStart } from "../src/start-durations";
import type { Trace } from "../src/types";

const LINES: CaseCondition[][] = [
  [{ kind: "step", step: "Approve", min: 2 }, { kind: "number", key: "Amount", min: 10000 }],
  [{ kind: "value", key: "case:Region", not: true, values: ["Nord", "West"] }],
];
const HOURS: DraftSchedule = { wire: "32400-61200", dayHours: 8, text: "Mon-Fri 09:00-17:00" };

describe("combined conditions", () => {
  it("are sent as rows, those of a line under one number", () => {
    expect(caseConditionRows(LINES)).toEqual([
      ["1", "is", "step", "Approve", "2", ""], ["1", "is", "number", "Amount", "", "10000", ""], ["2", "not", "value", "case:Region", "", "Nord", "West"],
    ]);
    expect(caseConditionRows([[
      { kind: "text", key: "Note", values: ["refund"] }, { kind: "blank", key: "Order no", step: "Pay" }, { kind: "duration", min: 86400, workingSlots: "1-2", startColumn: "Beginn", startDayFirst: true },
      { kind: "span", step: "A", other: "B", max: 60 }, { kind: "first", values: ["Call"] }, { kind: "follows", step: "A", other: "B", directly: true },
    ]])).toEqual([
      ["1", "is", "text", "Note", "", "refund"], ["1", "is", "blank", "Order no", "Pay"], ["1", "is", "duration", "86400", "", "1-2", "Beginn", "true"],
      ["1", "is", "span", "A", "B", "", "60", ""], ["1", "is", "first", "Call"], ["1", "is", "follows", "A", "B", "directly"],
    ]);
    const sent = Object.fromEntries(mineFormEntries({ caseConditions: LINES }));
    expect(JSON.parse(sent.case_conditions_json)).toHaveLength(3);
    expect(mineFormEntries({ caseConditions: [] })).toEqual(mineFormEntries({}));
  });

  it("are said in words, a line each", () => {
    expect(describeFilters({ caseConditions: LINES })).toEqual([
      "cases where “Approve” is done at least 2 times or Amount is at least 10,000", "cases where Region is not “Nord” or “West”",
    ]);
    const words = (condition: CaseCondition) => describeFilters({ caseConditions: [[condition]] })[0].replace("cases where ", "");
    expect(words({ kind: "step", step: "Pay", not: true })).toBe("“Pay” is not done");
    expect(words({ kind: "step", step: "Pay", min: 1, max: 1 })).toBe("“Pay” is done exactly 1 time");
    expect(words({ kind: "follows", step: "Pay", other: "Send", not: true })).toBe("“Pay” is never followed by “Send”");
    expect(words({ kind: "last", values: ["Close"] })).toBe("the last step is “Close”");
    expect(words({ kind: "duration", min: 10 * 86400 })).toBe("the case takes at least 10 days");
    expect(words({ kind: "duration", not: true, min: 10 * 86400 })).toBe("the case takes less than 10 days");
    expect(words({ kind: "span", step: "A", other: "B", max: 2 * 28800, workingSlots: "x", workingDayHours: 8 })).toBe("“A” to “B” takes at most 2 working days");
    expect(words({ kind: "text", key: "Note", values: ["refund"], step: "Close" })).toBe("Note contains “refund” on “Close”");
    expect(words({ kind: "blank", key: "Order no" })).toBe("Order no is empty");
    expect(words({ kind: "value", key: "org:resource", values: ["Bo"], step: "Pay" })).toBe("“Bo” did “Pay”");
  });

  it("count as filters, and are taken off line by line", () => {
    expect(hasActiveFilters({ caseConditions: LINES })).toBe(true);
    const parts = filterParts({ minLength: 2, caseConditions: LINES });
    expect(parts.map((part) => part.text)).toEqual(["at least 2 events per case", ...describeFilters({ caseConditions: LINES })]);
    expect(parts[1].without).toEqual({ minLength: 2, caseConditions: [LINES[1]] });
    expect(filterParts({ caseConditions: [LINES[0]] })[0].without).toEqual({});
    expect(carriedWithoutFilters({ caseConditions: LINES })).toEqual({});
    const { seed, carried } = filterFormSeed({ caseConditions: LINES });
    expect(seed.caseConditions).toEqual(LINES);
    expect(carried).toEqual({});
  });

  it("follow a step or a value given another name, and go as a line when they cannot", () => {
    const applied: FilterOptions = { caseConditions: [[{ kind: "step", step: "Approve", min: 2 }, { kind: "last", values: ["Approve", "Pay"] }], [{ kind: "value", key: "Region", values: ["Nord"] }]] };
    const { filters } = filtersWithRenames(applied, { renameActivities: [["Approve", "Release"]], renameValues: [["Region", "Nord", "North"]] });
    expect(filters.caseConditions).toEqual([[{ kind: "step", step: "Release", min: 2 }, { kind: "last", values: ["Release", "Pay"] }], [{ kind: "value", key: "Region", values: ["North"] }]]);
    const merged: FilterOptions = { renameActivities: [["Mail", "Contact"], ["Call", "Contact"]], caseConditions: [[{ kind: "step", step: "Contact" }, { kind: "step", step: "Pay" }], [{ kind: "first", values: ["Contact"] }]] };
    const apart = filtersWithRenames(merged, { renameActivities: undefined }, { activities: ["Mail", "Call", "Pay"] });
    expect(apart.lost).toEqual(["caseConditions"]);
    expect(apart.filters.caseConditions).toEqual([[{ kind: "first", values: ["Mail", "Call"] }]]);
  });

  it("say what the next log lacks", () => {
    const offer = (caseConditions: CaseCondition[][]) => carriedFiltersOffer({ from: "a.csv", filters: { caseConditions } }, { activities: ["Order", "Pay"], resources: ["Ann"] });
    expect(offer([[{ kind: "step", step: "Approve" }]])).toMatchObject({ missing: ["has no activity “Approve”"], keepsNothing: true });
    expect(offer([[{ kind: "step", step: "Approve" }, { kind: "step", step: "Pay" }]]).keepsNothing).toBe(false);
    expect(offer([[{ kind: "step", step: "Approve", max: 1 }]]).keepsNothing).toBe(false);
    expect(offer([[{ kind: "step", step: "Approve", not: true }]]).keepsNothing).toBe(false);
    expect(offer([[{ kind: "value", key: "org:resource", values: ["Bo"] }]])).toMatchObject({ missing: ["has no resource “Bo”"], keepsNothing: true });
  });

  it("count a duration from the first step's start where a column has it", () => {
    const filters: FilterOptions = { caseConditions: [[{ kind: "duration", min: 60 }, { kind: "step", step: "Pay" }]] };
    expect(needsStartColumn(filters)).toBe(true);
    expect(needsStartColumn({ caseConditions: LINES })).toBe(false);
    const started = withDurationStart(filters, { key: "Beginn", dayFirst: true });
    expect(started.caseConditions).toEqual([[{ kind: "duration", min: 60, startColumn: "Beginn", startDayFirst: true }, { kind: "step", step: "Pay" }]]);
    expect(withDurationStart(started, null)).toEqual(filters);
  });

  it("name their steps and columns", () => {
    expect(conditionColumns(LINES)).toEqual(["Amount", "case:Region"]);
    expect(conditionColumns(undefined)).toEqual([]);
    expect(LINES[0].flatMap(conditionSteps)).toEqual(["Approve"]);
    expect(conditionSteps({ kind: "value", key: "Team", values: ["North"], step: "Pay" })).toEqual(["Pay"]);
  });
});

describe("a search kept as a condition", () => {
  const amounts = ["900", "1000", "1000.5", "25000"], traces = amounts.map((amount, at) => ({
    case_id: `c${at}`, attributes: { Region: at % 2 ? "Nord" : "West" },
    events: [0, 1].map((activity) => ({ activity, timestamp: `2025-01-0${1 + activity * (at + 1)}T09:00:00`, resource: "Ann", attributes: { Amount: amount, Note: `note ${at}` } })),
  })) as unknown as Trace[];
  const names = ["Order", "Pay"], columns = queryColumnNames(traces, null), parse = (text: string) => parseCaseQuery(text, columns, columnValues(traces, names));
  const asked = (text: string, keep = true, of = traces) => searchFilters(null, parse(text), keep, { traces: of, activities: names, working: false });

  it("says a number compared, and strictly", () => {
    expect(asked("Amount >= 1000")).toEqual({ caseConditions: [[{ kind: "number", key: "Amount", min: 1000 }]] });
    const over = asked("Amount > 1000")!, bound = over.caseConditions![0][0].min!;
    expect(amounts.filter((amount) => Number(amount) >= bound)).toEqual(["1000.5", "25000"]);
    expect(describeFilters(over)).toEqual(["cases where Amount is more than 1,000"]);
    expect(describeFilters(asked("Amount < 1000.5")!)).toEqual(["cases where Amount is less than 1,000.5"]);
    expect(describeFilters(asked("Amount > 1000", false)!)).toEqual(["cases where Amount is not more than 1,000"]);
    expect(describeFilters({ caseConditions: [[{ kind: "number", key: "Amount", min: 1000.25 }]] })).toEqual(["cases where Amount is at least 1,000.25"]);
  });

  it("goes by id where the server would read the numbers otherwise", () => {
    const grouped = traces.map((trace, at) => at ? trace : { ...trace, events: trace.events.map((event) => ({ ...event, attributes: { Amount: "1,900.00" } })) }) as unknown as Trace[];
    expect(asked("Amount > 1000", true, grouped)).toBeNull();
  });

  it("leaves out the cases that meet several things at once", () => {
    expect(describeFilters(asked("Region: Nord Amount > 1000", false)!)).toEqual(["cases where Region is not “Nord” or Amount is not more than 1,000"]);
    expect(describeFilters(asked("Region: Nord -Step: Pay", false)!)).toEqual(["cases where Region is not “Nord” or “Pay” is done"]);
    expect(asked("Region: Nord words", false)).toBeNull();
    expect(asked("Region: Nord Events > 1", false)).toBeNull();
  });
});

describe("a condition while it is put together", () => {
  const draft = (change: Partial<ConditionDraft>): ConditionDraft => ({ ...newDraft(), ...change });
  const read = (change: Partial<ConditionDraft>) => draftCondition(draft(change), HOURS);

  it("says what it lacks", () => {
    expect(read({})).toEqual({ lacks: "choose what it is about" });
    expect(read({ about: "step", relation: "done" })).toEqual({ lacks: "pick a step" });
    expect(read({ about: "step", step: "Pay", relation: "least" })).toEqual({ lacks: "type a number" });
    expect(read({ about: "step", step: "Pay", relation: "least", min: "-1" })).toEqual({ lacks: "the number must not be below 0" });
    expect(read({ about: "follows", step: "Pay", relation: "later" })).toEqual({ lacks: "pick both steps" });
    expect(read({ about: "column:Amount", relation: "between", min: "5", max: "1" })).toEqual({ lacks: "the first number is above the second" });
    expect(read({ about: "column:Amount", relation: "more", min: "" })).toEqual({ lacks: "type a number" });
    expect(describeFilters({ caseConditions: [[(read({ about: "column:Amount", relation: "more", min: "1000.5" }) as { condition: CaseCondition }).condition]] })).toEqual(["cases where Amount is more than 1,000.5"]);
    expect(read({ about: "column:Amount", relation: "is" })).toEqual({ lacks: "pick a value" });
    expect(read({ about: "column:Note", relation: "contains", text: " " })).toEqual({ lacks: "type a text" });
    expect(draftCondition(draft({ about: "duration", relation: "least", min: "2", unit: "working days" }), { error: "no hours" })).toEqual({ lacks: "Working hours: no hours" });
  });

  it("reads back as it was set", () => {
    const conditions: CaseCondition[] = [
      { kind: "step", step: "Pay" }, { kind: "step", step: "Pay", not: true }, { kind: "step", step: "Pay", min: 2 }, { kind: "step", step: "Pay", min: 0, max: 0 }, { kind: "step", step: "Pay", min: 2, max: 4 },
      { kind: "first", values: ["Order", "Call"] }, { kind: "last", not: true, values: ["Pay"] }, { kind: "follows", step: "A", other: "B" }, { kind: "follows", not: true, step: "A", other: "B", directly: true },
      { kind: "duration", min: 864000 }, { kind: "span", step: "A", other: "B", min: 3600, max: 7200 },
      { kind: "duration", max: 3 * 28800, workingSlots: "32400-61200", workingDayHours: 8, workingText: "Mon-Fri 09:00-17:00" },
      { kind: "duration", not: true, min: 259200 }, { kind: "step", not: true, step: "Pay", min: 2 }, { kind: "number", not: true, key: "Amount", min: 400 + 1e-6 }, { kind: "number", key: "Amount", max: 1000.5 - 1e-6 }, { kind: "span", not: true, step: "A", other: "B", max: 60 },
      { kind: "number", key: "Amount", max: -5.5 }, { kind: "number", key: "Amount", step: "Pay", min: 3, max: 3 }, { kind: "text", key: "Note", values: ["refund"] }, { kind: "text", not: true, key: "Note", values: ["refund"] },
      { kind: "blank", key: "case:Order no" }, { kind: "blank", not: true, key: "Order no" }, { kind: "value", key: "Region", values: ["Nord", "West"] }, { kind: "value", not: true, key: "Region", step: "Pay", values: ["Nord"] },
    ];
    for (const condition of conditions) expect(draftCondition(conditionDraft(condition), HOURS)).toEqual({ condition });
  });

  it("keeps the steps picked when it turns to another question about steps", () => {
    const span = draftAbout(draft({ about: "follows", step: "A", other: "B", relation: "later" }), "span");
    expect(span).toMatchObject({ about: "span", step: "A", other: "B", relation: "least" });
    expect(draftAbout(span, "column:Amount", { numeric: true })).toMatchObject({ step: "", other: "", relation: "least" });
    expect(draftAbout(draft({ about: "column:A", relation: "contains", text: "x" }), "column:B")).toMatchObject({ relation: "contains", text: "" });
    expect(relationsFor("column:Amount", { numeric: true })[0][1]).toBe("is more than");
    expect(relationsFor("column:Region").map(([relation]) => relation)).not.toContain("least");
  });

  it("is left out until it is complete, and its count is found again", () => {
    const drafts = [[draft({ about: "step", relation: "done" }), draft({ about: "step", relation: "done", step: "Pay" })], [draft({})], [draft({ about: "first", relation: "is", values: ["Order"] })]];
    expect(draftLines(drafts, HOURS)).toEqual({ lines: [[{ kind: "step", step: "Pay" }], [{ kind: "first", values: ["Order"] }]], places: ["0.1", "2.0"] });
  });

  it("reads as a sentence with its own count", () => {
    const shown = renderToStaticMarkup(createElement(CaseConditions, {
      lines: [[draft({ about: "step", relation: "least", step: "Pay", min: "2" }), draft({ about: "column:Region", relation: "is", values: ["Nord"] })], [draft({ about: "last", relation: "is" })]],
      onChange: () => undefined, activities: ["Order", "Pay"], columns: [{ key: "Region", label: "Region", values: ["Nord", "West"], distinct: 2 }], numeric: new Set<string>(),
      schedule: HOURS, counts: { "0.0": 1312, "0.1": 1 }, hours: null,
    }));
    expect(shown).toContain("1,312 cases");
    expect(shown).toContain(">1 case<");
    expect(shown).toContain("Left out until complete: pick a step");
    expect(shown).toContain("Take out Nord");
    expect(shown.match(/on any step/g)).toHaveLength(1);
  });
});

describe("what the filters would keep", () => {
  afterEach(() => vi.unstubAllGlobals());
  const answered = (body: unknown, status = 200) => {
    const asked = vi.fn(async (_input: unknown, _init?: RequestInit) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } }));
    vi.stubGlobal("fetch", asked);
    return asked;
  };

  it("is asked with the fields the filters are applied with", async () => {
    const asked = answered({ counted: true, cases: 312, events: 900, total_cases: 1434, total_events: 5000, conditions: [320, 41, 1300] });
    const { whole, conditions } = await countFiltered({ minLength: 3, caseConditions: LINES });
    expect(asked.mock.calls[0][0]).toBe("/api/filter-count");
    const sent = asked.mock.calls[0][1]?.body as FormData;
    expect(sent.get("min_length")).toBe("3");
    expect(JSON.parse(String(sent.get("case_conditions_json")))).toEqual(caseConditionRows(LINES));
    expect(conditions).toEqual([320, 41, 1300]);
    expect(filterCountWords(whole!)).toBe("Would keep 312 of 1,434 cases");
  });

  it("is not known where the server does not count it, and a refusal is one", async () => {
    answered({ counted: false, total_cases: 9, total_events: 9, conditions: [4] });
    expect(await countFiltered({ minLength: 3 })).toEqual({ whole: null, conditions: [4] });
    const asked = answered({});
    expect(await countFiltered({ minLength: 3, ltl_options_json: "{}" })).toEqual({ whole: null, conditions: [] });
    expect(asked).not.toHaveBeenCalled();
    answered({ error: "case condition: a step is needed" }, 400);
    await expect(countFiltered({ minLength: 3 })).rejects.toThrow("a step is needed");
  });

  it("says when nothing or everything is kept, and when events go", () => {
    const words = (cases: number, events: number) => filterCountWords({ cases, events, totalCases: 1434, totalEvents: 5000, conditions: [] });
    expect(words(0, 0)).toBe("Would keep no case");
    expect(words(1434, 5000)).toBe("Would keep all 1,434 cases");
    expect(words(1434, 4000)).toBe("Would keep 4,000 of 5,000 events, of all 1,434 cases");
  });
});
