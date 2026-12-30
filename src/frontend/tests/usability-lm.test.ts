import { describe, expect, it } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { computeOcelGraphLayout, type EtotGraphData } from "../src/ocel-graph-layout";
import { comparisonSummary, playoutCounts, shortList } from "../src/ocel-execution-summary";
import { isOcelXmlHead, isSqliteHead, openableLogFile } from "../src/opened-log-file";
import { OcelIoWorkspace } from "../src/components/OcelIoWorkspace";
import { OcelExecutionWorkspace } from "../src/components/OcelExecutionWorkspace";
import { OcelPreparationWorkspace } from "../src/components/OcelPreparationWorkspace";
import type { OcelConformanceResult, OcelPlayoutResult } from "../src/types";

// The order simulation's event-to-object-type graph: eleven activities, three object types.
const orders = (): EtotGraphData => ({
  activities: ["confirm order", "create package", "failed delivery", "item out of stock", "package delivered",
    "pay order", "payment reminder", "pick item", "place order", "reorder item", "send package"],
  object_types: ["items", "orders", "packages"],
  edges: [
    { activity: "confirm order", object_type: "orders", frequency: 2000 },
    { activity: "pay order", object_type: "orders", frequency: 2000 },
    { activity: "payment reminder", object_type: "orders", frequency: 514 },
    { activity: "place order", object_type: "orders", frequency: 2000 },
    { activity: "place order", object_type: "items", frequency: 8159 },
    { activity: "pick item", object_type: "items", frequency: 8159 },
    { activity: "item out of stock", object_type: "items", frequency: 1664 },
    { activity: "reorder item", object_type: "items", frequency: 1664 },
    { activity: "create package", object_type: "items", frequency: 8159 },
    { activity: "create package", object_type: "packages", frequency: 1325 },
    { activity: "send package", object_type: "packages", frequency: 1325 },
    { activity: "failed delivery", object_type: "packages", frequency: 391 },
    { activity: "package delivered", object_type: "packages", frequency: 1325 },
  ],
} as unknown as EtotGraphData);

describe("event-to-object-type graph with many activities", () => {
  it("left to right is a column of activities beside the object types, not one long row", () => {
    const layout = computeOcelGraphLayout(orders(), { kind: "etot", rankDirection: "LR" });
    const activities = layout.nodes.filter((node) => node.kind === "activity");
    expect(new Set(activities.map((node) => node.x)).size).toBe(1);
    expect(layout.fit.h).toBeGreaterThan(layout.fit.w);
    // About 64 px a row, not the 90 px a row of side-by-side boxes takes.
    expect(layout.fit.h).toBeLessThan(11 * 70 + 120);
  });

  it("puts each activity next to the object type it mostly involves", () => {
    const layout = computeOcelGraphLayout(orders(), { kind: "etot", rankDirection: "LR" });
    const y = (name: string) => layout.nodes.find((node) => node.name === name)!.y;
    const ordered = ["orders", "packages", "items"].sort((a, b) => y(a) - y(b));
    // Every activity of only one type lies nearer that type than the other types do.
    for (const [activity, type] of [["pay order", "orders"], ["pick item", "items"], ["send package", "packages"]]) {
      const nearest = ordered.reduce((best, t) => Math.abs(y(t) - y(activity)) < Math.abs(y(best) - y(activity)) ? t : best);
      expect(nearest).toBe(type);
    }
  });

  it("keeps the counts of edges leaving one activity apart", () => {
    const layout = computeOcelGraphLayout(orders(), { kind: "etot", rankDirection: "LR" });
    const fromPlace = layout.edges.filter((edge) => edge.sourceName === "place order" || edge.sourceName === "create package");
    for (const a of fromPlace) for (const b of fromPlace)
      if (a !== b && a.source === b.source) expect(Math.abs(a.label.y - b.label.y)).toBeGreaterThanOrEqual(13);
  });

  it("stays deterministic whatever order the edges come in", () => {
    const reversed = orders();
    (reversed.edges as unknown[]).reverse();
    expect(computeOcelGraphLayout(reversed, { kind: "etot", rankDirection: "LR" }))
      .toEqual(computeOcelGraphLayout(orders(), { kind: "etot", rankDirection: "LR" }));
  });
});

