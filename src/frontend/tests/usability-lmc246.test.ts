import { afterEach, describe, expect, it, vi } from "vitest";
import { rolesByFile } from "../src/components/CsvColumnPicker";
import { stepNames } from "../src/csv-milestones";
import type { GroupOverview } from "../src/group-overview";
import { ACROSS_GAP, computeLayout, type EdgeLayout, type GraphLayout } from "../src/layout";
import { chartXml, type ChartLook } from "../src/office-chart";
import { child, nodesOf, parseXml, within, attribute, type XmlNode } from "../src/office-template";
import { drawnAsShapes, mapShapes, type MapLook } from "../src/office-map";
import type { Report } from "../src/report";
import { reportDocx } from "../src/report-docx";
import { slideMap } from "../src/report-findings";
import { mapPicture, periodsPicture } from "../src/report-pictures";
import { reportPptx, reportSlides } from "../src/report-pptx";
import { longDuration } from "../src/timing-overview";
import type { MineraExport } from "../src/types";
import { archiveEntries, extractEntry } from "../src/zip-archive";

// Round LM-C246: the process map on a slide is boxes and arrows, and the periods' chart says since when they changed.

const box = (id: number, name: string, x: number, y: number, w = 100, h = 46) => ({ id, name, lines: [name], count: 10, x, y, w, h });
const edge = (source: number, target: number, path: string, more: Partial<EdgeLayout> = {}): EdgeLayout => ({ key: `${source}>${target}`, source, target, count: 1_234, back: false, path, headPoints: "0,0 1,1 2,2", label: { x: 10, y: 10 }, width: 2, opacity: 0.5, ...more });
const nodes = [box(0, "Received", 200, 100), box(1, "Check & decide", 160, 230), box(2, "Paid", 420, 230)];
const layout: GraphLayout = {
  nodes, terminals: [{ id: -1, label: "START", x: 200, y: 20, w: 64, h: 24 }, { id: -2, label: "END", x: 160, y: 330, w: 64, h: 24 }], fit: { x: 0, y: 0, w: 520, h: 360 }, showLabels: true,
  edges: [edge(-1, 0, "M 200 32 C 200 50, 200 60, 200 77"), edge(0, 1, "M 190 123 C 190 160, 170 170, 170 207", { width: 5 }), edge(1, 0, "M 150 207 C 150 170, 180 160, 180 123", { back: true }), edge(0, 2, "M 230 123 C 230 160, 420 170, 420 207"), edge(1, 1, "M 210 217 C 238 201, 238 258, 210 242"), edge(1, -2, "M 160 253 C 160 270, 160 300, 160 318")],
};
const picture = mapPicture(layout), report = (blocks: unknown[]) => ({ title: "Claims", about: [["Of 9 cases"]], notes: "", sections: [{ id: "map", title: "Process map", blocks }] }) as unknown as Report;
const LOOK: MapLook = { ink: `<a:schemeClr val="tx1"/>`, soft: `<a:schemeClr val="tx2"/>`, paper: `<a:schemeClr val="bg1"/>`, behind: null, box: `<a:schemeClr val="bg2"/>`, paint: (_, alpha = 1) => `<a:schemeClr val="accent1"><a:alpha val="${alpha * 100_000}"/></a:schemeClr>`, letter: 1 };
const drawn = (scale = 1, map = picture.map!) => { const { xml, count } = mapShapes(map, LOOK, { left: 0, top: 0, scale, first: 1_000, alt: picture.alt }); return { root: parseXml(xml.replace("<p:grpSp>", `<p:grpSp xmlns:p="p" xmlns:a="a">`)), xml, count }; };
const shapes = (root: XmlNode) => new Map(nodesOf(root).filter(({ name }) => /sp$/i.test(name) && name !== "p:grpSpPr").map((shape) => { const about = child(shape, shape.name === "p:cxnSp" ? "nvCxnSpPr" : "nvSpPr", "cNvPr"); return [attribute(about, "name")!, { shape, id: attribute(about, "id")! }] as const; }));
const PX = 12_700;
const frameOf = (shape: XmlNode) => { const place = child(shape, "spPr", "xfrm"), at = (of: string, name: string) => Number(attribute(child(place, of), name)) / PX; return { x: at("off", "x"), y: at("off", "y"), w: at("ext", "cx"), h: at("ext", "cy"), rot: attribute(place, "rot"), flipH: attribute(place, "flipH"), flipV: attribute(place, "flipV") }; };
const unzipped = async (blob: Blob) => { const file = new File([blob], "x.zip"), parts = new Map<string, Blob>(); for (const entry of await archiveEntries(file)) parts.set(entry.path, await extractEntry(file, entry)); return parts; };

