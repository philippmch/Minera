import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { PathSteps, pathStepsShown, PATH_STEPS_FULL, PATH_STEPS_SHOWN } from "../src/components/PathSteps";
import { llmLogContext } from "../src/llm";
import type { MineraExport } from "../src/types";
import { ANALYSIS_ROWS_SHOWN, analysisTables, ocelAnalysisReport, requestOcelAnalysis, wholeAnalysisTable, wholeOcelAnalysis } from "../src/ocel-analysis";
import { COUNTED_MODEL_FROM_BYTES, defaultOcelPlayout, playoutCanSearchFurther, requestExecutionPlayout } from "../src/ocel-execution";
import { requestOpenableOcel } from "../src/ocel-io";

afterEach(() => vi.unstubAllGlobals());

const answering = (body: string, status = 200) => {
  const fetch = vi.fn(async (_url: string, _init: RequestInit) => new Response(body, { status }));
  vi.stubGlobal("fetch", fetch);
  return fetch;
};
const log = new File(['{"events":[],"objects":[]}'], "orders.json", { type: "application/json" });
const features = { family: "OCEL_FEATURES", variant: "EVENTS_OBJECTS", row_count: 2, feature_count: 2, row_ids: ["e1::o\"1", "e1::o2"], row_types: ["order", "item"], feature_names: ["@@a", "@@b"], values: [[1, 0.1], [2, 3]] };

describe("a path of thousands of steps", () => {
  const render = (count: number, full = false) => renderToStaticMarkup(createElement(PathSteps, { count, full, nameOf: index => `step ${index + 1}` }));
  const steps = (html: string) => html.match(/class="variant-step"/g)!.length;

  it("shows where it starts and ends", () => {
    expect(steps(render(PATH_STEPS_SHOWN))).toBe(PATH_STEPS_SHOWN);
    const long = render(13_251);
    expect(steps(long)).toBeLessThan(PATH_STEPS_SHOWN);
    expect(long).toContain("… 13,195 more steps …");
    expect(long).toContain(">step 1<");
    expect(long).toContain(">step 13251<");
    expect(steps(render(13_251, true))).toBe(PATH_STEPS_FULL);
  });

  it("leaves none out unsaid", () => {
    for (const count of [0, 1, 60, 61, 2_000, 2_001, 9_999])
      for (const full of [false, true]) {
        const { first, last, hidden } = pathStepsShown(count, full);
        expect(first + last + hidden).toBe(count);
        expect(hidden).toBeGreaterThanOrEqual(0);
      }
  });
});

describe("a model asked about a log of long cases", () => {
  it("is told how each path starts and ends", () => {
    const names = Array.from({ length: 400 }, (_, i) => `step ${i}`);
    const data = { activities: names.map((name, id) => ({ id, name, frequency: 1 })), edges: [], trace_count: 1, event_count: 400, start_activities: [], end_activities: [],
      variants: [{ activities: names.map((_, i) => i), count: 1 }] };
    const context = llmLogContext(data as unknown as MineraExport);
    expect(context).toContain("step 89 → … (300 more steps) … → step 390");
    expect(context).toContain("step 399");
    expect(context).not.toContain("step 200 →");
  });
});

