import { afterEach, describe, expect, it, vi } from "vitest";
import { expandCompactAnalysis, wasCompactAnalysis } from "../src/compact-analysis";
import { classifyMiningJson, isActiveMiningSourceSnapshot } from "../src/active-mining-source";
import { inlineMiningJson, markLiveTraces } from "../src/mine-traces";
import { nativeJson } from "../src/native-json";
import { explainQueryError } from "../src/log-query";
import { isMineraExport, type MineraExport } from "../src/types";

afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

const RUN = "0123456789abcdef";

/** An opening answer as /api/mine writes it with include_traces=false (round LK). */
function compactAnswer() {
  return {
    dataset: "orders.csv", trace_count: 3, event_count: 7, source_id: "7",
    trace_summary: { traces: "on_demand", trace_count: 3, event_count: 7, max_trace_length: 3, timestamped_trace_count: 3,
      has_timestamps: true, has_lifecycles: false, lifecycles: [], run_id: RUN },
    activities: [
      { name: "Register", count: 3, start_count: 3, end_count: 0 },
      { name: "Check", count: 2, start_count: 0, end_count: 1 },
      { name: "Ship", count: 1, start_count: 0, end_count: 2 },
    ],
    edges: [{ source: 0, target: 1, count: 2 }, { source: 1, target: 2, count: 1 }, { source: 0, target: 2, count: 1 }],
    variants: [{ activities: [0, 1, 2], count: 1 }, { activities: [0, 1], count: 1 }, { activities: [0, 2], count: 1 }],
    conformance: {
      alpha: { sound: true, footprints: null, token_replay: {
        fitness: 0.8, precision: 1, generalization: 1, simplicity: 1, fitting_traces: 1, trace_count: 3,
        produced: 10, consumed: 10, missing: 1, remaining: 1, activity_attribute: "concept:name",
        variants: [{ variant: 0, count: 1, fitness: 1 }, { variant: 2, count: 1, fitness: 0.5 },
          // A path the "variants" list does not hold keeps its activities.
          { activities: [0, 1], activity_names: ["Register", "Check"], count: 1, fitness: 0.75 }],
      } },
    },
    declare: { existence: [{ activity: 0, support: 3, confidence: 3 }], response: [{ source: 0, target: 1, support: 3, confidence: 2 }] },
    declare_deviation_rules: [{ template: "response", source: 0, target: 1 }, { template: "existence", activity: 1 }],
    declare_conformance: [
      { trace_index: 0, case_id: "c1", deviations: [], no_constr_total: 2, no_dev_total: 0, dev_fitness: 1, is_fit: true },
      { trace_index: 1, case_id: "c2", deviations: [0, 1], no_constr_total: 2, no_dev_total: 2, dev_fitness: 0, is_fit: false },
      { trace_index: 2, case_id: "c3", deviations: [1], no_constr_total: 2, no_dev_total: 1, dev_fitness: 0.5, is_fit: false },
    ],
  };
}

