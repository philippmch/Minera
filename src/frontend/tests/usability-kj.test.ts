import { afterEach, describe, expect, it, vi } from "vitest";
import { alignmentOverview } from "../src/alignment-overview";
import { processTreeAlignmentOverview, type NativeProcessTreeAlignment } from "../src/process-tree-alignment-workbench";
import { graphAlignmentOverview, type GraphAlignmentWorkbench } from "../src/graph-alignment-workbench";
import { petriAntiMultiHeadline, type PetriAntiMultiWorkbench } from "../src/petri-anti-multi-workbench";
import { PLAYOUT_COMPACT_LOG, playoutLogOverview, type PlayoutWorkbench } from "../src/playout-workbench";
import { defaultTokenReplayWorkbenchForm, runTokenReplayWorkbench } from "../src/token-replay-workbench";
import { defaultPetriAlignmentWorkbenchForm, runPetriAlignmentWorkbench } from "../src/petri-alignment-workbench";
import { OMIT_PREPARED_LOG_HEADER } from "../src/backend-fetch";

describe("alignment overview of the standalone tools", () => {
  it("groups equal traces into variants and counts deviations per activity", () => {
    const overview = alignmentOverview([
      {activities: ["a", "b"], count: 1, cost: 0, fitness: 1, moves: [{type: "sync", name: "a"}, {type: "sync", name: "b"}]},
      {activities: ["a", "c"], count: 1, cost: 1, fitness: 0.5, moves: [{type: "sync", name: "a"}, {type: "log", name: "c"}, {type: "model", name: null}]},
      {activities: ["a", "b"], count: 2, cost: 0, fitness: 1, moves: [{type: "sync", name: "a"}, {type: "sync", name: "b"}]},
    ]);
    const result = overview.alignments;
    expect(result.trace_count).toBe(4);
    expect(result.fitting_traces).toBe(3);
    expect(result.fitness).toBeCloseTo(0.875);
    expect(result.variants.map(variant => [variant.activity_names, variant.count])).toEqual([[["a", "b"], 3], [["a", "c"], 1]]);
    expect(result.variants[1].moves.at(-1)).toEqual({type: "model", activity: null, silent: true});
    const c = overview.activities.indexOf("c");
    expect(result.activity_deviations?.find(row => row.activity === c)).toEqual({activity: c, synchronous: 0, log_moves: 1, model_moves: 0});
  });

  it("reads process tree alignments, silent model moves included, with the tree's log fitness", () => {
    const result = {computed: true, completed: true, timed_out: false, exhausted: false, variant: "SEARCH_GRAPH_PT", variant_index: 0, total_cost: 1, fitness: 0.9,
      diagnostics: {visited_states: 0, queued_states: 0, traversed_arcs: 0, lp_solved: 0, traces_aligned: 2, message: ""},
      traces: [
        {trace: ["a"], cost: 0, fitness: 1, completed: true, timed_out: false, moves: [{type: "sync", type_index: 0, log_activity: "a", model_activity: "a", activity: "a"}, {type: "model", type_index: 2, log_activity: "", model_activity: "", activity: ""}]},
        {trace: ["b"], cost: 1, fitness: 0, completed: true, timed_out: false, moves: [{type: "log", type_index: 1, log_activity: "b", model_activity: "", activity: "b"}]},
      ]} as unknown as NativeProcessTreeAlignment;
    const overview = processTreeAlignmentOverview(result)!;
    expect(overview.alignments.fitness).toBe(0.9);
    expect(overview.alignments.fitting_traces).toBe(1);
    expect(overview.alignments.variants[0].moves[1]).toEqual({type: "model", activity: null, silent: true});
    expect(processTreeAlignmentOverview({...result, computed: false})).toBeNull();
  });

  it("reads DFG alignments with >> for the missing side and counts deviating moves as the cost", () => {
    const value = {error: null, result: {unique_variants: 1, projection: null, alignments: [
      {computed: true, alignment: [{log: "a", model: "a"}, {log: ">>", model: "b"}, {log: "c", model: ">>"}], cost: 20000, internal_cost: 20000, fitness: 0.5, best_worst_cost: 40000, visited_states: 1, closed: 1, closed_states: 1},
    ]}} as unknown as GraphAlignmentWorkbench;
    const overview = graphAlignmentOverview(value)!;
    expect(overview.alignments.variants[0].activity_names).toEqual(["a", "c"]);
    expect(overview.alignments.variants[0].moves.map(move => move.type)).toEqual(["sync", "model", "log"]);
    expect(overview.alignments.total_cost).toBe(2);
    expect(overview.alignments.fitness).toBe(0.5);
  });
});

