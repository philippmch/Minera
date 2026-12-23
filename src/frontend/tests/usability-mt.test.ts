import { afterEach, describe, expect, it, vi } from "vitest";
import answers from "./fixtures/ocel-counts.json";
import { requestOcelDiscovery } from "../src/api";
import { isObjectCentricFile, jsonRecordsTable } from "../src/json-table";
import { computeOcdfgLayout, type OcdfgInput } from "../src/ocdfg-layout";
import { ocelNetModels } from "../src/ocel-net-model";
import { ocelOverview } from "../src/ocel-overview";
import { ocelPreparationSummary, preparedOcelFile, preparedOcelResultFile, preparedRowCount, requestOcelPreparation } from "../src/ocel-preparation";
import { keepOrigin, openableLogFile, sourceDisplayName } from "../src/opened-log-file";
import type { OcelDiscoveryResult } from "../src/types";
import { uploadableOcel } from "../src/upload-compression";

afterEach(() => vi.unstubAllGlobals());

const answering = (body: string, status = 200) => vi.fn(async (_url: string, _init: RequestInit) => new Response(body, { status }));
const log = new File(['{"events":[],"objects":[]}'], "orders.json", { type: "application/json" });
const row = (event: string, object: string) => ({
  "ocel:events": { [event]: { "ocel:activity": "place", "ocel:timestamp": "2024-01-01T00:00:00Z", "ocel:omap": [object], "ocel:typedOmap": [{ "ocel:oid": object, "ocel:qualifier": "" }], "ocel:vmap": {} } },
  "ocel:objects": { [object]: { "ocel:type": "order", "ocel:ovmap": {}, "ocel:o2o": [] } }, "ocel:objectChanges": [],
});
const sizes = (events: number, objects: number) => ({ events, objects, relations: events * 2, object_links: 7, object_changes: 0 });

describe("object-centric models from counts", () => {
  const graph = answers.graph as unknown as OcelDiscoveryResult, counts = answers.graph_counts as unknown as OcelDiscoveryResult;

  it("tell the same overview as the whole graph", () => {
    const overview = ocelOverview(counts);
    expect(overview).toEqual(ocelOverview(graph));
    expect(overview!.types.map(type => [type.type, type.objects, type.events])).toEqual([["item", 3, 7], ["order", 2, 6]]);
  });

  it("draw the same process map, whatever it shows", () => {
    for (const activityMetric of ["events", "unique_objects", "total_objects"] as const)
      for (const edgeMetric of ["event_couples", "unique_objects", "total_objects", "performance"] as const)
        for (const performanceAggregation of ["mean", "median", "min", "max"] as const) {
          const options = { activityMetric, edgeMetric, performanceAggregation };
          expect(computeOcdfgLayout(counts as unknown as OcdfgInput, options)).toEqual(computeOcdfgLayout(graph as unknown as OcdfgInput, options));
        }
  });

  it("open with the main flows, from where the objects start", () => {
    // Every step follows every other a few times, as customers and employees make them; orders go one way.
    const steps = ["place", "confirm", "pick", "pack", "send", "deliver", "archive"];
    const merged = steps.flatMap((source, i) => steps.map((target, j) => ({ object_types: ["order"], source_activity: source, target_activity: target,
      event_couples: j === i + 1 ? 1000 - i : source === "archive" ? 2 : 1 + i + j, performance: { count: 1, mean: 90000, median: 1, min: 1, max: 1 } })));
    const metrics = Object.fromEntries(steps.map(step => [step, { events: 1000 }]));
    const busy = { activities: [...steps].sort(), activities_indep: metrics, start_activities: { order: { place: { unique_objects: 1000 }, archive: { unique_objects: 3 } } }, merged_edges: merged };
    const all = computeOcdfgLayout(busy), main = computeOcdfgLayout(busy, { mainFlows: true });
    expect([all.edges.length, main.edges.length, main.inputEdgeCount, main.hasMoreThanMainFlows]).toEqual([49, 14, 49, true]);
    const drawn = main.edges.map(edge => `${edge.sourceName} ${edge.targetName}`);
    for (let i = 1; i < steps.length; ++i) expect(drawn).toContain(`${steps[i - 1]} ${steps[i]}`);
    for (const step of steps) expect(drawn.some(flow => flow.startsWith(`${step} `)) && drawn.some(flow => flow.endsWith(` ${step}`))).toBe(true);
    for (const layout of [all, main]) expect(steps.map(step => layout.nodes.find(node => node.name === step)!.y)).toEqual([...layout.nodes].map(node => node.y).sort((a, b) => a - b));
    // What the edges show does not change which flows are drawn, and times read as times.
    const times = computeOcdfgLayout(busy, { mainFlows: true, edgeMetric: "performance" });
    expect(times.edges.map(edge => edge.key).sort()).toEqual(main.edges.map(edge => edge.key).sort());
    expect(times.edges[0].metricText).toBe("1.0d");
    // A graph that can be read whole is drawn whole.
    expect(computeOcdfgLayout(graph as unknown as OcdfgInput, { mainFlows: true })).toEqual(computeOcdfgLayout(graph as unknown as OcdfgInput));
  });

  it("say how often each step of the net happens", () => {
    const net = ocelNetModels(answers.net_counts as unknown as OcelDiscoveryResult);
    expect(net).toEqual(ocelNetModels(answers.net as unknown as OcelDiscoveryResult));
    expect(net.bindings.find(binding => binding.activity === "pick")).toMatchObject({ eventCount: 3, objectCount: 3 });
  });

  it("are asked for only where the answer can hold them", async () => {
    const fetch = answering(JSON.stringify(answers.graph_counts));
    vi.stubGlobal("fetch", fetch);
    await requestOcelDiscovery(log, { variant: "ocdfg", summary: true });
    expect(fetch.mock.calls[0][0]).toBe("/api/ocel/discover?variant=ocdfg&summary=true");
  });
});

