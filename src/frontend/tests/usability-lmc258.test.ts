// Round LM-C258: a process map reads from top to bottom where many cases are short; a net's longer arcs stay beside its boxes;
// a tree of many levels stands closer; a case's end is readable; and a step without a start stands where it happened.
import { afterEach, describe, expect, it, vi } from "vitest";
import { mineActiveDataset } from "../src/api";
import { attributeBreakdowns } from "../src/attribute-breakdown";
import { spanWords } from "../src/components/EventLogView";
import { computeLayout, type GraphLayout } from "../src/layout";
import { settledOrder } from "../src/map-order";
import { pathDetails } from "../src/map-details";
import { computePetriLayout } from "../src/petri-layout";
import { activitiesAtDetail, withCommonVariants } from "../src/process-map-detail";
import { figureColumns } from "../src/report-docx";
import { pageMap } from "../src/report-findings";
import { computeTreeLayout } from "../src/tree-layout";
import { type MineraExport, type PetriNetModel, type ProcessTreeNode, type Trace } from "../src/types";

vi.stubGlobal("document", { createElement: () => ({ getContext: () => ({ font: "", measureText: (text: string) => ({ width: text.length * 6.2 }) }) }) });
afterEach(() => { vi.restoreAllMocks(); });

/** What the server says of a log whose cases go these ways, so many of them each. */
function mined(names: readonly string[], ways: readonly (readonly [number, readonly number[]])[]): MineraExport {
  const activities = names.map((name) => ({ name, count: 0, start_count: 0, end_count: 0 })), edges = new Map<string, { source: number; target: number; count: number }>();
  let cases = 0, events = 0;
  for (const [count, steps] of ways) {
    cases += count; events += count * steps.length; activities[steps[0]].start_count += count; activities[steps.at(-1)!].end_count += count;
    steps.forEach((step, at) => { activities[step].count += count; if (at) { const key = `${steps[at - 1]}>${step}`, edge = edges.get(key) ?? { source: steps[at - 1], target: step, count: 0 }; edge.count += count; edges.set(key, edge); } });
  }
  return { dataset: "log", activities, edges: [...edges.values()], trace_count: cases, event_count: events, variants: ways.map(([count, steps]) => ({ count, activities: [...steps] })), resources: { resources: [] } } as unknown as MineraExport;
}
/** The steps of a map from top to bottom. */
const downwards = (data: MineraExport) => computeLayout(data).nodes.filter(({ id }) => id >= 0 && id < data.activities.length).sort((a, b) => a.y - b.y).map(({ id }) => id);

describe("round LM-C258: the order of a map's steps", () => {
  it("is the one most cases take, also where many cases stop early", () => {
    // Loans: half are declined as their third step; the others go on for eight more, back and forth between two calls.
    const data = mined(["Submitted", "Partly submitted", "Declined", "Pre-accepted", "Accepted", "Call", "Offer", "Signed"],
      [[500, [0, 1, 2]], [500, [0, 1, 3, 4, 5, 6, 5, 6, 5, 6, 7]]]), order = downwards(data);
    expect(order.slice(0, 2)).toEqual([0, 1]);
    expect([3, 4, 5, 6, 7].map((id) => order.indexOf(id))).toEqual([...[3, 4, 5, 6, 7].map((id) => order.indexOf(id))].sort((a, b) => a - b));
    // Every step stands lower than the one its cases come from.
    const y = new Map(computeLayout(data).nodes.map((node) => [node.id, node.y]));
    for (const [from, to] of [[0, 1], [1, 2], [1, 3], [3, 4], [4, 5], [5, 6], [6, 7]]) expect(y.get(to)).toBeGreaterThan(y.get(from)!);
  });
  it("moves a step to where the most paths go on, and not for a few of them", () => {
    const paths = [{ source: 0, target: 1, count: 100 }, { source: 1, target: 2, count: 100 }, { source: 2, target: 3, count: 100 }];
    expect(settledOrder([0, 2, 1, 3], paths, 2)).toEqual([0, 1, 2, 3]);
    expect(settledOrder([0, 2, 1, 3], [...paths, { source: 2, target: 1, count: 99 }], 2)).toEqual([0, 2, 1, 3]);
    expect(settledOrder([], [], 0)).toEqual([]);
  });
  it("puts a step that cases only come back to below the step they come from", () => {
    // Nothing goes on to 1 from above it, and no case starts there.
    const paths = [{ source: 0, target: 2, count: 100 }, { source: 2, target: 1, count: 40 }, { source: 1, target: 2, count: 40 }], starts = (id: number) => id === 0;
    expect(settledOrder([0, 1, 2], paths, 2, starts)).toEqual([0, 2, 1]);
    expect(settledOrder([0, 1, 2], paths, 2, (id) => id < 2)).toEqual([0, 1, 2]);
    // Fewer than are worth a move stay where they are.
    expect(settledOrder([0, 1, 2], [paths[0], { source: 2, target: 1, count: 1 }], 2, starts)).toEqual([0, 1, 2]);
  });
});

