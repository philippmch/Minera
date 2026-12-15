import { describe, expect, it } from "vitest";
import { durationBuckets, stepLabel } from "../src/timing-overview";
import { caseDurationSeconds, orderCases } from "../src/case-order";
import { computeLayout, edgeKey } from "../src/layout";
import { placeEdgeLabels } from "../src/edge-labels";
import { activitiesAtDetail, variantStepsOnMap } from "../src/process-map-detail";
import { DetailsCard, variantHighlight } from "../src/components/ProcessMap";
import { activityDetails, pathDetails } from "../src/map-details";
import { describeFilters } from "../src/filter-summary";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { END, START, type MineraExport } from "../src/types";

// Register (0) -> Check (1) -> Decide (2) -> Close (3), with rework Decide -> Check
// and a long rework Close -> Register; listed so that a DFS in list order would
// take the rework first.
function log(): MineraExport {
  return {
    dataset: "t", trace_count: 10, event_count: 40,
    activities: [
      {name: "Register", count: 12, start_count: 10, end_count: 0},
      {name: "Check", count: 14, start_count: 0, end_count: 0},
      {name: "Decide", count: 14, start_count: 0, end_count: 0},
      {name: "Close", count: 12, start_count: 0, end_count: 10},
    ],
    edges: [
      {source: 3, target: 0, count: 2},
      {source: 2, target: 1, count: 4},
      {source: 0, target: 1, count: 12},
      {source: 1, target: 2, count: 14},
      {source: 2, target: 3, count: 10},
    ],
    variants: [
      {activities: [0, 1, 2, 3], count: 6},
      {activities: [0, 1, 2, 1, 2, 3], count: 2},
      {activities: [0, 1, 2, 3, 0, 1, 2, 3], count: 2},
    ],
  } as unknown as MineraExport;
}

/** Every x and y of an SVG path. */
function points(path: string): Array<{x: number; y: number}> {
  const numbers = [...path.matchAll(/-?\d+(?:\.\d+)?/g)].map((match) => Number(match[0]));
  const out: Array<{x: number; y: number}> = [];
  for (let index = 0; index + 1 < numbers.length; index += 2) out.push({x: numbers[index], y: numbers[index + 1]});
  return out;
}

describe("Process map rows and rework (round LA)", () => {
  it("puts activities in the order they happen and draws rework upwards", () => {
    const layout = computeLayout(log());
    const y = (name: string) => layout.nodes.find((node) => node.name === name)!.y;
    expect(y("Register")).toBeLessThan(y("Check"));
    expect(y("Check")).toBeLessThan(y("Decide"));
    expect(y("Decide")).toBeLessThan(y("Close"));
    const back = layout.edges.filter((edge) => edge.back).map((edge) => edge.key).sort();
    expect(back).toEqual([edgeKey(2, 1), edgeKey(3, 0)].sort());
    // The rework path ends at the bottom of its target, its arrow pointing up.
    const rework = layout.edges.find((edge) => edge.key === edgeKey(2, 1))!;
    const check = layout.nodes.find((node) => node.name === "Check")!;
    const path = points(rework.path);
    expect(path.at(-1)!.y).toBeCloseTo(check.y + check.h / 2, 5);
    expect(path[0].y).toBeGreaterThan(path.at(-1)!.y);
  });

  it("routes a long rework through the rows between instead of round the right margin", () => {
    const layout = computeLayout(log());
    const boxes = [...layout.nodes, ...layout.terminals];
    const right = Math.max(...boxes.map((box) => box.x + box.w / 2));
    const long = layout.edges.find((edge) => edge.key === edgeKey(3, 0))!;
    // It holds a straight stretch through each waypoint (Check and Decide's rows).
    expect([...long.path.matchAll(/ L /g)]).toHaveLength(2);
    // Its waypoints sit in the gap beside the boxes (before, the loop swept 64 px past the map's right edge).
    for (const point of points(long.path)) expect(point.x).toBeLessThan(right + 56);
    // The frame no longer reserves a lane per loop on the right.
    expect(layout.fit.x + layout.fit.w).toBeLessThan(right + 56 + 61);
  });

  it("keeps an activity only rework leads to out of START's row", () => {
    // On a reduced map Check is reached only by rework from Decide.
    const data = log();
    data.edges = data.edges.filter((edge) => edge.source !== 0 || edge.target !== 1);
    data.edges.push({source: 0, target: 2, count: 12});
    const layout = computeLayout(data);
    const start = layout.terminals.find((terminal) => terminal.id === START)!;
    const check = layout.nodes.find((node) => node.name === "Check")!;
    expect(check.y).toBeGreaterThan(start.y);
  });

  it("draws the way into a step that only leads back (reinitiate) downwards, and its way out upwards", () => {
    // Register (0) -> Check (1) -> Decide (2) -> Close (3); Decide -> Reopen (4) -> Check, where Reopen's mean
    // position (mid-case) is before Decide's.
    const data = log();
    data.activities.push({name: "Reopen", count: 3, start_count: 0, end_count: 0} as MineraExport["activities"][number]);
    data.edges = [{source: 0, target: 1, count: 12}, {source: 1, target: 2, count: 15}, {source: 2, target: 3, count: 10},
      {source: 2, target: 4, count: 3}, {source: 4, target: 1, count: 3}];
    data.variants = [{activities: [0, 1, 2, 3], count: 7}, {activities: [0, 1, 2, 4, 1, 2, 3], count: 3}] as MineraExport["variants"];
    const layout = computeLayout(data);
    const y = (name: string) => layout.nodes.find((node) => node.name === name)!.y;
    expect(y("Reopen")).toBeGreaterThan(y("Decide"));
    expect(layout.edges.find((edge) => edge.key === edgeKey(2, 4))!.back).toBe(false);
    expect(layout.edges.find((edge) => edge.key === edgeKey(4, 1))!.back).toBe(true);
  });

  it("falls back to the busiest-first DFS without variants", () => {
    const data = {...log(), variants: []} as MineraExport;
    const layout = computeLayout(data);
    expect(layout.edges.filter((edge) => edge.back).map((edge) => edge.key).sort()).toEqual([edgeKey(2, 1), edgeKey(3, 0)].sort());
  });
});

