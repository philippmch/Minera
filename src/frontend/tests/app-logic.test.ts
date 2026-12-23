import { describe, expect, it, vi } from "vitest";
import { alignmentQuery, basicPlayoutQuery, dfgAlignmentQuery, dfgPlayoutQuery, stochasticPlayoutQuery, editDistanceFormEntries, mineFormEntries, parseDfgCostMapInput, parseMarkingInput, processTreeAlignmentQuery, processTreePlayoutQuery, decomposedAlignmentQuery, petriAntiAlignmentQuery, petriMultiAlignmentQuery, processTreeReductionQuery, evaluationQuery, emdQuery, petriAnalysisQuery, conceptDriftQuery, logToTargetQuery, requestLogToTarget, trieQuery, requestTrie, intervalTreeQuery, requestIntervalTree, caseRelationsQuery, requestCaseRelations, randomTreeQuery, requestRandomTree, xesExportQuery, type FilterOptions } from "../src/api";
import {
  delimiterForFile,
  delimiterForHeader,
  csvHeaderLine,
  csvDataRows,
  csvHeaderNames,
  columnNotFoundMessage,
  isDelimitedTextName,
  evaluationModelIds,
  hasActiveFilters,
  hasActiveMinerOptions,
  initialTab,
  isJsonExport,
  isOcelJsonDocument,
  logLifecycles,
  maxEdgeCount,
} from "../src/app-logic";
import { DECLARE_TEMPLATES, isDfgAlignmentResult, isEditDistanceResult, isProcessTreeAlignmentResult, isDecomposedAlignmentResult, isPetriAntiAlignmentResult, isPetriMultiAlignmentResult, isProcessTreeReductionResult, isPetriAnalysisResult, isPetriAnalysisDiagnosticsFragment, isPetriUsageComparison, isLogToTargetResult, isTrieResult, isIntervalTreeResult, isCaseRelationsResult, isRandomTreeResult, isModelEvaluation, type EdgeStat, type MineraExport, type Trace } from "../src/types";

describe("native alignment adapters", () => {
  it("detects root-cause settings and their reset defaults", () => {
    expect(hasActiveMinerOptions({ tokenReplayIncludeRootCauseDiagnostics: true })).toBe(true);
    expect(hasActiveMinerOptions({ tokenReplayRootCauseStringAttributes: ["region"] })).toBe(true);
    expect(hasActiveMinerOptions({ tokenReplayRootCauseNumericAttributes: ["amount"] })).toBe(true);
    expect(hasActiveMinerOptions({ tokenReplayRootCauseEnableMultiplier: true })).toBe(true);
    expect(hasActiveMinerOptions({ tokenReplayIncludeRootCauseDiagnostics: false,
      tokenReplayRootCauseStringAttributes: [], tokenReplayRootCauseNumericAttributes: [],
      tokenReplayRootCauseEnableMultiplier: false })).toBe(false);
  });
  it("marks an Alpha event cap active even when it is zero", () => {
    expect(hasActiveMinerOptions({ alphaMaxRowsToMaterialize: 0 })).toBe(true);
    expect(hasActiveMinerOptions({ alphaMaxRowsToMaterialize: 25 })).toBe(true);
    expect(hasActiveMinerOptions({ alphaMaxRowsToMaterialize: undefined })).toBe(false);
  });
  it("serializes the complete XES import contract", () => {
    expect(mineFormEntries({
      xesVariant: "iterparse_20",
      xesCaseAttribute: "case:id",
      xesActivityAttribute: "event:name",
      xesTimestampAttribute: "completed_at",
      xesResourceAttribute: "performer",
      xesLifecycleAttribute: "phase",
      xesRequireTimestamp: true,
      xesTimestampSort: true,
      xesReverseSort: true,
      xesMaxTraces: 7,
      xesAttributesToRead: ["cost", " region "],
      xesMaxDecompressedBytes: 1048576,
    })).toEqual([
      ["xes_variant", "iterparse_20"],
      ["xes_case_attribute", "case:id"],
      ["xes_activity_attribute", "event:name"],
      ["xes_timestamp_attribute", "completed_at"],
      ["xes_resource_attribute", "performer"],
      ["xes_lifecycle_attribute", "phase"],
      ["xes_require_timestamp", "true"],
      ["xes_timestamp_sort", "true"],
      ["xes_reverse_sort", "true"],
      ["xes_max_traces", "7"],
      ["xes_attributes_to_read", "cost,region"],
      ["xes_max_decompressed_bytes", "1048576"],
    ]);
    expect(() => mineFormEntries({ xesMaxTraces: -1 })).toThrow(/non-negative/);
    expect(() => mineFormEntries({ xesActivityAttribute: "" })).toThrow(/empty/);
    expect(() => mineFormEntries({ xesMaxDecompressedBytes: 0 })).toThrow(/positive/);
  });

  it("serializes both XES exporter selectors and gzip control", () => {
    expect(xesExportQuery()).toBe("");
    expect(xesExportQuery({ variant: "line_by_line", compress: false,
      inferMetadata: false }))
      .toBe("xes_export_variant=line_by_line&xes_compress=false&xes_infer_metadata=false");
    expect(xesExportQuery({ variant: "etree", compress: true,
      inferMetadata: true }))
      .toBe("xes_export_variant=etree&xes_compress=true&xes_infer_metadata=true");
    expect(() => xesExportQuery({ variant: "unknown" as "etree" }))
      .toThrow(/not supported/);
    expect(xesExportQuery({ preserveNulls: false })).toBe("xes_preserve_nulls=false");
    expect(xesExportQuery({ preserveNulls: true })).toBe("xes_preserve_nulls=true");
    expect(() => xesExportQuery({ preserveNulls: "true" as never })).toThrow(/boolean/);
  });

  it("serializes opt-in overlap controls and marks them active", () => {
    expect(mineFormEntries({
      overlap: true,
      overlapActivityAttribute: "phase",
      overlapStartAttribute: "start",
      overlapCompletionAttribute: "complete",
      overlapEpsilon: 0.25,
      overlapStrict: true,
    })).toEqual([
      ["overlap", "true"],
      ["overlap_activity_attribute", "phase"],
      ["overlap_start_attribute", "start"],
      ["overlap_completion_attribute", "complete"],
      ["overlap_epsilon", "0.25"],
      ["overlap_strict", "true"],
    ]);
    expect(hasActiveMinerOptions({ overlap: true })).toBe(true);
  });

  it("serializes bounded LTL trace filters", async () => {
    expect(mineFormEntries({
      ltlVariant: "eventually_follows",
      ltlAttributeKey: "phase",
      ltlAttributeValues: ["A", "B"],
      ltlPositive: false,
      ltlEnableTimestamp: true,
      ltlTimestampDiffBoundaries: [[0, 2], [3.5, 9]],
      ltlResourceKey: "performer",
    })).toEqual([
      ["ltl_variant", "eventually_follows"],
      ["ltl_attribute_values", "A,B"],
      ["ltl_attribute_key", "phase"],
      ["ltl_positive", "false"],
      ["ltl_enable_timestamp", "true"],
      ["ltl_timestamp_diff_boundaries", "0:2,3.5:9"],
      ["ltl_resource_key", "performer"],
    ]);
    expect(hasActiveFilters({ ltlVariant: "four_eyes_principle", ltlAttributeValues: ["A", "B"] })).toBe(true);
  });
  it("serializes trace-pattern filters with wildcard spans and polarity", () => {
    expect(mineFormEntries({
      tracePatterns: ["..., A, B, ...", "X,Y"],
      tracePatternPositive: false,
    })).toEqual([
      ["trace_patterns", "..., A, B, ...;X,Y"],
      ["trace_pattern_positive", "false"],
    ]);
    expect(hasActiveFilters({ tracePatterns: ["A,B"] })).toBe(true);
    expect(hasActiveFilters({ tracePatternPositive: false })).toBe(false);
  });
  it("serializes exact admitted variants without wildcard semantics", () => {
    expect(mineFormEntries({
      admittedVariants: ["A,B", "C", "[]"],
      admittedVariantsPositive: false,
    })).toEqual([
      ["admitted_variants", "A,B;C;[]"],
      ["admitted_variants_positive", "false"],
    ]);
    expect(hasActiveFilters({ admittedVariants: ["A,B"] })).toBe(true);
    expect(hasActiveFilters({ admittedVariantsPositive: false })).toBe(false);
  });
  it("serializes concept drift controls", () => {
    expect(conceptDriftQuery({ drift_variant: "bose", drift_sub_log_size: 3, drift_window_size: 2, drift_num_permutations: 5, drift_threshold: 0.25, drift_max_no_change_points: 4, drift_seed: 7, drift_include_timestamps: true, drift_activity_attribute: "event:type", drift_timestamp_attribute: "started_at", drift_case_id_attribute: "case:order" })).toBe("drift_activity_attribute=event%3Atype&drift_case_id_attribute=case%3Aorder&drift_include_timestamps=true&drift_max_no_change_points=4&drift_num_permutations=5&drift_seed=7&drift_sub_log_size=3&drift_threshold=0.25&drift_timestamp_attribute=started_at&drift_variant=bose&drift_window_size=2");
    expect(() => conceptDriftQuery({ drift_variant: "other" as "bose" })).toThrow(/drift_variant/);
  });
  it("serializes target transformation controls and guards responses", () => {
    expect(logToTargetQuery({
      target_variant: "next_activity",
      target_activity_key: "concept:name",
      target_timestamp_key: "time:timestamp",
      target_enable_padding: true,
      target_pad_size: 4,
      target_activities: ["Review, senior", "A\\B"],
    })).toBe("target_activity_key=concept%3Aname&target_activities=Review%5C%2C+senior%2CA%5C%5CB&target_enable_padding=true&target_pad_size=4&target_timestamp_key=time%3Atimestamp&target_variant=next_activity");
    const target = { family: "LOG_TO_TARGET", variant: "next_time", trace_count: 1, target_width: 1, padded: false, classes: ["@@next_time"], rows: [[[1], [0]]] };
    expect(isLogToTargetResult(target)).toBe(true);
    expect(isLogToTargetResult({ ...target, target_width: -1 })).toBe(false);
    expect(isLogToTargetResult({ ...target, rows: [[[{ bad: true }]]] })).toBe(false);
  });
  it("rejects malformed target responses instead of casting them", async () => {
    const fetchMock = vi.fn(async () => ({ ok: true, json: async () => ({ family: "LOG_TO_TARGET" }) }));
    vi.stubGlobal("fetch", fetchMock);
    try {
      await expect(requestLogToTarget()).rejects.toThrow(/invalid target transformation/);
      expect(fetchMock).toHaveBeenCalledWith("/api/transform-target", { method: "POST" });
    } finally {
      vi.unstubAllGlobals();
    }
  });
  it("serializes trie controls and validates recursive responses", async () => {
    expect(trieQuery({ trie_activity_key: "concept:name", trie_max_path_length: 3 })).toBe("trie_activity_key=concept%3Aname&trie_max_path_length=3");
    const valid = { family: "LOG_TO_TRIE", input_traces: 1, distinct_variants: 1, node_count: 2, truncated: false, root: { label: "", depth: 0, final: false, children: [{ label: "A", depth: 1, final: true, children: [] }] } };
    expect(isTrieResult(valid)).toBe(true);
    expect(isTrieResult({ ...valid, node_count: 0 })).toBe(false);
    expect(isTrieResult({ ...valid, root: { ...valid.root, depth: -1 } })).toBe(false);
    const fetchMock = vi.fn(async () => ({ ok: true, json: async () => valid }));
    vi.stubGlobal("fetch", fetchMock);
    try {
      await expect(requestTrie()).resolves.toEqual(valid);
      expect(fetchMock).toHaveBeenCalledWith("/api/trie");
    } finally {
      vi.unstubAllGlobals();
    }
  });
  it("serializes interval-tree controls and validates interval responses", async () => {
    expect(intervalTreeQuery({ interval_activity_key: "phase", interval_epsilon: 0.5, interval_filter_activity_couple: ["Review, senior", "A\\B"] })).toBe("interval_activity_key=phase&interval_epsilon=0.5&interval_filter_activity_couple=Review%5C%2C+senior%2CA%5C%5CB");
    expect(intervalTreeQuery({ interval_query_point: 1.5, interval_query_start: 1, interval_query_end: 2 }))
      .toBe("interval_query_point=1.5&interval_query_start=1&interval_query_end=2");
    expect(() => intervalTreeQuery({ interval_query_start: 2 })).toThrow(/both/);
    expect(() => intervalTreeQuery({ interval_query_start: 3, interval_query_end: 2 })).toThrow(/exceed/);
    const valid = { family: "LOG_TO_INTERVAL_TREE", interval_count: 1, intervals: [{ start: 1, end: 2, case_id: "c", source_activity: "A", target_activity: "B", trace_index: 0, source_event_index: 0, target_event_index: 1 }], point_query: 1.5, point_matches: [0], range_query: [1, 2] as [number, number], range_matches: [0] };
    expect(isIntervalTreeResult(valid)).toBe(true);
    expect(isIntervalTreeResult({ ...valid, intervals: [{ ...valid.intervals[0], end: Number.NaN }] })).toBe(false);
    expect(isIntervalTreeResult({ ...valid, point_matches: [-1] })).toBe(false);
    expect(isIntervalTreeResult({ ...valid, point_matches: [1] })).toBe(false);
    expect(isIntervalTreeResult({ ...valid, interval_count: 2 })).toBe(false);
    expect(isIntervalTreeResult({ ...valid, range_query: [2, 1] as [number, number] })).toBe(false);
    expect(isIntervalTreeResult({ ...valid, point_query: undefined, point_matches: [0] })).toBe(false);
    const fetchMock = vi.fn(async () => ({ ok: true, json: async () => valid }));
    vi.stubGlobal("fetch", fetchMock);
    try {
      await expect(requestIntervalTree()).resolves.toEqual(valid);
      expect(fetchMock).toHaveBeenCalledWith("/api/interval-tree");
    } finally {
      vi.unstubAllGlobals();
    }
  });
  it("serializes case-relation merge controls and validates merged logs", async () => {
    expect(caseRelationsQuery({ merge_variant: "pandas", merge_timestamp_key: "completed", merge_left_column: "left", merge_right_column: "right" })).toBe("merge_variant=pandas&merge_timestamp_key=completed&merge_left_column=left&merge_right_column=right");
    expect(caseRelationsQuery({ merge_case_id_key: "order_id", merge_left_suffix: "__left", merge_right_suffix: "__right" })).toBe("merge_case_id_key=order_id&merge_left_suffix=__left&merge_right_suffix=__right");
    expect(() => caseRelationsQuery({ merge_left_suffix: "" })).toThrow(/non-empty string/);
    const valid = { family: "MERGE_CASE_RELATIONS", variant: "pandas", log: { traces: [{ case_id: "L1", events: [{ activity: "A", timestamp: "2024-01-01T00:00:00Z", resource: "", lifecycle: "", input_order: 0 }] }] } };
    expect(isCaseRelationsResult(valid)).toBe(true);
    expect(isCaseRelationsResult({ ...valid, log: { traces: [{ ...valid.log.traces[0], events: [{ ...valid.log.traces[0].events[0], input_order: 0.5 }] }] } })).toBe(false);
    expect(isCaseRelationsResult({ ...valid, log: { traces: [{ ...valid.log.traces[0], attributes: [] }] } })).toBe(false);
    expect(isCaseRelationsResult({ ...valid, log: { traces: [{ ...valid.log.traces[0], events: [{ ...valid.log.traces[0].events[0], attributes: { bad: 1 } }] }] } })).toBe(false);
    const fetchMock = vi.fn(async () => ({ ok: true, json: async () => valid }));
    vi.stubGlobal("fetch", fetchMock);
    try {
      await expect(requestCaseRelations(new File(["a"], "base.csv"), new File(["b"], "incoming.csv"), new File(["case_id_LEFT,case_id_RIGHT\nL1,R1\n"], "relations.csv"))).resolves.toEqual(valid);
      expect(fetchMock).toHaveBeenCalledWith("/api/merge-case-relations", expect.objectContaining({ method: "POST", body: expect.any(FormData) }));
    } finally {
      vi.unstubAllGlobals();
    }
  });
  it("serializes random-tree controls and validates recursive trees", async () => {
    expect(randomTreeQuery({ random_tree_seed: 7, random_tree_prob_leaf: 1, random_tree_activities: ["A,B", "C\\D"] })).toBe("random_tree_prob_leaf=1&random_tree_seed=7&random_tree_activities=A%5C%2CB%2CC%5C%5CD");
    expect(randomTreeQuery({ random_tree_variant: "ptandloggenerator", random_tree_mode: 5, random_tree_min: 3, random_tree_max: 7, random_tree_sequence: 1, random_tree_no_models: 3 })).toBe("random_tree_variant=ptandloggenerator&random_tree_mode=5&random_tree_min=3&random_tree_max=7&random_tree_sequence=1&random_tree_no_models=3");
    const valid = { family: "RANDOM_TREE", variant: "BASIC", activities: ["A"], tree: { operator: "sequence", children: [{ operator: "activity", activity: "A", children: [] }, { operator: "tau", children: [] }, { operator: "activity", activity: "A", children: [] }] } };
    expect(isRandomTreeResult(valid)).toBe(true);
    expect(isRandomTreeResult({ ...valid, variant: "PTANDLOGGENERATOR", tree: { operator: "sequence", children: [{ operator: "activity", activity: "A", children: [] }, { operator: "activity", activity: "A", children: [] }] } })).toBe(true);
    expect(isRandomTreeResult({ ...valid, variant: "PTANDLOGGENERATOR", tree: undefined, trees: [valid.tree, { operator: "tau", children: [] }] })).toBe(true);
    expect(isRandomTreeResult({ ...valid, variant: "PTANDLOGGENERATOR", tree: undefined, trees: [] })).toBe(true);
    expect(isRandomTreeResult({ family: "RANDOM_TREE", variant: "PTANDLOGGENERATOR", activities: [], trees: [] })).toBe(true);
    expect(isRandomTreeResult({ family: "RANDOM_TREE", variant: "PTANDLOGGENERATOR", activities: [], trees: [{ operator: "tau", children: [] }] })).toBe(false);
    expect(isRandomTreeResult({ ...valid, tree: undefined, trees: [{ operator: "sequence", children: [] }] })).toBe(false);
    expect(isRandomTreeResult({ ...valid, trees: [valid.tree] })).toBe(false);
    expect(isRandomTreeResult({ ...valid, trees: "not-a-batch" })).toBe(false);
    expect(isRandomTreeResult({ ...valid, tree: { operator: "activity", children: [] } })).toBe(false);
    expect(isRandomTreeResult({ ...valid, activities: ["A", "A"] })).toBe(false);
    expect(isRandomTreeResult({ ...valid, tree: { operator: "sequence", children: [] } })).toBe(false);
    const fetchMock = vi.fn(async () => ({ ok: true, json: async () => valid }));
    vi.stubGlobal("fetch", fetchMock);
    try {
      await expect(requestRandomTree()).resolves.toEqual(valid);
      expect(fetchMock).toHaveBeenCalledWith("/api/random-tree");
    } finally {
      vi.unstubAllGlobals();
    }
  });
  it("serializes advanced options deterministically", () => {
    expect(decomposedAlignmentQuery({ max_states: 10, final_marking: [2, 1], initial_marking: [0], tau_model_cost: 1, sync_cost: 0 })).toBe("final_marking=2%2C1&initial_marking=0&max_states=10&sync_cost=0&tau_model_cost=1&variant=recompos_maximal");
    expect(new URLSearchParams(decomposedAlignmentQuery({ activity_attribute: " phase " })).get("activity_attribute")).toBe("phase");
    expect(() => decomposedAlignmentQuery({ activity_attribute: "  " })).toThrow(/must not be empty/);
    expect(new URLSearchParams(decomposedAlignmentQuery({ activity_log_costs: { "A,B\\C": 2 } })).get("activity_log_costs")).toBe("A\\,B\\\\C=2");
    expect(new URLSearchParams(petriAntiAlignmentQuery({ exponent: 2, epsilon: 0.005, activity_attribute: " phase " })).get("activity_attribute")).toBe("phase");
    expect(new URLSearchParams(petriAntiAlignmentQuery({ exponent: 2, epsilon: 0.005 })).get("variant")).toBe("version_discounted_a_star");
    expect(() => petriAntiAlignmentQuery({ activity_attribute: "\t" })).toThrow(/must not be empty/);
    expect(new URLSearchParams(petriMultiAlignmentQuery({ marking_limit: 5 })).get("marking_limit")).toBe("5");
    expect(new URLSearchParams(petriMultiAlignmentQuery({ activity_attribute: " phase " })).get("activity_attribute")).toBe("phase");
    expect(new URLSearchParams(processTreeReductionQuery({ activity_key: "concept:name" })).get("activity_key")).toBe("concept:name");
    expect(parseMarkingInput(" 0, 2,3 ")).toEqual([0, 2, 3]);
    expect(() => parseMarkingInput("0,-1")).toThrow(/non-negative/);
  });
  it("guards native result discriminators and diagnostics", () => {
    const diagnostics = { visited_states: 1, queued_states: 0, traversed_arcs: 1, exhausted: false };
    const anti = { algorithm: "petri_anti_alignment", variant: "version_discounted_a_star", activities: ["A"], transitions: [0], cost: -1, objective: -1, precision: 0.5, diagnostics };
    const multi = { algorithm: "petri_multi_alignment", variant: "version_discounted_a_star", activities: ["A"], transitions: [0], cost: 1, objective: 1, max_distance_to_log: 1, diagnostics };
    expect(isPetriAntiAlignmentResult(anti)).toBe(true);
    expect(isPetriMultiAlignmentResult(multi)).toBe(true);
    expect(isPetriAntiAlignmentResult({ ...anti, algorithm: "petri_multi_alignment" })).toBe(false);
    expect(isPetriMultiAlignmentResult({ ...multi, diagnostics: { ...diagnostics, visited_states: -1 } })).toBe(false);
    const decomposed = { algorithm: "decomposed_alignment", variant: "recompos_maximal", complete: true, timed_out: false, exhausted: false, fitness: 1, best_worst_cost: 0, trace_count: 1, total_cost: 0, diagnostics: { decompositions: 1, components: 1, merges: 0, cache_hits: 0, cache_misses: 1, border_disagreements: 0, agreement_iterations: 1, visited_states: 1, queued_states: 1, traversed_arcs: 1, whole_net_fallback: false, note: "" }, traces: [{ activities: ["A"], count: 1, complete: true, timed_out: false, exhausted: false, cost: 0, fitness: 1, best_worst_cost: 0, alignment: [{ log: "A", model: "A", transition: 0 }] }] };
    expect(isDecomposedAlignmentResult(decomposed)).toBe(true);
    expect(isDecomposedAlignmentResult({ ...decomposed, traces: [{ ...decomposed.traces[0], alignment: [{ log: 1 }] }] })).toBe(false);
    const reduced = { algorithm: "process_tree_reduction", variant: "tree_tr_based", trace_index: 0, process_tree: { operator: "activity", activity: 0 } };
    expect(isProcessTreeReductionResult(reduced)).toBe(true);
  });
  it("validates deterministic Petri usage comparison responses", () => {
    const usage = { id: 0, log1_occurrences: 1, log2_occurrences: 2, total_occurrences: 3, direction: 1 / 3, label: "(1/2/3)", color: "#FFAAAA" };
    const result = { family: "PETRI_USAGE_COMPARISON", places: [usage], transitions: [], arcs: [{ ...usage, transition: 0, place: 0, kind: "reset", input: true }] };
    expect(isPetriUsageComparison(result)).toBe(true);
    expect(isPetriUsageComparison({ ...result, family: "DFG" })).toBe(false);
    expect(isPetriUsageComparison({ ...result, places: [{ ...result.places[0], direction: Number.NaN }] })).toBe(false);
    expect(isPetriUsageComparison({ ...result, places: [{ ...result.places[0], color: "red" }] })).toBe(false);
    expect(isPetriUsageComparison({ ...result, arcs: [{ ...result.arcs[0], kind: "unknown" }] })).toBe(false);
    expect(isPetriUsageComparison({ ...result, arcs: [{ ...result.arcs[0], input: false }] })).toBe(false);
  });
});