describe("the first rows of a large object-centric analysis", () => {
  it("are asked for, and the downloads bring the whole", async () => {
    const asked = answering(JSON.stringify({ ...features, preview: { rows: 1000, counts: { matrix: 759_248 } } }));
    const run = await requestOcelAnalysis("features", log, { variant: "events_objects" });
    expect(asked.mock.calls[0][0]).toBe(`/api/ocel/features?variant=events_objects&preview_rows=${ANALYSIS_ROWS_SHOWN}`);
    expect(run.preview).toEqual({ rows: 1000, counts: { matrix: 759_248 } });
    expect(analysisTables(run.result, run.preview).matrix.count).toBe(2);

    const fetch = answering(JSON.stringify(features));
    const whole = await wholeOcelAnalysis(run, log);
    expect(fetch.mock.calls[0][0]).toBe("/api/ocel/features?variant=events_objects");
    expect(await whole.text()).toBe(JSON.stringify(features));
    const report = JSON.parse(await ocelAnalysisReport(run, whole).text());
    expect(report.request.query).toBe("variant=events_objects");
    expect(report.response).toEqual(features);
    answering('{"error":"out of memory"}', 503);
    await expect(wholeOcelAnalysis(run, log)).rejects.toThrow("out of memory");
  });

  it("are the whole of a small one, which is not asked for again", async () => {
    answering(JSON.stringify(features));
    const run = await requestOcelAnalysis("features", log, { variant: "events_objects" });
    expect(run.preview).toBeUndefined();
    const again = answering("{}");
    expect(await (await wholeOcelAnalysis(run, log)).text()).toBe(JSON.stringify(features));
    expect(again).not.toHaveBeenCalled();
  });

  it("a feature matrix is saved with its numbers as they were written", async () => {
    const raw = JSON.stringify(features).replace("0.1]", "0.10000000000000001]");
    expect(await (await wholeAnalysisTable(new Blob([raw]), "matrix")).text()).toBe(
      '"row_position","row_id","row_type","@@a","@@b"\r\n"0","e1::o""1","order","1","0.10000000000000001"\r\n"1","e1::o2","item","2","3"\r\n');
    const events = { ...features, row_types: undefined, feature_names: [], feature_count: 0, values: [[], []] };
    expect(await (await wholeAnalysisTable(new Blob([JSON.stringify(events)]), "matrix")).text()).toBe('"row_position","row_id","row_type"\r\n"0","e1::o""1","null"\r\n"1","e1::o2","null"\r\n');
    // Spreadsheets need the mark at the front to read names in other letters.
    const named = new Uint8Array(await (await wholeAnalysisTable(new Blob([JSON.stringify({ ...features, row_ids: ["e1::ö", "e1::o2"] })]), "matrix")).arrayBuffer());
    expect([...named.slice(0, 3)]).toEqual([0xef, 0xbb, 0xbf]);
    await expect(wholeAnalysisTable(new Blob([JSON.stringify({ ...features, values: [[1, 2]] })]), "matrix")).rejects.toThrow("invalid feature matrix");
  });

  it("say how long the lists of an edge are", async () => {
    const list = Array.from({ length: 10 }, (_, i) => `e${i}`);
    const metric = { event_couples: list.map(id => [id, id]), unique_objects: list, event_objects: [], total_objects: [], performance: [1.5], performance_event_couples: [], performance_total_objects: [], source_activity: "a", target_activity: "b" };
    // Names that JavaScript puts in another order than the server.
    const edges = { b: { "a->b": metric }, 10: { "a->b": metric }, 9: { "a->b": metric } };
    answering(JSON.stringify({ family: "OCEL_STATISTICS", variant: "EDGE_ASSOCIATIONS", edges, preview: { rows: 10, counts: { statistics: 3 },
      list_sizes: [["10", "a", "b", 12_345, 10, 0, 0, 1, 0, 0], ["9", "a", "b", 10, 10, 0, 0, 1, 0, 0], ["b", "a", "b", 77, 10, 0, 0, 1, 0, 0]] } }));
    const run = await requestOcelAnalysis("statistics", log, { variant: "edge_associations" });
    const table = analysisTables(run.result, run.preview).statistics;
    const rows = Object.fromEntries(Array.from({ length: 3 }, (_, i) => table.rowAt(i)).map(row => [row[0], row]));
    expect(String(rows["10"][2])).toMatch(/\["e9","e9"\], … 12,345 in all\]$/);
    expect(String(rows.b[2])).toContain("77 in all");
    expect(rows["9"][2]).toBe(JSON.stringify(metric.event_couples));
    expect(rows["10"][3]).toBe(JSON.stringify(list));
  });

  it("are refused when they make no sense", async () => {
    for (const preview of [3, {}, { rows: 5, counts: { matrix: -1 } }, { rows: 5, counts: {}, list_sizes: [[1]] }]) {
      answering(JSON.stringify({ ...features, preview }));
      await expect(requestOcelAnalysis("features", log, { variant: "events_objects" })).rejects.toThrow("invalid preview");
    }
  });
});

describe("large object-centric logs", () => {
  it("are played out beside a model of counts", async () => {
    for (const [size, counted] of [[10, null], [COUNTED_MODEL_FROM_BYTES + 1, "true"]] as const) {
      const fetch = answering("{}");
      await expect(requestExecutionPlayout(new File([new Uint8Array(size)], "orders.json"), defaultOcelPlayout())).rejects.toThrow("invalid OCEL playout");
      expect(new URL(fetch.mock.calls[0][0], "http://localhost").searchParams.get("model_summary")).toBe(counted);
    }
  });

  it("are searched further where the first look through the model ends without a run", async () => {
    const model = { activities: [], object_types: [], petri_nets: {}, tbr_results: {}, double_arcs_on_activity: {}, activity_object_types: {}, activity_variable_object_types: {}, annotations: null };
    const played = (events: Record<string, unknown>) => JSON.stringify({ family: "OCEL_PLAYOUT", variant: "EXTENSIVE", event_binding: "independent", sequences: [], traces: [], model,
      log: { "ocel:events": events, "ocel:objects": {}, "ocel:objectChanges": [] }, open_log: { ocelVersion: "2.0", events: [], objects: [], eventTypes: [], objectTypes: [] } });
    const some = { e1: { "ocel:activity": "a", "ocel:timestamp": "2024-01-01T00:00:00Z", "ocel:omap": [], "ocel:typedOmap": [], "ocel:vmap": {} } };
    const states = (fetch: { mock: { calls: [string, RequestInit][] } }) => fetch.mock.calls.map(([url]) => new URL(url, "http://localhost").searchParams.get("max_states"));
    const answers = [played({}), played(some)];
    const fetch = vi.fn(async (_url: string, _init: RequestInit) => new Response(answers.shift()!));
    vi.stubGlobal("fetch", fetch);
    const run = await requestExecutionPlayout(log, defaultOcelPlayout());
    expect(states(fetch)).toEqual([null, "1000000"]);
    expect(run.tables["generated/events"].count).toBe(1);
    expect(playoutCanSearchFurther(run.query)).toBe(false);
    // Not where there are events, and not past a limit somebody set.
    const found = answering(played(some));
    await requestExecutionPlayout(log, defaultOcelPlayout());
    expect(states(found)).toEqual([null]);
    const form = defaultOcelPlayout(), limited = answering(played({}));
    const stopped = await requestExecutionPlayout(log, { ...form, integers: { ...form.integers, max_states: "5000" } });
    expect(states(limited)).toEqual(["5000"]);
    expect(playoutCanSearchFurther(stopped.query)).toBe(true);
  });

  it("open from a small XML file as they are", async () => {
    const fetch = answering('{"ocelVersion":"2.0","events":[],"objects":[]}');
    await requestOpenableOcel("xml_standard", new File(["<log/>"], "orders.xml"));
    expect(((fetch.mock.calls[0][1].body as FormData).get("log") as File).name).toBe("orders.xml");
  });
});
