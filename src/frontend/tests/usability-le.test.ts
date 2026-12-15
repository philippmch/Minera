// Round LE: the Process models view discovers without the cases (include_traces=false) and fetches the
// complete response only for the files that hold them.
import { afterEach, describe, expect, it, vi } from "vitest";
import { completeWorkflowDiscovery, completeWorkflowDiscoveryBlob, defaultWorkflowForm, runWorkflowDiscovery, validWorkflowDiscovery, workflowReportBlob, type WorkflowDiscovery } from "../src/workflow-discovery";
import { parseNativeJson } from "../src/native-json";
import type { LogQuerySchema } from "../src/log-query";

const fixtures = import.meta.glob<string>("./fixtures/structured-discovery-inductive-log.json", { eager: true, query: "?raw", import: "default" });
const complete = Object.values(fixtures)[0];
const full = parseNativeJson(complete) as WorkflowDiscovery;
/** The same response as the backend sends it with include_traces=false. */
function compactRaw(): string {
  const value = JSON.parse(complete);
  delete value.result.traces;
  value.source_xes = null;
  return JSON.stringify(value);
}
const schema = { source_id: full.source_id, case_count: full.source.case_count, event_count: full.source.event_count } as LogQuerySchema;
afterEach(() => vi.unstubAllGlobals());

describe("workflow discovery leaves the cases out (round LE)", () => {
  it("asks without the cases and marks the run", async () => {
    const fetch = vi.fn(async () => new Response(compactRaw()));
    vi.stubGlobal("fetch", fetch);
    const run = await runWorkflowDiscovery("inductive", defaultWorkflowForm("log"), schema);
    const url = String((fetch.mock.calls[0] as unknown[])[0]);
    expect(new URL(url, "http://x").searchParams.get("include_traces")).toBe("false");
    expect(run.casesLeftOut).toBe(true);
    expect(run.value.result.traces).toBeUndefined();
    expect(run.value.source_xes).toBeNull();
    expect(run.query).not.toContain("include_traces");
    // The configuration table and the report name the request the user made.
    const params = Array.from({ length: run.tables.configuration.count }, (_, i) => run.tables.configuration.rowAt(i)[0]);
    expect(params).not.toContain("include_traces");
  });

  it("accepts a null adapted source but not a missing one", () => {
    expect(validWorkflowDiscovery({ ...full, source_xes: null })).toBe(true);
    expect(validWorkflowDiscovery({ ...full, source_xes: undefined })).toBe(false);
  });

  it("keeps a complete response as it is", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(complete)));
    const run = await runWorkflowDiscovery("inductive", defaultWorkflowForm("log"), schema);
    expect(run.casesLeftOut).toBeUndefined();
    expect(await (await completeWorkflowDiscoveryBlob(run)).text()).toBe(complete);
    expect(await completeWorkflowDiscovery(run)).toBe(run.value);
  });

  it("fetches the complete response for the files that hold the cases", async () => {
    const fetch = vi.fn(async () => new Response(compactRaw()));
    vi.stubGlobal("fetch", fetch);
    const run = await runWorkflowDiscovery("inductive", defaultWorkflowForm("log"), schema);
    fetch.mockImplementation(async () => new Response(complete));
    const blob = await completeWorkflowDiscoveryBlob(run);
    expect(await blob.text()).toBe(complete);
    const again = String((fetch.mock.calls[1] as unknown[])[0]);
    expect(again).toBe("/api/discover-workflow?" + run.query);
    expect(new URL(again, "http://x").searchParams.has("include_traces")).toBe(false);
    const value = await completeWorkflowDiscovery(run);
    expect(value.source_xes).toBe(full.source_xes);
    expect(value.result.traces?.length).toBe(full.result.traces?.length);
    const report = JSON.parse(await (await workflowReportBlob(run)).text());
    expect(report.family).toBe("WORKFLOW_DISCOVERY_REPORT");
    expect(report.request.parameters.include_traces).toBeUndefined();
    expect(report.response).toEqual(JSON.parse(complete));
  });

  it("says why when the repeated discovery fails or answers another source", async () => {
    const fetch = vi.fn(async () => new Response(compactRaw()));
    vi.stubGlobal("fetch", fetch);
    const run = await runWorkflowDiscovery("inductive", defaultWorkflowForm("log"), schema);
    fetch.mockImplementation(async () => new Response('{"error":"the source log changed; refresh the discovery source"}', { status: 400 }));
    await expect(completeWorkflowDiscoveryBlob(run)).rejects.toThrow(/source log changed/);
    const other = JSON.parse(complete);
    other.source_id = "another";
    fetch.mockImplementation(async () => new Response(JSON.stringify(other)));
    await expect(completeWorkflowDiscovery(run)).rejects.toThrow(/does not match this run/);
  });
});

