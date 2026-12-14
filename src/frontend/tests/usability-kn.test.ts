import { describe, expect, it } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { exchangeNetExact, soundnessOptions, soundnessVerdict, type SoundnessFacts } from "../src/net-soundness";
import { declareCheckSummary, declareModelJson, declareRuleSentence } from "../src/declare-rules";
import { learnedLogSetup } from "../src/log-setup";
import { alignmentFitnessGauge } from "../src/components/Conformance";
import { DeclareModel } from "../src/components/DeclareModel";
import { ModelExchangeWorkspace } from "../src/components/ModelExchangeWorkspace";
import { toolById } from "../src/tools";
import type { ExchangeNet } from "../src/model-exchange";
import type { MineraExport } from "../src/types";

// source 0 -> A -> p2 -> tau -> sink 1; B (p2 -> p3) never reaches the sink.
const NET: ExchangeNet = {
  family: "PNML_DOCUMENT", variant: "pnml", place_count: 4, transition_count: 3, source: 0, sink: 1,
  initial_marking: [1, 0, 0, 0], final_marking: [0, 1, 0, 0],
  transitions: [
    { activity: "A", inputs: [0], outputs: [2], reset_inputs: [], inhibitor_inputs: [] },
    { activity: null, inputs: [2], outputs: [1], reset_inputs: [], inhibitor_inputs: [] },
    { activity: "B", inputs: [2], outputs: [3], reset_inputs: [], inhibitor_inputs: [] },
  ],
  stochastic_map: null,
};

const facts = (over: Partial<SoundnessFacts>): SoundnessFacts => ({
  status: "sound", computed: true, exhausted: false,
  workflow: { valid: true, reason: "", offending_transitions: [], unreachable_transitions: [], unreachable_places: [] },
  bounded: true, option_to_complete: true, proper_completion: true, dead_transitions: [], deadlock_witnesses: [],
  improper_witnesses: [], unbounded_witness: [], reachable_marking_count: 4, ...over,
});

describe("soundness of a model file", () => {
  it("writes the net in the exact form, silent steps without an activity", () => {
    const exact = JSON.parse(exchangeNetExact(NET));
    expect(exact.activities).toEqual(["A", "B"]);
    expect(exact.transitions.map((t: { activity: number | null }) => t.activity)).toEqual([0, null, 1]);
    expect(exact.transitions[0].input_weights).toEqual([{ magnitude: 1, negative: false }]);
    expect(exact).toMatchObject({ place_count: 4, source_storage: 0, sink_storage: 1, has_source: true, has_sink: true, discovery_markings: null });
    expect(JSON.parse(soundnessOptions(NET))).toMatchObject({ diagnostics: true, initial_marking: [1, 0, 0, 0], final_marking: [0, 1, 0, 0] });
  });
  it("says a sound model is sound", () => {
    expect(soundnessVerdict(NET, facts({})).tone).toBe("good");
  });
  it("names where a case gets stuck by its steps, and merges the same leftover path", () => {
    const verdict = soundnessVerdict(NET, facts({ status: "unsound", option_to_complete: false, proper_completion: false, deadlock_witnesses: [[0, 2]], improper_witnesses: [[0, 2]] }));
    expect(verdict.tone).toBe("bad");
    expect(verdict.findings).toEqual(["A case can get stuck before the end, for example after A → B; it then also leaves work behind at the end."]);
  });
  it("lists steps that can never occur and explains a structural-only failure", () => {
    expect(soundnessVerdict(NET, facts({ status: "unsound", dead_transitions: [2] })).findings).toEqual(["Never possible: “B”."]);
    const structural = soundnessVerdict(NET, facts({ status: "unsound" }));
    expect(structural.headline).toMatch(/structural check/);
  });
  it("explains a net that is not a workflow net", () => {
    const verdict = soundnessVerdict(NET, facts({ status: "unsound", workflow: { valid: false, reason: "net has two source places", offending_transitions: [], unreachable_transitions: [2], unreachable_places: [] } }));
    expect(verdict.headline).toMatch(/^Not a workflow net/);
    expect(verdict.findings).toEqual(["Net has two source places.", "Not on a path from start to end: “B”."]);
  });
  it("puts the soundness check on Model files and the soundness page", () => {
    expect(renderToStaticMarkup(createElement(ModelExchangeWorkspace, { purpose: "soundness" }))).toContain("Check a model for soundness");
    expect(toolById("petri-analysis").reference).toBeFalsy();
    expect(toolById("declare").reference).toBeFalsy();
  });
});