describe("comparing two object-centric logs in plain words", () => {
  it("lists what only the other log and only this log have", () => {
    const run = { family: "OCEL_CONFORMANCE", variant: "ocdfg", result: {
      fitness: 0.3125, missing_activities: ["Insert Invoice"], additional_activities: ["assign recruiter", "send rejection"],
      missing_flows: [["Insert Invoice", "Insert Payment"]], additional_flows: [], non_conforming_activities_in_measure: ["x"],
    } } as unknown as OcelConformanceResult;
    const summary = comparisonSummary(run);
    expect(summary.fitness).toBe(0.3125);
    expect(summary.onlyOther).toEqual([
      { label: "Activities", items: ["Insert Invoice"] },
      { label: "Flows between activities", items: ["Insert Invoice → Insert Payment"] },
    ]);
    expect(summary.onlyHere).toEqual([{ label: "Activities", items: ["assign recruiter", "send rejection"] }]);
  });

  it("names object-type relations and activity-type links", () => {
    const otg = comparisonSummary({ family: "OCEL_CONFORMANCE", variant: "otg", result: {
      fitness: 1, missing_edges: [["Invoice", "object_descendants", "Payment"]] } } as unknown as OcelConformanceResult);
    expect(otg.onlyOther).toEqual([{ label: "Relations between object types", items: ["Invoice descendant Payment"] }]);
    const etot = comparisonSummary({ family: "OCEL_CONFORMANCE", variant: "etot", result: {
      fitness: 1, additional_edges: [["assign vacancy", "applications"]] } } as unknown as OcelConformanceResult);
    expect(etot.onlyHere).toEqual([{ label: "Activities involving an object type", items: ["assign vacancy with applications"] }]);
  });

  it("shortens long lists", () => {
    expect(shortList(["a"])).toBe("a");
    expect(shortList(["a", "b"])).toBe("a and b");
    expect(shortList(["a", "b", "c", "d", "e", "f", "g", "h"])).toBe("a, b, c, d, e, f and 2 more");
  });

  it("counts a simulated log's events and objects", () => {
    const result = { family: "OCEL_PLAYOUT", log: { "ocel:events": { e1: {}, e2: {} }, "ocel:objects": { o1: {} } } } as unknown as OcelPlayoutResult;
    expect(playoutCounts(result)).toEqual({ events: 2, objects: 1 });
  });

  it("offers the two choices first and folds the expert settings", () => {
    const html = renderToStaticMarkup(createElement(OcelExecutionWorkspace, { file: null, busy: false, onOpen: () => {} }));
    expect(html).toContain("Compare with another log");
    expect(html).toContain("Simulate a log");
    expect(html).toContain("The other object-centric log");
    expect(html.indexOf("Advanced comparison settings")).toBeLessThan(html.indexOf("Alpha weight"));
  });
});

describe("saving an object-centric log", () => {
  it("offers one button per format when a log is open", () => {
    const file = new File(["{}"], "orders.jsonocel");
    const html = renderToStaticMarkup(createElement(OcelIoWorkspace, { file, busy: false, onOpen: () => {}, initialMode: "export" }));
    for (const label of ["OCEL 2.0 JSON", "OCEL 2.0 XML", "OCEL 2.0 SQLite", "OCEL 1.0 JSON", "OCEL 1.0 XML", "CSV, events and objects"])
      expect(html).toContain(`>${label}</button>`);
    expect(html).toContain("Import a file, or export with your own options");
  });

  it("keeps the import form in front without an open log", () => {
    const html = renderToStaticMarkup(createElement(OcelIoWorkspace, { file: null, busy: false, onOpen: () => {} }));
    expect(html).not.toContain("Save this log in another format");
    expect(html).toContain("OCEL import file");
  });
});

describe("opening OCEL files under other extensions", () => {
  it("tells OCEL XML from XES by its content", () => {
    expect(isOcelXmlHead('<?xml version="1.0"?><log><object-types><object-type name="Invoice">')).toBe(true);
    expect(isOcelXmlHead('<log>\n<global scope="event"/>\n<global scope="object"/>\n<global scope="log"><list key="attribute-names">')).toBe(true);
    expect(isOcelXmlHead('<log xes.version="1.0"><global scope="event"><string key="concept:name"/></global><trace>')).toBe(false);
  });

  it("recognises a SQLite database by its header", () => {
    expect(isSqliteHead(new TextEncoder().encode("SQLite format 3\0rest"))).toBe(true);
    expect(isSqliteHead(new TextEncoder().encode("case,activity,time"))).toBe(false);
  });

  it("opens an XES saved as .xml as it is", async () => {
    const file = new File(['<log xes.version="1.0"><trace><string key="concept:name" value="1"/></trace></log>'], "log.xml");
    expect(await openableLogFile(file)).toBe(file);
  });
});

describe("preparing an object-centric log", () => {
  it("lists the log's object types to tick instead of a JSON list", () => {
    const file = new File(["{}"], "orders.jsonocel");
    const html = renderToStaticMarkup(createElement(OcelPreparationWorkspace, { file, busy: false, objectTypes: ["items", "orders"], onOpen: () => {} }));
    expect(html).toContain('type="checkbox"');
    expect(html).toContain(">orders</label>");
    expect(html).not.toContain("Object types JSON list");
    const unknown = renderToStaticMarkup(createElement(OcelPreparationWorkspace, { file, busy: false, onOpen: () => {} }));
    expect(unknown).toContain("Kinds of objects, one per line");
  });
});
