import { describe, expect, it } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { clusterFeatureLabel, summarizeClusters, commonPath, suggestedClusterCount, isMissingNumberError } from "../src/cluster-overview";
import { clusterFileName } from "../src/components/ClusteringWorkspace";
import { bestBalanced, comparisonOrder, qualityRow } from "../src/model-comparison";
import { ModelComparison } from "../src/components/ModelComparison";
import { caseDurations, durationBuckets, longDuration, parseTime, quantile, slowestCases, summarizeDurations, waitingSteps } from "../src/timing-overview";
import { similarityPercent } from "../src/components/EmbeddingSearch";
import type { MineraExport, ModelEvaluation, Trace } from "../src/types";

describe("groups of similar cases", () => {
  it("names profile features in words", () => {
    expect(clusterFeatureLabel("event:concept:name@T02 Check")).toBe("T02 Check");
    expect(clusterFeatureLabel("succession:concept:name@A#B")).toBe("A → B");
    expect(clusterFeatureLabel("succession:concept:name@UNDEFINED")).toBe("Only one step in the case");
    expect(clusterFeatureLabel("event:org:group@Group 4")).toBe("org:group is Group 4");
    expect(clusterFeatureLabel("trace:department@General")).toBe("case department is General");
    expect(clusterFeatureLabel("event:owner@a@b.com")).toBe("owner is a@b.com");
    expect(clusterFeatureLabel("trace:group@nan")).toBeNull();
    expect(clusterFeatureLabel("event:amount")).toBeNull();
    expect(clusterFeatureLabel("event:lifecycle:transition@complete", "lifecycle:transition")).toBe("complete");
  });
  it("lists what is more common and rarer in each group against the other cases", () => {
    const result = {
      family: "PROFILE_CLUSTERING" as const, labels: [0, 0, 0, 1], clusters: [[0, 1, 2], [3]], inertia: 0,
      feature_names: ["event:concept:name@A", "event:concept:name@B", "event:amount", "succession:concept:name@A#B"],
      centroids: [[1, 0, 50, 0], [1, 1, 2, 1]], diagnostics: { message: "ok" },
    } as never;
    const [big, small] = summarizeClusters(result);
    expect(big.size).toBe(3);
    expect(big.share).toBe(0.75);
    expect(big.more).toEqual([]);
    expect(big.less.map(t => t.label)).toEqual(["A → B", "B"]);
    expect(big.less[0]).toEqual({ label: "A → B", here: 0, elsewhere: 1 });
    expect(small.more.map(t => t.label)).toEqual(["A → B", "B"]);
    // A shared by every case sets no group apart; the numeric amount is not a share.
    expect([...big.more, ...big.less, ...small.more, ...small.less].some(t => t.label === "A" || t.label.includes("amount"))).toBe(false);
  });
  it("finds a group's most common path and suggests three groups", () => {
    const data = { activities: [{ name: "A" }, { name: "B" }] } as MineraExport;
    const trace = (id: string, acts: number[]): Trace => ({ case_id: id, events: acts.map(a => ({ activity: a, timestamp: "2024-01-01T00:00:00Z" })) });
    const traces = [trace("1", [0, 1]), trace("2", [0, 1]), trace("3", [0]), trace("4", [0])];
    expect(commonPath(data, traces, ["1", "2", "3"])).toEqual({ path: "A → B", count: 2 });
    expect(commonPath(data, [], ["1"])).toBeNull();
    expect(suggestedClusterCount(1434)).toBe(3);
    expect(suggestedClusterCount(2)).toBe(2);
    expect(isMissingNumberError("profile clustering: features contain NaN or infinity")).toBe(true);
    expect(isMissingNumberError("profile clustering: fewer traces than clusters")).toBe(false);
  });
  it("names an opened group after the log and its rank by size", () => {
    const analysis = { result: { family: "PROFILE_CLUSTERING", clusters: [[0], [1, 2, 3], [4, 5]] } } as never;
    expect(clusterFileName("receipt.xes", "c/1", "xes", analysis)).toBe("receipt - group 1.xes");
    expect(clusterFileName("receipt.xes", "c/0", "xes", analysis)).toBe("receipt - group 3.xes");
    expect(clusterFileName("", "r/0", "json", { result: { family: "TRACE_ATTRIBUTE_CLUSTERING" } } as never)).toBe("log - cluster r-0.json");
  });
});

