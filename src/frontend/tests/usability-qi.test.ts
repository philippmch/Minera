// Round QI: a discovered model is drawn as a flow with what the cases do in it, says how many run through it, and can hold the common paths only.
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { commonPathsRun } from "../src/common-paths";
import { FlowDiagram, modelFlow, throughWords, TreeModel } from "../src/components/FlowDiagram";
import { PetriNet } from "../src/components/PetriNet";
import { flowOf, runThrough, type FlowBlock } from "../src/flow-blocks";
import { flowLayout, shareWords } from "../src/flow-layout";
import { modelPaths } from "../src/model-paths";
import { computePetriLayout } from "../src/petri-layout";
import { computeTreeLayout } from "../src/tree-layout";
import type { MineraExport, ProcessTreeNode, ProcessTreeOperator, VariantStat } from "../src/types";
import { workflowModelFile, type WorkflowRun } from "../src/workflow-discovery";
import answer from "./fixtures/usability-qi-common-paths.json";

const dealer = (seed: number) => () => { seed += 0x6D2B79F5; let t = Math.imul(seed ^ seed >>> 15, seed | 1); t ^= t + Math.imul(t ^ t >>> 7, t | 61); return ((t ^ t >>> 14) >>> 0) / 4294967296; };
const act = (activity: number): ProcessTreeNode => ({ operator: "activity", activity }), tau: ProcessTreeNode = { operator: "tau" };
const of = (operator: ProcessTreeOperator, ...children: ProcessTreeNode[]): ProcessTreeNode => ({ operator, children });

/** Every way through a tree of at most `most` steps, by what its operators mean. */
function ways(node: ProcessTreeNode, most: number): Set<string> {
  const children = (node.children ?? []).map((child) => ways(child, most)), fits = (words: Iterable<string>) => new Set([...words].filter((word) => word.length <= most));
  const then = (a: Set<string>, b: Set<string>) => fits([...a].flatMap((x) => [...b].map((y) => x + y)));
  const mixed = (a: string, b: string): string[] => !a || !b ? [a + b] : [...mixed(a.slice(1), b).map((rest) => a[0] + rest), ...mixed(a, b.slice(1)).map((rest) => b[0] + rest)];
  const beside = (a: Set<string>, b: Set<string>) => fits([...a].flatMap((x) => [...b].flatMap((y) => x.length + y.length > most ? [] : mixed(x, y))));
  const nothing = new Set([""]), union = (sets: Set<string>[]) => new Set(sets.flatMap((set) => [...set]));
  switch (node.operator) {
    case "activity": return new Set([String(node.activity)]);
    case "tau": return nothing;
    case "sequence": return children.reduce(then, nothing);
    case "exclusive": return union(children);
    case "parallel": return children.reduce(beside, nothing);
    case "inclusive_or": return union(children.map((_, i) => i).flatMap((first) => { let all = [children[first]]; for (const next of children.slice(first + 1)) all = [...all, ...all.map((set) => beside(set, next))]; return all; }));
    case "interleaving": { const orders = (left: Set<string>[]): Set<string> => left.length ? union(left.map((set, i) => then(set, orders(left.filter((_, j) => j !== i))))) : nothing; return orders(children); }
    default: { let all = children[0], last = all; const again = union(children.slice(1)); for (let i = 0; i <= 2 * most; i++) { last = then(then(last, again), children[0]); all = union([all, last]); } return all; }
  }
}
const OPERATORS: ProcessTreeOperator[] = ["sequence", "exclusive", "parallel", "inclusive_or", "interleaving", "loop"];
/** A random tree in which every step has one place. */
function grown(steps: number[], next: () => number): ProcessTreeNode {
  if (steps.length === 1) { const leaf = act(steps[0]), what = next(); return what < 0.6 ? leaf : what < 0.8 ? of("exclusive", tau, leaf) : what < 0.9 ? of("loop", leaf, tau) : of("loop", tau, leaf); }
  const cut = 1 + Math.floor(next() * (steps.length - 1)), parts = [grown(steps.slice(0, cut), next), grown(steps.slice(cut), next)];
  const operator = OPERATORS[Math.floor(next() * OPERATORS.length)];
  if (operator !== "loop" && next() < 0.25) parts.push(tau);
  return of(operator, ...parts);
}
const words = (alphabet: number, most: number) => { let last = [""]; const all = [""]; for (let i = 0; i < most; i++) { last = last.flatMap((word) => Array.from({ length: alphabet }, (_, step) => word + step)); all.push(...last); } return all; };
const stepsOf = (block: FlowBlock): FlowBlock[] => block.kind === "step" ? [block] : [...block.parts, ...(block.back ? [block.back] : [])].flatMap(stepsOf);