describe("round LM-C258: the map of the report's page", () => {
  /** A stand-in for the layout: every step a row, by the mean place two to a row; so high that a page holds `rows` of them. */
  const page = (rows: number, two: number, back = 0) => pageMap(mined(Array.from({ length: 24 }, (_, at) => `Step ${at}`), [[100, Array.from({ length: 24 }, (_, at) => at)]]), (data, hidden, _gap, worth) => {
    const nodes = data.activities.flatMap((_, id) => hidden?.has(id) ? [] : [{ id }]);
    return { nodes: nodes.map((node, at) => ({ ...node, x: 0, y: 100 * at })), terminals: [], edges: [{ source: 0, target: 1, count: 100 }, { source: 1, target: 0, count: worth === Infinity ? back : 0 }], showLabels: true, showsAll: worth === Infinity, fit: { x: 0, y: 0, w: 100, h: nodes.length / (worth === Infinity ? two : 1) * 100 } } as unknown as GraphLayout;
  }, { width: 900, height: rows * 100 }).layout;
  it("is in the order most cases take, unless it holds far fewer steps so", () => {
    expect(page(12, 1.2)).toMatchObject({ showsAll: false }); expect(page(12, 1.2).nodes).toHaveLength(12);
    expect(page(12, 1.8)).toMatchObject({ showsAll: true }); expect(page(12, 1.8).nodes).toHaveLength(21);
    expect(page(12, 1.8, 30)).toMatchObject({ showsAll: false });
    expect(page(24, 1.8)).toMatchObject({ showsAll: false });
  });
});

describe("round LM-C258: a net's longer arcs", () => {
  const STEPS = 8;
  /** Steps one after the other, and from the first place a silent way to each later one. */
  const net: PetriNetModel = { place_count: STEPS + 1, source: 0, sink: STEPS,
    transitions: [...Array.from({ length: STEPS }, (_, at) => ({ activity: at, inputs: [at], outputs: [at + 1] })), ...Array.from({ length: STEPS - 2 }, (_, at) => ({ activity: null, inputs: [0], outputs: [at + 2] }))] };
  const layout = computePetriLayout(net, mined(Array.from({ length: STEPS }, (_, at) => `Step number ${at}`), [[10, Array.from({ length: STEPS }, (_, at) => at)]]));
  const boxes = [...layout.transitions.map(({ x, y, w, h }) => ({ x, y, w: w / 2, h: h / 2 })), ...layout.places.map(({ x, y, r }) => ({ x, y, w: r, h: r }))];
  /** The points a path is drawn through. */
  const points = (path: string) => [...path.matchAll(/(-?[\d.]+) (-?[\d.]+)/g)].map(([, x, y]) => ({ x: +x, y: +y }));
  it("run between the boxes, not in curves below all of them", () => {
    const lowest = Math.max(...boxes.map(({ y, h }) => y + h));
    for (const { path } of layout.arcs) for (const { y } of points(path)) expect(y).toBeLessThanOrEqual(lowest + 60);
  });
  it("cross no box on their way", () => {
    for (const { path, transition, place } of layout.arcs) {
      const ends = [layout.transitions.find(({ id }) => id === transition)!, layout.places.find(({ id }) => id === place)!];
      // The level parts, which are what stands beside a box.
      for (const [, x, y, to] of path.matchAll(/(-?[\d.]+) (-?[\d.]+) L (-?[\d.]+) \2(?= |$)/g))
        for (const box of boxes) if (!ends.some((end) => end.x === box.x && end.y === box.y))
          expect(Math.abs(+y - box.y) >= box.h || Math.max(+x, +to) <= box.x - box.w || Math.min(+x, +to) >= box.x + box.w).toBe(true);
    }
  });
});

describe("round LM-C258: the levels of a process tree", () => {
  const log = mined(Array.from({ length: 12 }, (_, at) => `Step ${at}`), [[1, Array.from({ length: 12 }, (_, at) => at)]]);
  const tree = (levels: number): ProcessTreeNode => levels === 1 ? { operator: "activity", activity: 0 } : { operator: "sequence", children: [{ operator: "activity", activity: levels }, tree(levels - 1)] };
  const apart = (levels: number) => { const ys = [...new Set(computeTreeLayout(tree(levels), log).nodes.map(({ y }) => y))].sort((a, b) => a - b); return ys[1] - ys[0]; };
  it("stand closer where there are many, with their circles and boxes still apart", () => { expect(apart(4)).toBe(92); expect(apart(9)).toBeLessThan(75); expect(apart(9)).toBeGreaterThan(18 + 19 + 10); });
});

describe("round LM-C258: the cases of the Event log", () => {
  it("name a zone both times share once", () => {
    expect(spanWords("2011-10-01T00:38:44+02:00", "2011-10-13T10:37:37+02:00")).toBe("2011-10-01 00:38:44 → 2011-10-13 10:37:37 +02:00");
    expect(spanWords("2011-10-01T00:38:44+02:00", "2011-11-13T10:37:37+01:00")).toBe("2011-10-01 00:38:44 +02:00 → 2011-11-13 10:37:37 +01:00");
    expect(spanWords("2011-10-01T00:38:44+02:00", "2011-10-01T00:38:44+02:00")).toBe("2011-10-01 00:38:44 +02:00");
    expect(spanWords("2011-10-01", "2011-10-13", true)).toBe("2011-10-01 → 2011-10-13");
  });
});