describe("the first rows of a large prepared log", () => {
  const filtered = { family: "OCEL_FILTER", variant: "OBJECT_TYPES", log: row("e1", "o1"), preview: { rows: 500, outputs: [sizes(111103, 49031)] } };

  it("are shown with the sizes of the whole", async () => {
    const fetch = answering(JSON.stringify(filtered));
    vi.stubGlobal("fetch", fetch);
    const run = await requestOcelPreparation("filter", log, "variant=object_types&types=orders", undefined, 500);
    expect(fetch.mock.calls[0][0]).toBe("/api/ocel/filter?variant=object_types&types=orders&include_open_source=true&preview_rows=500");
    expect(run.outputs[0].tables.events.count).toBe(1);
    expect([preparedRowCount(run.outputs[0], "events"), preparedRowCount(run.outputs[0], "relations"), preparedRowCount(run.outputs[0], "metadata")]).toEqual([111103, 222206, run.outputs[0].tables.metadata.count]);
    expect(ocelPreparationSummary(run, { events: 111103, objects: 56262 }).headline).toBe("Kept 111,103 of 111,103 events and 49,031 of 56,262 objects.");
    expect(() => preparedOcelFile(run)).toThrow("Only the first rows");

    // Opening or saving it asks for the whole result of the same request.
    const whole = answering('{"ocelVersion":"2.0"}');
    vi.stubGlobal("fetch", whole);
    const file = await preparedOcelResultFile(run, 0, log);
    expect(whole.mock.calls[0][0]).toBe("/api/ocel/filter?variant=object_types&types=orders&output=0");
    expect(file.name).toBe("orders (filtered).json");
    expect(await file.text()).toBe('{"ocelVersion":"2.0"}');
    vi.stubGlobal("fetch", answering('{"error":"out of memory"}', 503));
    await expect(preparedOcelResultFile(run, 0, log)).rejects.toThrow("out of memory");
  });

  it("stand for each part of a split", async () => {
    vi.stubGlobal("fetch", answering(JSON.stringify({ family: "OCEL_SPLIT", variant: "ANCESTORS_DESCENDANTS", candidate_count: 10000, returned_count: 2, truncated: true,
      logs: [{ central_object: "o1", log: row("e1", "o1") }, { central_object: "o2", log: row("e2", "o2") }], preview: { rows: 500, outputs: [sizes(900, 40), sizes(20, 4)] } })));
    const run = await requestOcelPreparation("split", log, "variant=ancestors_descendants&object_type=order", undefined, 500);
    expect(run.outputs.map(output => [output.central_object, preparedRowCount(output, "events")])).toEqual([["o1", 900], ["o2", 20]]);
    expect(ocelPreparationSummary(run).headline).toContain("Showing the first 2 of 10,000.");
    const whole = answering("{}");
    vi.stubGlobal("fetch", whole);
    expect((await preparedOcelResultFile(run, 1, log)).name).toBe("orders (around o2).json");
    expect(whole.mock.calls[0][0]).toBe("/api/ocel/split?variant=ancestors_descendants&object_type=order&output=1");
  });

  it("are refused when they do not match the parts", async () => {
    for (const preview of [{ rows: 500, outputs: [] }, { rows: 500, outputs: [{ events: 1 }] }, { outputs: [sizes(1, 1)] }, 3]) {
      vi.stubGlobal("fetch", answering(JSON.stringify({ ...filtered, preview })));
      await expect(requestOcelPreparation("filter", log, "variant=object_types", undefined, 500)).rejects.toThrow("invalid preview");
    }
  });

  it("come compressed where the whole is over the upload limit, and open without a look through it", async () => {
    vi.stubGlobal("fetch", answering(JSON.stringify(filtered)));
    const run = await requestOcelPreparation("filter", log, "variant=object_types", undefined, 500);
    const packed = await new Response(new Blob(["{}"]).stream().pipeThrough(new CompressionStream("gzip"))).arrayBuffer();
    vi.stubGlobal("fetch", vi.fn(async () => new Response(packed)));
    const file = await preparedOcelResultFile(run, 0, log);
    expect([file.name, file.type, isObjectCentricFile(file)]).toEqual(["orders (filtered).json.gz", "application/gzip", true]);
    expect(await openableLogFile(file)).toBe(file);
    expect(sourceDisplayName(file)).toBe("orders (filtered).json");
    // What is prepared from it is named after the log, not after its compression.
    vi.stubGlobal("fetch", answering(JSON.stringify(filtered)));
    const again = await requestOcelPreparation("filter", new File(["{}"], "orders.json.gz"), "variant=object_types", undefined, 500);
    vi.stubGlobal("fetch", answering("{}"));
    expect((await preparedOcelResultFile(again, 0, log)).name).toBe("orders (filtered).json");
    vi.stubGlobal("fetch", answering("nonsense"));
    await expect(preparedOcelResultFile(run, 0, log)).rejects.toThrow("invalid prepared OCEL");
  });

  it("a split that finds one part says there is nothing to split", async () => {
    vi.stubGlobal("fetch", answering(JSON.stringify({ family: "OCEL_SPLIT", variant: "CONNECTED_COMPONENTS", candidate_count: 1, returned_count: 1, truncated: false,
      logs: [row("e1", "o1")], preview: { rows: 500, outputs: [sizes(900, 40)] } })));
    expect(ocelPreparationSummary(await requestOcelPreparation("split", log, "", undefined, 500)).headline).toMatch(/^Only one part/);
  });
});

