// Round LM-C259: a long net goes on in rows, a case of one day says the day once, a picked variant lights up the way its cases took,
// and a log with a thin beginning opens on the time its work lies in.
import { describe, expect, it, vi } from "vitest";
import { spanWords } from "../src/components/EventLogView";
import { foldedRows } from "../src/cross-table";
import { buildDottedChart } from "../src/dotted-chart";
import { mainSpanSlices } from "../src/far-dates";
import { UTC_CLOCK } from "../src/log-clock";
import { netRows, type NetColumn } from "../src/net-rows";
import { computePetriLayout, type PetriLayout } from "../src/petri-layout";
import { plainText } from "../src/log-parts";
import { inShort } from "../src/report";
import { reportFindingSlices } from "../src/report-findings";
import { wholly } from "../src/slices";
import { type MineraExport, type PetriNetModel, type Trace } from "../src/types";
import { wayOfVariant } from "../src/variant-steps";
import { worthOverTime } from "../src/case-worth";
import { workOverTime, workSplit } from "../src/work-over-time";

vi.stubGlobal("document", { createElement: () => ({ getContext: () => ({ font: "", measureText: (text: string) => ({ width: text.length * 6.2 }) }) }) });

const column = (at: number, crossing = 1): NetColumn => ({ left: at * 100, right: at * 100 + 60, top: -20, bottom: 20, crossing });

describe("round LM-C259: a net in rows", () => {
  const STEPS = 20, names = { activities: Array.from({ length: STEPS }, (_, at) => ({ name: `Step number ${at}` })) };
  /** Steps one after the other, a silent way past three of them, one back over two, and one step beside another. */
  const net: PetriNetModel = { place_count: STEPS + 1, source: 0, sink: STEPS, transitions: [
    ...Array.from({ length: STEPS }, (_, at) => ({ activity: at, inputs: [at], outputs: [at + 1] })),
    ...[[4, 7], [9, 14], [16, 14], [12, 8]].map(([from, to]) => ({ activity: null, inputs: [from], outputs: [to] })),
  ] };
  const straight = computePetriLayout(net, names), rows = straight.inRoom!(1000, 560);
  const boxes = ({ transitions, places }: PetriLayout) => [...transitions.map(({ x, y, w, h }) => ({ x, y, w: w / 2, h: h / 2 })), ...places.map(({ x, y, r }) => ({ x, y, w: r, h: r }))];
  /** The points a path is drawn through, with the ends of its curves only. */
  const points = (path: string) => [...path.matchAll(/([MLQC]) ([^MLQC]+)/g)].map(([, , numbers]) => numbers.match(/-?[\d.]+(?:e-?\d+)?/g)!.map(Number).slice(-2)).map(([x, y]) => ({ x, y }));

  it("is seen whole where its one line was a strip of which a fifth fitted", () => {
    expect(straight.folded).toBeUndefined(); expect(rows.folded).toBe(true);
    expect(straight.fit.w).toBeGreaterThan(3 * 1000 * 1.35);
    expect(rows.fit.w).toBeLessThanOrEqual(1000 * 1.65); expect(rows.fit.h).toBeLessThanOrEqual(560 * 1.65);
    expect(rows.transitions).toHaveLength(straight.transitions.length); expect(rows.arcs.map(({ key }) => key)).toEqual(straight.arcs.map(({ key }) => key));
  });
  it("reads like a text: every step right of the one before it or in the next row", () => {
    const at = rows.transitions.filter(({ silent }) => !silent).sort((a, b) => a.id - b.id);
    for (let i = 1; i < at.length; i += 1) expect(at[i].x > at[i - 1].x || at[i].y - at[i - 1].y > 38).toBe(true);
  });
  it("lets no two boxes and no arc lie over a box", () => {
    const own = boxes(rows);
    own.forEach((a, i) => own.slice(i + 1).forEach((b) => expect(Math.abs(a.x - b.x) >= a.w + b.w || Math.abs(a.y - b.y) >= a.h + b.h).toBe(true)));
    for (const { path, transition, place } of rows.arcs) {
      const ends = [rows.transitions.find(({ id }) => id === transition)!, rows.places.find(({ id }) => id === place)!], line = points(path);
      for (let i = 1; i < line.length; i += 1) {
        const [a, b] = [line[i - 1], line[i]];
        if (a.x !== b.x && a.y !== b.y) continue;
        for (const box of own) if (!ends.some((end) => end.x === box.x && end.y === box.y))
          expect(Math.max(a.x, b.x) <= box.x - box.w || Math.min(a.x, b.x) >= box.x + box.w || Math.max(a.y, b.y) <= box.y - box.h || Math.min(a.y, b.y) >= box.y + box.h).toBe(true);
      }
    }
  });
  it("ends every arc at its own box", () => {
    for (const { path, transition, place, input } of rows.arcs) {
      const step = rows.transitions.find(({ id }) => id === transition)!, circle = rows.places.find(({ id }) => id === place)!, line = points(path), [from, to] = input ? [line.at(-1)!, line[0]] : [line[0], line.at(-1)!];
      expect(Math.abs(Math.abs(from.x - step.x) - step.w / 2)).toBeLessThan(0.01); expect(Math.abs(from.y - step.y)).toBeLessThanOrEqual(step.h / 2);
      expect(Math.hypot(to.x - circle.x, to.y - circle.y)).toBeCloseTo(circle.r, 3);
    }
  });
  it("stays one line where that is read whole, or where the panel's size is not known", () => {
    expect(straight.inRoom!(6000, 560).folded).toBeUndefined(); expect(straight.inRoom!(0, 0).folded).toBeUndefined();
    const short = computePetriLayout({ place_count: 3, source: 0, sink: 2, transitions: [0, 1].map((at) => ({ activity: at, inputs: [at], outputs: [at + 1] })) }, names);
    expect(short.inRoom!(1000, 560).folded).toBeUndefined();
    expect(straight.inRoom!(1000, 560)).toBe(rows);
  });
  it("breaks where the fewest arcs pass, and not at all where many do", () => {
    const columns = Array.from({ length: 12 }, (_, at) => column(at, at === 6 ? 1 : 5));
    expect(netRows(columns, 760)!.starts).toEqual([6]);
    expect(netRows(Array.from({ length: 12 }, (_, at) => column(at, 9)), 700)).toBeNull();
    expect(netRows(columns, 5000)).toBeNull();
  });
});

