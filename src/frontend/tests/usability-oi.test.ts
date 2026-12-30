import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { requestOcelFlatten } from "../src/api";
import { OcelGraphModel } from "../src/components/OcelGraphModel";
import { keptUpload } from "../src/kept-uploads";
import { computeOcelGraphLayout, ocelGraphRelations, type OtgGraphData } from "../src/ocel-graph-layout";
import { objectTypeLogFile } from "../src/ocel-object-type-log";

afterEach(() => { vi.unstubAllGlobals(); });

const TYPES = ["customers", "employees", "items", "orders", "packages", "products"];
/** Six object types, every two of them related in several ways, as an order process has them. */
function relations(): OtgGraphData {
  const edges: Array<Record<string, unknown>> = [];
  TYPES.forEach((source, i) => TYPES.forEach((target, j) => {
    if (i <= j) edges.push({ source_type: source, target_type: target, relation: "object_interaction", frequency: 1234567 + i * 1000 + j });
    if (i < j) edges.push({ source_type: source, target_type: target, relation: "object_cobirth", frequency: 10 + j });
  }));
  edges.push({ source_type: "orders", target_type: "items", relation: "object_descendants", frequency: 39031 });
  return { object_types: TYPES, edges };
}

describe("the graph of relations between object types", () => {
  it("names the relations with how many pairs of types each links", () => {
    expect(ocelGraphRelations(relations())).toEqual([
      { relation: "object_interaction", pairs: 21 },
      { relation: "object_cobirth", pairs: 15 },
      { relation: "object_descendants", pairs: 1 },
    ]);
  });

  it("stands around an oval with one relation, whose numbers cover neither each other nor a type", () => {
    const layout = computeOcelGraphLayout(relations(), { kind: "otg", around: true, relation: "object_interaction" });
    expect(layout.edges).toHaveLength(21);
    expect(layout.edges.every((edge) => edge.labelPlaced)).toBe(true);
    expect(layout.edges[0].frequencyText).toBe("1,239,572");
    const labels = layout.edges.map((edge) => ({ x: edge.label.x, y: edge.label.y, w: edge.frequencyText.length * 6, h: 11 }));
    const boxes = layout.nodes.map(({ x, y, w, h }) => ({ x, y, w, h }));
    const cover = (a: typeof labels[number], b: typeof labels[number]) => Math.abs(a.x - b.x) < (a.w + b.w) / 2 && Math.abs(a.y - b.y) < (a.h + b.h) / 2;
    const covered = labels.flatMap((label, i) => [...labels.slice(i + 1), ...boxes].filter((other) => cover(label, other)));
    expect(covered).toEqual([]);
    for (const label of labels) {
      expect(label.x - label.w / 2).toBeGreaterThan(layout.fit.x);
      expect(label.y - label.h / 2).toBeGreaterThan(layout.fit.y);
      expect(label.x + label.w / 2).toBeLessThan(layout.fit.x + layout.fit.w);
      expect(label.y + label.h / 2).toBeLessThan(layout.fit.y + layout.fit.h);
    }
  });

  it("writes several relations of one pair under each other", () => {
    const layout = computeOcelGraphLayout(relations(), { kind: "otg", around: true });
    const pair = layout.edges.filter((edge) => edge.sourceName === "customers" && edge.targetName === "orders");
    expect(pair).toHaveLength(2);
    expect(pair[0].path).toBe(pair[1].path);
    expect(pair[1].label.y - pair[0].label.y).toBe(13);
  });

  it("opens with the relation most types have, and with all of them where there are few", () => {
    const graph = renderToStaticMarkup(createElement(OcelGraphModel, { result: relations(), kind: "otg" }));
    expect(graph).toContain('<option value="object_interaction" selected="">interact (21)</option>');
    expect(graph).toContain(">1,239,572</text>");
    expect(graph).not.toContain("start together: ");
    const few = { object_types: ["a", "b"], edges: (relations().edges as Array<Record<string, unknown>>).slice(0, 2).map((edge, i) => ({ ...edge, relation: i ? "object_cobirth" : "object_interaction" })) };
    const small = renderToStaticMarkup(createElement(OcelGraphModel, { result: few, kind: "otg" }));
    expect(small).toContain('<option value="" selected="">all relations</option>');
    expect(small).toContain("start together: ");
  });
});

describe("one kind of object as a log", () => {
  it("is opened by the name the backend keeps it under", async () => {
    const asked: string[] = [];
    vi.stubGlobal("fetch", vi.fn(async (url: string) => {
      asked.push(url);
      return new Response("<log></log>", { headers: { "Content-Type": "application/xml", ...(url.includes("keep=true") ? { "X-Minera-Kept-Upload": "kept-7" } : {}) } });
    }));
    const log = await objectTypeLogFile(new File(["{}"], "shop.csv"), "items");
    expect(log.name).toBe("shop (items).xes");
    expect(await log.text()).toBe("<log></log>");
    expect(keptUpload(log)).toBe("kept-7");
    // Asked for by itself, it is a file like any other.
    expect(keptUpload(await requestOcelFlatten(new File(["{}"], "shop.csv"), { object_type: "items" }))).toBeUndefined();
    expect(asked).toEqual(["/api/ocel/flatten?object_type=items&keep=true&values_over_time=true&related_objects=true", "/api/ocel/flatten?object_type=items"]);
  });
});
