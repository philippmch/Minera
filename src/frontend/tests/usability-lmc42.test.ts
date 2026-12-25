import { describe, expect, it } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { boundsPathWait, needsStartColumn, startVariantDurations, withDurationStart } from "../src/start-durations";
import { mineFormEntries } from "../src/api";
import { describeFilters } from "../src/filter-summary";
import { filterFormSeed } from "../src/filter-form-seed";
import { variantTable } from "../src/stat-tables";
import { VariantList } from "../src/components/VariantList";
import type { MineraExport, Trace } from "../src/types";

// Round LM-C42: on a log with a step-start column the path wait filter counts to the next step's start, and the
// variants' durations run from each case's first step start, as the Process map's waits and Timing measure them.
const pad = (value: number) => String(value).padStart(2, "0");
// Case i: Aufnahme 13:55-17:27 on day i+1, then Versand 08:00-10:14 two days on (44 h 19 min from the start,
// 40 h 47 min from the first end); every third case has a Prüfung 18:00-19:00 on the first day in between.
const orders = (): Trace[] => Array.from({ length: 12 }, (_, index) => ({
  case_id: `A${pad(index)}`, events: [
    { activity: 0, timestamp: `2024-03-${pad(index + 1)}T17:27:00`, attributes: { Beginn: `${pad(index + 1)}.03.2024 13:55` } },
    ...(index % 3 === 0 ? [{ activity: 2, timestamp: `2024-03-${pad(index + 1)}T19:00:00`, attributes: { Beginn: `${pad(index + 1)}.03.2024 18:00` } }] : []),
    { activity: 1, timestamp: `2024-03-${pad(index + 3)}T10:14:00`, attributes: { Beginn: `${pad(index + 3)}.03.2024 08:00` } },
  ],
} as unknown as Trace));
const column = { kind: "column" as const, key: "Beginn", dayFirst: true };

describe("path wait filter to the next step's start (round LM-C42)", () => {
  const path = { pathPredecessor: "Aufnahme", pathSuccessor: "Prüfung" };
  it("adds the start column to a bounded path wait only", () => {
    const start = { key: "Beginn", dayFirst: true };
    expect(withDurationStart({ ...path, pathMinPerformance: 21600 }, start))
      .toEqual({ ...path, pathMinPerformance: 21600, pathStartColumn: "Beginn", pathStartDayFirst: true });
    // A path without bounds, or on another time column, has no wait to measure.
    expect(withDurationStart(path, start)).toEqual(path);
    expect(withDurationStart({ ...path, pathMaxPerformance: 60, pathTimestampAttribute: "Ende" }, start))
      .toEqual({ ...path, pathMaxPerformance: 60, pathTimestampAttribute: "Ende" });
    // Both measures at once; a column carried from another log is dropped.
    expect(withDurationStart({ ...path, pathMaxPerformance: 60, caseDurationMin: 3600 }, { key: "Start Time", dayFirst: false }))
      .toEqual({ ...path, pathMaxPerformance: 60, caseDurationMin: 3600, pathStartColumn: "Start Time", caseDurationStartColumn: "Start Time" });
    expect(withDurationStart({ ...path, pathMinPerformance: 1, pathStartColumn: "Von", pathStartDayFirst: true }, null))
      .toEqual({ ...path, pathMinPerformance: 1 });
    expect(boundsPathWait({ ...path, pathMaxPerformance: 0 })).toBe(true);
    expect(boundsPathWait({ pathPredecessor: "Aufnahme", pathMinPerformance: 1 })).toBe(false);
    expect(needsStartColumn({ ...path, pathMinPerformance: 1 })).toBe(true);
    expect(needsStartColumn({ caseDurationMax: 1 })).toBe(true);
    expect(needsStartColumn(path)).toBe(false);
  });

  it("sends the column with the bounds", () => {
    const entries = mineFormEntries({ ...path, pathMinPerformance: 21600, pathStartColumn: "Beginn", pathStartDayFirst: true });
    expect(entries).toContainEqual(["path_start_column", "Beginn"]);
    expect(entries).toContainEqual(["path_start_day_first", "true"]);
    const monthFirst = mineFormEntries({ ...path, pathMaxPerformance: 60, pathStartColumn: "Start Time" });
    expect(monthFirst).toContainEqual(["path_start_column", "Start Time"]);
    expect(monthFirst.some(([name]) => name === "path_start_day_first")).toBe(false);
    expect(mineFormEntries({ ...path, pathStartColumn: "Beginn" }).some(([name]) => name === "path_start_column")).toBe(false);
  });

  it("says where the wait runs, and the form leaves the column to the app", () => {
    expect(describeFilters({ ...path, pathMinPerformance: 21600, pathStartColumn: "Beginn" }))
      .toContain("cases with a wait of at least 6 hours from the end of “Aufnahme” to the start of “Prüfung”");
    expect(describeFilters({ ...path, pathMinPerformance: 21600 })).toContain("cases with a wait of at least 6 hours from “Aufnahme” to “Prüfung”");
    const { seed, carried } = filterFormSeed({ ...path, pathMinPerformance: 21600, pathStartColumn: "Beginn", pathStartDayFirst: true });
    expect(seed.path).toMatchObject({ from: "Aufnahme", to: "Prüfung", min: "0.25", unit: "days" });
    expect(carried).toEqual({});
  });
});