describe("round LM-C259: the times of a case", () => {
  it("say the day once where the case begins and ends on it", () => {
    expect(spanWords("2011-10-01T08:15:39+02:00", "2011-10-01T08:16:21+02:00")).toBe("2011-10-01 08:15:39 → 08:16:21 +02:00");
    expect(spanWords("2024-03-01 08:15", "2024-03-01 17:30", false, true)).toBe("2024-03-01 08:15 → 17:30");
    // Two zones, two days, or days alone.
    expect(spanWords("2011-10-30T01:15:39+02:00", "2011-10-30T08:16:21+01:00")).toBe("2011-10-30 01:15:39 +02:00 → 2011-10-30 08:16:21 +01:00");
    expect(spanWords("2011-10-01T08:15:39+02:00", "2011-10-02T08:16:21+02:00")).toBe("2011-10-01 08:15:39 → 2011-10-02 08:16:21 +02:00");
    expect(spanWords("2011-10-01", "2011-10-13", true)).toBe("2011-10-01 → 2011-10-13");
  });
});

describe("round LM-C259: a variant on the map of a log with starts", () => {
  const log = (variants: number[][], path_variants?: [number, number[]][]) => ({ variants: variants.map((activities) => ({ activities, count: 5 })), ...(path_variants ? { path_variants: path_variants.map(([count, activities]) => ({ activities, count })) } : {}) }) as unknown as MineraExport;
  it("goes the way its cases go on the map", () => {
    expect(wayOfVariant(log([[0, 1, 2, 3]], [[9, [0, 1, 2, 4]], [3, [0, 2, 1, 3]]]), 0)).toEqual([0, 2, 1, 3]);
    // The most cases' of two that are as like it, but first the more alike.
    expect(wayOfVariant(log([[0, 1, 2, 3]], [[2, [1, 0, 2, 3]], [3, [0, 1, 3, 2]]]), 0)).toEqual([0, 1, 3, 2]);
    expect(wayOfVariant(log([[0, 1, 2, 3], [0, 3, 2, 1]], [[9, [0, 3, 1, 2]], [1, [0, 1, 2, 3]]]), 0)).toEqual([0, 1, 2, 3]);
  });
  it("is as listed where the map has no ways of its own", () => {
    expect(wayOfVariant(log([[0, 1, 2]]), 0)).toEqual([0, 1, 2]); expect(wayOfVariant(log([[0, 1, 2]], [[4, [0, 1]]]), 0)).toEqual([0, 1, 2]);
  });
});

