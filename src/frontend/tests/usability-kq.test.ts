import { afterEach, describe, expect, it, vi } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { casesWithActivitySql, longCasesSql, queryLogName, queryRoles, readableCell, starterQuestions } from "../src/query-starters";
import { queryCellText } from "../src/log-query";
import { anonymizationErrorText, attributeOptions, blocklistHint, DEFAULT_PATH_LENGTH, releaseSummary, type AnonymizationRelease } from "../src/anonymization";
import { AnonymizationWorkspace } from "../src/components/AnonymizationWorkspace";
import { edgeHeat, HEAT_LABELS } from "../src/process-map-heat";
import { objectTypeColors, OBJECT_TYPE_COLORS } from "../src/object-type-colors";
import { GZIP_XES_CEILING_BYTES, mineActiveDataset } from "../src/api";
import type { MineraExport } from "../src/types";

afterEach(() => vi.unstubAllGlobals());

describe("ready-made queries", () => {
  it("finds the log roles by XES names and by common CSV headers", () => {
    expect(queryRoles(["org:group", "org:resource", "concept:name", "time:timestamp", "case:concept:name", "__minera_event_index"], "__minera_event_index"))
      .toEqual({ case: "case:concept:name", activity: "concept:name", timestamp: "time:timestamp", resource: "org:resource" });
    expect(queryRoles(["Case ID", "Activity", "Resource", "Complete Timestamp", "Costs"])).toEqual({ case: "Case ID", activity: "Activity", timestamp: "Complete Timestamp", resource: "Resource" });
    // pm4py's CSV keeps both the XES names and plain copies; the XES names win.
    expect(queryRoles(["Unnamed: 0", "concept:name", "Activity", "case:concept:name", "time:timestamp"]).activity).toBe("concept:name");
    expect(queryRoles(["a", "b"])).toEqual({});
  });
  it("writes the questions with quoted names and the engine's own day arithmetic", () => {
    const roles = { case: "Case ID", activity: "Activity", timestamp: "Complete Timestamp", resource: "Resource" };
    const sqlite = starterQuestions(roles, "dataframe", "sqlite", "__minera_event_index");
    expect(sqlite.map(item => item.label)).toEqual(["How often each activity happens", "Which cases take longest", "Who does the most work", "How cases end"]);
    expect(sqlite[0].sql).toContain('SELECT "Activity" AS activity, COUNT(*) AS events, COUNT(DISTINCT "Case ID") AS cases');
    expect(sqlite[1].sql).toContain('julianday(MAX("Complete Timestamp")) - julianday(MIN("Complete Timestamp"))');
    expect(sqlite[3].sql).toContain('ORDER BY "Complete Timestamp" DESC, "__minera_event_index" DESC');
    expect(starterQuestions(roles, "dataframe", "duckdb", "__minera_event_index")[1].sql).toContain("epoch(MAX(CAST(");
    expect(starterQuestions({ activity: "x" }, "t", "sqlite", "i").map(item => item.id)).toEqual(["activities"]);
  });
  it("keeps cases with or without an activity, or longer than some days, as whole-event selections", () => {
    const roles = { case: "case:concept:name", activity: "concept:name", timestamp: "time:timestamp" };
    expect(casesWithActivitySql(roles, "dataframe", "Ann's check")).toBe(`SELECT *\nFROM "dataframe"\nWHERE "case:concept:name" IN (SELECT "case:concept:name" FROM "dataframe" WHERE "concept:name" = 'Ann''s check')`);
    expect(casesWithActivitySql(roles, "dataframe", "A", true)).toContain("NOT IN");
    expect(longCasesSql(roles, "dataframe", "sqlite", 30)).toContain("HAVING ROUND(julianday(MAX(\"time:timestamp\")) - julianday(MIN(\"time:timestamp\")), 2) > 30");
    expect(casesWithActivitySql({ activity: "a" }, "t", "A")).toBeNull();
    expect(longCasesSql(roles, "t", "sqlite", Number.NaN)).toBeNull();
  });
  it("shortens float tails for reading and names the opened log after its source", () => {
    expect(readableCell(167.81999999999999, queryCellText)).toBe("167.82");
    expect(readableCell(10017, queryCellText)).toBe("10017");
    expect(readableCell(null, queryCellText)).toBe("NULL");
    expect(queryLogName("receipt.xes", "xes")).toBe("receipt - query.xes");
    expect(queryLogName("orders.csv.gz", "xes")).toBe("orders - query.xes");
    expect(queryLogName(undefined, "json")).toBe("log - query.json");
  });
});

