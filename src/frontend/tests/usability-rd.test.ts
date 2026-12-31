// Round RD: the tool pages begin with what somebody wants to do, and a picked file that was saved again is not told as a stopped server.
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { evaluateEmd } from "../src/api";
import { BACKEND_UNREACHABLE, backendFetch, requestFailure } from "../src/backend-fetch";
import { ChangedFileError, changedFile, openingFailure, sentFiles } from "../src/changed-file";
import { methodModel } from "../src/components/Conformance";
import { ModelGraph } from "../src/components/ModelGraph";
import { OcelIoWorkspace } from "../src/components/OcelIoWorkspace";
import { cubeTitle } from "../src/components/ProcessCubeWorkspace";
import { CONVERSION_GOALS, CONVERSIONS, SimpleConversion, simplerNetText } from "../src/components/SimpleConversion";
import { LONGEST_WAY, SimplePlayout, simplePlayoutForm } from "../src/components/SimplePlayout";
import { ToolShortcut } from "../src/components/ToolShortcut";
import { DISCOVERY_WAYS, INDUCTIVE_WAYS, WORKFLOW_WAYS } from "../src/discovery-ways";
import { MINER_GROUPS } from "../src/miners";
import { modelKind, modelNet } from "../src/model-to-net";
import { EVERYDAY_TOOLS, REFERENCE_TOOLS, toolById } from "../src/tools";

const file = (name: string, text = "x") => new File([text], name);
/** A picked file that another program has saved since: the browser gives none of it out. */
const changed = (name: string): File => {
  const made = file(name);
  const refuse = () => Promise.reject(new DOMException("The requested file could not be read, typically due to permission problems that have occurred after a reference to a file was acquired.", "NotReadableError"));
  Object.defineProperty(made, "slice", { value: () => ({ arrayBuffer: refuse, text: refuse }) });
  return made;
};
afterEach(() => { vi.unstubAllGlobals(); });

describe("a file saved again since it was picked", () => {
  const gone = () => vi.stubGlobal("fetch", vi.fn(async () => { throw new TypeError("Failed to fetch"); }));
  it("is named where a request that sends it fails", async () => {
    gone();
    const request = backendFetch("/api/align-models", { method: "POST", body: changed("orders.csv") });
    await expect(request).rejects.toThrow("“orders.csv” was saved again, renamed or moved since you chose it. Choose it again.");
    await expect(request).rejects.toBeInstanceOf(ChangedFileError);
  });
  it("leaves a stopped server what it is", async () => {
    gone();
    await expect(backendFetch("/api/align-models", { method: "POST", body: file("orders.csv") })).rejects.toThrow(BACKEND_UNREACHABLE);
    await expect(backendFetch("/api/overview")).rejects.toThrow(BACKEND_UNREACHABLE);
    await expect(evaluateEmd(file("other.csv"))).rejects.toThrow(BACKEND_UNREACHABLE);
  });
  it("reaches the person through the calls that word failures themselves", () => {
    const cause = new ChangedFileError("orders.csv");
    expect(requestFailure(cause)).toBe(cause);
    expect(requestFailure(new TypeError("Failed to fetch")).message).toBe(BACKEND_UNREACHABLE);
  });
  it("is found among all files a form sends", async () => {
    const form = new FormData();
    form.append("miner", "alpha"); form.append("log", file("log.csv")); form.append("model", file("model.pnml"));
    expect(sentFiles(form).map((entry) => (entry as File).name)).toEqual(["log.csv", "model.pnml"]);
    expect(sentFiles("text")).toEqual([]);
    expect(await changedFile(sentFiles(form))).toBeUndefined();
    expect((await changedFile([file("log.csv"), changed("model.pnml")]))?.fileName).toBe("model.pnml");
  });
  it("is told when the log is opened, and no other failure becomes it", async () => {
    const unreadable = new DOMException("The requested file could not be read, typically due to permission problems", "NotReadableError") as unknown as Error;
    expect((await openingFailure(unreadable, changed("orders.csv"))).message).toContain("“orders.csv” was saved again");
    expect(await openingFailure(unreadable, file("orders.csv"))).toBe(unreadable);
    const other = new Error("no column holds the case");
    expect(await openingFailure(other, changed("orders.csv"))).toBe(other);
  });
});

