import { afterEach, describe, expect, it, vi } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { oneLine } from "../src/display-label";
import { modelGraphLayout, strongTieMinimum, type ModelGraph } from "../src/model-graph";
import { computePetriLayout } from "../src/petri-layout";
import { checkTemporalProfile, sortPairs, unusualTiming, unusualTimingCsv, type TemporalPair } from "../src/temporal-overview";
import { runBehaviorAnalysis, defaultBehaviorForm } from "../src/behavior-analysis";
import { DeclareModel } from "../src/components/DeclareModel";
import { LogSkeletonModel } from "../src/components/LogSkeletonModel";
import { Resources } from "../src/components/Resources";
import { ToolShortcut } from "../src/components/ToolShortcut";
import type { MineraExport, TemporalConformanceDeviation } from "../src/types";

afterEach(() => { vi.unstubAllGlobals(); });

describe("labels with line breaks", () => {
  it("draws a modeler's line break as a space", () => {
    expect(oneLine("Collapsed\nSub-Process")).toBe("Collapsed Sub-Process");
    expect(oneLine("Prepare\r\nBank \n Transfer")).toBe("Prepare Bank Transfer");
    expect(oneLine("Scan successful?\n")).toBe("Scan successful?");
    expect(oneLine("plain")).toBe("plain");
  });
  it("uses the one-line label in the Petri net drawing", () => {
    const layout = computePetriLayout({ place_count: 2, source: 0, sink: 1, transitions: [{ activity: 0, inputs: [0], outputs: [1] }] }, { activities: [{ name: "Invoice\nreceived" }] } as never);
    expect(layout.transitions[0].label).toBe("Invoice received");
  });
});

describe("networks open on their strongest ties", () => {
  const nodes = Array.from({ length: 10 }, (_, i) => ({ id: "r" + i, label: "R" + i }));
  const edges = Array.from({ length: 40 }, (_, i) => ({ id: "e" + i, source: "r" + (i % 10), target: "r" + ((i * 3 + 1) % 10), label: String(i), value: (i + 1) / 100, directed: true }));
  const graph: ModelGraph = { nodes, edges };
  it("keeps about the twenty strongest ties of a busy network, and all of a small one", () => {
    expect(strongTieMinimum(graph)).toBe(0.21);
    expect(strongTieMinimum({ nodes, edges: edges.slice(0, 12) })).toBe(0);
  });
  it("leaves out people none of the shown ties touch", () => {
    const lonely: ModelGraph = { nodes: [...nodes, { id: "x", label: "Nobody" }], edges };
    const layout = modelGraphLayout(lonely, "network", strongTieMinimum(lonely));
    expect(layout.edges).toHaveLength(20);
    expect(layout.nodes.some((node) => node.id === "x")).toBe(false);
    expect(modelGraphLayout(lonely, "network", 0).nodes.some((node) => node.id === "x")).toBe(true);
  });
});

describe("typical time between steps", () => {
  const pairs: TemporalPair[] = [
    { source: "A", target: "B", cases: 10, mean: 60, deviation: 5 },
    { source: "B", target: "C", cases: 4, mean: 3600, deviation: 600 },
    { source: "A", target: "C", cases: 4, mean: 3660, deviation: 900 },
  ];
  const deviation = (caseId: string, source: string, target: string, elapsed: number, distance: number): TemporalConformanceDeviation => ({ case_id: caseId, source, target, elapsed_seconds: elapsed, standard_deviation_distance: distance });
  const traces = [[], [deviation("7", "A", "B", 600, 108), deviation("7", "A", "C", 9000, 5.9)], [deviation("9", "A", "B", 10, 10)], []];
  it("orders pairs by how common, how long or how varying they are, and finds steps", () => {
    expect(sortPairs(pairs, "common").map((p) => p.target)).toEqual(["B", "C", "C"]);
    expect(sortPairs(pairs, "longest").map((p) => p.source + p.target)).toEqual(["AC", "BC", "AB"]);
    expect(sortPairs(pairs, "variable").map((p) => p.source + p.target)).toEqual(["AC", "BC", "AB"]);
    expect(sortPairs(pairs, "common", "b c").map((p) => p.source + p.target)).toEqual(["BC"]);
  });
  it("counts cases with unusual timing and the pairs that are off most often", () => {
    const unusual = unusualTiming(traces, pairs);
    expect(unusual).toMatchObject({ cases: 4, flagged: 2 });
    expect(unusual.pairs[0]).toMatchObject({ source: "A", target: "B", cases: 2, longer: 1, shorter: 1, mean: 60, example: { caseId: "7", elapsed: 600 } });
    expect(unusual.pairs[1]).toMatchObject({ source: "A", target: "C", cases: 1, longer: 1 });
  });
  it("writes every unusual timing to CSV", () => {
    expect(unusualTimingCsv(traces, pairs).split("\n")[1]).toBe("7,A,B,600,60,5,108");
  });
  it("sends the profile as the request body, not in the URL", async () => {
    const fetch = vi.fn(async () => new Response(JSON.stringify({ conformance: { traces: [[]] } }), { status: 200, headers: { "Content-Type": "application/json" } }));
    vi.stubGlobal("fetch", fetch);
    await checkTemporalProfile("3", [["A", "B", 60, 5]], 3);
    const [url, init] = fetch.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).not.toContain("temporal_profile_json");
    expect(url).toContain("temporal_zeta=3");
    expect(init.body).toBe('[["A","B",60,5]]');
    expect(new Headers(init.headers).get("Content-Type")).toBe("application/json");
  });
  it("sends the native workbench's profile as the body too", async () => {
    const fetch = vi.fn(async () => new Response(JSON.stringify({ error: "stop here" }), { status: 400, headers: { "Content-Type": "application/json" } }));
    vi.stubGlobal("fetch", fetch);
    const form = { ...defaultBehaviorForm("temporal_conformance"), variant: "log", profile: '[["A","B",60,5]]' };
    await expect(runBehaviorAnalysis("temporal_conformance", form, { source_id: "3", case_count: 1, event_count: 2 } as never)).rejects.toThrow("stop here");
    const [url, init] = fetch.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).not.toContain("temporal_profile_json");
    expect(init.body).toBe('[["A","B",60,5]]');
  });
});