describe("anonymize with defaults that finish", () => {
  const form = { epsilon: "1", noise: "secure" as const, seed: "0", traces: "100", distance: "3", blocklist: "" };
  it("leaves an empty attribute list out (the server refused it and step 2 always failed)", () => {
    expect(attributeOptions(form)).not.toHaveProperty("pripel_blocklist");
    expect(attributeOptions({ ...form, blocklist: " \norg:resource\n" }).pripel_blocklist).toEqual(["org:resource"]);
  });
  it("starts on a path length that releases receipt in about a second and explains the bounds", () => {
    expect(DEFAULT_PATH_LENGTH).toBe(8);
    const data = { dataset: "fixture.csv", trace_count: 2, event_count: 3, activities: [], edges: [], variants: [], trace_summary: { max_trace_length: 25 } } as unknown as MineraExport;
    const html = renderToStaticMarkup(createElement(AnonymizationWorkspace, { data, available: true, mining: false, onOpenReleased: vi.fn() }));
    expect(html).toContain("Longest path kept");
    expect(html).toContain("Each extra step multiplies the work");
    expect(anonymizationErrorText("trace variant query: candidate safety bound exceeded")).toMatch(/Lower "Longest path kept"/);
    expect(anonymizationErrorText("trace variant query: released variants exceed max_output_variants")).toMatch(/candidate variant limit/);
    expect(anonymizationErrorText("other")).toBe("other");
    expect(blocklistHint({ columns: ["concept:name", "org:resource", "case:x", "idx"], event_index_column: "idx" })).toBe("For example:\norg:resource");
  });
  it("summarises a release in words instead of the method's bare status", () => {
    const release = { result: { family: "TRACE_VARIANT_QUERY", variant: "sacofa", epsilon: 1, k: 8, frequencies: [{ activities: ["a"], count: 2 }], log: { traces: [{}, {}, {}] } } } as unknown as AnonymizationRelease;
    expect(releaseSummary(release, 1434)).toBe("1,434 cases in the source, 3 released with 1 distinct paths (ε 1, paths cut after 8 steps). The noise drops rare paths and adds copies and invented ones, so counts differ from the source on purpose.");
  });
});

describe("process map performance colours", () => {
  it("ranks waits into five buckets and labels the heaviest total waits on dense maps", () => {
    const edges = Array.from({ length: 20 }, (_, index) => ({ key: `e${index}`, count: 20 - index, duration: index * 60 }));
    const heat = edgeHeat([...edges, { key: "start", count: 5 }], false);
    expect(heat.get("e0")!.bucket).toBe(0);
    expect(heat.get("e19")!.bucket).toBe(4);
    expect(heat.get("start")!.bucket).toBe(-1);
    expect([...heat.values()].filter(item => item.label)).toHaveLength(HEAT_LABELS);
    expect(heat.get("e0")!.label).toBe(false);
    expect(edgeHeat(edges, true).get("e0")!.label).toBe(true);
  });
});

describe("object-centric colours", () => {
  it("gives each object type a stable colour by name", () => {
    const colors = objectTypeColors(["offers", "applications", "offers"]);
    expect([...colors]).toEqual([["applications", OBJECT_TYPE_COLORS[0]], ["offers", OBJECT_TYPE_COLORS[1]]]);
  });
});

describe("large gzip XES logs", () => {
  it("asks for the server's expansion ceiling for .xes.gz uploads only", async () => {
    const sent: FormData[] = [];
    vi.stubGlobal("fetch", vi.fn(async (_path: string, init: RequestInit) => { sent.push(init.body as FormData); return new Response(JSON.stringify({ error: "stop" }), { status: 400 }); }));
    await expect(mineActiveDataset(new File(["x"], "big.xes.gz"), {})).rejects.toThrow();
    expect(sent[0].get("xes_max_decompressed_bytes")).toBe(String(GZIP_XES_CEILING_BYTES));
    await expect(mineActiveDataset(new File(["x"], "plain.xes"), {})).rejects.toThrow();
    expect(sent[1].get("xes_max_decompressed_bytes")).toBeNull();
  });
  it("falls back to the request default on a server started with a lower ceiling", async () => {
    const sent: FormData[] = [];
    vi.stubGlobal("fetch", vi.fn(async (_path: string, init: RequestInit) => {
      sent.push(init.body as FormData);
      return new Response(JSON.stringify({ error: sent.length === 1 ? "xes_max_decompressed_bytes 2147483648 is above the server's ceiling of 1000 bytes; start minera_server with --max-xes-decompressed-bytes 2147483648 (or more) to allow it" : "second" }), { status: 400 });
    }));
    await expect(mineActiveDataset(new File(["x"], "big.xes.gz"), {})).rejects.toThrow(/second/);
    expect(sent).toHaveLength(2);
    expect(sent[1].get("xes_max_decompressed_bytes")).toBeNull();
    expect(sent[1].get("mining_request_id")).not.toBe(sent[0].get("mining_request_id"));
  });
});