describe("evaluation adapters", () => {
  it("unions evaluator model ids from nets, existing results, and uploads", () => {
    const data = {
      dataset: "models", trace_count: 0, event_count: 0, activities: [], edges: [], variants: [],
      petri_net: { place_count: 1, source: 0, sink: 0, transitions: [] },
      powl_petri_net: { place_count: 1, source: 0, sink: 0, transitions: [] },
      conformance: { heuristic: {} },
      evaluation: { archived: {} },
    } as unknown as MineraExport;
    expect(evaluationModelIds(data, true)).toEqual(["alpha", "archived", "heuristic", "imported", "powl"]);
  });

  it("serializes every evaluation family setting with stable wire names", () => {
    expect(evaluationQuery({
      evaluation_family: "simplicity",
      fitness_variant: "alignment_based",
      precision_variant: "automaton_after_align",
      precision_use_task_ids: true,
      precision_max_states: 200,
      generalization_variant: "generalization_token",
      simplicity_variant: "extended_cyclomatic",
      simplicity_arc_degree_k: 2.5,
      simplicity_max_states: 300,
      simplicity_initial_marking: [1, 0],
      simplicity_final_marking: [0, 1],
    })).toBe("evaluation_family=simplicity&fitness_variant=alignment_based&precision_variant=automaton_after_align&precision_use_task_ids=true&precision_max_states=200&generalization_variant=generalization_token&simplicity_variant=extended_cyclomatic&simplicity_arc_degree_k=2.5&simplicity_max_states=300&simplicity_initial_marking=1%2C0&simplicity_final_marking=0%2C1");
    expect(evaluationQuery()).toBe("evaluation_family=composite");
    expect(new URLSearchParams(evaluationQuery({
      process_tree_variant: "transition_bordered",
    })).get("process_tree_variant")).toBe("transition_bordered");
    expect(new URLSearchParams(evaluationQuery({
      evaluation_family: "composite", fitness_weight: 2, precision_weight: 1,
      simplicity_weight: 0, generalization_weight: 0,
    })).toString()).toBe("evaluation_family=composite&fitness_weight=2&precision_weight=1&simplicity_weight=0&generalization_weight=0");

    const alignment = new URLSearchParams(evaluationQuery({
      evaluation_family: "replay_fitness",
      fitness_variant: "alignment_based",
      evaluation_activity_attribute: " phase ",
      evaluation_case_id_attribute: " case:id ",
      evaluation_max_rows_to_materialize: 78,
      evaluation_initial_marking: [0, 2, 0],
      evaluation_final_marking: [0, 0, 2],
      evaluation_token_replay_variant: "forward",
      fitness_consider_unknown_activities: true,
      fitness_cleaning_token_flood: true,
      evaluation_alignment_variant: "discounted_a_star",
      evaluation_alignment_max_states: 23,
      evaluation_alignment_max_time: 1.5,
      evaluation_alignment_max_time_trace: 0.25,
      evaluation_alignment_exponent: 3,
      evaluation_alignment_synchronous_dijkstra: false,
      evaluation_alignment_cost_profile: "legacy",
      evaluation_alignment_trace_cost: 4,
      evaluation_alignment_model_cost: 5,
      evaluation_alignment_silent_model_cost: 0.5,
      evaluation_alignment_sync_cost: 0,
    }));
    expect(Object.fromEntries(alignment)).toMatchObject({
      evaluation_activity_attribute: "phase",
      evaluation_case_id_attribute: "case:id",
      evaluation_max_rows_to_materialize: "78",
      evaluation_initial_marking: "0,2,0",
      evaluation_final_marking: "0,0,2",
      evaluation_token_replay_variant: "forward",
      fitness_consider_unknown_activities: "true",
      fitness_cleaning_token_flood: "true",
      evaluation_alignment_variant: "discounted_a_star",
      evaluation_alignment_max_states: "23",
      evaluation_alignment_max_time: "1.5",
      evaluation_alignment_max_time_trace: "0.25",
      evaluation_alignment_exponent: "3",
      evaluation_alignment_synchronous_dijkstra: "false",
      evaluation_alignment_cost_profile: "legacy",
      evaluation_alignment_trace_cost: "4",
      evaluation_alignment_model_cost: "5",
      evaluation_alignment_silent_model_cost: "0.5",
      evaluation_alignment_sync_cost: "0",
    });

    const decomposed = new URLSearchParams(evaluationQuery({
      evaluation_alignment_variant: "recompos_maximal",
      evaluation_alignment_max_total_states: 31,
      evaluation_alignment_threshold_border_agreement: 9,
      evaluation_alignment_use_cache: false,
      evaluation_alignment_clear_cache: true,
    }));
    expect(Object.fromEntries(decomposed)).toMatchObject({
      evaluation_alignment_variant: "recompos_maximal",
      evaluation_alignment_max_total_states: "31",
      evaluation_alignment_threshold_border_agreement: "9",
      evaluation_alignment_use_cache: "false",
      evaluation_alignment_clear_cache: "true",
    });
    expect(evaluationQuery({
      evaluation_token_replay_variant: "backwards",
    })).toContain("evaluation_token_replay_variant=backwards");
  });

  it("serializes and validates every Petri-analysis setting", () => {
    const query = new URLSearchParams(petriAnalysisQuery({
      family: "extended_marking_equation", miner: "powl", trace_index: 2,
      initial_marking: [1, 0], final_marking: [0, 1], transition_costs: [3.5, 4],
      model_costs: [5, 6], sync_costs: [0, 1], log_costs: [9], split_indices: [1, 3],
      max_k: 2, max_states: 100, invariant_search_limit: 77,
      full_bootstrap: false, diagnostics: true,
    }));
    expect(query.get("petri_analysis_family")).toBe("extended_marking_equation");
    expect(query.get("petri_analysis_model_costs")).toBe("5,6");
    expect(query.get("petri_analysis_split_indices")).toBe("1,3");
    expect(query.get("petri_analysis_invariant_search_limit")).toBe("77");
    expect(query.get("petri_analysis_full_bootstrap")).toBe("false");
    expect(new URLSearchParams(petriAnalysisQuery({ family: "woflan" }))
      .get("petri_analysis_family")).toBe("woflan");
    expect(new URLSearchParams(petriAnalysisQuery({
      process_tree_variant: "transition_bordered",
      miner: "inductive",
    })).get("process_tree_variant")).toBe("transition_bordered");
    expect(new URLSearchParams(petriAnalysisQuery({
      family: "woflan", return_asap_when_unsound: true,
    })).get("petri_analysis_return_asap_when_unsound")).toBe("true");
    expect(() => petriAnalysisQuery({ max_states: 0 })).toThrow(/valid/);
    expect(() => petriAnalysisQuery({ invariant_search_limit: 0 })).toThrow(/valid/);
    expect(() => petriAnalysisQuery({ model_costs: [-1] })).toThrow(/costs/);
    expect(isPetriAnalysisDiagnosticsFragment({ family: "soundness", status: "sound" })).toBe(true);
    expect(isPetriAnalysisDiagnosticsFragment({ family: "woflan", variant: "woflan", status: "sound", returned_asap: true })).toBe(true);
    expect(isPetriAnalysisResult({ family: "woflan", variant: "soundness", status: "sound" })).toBe(false);
    expect(isPetriAnalysisDiagnosticsFragment({ family: "woflan", variant: "other" })).toBe(true);
    expect(isPetriAnalysisDiagnosticsFragment({ family: "woflan", variant: "woflan", returned_asap: "true" })).toBe(false);
    expect(isPetriAnalysisResult({ family: "unknown" })).toBe(false);
  });

  it("validates supplied settings even when another family is selected", () => {
    expect(() => evaluationQuery({ evaluation_family: "precision", simplicity_max_states: 0 })).toThrow(/positive integer/);
    expect(() => evaluationQuery({ evaluation_family: "generalization", simplicity_initial_marking: [] })).toThrow(/non-negative integers/);
    expect(() => evaluationQuery({ evaluation_initial_marking: [] })).toThrow(/non-negative integers/);
    expect(() => evaluationQuery({ evaluation_final_marking: [0, -1] })).toThrow(/non-negative integers/);
    expect(() => evaluationQuery({ simplicity_arc_degree_k: Number.POSITIVE_INFINITY })).toThrow(/finite/);
    expect(evaluationQuery({ simplicity_arc_degree_k: -0.1 })).toContain("simplicity_arc_degree_k=-0.1");
    expect(evaluationQuery({ evaluation_family: "composite", fitness_weight: 0, precision_weight: 0, simplicity_weight: 0, generalization_weight: 0 })).toContain("generalization_weight=0");
    expect(evaluationQuery({ evaluation_family: "composite", fitness_weight: 0 })).toContain("fitness_weight=0");
    expect(evaluationQuery({ fitness_weight: Number.NaN })).toContain("fitness_weight=NaN");
    expect(() => evaluationQuery({ fitness_weight: "0.25" as unknown as number })).toThrow(/number/);
    expect(() => evaluationQuery({ evaluation_activity_attribute: " " })).toThrow(/empty/);
    expect(() => evaluationQuery({ evaluation_case_id_attribute: " " })).toThrow(/empty/);
    expect(() => evaluationQuery({ evaluation_max_rows_to_materialize: -1 })).toThrow(/non-negative integer/);
    expect(evaluationQuery({ evaluation_max_rows_to_materialize: 0 })).toContain("evaluation_max_rows_to_materialize=0");
    expect(() => evaluationQuery({ evaluation_token_replay_variant: "reverse" as "forward" })).toThrow(/invalid/);
    expect(() => evaluationQuery({ evaluation_alignment_max_states: 0 })).toThrow(/positive integer/);
    expect(() => evaluationQuery({ evaluation_alignment_exponent: 2 })).toThrow(/discounted/);
    expect(() => evaluationQuery({ evaluation_alignment_variant: "discounted_a_star", evaluation_alignment_exponent: 1 })).toThrow(/greater than 1/);
    expect(() => evaluationQuery({ evaluation_alignment_max_alignments: 2 })).toThrow(/generator/);
    expect(() => evaluationQuery({ evaluation_alignment_max_total_states: 2 })).toThrow(/recompos/);
    expect(() => evaluationQuery({ evaluation_family: "precision", evaluation_alignment_variant: "recompos_maximal" })).toThrow(/replay fitness/);
    expect(() => evaluationQuery({ evaluation_alignment_variant: "recompos_maximal", evaluation_alignment_cost_profile: "legacy" })).toThrow(/standard/);
    expect(() => evaluationQuery({ evaluation_token_replay_variant: "backwards", fitness_consider_unknown_activities: true })).toThrow(/forward/);
    expect(() => evaluationQuery({ precision_use_task_ids: true })).toThrow(/automaton/);
    expect(() => evaluationQuery({ precision_variant: "align_etconformance", precision_use_task_ids: true })).toThrow(/automaton/);
    const composite = { miner: "alpha", composite: {
      computed: true, error: null, fitness: 1, precision: 0.5,
      generalization: 0.75, simplicity: 0.25, metrics_average_weight: 0.625,
      fscore: 2 / 3, weights: { fitness: 0.25, precision: 0.25, simplicity: 0.25, generalization: 0.25 },
    }};
    expect(isModelEvaluation(composite)).toBe(true);
    expect(isModelEvaluation({ miner: "alpha", composite: {
      ...composite.composite, metrics_average_weight: undefined,
      metricsAverageWeight: 0.625,
    }})).toBe(true);
    expect(isModelEvaluation({ miner: "alpha", composite: {
      ...composite.composite, metricsAverageWeight: 0.5,
    }})).toBe(false);
    const nestedFitness = {
      computed: true, exhausted: false, error: null, variant: "token_based",
      fitness: 1, log_fitness: 1, average_trace_fitness: 1,
      percentage_of_fitting_traces: 100, perc_fit_traces: 100,
      fitting_traces: 2, trace_count: 2, total_cost: 0,
    };
    expect(isModelEvaluation({ miner: "alpha", composite: {
      ...composite.composite, fitness: nestedFitness, fitness_score: 1,
    }})).toBe(true);
    expect(isModelEvaluation({ miner: "alpha", composite: {
      ...composite.composite, fitness: nestedFitness,
    }})).toBe(true);
    expect(isModelEvaluation({ miner: "alpha", composite: {
      ...composite.composite, fitness: nestedFitness, fitness_score: 0.5,
    }})).toBe(false);
    expect(isModelEvaluation({ ...composite, simplicity: { computed: true } })).toBe(false);
    expect(isModelEvaluation({ miner: "alpha", replay_fitness: {}, composite: composite.composite })).toBe(false);
  });

  it("serializes strict stochastic-language controls", () => {
    expect(emdQuery()).toBe("emd_variant=pyemd");
    expect(emdQuery({ normalize_masses: false, strict_equal_mass: true })).toBe("emd_variant=pyemd&normalize_masses=false&strict_equal_mass=true");
    expect(emdQuery({ emd_variant: "pyemd", normalize_masses: true, use_fast_emd: false })).toBe("emd_variant=pyemd&normalize_masses=true&use_fast_emd=false");
    expect(() => emdQuery({ emd_variant: "bogus" as "pyemd" })).toThrow(/invalid/);
    expect(() => emdQuery({ normalize_masses: "yes" as unknown as boolean })).toThrow(/boolean/);
    expect(() => emdQuery({ use_fast_emd: "yes" as unknown as boolean })).toThrow(/boolean/);
  });
});

