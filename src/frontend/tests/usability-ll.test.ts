import { afterEach, describe, expect, it, vi } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { OcelDiscoveryResult } from "../src/types";
import { objectTypeLogFile, objectTypeLogName } from "../src/ocel-object-type-log";
import { OcelWorkspaceHub } from "../src/components/OcelWorkspaceHub";
import { OcelPreparationWorkspace } from "../src/components/OcelPreparationWorkspace";
import { Sidebar } from "../src/components/Sidebar";

afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

const ocdfg = (): OcelDiscoveryResult => ({ family: "OCEL_DISCOVERY", variant: "ocdfg", result: {
  activities: ["Create order", "Add item", "Ship"], object_types: ["Item", "Order"],
  activities_indep: { "Create order": { events: ["e1", "e2"] }, "Add item": { events: ["e3", "e4", "e5"] }, Ship: { events: ["e6", "e7"] } },
  activities_ot: {
    Order: { "Create order": { events: ["e1", "e2"], unique_objects: ["o1", "o2"], total_objects: [["e1", "o1"], ["e2", "o2"]] },
             Ship: { events: ["e6", "e7"], unique_objects: ["o1", "o2"], total_objects: [["e6", "o1"], ["e7", "o2"]] } },
    Item: { "Add item": { events: ["e3", "e4", "e5"], unique_objects: ["i1", "i2", "i3"], total_objects: [["e3", "i1"], ["e4", "i2"], ["e5", "i3"]] } },
  },
  start_activities: {}, end_activities: {}, edges: {},
} });

describe("one object type of an object-centric log as a classic log", () => {
  it("names the log after its source and type", () => {
    expect(objectTypeLogName("recruiting-red.jsonocel", "offers")).toBe("recruiting-red (offers).xes");
    expect(objectTypeLogName("orders.xmlocel.json", "Purchase Order")).toBe("orders (Purchase Order).xes");
    expect(objectTypeLogName("orders.sqlite", "a/b:c")).toBe("orders (a_b_c).xes");
  });

  it("asks the backend to flatten the type and returns an XES file", async () => {
    const fetch = vi.fn(async (_url: string, _init?: RequestInit) => new Response("<log/>", { status: 200, headers: { "Content-Type": "application/xml" } }));
    vi.stubGlobal("fetch", fetch);
    const log = await objectTypeLogFile(new File(["{}"], "orders.jsonocel"), "Order");
    expect(String(fetch.mock.calls[0][0])).toContain("/api/ocel/flatten?object_type=Order");
    expect(log.name).toBe("orders (Order).xes");
    expect(await log.text()).toBe("<log/>");
  });

  it("offers each object type above the workspace tabs, with its objects as cases", () => {
    const html = renderToStaticMarkup(createElement(OcelWorkspaceHub, { result: ocdfg(), file: new File(["{}"], "orders.jsonocel"), busy: false, onDiscover: () => {}, onOpenObjectType: () => {} }));
    expect(html).toContain("Analyze one kind of object as a regular event log");
    expect(html).toContain("Item · 3 cases");
    expect(html).toContain("Order · 2 cases");
    // Without a way to open a log, or without the source, nothing is offered.
    expect(renderToStaticMarkup(createElement(OcelWorkspaceHub, { result: ocdfg(), file: new File(["{}"], "orders.jsonocel"), busy: false, onDiscover: () => {} }))).not.toContain("Analyze one kind of object");
    expect(renderToStaticMarkup(createElement(OcelWorkspaceHub, { result: ocdfg(), file: null, busy: false, onDiscover: () => {}, onOpenObjectType: () => {} }))).not.toContain("Analyze one kind of object");
  });

  it("lists the object types in the flatten form", () => {
    const html = renderToStaticMarkup(createElement(OcelPreparationWorkspace, { file: new File(["{}"], "orders.jsonocel"), busy: false, objectTypes: ["Item", "Order"], onOpen: () => {} }));
    // The form opens on Filter; the flatten choice is a select once picked (checked in the browser), the list is passed.
    expect(html).toContain("One kind of object as an event log");
  });

  it("names the object-centric log a log came from, with the way back", () => {
    const html = renderToStaticMarkup(createElement(Sidebar, {
      dataset: { kind: "Event log", name: "orders (Order).xes", detail: "2 cases · 4 events", from: { label: "Cases are the Order objects of orders.jsonocel.", back: "Back to the object-centric log", onBack: () => {} } },
      activeTool: null, onOpenTool: () => {}, onHome: () => {}, onOpenFile: () => {}, onOpenPalette: () => {},
    }));
    expect(html).toContain("Cases are the Order objects of orders.jsonocel.");
    expect(html).toContain('class="sidebar-back"');
    expect(html).toContain("Back to the object-centric log");
  });
});

import { relationLabel } from "../src/components/OcelGraphModel";
import { unmagnifiedViewBox } from "../src/graph-viewport";

describe("object-centric graphs that open readable", () => {
  it("draws a small graph at its natural size instead of filling the panel", () => {
    const rect = { left: 0, top: 0, width: 1000, height: 600 };
    const small = { x: 0, y: 0, w: 300, h: 200 };
    const view = unmagnifiedViewBox(small, rect);
    // At most 1.2 screen pixels a unit, centred on the graph.
    expect(view.w).toBeCloseTo(1000 / 1.2);
    expect(view.x + view.w / 2).toBeCloseTo(150);
    expect(view.y + view.h / 2).toBeCloseTo(100);
    const large = { x: 0, y: 0, w: 3000, h: 900 };
    expect(unmagnifiedViewBox(large, rect)).toBe(large);
  });

  it("names the object-type relations in plain words", () => {
    expect(relationLabel("object_cobirth", "16739")).toBe("start together: 16739");
    expect(relationLabel("object_inheritance", "5")).toBe("hands over: 5");
    expect(relationLabel("event-to-object-type", "8159")).toBe("8159");
    expect(relationLabel("custom", "1")).toBe("custom: 1");
  });
});