describe("round LM-C246: a map as shapes", () => {
  it("has a box a step with its name and figure, and an arrow a path, each called for what it is", () => {
    const { root, xml, count } = drawn(), all = shapes(root);
    expect([...all.keys()].filter((name) => /^(Step|Start|End)/.test(name))).toEqual(["Start", "End", "Step: Received", "Step: Check &amp; decide", "Step: Paid"].map((name) => name.replace("&amp;", "&")));
    expect(all.has("Path: Received to Check & decide")).toBe(true); expect(all.has("Path: Check & decide again")).toBe(true); expect(all.has("Cases: Received to Paid")).toBe(true);
    expect(xml).toContain("<a:t>Check &amp; decide</a:t>"); expect(xml).toContain("<a:t>1,234</a:t>");
    // Every shape has a number of its own, and as many are used as said.
    const ids = [...within(root, "cNvPr")].map((own) => Number(attribute(own, "id")));
    expect(new Set(ids).size).toBe(ids.length); expect(Math.min(...ids)).toBe(1_000); expect(Math.max(...ids)).toBe(1_000 + count - 1);
    expect(frameOf(all.get("Step: Received")!.shape)).toMatchObject({ x: 150, y: 77, w: 100, h: 46 });
  });
  it("ties an arrow to the boxes above and below, where it ends", () => {
    const all = shapes(drawn().root), tied = (name: string) => { const { shape } = all.get(name)!, ends = child(shape, "nvCxnSpPr", "cNvCxnSpPr"); return ["stCxn", "endCxn"].map((of) => child(ends, of)!).map((own) => ({ id: attribute(own, "id"), idx: Number(attribute(own, "idx")) })); };
    const site = (name: string, idx: number) => { const shape = all.get(name)!.shape, frame = frameOf(shape), guides = new Map(nodesOf(child(shape, "spPr", "custGeom", "gdLst")).map((guide) => { const [, part, , whole] = attribute(guide, "fmla")!.split(" "); return [attribute(guide, "name"), Number(part) / Number(whole)] as const; })); return [frame.x + guides.get(`connsiteX${idx}`)! * frame.w, frame.y + guides.get(`connsiteY${idx}`)! * frame.h]; };
    const near = (found: number[], x: number, y: number) => { expect(found[0]).toBeCloseTo(x, 1); expect(found[1]).toBeCloseTo(y, 1); };
    const [from, to] = tied("Path: Received to Check & decide");
    expect([from.id, to.id]).toEqual([all.get("Step: Received")!.id, all.get("Step: Check & decide")!.id]); near(site("Step: Received", from.idx), 190, 123); near(site("Step: Check & decide", to.idx), 170, 207);
    const [below, above] = tied("Path: Check & decide to Received"); near(site("Step: Check & decide", below.idx), 150, 207); near(site("Step: Received", above.idx), 180, 123);
  });
  it("turns an arrow so that it begins and ends where the path does", () => {
    const { root } = drawn(), mirrored = drawn(1, mapPicture({ ...layout, edges: [edge(0, 1, "M 170 123 C 170 160, 190 170, 190 207"), edge(1, 0, "M 180 207 C 180 170, 160 160, 160 123")] }).map).root;
    // A connector runs from its upper left to its lower right corner, before it is flipped and then turned.
    const ends = (name: string, all = shapes(root)) => { const { x, y, w, h, rot = "0", flipH, flipV } = frameOf(all.get(name)!.shape), turn = Number(rot) / 60_000 * Math.PI / 180, middle = [x + w / 2, y + h / 2]; return [-1, 1].map((side) => { const dx = side * w / 2 * (flipH ? -1 : 1), dy = side * h / 2 * (flipV ? -1 : 1); return [middle[0] + dx * Math.cos(turn) - dy * Math.sin(turn), middle[1] + dx * Math.sin(turn) + dy * Math.cos(turn)].map(Math.round); }); };
    expect(ends("Path: Received to Check & decide")).toEqual([[190, 123], [170, 207]]); expect(ends("Path: Check & decide to Received")).toEqual([[150, 207], [180, 123]]); expect(ends("Path: Start to Received")).toEqual([[200, 32], [200, 77]]);
    expect(ends("Path: Received to Check & decide", shapes(mirrored))).toEqual([[170, 123], [190, 207]]); expect(ends("Path: Check & decide to Received", shapes(mirrored))).toEqual([[180, 207], [160, 123]]);
  });
  it("draws a path to a box that stands apart, or back to the same one, as a line of its own", () => {
    const all = shapes(drawn().root);
    for (const name of ["Path: Received to Paid", "Path: Check & decide again"]) { const { shape } = all.get(name)!; expect(shape.name).toBe("p:sp"); expect([...within(shape, "cubicBezTo")]).toHaveLength(1); }
    expect(frameOf(all.get("Path: Received to Paid")!.shape)).toMatchObject({ x: 230, y: 123, w: 190, h: 84 });
  });
  it("stays a picture where it has too many shapes to be moved one by one", () => {
    expect(drawnAsShapes(picture.map!)).toBe(true);
    expect(mapPicture({ ...layout, edges: Array.from({ length: 500 }, (_, i) => edge(0, 1, layout.edges[1].path, { key: `${i}` })) }).map).toBeUndefined();
  });
});