describe("DFG and edit-distance contracts", () => {
  it("serializes DFG options and cost maps deterministically", () => {
    const p = new URLSearchParams(dfgAlignmentQuery({ variant: "CLASSIC", activity_attribute: " phase ", timestamp_attribute: " occurred_at ", max_states: 10, projection: "metrics", sync_cost: { B: 2, A: 1 } }));
    expect(p.get("dfg_variant")).toBe("CLASSIC");
    expect(p.get("dfg_activity_attribute")).toBe("phase");
    expect(p.get("dfg_timestamp_attribute")).toBe("occurred_at");
    expect(p.get("dfg_sync_cost")).toBe("A=1,B=2");
    expect(p.get("projection")).toBe("metrics");
    expect(parseDfgCostMapInput(" ")).toBeUndefined();
    expect(parseDfgCostMapInput(" {} ")).toEqual({});
    const specialNames = parseDfgCostMapInput("__proto__=2,constructor=3,__proto__=4")!;
    expect(Object.keys(specialNames)).toEqual(["__proto__", "constructor"]);
    expect(new URLSearchParams(dfgAlignmentQuery({ sync_cost: specialNames })).get("dfg_sync_cost"))
      .toBe("__proto__=4,constructor=3");
    const emptyCosts = new URLSearchParams(dfgAlignmentQuery({ sync_cost: {}, model_move_cost: {}, log_move_cost: {}, internal_log_move_cost: {} }));
    for (const key of ["dfg_sync_cost", "dfg_model_move_cost", "dfg_log_move_cost", "dfg_internal_log_move_cost"])
      expect(emptyCosts.get(key)).toBe("{}");
    expect(new URLSearchParams(dfgAlignmentQuery({ max_states: 0, max_time_ms: -1 })).toString()).toBe("");
    const escaped = new URLSearchParams(dfgAlignmentQuery({ sync_cost: { "A,B": 1, "A=B": 2, "A:B": 3, "A\\B": 4 } }));
    expect(escaped.get("dfg_sync_cost")).toBe("A\\,B=1,A\\:B=3,A\\=B=2,A\\\\B=4");
    expect(parseDfgCostMapInput(escaped.get("dfg_sync_cost")!)).toEqual({ "A,B": 1, "A=B": 2, "A:B": 3, "A\\B": 4 });
    const whitespace = new URLSearchParams(dfgAlignmentQuery({ sync_cost: { " A": 5, "A ": 6, "A\tB": 7 } })).get("dfg_sync_cost")!;
    expect(whitespace).toBe("\\sA=5,A\\tB=7,A\\s=6");
    expect(parseDfgCostMapInput(whitespace)).toEqual({ " A": 5, "A ": 6, "A\tB": 7 });
    expect(() => parseDfgCostMapInput("A=1,broken")).toThrow(/activity=value/);
    expect(() => parseDfgCostMapInput("A\\q=1")).toThrow(/invalid escape/);
    expect(() => dfgAlignmentQuery({ activity_attribute: " " })).toThrow(/must not be empty/);
    expect(() => dfgAlignmentQuery({ timestamp_attribute: "\t" })).toThrow(/must not be empty/);
  });
  it("prunes absent edit options", () => {
    expect(editDistanceFormEntries({ variant: "EDIT_DISTANCE", anti: false, projection: "none" })).toEqual([["edit_variant", "EDIT_DISTANCE"], ["anti", "false"], ["projection", "none"]]);
    expect(editDistanceFormEntries({ activity_attribute: " phase ", timestamp_attribute: " occurred_at " })).toEqual([["edit_activity_attribute", "phase"], ["edit_timestamp_attribute", "occurred_at"]]);
    expect(() => editDistanceFormEntries({ activity_attribute: "" })).toThrow(/must not be empty/);
  });
  it("guards compatible alignment results and rejects wrong families", () => {
    const dfg = { family: "DFG", variant: "CLASSIC", unique_variants: 1, alignments: [{ computed: true, cost: 0, internal_cost: 0, fitness: 1, best_worst_cost: 0, visited_states: 1, closed: 1, closed_states: 1, moves: [{ log: "A", model: "A" }] }] };
    expect(isDfgAlignmentResult(dfg)).toBe(true);
    expect(isDfgAlignmentResult({ ...dfg, family: "EDIT_DISTANCE" })).toBe(false);
    const unavailable = { ...dfg, alignments: [{ computed: false }] };
    expect(isDfgAlignmentResult(unavailable)).toBe(true);
    expect(isDfgAlignmentResult({ ...unavailable, projected_log: {} })).toBe(false);
    expect(isDfgAlignmentResult({ ...unavailable, projected_dfg: {} })).toBe(false);
    for (const key of ["cost", "fitness", "moves", "closed", "best_worst_cost"]) {
      expect(isDfgAlignmentResult({ ...unavailable, alignments: [{ computed: false, [key]: key === "moves" ? [] : 0 }] })).toBe(false);
    }
    for (const computed of [undefined, null, "false", 0])
      expect(isDfgAlignmentResult({ ...dfg, alignments: [{ ...dfg.alignments[0], computed }] })).toBe(false);
    for (const [key, invalid] of [["cost", -1], ["internal_cost", Infinity], ["fitness", NaN],
      ["visited_states", 0.5], ["closed_states", -1], ["closed", undefined], ["best_worst_cost", -1]])
      expect(isDfgAlignmentResult({ ...dfg, alignments: [{ ...dfg.alignments[0], [key as string]: invalid }] })).toBe(false);
    expect(isDfgAlignmentResult({ ...dfg, unique_variants: -1 })).toBe(false);
    expect(isDfgAlignmentResult({ ...dfg, unique_variants: 2 })).toBe(false);
    const edit = { family: "EDIT_DISTANCE", variant: "EDIT_DISTANCE", anti: false, source_count: 1, alignments: [{ source_variant: ["A"], target_variant: ["A"], target_index: 0, cost: 0, fitness: 1, best_worst_cost: 0, bwc: 0, denominator: 0, moves: [{ type: "sync", log: "A", model: "A" }] }] };
    expect(isEditDistanceResult(edit)).toBe(true);
  });
});

describe("process-tree alignment contract", () => {
  it("omits native defaults and prunes variant-specific controls", () => {
    expect(processTreeAlignmentQuery({})).toBe("");
    const params = new URLSearchParams(processTreeAlignmentQuery({
      variant: "APPROXIMATED_ORIGINAL", max_states: 0, max_time_ms: 0,
      max_trace_length: 0, max_process_tree_height: 4, batch_size: 2,
    }));
    expect(params.get("pt_alignment_variant")).toBe("APPROXIMATED_ORIGINAL");
    expect(params.get("pt_alignment_max_process_tree_height")).toBe("4");
    expect(params.get("pt_alignment_max_trace_length")).toBe("0");
    expect(params.has("pt_alignment_batch_size")).toBe(false);
    expect(new URLSearchParams(processTreeAlignmentQuery({ activity_attribute: " phase " })).get("pt_alignment_activity_attribute")).toBe("phase");
    expect(() => processTreeAlignmentQuery({ activity_attribute: "  " })).toThrow(/must not be empty/);
  });
  it("rejects invalid bounds", () => {
    expect(() => processTreeAlignmentQuery({ max_states: -1 })).toThrow(/non-negative/);
    expect(() => processTreeAlignmentQuery({ batch_size: 0 })).toThrow(/positive/);
    expect(() => processTreeAlignmentQuery({ max_time_ms: Number.NaN })).toThrow(/finite/);
  });
  it("guards the process-tree response shape", () => {
    const result = {
      family: "PROCESS_TREE", variant: "MILP", computed: true, completed: true,
      timed_out: false, exhausted: false, total_cost: 0, fitness: 1,
      diagnostics: { visited_states: 1, queued_states: 0, traversed_arcs: 1, lp_solved: 1, traces_aligned: 1, message: "" },
      traces: [{ trace: ["A"], cost: 0, fitness: 1, completed: true, timed_out: false, moves: [{ type: "sync", log: "A", model: "A", activity: "A" }] }],
    };
    expect(isProcessTreeAlignmentResult(result)).toBe(true);
    expect(isProcessTreeAlignmentResult({ ...result, family: "DFG" })).toBe(false);
    expect(isProcessTreeAlignmentResult({ ...result, diagnostics: { ...result.diagnostics, lp_solved: -1 } })).toBe(false);
  });
});

describe("process-tree playout contract", () => {
  it("serializes all native variants and controls", () => {
    const query = new URLSearchParams(processTreePlayoutQuery({
      variant: "TOPBOTTOM", traces: 12, max_steps: 99, seed: 7,
      min_length: 2, max_length: 8, max_loop_occurrences: 4, max_trace_cap: 50,
    }));
    expect(query.get("variant")).toBe("TOPBOTTOM");
    expect(query.get("max_trace_cap")).toBe("50");
    expect(query.get("max_steps")).toBe("99");
  });
  it("rejects invalid bounds and inverted lengths", () => {
    expect(() => processTreePlayoutQuery({ traces: 0 })).toThrow(/positive/);
    expect(() => processTreePlayoutQuery({ min_length: 4, max_length: 2 })).toThrow(/must not exceed/);
    expect(() => processTreePlayoutQuery({ max_loop_occurrences: -1 })).toThrow(/non-negative/);
  });
});