describe("round LM-C259: a log with a thin beginning", () => {
  const DAY = 86_400_000, end = Date.UTC(2012, 4, 30);
  const trace = (id: string, times: number[], team = "A"): Trace => ({ case_id: id, attributes: { team }, events: times.map((time, at) => ({ activity: at ? 1 : 0, timestamp: new Date(time).toISOString() })) }) as unknown as Trace;
  /** 400 cases of May 2012, and six opened in the two years before, all closed in May. */
  const recent = Array.from({ length: 400 }, (_, at) => trace(`n${at}`, [end - (29 - at % 28) * DAY, end - (28 - at % 28) * DAY], at % 2 ? "A" : "B"));
  const old = Array.from({ length: 6 }, (_, at) => trace(`o${at}`, [end - (750 - 100 * at) * DAY, end - 3 * DAY]));
  const log = [...old, ...recent], main = wholly(mainSpanSlices(log))!;

  it("is shown from where nearly all of its events lie up to its end", () => {
    expect(main[0]).toBeGreaterThanOrEqual(Date.UTC(2012, 3, 30)); expect(main[1]).toBe(Math.max(...log.flatMap(({ events }) => events.map(({ timestamp }) => Date.parse(timestamp!))))); expect(main[2]).toEqual([end - 750 * DAY, main[1]]);
    expect(workOverTime(log, undefined, UTC_CLOCK)!.period).toBe("month"); expect(workOverTime(log, undefined, UTC_CLOCK, main)!.period).toBe("day");
  });
  it("counts the older cases as in progress, not as started", () => {
    const work = workOverTime(log, undefined, UTC_CLOCK, main)!, sum = (cells: ArrayLike<number>) => Array.from(cells).reduce((a, b) => a + b, 0);
    expect(work.cases).toBe(406); expect(sum(work.buckets.map(({ started }) => started))).toBe(400); expect(sum(work.buckets.map(({ finished }) => finished))).toBe(406);
    expect(work.buckets[0].open).toBe(work.buckets[0].started + 6); expect(sum(work.buckets.map(({ events }) => events))).toBe(806);
    const split = workSplit(log, work, { kind: "case", key: "team" }, ["Open", "Close"], UTC_CLOCK, undefined, main), worth = worthOverTime(work, new Float64Array(406).fill(10), split);
    expect(sum(split.events)).toBe(806); expect(sum(worth.started)).toBe(4000); expect(sum(worth.finished)).toBe(4060); expect(worth.open[0]).toBe(10 * work.buckets[0].open);
    expect(sum(worth.parts!.started)).toBe(4000);
  });
  it("leaves out dates that stand for none as well, also from how long a case runs", () => {
    const filled = [...log, ...Array.from({ length: 3 }, (_, at) => trace(`f${at}`, [end - 20 * DAY, Date.UTC(9999, 11, 31)]))], span = wholly(mainSpanSlices(filled))!, work = workOverTime(filled, undefined, UTC_CLOCK, span)!;
    expect(span.slice(0, 2)).toEqual(main.slice(0, 2)); expect(work.buckets.at(-1)!.open).toBe(workOverTime(log, undefined, UTC_CLOCK, main)!.buckets.at(-1)!.open);
  });
  it("keeps the older cases first among the dots, by their own beginning", () => {
    const chart = buildDottedChart(log, "start", main);
    expect(chart.rowCount).toBe(406); expect(chart.minTime).toBe(main[0]); expect(chart.rowTraces!.slice(0, 6)).toEqual([0, 1, 2, 3, 4, 5]);
    expect(buildDottedChart(log, "duration", main).rowTraces![0]).toBe(0);
  });
  it("is told from one with work all along, from a short one and from one of a few events", () => {
    expect(wholly(mainSpanSlices(Array.from({ length: 400 }, (_, at) => trace(`${at}`, [end - at * DAY, end - at * DAY + 1000]))))).toBeNull();
    expect(wholly(mainSpanSlices(recent))).toBeNull(); expect(wholly(mainSpanSlices(log.slice(0, 60)))).toBeNull();
  });
  it("has its empty months in one row of a table", () => {
    const cross = (cases: number[], nest?: object) => ({ inOrder: [true, false], nest, columns: [{}, {}], cells: cases.map((own) => [{ cases: own }, { cases: own }]) }) as unknown as Parameters<typeof foldedRows>[0], rows = (cases: number[]) => cases.map((_, at) => at);
    const cases = [1, 0, 0, 0, 0, 2, 0, 0, 5, 0, 0, 0];
    expect(foldedRows(cross(cases), rows(cases))).toEqual([0, [1, 4], 5, 6, 7, 8, [9, 11]]);
    expect(foldedRows(cross(cases, {}), rows(cases))).toEqual(rows(cases)); expect(foldedRows({ ...cross(cases), inOrder: [false, false] }, rows(cases))).toEqual(rows(cases));
  });
});