describe("round LM-C246: the report", () => {
  it("has the map as shapes in a presentation and as a picture in a document", async () => {
    let pictures = 0;
    const own = report([{ kind: "text", small: true, text: ["The steps."] }, { kind: "picture", ...picture }]), draw = async () => { pictures++; return new Uint8Array([1]); };
    const slides = await unzipped(await reportPptx(own, draw)), slide = await slides.get("ppt/slides/slide2.xml")!.text();
    expect(pictures).toBe(0); expect(slide).toContain("<p:grpSp>"); expect(slide).toContain(`name="Step: Received"`); expect([...slides.keys()].some((name) => name.includes("media"))).toBe(false);
    await reportDocx(own, draw); expect(pictures).toBe(1);
  });
  it("numbers the shapes of two maps on a slide apart", () => {
    const [, slide] = reportSlides(report([{ kind: "picture", ...picture, height: 100 }, { kind: "picture", ...picture, height: 100 }])).slides, ids = [...slide.matchAll(/<p:cNvPr id="(\d+)"/g)].map(([, id]) => id);
    expect(slide.match(/<p:grpSp>/g)).toHaveLength(2); expect(new Set(ids).size).toBe(ids.length);
  });
  it("draws a dashed line in the periods' chart at the one since which cases take longer", () => {
    const DAY = 86_400, overview = (change: number | null) => ({ names: ["A", "B"], times: [{ from: 0, to: 1 }], targets: [], change: change === null ? null : { row: change }, rows: ["Jan 2025", "Feb 2025", "Mar 2025"].map((month, i) => ({ name: { short: month, words: month }, cases: 9, mean: (3 + i) * DAY, median: (2 + i) * DAY, perCase: Float64Array.from([(3 + i) * DAY]), unfinished: false, targets: [] })) }) as unknown as GroupOverview;
    const [chart] = periodsPicture(overview(1), longDuration)!.charts!, last = chart.series[chart.series.length - 1];
    expect(last).toMatchObject({ name: "Since Feb 2025", values: [null, 5, null], upright: true });
    const xml = chartXml(chart, { ink: LOOK.ink, soft: LOOK.soft, rule: LOOK.soft, size: 11, colours: null, themed: true } satisfies ChartLook, 800, 200);
    expect(xml.match(/<c:errBars>/g)).toHaveLength(1); expect(xml).toContain(`<a:prstDash val="dash"/>`);
    expect(periodsPicture(overview(null), longDuration)!.charts![0].series.some(({ upright }) => upright)).toBe(false);
  });
});