describe("DFG playout contract", () => {
  it("serializes variant and safety controls", () => {
    const params = new URLSearchParams(dfgPlayoutQuery({
      variant: "performance", traces: 12, max_variants: 8,
      min_weighted_probability: 0.25, max_events_per_trace: 99,
      interrupt_when_dfg_complete: true, return_variants: true,
      activity_key: "event:name", timestamp_key: "event:when",
      case_id_key: "case:external_id",
      artificial_start_activity: "BEGIN", artificial_end_activity: "FINISH",
    }));
    expect(params.get("dfg_playout_variant")).toBe("performance");
    expect(params.get("dfg_playout_max_events_per_trace")).toBe("99");
    expect(params.get("dfg_playout_interrupt_when_dfg_complete")).toBe("true");
    expect(params.get("dfg_playout_activity_key")).toBe("event:name");
    expect(params.get("dfg_playout_timestamp_key")).toBe("event:when");
    expect(params.get("dfg_playout_case_id_key")).toBe("case:external_id");
    expect(params.get("dfg_playout_artificial_start_activity")).toBe("BEGIN");
    expect(params.get("dfg_playout_artificial_end_activity")).toBe("FINISH");
  });
  it("rejects invalid bounds", () => {
    expect(() => dfgPlayoutQuery({ traces: 0 })).toThrow(/positive/);
    expect(() => dfgPlayoutQuery({ min_weighted_probability: 2 })).toThrow(/between/);
    expect(() => dfgPlayoutQuery({ case_arrival_rate: -1 })).toThrow(/non-negative/);
    expect(() => dfgPlayoutQuery({ activity_key: " " })).toThrow(/must not be empty/);
    expect(() => dfgPlayoutQuery({ artificial_end_activity: "" })).toThrow(/must not be empty/);
  });
});

describe("basic Petri playout contract", () => {
  it("serializes timing, markings, and final acceptance controls", () => {
    const query = new URLSearchParams(basicPlayoutQuery({
      traces: 12, max_steps: 99, seed: 7, start: 1767225600,
      case_interval: 2.5, event_interval: 0.25,
      initial_marking: [0, 1, 0], final_marking: [0, 0, 1],
      add_only_if_fm_is_reached: true, fm_leq_accepted: true,
      return_visited_elements: true,
    }));
    expect(query.get("traces")).toBe("12");
    expect(query.get("max_steps")).toBe("99");
    expect(query.get("seed")).toBe("7");
    expect(query.get("initial_marking")).toBe("0,1,0");
    expect(query.get("final_marking")).toBe("0,0,1");
    expect(query.get("add_only_if_fm_is_reached")).toBe("true");
    expect(query.get("fm_leq_accepted")).toBe("true");
    expect(query.get("return_visited_elements")).toBe("true");
  });
  it("rejects invalid final-acceptance controls", () => {
    expect(() => basicPlayoutQuery({ traces: 0 })).toThrow(/positive/);
    expect(() => basicPlayoutQuery({ event_interval: -1 })).toThrow(/non-negative/);
    expect(() => basicPlayoutQuery({ fm_leq_accepted: "yes" as unknown as boolean })).toThrow(/boolean/);
    expect(() => basicPlayoutQuery({ return_visited_elements: "yes" as unknown as boolean })).toThrow(/boolean/);
    expect(() => basicPlayoutQuery({ initial_marking: [] })).toThrow(/non-empty/);
  });
});

describe("stochastic Petri playout contract", () => {
  it("serializes weighted controls and timing", () => {
    const query = new URLSearchParams(stochasticPlayoutQuery({
      traces: 12, max_steps: 99, seed: 7, transition_weights: [1, 0.5, 0],
      fit_from_log: true,
      stop_at_final: false, start: 1767225600, case_interval: 2.5,
      event_interval: 0.25, initial_marking: [0, 1, 0],
      final_marking: [0, 0, 1],
    }));
    expect(query.get("stochastic_traces")).toBe("12");
    expect(query.get("stochastic_transition_weights")).toBe("1,0.5,0");
    expect(query.get("stochastic_fit_from_log")).toBe("true");
    expect(query.get("stochastic_stop_at_final")).toBe("false");
    expect(query.get("stochastic_initial_marking")).toBe("0,1,0");
    expect(query.get("stochastic_final_marking")).toBe("0,0,1");
  });
  it("rejects invalid weights and bounds", () => {
    expect(() => stochasticPlayoutQuery({ traces: 0 })).toThrow(/positive/);
    expect(() => stochasticPlayoutQuery({ transition_weights: [] })).toThrow(/non-empty/);
    expect(() => stochasticPlayoutQuery({ transition_weights: [1, -1] })).toThrow(/non-negative/);
    expect(() => stochasticPlayoutQuery({ fit_from_log: "yes" as unknown as boolean })).toThrow(/boolean/);
    expect(() => stochasticPlayoutQuery({ event_interval: -1 })).toThrow(/non-negative/);
    expect(() => stochasticPlayoutQuery({ initial_marking: [] })).toThrow(/non-empty/);
    expect(() => stochasticPlayoutQuery({ final_marking: [0, 0xffffffff + 1] })).toThrow(/uint32/);
  });
});
import {
  alignmentMoveLabel,
  cleanAlignmentOptions,
  isInvalidAlignmentOptions,
} from "../src/components/Conformance";

function exp(over: Partial<MineraExport> = {}): MineraExport {
  return {
    dataset: "t",
    trace_count: 0,
    event_count: 0,
    activities: [],
    edges: [],
    variants: [],
    ...over,
  };
}

const trace: Trace = { case_id: "1", events: [] };

describe("initialTab", () => {
  it("opens on the event log when traces are present", () => {
    expect(initialTab(exp({ traces: [trace] }))).toBe("log");
  });

  it("falls back to the graph for trace-less (older) exports", () => {
    expect(initialTab(exp())).toBe("dfg");
    expect(initialTab(exp({ traces: [] }))).toBe("dfg");
  });
});

describe("alignmentQuery", () => {
  it("serializes every alignment control for the deferred server request", () => {
    const query = alignmentQuery({
      variant: "discounted_a_star",
      max_states: 42,
      max_align_time: 1.5,
      max_align_time_trace: 0.2,
      max_alignments: 7,
      exponent: 1.1,
      synchronous_dijkstra: true,
      cost_profile: "standard",
      trace_cost: 10000,
      model_cost: 10000,
      silent_model_cost: 1,
      sync_cost: 0,
      activity_attribute: "phase",
    });
    const params = new URLSearchParams(query);
    expect(params.get("process_tree_variant")).toBeNull();
    expect(params.get("alignment_variant")).toBe("discounted_a_star");
    expect(params.get("variant")).toBeNull();
    expect(params.get("max_states")).toBe("42");
    expect(params.get("max_align_time_trace")).toBe("0.2");
    expect(params.get("synchronous_dijkstra")).toBe("true");
    expect(params.get("cost_profile")).toBe("standard");
    expect(params.get("silent_model_cost")).toBe("1");
    expect(params.get("alignment_activity_attribute")).toBe("phase");
  });

  it("omits unset controls so the legacy request remains compatible", () => {
    expect(alignmentQuery({})).toBe("");
    expect(new URLSearchParams(alignmentQuery({
      activity_attribute: "concept:name",
    })).get("alignment_activity_attribute")).toBe("concept:name");
    expect(new URLSearchParams(alignmentQuery({
      process_tree_variant: "transition_bordered",
    })).get("process_tree_variant")).toBe("transition_bordered");
  });

  it("drops controls that do not apply after switching variants", () => {
    const generator = cleanAlignmentOptions({
      variant: "generator_dijkstra_less_memory",
      cost_profile: "legacy",
      max_alignments: 3,
      exponent: 2,
      synchronous_dijkstra: true,
    });
    expect(generator.max_alignments).toBe(3);
    expect(generator.exponent).toBeUndefined();
    expect(generator.synchronous_dijkstra).toBeUndefined();
    const discounted = cleanAlignmentOptions({
      variant: "discounted_a_star",
      cost_profile: "standard",
      max_alignments: 3,
      exponent: 1.5,
      synchronous_dijkstra: true,
    });
    expect(discounted.max_alignments).toBeUndefined();
    expect(discounted.exponent).toBe(1.5);
    expect(discounted.synchronous_dijkstra).toBe(true);
  });

  it("ignores stale invalid variant-specific values after switching away", () => {
    const generatorDraft = {
      variant: "generator_dijkstra_less_memory" as const,
      max_alignments: 0,
    };
    expect(isInvalidAlignmentOptions(generatorDraft)).toBe(true);
    expect(
      isInvalidAlignmentOptions({ ...generatorDraft, variant: "state_equation_a_star" }),
    ).toBe(false);

    const discountedDraft = {
      variant: "discounted_a_star" as const,
      exponent: 1,
    };
    expect(isInvalidAlignmentOptions(discountedDraft)).toBe(true);
    expect(
      isInvalidAlignmentOptions({ ...discountedDraft, variant: "state_equation_a_star" }),
    ).toBe(false);
  });

  it("omits the synchronous default but preserves an explicit false override", () => {
    const defaults = cleanAlignmentOptions({
      variant: "discounted_a_star",
      cost_profile: "legacy",
    });
    expect(defaults.synchronous_dijkstra).toBeUndefined();
    expect(new URLSearchParams(alignmentQuery(defaults)).has("synchronous_dijkstra")).toBe(false);

    const disabled = cleanAlignmentOptions({
      variant: "discounted_a_star",
      cost_profile: "legacy",
      synchronous_dijkstra: false,
    });
    expect(disabled.synchronous_dijkstra).toBe(false);
    expect(new URLSearchParams(alignmentQuery(disabled)).get("synchronous_dijkstra")).toBe("false");
  });

  it("labels silent tau moves without indexing the activity catalog", () => {
    const activities = [{ name: "A", count: 1, start_count: 1, end_count: 1 }];
    expect(alignmentMoveLabel({ type: "sync", activity: 0 }, activities)).toBe("A");
    expect(alignmentMoveLabel({ type: "sync", activity: null, activity_name: "phase-A", silent: false }, activities)).toBe("phase-A");
    expect(alignmentMoveLabel({ type: "model", activity: null, silent: true }, activities)).toBe("τ");
    expect(alignmentMoveLabel({ type: "model", activity: null }, activities)).toBe("τ");
  });

  it("shows a blank event label as a visible move", () => {
    const activities = [{ name: "A", count: 1, start_count: 1, end_count: 1 }];
    expect(alignmentMoveLabel({ type: "log", activity: null, activity_name: "" }, activities)).toBe('""');
    expect(alignmentMoveLabel({ type: "sync", activity: null, activity_name: "", silent: false }, activities)).toBe('""');
  });
});

describe("hasActiveFilters", () => {
  it("is false for an empty filter set", () => {
    expect(hasActiveFilters({})).toBe(false);
    expect(hasActiveFilters({ keepActivities: [], minLength: 0 })).toBe(false);
    // A mode without bounds constrains nothing.
    expect(hasActiveFilters({ timeMode: "events" })).toBe(false);
    // A rework minimum without an activity, or a half-set between pair,
    // constrains nothing either.
    expect(hasActiveFilters({ reworkMin: 3 })).toBe(false);
    expect(hasActiveFilters({ betweenStart: "a" })).toBe(false);
    expect(hasActiveFilters({ betweenEnd: "b" })).toBe(false);
  });

  it("is true when any constraint is set", () => {
    const cases: FilterOptions[] = [
      { topVariants: 5 },
      { minVariantFrequency: 2 },
      { removeActivities: ["x"] },
      { keepActivities: ["a"] },
      { startActivities: ["a"] },
      { endActivities: ["z"] },
      { minLength: 1 },
      { maxLength: 9 },
      { maxCases: 0 },
      { numericAttributeKey: "amount", numericAttributeMin: 10 },
      { removeResources: ["Alice"] },
      { keepResources: ["Bob"] },
      { timeFrom: "2024-01-01T00:00" },
      { timeTo: "2024-01-31T23:59" },
      { caseDurationMin: 10 },
      { reworkActivity: "a" },
      { betweenStart: "a", betweenEnd: "b" },
      { attributeKey: "channel" },
      { caseAttributeKey: "region" },
      { variantCoverage: 0.8 },
      { keepDirectlyFollows: ["a -> b"] },
      { removeDirectlyFollows: ["a -> b"] },
      { keepEventuallyFollows: ["a -> b"] },
      { removeEventuallyFollows: ["a -> b"] },
      { tracePatterns: ["..., a, b, ..."] },
      { prefixActivity: "a" },
      { suffixActivity: "b" },
      { removeLifecycles: ["start"] },
      { keepLifecycles: ["complete"] },
    ];
    for (const filters of cases) expect(hasActiveFilters(filters)).toBe(true);
  });
});

describe("logLifecycles", () => {
  it("collects distinct transitions in first-seen order", () => {
    const data = exp({
      traces: [
        {
          case_id: "1",
          events: [
            { activity: 0, timestamp: "", lifecycle: "start" },
            { activity: 0, timestamp: "", lifecycle: "complete" },
            { activity: 1, timestamp: "" },
            { activity: 1, timestamp: "", lifecycle: "start" },
          ],
        },
      ],
    });
    expect(logLifecycles(data)).toEqual(["start", "complete"]);
  });

  it("is empty for atomic and trace-less logs", () => {
    expect(logLifecycles(exp())).toEqual([]);
    expect(
      logLifecycles(
        exp({
          traces: [{ case_id: "1", events: [{ activity: 0, timestamp: "" }] }],
        }),
      ),
    ).toEqual([]);
  });
});

describe("maxEdgeCount", () => {
  it("floors at 1 so an edge-less log never divides by zero", () => {
    expect(maxEdgeCount(exp())).toBe(1);
  });

  it("returns the largest edge frequency", () => {
    const edges: EdgeStat[] = [
      { source: 0, target: 1, count: 3 },
      { source: 1, target: 2, count: 7 },
    ];
    expect(maxEdgeCount(exp({ edges }))).toBe(7);
  });
});

