// Round QL: groups of similar cases have names, the network of people can be read, a model's scores are a sentence, and "In short" tells whose cases leave the usual way or take unusually long.
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { groupTimeSlices } from "../src/cluster-overview";
import { SocialNetwork } from "../src/components/SocialNetwork";
import { byTheirSteps, groupTraits } from "../src/group-traits";
import { UTC_CLOCK } from "../src/log-clock";
import { plainText } from "../src/log-parts";
import { qualityWords } from "../src/model-comparison";
import { MOST_TIES, modelGraphLayout, strongTieMinimum, type ModelGraph } from "../src/model-graph";
import { logCasesSlices } from "../src/over-time";
import type { SummaryItem } from "../src/report";
import { wholly } from "../src/slices";
import type { MineraExport, ProcessTreeNode, Trace, VariantStat } from "../src/types";
import { unusualStepSlices } from "../src/unusual-times";
import { oddLines, timeCaseSlices, wayCaseSlices } from "../src/usual-lines";

const DAY = 86_400_000, START = Date.UTC(2025, 0, 6, 8);
const clusters = (names: string[], sizes: number[], centroids: number[][]) => { let at = 0; return groupTraits({ family: "PROFILE_CLUSTERING", feature_names: names, clusters: sizes.map((size) => Array.from({ length: size }, () => at++)), centroids } as never); };

describe("what sets a group of cases apart", () => {
  const steps = ["event:concept:name@Wait", "event:concept:name@Close", "succession:concept:name@Wait#Close", "succession:concept:name@Open#Close", "trace:service@A", "trace:service@B"];
  const groups = clusters(steps, [60, 25, 15], [[0, 1, 0, 1, 1, 0], [1, 1, 1, 0, 0.8, 0.2], [0.05, 1, 0.05, 0.95, 0, 1]]);
  it("is told once, not again by every pair of steps around it", () => {
    expect(groups[1].traits.map(({ label }) => label)).toEqual(["“Wait”", "“Open”, then “Close”"]);
    expect(groups[2].traits[0]).toMatchObject({ label: "service “B”", here: 1 });
    // The other value of the same column says no more.
    expect(groups[2].traits.some(({ label }) => label === "service “A”")).toBe(false);
  });
  it("names the group", () => {
    expect(groups.map(({ name }) => name)).toEqual(["without “Wait”, service “A”", "with “Wait”", "service “B”"]);
    expect(byTheirSteps(groups)).toBe(true);
  });
  it("has the cases of one step only by that, not by all they lack", () => {
    const [, short] = clusters(["event:concept:name@A", "event:concept:name@B", "event:concept:name@C", "succession:concept:name@UNDEFINED"], [90, 10], [[1, 1, 0.9, 0], [1, 0, 0, 1]]);
    expect([short.name, short.traits.map(({ label }) => label)]).toEqual(["only one step", ["Only one step"]]);
  });
  it("tells two groups that share their strongest trait apart by a second one", () => {
    const names = clusters(["event:concept:name@Offer", "event:concept:name@Cancelled", "event:concept:name@Paid"], [60, 20, 20], [[0, 0, 0], [1, 1, 0], [1, 0, 1]]).map(({ name }) => name);
    expect(new Set(names).size).toBe(3);
    expect(names[1]).toContain("“Cancelled”");
  });
  it("is nothing where the groups are alike", () => {
    const alike = clusters(["event:concept:name@A", "trace:kind@X"], [5, 5], [[1, 0.5], [1, 0.55]]);
    expect(alike).toEqual([{ name: null, traits: [] }, { name: null, traits: [] }]);
    expect(byTheirSteps(alike)).toBe(false);
  });
  it("comes with how long the cases take, beside the others", () => {
    const traces = [1, 2, 3, 10, 20, 30].map((days, index): Trace => ({ case_id: `${index}`, events: [0, days].map((day, activity) => ({ activity, timestamp: new Date(START + day * DAY).toISOString() })) }));
    const times = wholly(groupTimeSlices({ activities: [{ name: "A" }, { name: "B" }] } as MineraExport, traces, [["0", "1", "2"], ["3", "4", "5"]], { on: false, text: "" } as never));
    expect(times.of).toEqual([{ here: 2 * 86_400, elsewhere: 20 * 86_400 }, { here: 20 * 86_400, elsewhere: 2 * 86_400 }]);
  });
});

describe("the scores of a model", () => {
  it("are a sentence", () => {
    expect([[0.9997, 0.167], [0.92, 0.68], [0.455, 0.298], [0.99, 0.9], [0.7, 0.95], [0.9, null], [null, 0.5]].map(([fitness, precision]) => qualityWords({ fitness, precision }))).toEqual([
      "Nearly everything the cases do fits it, but it also allows much that no case did.", "Most of what the cases do fits it, but it also allows some that no case did.",
      "Much of what the cases do does not fit it, and it also allows much that no case did.", "Nearly everything the cases do fits it, and it allows little else.",
      "Part of what the cases do does not fit it, and it allows little else.", "Most of what the cases do fits it.", null]);
  });
});

