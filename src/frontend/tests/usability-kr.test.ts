import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { inlineMiningJson, loadTraces, loadedTraces, markLiveTraces, retainTraces, traceLoad } from "../src/mine-traces";
import { nativeJson } from "../src/native-json";
import type { MineraExport, OcelDiscoveryResult } from "../src/types";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { preparationSummary, preparedLogName, taskVariant, PREPARATION_TASKS, type PreparationRun } from "../src/preparation-workspace";
import { ocelOverview } from "../src/ocel-overview";
import { OcelOverview } from "../src/components/OcelOverview";
import { AskModel } from "../src/components/AskModel";

const RUN = "0123456789abcdef";
const base = {
  dataset: "orders.csv", trace_count: 2, event_count: 3,
  activities: [
    { name: "Register", count: 2, start_count: 2, end_count: 1 },
    { name: "Ship", count: 1, start_count: 0, end_count: 1 },
  ],
  edges: [{ source: 0, target: 1, count: 1 }], variants: [],
};
function lazy(): MineraExport {
  const data = { ...base, source_id: "7", trace_summary: {
    traces: "on_demand", trace_count: 2, event_count: 3, max_trace_length: 2,
    timestamped_trace_count: 2, has_timestamps: true, has_lifecycles: true, lifecycles: ["start", "complete"], run_id: RUN,
  } } as MineraExport;
  markLiveTraces(data);
  return data;
}
const respond = (body: string, status = 200) => new Response(body, { status, headers: { "Content-Type": "application/json" } });
const head = `{"family":"ANALYSIS_TRACES","source_id":"7","run_id":"${RUN}","trace_count":2,"event_count":3`;
const compactBody = `${head},"shape":"compact","traces":[
{"columns":[["cost","note"]]},
{"case_id":"case-1","attributes":{"channel":"web"},"events":[[0,"2024-01-01T08:00:00Z","Ann","start",0,"5",null],[1,"2024-01-01T09:00:00Z",null,"complete"]]},
{"case_id":"case-2","events":[[0,"2024-01-02T08:00:00Z"]]}
]}`;
const fullTraces = '[\n    {"case_id": "case-1", "case_id_state": "present", "events": [{"activity": 0, "timestamp": "2024-01-01T08:00:00Z", "resource": "Ann", "lifecycle": "start", "attributes": {"cost": "5", "note": null}}, {"activity": 1, "timestamp": "2024-01-01T09:00:00Z", "lifecycle": "complete"}]},\n    {"case_id": "case-2", "events": [{"activity": 0, "timestamp": "2024-01-02T08:00:00Z"}]}\n  ]';
const fullBody = `${head},"traces":${fullTraces}}`;

beforeEach(() => retainTraces(null));
afterEach(() => { retainTraces(null); vi.unstubAllGlobals(); });

describe("compact cases for the views", () => {
  it("loads the views' cases compact and reads them as the full ones", async () => {
    const fetch = vi.fn(async (url: string) => respond(url.includes("shape=compact") ? compactBody : fullBody));
    vi.stubGlobal("fetch", fetch);
    const data = lazy();
    await loadTraces(data);
    expect(String(fetch.mock.calls[0][0])).toContain("&shape=compact");
    expect(loadedTraces(traceLoad(data))).toEqual([
      { case_id: "case-1", attributes: { channel: "web" }, events: [
        { activity: 0, timestamp: "2024-01-01T08:00:00Z", resource: "Ann", lifecycle: "start", attributes: { cost: "5", note: null } },
        { activity: 1, timestamp: "2024-01-01T09:00:00Z", lifecycle: "complete" },
      ] },
      { case_id: "case-2", events: [{ activity: 0, timestamp: "2024-01-02T08:00:00Z" }] },
    ]);
  });
  it("exports fetch the full cases apart, once, and keep the views' compact ones", async () => {
    const fetch = vi.fn(async (url: string) => respond(url.includes("shape=compact") ? compactBody : fullBody));
    vi.stubGlobal("fetch", fetch);
    const summaryLine = `  "trace_summary": {"traces": "on_demand", "trace_count": 2, "event_count": 3, "max_trace_length": 2, "timestamped_trace_count": 2, "has_timestamps": true, "has_lifecycles": true, "lifecycles": ["start", "complete"], "run_id": "${RUN}"},\n`;
    const raw = '{\n  "dataset": "orders.csv",\n' + summaryLine + '  "variants": []\n,"source_id":"7","trace_count":2,"event_count":3,"activities":[{"name":"Register","count":2,"start_count":2,"end_count":1},{"name":"Ship","count":1,"start_count":0,"end_count":1}],"edges":[]}';
    const value = JSON.parse(raw) as MineraExport;
    markLiveTraces(value);
    await loadTraces(value);
    const compact = loadedTraces(traceLoad(value));
    const first = await inlineMiningJson(value, raw, (v) => nativeJson(v, 2));
    expect(first).toBe(raw.replace(summaryLine, `  "traces": ${fullTraces},\n`));
    await inlineMiningJson(value, raw, (v) => nativeJson(v, 2));
    expect(fetch.mock.calls.map(call => String(call[0]).includes("shape=compact"))).toEqual([true, false]);
    expect(loadedTraces(traceLoad(value))).toBe(compact);
  });
  it("refuses compact cases that do not fit the analysis", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => respond(compactBody.replace('[1,"2024', '[9,"2024'))));
    const data = lazy();
    await loadTraces(data);
    expect(traceLoad(data)).toEqual({ status: "error", error: "The backend returned unreadable cases." });
  });
});