describe("round LM-C259: a finding about very few cases", () => {
  /** 3,000 claims; those of one office, so many of them, are nearly all rejected, of the others one in twenty. */
  const short = (few: number) => {
    const HOUR = 3_600_000, names = ["Received", "Checked", "Approved", "Rejected"], ways = new Map<string, number>();
    const traces = Array.from({ length: 3000 }, (_, at) => {
      const own = at % 3000 < few, last = own ? at % 10 ? 3 : 2 : at % 20 ? 2 : 3, start = Date.UTC(2025, 0, 6) + (at * 7919 % 3000) * 2 * HOUR, steps = [0, 1, last];
      ways.set(steps.join(), (ways.get(steps.join()) ?? 0) + 1);
      return { case_id: `C${at}`, attributes: {}, events: steps.map((activity, step) => ({ activity, timestamp: new Date(start + step * (20 + at % 7) * HOUR).toISOString(), attributes: { Office: own ? "Bonn" : ["Essen", "Trier", "Kiel"][at % 3] } })) } as unknown as Trace;
    });
    const data = { dataset: "log", activities: names.map((name) => ({ name, count: 1, start_count: 0, end_count: 0 })), edges: [], trace_count: 3000, event_count: 9000, resources: { resources: [] }, variants: [...ways].sort((a, b) => b[1] - a[1]).map(([key, count]) => ({ count, activities: key.split(",").map(Number) })) } as unknown as MineraExport;
    const lines = inShort(wholly(reportFindingSlices({ data, traces, working: { on: false, text: "" }, map: null, mapNote: null } as never))).shown.map(({ text }) => plainText(text as never));
    return { bonn: lines.findIndex((line) => line.includes("Bonn")), path: lines.findIndex((line) => line.includes("the most common path")) };
  };
  it("stands below the way the others go, one about more cases above it", () => {
    const few = short(45), many = short(600);
    expect(few.path).toBeGreaterThanOrEqual(0); expect(few.bonn).toBeGreaterThan(few.path);
    expect(many.bonn).toBeGreaterThanOrEqual(0); expect(many.bonn).toBeLessThan(many.path);
  });
});