describe("Declare and log skeleton models in words", () => {
  const data = { dataset: "orders.xes", activities: [{ name: "register" }, { name: "decide" }] } as unknown as MineraExport;
  it("folds the rules about what never happens and says how many cases keep every rule", () => {
    const model = { existence: [{ activity: 0, support: 6, confidence: 6 }], nonsuccession: [{ source: 1, target: 0, support: 6, confidence: 6 }] };
    const conformance = [
      { case_id: "1", deviations: [], no_constr_total: 2, no_dev_total: 0, dev_fitness: 1, is_fit: true },
      { case_id: "2", deviations: [{ template: "nonsuccession", source: 1, target: 0 }], no_constr_total: 2, no_dev_total: 1, dev_fitness: 0.5, is_fit: false },
    ];
    const html = renderToStaticMarkup(createElement(DeclareModel, { model, data, conformance }));
    expect(html).toContain("1 of 2 cases keep every rule.");
    expect(html).toMatch(/<details class="declare-negative"><summary>1 rule about what never happens/);
    expect(html).toContain("Cases that break a rule");
    expect(html).not.toContain("<strong>1</strong>"); // fitting cases are not listed
  });
  it("explains each log skeleton family and draws symmetric relations both ways", () => {
    const model = { equivalence: [{ source: 0, target: 1 }], always_after: [{ source: 0, target: 1 }], always_before: [], never_together: [], directly_follows: [], activ_freq: { "0": [1] } };
    const html = renderToStaticMarkup(createElement(LogSkeletonModel, { model, data, conformance: [] }));
    expect(html).toContain("register ↔ decide");
    expect(html).toContain("register → decide");
    expect(html).toContain("Both steps occur equally often in every case.");
    expect(html).not.toContain("predates");
  });
});

describe("Resources and the reference tools' shortcuts", () => {
  it("shows the first resources and handovers, without work passed to oneself", () => {
    const resources = Array.from({ length: 20 }, (_, i) => ({ name: "R" + i, event_count: 100 - i }));
    const handovers = [{ source: 0, target: 0, count: 50 }, ...Array.from({ length: 19 }, (_, i) => ({ source: i, target: i + 1, count: 20 - i }))];
    const data = { dataset: "x", resources: { resources, handovers, total_handovers: 50 + 190 } } as unknown as MineraExport;
    const html = renderToStaticMarkup(createElement(Resources, { data }));
    expect(html).toContain("Show all 20 resources");
    expect(html).toContain("190 between people · 50 to themselves");
    expect(html).toContain("Show all 19 handovers");
    expect(html).not.toContain('R0 <span class="trail-sep">→</span> R0');
  });
  it("offers the open log or another file, and a model where it helps", () => {
    const file = new File(["x"], "receipt.xes");
    const html = renderToStaticMarkup(createElement(ToolShortcut, { title: "Typical time", file, model: "optional", action: "Open in Behavior", onOpen: () => undefined, children: "words" }));
    expect(html).toContain("The open log (receipt.xes)");
    expect(html).toContain("Model (optional)");
    expect(html).toContain("Open in Behavior");
    expect(renderToStaticMarkup(createElement(ToolShortcut, { title: "T", file: null, action: "Go", onOpen: () => undefined, children: "w" }))).toContain("Log file for this tool");
  });
});
