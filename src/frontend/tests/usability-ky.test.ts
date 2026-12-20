import { describe, expect, it } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { activityCaseFilter, activityCaseValidationMessage, durationSeconds, DURATION_UNITS } from "../src/components/Filters";
import { FilterChips } from "../src/components/FilterChips";
import { describeFilters, plainDuration, shownCasesText } from "../src/filter-summary";
import { mineFormEntries } from "../src/api";
import { hasActiveFilters } from "../src/app-logic";

describe("case durations typed in a unit", () => {
  it("turns the typed bound into the seconds the backend filters by", () => {
    expect(DURATION_UNITS).toEqual(["seconds", "minutes", "hours", "days", "weeks", "working hours", "working days"]);
    expect(durationSeconds("1", "days")).toBe(86400);
    expect(durationSeconds("1.5", "hours")).toBe(5400);
    expect(durationSeconds("0.1", "hours")).toBe(360);
    expect(durationSeconds("2", "weeks")).toBe(1209600);
    expect(durationSeconds("90", "seconds")).toBe(90);
    expect(durationSeconds("30", "minutes")).toBe(1800);
  });
});

describe("keeping or removing the cases that contain an activity", () => {
  it("is the attribute filter on the activity over whole cases", () => {
    expect(activityCaseFilter("keep_cases", ["A_ACCEPTED"])).toEqual({
      attributeKey: "concept:name", keepAttributeValues: ["A_ACCEPTED"], attributeMode: "traces",
    });
    expect(activityCaseFilter("remove_cases", ["X", "Y"])).toEqual({
      attributeKey: "concept:name", removeAttributeValues: ["X", "Y"], attributeMode: "traces",
    });
    const fields = new Map(mineFormEntries(activityCaseFilter("keep_cases", ["T03 Adjust, confirm"])));
    expect(fields.get("attribute_key")).toBe("concept:name");
    expect(fields.get("keep_attribute_values_json")).toBe('["T03 Adjust, confirm"]');
    expect(fields.get("attribute_mode")).toBe("traces");
    expect(hasActiveFilters(activityCaseFilter("keep_cases", ["A"]))).toBe(true);
  });
  it("cannot run beside an attribute value filter", () => {
    expect(activityCaseValidationMessage({mode: "drop", picked: 2, attributeValuesDropped: true})).toBeNull();
    expect(activityCaseValidationMessage({mode: "keep_cases", picked: 0, attributeValuesDropped: true})).toBeNull();
    expect(activityCaseValidationMessage({mode: "keep_cases", picked: 1, attributeValuesDropped: false})).toBeNull();
    expect(activityCaseValidationMessage({mode: "remove_cases", picked: 1, attributeValuesDropped: true}))
      .toMatch(/not both at once/);
  });
  it("draws picked chips filled and says what a click does", () => {
    const render = (mode: "drop" | "drop-cases" | "pick") => renderToStaticMarkup(createElement(FilterChips, {
      names: ["A", "B"], dropped: (name: string) => name === "A", onToggle: () => {}, noun: "activities", mode,
    }));
    const pick = render("pick");
    expect(pick).toContain('class="filters-chip picked"');
    expect(pick).toContain('class="filters-chip unpicked"');
    expect(pick).toContain("Keep only the cases that contain B");
    expect(pick).toContain('aria-pressed="true"');
    expect(render("drop-cases")).toContain("Remove the cases that contain B");
    const drop = render("drop");
    expect(drop).toContain('class="filters-chip dropped"');
    expect(drop).toContain("Drop B");
  });
});

