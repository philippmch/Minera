import { describe, expect, it } from "vitest";
import { suggestCsvColumns } from "../src/app-logic";
import { readableViewBox } from "../src/graph-viewport";
import { mineFormEntries } from "../src/api";
import { sourceImportOptions } from "../src/source-import-options";

describe("CSV column suggestions", () => {
  it("leaves headers the importer reads on its own alone", () => {
    expect(suggestCsvColumns(["case_id", "activity", "timestamp", "resource"])).toEqual({});
    expect(suggestCsvColumns(["case_id", "concept:name", "time:timestamp", "org:resource"])).toEqual({});
  });

  it("maps pm4py's flat export", () => {
    expect(suggestCsvColumns(["case:channel", "case:concept:name", "concept:instance", "concept:name", "lifecycle:transition", "org:group", "org:resource", "time:timestamp"]))
      .toEqual({ caseColumn: "case:concept:name" });
  });

  it("maps Disco and ProM style headers", () => {
    expect(suggestCsvColumns(["Case ID", "Activity", "Complete Timestamp", "Resource", "Variant"]))
      .toEqual({ caseColumn: "Case ID", activityColumn: "Activity", timestampColumn: "Complete Timestamp", resourceColumn: "Resource" });
    expect(suggestCsvColumns(["CaseID", "Event", "Start Time", "End Time", "User"]))
      .toEqual({ caseColumn: "CaseID", activityColumn: "Event", timestampColumn: "End Time", resourceColumn: "User" });
  });

  it("never gives one column two roles and skips unknown headers", () => {
    expect(suggestCsvColumns(["case", "time"])).toEqual({ caseColumn: "case", timestampColumn: "time" });
    expect(suggestCsvColumns(["a", "b", "c"])).toEqual({});
  });

  it("sends and keeps resource and lifecycle columns", () => {
    const entries = mineFormEntries({ resourceColumn: "User", lifecycleColumn: "Transition" });
    expect(entries).toContainEqual(["resource_column", "User"]);
    expect(entries).toContainEqual(["lifecycle_column", "Transition"]);
    expect(sourceImportOptions({ resourceColumn: "User", lifecycleColumn: "Transition", topVariants: 3 })).toEqual({ resourceColumn: "User", lifecycleColumn: "Transition" });
  });
});

describe("readable first view of a graph", () => {
  const rect = { left: 0, top: 0, width: 600, height: 400 };
  it("keeps the whole fit when labels stay readable", () => {
    const full = { x: -100, y: -50, w: 600, h: 400 };
    expect(readableViewBox(full, rect)).toEqual(full);
  });
  it("opens a tall graph at its top, centred on the given x", () => {
    const full = { x: -1000, y: -60, w: 2000, h: 3000 };
    const view = readableViewBox(full, rect, 0);
    expect(view.w).toBeCloseTo(600 * 1.35);
    expect(view.h).toBeCloseTo(400 * 1.35);
    expect(view.y).toBe(-60);
    expect(view.x).toBeGreaterThanOrEqual(full.x);
    expect(view.x + view.w).toBeLessThanOrEqual(full.x + full.w + 1e-9);
  });
  it("falls back to the fit without a measured element", () => {
    const full = { x: 0, y: 0, w: 800, h: 3000 };
    expect(readableViewBox(full, { left: 0, top: 0, width: 0, height: 0 })).toEqual(full);
  });
});