describe("edge labels kept apart (round LA)", () => {
  it("moves labels that would print over each other", () => {
    const placed = placeEdgeLabels([
      {key: "a", x: 0, y: 0, text: "142", weight: 142},
      {key: "b", x: 4, y: 0, text: "587", weight: 587},
      {key: "c", x: 2, y: 2, text: "383", weight: 383},
    ], []);
    expect(placed.get("b")).toEqual({x: 4, y: 0});
    const spots = ["a", "b", "c"].map((key) => placed.get(key)!);
    for (let i = 0; i < spots.length; i += 1) for (let j = i + 1; j < spots.length; j += 1) {
      const apart = Math.abs(spots[i].y - spots[j].y) >= 11 || Math.abs(spots[i].x - spots[j].x) >= 3 * 6.1 + 2;
      expect(apart).toBe(true);
    }
  });
  it("keeps labels off the activity boxes", () => {
    const placed = placeEdgeLabels([{key: "a", x: 0, y: 0, text: "12", weight: 1}], [{x: 10, y: 0, w: 40, h: 20}]);
    const spot = placed.get("a")!;
    expect(spot.x > 30 || spot.x + 14 < -10 || Math.abs(spot.y) >= 15).toBe(true);
  });
});

describe("a picked variant on a map with hidden activities (round LA)", () => {
  it("highlights the route its cases take through the shown activities", () => {
    const detail = activitiesAtDetail(log(), 50);
    expect([...detail.hidden]).toEqual([0, 3]);
    const route = variantHighlight(variantStepsOnMap([0, 1, 2, 1, 2, 3], detail.hidden));
    expect([...route.edges].sort()).toEqual([edgeKey(START, 1), edgeKey(1, 2), edgeKey(2, 1), edgeKey(2, END)].sort());
    const drawn = new Set(detail.data.edges.map((edge) => edgeKey(edge.source, edge.target)));
    for (const key of route.edges) if (!key.startsWith(`${START}>`) && !key.endsWith(`>${END}`)) expect(drawn.has(key)).toBe(true);
  });
});