describe("the applied filters in words", () => {
  it("names durations in the largest fitting unit", () => {
    expect(plainDuration(86400)).toBe("1 day");
    expect(plainDuration(5400)).toBe("1.5 hours");
    expect(plainDuration(1209600)).toBe("2 weeks");
    expect(plainDuration(45)).toBe("45 seconds");
    expect(plainDuration(0)).toBe("0 seconds");
  });
  it("counts the cases shown against the opened log", () => {
    expect(shownCasesText(546, 1434)).toBe("Showing 546 of 1,434 cases (38%)");
    expect(shownCasesText(37, 13087)).toBe("Showing 37 of 13,087 cases (0.28%)");
    expect(shownCasesText(200, 13087)).toBe("Showing 200 of 13,087 cases (1.5%)");
    expect(shownCasesText(1434, 1434)).toBe("Showing all 1,434 cases");
  });
  it("describes the common filters and counts the rest", () => {
    expect(describeFilters({caseDurationMin: 86400})).toEqual(["duration at least 1 day"]);
    expect(describeFilters({topVariants: 5, minLength: 3})).toEqual(["the 5 most common variants", "at least 3 events per case"]);
    expect(describeFilters(activityCaseFilter("keep_cases", ["A_ACCEPTED"]))).toEqual(["cases with “A_ACCEPTED”"]);
    expect(describeFilters(activityCaseFilter("keep_cases", ["A", "B"]))).toEqual(["cases with any of “A” and “B”"]);
    expect(describeFilters(activityCaseFilter("remove_cases", ["A", "B", "C"]))).toEqual(["cases without 3 activities"]);
    expect(describeFilters({removeLifecycles: ["schedule", "start"]})).toEqual(["“schedule” and “start” events dropped"]);
    expect(describeFilters({startActivities: ["A"], startActivitiesPositive: false})).toEqual(["not starting with “A”"]);
    expect(describeFilters({timeFrom: "2012-01-01T00:00", timeMode: "traces_contained"}))
      .toEqual(["cases fully inside from 2012-01-01 00:00"]);
    expect(describeFilters({variantCoverage: 0.8})).toEqual(["variants covering 80% of cases"]);
    expect(describeFilters({removeActivities: ["X"], tracePatterns: ["A,..."], reworkActivity: "B"}))
      .toEqual(["“X” dropped", "cases matching “A,...”", "cases with “B” at least 2 times"]);
    // Round LI: the first N cases has a phrase now; the rarer filters are still counted.
    expect(describeFilters({maxCases: 100})).toEqual(["the first 100 cases"]);
    expect(describeFilters({removeActivities: ["X"], prefixActivity: "A", segmentPrefixActivity: "B"})).toEqual(["“X” dropped", "2 more filters"]);
    expect(describeFilters({suffixActivity: "A"})).toEqual(["1 filter"]);
    expect(describeFilters({})).toEqual([]);
  });
});

describe("the open log as CSV", () => {
  it("writes one row per event with the columns Minera reads back", async () => {
    const { logCsvText, csvField, exportBaseName } = await import("../src/log-csv");
    const traces: import("../src/types").Trace[] = [
      { case_id: "c1", attributes: { channel: "Web", note: null }, events: [
        { activity: 0, timestamp: "2024-01-01T10:00:00Z", resource: "Ann", attributes: { amount: "10" } },
        { activity: 1, timestamp: "2024-01-02T10:00:00Z", attributes: { amount: "1,5", comment: 'said "no"' } },
      ] },
      { case_id: "c 2 ", events: [{ activity: 1, timestamp: "2024-01-03T10:00:00Z", resource: "Bob" }] },
    ];
    const text = logCsvText(traces, ["Register", "Approve, sign"]);
    expect(text.split("\r\n")).toEqual([
      "case_id,activity,timestamp,resource,amount,comment,case:channel,case:note",
      "c1,Register,2024-01-01T10:00:00Z,Ann,10,,Web,",
      'c1,"Approve, sign",2024-01-02T10:00:00Z,,"1,5","said ""no""",Web,',
      '"c 2 ","Approve, sign",2024-01-03T10:00:00Z,Bob,,,,',
      "",
    ]);
    expect(csvField(null)).toBe("");
    expect(csvField("a\nb")).toBe('"a\nb"');
    expect(exportBaseName("receipt.xes", true)).toBe("receipt - filtered");
    expect(exportBaseName("bpic2012.xes.gz", false)).toBe("bpic2012");
    expect(exportBaseName("orders.xlsx.csv", true)).toBe("orders - filtered");
  });
});

describe("keeping or removing a variant from the Variants list", () => {
  it("sends the variant as JSON so names may hold commas", () => {
    const fields = new Map(mineFormEntries({admittedVariantLists: [["Check, sign", "Pay"]], admittedVariantsPositive: false}));
    expect(fields.get("admitted_variants_json")).toBe('[["Check, sign","Pay"]]');
    expect(fields.get("admitted_variants_positive")).toBe("false");
    expect(fields.has("admitted_variants")).toBe(false);
    expect(hasActiveFilters({admittedVariantLists: [["A"]]})).toBe(true);
    expect(describeFilters({admittedVariantLists: [["A", "B"]]})).toEqual(["only the variant A → B"]);
    expect(describeFilters({admittedVariantLists: [["A"], ["B"]], admittedVariantsPositive: false})).toEqual(["without 2 variants"]);
  });
  it("offers the actions under the selected variant only", async () => {
    const { VariantList } = await import("../src/components/VariantList");
    const data = {
      dataset: "x", trace_count: 3, event_count: 5,
      activities: [{name: "A"}, {name: "B"}],
      variants: [{activities: [0, 1], count: 2}, {activities: [0], count: 1}],
    } as unknown as import("../src/types").MineraExport;
    const html = (selected: number | null, onFilter?: () => void) =>
      renderToStaticMarkup(createElement(VariantList, {data, selected, onSelect: () => {}, onFilter}));
    expect(html(0, () => {})).toContain("Keep only these 2 cases");
    expect(html(0, () => {})).toContain("Remove these cases");
    expect(html(null, () => {})).not.toContain("Keep only these");
    expect(html(0)).not.toContain("Keep only these");
  });
});
