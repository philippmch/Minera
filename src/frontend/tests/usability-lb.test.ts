import { describe, expect, it, vi } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { computeLayout } from "../src/layout";
import { DetailsCard, type MapDetailsSource } from "../src/components/ProcessMap";
import { activityDetails, pathDetails } from "../src/map-details";
import { END, START, type MineraExport } from "../src/types";

// A main path Receive -> Check -> Decide -> Close, and eleven rare side steps
// that each follow Receive and lead to Decide: longest-path layering puts all
// twelve in one row (as receipt's checks and drafts).
function wide(): MineraExport {
  const side = Array.from({length: 11}, (_, i) => `Draft internal advice on aspect ${i + 1}`);
  const names = ["Receive", "Check", "Decide", "Close", ...side];
  const activities = names.map((name, id) => ({
    name, count: id < 4 ? 100 : 2 + id, start_count: id === 0 ? 100 : 0, end_count: id === 3 ? 100 : 0,
  }));
  const edges = [
    {source: 0, target: 1, count: 60}, {source: 1, target: 2, count: 60}, {source: 2, target: 3, count: 100},
    ...side.flatMap((_, i) => [{source: 0, target: 4 + i, count: 2 + i}, {source: 4 + i, target: 2, count: 2 + i}]),
  ];
  const variants = [
    {activities: [0, 1, 2, 3], count: 60},
    ...side.map((_, i) => ({activities: [0, 4 + i, 2, 3], count: 2 + i})),
  ];
  return {dataset: "t", trace_count: 100, event_count: 400, activities, edges, variants} as unknown as MineraExport;
}

function rows(data: MineraExport) {
  const layout = computeLayout(data);
  const byY = new Map<number, string[]>();
  for (const node of layout.nodes) byY.set(node.y, [...(byY.get(node.y) ?? []), node.name]);
  return {layout, rows: [...byY.entries()].sort((a, b) => a[0] - b[0]).map(([, names]) => names)};
}

describe("a process map row far wider than the rest wraps (round LB)", () => {
  it("moves the rarest activities of the wide row to a row of their own", () => {
    const {layout, rows: layered} = rows(wide());
    expect(Math.max(...layered.map((row) => row.length))).toBeLessThanOrEqual(7);
    // The main step stays in the first of the two rows, the rarest drafts go below it.
    const checkRow = layered.findIndex((row) => row.includes("Check"));
    const rarest = layered.findIndex((row) => row.includes("Draft internal advice on aspect 1"));
    expect(rarest).toBe(checkRow + 1);
    // Wider than high no more than about three to one.
    expect(layout.fit.w / layout.fit.h).toBeLessThan(3.2);
    // No path between the two rows became rework, and every path still runs downwards.
    expect(layout.edges.filter((edge) => edge.back)).toEqual([]);
    const y = new Map([...layout.nodes.map((node) => [node.id, node.y] as const), ...layout.terminals.map((t) => [t.id, t.y] as const)]);
    for (const edge of layout.edges) expect(y.get(edge.target)!).toBeGreaterThan(y.get(edge.source)!);
  });
  it("leaves maps without one dominating row as they were", () => {
    const narrow = wide();
    narrow.edges = narrow.edges.filter((edge) => edge.source < 6 && edge.target < 6);
    narrow.activities = narrow.activities.slice(0, 6);
    narrow.variants = narrow.variants.filter((variant) => variant.activities.every((id) => id < 6));
    const {rows: layered} = rows(narrow);
    expect(layered.find((row) => row.includes("Check"))).toEqual(expect.arrayContaining(["Check", "Draft internal advice on aspect 1", "Draft internal advice on aspect 2"]));
  });
});

describe("start and end filters from the map (round LB)", () => {
  const data = wide();
  const source = (onFilter: MapDetailsSource["onFilter"]): MapDetailsSource => ({
    activity: (id) => activityDetails(data, id), path: (a, b) => pathDetails(data, data, a, b), onFilter,
  });
  it("offers keeping or removing the cases that start or end with the activity", () => {
    const onFilter = vi.fn();
    const start = renderToStaticMarkup(createElement(DetailsCard, {picked: {kind: "edge", source: START, target: 0}, source: source(onFilter), onClose: () => {}}));
    expect(start).toContain("Keep cases that start here");
    expect(start).toContain("Remove cases that start here");
    expect(start).not.toContain("with this path");
    const end = renderToStaticMarkup(createElement(DetailsCard, {picked: {kind: "edge", source: 3, target: END}, source: source(onFilter), onClose: () => {}}));
    expect(end).toContain("Keep cases that end here");
    // Without a log to filter, none.
    expect(renderToStaticMarkup(createElement(DetailsCard, {picked: {kind: "edge", source: START, target: 0}, source: source(undefined), onClose: () => {}}))).not.toContain("Keep cases");
  });
});

describe("a model that cannot be aligned offers the way on (round LB)", () => {
  it("shows buttons for token replay and the Inductive Miner's model", async () => {
    const { AlignmentNotice } = await import("../src/components/Conformance");
    const both = renderToStaticMarkup(createElement(AlignmentNotice, {minerName: "Heuristic Miner", exhausted: true, timeLimitReached: false,
      alternatives: {tokenReplay: () => {}, inductive: () => {}}}));
    expect(both).toContain("Check this model with token replay");
    expect(both).toContain("Align the Inductive Miner&#x27;s model");
    const own = renderToStaticMarkup(createElement(AlignmentNotice, {minerName: "Inductive Miner", exhausted: true, alternatives: {tokenReplay: () => {}}}));
    expect(own).not.toContain("Align the Inductive");
    expect(renderToStaticMarkup(createElement(AlignmentNotice, {minerName: "Alpha Miner", exhausted: false}))).not.toContain("<button");
  });
});