describe("opening an object-centric log", () => {
  it("compresses one over the upload limit and shows it as what it was", async () => {
    const file = new File(['{"events":[],"objects":[]}'], "orders.json");
    expect(await uploadableOcel(file, 1000)).toBe(file);
    const sent = await uploadableOcel(file, 10);
    expect(sent.name).toBe("orders.json.gz");
    expect(await new Response(sent.stream().pipeThrough(new DecompressionStream("gzip"))).text()).toBe(await file.text());
    expect(await uploadableOcel(file, 10)).toBe(sent);
    expect(await uploadableOcel(sent, 10)).toBe(sent);
    keepOrigin(sent, file);
    expect(sourceDisplayName(sent)).toBe("orders.json");
  });

  it("reads a JSON document once", async () => {
    const file = (value: unknown) => new File([JSON.stringify(value)], "log.json");
    const standard = file({ ocelVersion: "2.0", events: [], objects: [], objectTypes: [], eventTypes: [] }), classic = file({ "ocel:events": {}, "ocel:objects": {} });
    for (const ocel of [standard, classic]) {
      expect(isObjectCentricFile(ocel)).toBe(false);
      expect(await jsonRecordsTable(ocel)).toBeNull();
      expect(isObjectCentricFile(ocel)).toBe(true);
    }
    // A saved analysis, a table and bytes that are not UTF-8 are looked at again.
    const broken = new File([new Uint8Array([...new TextEncoder().encode('{"events":[],"objects":[],"x":"'), 0xe4, ...new TextEncoder().encode('"}')])], "log.json");
    for (const other of [file({ activities: [], edges: [], variants: [], trace_count: 0, event_count: 0, events: [], objects: [] }), file({ columns: [], rows: [] }), broken]) {
      await jsonRecordsTable(other);
      expect(isObjectCentricFile(other)).toBe(false);
    }
  });

  it("takes just the log to open from an XML file", async () => {
    const fetch = answering('{"ocelVersion":"2.0","events":[],"objects":[]}');
    vi.stubGlobal("fetch", fetch);
    const opened = await openableLogFile(new File(['<?xml version="1.0"?><log><object-types/><event-types/><objects/><events/></log>'], "orders.xmlocel"));
    expect(fetch.mock.calls[0][0]).toMatch(/^\/api\/ocel\/io\?format=xml(_standard)?&mode=import&open_source_only=true$/);
    expect(opened.name).toBe("orders.xmlocel.json");
    expect(isObjectCentricFile(opened)).toBe(true);
    vi.stubGlobal("fetch", answering("<html>", 200));
    await expect(openableLogFile(new File(["<log/>"], "orders.xmlocel"))).rejects.toThrow("invalid imported OCEL");
  });
});