describe("variant durations from the step starts (round LM-C42)", () => {
  const traces = orders();
  const variants = [{ activities: [0, 1], count: 8 }, { activities: [0, 2, 1], count: 4 }, { activities: [2], count: 0 }];
  it("measures each variant's cases from their first step's start", () => {
    const durations = startVariantDurations(traces, column, variants);
    expect(durations[0]).toMatchObject({ count: 8, median: (44 * 60 + 19) * 60 });
    expect(durations[1]).toMatchObject({ count: 4, median: (44 * 60 + 19) * 60 });
    // No case of it at hand: the server's figure stands.
    expect(durations[2]).toBeNull();
  });

  it("names the Variants sheet's durations from the first step's start", () => {
    const data = {
      trace_count: 12, activities: [{ name: "Aufnahme" }, { name: "Versand" }, { name: "Prüfung" }],
      variants: variants.slice(0, 2).map((variant) => ({ ...variant, duration: { count: variant.count, median: 40 * 3600, mean: 40 * 3600, total: 0, min: 0, max: 0 } })),
    } as unknown as MineraExport;
    const table = variantTable(data, startVariantDurations(traces, column, data.variants));
    expect(table.columns.map((c) => c.header)).toContain("Median duration (hours, from the first step's start)");
    expect([...table.rows][0][5]).toBeCloseTo(44 + 19 / 60, 6);
    expect(variantTable(data).columns.map((c) => c.header)).toContain("Median duration (hours)");
    expect([...variantTable(data).rows][0][5]).toBe(40);
  });

  it("shows them in the map's variant list on a log with its cases at hand", () => {
    const data = {
      dataset: "x", trace_count: 12, event_count: 28,
      activities: [{ name: "Aufnahme" }, { name: "Versand" }, { name: "Prüfung" }],
      event_attributes: [{ key: "Beginn" }],
      variants: variants.slice(0, 2).map((variant) => ({ ...variant, duration: { count: variant.count, median: 40 * 3600 + 47 * 60, mean: 0, total: 0, min: 0, max: 0 } })),
      traces,
    } as unknown as MineraExport;
    const html = renderToStaticMarkup(createElement(VariantList, { data, selected: null, onSelect: () => {} }));
    expect(html).toContain("median time from the first step&#x27;s start to the last step&#x27;s end");
    expect(html).toContain(">1.8 days<");
    expect(html).not.toContain(">1.7 days<");
  });
});

describe("Timing's duration bands keep through the duration filter (round LM-C42)", () => {
  it("reads a band as one phrase", () => {
    expect(describeFilters({ caseDurationMin: 64800, caseDurationMax: 86400, caseDurationStartColumn: "Beginn" }))
      .toEqual(["duration 18 hours to 1 day from the first step's start"]);
    expect(describeFilters({ caseDurationMin: 0, caseDurationMax: 86400 })).toEqual(["duration at most 1 day"]);
  });
});