describe("round LM-C246: a map from left to right", () => {
  const names = ["Receive invoice", "Scan and index", "Request missing order number", "Receive answer from supplier", "Check against purchase order", "Correct booking", "Approve by head of department", "Post invoice", "Pay invoice", "Reject invoice"];
  const log = (variants: [number, number[]][]) => {
    const activities = names.map((name) => ({ name, count: 0, start_count: 0, end_count: 0 })), edges = new Map<string, { source: number; target: number; count: number }>();
    for (const [count, steps] of variants) { steps.forEach((id, i) => { activities[id].count += count; if (i) { const key = `${steps[i - 1]}>${id}`, held = edges.get(key) ?? { source: steps[i - 1], target: id, count: 0 }; held.count += count; edges.set(key, held); } }); activities[steps[0]].start_count += count; activities[steps[steps.length - 1]].end_count += count; }
    return { dataset: "t", trace_count: variants.reduce((sum, [count]) => sum + count, 0), event_count: 1, activities, edges: [...edges.values()], variants: variants.map(([count, activities]) => ({ count, activities })) } as unknown as MineraExport;
  };
  const data = log([[400, [0, 1, 4, 7, 8]], [300, [0, 1, 4, 6, 7, 8]], [240, [0, 1, 2, 3, 4, 7, 8]], [95, [0, 1, 4, 5, 4, 4, 7, 8]], [50, [0, 1, 4, 9]], [16, [0, 1, 4, 6, 9]]]);
  const width = () => { const context = { font: "", measureText: (text: string) => ({ width: text.length * 7 }) }; vi.stubGlobal("document", { createElement: () => ({ getContext: () => context }) }); };
  afterEach(() => { vi.unstubAllGlobals(); });

  it("goes from the start on the left to the end on the right, no box on another", () => {
    width();
    const map = computeLayout(data, undefined, ACROSS_GAP, true), all = [...map.nodes, ...map.terminals], of = (id: number) => map.nodes.find((node) => node.id === id)!;
    expect(of(0).x).toBeLessThan(of(1).x); expect(of(1).x).toBeLessThan(of(4).x); expect(of(7).x).toBeLessThan(of(8).x);
    expect(Math.min(...all.map(({ x }) => x))).toBe(map.terminals[0].x); expect(Math.max(...all.map(({ x }) => x))).toBe(map.terminals[1].x);
    for (const a of all) for (const b of all) if (a !== b) expect(Math.abs(a.x - b.x) < (a.w + b.w) / 2 && Math.abs(a.y - b.y) < (a.h + b.h) / 2).toBe(false);
    for (const { source, target, path } of map.edges) {
      if (source < 0 || target < 0 || source === target || of(source).x > of(target).x) continue;
      const points = path.match(/-?[\d.]+/g)!.map(Number), from = of(source), to = of(target);
      expect(points[0]).toBeCloseTo(from.x + from.w / 2, 5); expect(points[points.length - 2]).toBeCloseTo(to.x - to.w / 2, 5);
    }
  });
  it("shows all the steps on a slide, of which fewer fitted below each other", () => {
    width();
    const { layout: map, note } = slideMap(data);
    expect(map.across).toBe(true); expect(map.nodes).toHaveLength(names.length); expect(note ?? "").not.toContain("Not on it");
    // Round LM-C247: in two lines, which fill the slide.
    expect(map.folded).toBe(true); expect(map.fit.w).toBeGreaterThan(1.3 * map.fit.h);
  });
  it("ties its arrows to the sides of the boxes", () => {
    width();
    const tied = (log: MineraExport) => { const all = shapes(drawn(1, mapPicture(slideMap(log).layout).map!).root); return { all, of: (name: string) => { const { shape } = all.get(name)!; expect(shape.name).toBe("p:cxnSp"); return frameOf(shape); } }; }, { all, of } = tied(data);
    const ahead = of("Path: Receive invoice to Scan and index"), from = frameOf(all.get("Step: Receive invoice")!.shape), to = frameOf(all.get("Step: Scan and index")!.shape);
    expect(ahead.x).toBeCloseTo(from.x + from.w, 0); expect(ahead.x + ahead.w).toBeCloseTo(to.x, 0); expect(ahead.rot).toBeUndefined(); expect(ahead.flipH).toBeUndefined();
    // Between the check and its correction one arrow runs each way, where they stand side by side.
    const pair = ["Path: Check against purchase order to Correct booking", "Path: Correct booking to Check against purchase order"].map(tied(log([[100, [0, 1, 4, 5, 4, 7, 8]], [90, [0, 1, 4, 5, 7, 8]]])).of);
    expect(pair.filter(({ flipH }) => flipH === "1")).toHaveLength(1);
  });
});

describe("round LM-C246: the column picker", () => {
  const at = (i: number, minutes: number) => new Date(Date.UTC(2025, 0, 2 + i, 9, minutes)).toISOString().slice(0, 19).replace("T", " ");
  it("takes the kind of an event frame as the step, not how long it took (AVEVA PI)", () => {
    const steps = ["Charge", "Heat", "React", "Cool"], names = ["Name", "Template", "Start Time", "End Time", "Duration", "Primary Referenced Element", "Batch ID"];
    const rows = Array.from({ length: 120 }, (_, i) => { const batch = Math.floor(i / 4), step = steps[i % 4]; return [`Batch ${batch} ${step}`, step, at(batch, i % 4 * 60), at(batch, i % 4 * 60 + 40), `0.00:${10 + i % 45}:00`, `Reactor ${(i * 7) % 3}`, `B-${4400 + batch}`]; });
    expect(rolesByFile(names, rows, undefined)).toMatchObject({ caseColumn: "Batch ID", activityColumn: "Template" });
  });
  it("leaves the whole of \"Date/Time\" out of a step's name (ImageTrend)", () => {
    expect(stepNames(["PSAP Call Date/Time", "Unit En Route Date/Time", "Dispatch Notified Date/Time", "Ship Date"])).toEqual(["PSAP Call", "Unit En Route", "Dispatch Notified", "Ship Date"]);
  });
});