describe("round LM-C258: cases by attribute", () => {
  it("begin with a column most cases have, not with one hardly any has", () => {
    const cases = Array.from({ length: 200 }, (_, at) => ({ case_id: `c${at}`, attributes: {}, events: ["Open", "Close"].map((activity, step) => ({ activity, timestamp: `2024-01-0${1 + step}T10:00:00Z`,
      attributes: { ...(at < 6 ? { "step outcome": at % 2 ? "aborted" : "withdrawn" } : {}), Region: `Region ${(at + step) % 4}` } })) })) as unknown as Trace[];
    const keys = attributeBreakdowns(cases).map(({ key }) => key);
    expect(keys).toContain("step outcome"); expect(keys.indexOf("Region")).toBeLessThan(keys.indexOf("step outcome"));
  });
});

describe("round LM-C258: a map without its rare steps, where steps have starts", () => {
  // Calls that a state falls into: 100 begin before "Selected" and end after it. The log lists "Selected" first, the map's paths go by the starts.
  const log = mined(["Received", "Call", "Selected", "Closed", "Checked"], [[95, [0, 2, 1, 3]], [5, [0, 2, 1, 4, 3]]]);
  const data = { ...log, edges: [{ source: 0, target: 1, count: 100 }, { source: 1, target: 2, count: 100 }, { source: 2, target: 3, count: 95 }, { source: 2, target: 4, count: 5 }, { source: 4, target: 3, count: 5 }],
    path_variants: [{ count: 95, activities: [0, 1, 2, 3] }, { count: 5, activities: [0, 1, 2, 4, 3] }] } as MineraExport;
  const paths = ({ edges }: MineraExport) => edges.map(({ source, target, count }) => `${source}>${target}:${count}`).sort();
  it("keeps the paths it has with them", () => {
    const { data: shown, hidden } = activitiesAtDetail(data, 80);
    expect([...hidden]).toEqual([4]); expect(paths(shown)).toEqual(["0>1:100", "1>2:100", "2>3:100"]);
    expect(shown.activities.map(({ start_count, end_count }) => [start_count, end_count])).toEqual([[100, 0], [0, 0], [0, 0], [0, 100], [0, 0]]);
    expect(pathDetails(shown, data, 0, 1, hidden)).toMatchObject({ times: 100, cases: 100, direct: true });
    // Without the ways of their own the variants are all there is.
    expect(paths(activitiesAtDetail(log, 80).data)).toEqual(["0>2:100", "1>3:100", "2>1:100"]);
  });
  it("and so does the map of a page, where the log has very many variants", () => {
    const many = Array.from({ length: 5000 }, () => ({ count: 1, activities: [0, 2, 1, 4, 3] })), page = withCommonVariants({ ...data, trace_count: 5000, variants: many, path_variants: many.map(({ count }) => ({ count, activities: [0, 1, 2, 4, 3] })) } as MineraExport, 4);
    expect(page.path_variants).toHaveLength(1); expect(page.path_variants![0]).toMatchObject({ count: 5000 }); expect(page.path_variants![0].activities.slice(0, 3)).toEqual([0, 1, 2]);
  });
});

describe("round LM-C258: the figures at the top of the Word report", () => {
  it("are not broken in two", () => {
    const PAGE = 9000, room = (values: string[]) => { const { widths, size } = figureColumns(values, PAGE); return widths.map((width, at) => (width - 120) / (values[at].length * size * 5)); };
    expect(figureColumns(["24", "19 hours", "4,336"], PAGE)).toEqual({ widths: [3000, 3000, 3000], size: 30 });
    const six = ["13,087", "164,575", "24", "4,336", "19 hours", "177,634,511"];
    for (const values of [six, ["1,234,567,890", "9,876,543,210", "177,634,511", "1,364,575", "3.5 months", "4,336,112"]]) {
      // A bold digit of Calibri is a little over half as wide as high: 5.07 twentieths of a point for each half point of its size.
      expect(Math.min(...room(values))).toBeGreaterThan(1.014); expect(figureColumns(values, PAGE).widths.reduce((a, b) => a + b, 0)).toBeLessThanOrEqual(PAGE);
    }
    expect(figureColumns(six, PAGE).size).toBe(30);
  });
});

describe("round LM-C258: a step without a start", () => {
  it("is asked for where it happened, in tables and XES logs", async () => {
    for (const name of ["loans.csv", "loans.xes"]) {
      const forms: FormData[] = [];
      vi.stubGlobal("fetch", vi.fn(async (_url: string, init?: RequestInit) => { if (init?.body instanceof FormData) forms.push(init.body); return new Response("{}", { status: 200, headers: { "Content-Type": "application/json" } }); }));
      await mineActiveDataset(new File(["x"], name)).catch(() => undefined);
      expect(forms[0].get("blank_starts_at_end")).toBe("true");
    }
  });
});
