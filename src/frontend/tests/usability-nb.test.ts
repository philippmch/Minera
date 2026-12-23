import { describe, expect, it } from "vitest";
import { plainClusteringError } from "../src/components/ClusteringWorkspace";
import { organizationalErrorText } from "../src/components/OrganizationalWorkspace";
import { dfgDiscoveryTables, type DfgDiscovery } from "../src/dfg-discovery";
import { DEFAULT_EMBEDDING_SEARCH, embeddingSearchError, embeddingSearchOptions } from "../src/embedding-search";
import { diagnosticCsv, diagnosticRowCount, lazyDiagnosticTable, nativeObjectTables } from "../src/model-diagnostics";
import { parseNativeJson } from "../src/native-json";

// Round NB: "Run native DFG discovery" with every variant ticked stopped the page for ten seconds on 860,000 events, since
// every table of the answer was built although one page of one is looked at. A search by text was refused above 10,000 cases.
describe("tables built when they are looked at", () => {
  it("counts the rows without building them, and builds them once", () => {
    let built = 0;
    const table = lazyDiagnosticTable("t", "Title", ["a", "b"], 2, () => { built++; return [[1, "x"], [2, "y"]]; });
    expect(diagnosticRowCount(table)).toBe(2);
    expect(built).toBe(0);
    expect(table.records).toEqual([{ a: 1, b: "x" }, { a: 2, b: "y" }]);
    expect(table.rows).toBe(table.rows);
    expect(built).toBe(1);
    expect(diagnosticCsv(table)).toBe('"a","b"\r\n"1","x"\r\n"2","y"\r\n');
  });
  it("keeps rows and records that are put in their place", () => {
    const table = lazyDiagnosticTable("t", "Title", ["a"], 3, () => [[1], [2], [3]]);
    table.rows = [[9]];
    expect(diagnosticRowCount(table)).toBe(1);
    expect(table.records).toEqual([{ a: 9 }]);
    table.records = ["own"];
    expect({ ...table }).toEqual({ id: "t", title: "Title", columns: ["a"], rows: [[9]], records: ["own"] });
  });
  it("gives a result's tables as many rows as it says", () => {
    const value = parseNativeJson('{"count":12345678901234567890,"list":[{"a":1},{"b":[1,2.0]},7],"empty":[],"inner":{"x":null}}') as object;
    const tables = nativeObjectTables(value);
    expect(tables.map(table => table.id)).toEqual(["summary", "/list", "/empty", "/inner"]);
    for (const table of tables) expect(table.rows).toHaveLength(diagnosticRowCount(table));
    expect(tables[0].rows[0]).toEqual(["count", "number", "12345678901234567890"]);
    expect(tables.find(table => table.id === "/list")!.columns).toEqual(["row_index", "a", "b", "value"]);
  });
  it("lists every sample of a process map's times", () => {
    const summary = { count: 2, mean: 3, median: 3, min: 2, max: 4, stdev: 1, sum: 6 };
    const performance_dfg = [{ source: 0, target: 1, summary, raw_values: [2, 4], value: 3 }, { source: 1, target: 1, summary, raw_values: [5], value: 5 }];
    const value = { family: "DFG_DISCOVERY", result: { activities: [{ name: "A" }, { name: "B" }], dfg_variants: { statistical: [
      { variant: "performance", performance_dfg },
      { variant: "case_attributes", case_attributes: { edges: [{ source: 0, target: 1, attributes: [{ attribute: "Region", values: [{ value: "North", count: 2 }, { value: "South", count: 1 }] }] }], nodes: [{ activity: 1, attributes: [{ attribute: "Region", values: [{ value: "North", count: 3 }] }] }] } },
    ], causal: [{ variant: "alpha", relations: [{ source: 0, target: 1, value: 1 }] }] } } } as unknown as DfgDiscovery;
    const tables = dfgDiscoveryTables(value, new URLSearchParams({ source_id: "s", dfg_window: "1" }));
    for (const table of tables) expect(table.rows, table.id).toHaveLength(diagnosticRowCount(table));
    const table = (id: string) => tables.find(item => item.id === id)!;
    expect(table("statistical/performance/raw_samples").rows).toEqual([[0, "A", 1, "B", 0, 2], [0, "A", 1, "B", 1, 4], [1, "B", 1, "B", 0, 5]]);
    expect(table("statistical/performance/performance").records).toBe(performance_dfg);
    expect(table("statistical/case_attributes/attributes").rows).toEqual([
      ["edge", 0, "A", 1, "B", "Region", "North", 2], ["edge", 0, "A", 1, "B", "Region", "South", 1], ["node", 1, "B", "", "", "Region", "North", 3]]);
    expect(table("configuration").records).toEqual([{ parameter: "source_id", value: "s" }, { parameter: "dfg_window", value: "1" }]);
    expect(diagnosticRowCount(table("causal/alpha/relations"))).toBe(1);
  });
});

describe("searching a big log by text", () => {
  it("looks through every case where no limit is entered", () => {
    expect(embeddingSearchOptions(DEFAULT_EMBEDDING_SEARCH, "claim rejected").embedding_max_items).toBe(1_000_000);
    expect(embeddingSearchOptions({ ...DEFAULT_EMBEDDING_SEARCH, variant: "events_transformers" }, "rejected").embedding_max_items).toBe(1_000_000);
  });
  it("stays at 10,000 for a vector of every case and for a local encoder", () => {
    expect(embeddingSearchOptions(DEFAULT_EMBEDDING_SEARCH).embedding_max_items).toBe(10_000);
    expect(embeddingSearchOptions({ ...DEFAULT_EMBEDDING_SEARCH, provider: "transformer" }, "rejected").embedding_max_items).toBe(10_000);
    expect(embeddingSearchOptions({ ...DEFAULT_EMBEDDING_SEARCH, maxItems: "250" }, "rejected").embedding_max_items).toBe(250);
  });
});

describe("refusals in words", () => {
  it("names the setting to change", () => {
    expect(embeddingSearchError(new Error("embeddings: case count exceeds max_items"))).toMatch(/^This log has more cases than the item limit allows\. Raise "Item limit"/);
    expect(embeddingSearchError(new Error("embeddings: event count exceeds max_items"))).toContain("more events");
    expect(plainClusteringError("clustering: group bound exceeded", 110_000)).toContain('"Maximum groups"');
    expect(organizationalErrorText("resource_profiles_activity: required for selected metric")).toContain('"Profile activity"');
    expect(organizationalErrorText("anything else")).toBe("anything else");
  });
});