describe("the first page of a tool", () => {
  it("offers its ways in words, each standing for a miner of Process models", () => {
    for (const { id } of [...WORKFLOW_WAYS, ...INDUCTIVE_WAYS]) {
      const { group, variant } = DISCOVERY_WAYS[id];
      expect(MINER_GROUPS.find((entry) => entry.id === group)?.variants.map((entry) => entry.id), id).toContain(variant);
    }
    const html = renderToStaticMarkup(createElement(ToolShortcut, { title: "Find a model", children: "Text", file: file("a.csv"), ways: INDUCTIVE_WAYS, action: "Find the model", onOpen: () => {} }));
    expect(html).toContain("Every case fits");
    expect(html.match(/type="radio"/g)).toHaveLength(3);
    expect(html.match(/checked=""/g)).toHaveLength(1);
  });
  it("says what is taken where no model is chosen", () => {
    const html = renderToStaticMarkup(createElement(ToolShortcut, { title: "Check", children: "Text", file: null, model: "optional", without: "the main paths are taken", action: "Check", onOpen: () => {} }));
    expect(html).toContain("without one, the main paths are taken");
    expect(html).not.toContain("tool-ways");
  });
  it("keeps the tools with a workbench only apart from the everyday ones", () => {
    for (const id of ["active-source", "saved-structures", "graph-alignment", "tree-alignment", "anti-multi"] as const) expect(REFERENCE_TOOLS).toContain(toolById(id));
    for (const id of ["token-replay", "petri-alignment", "ocel-io", "acquisition", "process-cube", "tree-generation"] as const) expect(EVERYDAY_TOOLS).toContain(toolById(id));
  });
  it("opens a way of checking on a model every case can finish", () => {
    expect(methodModel({ conformance: { alpha: {}, heuristic: {}, inductive: {} } } as never)).toBe("inductive");
    expect(methodModel({ conformance: { alpha: {}, heuristic: {} } } as never)).toBe("heuristic");
    expect(methodModel({ conformance: undefined } as never)).toBeNull();
  });
  it("asks for an object-centric log where none is open", () => {
    const html = renderToStaticMarkup(createElement(OcelIoWorkspace, { file: null, busy: false, onOpen: () => {} }));
    expect(html).toContain("Choose an object-centric log");
    expect(html).toMatch(/<details[^>]*><summary>CSV files, and other ways to read a file/);
  });
  it("names a cube as its settings do", () => {
    expect(cubeTitle({ query: "agg_col=Duration+%28days%29", result: { aggregation: "mean" } })).toBe("Average of Duration (days)");
    expect(cubeTitle({ query: "agg_col=Amount", result: { aggregation: "count" } })).toBe("Number of cases");
  });
});

describe("a log made from a model", () => {
  it("asks for the cases that reach the end, or for every way up to a length", () => {
    expect(simplePlayoutForm("random", "250", 86_400)).toMatchObject({ operation: "petri_basic_log", exportGeneratedXes: true });
    expect(JSON.parse(simplePlayoutForm("random", "250", 86_400).optionsJson)).toEqual({ traces: 250, start: 86_400, add_only_if_fm_is_reached: true });
    expect(simplePlayoutForm("every", "20", 0).operation).toBe("petri_extensive_log");
    expect(JSON.parse(simplePlayoutForm("every", "20", 0).optionsJson)).toEqual({ max_traces: 20, max_length: LONGEST_WAY, start: 0 });
  });
  it("refuses numbers it cannot make, by the field's name", () => {
    for (const wrong of ["", "0", "2.5", "x", "100001"]) expect(() => simplePlayoutForm("random", wrong, 0)).toThrow("Cases must be a whole number from 1 to 100,000.");
    expect(() => simplePlayoutForm("every", "0", 0)).toThrow("At most this many ways must be");
  });
  it("shows a file, a choice and a number first", () => {
    const html = renderToStaticMarkup(createElement(SimplePlayout, {}));
    expect(html).toContain("Cases at random");
    expect(html).not.toMatch(/JSON|native/i);
  });
});

describe("a model turned into another kind", () => {
  it("is known by its name or by how it begins", async () => {
    expect(await modelKind(file("a.xml", '<?xml version="1.0"?><bpmn:definitions xmlns:bpmn="x">'))).toBe("bpmn");
    expect(await modelKind(file("a.xml", "<pnml><net/></pnml>"))).toBe("pnml");
    expect(await modelKind(file("a.txt", "PO=(nodes={ A }, order={ })"))).toBe("powl");
    expect(await modelKind(file("a.ptml"))).toBe("ptml");
    expect(await modelKind(file("a.txt", "hello"))).toBeNull();
  });
  it("sends a net as it is", async () => {
    const net = file("a.pnml", "<pnml/>");
    expect(await modelNet(net)).toBe(net);
  });
  it("offers for every kind something with a name", () => {
    for (const goals of Object.values(CONVERSIONS)) {
      expect(Object.keys(goals).length).toBeGreaterThan(0);
      for (const goal of Object.keys(goals)) expect(CONVERSION_GOALS).toHaveProperty(goal);
    }
    expect(renderToStaticMarkup(createElement(SimpleConversion))).toContain("BPMN, PNML, PTML, DFG, POWL or a drawing");
  });
  it("says how much simpler a net became", () => {
    const run = (places: number, transitions: number) => ({ value: { result: { reduction: { net: { place_count: places, transitions: Array(transitions).fill({}) }, old_to_new_place: Array(15).fill(0), old_to_new_transition: Array(17).fill(0) } } } }) as never;
    expect(simplerNetText(run(14, 16))).toBe("14 places and 16 transitions instead of 15 and 17.");
    expect(simplerNetText(run(15, 17))).toContain("as simple as it gets");
    expect(simplerNetText({ value: { result: null } } as never)).toBeNull();
  });
  it("offers to leave out weak arrows only where arrows differ", () => {
    const graph = (...values: number[]) => ({ nodes: [{ id: "a", label: "A" }, { id: "b", label: "B" }], edges: values.map((value, index) => ({ id: String(index), source: index ? "b" : "a", target: index ? "a" : "b", value, label: "" })) }) as never;
    const shown = (...values: number[]) => renderToStaticMarkup(createElement(ModelGraph, { graph: graph(...values), title: "Net" }));
    expect(shown(1, 1)).not.toContain("Minimum absolute tie weight");
    expect(shown(1, 5)).toContain("Minimum absolute tie weight");
  });
});
