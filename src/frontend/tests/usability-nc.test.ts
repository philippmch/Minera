import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { mineActiveDataset, type MineOptions } from "../src/api";
import ModelsPending from "../src/components/ModelsPending";
import { inlineMiningJson } from "../src/mine-traces";
import { nativeJson } from "../src/native-json";
import { hasNativeResponse, nativeResponseJson } from "../src/native-response";
import { loadModels, modelsLoad, stopModels } from "../src/pending-models";
import { isMineraExport, type MineraExport } from "../src/types";

// Round NC: 463,259 events of hospital stays took 13 s to open, 11 of them for models no page but two shows. A big log
// opens with its overview; its models come with a second request and join the analysis on screen.
const RUN = "0123456789abcdef";
const overview = () => ({
  dataset: "stays.csv", generator: "minera", trace_count: 2, event_count: 4, source_id: "7", log_attributes: {},
  trace_summary: { traces: "on_demand", trace_count: 2, event_count: 4, max_trace_length: 2, timestamped_trace_count: 2, has_timestamps: true, has_lifecycles: false, lifecycles: [], run_id: RUN },
  activities: [{ name: "Admit", count: 2, start_count: 2, end_count: 0 }, { name: "Discharge", count: 2, start_count: 0, end_count: 2 }],
  edges: [{ source: 0, target: 1, count: 2 }], variants: [{ activities: [0, 1], count: 2 }], models_pending: true,
});
const models = () => ({
  dataset: "stays.csv", generator: "minera", trace_count: 2, event_count: 4, source_id: "7",
  activities: overview().activities,
  conformance_case_ids: ["a", "b"],
  log_skeleton_conformance: { results: [{ deviations: [], no_dev_total: 0, no_constr_total: 3, dev_fitness: 1, is_fit: true }], of_case: [0, 0] },
  process_tree: { operator: "sequence", children: [{ operator: "activity", activity: 0 }, { operator: "activity", activity: 1 }] },
});
const json = (value: unknown, status = 200) => new Response(JSON.stringify(value), { status, headers: { "Content-Type": "application/json" } });
const table = () => new File(["Stay,Step,When\n1,Admit,2024-01-01\n"], "stays.csv", { type: "text/csv" });
const options: MineOptions = { caseColumn: "Stay", activityColumn: "Step", timestampColumn: "When", delimiter: "," };

/** A backend that answers the overview, then `answer` for the models. */
function backend(answer: (signal?: AbortSignal | null) => Response | Promise<Response> = () => json(models())) {
  const calls: Array<{ path: string; form?: FormData }> = [];
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    const path = String(url).replace(/^.*\/api\//, "");
    calls.push({ path, form: init?.body as FormData });
    if (path.startsWith("mine-models")) return answer(init?.signal);
    if (path.startsWith("traces")) return new Response(`{"family":"ANALYSIS_TRACES","source_id":"7","run_id":"${RUN}","trace_count":2,"event_count":4,"traces":${JSON.stringify(["a", "b"].map(id => ({ case_id: id, events: [{ activity: 0, timestamp: "2024-01-01T00:00:00Z", resource: "", lifecycle: "" }, { activity: 1, timestamp: "2024-01-02T00:00:00Z", resource: "", lifecycle: "" }] })))}}`);
    return json(overview());
  }));
  return calls;
}
const opened = async () => await mineActiveDataset(table(), options) as MineraExport;
const panel = (data: MineraExport) => renderToStaticMarkup(createElement(ModelsPending, { data }));

afterEach(() => { vi.unstubAllGlobals(); });

describe("a big log opens before its models", () => {
  it("asks for the overview first", async () => {
    const calls = backend(), data = await opened();
    expect(calls[0].form!.get("models_later")).toBe("true");
    expect(isMineraExport(data)).toBe(true);
    expect(modelsLoad(data).status).toBe("pending");
    expect(panel(data)).toContain("Working out the models");
  });

  it("puts the models into the analysis on screen", async () => {
    // What a page found out is kept by the identity of the parts it was found from.
    const calls = backend(), data = await opened(), { variants, trace_summary, edges, activities } = data;
    await Promise.all([loadModels(data), loadModels(data)]);
    expect(calls.map(call => call.path)).toEqual(["mine", "mine-models?source_id=7"]);
    expect([data.variants === variants, data.trace_summary === trace_summary, data.edges === edges, data.activities === activities]).toEqual([true, true, true, true]);
    expect(modelsLoad(data).status).toBe("ready");
    expect("models_pending" in data).toBe(false);
    expect(data.process_tree).toEqual(models().process_tree);
    expect(data.log_skeleton_conformance?.map(result => result.case_id)).toEqual(["a", "b"]);
    expect(panel(data)).toBe("");
    await loadModels(data);
    expect(calls).toHaveLength(2);
  });

  it("keeps the steps a model adds", async () => {
    backend(() => json({ ...models(), activities: [...models().activities, { name: "start", count: 0, start_count: 0, end_count: 0 }] }));
    const data = await opened();
    await loadModels(data);
    expect(data.activities.map(activity => activity.name)).toEqual(["Admit", "Discharge", "start"]);
  });

  it("waits for the models before a download", async () => {
    const calls = backend(), data = await opened();
    const saved = JSON.parse(await inlineMiningJson(data, hasNativeResponse(data) ? nativeResponseJson(data) : undefined, item => nativeJson(item, 2)));
    expect(calls.map(call => call.path.replace(/\?.*/, ""))).toEqual(["mine", "mine-models", "traces"]);
    expect(saved.process_tree).toEqual(models().process_tree);
    expect(saved.traces).toHaveLength(2);
    expect(saved.models_pending).toBeUndefined();
  });

  it("says what went wrong and tries again", async () => {
    let answers = 0;
    backend(() => ++answers === 1 ? json({ error: "the log needs more memory than there is." }, 503) : json(models()));
    const data = await opened();
    await expect(loadModels(data)).rejects.toThrow("more memory");
    expect(modelsLoad(data)).toEqual({ status: "error", error: "the log needs more memory than there is." });
    expect(panel(data)).toContain("could not be worked out: the log needs more memory than there is. The other views");
    expect(panel(data)).toContain("Try again");
    await loadModels(data);
    expect(modelsLoad(data).status).toBe("ready");
  });

  it("refuses the models of another log", async () => {
    backend(() => json({ ...models(), source_id: "8" }));
    const data = await opened();
    await expect(loadModels(data)).rejects.toThrow("do not belong to this analysis");
    expect(data.process_tree).toBeUndefined();
  });

  it("stops for a filter and starts again when the log stays", async () => {
    let asked = 0;
    backend(signal => ++asked > 1 ? json(models()) : new Promise((_, reject) => signal!.addEventListener("abort", () => reject(signal!.reason))));
    const data = await opened(), first = loadModels(data);
    stopModels(data);
    await expect(first).rejects.toThrow("another analysis was started");
    expect(modelsLoad(data).status).toBe("pending");
    await loadModels(data);
    expect([asked, data.process_tree !== undefined]).toEqual([2, true]);
  });
});