describe("file routing", () => {
  it("recognizes JSON exports case-insensitively", () => {
    expect(isJsonExport("export.json")).toBe(true);
    expect(isJsonExport("EXPORT.JSON")).toBe(true);
    expect(isJsonExport("log.csv")).toBe(false);
    expect(isJsonExport("log.tsv")).toBe(false);
    // pm4py's OCEL JSON extension is classified like any JSON upload.
    expect(isJsonExport("orders.jsonocel")).toBe(true);
    expect(isJsonExport("orders.xmlocel")).toBe(false);
  });

  it("uses a tab delimiter only for .tsv uploads", () => {
    expect(delimiterForFile("log.tsv")).toBe("\t");
    expect(delimiterForFile("LOG.TSV")).toBe("\t");
    expect(delimiterForFile("log.csv")).toBeUndefined();
    expect(delimiterForFile("log")).toBeUndefined();
  });

  it("detects a CSV delimiter from the header line and keeps the comma as the backend default", () => {
    expect(delimiterForHeader("a.csv", "case_id,activity,timestamp")).toBeUndefined();
    expect(delimiterForHeader("a.csv", "case_id;activity;timestamp")).toBe(";");
    expect(delimiterForHeader("a.csv", "case_id\tactivity\ttimestamp")).toBe("\t");
    expect(delimiterForHeader("a.csv", "case_id|activity|timestamp")).toBe("|");
    expect(delimiterForHeader("a.csv", '"case;id",activity,timestamp')).toBeUndefined();
    expect(delimiterForHeader("a.csv", "case_id;activity,timestamp")).toBeUndefined();
    expect(delimiterForHeader("a.tsv", "single")).toBe("\t");
    expect(delimiterForHeader("a.csv", "single")).toBeUndefined();
    expect(csvHeaderLine('\ufeff"a\nb",c\r\n1,2')).toBe('"a\nb",c');
    expect(csvHeaderNames('"x ""y""";z', ";")).toEqual(['x "y"', "z"]);
    expect(isDelimitedTextName("LOG.TSV")).toBe(true);
    expect(isDelimitedTextName("log.xes")).toBe(false);
  });

  it("keeps the name's delimiter unless the header is one column or the data rows confirm another (review AA1-1)", () => {
    // A TSV header with a tab keeps the tab, also when its names hold more commas than tabs.
    const tsv = "case_id\tactivity\ttimestamp\tnote, a, b, c, d";
    expect(delimiterForHeader("commahdr.tsv", tsv)).toBe("\t");
    expect(delimiterForHeader("commahdr.tsv", tsv, ["1\tA\t2024-01-01 10:00:00\tx", "1\tB\t2024-01-02 10:00:00\ty"])).toBe("\t");
    expect(delimiterForHeader("x.tsv", "case\tactivity, type")).toBe("\t");
    // A CSV header with semicolons in a name stays comma; data rows decide when both split the header.
    const csv = "case_id,activity,timestamp,codes;a;b;c";
    expect(delimiterForHeader("a.csv", csv)).toBeUndefined();
    expect(delimiterForHeader("a.csv", csv, ["1,A,2024-01-01,x", "2,B,2024-01-02,y"])).toBeUndefined();
    const semicolon = "case;activity;cost, EUR;note, x";
    expect(delimiterForHeader("a.csv", semicolon)).toBeUndefined();
    expect(delimiterForHeader("a.csv", semicolon, ["1;A;3,5;x", "2;B;4,25;y"])).toBe(";");
    // Rows that fit both: the delimiter giving more header fields wins, a tie keeps the default.
    expect(delimiterForHeader("a.csv", "a;b,c", ["1;2,3"])).toBeUndefined();
    expect(delimiterForHeader("semicomma.csv", "case;activity;timestamp;cost, EUR", ["1;A;2024-01-01 10:00:00;3,5"])).toBe(";");
    expect(delimiterForHeader("a.csv", csv, ["1,A,2024,x;y;z;w"])).toBeUndefined();
    // A TSV header with a tab keeps it whatever the rows hold.
    expect(delimiterForHeader("x.tsv", "a\tb, c, d", ["1, 2, 3\t4"])).toBe("\t");
    // A ".tsv" that is really comma separated (no tab in the header) reads as comma.
    expect(delimiterForHeader("a.tsv", "case_id,activity,timestamp")).toBeUndefined();
    expect(delimiterForHeader("a.tsv", "case_id;activity;timestamp")).toBe(";");
  });

  it("samples the data rows after a CSV header (review AA1-1)", () => {
    expect(csvDataRows('\ufeffa;b\r\n1;"x\ny"\r\n\r\n2;z\n', false)).toEqual(['1;"x\ny"', "2;z"]);
    expect(csvDataRows("a;b\n1;2\n3;4", true)).toEqual(["1;2"]);
    expect(csvDataRows("a;b\n1;2\n3;4", false)).toEqual(["1;2", "3;4"]);
    expect(csvDataRows("a\n1\n2\n3\n4", false, 2)).toEqual(["1", "2"]);
    expect(csvDataRows("a;b", false)).toEqual([]);
  });

  it("splits CSV records as pandas' C parser does (review AB1-3, AB1-4)", () => {
    // Blank lines (also only spaces or tabs) do not use up the sample.
    const blanks = "case;act;ts, x\n" + "\n".repeat(30) + "  \n\t\n1;a;b\n2;c;d\n";
    expect(csvDataRows(blanks, false)).toEqual(["1;a;b", "2;c;d"]);
    expect(delimiterForHeader("a.csv", csvHeaderLine(blanks), csvDataRows(blanks, false))).toBe(";");
    expect(csvDataRows("a\n\n1\n\n2\n\n3", false, 2)).toEqual(["1", "2"]);
    // A quote inside an unquoted field is a literal character, not the start of a quoted field.
    const inches = 'case;activity;cost (EUR, net)\n1;A 12" screen;3,50\n2;B;4,00\n';
    expect(csvDataRows(inches, false)).toEqual(['1;A 12" screen;3,50', "2;B;4,00"]);
    expect(delimiterForHeader("a.csv", csvHeaderLine(inches), csvDataRows(inches, false))).toBe(";");
    expect(csvHeaderNames('a,b"c,d', ",")).toEqual(["a", 'b"c', "d"]);
    expect(csvHeaderNames('a, "b,c"', ",")).toEqual(["a", ' "b', 'c"']);
    expect(csvHeaderNames('"a"b,c', ",")).toEqual(["ab", "c"]);
    // Quotes opening a field still span delimiters and line breaks, after any candidate delimiter.
    expect(csvDataRows('a|b\n1|"x\ny|z"\n2|w', false)).toEqual(['1|"x\ny|z"', "2|w"]);
    expect(csvDataRows('a,b\n"1\n2",x\n3,"cut', true)).toEqual(['"1\n2",x']);
    // The header is the first line that is not blank, as pandas reads it.
    expect(csvHeaderLine("\n\r\n  \ncase;act;ts\n1;a;b")).toBe("case;act;ts");
    expect(csvDataRows("\n\ncase;act;ts\n1;a;b", false)).toEqual(["1;a;b"]);
    expect(csvHeaderLine('x 5" y,b\nc,d')).toBe('x 5" y,b');
    expect(csvHeaderLine("")).toBe("");
  });

  it("adds the header names to a column-not-found message only", () => {
    expect(columnNotFoundMessage("CSV column not found: case_id", "Case ID;Activity", ";")).toBe('CSV column not found: case_id (the header has "Case ID", "Activity"). Choose the columns in Source inspector.');
    expect(columnNotFoundMessage("XML is not well-formed", "a,b", undefined)).toBe("XML is not well-formed");
    expect(columnNotFoundMessage("CSV column not found: case_id", null, undefined)).toBe("Minera cannot read this kind of file. Export the log as CSV, Excel, JSON or XES and open that.");
    expect(columnNotFoundMessage("CSV column not found: Order", null, undefined)).toBe("CSV column not found: Order");
  });

  it("recognizes classic and standard object-centric JSON envelopes", () => {
    expect(isOcelJsonDocument({ "ocel:events": {}, "ocel:objects": {} })).toBe(true);
    expect(isOcelJsonDocument({ events: [], objects: [] })).toBe(true);
    expect(isOcelJsonDocument({ "ocel:events": {}, objects: [] })).toBe(false);
    expect(isOcelJsonDocument({ events: null, objects: [] })).toBe(false);
    expect(isOcelJsonDocument([])).toBe(false);
  });
});

describe("hasActiveMinerOptions", () => {
  it("is false for defaults", () => {
    expect(hasActiveMinerOptions({})).toBe(false);
    expect(hasActiveMinerOptions({ noiseThreshold: 0 })).toBe(false);
    expect(hasActiveMinerOptions({ inductiveVariant: "log" })).toBe(false);
    expect(hasActiveMinerOptions({
      inductiveDisableStrictSequenceCut: false,
      inductiveDisableFallthroughs: false,
      inductiveMultiprocessing: false,
      inductiveSortEventsByTimestamp: false,
      inductiveActivityKey: "concept:name",
      inductiveTimestampKey: "time:timestamp",
      inductiveCaseIdKey: "case:concept:name",
    })).toBe(false);
    expect(hasActiveMinerOptions({ inductiveVariant: "imf" })).toBe(true);
    expect(hasActiveMinerOptions({ alphaVariant: "classic" })).toBe(false);
    expect(hasActiveMinerOptions({
      alphaActivityAttribute: "concept:name",
      alphaRemoveUnconnected: false,
    })).toBe(false);
    expect(hasActiveMinerOptions({
      heuristicVariant: "classic",
      heuristicDecoration: "frequency",
      heuristicPerformanceAggregation: "mean",
      heuristicDfgPreCleaningNoiseThreshold: 0.05,
      heuristicLoopLengthTwoThreshold: 0.5,
      heuristicActivityAttribute: "concept:name",
      heuristicTimestampAttribute: "time:timestamp",
      heuristicStartTimestampAttribute: "",
      heuristicLifecycleInstanceAttribute: "concept:instance",
    })).toBe(false);
    expect(hasActiveMinerOptions({ dfgStatisticalVariants: [], dfgCausalVariants: [] })).toBe(false);
    expect(hasActiveMinerOptions({ dfgStatisticalVariants: ["unknown"], dfgCausalVariants: ["unknown"] })).toBe(false);
    expect(hasActiveMinerOptions({ correlationVariants: [] })).toBe(false);
    expect(hasActiveMinerOptions({ correlationVariants: ["unknown"] })).toBe(false);
    expect(hasActiveMinerOptions({ transitionView: "sequence", transitionDirection: "forward", transitionWindow: 2 })).toBe(false);
    expect(hasActiveMinerOptions({ powlVariant: "maximal", powlFilteringType: "decreasing_factor", powlFilteringThreshold: 0, powlOrderFrequencyRatio: 1, powlBruteForceActivityLimit: 0 })).toBe(false);
    expect(hasActiveMinerOptions({ tokenReplayVariant: "forward", tokenReplayStopImmediatelyUnfit: false })).toBe(false);
    expect(hasActiveMinerOptions({ logSkeletonNoiseThreshold: 0, logSkeletonConstraints: ["equivalence", "always_after", "always_before", "never_together", "directly_follows", "activ_freq"] })).toBe(false);
    expect(hasActiveMinerOptions({ logSkeletonConstraints: [] })).toBe(true);
    expect(hasActiveMinerOptions({ declareAllowedTemplates: DECLARE_TEMPLATES.slice() })).toBe(false);
    expect(hasActiveMinerOptions({ declareAllowedTemplates: [] })).toBe(true);
    expect(hasActiveMinerOptions({ declareAutoSelectionMultiplier: 0.8 })).toBe(false);
    expect(hasActiveMinerOptions({
      footprintsDiscoveryVariants: ["entire_event_log", "dfg", "process_tree", "powl"],
      footprintsModel: "process_tree",
      footprintsConformanceVariants: ["log_model"],
      footprintsEnableActAlwaysExecuted: true,
    })).toBe(false);
    expect(hasActiveMinerOptions({
      footprintsActivityAttribute: "concept:name",
      footprintsCaseIdAttribute: "case:concept:name",
      footprintsTimestampAttribute: "time:timestamp",
      footprintsIndexAttribute: "@@index",
      footprintsStartTimestampAttribute: "",
      footprintsSortRequired: true,
    })).toBe(false);
  });

  it("is true when any setting deviates", () => {
    expect(hasActiveMinerOptions({ noiseThreshold: 0.2 })).toBe(true);
    expect(hasActiveMinerOptions({ inductiveVariant: "dfg" })).toBe(true);
    expect(hasActiveMinerOptions({ inductiveDisableStrictSequenceCut: true })).toBe(true);
    expect(hasActiveMinerOptions({ inductiveDisableFallthroughs: true })).toBe(true);
    expect(hasActiveMinerOptions({ inductiveMultiprocessing: true })).toBe(true);
    expect(hasActiveMinerOptions({ inductiveSortEventsByTimestamp: true })).toBe(true);
    expect(hasActiveMinerOptions({ inductiveActivityKey: "phase" })).toBe(true);
    expect(hasActiveMinerOptions({ inductiveTimestampKey: "occurred_at" })).toBe(true);
    expect(hasActiveMinerOptions({ inductiveCaseIdKey: "case_ref" })).toBe(true);
    expect(hasActiveMinerOptions({ alphaVariant: "plus" })).toBe(true);
    expect(hasActiveMinerOptions({ alphaActivityAttribute: "phase" })).toBe(true);
    expect(hasActiveMinerOptions({ alphaRemoveUnconnected: true })).toBe(true);
    expect(hasActiveMinerOptions({ heuristicVariant: "plusplus" })).toBe(true);
    expect(hasActiveMinerOptions({ heuristicActivityAttribute: "phase" })).toBe(true);
    expect(hasActiveMinerOptions({ heuristicTimestampAttribute: "finished_at" })).toBe(true);
    // Zero is a meaningful heuristic threshold, not "off".
    expect(hasActiveMinerOptions({ dependencyThreshold: 0 })).toBe(true);
    expect(hasActiveMinerOptions({ andThreshold: 0 })).toBe(true);
    expect(hasActiveMinerOptions({ minEdgeFrequency: 3 })).toBe(true);
    expect(hasActiveMinerOptions({ heuristicMinActivityCount: 3 })).toBe(true);
    expect(hasActiveMinerOptions({ heuristicDecoration: "performance" })).toBe(true);
    expect(hasActiveMinerOptions({
      heuristicPerformanceAggregation: "all",
    })).toBe(true);
    expect(hasActiveMinerOptions({
      heuristicDfgPreCleaningNoiseThreshold: 0,
    })).toBe(true);
    expect(hasActiveMinerOptions({
      heuristicLoopLengthTwoThreshold: 0.75,
    })).toBe(true);
    expect(hasActiveMinerOptions({ heuristicKeepOncePerCase: true })).toBe(true);
    expect(hasActiveMinerOptions({
      heuristicMostCommonPaths: "A -> B",
    })).toBe(true);
    expect(hasActiveMinerOptions({
      heuristicStartTimestampAttribute: "started_at",
    })).toBe(true);
    expect(hasActiveMinerOptions({
      heuristicStartTimestampAttribute: "start_timestamp",
    })).toBe(true);
    expect(hasActiveMinerOptions({
      heuristicStartTimestampAttribute: "  ",
    })).toBe(false);
    expect(hasActiveMinerOptions({ heuristicBusinessHours: true })).toBe(true);
    expect(hasActiveMinerOptions({ heuristicBusinessHours: false })).toBe(false);
    expect(hasActiveMinerOptions({ heuristicBusinessHourSlots: "none" })).toBe(false);
    expect(hasActiveMinerOptions({
      heuristicLifecycleInstanceAttribute: "instance",
    })).toBe(true);
    expect(hasActiveMinerOptions({ transitionView: "set" })).toBe(true);
    expect(hasActiveMinerOptions({ transitionDirection: "backward" })).toBe(true);
    expect(hasActiveMinerOptions({ transitionWindow: 0 })).toBe(true);
    expect(hasActiveMinerOptions({ transitionIncludeData: true })).toBe(true);
    expect(hasActiveMinerOptions({ powlVariant: "tree" })).toBe(true);
    expect(hasActiveMinerOptions({ powlFilteringType: "dynamic" })).toBe(true);
    expect(hasActiveMinerOptions({ powlFilteringThreshold: 0.2 })).toBe(true);
    expect(hasActiveMinerOptions({ powlOrderFrequencyRatio: 0.8 })).toBe(true);
    expect(hasActiveMinerOptions({ powlBruteForceActivityLimit: 3 })).toBe(true);
    expect(hasActiveMinerOptions({ powlActivityKey: "phase" })).toBe(true);
    expect(hasActiveMinerOptions({ powlTimestampKey: "finished_at" })).toBe(true);
    expect(hasActiveMinerOptions({ powlCaseIdKey: "case_ref" })).toBe(true);
    expect(hasActiveMinerOptions({ tokenReplayVariant: "backwards" })).toBe(true);
    expect(hasActiveMinerOptions({ tokenReplayStopImmediatelyUnfit: true })).toBe(true);
    expect(hasActiveMinerOptions({ tokenReplayActivityAttribute: "phase" })).toBe(true);
    expect(hasActiveMinerOptions({ logSkeletonNoiseThreshold: 0.2 })).toBe(true);
    expect(hasActiveMinerOptions({ logSkeletonConstraints: ["equivalence"] })).toBe(true);
    expect(hasActiveMinerOptions({ declareConsideredActivities: ["A"] })).toBe(true);
    expect(hasActiveMinerOptions({ declareAllowedTemplates: ["response"] })).toBe(true);
    expect(hasActiveMinerOptions({ declareMinSupportRatio: 0 })).toBe(true);
    expect(hasActiveMinerOptions({ footprintsDiscoveryVariants: ["dfg"] })).toBe(true);
    expect(hasActiveMinerOptions({ footprintsConformanceVariants: ["trace_extensive"] })).toBe(true);
    expect(hasActiveMinerOptions({ footprintsStrict: true })).toBe(true);
    expect(hasActiveMinerOptions({ footprintsEnableActAlwaysExecuted: false })).toBe(true);
    expect(hasActiveMinerOptions({ footprintsActivityAttribute: "phase" })).toBe(true);
    expect(hasActiveMinerOptions({ footprintsCaseIdAttribute: "case_ref" })).toBe(true);
    expect(hasActiveMinerOptions({ footprintsTimestampAttribute: "finished_at" })).toBe(true);
    expect(hasActiveMinerOptions({ footprintsIndexAttribute: "row_number" })).toBe(true);
    expect(hasActiveMinerOptions({ footprintsStartTimestampAttribute: "started_at" })).toBe(true);
    expect(hasActiveMinerOptions({ footprintsSortRequired: false })).toBe(true);
    expect(hasActiveMinerOptions({ footprintsInitialMarking: "1,0" })).toBe(true);
    expect(hasActiveMinerOptions({ dfgStatisticalVariants: ["frequency_triples"] })).toBe(true);
    expect(hasActiveMinerOptions({ dfgCausalVariants: ["heuristic"] })).toBe(true);
    expect(hasActiveMinerOptions({ correlationVariants: ["trace_based"] })).toBe(true);
    expect(hasActiveMinerOptions({ correlationActivityAttribute: "phase" })).toBe(false);
    expect(hasActiveMinerOptions({ correlationTimestampAttribute: "finished_at" })).toBe(false);
    expect(hasActiveMinerOptions({ correlationStartTimestampAttribute: "started_at" })).toBe(false);
    expect(hasActiveMinerOptions({ correlationCaseIdAttribute: "case_ref" })).toBe(false);
    expect(hasActiveMinerOptions({ correlationVariants: ["classic"],
      correlationActivityAttribute: "phase" })).toBe(true);
    expect(hasActiveMinerOptions({ temporalActivityAttribute: "phase" })).toBe(true);
    expect(hasActiveMinerOptions({ temporalBusinessHours: true })).toBe(true);
    expect(hasActiveMinerOptions({ temporalStrictAttributes: true })).toBe(true);
    expect(hasActiveMinerOptions({ spectrumActivities: ["A", "B"] })).toBe(true);
    expect(hasActiveMinerOptions({ spectrumActivities: ["A"] })).toBe(false);
    expect(hasActiveMinerOptions({ spectrumVariant: "disconnected" })).toBe(false);
    expect(hasActiveMinerOptions({ batches: true })).toBe(true);
    expect(hasActiveMinerOptions({ transitionActivityKey: "phase" })).toBe(true);
    expect(hasActiveMinerOptions({ transitionCaseIdKey: "case_ref" })).toBe(true);
    expect(hasActiveMinerOptions({ batches: true, batchEventIdAttribute: "event_id" })).toBe(true);
    expect(hasActiveMinerOptions({ batchEventIdAttribute: "event_id" })).toBe(false);
  });
});