describe("the opening answer's long lists named by reference", () => {
  it("puts the Declare rules and replayed paths back in place, shared", () => {
    const answer = compactAnswer();
    expandCompactAnalysis(answer);
    const value = answer as unknown as MineraExport;
    expect("declare_deviation_rules" in answer).toBe(false);
    expect(value.declare_conformance![1].deviations).toEqual([{ template: "response", source: 0, target: 1 }, { template: "existence", activity: 1 }]);
    // One object per rule, not one per case.
    expect(value.declare_conformance![1].deviations[1]).toBe(value.declare_conformance![2].deviations[0]);
    const paths = value.conformance!.alpha.token_replay!.variants;
    expect(paths.map((path) => path.activities)).toEqual([[0, 1, 2], [0, 2], [0, 1]]);
    expect(paths[0].activities).toBe(value.variants[0].activities);
    expect(paths.every((path) => !("variant" in path))).toBe(true);
    expect(isMineraExport(value)).toBe(true);
    expect(wasCompactAnalysis(value)).toBe(true);
  });

  it("leaves complete answers and unknown references as they are", () => {
    const complete = compactAnswer() as Record<string, unknown>;
    delete complete.declare_deviation_rules;
    (complete.declare_conformance as Array<{ deviations: unknown[] }>)[1].deviations = [{ template: "response", source: 0, target: 1 }];
    const before = JSON.stringify(complete.declare_conformance);
    expandCompactAnalysis(complete);
    expect(JSON.stringify(complete.declare_conformance)).toBe(before);
    const broken = compactAnswer();
    broken.conformance.alpha.token_replay.variants[0] = { variant: 9, count: 1, fitness: 1 };
    expandCompactAnalysis(broken);
    expect(broken.conformance.alpha.token_replay.variants[0]).toEqual({ variant: 9, count: 1, fitness: 1 });
  });

  it("expands an answer opened from a file and inside an ACTIVE_SOURCE_MINING envelope", () => {
    const classified = classifyMiningJson(JSON.stringify(compactAnswer()));
    expect(classified.kind).toBe("offline");
    if (classified.kind !== "offline") throw new Error("expected an analysis");
    expect(classified.data.declare_conformance![2].deviations).toEqual([{ template: "existence", activity: 1 }]);
    const envelope = { family: "ACTIVE_SOURCE_MINING", analysis: compactAnswer() };
    expandCompactAnalysis(envelope);
    expect((envelope.analysis as unknown as MineraExport).conformance!.alpha.token_replay!.variants[1].activities).toEqual([0, 2]);
  });

  it("downloads the expanded analysis, not the references, with the cases fetched", async () => {
    const raw = JSON.stringify(compactAnswer(), null, 2).replace(/\n {2}"trace_summary": \{[\s\S]*?\n {2}\},\n/, (block) => `\n  "trace_summary": ${JSON.stringify(JSON.parse(block.slice(block.indexOf("{"), block.lastIndexOf("}") + 1)))},\n`);
    const value = JSON.parse(raw);
    expandCompactAnalysis(value);
    markLiveTraces(value);
    const event = (activity: number, hour: number) => ({ activity, timestamp: `2024-01-01T0${hour}:00:00Z`, lifecycle: "complete" });
    const traces = [{ case_id: "c1", events: [event(0, 1), event(1, 2), event(2, 3)] }, { case_id: "c2", events: [event(0, 1), event(1, 2)] }, { case_id: "c3", events: [event(0, 1), event(2, 2)] }];
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ family: "ANALYSIS_TRACES", source_id: "7", run_id: RUN, trace_count: 3, event_count: 7, traces }), { status: 200 })));
    const text = await inlineMiningJson(value, raw, (item) => nativeJson(item, 2));
    expect(text).not.toContain("declare_deviation_rules");
    const saved = JSON.parse(text);
    expect(saved.traces).toHaveLength(3);
    expect(saved.declare_conformance[1].deviations[0]).toEqual({ template: "response", source: 0, target: 1 });
    expect(saved.conformance.alpha.token_replay.variants[0].activities).toEqual([0, 1, 2]);
  });

  it("accepts a source summary without its row ordinals", () => {
    const summary = {
      format: "auto", detected_format: "csv", shape: "log", source_id: "7", original_dataset: "orders.csv", original_input_bytes: 10, source_unchanged: true,
      source_selectors: { case_id_key: "", activity_key: "", timestamp_key: "", resource_key: "", lifecycle_key: "" },
      input_before: null, input_after: null, checked_table: null, original_log: null, checked_log: null, prepared_stream: null, prepared_lazy_table: null,
      detail: "summary", original_table_origin: "csv", checked_table_origin: "csv", checked_log_preparation_error: null, checked_flat_projection_error: null,
      row_ordinals: "omitted", projection_changes: [],
    };
    expect(isActiveMiningSourceSnapshot(summary)).toBe(true);
    // Round OA: how many cells a rename changed, in place of their list.
    expect(isActiveMiningSourceSnapshot({ ...summary, projection_change_count: 943141 })).toBe(true);
    expect(isActiveMiningSourceSnapshot({ ...summary, projection_change_count: "many" })).toBe(false);
    // Only a summary may leave them out, and only saying so.
    expect(isActiveMiningSourceSnapshot({ ...summary, detail: "preview" })).toBe(false);
    expect(isActiveMiningSourceSnapshot({ ...summary, row_ordinals: undefined })).toBe(false);
    expect(isActiveMiningSourceSnapshot({ ...summary, row_ordinals: undefined, source_row_ordinals: [0], representative_row_ordinals: [[0]] })).toBe(true);
  });
});

describe("query errors say what usually fixes them", () => {
  const schema = { table_name: "dataframe", columns: ["Ticket #", "Task", "Date", "Agent"] };
  it("names the event table for a wrong table name", () => {
    expect(explainQueryError("no such table: events", schema)).toBe(
      "no such table: events. The log's events are in the table dataframe, for example SELECT * FROM dataframe LIMIT 100.");
    expect(explainQueryError("no such table: dataframe", schema)).toBe("no such table: dataframe");
  });
  it("suggests the column meant, or lists them", () => {
    expect(explainQueryError("no such column: agent_", schema)).toBe("no such column: agent_. Did you mean Agent?");
    expect(explainQueryError("no such column: ticket", schema)).toBe('no such column: ticket. Did you mean "Ticket #"?');
    expect(explainQueryError("no such column: xyz", schema)).toBe('no such column: xyz. The columns are "Ticket #", Task, Date, Agent.');
  });
  it("asks for quotes around a column name with spaces or symbols", () => {
    expect(explainQueryError('near "#": syntax error', schema, "SELECT Ticket #, Task FROM dataframe")).toBe(
      'near "#": syntax error. Column names with spaces or symbols need double quotes, for example "Ticket #".');
    // Quoted already, or another syntax error: the message as it is.
    expect(explainQueryError('near "\'2013-01-01\'": syntax error', schema, "SELECT * FROM dataframe WHERE Date > DATE '2013-01-01'"))
      .toBe('near "\'2013-01-01\'": syntax error');
    expect(explainQueryError("no such function: foo", null)).toBe("no such function: foo");
  });
});
