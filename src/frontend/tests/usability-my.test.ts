import { afterEach, describe, expect, it, vi } from "vitest";
import { rulesTellMore } from "../src/conformance";
import { decisionTables, defaultDecisionForm, encodedDecisions, runDecisionWorkspace } from "../src/decision-workspace";
import type { LogQuerySchema } from "../src/log-query";
import { isLogQuerySchema, requestLogQuerySchema } from "../src/log-query";
import { cubeLogRoles } from "../src/process-cube-log";
import { openLogEventCsv } from "../src/stream-open-log";
import { isDecisionAttributeTablesResult } from "../src/types";

// Round MY: the decision tables of a big log come by attribute with their first rows, and the tools that read the open
// log's table use the columns it was opened with.
const schema = (columns: string[], roles?: LogQuerySchema["roles"]): LogQuerySchema => ({ family: "LOG_QUERY_SCHEMA", source_id: "7", dataset: "orders.csv", event_count: 2, case_count: 1, table_name: "dataframe", event_index_column: "__minera_event_index", sqlite_available: true, duckdb_configured: false, columns, ...(roles === undefined ? {} : { roles }) });
const json = (value: unknown, status = 200) => new Response(JSON.stringify(value), { status, headers: { "Content-Type": "application/json" } });
const attributes = {
  family: "DECISION_TABLES", variant: "attributes", activity_attribute: "concept:name", trace_count: 80000, observed_traces: 80000, replayed_traces: 80000, aligned_traces: 0, alignment_failures: 0,
  tables: [{ place: 4, classes: ["Pay", "Cancel"], attributes: [{ key: "Amount", numeric: true, value_count: 900 }, { key: "Order", numeric: false, value_count: 80000 }], row_count: 80000, rows: [{ values: ["12.5", "o1"], target: 0 }, { values: [null, "o2"], target: 1 }] }],
};
const workspace = (result: unknown) => ({ family: "DECISION_WORKSPACE", source_id: "7", dataset: "orders.csv", miner: "inductive", mode: "tables", source: { case_count: 1, event_count: 2 }, result, underlying_pnml: "<pnml></pnml>" });

afterEach(() => vi.unstubAllGlobals());

describe("decision tables of a big log", () => {
  it("shows the first rows by attribute and asks the backend for the whole CSV", async () => {
    const urls: string[] = [];
    vi.stubGlobal("fetch", vi.fn(async (url: string) => {
      urls.push(String(url));
      return String(url).includes("table_csv") ? new Response("row_position,target,class,Amount,Order\n", { headers: { "Content-Type": "text/csv" } }) : json(workspace(attributes));
    }));
    const run = await runDecisionWorkspace({ ...defaultDecisionForm("inductive"), mode: "tables" }, schema(["Order"]));
    expect(new URL(urls[0], "http://x").searchParams.get("preview_rows")).toBe("200");
    expect(encodedDecisions(run.value.result).variant).toBe("attributes");
    const training = run.tables.training_0;
    expect(training.columns).toEqual(["row_position", "target", "class", "Amount", "Order"]);
    expect([training.count, training.whole]).toEqual([2, { rows: 80000, place: 4 }]);
    expect(training.rowAt(1)).toEqual([1, 1, "Cancel", null, "o2"]);
    expect(run.tables.attributes.rowAt(1).slice(2)).toEqual(["Order", false, 80000]);
    const csv = await run.wholeTable!(4);
    expect(await csv.text()).toContain("Amount,Order");
    const asked = new URL(urls[1], "http://x").searchParams;
    expect([asked.get("table_csv"), asked.get("preview_rows"), asked.get("miner"), asked.get("source_id")]).toEqual(["4", null, "inductive", "7"]);
  });

  it("says why the whole CSV failed", async () => {
    vi.stubGlobal("fetch", vi.fn(async (url: string) => String(url).includes("table_csv") ? json({ error: "the log makes no choice at place 9" }, 400) : json(workspace(attributes))));
    const run = await runDecisionWorkspace({ ...defaultDecisionForm("inductive"), mode: "tables" }, schema(["Order"]));
    await expect(run.wholeTable!(9)).rejects.toThrow("no choice at place 9");
  });

  it("refuses rows that do not fit their attributes", () => {
    expect(isDecisionAttributeTablesResult(attributes)).toBe(true);
    const short = structuredClone(attributes);
    short.tables[0].rows[0].values.pop();
    expect(isDecisionAttributeTablesResult(short)).toBe(false);
  });

  it("keeps the lists of a table that fits as they were", () => {
    const encoded = { ...attributes, variant: "encoded", tables: [{ place: 4, classes: ["Pay", "Cancel"], feature_names: ["Amount"], rows: [{ features: [12.5], target: 0 }] }] };
    const tables = decisionTables(workspace(encoded) as never);
    expect(tables.training_0.whole).toBeUndefined();
    expect(tables.decision_points.columns).toContain("native_table_json");
  });
});

describe("rules of a choice", () => {
  it("are listed where they tell more than guessing", () => {
    // 5 of 92,774 cases told right by an order number: both shares read 86.2%.
    expect(rulesTellMore({ accuracy: 0.86237, majority_share: 0.8623 })).toBe(false);
    expect(rulesTellMore({ accuracy: 0.871, majority_share: 0.8623 })).toBe(true);
    expect(rulesTellMore({ accuracy: 1, majority_share: 0.995 })).toBe(true);
  });
});

describe("the columns the open log has", () => {
  const known = { case: "case concept:name", activity: "event concept:name", timestamp: "event time:timestamp", resource: null };
  const columns = ["case concept:name", "event concept:name", "event time:timestamp", "Case ID", "__minera_event_index"];

  it("are those it was opened with, not those the headers suggest", () => {
    expect(cubeLogRoles(columns, known)).toEqual({ caseColumn: "case concept:name", activityColumn: "event concept:name", timestampColumn: "event time:timestamp", resourceColumn: undefined });
    expect(cubeLogRoles(["Case ID", "Activity"], null)?.caseColumn).toBe("Case ID");
  });

  it("are asked for with the schema only where a tool needs them", async () => {
    const urls: string[] = [];
    vi.stubGlobal("fetch", vi.fn(async (url: string) => { urls.push(String(url)); return json(schema(columns, known)); }));
    await requestLogQuerySchema();
    expect((await requestLogQuerySchema(undefined, true)).roles).toEqual(known);
    expect(urls.map((url) => url.includes("roles=true"))).toEqual([false, true]);
    expect(isLogQuerySchema(schema(columns, { ...known, case: 5 as never }))).toBe(false);
  });

  it("let any log replay as a stream", async () => {
    const queries: string[] = [];
    vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
      if (String(url).includes("/schema")) return json(schema(columns, known));
      queries.push(new TextDecoder().decode(await new Response(init?.body).arrayBuffer()));
      return json({ family: "LOG_QUERY", engine: "sqlite", source_id: "7", sql: "", event_index_column: "__minera_event_index", columns: ["a", "b", "c"], rows: [["1", "Pay, twice", "2024-01-01"]], output_truncated: false, can_filter: false, selected_event_indices: [] });
    }));
    const file = await openLogEventCsv();
    expect(await file.text()).toBe('case_id,activity,timestamp\n1,"Pay, twice",2024-01-01\n');
    expect(queries[0]).toContain('CAST("case concept:name" AS TEXT), CAST("event concept:name" AS TEXT), "event time:timestamp"');
  });
});