import { runGraphDiscovery, defaultTransitionForm, type GraphDiscovery } from "../src/graph-discovery";
import { completeRequestFor, completeResponseBlob, runCompleteResult, runJsonBlob, runReportBlob, withoutCases } from "../src/complete-response";

const graphFixtures = import.meta.glob<string>("./fixtures/graph-discovery-transition-forward-sequence.json", { eager: true, query: "?raw", import: "default" });
const graphComplete = Object.values(graphFixtures)[0];

describe("the discovery tools leave the cases out (round LE)", () => {
  it("marks the flag on a path", () => {
    expect(withoutCases("/api/discover-dfg?a=1")).toBe("/api/discover-dfg?a=1&include_traces=false");
    expect(withoutCases("/api/x")).toBe("/api/x?include_traces=false");
  });

  it("keeps the complete request only when the result has no cases", () => {
    const request = { path: "/api/x?a=1", reportFamily: "X_REPORT", reportRequest: {} };
    expect(completeRequestFor({ result: { traces: [] } }, request)).toBeUndefined();
    expect(completeRequestFor({ result: {} }, request)).toBe(request);
    expect(completeRequestFor({ error: "no" }, request)).toBeUndefined();
  });

  it("asks a tool without the cases and fetches them for its files", async () => {
    const expected = parseNativeJson(graphComplete) as GraphDiscovery;
    const compact = JSON.parse(graphComplete);
    delete compact.result.traces;
    const fetch = vi.fn(async () => new Response(JSON.stringify(compact)));
    vi.stubGlobal("fetch", fetch);
    const run = await runGraphDiscovery("transition_system", { ...defaultTransitionForm(), window: "2", includeData: true, activity: "phase" }, { source_id: expected.source_id, case_count: expected.source.case_count, event_count: expected.source.event_count } as LogQuerySchema);
    expect(new URL(String((fetch.mock.calls[0] as unknown[])[0]), "http://x").searchParams.get("include_traces")).toBe("false");
    expect(run.complete?.path).toMatch(/^\/api\/discover-graph\?/);
    expect(run.complete?.path).not.toContain("include_traces");
    expect(JSON.parse(run.report).request.parameters.include_traces).toBeUndefined();
    fetch.mockImplementation(async () => new Response(graphComplete));
    expect(await (await runJsonBlob(run)).text()).toBe(graphComplete);
    expect(String((fetch.mock.calls[1] as unknown[])[0])).toBe(run.complete!.path);
    const report = JSON.parse(await (await runReportBlob(run)).text());
    expect(report.family).toBe("GRAPH_DISCOVERY_REPORT");
    expect(report.request.path).toBe("/api/discover-graph");
    expect(report.response).toEqual(JSON.parse(graphComplete));
    const result = await runCompleteResult(run);
    expect(result.traces?.length).toBe(expected.result.traces?.length);
  });

  it("returns a run's own text when it holds the cases", async () => {
    const run = { raw: "{\"result\":{}}", report: "{\"r\":1}", value: { result: { traces: [] } } };
    expect(await (await runJsonBlob(run)).text()).toBe(run.raw);
    expect(await (await runReportBlob(run)).text()).toBe(run.report);
    expect(await runCompleteResult(run)).toBe(run.value.result);
  });

  it("sends a body again and says why a repeated request failed", async () => {
    const fetch = vi.fn(async (_url: unknown, init?: RequestInit) => new Response(init?.body === "{\"p\":1}" ? "{\"result\":{}}" : "{}"));
    vi.stubGlobal("fetch", fetch);
    const request = { path: "/api/analyze-behavior?a=1", body: "{\"p\":1}", contentType: "application/json", reportFamily: "B", reportRequest: {} };
    expect(await (await completeResponseBlob(request)).text()).toBe("{\"result\":{}}");
    fetch.mockImplementation(async () => new Response("{\"error\":\"the source log changed\"}", { status: 400 }));
    await expect(completeResponseBlob(request)).rejects.toThrow(/source log changed/);
    fetch.mockImplementation(async () => new Response("{\"error\":\"too slow\"}"));
    await expect(runCompleteResult({ value: { result: {} }, complete: request })).rejects.toThrow(/too slow/);
  });
});
