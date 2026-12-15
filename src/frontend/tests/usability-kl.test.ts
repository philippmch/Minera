import { describe, expect, it } from "vitest";
import { computeOcdfgLayout, ocdfgLabelWidth, type OcdfgGraphData } from "../src/ocdfg-layout";
import { relationColumnPair, suggestRelatedFields, relatedErrorText, linkOverview, linkActivityGraph, interleavingOverview, activityDisplay } from "../src/related-overview";
import { defaultRelated, relatedQuery } from "../src/related-logs";
import { cubeLogRoles, cubeLogSql, cubeTableFromRows, cubeTableFromCsv, cubeLogDefaults, cubeCellText, CUBE_MEASURES } from "../src/process-cube-log";
import { logFootprintFields } from "../src/stream-open-log";
import { type LinkAnalysisResult, type TimestampInterleavingsResult } from "../src/types";

// A dense object-centric graph: one hub with many successors, a cycle and
// edges that skip ranks (the shape that piled labels on top of each other).
function denseGraph(): OcdfgGraphData {
  const names = ["Start", "A", "B", "C", "D", "E", "F", "End"];
  const indep = Object.fromEntries(names.map((name, i) => [name, { events: Array.from({ length: 10 + i }, (_, k) => name + k) }]));
  const pairs: [string, string, number][] = [
    ["Start", "A", 40], ["Start", "B", 30], ["Start", "C", 20], ["Start", "D", 10], ["Start", "End", 3],
    ["A", "E", 25], ["B", "E", 15], ["C", "F", 12], ["D", "F", 8], ["E", "End", 30], ["F", "End", 18],
    ["E", "A", 6], ["F", "C", 4], ["A", "End", 5], ["B", "F", 2],
  ];
  const edges: Record<string, Record<string, unknown>> = { order: {} };
  for (const [source, target, count] of pairs)
    edges.order[`${source}->${target}`] = { source_activity: source, target_activity: target, event_couples: Array.from({ length: count }, (_, k) => [source + k, target + k]) };
  return { activities: names, object_types: ["order"], activities_indep: indep, edges };
}

function overlap(a: { x: number; y: number; w: number; h: number }, b: { x: number; y: number; w: number; h: number }): number {
  const w = Math.min(a.x + a.w / 2, b.x + b.w / 2) - Math.max(a.x - a.w / 2, b.x - b.w / 2);
  const h = Math.min(a.y + a.h / 2, b.y + b.h / 2) - Math.max(a.y - a.h / 2, b.y - b.h / 2);
  return w > 0 && h > 0 ? w * h : 0;
}

describe("OCEL directly-follows graph labels (round KL)", () => {
  for (const direction of ["TB", "LR"] as const) {
    it(`places ${direction} edge labels apart from each other and from the activities`, () => {
      const layout = computeOcdfgLayout(denseGraph(), { rankDirection: direction });
      const labels = layout.edges.map((edge) => ({ x: edge.label.x, y: edge.label.y, w: ocdfgLabelWidth(edge.metricText), h: 13 }));
      let clashes = 0;
      for (let i = 0; i < labels.length; ++i) for (let j = i + 1; j < labels.length; ++j) if (overlap(labels[i], labels[j]) > 4) ++clashes;
      expect(clashes).toBe(0);
      for (const label of labels) for (const node of layout.nodes) expect(overlap(label, node)).toBeLessThan(4);
      for (const edge of layout.edges) {
        expect(edge.path).not.toMatch(/NaN|Infinity/);
        expect(Number.isFinite(edge.label.x) && Number.isFinite(edge.label.y)).toBe(true);
      }
    });
  }

  it("starts edges leaving one activity at different points", () => {
    const layout = computeOcdfgLayout(denseGraph());
    const starts = layout.edges.filter((edge) => edge.sourceName === "Start").map((edge) => edge.path.split(" C")[0]);
    expect(new Set(starts).size).toBe(starts.length);
  });

  it("routes an edge and its return arc apart", () => {
    const layout = computeOcdfgLayout(denseGraph());
    const forward = layout.edges.find((edge) => edge.sourceName === "A" && edge.targetName === "E")!;
    const back = layout.edges.find((edge) => edge.sourceName === "E" && edge.targetName === "A")!;
    expect(back.back).toBe(true);
    expect(back.path).not.toBe(forward.path);
    expect(Math.hypot(back.label.x - forward.label.x, back.label.y - forward.label.y)).toBeGreaterThan(10);
  });

  it("keeps edges that skip ranks out of the activities in between", () => {
    const layout = computeOcdfgLayout(denseGraph());
    const long = layout.edges.find((edge) => edge.sourceName === "Start" && edge.targetName === "End")!;
    // The path runs through placeholders: one curve piece per rank crossed.
    expect((long.path.match(/ C /g) ?? []).length).toBeGreaterThan(1);
    const points = [...long.path.matchAll(/(-?[\d.]+) (-?[\d.]+)/g)].map((m) => ({ x: Number(m[1]), y: Number(m[2]) }));
    const between = layout.nodes.filter((node) => node.name !== "Start" && node.name !== "End");
    // Every piece's end point (a placeholder) lies outside every activity box.
    for (const point of points.slice(1)) for (const node of between)
      expect(Math.abs(point.x - node.x) < node.w / 2 && Math.abs(point.y - node.y) < node.h / 2).toBe(false);
  });
});

