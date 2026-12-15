import { describe, expect, it } from "vitest";
import { activitiesAtDetail, defaultPathDetail, pathsAtDetail, withPaths } from "../src/process-map-detail";
import { modelLayouts } from "../src/model-layouts";
import { edgeKey } from "../src/layout";
import { END, START, type MineraExport } from "../src/types";

// A -> B -> C with a busy A -> C shortcut, rework C -> B and a rare B -> B loop.
function log(): MineraExport {
  return {
    activities: [
      {name: "A", count: 10, start_count: 10, end_count: 0},
      {name: "B", count: 9, start_count: 0, end_count: 0},
      {name: "C", count: 12, start_count: 0, end_count: 10},
    ],
    edges: [
      {source: 0, target: 1, count: 6},
      {source: 0, target: 2, count: 4},
      {source: 1, target: 2, count: 8},
      {source: 2, target: 1, count: 2},
      {source: 1, target: 1, count: 1},
    ],
    variants: [],
  } as unknown as MineraExport;
}

describe("the Process map's path detail", () => {
  it("keeps each activity's busiest way in and out, then adds the others most frequent first", () => {
    const zero = pathsAtDetail(log(), 0);
    expect(zero.total).toBe(7);
    expect([...zero.shown].sort()).toEqual([edgeKey(START, 0), edgeKey(0, 1), edgeKey(1, 2), edgeKey(2, END)].sort());
    expect(pathsAtDetail(log(), 34).shown.has(edgeKey(0, 2))).toBe(true);
    expect(pathsAtDetail(log(), 34).shown.size).toBe(5);
    expect(pathsAtDetail(log(), 100).shown.size).toBe(7);
  });
  it("always draws a picked variant's route", () => {
    const route = new Set([edgeKey(START, 0), edgeKey(0, 1), edgeKey(1, 1), edgeKey(1, 2), edgeKey(2, END), edgeKey(5, 6)]);
    const shown = pathsAtDetail(log(), 0, route).shown;
    expect(shown.has(edgeKey(1, 1))).toBe(true);
    expect(shown.has(edgeKey(5, 6))).toBe(false);
  });
  it("opens a small map whole and a tangled one at about two paths per activity", () => {
    expect(defaultPathDetail(log())).toBe(100);
    const names = Array.from({length: 10}, (_, index) => `T${index}`);
    const dense = {
      activities: names.map((name) => ({name, count: 100, start_count: 10, end_count: 10})),
      edges: names.flatMap((_, source) => names.map((__, target) => ({source, target, count: 1 + ((source * 7 + target * 3) % 11)}))),
      variants: [],
    } as unknown as MineraExport;
    const percent = defaultPathDetail(dense), shown = pathsAtDetail(dense, percent).shown.size;
    expect(percent).toBeGreaterThan(0);
    expect(percent).toBeLessThan(100);
    expect(Math.abs(shown - 24)).toBeLessThanOrEqual(1);
  });
  it("lays the map out from the paths shown only, and keeps the activities", () => {
    const shown = pathsAtDetail(log(), 0).shown, partial = withPaths(log(), shown);
    expect(partial.edges.map((edge) => edgeKey(edge.source, edge.target)).sort()).toEqual([edgeKey(0, 1), edgeKey(1, 2)].sort());
    expect(partial.activities.map((activity) => [activity.count, activity.start_count, activity.end_count])).toEqual([[10, 10, 0], [9, 0, 0], [12, 0, 10]]);
    const layouts = modelLayouts(log());
    expect(layouts.processMap(shown).edges.map((edge) => edge.key).sort()).toEqual([...shown].sort());
    expect(layouts.processMap(new Set(shown))).toBe(layouts.processMap(shown));
    expect(layouts.processMap().edges).toHaveLength(7);
  });
  it("draws a path that skips a layer down the gap beside the boxes between", () => {
    const layout = modelLayouts(log()).processMap();
    const skip = layout.edges.find((edge) => edge.key === edgeKey(0, 2))!, b = layout.nodes.find((node) => node.name === "B")!;
    const stops = [...skip.path.matchAll(/ L ([-\d.]+) /g)].map((match) => Number(match[1]));
    expect(stops).toHaveLength(1);
    expect(Math.abs(stops[0] - b.x)).toBeGreaterThan(b.w / 2);
    expect(layout.nodes.map((node) => node.name)).toEqual(["A", "B", "C"]);
  });
});

describe("the Process map's activity slider", () => {
  // Variants: A B C (5 cases), A C (4), A B B C (1); performance on A>B and B>C.
  const data = () => ({
    ...log(),
    variants: [{activities: [0, 1, 2], count: 5}, {activities: [0, 2], count: 4}, {activities: [0, 1, 1, 2], count: 1}],
    performance: {timed_traces: 10, case_duration: {count: 0}, edges: [
      {source: 0, target: 1, stats: {count: 6, mean: 60}}, {source: 0, target: 2, stats: {count: 4, mean: 30}}, {source: 1, target: 2, stats: {count: 6, mean: 90}},
    ]},
  }) as unknown as MineraExport;
  it("shows every activity at 100% and the same analysis", () => {
    const full = activitiesAtDetail(data(), 100);
    expect(full.shown).toBe(3);
    expect(full.hidden.size).toBe(0);
  });
  it("routes cases straight through a hidden activity and drops the waits that no longer apply", () => {
    const two = activitiesAtDetail(data(), 50);
    expect(two.shown).toBe(2);
    expect([...two.hidden]).toEqual([1]);
    expect(two.data.edges).toEqual([{source: 0, target: 2, count: 10}]);
    expect(two.data.activities.map((activity) => [activity.start_count, activity.end_count])).toEqual([[10, 0], [0, 0], [0, 10]]);
    expect(two.data.performance?.edges).toEqual([]);
    const layout = modelLayouts(data()).processMap(undefined, 50);
    expect(layout.nodes.map((node) => node.name)).toEqual(["A", "C"]);
    expect(layout.edges.map((edge) => edge.key).sort()).toEqual([edgeKey(START, 0), edgeKey(0, 2), edgeKey(2, END)].sort());
    expect(activitiesAtDetail(data(), 0).shown).toBe(2);
  });
});
