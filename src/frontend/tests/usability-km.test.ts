import { describe, expect, it } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { bpmnPools, defaultBpmnPool, defaultModelExchange, exchangeNetSummary, exchangePetriModel, modelExchangeQuery, type ModelExchangeResult } from "../src/model-exchange";
import { savedIntervals } from "../src/components/SavedStructuralWorkspace";
import { streamingMapData, type StreamingResult } from "../src/streaming-workspace";
import { acquisitionFailureText } from "../src/acquired-log-summary";
import { ModelExchangeWorkspace } from "../src/components/ModelExchangeWorkspace";
import { computeLayout } from "../src/layout";
import type { MineraExport } from "../src/types";

const COLLABORATION = `<?xml version="1.0"?>
<bpmn:definitions xmlns:bpmn="http://www.omg.org/spec/BPMN/20100524/MODEL">
  <bpmn:collaboration id="c">
    <bpmn:participant id="p1" name="Customer" processRef="PA"/>
    <bpmn:participant id="p2" name="Shop &amp; Warehouse" processRef="PB"/>
    <bpmn:participant id="p3" name="Bank" processRef="PC"/>
  </bpmn:collaboration>
  <bpmn:process id="PC"/>
  <bpmn:process id="PA"><bpmn:startEvent id="s"/><bpmn:userTask id="a" name="Order"/><bpmn:endEvent id="e"/></bpmn:process>
  <!-- <bpmn:process id="PX"><bpmn:task id="x"/></bpmn:process> -->
  <bpmn:process id="PB" name="ignored">
    <bpmn:startEvent id="s2"/><bpmn:task id="b" name="Pick"/>
    <bpmn:subProcess id="sp"><bpmn:startEvent id="s3"/><bpmn:serviceTask id="c" name="Pack"/><bpmn:endEvent id="e3"/></bpmn:subProcess>
    <bpmn:callActivity id="d" name="Ship"/><bpmn:endEvent id="e2"/>
  </bpmn:process>
</bpmn:definitions>`;

describe("model files", () => {
  it("lists the pools of a collaboration by their participant names and picks the largest", () => {
    const pools = bpmnPools(COLLABORATION);
    expect(pools).toEqual([
      { id: "PA", name: "Customer", activities: 1 },
      { id: "PB", name: "Shop & Warehouse", activities: 3 },
    ]);
    expect(defaultBpmnPool(pools)?.id).toBe("PB");
    expect(bpmnPools("<definitions><process id='P'><task id='t'/></process></definitions>")).toEqual([{ id: "P", name: "P", activities: 1 }]);
  });
  it("sends the chosen pool only for BPMN", () => {
    expect(modelExchangeQuery({ ...defaultModelExchange(), format: "bpmn", bpmnProcess: "PB" })).toContain("bpmn_process=PB");
    expect(modelExchangeQuery({ ...defaultModelExchange(), format: "pnml", bpmnProcess: "PB" })).not.toContain("bpmn_process");
  });
  const result = (transitions: ModelExchangeResult["net"] extends infer N ? N extends { transitions: infer T } ? T : never : never) => ({
    format: "bpmn", net: { family: "PNML_DOCUMENT", variant: "pnml", place_count: 3, transition_count: transitions.length, source: 0, sink: 2,
      initial_marking: [1, 0, 0], final_marking: [0, 0, 1], transitions, stochastic_map: null },
  }) as unknown as ModelExchangeResult;
  const plain = (activity: string | null, inputs: number[], outputs: number[]) => ({ activity, inputs, outputs, reset_inputs: [], inhibitor_inputs: [] });
  it("draws the exchanged net as a Petri net and summarizes it in words", () => {
    const run = result([plain("A", [0], [1]), plain(null, [1], [2]), plain("A", [1], [2])]);
    const model = exchangePetriModel(run)!;
    expect(model.activities).toEqual([{ name: "A" }]);
    expect(model.net.transitions.map(t => t.activity)).toEqual([0, null, 0]);
    expect(model.resetArcs).toBe(0);
    expect(exchangeNetSummary(run)).toBe("1 activity · 1 silent step · 3 places");
    expect(exchangePetriModel(result([{ ...plain("A", [0], [1]), reset_inputs: [2] }]))?.resetArcs).toBe(1);
    expect(exchangePetriModel(result([{ ...plain("A", [0], [1]), inhibitor_inputs: [2] }]))).toBeNull();
    expect(exchangePetriModel(result([{ ...plain("A", [0], [1]), input_weights: [2] }]))).toBeNull();
  });
  it("opens on a file without a separate run step", () => {
    const html = renderToStaticMarkup(createElement(ModelExchangeWorkspace));
    expect(html).not.toContain("Run model exchange");
    expect(html).toContain("Camunda, Signavio");
  });
});

describe("saved structures", () => {
  it("reads a saved interval query result for the timeline", () => {
    const view = savedIntervals({ type: "IntervalTreeQueryResult", value: { point: 15, range: [0, 20], point_matches: [0], range_matches: [0, 1], interval_count: 2,
      intervals: [
        { start: 10, end: 20, case_id: "c1", source_activity: "A", target_activity: "B", trace_index: 0, source_event_index: 0, target_event_index: 1 },
        { start: 18, end: 30, case_id: "c2", source_activity: "B", target_activity: "C", trace_index: 1, source_event_index: 1, target_event_index: 2 },
      ] } })!;
    expect(view.interval_count).toBe(2);
    expect(view.point_query).toBe(15);
    expect(view.range_query).toEqual([0, 20]);
    expect(view.range_matches).toEqual([0, 1]);
    expect(view.intervals[1].case_id).toBe("c2");
    expect(savedIntervals({ type: "PetriNet", value: {} })).toBeNull();
    const unqueried = savedIntervals({ type: "IntervalTreeQueryResult", value: { point: null, range: null, intervals: [], interval_count: 0 } })!;
    expect(unqueried.point_query).toBeUndefined();
    expect(unqueried.range_query).toBeUndefined();
  });
});

describe("event streams", () => {
  it("lays a streaming DFG out like the process map", () => {
    const result = { family: "STREAMING_DFG", events: 5, graph: [{ source: "A", target: "B", count: 2 }, { source: "B", target: "A", count: 1 }],
      activities: { A: 3, B: 2 }, start_activities: { A: 2 }, end_activities: { B: 2 }, open_cases: {} } as unknown as StreamingResult;
    const data = streamingMapData(result)!;
    expect(data.activities.map(a => [a.name, a.count, a.start_count, a.end_count])).toEqual([["A", 3, 2, 0], ["B", 2, 0, 2]]);
    expect(data.edges).toEqual([{ source: 0, target: 1, count: 2 }, { source: 1, target: 0, count: 1 }]);
    const layout = computeLayout(data as MineraExport);
    expect(layout.nodes.map(n => n.name)).toEqual(["A", "B"]);
  });
});

describe("acquisition errors", () => {
  it("explains GitHub refusals, unknown repositories and unreachable APIs", () => {
    expect(acquisitionFailureText("GitHub repository issues", null, "Repository history: endpoint returned status 403")).toMatch(/60 requests an hour.*token/);
    expect(acquisitionFailureText("GitHub repository issues", null, "Repository history: endpoint returned status 404")).toMatch(/owner and repository name/);
    expect(acquisitionFailureText("GitHub repository issues", null, "Repository history: endpoint request failed")).toMatch(/could not reach/);
  });
});