describe("alignment fitness", () => {
  it("shows 100% when every trace fits and keeps the exact value in the hint", () => {
    const gauge = alignmentFitnessGauge(0.99997, 6, 6, "hint");
    expect(gauge.value).toBe(1);
    expect(gauge.hint).toContain("99.997%");
    expect(alignmentFitnessGauge(0.99997, 5, 6, "hint")).toEqual({ label: "Fitness", value: 0.99997, hint: "hint" });
    expect(alignmentFitnessGauge(null, 6, 6, "hint").value).toBeNull();
  });
});

describe("Declare rules", () => {
  const data = { dataset: "orders.xes", activities: [{ name: "register" }, { name: "decide" }] } as unknown as MineraExport;
  const model = { existence: [{ activity: 0, support: 6, confidence: 6 }], response: [{ source: 0, target: 1, support: 5, confidence: 5 }], chainresponse: [] };
  it("downloads a discovered model as the rules file the check takes", () => {
    expect(JSON.parse(declareModelJson(model, data))).toEqual({ rules: {
      existence: [{ first: "register", second: "", binary: false, support: 6, confidence: 6 }],
      response: [{ first: "register", second: "decide", binary: true, support: 5, confidence: 5 }],
      chainresponse: [],
    } });
  });
  it("reads rules in words", () => {
    expect(declareRuleSentence("response", "register", "decide")).toBe("Every “register” is followed later by “decide”");
    expect(declareRuleSentence("precedence", "register", "decide")).toBe("“decide” only occurs after “register”");
    expect(declareRuleSentence("init", "register")).toBe("Every case starts with “register”");
  });
  it("counts fitting cases and the rules that break most often", () => {
    const deviation = { template_name: "response", first: "register", second: "decide", binary: true };
    const summary = declareCheckSummary([
      { deviations: [], no_constr_total: 2, is_fit: true, dev_fitness: 1 },
      { deviations: [deviation, deviation], no_constr_total: 2, is_fit: false, dev_fitness: 0.5 },
    ]);
    expect(summary).toMatchObject({ cases: 2, fitting: 1, rules: 2, meanFitness: 0.75 });
    expect(summary.broken).toEqual([{ template: "response", first: "register", second: "decide", sentence: "Every “register” is followed later by “decide”", cases: 1 }]);
  });
  it("offers the download and the check on the model, and names empty families once", () => {
    const html = renderToStaticMarkup(createElement(DeclareModel, { model, data, onCheckLog: () => undefined }));
    expect(html).toContain("Download rules (JSON)");
    expect(html).toContain("Check another log against these rules");
    expect(html).toContain("No rules for Chain response.");
  });
});

describe("logs given to the simulation and the Declare check", () => {
  it("finds Disco columns and uses them as the activity and timestamp keys", async () => {
    const csv = new File(["Case ID;Activity;Resource;Complete Timestamp\n1;a;r;2024-01-01 10:00\n"], "orders.csv");
    expect(await learnedLogSetup(csv)).toEqual({
      importFields: { delimiter: ";", case_column: "Case ID", activity_column: "Activity", timestamp_column: "Complete Timestamp", resource_column: "Resource" },
      keys: { activity_key: "Activity", timestamp_key: "Complete Timestamp" },
    });
  });
  it("keeps pm4py's own column names and the columns the open log was read with", async () => {
    const csv = new File(["case:concept:name,concept:name,time:timestamp\n1,a,2024-01-01\n"], "log.csv");
    expect((await learnedLogSetup(csv)).keys).toEqual({ activity_key: "concept:name", timestamp_key: "time:timestamp" });
    expect((await learnedLogSetup(csv, { activity_column: "concept:name" })).importFields.activity_column).toBe("concept:name");
    expect(await learnedLogSetup(new File(["<log/>"], "log.xes"))).toEqual({ importFields: {}, keys: {} });
  });
});
