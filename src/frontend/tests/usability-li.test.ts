import { describe, expect, it } from "vitest";
import { carriedWithoutFilters, durationFormUnit, filterFormSeed, withCarriedOptions } from "../src/filter-form-seed";

describe("a reopened log's filters fill the Filters form (round LI)", () => {
  it("seeds the fields the form shows", () => {
    const { seed, carried } = filterFormSeed({
      topVariants: 3,
      variantCoverage: 0.8,
      startActivities: ["Register"],
      startActivitiesPositive: false,
      removeDirectlyFollows: ["Check -> Pay"],
      admittedVariantLists: [["a", "b"]],
      admittedVariantsPositive: false,
      removeActivities: ["Archive"],
      timeFrom: "2024-01-01",
      timeMode: "traces_contained",
      caseDurationMin: 2 * 86400,
      caseDurationMax: 7 * 86400,
      noiseThreshold: 0.2,
    });
    expect(seed).toMatchObject({
      topVariants: "3",
      variantCoverage: "80",
      startActivities: "Register",
      startActivitiesPositive: false,
      succession: { action: "remove", relation: "directly", from: "Check", to: "Pay" },
      variantLists: [["a", "b"]],
      variantListsKeep: false,
      activityMode: "drop",
      activities: ["Archive"],
      timeFrom: "2024-01-01",
      timeTo: "",
      timeMode: "traces_contained",
      caseDurationMin: "2",
      caseDurationMax: "7",
      caseDurationUnit: "days",
      noiseThreshold: "0.2",
    });
    expect(carried).toEqual({});
  });

  it("seeds one trace pattern", () => {
    expect(filterFormSeed({ tracePatterns: ["A,..."], tracePatternPositive: false })).toEqual({ seed: { tracePattern: "A,...", tracePatternPositive: false }, carried: {} });
  });

  it("reads the activity chips that keep or remove whole cases", () => {
    const { seed, carried } = filterFormSeed({ attributeKey: "concept:name", keepAttributeValues: ["Pay"], attributeMode: "traces" });
    expect(seed.activityMode).toBe("keep_cases");
    expect(seed.activities).toEqual(["Pay"]);
    expect(carried).toEqual({});
    // Another attribute's values stay as they are (the form shows one attribute's chips per log).
    const other = filterFormSeed({ attributeKey: "org:resource", removeAttributeValues: ["Ann"], attributeMode: "traces" });
    expect(other.seed.activities).toBeUndefined();
    expect(other.carried).toEqual({ attributeKey: "org:resource", removeAttributeValues: ["Ann"], attributeMode: "traces" });
  });

  it("carries what the form cannot show and sends it with the form's options", () => {
    const { seed, carried } = filterFormSeed({ topVariants: 2, keepEventuallyFollows: ["a -> b", "c -> d"], dependencyThreshold: 0 });
    expect(seed.topVariants).toBe("2");
    expect(seed.succession).toBeUndefined();
    expect(carried).toEqual({ keepEventuallyFollows: ["a -> b", "c -> d"], dependencyThreshold: 0 });
    // The form's own fields win; carried ones fill the rest.
    expect(withCarriedOptions({ topVariants: 5, keepEventuallyFollows: undefined }, carried))
      .toEqual({ topVariants: 5, keepEventuallyFollows: ["a -> b", "c -> d"], dependencyThreshold: 0 });
    // Clear filters keeps the carried miner settings only.
    expect(carriedWithoutFilters(carried)).toEqual({ dependencyThreshold: 0 });
  });

  it("shows durations in the largest unit that reads cleanly", () => {
    expect(durationFormUnit([3600 * 5])).toBe("hours");
    expect(durationFormUnit([3600 * 36])).toBe("days");
    expect(durationFormUnit([86400 * 14, 86400 * 21])).toBe("weeks");
    expect(durationFormUnit([86400 * 1.5])).toBe("days");
    expect(durationFormUnit([90])).toBe("minutes");
    expect(durationFormUnit([7])).toBe("seconds");
    expect(filterFormSeed({ caseDurationMax: 90 }).seed).toMatchObject({ caseDurationMin: "", caseDurationMax: "1.5", caseDurationUnit: "minutes" });
  });
});

import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { DeclareModel, declareConformanceCases } from "../src/components/DeclareModel";

describe("the Declare model names the rules broken most often (round LI)", () => {
  const data = { dataset: "orders.xes", activities: [{ name: "Register" }, { name: "Check" }, { name: "Pay" }] } as never;
  const conformance = [
    { case_id: "1", deviations: [{ template: "response", source: 0, target: 2 }, { template: "existence", activity: 1 }], no_constr_total: 4, no_dev_total: 2, dev_fitness: 0.5, is_fit: false },
    { case_id: "2", deviations: [{ template: "response", source: 0, target: 2 }], no_constr_total: 4, no_dev_total: 1, dev_fitness: 0.75, is_fit: false },
    { case_id: "3", deviations: [], no_constr_total: 4, no_dev_total: 0, dev_fitness: 1, is_fit: true },
  ];
  it("reads activity names into the check's case shape", () => {
    expect(declareConformanceCases(conformance as never, data)[0].deviations).toEqual([
      { template_name: "response", first: "Register", second: "Pay", binary: true },
      { template_name: "existence", first: "Check", second: "", binary: false },
    ]);
  });
  it("lists them above the cases, most cases first", () => {
    const html = renderToStaticMarkup(createElement(DeclareModel, { model: { response: [{ source: 0, target: 2, support: 3, confidence: 1 }], existence: [{ activity: 1, support: 3, confidence: 2 }] } as never, conformance: conformance as never, data }));
    expect(html).toContain("Rules broken most often");
    const table = html.slice(html.indexOf("Rules broken most often"), html.indexOf("Cases that break a rule"));
    expect(table.indexOf("Register")).toBeLessThan(table.indexOf("Check"));
    expect(table).toContain("2 · 66.7%");
    expect(table).toContain("1 · 33.3%");
  });
});

import { longDuration } from "../src/timing-overview";

describe("durations pick their unit by the shown value (round LI)", () => {
  it("reads 47.9 hours as 2 days, like 48.1 hours", () => {
    expect(longDuration(47.9 * 3600)).toBe("2 days");
    expect(longDuration(48.1 * 3600)).toBe("2 days");
    expect(longDuration(35 * 3600)).toBe("35 hours");
    expect(longDuration(13.98 * 86400)).toBe("2 weeks");
    expect(longDuration(90)).toBe("90 seconds");
    expect(longDuration(119.6)).toBe("2 minutes");
  });
});