describe("the network of people", () => {
  const graph = (size: number, edges: [number, number, number][]) => ({ nodes: Array.from({ length: size }, (_, id) => ({ id: `${id}`, label: `P${id}` })), edges: edges.map(([source, target, value], id) => ({ id: `e${id}`, label: `${value}`, source: `${source}`, target: `${target}`, value })) }) as unknown as ModelGraph;
  it("puts those who are tied beside each other", () => {
    // Two rings of four whose names alternate.
    const layout = modelGraphLayout(graph(8, [[0, 2, 5], [2, 4, 5], [4, 6, 5], [1, 3, 5], [3, 5, 5], [5, 7, 5]]), "network"), at = new Map(layout.nodes.map(({ id, x, y }) => [id, { x, y }]));
    const apart = (a: number, b: number) => Math.hypot(at.get(`${a}`)!.x - at.get(`${b}`)!.x, at.get(`${a}`)!.y - at.get(`${b}`)!.y);
    const furthest = Math.max(...[...at.keys()].flatMap((a) => [...at.keys()].map((b) => apart(+a, +b))));
    for (const [a, b] of [[0, 2], [2, 4], [4, 6], [1, 3], [3, 5], [5, 7]]) expect(apart(a, b)).toBeLessThan(0.75 * furthest);
  });
  it("shows no more ties than can be told apart, and is laid out quickly", () => {
    const edges = Array.from({ length: 3_000 }, (_, at): [number, number, number] => [at % 120, (at * 7 + 1 + Math.floor(at / 120)) % 120, 1 + at]);
    const large = graph(120, edges), least = strongTieMinimum(large);
    expect(edges.filter(([, , value]) => value >= least).length).toBeLessThanOrEqual(MOST_TIES + 1);
    const begun = performance.now();
    modelGraphLayout(large, "network");
    expect(performance.now() - begun).toBeLessThan(1_500);
  });
  it("is asked for in words", () => {
    const html = renderToStaticMarkup(createElement(SocialNetwork, { available: true, mining: false, fileBase: "log" } as never));
    for (const words of ["Who works with whom", "The lines show", "Who passes work on to whom", "Draw the network"]) expect(html).toContain(words);
  });
});

describe("in short: cases that go another way or take unusually long", () => {
  const NAMES = ["Order", "Pack", "Ship", "Return"], tree = { operator: "sequence", children: [0, 1, 2].map((activity) => ({ operator: "activity", activity })) } as unknown as ProcessTreeNode;
  /** Two cases a day for a year; from October on every third one with a return, before that one in thirty; `slow`: long waits of the cases of one region. */
  const log = (often = 3) => Array.from({ length: 700 }, (_, index): Trace => {
    const day = Math.floor(index / 2), returned = index % (day >= 270 ? often : 30) === 0, region = index % 7 === 0 ? "South" : "North", slow = region === "South" && index % 2 === 0;
    let time = START + day * DAY;
    return { case_id: `C${index}`, attributes: { Region: region }, events: [0, 1, 2, ...(returned ? [3] : [])].map((activity) => ({ activity, timestamp: new Date(time += activity === 2 && slow ? 20 * DAY : DAY / 4).toISOString(), attributes: {} })) } as unknown as Trace;
  });
  const variants = (traces: readonly Trace[]) => { const all = new Map<string, VariantStat>(); for (const { events } of traces) { const activities = events.map(({ activity }) => activity), key = activities.join(), own = all.get(key); if (own) own.count++; else all.set(key, { activities, count: 1 } as VariantStat); } return [...all.values()]; };
  const way = (traces: Trace[]) => wholly(wayCaseSlices(tree, variants(traces), traces, wholly(logCasesSlices(traces, NAMES, null)), UTC_CLOCK));
  const words = (items: SummaryItem[]) => items.map(({ text }) => plainText(text));
  it("tells since when more of them leave the usual way, and which they are", () => {
    const traces = log(), found = way(traces)!, own = traces.flatMap(({ events, case_id }) => events.length > 3 ? [case_id] : []);
    const [line, ...more] = oddLines([found], []);
    expect(more).toEqual([]);
    expect(plainText(line.text)).toMatch(/^\d+% of the cases do not go the usual way: \d+% of those started since (Oct|Q4) 2025, [\d.]+% before\.$/);
    expect(line.at).toEqual({ view: "conformance", part: "Which cases do not go the usual way?" });
    expect(line.cases!.count).toBe(own.length);
    expect(line.cases!.request(traces).row.picked!.ids).toEqual(own);
  });
  it("says nothing where they are like the others all along, or too few", () => {
    expect(way(log(30))).toBeNull();
    expect(way(log().slice(0, 60))).toBeNull();
  });
  it("leaves out a case still running that kept to it so far", () => {
    const traces = log(), last = traces[traces.length - 1], cut = [...traces.slice(0, -1), { ...last, events: last.events.slice(0, 2) }];
    expect(way(cut)!.cases).not.toContain(traces.length - 1);
  });
  const slow = () => { const traces = log(); return { traces, steps: wholly(unusualStepSlices(traces.flatMap(({ case_id, attributes, events }, index) => attributes!.Region === "South" && index % 2 === 0 && events.length ? [{ caseId: case_id, from: "Pack", to: "Ship", seconds: 20 * 86_400, average: 86_400, away: 5 }] : []))) }; };
  it("tells whose cases take far longer between two steps", () => {
    const { traces, steps } = slow(), found = wholly(timeCaseSlices(steps, traces, wholly(logCasesSlices(traces, NAMES, null)), UTC_CLOCK))!;
    const lines = oddLines([found], []);
    expect(words(lines)).toEqual(["7.1% of the cases take far longer between two steps than usual, most often between “Pack” and “Ship”: 50% of those with Region “South”, none of the others."]);
    expect(lines[0].at).toEqual({ view: "behavior" });
    // Said already.
    expect(oddLines([found], [{ at: { view: "timing" }, text: ["Cases with ", { b: "Region “South”" }, " take longer."] }])).toEqual([]);
  });
});