describe("Relate logs column guesses (round KL)", () => {
  const pm4pyHeader = ["case:channel", "case:concept:name", "concept:name", "org:resource", "time:timestamp"];
  it("pairs pm4py's relation columns and falls back to the first two", () => {
    expect(relationColumnPair(["case:concept:name_LEFT", "case:concept:name_RIGHT"])).toEqual(["case:concept:name_LEFT", "case:concept:name_RIGHT"]);
    expect(relationColumnPair(["order", "invoice", "note"])).toEqual(["order", "invoice"]);
    expect(relationColumnPair(["only"])).toBeNull();
  });
  it("fills interleaving and merge selectors from pm4py headers, keeping typed fields", () => {
    const form = defaultRelated();
    form.method = "interleavings";
    const fields = suggestRelatedFields(form, pm4pyHeader, ["case:concept:name_LEFT", "case:concept:name_RIGHT"]);
    expect(fields).toMatchObject({ csv_case_column: "case:concept:name", interleavings_left_column: "case:concept:name_LEFT", interleavings_right_column: "case:concept:name_RIGHT" });
    const query = new URLSearchParams(relatedQuery({ ...form, fields }));
    expect(query.get("csv_case_column")).toBe("case:concept:name");
    form.method = "merge";
    form.fields = { merge_left_column: "mine" };
    expect(suggestRelatedFields(form, pm4pyHeader, ["a_LEFT", "a_RIGHT"])).toMatchObject({ merge_case_id_key: "case:concept:name", merge_timestamp_key: "time:timestamp", merge_left_column: "mine", merge_right_column: "a_RIGHT" });
  });
  it("turns native failures into instructions", () => {
    expect(relatedErrorText("link analysis exceeded max_links", "links")).toMatch(/next matching event/);
    expect(relatedErrorText("CSV column not found: case_id", "interleavings")).toMatch(/no column named "case_id".*Columns and limits/);
    expect(relatedErrorText("something else", "merge")).toBe("something else");
  });
  it("summarizes links and interleavings by activity pair", () => {
    const event = (index: number, case_id: string, activity: string) => ({ index, trace_index: 0, event_index: index, case_id, activity, timestamp: "", value: case_id });
    const result = { family: "LINK_ANALYSIS", variant: "CLASSIC", out_column: "case_id", in_column: "case_id", sorting_column: "timestamp", look_forward: true, keep_first_occurrence: true, propagate: false, event_count: 5,
      links: [{ source: event(0, "c1", "A"), target: event(1, "c1", "B") }, { source: event(2, "c2", "A"), target: event(3, "c2", "B") }, { source: event(1, "c1", "B"), target: event(4, "c3", "C") }] } as unknown as LinkAnalysisResult;
    const overview = linkOverview(result);
    expect(overview).toMatchObject({ links: 3, linkedEvents: 5, cases: 3, crossCase: 1 });
    expect(overview.pairs[0]).toEqual({ source: "A", target: "B", count: 2 });
    expect(linkActivityGraph(overview.pairs).edges.map((edge) => edge.value)).toEqual([2, 1]);
    const inter = { family: "TIMESTAMP_INTERLEAVINGS", variant: "TIMESTAMP", timestamp_key: "time:timestamp", max_interleavings: 10,
      interleavings: [{ source_activity: "A", target_activity: "■", direction: "LR", timestamp_diff: 60 }, { source_activity: "B", target_activity: "A", direction: "RL", timestamp_diff: 120 }, { source_activity: "B", target_activity: "A", direction: "RL", timestamp_diff: 180 }] } as unknown as TimestampInterleavingsResult;
    expect(interleavingOverview(inter)).toMatchObject({ total: 2, leftToRight: 0, rightToLeft: 2, medianGap: 150, atCaseEdges: 1 });
    expect(activityDisplay("■")).toBe("End of case");
  });
});

