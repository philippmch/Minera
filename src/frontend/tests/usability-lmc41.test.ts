import { describe, expect, it } from "vitest";
import { boundsCaseDuration, durationStartColumn, mayHaveStartColumn, startPathWaitCases, startPathWaits, withDurationStart } from "../src/start-durations";
import { edgeKey } from "../src/layout";
import { pathTable } from "../src/stat-tables";
import { XES_STEP_EVENTS_KEY } from "../src/components/EventLogView";
import type { MineraExport } from "../src/types";
import { mineFormEntries } from "../src/api";
import { describeFilters } from "../src/filter-summary";
import { filterFormSeed } from "../src/filter-form-seed";
import type { Trace } from "../src/types";

// Round LM-C41: the Filters panel's case duration counts from each case's first step start on a log with a start
// column, as Timing's bands and the Event log measure it.
const pad = (value: number) => String(value).padStart(2, "0");
const confirmations = (key = "Beginn"): Trace[] => Array.from({ length: 20 }, (_, index) => ({
  case_id: `A${pad(index)}`, events: [
    { activity: 0, timestamp: `2024-03-${pad(index + 1)}T17:27:00`, attributes: { [key]: `${pad(index + 1)}.03.2024 13:55` } },
    { activity: 1, timestamp: `2024-03-${pad(index + 3)}T10:14:00`, attributes: { [key]: `${pad(index + 3)}.03.2024 08:00` } },
  ],
} as unknown as Trace));

describe("case duration filter from the step starts (round LM-C41)", () => {
  it("finds the start column and its day order", () => {
    expect(durationStartColumn(confirmations())).toEqual({ key: "Beginn", dayFirst: true });
    expect(durationStartColumn([])).toBeNull();
    // A column not named like a start is none.
    expect(durationStartColumn(confirmations("Notiz"))).toBeNull();
  });

  it("adds the column to duration bounds only, and drops one carried from another log", () => {
    const column = { key: "Beginn", dayFirst: true };
    expect(withDurationStart({ caseDurationMin: 151200 }, column)).toEqual({ caseDurationMin: 151200, caseDurationStartColumn: "Beginn", caseDurationStartDayFirst: true });
    expect(withDurationStart({ caseDurationMax: 3600 }, { key: "Start Time", dayFirst: false })).toEqual({ caseDurationMax: 3600, caseDurationStartColumn: "Start Time" });
    expect(withDurationStart({ minLength: 3 } as { minLength: number; caseDurationMin?: number }, column)).toEqual({ minLength: 3 });
    expect(withDurationStart({ caseDurationMin: 60, caseDurationStartColumn: "Von", caseDurationStartDayFirst: true }, null)).toEqual({ caseDurationMin: 60 });
    expect(boundsCaseDuration({ caseDurationMax: 0 })).toBe(true);
    expect(boundsCaseDuration({})).toBe(false);
  });

  it("sends the column with the bounds", () => {
    const entries = mineFormEntries({ caseDurationMin: 151200, caseDurationStartColumn: "Beginn", caseDurationStartDayFirst: true });
    expect(entries).toContainEqual(["case_duration_start_column", "Beginn"]);
    expect(entries).toContainEqual(["case_duration_start_day_first", "true"]);
    const monthFirst = mineFormEntries({ caseDurationMax: 60, caseDurationStartColumn: "Start Time" });
    expect(monthFirst.some(([name]) => name === "case_duration_start_day_first")).toBe(false);
    expect(mineFormEntries({ caseDurationStartColumn: "Beginn" }).some(([name]) => name.startsWith("case_duration"))).toBe(false);
  });

  it("says where the duration starts, and the form leaves the column to the app", () => {
    expect(describeFilters({ caseDurationMin: 151200, caseDurationStartColumn: "Beginn" })).toContain("duration at least 42 hours from the first step's start");
    expect(describeFilters({ caseDurationMin: 3600, caseDurationMax: 7200, caseDurationStartColumn: "Beginn" }))
      .toEqual(expect.arrayContaining(["duration at least 1 hour", "duration at most 2 hours from the first step's start"]));
    expect(describeFilters({ caseDurationMin: 151200 })).toContain("duration at least 42 hours");
    const { seed, carried } = filterFormSeed({ caseDurationMin: 151200, caseDurationStartColumn: "Beginn", caseDurationStartDayFirst: true });
    expect(seed.caseDurationMin).toBeDefined();
    expect(carried).toEqual({});
  });
});

describe("Process map waits from the step starts (round LM-C41)", () => {
  // Case i: Aufnahme 13:55-17:27 on day i+1, then Versand 08:00-10:14 two days on: waits from 17:27 to 08:00.
  const traces = confirmations();
  const column = { kind: "column" as const, key: "Beginn", dayFirst: true };
  it("measures each path from one step's end to the next one's start", () => {
    const waits = startPathWaits(traces, column);
    const wait = waits.get(edgeKey(0, 1))!;
    expect(wait.count).toBe(20);
    expect(wait.median).toBe((24 + 14 + 33 / 60) * 3600);
    // End to end would include Versand's own 2 h 14 min.
    expect(wait.median).toBeLessThan((24 + 16 + 47 / 60) * 3600);
    // A hidden step is passed through, as the map draws it.
    expect(startPathWaits(traces, column, undefined, new Set([1])).size).toBe(0);
  });

  it("keeps the cases waiting so long on a path, by id", () => {
    const at = (index: number) => `A${String(index).padStart(2, "0")}`;
    expect(startPathWaitCases(traces, column, 0, 1, { min: 3600 })).toEqual(traces.map((_, index) => at(index)));
    expect(startPathWaitCases(traces, column, 0, 1, { max: 3600 })).toEqual([]);
    expect(startPathWaitCases(traces, column, 1, 0, { min: 0 })).toEqual([]);
    // In working time (here: only every second hour counts).
    const half = (start: number, end: number) => (end - start) / 2000;
    expect(startPathWaitCases(traces, column, 0, 1, { max: 20 * 3600 }, half)).toHaveLength(20);
    expect(startPathWaitCases(traces, column, 0, 1, { max: 20 * 3600 })).toHaveLength(0);
  });

  it("loads the cases only for a column named like a start", () => {
    expect(mayHaveStartColumn(["Bearbeiter", "Beginn"])).toBe(true);
    expect(mayHaveStartColumn(["Start Time"])).toBe(true);
    expect(mayHaveStartColumn(["Bearbeiter", "Betrag"])).toBe(false);
  });

  it("names the paths table's waits to the next start", () => {
    const data = { activities: [{ name: "Aufnahme" }, { name: "Versand" }], edges: [{ source: 0, target: 1, count: 20 }], performance: { edges: [] } } as unknown as MineraExport;
    const table = pathTable(data, startPathWaits(traces, column), "hours, to the next step's start");
    expect(table.columns.map((c) => c.header)).toContain("Median wait (hours, to the next step's start)");
    expect(pathTable(data, startPathWaits(traces, column)).columns.map((c) => c.header)).toContain("Median wait (working hours)");
  });

  it("remembers the XES download's start + complete events under its own key", () => {
    expect(XES_STEP_EVENTS_KEY).toBe("minera.xesStepEvents");
  });
});
