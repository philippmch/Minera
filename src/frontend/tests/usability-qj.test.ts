// Round QJ: a check against a model leads with how many cases do what it says, tells what the others do instead by the case, and finds them in the log.
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { MET, MISSED, OPEN, RUNNING, STOPPED } from "../src/case-target";
import { pathsModelFile } from "../src/common-paths";
import { cellGrouping } from "../src/compared-cell";
import { CheckedCases } from "../src/components/CheckedCases";
import { modelFlow, TreeModel } from "../src/components/FlowDiagram";
import { asRule, checkedCaseSlices, checkTables, checkWords, modelCheck, pathWords, pickedCases, pickedWords, settledCheck, stepsWords, type ModelCheck } from "../src/model-check";
import { wholly } from "../src/slices";
import { computeTreeLayout } from "../src/tree-layout";
import type { AlignmentMove, Alignments, MineraExport, Trace } from "../src/types";
import answer from "./fixtures/usability-qi-common-paths.json";

const NAMES = ["Filed", "Checked", "Approved", "Paid", "Recheck"];
const activities = NAMES.map((name) => ({ name })) as MineraExport["activities"];

/** "0 1 +4 -2 3": done as the model says, done where it does not, left out; "t" a silent step. */
function aligned(words: string, count: number): Alignments["variants"][number] {
  const moves: AlignmentMove[] = words.split(" ").map((word) => word === "t" ? { type: "model", activity: null, silent: true } : word[0] === "+" ? { type: "log", activity: Number(word.slice(1)) } : word[0] === "-" ? { type: "model", activity: Number(word.slice(1)) } : { type: "sync", activity: Number(word) });
  return { activities: moves.filter(({ type }) => type !== "model").map(({ activity }) => activity), moves, count, fitness: 1, cost: 0 } as unknown as Alignments["variants"][number];
}
const alignments = (variants: Alignments["variants"], more: Partial<Alignments> = {}): Alignments => ({ computed: true, exhausted: false, fitness: 0.9, fitting_traces: 0, trace_count: variants.reduce((sum, { count }) => sum + count, 0) + (more.unaligned_traces ?? 0), total_cost: 1, variants, ...more }) as Alignments;
// Those of later paths are older, and have long stopped.
const casesOf = (paths: [string, number][]): Trace[] => paths.flatMap(([steps, count], path) => Array.from({ length: count }, (_, at) => ({ case_id: `c${path}-${at}`, events: steps.split(" ").map((step) => ({ activity: Number(step), timestamp: `${2024 - path}-01-01T00:00:00Z` })) }) as unknown as Trace));

// The model: Filed, Checked, Approved, Paid.
const VARIANTS = [aligned("0 t 1 2 3", 80), aligned("0 1 +4 2 3", 4), aligned("0 1 +1 +1 2 3", 5), aligned("0 -1 2 3", 3), aligned("0 +2 1 -2 3", 2), aligned("0 1 -2 -3", 6)];
const PATHS: [string, number][] = [["0 1 2 3", 80], ["0 1 4 2 3", 4], ["0 1 1 1 2 3", 5], ["0 2 3", 3], ["0 2 1 3", 2], ["0 1", 6]];
const check = modelCheck(alignments(VARIANTS), activities), traces = casesOf(PATHS), found = wholly(checkedCaseSlices(check, traces, NAMES));
const kind = (of: ModelCheck, wanted: string) => of.kinds.find(({ kind: own }) => own === wanted);

