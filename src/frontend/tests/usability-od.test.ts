// Round OD: the cases of a table are opened as rows of that table, in place of an XES five times as large.
import { afterEach, describe, expect, it, vi } from "vitest";
import { withoutFilters, withoutOwnFilters, type CarriedFilters } from "../src/carry-filters";
import { requestClusterLog, type ClusterAnalysis } from "../src/clustering-workspace";
import { holdsTableRows, keptUpload, keptXesFile } from "../src/kept-uploads";

const analysis = { analysis_id: "3", source_id: "7" } as ClusterAnalysis;
afterEach(() => vi.unstubAllGlobals());

describe("a group's cases as rows of the table", () => {
  it("names them as a table and knows them for one", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response("case;step\n1;a\n", { headers: { "Content-Type": "text/csv; charset=utf-8", "X-Minera-Kept-Upload": "kept-9" } })));
    const file = await requestClusterLog(analysis, "c/1", "orders - group 2.xes");
    expect([file.name, file.type, await file.text(), keptUpload(file), holdsTableRows(file)]).toEqual(["orders - group 2.csv", "text/csv", "case;step\n1;a\n", "kept-9", true]);
  });

  it("leaves an XES an XES, and a table somebody picked is read as any other", () => {
    const xes = keptXesFile(new Blob(["<log/>"], { type: "application/xml" }), "orders.xes");
    expect([xes.name, holdsTableRows(xes)]).toEqual(["orders.xes", false]);
    expect(holdsTableRows(new File(["a,b\n"], "orders.csv", { type: "text/csv" }))).toBe(false);
  });
});

describe("what is offered on cases cut out of a log", () => {
  const carried = (targets: unknown[], rules?: unknown[]) => ({ from: "orders.csv", filters: { top_variants: 3 }, setup: { targets, rules, compare: null } }) as unknown as CarriedFilters;
  it("is what the log was held to, never its filters", () => {
    const target = { id: "whole" }, rule = { kind: "before" };
    expect(withoutFilters(carried([target]))).toEqual({ ...carried([target]), filters: {} });
    expect(withoutFilters(carried([], [rule]))?.filters).toEqual({});
    expect(withoutFilters(carried([]))).toBeNull();
    expect(withoutFilters(null)).toBeNull();
    expect(withoutOwnFilters("other.csv", carried([]))).toEqual(carried([]));
  });
});