describe("details of a clicked activity or path (round LA)", () => {
  const timed = (): MineraExport => ({
    ...log(),
    activities: log().activities.map((activity, id) => id === 1 ? {...activity, rework_cases: 2} : activity),
    performance: {timed_traces: 10, case_duration: {count: 10, total: 0, mean: 0, median: 0, min: 0, max: 0}, edges: [
      {source: 1, target: 2, stats: {count: 14, total: 14 * 7200, mean: 7200, median: 3600, min: 60, max: 86400}},
    ]},
  }) as unknown as MineraExport;
  it("counts an activity's events and cases from the variants", () => {
    const check = activityDetails(timed(), 1);
    expect(check).toMatchObject({name: "Check", events: 14, cases: 10, totalCases: 10, starts: 0, ends: 0, reworkCases: 2});
    const register = activityDetails(timed(), 0);
    expect(register.starts).toBe(10);
  });
  it("counts a path's cases, its wait, and whether the log takes it directly", () => {
    const path = pathDetails(timed(), timed(), 1, 2);
    expect(path).toMatchObject({from: "Check", to: "Decide", times: 14, cases: 10, direct: true});
    expect(path.wait?.median).toBe(3600);
    expect(pathDetails(timed(), timed(), 2, 1)).toMatchObject({times: 4, cases: 2});
    expect(pathDetails(timed(), timed(), START, 0)).toMatchObject({from: "START", to: "Register", times: 10, cases: 10});
    // With Check hidden, Register -> Decide is drawn through it: not a direct step, no wait.
    const skip = {...timed(), variants: [{activities: [0, 1, 2, 3], count: 10}]} as unknown as MineraExport;
    const hidden = new Set([1]);
    const shown = {...skip, edges: [{source: 0, target: 2, count: 10}, {source: 2, target: 3, count: 10}]} as unknown as MineraExport;
    expect(pathDetails(shown, skip, 0, 2, hidden)).toMatchObject({direct: false, times: 10, cases: 10});
    expect(pathDetails(shown, skip, 0, 2, hidden).wait).toBeUndefined();
  });
  it("shows the numbers and the filters in the card", () => {
    const source = {activity: (id: number) => activityDetails(timed(), id), path: (a: number, b: number) => pathDetails(timed(), timed(), a, b), onFilter: () => {}};
    const node = renderToStaticMarkup(createElement(DetailsCard, {picked: {kind: "node", id: 1}, source, onClose: () => {}}));
    expect(node).toContain("Check");
    expect(node).toContain("14 times");
    expect(node).toContain("10 of 10 (100%)");
    expect(node).toContain("Keep cases with it");
    const edge = renderToStaticMarkup(createElement(DetailsCard, {picked: {kind: "edge", source: 1, target: 2}, source, onClose: () => {}}));
    expect(edge).toContain("Keep cases with this path");
    expect(edge).toMatch(/1(\.0)?h typically/);
    // Paths from START offer no path filter (since LB: the start filter); without a re-minable log no filters at all.
    expect(renderToStaticMarkup(createElement(DetailsCard, {picked: {kind: "edge", source: START, target: 0}, source, onClose: () => {}}))).not.toContain("Keep cases with this path");
    expect(renderToStaticMarkup(createElement(DetailsCard, {picked: {kind: "node", id: 1}, source: {...source, onFilter: undefined}, onClose: () => {}}))).not.toContain("Keep cases");
  });
  it("names a path filter in plain words", () => {
    expect(describeFilters({keepDirectlyFollows: ["Check -> Decide"]})).toEqual(["cases with Check then directly Decide"]);
    expect(describeFilters({removeDirectlyFollows: ["Check -> Decide"]})).toEqual(["cases without Check then directly Decide"]);
  });
});

describe("Event log case order (round LA)", () => {
  const row = (id: string, times: string[]) => ({trace: {case_id: id, events: times.map((timestamp) => ({timestamp}))}});
  const rows = [
    row("a", ["2024-01-01T00:00:00Z", "2024-01-02T00:00:00Z"]),
    row("b", ["2024-01-03T00:00:00Z", "2024-01-03T01:00:00Z", "2024-01-03T02:00:00Z"]),
    row("c", ["", "2024-01-05T00:00:00Z"]),
    row("d", ["2023-12-31T00:00:00Z", "2024-01-10T00:00:00Z"]),
  ];
  const ids = (order: Parameters<typeof orderCases>[1]) => orderCases(rows, order).map((entry) => entry.trace.case_id);
  it("sorts by duration, events and start, with cases missing a time last", () => {
    expect(ids("log")).toEqual(["a", "b", "c", "d"]);
    expect(ids("longest")).toEqual(["d", "a", "b", "c"]);
    expect(ids("shortest")).toEqual(["b", "a", "d", "c"]);
    expect(ids("most-events")).toEqual(["b", "a", "c", "d"]);
    expect(ids("earliest")).toEqual(["d", "a", "b", "c"]);
    expect(ids("latest")).toEqual(["b", "a", "d", "c"]);
    expect(caseDurationSeconds(rows[0].trace)).toBe(86400);
    expect(caseDurationSeconds(rows[2].trace)).toBeUndefined();
  });
});

describe("Timing's case duration bars (round LA)", () => {
  it("spreads the cases over even steps when one band would hold most of them", () => {
    const durations = Array.from({length: 100}, (_, i) => ({caseId: String(i), seconds: (30 + i * 0.3) * 86400, events: 3}));
    const bars = durationBuckets(durations);
    expect(bars.length).toBeGreaterThan(3);
    expect(bars.length).toBeLessThanOrEqual(12);
    expect(bars.reduce((sum, bar) => sum + bar.count, 0)).toBe(100);
    expect(bars[0].label).toBe("30 days – 33 days");
    expect(stepLabel(14 * 86400)).toBe("2 weeks");
    expect(stepLabel(90 * 60)).toBe("90 min");
    expect(Math.max(...bars.map((bar) => bar.count))).toBeLessThan(60);
  });
  it("keeps the readable bands when cases spread over them", () => {
    const durations = [60, 120, 4000, 90000, 700000, 30, 5000, 100000, 800000, 3000000].map((seconds, i) => ({caseId: String(i), seconds, events: 2}));
    expect(durationBuckets(durations)[0].label).toBe("under 1 min");
  });
});