describe("what a check says of the cases", () => {
  it("counts cases, not moves, and leaves silent steps out", () => {
    expect([check.cases, check.through, check.waiting, check.unknown]).toEqual([100, 80, 0, 0]);
    expect(kind(check, "new")).toEqual({ kind: "new", cases: 4, steps: [{ step: "Recheck", cases: 4 }] });
    expect(kind(check, "more")).toEqual({ kind: "more", cases: 5, steps: [{ step: "Checked", cases: 5 }] });
    expect(kind(check, "missing")).toEqual({ kind: "missing", cases: 3, steps: [{ step: "Checked", cases: 3 }] });
    expect(kind(check, "order")).toEqual({ kind: "order", cases: 2, steps: [{ step: "Approved", cases: 2 }] });
    expect(kind(check, "stop")).toEqual({ kind: "stop", cases: 6, steps: [{ step: "Checked", cases: 6 }] });
    expect(check.kinds.map(({ cases }) => cases)).toEqual([6, 5, 4, 3, 2]);
  });
  it("says it in words", () => {
    expect(checkWords(check)).toEqual({ head: "80% of the cases do what the model says", line: "80 of 100 cases go through it from start to end. The other 20 do something else at one step or more:" });
    expect(checkWords({ cases: 3, through: 3, waiting: 0 }).head).toBe("Every case does what the model says");
    expect(checkWords({ cases: 3, through: 0, waiting: 0 })).toEqual({ head: "No case does just what the model says", line: "Each of the 3 cases does something else at one step or more:" });
    expect(checkWords({ cases: 0, through: 0, waiting: 0 }).head).toBe("No case could be checked");
    expect(checkWords({ cases: 10, through: 9, waiting: 1 })).toEqual({ head: "Every case does what the model says, as far as it has come", line: "9 of 10 cases go through it from start to end; 1 more is probably still running and has kept to it so far." });
    expect(checkWords({ cases: 1000, through: 999, waiting: 0 }).head).not.toMatch(/^100%/);
    const words = (count: number) => pathWords(check.paths.find((path) => path.count === count)!);
    expect([4, 5, 3, 2, 6].map(words)).toEqual(["Not in the model: “Recheck”", "Too often: “Checked” ×2", "Left out: “Checked”", "Earlier than in the model: “Approved”", "Stops after “Checked”, before “Approved”"]);
    expect(stepsWords({ kind: "stop", cases: 9, steps: [{ step: "a", cases: 5 }, { step: "b", cases: 3 }, { step: "c", cases: 1 }] })).toBe("most often after “a” (5 cases) and “b” (3); 1 more step");
    expect(pickedWords({ kind: "stop", step: "Checked" })).toBe("cases that stop after “Checked” before the end of the model");
  });
  it("tells a case that skips a step and then stops as both, and one of no steps as leaving all out", () => {
    const both = modelCheck(alignments([aligned("0 1 2 3", 1), aligned("0 -1 2 -3", 1), aligned("-0 -1", 1)]), activities);
    expect(both.paths.map(pathWords)).toEqual(["Left out: “Checked”; stops after “Approved”, before “Paid”", "Left out: “Filed”, “Checked”"]);
  });
  it("leaves cases out whose search did not end", () => {
    const part = modelCheck(alignments(VARIANTS, { unaligned_traces: 7, unaligned_variants: [{ activity_names: ["Paid", "Filed"], count: 7, time_limit_reached: true }] }), activities);
    expect([part.cases, part.through, part.unknown]).toEqual([100, 80, 7]);
    const own = wholly(checkedCaseSlices(part, [...traces, ...casesOf([["3 0", 7]])], NAMES));
    expect(own.whole).toBe(true);
    expect(pickedCases(part, own, { kind: null, step: null })).toHaveLength(20);
  });
});

describe("the cases of a check", () => {
  it("are found by their paths", () => {
    expect(found.whole).toBe(true);
    const ids = (kind: "new" | "stop" | null, step: string | null) => pickedCases(check, found, { kind, step }).map((at) => traces[at].case_id);
    expect(ids("new", null)).toEqual(["c1-0", "c1-1", "c1-2", "c1-3"]);
    expect(ids("stop", "Checked")).toEqual([0, 1, 2, 3, 4, 5].map((at) => `c5-${at}`));
    expect(ids("stop", "Paid")).toEqual([]);
    expect(ids(null, null)).toHaveLength(20);
  });
  it("are not guessed at where the log holds others", () => {
    expect(wholly(checkedCaseSlices(check, traces.slice(1), NAMES)).whole).toBe(false);
    expect(wholly(checkedCaseSlices(check, [...traces.slice(1), ...casesOf([["0 1 4 2 3", 1]])], NAMES)).whole).toBe(false);
  });
  it("count as differing only once they no longer run, unless they did something else too", () => {
    const mixed = modelCheck(alignments([aligned("0 1 2 3", 2), aligned("0 1 -2 -3", 3), aligned("0 1 +1 -2 -3", 2)]), activities), cases = casesOf([["0 1 2 3", 2], ["0 1", 3], ["0 1 1", 2]]);
    const running = Uint8Array.from([0, RUNNING, RUNNING, STOPPED, 0, RUNNING, STOPPED]), settled = settledCheck(mixed, wholly(checkedCaseSlices(mixed, cases, NAMES)), running);
    expect([settled.check.cases, settled.check.through, settled.check.waiting]).toEqual([7, 2, 1]);
    expect(kind(settled.check, "stop")).toMatchObject({ cases: 3 });
    expect(kind(settled.check, "more")).toMatchObject({ cases: 2 });
    expect(pathWords(settled.check.paths[settled.found.of[5]])).toBe("Too often: “Checked”");
    expect(pathWords(settled.check.paths[settled.found.of[6]])).toBe("Too often: “Checked”; stops after “Checked”, before “Approved”");
    expect([...asRule(settled.found).met]).toEqual([MET, MET, OPEN, MISSED, MISSED, MISSED, MISSED]);
    expect(checkWords(settled.check).line).toBe("2 of 7 cases go through it from start to end; 1 more is probably still running and has kept to it so far. The other 4 do something else at one step or more:");
    // The check itself stays as it was: another part of the page reads it.
    expect(mixed.waiting).toBe(0);
    expect(mixed.paths.map(({ count }) => count)).toEqual([3, 2]);
  });
  it("go into a workbook with what each does", () => {
    const [kinds, cases] = checkTables(check, found, traces).map(({ rows }) => ({ rows: [...rows] }));
    expect(kinds.rows[0]).toEqual(["What the model says", "", 80, 0.8]);
    expect(kinds.rows[1]).toEqual(["Stop before the end of the model", "after “Checked”", 6, 0.06]);
    expect(cases.rows).toHaveLength(20);
    expect(cases.rows[0]).toEqual(["c1-0", "Not in the model: “Recheck”"]);
  });
});

