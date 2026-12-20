// Round LZ: the opening answer's per-case Declare and log skeleton lists
// name each case's result among the distinct ones (case_results_by_reference),
// and the app puts the lists back in place as the complete answer writes them.
import { afterEach, describe, expect, it, vi } from "vitest";
import { expandCompactAnalysis, wasCompactAnalysis } from "../src/compact-analysis";
import { classifyMiningJson } from "../src/active-mining-source";
import { inlineMiningJson, markLiveTraces } from "../src/mine-traces";
import { nativeJson } from "../src/native-json";
import { isMineraExport, type MineraExport } from "../src/types";

afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

const RUN = "0123456789abcdef";

const fitDeclare = { deviations: [], no_constr_total: 2, no_dev_total: 0, dev_fitness: 1, is_fit: true };
const fitSkeleton = { deviations: [], no_dev_total: 0, no_constr_total: 3, dev_fitness: 1, is_fit: true };

/** The complete answer's lists (include_traces=true), cases c1..c4. */
function fullLists() {
  return {
    log_skeleton_conformance: [
      { case_id: "c1", ...fitSkeleton },
      { case_id: "c2", deviations: [{ constraint: "always_after", source: 0, target: 1 }], no_dev_total: 1, no_constr_total: 3, dev_fitness: 0.6666666666666667, is_fit: false },
      { case_id: "c3", ...fitSkeleton },
      { case_id: "c4", ...fitSkeleton },
    ],
    // Declare's list in another order (a frame's case order).
    declare_conformance: [
      { trace_index: 1, case_id: "c2", deviations: [{ template: "response", source: 0, target: 1 }], no_constr_total: 2, no_dev_total: 1, dev_fitness: 0.5, is_fit: false },
      { trace_index: 0, case_id: "c1", ...fitDeclare },
      { trace_index: 3, case_id: "c4", ...fitDeclare },
      { trace_index: 2, case_id: "c3", deviations: [{ template: "response", source: 0, target: 1 }], no_constr_total: 2, no_dev_total: 1, dev_fitness: 0.5, is_fit: false },
    ],
  };
}

/** The same lists as /api/mine writes them with include_traces=false and case_results_by_reference=true. */
function compactAnswer() {
  return {
    dataset: "orders.csv", trace_count: 4, event_count: 8, source_id: "7",
    trace_summary: { traces: "on_demand", trace_count: 4, event_count: 8, max_trace_length: 2, timestamped_trace_count: 4,
      has_timestamps: true, has_lifecycles: false, lifecycles: [], run_id: RUN },
    activities: [{ name: "Register", count: 4, start_count: 4, end_count: 2 }, { name: "Check", count: 2, start_count: 0, end_count: 2 }],
    edges: [{ source: 0, target: 1, count: 2 }],
    variants: [{ activities: [0, 1], count: 2 }, { activities: [0], count: 2 }],
    conformance_case_ids: ["c1", "c2", "c3", "c4"],
    log_skeleton_conformance: {
      results: [fitSkeleton, { deviations: [{ constraint: "always_after", source: 0, target: 1 }], no_dev_total: 1, no_constr_total: 3, dev_fitness: 0.6666666666666667, is_fit: false }],
      of_case: [0, 1, 0, 0],
    } as Record<string, unknown>,
    declare: { response: [{ source: 0, target: 1, support: 4, confidence: 2 }] },
    declare_deviation_rules: [{ template: "response", source: 0, target: 1 }],
    declare_conformance: {
      order: [1, 0, 3, 2],
      results: [{ deviations: [0], no_constr_total: 2, no_dev_total: 1, dev_fitness: 0.5, is_fit: false }, fitDeclare],
      of_case: [0, 1, 1, 0],
    } as Record<string, unknown>,
  };
}

describe("per-case conformance lists named by reference", () => {
  it("reads as the complete answer's lists, key for key", () => {
    const answer = compactAnswer();
    expandCompactAnalysis(answer);
    const value = answer as unknown as MineraExport;
    expect(JSON.stringify(value.log_skeleton_conformance)).toBe(JSON.stringify(fullLists().log_skeleton_conformance));
    expect(JSON.stringify(value.declare_conformance)).toBe(JSON.stringify(fullLists().declare_conformance));
    expect("conformance_case_ids" in answer).toBe(false);
    expect("declare_deviation_rules" in answer).toBe(false);
    expect(isMineraExport(value)).toBe(true);
    expect(wasCompactAnalysis(value)).toBe(true);
  });

  it("gives each case its own deviations list, the rules shared", () => {
    const answer = compactAnswer();
    expandCompactAnalysis(answer);
    const value = answer as unknown as MineraExport;
    const [c2, , , c3] = value.declare_conformance!;
    expect(c2.deviations).not.toBe(c3.deviations);
    expect(c2.deviations[0]).toBe(c3.deviations[0]);
    c2.deviations.length = 0;
    expect(c3.deviations).toHaveLength(1);
    expect(value.log_skeleton_conformance![0].deviations).not.toBe(value.log_skeleton_conformance![2].deviations);
  });

  it("refuses a list whose reference names nothing", () => {
    for (const broken of [
      (answer: ReturnType<typeof compactAnswer>) => { (answer.declare_conformance.of_case as number[])[2] = 5; },
      (answer: ReturnType<typeof compactAnswer>) => { (answer.declare_conformance.order as number[])[0] = 4; },
      (answer: ReturnType<typeof compactAnswer>) => { answer.log_skeleton_conformance.results = [{ ...fitSkeleton, extra: 1 }, fitSkeleton]; },
    ]) {
      const answer = compactAnswer();
      broken(answer);
      expandCompactAnalysis(answer);
      expect(isMineraExport(answer)).toBe(false);
    }
  });

  it("opens from a file and inside an ACTIVE_SOURCE_MINING envelope", () => {
    const classified = classifyMiningJson(JSON.stringify(compactAnswer()));
    expect(classified.kind).toBe("offline");
    if (classified.kind !== "offline") throw new Error("expected an analysis");
    expect(classified.data.declare_conformance![3]).toEqual(fullLists().declare_conformance[3]);
    const envelope = { family: "ACTIVE_SOURCE_MINING", analysis: compactAnswer() };
    expandCompactAnalysis(envelope);
    expect((envelope.analysis as unknown as MineraExport).log_skeleton_conformance![1].case_id).toBe("c2");
  });

  it("downloads the lists as the complete answer writes them, with the cases fetched", async () => {
    const value = compactAnswer();
    const raw = JSON.stringify(value);
    expandCompactAnalysis(value);
    markLiveTraces(value);
    const event = (activity: number, hour: number) => ({ activity, timestamp: `2024-01-01T0${hour}:00:00Z`, lifecycle: "complete" });
    const traces = ["c1", "c2", "c3", "c4"].map((case_id) => ({ case_id, events: [event(0, 1), event(1, 2)] }));
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ family: "ANALYSIS_TRACES", source_id: "7", run_id: RUN, trace_count: 4, event_count: 8, traces }), { status: 200 })));
    const saved = JSON.parse(await inlineMiningJson(value, raw, (item) => nativeJson(item, 2)));
    expect(saved.conformance_case_ids).toBeUndefined();
    expect(saved.declare_conformance).toEqual(fullLists().declare_conformance);
    expect(saved.log_skeleton_conformance).toEqual(fullLists().log_skeleton_conformance);
  });
});
