// Round PP: long answers about a big log come short, and say so.
import { afterEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_PROFILE, profileOptions, requestClusterAnalysis, selectedClusterCases, unpackedClusterAnalysis } from "../src/clustering-workspace";
import { type LogQuerySchema } from "../src/log-query";
import { runOrganizationalWorkbench } from "../src/organizational-workbench";
import { allLinksCsv, defaultRelated, linksNotListed, requestRelated } from "../src/related-logs";
import { linkOverview, relatedRunHeadline } from "../src/related-overview";
import { isLinkAnalysisResult, type LinkAnalysisResult } from "../src/types";
import network from "./fixtures/organizational-workbench-2-default-network.json";

afterEach(() => vi.unstubAllGlobals());
const answering = (...bodies: string[]) => {
  const asked: string[] = [];
  vi.stubGlobal("fetch", vi.fn(async (url: string) => { asked.push(url); return new Response(bodies[asked.length - 1] ?? bodies[bodies.length - 1]); }));
  return asked;
};

describe("groups of cases, a letter for each case", () => {
  const diagnostics = { computed: true, converged: true, trace_count: 4, feature_count: 1, cluster_count: 2, iterations: 3, message: "ok" };
  const rest = { feature_names: ["activity:A"], inertia: 2, diagnostics, centroids: [[1], [0]] };
  const head = { family: "CLUSTER_ANALYSIS", analysis_id: "10", source_id: "7" };
  const packed = { ...head, result: { family: "PROFILE_CLUSTERING", variant: "sklearn_profiles", group_letters: "ABAA", ...rest }, case_ids: "k 1\n\nZoë\nk4", event_counts: [2, 3, 0, 1], groups: [] };
  const whole = { ...head, result: { family: "PROFILE_CLUSTERING", variant: "sklearn_profiles", labels: [0, 1, 0, 0], clusters: [[0, 2, 3], [1]], ...rest },
    cases: [["k 1", 2], ["", 3], ["Zoë", 0], ["k4", 1]].map(([case_id, event_count], index) => ({ index, case_id, event_count })), groups: [] };

  it("are the same analysis as a record for each", () => {
    expect(JSON.stringify(unpackedClusterAnalysis(packed))).toBe(JSON.stringify(whole));
    expect(unpackedClusterAnalysis(whole)).toBe(whole);
    expect(unpackedClusterAnalysis(null)).toBeNull();
  });

  it("are refused where the letters, ids and groups do not fit each other", () => {
    for (const wrong of [{ case_ids: "a\nb" }, { event_counts: [1] }, { result: { ...packed.result, group_letters: "ABAC" } }, { result: { ...packed.result, group_letters: "AB" } }])
      expect(unpackedClusterAnalysis({ ...packed, ...wrong })).toBeNull();
  });

  it("are asked for, and the report has every case", async () => {
    const asked = answering(JSON.stringify(packed), JSON.stringify(whole));
    const short = await requestClusterAnalysis("profiles", "7", profileOptions(DEFAULT_PROFILE));
    const long = await requestClusterAnalysis("profiles", "7", profileOptions(DEFAULT_PROFILE));
    expect(asked[0]).toContain("&packed=true");
    expect(selectedClusterCases(short, "c/0")).toEqual([0, 2, 3]);
    expect(JSON.parse(short.report_json)).toEqual(JSON.parse(long.report_json));
  });
});

describe("more links between events than anybody reads", () => {
  const event = (index: number, activity: string) => ({ index, trace_index: 0, event_index: index, case_id: "c", activity, timestamp: "2024-01-01", value: "c" });
  const answer = { family: "LINK_ANALYSIS", variant: "CLASSIC", out_column: "case_id", in_column: "case_id", sorting_column: "timestamp", index_column: "@@index", look_forward: true,
    keep_first_occurrence: true, propagate: false, event_count: 9, links: [{ source: event(0, "A"), target: event(1, "B") }], source_id: "7" };
  const counted = { links: 1_286_136, linked_events: 8, cases: 3, across_cases: 2, pairs: [{ source: "A", target: "B", count: 900_000 }] };
  const schema = { source_id: "7" } as LogQuerySchema;

  it("are counted by the backend, the first are listed and all of them are a file", async () => {
    const asked = answering(JSON.stringify({ ...answer, counted }), "source_index\n0\n");
    const run = await requestRelated(defaultRelated(), { schema });
    expect(asked[0]).toContain("&rows=5000");
    expect(linkOverview(run.result as unknown as LinkAnalysisResult)).toMatchObject({ links: 1_286_136, events: 9, linkedEvents: 8, cases: 3, crossCase: 2, pairs: counted.pairs });
    expect(relatedRunHeadline(run)).toBe("1,286,136 links between 8 of 9 events");
    expect(linksNotListed(run)).toBe(1_286_135);
    expect([run.tables.counted, run.tables.activity_pairs.rowAt(0), run.tables.links.count]).toEqual([undefined, ["A", "B", 900_000], 1]);
    expect(await (await allLinksCsv(run)).text()).toContain("source_index");
    expect(asked[1]).toBe(asked[0] + "&output=csv");
  });

  it("are counted here where all are listed", async () => {
    answering(JSON.stringify(answer));
    const run = await requestRelated(defaultRelated(), { schema });
    expect([linksNotListed(run), linkOverview(run.result as unknown as LinkAnalysisResult).links, run.tables.activity_pairs]).toEqual([0, 1, undefined]);
  });

  it("have to come with all their counts", () => {
    expect(isLinkAnalysisResult({ ...answer, counted })).toBe(true);
    expect(isLinkAnalysisResult({ ...answer, counted: { ...counted, cases: -1 } })).toBe(false);
    expect(isLinkAnalysisResult({ ...answer, counted: { ...counted, pairs: [{ source: "A" }] } })).toBe(false);
  });
});

it("asks for the busiest links of an attribute network", async () => {
  const asked = answering(JSON.stringify(network));
  const run = await runOrganizationalWorkbench("network", network.input_context, { fields: {} });
  expect(asked[0]).toContain("&busiest=true");
  expect(run.fields.map(([key]) => key)).not.toContain("busiest");
});