describe("mineFormEntries", () => {
  it("sends nothing for empty options", () => {
    expect(mineFormEntries({})).toEqual([]);
  });

  it("maps miner settings to the backend's form fields", () => {
    const entries = mineFormEntries({
      noiseThreshold: 0.2,
      inductiveVariant: "dfg",
      alphaVariant: "plus",
      heuristicVariant: "plusplus",
      heuristicActivityAttribute: "phase",
      heuristicTimestampAttribute: "finished_at",
      dependencyThreshold: 0.75,
      andThreshold: 0,
      minEdgeFrequency: 2,
      heuristicMinActivityCount: 3,
      heuristicDecoration: "performance",
      heuristicPerformanceAggregation: "all",
      heuristicDfgPreCleaningNoiseThreshold: 0.1,
      heuristicLoopLengthTwoThreshold: 0.6,
      heuristicKeepOncePerCase: true,
      heuristicMostCommonPaths: "A -> B, C -> D",
      heuristicStartTimestampAttribute: "started_at",
      heuristicLifecycleInstanceAttribute: "instance",
    });
    expect(entries).toEqual([
      ["noise_threshold", "0.2"],
      ["inductive_variant", "dfg"],
      ["alpha_variant", "plus"],
      ["heuristic_variant", "plusplus"],
      ["heuristic_activity_attribute", "phase"],
      ["heuristic_timestamp_attribute", "finished_at"],
      ["dependency_threshold", "0.75"],
      ["and_threshold", "0"],
      ["min_edge_frequency", "2"],
      ["heuristic_min_activity_count", "3"],
      ["heuristic_decoration", "performance"],
      ["heuristic_performance_aggregation", "all"],
      ["heuristic_dfg_pre_cleaning_noise_threshold", "0.1"],
      ["heuristic_loop_length_two_threshold", "0.6"],
      ["heuristic_keep_once_per_case", "true"],
      ["heuristic_most_common_paths", "A -> B, C -> D"],
      ["heuristic_start_timestamp_attribute", "started_at"],
      ["heuristic_lifecycle_instance_attribute", "instance"],
    ]);
  });

  it("maps non-default inductive selectors and switches", () => {
    expect(mineFormEntries({
      inductiveDisableStrictSequenceCut: true,
      inductiveDisableFallthroughs: true,
      inductiveMultiprocessing: true,
      inductiveSortEventsByTimestamp: true,
      inductiveActivityKey: " phase ",
      inductiveTimestampKey: " occurred_at ",
      inductiveCaseIdKey: " case_ref ",
    })).toEqual([
      ["inductive_disable_strict_sequence_cut", "true"],
      ["inductive_disable_fallthroughs", "true"],
      ["inductive_multiprocessing", "true"],
      ["inductive_sort_events_by_timestamp", "true"],
      ["inductive_activity_key", "phase"],
      ["inductive_timestamp_key", "occurred_at"],
      ["inductive_case_id_key", "case_ref"],
    ]);
    expect(mineFormEntries({
      inductiveDisableStrictSequenceCut: false,
      inductiveDisableFallthroughs: false,
      inductiveMultiprocessing: false,
      inductiveSortEventsByTimestamp: false,
      inductiveActivityKey: "concept:name",
      inductiveTimestampKey: "time:timestamp",
      inductiveCaseIdKey: "case:concept:name",
    })).toEqual([]);
    expect(() => mineFormEntries({ inductiveActivityKey: "  " })).toThrow(
      "inductive_activity_key must not be empty",
    );
    expect(() => mineFormEntries({ inductiveTimestampKey: "" })).toThrow(
      "inductive_timestamp_key must not be empty",
    );
    expect(() => mineFormEntries({ inductiveCaseIdKey: "\t" })).toThrow(
      "inductive_case_id_key must not be empty",
    );
  });

  it("rejects blank heuristic selectors", () => {
    expect(() => mineFormEntries({ heuristicActivityAttribute: "   " })).toThrow(
      "heuristicActivityAttribute must not be empty",
    );
    expect(() => mineFormEntries({ heuristicTimestampAttribute: "" })).toThrow(
      "heuristicTimestampAttribute must not be empty",
    );
  });

  it("maps temporal analyses and gates dependent defaults", () => {
    expect(mineFormEntries({ spectrumVariant: "disconnected", spectrumSampleSize: 3 })).toEqual([]);
    expect(mineFormEntries({
      temporalActivityAttribute: " phase ", temporalCaseIdAttribute: " case_ref ",
      temporalSourceTimestampAttribute: " finished_at ",
      temporalTargetTimestampAttribute: " started_at ",
      temporalBusinessHours: true,
      temporalBusinessHourSlots: " 0-3600,7200-10800 ",
      temporalStrictAttributes: false,
      spectrumActivities: [" A ", "B"], spectrumVariant: "disconnected",
      spectrumSampleSize: 3, spectrumSortLog: false,
      spectrumActivityKey: "phase", spectrumTimestampKey: "occurred_at",
      spectrumCaseIdKey: "case_ref",
      batches: true, batchVariant: "polars", batchMergeDistanceSeconds: 12, batchMinSize: 4,
      batchActivityAttribute: "phase", batchResourceAttribute: "team",
      batchTimestampAttribute: "finished_at", batchCaseIdAttribute: "case_ref",
      batchStartTimestampAttribute: "started_at", minimumSelfDistanceVariant: "polars",
      minimumSelfDistanceActivityKey: "phase",
      minimumSelfDistanceCaseIdKey: "case_ref",
    })).toEqual([
      ["temporal_activity_attribute", "phase"],
      ["temporal_case_id_attribute", "case_ref"],
      ["temporal_source_timestamp_attribute", "finished_at"],
      ["temporal_target_timestamp_attribute", "started_at"],
      ["temporal_business_hours", "true"],
      ["temporal_business_hour_slots", "0-3600,7200-10800"],
      ["spectrum_activities", "A,B"], ["spectrum_variant", "disconnected"],
      ["spectrum_sample_size", "3"], ["spectrum_sort_log", "false"],
      ["spectrum_activity_key", "phase"], ["spectrum_timestamp_key", "occurred_at"],
      ["spectrum_case_id_key", "case_ref"],
      ["batches", "true"], ["batch_variant", "polars"], ["batch_merge_distance_seconds", "12"],
      ["batch_min_size", "4"], ["batch_activity_attribute", "phase"],
      ["batch_resource_attribute", "team"], ["batch_timestamp_attribute", "finished_at"],
      ["batch_case_id_attribute", "case_ref"], ["batch_start_timestamp_attribute", "started_at"],
      ["minimum_self_distance_variant", "polars"],
      ["minimum_self_distance_activity_key", "phase"],
      ["minimum_self_distance_case_id_key", "case_ref"],
    ]);
    expect(() => mineFormEntries({
      spectrumActivities: ["A"], spectrumSampleSize: 10000, spectrumSortLog: true,
      batches: true, batchMergeDistanceSeconds: 900, batchMinSize: 2,
    })).toThrow(/at least two/);
    expect(() => mineFormEntries({ spectrumActivities: [] })).toThrow(/at least two/);
    expect(() => mineFormEntries({ spectrumActivities: ["A", " "] }))
      .toThrow(/empty activities/);
    expect(() => mineFormEntries({ spectrumActivities: ["A", " ", "B"] }))
      .toThrow(/empty activities/);
    expect(hasActiveMinerOptions({ minimumSelfDistanceVariant: "pandas" })).toBe(true);
    expect(hasActiveMinerOptions({ minimumSelfDistanceActivityKey: "phase" })).toBe(true);
    expect(mineFormEntries({ temporalBusinessHourSlots: "none" })).toEqual([
      ["temporal_business_hour_slots", "none"],
    ]);
    expect(() => mineFormEntries({ temporalActivityAttribute: "  " }))
      .toThrow(/temporal_activity_attribute/);
    expect(() => mineFormEntries({ temporalBusinessHourSlots: "2-1" }))
      .toThrow(/temporalBusinessHourSlots/);
  });

  it("maps non-default transition-system settings", () => {
    expect(mineFormEntries({
      transitionView: "multiset",
      transitionDirection: "backward",
      transitionWindow: 0,
      transitionIncludeData: true,
    })).toEqual([
      ["transition_view", "multiset"],
      ["transition_direction", "backward"],
      ["transition_window", "0"],
      ["transition_include_data", "true"],
    ]);
    expect(mineFormEntries({ transitionView: "sequence", transitionDirection: "forward", transitionWindow: 2 })).toEqual([]);
  });

  it("maps transition selectors and validates their runtime values", () => {
    expect(mineFormEntries({
      transitionActivityKey: " phase ", transitionCaseIdKey: " case_ref ",
    })).toEqual([
      ["transition_activity_attribute", "phase"],
      ["transition_case_id_attribute", "case_ref"],
    ]);
    expect(mineFormEntries({
      transitionActivityKey: "concept:name",
      transitionCaseIdKey: "case:concept:name",
    })).toEqual([]);
    expect(() => mineFormEntries({ transitionActivityKey: " " }))
      .toThrow(/transition_activity_attribute/);
    expect(() => mineFormEntries({ transitionCaseIdKey: "\t" }))
      .toThrow(/transition_case_id_attribute/);
    expect(() => mineFormEntries({ transitionWindow: -1 }))
      .toThrow(/transitionWindow/);
    expect(() => mineFormEntries({ transitionView: "invalid" as never }))
      .toThrow(/transitionView/);
  });

  it("supports every spectrum adapter, including an explicit zero sample size", () => {
    expect(mineFormEntries({
      spectrumActivities: ["A", "B"], spectrumVariant: "lazyframe",
      spectrumSampleSize: 0,
    })).toEqual([
      ["spectrum_activities", "A,B"],
      ["spectrum_variant", "lazyframe"],
      ["spectrum_sample_size", "0"],
    ]);
    expect(mineFormEntries({
      spectrumActivities: ["A", "B"], spectrumVariant: "lazyframe_disconnected",
      spectrumSampleSize: 10000,
    })).toEqual([
      ["spectrum_activities", "A,B"],
      ["spectrum_variant", "lazyframe_disconnected"],
    ]);
    expect(() => mineFormEntries({
      spectrumActivities: ["A", "B"], spectrumSampleSize: -1,
    })).toThrow(/spectrumSampleSize/);
    expect(() => mineFormEntries({
      spectrumActivities: ["A", "B"], spectrumSampleSize: 1.5,
    })).toThrow(/spectrumSampleSize/);
    expect(() => mineFormEntries({
      spectrumActivities: ["A", "B"], spectrumVariant: "unknown" as never,
    })).toThrow(/spectrumVariant/);
  });

  it("maps and validates a table batch event-id selector", () => {
    expect(() => mineFormEntries({
      batches: true, batchVariant: "log", batchEventIdAttribute: " event_id ",
    })).toThrow(/batchEventIdAttribute/);
    expect(() => mineFormEntries({
      batches: true, batchEventIdAttribute: " event_id ",
    })).toThrow(/batchEventIdAttribute/);
    expect(mineFormEntries({
      batches: true, batchVariant: "pandas", batchEventIdAttribute: " event_id ",
    })).toEqual([
      ["batches", "true"],
      ["batch_variant", "pandas"],
      ["batch_event_id_attribute", "event_id"],
    ]);
    expect(mineFormEntries({ batchEventIdAttribute: "event_id" })).toEqual([]);
    expect(() => mineFormEntries({ batches: true, batchVariant: "log", batchEventIdAttribute: " " }))
      .toThrow(/batchEventIdAttribute/);
    expect(() => mineFormEntries({ batches: true, batchVariant: "pandas", batchEventIdAttribute: " " }))
      .toThrow(/batchEventIdAttribute/);
  });

  it("serializes strict temporal conformance only when explicitly enabled", () => {
    expect(mineFormEntries({ temporalStrictAttributes: false })).toEqual([]);
    expect(mineFormEntries({ temporalStrictAttributes: true })).toEqual([
      ["temporal_strict_attributes", "true"],
    ]);
  });

  it("maps non-default POWL settings and preserves meaningful zero values", () => {
    expect(mineFormEntries({
      powlVariant: "dynamic_clustering_plain",
      powlFilteringType: "dynamic",
      powlFilteringThreshold: 0.2,
      powlOrderFrequencyRatio: 0.8,
      powlBruteForceActivityLimit: 4,
      powlActivityKey: " phase ",
      powlTimestampKey: " finished_at ",
      powlCaseIdKey: " case_ref ",
    })).toEqual([
      ["powl_variant", "dynamic_clustering_plain"],
      ["powl_filtering_type", "dynamic"],
      ["powl_filtering_threshold", "0.2"],
      ["powl_order_frequency_ratio", "0.8"],
      ["powl_brute_force_activity_limit", "4"],
      ["powl_activity_key", "phase"],
      ["powl_timestamp_key", "finished_at"],
      ["powl_case_id_key", "case_ref"],
    ]);
    expect(mineFormEntries({
      powlVariant: "maximal",
      powlFilteringType: "decreasing_factor",
      powlFilteringThreshold: 0,
      powlOrderFrequencyRatio: 1,
      powlBruteForceActivityLimit: 0,
      powlActivityKey: "concept:name",
      powlTimestampKey: "time:timestamp",
      powlCaseIdKey: "case:concept:name",
    })).toEqual([]);
    expect(() => mineFormEntries({ powlFilteringThreshold: Number.NaN }))
      .toThrow(/powlFilteringThreshold/);
    expect(() => mineFormEntries({ powlFilteringThreshold: 1 }))
      .toThrow(/0 <= value < 1/);
    expect(() => mineFormEntries({ powlOrderFrequencyRatio: 0.5 }))
      .toThrow(/0.5 < value <= 1/);
    expect(() => mineFormEntries({ powlBruteForceActivityLimit: 1.5 }))
      .toThrow(/non-negative integer/);
    expect(() => mineFormEntries({ powlActivityKey: "  " }))
      .toThrow("powl_activity_key must not be empty");
    expect(() => mineFormEntries({ powlTimestampKey: "" }))
      .toThrow("powl_timestamp_key must not be empty");
    expect(() => mineFormEntries({ powlCaseIdKey: "\t" }))
      .toThrow("powl_case_id_key must not be empty");
  });

  it("maps non-default token-replay settings", () => {
    expect(hasActiveMinerOptions({
      tokenReplayConsiderRemainingInFitness: true,
      tokenReplayTryToReachFinalMarkingThroughHidden: true,
      tokenReplayConsiderActivitiesNotInModelInFitness: false,
      tokenReplayCleaningTokenFlood: false,
      tokenReplayExhaustiveInvisibleExploration: false,
      tokenReplayWalkThroughHiddenTransitions: true,
      tokenReplayIncludeTraceDiagnostics: false,
    })).toBe(false);
    for (const key of [
      "tokenReplayConsiderRemainingInFitness",
      "tokenReplayTryToReachFinalMarkingThroughHidden",
      "tokenReplayWalkThroughHiddenTransitions",
    ] as const) {
      expect(hasActiveMinerOptions({ [key]: false })).toBe(true);
    }
    expect(hasActiveMinerOptions({ tokenReplayCleaningTokenFlood: true })).toBe(true);
    expect(hasActiveMinerOptions({ tokenReplayExhaustiveInvisibleExploration: true })).toBe(true);
    expect(hasActiveMinerOptions({ tokenReplayIncludeTraceDiagnostics: true })).toBe(true);
    expect(hasActiveMinerOptions({ tokenReplayIncludeDurationDiagnostics: true })).toBe(true);
    expect(hasActiveMinerOptions({ tokenReplayIncludeDurationDiagnostics: false })).toBe(false);
    expect(hasActiveMinerOptions({ tokenReplayTimestampAttribute: " completed_at " })).toBe(true);
    expect(hasActiveMinerOptions({ tokenReplayTimestampAttribute: " time:timestamp " })).toBe(false);
    expect(hasActiveMinerOptions({ tokenReplayTimestampAttribute: " " })).toBe(false);
    expect(hasActiveMinerOptions({ tokenReplayConsiderActivitiesNotInModelInFitness: true })).toBe(true);
    expect(hasActiveMinerOptions({ tokenReplayMaxRowsToMaterialize: 0 })).toBe(true);
    expect(hasActiveMinerOptions({ tokenReplayCaseIdAttribute: "group" })).toBe(true);
    expect(hasActiveMinerOptions({ tokenReplayCaseIdAttribute: "case:concept:name" })).toBe(false);
    expect(mineFormEntries({
      tokenReplayVariant: "backwards",
      tokenReplayStopImmediatelyUnfit: true,
      tokenReplayActivityAttribute: "phase",
    })).toEqual([
      ["token_replay_variant", "backwards"],
      ["token_replay_stop_immediately_unfit", "true"],
      ["token_replay_activity_attribute", "phase"],
    ]);
    expect(mineFormEntries({
      tokenReplayVariant: "forward",
      tokenReplayStopImmediatelyUnfit: false,
    })).toEqual([]);
    expect(mineFormEntries({
      tokenReplayActivityAttribute: "concept:name",
    })).toEqual([
      ["token_replay_activity_attribute", "concept:name"],
    ]);
  });

  it("maps non-default log-skeleton settings and leaves defaults implicit", () => {
    expect(mineFormEntries({
      logSkeletonNoiseThreshold: 0.25,
      logSkeletonConstraints: ["equivalence", "activ_freq"],
    })).toEqual([
      ["log_skeleton_noise_threshold", "0.25"],
      ["log_skeleton_constraints", "equivalence,activ_freq"],
    ]);
    expect(mineFormEntries({
      logSkeletonNoiseThreshold: 0,
      logSkeletonConstraints: ["equivalence", "always_after", "always_before", "never_together", "directly_follows", "activ_freq"],
    })).toEqual([]);
    // An explicit empty selection is preserved for conformance; omission keeps
    // the native default constraint families.
    expect(mineFormEntries({ logSkeletonConstraints: [] })).toEqual([
      ["log_skeleton_constraints", ""],
    ]);
    // Invalid identifiers in a non-empty list retain legacy omission rather
    // than becoming an accidental explicit empty selection.
    expect(mineFormEntries({ logSkeletonConstraints: ["not-a-constraint"] })).toEqual([]);
    expect(mineFormEntries({
      logSkeletonActivityAttribute: " phase ",
      declareActivityAttribute: " occurred_at ",
    })).toEqual([
      ["log_skeleton_activity_attribute", "phase"],
      ["declare_activity_attribute", "occurred_at"],
    ]);
    expect(() => mineFormEntries({ logSkeletonActivityAttribute: " " }))
      .toThrow(/must not be empty/);
    expect(() => mineFormEntries({ declareActivityAttribute: "\t" }))
      .toThrow(/must not be empty/);
    expect(mineFormEntries({ logSkeletonNoiseThreshold: 1 })).toEqual([
      ["log_skeleton_noise_threshold", "1"],
    ]);
    expect(mineFormEntries({ logSkeletonNoiseThreshold: -0.1 })).toEqual([]);
    expect(mineFormEntries({ logSkeletonNoiseThreshold: 1.1 })).toEqual([]);
  });

  it("maps Declare settings in deterministic order and guards ratios/templates", () => {
    expect(mineFormEntries({
      declareConsideredActivities: ["B", "A"],
      declareAllowedTemplates: ["response", "existence", "not-a-template"],
      declareMinSupportRatio: 0.2,
      declareMinConfidenceRatio: 0.7,
      declareAutoSelectionMultiplier: 0.6,
    })).toEqual([
      ["declare_considered_activities", "B,A"],
      ["declare_allowed_templates", "response,existence"],
      ["declare_min_support_ratio", "0.2"],
      ["declare_min_confidence_ratio", "0.7"],
    ]);
    // Any finite ratio is sent (the reference takes out-of-range ratios).
    expect(mineFormEntries({
      declareAllowedTemplates: ["unknown"],
      declareMinSupportRatio: -0.1,
      declareMinConfidenceRatio: 1.1,
      declareAutoSelectionMultiplier: Number.NaN,
    })).toEqual([
      ["declare_min_support_ratio", "-0.1"],
      ["declare_min_confidence_ratio", "1.1"],
    ]);
    expect(mineFormEntries({
      declareMinSupportRatio: Number.POSITIVE_INFINITY,
      declareAutoSelectionMultiplier: Number.NaN,
    })).toEqual([]);
    expect(mineFormEntries({ declareAllowedTemplates: [] })).toEqual([
      ["declare_allowed_templates", ""],
    ]);
    expect(mineFormEntries({ declareAutoSelectionMultiplier: 0.8 })).toEqual([]);
    expect(mineFormEntries({
      declareMinSupportRatio: 0.2,
      declareAutoSelectionMultiplier: 0.6,
    })).toEqual([["declare_min_support_ratio", "0.2"]]);
    expect(mineFormEntries({
      declareMinConfidenceRatio: 0.7,
      declareAutoSelectionMultiplier: 0.6,
    })).toEqual([["declare_min_confidence_ratio", "0.7"]]);
  });

  it("maps aggregate footprints variants in canonical order and rejects invalid selectors", () => {
    expect(() => mineFormEntries({
      footprintsDiscoveryVariants: ["powl", "trace_by_trace", "bogus" as never],
      footprintsModel: "dfg",
      footprintsConformanceVariants: ["trace_extensive", "log_model", "unknown" as never],
      footprintsStrict: true,
      footprintsEnableActAlwaysExecuted: false,
    })).toThrow(/Unknown footprints discovery variant/);
    expect(mineFormEntries({
      footprintsDiscoveryVariants: ["entire_event_log", "dfg", "process_tree", "powl"],
      footprintsModel: "process_tree",
      footprintsConformanceVariants: ["log_model"],
      footprintsEnableActAlwaysExecuted: true,
    })).toEqual([]);
    expect(() => mineFormEntries({
      footprintsDiscoveryVariants: ["petri_reach_graph", "dfg"],
      footprintsModel: "dfg",
    })).toThrow(/incompatible/);
  });

  it("maps optional statistical and causal DFG analyses in canonical order", () => {
    expect(mineFormEntries({
      dfgStatisticalVariants: [
        "clean_time", "frequency", "unknown", "performance", "case_attributes",
      ],
      dfgCausalVariants: ["heuristic", "bogus", "alpha"],
      dfgWindow: 0,
      dfgKeepOncePerCase: true,
      dfgActivityAttribute: "event:name",
      dfgTimestampAttribute: "event:when",
      dfgPerformanceAggregation: "all",
      dfgStartTimestampAttribute: "time:start",
      dfgBusinessHours: true,
      dfgBusinessHourSlots: "25200-61200,111600-147600",
      dfgCaseAttributes: ["concept:name", "region"],
      dfgReturnNodeAttributes: true,
    })).toEqual([
      ["dfg_statistical_variants", "frequency,performance,case_attributes,clean_time"],
      ["dfg_causal_variants", "alpha,heuristic"],
      ["dfg_activity_attribute", "event:name"],
      ["dfg_window", "0"],
      ["dfg_keep_once_per_case", "true"],
      ["dfg_performance_aggregation", "all"],
      ["dfg_start_timestamp_attribute", "time:start"],
      ["dfg_business_hours", "true"],
      ["dfg_business_hour_slots", "25200-61200,111600-147600"],
      ["dfg_timestamp_attribute", "event:when"],
      ["dfg_case_attributes", "concept:name,region"],
      ["dfg_return_node_attributes", "true"],
    ]);
    expect(mineFormEntries({
      dfgStatisticalVariants: ["unknown"], dfgCausalVariants: ["unknown"],
      dfgWindow: 0, dfgBusinessHours: true,
    })).toEqual([]);
    expect(mineFormEntries({
      dfgCausalVariants: ["alpha"], dfgWindow: 0,
      dfgKeepOncePerCase: true, dfgPerformanceAggregation: "all",
    })).toEqual([
      ["dfg_causal_variants", "alpha"],
      ["dfg_window", "0"],
      ["dfg_keep_once_per_case", "true"],
    ]);
    expect(mineFormEntries({
      dfgStatisticalVariants: ["native"], dfgWindow: 1,
      dfgPerformanceAggregation: "mean", dfgStartTimestampAttribute: "start_timestamp",
      dfgCaseAttributes: ["concept:name"], dfgBusinessHourSlots: "0-604801",
    })).toEqual([["dfg_statistical_variants", "native"]]);
    expect(mineFormEntries({
      dfgStatisticalVariants: ["performance"],
      dfgStartTimestampAttribute: "start_timestamp",
    })).toEqual([
      ["dfg_statistical_variants", "performance"],
      ["dfg_start_timestamp_attribute", "start_timestamp"],
    ]);
    expect(mineFormEntries({
      dfgStatisticalVariants: ["clean_time"], dfgWindow: 0,
      dfgKeepOncePerCase: true, dfgPerformanceAggregation: "all",
      dfgStartTimestampAttribute: "started", dfgBusinessHours: true,
      dfgBusinessHourSlots: "0-3600", dfgCaseAttributes: ["region"],
      dfgReturnNodeAttributes: true,
    })).toEqual([["dfg_statistical_variants", "clean_time"]]);
    expect(mineFormEntries({
      dfgStatisticalVariants: ["case_attributes"],
      dfgCaseAttributes: ["region"], dfgReturnNodeAttributes: true,
      dfgWindow: 0, dfgPerformanceAggregation: "all",
    })).toEqual([
      ["dfg_statistical_variants", "case_attributes"],
      ["dfg_case_attributes", "region"],
      ["dfg_return_node_attributes", "true"],
    ]);
    expect(mineFormEntries({
      dfgStatisticalVariants: ["performance"],
      dfgBusinessHours: true, dfgBusinessHourSlots: "0.5-3600.5",
    })).toEqual([
      ["dfg_statistical_variants", "performance"],
      ["dfg_business_hours", "true"],
      ["dfg_business_hour_slots", "0.5-3600.5"],
    ]);
  });

  it("maps correlation variants and only their relevant settings", () => {
    expect(mineFormEntries({
      correlationVariants: ["trace_based", "bogus", "classic_split", "classic"],
      correlationActivityAttribute: " event_kind ",
      correlationTimestampAttribute: " finished_at ",
      correlationStartTimestampAttribute: "started",
      correlationCaseIdAttribute: " case_ref ",
      correlationExactTimeMatching: true,
      correlationSampleSize: 2,
    })).toEqual([
      ["correlation_variants", "classic,classic_split,trace_based"],
      ["correlation_activity_attribute", "event_kind"],
      ["correlation_timestamp_attribute", "finished_at"],
      ["correlation_start_timestamp_attribute", "started"],
      ["correlation_case_id_attribute", "case_ref"],
      ["correlation_exact_time_matching", "true"],
      ["correlation_sample_size", "2"],
    ]);
    expect(mineFormEntries({
      correlationVariants: ["trace_based"],
      correlationExactTimeMatching: true,
      correlationSampleSize: 2,
    })).toEqual([["correlation_variants", "trace_based"]]);
    expect(mineFormEntries({
      correlationVariants: ["classic"],
      correlationSampleSize: 2,
    })).toEqual([["correlation_variants", "classic"]]);
    expect(mineFormEntries({
      correlationVariants: ["classic_split"],
      correlationSampleSize: 100000,
    })).toEqual([["correlation_variants", "classic_split"]]);
    expect(mineFormEntries({
      correlationVariants: ["unknown"],
      correlationStartTimestampAttribute: "started",
    })).toEqual([]);
    expect(mineFormEntries({
      correlationVariants: ["classic"],
      correlationActivityAttribute: "concept:name",
      correlationTimestampAttribute: "time:timestamp",
      correlationStartTimestampAttribute: " ",
      correlationCaseIdAttribute: " ",
    })).toEqual([["correlation_variants", "classic"]]);
    expect(mineFormEntries({ correlationActivityAttribute: "  " }))
      .toEqual([]);
    expect(() => mineFormEntries({ correlationVariants: ["classic"],
      correlationActivityAttribute: "  " }))
      .toThrow(/correlation_activity_attribute/);
    expect(mineFormEntries({ correlationTimestampAttribute: "\t" }))
      .toEqual([]);
    expect(() => mineFormEntries({ correlationVariants: ["classic"],
      correlationTimestampAttribute: "\t" }))
      .toThrow(/correlation_timestamp_attribute/);
    expect(mineFormEntries({ correlationCaseIdAttribute: " " }))
      .toEqual([]);
    expect(mineFormEntries({ correlationVariants: ["classic"],
      correlationCaseIdAttribute: " " })).toEqual([
        ["correlation_variants", "classic"],
      ]);
    expect(() => mineFormEntries({ correlationVariants: ["trace_based"],
      correlationCaseIdAttribute: " " })).toThrow(/correlation_case_id_attribute/);
    for (const sampleSize of [0, -1, 2.5, Number.MAX_SAFE_INTEGER + 1,
      Number.NaN, "junk" as never, "" as never]) {
      expect(() => mineFormEntries({ correlationVariants: ["classic_split"],
        correlationSampleSize: sampleSize as number })).toThrow(/SampleSize|sample size/);
    }
  });

  it("keeps the filter mappings intact", () => {
    const entries = mineFormEntries({
      topVariants: 5,
      removeActivities: ["a", "b"],
      timeFrom: "2024-01-01",
      timeMode: "events",
      reworkActivity: "check",
      reworkMin: 3,
    });
    expect(entries).toEqual([
      ["top_variants", "5"],
      ["remove_activities_json", '["a","b"]'],
      ["rework_activity", "check"],
      ["rework_min_occurrences", "3"],
      ["time_from", "2024-01-01"],
      ["time_mode", "events"],
    ]);
  });

  it("drops a time mode without bounds and a rework minimum without activity", () => {
    expect(mineFormEntries({ timeMode: "traces_contained" })).toEqual([]);
    expect(mineFormEntries({ reworkMin: 3 })).toEqual([]);
  });

  it("serializes inclusive complete-case duration bounds", () => {
    expect(mineFormEntries({ caseDurationMin: 10, caseDurationMax: 120.5 })).toEqual([
      ["case_duration_min", "10"],
      ["case_duration_max", "120.5"],
    ]);
    expect(hasActiveFilters({ caseDurationMax: 30 })).toBe(true);
    expect(mineFormEntries({ maxCases: 0, minLength: 2, maxLength: 5 })).toEqual([
      ["max_cases", "0"],
      ["min_length", "2"],
      ["max_length", "5"],
    ]);
    expect(() => mineFormEntries({ minLength: 6, maxLength: 5 })).toThrow(/not exceed/);
    expect(hasActiveFilters({ maxCases: 0 })).toBe(true);
    expect(mineFormEntries({
      prefixActivity: "A",
      prefixStrict: false,
      prefixOccurrence: "last",
      suffixActivity: "B",
      suffixStrict: true,
      suffixOccurrence: "first",
    })).toEqual([
      ["prefix_activity", "A"],
      ["prefix_strict", "false"],
      ["prefix_occurrence", "last"],
      ["suffix_activity", "B"],
      ["suffix_strict", "true"],
      ["suffix_occurrence", "first"],
    ]);
    expect(mineFormEntries({ prefixStrict: false, suffixOccurrence: "last" })).toEqual([]);
    expect(hasActiveFilters({ prefixStrict: false })).toBe(false);
    expect(hasActiveFilters({ prefixActivity: "A", prefixOccurrence: "last" })).toBe(true);
    expect(mineFormEntries({
      numericAttributeKey: "amount",
      numericAttributeMin: -2,
      numericAttributeMax: 10,
      numericAttributeMode: "traces",
      numericAttributePositive: false,
    })).toEqual([
      ["numeric_attribute_key", "amount"],
      ["numeric_attribute_min", "-2"],
      ["numeric_attribute_max", "10"],
      ["numeric_attribute_mode", "traces"],
      ["numeric_attribute_positive", "false"],
    ]);
    expect(() => mineFormEntries({ numericAttributeKey: "amount", numericAttributeMin: 3, numericAttributeMax: 2 })).toThrow(/not exceed/);
  });

  it("serializes frequency-based activity filters and treats subordinate settings consistently", () => {
    expect(mineFormEntries({
      maxActivities: 2,
      topActivitiesAttributeKey: "channel",
      relativeAttributeKey: "channel",
      relativeAttributeStake: 0.5,
      relativeAttributeKeepOncePerCase: false,
      attributeOccurrenceKey: "channel",
      attributeOccurrenceMin: 3,
    })).toEqual([
      ["max_activities", "2"],
      ["top_activities_attribute_key", "channel"],
      ["relative_attribute_key", "channel"],
      ["relative_attribute_stake", "0.5"],
      ["relative_attribute_keep_once_per_case", "false"],
      ["attribute_occurrence_key", "channel"],
      ["attribute_occurrence_min", "3"],
    ]);
    expect(() => mineFormEntries({ topActivitiesAttributeKey: "channel" })).toThrow(/maxActivities/);
    expect(() => mineFormEntries({ relativeAttributeStake: 1.1 })).toThrow(/\[0, 1\]/);
    expect(hasActiveFilters({ maxActivities: 0 })).toBe(true);
    expect(hasActiveFilters({ topActivitiesAttributeKey: "channel" })).toBe(false);
    expect(hasActiveFilters({ relativeAttributeKey: "channel" })).toBe(true);
    expect(hasActiveFilters({ relativeAttributeKeepOncePerCase: true })).toBe(false);
    expect(() => mineFormEntries({ attributeOccurrenceKey: "channel" })).toThrow(/required/);
    expect(() => mineFormEntries({ attributeOccurrenceMin: 1.5 })).toThrow(/integer/);
    expect(hasActiveFilters({ attributeOccurrenceMin: 0 })).toBe(true);
  });

  it("serializes variant coverage modes and endpoint polarity only with endpoints", () => {
    expect(mineFormEntries({
      variantMinCoverage: 0.2,
      variantMaxCoverage: 0.8,
      variantPercentage: 0,
      startActivities: ["A"],
      startActivitiesPositive: false,
      endActivities: ["Z"],
      endActivitiesPositive: true,
    })).toEqual([
      ["variant_min_coverage", "0.2"],
      ["variant_max_coverage", "0.8"],
      ["variant_percentage", "0"],
      ["start_activities_json", '["A"]'],
      ["start_activities_positive", "false"],
      ["end_activities_json", '["Z"]'],
      ["end_activities_positive", "true"],
    ]);
    expect(mineFormEntries({ startActivitiesPositive: false })).toEqual([]);
    expect(hasActiveFilters({ variantPercentage: 0 })).toBe(true);
    expect(hasActiveFilters({ startActivitiesPositive: false })).toBe(false);
    expect(() => mineFormEntries({ variantMinCoverage: 0.8, variantMaxCoverage: 0.2 })).toThrow(/not exceed/);
  });

  it("maps the succession, cut, and coverage filters", () => {
    const entries = mineFormEntries({
      variantCoverage: 0.8,
      keepDirectlyFollows: ["a -> b", "b -> c"],
      removeEventuallyFollows: ["a -> d"],
      prefixActivity: "ship",
      suffixActivity: "approve",
    });
    expect(entries).toEqual([
      ["variant_coverage", "0.8"],
      ["keep_directly_follows", "a -> b,b -> c"],
      ["remove_eventually_follows", "a -> d"],
      ["prefix_activity", "ship"],
      ["suffix_activity", "approve"],
    ]);
    expect(mineFormEntries({ keepEventuallyFollows: [] })).toEqual([]);
  });

  it("maps optional native segment operations independently of legacy filters", () => {
    expect(mineFormEntries({
      segmentPrefixActivity: "A",
      segmentPrefixStrict: false,
      segmentPrefixOccurrence: "last",
      segmentSuffixActivity: "Z",
      segmentSuffixStrict: true,
      segmentSuffixOccurrence: "first",
      segmentBetweenStarts: ["A", "B"],
      segmentBetweenEnds: ["Z"],
      segmentBetweenSeparator: "@@",
    })).toEqual([
      ["segment_prefix_activity", "A"],
      ["segment_prefix_strict", "false"],
      ["segment_prefix_occurrence", "last"],
      ["segment_suffix_activity", "Z"],
      ["segment_suffix_strict", "true"],
      ["segment_suffix_occurrence", "first"],
      ["segment_between_starts", "A,B"],
      ["segment_between_ends", "Z"],
      ["segment_between_separator", "@@"],
    ]);
    expect(mineFormEntries({ segmentBetweenStarts: ["A"] })).toEqual([]);
    expect(mineFormEntries({ segmentPrefixStrict: false })).toEqual([]);
    expect(mineFormEntries({ segmentSuffixOccurrence: "last" })).toEqual([]);
    expect(hasActiveFilters({ segmentPrefixActivity: "A" })).toBe(true);
    expect(hasActiveFilters({ segmentBetweenStarts: ["A"] })).toBe(false);
    expect(hasActiveFilters({ segmentPrefixStrict: false })).toBe(false);
  });

  it("maps activity-split anchors and keeps subordinate fields inactive alone", () => {
    expect(mineFormEntries({
      activitySplit: ["A", "B"],
      activitySplitSeparator: "::",
      activitySplitCutMode: "next",
    })).toEqual([
      ["activity_split", "A,B"],
      ["activity_split_separator", "::"],
      ["activity_split_cut_mode", "next"],
    ]);
    expect(mineFormEntries({ activitySplitSeparator: "::" })).toEqual([]);
    expect(mineFormEntries({ activitySplitCutMode: "next" })).toEqual([]);
    expect(hasActiveFilters({ activitySplit: ["A"] })).toBe(true);
    expect(hasActiveFilters({ activitySplitSeparator: "::" })).toBe(false);
  });

  it("maps repetition ranges only when a target value is present", () => {
    expect(mineFormEntries({
      repetitionValue: "web",
      repetitionAttributeKey: "channel",
      repetitionMin: 2,
      repetitionMax: 4,
    })).toEqual([
      ["repetition_value", "web"],
      ["repetition_attribute_key", "channel"],
      ["repetition_min", "2"],
      ["repetition_max", "4"],
    ]);
    expect(mineFormEntries({ repetitionMin: 2 })).toEqual([]);
    expect(hasActiveFilters({ repetitionValue: "web" })).toBe(true);
  });

  it("maps consecutive and timestamp case-grouping variants", () => {
    expect(mineFormEntries({
      consecutiveGrouping: "last",
      consecutiveGroupingActivityKey: "activity",
      timestampGrouping: "concat",
      timestampGroupingActivityKey: "activity",
      timestampGroupingTimestampKey: "timestamp",
      timestampGroupingSeparator: "+",
    })).toEqual([
      ["consecutive_case_grouping", "last"],
      ["consecutive_case_grouping_activity_key", "activity"],
      ["timestamp_case_grouping", "concat"],
      ["timestamp_case_grouping_activity_key", "activity"],
      ["timestamp_case_grouping_timestamp_key", "timestamp"],
      ["timestamp_case_grouping_separator", "+"],
    ]);
    expect(hasActiveFilters({ consecutiveGrouping: "first" })).toBe(true);
    expect(hasActiveFilters({ timestampGroupingSeparator: "+" })).toBe(false);
  });

  it("maps adjacent path options including zero bounds and polarity", () => {
    expect(mineFormEntries({
      pathPredecessor: "A",
      pathSuccessor: "B",
      pathMinPerformance: 0,
      pathMaxPerformance: 2.5,
      pathPositive: false,
      pathActivityAttribute: "phase",
      pathTimestampAttribute: "occurred",
    })).toEqual([
      ["path_predecessor", "A"],
      ["path_successor", "B"],
      ["path_activity_attribute", "phase"],
      ["path_timestamp_attribute", "occurred"],
      ["path_min_performance", "0"],
      ["path_max_performance", "2.5"],
      ["path_positive", "false"],
    ]);
    expect(hasActiveFilters({ pathPredecessor: "A" })).toBe(false);
    expect(hasActiveFilters({ pathMinPerformance: 0 })).toBe(false);
    expect(mineFormEntries({ pathPredecessor: "A", pathMinPerformance: 0 })).toEqual([["path_predecessor", "A"]]);
    expect(mineFormEntries({ pathPositive: false })).toEqual([]);
  });

  it("maps the attribute filter and requires its key", () => {
    const entries = mineFormEntries({
      attributeKey: "channel",
      removeAttributeValues: ["fax", "mail"],
      attributeMode: "traces",
    });
    expect(entries).toEqual([
      ["attribute_key", "channel"],
      ["remove_attribute_values_json", '["fax","mail"]'],
      ["attribute_mode", "traces"],
    ]);
    expect(
      mineFormEntries({
        attributeKey: "channel",
        keepAttributeValues: ["web"],
      }),
    ).toEqual([
      ["attribute_key", "channel"],
      ["keep_attribute_values_json", '["web"]'],
    ]);
    // Value lists or a mode without a key send nothing.
    expect(
      mineFormEntries({
        removeAttributeValues: ["fax"],
        attributeMode: "traces",
      }),
    ).toEqual([]);
  });

  it("maps the lifecycle projection", () => {
    expect(
      mineFormEntries({
        keepLifecycles: ["complete"],
        removeLifecycles: ["schedule", "suspend"],
      }),
    ).toEqual([
      ["keep_lifecycles_json", '["complete"]'],
      ["remove_lifecycles_json", '["schedule","suspend"]'],
    ]);
  });

  it("maps the case-attribute filter and requires its key", () => {
    const entries = mineFormEntries({
      caseAttributeKey: "region",
      removeCaseAttributeValues: ["south", "west"],
    });
    expect(entries).toEqual([
      ["case_attribute_key", "region"],
      ["remove_case_attribute_values_json", '["south","west"]'],
    ]);
    expect(
      mineFormEntries({
        caseAttributeKey: "region",
        keepCaseAttributeValues: ["north"],
      }),
    ).toEqual([
      ["case_attribute_key", "region"],
      ["keep_case_attribute_values_json", '["north"]'],
    ]);
    // Value lists without a key send nothing.
    expect(
      mineFormEntries({ removeCaseAttributeValues: ["south"] }),
    ).toEqual([]);
  });
});