describe("Process cubes from a log (round KL)", () => {
  const columns = ["case:concept:name", "concept:name", "time:timestamp", "org:resource", "case:channel", "case:amount", "__minera_event_index"];
  it("finds the roles and asks for one row per case", () => {
    const roles = cubeLogRoles(columns)!;
    expect(roles).toEqual({ caseColumn: "case:concept:name", activityColumn: "concept:name", timestampColumn: "time:timestamp", resourceColumn: "org:resource" });
    const sql = cubeLogSql(columns, roles, "__minera_event_index");
    expect(sql).toContain('GROUP BY "case:concept:name"');
    expect(sql).toContain('MIN("case:channel") AS "channel"');
    expect(sql).not.toContain("__minera_event_index");
    expect(cubeLogRoles(["Case ID", "Activity", "Complete Timestamp"])).toMatchObject({ caseColumn: "Case ID", timestampColumn: "Complete Timestamp" });
    expect(cubeLogRoles(["a", "b"])).toBeNull();
  });
  it("types columns, skips ID-like text and picks readable defaults", () => {
    const rows = Array.from({ length: 80 }, (_, i) => [`c${i}`, i % 7 + 1, i * 0.5, i % 3 ? "Web" : "Phone", `2024-0${i % 3 + 1}`, `note ${i}`]);
    const built = cubeTableFromRows(["case_id", CUBE_MEASURES.events, CUBE_MEASURES.duration, "channel", CUBE_MEASURES.month, "note"], rows, "case_id");
    expect(built.numeric).toEqual([CUBE_MEASURES.events, CUBE_MEASURES.duration]);
    expect(built.skipped).toEqual(["note"]);
    expect(built.table.categorical_columns!.channel[0]).toBe("Phone");
    expect(cubeLogDefaults(built)).toEqual({ x: CUBE_MEASURES.month, y: "channel", value: CUBE_MEASURES.duration });
    expect(cubeCellText(35.925342095084488)).toBe("35.9");
    expect(cubeCellText(0.0071518)).toBe("0.007");
    expect(cubeCellText(null)).toBe("—");
  });
});

describe("Event streams from the open log (round KL)", () => {
  it("takes the footprints of the log's directly-follows graph", () => {
    const data = {
      activities: [{ name: "A", start_count: 2, end_count: 0 }, { name: "B", start_count: 0, end_count: 1 }, { name: "C", start_count: 0, end_count: 1 }],
      edges: [{ source: -1, target: 0, count: 2 }, { source: 0, target: 1, count: 2 }, { source: 1, target: 2, count: 1 }, { source: 2, target: 1, count: 1 }, { source: 2, target: -2, count: 1 }],
    };
    const fields = logFootprintFields(data);
    expect(JSON.parse(fields.activities)).toEqual(["A", "B", "C"]);
    expect(JSON.parse(fields.starts)).toEqual(["A"]);
    expect(JSON.parse(fields.ends)).toEqual(["B", "C"]);
    expect(JSON.parse(fields.sequence)).toEqual([["A", "B"]]);
    expect(JSON.parse(fields.parallel)).toEqual([["B", "C"], ["C", "B"]]);
    const loop = logFootprintFields({ ...data, edges: [...data.edges, { source: 0, target: 0, count: 1 }] });
    expect(JSON.parse(loop.parallel)).toContainEqual(["A", "A"]);
  });
});

describe("KL: European case tables", () => {
  it("reads decimal commas in a semicolon CSV as numbers", async () => {
    const file = new File(["case_id;amount;region\nc1;1,5;North\nc2;2;South\nc3;10,25;North\n"], "cases.csv", { type: "text/csv" });
    const built = await cubeTableFromCsv(file);
    expect(built.numeric).toContain("amount");
    expect(built.table.columns.amount).toEqual([1.5, 2, 10.25]);
    expect(built.table.categorical_columns!.region).toEqual(["North", "South", "North"]);
  });
});
