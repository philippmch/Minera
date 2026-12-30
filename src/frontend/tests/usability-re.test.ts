// Round RE: the drawings are readable (a model's way back, the network of people, Timing's picture), a log says when it is from, and case durations stand in finer bands.
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { Kpis, periodCovered } from "../src/components/Kpis";
import { placeEdgeLabels } from "../src/edge-labels";
import { flowOf } from "../src/flow-blocks";
import { flowLayout } from "../src/flow-layout";
import { UTC_CLOCK } from "../src/log-clock";
import { modelGraphLayout, type ModelGraph } from "../src/model-graph";
import { spectrumDates } from "../src/performance-spectrum";
import { stepsToDraw } from "../src/steps-to-draw";
import { systemNamed } from "../src/system-work";
import { durationBuckets } from "../src/timing-overview";
import type { MineraExport, ProcessTreeNode, ProcessTreeOperator } from "../src/types";

/** The same numbers on every run. */
const drawn = (seed: number) => () => { seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
const at = (text: string) => Date.parse(`${text}Z`);

describe("round RE: a step on a model's way back", () => {
  const act = (activity: number): ProcessTreeNode => ({ operator: "activity", activity }), of = (operator: ProcessTreeOperator, ...children: ProcessTreeNode[]): ProcessTreeNode => ({ operator, children });
  it("does not lie under the words on how often it is done again", () => {
    const names = ["Documents checked", "Documents requested again", "Decided", "Documents sent"], activities = names.map((name) => ({ name, count: 100, start_count: 0, end_count: 0 }));
    const { steps, labels } = flowLayout(flowOf(of("sequence", of("loop", act(0), of("sequence", act(1), act(3))), act(2)))!, activities, false), back = steps.filter(({ name }) => name === names[1] || name === names[3]);
    expect(labels.map(({ text }) => text)).toEqual(["may repeat"]);
    expect(back).toHaveLength(2);
    for (const { y } of labels) for (const step of back) expect(Math.abs(y - step.y)).toBeGreaterThan(step.h / 2 + 5);
  });
});

describe("round RE: how long cases take", () => {
  it("is told in bands of a few days, so that those over the 30 days stand apart", () => {
    const next = drawn(3), days = Array.from({ length: 2600 }, (_, index) => index % 18 === 0 ? 30 + 3 * next() : 2 + 8 * (next() + next()));
    const buckets = durationBuckets(days.map((value, index) => ({ caseId: `A${index}`, seconds: value * 86_400, events: 5 }))), over = buckets.filter(({ from }) => from >= 30 * 86_400);
    expect(buckets.length).toBeGreaterThan(9);
    expect(over.reduce((sum, { count }) => sum + count, 0)).toBe(days.filter((value) => value >= 30).length);
    expect(Math.max(...buckets.map(({ count }) => count))).toBeLessThan(2600 / 2);
  });
  it("and the open band of a few far ones begins at a round number", () => {
    const bands = (first: number, over: number, far: number) => durationBuckets(Array.from({ length: 1200 }, (_, index) => ({ caseId: `A${index}`, seconds: index % 30 ? first + over * (index % 30) / 30 : far + 60 * index, events: 4 })));
    expect(bands(14 * 86_400, 79_200, 60 * 86_400).slice(-2).map(({ label }) => label)).toEqual(["14 days 20 h – 15 days", "15 days or more"]);
    const hours = bands(26 * 3600, 18 * 3600 - 60, 90 * 86_400).slice(-2);
    expect(hours.map(({ label }) => label)).toEqual(["42 hours – 2 days", "2 days or more"]);
    expect(hours[0].to).toBe(hours[1].from);
  });
});

describe("round RE: when a log is from", () => {
  const covered = (from: string, to: string) => periodCovered(UTC_CLOCK, [at(from), at(to)]);
  it.each([
    ["2025-01-06T08:00", "2026-02-28T17:00", "14 months", "6 Jan 2025 – 28 Feb 2026"],
    ["2025-03-03T08:00", "2025-03-28T17:00", "26 days", "3 Mar – 28 Mar 2025"],
    ["2019-01-01T08:00", "2024-12-30T17:00", "6 years", "1 Jan 2019 – 30 Dec 2024"],
  ])("%s to %s", (from, to, long, days) => { expect(covered(from, to)).toEqual({ long, days }); });
  it("is one day for a log of some hours, and nothing where there are no times", () => {
    expect(covered("2025-03-03T08:00", "2025-03-03T13:00")!.days).toBe("3 Mar 2025");
    expect([periodCovered(UTC_CLOCK, null), periodCovered(UTC_CLOCK, [5, 5])]).toEqual([null, null]);
  });
  const log = { dataset: "log", activities: [{ name: "A", count: 2, start_count: 1, end_count: 1 }], edges: [], variants: [], trace_count: 1, event_count: 2, traces: [] } as unknown as MineraExport;
  const shown = (props: Partial<Parameters<typeof Kpis>[0]> = {}) => renderToStaticMarkup(createElement(Kpis, { data: log, ...props }));
  it("stands among the figures instead of the pairs of steps", () => {
    const text = shown({ logSpan: [at("2025-01-06T08:00"), at("2026-02-28T17:00")] });
    expect(text).toContain("14 months"); expect(text).toContain("6 Jan 2025 – 28 Feb 2026"); expect(text).not.toContain("transitions");
    expect(shown()).toContain("transitions");
  });
  it("and the figures take one low line above the other views", () => { expect(shown({ compact: true })).toContain("kpis compact"); expect(shown()).not.toContain("compact"); });
});

describe("round RE: Timing's picture", () => {
  const NAMES = ["Submitted", "Paid", "Booked", "Held", "Decided"], WAITS = [0.1, 0.5, 9, 1];
  const log = (paths: number[][], waits = WAITS) => ({
    activities: NAMES.map((name) => ({ name, count: 100, start_count: 0, end_count: 0 })), variants: paths.map((activities, index) => ({ activities, count: 100 - index })),
    performance: { edges: waits.map((days, from) => ({ source: from, target: from + 1, stats: { count: 100, mean: days * 86_400, median: days * 86_400, total: days * 8_640_000, min: 0, max: days * 86_400 } })) },
  }) as unknown as MineraExport;
  it("begins with the steps cases lose most time between, not with the first three", () => { expect(stepsToDraw(log([[0, 1, 2, 3, 4]]))).toEqual(["Booked", "Held", "Decided"]); });
  it("takes the step before where nothing follows", () => { expect(stepsToDraw(log([[0, 1, 2, 3]]))).toEqual(["Paid", "Booked", "Held"]); });
  it("and the first steps where the log has no times", () => { expect(stepsToDraw({ ...log([[0, 1, 2, 3, 4]]), performance: undefined } as unknown as MineraExport)).toEqual(["Submitted", "Paid", "Booked"]); });
  it("says when its lines were", () => {
    const { ends, marks } = spectrumDates({ minTime: at("2025-02-03T08:00"), maxTime: at("2026-01-09T12:00") }, UTC_CLOCK)!;
    expect(ends).toEqual(["3 Feb 2025", "9 Jan 2026"]);
    expect(marks.map(({ label }) => label)).toContain("Sep");
    for (const mark of marks) expect(mark.at >= 0 && mark.at <= 1).toBe(true);
    const september = marks.find(({ label }) => label === "Sep")!;
    expect(september.at).toBeCloseTo((at("2025-09-01T00:00") - at("2025-02-03T08:00")) / (at("2026-01-09T12:00") - at("2025-02-03T08:00")), 2);
  });
  it("and nothing where its times are no dates", () => { expect(spectrumDates({ minTime: 5_000, maxTime: 90_000 }, UTC_CLOCK)).toBeNull(); });
});

describe("round RE: the network of people", () => {
  /** A portal that passes work on to every officer, and officers who pass it on to the next one and the one after. */
  const people = 13, names = ["online portal", ...Array.from({ length: people - 1 }, (_, index) => `officer${index}`)];
  const graph: ModelGraph = { nodes: names.map((name) => ({ id: name, label: name, detail: "" })), edges: names.slice(1).flatMap((name, index) => [["online portal", name], [name, "online portal"], [name, names[1 + (index + 1) % (people - 1)]], [name, names[1 + (index + 2) % (people - 1)]]].map(([source, target], place) => ({ id: `${name}-${place}`, source, target, label: "0.12", value: 0.12 }))) } as unknown as ModelGraph;
  const layout = modelGraphLayout(graph, "network"), numbers = (path: string) => path.match(/-?[\d.]+(?:e-?\d+)?/g)!.map(Number);
  it("has the one tied to all others in the middle, the others around it", () => {
    const hub = layout.nodes.find(({ id }) => id === "online portal")!, others = layout.nodes.filter((node) => node !== hub), xs = others.map(({ x }) => x), ys = others.map(({ y }) => y);
    expect(Math.abs(hub.x - (Math.min(...xs) + Math.max(...xs)) / 2)).toBeLessThan(hub.w / 2);
    expect(Math.min(...ys)).toBeLessThan(hub.y - hub.h); expect(Math.max(...ys)).toBeGreaterThan(hub.y + hub.h);
  });
  it("draws no tie over somebody it does not belong to", () => {
    const over: string[] = [];
    for (const edge of layout.edges) {
      const [ax, ay, bx, by, cx, cy, dx, dy] = numbers(edge.path);
      for (let step = 0; step <= 60; step++) {
        const t = step / 60, u = 1 - t, x = u ** 3 * ax + 3 * u * u * t * bx + 3 * u * t * t * cx + t ** 3 * dx, y = u ** 3 * ay + 3 * u * u * t * by + 3 * u * t * t * cy + t ** 3 * dy;
        for (const node of layout.nodes) if (node.id !== edge.source && node.id !== edge.target && Math.abs(x - node.x) < node.w / 2 && Math.abs(y - node.y) < node.h / 2) over.push(`${edge.id} over ${node.id}`);
      }
    }
    expect([...new Set(over)]).toEqual([]);
  });
  it("keeps its numbers off the names", () => {
    for (const { x, y, label } of layout.edges) for (const node of layout.nodes) expect(Math.abs(x - node.x) < node.w / 2 + label.length * 3 && Math.abs(y - 4 - node.y) < node.h / 2, `${label} on ${node.id}`).toBe(false);
  });
  it("sets a number above or below two boxes that leave it no room between them", () => {
    const boxes = [{ x: 0, y: 0, w: 100, h: 60 }, { x: 104, y: 0, w: 100, h: 60 }], spot = placeEdgeLabels([{ key: "a", x: 40, y: 0, text: "0.12", weight: 1 }], boxes).get("a")!;
    expect(Math.abs(spot.y)).toBeGreaterThan(30);
  });
});

describe("round RE: where something comes in by itself", () => {
  it("is a system, not a person", () => {
    for (const name of ["web", "online portal", "Portal", "web shop", "Webshop", "scanner", "Mobile app", "website"]) expect(systemNamed(name), name).toBe(true);
    for (const name of ["Portal team", "shop", "Web Schmidt", "Ann Webb", "Mail portal", "Customer portal", "App support"]) expect(systemNamed(name), name).toBe(false);
  });
});