const output = (id: string, name: string, case_count: number, event_count: number) => ({ id, name, case_count, event_count, activity_attribute: "concept:name", complete_activity_field: true, xes: "<log/>" });
const run = (variant: string, outputs: ReturnType<typeof output>[]) => ({ result: { family: "LOG_UTIL", variant } as unknown as PreparationRun["result"], outputs }) as Pick<PreparationRun, "result" | "outputs">;

describe("Prepare logs opens on everyday tasks", () => {
  it("runs each task with its own variant; prefixes of one length when a length is given", () => {
    expect(PREPARATION_TASKS.map(task => task.id)).toEqual(["split", "until", "prefixes", "variants", "table", "other"]);
    expect(taskVariant("split", "")).toEqual({ method: "utilities", variant: "split_train_test" });
    expect(taskVariant("until", "")).toEqual({ method: "utilities", variant: "until_activity" });
    expect(taskVariant("prefixes", "")).toEqual({ method: "utilities", variant: "all_prefixes" });
    expect(taskVariant("prefixes", "3")).toEqual({ method: "utilities", variant: "fixed_prefixes" });
    expect(taskVariant("variants", "")).toEqual({ method: "conversion", variant: "df_to_event_log_1v" });
    expect(taskVariant("table", "")).toEqual({ method: "conversion", variant: "to_data_frame" });
    expect(taskVariant("other", "")).toBeNull();
  });
  it("says what each run made, in the task's words", () => {
    expect(preparationSummary(run("SPLIT_TRAIN_TEST", [output("training", "Training log", 1143, 6783), output("testing", "Testing log", 291, 1794)]), "split"))
      .toBe("1,143 cases (6,783 events) for training and 291 cases (1,794 events) for testing.");
    expect(preparationSummary(run("UNTIL_ACTIVITY", [output("log", "Cases before activity", 1309, 4089)]), "until", 1434, "T06"))
      .toBe("1,309 cases of 1,434 reach “T06” after other events; 4,089 events come before it.");
    expect(preparationSummary(run("ALL_PREFIXES", [output("log", "All prefixes", 17154, 58029)]), "prefixes", 1434)).toBe("17,154 prefixes with 58,029 events, from 1,434 cases.");
    expect(preparationSummary(run("DF_TO_EVENT_LOG_1V", [output("log", "Converted log", 1, 9)]), "variants")).toBe("1 variant, one case each (9 events).");
  });
  it("names an opened log after its source and part", () => {
    const split = run("SPLIT_TRAIN_TEST", []);
    expect(preparedLogName("receipt.xes", split, "testing")).toBe("receipt - test.xes");
    expect(preparedLogName("orders.csv.gz", split, "training")).toBe("orders - training.xes");
    expect(preparedLogName("receipt.xes", run("UNTIL_ACTIVITY", []), "log", "T06/T07: check")).toBe("receipt - before T06 T07 check.xes");
    expect(preparedLogName(undefined, run("ALL_PREFIXES", []), "log")).toBe("log - prefixes.xes");
  });
});