describe("anti- and multi-alignment headline", () => {
  const base = {error: null, input_context: {}, result: {activities: ["a", "b"], transitions: [0, 4, 1], cost: 2, objective: -0.1, precision: 0.71590757695854101, diagnostics: {}}};
  it("names what the anti-alignment means and rounds precision down", () => {
    const headline = petriAntiMultiHeadline({...base, algorithm: "anti"} as unknown as PetriAntiMultiWorkbench)!;
    expect(headline.title).toBe("Model behaviour least like the log");
    expect(headline.score).toMatchObject({value: "71.5%"});
    expect(headline.activities).toEqual(["a", "b"]);
    expect(headline.silent).toBe(1);
  });
  it("gives the multi-alignment's largest distance and nothing for a failed run", () => {
    const multi = {...base, algorithm: "multi", result: {...base.result, precision: undefined, max_distance_to_log: 3}} as unknown as PetriAntiMultiWorkbench;
    expect(petriAntiMultiHeadline(multi)?.score).toMatchObject({label: "Largest distance to a trace", value: "3"});
    expect(petriAntiMultiHeadline({...multi, error: {type: "ValueError", message: "x"}} as unknown as PetriAntiMultiWorkbench)).toBeNull();
  });
});

describe("playout overview", () => {
  it("counts cases, events and variants of a compact generated log", () => {
    const state = {encoding: PLAYOUT_COMPACT_LOG, defaults: {event: {case_id: "", activity: "", timestamp: ""}}, activity_table: ["a", "b"], traces: [
      {case_id: "0", events: [{activity_ref: 0}, {activity_ref: 1}]},
      {case_id: "1", events: [{activity_ref: 0}, {activity_ref: 1}]},
      {case_id: "2", events: [{activity_ref: 1}]},
    ]};
    const overview = playoutLogOverview({error: null, result: {type: "event_log", value: {legacy_view: null, native_state: state}}} as unknown as PlayoutWorkbench)!;
    expect(overview).toMatchObject({cases: 3, events: 5, variantCount: 2});
    expect(overview.variants[0]).toEqual({activities: ["a", "b"], count: 2});
    expect(playoutLogOverview({error: null, result: {type: "weights", value: []}} as unknown as PlayoutWorkbench)).toBeNull();
  });
});

describe("standalone replay and alignment requests", () => {
  afterEach(() => vi.unstubAllGlobals());
  const capture = () => {
    const seen: Array<RequestInit | undefined> = [];
    vi.stubGlobal("fetch", vi.fn(async (_url: string, init?: RequestInit) => {seen.push(init); return new Response(JSON.stringify({error: "stop"}), {status: 400, headers: {"Content-Type": "application/json"}});}));
    return seen;
  };
  const header = (init: RequestInit | undefined) => new Headers(init?.headers).get(OMIT_PREPARED_LOG_HEADER);
  const log = new File(["case_id,activity\n1,a\n"], "log.csv"), model = new File(["<pnml/>"], "model.pnml");

  it("leave the prepared log's echo out unless asked, and replay without the place/transition maps by default", async () => {
    expect(defaultTokenReplayWorkbenchForm().replayFields.token_replay_enable_pltr_fitness).toBe("false");
    const seen = capture();
    await expect(runTokenReplayWorkbench(log, model, defaultTokenReplayWorkbenchForm())).rejects.toThrow("stop");
    await expect(runTokenReplayWorkbench(log, model, defaultTokenReplayWorkbenchForm(), undefined, true)).rejects.toThrow("stop");
    await expect(runPetriAlignmentWorkbench(log, model, defaultPetriAlignmentWorkbenchForm())).rejects.toThrow("stop");
    expect(seen.map(header)).toEqual(["1", null, "1"]);
  });
});