describe("a process tree as a flow", () => {
  it("lets the same cases through as the tree does, and counts their steps", () => {
    const next = dealer(11), every = words(4, 5);
    let held = 0;
    for (let round = 0; round < 250; round++) {
      const tree = grown([0, 1, 2, 3].slice(0, 2 + Math.floor(next() * 3)), next), flow = flowOf(tree)!, allowed = ways(tree, 5);
      const variants: VariantStat[] = every.map((word) => ({ activities: [...word].map(Number), count: 1 }));
      const through = variants.filter((variant) => runThrough(flowOf(tree)!, [variant])!.through).map(({ activities }) => activities.join("")).sort();
      expect(through, JSON.stringify(tree)).toEqual([...allowed].sort());
      const told = runThrough(flow, variants)!;
      expect(told).toEqual({ cases: every.length, through: allowed.size });
      for (const { activity, tally } of stepsOf(flow)) expect(tally.came - tally.skipped, JSON.stringify(tree)).toBe([...allowed].reduce((sum, word) => sum + word.split(String(activity)).length - 1, 0));
      held += allowed.size;
    }
    expect(held).toBeGreaterThan(1000);
  }, 30_000);
  it("says nothing of the cases where a step has two places, or where it would take too long", () => {
    expect(runThrough(flowOf(of("sequence", act(0), act(1), act(0)))!, [{ activities: [0, 1, 0], count: 1 }])).toBeNull();
    expect(runThrough(flowOf(of("sequence", act(0), act(1)))!, [{ activities: [0, 1], count: 1 }], 2)).toBeNull();
    expect(flowOf(of("sequence", tau, tau))).toBeNull();
  });
});

const NAMES = ["Checked", "Paid", "Received", "Refused"];
const VARIANTS: VariantStat[] = [{ activities: [2, 0, 1], count: 70 }, { activities: [2, 0, 0, 1], count: 12 }, { activities: [2, 1], count: 10 }, { activities: [2, 0, 3], count: 7 }, { activities: [3], count: 1 }];
const COUNTS = NAMES.map((_, id) => VARIANTS.reduce((sum, { activities, count }) => sum + count * activities.filter((step) => step === id).length, 0));
const LOG = { trace_count: 100, event_count: COUNTS.reduce((a, b) => a + b), activities: NAMES.map((name, id) => ({ name, count: COUNTS[id], start_count: 0, end_count: 0 })), variants: VARIANTS } as unknown as MineraExport;
/** Received, then checked (again), or not at all, then paid. */
const TREE = of("sequence", act(2), of("exclusive", tau, of("loop", act(0), tau)), act(1));

describe("the drawing", () => {
  it("counts the cases that run through it, at each step, around it and again", () => {
    const flow = modelFlow(TREE, LOG)!;
    expect([flow.cases, flow.through, flow.without]).toEqual([100, 92, ["Refused"]]);
    expect(Object.fromEntries(flow.layout.steps.map(({ name, figure }) => [name, figure]))).toEqual({ Received: "92", Checked: "94 · 15% again ↻", Paid: "92" });
    expect(flow.layout.labels.map(({ text }) => text)).toEqual(["11% skip"]);
    expect(throughWords(flow)).toBe("92% of the cases run through this model from start to end. The other 8 do something it leaves out, such as “Refused”. The diagram counts the 92 that run through it.");
  });
  it("says so where every case runs through, and nothing where that is not known", () => {
    const whole = { ...LOG, trace_count: 92, variants: VARIANTS.slice(0, 3) } as MineraExport;
    expect(throughWords(modelFlow(TREE, whole)!)).toBe("Every case runs through this model from start to end.");
    const unknown = modelFlow(TREE, { ...LOG, trace_count: 5000 } as MineraExport)!;
    expect(throughWords(unknown)).toBeNull();
    // Without the cases the log's own figures stand at the steps.
    expect(unknown.layout.labels.map(({ text }) => text)).toEqual(["may skip"]);
    expect(unknown.layout.steps[0].figure).toBe("99");
  });
  it("names two of the steps a model has not, and counts the rest", () => {
    const flow = { cases: 10, through: 5 };
    expect(throughWords({ ...flow, without: ["A", "B"] })).toContain("such as “A” or “B”.");
    expect(throughWords({ ...flow, without: ["A", "B", "C"] })).toContain("such as “A”, “B” or 1 more step.");
    expect(throughWords({ ...flow, without: [] })).toContain("do something it leaves out. The");
    expect([shareWords(1, 1000), shareWords(999, 1000), shareWords(0, 9), shareWords(9, 9)]).toEqual(["under 1%", "over 99%", "0%", "100%"]);
  });
  it("draws no two steps over each other, whatever the tree", () => {
    const next = dealer(5);
    for (let round = 0; round < 200; round++) {
      const layout = flowLayout(flowOf(grown([0, 1, 2, 3], next))!, LOG.activities, false), { steps, fit } = layout;
      expect(steps).toHaveLength(4);
      steps.forEach((a, i) => {
        expect(a.x - a.w / 2 >= fit.x && a.x + a.w / 2 <= fit.x + fit.w && a.y - a.h / 2 >= fit.y && a.y + a.h / 2 <= fit.y + fit.h).toBe(true);
        for (const b of steps.slice(i + 1)) expect(Math.abs(a.x - b.x) >= (a.w + b.w) / 2 || Math.abs(a.y - b.y) >= (a.h + b.h) / 2).toBe(true);
      });
      expect(layout.lines.every(({ path }) => !/NaN|undefined/.test(path))).toBe(true);
    }
  });
  it("is what a tree model opens as, with the process tree one click away", () => {
    const flow = modelFlow(TREE, LOG)!, html = renderToStaticMarkup(createElement(TreeModel, { tree: computeTreeLayout(TREE, LOG), flow, title: "IM" }));
    expect(html).toContain("Process diagram");
    expect(html).toMatch(/aria-pressed="true"[^>]*>Diagram<.*aria-pressed="false"[^>]*>Process tree</);
    expect(html).not.toContain("τ");
    expect(renderToStaticMarkup(createElement(FlowDiagram, { layout: flow.layout }))).toContain("one way or the other");
  });
});