const ocdfg = (): OcelDiscoveryResult => ({ family: "OCEL_DISCOVERY", variant: "ocdfg", result: {
  activities: ["Create order", "Add item", "Ship"], object_types: ["Item", "Order"],
  activities_indep: { "Create order": { events: ["e1", "e2"] }, "Add item": { events: ["e3", "e4", "e5"] }, Ship: { events: ["e6", "e7"] } },
  activities_ot: {
    Order: { "Create order": { events: ["e1", "e2"], unique_objects: ["o1", "o2"], total_objects: [["e1", "o1"], ["e2", "o2"]] },
             "Add item": { events: ["e3", "e4", "e5"], unique_objects: ["o1", "o2"], total_objects: [["e3", "o1"], ["e4", "o1"], ["e5", "o2"]] },
             Ship: { events: ["e6", "e7"], unique_objects: ["o1", "o2"], total_objects: [["e6", "o1"], ["e7", "o2"]] } },
    Item: { "Add item": { events: ["e3", "e4", "e5"], unique_objects: ["i1", "i2", "i3"], total_objects: [["e3", "i1"], ["e4", "i2"], ["e5", "i3"]] },
            Ship: { events: ["e6", "e7"], unique_objects: ["i1", "i2", "i3"], total_objects: [["e6", "i1"], ["e6", "i2"], ["e7", "i3"]] } },
  },
  start_activities: { Order: { "Create order": { unique_objects: ["o1", "o2"] } }, Item: { "Add item": { unique_objects: ["i1", "i2", "i3"] } } },
  end_activities: { Order: { Ship: { unique_objects: ["o1", "o2"] } }, Item: { Ship: { unique_objects: ["i1", "i2", "i3"] } } },
  edges: { Order: { "Create order->Add item": { source_activity: "Create order", target_activity: "Add item", event_couples: [["e1", "e3"], ["e2", "e5"]], performance: [3600, 7200] },
                    "Add item->Ship": { source_activity: "Add item", target_activity: "Ship", event_couples: [["e4", "e6"], ["e5", "e7"]], performance: [86400, 172800] } } },
} });

describe("the object-centric overview", () => {
  it("counts events, objects and what each object type goes through", () => {
    const overview = ocelOverview(ocdfg())!;
    expect(overview).toMatchObject({ events: 7, objects: 5 });
    expect(overview.types.map(t => [t.type, t.objects, t.events, Math.round(t.eventsPerObject * 10) / 10])).toEqual([["Item", 3, 5, 2], ["Order", 2, 7, 3.5]]);
    expect(overview.types[1].starts).toEqual([{ name: "Create order", count: 2 }]);
    expect(overview.types[1].activities[0]).toEqual({ name: "Add item", count: 3 });
    expect(overview.activities.map(a => [a.name, a.events, a.types.map(t => `${Math.round(t.perEvent * 10) / 10} ${t.type}`)])).toEqual([
      ["Add item", 3, ["1 Item", "1 Order"]], ["Create order", 2, ["1 Order"]], ["Ship", 2, ["1.5 Item", "1 Order"]]]);
    expect(overview.waits.map(w => [w.source, w.target, w.count, w.median])).toEqual([["Add item", "Ship", 2, 129600], ["Create order", "Add item", 2, 5400]]);
    expect(ocelOverview({ family: "OCEL_DISCOVERY", variant: "ocpn", result: {} })).toBeNull();
  });
  it("shows the overview in plain words", () => {
    const html = renderToStaticMarkup(createElement(OcelOverview, { result: ocdfg(), file: null }));
    expect(html).toContain("7 events · 5 objects · 2 object types · 3 activities");
    expect(html).toContain("Create order (100%)");
    expect(html).toContain("Where objects wait longest");
    expect(html).toContain("1.5 days");
  });
});

describe("Ask a model starts from the question", () => {
  it("asks the question first, folds the context and builds the prompt on request", () => {
    const html = renderToStaticMarkup(createElement(AskModel, { data: { ...base, traces: [] } as unknown as MineraExport, mining: false }));
    expect(html.indexOf("Your question")).toBeLessThan(html.indexOf("What the model is told about the log"));
    expect(html).toContain("Build the prompt");
    expect(html).toContain("Copy the prompt");
  });
});