describe("on the page", () => {
  const data = { dataset: "claims.csv", trace_count: 100, event_count: 400, activities, variants: [], traces } as unknown as MineraExport;
  it("leads with the share and offers the cases", () => {
    const html = renderToStaticMarkup(createElement(CheckedCases, { check, log: { data, fileBase: "claims", onCompareCases: () => {}, onFilterCases: () => {} } }));
    expect(html).toContain("<h2>80% of the cases do what the model says</h2>");
    expect(html.match(/>Show the cases</g)).toHaveLength(5);
    expect(html).toContain("Compare the 20 that differ with the others");
    expect(html).toContain("Keep only the 20 that differ");
  });
  it("tells the steps alone where the log is not at hand, and warns of a model that allows anything", () => {
    const html = renderToStaticMarkup(createElement(CheckedCases, { check }));
    expect(html).toContain("Show the steps");
    expect(html).not.toContain("Keep only");
    const every = modelCheck(alignments([aligned("0 1", 5)]), activities);
    expect(renderToStaticMarkup(createElement(CheckedCases, { check: every, loose: true }))).toContain("the model also allows much that no case does");
    expect(renderToStaticMarkup(createElement(CheckedCases, { check: every }))).not.toContain("allows much");
  });
  it("names where the cases compared were picked", () => {
    const shown = { ids: ["a", "b", "c"], names: [] };
    expect(cellGrouping({ ids: new Set(["a"]), words: "cases of group 1", from: "Clustering" }, shown)?.label).toBe("Those picked on Clustering");
    expect(cellGrouping({ ids: new Set(["a"]), words: "cases of “x”" }, shown)?.label).toBe("Those picked on Tables");
  });
});

describe("models", () => {
  afterEach(() => vi.unstubAllGlobals());
  it("of the main paths go to Conformance as a file of their own", async () => {
    const sent: FormData[] = [];
    vi.stubGlobal("fetch", vi.fn(async (_: string, init: RequestInit) => { sent.push(init.body as FormData); return new Response(JSON.stringify({ ...answer, input_context: { ...answer.input_context, original_input_bytes: (sent[0].get("input") as File).size } })); }));
    const file = await pathsModelFile(["Received", "Checked", "Paid"], { label: "Main paths", title: "", least: 10, variants: [{ activities: [0, 1, 2], count: 70 }, { activities: [0, 1, 1, 2], count: 12 }, { activities: [0, 2], count: 10 }] });
    expect(file.name).toBe("minera-inductive-main-paths.pnml");
    expect(await file.text()).toBe(answer.pnml);
    vi.stubGlobal("fetch", vi.fn(async (_: string, init: RequestInit) => new Response(JSON.stringify({ ...answer, pnml: null, pnml_error: "too large", input_context: { ...answer.input_context, original_input_bytes: ((init.body as FormData).get("input") as File).size } }))));
    await expect(pathsModelFile(["Received", "Checked", "Paid"], { label: "Main paths", title: "", least: 10, variants: [{ activities: [0, 1, 2], count: 70 }, { activities: [0, 1, 1, 2], count: 12 }, { activities: [0, 2], count: 10 }] })).rejects.toThrow();
  });
  it("offer the workflow net beside the diagram where there is one", () => {
    const tree = { operator: "sequence", children: [{ operator: "activity", activity: 0 }, { operator: "activity", activity: 1 }] } as MineraExport["process_tree"], own = { activities: activities.map((one) => ({ ...one, count: 1 })), variants: [{ activities: [0, 1], count: 3 }], trace_count: 3 } as unknown as MineraExport;
    const given = { tree: computeTreeLayout(tree!, own), flow: modelFlow(tree!, own), title: "saved" };
    expect(renderToStaticMarkup(createElement(TreeModel, given))).not.toContain("Workflow net");
    const html = renderToStaticMarkup(createElement(TreeModel, { ...given, onNet: () => {} }));
    for (const label of ["Diagram", "Process tree", "Workflow net"]) expect(html).toContain(`>${label}</button>`);
    expect(renderToStaticMarkup(createElement(TreeModel, { ...given, flow: null, onNet: () => {} }))).not.toContain(">Diagram</button>");
  });
});