describe("comparing the models", () => {
  const evaluation = (fitness: number, precision: number, fscore: number): ModelEvaluation => ({ miner: "x", composite: { computed: true, error: null, fitness: fitness, fitness_score: fitness, precision, generalization: 0.8, simplicity: 0.6, fscore, weights: { fitness: 0.25, precision: 0.25, simplicity: 0.25, generalization: 0.25 } } });
  it("reads the four scores and picks the best balance of fitness and precision", () => {
    const rows = [qualityRow("inductive", evaluation(0.9997, 0.167, 0.286)), qualityRow("heuristic", evaluation(0.92, 0.68, 0.78)), qualityRow("alpha", evaluation(0.45, 0.3, 0.36))];
    expect(rows[0]).toMatchObject({ fitness: 0.9997, precision: 0.167, generalization: 0.8, simplicity: 0.6 });
    expect(bestBalanced(rows)).toBe("heuristic");
    expect(bestBalanced([])).toBeNull();
    expect(qualityRow("powl", { miner: "powl" }).error).toBeTruthy();
  });
  it("orders the models familiarly and only offers a comparison with two or more", () => {
    expect(comparisonOrder(["alpha", "heuristic", "imported", "inductive", "powl"])).toEqual(["inductive", "heuristic", "powl", "alpha", "imported"]);
    const request = async () => evaluation(1, 1, 1);
    expect(renderToStaticMarkup(createElement(ModelComparison, { models: ["alpha", "inductive"], onRequestEvaluation: request, onCheck: () => {} }))).toContain("Compare the models");
    expect(renderToStaticMarkup(createElement(ModelComparison, { models: ["inductive"], onRequestEvaluation: request, onCheck: () => {} }))).toBe("");
  });
});

describe("how long cases take", () => {
  const ev = (timestamp: string) => ({ activity: 0, timestamp });
  const traces: Trace[] = [
    { case_id: "a", events: [ev("2024-01-01T00:00:00Z"), ev("2024-01-01T00:30:00Z")] },
    { case_id: "b", events: [ev("2024-01-02T00:00:00.123456Z"), ev("2024-01-01T00:00:00Z")] },
    { case_id: "c", events: [ev("2024-01-01T00:00:00Z")] },
    { case_id: "d", events: [ev("not a time")] },
  ];
  it("measures each case from its first to its last event, in any order", () => {
    expect(parseTime("2024-01-02T00:00:00.123456Z")).toBe(Date.parse("2024-01-02T00:00:00.123Z"));
    const durations = caseDurations(traces);
    expect(durations.map(d => [d.caseId, Math.round(d.seconds)])).toEqual([["a", 1800], ["b", 86400], ["c", 0]]);
    const summary = summarizeDurations(durations)!;
    expect(summary).toMatchObject({ count: 3, median: 1800, instant: 1 });
    expect(Math.round(summary.max)).toBe(86400);
    expect(summarizeDurations([])).toBeNull();
    expect(slowestCases(durations, 1)[0].caseId).toBe("b");
    expect(quantile([1, 2, 3, 4, 5, 6, 7, 8, 9, 10], 0.9)).toBe(9);
  });
  it("counts cases per readable duration band, trimmed to the bands in use", () => {
    const bands = durationBuckets(caseDurations(traces));
    expect(bands.map(b => [b.label, b.count])).toEqual([["under 1 min", 1], ["1 min – 1 hour", 1], ["1 hour – 1 day", 0], ["1 day – 1 week", 1]]);
    expect(durationBuckets([])).toEqual([]);
  });
  it("writes headline durations in words", () => {
    expect(longDuration(2868.58)).toBe("48 minutes");
    expect(longDuration(467329)).toBe("5.4 days");
    expect(longDuration(1209600 * 1.007)).toBe("2 weeks");
    expect(longDuration(86400)).toBe("24 hours");
    expect(longDuration(23836141)).toBe("9.1 months");
    expect(longDuration(0)).toBe("0 seconds");
    expect(longDuration(NaN)).toBe("—");
  });
  it("ranks the steps where cases wait by the total time spent there", () => {
    const data = { activities: [{ name: "A" }, { name: "B" }, { name: "C" }], performance: { timed_traces: 2, case_duration: {}, edges: [
      { source: 0, target: 1, stats: { count: 10, total: 100, mean: 10, median: 9, min: 1, max: 20 } },
      { source: 1, target: 2, stats: { count: 2, total: 300, mean: 150, median: 150, min: 100, max: 200 } },
      { source: 2, target: 0, stats: { count: 0, total: 0, mean: 0, median: 0, min: 0, max: 0 } },
    ] } } as unknown as MineraExport;
    const steps = waitingSteps(data);
    expect(steps.map(s => `${s.from}>${s.to}`)).toEqual(["B>C", "A>B"]);
    expect(steps[0].share).toBe(0.75);
  });
});

describe("search results", () => {
  it("shows similarity as a share", () => {
    expect(similarityPercent(0.851257)).toBe("85%");
    expect(similarityPercent(-0.2)).toBe("0%");
    expect(similarityPercent(1)).toBe("100%");
  });
});
