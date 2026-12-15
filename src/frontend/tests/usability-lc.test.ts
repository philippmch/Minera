import { describe, expect, it } from "vitest";
import { computeTreeLayout, type TreeLayout } from "../src/tree-layout";
import { type MineraExport, type ProcessTreeNode } from "../src/types";

const leaf = (activity: number): ProcessTreeNode => ({ operator: "activity", activity });
const tau = (): ProcessTreeNode => ({ operator: "tau" });

function data(count: number): MineraExport {
  return {
    dataset: "t", trace_count: 1, event_count: 1, edges: [], variants: [],
    activities: Array.from({ length: count }, (_, id) => ({
      name: `T${String(id).padStart(2, "0")} Check document X request unlicensed`, count: 1, start_count: 0, end_count: 0,
    })),
  } as unknown as MineraExport;
}

// A staircase as the Inductive Miner builds for a long process: each
// sequence holds a step (or a skippable one) and the rest of the process.
function staircase(steps: number): ProcessTreeNode {
  let rest: ProcessTreeNode = leaf(steps - 1);
  for (let step = steps - 2; step >= 0; step--) {
    const first = step % 3 === 0 ? { operator: "exclusive", children: [tau(), leaf(step)] } as ProcessTreeNode : leaf(step);
    rest = { operator: "sequence", children: [first, rest] };
  }
  return rest;
}

function rows(layout: TreeLayout) {
  const byY = new Map<number, TreeLayout["nodes"]>();
  for (const node of layout.nodes) byY.set(node.y, [...(byY.get(node.y) ?? []), node]);
  return [...byY.values()];
}

describe("the process tree packs its subtrees (round LC)", () => {
  it("lays a deep tree out narrower than all its leaves side by side", () => {
    const layout = computeTreeLayout(staircase(24), data(24));
    const leaves = layout.nodes.filter((node) => node.kind !== "operator");
    const sideBySide = leaves.reduce((sum, node) => sum + node.w + 26, 0);
    // A binary staircase still runs diagonally (each step half a box to the
    // right); before, every leaf had a column of its own.
    expect(layout.fit.w).toBeLessThan(sideBySide * 0.6);
  });

  it("keeps nodes of one row apart and siblings in their order", () => {
    const tree: ProcessTreeNode = {
      operator: "parallel",
      children: [staircase(6), { operator: "loop", children: [leaf(6), tau()] }, staircase(5), leaf(7)],
    };
    const layout = computeTreeLayout(tree, data(8));
    for (const row of rows(layout)) {
      const sorted = [...row].sort((a, b) => a.x - b.x);
      for (let i = 1; i < sorted.length; i++)
        expect(sorted[i].x - sorted[i].w / 2).toBeGreaterThanOrEqual(sorted[i - 1].x + sorted[i - 1].w / 2 + 25);
    }
    // The root sits between its first and last child, above them.
    const byId = new Map(layout.nodes.map((node) => [node.id, node]));
    const root = layout.nodes.find((node) => node.y === Math.min(...layout.nodes.map((n) => n.y)))!;
    const children = layout.edges.filter((edge) => edge.key.startsWith(`${root.id}-`))
      .map((edge) => byId.get(Number(edge.key.split("-")[1]))!);
    expect(children).toHaveLength(4);
    for (let i = 1; i < children.length; i++) expect(children[i].x).toBeGreaterThan(children[i - 1].x);
    expect(root.x).toBeCloseTo((children[0].x + children[3].x) / 2, 5);
    // The loop's redo branch is still drawn dashed.
    expect(layout.edges.filter((edge) => edge.redo)).toHaveLength(1);
  });
});
