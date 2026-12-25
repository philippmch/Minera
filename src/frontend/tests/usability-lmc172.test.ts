// Round LM-C172: the start page gives way to a file's columns, a map that opens whole, one line for one cause, and waits of one way to a step.
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { attributeBreakdowns, durationStandOuts, waitStandOuts } from "../src/attribute-breakdown";
import { Landing } from "../src/components/Landing";
import { computeLayout } from "../src/layout";
import { plainText } from "../src/log-parts";
import { mapInRoom } from "../src/model-layouts";
import { inShort } from "../src/report";
import { reportFindingSlices } from "../src/report-findings";
import { wholly } from "../src/slices";
import type { MineraExport, Trace } from "../src/types";

const nothing = () => {};
const landing = (more: Partial<Parameters<typeof Landing>[0]> = {}) => renderToStaticMarkup(createElement(Landing, {
  onOpenFile: nothing, onOpenFolder: nothing, onPasteText: nothing, onLoadSample: nothing, onLoadOcelSample: nothing, onLoadResourceSample: nothing, onOpenTool: nothing, error: null, mining: false, ...more }));

describe("round LM-C172: checking a file's columns", () => {
  it("shows the columns first, with one line to drop another file", () => {
    const html = landing({ columnPicker: createElement("section", null, "Choose the columns"), reopen: { name: "r.csv", detail: "1 KB", onReopen: nothing, onForget: nothing } });
    expect(html).toContain("Choose the columns");
    expect(html).toContain("Another file? Drop it here, or click to browse");
    for (const text of ["Mine your processes locally", "Or start from a sample", "Tools that work without an open log", "Pick up where you left off", "CSV logs need a case"]) expect(html).not.toContain(text);
  });
  it("is the whole start page again without them, and while a log is read", () => {
    for (const html of [landing(), landing({ mining: true, columnPicker: "x" })]) for (const text of ["Mine your processes locally", "Or start from a sample", "Tools that work without an open log"]) expect(html).toContain(text);
  });
});

const HOUR = 3_600_000;
const randomly = (seed: number) => () => { let t = seed += 0x6D2B79F5; t = Math.imul(t ^ t >>> 15, t | 1); t ^= t + Math.imul(t ^ t >>> 7, t | 61); return ((t ^ t >>> 14) >>> 0) / 4294967296; };
type Step = [activity: number, hours: number, attributes?: Record<string, string>];
/** 1,500 cases on any weekday, each with the attributes and the steps (with the typical hours before each) that `of` gives it. */
const cases = (of: (next: () => number, pick: <T>(from: readonly T[]) => T) => { attributes: Record<string, string>; steps: Step[] }, seed = 7): Trace[] => {
  const next = randomly(seed), pick = <T,>(from: readonly T[]) => from[Math.floor(next() * from.length)];
  return Array.from({ length: 1500 }, (_, index) => {
    let at = Date.UTC(2026, 0, 5) + next() * 200 * 24 * HOUR;
    const { attributes, steps } = of(next, pick);
    return { case_id: `c${index}`, attributes: {}, events: steps.map(([activity, hours, more]) => ({ activity, resource: "", timestamp: new Date(at += -Math.log(1 - next()) * hours * HOUR).toISOString(), attributes: { ...attributes, ...more } })) } as unknown as Trace;
  });
};
const exported = (traces: Trace[], names: string[]) => {
  const paths = new Map<string, number>();
  for (const { events } of traces) { const path = events.map(({ activity }) => activity).join(); paths.set(path, (paths.get(path) ?? 0) + 1); }
  const variants = [...paths].sort((a, b) => b[1] - a[1]).map(([path, count]) => ({ activities: path.split(",").map(Number), count }));
  return { trace_count: traces.length, event_count: traces.reduce((sum, { events }) => sum + events.length, 0), activities: names.map((name) => ({ name })), variants } as unknown as MineraExport;
};

describe("round LM-C172: a map that opens whole", () => {
  const steps = Array.from({ length: 8 }, (_, id) => ({ id, name: `Step ${id}`, count: 10, start_count: id ? 0 : 10, end_count: id === 7 ? 10 : 0 }));
  const data = { activities: steps, edges: steps.slice(1).map(({ id }) => ({ source: id - 1, target: id, count: 10 })), variants: [], trace_count: 10, event_count: 80 } as unknown as MineraExport;
  const wide = computeLayout(data), high = wide.fit.h;
  it("draws the rows of a map a little too long closer, so that it just fits", () => {
    const close = mapInRoom(data, undefined, high * 0.85);
    expect(close.fit.h).toBeLessThanOrEqual(high * 0.85);
    expect(close.fit.h).toBeGreaterThan(high * 0.78);
    expect(close.nodes.length).toBe(wide.nodes.length);
  });
  it("leaves one alone that fits, and one that would not fit either way", () => {
    for (const room of [high, Infinity, high * 0.55, high * 0.2]) expect(mapInRoom(data, undefined, room).fit.h).toBe(high);
  });
});

describe("round LM-C172: what holds cases up", () => {
  it("is not told again for the team that has just these cases", () => {
    const traces = cases((next, pick) => { const category = pick(["SAP access", "Laptop", "Mail", "Phone", "Printer"]), sap = category === "SAP access", desk = { Team: "Desk" }, passedOn = sap || next() < 0.3, team = { Team: sap ? "SAP Basis" : passedOn ? "Second Level" : "Desk" };
      return { attributes: { Category: category }, steps: [[0, 0, desk], ...(passedOn ? [[1, 5, team]] as Step[] : []), [2, sap ? 90 : 30, team], ...(next() < 0.35 ? [[4, 5, team]] as Step[] : []), [3, 20, team]] }; });
    const lines = durationStandOuts(traces, attributeBreakdowns(traces), ["Opened", "Passed on", "Resolved", "Closed", "Asked back"], 20).map(({ label }) => label);
    expect(lines.filter((label) => label.includes("SAP"))).toEqual(["Category “SAP access”"]);
  });
  it("is told of the one way to a step where it is, which most cases do not take", () => {
    const names = ["Asked", "Approved", "Ordered", "Paid"];
    const orders = (slow: number, seed: number) => cases((next, pick) => { const Plant = pick(["Ulm", "Kassel", "Hull"]), kind = pick(["A", "B", "C", "D"]);
      return { attributes: { Plant, kind }, steps: next() < 0.25 ? [[0, 0], [1, 6], [2, Plant === "Hull" ? slow : 30], [3, 50]] : [[0, 0], [2, 8], [3, 50]] }; }, seed);
    const told = (traces: Trace[]) => waitStandOuts(traces, attributeBreakdowns(traces), names).map(({ label, step, neighbour }) => [label, neighbour, step]);
    expect(told(orders(100, 3))).toEqual([["Plant “Hull”", 1, 2]]);
    expect(told(orders(30, 3))).toEqual([]);
  });
  it("stands in short also where it is less than half as much longer", () => {
    const traces = cases((_, pick) => { const Supplier = pick(["Festo", "Igus", "Bosch", "SKF"]);
      return { attributes: { Supplier }, steps: [[0, 0], ...Array.from({ length: 8 }, (_, at): Step => [at + 1, Supplier === "Festo" ? 27 : 20])] }; });
    const names = Array.from({ length: 9 }, (_, at) => `Step ${at}`);
    const lines = inShort(wholly(reportFindingSlices({ data: exported(traces, names), traces, working: { on: false, text: "" }, map: null, mapNote: null }))).shown.map(({ text }) => plainText(text));
    expect(lines.join("\n")).toContain("Cases with Supplier “Festo” take longer: typically");
  });
});