it("the legend of a net says what its black boxes are, where it has any", () => {
  const net = (silent: boolean) => renderToStaticMarkup(createElement(PetriNet, { heading: "Net", layout: computePetriLayout({ place_count: 2, source: 0, sink: 1, transitions: [{ activity: silent ? null : 0, inputs: [0], outputs: [1] }] }, LOG) }));
  expect(net(true)).toContain("moves on, no step done");
  expect(net(false)).not.toContain("moves on");
});

describe("how much of the log a model holds", () => {
  const offered = (counts: number[]) => modelPaths({ trace_count: counts.reduce((a, b) => a + b, 0), variants: counts.map((count, at) => ({ activities: [at], count })) }).map(({ label, least, variants }) => [label, least, variants.length]);
  it("offers the paths that four in five and half of the cases take", () => {
    expect(offered([1, 55, 30, 10, 3, 1])).toEqual([["Every path", 1, 6], ["Main paths", 30, 2], ["Most common", 55, 1]]);
    // As frequent as the last one kept is as common.
    expect(offered([40, 20, 20, 20, 2])).toEqual([["Every path", 1, 5], ["Main paths", 20, 4]]);
  });
  it("offers nothing where that says nothing: each case its own path, all paths kept, or cases that are not told of", () => {
    expect(offered([1, 1, 1, 1])).toEqual([]);
    expect(offered([2, 2, ...Array(60).fill(1)])).toEqual([]);
    expect(offered([5, 5])).toEqual([]);
    expect(modelPaths({ trace_count: 9, variants: [{ activities: [0], count: 5 }, { activities: [1], count: 1 }] })).toEqual([]);
  });
});

describe("the model of the common paths", () => {
  afterEach(() => vi.unstubAllGlobals());
  const base = { value: { family: "WORKFLOW_DISCOVERY", method: "inductive", variant: "log", source_id: "7", dataset: "claims.csv", activity_key: "concept:name", source: { case_count: 100, event_count: 1 }, result: LOG, alpha_discovery: null, pnml: "<pnml/>", pnml_error: null }, raw: "", report: "", tables: {}, query: "family=inductive", casesLeftOut: true } as unknown as WorkflowRun;
  it("is mined from these paths and told of every case", async () => {
    const sent: FormData[] = [];
    vi.stubGlobal("fetch", vi.fn(async (_: string, init: RequestInit) => { sent.push(init.body as FormData); return new Response(JSON.stringify({ ...answer, input_context: { ...answer.input_context, original_input_bytes: (sent[0].get("input") as File).size } })); }));
    const paths = { label: "Main paths", title: "", least: 10, variants: VARIANTS.slice(0, 3) };
    const run = await commonPathsRun(base, paths);
    expect(JSON.parse(await (sent[0].get("input") as File).text())).toEqual([{ activities: ["Received", "Checked", "Paid"], count: 70 }, { activities: ["Received", "Checked", "Checked", "Paid"], count: 12 }, { activities: ["Received", "Paid"], count: 10 }]);
    // The answer numbers its steps by itself; here they are the log's.
    expect(run.value.result.process_tree).toEqual(TREE);
    expect(run.value.result.inductive_petri_net!.transitions.map(({ activity }) => activity).filter((id) => id !== null).sort()).toEqual([0, 1, 2]);
    expect(run.value.source_id).toBe("7");
    expect(throughWords(modelFlow(run.value.result.process_tree!, run.value.result)!)).toContain("92% of the cases");
    // Its files are its own, not the whole log's.
    expect(run.casesLeftOut).toBeUndefined();
    expect(workflowModelFile(run, "pnml").name).toBe("minera-inductive-main-paths.pnml");
    expect(await workflowModelFile(run, "pnml").text()).toBe(answer.pnml);
    expect(JSON.parse(run.report).response.family).toBe("INDUCTIVE_INPUT_DISCOVERY");
  });
});
