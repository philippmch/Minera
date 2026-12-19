import { describe, expect, it } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { LiveSourceHandback } from "../src/app-logic";
import { ocelPreparationSummary, preparedOcelFile, type OcelPreparationRun, type OcelPreparedTable } from "../src/ocel-preparation";
import { OcelPreparationWorkspace } from "../src/components/OcelPreparationWorkspace";

const rows = (count: number): OcelPreparedTable => ({ columns: ["position"], count, rowAt: (index) => [index] });
const output = (position: number, events: number, objects: number, links = 0, central?: string) => ({
  position, ...(central === undefined ? {} : { central_object: central }), log: {}, open_log: { events: [], objects: [] },
  tables: { events: rows(events), objects: rows(objects), object_links: rows(links) },
});
const run = (method: OcelPreparationRun["method"], extra: Partial<OcelPreparationRun> = {}): OcelPreparationRun => ({
  method, variant: "OBJECT_TYPES", source: { name: "order.jsonocel", size: 1, sha256: "" }, raw: "", report_json: "{}", outputs: [], ...extra,
});

describe("the object-centric Prepare result says what it did", () => {
  it("counts what a filter kept against the whole log", () => {
    const filtered = run("filter", { outputs: [output(0, 6514, 2000)] });
    expect(ocelPreparationSummary(filtered, { events: 22367, objects: 11484 })).toEqual({
      headline: "Kept 6,514 of 22,367 events and 2,000 of 11,484 objects.", openLabel: "Open the filtered log", saveLabel: "Save as OCEL 2.0 JSON" });
    expect(ocelPreparationSummary(filtered).headline).toBe("Kept 6,514 events and 2,000 objects.");
    expect(ocelPreparationSummary(run("filter", { outputs: [output(0, 0, 0)] })).headline).toMatch(/^Nothing matches this filter/);
  });

  it("names the parts of a split and says when only the first are shown", () => {
    const parts = run("split", { variant: "CONNECTED_COMPONENTS", outputs: [output(0, 10, 4), output(1, 3, 2)],
      result: { family: "OCEL_SPLIT", variant: "CONNECTED_COMPONENTS", candidate_count: 2, returned_count: 2, truncated: false, logs: [] } });
    expect(ocelPreparationSummary(parts).headline).toBe("2 separate parts: groups of objects that never share an event. Pick one to open.");
    const around = run("split", { variant: "ANCESTORS_DESCENDANTS", query: "variant=ancestors_descendants&object_type=orders&max_objects=1",
      outputs: [output(0, 12, 5, 0, "o1")],
      result: { family: "OCEL_SPLIT", variant: "ANCESTORS_DESCENDANTS", candidate_count: 2000, returned_count: 1, truncated: true, logs: [] } });
    expect(ocelPreparationSummary(around).headline).toBe("1 part, one around each orders object with the objects before and after it. Showing the first 1 of 2,000. Pick one to open.");
    expect(preparedOcelFile(around).name).toBe("order (around o1).json");
    expect(preparedOcelFile(parts, 1).name).toBe("order (part 2).json");
  });

  it("names a flattened log after its object type, as the object type logs are", () => {
    const flat = run("flatten", { query: "object_type=orders", raw: "<log/>", flattened: { cases: rows(2000), events: rows(6514) } });
    expect(ocelPreparationSummary(flat)).toEqual({ headline: "2,000 cases, one for each orders object, with 6,514 events.", openLabel: "Open as an event log", saveLabel: "Save as XES" });
    expect(preparedOcelFile(flat).name).toBe("order (orders).xes");
    expect(preparedOcelFile(run("filter", { outputs: [output(0, 1, 1)] })).name).toBe("order (filtered).json");
    expect(ocelPreparationSummary(run("enrich", { outputs: [output(0, 5, 4, 7)] })).headline).toBe("Added the relations between objects: the log now has 7 relations between its 4 objects.");
  });

  it("offers plain choices, the exact filters grouped apart, and a button named for the step", () => {
    const html = renderToStaticMarkup(createElement(OcelPreparationWorkspace, { file: new File(["{}"], "order.jsonocel"), busy: false, objectTypes: ["orders"], onOpen: () => {} }));
    expect(html).toContain("Filter the log");
    expect(html).toContain('<optgroup label="Exact values (typed JSON)">');
    expect(html).toContain("Split into parts");
    expect(html).not.toContain("binds the source bytes by SHA-256");
    expect(html).not.toContain("Run OCEL preparation");
  });
});

describe("a previous log the backend let go", () => {
  it("is not handed back, and the app is told", async () => {
    const restored: string[] = []; let gone = 0;
    await expect(new LiveSourceHandback().handback("4", Promise.resolve({ confirmed: true, canceled: true, activeSourceId: null }),
      (id) => restored.push(id), () => { gone += 1; })).resolves.toBe(false);
    expect(restored).toEqual([]); expect(gone).toBe(1);
    // A backend that still holds it hands it back; another source or an unconfirmed cancel neither restores nor says gone.
    await expect(new LiveSourceHandback().handback("4", Promise.resolve({ confirmed: true, canceled: true, activeSourceId: "4" }), (id) => restored.push(id), () => { gone += 1; })).resolves.toBe(true);
    await new LiveSourceHandback().handback("4", Promise.resolve({ confirmed: true, canceled: false, activeSourceId: "5" }), (id) => restored.push(id), () => { gone += 1; });
    await new LiveSourceHandback().handback("4", Promise.resolve({ confirmed: false }), (id) => restored.push(id), () => { gone += 1; });
    expect(restored).toEqual(["4"]); expect(gone).toBe(1);
  });
});
